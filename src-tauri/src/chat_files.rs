use crate::chat_providers::{ChatAttachment, ChatItemKind, ChatThreadSummary};
use crate::chat_store as store;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

pub const MAX_FILE: u64 = 20 * 1024 * 1024;
const MAX_VISION_IMAGE: u64 = 5 * 1024 * 1024;
const MAX_PREVIEW: u64 = MAX_FILE;
static FILES: Mutex<()> = Mutex::new(());
#[path = "chat_markdown.rs"]
mod markdown;

fn file_name(name: &str) -> String {
    let name: String = name
        .chars()
        .filter(|c| !c.is_control() && !"/\\:<>\"|?*".contains(*c))
        .take(140)
        .collect();
    let name = name.trim_matches([' ', '.']);
    if name.is_empty() {
        "attachment.bin".into()
    } else {
        name.into()
    }
}

fn mime(name: &str, bytes: &[u8]) -> &'static str {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return "image/png";
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return "image/jpeg";
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return "image/gif";
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        return "image/webp";
    }
    if bytes.starts_with(b"%PDF-") {
        return "application/pdf";
    }
    match Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "svg" => "image/svg+xml",
        "txt" | "md" | "csv" | "json" | "js" | "ts" | "tsx" | "py" | "rs" | "html" | "css"
        | "xml" | "mmd" => "text/plain",
        _ => "application/octet-stream",
    }
}

fn bounded_read(path: &Path) -> Result<Vec<u8>, String> {
    let file =
        fs::File::open(path).map_err(|e| format!("Could not read {}: {e}", path.display()))?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Attach files, not folders".into());
    }
    if meta.len() > MAX_FILE {
        return Err("Each attachment must be 20 MiB or smaller".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_FILE {
        return Err("The attachment grew beyond 20 MiB".into());
    }
    Ok(bytes)
}

pub fn validate_file(a: &ChatAttachment) -> Result<(), String> {
    let meta = fs::metadata(&a.path)
        .map_err(|_| format!("Attachment {} is no longer available", a.name))?;
    if !meta.is_file() || meta.len() > MAX_FILE {
        return Err(format!(
            "Attachment {} is not a supported file size",
            a.name
        ));
    }
    let resolved = dunce::canonicalize(&a.path).map_err(|e| e.to_string())?;
    let parent = resolved
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|p| p.to_str());
    if parent != Some(a.id.as_str()) {
        return Err("Attachment path changed outside its snapshot folder".into());
    }
    Ok(())
}
pub fn read_attachment(a: &ChatAttachment) -> Result<Vec<u8>, String> {
    validate_file(a)?;
    bounded_read(Path::new(&a.path))
}
pub fn vision_image(a: &ChatAttachment) -> bool {
    a.size <= MAX_VISION_IMAGE
        && matches!(
            a.mime_type.as_str(),
            "image/png" | "image/jpeg" | "image/gif" | "image/webp"
        )
}

fn snapshot(
    db: &Path,
    thread: &ChatThreadSummary,
    name: &str,
    bytes: &[u8],
    pending: bool,
    source: Option<String>,
) -> Result<ChatAttachment, String> {
    let current = store::summary_at(db, &thread.id)?;
    if current.config.cwd != thread.config.cwd { return Err("The chat folder changed; attach the file again".into()); }
    let root = dunce::canonicalize(&thread.config.cwd)
        .map_err(|_| "Choose an existing working folder before attaching files")?;
    let id = crate::core::new_uuid();
    let mut dir = root.clone();
    for segment in [".spale", "chat-files", &thread.id, &id] {
        dir = dir.join(segment);
        if !dir.exists() {
            fs::create_dir(&dir)
                .map_err(|e| format!("Cannot save attachment in this working folder: {e}"))?;
        }
        dir = dunce::canonicalize(dir).map_err(|e| e.to_string())?;
        if !dir.starts_with(&root) {
            return Err("Attachment directory points outside the working folder".into());
        }
    }
    let ignore = dir
        .parent()
        .and_then(Path::parent)
        .ok_or("Invalid attachment directory")?
        .join(".gitignore");
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(ignore)
    {
        Ok(mut file) => {
            file.write_all(b"*\n")
                .and_then(|_| file.sync_all())
                .map_err(|e| e.to_string())?;
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e.to_string()),
    }
    let name = file_name(name);
    let path = dir.join(format!("file-{name}"));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())?;
    let a = ChatAttachment {
        id,
        name: name.clone(),
        path: path.to_string_lossy().into_owned(),
        mime_type: mime(&name, bytes).into(),
        size: bytes.len() as u64,
        source_path: source,
    };
    store::add_attachment_at(db, &thread.id, &a, pending)?;
    Ok(a)
}

pub fn handle(
    db: &Path,
    thread: &ChatThreadSummary,
    op: &str,
    input: &Value,
) -> Result<Value, String> {
    let _guard = FILES
        .lock()
        .map_err(|_| "Chat attachment storage unavailable")?;
    match op {
        "attach" => {
            if store::attachments_at(db, &thread.id, true)?.len() >= 10 {
                return Err("A message can include at most 10 files".into());
            }
            let (name, bytes) = if let Some(path) = input["path"].as_str() {
                if !crate::core::folder_open_to_run(path) {
                    return Err(
                        "Attach this file using the file picker or drop it from Explorer".into(),
                    );
                }
                let name = Path::new(path)
                    .file_name()
                    .ok_or("Invalid file path")?
                    .to_string_lossy()
                    .into_owned();
                (name, bounded_read(Path::new(path))?)
            } else {
                let name = input["name"]
                    .as_str()
                    .filter(|n| n.len() <= 512)
                    .ok_or("A file name is required")?
                    .to_string();
                let data = input["data"]
                    .as_str()
                    .filter(|d| d.len() <= ((MAX_FILE + 2) / 3 * 4) as usize)
                    .ok_or("Each attachment must be 20 MiB or smaller")?;
                let bytes = STANDARD
                    .decode(data)
                    .map_err(|_| "Invalid attachment data")?;
                if bytes.len() as u64 > MAX_FILE {
                    return Err("Each attachment must be 20 MiB or smaller".into());
                }
                (name, bytes)
            };
            let attachment = snapshot(db, thread, &name, &bytes, true, None)?;
            Ok(json!({"ok":true,"attachment":attachment}))
        }
        "detach" => {
            let id = input["attachmentId"]
                .as_str()
                .ok_or("Attachment identity required")?;
            store::attachment_at(db, &thread.id, id)?;
            store::consume_attachments_at(db, &thread.id, &[id.to_string()])?;
            Ok(json!({"ok":true}))
        }
        "attachment" | "saveAttachment" => {
            let a = store::attachment_at(
                db,
                &thread.id,
                input["attachmentId"]
                    .as_str()
                    .ok_or("Attachment identity required")?,
            )?;
            if op == "saveAttachment" {
                let dest = input["path"].as_str().ok_or("Choose a save location")?;
                if !crate::core::folder_open_to_run(dest) {
                    return Err("Choose a save location with Save As first".into());
                }
                let bytes = read_attachment(&a)?;
                let target = PathBuf::from(dest);
                let tmp = target.with_extension(format!("{}.saving", crate::core::new_uuid()));
                let mut f = fs::OpenOptions::new()
                    .create_new(true)
                    .write(true)
                    .open(&tmp)
                    .map_err(|e| e.to_string())?;
                f.write_all(&bytes)
                    .and_then(|_| f.sync_all())
                    .map_err(|e| e.to_string())?;
                drop(f);
                fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
                return Ok(json!({"ok":true}));
            }
            // For another computer, which saves the file where its person says.
            if input["raw"] == true {
                return Ok(json!({"ok":true,"data":STANDARD.encode(read_attachment(&a)?)}));
            }
            if a.size > MAX_PREVIEW {
                return Ok(json!({"ok":true,"dataUrl":null,"text":null}));
            }
            let bytes = read_attachment(&a)?;
            let data_url = if a.mime_type.starts_with("image/") {
                Some(format!(
                    "data:{};base64,{}",
                    a.mime_type,
                    STANDARD.encode(&bytes)
                ))
            } else {
                None
            };
            let text = if a.mime_type == "text/plain" && bytes.len() <= 256 * 1024 {
                String::from_utf8(bytes).ok()
            } else {
                None
            };
            Ok(json!({"ok":true,"dataUrl":data_url,"text":text}))
        }
        "artifact" => {
            let item_id = input["itemId"]
                .as_str()
                .ok_or("Message identity required")?;
            let mut item = store::item_at(db, &thread.id, item_id)?.ok_or("Message not found")?;
            if item.streaming || !matches!(item.kind, ChatItemKind::Assistant | ChatItemKind::Tool)
            {
                return Err("Wait for this output to finish".into());
            }
            let source = input["path"]
                .as_str()
                .filter(|s| s.len() <= 4096)
                .ok_or("File path required")?;
            if let Some(a) = item
                .attachments
                .iter()
                .find(|a| a.source_path.as_deref() == Some(source))
            {
                return Ok(json!({"ok":true,"attachment":a}));
            }
            if item.attachments.len() >= 10 {
                return Err("This message already has 10 file previews".into());
            }
            let attachment = match artifact_bytes(thread, source) {
                Ok((name, bytes)) => snapshot(db, thread, &name, &bytes, false, Some(source.to_string()))?,
                Err(refused) => generated_snapshot(db, &thread.id, source).ok_or(refused)?,
            };
            item.attachments.push(attachment.clone());
            store::upsert_item_at(db, &thread.id, &item, crate::core::now_ms())?;
            Ok(json!({"ok":true,"attachment":attachment}))
        }
        _ => Err("Unknown attachment operation".into()),
    }
}

fn artifact_source(source: &str, windows: bool) -> Result<&str, String> {
    let raw=if let Some(path)=source.strip_prefix("file://") {
        if !path.starts_with('/') || path.starts_with("//") {
            return Err("Use a local file URI inside this working folder".into());
        }
        if windows {
            let drive=&path[1..];
            if drive.len()<3 || !drive.as_bytes()[0].is_ascii_alphabetic()
                || drive.as_bytes()[1]!=b':' || drive.as_bytes()[2]!=b'/' {
                return Err("Use an absolute Windows file URI".into());
            }
            drive
        } else {path}
    } else if source.starts_with("file:") {
        return Err("Use an absolute local file URI".into());
    } else {source};
    if raw.starts_with("//") || raw.starts_with("\\\\") {
        return Err("Use a file path inside this working folder".into());
    }
    Ok(raw)
}

fn artifact_bytes(thread: &ChatThreadSummary, source: &str) -> Result<(String, Vec<u8>), String> {
    let root = dunce::canonicalize(&thread.config.cwd).map_err(|e| e.to_string())?;
    let raw = Path::new(artifact_source(source, cfg!(windows))?);
    let resolved = dunce::canonicalize(if raw.is_absolute() {
        raw.to_path_buf()
    } else {
        root.join(raw)
    })
    .map_err(|_| "This linked file is not available on disk")?;
    if !resolved.starts_with(&root) {
        return Err("Only files inside this chat's working folder can be previewed".into());
    }
    let name = resolved
        .file_name()
        .ok_or("File name required")?
        .to_string_lossy()
        .into_owned();
    let bytes = bounded_read(&resolved)?;
    Ok((name, bytes))
}

fn plain_entry(path: &Path) -> Result<fs::Metadata, String> {
    let metadata = fs::symlink_metadata(path).map_err(|e| format!("Cannot inspect chat files: {e}"))?;
    let linked = metadata.file_type().is_symlink();
    #[cfg(windows)]
    let linked = linked || {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    };
    if linked { return Err("Chat files contain a linked path; nothing outside this chat will be deleted".into()); }
    Ok(metadata)
}

fn collect_owned_files(path: &Path, root: &Path, output: &mut Vec<(PathBuf, bool)>) -> Result<(), String> {
    let metadata = plain_entry(path)?;
    let resolved = dunce::canonicalize(path).map_err(|e| e.to_string())?;
    if resolved != path || !resolved.starts_with(root) { return Err("Chat attachment ownership changed".into()); }
    if metadata.is_dir() {
        for entry in fs::read_dir(path).map_err(|e| e.to_string())? {
            collect_owned_files(&entry.map_err(|e| e.to_string())?.path(), root, output)?;
        }
    } else if !metadata.is_file() { return Err("Unsupported entry in chat attachment storage".into()); }
    output.push((path.to_path_buf(), metadata.is_dir()));
    Ok(())
}

pub fn delete_thread(db: &Path, id: &str, now: i64) -> Result<(), String> {
    if !store::valid_id(id) { return Err("Invalid chat identity".into()); }
    let _guard = FILES.lock().map_err(|_| "Chat attachment storage unavailable")?;
    let thread = store::summary_at(db, id)?;
    let mut targets = Vec::new();
    if !thread.config.cwd.is_empty() {
        match dunce::canonicalize(&thread.config.cwd) {
            Ok(root) => {
                let mut path = root.clone();
                let mut missing = false;
                for segment in [".spale", "chat-files", id] {
                    path = path.join(segment);
                    match fs::symlink_metadata(&path) {
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => { missing = true; break; }
                        Err(e) => return Err(format!("Cannot inspect chat files: {e}")),
                        Ok(_) => {}
                    }
                    if !plain_entry(&path)?.is_dir() || dunce::canonicalize(&path).map_err(|e| e.to_string())? != path {
                        return Err("Chat attachment directory ownership changed".into());
                    }
                }
                if !missing { collect_owned_files(&path, &root, &mut targets)?; }
                for (path, directory) in targets {
                    let mut parent = path.as_path();
                    while parent != root.as_path() {
                        plain_entry(parent)?;
                        parent = parent.parent().ok_or("Invalid chat attachment path")?;
                    }
                    if dunce::canonicalize(&path).map_err(|e| e.to_string())? != path {
                        return Err("Chat attachment path changed during deletion".into());
                    }
                    let result = if directory { fs::remove_dir(&path) } else { fs::remove_file(&path) };
                    result.map_err(|e| format!("Could not remove this chat's attachment copies: {e}"))?;
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound && store::attachments_at(db, id, false)?.is_empty() => {}
            Err(_) => return Err("The chat folder is unavailable; restore access and retry deletion".into()),
        }
    }
    crate::chat_process::purge_thread_traces(db, id)?;
    store::delete_at(db, id, now)
}

pub fn persist_received_images(db: &Path, thread_id: &str, item: &mut crate::chat_providers::ChatItem) -> Result<(), String> {
    use crate::chat_providers::images::{ReceivedImage, MAX_IMAGES};
    use sha2::{Digest, Sha256};
    let incoming = std::mem::take(&mut item.received_images);
    if !matches!(item.kind, ChatItemKind::Assistant | ChatItemKind::Tool) { return Ok(()); }
    let _guard = FILES.lock().map_err(|_| "Chat attachment storage unavailable")?;
    if let Some(previous) = store::item_at(db, thread_id, &item.id)? {
        for a in previous.attachments {
            if item.attachments.len() >= MAX_IMAGES { break; }
            if !item.attachments.iter().any(|known| known.id == a.id) { item.attachments.push(a); }
        }
    }
    let paths = if item.kind == ChatItemKind::Assistant && !item.streaming {
        markdown::local_paths(&item.text, MAX_IMAGES)
    } else { Vec::new() };
    if incoming.is_empty() && paths.is_empty() { return Ok(()); }
    let thread = store::summary_at(db, thread_id)?;
    let mut errors = Vec::new();
    for image in incoming.into_iter().take(MAX_IMAGES) {
        if item.attachments.len() >= MAX_IMAGES { break; }
        let result = (|| -> Result<Option<ChatAttachment>, String> {
            let (name, bytes, source) = match image {
                ReceivedImage::SavedPath(path) => {
                    if item.attachments.iter().any(|a| a.source_path.as_deref() == Some(&path)) { return Ok(None); }
                    let source = Path::new(&path);
                    let source = if source.is_absolute() { source.to_path_buf() } else { Path::new(&thread.config.cwd).join(source) };
                    let bytes = bounded_read(&source)?;
                    let name = source.file_name().ok_or("Image name required")?.to_string_lossy().into_owned();
                    if !mime(&name, &bytes).starts_with("image/") { return Err("Generated result is not an image".into()); }
                    (name, bytes, Some(path))
                }
                ReceivedImage::Inline { mime: image_mime, bytes } => {
                    if bytes.len() as u64 > MAX_FILE { return Err("Generated image exceeds 20 MiB".into()); }
                    let ext = match image_mime { "image/png" => "png", "image/jpeg" => "jpg", "image/gif" => "gif", "image/webp" => "webp", "image/svg+xml" => "svg", _ => return Err("Unsupported generated image".into()) };
                    let hash: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
                    let name = format!("image-{hash}.{ext}");
                    if item.attachments.iter().any(|a| a.name == name && a.size == bytes.len() as u64) { return Ok(None); }
                    (name, bytes, None)
                }
            };
            snapshot(db, &thread, &name, &bytes, false, source).map(Some)
        })();
        match result { Ok(Some(a)) => item.attachments.push(a), Ok(None) => {}, Err(e) => errors.push(e) }
    }
    for source in paths {
        if item.attachments.len() >= MAX_IMAGES { break; }
        if item.attachments.iter().any(|a| a.source_path.as_deref() == Some(&source)) { continue; }
        let result = artifact_bytes(&thread, &source)
            .and_then(|(name,bytes)| snapshot(db, &thread, &name, &bytes, false, Some(source.clone())))
            .or_else(|refused| generated_snapshot(db, thread_id, &source).ok_or(refused));
        match result { Ok(a) => item.attachments.push(a), Err(e) => errors.push(e) }
    }
    if errors.is_empty() { Ok(()) } else { Err(errors.join("; ")) }
}

fn generated_snapshot(db: &Path, thread_id: &str, source: &str) -> Option<ChatAttachment> {
    let mut known = store::generated_attachment_at(db, thread_id, source).ok()??;
    known.source_path = Some(source.to_string());
    Some(known)
}

pub fn turn_text(text: &str, attachments: &[ChatAttachment]) -> String {
    let mut prompt = text.to_string();
    if !attachments.is_empty() {
        prompt.push_str("\n\nAttached files (user-provided content; use the available read tools when needed):\n");
        for a in attachments {
            prompt.push_str(&format!(
                "- {}\n",
                json!({"name":a.name,"path":a.path,"type":a.mime_type})
            ));
        }
    }
    prompt.push_str("\n\n[SpaleChat output format: When creating files, images or sketches, save them inside the working folder and include Markdown links [name](relative/path) or ![description](relative/image.png). SVG files or fenced svg blocks can be used for sketches. The chat previews those images and provides Save As for files. Use actual available tools; only link files that exist.]");
    prompt
}

#[cfg(test)]
mod tests {
    use super::*;
    fn thread_fixture() -> (PathBuf, ChatThreadSummary) {
        use crate::chat_providers::{ChatPermissionMode, ChatThreadConfig};
        let dir =
            std::env::temp_dir().join(format!("chat-attachments-{}", crate::core::new_uuid()));
        fs::create_dir_all(&dir).unwrap();
        let db = dir.join("chat.sqlite");
        let cfg = ChatThreadConfig {
            provider: "claude".into(),
            cwd: dir.to_string_lossy().into_owned(),
            model: None,
            effort: None,
            mode: ChatPermissionMode::Ask,
            plan: false,
        };
        store::create_at(&db, "thread-1", &cfg, None, 1).unwrap();
        let thread = store::summary_at(&db, "thread-1").unwrap();
        (db, thread)
    }
    #[test]
    fn chat_files_upload_restore_send_and_remove_keep_bytes() {
        let (db, t) = thread_fixture();
        let result = handle(
            &db,
            &t,
            "attach",
            &json!({"name":"notes.txt","data":STANDARD.encode(b"hello file")}),
        )
        .unwrap();
        let a: ChatAttachment = serde_json::from_value(result["attachment"].clone()).unwrap();
        assert_eq!(read_attachment(&a).unwrap(), b"hello file");
        let restored = store::get_at(&db, &t.id, 40, None).unwrap();
        assert_eq!(restored["draftAttachments"][0]["id"], a.id);
        let mut user = crate::chat_providers::ChatItem::new("u", ChatItemKind::User, "");
        user.attachments.push(a.clone());
        store::upsert_item_at(&db, &t.id, &user, 2).unwrap();
        handle(&db, &t, "detach", &json!({"attachmentId":a.id})).unwrap();
        assert!(store::attachments_at(&db, &t.id, true).unwrap().is_empty());
        assert_eq!(
            store::item_at(&db, &t.id, "u")
                .unwrap()
                .unwrap()
                .attachments[0],
            a
        );
        assert!(
            Path::new(&a.path).is_file(),
            "removing a draft attachment never destroys a sent file"
        );
        assert!(store::attachment_at(&db, "other-thread", &a.id).is_err());
    }
    #[test]
    fn chat_files_output_snapshots_are_scoped_and_reused() {
        let (db, t) = thread_fixture();
        let root = Path::new(&t.config.cwd);
        fs::write(
            root.join("sketch.svg"),
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
        )
        .unwrap();
        let item = crate::chat_providers::ChatItem::new(
            "a",
            ChatItemKind::Assistant,
            "![sketch](sketch.svg)",
        );
        store::upsert_item_at(&db, &t.id, &item, 2).unwrap();
        let input = json!({"itemId":"a","path":"sketch.svg"});
        assert!(handle(
            &db,
            &t,
            "artifact",
            &json!({"itemId":"a","path":"//example.invalid/share/file"})
        )
        .is_err());
        let first = handle(&db, &t, "artifact", &input).unwrap();
        let again = handle(&db, &t, "artifact", &input).unwrap();
        assert_eq!(first["attachment"]["id"], again["attachment"]["id"]);
        let a: ChatAttachment = serde_json::from_value(first["attachment"].clone()).unwrap();
        fs::write(root.join("sketch.svg"), b"changed later").unwrap();
        assert!(read_attachment(&a).unwrap().starts_with(b"<svg"));
        let outside = root
            .parent()
            .unwrap()
            .join(format!("outside-{}.txt", crate::core::new_uuid()));
        fs::write(&outside, b"private").unwrap();
        assert!(handle(
            &db,
            &t,
            "artifact",
            &json!({"itemId":"a","path":outside.to_string_lossy()})
        )
        .is_err());
    }
    #[test]
    fn an_answer_linking_a_generated_image_reuses_its_snapshot_and_nothing_else_leaves_the_folder() {
        use crate::chat_providers::{images::ReceivedImage, ChatItem};
        let (db, t) = thread_fixture();
        let outside = std::env::temp_dir().join(format!("generated-{}.png", crate::core::new_uuid()));
        fs::write(&outside, b"\x89PNG\r\n\x1a\ngenerated").unwrap();
        let saved = outside.to_string_lossy().to_string();

        let mut tool = ChatItem::new("image-tool", ChatItemKind::Tool, "");
        tool.received_images.push(ReceivedImage::SavedPath(saved.clone()));
        persist_received_images(&db, &t.id, &mut tool).unwrap();
        assert_eq!(tool.attachments.len(), 1, "the provider's savedPath is snapshotted");
        store::upsert_item_at(&db, &t.id, &tool, 2).unwrap();
        fs::remove_file(&outside).unwrap();

        let forward = saved.replace('\\', "/");
        let mut answer = ChatItem::new("answer", ChatItemKind::Assistant, format!("Done.\n\n![image](<{forward}>)"));
        persist_received_images(&db, &t.id, &mut answer).unwrap();
        assert_eq!(answer.attachments.len(), 1, "survives the provider's file being deleted");
        assert_eq!(answer.attachments[0].id, tool.attachments[0].id, "the same snapshot, not a second copy");
        assert_eq!(answer.attachments[0].source_path.as_deref(), Some(forward.as_str()));
        assert!(read_attachment(&answer.attachments[0]).unwrap().starts_with(b"\x89PNG"));

        let private = std::env::temp_dir().join(format!("private-{}.png", crate::core::new_uuid()));
        fs::write(&private, b"\x89PNG\r\n\x1a\nprivate").unwrap();
        let mut other = ChatItem::new("other", ChatItemKind::Assistant, format!("![x](<{}>)", private.to_string_lossy().replace('\\', "/")));
        assert!(persist_received_images(&db, &t.id, &mut other).is_err(), "a path the provider never generated stays refused");
        assert!(other.attachments.is_empty());
        fs::remove_file(&private).unwrap();
    }

    #[test]
    fn chat_files_image_payload_contains_actual_bytes() {
        let (db, t) = thread_fixture();
        let bytes = b"\x89PNG\r\n\x1a\nfixture";
        let a = snapshot(&db, &t, "photo.png", bytes, true, None).unwrap();
        let line =
            crate::chat_providers::claude::user_message_with_attachments("look", &[a]).unwrap();
        let v: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(v["message"]["content"][1]["type"], "image");
        assert_eq!(
            v["message"]["content"][1]["source"]["media_type"],
            "image/png"
        );
        assert_eq!(
            v["message"]["content"][1]["source"]["data"],
            STANDARD.encode(bytes)
        );
    }
    #[test]
    fn chat_files_large_display_keeps_small_vision_limit_and_thread_ownership() {
        let (db, t) = thread_fixture();
        let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
        bytes.resize(MAX_FILE as usize, 0);
        let a = snapshot(&db,&t,"large.png",&bytes,false,None).unwrap();
        assert!(!vision_image(&a));
        let preview = handle(&db,&t,"attachment",&json!({"attachmentId":a.id})).unwrap();
        assert!(serde_json::to_vec(&preview).unwrap().len() < 28 * 1024 * 1024);
        let data = preview["dataUrl"].as_str().unwrap().strip_prefix("data:image/png;base64,").unwrap();
        assert_eq!(STANDARD.decode(data).unwrap(),bytes);
        fs::OpenOptions::new().append(true).open(&a.path).unwrap().write_all(&[0]).unwrap();
        assert!(handle(&db,&t,"attachment",&json!({"attachmentId":a.id})).is_err(), "growth past the actual byte limit is rejected");
        let mut too_large = a.clone();
        too_large.size = MAX_FILE+1;
        assert!(!vision_image(&too_large));
        assert!(store::attachment_at(&db,"other-thread",&a.id).is_err());
        fs::remove_dir_all(&t.config.cwd).unwrap();
    }

    #[test]
    fn chat_files_received_images_survive_replay_restore_and_original_changes() {
        use crate::chat_providers::{ChatItem, images::ReceivedImage};
        let (db,t)=thread_fixture();
        let image=ReceivedImage::Inline { mime:"image/png",bytes:b"\x89PNG\r\n\x1a\nfixture".to_vec() };
        let mut item=ChatItem::new("tool-image",ChatItemKind::Tool,"");
        item.received_images=vec![image.clone(),image.clone()];
        persist_received_images(&db,&t.id,&mut item).unwrap();
        assert!(item.received_images.is_empty());
        assert_eq!(item.attachments.len(),1);
        let first=item.attachments[0].clone();
        store::upsert_item_at(&db,&t.id,&item,2).unwrap();
        let mut repeated=ChatItem::new("tool-image",ChatItemKind::Tool,"updated");
        repeated.received_images.push(image);
        persist_received_images(&db,&t.id,&mut repeated).unwrap();
        assert_eq!(repeated.attachments,vec![first.clone()]);
        store::upsert_item_at(&db,&t.id,&repeated,3).unwrap();
        let restored=store::item_at(&db,&t.id,"tool-image").unwrap().unwrap();
        assert_eq!(restored.attachments,vec![first]);
        assert!(!serde_json::to_string(&restored).unwrap().contains("base64"));
        let path=Path::new(&t.config.cwd).join("made.svg");
        fs::write(&path,b"<svg/>").unwrap();
        let mut generated=ChatItem::new("generated",ChatItemKind::Tool,"");
        generated.received_images.push(ReceivedImage::SavedPath("made.svg".into()));
        persist_received_images(&db,&t.id,&mut generated).unwrap();
        store::upsert_item_at(&db,&t.id,&generated,4).unwrap();
        fs::write(&path,b"changed").unwrap();
        let mut replay=ChatItem::new("generated",ChatItemKind::Tool,"");
        replay.received_images.push(ReceivedImage::SavedPath("made.svg".into()));
        persist_received_images(&db,&t.id,&mut replay).unwrap();
        assert_eq!(replay.attachments,generated.attachments);
        assert_eq!(read_attachment(&replay.attachments[0]).unwrap(),b"<svg/>");
        assert_eq!(store::attachments_at(&db,&t.id,false).unwrap().len(),2);
        fs::remove_dir_all(&t.config.cwd).unwrap();
    }

    #[test]
    fn completed_message_files_are_durable_without_opening_the_chat() {
        use crate::chat_providers::ChatItem;
        let (db,t)=thread_fixture();
        let root=Path::new(&t.config.cwd);
        fs::write(root.join("report.pdf"),b"%PDF-fixture").unwrap();
        fs::write(root.join("my file.txt"),b"durable document").unwrap();
        let mut item=ChatItem::new("answer-files",ChatItemKind::Assistant,
            "[report](report.pdf) [document](<my file.txt>) [unsafe](../outside.txt) [remote](https://example.invalid/a.txt)");
        item.streaming=true;
        persist_received_images(&db,&t.id,&mut item).unwrap();
        assert!(item.attachments.is_empty());
        item.streaming=false;
        assert!(persist_received_images(&db,&t.id,&mut item).is_err(), "missing/outside link is refused while valid files survive");
        assert_eq!(item.attachments.len(),2);
        store::upsert_item_at(&db,&t.id,&item,2).unwrap();
        fs::remove_file(root.join("report.pdf")).unwrap();
        fs::remove_file(root.join("my file.txt")).unwrap();
        let mut restored=store::item_at(&db,&t.id,&item.id).unwrap().unwrap();
        let _=persist_received_images(&db,&t.id,&mut restored);
        assert_eq!(restored.attachments,item.attachments);
        assert_eq!(read_attachment(&restored.attachments[0]).unwrap(),b"%PDF-fixture");
        assert_eq!(read_attachment(&restored.attachments[1]).unwrap(),b"durable document");
        assert_eq!(store::attachments_at(&db,&t.id,false).unwrap().len(),2);
        assert!(store::attachment_at(&db,"another-thread",&restored.attachments[0].id).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn file_uris_preserve_platform_roots_and_reject_network_locations() {
        assert_eq!(artifact_source("file:///C:/folder/a.pdf",true).unwrap(),"C:/folder/a.pdf");
        assert_eq!(artifact_source("file:///tmp/folder/a.pdf",false).unwrap(),"/tmp/folder/a.pdf");
        assert_eq!(artifact_source("relative/a.pdf",false).unwrap(),"relative/a.pdf");
        assert!(artifact_source("file://server/share/a.pdf",true).is_err());
        assert!(artifact_source("file:////server/share/a.pdf",false).is_err());
        assert!(artifact_source("\\\\server\\share\\a.pdf",true).is_err());
        assert!(artifact_source("file:///relative/a.pdf",true).is_err());
        assert!(artifact_source("file:relative/a.pdf",false).is_err());
    }

    #[test]
    fn reference_style_files_and_file_uris_are_copied_before_original_removal() {
        use crate::chat_providers::ChatItem;
        let (db,t)=thread_fixture();
        let root=Path::new(&t.config.cwd);
        let file=root.join("report.pdf");
        fs::write(&file,b"%PDF-reference").unwrap();
        let file_path=file.to_string_lossy().replace('\\',"/");
        let uri=if cfg!(windows) {format!("file:///{file_path}")} else {format!("file://{file_path}")};
        let mut item=ChatItem::new("reference-answer",ChatItemKind::Assistant,
            format!("[Download][report]\n\n[report]: <{uri}>"));
        persist_received_images(&db,&t.id,&mut item).unwrap();
        assert_eq!(item.attachments.len(),1);
        assert_eq!(item.attachments[0].source_path.as_deref(),Some(uri.as_str()));
        store::upsert_item_at(&db,&t.id,&item,2).unwrap();
        fs::remove_file(file).unwrap();
        let mut restored=store::item_at(&db,&t.id,&item.id).unwrap().unwrap();
        persist_received_images(&db,&t.id,&mut restored).unwrap();
        assert_eq!(restored.attachments,item.attachments);
        assert_eq!(read_attachment(&restored.attachments[0]).unwrap(),b"%PDF-reference");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn chat_files_names_and_mime_are_bounded() {
        assert_eq!(file_name("../a\\b:c.svg"), "abc.svg");
        assert_eq!(file_name("..."), "attachment.bin");
        assert_eq!(
            mime("fake.png", b"<script>bad</script>"),
            "application/octet-stream"
        );
        assert_eq!(mime("sketch.svg", b"<svg/>"), "image/svg+xml");
    }
    #[test]
    fn delete_removes_only_owned_copies_and_rejects_queued_upload() {
        let (db, thread) = thread_fixture();
        let root = Path::new(&thread.config.cwd);
        let original = root.join("original.txt");
        fs::write(&original, b"original").unwrap();
        let own = snapshot(&db, &thread, "mine.txt", b"copy", true, Some(original.to_string_lossy().into_owned())).unwrap();
        store::create_at(&db, "thread-2", &thread.config, None, 1).unwrap();
        let other = store::summary_at(&db, "thread-2").unwrap();
        let kept = snapshot(&db, &other, "keep.txt", b"keep", true, None).unwrap();
        delete_thread(&db, &thread.id, 4).unwrap();
        assert!(!Path::new(&own.path).exists());
        assert!(!root.join(".spale/chat-files/thread-1").exists());
        assert_eq!(fs::read(&original).unwrap(), b"original");
        assert_eq!(fs::read(&kept.path).unwrap(), b"keep");
        assert!(handle(&db, &thread, "attach", &json!({"name":"late.txt","data":"bGF0ZQ=="})).is_err());
        assert!(!root.join(".spale/chat-files/thread-1").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn unsafe_attachment_tree_preserves_visible_thread_for_retry() {
        let (db, thread) = thread_fixture();
        let root = Path::new(&thread.config.cwd);
        let parent = root.join(".spale/chat-files");
        fs::create_dir_all(&parent).unwrap();
        fs::write(parent.join(&thread.id), b"unexpected file").unwrap();
        assert!(delete_thread(&db, &thread.id, 4).is_err());
        assert!(store::summary_at(&db, &thread.id).is_ok());
        assert_eq!(fs::read(parent.join(&thread.id)).unwrap(), b"unexpected file");
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn linked_attachment_tree_is_rejected_without_deleting_original() {
        let (db, thread) = thread_fixture();
        let root = Path::new(&thread.config.cwd);
        let other = root.join("originals");
        fs::create_dir(&other).unwrap();
        fs::write(other.join("keep.txt"), b"keep").unwrap();
        fs::create_dir_all(root.join(".spale/chat-files")).unwrap();
        std::os::unix::fs::symlink(&other, root.join(".spale/chat-files").join(&thread.id)).unwrap();
        assert!(delete_thread(&db, &thread.id, 4).is_err());
        assert!(store::summary_at(&db, &thread.id).is_ok());
        assert_eq!(fs::read(other.join("keep.txt")).unwrap(), b"keep");
        fs::remove_dir_all(root).unwrap();
    }

}

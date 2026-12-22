use base64::Engine;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{File, Metadata};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
const PAGE_BYTES: usize = 128 * 1024;
const PAGE_CONTENT_BYTES: usize = 112 * 1024;
const MAX_MESSAGES: usize = 64;
const MAX_TEXT_BYTES: usize = 8 * 1024;
const MAX_RECORD_BYTES: usize = 256 * 1024;
const HEAD_BYTES: usize = 64 * 1024;
const READ_BYTES: usize = 2 * 1024 * 1024;
const INDEX_BYTES: usize = 2 * 1024 * 1024;
const MAX_CANDIDATES: usize = 4000;
const MAX_DIRENTS: usize = 12000;
const MAX_PATH_BYTES: usize = 4 * 1024 * 1024;
const MAX_LIST_SCAN: usize = 128;
const MAX_LIST: usize = 50;
const MAX_SQL_OFFSET: u64 = 10000;
const SHORTENED: &str = "\n[Preview shortened; full content remains in the CLI history.]";
const LARGE_RECORD: &str = "[This large CLI record is omitted from the preview. Its full content remains in the original CLI history.]";
/// A record longer than `MAX_RECORD_BYTES` (an image a tool read, a screenshot, a pasted picture) is still read whole,
/// up to `MAX_LINE_BYTES`, but each JSON string in it is kept only to its first `LONG_STRING_BYTES`: the image's base64
/// no longer hides the tool call, its result or the words around it. What is kept of one record stays under
/// `MAX_SKIMMED_BYTES`; past either limit the record is still `LARGE_RECORD`.
const MAX_LINE_BYTES: usize = 64 * 1024 * 1024;
const MAX_SKIMMED_BYTES: usize = 1024 * 1024;
const LONG_STRING_BYTES: usize = 16 * 1024;
const CUT_MARK: &[u8] = br"\n[Preview shortened; full content remains in the CLI history.]";
type Result<T> = std::result::Result<T, String>;
#[path = "provider_history_resume.rs"]
pub mod resume;
#[path = "provider_history_automation.rs"]
pub mod automation;
#[path = "provider_history_transcript.rs"]
mod transcript;
use transcript::{call_id, claude_not_said, claude_setting, failed_output, item, said, said_items};
#[derive(Clone)]
struct Homes {
    claude: PathBuf,
    codex: PathBuf,
    opencode: PathBuf,
}
impl Homes {
    fn real() -> Result<Self> {
        let home = std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .ok_or("No user profile is available.")?;
        let codex = std::env::var_os("CODEX_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| home.join(".codex"));
        let data = std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| home.join(".local").join("share"));
        Ok(Self {
            claude: std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).filter(|p| p.is_absolute())
                .unwrap_or_else(|| home.join(".claude")).join("projects"),
            codex,
            opencode: data.join("opencode"),
        })
    }
    fn root(&self, provider: &str) -> PathBuf {
        match provider {
            "claude" => self.claude.clone(),
            "codex" => self.codex.join("sessions"),
            _ => self.opencode.clone(),
        }
    }
}
fn provider(input: &Value) -> Result<&str> {
    match input.get("provider").and_then(Value::as_str) {
        Some(p @ ("claude" | "codex" | "opencode")) => Ok(p),
        Some(_) => Err("External history is not supported for this provider. Studio terminal history is still available.".into()),
        None => Err("A history provider is required.".into()),
    }
}
fn uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}
fn valid_id(provider: &str, s: &str) -> bool {
    if provider == "opencode" {
        s.starts_with("ses_")
            && (5..=128).contains(&s.len())
            && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    } else {
        uuid(s)
    }
}
fn numeric(input: &Value, name: &str, default: u64, max: u64) -> Result<u64> {
    match input.get(name) {
        None | Some(Value::Null) => Ok(default),
        Some(v) => v
            .as_u64()
            .filter(|n| *n <= max)
            .ok_or_else(|| format!("Invalid history {name}.")),
    }
}
fn clean(raw: &str, max: usize, multiline: bool) -> String {
    let mut out = String::with_capacity(raw.len().min(max));
    for c in raw.chars() {
        let c = if (multiline && matches!(c, '\n' | '\t'))
            || (!c.is_control()
                && !matches!(c,'\u{7f}'..='\u{9f}'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
        {
            c
        } else {
            ' '
        };
        if out.len() + c.len_utf8() > max {
            break;
        }
        out.push(c);
    }
    if multiline {
        out
    } else {
        out.split_whitespace().collect::<Vec<_>>().join(" ")
    }
}
fn text_preview(raw: &str) -> String {
    let mut text = clean(raw, MAX_TEXT_BYTES, true);
    if raw.len() > MAX_TEXT_BYTES {
        text.push_str(SHORTENED);
    }
    text
}
fn norm_cwd(s: &str) -> String {
    s.replace('\\', "/").trim_end_matches('/').to_lowercase()
}
fn time(meta: &Metadata, created: bool) -> i64 {
    (if created {
        meta.created()
    } else {
        meta.modified()
    })
    .ok()
    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
    .map(|t| t.as_millis().min(i64::MAX as u128) as i64)
    .unwrap_or(0)
}
fn timestamp(v: Option<&Value>) -> i64 {
    v.and_then(Value::as_str)
        .filter(|s| s.len() <= 64)
        .map(crate::agentusage::iso_ms)
        .unwrap_or(0)
}
fn reparse(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_type().is_symlink() || meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}
fn canonical_root(root: &Path) -> Result<PathBuf> {
    let meta = std::fs::symlink_metadata(root).map_err(|_| "Provider history is not available.")?;
    if reparse(&meta) || !meta.is_dir() {
        return Err("Provider history root is not a regular directory.".into());
    }
    dunce::canonicalize(root).map_err(|_| "Provider history is not available.".into())
}
fn confined(root: &Path, path: &Path) -> Result<PathBuf> {
    let meta = std::fs::symlink_metadata(path).map_err(|_| "History item is not available.")?;
    if reparse(&meta) {
        return Err("Linked history items are not read.".into());
    }
    let actual = dunce::canonicalize(path).map_err(|_| "History item is not available.")?;
    if actual == root || !actual.starts_with(root) {
        return Err("History item is outside its provider directory.".into());
    }
    Ok(actual)
}
fn opened_path(file: &File, _expected: &Path) -> Result<PathBuf> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStringExt;
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::Storage::FileSystem::{
            GetFinalPathNameByHandleW, FILE_NAME_NORMALIZED,
        };
        let mut buf = vec![0u16; 32768];
        let n = unsafe {
            GetFinalPathNameByHandleW(HANDLE(file.as_raw_handle()), &mut buf, FILE_NAME_NORMALIZED)
        } as usize;
        if n == 0 || n >= buf.len() {
            return Err("History file identity could not be verified.".into());
        }
        dunce::canonicalize(PathBuf::from(std::ffi::OsString::from_wide(&buf[..n])))
            .map_err(|_| "History file identity could not be verified.".into())
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::fd::AsRawFd;
        dunce::canonicalize(format!("/proc/self/fd/{}", file.as_raw_fd()))
            .map_err(|_| "History file identity could not be verified.".into())
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = file;
        dunce::canonicalize(_expected)
            .map_err(|_| "History file identity could not be verified.".into())
    }
}
fn open_confined(root: &Path, path: &Path) -> Result<File> {
    let expected = confined(root, path)?;
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1 | 2);
    }
    let file = options
        .open(&expected)
        .map_err(|_| "History item could not be opened.")?;
    if !file
        .metadata()
        .map_err(|_| "History item is not available.")?
        .is_file()
    {
        return Err("History item is not a regular file.".into());
    }
    let actual = opened_path(&file, &expected)?;
    if actual != expected || !actual.starts_with(root) {
        return Err("History file identity changed while opening it.".into());
    }
    Ok(file)
}
#[derive(Clone)]
struct Candidate {
    path: PathBuf,
    id: String,
    modified: i64,
    created: i64,
}
struct Discovery {
    files: Vec<Candidate>,
    truncated: bool,
    visited: usize,
    paths: usize,
}
fn discover(root: &Path, provider: &str) -> Discovery {
    fn visit(root: &Path, dir: &Path, provider: &str, depth: usize, out: &mut Discovery) {
        if depth > if provider == "claude" { 1 } else { 3 } {
            return;
        }
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            out.visited += 1;
            if out.visited > MAX_DIRENTS
                || out.files.len() >= MAX_CANDIDATES
                || out.paths >= MAX_PATH_BYTES
            {
                out.truncated = true;
                return;
            }
            let path = entry.path();
            let Ok(meta) = std::fs::symlink_metadata(&path) else {
                continue;
            };
            if reparse(&meta) {
                continue;
            }
            if meta.is_dir() {
                if let Ok(actual) = confined(root, &path) {
                    visit(root, &actual, provider, depth + 1, out);
                }
                if out.truncated {
                    return;
                }
                continue;
            }
            if !meta.is_file() || meta.len() == 0 {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let Some(stem) = name.strip_suffix(".jsonl") else {
                continue;
            };
            let id = if provider == "claude" {
                stem
            } else {
                if !stem.starts_with("rollout-") || stem.len() < 36 {
                    continue;
                }
                let Some(tail) = stem.get(stem.len() - 36..) else {
                    continue;
                };
                tail
            };
            if !valid_id(provider, id) {
                continue;
            }
            out.paths += path.as_os_str().len();
            out.files.push(Candidate {
                path: path.clone(),
                id: id.to_string(),
                modified: time(&meta, false),
                created: time(&meta, true),
            });
        }
    }
    let mut out = Discovery {
        files: Vec::new(),
        truncated: false,
        visited: 0,
        paths: 0,
    };
    visit(root, root, provider, 0, &mut out);
    out.files.sort_by(|a, b| {
        b.modified
            .cmp(&a.modified)
            .then_with(|| a.path.cmp(&b.path))
    });
    out
}
#[derive(Default)]
struct Header {
    title: String,
    cwd: String,
    created: i64,
    verified: bool,
}
fn header(root: &Path, candidate: &Candidate, provider: &str) -> Result<Header> {
    let file = open_confined(root, &candidate.path)?;
    let mut raw = Vec::with_capacity(HEAD_BYTES);
    file.take(HEAD_BYTES as u64)
        .read_to_end(&mut raw)
        .map_err(|_| "History metadata could not be read.")?;
    let mut out = Header {
        created: candidate.created,
        ..Default::default()
    };
    for line in raw.split_inclusive(|b| *b == b'\n') {
        if !line.ends_with(b"\n") {
            continue;
        }
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        if provider == "codex" {
            if value["type"] == "session_meta" {
                let p = &value["payload"];
                if p["id"].as_str().or_else(|| p["session_id"].as_str())
                    != Some(candidate.id.as_str())
                {
                    return Err("CLI history identity does not match its file.".into());
                }
                out.verified = true;
                out.cwd = clean(p["cwd"].as_str().unwrap_or(""), 4096, false);
                let created = timestamp(p.get("timestamp"));
                if created > 0 {
                    out.created = created;
                }
            }
        } else if let Some(id) = value["sessionId"].as_str() {
            if id != candidate.id {
                return Err("CLI history identity does not match its file.".into());
            }
            out.verified = true;
            if out.cwd.is_empty() {
                out.cwd = clean(value["cwd"].as_str().unwrap_or(""), 4096, false);
            }
            let created = timestamp(value.get("timestamp"));
            if created > 0 && out.created == candidate.created {
                out.created = created;
            }
        }
        if out.title.is_empty() {
            for message in messages(&value, provider, 0) {
                if message["role"] == "user" {
                    let text = message["text"].as_str().unwrap_or("");
                    if !text.trim_start().starts_with('<') && !text.trim_start().starts_with('/') {
                        out.title = clean(text, 480, false);
                    }
                    if !out.title.is_empty() {
                        break;
                    }
                }
            }
        }
        if out.verified && !out.cwd.is_empty() && !out.title.is_empty() {
            break;
        }
    }
    if !out.verified {
        return Err("CLI history metadata is incomplete or unsupported.".into());
    }
    Ok(out)
}
fn codex_titles(home: &Path, ids: &HashSet<String>) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let Ok(root) = canonical_root(home) else {
        return out;
    };
    let Ok(mut file) = open_confined(&root, &root.join("session_index.jsonl")) else {
        return out;
    };
    let Ok(meta) = file.metadata() else {
        return out;
    };
    let start = meta.len().saturating_sub(INDEX_BYTES as u64);
    if file.seek(SeekFrom::Start(start)).is_err() {
        return out;
    }
    let mut raw = Vec::with_capacity(INDEX_BYTES);
    if file.take(INDEX_BYTES as u64).read_to_end(&mut raw).is_err() {
        return out;
    }
    let complete = if start > 0 {
        raw.iter()
            .position(|b| *b == b'\n')
            .map(|i| &raw[i + 1..])
            .unwrap_or(&[])
    } else {
        raw.as_slice()
    };
    for line in complete.split_inclusive(|b| *b == b'\n').rev() {
        if !line.ends_with(b"\n") || line.len() > HEAD_BYTES {
            continue;
        }
        let Ok(v) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        let Some(id) = v["id"]
            .as_str()
            .filter(|id| ids.contains(*id) && !out.contains_key(*id))
        else {
            continue;
        };
        if let Some(title) = v["thread_name"].as_str() {
            out.insert(id.to_string(), clean(title, 480, false));
        }
        if out.len() == ids.len() {
            break;
        }
    }
    out
}
pub fn list(input: &Value) -> Result<Value> {
    list_with(&Homes::real()?, input)
}
fn list_with(homes: &Homes, input: &Value) -> Result<Value> {
    let provider = provider(input)?;
    let offset = numeric(input, "offset", 0, MAX_SQL_OFFSET)? as usize;
    let limit = numeric(input, "limit", 30, MAX_LIST as u64)?.max(1) as usize;
    let cwd = input.get("cwd").and_then(Value::as_str).unwrap_or("");
    if cwd.len() > 4096 || cwd.contains('\0') {
        return Err("Invalid history folder filter.".into());
    }
    if provider == "opencode" {
        return sql_list(homes, offset, limit, cwd);
    }
    let wanted = homes.root(provider);
    if !wanted.exists() {
        return Ok(json!({"entries":[],"more":false,"nextOffset":offset}));
    }
    let root = canonical_root(&wanted)?;
    let found = discover(&root, provider);
    let mut entries = Vec::new();
    let mut entry_bytes = 0;
    let mut next = offset.min(found.files.len());
    let end = (next + MAX_LIST_SCAN).min(found.files.len());
    while next < end && entries.len() < limit {
        let candidate = &found.files[next];
        next += 1;
        let Ok(meta) = header(&root, candidate, provider) else {
            continue;
        };
        if !cwd.is_empty() && norm_cwd(cwd) != norm_cwd(&meta.cwd) {
            continue;
        }
        let entry = json!({"id":candidate.id,"provider":provider,"title":meta.title,"cwd":meta.cwd,"createdAt":meta.created,"updatedAt":candidate.modified});
        let cost = serde_json::to_vec(&entry)
            .map_err(|_| "History could not be encoded.")?
            .len()
            + 1;
        if entry_bytes + cost > PAGE_CONTENT_BYTES {
            next -= 1;
            break;
        }
        entry_bytes += cost;
        entries.push(entry);
    }
    if provider == "codex" {
        let ids = entries
            .iter()
            .filter_map(|e| e["id"].as_str().map(str::to_owned))
            .collect();
        let titles = codex_titles(&homes.codex, &ids);
        for entry in &mut entries {
            if let Some(title) = titles
                .get(entry["id"].as_str().unwrap_or(""))
                .filter(|s| !s.is_empty())
            {
                entry["title"] = json!(title);
            }
        }
    }
    page(
        json!({"entries":entries,"more":next<found.files.len(),"nextOffset":next,"truncated":found.truncated}),
    )
}
fn page(value: Value) -> Result<Value> {
    if serde_json::to_vec(&value)
        .map_err(|_| "History could not be encoded.")?
        .len()
        > PAGE_BYTES
    {
        Err("History page exceeded its byte budget.".into())
    } else {
        Ok(value)
    }
}
fn binding(provider: &str, id: &str, file: Option<&File>) -> String {
    let mut digest = Sha256::new();
    digest.update(provider.as_bytes());
    digest.update([0]);
    digest.update(id.as_bytes());
    if let Some(meta) = file.and_then(|f| f.metadata().ok()) {
        if let Ok(created) = meta
            .created()
            .and_then(|t| t.duration_since(UNIX_EPOCH).map_err(std::io::Error::other))
        {
            digest.update(created.as_nanos().to_le_bytes());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            digest.update(meta.dev().to_le_bytes());
            digest.update(meta.ino().to_le_bytes());
        }
    }
    let bytes = digest.finalize();
    bytes[..16].iter().map(|b| format!("{b:02x}")).collect()
}
fn decode_cursor(input: &Value, bind: &str, kind: &str) -> Result<Value> {
    let Some(raw) = input.get("cursor").filter(|v| !v.is_null()) else {
        return Ok(json!({}));
    };
    let raw = raw
        .as_str()
        .filter(|s| s.len() <= 512)
        .ok_or("Invalid history cursor.")?;
    if raw.is_empty() {
        return Ok(json!({}));
    }
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(raw)
        .map_err(|_| "Invalid history cursor.")?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "Invalid history cursor.")?;
    if value["v"] != 1 || value["b"] != bind || value["k"] != kind {
        return Err("History cursor belongs to another session or file.".into());
    }
    Ok(value)
}
fn encode_cursor(mut value: Value, bind: &str, kind: &str) -> String {
    value["v"] = json!(1);
    value["b"] = json!(bind);
    value["k"] = json!(kind);
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(serde_json::to_vec(&value).unwrap_or_default())
}
fn message(role: &str, text: &str, position: u64, index: usize) -> Value {
    json!({"id":format!("{position}:{index}"),"role":role,"text":text_preview(text)})
}
/// The rows of one record with the time the CLI wrote it (milliseconds since 1970, by the clock of the computer it
/// ran on), when it says one: an answer can then be told from one given before the agent's process now running
/// started. Nothing a chat shows is changed.
fn timed(mut rows: Vec<Value>, at: i64) -> Vec<Value> {
    if at > 0 {
        for row in &mut rows {
            row["time"] = json!(at);
        }
    }
    rows
}
fn content_text(value: &Value) -> String {
    if let Some(s) = value.as_str() {
        return text_preview(s);
    }
    let mut out = String::new();
    if let Some(parts) = value.as_array() {
        for part in parts.iter().take(256) {
            // An image a tool gave back (a Read of a picture, a screenshot) is named, so the call shows as answered.
            let image;
            let text = match part["type"].as_str() {
                Some("text" | "input_text" | "output_text") => part["text"].as_str(),
                Some("image" | "input_image") => {
                    let kind = part["source"]["media_type"].as_str().map(|s| clean(s, 64, false)).unwrap_or_default();
                    image = if kind.is_empty() { "[Image]".to_string() } else { format!("[Image: {kind}]") };
                    Some(image.as_str())
                }
                _ => None,
            };
            if let Some(text) = text {
                if !out.is_empty() {
                    out.push('\n');
                }
                out.push_str(&clean(text, MAX_TEXT_BYTES.saturating_sub(out.len()), true));
                if out.len() >= MAX_TEXT_BYTES {
                    out.push_str(SHORTENED);
                    break;
                }
            }
        }
    }
    out
}
fn tool_text(name: &str, body: Option<&Value>) -> String {
    let mut out = format!("Tool: {}", clean(name, 256, false));
    if let Some(body) = body {
        let text = if let Some(s) = body.as_str() {
            text_preview(s)
        } else {
            text_preview(&body.to_string())
        };
        if !text.is_empty() {
            out.push('\n');
            out.push_str(&text);
        }
    }
    out
}
fn codex_user(content: &Value, position: u64, out: &mut Vec<Value>) {
    let Some(parts) = content.as_array() else {
        if let Some(text) = content.as_str() {
            said_items(said(text), position, 0, "shell", out);
        }
        return;
    };
    let mut words = String::new();
    let mut rows = Vec::new();
    for (index, part) in parts.iter().take(256).enumerate() {
        if !matches!(part["type"].as_str(), Some("text" | "input_text")) {
            continue;
        }
        let Some(text) = part["text"].as_str() else { continue };
        for piece in said(text) {
            match piece {
                transcript::Said::Human(text) => {
                    if !words.is_empty() {
                        words.push('\n');
                    }
                    words.push_str(&text);
                }
                other => said_items(vec![other], position, index + 1, "shell", &mut rows),
            }
        }
    }
    if !words.is_empty() {
        out.push(message("user", &words, position, 0));
    }
    out.extend(rows);
}
fn answered_by(value: &Value, provider: &str) -> Option<(String, Option<String>)> {
    let named = |v: &Value| v.as_str().map(|s| clean(s.trim(), 128, false)).filter(|s| !s.is_empty() && !s.starts_with('<'));
    match provider {
        "codex" if value["type"] == "turn_context" => {
            let p = &value["payload"];
            Some((named(&p["model"])?, named(&p["effort"])))
        }
        "claude" if value["type"] == "assistant" => Some((named(&value["message"]["model"])?, named(&value["effort"]))),
        _ => None,
    }
}
fn messages(value: &Value, provider: &str, position: u64) -> Vec<Value> {
    let mut out = said_messages(value, provider, position);
    if let Some((model, effort)) = answered_by(value, provider) {
        if out.is_empty() && provider == "codex" {
            out.push(message("system", "", position, 0));
        }
        for item in &mut out {
            item["model"] = json!(model);
            if let Some(effort) = &effort {
                item["effort"] = json!(effort);
            }
        }
    }
    // A model or effort set by a command typed to Claude Code is said by no answer until the next one: its
    // reply to the command stands in the conversation as a row with no text, as a Codex turn's does.
    if provider == "claude" {
        if let Some(set) = claude_setting(value) {
            let mut row = message("system", "", position, out.len());
            row["set"] = set;
            out.push(row);
        }
    }
    out
}
fn claude_said_midway(value: &Value) -> Option<Value> {
    let queued = &value["attachment"];
    if queued["type"] != "queued_command"
        || queued["commandMode"].as_str().is_some_and(|mode| mode != "prompt")
        || queued["origin"]["kind"].as_str().is_some_and(|kind| kind != "human")
        || queued["isMeta"] == true
    {
        return None;
    }
    let content = queued.get("prompt").filter(|prompt| prompt.is_string() || prompt.is_array())?;
    Some(json!({"type":"user","message":{"role":"user","content":content}}))
}
fn claude_started(value: &Value, position: u64) -> Option<Value> {
    if value["type"] != "call-started" || claude_not_said(value) {
        return None;
    }
    let call = call_id(&value["toolUseId"])?;
    let mut row = item(format!("{position}:0"), "tool", &tool_text(value["name"].as_str()?, value.get("input")), Some(&call), false);
    row["started"] = json!(true);
    Some(row)
}
fn said_messages(value: &Value, provider: &str, position: u64) -> Vec<Value> {
    let mut out = Vec::new();
    if provider == "codex" {
        if value["type"] != "response_item" {
            return out;
        }
        let p = &value["payload"];
        let call = call_id(&p["call_id"]);
        match p["type"].as_str() {
            Some("message") => {
                if p["channel"] == "analysis" {
                    return out;
                }
                match p["role"].as_str() {
                    Some("user") => codex_user(&p["content"], position, &mut out),
                    Some("assistant") => {
                        let text = content_text(&p["content"]);
                        if !text.is_empty() {
                            out.push(message("assistant", &text, position, 0));
                        }
                    }
                    _ => {}
                }
            }
            Some("function_call" | "custom_tool_call") => out.push(item(
                format!("{position}:0"),
                "tool",
                &tool_text(
                    p["name"].as_str().unwrap_or("call"),
                    p.get("arguments").or_else(|| p.get("input")),
                ),
                call.as_deref(),
                false,
            )),
            Some("local_shell_call") => out.push(item(
                format!("{position}:0"),
                "tool",
                &tool_text("shell", p.get("action")),
                call.as_deref(),
                false,
            )),
            Some("web_search_call") => out.push(item(
                format!("{position}:0"),
                "tool",
                &tool_text("web_search", p.get("action")),
                call.as_deref(),
                false,
            )),
            Some("function_call_output" | "custom_tool_call_output") => {
                let text = content_text(&p["output"]);
                if !text.is_empty() {
                    let failed = failed_output(&text);
                    out.push(item(format!("{position}:0"), "tool", &text, call.as_deref(), failed));
                }
            }
            _ => {}
        }
        return out;
    }
    if value["isMeta"] == true || claude_not_said(value) {
        return out;
    }
    if value["type"] == "attachment" {
        return claude_said_midway(value).map(|row| said_messages(&row, provider, position)).unwrap_or(out);
    }
    let role = match value["type"].as_str() {
        Some("user") => "user",
        Some("assistant") => "assistant",
        Some("system") => "system",
        _ => return out,
    };
    if value["isCompactSummary"] == true {
        out.push(message("system", "Context compacted.", position, 0));
        return out;
    }
    let content = &value["message"]["content"];
    if let Some(text) = content.as_str() {
        if role == "user" {
            said_items(said(text), position, 0, "Bash", &mut out);
        } else if !text.is_empty() {
            out.push(message(role, text, position, 0));
        }
        return out;
    }
    if let Some(parts) = content.as_array() {
        for (index, part) in parts.iter().enumerate() {
            if out.len() >= 256 {
                out.push(message("system","[More content blocks are omitted from this preview; full content remains in CLI history.]",position,index));
                break;
            }
            match part["type"].as_str() {
                Some("text") => {
                    if let Some(text) = part["text"].as_str().filter(|s| !s.is_empty()) {
                        if role == "user" {
                            said_items(said(text), position, index, "Bash", &mut out);
                        } else {
                            out.push(message(role, text, position, index));
                        }
                    }
                }
                Some("tool_use") => out.push(item(
                    format!("{position}:{index}"),
                    "tool",
                    &tool_text(part["name"].as_str().unwrap_or("call"), part.get("input")),
                    call_id(&part["id"]).as_deref(),
                    false,
                )),
                Some("tool_result") => {
                    let text = content_text(&part["content"]);
                    if !text.is_empty() {
                        out.push(item(format!("{position}:{index}"), "tool", &text,
                            call_id(&part["tool_use_id"]).as_deref(), part["is_error"] == true));
                    }
                }
                Some("image" | "document") => out.push(message(
                    role,
                    "[Attachment retained in the original CLI history.]",
                    position,
                    index,
                )),
                _ => {}
            }
        }
    }
    out
}
struct Record {
    bytes: Vec<u8>,
    end: u64,
    complete: bool,
    oversized: bool,
    eof: bool,
    consumed: usize,
}
fn record(
    reader: &mut BufReader<File>,
    start: u64,
    budget: usize,
    discard: bool,
) -> Result<Record> {
    let mut out = Record {
        bytes: Vec::new(),
        end: start,
        complete: false,
        oversized: discard,
        eof: false,
        consumed: 0,
    };
    let mut skim: Option<Skim> = None;
    while out.consumed < budget {
        let available = reader
            .fill_buf()
            .map_err(|_| "CLI history could not be read.")?;
        if available.is_empty() {
            out.eof = true;
            break;
        }
        let max = available.len().min(budget - out.consumed);
        let used = available[..max]
            .iter()
            .position(|b| *b == b'\n')
            .map(|n| n + 1)
            .unwrap_or(max);
        if !out.oversized {
            // A record that fits is kept as the CLI wrote it; past that it is skimmed from its first byte.
            if skim.is_none() && out.bytes.len() + used > MAX_RECORD_BYTES {
                let mut s = Skim::default();
                let kept = std::mem::take(&mut out.bytes);
                s.feed(&kept, &mut out.bytes);
                skim = Some(s);
            }
            match skim.as_mut() {
                Some(s) => s.feed(&available[..used], &mut out.bytes),
                None => out.bytes.extend_from_slice(&available[..used]),
            }
            if out.bytes.len() > MAX_SKIMMED_BYTES {
                out.oversized = true;
                out.bytes = Vec::new();
            }
        }
        out.complete = available[used - 1] == b'\n';
        reader.consume(used);
        out.consumed += used;
        out.end += used as u64;
        if out.complete {
            break;
        }
    }
    if !out.complete && out.consumed >= MAX_LINE_BYTES {
        out.oversized = true;
    }
    Ok(out)
}
/// Copies one JSON record, keeping each string only to its first `LONG_STRING_BYTES` and marking where it was cut.
/// A string is cut only where a whole character or escape begins, never between the two halves of a `\u` pair, so
/// what comes out is still valid JSON when what went in was.
#[derive(Default)]
struct Skim {
    string: bool,
    kept: usize,
    cut: bool,
    backslash: bool,
    hex_left: u8,
    code: u32,
    high: bool,
}
impl Skim {
    fn feed(&mut self, input: &[u8], out: &mut Vec<u8>) {
        for &b in input {
            if !self.string {
                out.push(b);
                if b == b'"' {
                    *self = Skim { string: true, ..Skim::default() };
                }
                continue;
            }
            if self.hex_left > 0 {
                self.hex_left -= 1;
                self.code = self.code << 4 | (b as char).to_digit(16).unwrap_or(0);
                if self.hex_left == 0 {
                    self.high = (0xD800..0xDC00).contains(&self.code);
                }
            } else if self.backslash {
                self.backslash = false;
                if b == b'u' {
                    self.hex_left = 4;
                    self.code = 0;
                } else {
                    self.high = false;
                }
            } else if b == b'"' {
                if self.cut {
                    out.extend_from_slice(CUT_MARK);
                }
                out.push(b);
                self.string = false;
                continue;
            } else {
                let starts = b & 0xC0 != 0x80 && !(b == b'\\' && self.high);
                if !self.cut && self.kept >= LONG_STRING_BYTES && starts {
                    self.cut = true;
                }
                if b == b'\\' {
                    self.backslash = true;
                } else {
                    self.high = false;
                }
            }
            if !self.cut {
                out.push(b);
                self.kept += 1;
            }
        }
    }
}
pub fn read(input: &Value) -> Result<Value> {
    read_with(&Homes::real()?, input)
}
/// A Claude Code conversation kept in another folder than the CLI's own: a copy of one from another computer.
pub(crate) fn read_claude_in(projects: PathBuf, input: &Value) -> Result<Value> {
    read_with(&Homes { claude: projects, codex: PathBuf::new(), opencode: PathBuf::new() }, input)
}
fn read_with(homes: &Homes, input: &Value) -> Result<Value> {
    let provider = provider(input)?;
    let id = input["id"]
        .as_str()
        .filter(|id| valid_id(provider, id))
        .ok_or("Invalid provider session ID.")?;
    if provider == "opencode" {
        return sql_read(homes, input, id);
    }
    let root = canonical_root(&homes.root(provider))?;
    let found = discover(&root, provider);
    let mut matching = found.files.iter().filter(|c| c.id == id);
    let candidate = matching
        .next()
        .ok_or("Selected CLI session was not found within the bounded history scan.")?;
    if matching.next().is_some() {
        return Err("More than one CLI file has this session ID; select it in the CLI to resolve the ambiguity.".into());
    }
    let meta = header(&root, candidate, provider)?;
    let mut file = open_confined(&root, &candidate.path)?;
    let bind = binding(provider, id, Some(&file));
    let cursor = decode_cursor(input, &bind, "jsonl")?;
    let length = file
        .metadata()
        .map_err(|_| "CLI history is not available.")?
        .len();
    let mut offset = numeric(&cursor, "o", 0, length)?;
    let mut part = numeric(&cursor, "p", 0, 256)? as usize;
    let mut skipping = cursor.get("s").and_then(Value::as_u64);
    let fresh = input.get("cursor").map_or(true, |c| c.is_null() || c.as_str() == Some(""));
    let live = provider == "claude" && input["live"] == true;
    if fresh {
        if let Some(tail) = input.get("tail").and_then(Value::as_u64) {
            if tail > 0 && length > tail {
                offset = length - tail;
                skipping = Some(offset);
            }
        }
    }
    if skipping.is_some_and(|s| s > offset) || (skipping.is_some() && part != 0) {
        return Err("Invalid history cursor.".into());
    }
    if offset > 0 && skipping.is_none() {
        file.seek(SeekFrom::Start(offset - 1))
            .map_err(|_| "Invalid history position.")?;
        let mut last = [0u8];
        file.read_exact(&mut last)
            .map_err(|_| "Invalid history position.")?;
        if last[0] != b'\n' {
            return Err("History cursor is not at a record boundary.".into());
        }
    }
    file.seek(SeekFrom::Start(offset))
        .map_err(|_| "Invalid history position.")?;
    let mut reader = BufReader::with_capacity(8192, file);
    let mut out = Vec::new();
    let mut bytes = 0;
    let mut scanned = 0;
    let mut pending = false;
    while scanned < READ_BYTES && out.len() < MAX_MESSAGES && offset < length {
        let start = offset;
        // The first record of a page may run past the page's budget: one long line (a picture) is read in one go.
        let budget = if scanned == 0 && skipping.is_none() { MAX_LINE_BYTES } else { READ_BYTES - scanned };
        let row = record(&mut reader, start, budget, skipping.is_some())?;
        scanned += row.consumed;
        if skipping.is_some() {
            offset = row.end;
            if row.complete {
                skipping = None;
            } else if row.eof {
                pending = true;
                break;
            }
            continue;
        }
        if !row.complete && !row.oversized {
            pending = row.eof;
            break;
        }
        let parsed = if row.oversized {
            vec![message("system", LARGE_RECORD, start, 0)]
        } else {
            match serde_json::from_slice::<Value>(&row.bytes) {
                Ok(v) => {
                    let recorded = if provider == "claude" {
                        v["sessionId"].as_str()
                    } else if v["type"] == "session_meta" {
                        v["payload"]["id"]
                            .as_str()
                            .or_else(|| v["payload"]["session_id"].as_str())
                    } else {
                        None
                    };
                    if recorded.is_some_and(|recorded| recorded != id) {
                        return Err("CLI record belongs to another session.".into());
                    }
                    let mut rows = messages(&v, provider, start);
                    if live {
                        rows.extend(claude_started(&v, start));
                    }
                    timed(rows, timestamp(v.get("timestamp")))
                }
                Err(_) => Vec::new(),
            }
        };
        if part > parsed.len() {
            return Err("History changed while paging; reload this session.".into());
        }
        let mut stopped = false;
        for item in parsed.iter().skip(part) {
            let cost = serde_json::to_vec(item)
                .map_err(|_| "History could not be encoded.")?
                .len()
                + 1;
            if out.len() >= MAX_MESSAGES || bytes + cost > PAGE_CONTENT_BYTES {
                stopped = true;
                break;
            }
            out.push(item.clone());
            bytes += cost;
            part += 1;
        }
        if stopped {
            break;
        }
        part = 0;
        offset = row.end;
        if !row.complete {
            skipping = Some(start);
            pending = row.eof;
            if pending {
                break;
            }
        }
    }
    let next = encode_cursor(json!({"o":offset,"p":part,"s":skipping}), &bind, "jsonl");
    let title = if provider == "codex" {
        codex_titles(&homes.codex, &HashSet::from([id.to_string()]))
            .remove(id)
            .filter(|s| !s.is_empty())
            .unwrap_or(meta.title)
    } else {
        meta.title
    };
    page(
        json!({"messages":out,"cursor":input.get("cursor").cloned().unwrap_or(Value::Null),"nextCursor":next,"more":!pending&&(offset<length||part>0),"pending":pending,"title":title,"cwd":meta.cwd}),
    )
}
fn sql_table(conn: &rusqlite::Connection, table: &str) -> Result<bool> {
    let mut stmt=conn.prepare("SELECT type,rootpage FROM sqlite_schema WHERE name=?1 LIMIT 2").map_err(|_|"OpenCode schema is unavailable.")?;
    let rows=stmt.query_map([table],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?))).map_err(|_|"OpenCode schema is unavailable.")?.collect::<std::result::Result<Vec<_>,_>>().map_err(|_|"OpenCode schema is unavailable.")?;
    if rows.is_empty(){return Ok(false)}
    if rows.len()!=1||rows[0].0!="table"||rows[0].1<=0{return Err("OpenCode history requires ordinary storage tables, not views or virtual tables.".into())}
    Ok(true)
}
/// The table that lists OpenCode's sessions: `session`, or `session_v2` since OpenCode 2.x renamed it.
fn sql_sessions(conn: &rusqlite::Connection) -> Result<&'static str> {
    if sql_table(conn, "session")? {
        return Ok("session");
    }
    if sql_table(conn, "session_v2")? {
        return Ok("session_v2");
    }
    Err("This OpenCode history schema is not supported.".into())
}
fn sql_new_layout(conn: &rusqlite::Connection, id: &str) -> Result<bool> {
    if !sql_table(conn,"session_message")?{return Ok(false)}
    let mut stmt=conn.prepare("SELECT substr(name,1,129),pk FROM pragma_table_info('session_message') LIMIT 65").map_err(|_|"Unsupported OpenCode session_message schema.")?;
    let columns=stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?))).map_err(|_|"Unsupported OpenCode session_message schema.")?.collect::<std::result::Result<Vec<_>,_>>().map_err(|_|"Unsupported OpenCode session_message schema.")?;
    if columns.len()>64||!["id","session_id","type","seq","time_created","time_updated","data"].iter().all(|name|columns.iter().any(|c|c.0==*name))||!columns.iter().any(|c|c.0=="id"&&c.1==1){return Err("Unsupported OpenCode session_message columns or identity.".into())}
    let present:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM session_message WHERE session_id=?1 LIMIT 1)",[id],|r|r.get(0)).map_err(|_|"OpenCode messages are unavailable.")?;
    Ok(present||!sql_table(conn,"message")?)
}
fn sql_open(homes: &Homes) -> Result<(rusqlite::Connection, File)> {
    let root = canonical_root(&homes.opencode)?;
    let path = root.join("opencode.db");
    let file = open_confined(&root, &path)?;
    for suffix in ["opencode.db-wal", "opencode.db-shm"] {
        let sidecar = root.join(suffix);
        if sidecar.exists() {
            confined(&root, &sidecar)?;
        }
    }
    let conn = rusqlite::Connection::open_with_flags(
        &path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|_| "OpenCode history could not be opened read-only.")?;
    conn.busy_timeout(std::time::Duration::from_millis(150))
        .map_err(|_| "OpenCode history is busy.")?;
    conn.execute_batch("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA cache_size=-1024; PRAGMA mmap_size=0; PRAGMA temp_store=FILE;").map_err(|_|"OpenCode history could not be read safely.")?;
    let session=sql_table(&conn,"session")?||sql_table(&conn,"session_v2")?;let messages=sql_table(&conn,"message")?;let parts=sql_table(&conn,"part")?;let newer=sql_table(&conn,"session_message")?;
    if !session||messages!=parts||(!messages&&!newer){return Err("This OpenCode history schema is not supported.".into());}
    let after = opened_path(&file, &path)?;
    if after != dunce::canonicalize(&path).map_err(|_| "OpenCode file identity changed.")? {
        return Err("OpenCode file identity changed.".into());
    }
    Ok((conn, file))
}
fn sql_list(homes: &Homes, offset: usize, limit: usize, cwd: &str) -> Result<Value> {
    if !homes.opencode.join("opencode.db").exists() {
        return Ok(json!({"entries":[],"more":false,"nextOffset":offset}));
    }
    let (conn, _file_guard) = sql_open(homes)?;
    let sessions=sql_sessions(&conn)?;
    let mut stmt=conn.prepare(&format!("SELECT substr(id,1,129),substr(title,1,480),substr(directory,1,4096),time_created,time_updated FROM {sessions} WHERE parent_id IS NULL AND (?1='' OR lower(rtrim(replace(directory,char(92),'/'),'/'))=?1) ORDER BY time_updated DESC,id LIMIT ?2 OFFSET ?3")).map_err(|_|"This OpenCode history schema is not supported.")?;
    let mut rows = stmt
        .query(rusqlite::params![
            norm_cwd(cwd),
            (limit + 1) as i64,
            offset as i64
        ])
        .map_err(|_| "OpenCode history is busy or unavailable.")?;
    let mut entries = Vec::new();
    let mut scanned = 0;
    let mut more = false;
    let mut entry_bytes = 0;
    while let Some(row) = rows
        .next()
        .map_err(|_| "OpenCode history could not be read.")?
    {
        if scanned == limit {
            more = true;
            break;
        }
        scanned += 1;
        let id: String = row
            .get(0)
            .map_err(|_| "Invalid OpenCode session metadata.")?;
        if !valid_id("opencode", &id) {
            continue;
        }
        let entry = json!({"id":id,"provider":"opencode","title":clean(&row.get::<_,String>(1).unwrap_or_default(),480,false),"cwd":clean(&row.get::<_,String>(2).unwrap_or_default(),4096,false),"createdAt":row.get::<_,i64>(3).unwrap_or(0),"updatedAt":row.get::<_,i64>(4).unwrap_or(0)});
        let cost = serde_json::to_vec(&entry)
            .map_err(|_| "History could not be encoded.")?
            .len()
            + 1;
        if entry_bytes + cost > PAGE_CONTENT_BYTES {
            scanned -= 1;
            more = true;
            break;
        }
        entry_bytes += cost;
        entries.push(entry);
    }
    page(
        json!({"entries":entries,"more":more&&offset+scanned<MAX_SQL_OFFSET as usize,"nextOffset":offset+scanned,"truncated":more&&offset+scanned>=MAX_SQL_OFFSET as usize}),
    )
}
/// The model an OpenCode answer came from, as `provider/model`, and the variant (its reasoning effort) when one was set.
fn sql_answered_by(model:&Value)->Option<(String,Option<String>)>{
    let named=|v:&Value|v.as_str().map(|s|clean(s.trim(),128,false)).filter(|s|!s.is_empty()&&!s.starts_with('<'));
    let id=named(&model["id"]).or_else(||named(&model["modelID"]))?;
    let full=match named(&model["providerID"]){Some(provider)=>format!("{provider}/{id}"),None=>id};
    Some((full,named(&model["variant"])))
}
/// OpenCode 2.4 keeps an answer's parts in `session_part` and leaves the message's own `content` empty.
/// This puts them back where the reader looks: the message as it was, with its parts as its content.
fn sql_with_parts(conn:&rusqlite::Connection,session:&str,message:&str,raw:Vec<u8>)->Vec<u8>{
    if raw.len()>MAX_RECORD_BYTES{return raw}
    let Ok(mut data)=serde_json::from_slice::<Value>(&raw)else{return raw};
    if !data.is_object()||!data["content"].as_array().is_some_and(|parts|parts.is_empty()){return raw}
    let Ok(mut stmt)=conn.prepare_cached("SELECT substr(CAST(data AS BLOB),1,65537) FROM session_part WHERE session_id=?1 AND message_id=?2 ORDER BY ordinal LIMIT 1025")else{return raw};
    let Ok(rows)=stmt.query_map([session,message],|r|r.get::<_,Vec<u8>>(0))else{return raw};
    let mut parts=Vec::new();let mut used=raw.len();
    for part in rows{
        let Ok(part)=part else{return raw};
        if part.len()>65536||used+part.len()>MAX_RECORD_BYTES-1024{parts.push(json!({"type":"text","text":LARGE_RECORD}));if used+part.len()>MAX_RECORD_BYTES-1024{break}continue}
        used+=part.len();
        if let Ok(value)=serde_json::from_slice::<Value>(&part){parts.push(value);}
    }
    if parts.is_empty(){return raw}
    data["content"]=Value::Array(parts);
    serde_json::to_vec(&data).unwrap_or(raw)
}
fn sql_new_items(kind:&str,raw:&[u8],id:&str)->Vec<Value>{
    let item=|part:usize,role:&str,text:String|json!({"id":format!("{id}:{part}"),"role":role,"text":text});
    if raw.len()>MAX_RECORD_BYTES{return vec![item(0,"system",LARGE_RECORD.into())]}
    let Ok(data)=serde_json::from_slice::<Value>(raw)else{return vec![item(0,"system","[Invalid provider message omitted.]".into())]};
    let mut out=Vec::new();
    match kind{
        "synthetic"=>{},
        "user"|"system"=>{
            let raw=data["text"].as_str().unwrap_or("");
            let mut text=if kind=="user"{said(raw).into_iter().filter_map(|s|match s{transcript::Said::Human(t)=>Some(t),_=>None}).collect::<Vec<_>>().join("\n")}else{raw.to_string()};
            text=if text.is_empty(){text}else{text_preview(&text)};
            if kind=="user"&&data["files"].as_array().is_some_and(|a|!a.is_empty()){text.push_str("\n[Attachments retained in the original CLI history.]");}
            if !text.is_empty(){out.push(item(0,if kind=="user"{"user"}else{"system"},text));}
        },
        "assistant"=>if let Some(parts)=data["content"].as_array(){
            for (i,part) in parts.iter().take(1024).enumerate(){
                match part["type"].as_str(){
                    Some("text")=>if let Some(text)=part["text"].as_str().filter(|s|!s.is_empty()){out.push(item(i,"assistant",text_preview(text)));},
                    Some("tool")=>{
                        let state=&part["state"];let mut text=content_text(&state["content"]);
                        if text.is_empty(){text=state["error"]["message"].as_str().map(text_preview).unwrap_or_default();}
                        if text.is_empty(){text=state.get("input").map(|v|if let Some(s)=v.as_str(){text_preview(s)}else{text_preview(&v.to_string())}).unwrap_or_default();}
                        if state["attachments"].as_array().is_some_and(|a|!a.is_empty())||state["content"].as_array().is_some_and(|a|a.iter().any(|v|v["type"]=="file")){text.push_str("\n[Attachments retained in the original CLI history.]");}
                        out.push(item(i,"tool",tool_text(part["name"].as_str().unwrap_or("call"),Some(&json!(text)))));
                    },
                    _=>{},
                }
            }
            if parts.len()>1024{out.push(item(1024,"system","[Additional message parts omitted from this preview.]".into()));}
            if let Some((model,effort))=sql_answered_by(&data["model"]){
                for row in &mut out{row["model"]=json!(model);if let Some(effort)=&effort{row["effort"]=json!(effort);}}
            }
        },
        "shell"=>out.push(item(0,"tool",format!("Recorded shell command (not executed):\n{}\n{}",data["command"].as_str().map(text_preview).unwrap_or_default(),data["output"].as_str().map(text_preview).unwrap_or_default()))),
        "compaction"=>out.push(item(0,"system",format!("Conversation summary:\n{}",data["summary"].as_str().map(text_preview).unwrap_or_default()))),
        "agent-switched"=>out.push(item(0,"system",format!("Agent changed: {}",clean(data["agent"].as_str().unwrap_or(""),256,false)))),
        "model-switched"=>out.push(item(0,"system","Model changed in the saved conversation.".into())),
        _=>out.push(item(0,"system","[Unrecognized provider message retained in the original CLI history.]".into())),
    }
    out
}
fn sql_read_new(conn:&rusqlite::Connection,input:&Value,id:&str,meta:&(String,String))->Result<Value>{
    let bind=binding("opencode",id,None);let cursor=decode_cursor(input,&bind,"sql-session-message")?;
    let mut seq=numeric(&cursor,"s",0,i64::MAX as u64)? as i64;let mut mid=cursor["m"].as_str().unwrap_or("").to_string();let mut part=numeric(&cursor,"p",0,1025)? as usize;let mut witness=cursor["h"].as_str().unwrap_or("").to_string();
    if mid.len()>128||!mid.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_')||(part>0&&witness.is_empty())||!witness.is_empty()&&(witness.len()!=64||!witness.bytes().all(|b|b.is_ascii_hexdigit())){return Err("Invalid OpenCode history cursor.".into())}
    let mut stmt=conn.prepare("SELECT seq,substr(id,1,129),substr(type,1,65),substr(CAST(data AS BLOB),1,262145),time_created FROM session_message WHERE session_id=?1 AND ((seq,id)>(?2,?3) OR (?4>0 AND (seq,id)=(?2,?3))) ORDER BY seq,id LIMIT 129").map_err(|_|"Unsupported OpenCode session_message schema.")?;
    let mut rows=stmt.query(rusqlite::params![id,seq,mid,if witness.is_empty(){0}else{1}]).map_err(|_|"OpenCode history is unavailable.")?;
    let(mut out,mut used,mut scanned,mut read_bytes,mut more)=(Vec::new(),0,0,0,false);
    let parted=sql_table(conn,"session_part")?;
    while let Some(row)=rows.next().map_err(|_|"OpenCode history could not be read.")?{
        if scanned>=128||out.len()>=MAX_MESSAGES{more=true;break}
        let row_seq:i64=row.get(0).map_err(|_|"Invalid OpenCode message sequence.")?;let row_id:String=row.get(1).map_err(|_|"Invalid OpenCode message identity.")?;let kind:String=row.get(2).map_err(|_|"Invalid OpenCode message type.")?;let raw:Vec<u8>=row.get(3).map_err(|_|"Invalid OpenCode message data.")?;
        if row_seq<0||row_id.is_empty()||row_id.len()>128||!row_id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_')||kind.len()>64{return Err("Unsupported OpenCode message identity.".into())}
        if scanned>0&&read_bytes+raw.len()>READ_BYTES{more=true;break}read_bytes+=raw.len();scanned+=1;
        let mut hash=Sha256::new();hash.update(kind.as_bytes());hash.update(&raw);let revision:String=hash.finalize().iter().map(|b|format!("{b:02x}")).collect();
        if !witness.is_empty()&&(row_seq!=seq||row_id!=mid||revision!=witness){return Err("OpenCode message changed between preview pages; reopen the conversation.".into())}
        let raw=if parted&&kind=="assistant"{sql_with_parts(conn,id,&row_id,raw)}else{raw};
        let written=row.get::<_,Option<i64>>(4).ok().flatten().unwrap_or(0);
        let items=timed(sql_new_items(&kind,&raw,&row_id),written);if part>items.len(){return Err("Invalid OpenCode message-part cursor.".into())}
        let mut next=part;
        for item in items.into_iter().skip(part){let cost=serde_json::to_vec(&item).map_err(|_|"History could not be encoded.")?.len()+1;if out.len()>=MAX_MESSAGES||used+cost>PAGE_CONTENT_BYTES{more=true;break}used+=cost;out.push(item);next+=1;}
        if more{seq=row_seq;mid=row_id;part=next;witness=revision;break}
        seq=row_seq;mid=row_id;part=0;witness.clear();
    }
    if !witness.is_empty()&&scanned==0{return Err("OpenCode message disappeared between preview pages; reopen the conversation.".into())}
    let next=encode_cursor(json!({"s":seq,"m":mid,"p":part,"h":witness}),&bind,"sql-session-message");
    page(json!({"messages":out,"cursor":input.get("cursor").cloned().unwrap_or(Value::Null),"nextCursor":next,"more":more,"title":clean(&meta.0,480,false),"cwd":clean(&meta.1,4096,false),"storageFormat":"session_message"}))
}
fn sql_read(homes: &Homes, input: &Value, id: &str) -> Result<Value> {
    let (conn, _file_guard) = sql_open(homes)?;
    conn.execute_batch("BEGIN").map_err(|_|"OpenCode history is busy.")?;
    sql_read_from(&conn,input,id)
}
fn sql_read_from(conn:&rusqlite::Connection,input:&Value,id:&str)->Result<Value>{
    let sessions=sql_sessions(conn)?;
    let meta:(String,String)=conn.query_row(&format!("SELECT substr(COALESCE(title,''),1,480),substr(COALESCE(directory,''),1,4096) FROM {sessions} WHERE id=?1 AND parent_id IS NULL"),[id],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|_|"Selected OpenCode session was not found.")?;
    if sql_new_layout(&conn,id)?{return sql_read_new(&conn,input,id,&meta)}
    let bind = binding("opencode", id, None);
    let cursor = decode_cursor(input, &bind, "sql")?;
    let mut at = numeric(&cursor, "t", 0, i64::MAX as u64)? as i64;
    let mut mid = cursor["m"].as_str().unwrap_or("").to_string();
    let mut pid = cursor["p"].as_str().unwrap_or("").to_string();
    if [mid.as_str(), pid.as_str()]
        .iter()
        .any(|s| s.len() > 128 || !s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'))
    {
        return Err("Invalid OpenCode history cursor.".into());
    }
    let mut stmt=conn.prepare("SELECT m.time_created,substr(m.id,1,129),substr(p.id,1,129),substr(CAST(m.data AS BLOB),1,65537),substr(CAST(p.data AS BLOB),1,262145) FROM message m JOIN part p ON p.message_id=m.id AND p.session_id=m.session_id WHERE m.session_id=?1 AND (m.time_created,m.id,p.id)>(?2,?3,?4) ORDER BY m.time_created,m.id,p.id LIMIT 129").map_err(|_|"This OpenCode history schema is not supported.")?;
    let mut rows = stmt
        .query(rusqlite::params![id, at, mid, pid])
        .map_err(|_| "OpenCode history is busy or unavailable.")?;
    let mut out = Vec::new();
    let mut used = 0;
    let mut scanned = 0;
    let mut read_bytes = 0;
    let mut more = false;
    while let Some(row) = rows
        .next()
        .map_err(|_| "OpenCode history could not be read.")?
    {
        if scanned >= 128 || out.len() >= MAX_MESSAGES {
            more = true;
            break;
        }
        let row_at: i64 = row
            .get(0)
            .map_err(|_| "Invalid OpenCode message metadata.")?;
        let row_mid: String = row
            .get(1)
            .map_err(|_| "Invalid OpenCode message metadata.")?;
        let row_pid: String = row
            .get(2)
            .map_err(|_| "Invalid OpenCode message metadata.")?;
        if [row_mid.as_str(), row_pid.as_str()]
            .iter()
            .any(|s| s.len() > 128 || !s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'))
        {
            return Err("Unsupported OpenCode message identity.".into());
        }
        let raw_message: Vec<u8> = row.get(3).map_err(|_| "Invalid OpenCode message.")?;
        let raw_part: Vec<u8> = row.get(4).map_err(|_| "Invalid OpenCode message part.")?;
        if scanned > 0 && read_bytes + raw_message.len() + raw_part.len() > READ_BYTES {
            more = true;
            break;
        }
        read_bytes += raw_message.len() + raw_part.len();
        let message_data = serde_json::from_slice::<Value>(&raw_message).unwrap_or(Value::Null);
        let role = match message_data["role"].as_str() {
            Some("user") => "user",
            Some("assistant") => "assistant",
            _ => "system",
        };
        let mut item = None;
        if raw_part.len() > MAX_RECORD_BYTES || raw_message.len() > HEAD_BYTES {
            item = Some(json!({"id":row_pid,"role":"system","text":LARGE_RECORD}));
        } else if let Ok(part) = serde_json::from_slice::<Value>(&raw_part) {
            match part["type"].as_str() {
                Some("text") if part["ignored"] != true && part["synthetic"] != true => {
                    if let Some(text) = part["text"].as_str().filter(|s| !s.is_empty()) {
                        let shown = if role == "user" {
                            said(text).into_iter().filter_map(|s| match s { transcript::Said::Human(t) => Some(t), _ => None }).collect::<Vec<_>>().join("\n")
                        } else { text.to_string() };
                        if !shown.is_empty() {
                            item = Some(json!({"id":row_pid,"role":role,"text":text_preview(&shown)}));
                        }
                    }
                }
                Some("tool") => {
                    let state = &part["state"];
                    let body = state
                        .get("output")
                        .or_else(|| state.get("error"))
                        .or_else(|| state.get("input"));
                    item = Some(
                        json!({"id":row_pid,"role":"tool","text":text_preview(&tool_text(part["tool"].as_str().unwrap_or("call"),body))}),
                    );
                }
                Some("file") => {
                    item = Some(
                        json!({"id":row_pid,"role":role,"text":"[Attachment retained in the original CLI history.]"}),
                    )
                }
                _ => {}
            }
        }
        if let Some(item) = item.and_then(|item| timed(vec![item], row_at).pop()) {
            let cost = serde_json::to_vec(&item)
                .map_err(|_| "History could not be encoded.")?
                .len()
                + 1;
            if used + cost > PAGE_CONTENT_BYTES {
                more = true;
                break;
            }
            used += cost;
            out.push(item);
        }
        scanned += 1;
        at = row_at;
        mid = row_mid;
        pid = row_pid;
    }
    drop(rows);
    drop(stmt);
    let next = encode_cursor(json!({"t":at,"m":mid,"p":pid}), &bind, "sql");
    page(
        json!({"messages":out,"cursor":input.get("cursor").cloned().unwrap_or(Value::Null),"nextCursor":next,"more":more,"title":clean(&meta.0,480,false),"cwd":clean(&meta.1,4096,false)}),
    )
}
#[cfg(test)]
const OPENCODE_NEW_FIXTURE_SQL:&str="CREATE TABLE session_message(id TEXT PRIMARY KEY,session_id TEXT NOT NULL,type TEXT NOT NULL,seq INTEGER NOT NULL,time_created INTEGER NOT NULL,time_updated INTEGER NOT NULL,data TEXT NOT NULL);CREATE UNIQUE INDEX session_message_seq ON session_message(session_id,seq);CREATE TABLE session_input(id TEXT PRIMARY KEY,session_id TEXT NOT NULL,prompt TEXT NOT NULL,delivery TEXT NOT NULL,admitted_seq INTEGER NOT NULL,promoted_seq INTEGER,time_created INTEGER NOT NULL);CREATE TABLE session_context_epoch(session_id TEXT PRIMARY KEY,baseline TEXT NOT NULL,snapshot TEXT NOT NULL,baseline_seq INTEGER NOT NULL);CREATE TABLE todo(session_id TEXT NOT NULL,position INTEGER NOT NULL,content TEXT,status TEXT,PRIMARY KEY(session_id,position));";
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    const A: &str = "11111111-2222-3333-4444-555555555555";
    const B: &str = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    struct Scratch {
        root: PathBuf,
        homes: Homes,
    }
    impl Scratch {
        fn new() -> Self {
            static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
            let root = std::env::temp_dir().join(format!(
                "spale-provider-history-{}-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos(),
                NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
            ));
            let homes = Homes {
                claude: root.join("claude"),
                codex: root.join("codex"),
                opencode: root.join("opencode"),
            };
            for path in [
                &homes.claude,
                &homes.codex.join("sessions"),
                &homes.opencode,
            ] {
                std::fs::create_dir_all(path).unwrap();
            }
            Self { root, homes }
        }
        fn log(&self, provider: &str, id: &str, rows: &[Value]) -> PathBuf {
            let dir = if provider == "claude" {
                self.homes.claude.join("D--fixture")
            } else {
                self.homes.codex.join("sessions/2026/09/06")
            };
            std::fs::create_dir_all(&dir).unwrap();
            let path = dir.join(if provider == "claude" {
                format!("{id}.jsonl")
            } else {
                format!("rollout-2026-09-06T00-00-00-{id}.jsonl")
            });
            let mut file = File::create(&path).unwrap();
            if provider == "codex" {
                writeln!(file,"{}",json!({"type":"session_meta","payload":{"id":id,"cwd":"D:/fixture","timestamp":"2026-09-06T00:00:00Z"}})).unwrap();
            }
            for value in rows {
                writeln!(file, "{value}").unwrap();
            }
            path
        }
        fn sql(&self) -> rusqlite::Connection {
            let c = rusqlite::Connection::open(self.homes.opencode.join("opencode.db")).unwrap();
            c.execute_batch("CREATE TABLE session(id TEXT PRIMARY KEY,parent_id TEXT,title TEXT,directory TEXT,time_created INTEGER,time_updated INTEGER);CREATE TABLE message(id TEXT PRIMARY KEY,session_id TEXT,time_created INTEGER,data TEXT);CREATE TABLE part(id TEXT PRIMARY KEY,message_id TEXT,session_id TEXT,data TEXT);CREATE INDEX msg_session ON message(session_id,time_created,id);CREATE INDEX part_message ON part(message_id,id);").unwrap();
            c
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            if let (Ok(path), Ok(temp)) = (
                self.root.canonicalize(),
                std::env::temp_dir().canonicalize(),
            ) {
                if path.starts_with(&temp)
                    && path
                        .file_name()
                        .unwrap()
                        .to_string_lossy()
                        .starts_with("spale-provider-history-")
                {
                    let _ = std::fs::remove_dir_all(path);
                }
            }
        }
    }
    fn claude(role: &str, content: Value) -> Value {
        json!({"type":role,"sessionId":A,"cwd":"D:/fixture","timestamp":"2026-09-06T00:00:00Z","message":{"content":content}})
    }
    fn codex(role: &str, text: &str) -> Value {
        json!({"type":"response_item","payload":{"type":"message","role":role,"content":[{"type":"input_text","text":text}]}})
    }
    fn codex_parts(role: &str, texts: &[&str]) -> Value {
        json!({"type":"response_item","payload":{"type":"message","role":role,"content":texts.iter().map(|t|json!({"type":"input_text","text":t})).collect::<Vec<_>>()}})
    }
    fn visible(page: &Value) -> Vec<(String, String)> {
        page["messages"].as_array().unwrap().iter()
            .map(|m| (m["role"].as_str().unwrap().to_string(), m["text"].as_str().unwrap().to_string())).collect()
    }
    #[test]
    fn codex_rollout_shows_only_the_conversation_not_the_clis_injected_context() {
        let s = Scratch::new();
        let prefixes = (0..400).map(|n| format!("- [\"node\", \"scripts/check-{n}.ts\"]")).collect::<Vec<_>>().join("\n");
        let permissions = format!("<permissions instructions>\nFilesystem sandboxing defines which files can be read or written.\n\n[\"git\", \"pull\"]\n\n[\"tee\", \"output.txt\"]\nApproved command prefixes\nThe following prefix rules have already been approved: - [\"git\", \"status\", \"--short\"]\n{prefixes}\n</permissions instructions>");
        let environment = "<environment_context>\n  <current_date>2026-11-01</current_date>\n  <timezone>Europe/Belgrade</timezone>\n  <filesystem><workspace_roots><root>D:\\fixture</root></workspace_roots><permission_profile type=\"managed\"><file_system type=\"restricted\"><entry access=\"write\"><path>D:\\fixture</path></entry></file_system></permission_profile></filesystem>\n</environment_context>";
        s.log("codex", A, &[
            json!({"type":"event_msg","payload":{"type":"task_started"}}),
            json!({"type":"response_item","payload":{"type":"additional_tools","role":"developer"}}),
            codex_parts("developer", &["You are Codex, an agent based on GPT-6."]),
            codex_parts("developer", &["<skills_instructions>\n## Skills\n</skills_instructions>", &permissions, "<collaboration_mode># Collaboration Mode: Default</collaboration_mode>"]),
            codex_parts("user", &["# AGENTS.md instructions for D:\\fixture\n\n<INSTRUCTIONS>\n## Windows command execution\n</INSTRUCTIONS>", environment]),
            json!({"type":"turn_context","payload":{"cwd":"D:/fixture"}}),
            codex_parts("user", &["Fix the failing check"]),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"Fix the failing check"}}),
            codex_parts("assistant", &["Looking at it."]),
            json!({"type":"response_item","payload":{"type":"function_call","name":"exec_command","call_id":"call_1","arguments":"{\"cmd\":\"git status --short\",\"workdir\":\"D:\\\\fixture\"}"}}),
            json!({"type":"response_item","payload":{"type":"function_call_output","call_id":"call_1","output":"Exit code: 0\nWall time: 0.1 seconds\nOutput:\n M src/a.rs\n"}}),
            json!({"type":"response_item","payload":{"type":"custom_tool_call","name":"exec","call_id":"call_2","input":"text(await tools.exec_command({cmd:\"npm test\",tty:true}));\n"}}),
            json!({"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"call_2","output":[{"type":"input_text","text":"Script failed\nWall time 0.2 seconds\nOutput:\n"},{"type":"input_text","text":"1 failing"}]}}),
            codex_parts("developer", &[&permissions]),
            codex_parts("user", &[environment]),
            codex_parts("user", &["<turn_aborted>\nThe user interrupted the previous turn on purpose.\n</turn_aborted>"]),
            codex_parts("user", &["Why does <environment_context> show up in the GUI?"]),
            codex_parts("user", &["<user_shell_command>\n<command>\ngit log -1\n</command>\n<result>\nExit code: 128\nOutput:\nfatal: bad revision\n</result>\n</user_shell_command>"]),
            codex_parts("user", &["\n# Files mentioned by the user:\n\n## plan.md: D:/fixture/plan.md\n\n## My request:\nis this right"]),
        ]);
        let page = read_with(&s.homes, &json!({"provider":"codex","id":A})).unwrap();
        assert_eq!(visible(&page), vec![
            ("user".into(), "Fix the failing check".into()),
            ("assistant".into(), "Looking at it.".into()),
            ("tool".into(), "Tool: exec_command\n{\"cmd\":\"git status --short\",\"workdir\":\"D:\\\\fixture\"}".into()),
            ("tool".into(), "Exit code: 0\nWall time: 0.1 seconds\nOutput:\n M src/a.rs\n".into()),
            ("tool".into(), "Tool: exec\ntext(await tools.exec_command({cmd:\"npm test\",tty:true}));\n".into()),
            ("tool".into(), "Script failed\nWall time 0.2 seconds\nOutput:\n\n1 failing".into()),
            ("user".into(), "Why does <environment_context> show up in the GUI?".into()),
            ("tool".into(), "Tool: shell\n{\"command\":\"git log -1\"}".into()),
            ("tool".into(), "Exit code: 128\nOutput:\nfatal: bad revision".into()),
            ("user".into(), "is this right".into()),
        ]);
        let m = page["messages"].as_array().unwrap();
        assert_eq!((m[2]["callId"].as_str(), m[3]["callId"].as_str()), (Some("call_1"), Some("call_1")));
        assert_eq!((m[3].get("failed"), m[5]["failed"].as_bool(), m[8]["failed"].as_bool()), (None, Some(true), Some(true)));
        assert_eq!(m[7]["callId"], m[8]["callId"]);
        let encoded = page.to_string();
        for injected in ["permissions instructions", "Approved command prefixes", "[\\\"git\\\", \\\"status\\\"", "current_date", "AGENTS.md", "turn_aborted", "You are Codex", "skills_instructions", "Preview shortened", "Files mentioned"] {
            assert!(!encoded.contains(injected), "{injected} leaked: {encoded}");
        }
        assert_eq!(list_with(&s.homes, &json!({"provider":"codex"})).unwrap()["entries"][0]["title"], "Fix the failing check");
        let mut input = json!({"provider":"codex","id":A});
        let mut seen = Vec::new();
        for _ in 0..40 {
            let p = read_with(&s.homes, &input).unwrap();
            seen.extend(visible(&p));
            if p["more"] == false { break; }
            input["cursor"] = p["nextCursor"].clone();
        }
        assert_eq!(seen, visible(&page));
    }
    #[test]
    fn claude_transcript_hides_bookkeeping_and_keeps_what_the_person_typed() {
        let s = Scratch::new();
        let line = |extra: Value| { let mut v = json!({"sessionId":A,"cwd":"D:/fixture","timestamp":"2026-11-01T10:00:00Z"}); for (k, val) in extra.as_object().unwrap() { v[k] = val.clone(); } v };
        let user = |content: Value| line(json!({"type":"user","message":{"role":"user","content":content}}));
        s.log("claude", A, &[
            line(json!({"type":"user","isMeta":true,"message":{"role":"user","content":"<local-command-caveat>Caveat: The messages below were generated by the user while running local commands. DO NOT respond to these messages.</local-command-caveat>"}})),
            user(json!("<command-name>/model</command-name>\n            <command-message>model</command-message>\n            <command-args></command-args>")),
            user(json!("<local-command-stdout>Set model to Opus 5.5</local-command-stdout>")),
            line(json!({"type":"user","origin":{"kind":"human"},"message":{"role":"user","content":[{"type":"text","text":"Build the GUI"},{"type":"text","text":"<system-reminder>\nThe todo list is empty.\n</system-reminder>"}]}})),
            line(json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Checking the tree."},{"type":"tool_use","id":"toolu_01","name":"Bash","input":{"command":"git status --short","description":"Show status"}}]}})),
            user(json!([{"type":"tool_result","tool_use_id":"toolu_01","is_error":true,"content":"fatal: not a git repository"}])),
            line(json!({"type":"user","origin":{"kind":"task-notification","producer":"session-task"},"message":{"role":"user","content":"<task-notification>\n<task-id>a9e4</task-id>\n<status>completed</status>\n</task-notification>"}})),
            line(json!({"type":"user","origin":{"kind":"peer","from":"a4ad"},"message":{"role":"user","content":"Another Claude session sent a message:\n<agent-message from=\"a4ad\">report</agent-message>"}})),
            line(json!({"type":"user","isSidechain":true,"message":{"role":"user","content":"Explore the repo for the legal gate"}})),
            line(json!({"type":"user","isCompactSummary":true,"isVisibleInTranscriptOnly":true,"message":{"role":"user","content":"This session is being continued from a previous conversation that ran out of context.\n\n<system-reminder>\nsummary\n</system-reminder>"}})),
            user(json!("<bash-input>ls</bash-input>")),
            user(json!("<bash-stdout>a.txt</bash-stdout><bash-stderr></bash-stderr>")),
            user(json!("Caveat: The messages below were generated by the user while running local commands. DO NOT respond.")),
            user(json!([{"type":"text","text":"Why does <system-reminder> show in the chat?"}])),
        ]);
        let page = read_with(&s.homes, &json!({"provider":"claude","id":A})).unwrap();
        assert_eq!(visible(&page), vec![
            ("user".into(), "/model".into()),
            ("system".into(), "".into()),
            ("user".into(), "Build the GUI".into()),
            ("assistant".into(), "Checking the tree.".into()),
            ("tool".into(), "Tool: Bash\n{\"command\":\"git status --short\",\"description\":\"Show status\"}".into()),
            ("tool".into(), "fatal: not a git repository".into()),
            ("system".into(), "Context compacted.".into()),
            ("tool".into(), "Tool: Bash\n{\"command\":\"ls\"}".into()),
            ("tool".into(), "a.txt".into()),
            ("user".into(), "Why does <system-reminder> show in the chat?".into()),
        ]);
        let m = page["messages"].as_array().unwrap();
        assert_eq!(m[1]["set"], json!({"model":"Opus 5.5","saved":false}), "what the typed command set is kept, without the words around it");
        assert!(m.iter().filter(|row| row.get("set").is_some()).count() == 1 && m[1].get("model").is_none());
        assert_eq!((m[4]["callId"].as_str(), m[5]["callId"].as_str(), m[5]["failed"].as_bool()), (Some("toolu_01"), Some("toolu_01"), Some(true)));
        let encoded = page.to_string();
        for injected in ["todo list is empty", "Set model to", "task-notification", "Another Claude session", "Explore the repo", "being continued", "Caveat:", "local-command"] {
            assert!(!encoded.contains(injected), "{injected} leaked: {encoded}");
        }
        assert_eq!(page["title"], "Build the GUI");
    }
    #[test]
    fn opencode_synthetic_text_is_not_said() {
        let s = Scratch::new();
        let c = new_sql(&s);
        new_message(&c, "msg_user", 0, "user", json!({"text":"Kept question"}));
        new_message(&c, "msg_synthetic", 1, "synthetic", json!({"text":"Continue if you have next steps"}));
        new_message(&c, "msg_reminder", 2, "user", json!({"text":"<system-reminder>\nPlan mode is active.\n</system-reminder>"}));
        drop(c);
        let p = read_with(&s.homes, &json!({"provider":"opencode","id":"ses_one"})).unwrap();
        assert_eq!(visible(&p), vec![("user".to_string(), "Kept question".to_string())]);
        let s = Scratch::new();
        let c = s.sql();
        c.execute_batch("INSERT INTO session VALUES('ses_one',NULL,'Legacy','D:/fixture',1,2);INSERT INTO message VALUES('msg_0','ses_one',1,'{\"role\":\"user\"}');").unwrap();
        c.execute("INSERT INTO part VALUES('prt_0','msg_0','ses_one',?1)", [json!({"type":"text","text":"Read this file"}).to_string()]).unwrap();
        c.execute("INSERT INTO part VALUES('prt_1','msg_0','ses_one',?1)", [json!({"type":"text","synthetic":true,"text":"Called the Read tool with the following input: {}"}).to_string()]).unwrap();
        drop(c);
        let p = read_with(&s.homes, &json!({"provider":"opencode","id":"ses_one"})).unwrap();
        assert_eq!(visible(&p), vec![("user".to_string(), "Read this file".to_string())]);
    }
    #[test]
    fn provider_ids_and_paths_are_not_interchangeable() {
        let s = Scratch::new();
        s.log("claude", A, &[claude("user", json!("Only Claude"))]);
        assert!(read_with(&s.homes, &json!({"provider":"codex","id":A})).is_err());
        for id in ["../credentials", "C:/secret.json", "ses_x' OR 1=1--"] {
            assert!(read_with(&s.homes, &json!({"provider":"claude","id":id})).is_err());
        }
        for provider in ["kimi", "unknown", "../claude"] {
            assert!(list_with(&s.homes, &json!({"provider":provider}))
                .unwrap_err()
                .contains("not supported"));
        }
        assert!(list_with(&s.homes, &json!({"provider":"claude","limit":1000000})).is_err());
    }
    #[test]
    fn exact_header_identity_is_required() {
        let s = Scratch::new();
        let path = s.log("claude", B, &[claude("user", json!("Wrong session"))]);
        assert!(read_with(&s.homes, &json!({"provider":"claude","id":B}))
            .unwrap_err()
            .contains("identity"));
        assert!(path.exists());
        assert_eq!(
            list_with(&s.homes, &json!({"provider":"claude"})).unwrap()["entries"],
            json!([])
        );
    }
    #[test]
    fn claude_keeps_user_assistant_and_tool_roles_without_reasoning() {
        let s = Scratch::new();
        s.log("claude",A,&[claude("user",json!("Build the GUI")),claude("assistant",json!([{"type":"text","text":"I will inspect it"},{"type":"tool_use","name":"read_file","input":{"path":"src/main.rs"}},{"type":"thinking","thinking":"hidden"}])),claude("user",json!([{"type":"tool_result","content":"file body"}]))]);
        let page = read_with(&s.homes, &json!({"provider":"claude","id":A})).unwrap();
        let roles: Vec<_> = page["messages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["role"].as_str().unwrap())
            .collect();
        assert_eq!(roles, vec!["user", "assistant", "tool", "tool"]);
        assert_eq!(page["title"], "Build the GUI");
        assert!(!page.to_string().contains("hidden"));
        assert_eq!(page["more"], false);
    }
    #[test]
    fn replies_name_the_model_that_gave_them() {
        let reply = json!({"type":"assistant","sessionId":A,"message":{"role":"assistant","model":"claude-sonnet-5-5","content":[{"type":"text","text":"Done"},{"type":"tool_use","name":"Bash","input":{}}]}});
        let said = messages(&reply, "claude", 4);
        assert_eq!(said.len(), 2);
        assert!(said.iter().all(|m| m["model"] == "claude-sonnet-5-5" && m.get("effort").is_none()));
        let effortful = json!({"type":"assistant","sessionId":A,"effort":"xhigh","perTurnEffort":"xhigh","message":{"role":"assistant","model":"claude-fable-5-2","content":[{"type":"text","text":"Done"}]}});
        assert_eq!(messages(&effortful, "claude", 9), vec![json!({"id":"9:0","role":"assistant","text":"Done","model":"claude-fable-5-2","effort":"xhigh"})], "Claude Code writes the effort of each answer beside it");
        let synthetic = json!({"type":"assistant","message":{"role":"assistant","model":"<synthetic>","content":"API Error"}});
        assert!(messages(&synthetic, "claude", 5)[0].get("model").is_none());
        let typed = json!({"type":"user","message":{"role":"user","model":"claude-sonnet-5-5","content":"hi"}});
        assert!(messages(&typed, "claude", 6).iter().all(|m| m.get("model").is_none()));
        let turn = json!({"type":"turn_context","payload":{"cwd":"D:/fixture","model":"gpt-6.2-astra","effort":"xhigh"}});
        let marker = messages(&turn, "codex", 7);
        assert_eq!(marker, vec![json!({"id":"7:0","role":"system","text":"","model":"gpt-6.2-astra","effort":"xhigh"})]);
        assert!(messages(&json!({"type":"turn_context","payload":{"cwd":"D:/fixture"}}), "codex", 8).is_empty());
        assert!(messages(&turn, "claude", 9).is_empty());
    }
    #[test]
    fn each_row_says_when_the_cli_wrote_it() {
        let s = Scratch::new();
        let at = |stamp: &str, mut row: Value| { row["timestamp"] = json!(stamp); row };
        s.log("codex", A, &[
            at("2026-11-01T10:00:00.250Z", json!({"type":"turn_context","payload":{"cwd":"D:/fixture","model":"gpt-6.2-astra","effort":"high"}})),
            at("2026-11-01T10:00:01Z", codex("user", "Go")),
            codex("assistant", "Done"),
        ]);
        let page = read_with(&s.homes, &json!({"provider":"codex","id":A})).unwrap();
        let rows = page["messages"].as_array().unwrap();
        assert_eq!(rows.iter().map(|row| row.get("time").cloned()).collect::<Vec<_>>(),
            vec![Some(json!(1_793_527_200_250i64)), Some(json!(1_793_527_201_000i64)), None], "a record with no time says none");
        assert_eq!(visible(&page), vec![("system".into(), "".into()), ("user".into(), "Go".into()), ("assistant".into(), "Done".into())]);
        let s = Scratch::new();
        s.log("claude", A, &[at("2026-11-01T11:00:00.000+01:00", json!({"type":"assistant","sessionId":A,"cwd":"D:/fixture","message":{"role":"assistant","model":"claude-fable-5-2","content":"Done"}}))]);
        let page = read_with(&s.homes, &json!({"provider":"claude","id":A})).unwrap();
        assert_eq!(page["messages"][0]["time"], json!(1_793_527_200_000i64), "a time with an offset is the same moment");
    }
    #[test]
    fn codex_uses_latest_native_title_and_avoids_event_duplicates() {
        let s = Scratch::new();
        s.log("codex",A,&[codex("user","First task"),json!({"type":"event_msg","payload":{"type":"user_message","message":"First task"}}),codex("assistant","Complete"),json!({"type":"response_item","payload":{"type":"function_call_output","output":"tests pass"}})]);
        let index = s.homes.codex.join("session_index.jsonl");
        std::fs::write(
            index,
            format!(
                "{}\n{}\n{{\"id\":",
                json!({"id":A,"thread_name":"Old name"}),
                json!({"id":A,"thread_name":"Renamed chat\u{1b}"})
            ),
        )
        .unwrap();
        let page = read_with(&s.homes, &json!({"provider":"codex","id":A})).unwrap();
        assert_eq!(page["title"], "Renamed chat");
        assert_eq!(page["messages"].as_array().unwrap().len(), 3);
        assert_eq!(
            list_with(&s.homes, &json!({"provider":"codex","cwd":"d:\\fixture\\"})).unwrap()
                ["entries"][0]["title"],
            "Renamed chat"
        );
    }
    #[test]
    fn partial_record_retries_without_replaying_prior_messages() {
        let s = Scratch::new();
        let path = s.log("codex", A, &[codex("user", "First")]);
        let last = codex("assistant", "Second").to_string();
        let split = last.len() / 2;
        let mut f = std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap();
        f.write_all(last[..split].as_bytes()).unwrap();
        f.flush().unwrap();
        let first = read_with(&s.homes, &json!({"provider":"codex","id":A})).unwrap();
        assert_eq!(first["pending"], true);
        assert_eq!(first["more"], false);
        assert_eq!(first["messages"].as_array().unwrap().len(), 1);
        writeln!(f, "{}", &last[split..]).unwrap();
        f.flush().unwrap();
        drop(f);
        let next = read_with(
            &s.homes,
            &json!({"provider":"codex","id":A,"cursor":first["nextCursor"]}),
        )
        .unwrap();
        assert_eq!(next["messages"].as_array().unwrap().len(), 1);
        assert_eq!(next["messages"][0]["text"], "Second");
    }
    #[test]
    fn large_records_and_many_messages_are_bounded_and_paginate() {
        let s = Scratch::new();
        let mut records = vec![
            claude("user", json!("Fixture")),
            claude("assistant", json!("x".repeat(READ_BYTES + 2048))),
        ];
        for n in 0..90 {
            records.push(claude(
                "assistant",
                json!(format!("{n} {}", "\n\t\"".repeat(2200))),
            ));
        }
        s.log("claude", A, &records);
        let mut input = json!({"provider":"claude","id":A});
        let mut ids = HashSet::new();
        let mut count = 0;
        for _ in 0..100 {
            let p = read_with(&s.homes, &input).unwrap();
            assert!(serde_json::to_vec(&p).unwrap().len() <= PAGE_BYTES);
            assert!(p["messages"].as_array().unwrap().len() <= MAX_MESSAGES);
            for m in p["messages"].as_array().unwrap() {
                assert!(ids.insert(m["id"].as_str().unwrap().to_string()));
                count += 1;
            }
            if p["more"] == false {
                break;
            }
            assert_ne!(input.get("cursor"), Some(&p["nextCursor"]));
            input["cursor"] = p["nextCursor"].clone();
        }
        assert_eq!(count, 92);
    }
    #[test]
    fn pictures_in_a_record_no_longer_hide_the_call_its_result_or_the_words() {
        let s = Scratch::new();
        let picture = |n: usize| "iVBORw0KGgo".repeat(n);
        let rows = vec![
            claude("assistant", json!([{"type":"tool_use","id":"toolu_1","name":"Read","input":{"file_path":"D:/fixture/shot.png"}}])),
            json!({"type":"user","sessionId":A,"timestamp":"2026-09-06T00:00:01Z","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_1",
                "content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":picture(60000)}}]}]},
                "toolUseResult":{"type":"image","file":{"base64":picture(60000),"type":"image/png"}}}),
            claude("user", json!([{"type":"text","text":"[Image #1] what is this"},{"type":"image","source":{"type":"base64","media_type":"image/png","data":picture(300000)}}])),
            claude("assistant", json!("A robot.")),
        ];
        s.log("claude", A, &rows);
        let mut input = json!({"provider":"claude","id":A});
        let mut m = Vec::new();
        for _ in 0..10 {
            let p = read_with(&s.homes, &input).unwrap();
            assert!(serde_json::to_vec(&p).unwrap().len() <= PAGE_BYTES);
            assert_eq!(p["pending"], false);
            m.extend(p["messages"].as_array().unwrap().iter().cloned());
            if p["more"] == false {
                break;
            }
            input["cursor"] = p["nextCursor"].clone();
        }
        assert!(!json!(m).to_string().contains("large CLI record"));
        assert_eq!(m.len(), 5);
        assert!(m[0]["text"].as_str().unwrap().starts_with("Tool: Read"));
        assert_eq!((m[1]["role"].as_str(), m[1]["text"].as_str(), m[1]["callId"].as_str()), (Some("tool"), Some("[Image: image/png]"), Some("toolu_1")));
        assert_eq!(m[2]["text"], "[Image #1] what is this");
        assert_eq!(m[3]["text"], "[Attachment retained in the original CLI history.]");
        assert_eq!(m[4]["text"], "A robot.");
    }
    #[test]
    fn a_running_tool_is_told_only_to_a_live_reader() {
        let s = Scratch::new();
        let input = json!({"command":"ping -n 7 127.0.0.1"});
        s.log("claude", A, &[
            claude("user", json!("Ping it")),
            json!({"type":"call-started","sessionId":A,"timestamp":"2026-12-22T13:45:19.598Z","toolUseId":"toolu_7","name":"PowerShell","input":input}),
            claude("assistant", json!([{"type":"text","text":"I will ping."}])),
            claude("assistant", json!([{"type":"tool_use","id":"toolu_7","name":"PowerShell","input":input}])),
        ]);
        let plain = read_with(&s.homes, &json!({"provider":"claude","id":A})).unwrap();
        let rows = plain["messages"].as_array().unwrap();
        assert_eq!(rows.len(), 3);
        assert!(rows.iter().all(|row| row.get("started").is_none()));
        let live = read_with(&s.homes, &json!({"provider":"claude","id":A,"live":true})).unwrap();
        let rows = live["messages"].as_array().unwrap();
        assert_eq!(rows.len(), 4);
        assert_eq!((rows[1]["started"].as_bool(), rows[1]["callId"].as_str(), rows[1]["role"].as_str()), (Some(true), Some("toolu_7"), Some("tool")));
        assert_eq!(rows[1]["text"], rows[3]["text"]);
        assert!(rows[1]["time"].as_i64().unwrap() > 0);
        assert!(rows[3].get("started").is_none());
    }
    #[test]
    fn a_message_sent_while_the_agent_worked_is_part_of_the_conversation() {
        let s = Scratch::new();
        let queued = |prompt: Value, mode: &str, origin: &str| json!({"type":"attachment","sessionId":A,"isSidechain":false,
            "attachment":{"type":"queued_command","prompt":prompt,"commandMode":mode,"origin":{"kind":origin}}});
        s.log("claude", A, &[
            claude("user", json!("Start")),
            queued(json!("all in chat too"), "prompt", "human"),
            queued(json!([{"type":"text","text":"[Image #1] and here"},{"type":"image","source":{"type":"base64","media_type":"image/png","data":"iVBORw0KGgo"}}]), "prompt", "human"),
            queued(json!("<task-notification>done</task-notification>"), "task-notification", "task-notification"),
            json!({"type":"attachment","sessionId":A,"attachment":{"type":"date","text":"today"}}),
        ]);
        let page = read_with(&s.homes, &json!({"provider":"claude","id":A})).unwrap();
        let rows: Vec<_> = page["messages"].as_array().unwrap().iter().map(|row| (row["role"].as_str().unwrap(), row["text"].as_str().unwrap())).collect();
        assert_eq!(rows, vec![("user", "Start"), ("user", "all in chat too"), ("user", "[Image #1] and here"), ("user", "[Attachment retained in the original CLI history.]")]);
    }
    #[test]
    fn a_skimmed_record_is_still_valid_json_wherever_a_string_is_cut() {
        let piece = "aé😀\\\"\\u00e9\\ud83d\\ude00\\n";
        for shift in 0..piece.len() {
            let long = format!("{}{}", &"x".repeat(shift), piece.repeat(3000));
            let raw = format!(r#"{{"a":"{long}","b":[1,{{"c":"short"}}],"d":"{long}"}}"#);
            let original: Value = serde_json::from_str(&raw).unwrap();
            for chunk in [1, 7, 4096] {
                let (mut skim, mut out) = (Skim::default(), Vec::new());
                for part in raw.as_bytes().chunks(chunk) {
                    skim.feed(part, &mut out);
                }
                let v: Value = serde_json::from_slice(&out).unwrap_or_else(|e| panic!("shift {shift}, chunk {chunk}: {e}"));
                assert!(out.len() < 2 * LONG_STRING_BYTES + 512);
                assert_eq!(v["b"], original["b"]);
                for key in ["a", "d"] {
                    let kept = v[key].as_str().unwrap();
                    let head = kept.strip_suffix("\n[Preview shortened; full content remains in the CLI history.]").unwrap();
                    assert!(original[key].as_str().unwrap().starts_with(head));
                    assert!(head.len() > LONG_STRING_BYTES / 2);
                }
            }
        }
    }
    #[test]
    fn a_record_too_big_even_skimmed_is_still_named_and_reading_goes_on() {
        let s = Scratch::new();
        let parts: Vec<Value> = (0..200).map(|n| json!({"type":"text","text":format!("{n}{}", "y".repeat(8000))})).collect();
        s.log("claude", A, &[claude("user", json!("First")), claude("assistant", json!(parts)), claude("assistant", json!("After it."))]);
        let p = read_with(&s.homes, &json!({"provider":"claude","id":A})).unwrap();
        let m = p["messages"].as_array().unwrap();
        assert_eq!(m[1]["text"], LARGE_RECORD);
        assert_eq!(m[2]["text"], "After it.");
    }
    #[test]
    fn io_budget_boundary_is_not_mistaken_for_an_in_progress_final_record() {
        let s = Scratch::new();
        let mut rows = vec![claude("user", json!("First"))];
        for _ in 0..9 { rows.push(json!({"type":"progress","sessionId":A,"payload":"x".repeat(220000)})); }
        rows.push(claude("assistant", json!("visible response".repeat(14000))));
        s.log("claude", A, &rows);
        let first = read_with(&s.homes, &json!({"provider":"claude","id":A})).unwrap();
        assert_eq!(first["more"], true);
        assert_eq!(first["pending"], false);
        let next = read_with(&s.homes, &json!({"provider":"claude","id":A,"cursor":first["nextCursor"]})).unwrap();
        assert_eq!(next["messages"].as_array().unwrap().len(), 1);
        assert!(next["messages"][0]["text"].as_str().unwrap().starts_with("visible response"));
        assert_eq!(next["more"], false);
    }
    #[test]
    fn cursor_cannot_be_reused_for_another_provider_or_session() {
        let s = Scratch::new();
        s.log("claude", A, &[claude("user", json!("First"))]);
        s.log("codex", A, &[codex("user", "Second")]);
        s.log("codex", B, &[codex("user", "Third")]);
        let cursor = read_with(&s.homes, &json!({"provider":"claude","id":A})).unwrap()
            ["nextCursor"]
            .clone();
        assert!(read_with(
            &s.homes,
            &json!({"provider":"codex","id":A,"cursor":cursor})
        )
        .is_err());
        let cursor =
            read_with(&s.homes, &json!({"provider":"codex","id":A})).unwrap()["nextCursor"].clone();
        assert!(read_with(
            &s.homes,
            &json!({"provider":"codex","id":B,"cursor":cursor})
        )
        .is_err());
    }
    #[test]
    fn metadata_filters_and_pages_do_not_duplicate() {
        let s = Scratch::new();
        s.log("codex", A, &[codex("user", "First")]);
        s.log("codex", B, &[codex("user", "Second")]);
        let a = list_with(&s.homes, &json!({"provider":"codex","limit":1})).unwrap();
        assert_eq!(a["more"], true);
        let b = list_with(
            &s.homes,
            &json!({"provider":"codex","limit":1,"offset":a["nextOffset"]}),
        )
        .unwrap();
        assert_eq!(b["more"], false);
        assert_ne!(a["entries"][0]["id"], b["entries"][0]["id"]);
        assert_eq!(
            list_with(&s.homes, &json!({"provider":"codex","cwd":"D:/different"})).unwrap()
                ["entries"],
            json!([])
        );
    }
    #[test]
    fn confinement_rejects_outside_paths_and_symlinks() {
        let s = Scratch::new();
        let root = canonical_root(&s.homes.claude).unwrap();
        let outside = s.root.join("outside.jsonl");
        std::fs::write(&outside, "private").unwrap();
        assert!(open_confined(&root, &outside).is_err());
        assert!(open_confined(&root, &root.join("../outside.jsonl")).is_err());
        let link = root.join(format!("{A}.jsonl"));
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_file(&outside, &link);
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(&outside, &link);
        if linked.is_ok() {
            assert!(open_confined(&root, &link).is_err());
            assert!(discover(&root, "claude").files.is_empty());
        } else {
            eprintln!("SKIPPED symlink creation: host did not permit creating a fixture link; canonical traversal checks passed");
        }
    }
    #[test]
    fn opencode_is_read_only_preserves_roles_and_has_exact_session_scope() {
        let s = Scratch::new();
        let c = s.sql();
        c.execute_batch("INSERT INTO session VALUES('ses_one',NULL,'Saved title','D:/fixture',1,2);INSERT INTO session VALUES('ses_other',NULL,'Other','D:/other',1,1);").unwrap();
        for (n, role) in ["user", "assistant"].iter().enumerate() {
            c.execute(
                "INSERT INTO message VALUES(?1,'ses_one',?2,?3)",
                rusqlite::params![
                    format!("msg_{n}"),
                    n as i64 + 1,
                    json!({"role":role}).to_string()
                ],
            )
            .unwrap();
            c.execute(
                "INSERT INTO part VALUES(?1,?2,'ses_one',?3)",
                rusqlite::params![
                    format!("prt_{n}"),
                    format!("msg_{n}"),
                    json!({"type":"text","text":format!("message {n}")}).to_string()
                ],
            )
            .unwrap();
        }
        c.execute("INSERT INTO part VALUES('prt_tool','msg_1','ses_one',?1)",[json!({"type":"tool","tool":"read","state":{"status":"completed","output":"file text"}}).to_string()]).unwrap();
        drop(c);
        let before = std::fs::read(s.homes.opencode.join("opencode.db")).unwrap();
        let p = read_with(&s.homes, &json!({"provider":"opencode","id":"ses_one"})).unwrap();
        assert_eq!(p["title"], "Saved title");
        assert_eq!(
            p["messages"]
                .as_array()
                .unwrap()
                .iter()
                .map(|m| m["role"].as_str().unwrap())
                .collect::<Vec<_>>(),
            vec!["user", "assistant", "tool"]
        );
        assert_eq!(
            list_with(&s.homes, &json!({"provider":"opencode","cwd":"d:/fixture"})).unwrap()
                ["entries"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            std::fs::read(s.homes.opencode.join("opencode.db")).unwrap(),
            before
        );
        assert!(sql_open(&s.homes)
            .unwrap()
            .0
            .execute("DELETE FROM session", [])
            .is_err());
    }
    #[test]
    fn opencode_large_part_is_previewed_without_hydrating_it() {
        let s = Scratch::new();
        let c = s.sql();
        c.execute_batch("INSERT INTO session VALUES('ses_one',NULL,'Large','D:/fixture',1,2);INSERT INTO message VALUES('msg_one','ses_one',1,'{\"role\":\"assistant\"}');").unwrap();
        c.execute(
            "INSERT INTO part VALUES('prt_one','msg_one','ses_one',?1)",
            [json!({"type":"text","text":"X".repeat(MAX_RECORD_BYTES*3)}).to_string()],
        )
        .unwrap();
        drop(c);
        let p = read_with(&s.homes, &json!({"provider":"opencode","id":"ses_one"})).unwrap();
        assert_eq!(p["messages"][0]["text"], LARGE_RECORD);
        assert!(p.to_string().len() < PAGE_BYTES);
    }
    #[test]
    fn malformed_opencode_schema_and_fake_storage_views_are_explicitly_unsupported() {
        let s = Scratch::new();
        let c = s.sql();
        c.execute_batch("INSERT INTO session VALUES('ses_one',NULL,'New','D:/fixture',1,2);CREATE TABLE session_message(session_id TEXT);INSERT INTO session_message VALUES('ses_one');").unwrap();
        drop(c);
        assert!(
            read_with(&s.homes, &json!({"provider":"opencode","id":"ses_one"}))
                .unwrap_err()
                .contains("session_message")
        );
        let c = rusqlite::Connection::open(s.homes.opencode.join("opencode.db")).unwrap();
        c.execute_batch("DROP TABLE part;CREATE VIEW part AS SELECT 'not a table' AS id;")
            .unwrap();
        drop(c);
        assert!(sql_open(&s.homes).is_err());
    }
    fn new_sql(s:&Scratch)->rusqlite::Connection{
        let c=s.sql();c.execute_batch(OPENCODE_NEW_FIXTURE_SQL).unwrap();c.execute_batch("INSERT INTO session VALUES('ses_one',NULL,'New title','D:/fixture',1,2);INSERT INTO session VALUES('ses_other',NULL,'Other','D:/other',1,2)").unwrap();c
    }
    #[test]
    fn opencode_2_keeps_its_sessions_in_session_v2_and_each_answer_names_its_model_and_variant(){
        let s=Scratch::new();let c=s.sql();
        c.execute_batch("ALTER TABLE session RENAME TO session_v2;DROP TABLE message;DROP TABLE part;").unwrap();
        c.execute_batch(OPENCODE_NEW_FIXTURE_SQL).unwrap();
        c.execute_batch("INSERT INTO session_v2 VALUES('ses_one',NULL,NULL,'D:/fixture',1,2)").unwrap();
        new_message(&c,"msg_user",0,"user",json!({"text":"Question"}));
        new_message(&c,"msg_assistant",1,"assistant",json!({"model":{"id":"gpt-6.2","providerID":"openai","variant":"high"},"content":[{"type":"text","text":"Answer"},{"type":"tool","name":"read","state":{"content":[{"type":"text","text":"Result"}]}}]}));
        new_message(&c,"msg_plain",2,"assistant",json!({"model":{"id":"k3.1-pro","providerID":"kimi"},"content":[{"type":"text","text":"Second"}]}));
        c.execute_batch("CREATE TABLE session_part(message_id TEXT NOT NULL,session_id TEXT NOT NULL,ordinal INTEGER NOT NULL,type TEXT NOT NULL,call_id TEXT,time_created INTEGER,time_updated INTEGER,data TEXT NOT NULL)").unwrap();
        new_message(&c,"msg_parted",3,"assistant",json!({"model":{"id":"gpt-6.2","providerID":"openai","variant":"low"},"content":[]}));
        for (ordinal,part) in [json!({"type":"reasoning","text":"private"}),json!({"type":"text","text":"Kept apart"}),json!({"type":"tool","name":"grep","state":{"content":[{"type":"text","text":"Found"}]}})].iter().enumerate(){
            c.execute("INSERT INTO session_part VALUES('msg_parted','ses_one',?1,?2,NULL,1,2,?3)",rusqlite::params![ordinal as i64,part["type"].as_str().unwrap(),part.to_string()]).unwrap();
        }
        c.execute("INSERT INTO session_part VALUES('msg_parted','ses_other',0,'text',NULL,1,2,?1)",[json!({"type":"text","text":"another session"}).to_string()]).unwrap();
        drop(c);
        let listed=list_with(&s.homes,&json!({"provider":"opencode","cwd":"d:/fixture"})).unwrap();
        assert_eq!(listed["entries"].as_array().unwrap().iter().map(|e|e["id"].as_str().unwrap()).collect::<Vec<_>>(),["ses_one"]);
        let p=read_with(&s.homes,&json!({"provider":"opencode","id":"ses_one"})).unwrap();
        let rows:Vec<(&str,Option<&str>,Option<&str>)>=p["messages"].as_array().unwrap().iter().map(|m|(m["role"].as_str().unwrap(),m["model"].as_str(),m["effort"].as_str())).collect();
        assert_eq!(rows,[("user",None,None),("assistant",Some("openai/gpt-6.2"),Some("high")),("tool",Some("openai/gpt-6.2"),Some("high")),("assistant",Some("kimi/k3.1-pro"),None),
            ("assistant",Some("openai/gpt-6.2"),Some("low")),("tool",Some("openai/gpt-6.2"),Some("low"))]);
        let said:Vec<&str>=p["messages"].as_array().unwrap().iter().map(|m|m["text"].as_str().unwrap()).collect();
        assert_eq!(said[4],"Kept apart");assert!(said[5].contains("Found"));assert!(!p.to_string().contains("private")&&!p.to_string().contains("another session"));
        assert_eq!(p["title"],"");
    }
    #[test]
    #[ignore = "reads the OpenCode history saved on this computer; nothing is written"]
    fn the_opencode_installed_here_can_be_listed_and_read(){
        let homes=Homes::real().unwrap();
        let listed=list_with(&homes,&json!({"provider":"opencode","cwd":""})).unwrap();
        let entries=listed["entries"].as_array().unwrap();
        assert!(!entries.is_empty(),"no OpenCode session on this computer");
        let mut answered=0;
        for entry in entries.iter().take(6){
            let page=read_with(&homes,&json!({"provider":"opencode","id":entry["id"]})).unwrap();
            for m in page["messages"].as_array().unwrap(){
                if m["role"]=="assistant"&&m["model"].as_str().is_some_and(|id|id.contains('/')){answered+=1;}
            }
        }
        assert!(answered>0,"no answer named its model");
    }
    fn new_message(c:&rusqlite::Connection,id:&str,seq:i64,kind:&str,data:Value){c.execute("INSERT INTO session_message VALUES(?1,'ses_one',?2,?3,1,2,?4)",rusqlite::params![id,kind,seq,data.to_string()]).unwrap();}
    #[test]
    fn opencode_session_message_preview_uses_exact_roles_and_never_hydrates_attachments(){
        let s=Scratch::new();let c=new_sql(&s);
        c.execute_batch("INSERT INTO message VALUES('old','ses_one',1,'{\"role\":\"user\"}');INSERT INTO part VALUES('old_part','old','ses_one','{\"type\":\"text\",\"text\":\"obsolete duplicate\"}')").unwrap();
        new_message(&c,"msg_user",0,"user",json!({"text":"Question","files":[{"uri":"file:///do-not-read-secret","mime":"text/plain"}]}));
        new_message(&c,"msg_assistant",1,"assistant",json!({"content":[{"type":"text","id":"text","text":"Answer"},{"type":"reasoning","id":"private","text":"not-a-preview"},{"type":"tool","id":"tool","name":"read","state":{"status":"completed","content":[{"type":"text","text":"Result"},{"type":"file","uri":"https://do-not-fetch","mime":"image/png"}]}}]}));
        new_message(&c,"msg_shell",2,"shell",json!({"command":"never execute this recorded command","output":"Recorded output"}));
        new_message(&c,"msg_summary",3,"compaction",json!({"summary":"Summary","recent":"Internal state"}));
        c.execute("INSERT INTO session_message VALUES('foreign','ses_other','user',0,1,2,'{\"text\":\"foreign conversation\"}')",[]).unwrap();drop(c);
        let before=std::fs::read(s.homes.opencode.join("opencode.db")).unwrap();let p=read_with(&s.homes,&json!({"provider":"opencode","id":"ses_one"})).unwrap();
        assert_eq!(p["messages"].as_array().unwrap().iter().map(|m|m["role"].as_str().unwrap()).collect::<Vec<_>>(),["user","assistant","tool","tool","system"]);let encoded=p.to_string();for excluded in ["obsolete duplicate","do-not-read-secret","do-not-fetch","not-a-preview","foreign conversation"]{assert!(!encoded.contains(excluded));}assert!(encoded.contains("Recorded shell command (not executed)"));assert_eq!(before,std::fs::read(s.homes.opencode.join("opencode.db")).unwrap());
    }
    #[test]
    fn opencode_session_message_parts_paginate_without_duplicates_and_reject_changed_partial_rows(){
        let s=Scratch::new();let c=new_sql(&s);new_message(&c,"msg_many",1,"assistant",json!({"content":(0..70).map(|i|json!({"type":"text","id":format!("part_{i}"),"text":format!("line {i}")})).collect::<Vec<_>>()}));
        let first=read_with(&s.homes,&json!({"provider":"opencode","id":"ses_one"})).unwrap();assert_eq!(first["messages"].as_array().unwrap().len(),64);assert_eq!(first["more"],true);
        let input=json!({"provider":"opencode","id":"ses_one","cursor":first["nextCursor"]});let second=read_with(&s.homes,&input).unwrap();assert_eq!(second["messages"].as_array().unwrap().len(),6);assert_eq!(second["messages"][0]["text"],"line 64");assert_eq!(second["more"],false);
        c.execute("UPDATE session_message SET data='{}' WHERE id='msg_many'",[]).unwrap();assert!(read_with(&s.homes,&input).unwrap_err().contains("changed between"));c.execute("DELETE FROM session_message WHERE id='msg_many'",[]).unwrap();assert!(read_with(&s.homes,&input).is_err());
    }
    #[test]
    fn opencode_session_message_budget_keeps_unstarted_row_and_omits_large_blob(){
        let s=Scratch::new();let c=new_sql(&s);new_message(&c,"msg_a",1,"assistant",json!({"content":(0..13).map(|_|json!({"type":"text","text":"x".repeat(8192)})).collect::<Vec<_>>()}));new_message(&c,"msg_b",2,"shell",json!({"command":"c".repeat(8192),"output":"o".repeat(8192)}));
        c.execute("INSERT INTO session_message VALUES('msg_c','ses_one','assistant',3,1,2,zeroblob(4194304))",[]).unwrap();
        let first=read_with(&s.homes,&json!({"provider":"opencode","id":"ses_one"})).unwrap();assert_eq!(first["messages"].as_array().unwrap().len(),13);assert_eq!(first["more"],true);assert!(first.to_string().len()<PAGE_BYTES);
        let second=read_with(&s.homes,&json!({"provider":"opencode","id":"ses_one","cursor":first["nextCursor"]})).unwrap();assert_eq!(second["messages"][0]["id"],"msg_b:0");assert_eq!(second["messages"][1]["text"],LARGE_RECORD);assert_eq!(second["more"],false);assert!(second.to_string().len()<PAGE_BYTES);
    }
    #[test]
    fn opencode_session_message_only_schema_lists_reads_and_verifies_resume_without_legacy_tables(){
        let s=Scratch::new();let c=new_sql(&s);c.execute_batch("DROP TABLE part;DROP TABLE message").unwrap();new_message(&c,"msg_one",1,"user",json!({"text":"Kept"}));
        assert_eq!(list_with(&s.homes,&json!({"provider":"opencode"})).unwrap()["entries"].as_array().unwrap().len(),2);assert_eq!(read_with(&s.homes,&json!({"provider":"opencode","id":"ses_one"})).unwrap()["messages"][0]["text"],"Kept");assert!(resume::verify_explicit_with(&s.homes,"opencode","ses_one","D:/fixture").is_ok());assert!(resume::verify_explicit_with(&s.homes,"opencode","ses_one","D:/other").is_err());
        assert!(read_with(&s.homes,&json!({"provider":"opencode","id":"ses_other"})).unwrap()["messages"].as_array().unwrap().is_empty());
    }
}

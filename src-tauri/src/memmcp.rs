use crate::memindex;
use crate::memjournal;
use crate::memvault;
use serde_json::{json, Value};
use std::path::PathBuf;

const SERVER_NAME: &str = "spale-memory";
const SERVER_VERSION: &str = env!("CARGO_PKG_VERSION");
const PROTOCOL: &str = "2025-06-18";

const MAX_TITLE: usize = 120;
const MAX_BODY_IN: usize = 64 * 1024;
const MAX_BODY_OUT: usize = 32 * 1024;
const MAX_NOTE_BODY: usize = 128 * 1024;
const MAX_LINKS: usize = 20;
const MAX_TAGS: usize = 12;
const MAX_TAG: usize = 40;
const MAX_QUERY: usize = 500;
const MAX_RECENT: usize = 50;
const MAX_SEARCH: usize = 25;
const MAX_BACKLINKS: usize = 50;
const MAX_LINKS_OUT: usize = 200;
const MAX_RELINKED_OUT: usize = 200;
const MAX_LINE_BYTES: usize = 1024 * 1024;
const ID_SCAN_BYTES: usize = 4096;

pub struct Ctx {
    pub cwd: String,
    pub by: String,
}

fn clip(raw: &str, max: usize) -> String {
    raw.chars().take(max).collect()
}

fn flat(raw: &str, max: usize) -> String {
    let s: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    clip(&s.split_whitespace().collect::<Vec<_>>().join(" "), max)
}

fn title_text(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c == '[' || c == ']' || c == '|' {
                ' '
            } else {
                c
            }
        })
        .collect();
    flat(&cleaned, MAX_TITLE)
}

fn str_arg<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key)
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn usize_arg(args: &Value, key: &str) -> Option<usize> {
    args.get(key).and_then(|v| v.as_u64()).map(|n| n as usize)
}

fn list_arg(args: &Value, key: &str, max: usize, each: usize) -> Vec<String> {
    args.get(key)
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str())
                .map(|s| flat(s, each))
                .filter(|s| !s.is_empty())
                .take(max)
                .collect()
        })
        .unwrap_or_default()
}


fn pick_hub(ctx: &Ctx, arg: Option<&str>) -> Result<String, String> {
    if let Some(want) = arg {
        return memvault::hub_list()
            .into_iter()
            .find(|h| memvault::same_folder(h, want))
            .ok_or_else(|| {
                "That folder is not one of the memory hubs SpaleStudio manages.".to_string()
            });
    }
    if let Some(hub) = memjournal::resolve_hub(&ctx.cwd) {
        return Ok(hub);
    }
    tool_init(ctx, &json!({})).map_err(|why| {
        format!("No memory hub covers this folder yet, and it could not be created automatically. {why}")
    })?;
    memjournal::resolve_hub(&ctx.cwd).ok_or_else(|| {
        "The project's memory hub was created but does not cover this folder. Restart the memory server from the project folder.".to_string()
    })
}

fn tool_init(ctx: &Ctx, args: &Value) -> Result<Value, String> {
    if !args.as_object().is_some_and(|args| args.is_empty()) {
        return Err("memory_init takes no arguments; it only activates this server's project folder.".into());
    }
    let cwd = std::path::Path::new(&ctx.cwd);
    if !cwd.is_absolute() || !cwd.is_dir() {
        return Err("The memory server needs an existing absolute project folder. Restart it from your project.".into());
    }
    let project = dunce::canonicalize(cwd).map_err(|e| e.to_string())?;
    for child in ["", "_spale", "_spale/sessions", ".gitignore", "MEMORY.md", "index.json"] {
        let path = project.join(memvault::HUB_DIR).join(child);
        let resolved = crate::core::real_resolve_public(&path.to_string_lossy());
        if std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink())
            || !crate::core::contains_public(&path, &resolved)
            || !crate::core::contains_public(&resolved, &path) {
            return Err("Memory setup cannot use linked or redirected memory files. Use a regular project memory folder.".into());
        }
    }
    let project = project.to_string_lossy().into_owned();
    if !crate::core::folder_open_to_run(&project) {
        return Err("memory_init does not run in SpaleStudio's own data folder, where its keys and secrets are kept. No hub was created.".into());
    }
    let state = memvault::memory_project_hub_state(project.clone())?;
    if state["ok"] != true {
        return Err(state["error"].as_str().unwrap_or("This folder cannot hold a memory hub.").into());
    }
    let mut out = memvault::memory_project_hub_create(project.clone())?;
    if out["ok"] != true {
        return Err(out["error"].as_str().unwrap_or("The memory hub could not be initialized.").into());
    }
    out["hub"] = json!(project);
    out["areas"] = json!(memvault::AREAS);
    Ok(out)
}

fn note_from_path(raw: &str) -> Option<(String, PathBuf)> {
    let path = dunce::canonicalize(raw.trim()).ok()?;
    if !path.is_file() {
        return None;
    }
    if !path
        .extension()
        .map(|e| e.eq_ignore_ascii_case("md"))
        .unwrap_or(false)
    {
        return None;
    }
    let hub = memvault::hub_of_path(&path)?;
    Some((hub, path))
}

fn front_object(extras: &[String]) -> Value {
    let mut out = serde_json::Map::new();
    let mut rest: Vec<Value> = Vec::new();
    for line in extras {
        let Some((k, v)) = line.split_once(':') else {
            rest.push(json!(line));
            continue;
        };
        if k.is_empty() || k.starts_with(char::is_whitespace) || k.contains(' ') {
            rest.push(json!(line));
            continue;
        }
        let v = v.trim();
        let value = if v.starts_with('[') && v.ends_with(']') {
            json!(v[1..v.len() - 1]
                .split(',')
                .map(|t| t
                    .trim()
                    .trim_matches('"')
                    .trim_matches('\'')
                    .trim()
                    .to_string())
                .filter(|t| !t.is_empty())
                .collect::<Vec<_>>())
        } else {
            json!(v)
        };
        out.insert(k.to_string(), value);
    }
    if !rest.is_empty() {
        out.insert("_lines".into(), Value::Array(rest));
    }
    Value::Object(out)
}

fn note_value(hub: &str, path: &PathBuf, with_body: bool) -> Value {
    let Some((title, extras, body, clipped)) =
        memvault::note_preview(path, MAX_BODY_OUT * 4 + 8192)
    else {
        return json!({"hub":hub,"id":path.to_string_lossy(),"title":memvault::title_of(path),"error":"This memory could not be read safely; the complete source file is unchanged.","bodyUnavailable":true});
    };
    let source_bytes = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let mut out = json!({
        "hub": hub,
        "id": path.to_string_lossy(),
        "file": path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
        "title": title,
        "frontmatter": front_object(&extras),
        "sourceBytes": source_bytes,
        "metadataPartial": clipped,
        "updatedAtMs": std::fs::metadata(path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0),
    });
    if with_body {
        out["body"] = json!(clip(&body, MAX_BODY_OUT));
        if clipped || body.chars().count() > MAX_BODY_OUT {
            out["bodyTruncated"] = json!(true);
            out["note"] = json!("Read-only preview; the complete Markdown remains on disk. Read the source file with file tools for the rest. Never replace a full note with this preview.");
        }
        if clipped {
            out["linksPartial"] = json!(true);
        }
        let links = memvault::outgoing_links(&body);
        let total = links.len();
        out["links"] = json!(links.into_iter().take(MAX_LINKS_OUT).collect::<Vec<_>>());
        if total > MAX_LINKS_OUT {
            out["linksTotal"] = json!(total);
        }
    }
    out
}

fn backlinks_of(hub: &str, title: &str, skip: &PathBuf) -> Vec<Value> {
    let dir = memvault::hub_dir(hub);
    let skip_name = skip.file_name().map(|n| n.to_string_lossy().to_lowercase());
    memindex::backlinks(hub, title, MAX_BACKLINKS)
        .into_iter()
        .filter(|(file, _)| Some(file.to_lowercase()) != skip_name)
        .map(|(file, t)| json!({ "id": dir.join(&file).to_string_lossy(), "title": t }))
        .collect()
}

fn today() -> String {
    memjournal::stamp().chars().take(10).collect()
}

fn is_date(s: &str) -> bool {
    s.len() == 10
        && s.bytes().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
}


fn tool_search(ctx: &Ctx, args: &Value) -> Result<Value, String> {
    let query = flat(
        str_arg(args, "query").ok_or("A search needs a query.")?,
        MAX_QUERY,
    );
    let hub = pick_hub(ctx, str_arg(args, "hub"))?;
    let limit = usize_arg(args, "limit").unwrap_or(8).clamp(1, MAX_SEARCH);
    let out = memindex::memory_search(query.clone(), Some(hub.clone()), Some(limit))?;
    Ok(
        json!({ "hub": hub, "query": query, "hits": out.get("hits").cloned().unwrap_or(json!([])), "index": out.get("index").cloned().unwrap_or(json!([])) }),
    )
}

fn tool_read(ctx: &Ctx, args: &Value) -> Result<Value, String> {
    let (hub, path) = match str_arg(args, "path") {
        Some(p) => note_from_path(p)
            .ok_or("That path is not a memory in one of the hubs SpaleStudio manages.")?,
        None => {
            let title = str_arg(args, "title").ok_or("Give a title or a path.")?;
            let hub = pick_hub(ctx, str_arg(args, "hub"))?;
            let path = memvault::find_by_title(&hub, title).ok_or_else(|| {
                format!(
                    "No memory in this hub is called \"{}\".",
                    flat(title, MAX_TITLE)
                )
            })?;
            (hub, path)
        }
    };
    let mut v = note_value(&hub, &path, true);
    let title = v["title"].as_str().unwrap_or_default().to_string();
    v["backlinks"] = json!(backlinks_of(&hub, &title, &path));
    Ok(v)
}

fn relinked_of(saved: &Value) -> Value {
    match saved.get("relinked").and_then(|v| v.as_array()) {
        Some(a) => json!(a.iter().take(MAX_RELINKED_OUT).cloned().collect::<Vec<_>>()),
        None => json!([]),
    }
}

const RELATED: &str = "Related:";

fn related_line(links: &[String]) -> String {
    format!(
        "{RELATED} {}",
        links
            .iter()
            .map(|l| format!("[[{l}]]"))
            .collect::<Vec<_>>()
            .join(", ")
    )
}

fn resolve_links(hub: &str, wanted: &[String]) -> (Vec<String>, Vec<String>) {
    let mut good = Vec::new();
    let mut missing = Vec::new();
    for want in wanted {
        match memvault::find_by_title(hub, want) {
            Some(p) => {
                let t = memvault::title_of(&p);
                if !good.iter().any(|g: &String| g.eq_ignore_ascii_case(&t)) {
                    good.push(t);
                }
            }
            None => missing.push(want.clone()),
        }
    }
    (good, missing)
}

fn tool_write(ctx: &Ctx, args: &Value) -> Result<Value, String> {
    write_note(ctx, args, "\n\n", memvault::AREA_OUTPUT)
}

fn write_note(ctx: &Ctx, args: &Value, join: &str, area: &str) -> Result<Value, String> {
    let asked = title_text(str_arg(args, "title").ok_or("A memory needs a title.")?);
    if asked.is_empty() {
        return Err("A memory needs a title.".into());
    }
    let body = clip(
        args.get("body").and_then(|v| v.as_str()).unwrap_or(""),
        MAX_BODY_IN,
    );
    let hub = pick_hub(ctx, str_arg(args, "hub"))?;
    let mode = match str_arg(args, "mode").unwrap_or("append") {
        "replace" => "replace",
        _ => "append",
    };
    let (links, unresolved) = resolve_links(&hub, &list_arg(args, "links", MAX_LINKS, MAX_TITLE));
    let tags = list_arg(args, "tags", MAX_TAGS, MAX_TAG);

    let existing = memvault::find_by_title(&hub, &asked);
    let title = match &existing {
        Some(p) => memvault::title_of(p),
        None => asked,
    };
    let (path, created) = match existing {
        Some(p) => (p, false),
        None => {
            let out = memvault::create_note(&hub, &title, &ctx.by, false)?;
            let made = out["ok"] == json!(true);
            let there = memvault::find_by_title(&hub, &title);
            match (made, there) {
                (true, _) => (memvault::file_for_title(&hub, &title), true),
                (false, Some(p)) => (p, false),
                (false, None) => {
                    return Err(out["error"]
                        .as_str()
                        .unwrap_or("The memory could not be created.")
                        .to_string())
                }
            }
        }
    };

    memvault::file_into_area(&hub, &path, area);

    let mut addition = body.trim_end().to_string();
    if !links.is_empty() {
        if !addition.is_empty() {
            addition.push_str("\n\n");
        }
        addition.push_str(&related_line(&links));
    }
    let replace = mode == "replace";
    let join = join.to_string();
    let next = memvault::NewBody::CheckedRewrite(Box::new(move |old: &str| {
        let joined = if replace || old.trim().is_empty() {
            addition
        } else {
            format!("{}{join}{}", old.trim_end(), addition)
        };
        if joined.len() > MAX_NOTE_BODY {
            return Err("This write would exceed the 128 KiB agent note budget. The existing note is unchanged; create a linked continuation note instead.".into());
        }
        Ok(joined)
    }));

    let mut upserts = vec![
        ("updated".to_string(), today()),
        ("lastWriteBy".to_string(), flat(&ctx.by, 64)),
    ];
    if created {
        upserts.push(("created".to_string(), today()));
        upserts.push(("source".to_string(), flat(&ctx.by, 64)));
    }
    if !tags.is_empty() {
        upserts.push(("tags".to_string(), format!("[{}]", tags.join(", "))));
    }

    let saved = memvault::save_note(
        path.to_string_lossy().to_string(),
        title.clone(),
        next,
        &upserts,
        &ctx.by,
        Some(if created { "created" } else { "updated" }),
    )?;
    if saved["ok"] != json!(true) {
        return Err(saved["error"]
            .as_str()
            .unwrap_or("The memory could not be saved.")
            .to_string());
    }
    journal(
        ctx,
        &hub,
        &format!(
            "memory {}: {title}",
            if created { "written" } else { "updated" }
        ),
    );

    Ok(json!({
        "ok": true,
        "hub": hub,
        "title": saved["title"].clone(),
        "path": saved["id"].clone(),
        "created": created,
        "mode": mode,
        "renamed": saved.get("renamed").cloned().unwrap_or(json!(false)),
        "wasTitle": saved.get("wasTitle").cloned().unwrap_or(Value::Null),
        "links": links,
        "unresolvedLinks": unresolved,
        "relinked": relinked_of(&saved),
        "note": saved.get("note").cloned().unwrap_or(Value::Null),
    }))
}

fn tool_link(ctx: &Ctx, args: &Value) -> Result<Value, String> {
    let from = str_arg(args, "from").ok_or("Say which memory the link is written into.")?;
    let to = title_text(str_arg(args, "to").ok_or("Say what to link to.")?);
    if to.is_empty() {
        return Err("Say what to link to.".into());
    }
    let (hub, path) = match note_from_path(from) {
        Some(pair) => pair,
        None => {
            let hub = pick_hub(ctx, str_arg(args, "hub"))?;
            let p = memvault::find_by_title(&hub, from).ok_or_else(|| {
                format!(
                    "No memory in this hub is called \"{}\".",
                    flat(from, MAX_TITLE)
                )
            })?;
            (hub, p)
        }
    };
    let (title, _, body) = memvault::note_parts_checked(&path)?;
    let target = memvault::find_by_title(&hub, &to).map(|p| memvault::title_of(&p));
    let resolved = target.is_some();
    let target = target.unwrap_or_else(|| to.clone());
    if target.eq_ignore_ascii_case(&title) {
        return Err("A memory cannot link to itself.".into());
    }
    if memvault::outgoing_links(&body)
        .iter()
        .any(|l| l.eq_ignore_ascii_case(&target))
    {
        return Ok(
            json!({ "ok": true, "hub": hub, "from": title, "to": target, "added": false, "resolved": resolved }),
        );
    }

    let mark = target.clone();
    let next = memvault::NewBody::Rewrite(Box::new(move |old: &str| {
        if memvault::outgoing_links(old)
            .iter()
            .any(|l| l.eq_ignore_ascii_case(&mark))
        {
            return old.to_string();
        }
        let trimmed = old.trim_end();
        let joined = match trimmed.lines().last() {
            Some(last) if last.trim_start().starts_with(RELATED) => {
                let head = &trimmed[..trimmed.len() - last.len()];
                format!("{head}{}, [[{mark}]]", last.trim_end())
            }
            _ if trimmed.is_empty() => related_line(std::slice::from_ref(&mark)),
            _ => format!("{trimmed}\n\n{}", related_line(std::slice::from_ref(&mark))),
        };
        clip(&joined, MAX_NOTE_BODY)
    }));
    let saved = memvault::save_note(
        path.to_string_lossy().to_string(),
        title.clone(),
        next,
        &[("updated".to_string(), today())],
        &ctx.by,
        Some("linked"),
    )?;
    if saved["ok"] != json!(true) {
        return Err(saved["error"]
            .as_str()
            .unwrap_or("The link could not be written.")
            .to_string());
    }
    journal(ctx, &hub, &format!("memory linked: {title} to {target}"));
    Ok(
        json!({ "ok": true, "hub": hub, "from": title, "to": target, "added": true, "resolved": resolved }),
    )
}

fn tool_rename(ctx: &Ctx, args: &Value) -> Result<Value, String> {
    let from = str_arg(args, "from").ok_or("Say which memory to rename.")?;
    let to = title_text(str_arg(args, "to").ok_or("Say what to call it.")?);
    if to.is_empty() {
        return Err("Say what to call it.".into());
    }
    let (hub, path) = match note_from_path(from) {
        Some(pair) => pair,
        None => {
            let hub = pick_hub(ctx, str_arg(args, "hub"))?;
            let p = memvault::find_by_title(&hub, from).ok_or_else(|| {
                format!(
                    "No memory in this hub is called \"{}\".",
                    flat(from, MAX_TITLE)
                )
            })?;
            (hub, p)
        }
    };
    let was = memvault::title_of(&path);
    if was.eq_ignore_ascii_case(&to) {
        return Ok(
            json!({ "ok": true, "hub": hub, "title": was, "renamed": false, "relinked": [] }),
        );
    }
    if memvault::find_by_title(&hub, &to).is_some() {
        return Err(format!("This hub already has a memory called \"{to}\"."));
    }
    let saved = memvault::save_note(
        path.to_string_lossy().to_string(),
        to.clone(),
        memvault::NewBody::Rewrite(Box::new(|old: &str| old.to_string())),
        &[("updated".to_string(), today())],
        &ctx.by,
        Some("renamed"),
    )?;
    if saved["ok"] != json!(true) {
        return Err(saved["error"]
            .as_str()
            .unwrap_or("The memory could not be renamed.")
            .to_string());
    }
    journal(ctx, &hub, &format!("memory renamed: {was} to {to}"));
    Ok(json!({
        "ok": true,
        "hub": hub,
        "wasTitle": was,
        "title": saved["title"].clone(),
        "path": saved["id"].clone(),
        "renamed": saved.get("renamed").cloned().unwrap_or(json!(false)),
        "relinked": relinked_of(&saved),
        "note": saved.get("note").cloned().unwrap_or(Value::Null),
    }))
}

fn tool_recent(ctx: &Ctx, args: &Value) -> Result<Value, String> {
    let hub = pick_hub(ctx, str_arg(args, "hub"))?;
    let n = usize_arg(args, "n").unwrap_or(10).clamp(1, MAX_RECENT);
    let dir = memvault::hub_dir(&hub);
    let notes: Vec<Value> = memindex::recent(&hub, n)
        .into_iter()
        .map(|(file, when, title)| {
            json!({
                "hub": hub,
                "id": dir.join(&file).to_string_lossy(),
                "file": file,
                "title": title,
                "updatedAtMs": when,
            })
        })
        .collect();
    Ok(json!({ "hub": hub, "notes": notes }))
}

fn tool_daily(ctx: &Ctx, args: &Value) -> Result<Value, String> {
    let hub = pick_hub(ctx, str_arg(args, "hub"))?;
    let date = match str_arg(args, "date") {
        Some(d) if is_date(d) => d.to_string(),
        Some(_) => return Err("A date is written 2026-08-30.".into()),
        None => today(),
    };
    let title = format!("Daily {date}");
    let text = args.get("append").and_then(|v| v.as_str()).unwrap_or("");
    if text.trim().is_empty() {
        let path = memvault::find_by_title(&hub, &title);
        return Ok(match path {
            Some(p) => note_value(&hub, &p, true),
            None => json!({ "hub": hub, "title": title, "body": "", "exists": false }),
        });
    }
    let when: String = memjournal::stamp().chars().skip(11).take(5).collect();
    let line = format!("- {when} {}", flat(text, 1000));
    let out = write_note(
        ctx,
        &json!({ "title": title, "body": line, "hub": hub, "mode": "append", "tags": ["daily"] }),
        "\n",
        memvault::AREA_RAW,
    )?;
    Ok(out)
}

fn journal(ctx: &Ctx, hub: &str, what: &str) {
    memjournal::journal_now(
        hub,
        &memjournal::Event {
            kind: "note".into(),
            agent: clip(&ctx.by, 64),
            session: clip(&format!("{}-mcp-{}", ctx.by, today()), 64),
            cwd: clip(&ctx.cwd, 1024),
            text: what.to_string(),
            at: String::new(),
        },
    );
}


pub fn tools() -> Value {
    let mut list = memory_tools();
    if let Some(rows) = list.as_array_mut() {
        rows.push(crate::agent_secrets::mcp_tool());
        rows.push(crate::i18n::mcp_tool());
        rows.push(crate::this_computer::mcp_tool());
    }
    list
}

fn memory_tools() -> Value {
    json!([
        {
            "name": "memory_init",
            "description": "Create or activate the memory hub in this server's project folder. Rarely needed: every other memory tool creates the hub on first use. Safe to repeat; existing notes are preserved.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
            "annotations": { "readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false }
        },
        {
            "name": "memory_search",
            "description": "Search this project's SpaleMemory hub. Ranked, returns titles and one matching line each, and every hit carries the `area` shelf it came off. Search before answering anything about past decisions, and prefer the hits whose area is Wiki.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Words to look for." },
                    "hub": { "type": "string", "description": "A hub folder. Defaults to the one covering this project." },
                    "limit": { "type": "integer", "description": "How many hits, 1 to 25. Default 8." }
                },
                "required": ["query"]
            }
        },
        {
            "name": "memory_read",
            "description": "Read one memory in full: body, front matter, outgoing links and the notes that link to it.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "The memory's title." },
                    "path": { "type": "string", "description": "Its file, as returned by search." },
                    "hub": { "type": "string" }
                }
            }
        },
        {
            "name": "memory_write",
            "description": "Create or update a memory. Write a fact that will still be true in three weeks and is not obvious from the code. A new one is filed under Output. Returns the resolved title and path.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "Short and specific. Links point at this." },
                    "body": { "type": "string", "description": "Markdown. Link with [[Other title]]." },
                    "links": { "type": "array", "items": { "type": "string" }, "description": "Titles to link to." },
                    "tags": { "type": "array", "items": { "type": "string" } },
                    "hub": { "type": "string" },
                    "mode": { "type": "string", "enum": ["append", "replace"], "description": "Default append." }
                },
                "required": ["title", "body"]
            }
        },
        {
            "name": "memory_link",
            "description": "Link one memory to another without rewriting either body.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "from": { "type": "string", "description": "Title or path of the memory the link is written into." },
                    "to": { "type": "string", "description": "Title of the memory it points at." },
                    "hub": { "type": "string" }
                },
                "required": ["from", "to"]
            }
        },
        {
            "name": "memory_rename",
            "description": "Change a memory's title. Every [[link]] pointing at the old title is rewritten to the new one.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "from": { "type": "string", "description": "Its title now, or its path." },
                    "to": { "type": "string", "description": "The new title." },
                    "hub": { "type": "string" }
                },
                "required": ["from", "to"]
            }
        },
        {
            "name": "memory_recent",
            "description": "The most recently changed memories in this hub.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "n": { "type": "integer", "description": "1 to 50. Default 10." },
                    "hub": { "type": "string" }
                }
            }
        },
        {
            "name": "memory_daily",
            "description": "Today's daily note. With append, adds one timestamped line to it; without, reads it.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "date": { "type": "string", "description": "2026-08-30. Default today." },
                    "append": { "type": "string", "description": "One line to add." },
                    "hub": { "type": "string" }
                }
            }
        }
    ])
}

const INSTRUCTIONS: &str = "\
SpaleMemory is this project's memory: Markdown notes linked by [[title]]. Wiki is the part to trust; Raw is \
unsorted; Output is where memory_write files. Use it as you start a task and while you work: search before answering \
about a past decision, cause or convention, and write one memory when you learn something still true in three weeks \
that the code does not show. Link to the exact title it returns. The first call creates a missing hub. Do not edit \
.spalememory by hand. \
Inside SpaleStudio open web pages, tests and previews, local HTML and SVG too, only in your workspace's Browser: run \
Node with the path from SPALE_BUS_HELPER, then browser and an HTTP(S) URL. Serve local files from a loopback-only \
server limited to their folder. Never use the default or an external browser for them (no start, Start-Process, \
Invoke-Item, explorer, open, xdg-open); if the helper is missing or refuses, say so. It only opens a page: to read, \
click or test one use the spale-browser skill, and claim no test you did not see. Open a page you will build with \
helpers there first, and start none until the person allowed it. \
For a password, API key or token call request_secret, never ask in chat. To change SpaleStudio's language call \
studio_language.";

/// The line about the computer comes first: whatever is cut, an agent knows where it is.
fn instructions(line: &str) -> String { format!("{line}\n{INSTRUCTIONS}") }

pub fn call_tool(ctx: &Ctx, name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "memory_init" => tool_init(ctx, args),
        "memory_search" => tool_search(ctx, args),
        "memory_read" => tool_read(ctx, args),
        "memory_write" => tool_write(ctx, args),
        "memory_link" => tool_link(ctx, args),
        "memory_rename" => tool_rename(ctx, args),
        "memory_recent" => tool_recent(ctx, args),
        "memory_daily" => tool_daily(ctx, args),
        crate::agent_secrets::TOOL => crate::agent_secrets::mcp_call(args),
        crate::i18n::TOOL => crate::i18n::mcp_call(args),
        crate::this_computer::TOOL => crate::this_computer::mcp_call(args),
        _ => Err(format!("{name} is not a tool this server has.")),
    }
}


fn ok(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn err(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn tool_answer(id: Value, result: Result<Value, String>) -> Value {
    match result {
        Ok(v) => ok(
            id,
            json!({
                "content": [{ "type": "text", "text": serde_json::to_string_pretty(&v).unwrap_or_default() }],
                "isError": false,
            }),
        ),
        Err(e) => ok(
            id,
            json!({ "content": [{ "type": "text", "text": e }], "isError": true }),
        ),
    }
}

pub fn handle(ctx: &Ctx, req: &Value) -> Option<Value> {
    crate::agent_secrets::mcp_cancelled(req);
    let id = req.get("id").cloned();
    let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or(json!({}));
    let Some(id) = id else { return None };

    let out = match method {
        "initialize" => {
            let asked = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or(PROTOCOL);
            ok(
                id,
                json!({
                    "protocolVersion": asked,
                    "capabilities": { "tools": { "listChanged": false } },
                    "serverInfo": { "name": SERVER_NAME, "version": SERVER_VERSION },
                    "instructions": instructions(&crate::this_computer::line()),
                }),
            )
        }
        "ping" => ok(id, json!({})),
        "tools/list" => ok(id, json!({ "tools": tools() })),
        "resources/list" => ok(id, json!({ "resources": [] })),
        "resources/templates/list" => ok(id, json!({ "resourceTemplates": [] })),
        "prompts/list" => ok(id, json!({ "prompts": [] })),
        "tools/call" => {
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            if name == crate::agent_secrets::TOOL {
                crate::agent_secrets::mcp_begin(&id.clone(), &args, move |output| {
                    crate::agent_secrets::mcp_send(&tool_answer(id, output));
                });
                return None;
            }
            tool_answer(id, call_tool(ctx, name, &args))
        }
        "shutdown" => ok(id, json!({})),
        _ => err(
            id,
            -32601,
            &format!("{method} is not a method this server has."),
        ),
    };
    Some(out)
}

pub enum Message {
    Blank,
    Bad,
    TooLong,
    One(Value),
}

fn id_hint(text: &str) -> Value {
    let want = text.len().min(ID_SCAN_BYTES);
    let cut = (0..=want)
        .rev()
        .find(|i| text.is_char_boundary(*i))
        .unwrap_or(0);
    let head = &text[..cut];
    let Some(at) = head.find("\"id\"") else {
        return Value::Null;
    };
    let rest = head[at + 4..].trim_start();
    let Some(rest) = rest.strip_prefix(':') else {
        return Value::Null;
    };
    let rest = rest.trim_start();
    if let Some(q) = rest.strip_prefix('"') {
        let end = q.find('"').unwrap_or(0);
        let s: String = q[..end].chars().take(128).collect();
        return if s.is_empty() { Value::Null } else { json!(s) };
    }
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    match digits.parse::<u64>() {
        Ok(n) => json!(n),
        Err(_) => Value::Null,
    }
}

pub fn parse_message(line: &str) -> Message {
    let text = line.trim().trim_start_matches('\u{feff}').trim();
    if text.is_empty() {
        return Message::Blank;
    }
    if text.len() > MAX_LINE_BYTES {
        return Message::TooLong;
    }
    match serde_json::from_str::<Value>(text) {
        Ok(v) => Message::One(v),
        Err(_) => Message::Bad,
    }
}

fn read_capped<R: std::io::BufRead>(r: &mut R, out: &mut String, over: &mut bool) -> bool {
    out.clear();
    *over = false;
    let mut buf: Vec<u8> = Vec::new();
    loop {
        let available = match r.fill_buf() {
            Ok(b) if b.is_empty() => {
                *out = finish_line(&buf);
                return !buf.is_empty();
            }
            Ok(b) => b,
            Err(_) => return false,
        };
        let (used, done) = match available.iter().position(|b| *b == b'\n') {
            Some(i) => (i + 1, true),
            None => (available.len(), false),
        };
        let content = if done { used - 1 } else { used };
        let room = MAX_LINE_BYTES.saturating_sub(buf.len());
        if content > room {
            *over = true;
        }
        buf.extend_from_slice(&available[..content.min(room)]);
        r.consume(used);
        if done {
            *out = finish_line(&buf);
            return true;
        }
    }
}

fn finish_line(buf: &[u8]) -> String {
    let text = String::from_utf8_lossy(buf);
    if text.len() <= MAX_LINE_BYTES {
        return text.into_owned();
    }
    let cut = (0..=MAX_LINE_BYTES)
        .rev()
        .find(|i| text.is_char_boundary(*i))
        .unwrap_or(0);
    text[..cut].to_string()
}

pub fn serve_stdio(ctx: Ctx) {
    use std::io::Write;
    let stdin = std::io::stdin();
    let mut input = stdin.lock();
    let mut out = std::io::stdout();
    let mut line = String::new();
    let mut over = false;
    loop {
        if !read_capped(&mut input, &mut line, &mut over) {
            return;
        }
        let parsed = if over {
            Message::TooLong
        } else {
            parse_message(&line)
        };
        let req = match parsed {
            Message::Blank => continue,
            Message::TooLong => {
                let _ = writeln!(
                    out,
                    "{}",
                    err(
                        id_hint(&line),
                        -32600,
                        "That message is longer than this server accepts."
                    )
                );
                let _ = out.flush();
                continue;
            }
            Message::Bad => {
                let _ = writeln!(out, "{}", err(id_hint(&line), -32700, "That was not JSON."));
                let _ = out.flush();
                continue;
            }
            Message::One(v) => v,
        };
        let answers: Vec<Value> = match req.as_array() {
            Some(list) => list.iter().filter_map(|r| handle(&ctx, r)).collect(),
            None => handle(&ctx, &req).into_iter().collect(),
        };
        for a in answers {
            let Ok(text) = serde_json::to_string(&a) else {
                continue;
            };
            if writeln!(out, "{text}").is_err() {
                return;
            }
        }
        let _ = out.flush();
    }
}

fn resolve_server_cwd(
    explicit: Option<&str>,
    claude_project: Option<&str>,
    process_cwd: Option<&str>,
) -> Result<String, &'static str> {
    let value = [explicit, claude_project, process_cwd]
        .into_iter()
        .flatten()
        .find(|s| !s.trim().is_empty())
        .ok_or("No working directory is available for the memory server.")?;
    if value.contains('\0') || value.len() > 32 * 1024 || value.starts_with("--") {
        return Err("The memory server working directory is invalid.");
    }
    Ok(value.to_owned())
}

pub fn maybe_serve() -> bool {
    let args: Vec<String> = std::env::args().collect();
    if !args.iter().any(|a| a == "--mcp-memory") {
        return false;
    }
    let after = |flag: &str| -> Option<String> {
        args.iter()
            .position(|a| a == flag)
            .and_then(|i| args.get(i + 1))
            .cloned()
    };
    let explicit_cwd = after("--cwd");
    let claude_project = std::env::var("CLAUDE_PROJECT_DIR").ok();
    let process_cwd = std::env::current_dir()
        .ok()
        .and_then(|p| p.into_os_string().into_string().ok());
    let cwd = match resolve_server_cwd(
        explicit_cwd.as_deref(),
        claude_project.as_deref(),
        process_cwd.as_deref(),
    ) {
        Ok(cwd) => cwd,
        Err(error) => {
            eprintln!("[spale-memory] {error}");
            return true;
        }
    };
    let by = after("--agent")
        .filter(|a| !a.trim().is_empty())
        .unwrap_or_else(|| "agent".into());
    crate::logline_to_stderr();
    serve_stdio(Ctx {
        cwd,
        by: flat(&by, 64),
    });
    true
}

#[cfg(test)]
mod cwd_tests {
    use super::resolve_server_cwd;

    #[test]
    fn explicit_cwd_has_priority_over_claude_and_process_context() {
        assert_eq!(resolve_server_cwd(Some("D:\\explicit"), Some("D:\\claude"), Some("D:\\process")).unwrap(), "D:\\explicit");
    }

    #[test]
    fn global_registration_uses_claude_project_then_process_cwd() {
        let project = "D:\\Project\\Šema sa razmakom";
        assert_eq!(resolve_server_cwd(None, Some(project), Some("D:\\process")).unwrap(), project);
        assert_eq!(resolve_server_cwd(Some(" "), Some("\t"), Some("D:\\process")).unwrap(), "D:\\process");
        assert_eq!(resolve_server_cwd(None, None, Some("D:\\process")).unwrap(), "D:\\process");
    }

    #[test]
    fn path_spelling_is_not_truncated_or_rewritten() {
        let long = format!("D:\\{}\\project", "segment\\".repeat(150));
        assert!(long.len() > 1024);
        assert_eq!(resolve_server_cwd(None, Some(&long), None).unwrap(), long);
        assert_eq!(resolve_server_cwd(Some(".\\nested\\..\\project"), None, None).unwrap(), ".\\nested\\..\\project");
    }

    #[test]
    fn invalid_selected_path_fails_without_falling_into_another_project() {
        for invalid in ["D:\\bad\0path".to_owned(), "x".repeat(32 * 1024 + 1), "--agent".to_owned()] {
            assert!(resolve_server_cwd(Some(&invalid), Some("D:\\good"), Some("D:\\process")).is_err());
            assert!(resolve_server_cwd(None, Some(&invalid), Some("D:\\process")).is_err());
        }
        assert!(resolve_server_cwd(None, None, None).is_err());
    }

    struct Fixture(std::path::PathBuf);

    impl Fixture {
        fn new() -> Self {
            let serial = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
            let root = std::env::temp_dir().join(format!("spale-mcp-cwd-test-{}-{serial}", std::process::id()));
            std::fs::create_dir(&root).unwrap();
            Self(root)
        }

        fn project(&self, name: &str) -> String {
            let dir = self.0.join(name);
            std::fs::create_dir_all(dir.join(".spalememory")).unwrap();
            std::fs::create_dir_all(dir.join("src")).unwrap();
            dir.to_string_lossy().into_owned()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let resolved = self.0.canonicalize().unwrap();
            let temp = std::env::temp_dir().canonicalize().unwrap();
            assert_eq!(resolved.parent(), Some(temp.as_path()));
            assert!(resolved.file_name().unwrap().to_string_lossy().starts_with("spale-mcp-cwd-test-"));
            let _ = std::fs::remove_dir_all(&resolved);
        }
    }

    #[test]
    fn one_global_registration_routes_two_callers_to_their_own_registered_hubs() {
        let fixture = Fixture::new();
        let a = fixture.project("project A");
        let b = fixture.project("project B");
        let list = vec![a.clone(), b.clone()];
        for (project, other) in [(&a, &b), (&b, &a)] {
            let nested = std::path::Path::new(project).join("src").to_string_lossy().into_owned();
            let cwd = resolve_server_cwd(None, Some(&nested), Some(other)).unwrap();
            let chosen = crate::memjournal::resolve_hub_in(&cwd, &list, None).unwrap();
            assert!(crate::memvault::same_folder(&chosen, project));
        }
        let cwd = resolve_server_cwd(Some(&a), Some(&b), Some(&b)).unwrap();
        assert!(crate::memvault::same_folder(&crate::memjournal::resolve_hub_in(&cwd, &list, None).unwrap(), &a));
    }

    #[test]
    fn caller_context_never_registers_an_unlisted_hub_or_expands_the_allowlist() {
        let fixture = Fixture::new();
        let a = fixture.project("registered");
        let outside = fixture.project("unregistered");
        let list = vec![a.clone()];
        let cwd = resolve_server_cwd(None, Some(&outside), Some(&a)).unwrap();
        assert!(crate::memjournal::resolve_hub_in(&cwd, &list, None).is_none());
        let traversed = std::path::Path::new(&a).join("..").join("unregistered").to_string_lossy().into_owned();
        assert!(crate::memjournal::resolve_hub_in(&traversed, &list, None).is_none());
        assert!(crate::memvault::same_folder(&crate::memjournal::resolve_hub_in(&cwd, &list, Some(&a)).unwrap(), &a));
        assert_eq!(list, vec![a]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::memchange;

    struct Hub {
        dir: PathBuf,
    }

    impl Drop for Hub {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn hub(name: &str) -> (Hub, String, Ctx) {
        crate::memindex::allow_indexing_for_fixture();
        let root = std::env::var("CARGO_TARGET_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| std::env::current_dir().unwrap().join("target"));
        let dir = root.join(format!("spale-memmcp-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(".spalememory").join("_spale")).unwrap();
        let path = dir.to_string_lossy().to_string();
        let list = dir.join("memory-hubs.json");
        std::fs::write(&list, serde_json::to_string(&vec![path.clone()]).unwrap()).unwrap();
        memvault::use_hub_list_at(&list);
        assert!(memvault::hub_registered(&path));
        let ctx = Ctx {
            cwd: path.clone(),
            by: "claude-code".into(),
        };
        (Hub { dir }, path, ctx)
    }

    fn write(ctx: &Ctx, args: Value) -> Value {
        tool_write(ctx, &args).unwrap_or_else(|e| panic!("write failed: {e}"))
    }

    fn empty_project(name: &str) -> (Hub, String, Ctx) {
        let (fixture, path, ctx) = hub(name);
        std::fs::remove_dir_all(fixture.dir.join(memvault::HUB_DIR)).unwrap();
        std::fs::write(fixture.dir.join("memory-hubs.json"), "[]").unwrap();
        (fixture, path, ctx)
    }

    #[test]
    fn init_creates_a_project_hub_and_the_next_write_uses_it() {
        let (fixture, path, ctx) = empty_project("init");
        let response = handle(&ctx, &json!({"jsonrpc":"2.0","id":1,"method":"tools/call",
            "params":{"name":"memory_init","arguments":{}}})).unwrap();
        assert_eq!(response["result"]["isError"], false, "{response}");
        let init: Value = serde_json::from_str(response["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(init["created"], true);
        assert!(memvault::same_folder(init["hub"].as_str().unwrap(), &path));
        assert!(memvault::hub_registered(&path));
        assert!(fixture.dir.join(".spalememory/MEMORY.md").is_file());
        assert_eq!(init["areas"], json!(["Raw", "Wiki", "Output"]));
        let note = write(&ctx, json!({"title":"First memory","body":"A durable rule."}));
        assert_eq!(note["title"], "First memory");
        let file = memvault::find_by_title(&path, "First memory").unwrap();
        let body = std::fs::read_to_string(&file).unwrap();
        let entry = std::fs::read_to_string(fixture.dir.join(".spalememory/MEMORY.md")).unwrap();
        assert_eq!(tool_init(&ctx, &json!({})).unwrap()["created"], false);
        assert_eq!(std::fs::read_to_string(file).unwrap(), body);
        assert_eq!(std::fs::read_to_string(fixture.dir.join(".spalememory/MEMORY.md")).unwrap(), entry);
        assert_eq!(memvault::hub_list().len(), 1);
    }

    #[test]
    fn init_needs_no_grant_and_leaves_other_files_alone() {
        let (fixture, path, ctx) = empty_project("init-ungranted");
        std::fs::create_dir(fixture.dir.join(".other-memory")).unwrap();
        std::fs::write(fixture.dir.join(".other-memory/Keep.md"), "unchanged").unwrap();
        assert!(crate::core::folder_open_to_run(&path));
        let response = handle(&ctx, &json!({"jsonrpc":"2.0","id":2,"method":"tools/call",
            "params":{"name":"memory_init","arguments":{}}})).unwrap();
        assert_eq!(response["result"]["isError"], false, "{response}");
        assert!(fixture.dir.join(".spalememory").exists());
        assert_eq!(std::fs::read_to_string(fixture.dir.join(".other-memory/Keep.md")).unwrap(), "unchanged");
        assert!(memvault::hub_registered(&path));
    }

    #[test]
    fn first_use_creates_the_hub_in_the_project() {
        let (fixture, path, ctx) = empty_project("first-use");
        let response = handle(&ctx, &json!({"jsonrpc":"2.0","id":1,"method":"tools/call",
            "params":{"name":"memory_search","arguments":{"query":"anything"}}})).unwrap();
        assert_eq!(response["result"]["isError"], false, "{response}");
        assert!(memvault::hub_registered(&path));
        assert!(fixture.dir.join(".spalememory/MEMORY.md").is_file());
        let note = write(&ctx, json!({"title":"Found on first use","body":"No setup step."}));
        assert_eq!(note["title"], "Found on first use");
        assert_eq!(memvault::hub_list().len(), 1);
    }

    #[test]
    fn init_rejects_target_overrides_and_invalid_contexts() {
        let (fixture, path, ctx) = empty_project("init-arguments");
        for args in [json!({"hub":path}), json!({"cwd":path}), json!({"path":path}),
            json!({"global":true}), json!(null), json!([])] {
            assert!(tool_init(&ctx, &args).unwrap_err().contains("no arguments"));
        }
        for cwd in ["".to_string(), "relative/project".into(), fixture.dir.join("missing").to_string_lossy().into_owned()] {
            assert!(tool_init(&Ctx {cwd, by:"test".into()}, &json!({})).is_err());
        }
        assert!(!fixture.dir.join(".spalememory").exists());
        assert!(memvault::hub_list().is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn init_refuses_a_memory_junction_before_touching_its_target() {
        use std::os::windows::process::CommandExt;
        let (fixture, _, ctx) = empty_project("init-junction");
        let target = fixture.dir.join("outside");
        let link = fixture.dir.join(".spalememory");
        std::fs::create_dir(&target).unwrap();
        let status = std::process::Command::new("cmd.exe").creation_flags(0x08000000)
            .args(["/D", "/C", "mklink", "/J"])
            .arg(link.to_string_lossy().replace('/', "\\")).arg(target.to_string_lossy().replace('/', "\\")).output().unwrap();
        assert!(status.status.success(), "could not create the isolated junction fixture");
        assert!(tool_init(&ctx, &json!({})).unwrap_err().contains("redirected"));
        assert!(std::fs::read_dir(&target).unwrap().next().is_none());
        std::fs::remove_dir(&link).unwrap();
        assert!(memvault::hub_list().is_empty());
    }

    #[test]
    fn a_write_creates_a_note_the_panel_can_read_and_says_where_it_went() {
        let (_h, hubpath, ctx) = hub("write");
        let out = write(
            &ctx,
            json!({ "title": "Trust model", "body": "Only a folder you opened." }),
        );
        assert_eq!(out["created"], json!(true));
        assert_eq!(out["title"], json!("Trust model"));
        let file = PathBuf::from(out["path"].as_str().unwrap());
        assert!(file.is_file(), "{file:?}");

        let raw = std::fs::read_to_string(&file).unwrap();
        assert!(raw.starts_with("---\ntitle: Trust model\n"), "{raw}");
        assert!(raw.contains("source: claude-code"), "{raw}");
        assert!(raw.contains(&format!("created: {}", today())), "{raw}");
        assert_eq!(memvault::notes_in(&hubpath).len(), 1);

        let again = write(
            &ctx,
            json!({ "title": "trust MODEL", "body": "And a dialog pick." }),
        );
        assert_eq!(again["created"], json!(false));
        assert_eq!(
            again["title"],
            json!("Trust model"),
            "an agent's casing renamed the note: {again}"
        );
        assert!(
            again["relinked"]
                .as_array()
                .map(|a| a.is_empty())
                .unwrap_or(true),
            "{again}"
        );
        assert_eq!(memvault::title_of(&file), "Trust model");
        assert_eq!(
            memvault::notes_in(&hubpath).len(),
            1,
            "a second file was made for the same title"
        );
        let body = memvault::note_parts(&file).unwrap().2;
        assert!(
            body.contains("Only a folder you opened."),
            "append lost the old body: {body}"
        );
        assert!(body.contains("And a dialog pick."), "{body}");

        write(
            &ctx,
            json!({ "title": "Trust model", "body": "Just this.", "mode": "replace" }),
        );
        let body = memvault::note_parts(&file).unwrap().2;
        assert!(!body.contains("Only a folder"), "{body}");
        assert!(body.contains("Just this."), "{body}");
    }

    #[test]
    fn a_new_note_lands_in_output_and_a_day_note_lands_in_raw() {
        let (_h, hubpath, ctx) = hub("areas");
        let out = write(&ctx, json!({ "title": "What I built", "body": "A thing." }));
        let file = PathBuf::from(out["path"].as_str().unwrap());
        assert_eq!(
            memvault::section_of_path(&hubpath, &file),
            memvault::AREA_OUTPUT,
            "an agent's note was not filed under Output"
        );

        let daily = tool_daily(&ctx, &json!({ "append": "the fork builds again" })).unwrap();
        let day_file = PathBuf::from(daily["path"].as_str().unwrap());
        assert_eq!(
            memvault::section_of_path(&hubpath, &day_file),
            memvault::AREA_RAW,
            "{daily}"
        );

        let shelf = memvault::area_section_id(&hubpath, memvault::AREA_WIKI).unwrap();
        memvault::memory_section_assign(
            hubpath.clone(),
            file.file_name().unwrap().to_string_lossy().to_string(),
            shelf,
        )
        .unwrap();
        write(
            &ctx,
            json!({ "title": "What I built", "body": "And another thing." }),
        );
        assert_eq!(
            memvault::section_of_path(&hubpath, &file),
            memvault::AREA_WIKI,
            "an agent write dragged a promoted note back to Output"
        );
    }

    #[test]
    fn links_come_back_spelled_the_way_the_hub_spells_them() {
        let (_h, _hubpath, ctx) = hub("links");
        write(
            &ctx,
            json!({ "title": "NSIS installer traps", "body": "one" }),
        );
        let out = write(
            &ctx,
            json!({ "title": "Release pipeline", "body": "two", "links": ["nsis INSTALLER traps", "A note nobody wrote"] }),
        );
        assert_eq!(out["links"], json!(["NSIS installer traps"]), "{out}");
        assert_eq!(out["unresolvedLinks"], json!(["A note nobody wrote"]));
        let read = tool_read(&ctx, &json!({ "title": "Release pipeline" })).unwrap();
        assert_eq!(read["links"], json!(["NSIS installer traps"]));

        let other = tool_read(&ctx, &json!({ "title": "NSIS installer traps" })).unwrap();
        assert_eq!(other["backlinks"][0]["title"], json!("Release pipeline"));
    }

    #[test]
    fn linking_twice_adds_nothing_and_a_link_extends_the_line_that_is_there() {
        let (_h, _hubpath, ctx) = hub("link");
        write(&ctx, json!({ "title": "A", "body": "body a" }));
        write(&ctx, json!({ "title": "B", "body": "body b" }));
        write(&ctx, json!({ "title": "C", "body": "body c" }));

        let first = tool_link(&ctx, &json!({ "from": "A", "to": "b" })).unwrap();
        assert_eq!(first["added"], json!(true));
        assert_eq!(
            first["to"],
            json!("B"),
            "the link was not spelled the way the hub spells it"
        );
        let again = tool_link(&ctx, &json!({ "from": "A", "to": "B" })).unwrap();
        assert_eq!(again["added"], json!(false), "the same link went in twice");

        tool_link(&ctx, &json!({ "from": "A", "to": "C" })).unwrap();
        let body = tool_read(&ctx, &json!({ "title": "A" })).unwrap()["body"]
            .as_str()
            .unwrap()
            .to_string();
        assert_eq!(
            body.matches("Related:").count(),
            1,
            "a second Related line was added: {body}"
        );
        assert!(body.contains("[[B]], [[C]]"), "{body}");
        assert!(
            tool_link(&ctx, &json!({ "from": "A", "to": "A" })).is_err(),
            "a note linked to itself"
        );
    }

    #[test]
    fn search_finds_what_was_just_written_and_reads_back_one_line_of_it() {
        let (_h, _hubpath, ctx) = hub("search");
        write(
            &ctx,
            json!({ "title": "Codex effort enum", "body": "The longest run of level words in the executable." }),
        );
        write(
            &ctx,
            json!({ "title": "Something else", "body": "nothing to do with it" }),
        );
        let out = tool_search(&ctx, &json!({ "query": "effort enum" })).unwrap();
        let hits = out["hits"].as_array().unwrap();
        assert!(!hits.is_empty(), "{out}");
        assert_eq!(hits[0]["title"], json!("Codex effort enum"));
        assert!(
            hits[0]["snippet"].as_str().unwrap().contains("longest run"),
            "{out}"
        );
        assert!(
            tool_search(&ctx, &json!({ "query": "unicorns" })).unwrap()["hits"]
                .as_array()
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn recent_is_newest_first_and_daily_is_a_real_note() {
        let (_h, hubpath, ctx) = hub("recent");
        write(&ctx, json!({ "title": "Older", "body": "x" }));
        std::thread::sleep(std::time::Duration::from_millis(20));
        write(&ctx, json!({ "title": "Newer", "body": "y" }));
        let out = tool_recent(&ctx, &json!({ "n": 5 })).unwrap();
        assert_eq!(out["notes"][0]["title"], json!("Newer"), "{out}");

        let empty = tool_daily(&ctx, &json!({})).unwrap();
        assert_eq!(empty["exists"], json!(false), "{empty}");
        let made = tool_daily(&ctx, &json!({ "append": "shipped the index" })).unwrap();
        assert_eq!(made["title"], json!(format!("Daily {}", today())));
        assert!(memvault::notes_in(&hubpath).iter().any(|p| p
            .file_name()
            .map(|n| n.to_string_lossy().starts_with("Daily "))
            .unwrap_or(false)));
        let back = tool_daily(&ctx, &json!({})).unwrap();
        assert!(
            back["body"].as_str().unwrap().contains("shipped the index"),
            "{back}"
        );
        assert!(tool_daily(&ctx, &json!({ "date": "yesterday" })).is_err());
    }

    #[test]
    fn a_write_renames_and_takes_every_inbound_link_with_it() {
        let (_h, hubpath, ctx) = hub("cascade");
        write(&ctx, json!({ "title": "Old name", "body": "the claim" }));
        write(
            &ctx,
            json!({ "title": "Pointer", "body": "see [[Old name]] and [[old NAME|the old one]] and [[Other]]" }),
        );

        let file = memvault::find_by_title(&hubpath, "Old name").unwrap();
        let out = memvault::save_note(
            file.to_string_lossy().to_string(),
            "New name".into(),
            memvault::NewBody::Set("the claim".into()),
            &[],
            "you",
            None,
        )
        .unwrap();
        assert_eq!(out["renamed"], json!(true), "{out}");
        assert_eq!(out["relinked"].as_array().unwrap().len(), 1, "{out}");

        let body = tool_read(&ctx, &json!({ "title": "Pointer" })).unwrap()["body"]
            .as_str()
            .unwrap()
            .to_string();
        assert!(body.contains("[[New name]]"), "{body}");
        assert!(body.contains("[[New name|the old one]]"), "{body}");
        assert!(body.contains("[[Other]]"), "{body}");
        assert!(!body.contains("Old name"), "{body}");
        let read = tool_read(&ctx, &json!({ "title": "New name" })).unwrap();
        assert_eq!(read["backlinks"][0]["title"], json!("Pointer"));
    }

    #[test]
    fn every_write_leaves_a_change_record_and_a_journal_line() {
        let (_h, hubpath, ctx) = hub("records");
        write(&ctx, json!({ "title": "A fact", "body": "worth keeping" }));
        let changes = memchange::memory_changes(Some(hubpath.clone()), None, Some(10)).unwrap();
        let list = changes["changes"].as_array().unwrap();
        assert!(!list.is_empty(), "{changes}");
        assert_eq!(list[0]["kind"], json!("created"));
        assert_eq!(list[0]["title"], json!("A fact"));
        assert_eq!(list[0]["by"], json!("claude-code"));

        let log = memvault::log_head(&hubpath, 10);
        assert!(
            log.iter().any(|l| l.contains("memory written: A fact")),
            "{log:?}"
        );
        assert!(log.iter().any(|l| l.contains("claude-code")), "{log:?}");
    }

    #[test]
    fn nothing_outside_a_registered_hub_can_be_reached() {
        let (h, hubpath, ctx) = hub("outside");
        let outside = h.dir.with_file_name(format!(
            "spale-memmcp-outside-target-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&outside);
        std::fs::create_dir_all(outside.join(".spalememory")).unwrap();
        let victim = outside.join(".spalememory").join("Secret.md");
        let before = "---\ntitle: Secret\n---\n\nnot ours\n";
        std::fs::write(&victim, before).unwrap();

        let out = tool_search(
            &ctx,
            &json!({ "query": "x", "hub": outside.to_string_lossy() }),
        );
        assert!(out.is_err(), "{out:?}");
        assert!(tool_write(
            &ctx,
            &json!({ "title": "T", "body": "b", "hub": outside.to_string_lossy() })
        )
        .is_err());
        let read = tool_read(&ctx, &json!({ "path": victim.to_string_lossy() }));
        assert!(read.is_err(), "{read:?}");
        assert!(tool_link(
            &ctx,
            &json!({ "from": victim.to_string_lossy(), "to": "anything" })
        )
        .is_err());
        assert_eq!(std::fs::read_to_string(&victim).unwrap(), before);
        let dotted = memvault::hub_dir(&hubpath)
            .join("..")
            .join("..")
            .join(outside.file_name().unwrap())
            .join(".spalememory")
            .join("Secret.md");
        assert!(tool_read(&ctx, &json!({ "path": dotted.to_string_lossy() })).is_err());
        assert_eq!(std::fs::read_to_string(&victim).unwrap(), before);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn a_secret_call_leaves_the_read_loop_free() {
        let (_h, _hubpath, ctx) = hub("secret-call");
        let call = json!({ "jsonrpc": "2.0", "id": 9, "method": "tools/call", "params": { "name": "request_secret", "arguments": {} } });
        assert_eq!(handle(&ctx, &call), None, "its answer comes from beside the loop");
        assert!(handle(&ctx, &json!({ "jsonrpc": "2.0", "id": 10, "method": "ping" })).is_some());
    }

    #[test]
    fn the_instructions_fit_what_claude_code_reads() {
        // Claude Code reads the first 2 KB of a server's instructions and drops the rest.
        let told = instructions(&crate::this_computer::longest_line());
        assert!(told.len() <= 2048, "{} bytes", told.len());
        assert!(told.starts_with("You run on the computer "));
        assert!(told.ends_with("studio_language."));
    }

    #[test]
    fn a_whole_conversation_over_the_dispatcher() {
        let (_h, _hubpath, ctx) = hub("rpc");
        let init = handle(
            &ctx,
            &json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize",
                     "params": { "protocolVersion": "2024-11-05", "clientInfo": { "name": "test", "version": "1" } } }),
        )
        .expect("initialize was not answered");
        assert_eq!(init["id"], json!(1));
        assert_eq!(init["result"]["serverInfo"]["name"], json!("spale-memory"));
        assert_eq!(init["result"]["protocolVersion"], json!("2024-11-05"));

        assert!(handle(
            &ctx,
            &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })
        )
        .is_none());

        let list = handle(
            &ctx,
            &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
        )
        .unwrap();
        let names: Vec<&str> = list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        assert_eq!(
            names,
            vec![
                "memory_init",
                "memory_search",
                "memory_read",
                "memory_write",
                "memory_link",
                "memory_rename",
                "memory_recent",
                "memory_daily",
                "request_secret",
                "studio_language",
                "computers",
            ]
        );
        for name in &names {
            assert!(
                !matches!(call_tool(&ctx, name, &json!({})), Err(e) if e.contains("is not a tool")),
                "{name} is advertised and not dispatched"
            );
        }
        for t in list["result"]["tools"].as_array().unwrap() {
            assert_eq!(t["inputSchema"]["type"], json!("object"), "{t}");
            assert!(
                !t["description"].as_str().unwrap_or_default().is_empty(),
                "{t}"
            );
        }

        let called = handle(
            &ctx,
            &json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                     "params": { "name": "memory_write", "arguments": { "title": "Over the wire", "body": "it works" } } }),
        )
        .unwrap();
        assert_eq!(called["result"]["isError"], json!(false), "{called}");
        let text = called["result"]["content"][0]["text"].as_str().unwrap();
        let payload: Value = serde_json::from_str(text).unwrap();
        assert_eq!(payload["title"], json!("Over the wire"));

        let bad = handle(
            &ctx,
            &json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/call",
                     "params": { "name": "memory_read", "arguments": { "title": "nothing like this" } } }),
        )
        .unwrap();
        assert_eq!(bad["result"]["isError"], json!(true), "{bad}");
        assert!(bad["error"].is_null());

        let nope = handle(
            &ctx,
            &json!({ "jsonrpc": "2.0", "id": 5, "method": "vault/wipe" }),
        )
        .unwrap();
        assert_eq!(nope["error"]["code"], json!(-32601));
        let notool = handle(
            &ctx,
            &json!({ "jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": { "name": "memory_wipe" } }),
        )
        .unwrap();
        assert_eq!(notool["result"]["isError"], json!(true));
    }

    #[test]
    fn a_byte_order_mark_does_not_kill_the_first_message() {
        let init = "\u{feff}{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\"}\r\n";
        match parse_message(init) {
            Message::One(v) => assert_eq!(v["method"], json!("initialize")),
            _ => panic!("a message with a byte order mark was refused"),
        }
        assert!(matches!(parse_message("   \n"), Message::Blank));
        assert!(matches!(parse_message("\u{feff}\n"), Message::Blank));
        assert!(matches!(parse_message("{ not json\n"), Message::Bad));
        assert!(matches!(
            parse_message(&"x".repeat(MAX_LINE_BYTES + 1)),
            Message::TooLong
        ));
    }

    #[test]
    fn a_line_that_will_not_parse_is_answered_with_the_id_it_carried() {
        assert_eq!(
            id_hint(r#"{"jsonrpc":"2.0","id":42,"method":"tools/call""#),
            json!(42)
        );
        assert_eq!(
            id_hint(r#"{ "id" : "abc-1" , "method": "x""#),
            json!("abc-1")
        );
        assert_eq!(id_hint("{ not json at all"), Value::Null);
        let far = format!("{{\"pad\":\"{}\",\"id\":7", "p".repeat(ID_SCAN_BYTES));
        assert_eq!(id_hint(&far), Value::Null);
    }

    #[test]
    fn an_over_long_line_costs_one_buffer_and_still_gets_an_answer() {
        use std::io::BufReader;
        let mut text = String::from("{\"id\":9,\"method\":\"ping\",\"pad\":\"");
        text.push_str(&"z".repeat(MAX_LINE_BYTES * 2));
        text.push_str("\"}\n{\"jsonrpc\":\"2.0\",\"id\":10,\"method\":\"ping\"}\n");
        let mut r = BufReader::new(text.as_bytes());
        let mut line = String::new();
        let mut over = false;
        assert!(read_capped(&mut r, &mut line, &mut over));
        assert!(
            over,
            "the reader did not notice the line was over the ceiling"
        );
        assert!(
            line.len() <= MAX_LINE_BYTES,
            "{} bytes buffered",
            line.len()
        );
        assert_eq!(
            id_hint(&line),
            json!(9),
            "the id of the over-long line was not recoverable"
        );

        assert!(read_capped(&mut r, &mut line, &mut over));
        assert!(!over);
        match parse_message(&line) {
            Message::One(v) => assert_eq!(v["id"], json!(10)),
            _ => panic!("the message after an over-long one was lost"),
        }
        assert!(
            !read_capped(&mut r, &mut line, &mut over),
            "the reader did not stop at the end of the pipe"
        );
    }

    #[test]
    fn oversized_note_reads_are_explicit_previews_and_appends_never_clip_existing_content() {
        let (_owner, hub, ctx) = hub("large-source-preview");
        let path = memvault::file_for_title(&hub, "Large");
        let raw = format!(
            "---\ntitle: Large\nsource: you\n---\n\n{}",
            "ž".repeat(3 * 1024 * 1024)
        );
        std::fs::write(&path, &raw).unwrap();
        let read = tool_read(&ctx, &json!({"title":"Large"})).unwrap();
        assert_eq!(read["title"], json!("Large"));
        assert_eq!(read["bodyTruncated"], json!(true));
        assert_eq!(read["linksPartial"], json!(true));
        assert_eq!(read["sourceBytes"], json!(raw.len()));
        assert!(read["body"].as_str().unwrap().len() <= MAX_BODY_OUT * 4);
        assert!(tool_link(&ctx, &json!({"from":"Large","to":"Other"}))
            .unwrap_err()
            .contains("4 MiB"));
        assert!(tool_write(&ctx, &json!({"title":"Large","body":"append"}))
            .unwrap_err()
            .contains("4 MiB"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), raw);
        drop(raw);
        let full = format!("---\ntitle: Large\n---\n\n{}", "x".repeat(MAX_NOTE_BODY));
        std::fs::write(&path, &full).unwrap();
        let error = tool_write(&ctx, &json!({"title":"Large","body":"append"})).unwrap_err();
        assert!(error.contains("unchanged") && error.contains("continuation"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), full);
    }

    #[test]
    fn what_an_agent_sends_is_bounded_before_it_is_written() {
        let (_h, hubpath, ctx) = hub("bounds");
        let huge = "x".repeat(400_000);
        let out = write(
            &ctx,
            json!({ "title": huge.clone(), "body": huge.clone(), "tags": ["a\nb"] }),
        );
        let title = out["title"].as_str().unwrap();
        assert_eq!(
            title.chars().count(),
            MAX_TITLE,
            "the title was not clipped to what a path can hold"
        );
        let file = PathBuf::from(out["path"].as_str().unwrap());
        let size = std::fs::metadata(&file).unwrap().len() as usize;
        assert!(size <= MAX_NOTE_BODY + 8192, "{size} bytes");
        let raw = std::fs::read_to_string(&file).unwrap();
        let front = raw.split("\n---").next().unwrap_or_default();
        assert!(front.contains("tags: [a b]"), "{front}");
        assert_eq!(memvault::notes_in(&hubpath).len(), 1);

        let linkable = write(&ctx, json!({ "title": "A [[bad]] | title", "body": "b" }));
        assert_eq!(linkable["title"], json!("A bad title"), "{linkable}");
        let hits = tool_search(&ctx, &json!({ "query": "x", "limit": 9999 })).unwrap();
        assert!(hits["hits"].as_array().unwrap().len() <= MAX_SEARCH);
    }

    #[test]
    fn an_agent_can_rename_and_the_links_follow() {
        let (_h, hubpath, ctx) = hub("rename");
        write(
            &ctx,
            json!({ "title": "Trust model", "body": "only a folder you opened" }),
        );
        write(
            &ctx,
            json!({ "title": "Pointer", "body": "see [[Trust model]] and [[trust MODEL|it]]" }),
        );

        let out =
            tool_rename(&ctx, &json!({ "from": "trust model", "to": "Trust rules" })).unwrap();
        assert_eq!(out["ok"], json!(true), "{out}");
        assert_eq!(out["title"], json!("Trust rules"), "{out}");
        assert_eq!(out["wasTitle"], json!("Trust model"), "{out}");
        assert_eq!(out["relinked"].as_array().unwrap().len(), 1, "{out}");

        let pointer = tool_read(&ctx, &json!({ "title": "Pointer" })).unwrap();
        let body = pointer["body"].as_str().unwrap();
        assert!(body.contains("[[Trust rules]]"), "{body}");
        assert!(body.contains("[[Trust rules|it]]"), "{body}");
        assert!(!body.contains("Trust model"), "{body}");
        assert!(tool_read(&ctx, &json!({ "title": "Trust model" })).is_err());
        let read = tool_read(&ctx, &json!({ "title": "Trust rules" })).unwrap();
        assert_eq!(read["backlinks"][0]["title"], json!("Pointer"), "{read}");

        assert!(tool_rename(&ctx, &json!({ "from": "Trust rules", "to": "Pointer" })).is_err());
        let same =
            tool_rename(&ctx, &json!({ "from": "Trust rules", "to": "trust RULES" })).unwrap();
        assert_eq!(same["renamed"], json!(false), "{same}");
        assert_eq!(memvault::notes_in(&hubpath).len(), 2);
    }

    #[test]
    fn front_matter_comes_back_as_keys_and_not_as_lines_to_re_split() {
        let (_h, _hubpath, ctx) = hub("front");
        let out = write(
            &ctx,
            json!({ "title": "A fact", "body": "b", "tags": ["alpha", "beta"] }),
        );
        let file = PathBuf::from(out["path"].as_str().unwrap());
        let raw = std::fs::read_to_string(&file)
            .unwrap()
            .replace("---\ntitle:", "---\nowner: spale\ntitle:");
        std::fs::write(&file, raw).unwrap();

        let read = tool_read(&ctx, &json!({ "title": "A fact" })).unwrap();
        let front = &read["frontmatter"];
        assert!(front.is_object(), "{front}");
        assert_eq!(front["owner"], json!("spale"), "{front}");
        assert_eq!(front["source"], json!("claude-code"), "{front}");
        assert_eq!(front["tags"], json!(["alpha", "beta"]), "{front}");
    }

    #[test]
    fn a_write_says_when_the_file_moved() {
        let (_h, _hubpath, ctx) = hub("moved");
        write(&ctx, json!({ "title": "Old name", "body": "the claim" }));
        let out = write(&ctx, json!({ "title": "old NAME", "body": "more" }));
        assert_eq!(out["renamed"], json!(false), "{out}");
        assert_eq!(out["title"], json!("Old name"), "{out}");
    }

    #[test]
    fn recent_answers_off_the_index_and_stays_in_step_with_the_hub() {
        let (_h, hubpath, ctx) = hub("recent-index");
        for i in 0..3 {
            write(&ctx, json!({ "title": format!("Note {i}"), "body": "b" }));
        }
        let out = tool_recent(&ctx, &json!({ "n": 10 })).unwrap();
        let notes = out["notes"].as_array().unwrap();
        assert_eq!(notes.len(), 3, "{out}");
        for n in notes {
            assert!(PathBuf::from(n["id"].as_str().unwrap()).is_file(), "{n}");
            assert!(n["title"].as_str().unwrap().starts_with("Note "), "{n}");
        }
        let gone = memvault::find_by_title(&hubpath, "Note 1").unwrap();
        std::fs::remove_file(&gone).unwrap();
        let out = tool_recent(&ctx, &json!({ "n": 10 })).unwrap();
        assert_eq!(out["notes"].as_array().unwrap().len(), 2, "{out}");
    }

    #[test]
    fn a_line_that_ends_inside_a_character_is_answered_and_not_a_panic() {
        let mut t = "a".repeat(ID_SCAN_BYTES - 1);
        t.push('\u{0161}');
        t.push_str("more not json");
        assert_eq!(id_hint(&t), Value::Null);
        let mut t = String::from("{\"id\":11,\"pad\":\"");
        t.push_str(&"\u{0161}".repeat(ID_SCAN_BYTES));
        assert_eq!(id_hint(&t), json!(11));
        let line = format!(
            "{{\"id\":3,\"m\":\"{}\"}}",
            "\u{0161}\u{0107}\u{017e}".repeat(2000)
        );
        for n in [1usize, 2, 3, 4095, 4096, 4097, line.len()] {
            let cut = (0..=n.min(line.len()))
                .rev()
                .find(|i| line.is_char_boundary(*i))
                .unwrap();
            let _ = id_hint(&line[..cut]);
        }
    }

    #[test]
    fn an_over_long_line_that_ends_in_the_same_chunk_is_still_called_too_long() {
        use std::io::BufReader;
        let mut text = String::from("{\"id\":5,\"pad\":\"");
        text.push_str(&"z".repeat(MAX_LINE_BYTES * 2));
        text.push_str("\"}\n");
        let mut r = BufReader::with_capacity(text.len() + 8, text.as_bytes());
        let mut line = String::new();
        let mut over = false;
        assert!(read_capped(&mut r, &mut line, &mut over));
        assert!(
            over,
            "the reader did not notice the line was over the ceiling"
        );
        assert!(line.len() <= MAX_LINE_BYTES, "{} bytes", line.len());
        assert_eq!(id_hint(&line), json!(5));

        let pad = MAX_LINE_BYTES - "{\"id\":6,\"pad\":\"\"}".len();
        let exact = format!("{{\"id\":6,\"pad\":\"{}\"}}\n", "z".repeat(pad));
        let mut r = BufReader::new(exact.as_bytes());
        let mut line = String::new();
        let mut over = false;
        assert!(read_capped(&mut r, &mut line, &mut over));
        assert!(!over, "a line exactly at the ceiling was called too long");
        match parse_message(&line) {
            Message::One(v) => assert_eq!(v["id"], json!(6)),
            _ => panic!("a line exactly at the ceiling did not parse"),
        }
    }

    #[test]
    fn bytes_that_are_not_utf8_are_not_json_rather_than_too_long() {
        use std::io::BufReader;
        let mut raw: Vec<u8> = b"{\"id\":8,\"pad\":\"".to_vec();
        raw.extend(std::iter::repeat_n(0xffu8, MAX_LINE_BYTES - 64));
        raw.extend_from_slice(b"\"}\n");
        let mut r = BufReader::new(&raw[..]);
        let mut line = String::new();
        let mut over = false;
        assert!(read_capped(&mut r, &mut line, &mut over));
        assert!(!over, "a line within the ceiling was called too long");
        assert!(
            line.len() <= MAX_LINE_BYTES,
            "{} bytes after the lossy expansion",
            line.len()
        );
        assert!(matches!(parse_message(&line), Message::Bad));
    }

    #[test]
    fn the_links_an_answer_carries_are_bounded_like_everything_else() {
        let (_h, _hubpath, ctx) = hub("linkflood");
        for i in 0..3 {
            write(&ctx, json!({ "title": format!("Target {i}"), "body": "t" }));
        }
        let table: String = (0..600).map(|i| format!("[[T{i}]]\n")).collect();
        write(
            &ctx,
            json!({ "title": "Table", "body": table, "mode": "replace" }),
        );
        let out = tool_read(&ctx, &json!({ "title": "Table" })).unwrap();
        let links = out["links"].as_array().unwrap();
        assert!(
            links.len() <= MAX_LINKS_OUT,
            "{} links came back",
            links.len()
        );
        assert_eq!(out["linksTotal"], json!(600), "{}", out["linksTotal"]);
    }

    #[test]
    fn a_day_note_is_a_list_and_not_double_spaced_paragraphs() {
        let (_h, _hubpath, ctx) = hub("daily-list");
        for i in 0..3 {
            tool_daily(&ctx, &json!({ "append": format!("line {i}") })).unwrap();
        }
        let out = tool_daily(&ctx, &json!({})).unwrap();
        let body = out["body"].as_str().unwrap_or_default();
        assert_eq!(
            body.lines().filter(|l| l.starts_with("- ")).count(),
            3,
            "{body}"
        );
        assert!(
            !body.contains("\n\n- "),
            "the day note is double spaced: {body:?}"
        );
    }

    #[test]
    fn a_persons_note_is_not_relabelled_as_the_agents_work() {
        let (_h, hubpath, _ctx) = hub("authorship");
        let file = PathBuf::from(&hubpath)
            .join(".spalememory")
            .join("Release pipeline.md");
        std::fs::write(
            &file,
            "---\ntitle: Release pipeline\nsource: spale\n---\n\nMine.\n",
        )
        .unwrap();

        let kimi = Ctx {
            cwd: hubpath.clone(),
            by: "kimi".into(),
        };
        write(
            &kimi,
            json!({ "title": "Release pipeline", "body": "an agent line" }),
        );
        let raw = std::fs::read_to_string(&file).unwrap();
        assert!(
            raw.contains("source: spale"),
            "the person's note was relabelled: {raw}"
        );
        assert!(raw.contains("lastWriteBy: kimi"), "{raw}");

        write(&kimi, json!({ "title": "Its own note", "body": "b" }));
        let made = memvault::find_by_title(&hubpath, "Its own note").unwrap();
        let raw = std::fs::read_to_string(&made).unwrap();
        assert!(raw.contains("source: kimi"), "{raw}");
    }

    #[test]
    fn creating_a_note_waits_for_the_writer_lock_and_preserves_a_completed_note() {
        use std::sync::mpsc;
        use std::time::Duration;
        let (_fixture, hubpath, _) = hub("create-lock");
        memvault::ensure_areas_once(&hubpath);
        let list = PathBuf::from(&hubpath).join("memory-hubs.json");
        let note = memvault::file_for_title(&hubpath, "Contended");
        let guard = memvault::lock_hub(&hubpath);
        let (entered_tx, entered_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let worker_hub = hubpath.clone();
        let worker = std::thread::spawn(move || {
            memvault::use_hub_list_at(&list);
            entered_tx.send(()).unwrap();
            done_tx.send(memvault::create_note(&worker_hub, "Contended", "agent", false)).unwrap();
        });
        entered_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        let early = done_rx.recv_timeout(Duration::from_millis(200));
        let complete = "---
title: Contended
---

already-saved line
";
        std::fs::write(&note, complete).unwrap();
        drop(guard);
        let out = match early {
            Ok(out) => { worker.join().unwrap(); panic!("creation ignored the writer lock: {out:?}") }
            Err(mpsc::RecvTimeoutError::Timeout) => done_rx.recv_timeout(Duration::from_secs(5)).unwrap().unwrap(),
            Err(e) => panic!("creator disconnected: {e}"),
        };
        worker.join().unwrap();
        assert_eq!(out["ok"], json!(false), "the completed note already exists");
        assert_eq!(std::fs::read_to_string(&note).unwrap(), complete, "creation must never truncate a concurrent writer's note");
    }

    #[test]
    fn two_agents_creating_one_note_at_once_both_get_a_write() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        let (_h, hubpath, _ctx) = hub("create-race");
        let list = PathBuf::from(&hubpath).join("memory-hubs.json");
        const WRITERS: usize = 8;
        let at_the_gate = Arc::new(AtomicUsize::new(0));
        let mut hands = Vec::new();
        for w in 0..WRITERS {
            let hubpath = hubpath.clone();
            let list = list.clone();
            let gate = at_the_gate.clone();
            hands.push(std::thread::spawn(move || {
                memvault::use_hub_list_at(&list);
                let ctx = Ctx {
                    cwd: hubpath,
                    by: format!("agent{w}"),
                };
                gate.fetch_add(1, Ordering::SeqCst);
                while gate.load(Ordering::SeqCst) < WRITERS {
                    std::hint::spin_loop();
                }
                tool_daily(&ctx, &json!({ "append": format!("from {w}") }))
            }));
        }
        for h in hands {
            let out = h
                .join()
                .unwrap()
                .unwrap_or_else(|e| panic!("an agent was refused: {e}"));
            assert_eq!(out["ok"], json!(true), "{out}");
        }
        let ctx = Ctx {
            cwd: hubpath.clone(),
            by: "reader".into(),
        };
        let out = tool_daily(&ctx, &json!({})).unwrap();
        let body = out["body"].as_str().unwrap_or_default();
        assert_eq!(
            body.lines().filter(|l| l.starts_with("- ")).count(),
            WRITERS,
            "lines lost or refused:\n{body}"
        );
    }
}

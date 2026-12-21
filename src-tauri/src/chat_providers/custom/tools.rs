use super::super::{ChatApprovalKind, ChatItem, ChatItemKind, ChatItemStatus, ChatPermissionMode};
use regex::{Regex, RegexBuilder};
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

const READ_LIMIT: usize = 2000;
const LINE_CHARS: usize = 2000;
const READ_BYTES: usize = 256 * 1024;
const FILE_BYTES: u64 = 10 * 1024 * 1024;
const GLOB_LIMIT: usize = 100;
const GREP_LIMIT: usize = 250;
const GREP_FILE_BYTES: u64 = 5 * 1024 * 1024;
const WALK_LIMIT: usize = 200_000;
const OUTPUT_CHARS: usize = 30_000;
const COMMAND_TIMEOUT_MS: u64 = 120_000;
const COMMAND_TIMEOUT_MAX_MS: u64 = 600_000;
const SKIPPED_DIRS: [&str; 9] = [".git", "node_modules", "target", ".venv", "venv", "__pycache__", ".next", ".cache", ".gradle"];


pub fn shell_name() -> &'static str {
    if cfg!(windows) { "pwsh" } else { "bash" }
}

pub fn definitions(writes: bool) -> Vec<Value> {
    let mut tools = vec![
        tool("read", "Read a UTF-8 text file and return line-numbered content.", json!({
            "type": "object",
            "properties": {
                "file_path": { "type": "string", "description": "Path to read. A relative path resolves against the working folder." },
                "offset": { "type": "number", "description": "1-based first line to return. Defaults to 1." },
                "limit": { "type": "number", "description": "Maximum number of lines to return. Defaults to 2000." }
            },
            "required": ["file_path"]
        })),
        tool("glob", "Find files, not directories, whose paths match a glob pattern, including hidden files. Returns up to 100 paths in modification-time order, newest first.", json!({
            "type": "object",
            "properties": {
                "pattern": { "type": "string", "description": "Glob pattern to match file paths against (e.g. \"**/*.ts\", \"src/**/*.test.js\"). A pattern with no \"/\" matches the basename at any depth, so \"*\" and \"*.ts\" both search the whole tree; include a separator to anchor the depth." },
                "path": { "type": "string", "description": "Directory to search in. Defaults to the working folder; a relative path resolves against it." }
            },
            "required": ["pattern"]
        })),
        tool("grep", "Search file contents with a regular expression. Returns matching lines with line numbers, grouped by file. Returns up to 250 matches.", json!({
            "type": "object",
            "properties": {
                "pattern": { "type": "string", "description": "Regular expression to search for (Rust regex syntax, close to ripgrep's)." },
                "path": { "type": "string", "description": "File or directory to search. Defaults to the working folder; a relative path resolves against it." },
                "include": { "type": "string", "description": "One glob filter for which files to search (e.g. \"*.ts\", \"*.{js,jsx}\"). Not a list; negation is not supported." },
                "ignore_case": { "type": "boolean", "description": "Match without regard to letter case. Defaults to false." }
            },
            "required": ["pattern"]
        })),
        tool("todo_write", "Record and update a task list to plan multi-step work and show progress; skip it for trivial single-step tasks. Add one todo per concrete step before you start. While work remains, keep exactly one todo `in_progress`. Mark each todo `completed` as soon as it is done.", json!({
            "type": "object",
            "properties": {
                "todos": {
                    "type": "array",
                    "description": "The COMPLETE task list, replacing any previous list.",
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                            "content": { "type": "string", "description": "What the task is — a short imperative line." },
                            "status": { "type": "string", "description": "pending (not started) | in_progress (now) | completed (done).", "enum": ["pending", "in_progress", "completed"] }
                        },
                        "required": ["content", "status"]
                    }
                }
            },
            "required": ["todos"]
        })),
    ];
    let shell = if cfg!(windows) {
        "Execute a PowerShell command and return its stdout/stderr. Each call runs in a fresh PowerShell process; pass `workdir` instead of using `cd`. Paths use native Windows form (`C:\\...`); read environment variables with `$env:NAME`. Long output is truncated to its tail. A force-killed command settles as `[exit code: 1]` without a signal marker — treat it as an interruption, not a command failure. Provide `description` before `command` in the arguments. Before any delete or move, verify that the resolved absolute target path is the intended one; never run it against a computed path you have not checked. Do not assign to automatic variables such as `$HOME`. A command the user denies is reported as `[denied by the user]`: do not retry it another way."
    } else {
        "Execute a bash command (`bash -c`) and return its stdout/stderr. Each call runs in a fresh shell; pass `workdir` instead of using `cd`. Long output is truncated to its tail. Provide `description` before `command` in the arguments. Before any delete or move, verify that the resolved absolute target path is the intended one; never run it against a computed path you have not checked. A command the user denies is reported as `[denied by the user]`: do not retry it another way."
    };
    tools.push(tool(shell_name(), shell, json!({
        "type": "object",
        "properties": {
            "description": { "type": "string", "description": "Clear, concise description of what this command does in active voice, 5-10 words (shown in the UI). Examples: \"git status\" → \"Show working tree status\"; \"npm install\" → \"Install package dependencies\"." },
            "command": { "type": "string", "description": "The command to execute." },
            "timeoutMs": { "type": "number", "description": "Timeout in milliseconds. Defaults to 120000, at most 600000; on expiry the command is stopped." },
            "workdir": { "type": "string", "description": "Working directory for this command. Defaults to the working folder; a relative path is resolved against it." }
        },
        "required": ["description", "command"]
    })));
    if writes {
        tools.push(tool("write", "Create or fully replace a UTF-8 text file.", json!({
            "type": "object",
            "properties": {
                "file_path": { "type": "string", "description": "Path to write. A relative path resolves against the working folder. Provide `file_path` before `content` in the arguments." },
                "content": { "type": "string", "description": "Full UTF-8 text content to write." }
            },
            "required": ["file_path", "content"]
        })));
        tools.push(tool("edit", "Edit an existing UTF-8 text file by replacing literal text.", json!({
            "type": "object",
            "properties": {
                "file_path": { "type": "string", "description": "Path to edit. A relative path resolves against the working folder. Provide `file_path` before `old_string` and `new_string` in the arguments." },
                "old_string": { "type": "string", "description": "Literal text to replace." },
                "new_string": { "type": "string", "description": "Literal replacement text. Use an empty string to delete the match." },
                "replace_all": { "type": "boolean", "description": "Replace all matches. Defaults to false; when false, old_string must appear exactly once." }
            },
            "required": ["file_path", "old_string", "new_string"]
        })));
    }
    tools
}

fn tool(name: &str, description: &str, parameters: Value) -> Value {
    json!({ "type": "function", "function": { "name": name, "description": description, "parameters": parameters } })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Read,
    Write,
    Command,
    Todo,
}

pub fn kind_of(name: &str) -> Option<Kind> {
    match name {
        "read" | "glob" | "grep" => Some(Kind::Read),
        "write" | "edit" => Some(Kind::Write),
        "todo_write" => Some(Kind::Todo),
        n if n == shell_name() => Some(Kind::Command),
        _ => None,
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    Run,
    Ask { grant: &'static str },
    Refuse(String),
}

pub fn decide(mode: ChatPermissionMode, plan: bool, kind: Kind, outside: bool, granted: &dyn Fn(&str) -> bool) -> Decision {
    let ask = |grant: &'static str| if granted(grant) { Decision::Run } else { Decision::Ask { grant } };
    let read_only = plan || mode == ChatPermissionMode::ReadOnly;
    match kind {
        Kind::Todo => Decision::Run,
        _ if mode == ChatPermissionMode::FullAccess && !plan => Decision::Run,
        Kind::Read if outside => ask("read-outside"),
        Kind::Read => Decision::Run,
        Kind::Write if read_only => Decision::Refuse(if plan {
            "[denied: plan mode changes no files] Describe the change in your plan instead.".into()
        } else {
            "[denied: read-only mode changes no files] Tell the user what you would change instead.".into()
        }),
        Kind::Write if outside => ask("write-outside"),
        Kind::Write if mode == ChatPermissionMode::AcceptEdits => Decision::Run,
        Kind::Write => ask("write"),
        Kind::Command if outside => ask("command-outside"),
        Kind::Command => ask("command"),
    }
}

pub fn grant_label(grant: &str) -> &'static str {
    match grant {
        "read-outside" => "Allow reading outside the folder for this chat",
        "write-outside" => "Allow changes outside the folder for this chat",
        "write" => "Allow file changes for this chat",
        "command-outside" => "Allow commands outside the folder for this chat",
        _ => "Allow commands for this chat",
    }
}

pub struct Workspace {
    pub root: PathBuf,
    canonical: PathBuf,
}

fn lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => {
                if !out.pop() {
                    out.push("..");
                }
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn canonical(path: &Path) -> PathBuf {
    let mut existing = path.to_path_buf();
    let mut rest: Vec<std::ffi::OsString> = Vec::new();
    loop {
        if let Ok(found) = dunce::canonicalize(&existing) {
            let mut out = found;
            for part in rest.iter().rev() {
                out.push(part);
            }
            return out;
        }
        match (existing.file_name().map(|n| n.to_os_string()), existing.parent().map(Path::to_path_buf)) {
            (Some(name), Some(parent)) if parent != existing => {
                rest.push(name);
                existing = parent;
            }
            _ => return path.to_path_buf(),
        }
    }
}

fn key(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    let text = text.trim_end_matches('/');
    if cfg!(windows) { text.to_lowercase() } else { text.to_string() }
}

impl Workspace {
    pub fn new(root: &Path) -> Self {
        Self { root: root.to_path_buf(), canonical: canonical(root) }
    }

    pub fn resolve(&self, raw: &str) -> PathBuf {
        let raw = raw.trim().trim_start_matches('@').trim_matches('"');
        let given = Path::new(raw);
        let joined = if given.is_absolute() { given.to_path_buf() } else { self.root.join(given) };
        lexical(&joined)
    }

    pub fn contains(&self, path: &Path) -> bool {
        let (inside, root) = (key(&canonical(path)), key(&self.canonical));
        inside == root || inside.starts_with(&format!("{root}/"))
    }

    pub fn shown(&self, path: &Path) -> String {
        match path.strip_prefix(&self.root) {
            Ok(rel) if !rel.as_os_str().is_empty() => rel.to_string_lossy().replace('\\', "/"),
            _ => path.to_string_lossy().into_owned(),
        }
    }
}

pub fn target_of(name: &str, args: &Value, ws: &Workspace) -> PathBuf {
    let raw = match name {
        "read" | "write" | "edit" => args["file_path"].as_str().or_else(|| args["path"].as_str()),
        "glob" | "grep" => args["path"].as_str(),
        _ => args["workdir"].as_str(),
    };
    match raw.filter(|s| !s.trim().is_empty()) {
        Some(raw) => ws.resolve(raw),
        None => ws.root.clone(),
    }
}

pub struct Outcome {
    pub result: String,
    pub item: Option<ChatItem>,
}

fn item(id: &str, kind: ChatItemKind, title: &str, text: String, detail: Option<String>, ok: bool) -> ChatItem {
    let mut item = ChatItem::new(id, kind, head(&text, super::super::TOOL_TEXT_BYTES));
    item.title = Some(title.to_string());
    item.detail = detail;
    item.status = Some(if ok { ChatItemStatus::Completed } else { ChatItemStatus::Failed });
    item
}

pub fn head(text: &str, limit: usize) -> String {
    if text.len() <= limit {
        return text.to_string();
    }
    let mut end = limit;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_string()
}

fn tail_chars(text: &str, limit: usize) -> (String, bool) {
    let count = text.chars().count();
    if count <= limit {
        return (text.to_string(), false);
    }
    (text.chars().skip(count - limit).collect(), true)
}

fn line_cut(line: &str, limit: usize) -> String {
    if line.chars().count() <= limit {
        line.to_string()
    } else {
        format!("{}… [line cut]", line.chars().take(limit).collect::<String>())
    }
}

fn number(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_f64().filter(|f| *f >= 0.0).map(|f| f as u64)).or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
}

fn text_of(path: &Path) -> Result<String, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
    if meta.is_dir() {
        return Err(format!("{} is a directory. Use glob to list its files.", path.display()));
    }
    if meta.len() > FILE_BYTES {
        return Err(format!("{} is {} bytes, too large to read whole.", path.display(), meta.len()));
    }
    let bytes = std::fs::read(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
    if bytes.iter().take(8192).any(|b| *b == 0) {
        return Err(format!("{} is a binary file.", path.display()));
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    Ok(text.strip_prefix('\u{feff}').map(String::from).unwrap_or(text))
}

pub fn read(id: &str, args: &Value, ws: &Workspace) -> Outcome {
    let path = target_of("read", args, ws);
    let shown = ws.shown(&path);
    let text = match text_of(&path) {
        Ok(t) => t,
        Err(e) => return Outcome { item: Some(item(id, ChatItemKind::Tool, "Read", shown, Some("Failed".into()), false)), result: format!("Error: {e}") },
    };
    let offset = number(&args["offset"]).unwrap_or(1).max(1) as usize;
    let limit = number(&args["limit"]).map(|l| l as usize).filter(|l| *l > 0).unwrap_or(READ_LIMIT);
    let lines: Vec<&str> = text.lines().collect();
    let total = lines.len();
    let mut out = String::new();
    let mut last = offset.saturating_sub(1);
    for (i, line) in lines.iter().enumerate().skip(offset - 1).take(limit) {
        let row = format!("{:>6}\t{}\n", i + 1, line_cut(line, LINE_CHARS));
        if out.len() + row.len() > READ_BYTES {
            break;
        }
        out.push_str(&row);
        last = i + 1;
    }
    if total == 0 {
        out = "(empty file)\n".into();
    } else if offset > total {
        out = format!("(the file has {total} lines; offset {offset} is past its end)\n");
    } else if last < total {
        out.push_str(&format!("[showing lines {offset}-{last} of {total}; continue with offset {}]\n", last + 1));
    }
    let detail = if total == 0 { "empty".to_string() } else { format!("lines {}-{} of {total}", offset.min(total), last.max(offset.min(total))) };
    Outcome { item: Some(item(id, ChatItemKind::Tool, "Read", shown, Some(detail), true)), result: out }
}

fn glob_regex(pattern: &str) -> Result<Regex, String> {
    let pattern = pattern.trim().replace('\\', "/");
    let pattern = pattern.trim_start_matches("./");
    let anchored = pattern.contains('/');
    let mut out = String::from(if anchored { "^" } else { "^(?:.*/)?" });
    let chars: Vec<char> = pattern.chars().collect();
    let mut i = 0;
    let mut depth = 0;
    while i < chars.len() {
        let c = chars[i];
        match c {
            '*' if chars.get(i + 1) == Some(&'*') => {
                if chars.get(i + 2) == Some(&'/') {
                    out.push_str("(?:.*/)?");
                    i += 3;
                } else {
                    out.push_str(".*");
                    i += 2;
                }
                continue;
            }
            '*' => out.push_str("[^/]*"),
            '?' => out.push_str("[^/]"),
            '{' => {
                depth += 1;
                out.push_str("(?:");
            }
            '}' if depth > 0 => {
                depth -= 1;
                out.push(')');
            }
            ',' if depth > 0 => out.push('|'),
            '[' => {
                let end = chars[i + 1..].iter().position(|c| *c == ']').map(|p| p + i + 1);
                match end {
                    Some(end) => {
                        let inner: String = chars[i + 1..end].iter().collect();
                        let inner = inner.strip_prefix('!').map(|r| format!("^{r}")).unwrap_or(inner);
                        out.push('[');
                        out.push_str(&inner.replace('\\', "\\\\"));
                        out.push(']');
                        i = end + 1;
                        continue;
                    }
                    None => out.push_str("\\["),
                }
            }
            other => out.push_str(&regex::escape(&other.to_string())),
        }
        i += 1;
    }
    out.push('$');
    RegexBuilder::new(&out).case_insensitive(cfg!(windows)).build().map_err(|e| format!("Invalid glob pattern: {e}"))
}

fn walk(root: &Path, wanted: &str, stop: &AtomicBool, mut each: impl FnMut(&Path, &str) -> bool) -> bool {
    let wanted = wanted.to_lowercase();
    let mut stack = vec![root.to_path_buf()];
    let mut seen = 0usize;
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            seen += 1;
            if seen > WALK_LIMIT || stop.load(Ordering::SeqCst) {
                return false;
            }
            let path = entry.path();
            let Ok(kind) = entry.file_type() else { continue };
            let name = entry.file_name().to_string_lossy().into_owned();
            if kind.is_dir() {
                if SKIPPED_DIRS.iter().any(|s| name.eq_ignore_ascii_case(s)) && !wanted.contains(&name.to_lowercase()) {
                    continue;
                }
                stack.push(path);
            } else if kind.is_file() {
                let rel = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                if !each(&path, &rel) {
                    return true;
                }
            }
        }
    }
    true
}

pub fn glob(id: &str, args: &Value, ws: &Workspace, stop: &AtomicBool) -> Outcome {
    let pattern = args["pattern"].as_str().unwrap_or("").trim().to_string();
    let root = target_of("glob", args, ws);
    let title = format!("{pattern} in {}", ws.shown(&root));
    let fail = |e: String| Outcome { item: Some(item(id, ChatItemKind::Tool, "Glob", title.clone(), Some("Failed".into()), false)), result: format!("Error: {e}") };
    if pattern.is_empty() {
        return fail("pattern is required.".into());
    }
    if !root.is_dir() {
        return fail(format!("{} is not a directory.", root.display()));
    }
    let re = match glob_regex(&pattern) {
        Ok(re) => re,
        Err(e) => return fail(e),
    };
    let mut found: Vec<(SystemTime, String)> = Vec::new();
    let whole = walk(&root, &pattern, stop, |path, rel| {
        if re.is_match(rel) {
            let modified = std::fs::metadata(path).and_then(|m| m.modified()).unwrap_or(SystemTime::UNIX_EPOCH);
            found.push((modified, path.to_string_lossy().into_owned()));
        }
        true
    });
    found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let total = found.len();
    let mut out: Vec<String> = found.into_iter().take(GLOB_LIMIT).map(|(_, p)| p).collect();
    if total == 0 {
        out.push("No files found.".into());
    } else if total > GLOB_LIMIT {
        out.push(format!("[{total} files matched; showing the {GLOB_LIMIT} newest. Narrow the pattern or the path.]"));
    }
    if !whole {
        out.push("[the search stopped early: too many files]".into());
    }
    Outcome { item: Some(item(id, ChatItemKind::Tool, "Glob", title, Some(format!("{total} files")), true)), result: out.join("\n") }
}

pub fn grep(id: &str, args: &Value, ws: &Workspace, stop: &AtomicBool) -> Outcome {
    let pattern = args["pattern"].as_str().unwrap_or("").to_string();
    let root = target_of("grep", args, ws);
    let title = format!("{pattern} in {}", ws.shown(&root));
    let fail = |e: String| Outcome { item: Some(item(id, ChatItemKind::Tool, "Grep", title.clone(), Some("Failed".into()), false)), result: format!("Error: {e}") };
    if pattern.is_empty() {
        return fail("pattern is required.".into());
    }
    let re = match RegexBuilder::new(&pattern).case_insensitive(args["ignore_case"].as_bool().unwrap_or(false)).size_limit(1 << 22).build() {
        Ok(re) => re,
        Err(e) => return fail(format!("Invalid regular expression: {e}")),
    };
    let include = match args["include"].as_str().filter(|s| !s.trim().is_empty()) {
        Some(g) => match glob_regex(g) {
            Ok(r) => Some(r),
            Err(e) => return fail(e),
        },
        None => None,
    };
    let mut groups: Vec<String> = Vec::new();
    let mut matches = 0usize;
    let mut search = |path: &Path, rel: &str| -> bool {
        if include.as_ref().is_some_and(|r| !r.is_match(rel)) {
            return true;
        }
        if std::fs::metadata(path).map(|m| m.len() > GREP_FILE_BYTES).unwrap_or(true) {
            return true;
        }
        let Ok(bytes) = std::fs::read(path) else { return true };
        if bytes.iter().take(8192).any(|b| *b == 0) {
            return true;
        }
        let text = String::from_utf8_lossy(&bytes);
        let mut rows = Vec::new();
        for (n, line) in text.lines().enumerate() {
            if re.is_match(line) {
                matches += 1;
                if matches <= GREP_LIMIT {
                    rows.push(format!("  {}: {}", n + 1, line_cut(line.trim_end(), 300)));
                }
            }
        }
        if !rows.is_empty() {
            groups.push(format!("{}\n{}", path.display(), rows.join("\n")));
        }
        true
    };
    let whole = if root.is_file() {
        let rel = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        search(&root, &rel);
        true
    } else if root.is_dir() {
        walk(&root, &pattern, stop, search)
    } else {
        return fail(format!("{} does not exist.", root.display()));
    };
    let mut out = if groups.is_empty() { "No matches found.".to_string() } else { groups.join("\n\n") };
    if matches > GREP_LIMIT {
        out.push_str(&format!("\n\n[{matches} matches; showing the first {GREP_LIMIT}. Narrow the pattern, path or include.]"));
    }
    if !whole {
        out.push_str("\n[the search stopped early: too many files]");
    }
    Outcome { item: Some(item(id, ChatItemKind::Tool, "Grep", title, Some(format!("{matches} matches")), true)), result: out }
}

fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Cannot create {}: {e}", parent.display()))?;
    }
    std::fs::write(path, text).map_err(|e| format!("Cannot write {}: {e}", path.display()))
}

fn preview(text: &str, sign: char, lines: usize) -> String {
    let mut out: Vec<String> = text.lines().take(lines).map(|l| format!("{sign} {l}")).collect();
    let total = text.lines().count();
    if total > lines {
        out.push(format!("  … {} more lines", total - lines));
    }
    out.join("\n")
}

pub fn write(id: &str, args: &Value, ws: &Workspace) -> Outcome {
    let path = target_of("write", args, ws);
    let shown = ws.shown(&path);
    let Some(content) = args["content"].as_str() else {
        return Outcome { item: Some(item(id, ChatItemKind::Tool, "Write", String::new(), Some(shown), false)), result: "Error: content is required.".into() };
    };
    if path.is_dir() {
        return Outcome { item: Some(item(id, ChatItemKind::Tool, "Write", String::new(), Some(shown), false)), result: format!("Error: {} is a directory.", path.display()) };
    }
    let existed = path.exists();
    match write_atomic(&path, content) {
        Ok(()) => Outcome {
            item: Some(item(id, ChatItemKind::Tool, if existed { "Write" } else { "Create" }, preview(content, '+', 40), Some(shown), true)),
            result: format!("{} {} ({} lines).", if existed { "Replaced" } else { "Created" }, path.display(), content.lines().count()),
        },
        Err(e) => Outcome { item: Some(item(id, ChatItemKind::Tool, "Write", String::new(), Some(shown), false)), result: format!("Error: {e}") },
    }
}

pub fn edit(id: &str, args: &Value, ws: &Workspace) -> Outcome {
    let path = target_of("edit", args, ws);
    let shown = ws.shown(&path);
    let fail = |e: String| Outcome { item: Some(item(id, ChatItemKind::Tool, "Edit", String::new(), Some(shown.clone()), false)), result: format!("Error: {e}") };
    let (Some(old), Some(new)) = (args["old_string"].as_str(), args["new_string"].as_str()) else {
        return fail("old_string and new_string are required.".into());
    };
    if old.is_empty() {
        return fail("old_string is empty. Use write to create a file.".into());
    }
    if old == new {
        return fail("old_string and new_string are the same.".into());
    }
    let text = match text_of(&path) {
        Ok(t) => t,
        Err(e) => return fail(e),
    };
    let bom = std::fs::read(&path).map(|b| b.starts_with(&[0xEF, 0xBB, 0xBF])).unwrap_or(false);
    let (mut old_s, mut new_s) = (old.to_string(), new.to_string());
    if !text.contains(&old_s) && text.contains("\r\n") && !old.contains('\r') {
        old_s = old.replace('\n', "\r\n");
        new_s = new.replace('\n', "\r\n");
    }
    let count = text.matches(&old_s).count();
    let all = args["replace_all"].as_bool().unwrap_or(false);
    if count == 0 {
        return fail(format!("old_string was not found in {}. Read the file again and copy the text exactly.", path.display()));
    }
    if count > 1 && !all {
        return fail(format!("old_string appears {count} times in {}. Add surrounding lines to make it unique, or set replace_all.", path.display()));
    }
    let changed = if all { text.replace(&old_s, &new_s) } else { text.replacen(&old_s, &new_s, 1) };
    let written = if bom { format!("\u{feff}{changed}") } else { changed };
    match write_atomic(&path, &written) {
        Ok(()) => {
            let diff = format!("{}\n{}", preview(old, '-', 30), preview(new, '+', 30));
            Outcome {
                item: Some(item(id, ChatItemKind::Tool, "Edit", diff, Some(shown), true)),
                result: format!("Edited {} ({} replacement{}).", path.display(), if all { count } else { 1 }, if all && count != 1 { "s" } else { "" }),
            }
        }
        Err(e) => fail(e),
    }
}

pub fn todo(id: &str, args: &Value) -> Outcome {
    let Some(list) = args["todos"].as_array() else {
        return Outcome { item: None, result: "Error: todos must be an array.".into() };
    };
    let lines: Vec<String> = list.iter().map(|t| {
        let mark = match t["status"].as_str() {
            Some("completed") => "[x]",
            Some("in_progress") => "[~]",
            _ => "[ ]",
        };
        format!("{mark} {}", t["content"].as_str().unwrap_or("").trim())
    }).collect();
    let done = list.iter().filter(|t| t["status"] == "completed").count();
    let mut note = ChatItem::new(id, ChatItemKind::Note, lines.join("\n"));
    note.title = Some("Tasks".into());
    note.detail = Some(format!("{done} of {} done", list.len()));
    Outcome { item: Some(note), result: format!("Todos updated: {done} of {} completed.", list.len()) }
}

fn shell_program() -> (String, Vec<String>) {
    if cfg!(windows) {
        let pwsh = crate::cli_update::locate_for_inspection("pwsh").map(|p| p.to_string_lossy().into_owned());
        (pwsh.unwrap_or_else(|| "powershell.exe".into()), vec!["-NoLogo".into(), "-NoProfile".into(), "-NonInteractive".into(), "-ExecutionPolicy".into(), "Bypass".into()])
    } else {
        ("bash".into(), Vec::new())
    }
}

fn kill_tree(pid: u32) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).creation_flags(0x0800_0000)
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").args(["-9", &pid.to_string()]).status();
    }
}

pub fn command(id: &str, args: &Value, ws: &Workspace, stop: &AtomicBool, running: &Mutex<Option<u32>>) -> Outcome {
    let text = args["command"].as_str().unwrap_or("").to_string();
    let description = args["description"].as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from);
    let mut shown = ChatItem::new(id, ChatItemKind::Command, "");
    shown.title = Some(head(&text, 512));
    shown.detail = description.clone();
    if text.trim().is_empty() {
        shown.status = Some(ChatItemStatus::Failed);
        return Outcome { item: Some(shown), result: "Error: command is required.".into() };
    }
    let workdir = target_of(shell_name(), args, ws);
    if !workdir.is_dir() {
        shown.status = Some(ChatItemStatus::Failed);
        return Outcome { item: Some(shown), result: format!("Error: workdir {} is not a directory.", workdir.display()) };
    }
    let timeout = number(&args["timeoutMs"]).filter(|t| *t > 0).unwrap_or(COMMAND_TIMEOUT_MS).min(COMMAND_TIMEOUT_MAX_MS);
    let (program, mut argv) = shell_program();
    let mut command = Command::new(&program);
    if cfg!(windows) {
        use base64::Engine;
        let script = format!("[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;$OutputEncoding=[System.Text.Encoding]::UTF8;$ProgressPreference='SilentlyContinue'\n{text}");
        let wide: Vec<u8> = script.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
        argv.push("-EncodedCommand".into());
        argv.push(base64::engine::general_purpose::STANDARD.encode(wide));
    } else {
        argv.push("-c".into());
        argv.push(text.clone());
    }
    command.args(&argv).current_dir(&workdir).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let mut child = match command.spawn() {
        Ok(c) => c,
        Err(e) => {
            shown.status = Some(ChatItemStatus::Failed);
            return Outcome { item: Some(shown), result: format!("Error: the shell ({program}) could not start: {e}") };
        }
    };
    *running.lock().unwrap_or_else(|e| e.into_inner()) = Some(child.id());
    let reader = |pipe: Option<Box<dyn Read + Send>>| std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut bytes);
        }
        String::from_utf8_lossy(&bytes).into_owned()
    });
    let out = reader(child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let err = reader(child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let started = Instant::now();
    let mut ended = None;
    let mut timed_out = false;
    let mut stopped = false;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                ended = status.code();
                break;
            }
            Ok(None) => {}
            Err(_) => break,
        }
        if stop.load(Ordering::SeqCst) {
            stopped = true;
        } else if started.elapsed() >= Duration::from_millis(timeout) {
            timed_out = true;
        }
        if stopped || timed_out {
            kill_tree(child.id());
            let _ = child.kill();
            ended = child.wait().ok().and_then(|s| s.code());
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    *running.lock().unwrap_or_else(|e| e.into_inner()) = None;
    let stdout = out.join().unwrap_or_default();
    let stderr = err.join().unwrap_or_default();
    let mut joined = stdout.trim_end().to_string();
    if !stderr.trim().is_empty() {
        if !joined.is_empty() {
            joined.push('\n');
        }
        joined.push_str(stderr.trim_end());
    }
    let (body, cut) = tail_chars(&joined, OUTPUT_CHARS);
    let code = ended.unwrap_or(1);
    let mut result = String::new();
    if cut {
        result.push_str("[output truncated to its tail]\n");
    }
    result.push_str(if body.is_empty() { "(no output)" } else { &body });
    if timed_out {
        result.push_str(&format!("\n[timed out after {timeout} ms and was stopped]"));
    }
    if stopped {
        result.push_str("\n[stopped by the user]");
    }
    if code != 0 || timed_out || stopped {
        result.push_str(&format!("\n[exit code: {code}]"));
    }
    let (ui, _) = tail_chars(&joined, super::super::TOOL_TEXT_BYTES / 2);
    shown.text = ui;
    shown.exit_code = Some(code);
    shown.status = Some(if code == 0 && !timed_out && !stopped { ChatItemStatus::Completed } else { ChatItemStatus::Failed });
    Outcome { item: Some(shown), result }
}

pub fn approval_summary(name: &str, args: &Value, ws: &Workspace, outside: bool) -> (ChatApprovalKind, String, Option<String>) {
    let path = target_of(name, args, ws);
    let place = if outside { " — outside the working folder".to_string() } else { String::new() };
    match name {
        "write" => (ChatApprovalKind::FileChange, format!("Write {}{place}", ws.shown(&path)), args["content"].as_str().map(|c| preview(c, '+', 60))),
        "edit" => (
            ChatApprovalKind::FileChange,
            format!("Edit {}{place}", ws.shown(&path)),
            Some(format!("{}\n{}", preview(args["old_string"].as_str().unwrap_or(""), '-', 30), preview(args["new_string"].as_str().unwrap_or(""), '+', 30))),
        ),
        "read" | "glob" | "grep" => (ChatApprovalKind::Tool, format!("Read {}{place}", path.display()), Some(serde_json::to_string_pretty(args).unwrap_or_default())),
        _ => {
            let command = args["command"].as_str().unwrap_or("");
            let first = command.lines().next().unwrap_or("");
            let summary = match args["description"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
                Some(d) => format!("{d}{place}"),
                None => format!("Run `{}`{place}", head(first, 200)),
            };
            (ChatApprovalKind::Command, summary, Some(head(command, 4096)))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spale-custom-tools-{name}-{}", crate::core::now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn paths_outside_the_folder_are_known_even_through_dot_dot() {
        let root = scratch("ws");
        std::fs::create_dir_all(root.join("src")).unwrap();
        let ws = Workspace::new(&root);
        assert!(ws.contains(&ws.resolve("src/a.rs")));
        assert!(ws.contains(&ws.resolve("new/dir/file.txt")));
        assert!(ws.contains(&ws.resolve(&root.to_string_lossy())));
        assert!(!ws.contains(&ws.resolve("../elsewhere.txt")));
        assert!(!ws.contains(&ws.resolve("src/../../x")));
        let sibling = format!("{}-other", root.to_string_lossy());
        assert!(!ws.contains(&ws.resolve(&sibling)), "a folder whose name only starts like the root is outside");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn modes_decide_like_the_chat_promises() {
        use ChatPermissionMode::*;
        let none = |_: &str| false;
        assert_eq!(decide(ReadOnly, false, Kind::Read, false, &none), Decision::Run);
        assert!(matches!(decide(ReadOnly, false, Kind::Write, false, &none), Decision::Refuse(_)));
        assert_eq!(decide(ReadOnly, false, Kind::Command, false, &none), Decision::Ask { grant: "command" });
        assert_eq!(decide(Ask, false, Kind::Write, false, &none), Decision::Ask { grant: "write" });
        assert_eq!(decide(Ask, false, Kind::Read, true, &none), Decision::Ask { grant: "read-outside" });
        assert_eq!(decide(AcceptEdits, false, Kind::Write, false, &none), Decision::Run);
        assert_eq!(decide(AcceptEdits, false, Kind::Write, true, &none), Decision::Ask { grant: "write-outside" });
        assert_eq!(decide(AcceptEdits, false, Kind::Command, false, &none), Decision::Ask { grant: "command" });
        assert_eq!(decide(FullAccess, false, Kind::Write, true, &none), Decision::Run);
        assert_eq!(decide(FullAccess, false, Kind::Command, true, &none), Decision::Run);
        assert!(matches!(decide(FullAccess, true, Kind::Write, false, &none), Decision::Refuse(_)), "plan mode changes nothing even with full access");
        assert_eq!(decide(Ask, false, Kind::Command, false, &|g| g == "command"), Decision::Run, "an answer for the whole chat is kept");
        assert_eq!(decide(Ask, false, Kind::Todo, false, &none), Decision::Run);
    }

    #[test]
    fn globs_match_like_the_tool_describes() {
        let re = glob_regex("*.ts").unwrap();
        assert!(re.is_match("a.ts") && re.is_match("src/deep/b.ts") && !re.is_match("a.tsx"));
        let re = glob_regex("src/**/*.test.js").unwrap();
        assert!(re.is_match("src/x.test.js") && re.is_match("src/a/b/x.test.js") && !re.is_match("lib/x.test.js"));
        let re = glob_regex("*.{js,jsx}").unwrap();
        assert!(re.is_match("a.js") && re.is_match("b/a.jsx") && !re.is_match("a.ts"));
    }

    #[test]
    fn read_edit_write_glob_and_grep_work_on_real_files() {
        let root = scratch("files");
        let ws = Workspace::new(&root);
        let stop = AtomicBool::new(false);
        let w = write("w", &json!({ "file_path": "src/a.txt", "content": "one\ntwo\nthree\n" }), &ws);
        assert!(w.result.starts_with("Created"), "{}", w.result);
        let r = read("r", &json!({ "file_path": "src/a.txt", "offset": 2, "limit": 1 }), &ws);
        assert!(r.result.contains("     2\ttwo") && !r.result.contains("one") && r.result.contains("continue with offset 3"), "{}", r.result);
        let e = edit("e", &json!({ "file_path": "src/a.txt", "old_string": "two", "new_string": "2" }), &ws);
        assert!(e.result.starts_with("Edited"), "{}", e.result);
        assert_eq!(std::fs::read_to_string(root.join("src/a.txt")).unwrap(), "one\n2\nthree\n");
        let missing = edit("e2", &json!({ "file_path": "src/a.txt", "old_string": "nope", "new_string": "x" }), &ws);
        assert!(missing.result.starts_with("Error: old_string was not found"));
        std::fs::write(root.join("src/crlf.txt"), "a\r\nb\r\n").unwrap();
        let crlf = edit("e3", &json!({ "file_path": "src/crlf.txt", "old_string": "a\nb", "new_string": "c\nd" }), &ws);
        assert!(crlf.result.starts_with("Edited"), "{}", crlf.result);
        assert_eq!(std::fs::read_to_string(root.join("src/crlf.txt")).unwrap(), "c\r\nd\r\n");
        let g = glob("g", &json!({ "pattern": "*.txt" }), &ws, &stop);
        assert!(g.result.contains("a.txt") && g.result.contains("crlf.txt"), "{}", g.result);
        let s = grep("s", &json!({ "pattern": "^th", "include": "*.txt" }), &ws, &stop);
        assert!(s.result.contains("3: three"), "{}", s.result);
        let t = todo("t", &json!({ "todos": [{ "content": "Read", "status": "completed" }, { "content": "Fix", "status": "in_progress" }] }));
        assert_eq!(t.item.unwrap().text, "[x] Read\n[~] Fix");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_command_runs_in_the_folder_and_reports_its_exit_code() {
        let root = scratch("cmd");
        let ws = Workspace::new(&root);
        let stop = AtomicBool::new(false);
        let running = Mutex::new(None);
        let script = if cfg!(windows) { "Write-Output 'hi there'; exit 3" } else { "echo 'hi there'; exit 3" };
        let out = command("c", &json!({ "description": "Say hi", "command": script }), &ws, &stop, &running);
        assert!(out.result.contains("hi there") && out.result.contains("[exit code: 3]"), "{}", out.result);
        let item = out.item.unwrap();
        assert_eq!(item.exit_code, Some(3));
        assert_eq!(item.detail.as_deref(), Some("Say hi"));
        let _ = std::fs::remove_dir_all(&root);
    }
}

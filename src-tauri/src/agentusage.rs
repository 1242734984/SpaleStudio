use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MAX_LOG_BYTES: u64 = 96 * 1024 * 1024;
const HEAD_BYTES: usize = 64 * 1024;
const MAX_FILES: usize = 4000;
const MATCH_WINDOW_MS: i64 = 10 * 60 * 1000;
const MATCH_SLACK_MS: i64 = 15 * 1000;

#[derive(Debug, Clone)]
pub struct Query {
    pub agent_id: String,
    pub cli: String,
    pub native_id: Option<String>,
    pub started_at: i64,
    pub since: i64,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Usage {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
    pub turns: u64,
    pub model: Option<String>,
    pub source: &'static str,
}

impl Usage {
    pub fn fresh(&self) -> u64 {
        self.input + self.output + self.cache_write
    }
    pub fn total(&self) -> u64 {
        self.fresh() + self.cache_read
    }
    fn to_json(&self) -> Value {
        json!({
            "input": self.input, "output": self.output,
            "cacheRead": self.cache_read, "cacheWrite": self.cache_write,
            "fresh": self.fresh(), "total": self.total(), "turns": self.turns,
            "model": self.model, "source": self.source,
        })
    }
}

#[derive(Debug, Clone)]
pub struct Session {
    pub id: String,
    pub created_ms: i64,
    pub place: Place,
}

#[derive(Debug, Clone)]
pub enum Place {
    File(PathBuf),
    OpencodeRow,
    KimiDir(PathBuf),
    Droid(PathBuf),
    Copilot(PathBuf),
    Gemini(Vec<PathBuf>),
    Qwen(PathBuf, PathBuf),
    Cline(PathBuf),
    Grok(PathBuf),
}

#[derive(Debug, Clone)]
pub struct Homes {
    pub claude_projects: PathBuf,
    pub codex_sessions: PathBuf,
    pub opencode_db: PathBuf,
    pub kimi_dir: PathBuf,
    pub droid_sessions: PathBuf,
    pub copilot_state: PathBuf,
    pub gemini_tmp: PathBuf,
    pub qwen_runtime: PathBuf,
    pub cline_sessions: PathBuf,
    pub grok_db: PathBuf,
}

impl Homes {
    pub fn real() -> Homes {
        let env = |k: &str| std::env::var(k).ok().filter(|v| !v.trim().is_empty());
        let home = PathBuf::from(env("USERPROFILE").or_else(|| env("HOME")).unwrap_or_default());
        let data = env("XDG_DATA_HOME").map(PathBuf::from).filter(|p| p.is_absolute()).unwrap_or_else(|| home.join(".local").join("share"));
        let kimi_new = home.join(".kimi-code");
        let kimi_old = home.join(".kimi");
        let factory_home = env("FACTORY_HOME_OVERRIDE").map(PathBuf::from).unwrap_or_else(|| home.clone());
        let copilot_home = env("COPILOT_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".copilot"));
        let gemini_home = env("GEMINI_CLI_HOME").map(PathBuf::from).unwrap_or_else(|| home.clone());
        let tilde = |v: String| match v.strip_prefix('~') {
            Some(rest) => home.join(rest.trim_start_matches(['/', '\\'])),
            None => PathBuf::from(v),
        };
        let qwen_runtime = env("QWEN_RUNTIME_DIR").map(tilde).or_else(|| env("QWEN_HOME").map(tilde)).unwrap_or_else(|| home.join(".qwen"));
        let cline_data = env("CLINE_DATA_DIR").map(PathBuf::from)
            .unwrap_or_else(|| env("CLINE_DIR").map(PathBuf::from).unwrap_or_else(|| home.join(".cline")).join("data"));
        let cline_sessions = env("CLINE_SESSION_DATA_DIR").map(PathBuf::from).unwrap_or_else(|| cline_data.join("sessions"));
        Homes {
            claude_projects: home.join(".claude").join("projects"),
            codex_sessions: home.join(".codex").join("sessions"),
            opencode_db: opencode_db_in(&data.join("opencode"), env("OPENCODE_DB").as_deref()),
            kimi_dir: if kimi_new.is_dir() || !kimi_old.is_dir() { kimi_new } else { kimi_old },
            droid_sessions: factory_home.join(".factory").join("sessions"),
            copilot_state: copilot_home.join("session-state"),
            gemini_tmp: gemini_home.join(".gemini").join("tmp"),
            qwen_runtime,
            cline_sessions,
            grok_db: home.join(".grok").join("grok.db"),
        }
    }

    #[cfg(test)]
    pub fn under(root: &Path) -> Homes {
        let none = root.join("none");
        Homes {
            claude_projects: none.join("claude"), codex_sessions: none.join("codex"),
            opencode_db: none.join("opencode.db"), kimi_dir: none.join("kimi"),
            droid_sessions: none.join("droid"), copilot_state: none.join("copilot"),
            gemini_tmp: none.join("gemini"), qwen_runtime: none.join("qwen"),
            cline_sessions: none.join("cline"), grok_db: none.join("grok.db"),
        }
    }
}

pub fn opencode_db_in(dir: &Path, env_db: Option<&str>) -> PathBuf {
    if let Some(v) = env_db.map(str::trim).filter(|v| !v.is_empty() && *v != ":memory:") {
        let p = PathBuf::from(v);
        return if p.is_absolute() { p } else { dir.join(p) };
    }
    let default = dir.join("opencode.db");
    if default.is_file() { return default; }
    let mut newest: Option<(std::time::SystemTime, PathBuf)> = None;
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten().take(MAX_FILES) {
            let name = e.file_name().to_string_lossy().to_string();
            if !(name.starts_with("opencode-") && name.ends_with(".db")) { continue; }
            let Ok(meta) = e.metadata() else { continue };
            if !meta.is_file() { continue; }
            let at = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
            if newest.as_ref().is_none_or(|(t, _)| at > *t) { newest = Some((at, e.path())); }
        }
    }
    newest.map(|(_, p)| p).unwrap_or(default)
}


pub fn norm_dir(p: &str) -> String {
    p.replace('\\', "/").trim_end_matches('/').to_ascii_lowercase()
}

fn u64_of(v: Option<&Value>) -> u64 {
    v.and_then(|x| x.as_u64().or_else(|| x.as_f64().map(|f| f.max(0.0) as u64))).unwrap_or(0)
}

fn ms_of(t: std::io::Result<std::time::SystemTime>) -> i64 {
    t.ok()
        .and_then(|x| x.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn file_created_ms(p: &Path) -> i64 {
    let Ok(meta) = std::fs::metadata(p) else { return 0 };
    let c = ms_of(meta.created());
    if c > 0 { c } else { ms_of(meta.modified()) }
}

pub fn iso_ms(s: &str) -> i64 {
    let b = s.as_bytes();
    if b.len() < 19 { return 0; }
    let num = |from: usize, to: usize| -> Option<i64> { s.get(from..to)?.parse::<i64>().ok() };
    let (Some(y), Some(mo), Some(d), Some(h), Some(mi), Some(sec)) = (num(0, 4), num(5, 7), num(8, 10), num(11, 13), num(14, 16), num(17, 19)) else { return 0 };
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) { return 0; }
    let (yy, m) = if mo <= 2 { (y - 1, mo + 9) } else { (y, mo - 3) };
    let era = if yy >= 0 { yy } else { yy - 399 } / 400;
    let yoe = yy - era * 400;
    let doy = (153 * m + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let mut ms = ((days * 86400 + h * 3600 + mi * 60 + sec) * 1000) as i64;
    if b.get(19) == Some(&b'.') {
        let frac: String = s[20..].chars().take_while(|c| c.is_ascii_digit()).collect();
        if !frac.is_empty() {
            let scaled = format!("{:0<3}", &frac[..frac.len().min(3)]);
            ms += scaled.parse::<i64>().unwrap_or(0);
        }
    }
    if let Some(pos) = s.rfind(['+', '-']) {
        if pos > 19 {
            let off = &s[pos..];
            if off.len() >= 6 {
                if let (Ok(oh), Ok(om)) = (off[1..3].parse::<i64>(), off[4..6].parse::<i64>()) {
                    let sign = if off.starts_with('+') { -1 } else { 1 };
                    ms += sign * (oh * 3600 + om * 60) * 1000;
                }
            }
        }
    }
    ms
}

fn read_capped(p: &Path) -> Option<String> {
    let meta = std::fs::metadata(p).ok()?;
    if !meta.is_file() { return None; }
    if meta.len() > MAX_LOG_BYTES {
        use std::io::Read;
        let mut f = std::fs::File::open(p).ok()?;
        let mut buf = vec![0u8; MAX_LOG_BYTES as usize];
        let n = f.read(&mut buf).ok()?;
        buf.truncate(n);
        return Some(String::from_utf8_lossy(&buf).into_owned());
    }
    std::fs::read_to_string(p).ok()
}

fn read_head(p: &Path) -> Option<String> {
    use std::io::Read;
    let mut f = std::fs::File::open(p).ok()?;
    let mut buf = vec![0u8; HEAD_BYTES];
    let n = f.read(&mut buf).ok()?;
    buf.truncate(n);
    Some(String::from_utf8_lossy(&buf).into_owned())
}


pub fn claude_project_dir(cwd: &str) -> String {
    cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

pub fn claude_session_by_id(projects_root: &Path, id: &str) -> Option<Session> {
    if id.is_empty() || id.contains(['/', '\\', '.']) { return None; }
    let dirs = std::fs::read_dir(projects_root).ok()?;
    for d in dirs.flatten().take(MAX_FILES) {
        let p = d.path().join(format!("{id}.jsonl"));
        if !p.is_file() { continue; }
        let created = read_head(&p)
            .and_then(|h| h.lines().take(40).filter_map(|l| serde_json::from_str::<Value>(l).ok()).find_map(|v| v.get("timestamp").and_then(|x| x.as_str()).map(iso_ms)))
            .filter(|ms| *ms > 0)
            .unwrap_or_else(|| file_created_ms(&p));
        return Some(Session { id: id.to_string(), created_ms: created, place: Place::File(p) });
    }
    None
}

/// A conversation is read from its end at most this far back for its mode: turns with many pictures are long.
const MODE_WITHIN: u64 = 64 * 1024 * 1024;

/// The mode a line of a conversation names: Claude Code writes `{"type":"permission-mode","permissionMode":"auto",…}`
/// after a turn, and the mode of the moment into each message of the person. A subagent's lines are not the person's.
fn mode_in_line(line: &[u8]) -> Option<String> {
    const FIELD: &[u8] = b"\"permissionMode\"";
    if !line.windows(FIELD.len()).any(|part| part == FIELD) { return None; }
    let v: Value = serde_json::from_slice(line).ok()?;
    if !matches!(v.get("type").and_then(Value::as_str), Some("permission-mode" | "user")) || v.get("isSidechain").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    let mode = v.get("permissionMode").and_then(Value::as_str)?;
    (!mode.is_empty() && mode.len() <= 32 && mode.bytes().all(|b| b.is_ascii_alphanumeric())).then(|| mode.to_string())
}

/// The last mode in a conversation file. These grow to hundreds of megabytes, so it is read from the end.
fn last_mode_in(path: &Path, step: usize) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path).ok()?;
    let end = file.metadata().ok()?.len();
    let mut at = end;
    // The start of the line the last step began in the middle of.
    let mut rest: Vec<u8> = Vec::new();
    while at > 0 && end - at < MODE_WITHIN {
        let size = (step as u64).min(at);
        at -= size;
        file.seek(SeekFrom::Start(at)).ok()?;
        let mut part = vec![0u8; size as usize];
        file.read_exact(&mut part).ok()?;
        part.append(&mut rest);
        let whole = if at == 0 { 0 } else {
            match part.iter().position(|b| *b == b'\n') { Some(n) => n + 1, None => { rest = part; continue; } }
        };
        if let Some(mode) = part[whole..].rsplit(|b| *b == b'\n').find_map(mode_in_line) { return Some(mode); }
        part.truncate(whole);
        rest = part;
    }
    None
}

/// The permission mode Claude Code last wrote into a conversation of this computer, in its own words.
pub fn claude_last_mode(id: &str) -> Value {
    let Some(projects) = crate::claude_sessions::config_dir(&[]).map(|dir| dir.join("projects")) else { return Value::Null };
    let Some(Session { place: Place::File(path), .. }) = claude_session_by_id(&projects, id) else { return Value::Null };
    last_mode_in(&path, 1024 * 1024).map(Value::String).unwrap_or(Value::Null)
}

pub fn claude_sessions(projects_root: &Path, cwd: &str) -> Vec<Session> {
    let want = norm_dir(cwd);
    let mut out = Vec::new();
    let Ok(dirs) = std::fs::read_dir(projects_root) else { return out };
    let only = if cwd.is_empty() { None } else { Some(claude_project_dir(cwd).to_ascii_lowercase()) };
    let mut seen = 0usize;
    for d in dirs.flatten() {
        if !d.file_type().map(|t| t.is_dir()).unwrap_or(false) { continue; }
        if let Some(only) = &only {
            if d.file_name().to_string_lossy().to_ascii_lowercase() != *only { continue; }
        }
        let Ok(files) = std::fs::read_dir(d.path()) else { continue };
        for f in files.flatten() {
            seen += 1;
            if seen > MAX_FILES { return out; }
            let p = f.path();
            if p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("jsonl")) != Some(true) { continue; }
            let Some(head) = read_head(&p) else { continue };
            let mut cwd_here = String::new();
            let mut sid = String::new();
            let mut first_ts = 0i64;
            for line in head.lines().take(40) {
                let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
                if cwd_here.is_empty() { if let Some(c) = v.get("cwd").and_then(|x| x.as_str()) { cwd_here = c.to_string(); } }
                if sid.is_empty() { if let Some(s) = v.get("sessionId").and_then(|x| x.as_str()) { sid = s.to_string(); } }
                if first_ts == 0 { if let Some(t) = v.get("timestamp").and_then(|x| x.as_str()) { first_ts = iso_ms(t); } }
                if !cwd_here.is_empty() && !sid.is_empty() && first_ts != 0 { break; }
            }
            if sid.is_empty() { sid = p.file_stem().unwrap_or_default().to_string_lossy().to_string(); }
            if !want.is_empty() && norm_dir(&cwd_here) != want { continue; }
            let created = if first_ts > 0 { first_ts } else { file_created_ms(&p) };
            out.push(Session { id: sid, created_ms: created, place: Place::File(p) });
        }
    }
    out
}

#[cfg(test)]
pub fn claude_usage(p: &Path) -> Option<Usage> { claude_usage_since(p, 0) }

pub fn claude_usage_since(p: &Path, since: i64) -> Option<Usage> {
    let mut total = claude_transcript_usage(p, since);
    let Ok(rd) = std::fs::read_dir(p.with_extension("").join("subagents")) else { return total };
    let mut subs: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|f| f.extension().and_then(|x| x.to_str()) == Some("jsonl")).take(MAX_FILES).collect();
    subs.sort();
    for sub in &subs {
        let Some(u) = claude_transcript_usage(sub, since) else { continue };
        match total.as_mut() {
            Some(t) => {
                t.input += u.input; t.output += u.output;
                t.cache_read += u.cache_read; t.cache_write += u.cache_write;
                t.turns += u.turns;
                if t.model.is_none() { t.model = u.model; }
            }
            None => total = Some(u),
        }
    }
    total
}

struct ClaudeRead {
    offset: u64,
    head: u64,
    since: i64,
    by_msg: std::collections::HashMap<String, Usage>,
    model: Option<String>,
    used: u64,
}

const CLAUDE_READS_KEPT: usize = 128;
const CLAUDE_READ_BUDGET: u64 = 512 * 1024 * 1024;
const CLAUDE_LINE_MAX: usize = 32 * 1024 * 1024;

type ClaudeReads = std::sync::Mutex<(u64, std::collections::HashMap<PathBuf, ClaudeRead>)>;
fn claude_reads() -> &'static ClaudeReads {
    static READS: std::sync::OnceLock<ClaudeReads> = std::sync::OnceLock::new();
    READS.get_or_init(|| std::sync::Mutex::new((0, std::collections::HashMap::new())))
}

fn claude_next_line<R: std::io::BufRead>(reader: &mut R, line: &mut Vec<u8>) -> std::io::Result<(u64, bool, bool)> {
    line.clear();
    let (mut consumed, mut kept) = (0u64, true);
    loop {
        let buf = reader.fill_buf()?;
        if buf.is_empty() { return Ok((consumed, false, kept)); }
        let (take, done) = match buf.iter().position(|b| *b == b'\n') { Some(at) => (at + 1, true), None => (buf.len(), false) };
        if kept {
            if line.len() + take <= CLAUDE_LINE_MAX { line.extend_from_slice(&buf[..take]); } else { kept = false; line.clear(); }
        }
        reader.consume(take);
        consumed += take as u64;
        if done { return Ok((consumed, true, kept)); }
    }
}

fn claude_line(line: &[u8], since: i64, read: &mut ClaudeRead) {
    let text = String::from_utf8_lossy(line);
    if !text.contains("\"assistant\"") || !text.contains("\"usage\"") { return; }
    let Ok(v) = serde_json::from_str::<Value>(&text) else { return };
    if v.get("type").and_then(|t| t.as_str()) != Some("assistant") { return; }
    if since > 0 {
        let ts = v.get("timestamp").and_then(|x| x.as_str()).map(iso_ms).unwrap_or(0);
        if ts > 0 && ts < since { return; }
    }
    let Some(m) = v.get("message") else { return };
    let Some(u) = m.get("usage") else { return };
    if let Some(md) = m.get("model").and_then(|x| x.as_str()) { read.model = Some(md.to_string()); }
    let id = m.get("id").and_then(|x| x.as_str()).map(String::from).unwrap_or_else(|| format!("at-{}", read.offset));
    read.by_msg.insert(id, Usage {
        input: u64_of(u.get("input_tokens")),
        output: u64_of(u.get("output_tokens")),
        cache_read: u64_of(u.get("cache_read_input_tokens")),
        cache_write: u64_of(u.get("cache_creation_input_tokens")),
        turns: 1,
        model: None,
        source: "claude-transcript",
    });
}

fn claude_transcript_usage(p: &Path, since: i64) -> Option<Usage> {
    use std::hash::{Hash, Hasher};
    use std::io::{Read, Seek, SeekFrom};
    let meta = std::fs::metadata(p).ok()?;
    if !meta.is_file() { return None; }
    let len = meta.len();
    let mut file = std::fs::File::open(p).ok()?;
    let mut first = [0u8; 512];
    let n = file.read(&mut first).ok()?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    first[..n].hash(&mut hasher);
    let head = hasher.finish();
    let kept = claude_reads().lock().ok().and_then(|mut reads| reads.1.remove(p));
    let mut read = match kept {
        Some(read) if read.head == head && read.since == since && read.offset <= len => read,
        _ => ClaudeRead { offset: 0, head, since, by_msg: std::collections::HashMap::new(), model: None, used: 0 },
    };
    if read.offset < len && file.seek(SeekFrom::Start(read.offset)).is_ok() {
        let mut reader = std::io::BufReader::with_capacity(256 * 1024, file);
        let mut line = Vec::new();
        let mut left = CLAUDE_READ_BUDGET;
        while left > 0 {
            let Ok((consumed, whole, held)) = claude_next_line(&mut reader, &mut line) else { break };
            if consumed == 0 { break; }
            if held { claude_line(&line, since, &mut read); }
            if !whole { break; }
            read.offset += consumed;
            left = left.saturating_sub(consumed);
        }
    }
    let total = if read.by_msg.is_empty() { None } else {
        let mut total = Usage { source: "claude-transcript", model: read.model.clone(), ..Default::default() };
        for u in read.by_msg.values() {
            total.input += u.input; total.output += u.output;
            total.cache_read += u.cache_read; total.cache_write += u.cache_write;
            total.turns += 1;
        }
        Some(total)
    };
    if let Ok(mut reads) = claude_reads().lock() {
        reads.0 += 1;
        read.used = reads.0;
        if reads.1.len() >= CLAUDE_READS_KEPT {
            if let Some(oldest) = reads.1.iter().min_by_key(|(_, kept)| kept.used).map(|(path, _)| path.clone()) { reads.1.remove(&oldest); }
        }
        reads.1.insert(p.to_path_buf(), read);
    }
    total
}


pub fn codex_sessions(sessions_root: &Path, cwd: &str) -> Vec<Session> {
    let want = norm_dir(cwd);
    let mut files = Vec::new();
    fn walk(dir: &Path, depth: usize, files: &mut Vec<PathBuf>) {
        if files.len() > MAX_FILES { return; }
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                if depth < 3 { walk(&p, depth + 1, files); }
            } else if p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("rollout-") && n.ends_with(".jsonl")) {
                files.push(p);
            }
        }
    }
    walk(sessions_root, 0, &mut files);
    let mut out = Vec::new();
    for p in files {
        let Some(head) = read_head(&p) else { continue };
        let Some(first) = head.lines().next() else { continue };
        let Ok(v) = serde_json::from_str::<Value>(first) else { continue };
        if v.get("type").and_then(|t| t.as_str()) != Some("session_meta") { continue; }
        let pl = v.get("payload").cloned().unwrap_or(Value::Null);
        let cwd_here = pl.get("cwd").and_then(|x| x.as_str()).unwrap_or("").to_string();
        if !want.is_empty() && norm_dir(&cwd_here) != want { continue; }
        let id = pl.get("id").or_else(|| pl.get("session_id")).and_then(|x| x.as_str()).unwrap_or("").to_string();
        if id.is_empty() { continue; }
        let ts = pl.get("timestamp").or_else(|| v.get("timestamp")).and_then(|x| x.as_str()).map(iso_ms).unwrap_or(0);
        let created = if ts > 0 { ts } else { file_created_ms(&p) };
        out.push(Session { id, created_ms: created, place: Place::File(p) });
    }
    out
}

#[cfg(test)]
pub fn codex_usage(p: &Path) -> Option<Usage> { codex_usage_since(p, 0) }

pub fn codex_usage_since(p: &Path, since: i64) -> Option<Usage> {
    let text = read_capped(p)?;
    let mut last: Option<Value> = None;
    let mut base: Option<Value> = None;
    let mut ledger: Option<Value> = None;
    let mut ledger_base: Option<Value> = None;
    let mut model = None;
    let mut turns = 0u64;
    for line in text.lines() {
        if line.contains("\"token_usage_record\"") {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                if v["type"] == "token_usage_record" {
                    if let Some(u) = v.pointer("/payload/thread_token_usage").filter(|u|
                        u.get("input_tokens").and_then(Value::as_u64).is_some()
                        && u.get("output_tokens").and_then(Value::as_u64).is_some()) {
                        let ts = v.get("timestamp").and_then(Value::as_str).map(iso_ms).unwrap_or(0);
                        if since > 0 && ts > 0 && ts < since { ledger_base = Some(u.clone()); }
                        ledger = Some(u.clone());
                    }
                }
            }
        } else if line.contains("\"token_count\"") {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                if v.pointer("/payload/type").and_then(|t| t.as_str()) == Some("token_count") {
                    if let Some(u) = v.pointer("/payload/info/total_token_usage") {
                        let ts = v.get("timestamp").and_then(|x| x.as_str()).map(iso_ms).unwrap_or(0);
                        if since > 0 && ts > 0 && ts < since { base = Some(u.clone()); }
                        last = Some(u.clone());
                    }
                }
            }
        } else if line.contains("\"turn_context\"") {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                if let Some(m) = v.pointer("/payload/model").and_then(|x| x.as_str()) { model = Some(m.to_string()); }
                let ts = v.get("timestamp").and_then(|x| x.as_str()).map(iso_ms).unwrap_or(0);
                if !(since > 0 && ts > 0 && ts < since) { turns += 1; }
            }
        }
    }
    let (u, b) = match ledger {
        Some(total) => (total, ledger_base.unwrap_or(Value::Null)),
        None => (last?, base.unwrap_or(Value::Null)),
    };
    let field = |k: &str| u64_of(u.get(k)).saturating_sub(u64_of(b.get(k)));
    let input_all = field("input_tokens");
    let cached = field("cached_input_tokens");
    Some(Usage {
        input: input_all.saturating_sub(cached),
        output: field("output_tokens"),
        cache_read: cached,
        cache_write: field("cache_write_input_tokens"),
        turns,
        model,
        source: "codex-rollout",
    })
}


const OPENCODE_SESSION_TABLES: [&str; 2] = ["session_v2", "session"];
const OPENCODE_COLUMNS: [&str; 9] = [
    "id", "parent_id", "directory", "time_created",
    "tokens_input", "tokens_output", "tokens_reasoning", "tokens_cache_read", "tokens_cache_write",
];

fn opencode_columns(conn: &rusqlite::Connection, table: &str) -> Vec<String> {
    let is_table: bool = conn
        .query_row("select exists(select 1 from sqlite_schema where type = 'table' and name = ?1)", [table], |r| r.get(0))
        .unwrap_or(false);
    if !is_table { return Vec::new(); }
    let Ok(mut stmt) = conn.prepare("select name from pragma_table_info(?1)") else { return Vec::new() };
    let Ok(rows) = stmt.query_map([table], |r| r.get::<_, String>(0)) else { return Vec::new() };
    rows.flatten().collect()
}

enum OpencodeFilter<'a> {
    Dir(&'a str),
    Id(&'a str),
}

fn read_opencode(db: &Path, filter: OpencodeFilter) -> Vec<(Session, Usage)> {
    let mut out = Vec::new();
    if !db.is_file() { return out; }
    let flags = rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let Ok(conn) = rusqlite::Connection::open_with_flags(db, flags) else { return out };
    let _ = conn.busy_timeout(std::time::Duration::from_millis(400));
    let _ = conn.execute_batch("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;");
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for table in OPENCODE_SESSION_TABLES {
        let cols = opencode_columns(&conn, table);
        if !OPENCODE_COLUMNS.iter().all(|c| cols.iter().any(|x| x == c)) { continue; }
        let model = if cols.iter().any(|x| x == "model") { "model" } else { "null" };
        let (cond, arg) = match filter {
            OpencodeFilter::Dir(cwd) => ("parent_id is null and (?1 = '' or lower(rtrim(replace(directory, char(92), '/'), '/')) = ?1)", norm_dir(cwd)),
            OpencodeFilter::Id(id) => ("id = ?1", id.to_string()),
        };
        let sql = format!(
            "select id, time_created, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, {model} \
             from {table} where {cond} order by time_created desc limit 2000"
        );
        let Ok(mut stmt) = conn.prepare(&sql) else { continue };
        let rows = stmt.query_map([&arg], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<i64>>(1)?.unwrap_or(0),
                r.get::<_, Option<f64>>(2)?.unwrap_or(0.0),
                r.get::<_, Option<f64>>(3)?.unwrap_or(0.0),
                r.get::<_, Option<f64>>(4)?.unwrap_or(0.0),
                r.get::<_, Option<f64>>(5)?.unwrap_or(0.0),
                r.get::<_, Option<f64>>(6)?.unwrap_or(0.0),
                r.get::<_, Option<String>>(7)?.unwrap_or_default(),
            ))
        });
        let Ok(rows) = rows else { continue };
        for row in rows.flatten() {
            let (id, created, ti, to, tr, tcr, tcw, model_json) = row;
            if !seen.insert(id.clone()) { continue; }
            let model = serde_json::from_str::<Value>(&model_json).ok()
                .and_then(|m| m.get("id").and_then(|x| x.as_str()).map(String::from));
            let usage = Usage {
                input: ti.max(0.0) as u64,
                output: (to.max(0.0) + tr.max(0.0)) as u64,
                cache_read: tcr.max(0.0) as u64,
                cache_write: tcw.max(0.0) as u64,
                turns: 0,
                model,
                source: "opencode-db",
            };
            out.push((Session { id, created_ms: created, place: Place::OpencodeRow }, usage));
        }
    }
    out
}

pub fn opencode_sessions(db: &Path, cwd: &str) -> Vec<(Session, Usage)> {
    read_opencode(db, OpencodeFilter::Dir(cwd))
}

pub fn opencode_session_by_id(db: &Path, id: &str) -> Option<(Session, Usage)> {
    if id.is_empty() { return None; }
    read_opencode(db, OpencodeFilter::Id(id)).into_iter().next()
}


pub fn kimi_sessions(kimi_dir: &Path, cwd: &str) -> Vec<Session> {
    let want = norm_dir(cwd);
    let mut out = Vec::new();
    let Ok(index) = std::fs::read_to_string(kimi_dir.join("session_index.jsonl")) else { return out };
    for line in index.lines().rev().take(MAX_FILES) {
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        let work = v.get("workDir").and_then(|x| x.as_str()).unwrap_or("");
        if !want.is_empty() && norm_dir(work) != want { continue; }
        let id = v.get("sessionId").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let dir = v.get("sessionDir").and_then(|x| x.as_str()).map(PathBuf::from);
        let (Some(dir), false) = (dir, id.is_empty()) else { continue };
        let created = std::fs::read_to_string(dir.join("state.json")).ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|s| s.get("createdAt").and_then(|x| x.as_str()).map(iso_ms))
            .filter(|ms| *ms > 0)
            .unwrap_or_else(|| file_created_ms(&dir));
        out.push(Session { id, created_ms: created, place: Place::KimiDir(dir) });
    }
    out
}

pub fn kimi_usage(dir: &Path) -> Option<Usage> {
    let text = read_capped(&dir.join("agents").join("main").join("wire.jsonl"))?;
    let mut u = Usage { source: "kimi-wire", ..Default::default() };
    let mut any = false;
    for line in text.lines() {
        if !line.contains("\"step.end\"") { continue; }
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        let Some(us) = v.pointer("/event/usage") else { continue };
        any = true;
        u.input += u64_of(us.get("inputOther"));
        u.output += u64_of(us.get("output"));
        u.cache_read += u64_of(us.get("inputCacheRead"));
        u.cache_write += u64_of(us.get("inputCacheCreation"));
        u.turns += 1;
    }
    if any { Some(u) } else { None }
}


pub fn droid_slug(cwd: &str) -> String {
    let t = cwd.trim_end_matches(['\\', '/']);
    let b = t.as_bytes();
    let t = if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' { format!("{}{}", &t[..1], &t[2..]) } else { t.to_string() };
    let mut out = String::from("-");
    let mut sep = false;
    for c in t.chars() {
        if c == '\\' || c == '/' { if !sep { out.push('-'); } sep = true; } else { out.push(c); sep = false; }
    }
    out
}

pub fn droid_sessions(root: &Path, cwd: &str, top_level: bool) -> Vec<Session> {
    let want = norm_dir(cwd);
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(root) else { return out };
    let mut dirs: Vec<PathBuf> = rd.flatten()
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter(|e| !e.file_name().to_string_lossy().eq_ignore_ascii_case("btw"))
        .map(|e| e.path())
        .take(MAX_FILES)
        .collect();
    if !want.is_empty() {
        let slug = droid_slug(cwd).to_ascii_lowercase();
        let own: Vec<PathBuf> = dirs.iter().filter(|d| d.file_name().is_some_and(|n| n.to_string_lossy().to_ascii_lowercase() == slug)).cloned().collect();
        if !own.is_empty() { dirs = own; }
    }
    let mut seen = 0usize;
    for d in dirs {
        let Ok(files) = std::fs::read_dir(&d) else { continue };
        for f in files.flatten() {
            seen += 1;
            if seen > MAX_FILES { return out; }
            let p = f.path();
            let Some(name) = p.file_name().and_then(|n| n.to_str()).map(String::from) else { continue };
            let Some(stem) = name.strip_suffix(".jsonl") else { continue };
            let Some(head) = read_head(&p) else { continue };
            let mut lines = head.lines();
            let Some(Ok(first)) = lines.next().map(serde_json::from_str::<Value>) else { continue };
            if first.get("type").and_then(Value::as_str) != Some("session_start") { continue; }
            let id = first.get("id").and_then(Value::as_str).unwrap_or(stem).to_string();
            if id.is_empty() { continue; }
            let has = |k: &str| first.get(k).is_some_and(|v| !v.is_null());
            if top_level && (has("parent") || has("callingSessionId")) { continue; }
            let cwd_here = first.get("cwd").and_then(Value::as_str).unwrap_or("");
            if !want.is_empty() && norm_dir(cwd_here) != want { continue; }
            let first_ts = lines.take(40)
                .filter_map(|l| serde_json::from_str::<Value>(l).ok())
                .find_map(|v| v.get("timestamp").and_then(Value::as_str).map(iso_ms))
                .filter(|ms| *ms > 0);
            let created = first_ts.unwrap_or_else(|| file_created_ms(&p));
            out.push(Session { id, created_ms: created, place: Place::Droid(d.join(format!("{stem}.settings.json"))) });
        }
    }
    out
}

pub fn droid_usage(settings: &Path) -> Option<Usage> {
    let v: Value = serde_json::from_str(&read_capped(settings)?).ok()?;
    let u = ["inclusiveTokenUsage", "tokenUsage"].iter().find_map(|k| v.get(*k).filter(|x| x.is_object()))?;
    Some(Usage {
        input: u64_of(u.get("inputTokens")),
        output: u64_of(u.get("outputTokens")),
        cache_read: u64_of(u.get("cacheReadTokens")),
        cache_write: u64_of(u.get("cacheCreationTokens")),
        turns: 0,
        model: v.get("model").and_then(Value::as_str).filter(|m| !m.is_empty()).map(String::from),
        source: "droid-settings",
    })
}


pub fn copilot_sessions(state_root: &Path, cwd: &str) -> Vec<Session> {
    let want = norm_dir(cwd);
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(state_root) else { return out };
    for e in rd.flatten().take(MAX_FILES) {
        let p = e.path().join("events.jsonl");
        if !p.is_file() { continue; }
        let Some(head) = read_head(&p) else { continue };
        let Some(start) = head.lines().take(40)
            .filter(|l| l.contains("\"session.start\""))
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .find(|v| v.get("type").and_then(Value::as_str) == Some("session.start")) else { continue };
        let d = &start["data"];
        let cwd_here = d.pointer("/context/cwd").and_then(Value::as_str).unwrap_or("");
        if !want.is_empty() && norm_dir(cwd_here) != want { continue; }
        let id = e.file_name().to_string_lossy().to_string();
        if id.is_empty() { continue; }
        let ts = d.get("startTime").and_then(Value::as_str).map(iso_ms)
            .or_else(|| start.get("timestamp").and_then(Value::as_str).map(iso_ms))
            .filter(|ms| *ms > 0);
        out.push(Session { id, created_ms: ts.unwrap_or_else(|| file_created_ms(&p)), place: Place::Copilot(p) });
    }
    out
}

pub fn copilot_session_by_id(state_root: &Path, id: &str) -> Option<Session> {
    if id.is_empty() || id.contains(['/', '\\', '.']) { return None; }
    let p = state_root.join(id).join("events.jsonl");
    if !p.is_file() { return None; }
    let created = read_head(&p)
        .and_then(|h| h.lines().take(40).filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .find(|v| v.get("type").and_then(Value::as_str) == Some("session.start"))
            .and_then(|v| v.pointer("/data/startTime").and_then(Value::as_str).map(iso_ms)))
        .filter(|ms| *ms > 0)
        .unwrap_or_else(|| file_created_ms(&p));
    Some(Session { id: id.to_string(), created_ms: created, place: Place::Copilot(p) })
}

type CopilotMetrics = std::collections::BTreeMap<String, [u64; 5]>;

fn copilot_metrics(mm: &serde_json::Map<String, Value>) -> CopilotMetrics {
    mm.iter().map(|(model, m)| {
        let u = &m["usage"];
        (model.clone(), [
            u64_of(u.get("inputTokens")), u64_of(u.get("outputTokens")),
            u64_of(u.get("cacheReadTokens")), u64_of(u.get("cacheWriteTokens")),
            u64_of(m.pointer("/requests/count")),
        ])
    }).collect()
}

#[cfg(test)]
pub fn copilot_usage(p: &Path) -> Option<Usage> { copilot_usage_since(p, 0) }

pub fn copilot_usage_since(p: &Path, since: i64) -> Option<Usage> {
    let text = read_capped(p)?;
    let mut checkpoints = false;
    let mut prev = CopilotMetrics::new();
    let mut u = Usage { source: "copilot-events", ..Default::default() };
    let mut any = false;
    for line in text.lines() {
        if !line.contains("\"session.usage_checkpoint\"") && !line.contains("\"session.shutdown\"") { continue; }
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        match v.get("type").and_then(Value::as_str) {
            Some("session.usage_checkpoint") => { checkpoints = true; continue; }
            Some("session.shutdown") => {}
            _ => continue,
        }
        let d = &v["data"];
        let Some(mm) = d.get("modelMetrics").and_then(Value::as_object) else { continue };
        let now = copilot_metrics(mm);
        let running = checkpoints || d.get("usageAccountingWatermarks").is_some_and(|w| !w.is_null());
        let ts = v.get("timestamp").and_then(Value::as_str).map(iso_ms).unwrap_or(0);
        let counted = !(since > 0 && ts > 0 && ts < since);
        if counted {
            for (model, n) in &now {
                let base = if running { prev.get(model).copied().unwrap_or_default() } else { [0; 5] };
                let add: [u64; 5] = std::array::from_fn(|i| n[i].saturating_sub(base[i]));
                u.input += add[0].saturating_sub(add[2]).saturating_sub(add[3]);
                u.output += add[1];
                u.cache_read += add[2];
                u.cache_write += add[3];
                u.turns += add[4];
            }
            any = true;
            if let Some(m) = d.get("currentModel").and_then(Value::as_str).filter(|m| !m.is_empty()) { u.model = Some(m.to_string()); }
        }
        if running { prev.extend(now); }
    }
    if any { Some(u) } else { None }
}


fn sha256_hex(s: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn json_str_field(text: &str, key: &str) -> Option<String> {
    let at = text.find(&format!("\"{key}\""))? + key.len() + 2;
    let rest = text[at..].trim_start().strip_prefix(':')?.trim_start();
    if !rest.starts_with('"') { return None; }
    let mut end = None;
    let mut escaped = false;
    for (i, c) in rest.char_indices().skip(1) {
        if escaped { escaped = false; } else if c == '\\' { escaped = true; } else if c == '"' { end = Some(i); break; }
    }
    serde_json::from_str(&rest[..=end?]).ok()
}

fn gemini_path_variants(cwd: &str) -> Vec<String> {
    let base = cwd.replace('/', "\\").trim_end_matches('\\').to_string();
    let mut out = vec![cwd.to_string(), base.clone()];
    let b = base.as_bytes();
    if b.len() >= 2 && b[1] == b':' {
        out.push(format!("{}{}", base[..1].to_ascii_uppercase(), &base[1..]));
        out.push(format!("{}{}", base[..1].to_ascii_lowercase(), &base[1..]));
    }
    out.sort();
    out.dedup();
    out
}

pub fn gemini_project_dirs(tmp: &Path, cwd: &str) -> Vec<PathBuf> {
    let Ok(rd) = std::fs::read_dir(tmp) else { return Vec::new() };
    let all: Vec<PathBuf> = rd.flatten()
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .map(|e| e.path())
        .take(MAX_FILES)
        .collect();
    if cwd.is_empty() { return all; }
    let want = norm_dir(cwd);
    let mut names: std::collections::HashSet<String> = std::collections::HashSet::new();
    if let Some(v) = tmp.parent().and_then(|g| std::fs::read_to_string(g.join("projects.json")).ok()).and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
        if let Some(map) = v.get("projects").and_then(Value::as_object) {
            for (path, slug) in map {
                if norm_dir(path) == want { if let Some(s) = slug.as_str() { names.insert(s.to_ascii_lowercase()); } }
            }
        }
    }
    names.extend(gemini_path_variants(cwd).iter().map(|p| sha256_hex(p)));
    all.into_iter().filter(|d| {
        let name = d.file_name().map(|n| n.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        names.contains(&name)
            || std::fs::read_to_string(d.join(".project_root")).is_ok_and(|r| norm_dir(r.trim()) == want)
    }).collect()
}

pub fn gemini_sessions(tmp: &Path, cwd: &str) -> Vec<Session> {
    let mut by_id: std::collections::BTreeMap<String, (i64, Vec<PathBuf>)> = std::collections::BTreeMap::new();
    let mut seen = 0usize;
    for dir in gemini_project_dirs(tmp, cwd) {
        let chats = dir.join("chats");
        let Ok(rd) = std::fs::read_dir(&chats) else { continue };
        for e in rd.flatten() {
            seen += 1;
            if seen > MAX_FILES { break; }
            let p = e.path();
            let Some(name) = p.file_name().and_then(|n| n.to_str()).map(String::from) else { continue };
            let jsonl = name.ends_with(".jsonl");
            if !name.starts_with("session-") || !(jsonl || name.ends_with(".json")) { continue; }
            let Some(head) = read_head(&p) else { continue };
            let (sid, start) = if jsonl {
                let first = head.lines().next().and_then(|l| serde_json::from_str::<Value>(l).ok()).unwrap_or(Value::Null);
                (first.get("sessionId").and_then(Value::as_str).map(String::from), first.get("startTime").and_then(Value::as_str).map(iso_ms))
            } else {
                (json_str_field(&head, "sessionId"), json_str_field(&head, "startTime").map(|t| iso_ms(&t)))
            };
            let Some(sid) = sid.filter(|s| !s.is_empty()) else { continue };
            let start = start.filter(|ms| *ms > 0).unwrap_or_else(|| file_created_ms(&p));
            let slot = by_id.entry(sid.clone()).or_insert((i64::MAX, Vec::new()));
            slot.0 = slot.0.min(start);
            slot.1.push(p);
            let sub: String = sid.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).collect();
            if let Ok(rd) = std::fs::read_dir(chats.join(sub)) {
                for f in rd.flatten().take(MAX_FILES) {
                    let fp = f.path();
                    if fp.extension().and_then(|x| x.to_str()) == Some("jsonl") && !slot.1.contains(&fp) { slot.1.push(fp); }
                }
            }
        }
    }
    by_id.into_iter().map(|(id, (created, files))| Session { id, created_ms: created, place: Place::Gemini(files) }).collect()
}

pub fn gemini_usage_since(files: &[PathBuf], since: i64) -> Option<Usage> {
    let mut msgs: std::collections::HashMap<String, (i64, Value, Option<String>)> = std::collections::HashMap::new();
    let mut take = |m: &Value| {
        if m.get("type").and_then(Value::as_str) != Some("gemini") { return; }
        let (Some(id), Some(tokens)) = (m.get("id").and_then(Value::as_str), m.get("tokens").filter(|t| t.is_object())) else { return };
        let ts = m.get("timestamp").and_then(Value::as_str).map(iso_ms).unwrap_or(0);
        let model = m.get("model").and_then(Value::as_str).map(String::from);
        msgs.insert(id.to_string(), (ts, tokens.clone(), model));
    };
    for f in files {
        let Some(text) = read_capped(f) else { continue };
        if f.extension().and_then(|x| x.to_str()) == Some("jsonl") {
            for line in text.lines() {
                if !line.contains("\"tokens\"") { continue; }
                let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
                take(&v);
                for list in [v.pointer("/$set/messages"), v.get("messages")].into_iter().flatten() {
                    for m in list.as_array().into_iter().flatten() { take(m); }
                }
            }
        } else if let Ok(v) = serde_json::from_str::<Value>(&text) {
            for m in v.get("messages").and_then(Value::as_array).into_iter().flatten() { take(m); }
        }
    }
    if msgs.is_empty() { return None; }
    let mut u = Usage { source: "gemini-chat", ..Default::default() };
    let mut latest = i64::MIN;
    for (ts, t, model) in msgs.into_values() {
        if since > 0 && ts > 0 && ts < since { continue; }
        let cached = u64_of(t.get("cached"));
        u.input += u64_of(t.get("input")).saturating_sub(cached) + u64_of(t.get("tool"));
        u.output += u64_of(t.get("output")) + u64_of(t.get("thoughts"));
        u.cache_read += cached;
        u.turns += 1;
        if ts >= latest { latest = ts; if model.is_some() { u.model = model; } }
    }
    Some(u)
}


pub fn qwen_project_dir(cwd: &str) -> String {
    let t = cwd.trim_end_matches(['\\', '/']);
    let t = if cfg!(windows) { t.to_lowercase() } else { t.to_string() };
    t.encode_utf16().map(|u| if u < 128 && (u as u8).is_ascii_alphanumeric() { u as u8 as char } else { '-' }).collect()
}

pub fn qwen_sessions(runtime: &Path, cwd: &str) -> Vec<Session> {
    let want = norm_dir(cwd);
    let projects = runtime.join("projects");
    let mut dirs = Vec::new();
    if !want.is_empty() {
        let own = projects.join(qwen_project_dir(cwd));
        if own.is_dir() { dirs.push(own); }
    }
    if dirs.is_empty() {
        if let Ok(rd) = std::fs::read_dir(&projects) {
            dirs.extend(rd.flatten().filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false)).map(|e| e.path()).take(MAX_FILES));
        }
    }
    let mut out = Vec::new();
    let mut seen = 0usize;
    for d in dirs {
        for chats in [d.join("chats"), d.join("chats").join("archive")] {
            let Ok(rd) = std::fs::read_dir(&chats) else { continue };
            for e in rd.flatten() {
                seen += 1;
                if seen > MAX_FILES { return out; }
                let p = e.path();
                let Some(id) = p.file_name().and_then(|n| n.to_str()).and_then(|n| n.strip_suffix(".jsonl")).map(String::from) else { continue };
                let Some(head) = read_head(&p) else { continue };
                let Some(first) = head.lines().next().and_then(|l| serde_json::from_str::<Value>(l).ok()) else { continue };
                let cwd_here = first.get("cwd").and_then(Value::as_str).unwrap_or("");
                if !want.is_empty() && norm_dir(cwd_here) != want { continue; }
                let created = first.get("timestamp").and_then(Value::as_str).map(iso_ms).filter(|ms| *ms > 0).unwrap_or_else(|| file_created_ms(&p));
                let sub: String = id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).collect();
                out.push(Session { id, created_ms: created, place: Place::Qwen(p, d.join("subagents").join(sub)) });
            }
        }
    }
    out
}

fn qwen_output(auth: &str, prompt: u64, candidates: u64, thoughts: u64, total: u64) -> u64 {
    if matches!(auth, "openai" | "openai-responses" | "qwen-oauth") { return candidates; }
    let derived = total.saturating_sub(prompt);
    if total > 0 && candidates <= derived && derived <= candidates + thoughts { derived } else { candidates + thoughts }
}

pub fn qwen_usage_since(chat: &Path, subagents: &Path, since: i64) -> Option<Usage> {
    let mut files = vec![chat.to_path_buf()];
    if let Ok(rd) = std::fs::read_dir(subagents) {
        let mut subs: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.extension().and_then(|x| x.to_str()) == Some("jsonl")).take(MAX_FILES).collect();
        subs.sort();
        files.extend(subs);
    }
    let mut u = Usage { source: "qwen-chat", ..Default::default() };
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut auth = String::new();
    let mut latest = i64::MIN;
    for f in &files {
        let Some(text) = read_capped(f) else { continue };
        for line in text.lines() {
            let ctx = line.contains("\"executionContext\"");
            if !ctx && !line.contains("\"usageMetadata\"") { continue; }
            let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
            if let Some(a) = v.pointer("/executionContext/authType").and_then(Value::as_str) { auth = a.to_string(); }
            if v.get("type").and_then(Value::as_str) != Some("assistant") { continue; }
            if v.get("forkedFrom").is_some_and(|x| !x.is_null()) { continue; }
            let Some(m) = v.get("usageMetadata").filter(|m| m.is_object()) else { continue };
            if let Some(id) = v.get("uuid").and_then(Value::as_str) { if !seen.insert(id.to_string()) { continue; } }
            let ts = v.get("timestamp").and_then(Value::as_str).map(iso_ms).unwrap_or(0);
            if since > 0 && ts > 0 && ts < since { continue; }
            let prompt = u64_of(m.get("promptTokenCount"));
            let cached = u64_of(m.get("cachedContentTokenCount"));
            u.input += prompt.saturating_sub(cached) + u64_of(m.get("toolUsePromptTokenCount"));
            u.output += qwen_output(&auth, prompt, u64_of(m.get("candidatesTokenCount")), u64_of(m.get("thoughtsTokenCount")), u64_of(m.get("totalTokenCount")));
            u.cache_read += cached;
            u.turns += 1;
            if ts >= latest { latest = ts; if let Some(md) = v.get("model").and_then(Value::as_str) { u.model = Some(md.to_string()); } }
        }
    }
    if u.turns > 0 { Some(u) } else { None }
}


fn cline_manifest(dir: &Path, id: &str) -> Option<Value> {
    serde_json::from_str(&read_capped(&dir.join(format!("{id}.json")))?).ok()
}

pub fn cline_sessions(root: &Path, cwd: &str) -> Vec<Session> {
    let want = norm_dir(cwd);
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(root) else { return out };
    for e in rd.flatten().take(MAX_FILES) {
        let dir = e.path();
        let id = e.file_name().to_string_lossy().to_string();
        let manifest = dir.join(format!("{id}.json"));
        let Some(head) = read_head(&manifest) else { continue };
        let cwd_here = json_str_field(&head, "cwd").unwrap_or_default();
        if !want.is_empty() && norm_dir(&cwd_here) != want { continue; }
        if matches!(json_str_field(&head, "source").as_deref(), Some("vscode" | "desktop")) { continue; }
        let Some(m) = cline_manifest(&dir, &id) else { continue };
        if m.pointer("/metadata/importedFrom").is_some_and(|x| !x.is_null()) { continue; }
        let created = m.get("started_at").and_then(Value::as_str).map(iso_ms).filter(|ms| *ms > 0).unwrap_or_else(|| file_created_ms(&manifest));
        out.push(Session { id, created_ms: created, place: Place::Cline(dir) });
    }
    out
}

pub fn cline_session_by_id(root: &Path, id: &str) -> Option<Session> {
    if id.is_empty() || id.contains(['/', '\\', '.']) { return None; }
    let dir = root.join(id);
    let created = cline_manifest(&dir, id)?.get("started_at").and_then(Value::as_str).map(iso_ms).unwrap_or(0);
    Some(Session { id: id.to_string(), created_ms: created, place: Place::Cline(dir) })
}

struct ClineCall { id: String, ts: i64, metrics: Value, model: Option<String>, unknown_provider: bool }

fn cline_messages(p: &Path) -> Option<Vec<ClineCall>> {
    let v: Value = serde_json::from_str(&read_capped(p)?).ok()?;
    Some(v.get("messages")?.as_array()?.iter().filter(|m| m.get("role").and_then(Value::as_str) == Some("assistant")).filter_map(|m| {
        Some(ClineCall {
            id: m.get("id").and_then(Value::as_str).unwrap_or("").to_string(),
            ts: m.get("ts").and_then(Value::as_i64).unwrap_or(0),
            metrics: m.get("metrics").filter(|x| x.is_object())?.clone(),
            model: m.pointer("/modelInfo/id").and_then(Value::as_str).map(String::from),
            unknown_provider: m.pointer("/modelInfo/provider").and_then(Value::as_str) == Some("unknown"),
        })
    }).collect())
}

#[cfg(test)]
pub fn cline_usage(dir: &Path) -> Option<Usage> { cline_usage_since(dir, 0) }

pub fn cline_usage_since(dir: &Path, since: i64) -> Option<Usage> {
    let id = dir.file_name()?.to_string_lossy().to_string();
    let manifest = cline_manifest(dir, &id);
    let meta = manifest.as_ref().and_then(|m| m.get("metadata")).cloned().unwrap_or(Value::Null);
    let truthy = |k: &str| meta.get(k).is_some_and(|x| !x.is_null() && x != &Value::Bool(false));
    let legacy = truthy("legacyTask") || truthy("migratedFromLegacyTask");
    let mut inherited: std::collections::HashSet<String> = std::collections::HashSet::new();
    if let Some(parent) = meta.pointer("/fork/forkedFromSessionId").and_then(Value::as_str).filter(|p| !p.is_empty() && !p.contains(['/', '\\', '.'])) {
        if let Some(dir_up) = dir.parent() {
            for c in cline_messages(&dir_up.join(parent).join(format!("{parent}.messages.json"))).unwrap_or_default() { inherited.insert(c.id); }
        }
    }
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir).map(|rd| rd.flatten().map(|e| e.path())
        .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with(".messages.json")))
        .take(MAX_FILES).collect()).unwrap_or_default();
    files.sort();
    let mut u = Usage { source: "cline-session", ..Default::default() };
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut read_any = false;
    let mut latest = i64::MIN;
    for f in &files {
        let Some(msgs) = cline_messages(f) else { continue };
        read_any = true;
        for ClineCall { id: mid, ts, metrics: m, model, unknown_provider } in msgs {
            if !mid.is_empty() && (inherited.contains(&mid) || !seen.insert(mid)) { continue; }
            if legacy && unknown_provider { continue; }
            if since > 0 && ts > 0 && ts < since { continue; }
            let cr = u64_of(m.get("cacheReadTokens"));
            let cw = u64_of(m.get("cacheWriteTokens"));
            u.input += u64_of(m.get("inputTokens")).saturating_sub(cr).saturating_sub(cw);
            u.output += u64_of(m.get("outputTokens"));
            u.cache_read += cr;
            u.cache_write += cw;
            u.turns += 1;
            if ts >= latest { latest = ts; if model.is_some() { u.model = model; } }
        }
    }
    if read_any { return if u.turns > 0 || since > 0 { Some(u) } else { None }; }
    if !inherited.is_empty() || since > 0 { return None; }
    let a = ["aggregateUsage", "usage"].iter().find_map(|k| meta.get(*k).filter(|x| x.is_object()))?;
    let cr = u64_of(a.get("cacheReadTokens"));
    let cw = u64_of(a.get("cacheWriteTokens"));
    Some(Usage {
        input: u64_of(a.get("inputTokens")).saturating_sub(cr).saturating_sub(cw),
        output: u64_of(a.get("outputTokens")),
        cache_read: cr, cache_write: cw, turns: 0,
        model: manifest.as_ref().and_then(|m| m.get("model")).and_then(Value::as_str).map(String::from),
        source: "cline-session",
    })
}


fn open_ro(db: &Path) -> Option<rusqlite::Connection> {
    if !db.is_file() { return None; }
    let flags = rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = rusqlite::Connection::open_with_flags(db, flags).ok()?;
    let _ = conn.busy_timeout(std::time::Duration::from_millis(400));
    let _ = conn.execute_batch("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;");
    Some(conn)
}

pub fn grok_sessions(db: &Path, cwd: &str, id: Option<&str>) -> Vec<Session> {
    let want = norm_dir(cwd);
    let Some(conn) = open_ro(db) else { return Vec::new() };
    let Ok(mut stmt) = conn.prepare("select id, cwd_at_start, created_at from sessions order by created_at desc limit 2000") else { return Vec::new() };
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?.unwrap_or_default(), r.get::<_, Option<String>>(2)?.unwrap_or_default())));
    let Ok(rows) = rows else { return Vec::new() };
    rows.flatten()
        .filter(|(sid, c, _)| id.map_or(want.is_empty() || norm_dir(c) == want, |want_id| sid == want_id))
        .map(|(sid, _, at)| Session { id: sid, created_ms: iso_ms(&at), place: Place::Grok(db.to_path_buf()) })
        .collect()
}

pub fn grok_usage_since(db: &Path, id: &str, since: i64) -> Option<Usage> {
    let conn = open_ro(db)?;
    let mut stmt = conn.prepare("select model, input_tokens, output_tokens, created_at, source from usage_events where session_id = ?1 order by id").ok()?;
    let rows = stmt.query_map([id], |r| Ok((
        r.get::<_, Option<String>>(0)?.unwrap_or_default(),
        r.get::<_, Option<i64>>(1)?.unwrap_or(0).max(0) as u64,
        r.get::<_, Option<i64>>(2)?.unwrap_or(0).max(0) as u64,
        r.get::<_, Option<String>>(3)?.unwrap_or_default(),
        r.get::<_, Option<String>>(4)?.unwrap_or_default(),
    ))).ok()?;
    let mut u = Usage { source: "grok-db", ..Default::default() };
    let mut any = false;
    for (model, input, output, at, source) in rows.flatten() {
        any = true;
        let ts = iso_ms(&at);
        if since > 0 && ts > 0 && ts < since { continue; }
        u.input += input;
        u.output += output;
        u.turns += 1;
        if source == "message" && !model.is_empty() { u.model = Some(model); }
    }
    if any { Some(u) } else { None }
}


fn read_usage(s: &Session, opencode_rows: &[(Session, Usage)], since: i64) -> Option<Usage> {
    match &s.place {
        Place::File(p) if p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("rollout-")) => codex_usage_since(p, since),
        Place::File(p) => claude_usage_since(p, since),
        Place::OpencodeRow => opencode_rows.iter().find(|(x, _)| x.id == s.id).map(|(_, u)| u.clone()),
        Place::KimiDir(d) => kimi_usage(d),
        Place::Droid(p) => droid_usage(p),
        Place::Copilot(p) => copilot_usage_since(p, since),
        Place::Gemini(files) => gemini_usage_since(files, since),
        Place::Qwen(chat, subagents) => qwen_usage_since(chat, subagents, since),
        Place::Cline(dir) => cline_usage_since(dir, since),
        Place::Grok(db) => grok_usage_since(db, &s.id, since),
    }
}

fn session_by_id(homes: &Homes, cli: &str, id: &str, opencode_rows: &mut Vec<(Session, Usage)>) -> Option<Session> {
    match cli {
        "claude" => claude_session_by_id(&homes.claude_projects, id),
        "codex" => codex_sessions(&homes.codex_sessions, "").into_iter().find(|s| s.id == id),
        "opencode" => {
            if !opencode_rows.iter().any(|(s, _)| s.id == id) {
                opencode_rows.extend(opencode_session_by_id(&homes.opencode_db, id));
            }
            opencode_rows.iter().find(|(s, _)| s.id == id).map(|(s, _)| s.clone())
        }
        "kimi" => kimi_sessions(&homes.kimi_dir, "").into_iter().find(|s| s.id == id),
        "droid" => droid_sessions(&homes.droid_sessions, "", false).into_iter().find(|s| s.id == id),
        "copilot" => copilot_session_by_id(&homes.copilot_state, id),
        "gemini" => gemini_sessions(&homes.gemini_tmp, "").into_iter().find(|s| s.id == id),
        "qwen-coder" => qwen_sessions(&homes.qwen_runtime, "").into_iter().find(|s| s.id == id),
        "cline" => cline_session_by_id(&homes.cline_sessions, id),
        "grok-build" | "grok" => grok_sessions(&homes.grok_db, "", Some(id)).into_iter().next(),
        _ => None,
    }
}

fn sessions_in(homes: &Homes, cli: &str, cwd: &str, opencode_rows: &mut Vec<(Session, Usage)>) -> Vec<Session> {
    match cli {
        "claude" => claude_sessions(&homes.claude_projects, cwd),
        "codex" => codex_sessions(&homes.codex_sessions, cwd),
        "opencode" => {
            let rows = opencode_sessions(&homes.opencode_db, cwd);
            let list: Vec<Session> = rows.iter().map(|(s, _)| s.clone()).collect();
            opencode_rows.extend(rows);
            list
        }
        "kimi" => kimi_sessions(&homes.kimi_dir, cwd),
        "droid" => droid_sessions(&homes.droid_sessions, cwd, true),
        "copilot" => copilot_sessions(&homes.copilot_state, cwd),
        "gemini" => gemini_sessions(&homes.gemini_tmp, cwd),
        "qwen-coder" => qwen_sessions(&homes.qwen_runtime, cwd),
        "cline" => cline_sessions(&homes.cline_sessions, cwd),
        "grok-build" | "grok" => grok_sessions(&homes.grok_db, cwd, None),
        _ => Vec::new(),
    }
}

pub fn supported(cli: &str) -> bool {
    matches!(cli, "claude" | "codex" | "opencode" | "kimi" | "droid" | "copilot" | "gemini" | "qwen-coder" | "cline" | "grok-build" | "grok")
}

pub fn usage_batch_with(homes: &Homes, root: &str, queries: &[Query]) -> Value {
    let mut results: Vec<Value> = Vec::new();
    let mut opencode_rows: Vec<(Session, Usage)> = Vec::new();
    let mut clis: Vec<String> = queries.iter().map(|q| q.cli.clone()).collect();
    clis.sort();
    clis.dedup();
    let mut claimed: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut matched: std::collections::HashMap<String, Session> = std::collections::HashMap::new();
    for cli in &clis {
        if !supported(cli) { continue; }
        for q in queries.iter().filter(|q| &q.cli == cli) {
            let Some(id) = q.native_id.as_deref().filter(|s| !s.is_empty()) else { continue };
            if let Some(s) = session_by_id(homes, cli, id, &mut opencode_rows) {
                claimed.insert(format!("{cli}:{}", s.id));
                matched.insert(q.agent_id.clone(), s);
            }
        }
        let mut sessions = sessions_in(homes, cli, root, &mut opencode_rows);
        sessions.sort_by_key(|s| s.created_ms);
        let mut unnamed: Vec<&Query> = queries.iter().filter(|q| &q.cli == cli && !matched.contains_key(&q.agent_id)).collect();
        unnamed.sort_by_key(|q| q.started_at);
        for q in unnamed {
            let pick = sessions.iter().find(|s| {
                !claimed.contains(&format!("{cli}:{}", s.id))
                    && s.created_ms >= q.started_at - MATCH_SLACK_MS
                    && s.created_ms <= q.started_at + MATCH_WINDOW_MS
            }).cloned();
            if let Some(s) = pick {
                claimed.insert(format!("{cli}:{}", s.id));
                matched.insert(q.agent_id.clone(), s);
            }
        }
    }
    for q in queries {
        let mut row = json!({ "agentId": q.agent_id });
        if !supported(&q.cli) {
            row["usage"] = Value::Null;
            row["source"] = json!("unsupported");
            results.push(row);
            continue;
        }
        if let Some(s) = matched.get(&q.agent_id) {
            if q.native_id.as_deref() != Some(s.id.as_str()) { row["nativeId"] = json!(s.id); }
            if let Some(u) = read_usage(s, &opencode_rows, q.since) {
                let mut usage = u.to_json();
                if let Some(speed) = crate::agentspeed::read(s, &homes.opencode_db, q.since) { usage["speed"] = speed; }
                row["usage"] = usage;
            }
        }
        results.push(row);
    }
    json!({ "ok": true, "agents": results })
}

pub fn usage_batch(root: &str, agents: &Value) -> Value {
    let Some(list) = agents.as_array() else { return json!({ "ok": false, "error": "agents must be a list", "agents": [] }) };
    let queries: Vec<Query> = list.iter().filter_map(|a| {
        Some(Query {
            agent_id: a.get("agentId")?.as_str()?.to_string(),
            cli: a.get("cli").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            native_id: a.get("nativeId").and_then(|x| x.as_str()).map(String::from),
            started_at: a.get("startedAt").and_then(|x| x.as_i64().or_else(|| x.as_f64().map(|f| f as i64))).unwrap_or(0),
            since: a.get("since").and_then(|x| x.as_i64().or_else(|| x.as_f64().map(|f| f as i64))).unwrap_or(0),
        })
    }).collect();
    if root.trim().is_empty() || root.contains('\0') { return json!({ "ok": false, "error": "no folder", "agents": [] }); }
    usage_batch_with(&Homes::real(), root, &queries)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("spale-usage-{}-{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn iso_timestamps_parse() {
        assert_eq!(iso_ms("1970-01-01T00:00:00Z"), 0);
        assert_eq!(iso_ms("1970-01-02T00:00:01.5Z"), 86_401_500);
        assert_eq!(iso_ms("2026-09-02T11:55:31.438Z"), 1_788_350_131_438);
        assert_eq!(iso_ms("nonsense"), 0);
    }

    #[test]
    fn the_last_mode_of_a_conversation_is_read_from_its_end() {
        let dir = std::env::temp_dir().join(format!("spale-last-mode-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("one.jsonl");
        let long = "x".repeat(5000);
        let rows = [
            r#"{"type":"permission-mode","permissionMode":"plan","sessionId":"s"}"#.to_string(),
            r#"{"type":"user","permissionMode":"default","message":{"role":"user","content":"boats"}}"#.to_string(),
            r#"{"type":"permission-mode","permissionMode":"auto","sessionId":"s"}"#.to_string(),
            r#"{"type":"user","isSidechain":true,"permissionMode":"bypassPermissions","message":{"content":"a subagent"}}"#.to_string(),
            format!(r#"{{"type":"assistant","message":{{"content":[{{"type":"text","text":"{{\"type\":\"permission-mode\",\"permissionMode\":\"bypassPermissions\"}} {long}"}}]}}}}"#),
            r#"{"type":"ai-title","aiTitle":"Boats"}"#.to_string(),
        ];
        std::fs::write(&file, rows.join("\n") + "\n").unwrap();
        // However the steps cut the lines, what a person or an agent wrote about modes is not one.
        for step in [1, 7, 64, 4096, 1 << 20] { assert_eq!(last_mode_in(&file, step).as_deref(), Some("auto"), "in steps of {step}"); }
        std::fs::write(&file, rows[..2].join("\n")).unwrap();
        for step in [1, 64, 1 << 20] { assert_eq!(last_mode_in(&file, step).as_deref(), Some("default"), "a message says it too, also in a last line without an end"); }
        std::fs::write(&file, rows[0].as_str()).unwrap();
        assert_eq!(last_mode_in(&file, 10).as_deref(), Some("plan"), "the first line counts as well");
        std::fs::write(&file, rows[4].as_str()).unwrap();
        assert_eq!(last_mode_in(&file, 64), None);
        std::fs::write(&file, "").unwrap();
        assert_eq!(last_mode_in(&file, 64), None);
        assert_eq!(last_mode_in(&dir.join("gone.jsonl"), 64), None);
        assert!(claude_last_mode("../x").is_null());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_claude_transcript_is_summed_per_message_not_per_line() {
        let root = tmp("claude");
        let proj = root.join("D--proj");
        std::fs::create_dir_all(&proj).unwrap();
        let f = proj.join("11111111-2222-3333-4444-555555555555.jsonl");
        std::fs::write(&f, concat!(
            r#"{"type":"user","cwd":"D:\\proj","sessionId":"11111111-2222-3333-4444-555555555555","timestamp":"2026-09-02T10:00:00.000Z"}"#, "\n",
            r#"{"type":"assistant","message":{"id":"m1","model":"claude-opus-5","usage":{"input_tokens":10,"output_tokens":100,"cache_read_input_tokens":1000,"cache_creation_input_tokens":5}}}"#, "\n",
            r#"{"type":"assistant","message":{"id":"m1","model":"claude-opus-5","usage":{"input_tokens":10,"output_tokens":100,"cache_read_input_tokens":1000,"cache_creation_input_tokens":5}}}"#, "\n",
            r#"{"type":"assistant","message":{"id":"m2","model":"claude-opus-5","usage":{"input_tokens":1,"output_tokens":50,"cache_read_input_tokens":2000,"cache_creation_input_tokens":0}}}"#, "\n",
        )).unwrap();
        assert_eq!(claude_project_dir("D:\\proj"), "D--proj");
        assert_eq!(claude_project_dir("C:\\Users\\x\\.claude\\projects"), "C--Users-x--claude-projects");
        let by_id = claude_session_by_id(&root, "11111111-2222-3333-4444-555555555555").expect("found by id without a scan");
        assert_eq!(by_id.created_ms, iso_ms("2026-09-02T10:00:00.000Z"));
        assert!(claude_session_by_id(&root, "nope").is_none());
        assert!(claude_session_by_id(&root, "../x").is_none());
        let sessions = claude_sessions(&root, "d:/proj");
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, "11111111-2222-3333-4444-555555555555");
        assert_eq!(sessions[0].created_ms, iso_ms("2026-09-02T10:00:00.000Z"));
        assert!(claude_sessions(&root, "D:/other").is_empty());
        let u = claude_usage(&f).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write, u.turns), (11, 150, 3000, 5, 2));
        assert_eq!(u.model.as_deref(), Some("claude-opus-5"));
        assert_eq!(u.total(), 3166);
        assert_eq!((u.fresh(), u.cache_read), (166, 3000));
    }

    #[test]
    fn a_claude_session_counts_the_subagents_it_started() {
        let root = tmp("claude-subagents");
        let proj = root.join("D--proj");
        let id = "aaaaaaaa-2222-3333-4444-555555555555";
        let subs = proj.join(id).join("subagents");
        std::fs::create_dir_all(&subs).unwrap();
        let f = proj.join(format!("{id}.jsonl"));
        std::fs::write(&f, concat!(
            r#"{"type":"user","cwd":"D:\\proj","sessionId":"aaaaaaaa-2222-3333-4444-555555555555","timestamp":"2026-11-12T08:00:00.000Z"}"#, "\n",
            r#"{"type":"assistant","timestamp":"2026-11-12T08:00:05.000Z","message":{"id":"m1","model":"claude-opus-5-5","usage":{"input_tokens":10,"output_tokens":100,"cache_read_input_tokens":1000,"cache_creation_input_tokens":5}}}"#, "\n",
        )).unwrap();
        std::fs::write(subs.join("agent-a07e4372b71e168d2.jsonl"), concat!(
            r#"{"type":"user","isSidechain":true,"agentId":"a07e4372b71e168d2","sessionId":"aaaaaaaa-2222-3333-4444-555555555555","timestamp":"2026-11-12T08:01:00.000Z"}"#, "\n",
            r#"{"type":"assistant","isSidechain":true,"timestamp":"2026-11-12T08:01:05.000Z","message":{"id":"m1","model":"claude-haiku-5-5","usage":{"input_tokens":3,"output_tokens":40,"cache_read_input_tokens":500,"cache_creation_input_tokens":20}}}"#, "\n",
            r#"{"type":"assistant","isSidechain":true,"timestamp":"2026-11-12T08:01:05.000Z","message":{"id":"m1","model":"claude-haiku-5-5","usage":{"input_tokens":3,"output_tokens":40,"cache_read_input_tokens":500,"cache_creation_input_tokens":20}}}"#, "\n",
            r#"{"type":"assistant","isSidechain":true,"timestamp":"2026-11-12T09:30:00.000Z","message":{"id":"m2","model":"claude-haiku-5-5","usage":{"input_tokens":1,"output_tokens":7,"cache_read_input_tokens":600,"cache_creation_input_tokens":0}}}"#, "\n",
        )).unwrap();
        std::fs::write(subs.join("agent-a07e4372b71e168d2.meta.json"), r#"{"agentType":"general-purpose"}"#).unwrap();
        std::fs::write(subs.join("agent-b1.jsonl"), "not a transcript\n").unwrap();
        let u = claude_usage(&f).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write, u.turns), (14, 147, 2100, 25, 3));
        assert_eq!(u.model.as_deref(), Some("claude-opus-5-5"));
        let late = claude_usage_since(&f, iso_ms("2026-11-12T09:00:00.000Z")).unwrap();
        assert_eq!((late.input, late.output, late.cache_read, late.cache_write, late.turns), (1, 7, 600, 0, 1));
        assert_eq!(late.model.as_deref(), Some("claude-haiku-5-5"));
        let alone = proj.join("bbbbbbbb-2222-3333-4444-555555555555.jsonl");
        std::fs::write(&alone, concat!(
            r#"{"type":"assistant","message":{"id":"m1","model":"claude-opus-5-5","usage":{"input_tokens":2,"output_tokens":3,"cache_read_input_tokens":4,"cache_creation_input_tokens":5}}}"#, "\n",
        )).unwrap();
        assert_eq!(claude_usage(&alone).unwrap().total(), 14);
    }

    #[test]
    fn a_claude_transcript_is_read_once_and_then_only_where_it_grew() {
        use std::io::Write;
        let root = tmp("claude-grows");
        let f = root.join("cccccccc-2222-3333-4444-555555555555.jsonl");
        let answer = |id: &str, out: u64| format!(r#"{{"type":"assistant","timestamp":"2026-11-12T08:00:05.000Z","message":{{"id":"{id}","model":"claude-opus-5-5","usage":{{"input_tokens":1,"output_tokens":{out},"cache_read_input_tokens":0,"cache_creation_input_tokens":0}}}}}}"#);
        let read = |since: i64| claude_usage_since(&f, since).map(|u| (u.output, u.turns));
        let append = |text: &str| { let mut file = std::fs::OpenOptions::new().append(true).open(&f).unwrap(); file.write_all(text.as_bytes()).unwrap(); };
        let paste = format!(r#"{{"type":"user","message":{{"content":"{}"}}}}"#, "A".repeat(3 * 1024 * 1024));
        std::fs::write(&f, format!("{paste}\n{}\n", answer("m1", 10))).unwrap();
        assert_eq!(read(0), Some((10, 1)));
        assert_eq!(read(0), Some((10, 1)), "an unchanged file reads the same");
        let third = answer("m3", 100);
        append(&format!("{}\n{}\n{}", answer("m1", 25), answer("m2", 7), &third[..60]));
        assert_eq!(read(0), Some((32, 2)), "m1 once, at its last count; the half-written line is not an answer yet");
        append(&format!("{}\n", &third[60..]));
        assert_eq!(read(0), Some((132, 3)), "the line is read whole once it is finished");
        assert_eq!(read(iso_ms("2026-11-12T09:00:00.000Z")), None);
        assert_eq!(read(0), Some((132, 3)));
        std::fs::write(&f, format!("{}\n", answer("x1", 3))).unwrap();
        assert_eq!(read(0), Some((3, 1)));
        std::fs::write(&f, format!("{}\n{}\n{}\n", answer("y1", 4), answer("y2", 5), answer("y3", 6))).unwrap();
        assert_eq!(read(0), Some((15, 3)));
        let mut line = Vec::new();
        let mut reader = std::io::BufReader::with_capacity(64, std::io::Cursor::new(b"short\nno newline".to_vec()));
        assert_eq!(claude_next_line(&mut reader, &mut line).unwrap(), (6, true, true));
        assert_eq!(line, b"short\n");
        assert_eq!(claude_next_line(&mut reader, &mut line).unwrap(), (10, false, true));
        assert_eq!(claude_next_line(&mut reader, &mut line).unwrap(), (0, false, true));
    }

    #[test]
    fn codex_ledger_preserves_compaction_and_pre_continuation_usage() {
        let root = tmp("codex-ledger");
        let f = root.join("rollout-ledger.jsonl");
        let ledger = |at: &str, input: u64, cached: u64, output: u64| json!({
            "timestamp":at,"type":"token_usage_record","payload":{"response_id":"fixture",
            "thread_token_usage":{"input_tokens":input,"cached_input_tokens":cached,"output_tokens":output,"cache_write_input_tokens":0}}});
        let event = |input: u64| json!({"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":input,"output_tokens":0}}}});
        for delta in [231805u64, 244589, 237688] {
            let rows = [event(100), ledger("2026-09-18T00:00:01Z",100 + delta,60,10), event(100)];
            std::fs::write(&f, rows.iter().map(Value::to_string).collect::<Vec<_>>().join("\n")).unwrap();
            assert_eq!(codex_usage(&f).unwrap().total(),110 + delta);
        }
        let first = ledger("2026-09-18T00:00:01Z",48000,8000,507);
        let final_count = ledger("2026-09-18T00:00:03Z",82000,10000,677);
        let rows = [first, event(34170), final_count.clone(), final_count];
        std::fs::write(&f, rows.iter().map(Value::to_string).collect::<Vec<_>>().join("\n")).unwrap();
        assert_eq!(codex_usage(&f).unwrap().total(),82677);
        assert_eq!(codex_usage_since(&f,iso_ms("2026-09-18T00:00:02Z")).unwrap().total(),34170);
        assert_eq!(codex_usage_since(&f,iso_ms("2026-09-18T00:00:04Z")).unwrap().total(),0);
    }

    #[test]
    fn a_codex_rollout_reports_its_last_cumulative_count() {
        let root = tmp("codex");
        let day = root.join("2026").join("09").join("02");
        std::fs::create_dir_all(&day).unwrap();
        let f = day.join("rollout-2026-09-02T10-00-00-abc.jsonl");
        std::fs::write(&f, concat!(
            r#"{"timestamp":"2026-09-02T10:00:05.000Z","type":"session_meta","payload":{"id":"abc","cwd":"D:\\proj","timestamp":"2026-09-02T10:00:00.000Z"}}"#, "\n",
            r#"{"type":"turn_context","payload":{"model":"gpt-5.3-codex"}}"#, "\n",
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":100,"cached_input_tokens":60,"cache_write_input_tokens":0,"output_tokens":10}}}}"#, "\n",
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":300,"cached_input_tokens":200,"cache_write_input_tokens":7,"output_tokens":40}}}}"#, "\n",
        )).unwrap();
        let s = codex_sessions(&root, "D:/PROJ");
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].id, "abc");
        assert_eq!(s[0].created_ms, iso_ms("2026-09-02T10:00:00.000Z"));
        let u = codex_usage(&f).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write, u.turns), (100, 40, 200, 7, 1));
        assert_eq!(u.model.as_deref(), Some("gpt-5.3-codex"));
        assert_eq!((u.fresh(), u.total()), (147, 347));
    }

    #[test]
    fn opencode_rows_come_with_their_usage() {
        let root = tmp("opencode");
        let db = root.join("opencode.db");
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(
            "create table session (id text, project_id text, parent_id text, directory text, time_created integer, tokens_input real, tokens_output real, tokens_reasoning real, tokens_cache_read real, tokens_cache_write real, model text);\
             insert into session values ('ses_1', 'p', null, 'D:/proj', 1000, 67624, 13302, 5, 1258496, 0, '{\"id\":\"k3\",\"providerID\":\"kimi\"}');\
             insert into session values ('ses_child', 'p', 'ses_1', 'D:/proj', 1001, 1, 1, 0, 0, 0, '{}');\
             insert into session values ('ses_2', 'p', null, 'D:/elsewhere', 2000, 1, 1, 0, 0, 0, '{}');",
        ).unwrap();
        drop(conn);
        let rows = opencode_sessions(&db, "d:\\proj");
        assert_eq!(rows.len(), 1, "children and other folders are not sessions here");
        assert_eq!(rows[0].0.id, "ses_1");
        assert_eq!((rows[0].1.input, rows[0].1.output, rows[0].1.cache_read), (67624, 13307, 1258496));
        assert_eq!(rows[0].1.model.as_deref(), Some("k3"));
        assert_eq!((rows[0].1.fresh(), rows[0].1.total()), (80931, 1339427));
    }

    #[test]
    fn kimi_sessions_are_read_from_the_index_and_the_wire() {
        let root = tmp("kimi");
        let sdir = root.join("sessions").join("wd_x").join("session_1");
        std::fs::create_dir_all(sdir.join("agents").join("main")).unwrap();
        std::fs::write(root.join("session_index.jsonl"), format!(
            "{{\"sessionId\":\"session_1\",\"sessionDir\":{},\"workDir\":\"C:/Users/x/proj\"}}\n{{\"sessionId\":\"session_2\",\"sessionDir\":{},\"workDir\":\"C:/Users/x/other\"}}\n",
            serde_json::to_string(&sdir.to_string_lossy()).unwrap(), serde_json::to_string(&sdir.to_string_lossy()).unwrap(),
        )).unwrap();
        std::fs::write(sdir.join("state.json"), r#"{"createdAt":"2026-09-01T17:08:29.997Z","workDir":"C:/Users/x/proj"}"#).unwrap();
        std::fs::write(sdir.join("agents").join("main").join("wire.jsonl"), concat!(
            r#"{"type":"config.update"}"#, "\n",
            r#"{"type":"context.append_loop_event","event":{"type":"step.end","usage":{"inputOther":2680,"output":242,"inputCacheRead":19200,"inputCacheCreation":0}}}"#, "\n",
            r#"{"type":"context.append_loop_event","event":{"type":"step.end","usage":{"inputOther":20,"output":8,"inputCacheRead":100,"inputCacheCreation":3}}}"#, "\n",
        )).unwrap();
        let s = kimi_sessions(&root, "c:\\users\\x\\proj");
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].id, "session_1");
        assert_eq!(s[0].created_ms, iso_ms("2026-09-01T17:08:29.997Z"));
        let u = kimi_usage(&sdir).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write, u.turns), (2700, 250, 19300, 3, 2));
        assert_eq!((u.fresh(), u.total()), (2953, 22253));
    }

    #[test]
    fn two_unnamed_agents_in_one_folder_get_two_different_sessions_in_spawn_order() {
        let root = tmp("batch");
        let day = root.join("codex").join("2026").join("09").join("02");
        std::fs::create_dir_all(&day).unwrap();
        for (id, t) in [("s-early", "2026-09-02T10:00:10.000Z"), ("s-late", "2026-09-02T10:00:40.000Z"), ("s-old", "2026-09-02T08:00:00.000Z")] {
            std::fs::write(day.join(format!("rollout-x-{id}.jsonl")), format!(
                "{{\"type\":\"session_meta\",\"payload\":{{\"id\":\"{id}\",\"cwd\":\"D:\\\\proj\",\"timestamp\":\"{t}\"}}}}\n{{\"type\":\"event_msg\",\"payload\":{{\"type\":\"token_count\",\"info\":{{\"total_token_usage\":{{\"input_tokens\":10,\"cached_input_tokens\":0,\"output_tokens\":1}}}}}}}}\n",
            )).unwrap();
        }
        let homes = Homes { codex_sessions: root.join("codex"), ..Homes::under(&root) };
        let t0 = iso_ms("2026-09-02T10:00:00.000Z");
        let q = vec![
            Query { agent_id: "b2".into(), cli: "codex".into(), native_id: None, started_at: t0 + 30_000 , since: 0},
            Query { agent_id: "b1".into(), cli: "codex".into(), native_id: None, started_at: t0 , since: 0},
            Query { agent_id: "g1".into(), cli: "antigravity".into(), native_id: None, started_at: t0 , since: 0},
        ];
        let out = usage_batch_with(&homes, "d:/proj", &q);
        let rows = out["agents"].as_array().unwrap();
        let of = |id: &str| rows.iter().find(|r| r["agentId"] == id).unwrap().clone();
        assert_eq!(of("b1")["nativeId"], "s-early", "the earlier spawn takes the earlier session");
        assert_eq!(of("b2")["nativeId"], "s-late");
        assert_eq!(of("b1")["usage"]["total"], 11);
        assert_eq!(of("b1")["usage"]["fresh"], 11, "nothing cached: fresh is the whole of it");
        assert_eq!(of("g1")["source"], "unsupported");
        assert!(of("g1")["usage"].is_null());
        let named = vec![Query { agent_id: "n".into(), cli: "codex".into(), native_id: Some("s-old".into()), started_at: t0 , since: 0}];
        let out = usage_batch_with(&homes, "d:/proj", &named);
        let r = &out["agents"][0];
        assert!(r.get("nativeId").is_none(), "an id the renderer already has is not echoed");
        assert_eq!(r["usage"]["source"], "codex-rollout");
    }

    const OPENCODE_V1_SESSION: &str = "create table session (id text primary key, project_id text not null, workspace_id text, parent_id text, slug text not null, directory text not null, path text, title text not null, version text not null, share_url text, summary_additions integer, summary_deletions integer, summary_files integer, summary_diffs text, metadata text, cost real default 0 not null, tokens_input integer default 0 not null, tokens_output integer default 0 not null, tokens_reasoning integer default 0 not null, tokens_cache_read integer default 0 not null, tokens_cache_write integer default 0 not null, revert text, permission text, agent text, model text, time_created integer not null, time_updated integer not null, time_compacting integer, time_archived integer);";
    const OPENCODE_V2_SESSION: &str = "create table session_v2 (id text primary key, project_id text not null, workspace_id text, parent_id text, fork_session_id text, fork_boundary text, slug text not null, directory text not null, path text, title text, version text not null, share_url text, summary_additions integer, summary_deletions integer, summary_files integer, summary_diffs text, metadata text, cost real default 0 not null, tokens_input integer default 0 not null, tokens_output integer default 0 not null, tokens_reasoning integer default 0 not null, tokens_cache_read integer default 0 not null, tokens_cache_write integer default 0 not null, revert text, permission text, agent text, model text, time_created integer not null, time_updated integer not null, time_busy integer, time_idle integer, time_viewed integer, idle_outcome text, time_compacting integer, time_archived integer, time_suspended integer, resume_attempts integer default 0 not null); create index session_v2_parent_idx on session_v2 (parent_id);";

    fn opencode_insert(conn: &rusqlite::Connection, table: &str, id: &str, parent: Option<&str>, dir: &str, created: i64, t: [i64; 5]) {
        conn.execute(
            &format!("insert into {table} (id, project_id, parent_id, slug, directory, title, version, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, model, time_created, time_updated) values (?1, 'p', ?2, 's', ?3, 't', '2.2.5', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)"),
            rusqlite::params![id, parent, dir, t[0], t[1], t[2], t[3], t[4], r#"{"id":"glm-5.1","providerID":"zai"}"#, created],
        ).unwrap();
    }

    #[test]
    fn opencode_2x_reads_session_v2_before_the_frozen_1x_table() {
        let root = tmp("opencode-v2");
        let db = root.join("opencode.db");
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(OPENCODE_V1_SESSION).unwrap();
        conn.execute_batch(OPENCODE_V2_SESSION).unwrap();
        opencode_insert(&conn, "session", "ses_both", None, "D:/proj", 1000, [10, 1, 0, 100, 0]);
        opencode_insert(&conn, "session_v2", "ses_both", None, "D:/proj", 1000, [5000, 900, 100, 400_000, 2000]);
        opencode_insert(&conn, "session", "ses_old", None, "D:/proj", 500, [7, 3, 0, 0, 0]);
        opencode_insert(&conn, "session_v2", "ses_new", None, "D:\\Proj\\", 2000, [1200, 300, 50, 90_000, 0]);
        opencode_insert(&conn, "session_v2", "ses_sub", Some("ses_new"), "D:/proj", 2001, [1, 1, 0, 0, 0]);
        opencode_insert(&conn, "session_v2", "ses_far", None, "D:/elsewhere", 3000, [1, 1, 0, 0, 0]);
        drop(conn);

        let rows = opencode_sessions(&db, "d:/proj");
        let mut ids: Vec<&str> = rows.iter().map(|(s, _)| s.id.as_str()).collect();
        ids.sort();
        assert_eq!(ids, ["ses_both", "ses_new", "ses_old"], "children and other folders are not sessions here; an id counts once");
        let of = |id: &str| rows.iter().find(|(s, _)| s.id == id).unwrap().1.clone();
        let both = of("ses_both");
        assert_eq!((both.input, both.output, both.cache_read, both.cache_write), (5000, 1000, 400_000, 2000), "the 2.x row wins over its frozen copy");
        assert_eq!((both.fresh(), both.total()), (8000, 408_000));
        assert_eq!(both.model.as_deref(), Some("glm-5.1"));
        let new = of("ses_new");
        assert_eq!((new.fresh(), new.cache_read), (1550, 90_000));
        assert_eq!(rows.iter().find(|(s, _)| s.id == "ses_new").unwrap().0.created_ms, 2000);
        assert_eq!(of("ses_old").fresh(), 10);

        assert_eq!(opencode_session_by_id(&db, "ses_far").unwrap().1.fresh(), 2);
        assert_eq!(opencode_session_by_id(&db, "ses_both").unwrap().1.cache_read, 400_000);
        assert!(opencode_session_by_id(&db, "ses_none").is_none());
        assert!(opencode_session_by_id(&db, "").is_none());
    }

    #[test]
    fn opencode_2x_without_a_1x_table_and_odd_schemas_are_handled() {
        let root = tmp("opencode-v2-only");
        let db = root.join("opencode.db");
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(OPENCODE_V2_SESSION).unwrap();
        opencode_insert(&conn, "session_v2", "ses_a", None, "C:/Users/x/proj", 10, [40, 20, 5, 1000, 3]);
        drop(conn);
        let rows = opencode_sessions(&db, "c:\\users\\x\\proj");
        assert_eq!(rows.len(), 1);
        assert_eq!((rows[0].1.fresh(), rows[0].1.total()), (68, 1068));

        let old = root.join("old.db");
        let conn = rusqlite::Connection::open(&old).unwrap();
        conn.execute_batch("create table session (id text, parent_id text, directory text, time_created integer, title text); insert into session values ('ses_x', null, 'D:/proj', 1, 't'); create view session_v2 as select id, parent_id, directory, time_created, 1 tokens_input, 1 tokens_output, 1 tokens_reasoning, 1 tokens_cache_read, 1 tokens_cache_write from session;").unwrap();
        drop(conn);
        assert!(opencode_sessions(&old, "D:/proj").is_empty());
        assert!(opencode_sessions(&root.join("missing.db"), "").is_empty());
    }

    #[test]
    fn opencode_is_read_while_opencode_is_writing_it() {
        let root = tmp("opencode-wal");
        let db = root.join("opencode.db");
        let writer = rusqlite::Connection::open(&db).unwrap();
        let mode: String = writer.pragma_update_and_check(None, "journal_mode", "WAL", |r| r.get(0)).unwrap();
        assert_eq!(mode.to_ascii_lowercase(), "wal");
        writer.pragma_update(None, "wal_autocheckpoint", 0).unwrap();
        writer.execute_batch(OPENCODE_V2_SESSION).unwrap();
        opencode_insert(&writer, "session_v2", "ses_live", None, "D:/proj", 10, [100, 50, 0, 5000, 0]);
        assert!(root.join("opencode.db-wal").is_file());
        writer.execute_batch("BEGIN IMMEDIATE; UPDATE session_v2 SET tokens_input = tokens_input + 999;").unwrap();
        let started = std::time::Instant::now();
        let rows = opencode_sessions(&db, "D:/proj");
        assert!(started.elapsed() < std::time::Duration::from_millis(350), "a reader does not wait for the writer");
        assert_eq!(rows.len(), 1, "committed WAL rows are seen");
        assert_eq!(rows[0].1.input, 100, "the uncommitted step is not");
        writer.execute_batch("COMMIT;").unwrap();
        assert_eq!(opencode_sessions(&db, "D:/proj")[0].1.input, 1099);
        drop(writer);
        let conn = rusqlite::Connection::open(&db).unwrap();
        let n: i64 = conn.query_row("select count(*) from session_v2", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
    }

    #[test]
    fn opencode_database_is_found_by_opencodes_own_rule() {
        let root = tmp("opencode-path");
        let dir = root.join("opencode");
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(opencode_db_in(&dir, None), dir.join("opencode.db"));
        std::fs::write(dir.join("opencode-local.db"), b"").unwrap();
        std::fs::write(dir.join("opencode-notes.txt"), b"").unwrap();
        assert_eq!(opencode_db_in(&dir, None), dir.join("opencode-local.db"));
        std::fs::write(dir.join("opencode.db"), b"").unwrap();
        assert_eq!(opencode_db_in(&dir, None), dir.join("opencode.db"));
        assert_eq!(opencode_db_in(&dir, Some("custom.db")), dir.join("custom.db"));
        let abs = root.join("elsewhere.db");
        assert_eq!(opencode_db_in(&dir, Some(abs.to_str().unwrap())), abs);
        assert_eq!(opencode_db_in(&dir, Some(":memory:")), dir.join("opencode.db"));
        assert_eq!(opencode_db_in(&dir, Some("  ")), dir.join("opencode.db"));
    }

    #[test]
    fn opencode_2x_agents_are_matched_by_id_and_by_folder_and_time() {
        let root = tmp("opencode-batch");
        let db = root.join("opencode.db");
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(OPENCODE_V1_SESSION).unwrap();
        conn.execute_batch(OPENCODE_V2_SESSION).unwrap();
        let t0 = iso_ms("2026-11-01T10:00:00.000Z");
        opencode_insert(&conn, "session_v2", "ses_coord", None, "D:/cao", t0 + 4_000, [3000, 9000, 1000, 600_000, 0]);
        opencode_insert(&conn, "session_v2", "ses_build", None, "D:/cao", t0 + 9_000, [1500, 4000, 500, 150_000, 0]);
        opencode_insert(&conn, "session_v2", "ses_review", None, "D:/cao", t0 + 12_000, [2000, 3000, 0, 200_000, 1500]);
        drop(conn);
        let homes = Homes { opencode_db: db, ..Homes::under(&root) };
        let q = vec![
            Query { agent_id: "coord".into(), cli: "opencode".into(), native_id: Some("ses_coord".into()), started_at: t0, since: t0 },
            Query { agent_id: "build".into(), cli: "opencode".into(), native_id: None, started_at: t0 + 5_000, since: t0 },
            Query { agent_id: "review".into(), cli: "opencode".into(), native_id: None, started_at: t0 + 10_000, since: t0 },
        ];
        let out = usage_batch_with(&homes, "D:\\cao", &q);
        let rows = out["agents"].as_array().unwrap();
        let of = |id: &str| rows.iter().find(|r| r["agentId"] == id).unwrap().clone();
        assert!(of("coord").get("nativeId").is_none());
        assert_eq!(of("build")["nativeId"], "ses_build");
        assert_eq!(of("review")["nativeId"], "ses_review");
        let sum = |k: &str| ["coord", "build", "review"].iter().map(|a| of(a)["usage"][k].as_u64().unwrap()).sum::<u64>();
        assert_eq!(sum("total"), 975_500);
        assert_eq!(sum("fresh"), 25_500);
        assert_eq!(sum("cacheRead"), 950_000);
        assert_eq!(of("coord")["usage"]["source"], "opencode-db");
    }


    fn droid_session(dir: &Path, id: &str, cwd: &str, extra: &str, at: &str, settings: &str) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join(format!("{id}.jsonl")), format!(
            "{{\"type\":\"session_start\",\"id\":\"{id}\",\"title\":\"t\",\"owner\":\"o\",\"version\":2,\"cwd\":{}{extra}}}\n\
             {{\"type\":\"message\",\"id\":\"m1\",\"timestamp\":\"{at}\",\"message\":{{\"role\":\"user\",\"content\":[{{\"type\":\"text\",\"text\":\"x\"}}]}},\"parentId\":null}}\n",
            serde_json::to_string(cwd).unwrap(),
        )).unwrap();
        std::fs::write(dir.join(format!("{id}.settings.json")), settings).unwrap();
    }

    const DROID_SETTINGS: &str = r#"{
  "assistantActiveTimeMs": 52000,
  "model": "claude-opus-4-5",
  "reasoningEffort": "high",
  "interactionMode": "auto",
  "autonomyLevel": "high",
  "providerLock": "anthropic",
  "providerLockTimestamp": "2026-11-01T10:00:02.000Z",
  "tokenUsage": {"inputTokens": 1200, "outputTokens": 850, "cacheCreationTokens": 17913, "cacheReadTokens": 40210, "thinkingTokens": 300, "factoryCredits": 36947},
  "inclusiveTokenUsage": {"inputTokens": 1500, "outputTokens": 990, "cacheCreationTokens": 18000, "cacheReadTokens": 52000, "thinkingTokens": 300, "factoryCredits": 41000},
  "lastCallTokenUsage": {"inputTokens": 19113, "outputTokens": 120, "cacheReadTokens": 40210},
  "childInclusiveTokenUsageBySessionId": {"22222222-0000-4000-8000-000000000002": {"inputTokens": 300, "outputTokens": 140, "cacheCreationTokens": 87, "cacheReadTokens": 11790, "thinkingTokens": 0, "factoryCredits": 4053}}
}"#;

    #[test]
    fn droid_slugs_follow_droids_own_rule() {
        assert_eq!(droid_slug("C:\\Users\\me\\proj"), "-C-Users-me-proj");
        assert_eq!(droid_slug("c:\\Users\\me\\proj\\"), "-c-Users-me-proj");
        assert_eq!(droid_slug("D:/a//b"), "-D-a-b");
        assert_eq!(droid_slug("\\\\srv\\share\\d"), "--srv-share-d");
    }

    #[test]
    fn droid_sessions_and_their_running_totals() {
        let root = tmp("droid");
        let sessions = root.join("sessions");
        let proj = sessions.join("-D-proj");
        let at = "2026-11-01T10:00:01.000Z";
        droid_session(&proj, "11111111-0000-4000-8000-000000000001", "D:\\proj", "", at, DROID_SETTINGS);
        droid_session(&proj, "22222222-0000-4000-8000-000000000002", "D:\\proj", r#","callingSessionId":"11111111-0000-4000-8000-000000000001","callingToolUseId":"tu1""#, at, r#"{"tokenUsage":{"inputTokens":300,"outputTokens":140,"cacheCreationTokens":87,"cacheReadTokens":11790,"thinkingTokens":0}}"#);
        droid_session(&proj, "33333333-0000-4000-8000-000000000003", "D:\\proj", r#","parent":"11111111-0000-4000-8000-000000000001""#, at, r#"{"tokenUsage":{"inputTokens":1,"outputTokens":1,"cacheCreationTokens":0,"cacheReadTokens":0,"thinkingTokens":0}}"#);
        droid_session(&sessions.join("btw"), "44444444-0000-4000-8000-000000000004", "D:\\proj", "", at, "{}");
        droid_session(&sessions.join("-D-other"), "55555555-0000-4000-8000-000000000005", "D:\\other", "", at, r#"{"tokenUsage":{"inputTokens":0,"outputTokens":0,"cacheCreationTokens":0,"cacheReadTokens":0,"thinkingTokens":0}}"#);
        std::fs::create_dir_all(sessions.join("11111111-0000-4000-8000-000000000001").join("attachments")).unwrap();

        let s = droid_sessions(&sessions, "d:/PROJ/", true);
        assert_eq!(s.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["11111111-0000-4000-8000-000000000001"]);
        assert_eq!(s[0].created_ms, iso_ms(at), "the first message's time: the first line has none");
        assert_eq!(droid_sessions(&sessions, "D:\\proj", false).len(), 3, "by id a sub-agent session is found too");
        assert!(droid_sessions(&sessions, "D:\\nowhere", true).is_empty());

        let Place::Droid(settings) = &s[0].place else { panic!("a droid place") };
        let u = droid_usage(settings).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write), (1500, 990, 52000, 18000));
        assert_eq!((u.fresh(), u.total()), (20490, 72490));
        assert_eq!(u.model.as_deref(), Some("claude-opus-4-5"));
        assert_eq!(u.source, "droid-settings");
        let own = root.join("own.settings.json");
        std::fs::write(&own, r#"{"tokenUsage":{"inputTokens":1200,"outputTokens":850,"cacheCreationTokens":17913,"cacheReadTokens":40210,"thinkingTokens":300}}"#).unwrap();
        assert_eq!(droid_usage(&own).unwrap().fresh(), 1200 + 850 + 17913);
        assert!(droid_usage(&root.join("missing.settings.json")).is_none());
        let none = root.join("none.settings.json");
        std::fs::write(&none, r#"{"model":"x"}"#).unwrap();
        assert!(droid_usage(&none).is_none(), "no usage object is no usage, not zero");
    }

    #[test]
    fn a_droid_session_filed_under_another_slug_is_still_found() {
        let root = tmp("droid-slug");
        let sessions = root.join("sessions");
        droid_session(&sessions.join("-E-real-proj"), "66666666-0000-4000-8000-000000000006", "D:\\link", "", "2026-11-01T10:00:00.000Z", DROID_SETTINGS);
        let s = droid_sessions(&sessions, "D:\\link", true);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].id, "66666666-0000-4000-8000-000000000006");
    }


    const COPILOT_EVENTS: &str = concat!(
        r#"{"type":"session.start","data":{"sessionId":"3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b","version":1,"producer":"copilot-agent","copilotVersion":"1.0.105","startTime":"2026-11-01T09:00:00.000Z","selectedModel":"claude-sonnet-4.5","context":{"cwd":"C:\\Users\\dev\\proj","gitRoot":"C:\\Users\\dev\\proj","repository":"octo/proj","hostType":"github","branch":"main"}},"id":"a1000000-0000-4000-8000-000000000001","timestamp":"2026-11-01T09:00:00.010Z","parentId":null}"#, "\n",
        r#"{"type":"user.message","data":{"content":"x"},"id":"a1000000-0000-4000-8000-000000000002","timestamp":"2026-11-01T09:00:01.000Z","parentId":"a1000000-0000-4000-8000-000000000001"}"#, "\n",
        r#"{"type":"assistant.message","data":{"messageId":"m-1","content":"x","model":"claude-sonnet-4.5","outputTokens":420},"id":"a1000000-0000-4000-8000-000000000003","timestamp":"2026-11-01T09:00:05.000Z","parentId":"a1000000-0000-4000-8000-000000000002"}"#, "\n",
        r#"{"type":"assistant.message","agentId":"agent-7","data":{"messageId":"m-2","content":"x","model":"claude-haiku-4.5","outputTokens":80},"id":"a1000000-0000-4000-8000-000000000004","timestamp":"2026-11-01T09:00:07.000Z","parentId":"a1000000-0000-4000-8000-000000000003"}"#, "\n",
        r#"{"type":"session.usage_checkpoint","data":{"totalNanoAiu":2500000000},"id":"a1000000-0000-4000-8000-000000000005","timestamp":"2026-11-01T09:00:08.000Z","parentId":"a1000000-0000-4000-8000-000000000004"}"#, "\n",
        r#"{"type":"session.shutdown","data":{"shutdownType":"routine","totalApiDurationMs":8123,"sessionStartTime":1793523600000,"codeChanges":{"linesAdded":12,"linesRemoved":3,"filesModified":["C:\\Users\\dev\\proj\\src\\main.rs"]},"modelMetrics":{"claude-sonnet-4.5":{"requests":{"count":3,"cost":3},"usage":{"inputTokens":48000,"outputTokens":1500,"cacheReadTokens":30000,"cacheWriteTokens":9000,"reasoningTokens":200}},"claude-haiku-4.5":{"requests":{"count":1,"cost":0},"usage":{"inputTokens":5000,"outputTokens":80,"cacheReadTokens":0,"cacheWriteTokens":0}}},"agentMetrics":{"main":{"totalApiDurationMs":7000,"totalNanoAiu":2300000000,"modelMetrics":{"claude-sonnet-4.5":{"requests":{"count":3,"cost":3},"usage":{"inputTokens":48000,"outputTokens":1500,"cacheReadTokens":30000,"cacheWriteTokens":9000,"reasoningTokens":200}}}},"agent-7":{"agentName":"explore","totalApiDurationMs":1123,"totalNanoAiu":200000000,"modelMetrics":{"claude-haiku-4.5":{"requests":{"count":1,"cost":0},"usage":{"inputTokens":5000,"outputTokens":80,"cacheReadTokens":0,"cacheWriteTokens":0}}}}},"currentModel":"claude-sonnet-4.5","totalNanoAiu":2500000000,"eventsFileSizeBytes":20480},"id":"a1000000-0000-4000-8000-000000000006","timestamp":"2026-11-01T09:10:00.000Z","parentId":"a1000000-0000-4000-8000-000000000005"}"#, "\n",
        r#"{"type":"session.resume","data":{"resumeTime":"2026-11-02T08:00:00.000Z","eventCount":6,"selectedModel":"claude-sonnet-4.5","context":{"cwd":"C:\\Users\\dev\\proj"}},"id":"a1000000-0000-4000-8000-000000000007","timestamp":"2026-11-02T08:00:00.005Z","parentId":"a1000000-0000-4000-8000-000000000006"}"#, "\n",
        r#"{"type":"session.shutdown","data":{"shutdownType":"routine","totalApiDurationMs":9900,"sessionStartTime":1793523600000,"codeChanges":{"linesAdded":12,"linesRemoved":3,"filesModified":[]},"modelMetrics":{"claude-sonnet-4.5":{"requests":{"count":4,"cost":4},"usage":{"inputTokens":60000,"outputTokens":1900,"cacheReadTokens":40000,"cacheWriteTokens":9500,"reasoningTokens":260}},"claude-haiku-4.5":{"requests":{"count":1,"cost":0},"usage":{"inputTokens":5000,"outputTokens":80,"cacheReadTokens":0,"cacheWriteTokens":0}}},"currentModel":"claude-sonnet-4.5","totalNanoAiu":3100000000},"id":"a1000000-0000-4000-8000-000000000008","timestamp":"2026-11-02T08:05:00.000Z","parentId":"a1000000-0000-4000-8000-000000000007"}"#, "\n",
    );

    #[test]
    fn copilot_shutdown_totals_are_read_and_a_resume_counts_its_increase() {
        let root = tmp("copilot");
        let state = root.join("session-state");
        let dir = state.join("3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b");
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("events.jsonl");
        std::fs::write(&f, COPILOT_EVENTS).unwrap();
        std::fs::create_dir_all(state.join("empty")).unwrap();
        let other = state.join("9e9e9e9e-0000-4000-8000-000000000009");
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(other.join("events.jsonl"), COPILOT_EVENTS.replace(r#""cwd":"C:\\Users\\dev\\proj","gitRoot""#, r#""cwd":"C:\\Users\\dev\\other","gitRoot""#)).unwrap();

        let s = copilot_sessions(&state, "c:/users/dev/proj");
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].id, "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b");
        assert_eq!(s[0].created_ms, iso_ms("2026-11-01T09:00:00.000Z"));
        assert_eq!(copilot_session_by_id(&state, "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b").unwrap().created_ms, s[0].created_ms);
        assert!(copilot_session_by_id(&state, "../x").is_none());
        assert!(copilot_session_by_id(&state, "empty").is_none());

        let u = copilot_usage(&f).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write, u.turns), (15500, 1980, 40000, 9500, 5));
        assert_eq!((u.fresh(), u.total()), (26980, 66980));
        assert_eq!(u.total(), 60000 + 5000 + 1900 + 80);
        assert_eq!(u.model.as_deref(), Some("claude-sonnet-4.5"));
        let after = copilot_usage_since(&f, iso_ms("2026-11-02T00:00:00.000Z")).unwrap();
        assert_eq!((after.input, after.output, after.cache_read, after.cache_write, after.turns), (1500, 400, 10000, 500, 1));
    }

    #[test]
    fn copilot_without_checkpoints_counts_each_shutdown_whole_and_a_live_run_has_none() {
        let root = tmp("copilot-old");
        let f = root.join("events.jsonl");
        let shutdown = |at: &str, i: u64, o: u64, r: u64, n: u64| format!(
            r#"{{"type":"session.shutdown","data":{{"shutdownType":"routine","totalApiDurationMs":100,"sessionStartTime":1793523600000,"codeChanges":{{"linesAdded":0,"linesRemoved":0,"filesModified":[]}},"modelMetrics":{{"gpt-5":{{"requests":{{"count":{n},"cost":1}},"usage":{{"inputTokens":{i},"outputTokens":{o},"cacheReadTokens":{r},"cacheWriteTokens":0}}}}}},"currentModel":"gpt-5"}},"id":"x","timestamp":"{at}","parentId":"y"}}"#);
        let start = r#"{"type":"session.start","data":{"sessionId":"s","version":1,"producer":"copilot-agent","copilotVersion":"0.0.422","startTime":"2026-11-01T09:00:00.000Z","context":{"cwd":"D:\\proj"}},"id":"a","timestamp":"2026-11-01T09:00:00.000Z","parentId":null}"#;
        let resume = r#"{"type":"session.resume","data":{"resumeTime":"2026-11-01T11:00:00.000Z","eventCount":2,"context":{"cwd":"D:\\proj"}},"id":"r","timestamp":"2026-11-01T11:00:00.000Z","parentId":"x"}"#;
        std::fs::write(&f, [start.to_string(), shutdown("2026-11-01T10:00:00.000Z", 1000, 100, 600, 2), resume.to_string(), shutdown("2026-11-01T12:00:00.000Z", 500, 50, 300, 1)].join("\n")).unwrap();
        let u = copilot_usage(&f).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write, u.turns), (600, 150, 900, 0, 3));
        assert_eq!(copilot_usage_since(&f, iso_ms("2026-11-01T11:00:00.000Z")).unwrap().total(), 550);
        std::fs::write(&f, start).unwrap();
        assert!(copilot_usage(&f).is_none());
    }

    #[test]
    fn droid_and_copilot_agents_are_matched_in_the_batch_and_cursor_stays_unsupported() {
        let root = tmp("batch-more");
        let t0 = iso_ms("2026-11-01T09:00:00.000Z");
        let state = root.join("copilot");
        let dir = state.join("3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("events.jsonl"), COPILOT_EVENTS).unwrap();
        let droid = root.join("droid");
        droid_session(&droid.join("-C-Users-dev-proj"), "11111111-0000-4000-8000-000000000001", "C:\\Users\\dev\\proj", "", "2026-11-01T09:00:03.000Z", DROID_SETTINGS);
        let homes = Homes { copilot_state: state, droid_sessions: droid, ..Homes::under(&root) };
        let q = vec![
            Query { agent_id: "cp".into(), cli: "copilot".into(), native_id: None, started_at: t0 - 2_000, since: 0 },
            Query { agent_id: "dr".into(), cli: "droid".into(), native_id: None, started_at: t0, since: 0 },
            Query { agent_id: "cu".into(), cli: "cursor".into(), native_id: None, started_at: t0, since: 0 },
            Query { agent_id: "ai".into(), cli: "aider".into(), native_id: None, started_at: t0, since: 0 },
        ];
        let out = usage_batch_with(&homes, "C:\\Users\\dev\\proj", &q);
        let rows = out["agents"].as_array().unwrap();
        let of = |id: &str| rows.iter().find(|r| r["agentId"] == id).unwrap().clone();
        assert_eq!(of("cp")["nativeId"], "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b", "the id copilot --resume takes");
        assert_eq!(of("cp")["usage"]["fresh"], 26980);
        assert_eq!(of("cp")["usage"]["source"], "copilot-events");
        assert_eq!(of("dr")["nativeId"], "11111111-0000-4000-8000-000000000001");
        assert_eq!(of("dr")["usage"]["fresh"], 20490);
        for id in ["cu", "ai"] {
            assert_eq!(of(id)["source"], "unsupported");
            assert!(of(id)["usage"].is_null());
        }
    }


    const GEMINI_CHAT: &str = concat!(
        r#"{"sessionId":"3f2b8c1e-5a6d-4e7f-9a0b-1c2d3e4f5a6b","projectHash":"881b7081e55158861858c4c1c1cf4f19282b5da8a280a9f10fd3b561b1d13373","startTime":"2026-11-01T10:00:00.000Z","lastUpdated":"2026-11-01T10:00:00.000Z","kind":"main"}"#, "\n",
        r#"{"id":"a1111111-1111-4111-8111-111111111111","timestamp":"2026-11-01T10:00:05.000Z","type":"user","content":[{"text":"x"}]}"#, "\n",
        r#"{"$set":{"lastUpdated":"2026-11-01T10:00:05.001Z"}}"#, "\n",
        r#"{"id":"b2222222-2222-4222-8222-222222222222","timestamp":"2026-11-01T10:00:09.000Z","type":"gemini","content":"","thoughts":[{"subject":"s","description":"d","timestamp":"2026-11-01T10:00:07.000Z"}],"tokens":{"input":12000,"output":350,"cached":8000,"thoughts":120,"tool":0,"total":12470},"model":"gemini-2.5-pro"}"#, "\n",
        r#"{"$set":{"lastUpdated":"2026-11-01T10:00:09.001Z"}}"#, "\n",
        r#"{"id":"b2222222-2222-4222-8222-222222222222","timestamp":"2026-11-01T10:00:09.000Z","type":"gemini","content":"","thoughts":[{"subject":"s","description":"d","timestamp":"2026-11-01T10:00:07.000Z"}],"tokens":{"input":12000,"output":350,"cached":8000,"thoughts":120,"tool":0,"total":12470},"model":"gemini-2.5-pro","toolCalls":[{"id":"read_file__c1","name":"read_file","args":{"path":"x"},"result":[{"functionResponse":{"id":"read_file__c1","name":"read_file","response":{"output":"x"}}}],"status":"success","timestamp":"2026-11-01T10:00:10.000Z","displayName":"ReadFile","description":"x","renderOutputAsMarkdown":false}]}"#, "\n",
        r#"{"id":"c3333333-3333-4333-8333-333333333333","timestamp":"2026-11-01T10:00:10.500Z","type":"user","content":[{"functionResponse":{"id":"read_file__c1","name":"read_file","response":{"output":"x"}}}]}"#, "\n",
        r#"{"id":"d4444444-4444-4444-8444-444444444444","timestamp":"2026-11-01T10:00:14.000Z","type":"gemini","content":"x","thoughts":[],"tokens":{"input":12600,"output":80,"cached":11900,"thoughts":0,"tool":0,"total":12680},"model":"gemini-2.5-pro"}"#, "\n",
        r#"{"$set":{"lastUpdated":"2026-11-01T10:00:14.001Z"}}"#, "\n",
        r#"{"$rewindTo":"d4444444-4444-4444-8444-444444444444"}"#, "\n",
        r#"{"$patch":{"removeIds":["a1111111-1111-4111-8111-111111111111"]}}"#, "\n",
    );

    #[test]
    fn json_fields_come_out_of_a_cut_head() {
        let head = "{\n  \"sessionId\": \"ab\\\"c\",\n  \"startTime\": \"2026-11-01T10:00:00.000Z\",\n  \"messages\": [ {\"id\": \"x";
        assert_eq!(json_str_field(head, "sessionId").as_deref(), Some("ab\"c"));
        assert_eq!(json_str_field(head, "startTime").as_deref(), Some("2026-11-01T10:00:00.000Z"));
        assert_eq!(json_str_field(head, "id").as_deref(), None, "a string cut off is not a value");
        assert_eq!(json_str_field(head, "nope"), None);
    }

    #[test]
    fn gemini_chats_count_each_model_message_once_with_thinking_and_without_the_cache() {
        let root = tmp("gemini");
        let tmpd = root.join(".gemini").join("tmp");
        let slug = tmpd.join("proj");
        std::fs::create_dir_all(slug.join("chats")).unwrap();
        std::fs::write(slug.join(".project_root"), "c:\\users\\dev\\proj").unwrap();
        std::fs::write(slug.join("chats").join("session-2026-11-01T10-00-3f2b8c1e.jsonl"), GEMINI_CHAT).unwrap();
        let hashed = tmpd.join(sha256_hex("C:\\Users\\dev\\proj"));
        std::fs::create_dir_all(hashed.join("chats")).unwrap();
        std::fs::write(hashed.join("chats").join("session-2026-11-01T10-00-3f2b8c1e.jsonl"), GEMINI_CHAT).unwrap();
        let sub = slug.join("chats").join("3f2b8c1e-5a6d-4e7f-9a0b-1c2d3e4f5a6b");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("codebase_investigator-1a2b.jsonl"), concat!(
            r#"{"sessionId":"9d9d9d9d-0000-4000-8000-000000000009","projectHash":"881b7081e55158861858c4c1c1cf4f19282b5da8a280a9f10fd3b561b1d13373","startTime":"2026-11-01T10:00:19.000Z","lastUpdated":"2026-11-01T10:00:19.000Z","kind":"subagent","directories":["C:\\Users\\dev\\proj"]}"#, "\n",
            r#"{"id":"e5555555-5555-4555-8555-555555555555","timestamp":"2026-11-01T10:00:20.000Z","type":"gemini","content":"x","thoughts":[],"tokens":{"input":3000,"output":90,"cached":0,"thoughts":0,"tool":0,"total":3090},"model":"gemini-2.5-flash"}"#, "\n",
        )).unwrap();
        let other = tmpd.join("other");
        std::fs::create_dir_all(other.join("chats")).unwrap();
        std::fs::write(other.join(".project_root"), "d:\\other").unwrap();
        std::fs::write(other.join("chats").join("session-2026-11-01T10-00-77777777.jsonl"), GEMINI_CHAT.replace("3f2b8c1e-5a6d-4e7f-9a0b-1c2d3e4f5a6b", "77777777-0000-4000-8000-000000000007")).unwrap();

        assert_eq!(gemini_project_dirs(&tmpd, "C:/Users/dev/proj").len(), 2, "the slug folder and the hash folder");
        let s = gemini_sessions(&tmpd, "C:\\Users\\dev\\proj");
        assert_eq!(s.len(), 1, "one session, wherever its copies sit");
        assert_eq!(s[0].id, "3f2b8c1e-5a6d-4e7f-9a0b-1c2d3e4f5a6b");
        assert_eq!(s[0].created_ms, iso_ms("2026-11-01T10:00:00.000Z"));
        assert_eq!(gemini_sessions(&tmpd, "").len(), 2);
        let Place::Gemini(files) = &s[0].place else { panic!("a gemini place") };
        assert_eq!(files.len(), 3, "two copies and the sub-agent's chat");

        let u = gemini_usage_since(files, 0).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write, u.turns), (7700, 640, 19900, 0, 3));
        assert_eq!(u.total(), 12470 + 12680 + 3090);
        assert_eq!(u.fresh(), 8340);
        assert_eq!(u.model.as_deref(), Some("gemini-2.5-flash"));
        let late = gemini_usage_since(files, iso_ms("2026-11-01T10:00:12.000Z")).unwrap();
        assert_eq!((late.input, late.output, late.cache_read, late.turns), (3700, 170, 11900, 2));
    }

    #[test]
    fn gemini_legacy_json_and_history_checkpoints_are_read() {
        let root = tmp("gemini-legacy");
        let tmpd = root.join("tmp");
        let hashed = tmpd.join(sha256_hex("D:\\proj"));
        std::fs::create_dir_all(hashed.join("chats")).unwrap();
        let legacy = hashed.join("chats").join("session-2026-09-01T08-00-aaaaaaaa.json");
        std::fs::write(&legacy, serde_json::to_string_pretty(&json!({
            "sessionId": "aaaaaaaa-0000-4000-8000-00000000000a", "projectHash": sha256_hex("D:\\proj"),
            "startTime": "2026-09-01T08:00:00.000Z", "lastUpdated": "2026-09-01T08:05:00.000Z",
            "messages": [
                {"id": "u1", "timestamp": "2026-09-01T08:00:01.000Z", "type": "user", "content": "x"},
                {"id": "g1", "timestamp": "2026-09-01T08:00:04.000Z", "type": "gemini", "content": "x", "thoughts": [], "tokens": {"input": 900, "output": 40, "cached": 0, "thoughts": 10, "tool": 5, "total": 955}, "model": "gemini-2.5-pro"},
                {"id": "g2", "timestamp": "2026-09-01T08:00:09.000Z", "type": "gemini", "content": "x", "thoughts": [], "tokens": null}
            ]
        })).unwrap()).unwrap();
        let mid = hashed.join("chats").join("session-2026-09-02T08-00-bbbbbbbb.jsonl");
        std::fs::write(&mid, concat!(
            r#"{"sessionId":"bbbbbbbb-0000-4000-8000-00000000000b","projectHash":"x","startTime":"2026-09-02T08:00:00.000Z","lastUpdated":"2026-09-02T08:00:00.000Z","kind":"main"}"#, "\n",
            r#"{"id":"g3","timestamp":"2026-09-02T08:00:04.000Z","type":"gemini","content":"x","thoughts":[],"tokens":{"input":100,"output":10,"cached":50,"thoughts":0,"tool":0,"total":110},"model":"gemini-2.5-pro"}"#, "\n",
            r#"{"$set":{"lastUpdated":"2026-09-02T08:00:05.000Z","messages":[{"id":"g3","timestamp":"2026-09-02T08:00:04.000Z","type":"gemini","content":"x","thoughts":[],"tokens":{"input":100,"output":10,"cached":50,"thoughts":0,"tool":0,"total":110},"model":"gemini-2.5-pro"},{"id":"g4","timestamp":"2026-09-02T08:00:08.000Z","type":"gemini","content":"x","thoughts":[],"tokens":{"input":200,"output":20,"cached":100,"thoughts":0,"tool":0,"total":220},"model":"gemini-2.5-pro"}]}}"#, "\n",
        )).unwrap();
        let s = gemini_sessions(&tmpd, "d:/proj");
        assert_eq!(s.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b"]);
        assert_eq!(s[0].created_ms, iso_ms("2026-09-01T08:00:00.000Z"), "read from the head of the pretty-printed object");
        let Place::Gemini(f0) = &s[0].place else { panic!() };
        let u = gemini_usage_since(f0, 0).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.turns), (905, 50, 0, 1));
        assert_eq!(u.total(), 955);
        let Place::Gemini(f1) = &s[1].place else { panic!() };
        let u = gemini_usage_since(f1, 0).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.turns), (150, 30, 150, 2), "g3 once, g4 from the checkpoint");
        let mapped = tmpd.join("proj-1");
        std::fs::create_dir_all(mapped.join("chats")).unwrap();
        std::fs::write(root.join("projects.json"), r#"{"projects":{"e:\\work\\app":"proj-1"}}"#).unwrap();
        assert_eq!(gemini_project_dirs(&tmpd, "E:\\work\\app"), vec![mapped]);
    }


    const QWEN_CHAT: &str = concat!(
        r#"{"uuid":"e1111111-1111-4111-8111-111111111111","parentUuid":null,"sessionId":"7c9e6679-7425-40de-944b-e07fc1f90ae7","timestamp":"2026-11-01T10:00:05.000Z","type":"user","provenance":"real_user","cwd":"C:\\Users\\example\\proj","version":"0.26.5","gitBranch":"main","executionContext":{"modelId":"qwen3-coder-plus","authType":"qwen-oauth","approvalMode":"default"},"message":{"role":"user","parts":[{"text":"x"}]},"promptId":"p1"}"#, "\n",
        r#"{"uuid":"e2222222-2222-4222-8222-222222222222","parentUuid":"e1111111-1111-4111-8111-111111111111","sessionId":"7c9e6679-7425-40de-944b-e07fc1f90ae7","timestamp":"2026-11-01T10:00:09.000Z","type":"assistant","provenance":"assistant_output","cwd":"C:\\Users\\example\\proj","version":"0.26.5","gitBranch":"main","model":"qwen3-coder-plus","message":{"role":"model","parts":[{"text":"x","thought":true},{"text":"x"}]},"usageMetadata":{"promptTokenCount":12000,"candidatesTokenCount":350,"thoughtsTokenCount":120,"totalTokenCount":12350,"cachedContentTokenCount":8000},"contextWindowSize":1000000}"#, "\n",
        r#"{"uuid":"e3333333-3333-4333-8333-333333333333","parentUuid":"e2222222-2222-4222-8222-222222222222","sessionId":"7c9e6679-7425-40de-944b-e07fc1f90ae7","timestamp":"2026-11-01T10:00:09.010Z","type":"system","provenance":"system","cwd":"C:\\Users\\example\\proj","version":"0.26.5","gitBranch":"main","subtype":"ui_telemetry","systemPayload":{"uiEvent":{"event.name":"qwen-code.api_response","event.timestamp":"2026-11-01T10:00:09.005Z","response_id":"r1","model":"qwen3-coder-plus","duration_ms":4200,"status_code":200,"input_token_count":12000,"output_token_count":350,"cached_content_token_count":8000,"thoughts_token_count":120,"total_token_count":12350,"prompt_id":"p1","auth_type":"qwen-oauth"}}}"#, "\n",
    );

    #[test]
    fn qwen_folders_follow_sanitize_cwd() {
        assert_eq!(qwen_project_dir("C:\\Users\\example\\proj"), "c--users-example-proj");
        assert_eq!(qwen_project_dir("C:\\Users\\example\\proj\\"), "c--users-example-proj");
        assert_eq!(qwen_project_dir("D:/a b/č"), "d--a-b--");
    }

    #[test]
    fn qwen_chats_count_each_call_once_and_its_subagents() {
        let root = tmp("qwen");
        let proj = root.join("projects").join("c--users-example-proj");
        let chats = proj.join("chats");
        std::fs::create_dir_all(chats.join("archive")).unwrap();
        let main = chats.join("7c9e6679-7425-40de-944b-e07fc1f90ae7.jsonl");
        std::fs::write(&main, QWEN_CHAT).unwrap();
        let sub = proj.join("subagents").join("7c9e6679-7425-40de-944b-e07fc1f90ae7");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("agent-explore-7f3c.jsonl"), concat!(
            r#"{"uuid":"s1111111-1111-4111-8111-111111111111","parentUuid":null,"sessionId":"7c9e6679-7425-40de-944b-e07fc1f90ae7","timestamp":"2026-11-01T10:00:19.000Z","type":"assistant","cwd":"C:\\Users\\example\\proj","version":"0.26.5","gitBranch":"main","agentId":"explore-7f3c","agentName":"Explore","agentColor":"cyan","isSidechain":true,"message":{"role":"model","parts":[{"text":"x"}]},"usageMetadata":{"promptTokenCount":3000,"candidatesTokenCount":90,"totalTokenCount":3090},"agentRunId":"run-1","agentRound":1}"#, "\n",
        )).unwrap();
        std::fs::write(sub.join("agent-explore-7f3c.meta.json"), "{}").unwrap();
        let fork = chats.join("archive").join("8d8d8d8d-0000-4000-8000-000000000008.jsonl");
        std::fs::write(&fork, QWEN_CHAT.lines().nth(1).unwrap()
            .replace(r#""sessionId":"7c9e6679-7425-40de-944b-e07fc1f90ae7""#, r#""sessionId":"8d8d8d8d-0000-4000-8000-000000000008""#)
            .replace(r#""contextWindowSize":1000000}"#, r#""contextWindowSize":1000000,"forkedFrom":{"sessionId":"7c9e6679-7425-40de-944b-e07fc1f90ae7","messageUuid":"e2222222-2222-4222-8222-222222222222"}}"#)).unwrap();

        let s = qwen_sessions(&root, "C:/Users/Example/proj");
        let mut ids: Vec<&str> = s.iter().map(|x| x.id.as_str()).collect();
        ids.sort();
        assert_eq!(ids, ["7c9e6679-7425-40de-944b-e07fc1f90ae7", "8d8d8d8d-0000-4000-8000-000000000008"], "archived sessions too");
        let of = |id: &str| s.iter().find(|x| x.id == id).unwrap().clone();
        assert_eq!(of("7c9e6679-7425-40de-944b-e07fc1f90ae7").created_ms, iso_ms("2026-11-01T10:00:05.000Z"));
        assert!(qwen_sessions(&root, "C:/Users/example/elsewhere").is_empty());

        let Place::Qwen(chat, subs) = of("7c9e6679-7425-40de-944b-e07fc1f90ae7").place else { panic!() };
        let u = qwen_usage_since(&chat, &subs, 0).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write, u.turns), (7000, 440, 8000, 0, 2));
        assert_eq!(u.total(), 12350 + 3090, "the totals Qwen wrote");
        assert_eq!(u.model.as_deref(), Some("qwen3-coder-plus"));
        assert_eq!(qwen_usage_since(&chat, &subs, iso_ms("2026-11-01T10:00:15.000Z")).unwrap().turns, 1);
        let Place::Qwen(fchat, fsubs) = of("8d8d8d8d-0000-4000-8000-000000000008").place else { panic!() };
        assert!(qwen_usage_since(&fchat, &fsubs, 0).is_none(), "a fork's copied call is not its own");
    }

    #[test]
    fn qwen_output_follows_qwens_own_rule() {
        assert_eq!(qwen_output("openai", 1000, 300, 200, 1300), 300);
        assert_eq!(qwen_output("qwen-oauth", 1000, 300, 200, 0), 300);
        assert_eq!(qwen_output("gemini", 1000, 100, 50, 1150), 150);
        assert_eq!(qwen_output("anthropic", 1000, 100, 0, 1100), 100);
        assert_eq!(qwen_output("vertex-ai", 1000, 100, 50, 0), 150);
    }


    fn cline_session(root: &Path, id: &str, cwd: &str, source: &str, extra_meta: &str, messages: &str) -> PathBuf {
        let dir = root.join(id);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(format!("{id}.json")), format!(
            r#"{{"version":1,"session_id":"{id}","source":"{source}","pid":4242,"started_at":"2026-10-14T07:25:55.873Z","exit_code":null,"status":"idle","interactive":true,"provider":"cline","model":"zai/glm-5.3-flash","cwd":{cwd},"workspace_root":{cwd},"team_name":"team-abc12","enable_tools":true,"enable_spawn":true,"enable_teams":true,"prompt":"PROMPT","metadata":{{"sessionHistoryOrigin":{{"mode":"user","version":"3.0.71"}},"source":"{source}","provider":"cline","model":"zai/glm-5.3-flash","mode":"act","systemPrompt":"SYS","title":"TITLE","totalCost":0.00277882,"aggregatedAgentsCost":0.00357882,"usage":{{"inputTokens":27908,"outputTokens":472,"cacheReadTokens":13824,"cacheWriteTokens":0,"totalCost":0.00277882}},"aggregateUsage":{{"inputTokens":32908,"outputTokens":672,"cacheReadTokens":14824,"cacheWriteTokens":0,"totalCost":0.00357882}}{extra_meta}}},"messages_path":"C:\\Users\\dev\\.cline\\data\\sessions\\{id}\\{id}.messages.json"}}"#,
            cwd = serde_json::to_string(cwd).unwrap(),
        )).unwrap();
        std::fs::write(dir.join(format!("{id}.messages.json")), messages).unwrap();
        dir
    }

    const CLINE_MESSAGES: &str = r#"{"version":1,"updated_at":"2026-10-14T07:28:15.000Z","agent":"lead","sessionId":"1790000000000_abc12","origin":{"source":"cli","mode":"user","sessionId":"1790000000000_abc12","version":"3.0.71"},
 "messages":[
  {"id":"00000000-0000-4000-8000-000000000001","role":"user","content":[{"type":"text","text":"U1"}],"ts":1790000001000},
  {"id":"a1b2c3d4e5f6","role":"assistant","content":[{"type":"thinking","thinking":"T"},{"type":"text","text":"A1"}],"ts":1790000005000,"modelInfo":{"id":"zai/glm-5.3-flash","provider":"cline","family":"glm"},"metrics":{"inputTokens":13943,"outputTokens":11,"cacheReadTokens":0,"cacheWriteTokens":0,"cost":0.00209695}},
  {"id":"00000000-0000-4000-8000-000000000002","role":"user","content":[{"type":"text","text":"U2"}],"ts":1790000010000},
  {"id":"b2c3d4e5f6a1","role":"assistant","content":[{"type":"text","text":"A2"}],"ts":1790000015000,"modelInfo":{"id":"zai/glm-5.3-flash","provider":"cline"},"metrics":{"inputTokens":13965,"outputTokens":461,"cacheReadTokens":13824,"cacheWriteTokens":0,"cost":0.00068187}}],
 "system_prompt":"SYS"}"#;

    #[test]
    fn cline_sessions_sum_every_call_with_the_cache_taken_out_of_the_input() {
        let root = tmp("cline");
        let dir = cline_session(&root, "1790000000000_abc12", "C:\\work\\proj", "cli", "", CLINE_MESSAGES);
        std::fs::write(dir.join("agent_k3j9x2.messages.json"), r#"{"version":1,"updated_at":"2026-10-14T07:27:00.000Z","agent":"subagent","sessionId":"1790000000000_abc12__agent_k3j9x2","taskType":"subagent_task","origin":{"source":"cli","mode":"subagent","sessionId":"1790000000000_abc12__agent_k3j9x2","parentThreadId":"1790000000000_abc12","subagent":"agent_k3j9x2","version":"3.0.71"},
 "messages":[{"id":"00000000-0000-4000-8000-000000000003","role":"user","content":[{"type":"text","text":"TASK"}],"ts":1790000006000},
  {"id":"c3d4e5f6a1b2","role":"assistant","content":[{"type":"text","text":"S1"}],"ts":1790000008000,"modelInfo":{"id":"zai/glm-5.3-flash","provider":"cline"},"metrics":{"inputTokens":5000,"outputTokens":200,"cacheReadTokens":1000,"cacheWriteTokens":0,"cost":0.0008}}]}"#).unwrap();
        std::fs::write(dir.join("1790000000000_abc12.compaction.json"), r#"{"messages":[{"id":"zz","role":"assistant","metrics":{"inputTokens":99999,"outputTokens":1}}]}"#).unwrap();
        cline_session(&root, "1790000000001_vscod", "C:\\work\\proj", "vscode", "", CLINE_MESSAGES);
        cline_session(&root, "1790000000002_impor", "C:\\work\\proj", "desktop", r#","importedFrom":{"tool":"claude-code","sourceSessionId":"x"}"#, CLINE_MESSAGES);
        cline_session(&root, "1790000000003_imcli", "C:\\work\\proj", "cli", r#","importedFrom":{"tool":"codex","sourceSessionId":"y"}"#, CLINE_MESSAGES);
        cline_session(&root, "1790000000004_other", "D:\\other", "cli", "", CLINE_MESSAGES);

        let s = cline_sessions(&root, "c:/work/proj/");
        assert_eq!(s.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["1790000000000_abc12"]);
        assert_eq!(s[0].created_ms, iso_ms("2026-10-14T07:25:55.873Z"));
        assert_eq!(cline_session_by_id(&root, "1790000000000_abc12").unwrap().created_ms, s[0].created_ms);
        assert!(cline_session_by_id(&root, "..\\x").is_none());

        let u = cline_usage(&dir).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write, u.turns), (18084, 672, 14824, 0, 3));
        assert_eq!(u.total(), 32908 + 672);
        assert_eq!(u.model.as_deref(), Some("zai/glm-5.3-flash"));
        assert_eq!(u.source, "cline-session");
        let late = cline_usage_since(&dir, 1790000007000).unwrap();
        assert_eq!((late.input, late.turns), (141 + 4000, 2));
    }

    #[test]
    fn a_cline_fork_counts_only_its_own_calls_and_a_lost_messages_file_falls_back() {
        let root = tmp("cline-fork");
        cline_session(&root, "1790000000000_abc12", "C:\\work\\proj", "cli", "", CLINE_MESSAGES);
        let own = r#",{"id":"f0f0f0f0f0f0","role":"assistant","content":[{"type":"text","text":"A3"}],"ts":1790000030000,"modelInfo":{"id":"zai/glm-5.3-flash","provider":"cline"},"metrics":{"inputTokens":15000,"outputTokens":100,"cacheReadTokens":14000,"cacheWriteTokens":500,"cost":0.0007}}],"#;
        let forked = CLINE_MESSAGES.replacen("}}],\n", &format!("}}}}{own}\n"), 1);
        assert!(forked.contains("f0f0f0f0f0f0"));
        let dir = cline_session(&root, "1790000020000_fork1", "C:\\work\\proj", "cli", r#","fork":{"forkedFromSessionId":"1790000000000_abc12","forkedAt":"2026-10-14T07:30:00.000Z","source":"tui"}"#, &forked);
        let u = cline_usage(&dir).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write, u.turns), (500, 100, 14000, 500, 1));
        let lost = cline_session(&root, "1790000040000_lost1", "C:\\work\\proj", "cli", "", "{\"messages\":[{\"id\":");
        let u = cline_usage(&lost).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.turns), (32908 - 14824, 672, 14824, 0));
    }


    #[test]
    fn grok_dev_usage_events_are_summed_per_session() {
        let root = tmp("grok");
        let db = root.join("grok.db");
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(r#"
            CREATE TABLE workspaces (id TEXT PRIMARY KEY, scope_key TEXT NOT NULL UNIQUE, canonical_path TEXT NOT NULL, git_root TEXT, display_name TEXT NOT NULL, last_seen_at TEXT NOT NULL) STRICT;
            CREATE TABLE sessions (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, title TEXT, recap_text TEXT, recap_model TEXT, recap_updated_at TEXT, model TEXT NOT NULL, mode TEXT NOT NULL, cwd_at_start TEXT NOT NULL, cwd_last TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT;
            CREATE TABLE usage_events (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, message_seq INTEGER, source TEXT NOT NULL, model TEXT NOT NULL, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, total_tokens INTEGER NOT NULL DEFAULT 0, cost_micros INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL) STRICT;
            PRAGMA user_version = 3;
            INSERT INTO workspaces VALUES ('w1','scope-w1','C:\work\proj',NULL,'proj','2026-05-20T10:00:00.000Z');
            INSERT INTO sessions (id,workspace_id,title,model,mode,cwd_at_start,cwd_last,status,created_at,updated_at) VALUES ('a1b2c3d4e5f6','w1','TITLE','grok-4.3','agent','C:\work\proj','C:\work\proj','active','2026-05-20T10:00:00.000Z','2026-05-20T10:05:00.000Z');
            INSERT INTO sessions (id,workspace_id,title,model,mode,cwd_at_start,cwd_last,status,created_at,updated_at) VALUES ('ffffffffffff','w1','T2','grok-4.3','agent','D:\other','D:\other','active','2026-05-20T11:00:00.000Z','2026-05-20T11:00:00.000Z');
            INSERT INTO usage_events (session_id,message_seq,source,model,input_tokens,output_tokens,total_tokens,cost_micros,created_at) VALUES
             ('a1b2c3d4e5f6',NULL,'title','grok-4.20-non-reasoning',180,9,189,0,'2026-05-20T10:00:01.000Z'),
             ('a1b2c3d4e5f6',NULL,'message','grok-4.3',48211,1630,49841,0,'2026-05-20T10:02:00.000Z'),
             ('a1b2c3d4e5f6',NULL,'task','grok-4.3',9000,400,9400,0,'2026-05-20T10:04:00.000Z'),
             ('ffffffffffff',NULL,'message','grok-4.3',1,1,2,999,'2026-05-20T11:00:01.000Z');
        "#).unwrap();
        drop(conn);
        let s = grok_sessions(&db, "c:/work/proj", None);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].id, "a1b2c3d4e5f6");
        assert_eq!(s[0].created_ms, iso_ms("2026-05-20T10:00:00.000Z"));
        assert_eq!(grok_sessions(&db, "", Some("ffffffffffff")).len(), 1);
        let u = grok_usage_since(&db, "a1b2c3d4e5f6", 0).unwrap();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_write, u.turns), (57391, 2039, 0, 0, 3));
        assert_eq!(u.fresh(), u.total());
        assert_eq!(u.model.as_deref(), Some("grok-4.3"));
        assert_eq!(grok_usage_since(&db, "a1b2c3d4e5f6", iso_ms("2026-05-20T10:03:00.000Z")).unwrap().input, 9000);
        assert!(grok_usage_since(&db, "nope", 0).is_none());
        assert!(grok_sessions(&root.join("missing.db"), "", None).is_empty());
    }

    #[test]
    fn gemini_qwen_cline_and_grok_agents_are_matched_in_the_batch() {
        let root = tmp("batch-four");
        let homes = Homes {
            gemini_tmp: root.join("gemini"), qwen_runtime: root.join("qwen"),
            cline_sessions: root.join("cline"), grok_db: root.join("grok.db"),
            ..Homes::under(&root)
        };
        let slug = homes.gemini_tmp.join("proj");
        std::fs::create_dir_all(slug.join("chats")).unwrap();
        std::fs::write(slug.join(".project_root"), "c:\\users\\example\\proj").unwrap();
        std::fs::write(slug.join("chats").join("session-2026-11-01T10-00-3f2b8c1e.jsonl"), GEMINI_CHAT).unwrap();
        let qchats = homes.qwen_runtime.join("projects").join("c--users-example-proj").join("chats");
        std::fs::create_dir_all(&qchats).unwrap();
        std::fs::write(qchats.join("7c9e6679-7425-40de-944b-e07fc1f90ae7.jsonl"), QWEN_CHAT).unwrap();
        let cline_msgs = CLINE_MESSAGES;
        cline_session(&homes.cline_sessions, "1793440803000_abc12", "C:\\Users\\example\\proj", "cli", "", cline_msgs);
        let m = homes.cline_sessions.join("1793440803000_abc12").join("1793440803000_abc12.json");
        std::fs::write(&m, std::fs::read_to_string(&m).unwrap().replace("2026-10-14T07:25:55.873Z", "2026-11-01T10:00:03.000Z")).unwrap();
        let t0 = iso_ms("2026-11-01T10:00:00.000Z");
        let q = |id: &str, cli: &str| Query { agent_id: id.into(), cli: cli.into(), native_id: None, started_at: t0 - 1_000, since: 0 };
        let out = usage_batch_with(&homes, "C:\\Users\\example\\proj", &[q("ge", "gemini"), q("qw", "qwen-coder"), q("cl", "cline"), q("gr", "grok-build"), q("ag", "antigravity")]);
        let rows = out["agents"].as_array().unwrap();
        let of = |id: &str| rows.iter().find(|r| r["agentId"] == id).unwrap().clone();
        assert_eq!(of("ge")["nativeId"], "3f2b8c1e-5a6d-4e7f-9a0b-1c2d3e4f5a6b");
        assert_eq!(of("ge")["usage"]["source"], "gemini-chat");
        assert_eq!(of("ge")["usage"]["fresh"], 4700 + 550);
        assert_eq!(of("qw")["nativeId"], "7c9e6679-7425-40de-944b-e07fc1f90ae7");
        assert_eq!(of("qw")["usage"]["fresh"], 4350);
        assert_eq!(of("cl")["nativeId"], "1793440803000_abc12");
        assert_eq!(of("cl")["usage"]["cacheRead"], 13824);
        assert!(of("gr").get("source").is_none() && of("gr").get("usage").is_none());
        assert_eq!(of("ag")["source"], "unsupported");
    }
}

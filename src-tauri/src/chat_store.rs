use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::chat_providers::{
    ChatAttachment, ChatApproval, ChatItem, ChatItemKind, ChatItemStatus, ChatPermissionMode, ChatThreadConfig,
    ChatThreadStatus, ChatThreadSummary, ChatUsage, TEXT_BYTES,
};

static WRITES: Mutex<()> = Mutex::new(());
pub const DRAFT_BYTES: usize = 16 * 1024;
pub const DEFAULT_TITLE: &str = "New chat";
pub const TITLE_CHARS: usize = 60;
const PAGE_BYTES: usize = 256 * 1024;

pub fn path() -> PathBuf {
    crate::core::user_data_path().join("chat-threads.sqlite")
}

fn open(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.busy_timeout(std::time::Duration::from_secs(3))
        .map_err(|e| e.to_string())?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA cache_size=-1024; PRAGMA mmap_size=0; PRAGMA temp_store=FILE;
      CREATE TABLE IF NOT EXISTS threads(
        id TEXT PRIMARY KEY, provider TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL,
        title_custom INTEGER NOT NULL DEFAULT 0, model TEXT, effort TEXT, mode TEXT NOT NULL,
        plan INTEGER NOT NULL DEFAULT 0, native_id TEXT, status TEXT NOT NULL DEFAULT 'idle',
        last_error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        usage_in INTEGER NOT NULL DEFAULT 0, usage_out INTEGER NOT NULL DEFAULT 0, usage_cost REAL,
        draft BLOB, draft_rev INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS thread_page ON threads(deleted, created_at DESC);
      CREATE TABLE IF NOT EXISTS items(
        seq INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, id TEXT NOT NULL, turn TEXT,
        kind TEXT NOT NULL, title TEXT, detail TEXT, status TEXT, text TEXT NOT NULL DEFAULT '',
        exit_code INTEGER, created_at INTEGER NOT NULL, streaming INTEGER NOT NULL DEFAULT 0,
        approval TEXT, UNIQUE(thread,id));
      CREATE INDEX IF NOT EXISTS item_thread_seq ON items(thread, seq);
      CREATE TABLE IF NOT EXISTS turns(
        id TEXT PRIMARY KEY, thread TEXT NOT NULL, request TEXT NOT NULL, status TEXT NOT NULL,
        started_at INTEGER NOT NULL, ended_at INTEGER, error TEXT, UNIQUE(thread,request));
      CREATE TABLE IF NOT EXISTS provider_epochs(thread TEXT PRIMARY KEY, namespace TEXT NOT NULL);",
    )
    .map_err(|e| e.to_string())?;
    let version: i64 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if version < 1 {
        conn.execute_batch("PRAGMA user_version=1")
            .map_err(|e| e.to_string())?;
    }
    let has_attachments = |c: &Connection| -> Result<bool, String> {
        let mut stmt = c.prepare("PRAGMA table_info(items)").map_err(|e| e.to_string())?;
        let names = stmt.query_map([], |r| r.get::<_, String>(1)).map_err(|e| e.to_string())?;
        let found = names.filter_map(Result::ok).any(|n| n == "attachments");
        Ok(found)
    };
    if !has_attachments(&conn)? {
        if let Err(e) = conn.execute("ALTER TABLE items ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]'", []) {
            if !has_attachments(&conn)? { return Err(e.to_string()); }
        }
    }
    let has_project = |c: &Connection| -> Result<bool, String> {
        let mut stmt = c.prepare("PRAGMA table_info(threads)").map_err(|e| e.to_string())?;
        let names = stmt.query_map([], |r| r.get::<_, String>(1)).map_err(|e| e.to_string())?;
        let found = names.filter_map(Result::ok).any(|n| n == "project");
        Ok(found)
    };
    if !has_project(&conn)? {
        if let Err(e) = conn.execute("ALTER TABLE threads ADD COLUMN project TEXT", []) {
            if !has_project(&conn)? { return Err(e.to_string()); }
        }
    }
    conn.execute_batch("CREATE INDEX IF NOT EXISTS thread_project_page ON threads(deleted, project, created_at DESC);")
        .map_err(|e| e.to_string())?;
    conn.execute_batch("CREATE TABLE IF NOT EXISTS chat_attachments(
        id TEXT PRIMARY KEY, thread TEXT NOT NULL, metadata TEXT NOT NULL, pending INTEGER NOT NULL DEFAULT 1);
        CREATE INDEX IF NOT EXISTS chat_attachment_thread ON chat_attachments(thread,pending);
        PRAGMA user_version=2;").map_err(|e| e.to_string())?;
    Ok(conn)
}

fn writer() -> Result<std::sync::MutexGuard<'static, ()>, String> {
    WRITES
        .lock()
        .map_err(|_| "Chat store writer unavailable".to_string())
}

pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 120 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

pub fn title_text(text: &str, max_chars: usize) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .filter(|c| !c.is_control())
        .take(max_chars)
        .collect()
}


const THREAD_COLS: &str = "t.id,t.provider,t.cwd,t.title,t.model,t.effort,t.mode,t.plan,t.native_id,t.status,t.last_error,
  t.created_at,t.updated_at,t.usage_in,t.usage_out,t.usage_cost,
  EXISTS(SELECT 1 FROM items i WHERE i.thread=t.id) AS has_content,
  (SELECT u.id FROM turns u WHERE u.thread=t.id AND u.status='running' ORDER BY u.started_at DESC LIMIT 1) AS active_turn,
  (SELECT count(*) FROM items i WHERE i.thread=t.id AND i.kind='approval' AND i.approval IS NOT NULL
     AND json_extract(i.approval,'$.decision') IS NULL) AS pending,
  t.project,
  NOT (t.title_custom<>0 OR length(coalesce(t.draft,x''))>0 OR EXISTS(SELECT 1 FROM items i WHERE i.thread=t.id)
    OR EXISTS(SELECT 1 FROM chat_attachments a WHERE a.thread=t.id)) AS blank";

fn thread_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<ChatThreadSummary> {
    let mode: String = r.get(6)?;
    let status: String = r.get(9)?;
    Ok(ChatThreadSummary {
        config: ChatThreadConfig {
            provider: r.get(1)?,
            cwd: r.get(2)?,
            model: r.get(4)?,
            effort: r.get(5)?,
            mode: ChatPermissionMode::parse(&mode).unwrap_or(ChatPermissionMode::Ask),
            plan: r.get::<_, i64>(7)? != 0,
        },
        id: r.get(0)?,
        title: r.get(3)?,
        status: ChatThreadStatus::parse(&status).unwrap_or(ChatThreadStatus::Idle),
        native_session_id: r.get(8)?,
        last_error: r.get(10)?,
        created_at: r.get(11)?,
        updated_at: r.get(12)?,
        usage: ChatUsage {
            input_tokens: r.get(13)?,
            output_tokens: r.get(14)?,
            cost_usd: r.get(15)?,
        },
        has_content: r.get::<_, i64>(16)? != 0,
        active_turn_id: r.get(17)?,
        pending_approvals: r.get(18)?,
        project_id: r.get(19)?,
        blank: r.get::<_, i64>(20)? != 0,
    })
}

const ITEM_COLS: &str = "seq,id,turn,kind,title,detail,status,text,exit_code,created_at,streaming,approval,attachments";

fn item_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<ChatItem> {
    let kind: String = r.get(3)?;
    let status: Option<String> = r.get(6)?;
    let approval: Option<String> = r.get(11)?;
    Ok(ChatItem {
        seq: r.get(0)?,
        id: r.get(1)?,
        turn_id: r.get(2)?,
        kind: ChatItemKind::parse(&kind).unwrap_or(ChatItemKind::Note),
        title: r.get(4)?,
        detail: r.get(5)?,
        status: status.as_deref().and_then(ChatItemStatus::parse),
        text: r.get(7)?,
        exit_code: r.get(8)?,
        created_at: r.get(9)?,
        streaming: r.get::<_, i64>(10)? != 0,
        approval: approval.and_then(|a| serde_json::from_str::<ChatApproval>(&a).ok()),
        attachments: serde_json::from_str(&r.get::<_, String>(12)?).unwrap_or_default(),
        received_images: Vec::new(),
    })
}

fn lookup(conn: &Connection, id: &str) -> Result<ChatThreadSummary, String> {
    conn.query_row(
        &format!("SELECT {THREAD_COLS} FROM threads t WHERE t.id=?1 AND t.deleted=0"),
        params![id],
        thread_row,
    )
    .optional()
    .map_err(|e| e.to_string())?
    .ok_or_else(|| "This chat is not in the list any more.".into())
}


pub fn valid_project(project: &str) -> bool {
    !project.is_empty() && project.len() <= 128 && project.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

#[cfg(test)]
pub fn create_at(
    path: &Path,
    id: &str,
    cfg: &ChatThreadConfig,
    title: Option<&str>,
    now: i64,
) -> Result<ChatThreadSummary, String> {
    create_in_project_at(path, id, cfg, title, now, None)
}

pub fn create_in_project_at(
    path: &Path,
    id: &str,
    cfg: &ChatThreadConfig,
    title: Option<&str>,
    now: i64,
    project: Option<&str>,
) -> Result<ChatThreadSummary, String> {
    if project.is_some_and(|p| !valid_project(p)) {
        return Err("Invalid project".into());
    }
    if !valid_id(id) {
        return Err("Invalid chat identity".into());
    }
    if cfg.cwd.len() > 4096 || cfg.cwd.chars().any(|c| c.is_control()) {
        return Err("A chat needs a folder".into());
    }
    if cfg.provider.is_empty() || cfg.provider.len() > 64 {
        return Err("Invalid chat provider".into());
    }
    if cfg.model.as_ref().is_some_and(|m| m.len() > 256) || cfg.effort.as_ref().is_some_and(|e| e.len() > 64) {
        return Err("Invalid model or effort".into());
    }
    let title = title.map(|t| title_text(t, 160)).filter(|t| !t.is_empty());
    let _guard = writer()?;
    let conn = open(path)?;
    conn.execute(
        "INSERT INTO threads(id,provider,cwd,title,title_custom,model,effort,mode,plan,created_at,updated_at,project)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?10,?11)",
        params![
            id,
            cfg.provider,
            cfg.cwd,
            title.as_deref().unwrap_or(DEFAULT_TITLE),
            i64::from(title.is_some()),
            cfg.model,
            cfg.effort,
            cfg.mode.as_str(),
            i64::from(cfg.plan),
            now,
            project
        ],
    )
    .map_err(|e| e.to_string())?;
    lookup(&conn, id)
}

pub fn summary_at(path: &Path, id: &str) -> Result<ChatThreadSummary, String> {
    if !valid_id(id) {
        return Err("Invalid chat identity".into());
    }
    lookup(&open(path)?, id)
}

#[cfg(test)]
pub fn list_at(path: &Path, cwd: Option<&str>, limit: usize, before: Option<&str>) -> Result<Value, String> {
    list_in_project_at(path, cwd, limit, before, None)
}

pub fn list_in_project_at(path: &Path, cwd: Option<&str>, limit: usize, before: Option<&str>, project: Option<&str>) -> Result<Value, String> {
    if project.is_some_and(|p| !valid_project(p)) {
        return Err("Invalid project".into());
    }
    if let Some(project) = project {
        let _guard = writer()?;
        open(path)?
            .execute("UPDATE threads SET project=?1 WHERE project IS NULL", params![project])
            .map_err(|e| e.to_string())?;
    }
    let before = match before.filter(|s| !s.is_empty()) {
        None => (i64::MAX, i64::MAX),
        Some(v) => v
            .split_once(':')
            .and_then(|(at, row)| Some((at.parse::<i64>().ok()?, row.parse::<i64>().ok()?)))
            .filter(|(at, row)| *at >= 0 && *row > 0)
            .ok_or("Invalid chat list cursor")?,
    };
    if cwd.is_some_and(|s| s.len() > 4096) {
        return Err("Invalid folder filter".into());
    }
    let limit = limit.clamp(1, 200);
    let conn = open(path)?;
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {THREAD_COLS},t.rowid FROM threads t WHERE t.deleted=0
               AND (t.created_at<?1 OR (t.created_at=?1 AND t.rowid<?2))
               AND (?3 IS NULL OR t.cwd=?3 COLLATE NOCASE)
               AND (?5 IS NULL OR t.project=?5)
             ORDER BY t.created_at DESC, t.rowid DESC LIMIT ?4"
        ))
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![before.0, before.1, cwd, (limit + 1) as i64, project], |r| {
            Ok((thread_row(r)?, r.get::<_, i64>(21)?))
        })
        .map_err(|e| e.to_string())?;
    let mut threads = Vec::new();
    let mut bytes = 0;
    let mut cursor = None;
    let mut more = false;
    for row in rows {
        let (summary, rowid) = row.map_err(|e| e.to_string())?;
        let n = summary.title.len() + summary.config.cwd.len() + 200;
        if threads.len() >= limit || (!threads.is_empty() && bytes + n > PAGE_BYTES) {
            more = true;
            break;
        }
        bytes += n;
        cursor = Some(format!("{}:{rowid}", summary.created_at));
        threads.push(summary);
    }
    Ok(json!({"threads": threads, "more": more, "nextBefore": cursor}))
}

pub fn get_at(path: &Path, id: &str, limit: usize, before: Option<i64>) -> Result<Value, String> {
    if !valid_id(id) {
        return Err("Invalid chat identity".into());
    }
    let conn = open(path)?;
    let summary = lookup(&conn, id)?;
    let limit = limit.clamp(1, 1000);
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {ITEM_COLS} FROM items WHERE thread=?1 AND seq<?2 ORDER BY seq DESC LIMIT ?3"
        ))
        .map_err(|e| e.to_string())?;
    let mut items: Vec<ChatItem> = stmt
        .query_map(params![id, before.unwrap_or(i64::MAX), (limit + 1) as i64], item_row)
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    let more = items.len() > limit;
    items.truncate(limit);
    items.reverse();
    let (sealed, revision): (Option<Vec<u8>>, i64) = conn
        .query_row("SELECT draft,draft_rev FROM threads WHERE id=?1", params![id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|e| e.to_string())?;
    let draft = sealed
        .filter(|bytes| !bytes.is_empty())
        .and_then(|bytes| crate::session_history::unprotect_draft(&bytes))
        .unwrap_or_default();
    let mut thread = serde_json::to_value(&summary).map_err(|e| e.to_string())?;
    thread["items"] = json!(items);
    thread["draftAttachments"] = json!(attachments_at(path, id, true)?);
    thread["moreItems"] = json!(more);
    thread["draft"] = json!(draft);
    thread["draftRevision"] = json!(revision);
    Ok(thread)
}

pub fn context_items_at(path: &Path, thread: &str) -> Result<Vec<ChatItem>, String> {
    let conn = open(path)?;
    lookup(&conn, thread)?;
    let filter = "thread=?1 AND (kind='user' OR (kind='assistant' AND streaming=0 AND (status IS NULL OR status='completed') AND (turn IS NULL OR EXISTS(SELECT 1 FROM turns t WHERE t.id=items.turn AND t.thread=items.thread AND t.status='completed'))))";
    let mut stmt = conn.prepare(&format!(
        "SELECT {ITEM_COLS} FROM items WHERE thread=?1 AND seq IN (
            SELECT seq FROM (SELECT seq FROM items WHERE {filter} ORDER BY seq LIMIT 2)
            UNION SELECT seq FROM (SELECT seq FROM items WHERE {filter} ORDER BY seq DESC LIMIT 32)
        ) ORDER BY seq"
    )).map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![thread], item_row).map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

pub fn generated_attachment_at(path: &Path, thread: &str, source: &str) -> Result<Option<ChatAttachment>, String> {
    let same = |known: &str| {
        let plain = |p: &str| p.trim_start_matches("file:///").replace('\\', "/");
        if cfg!(windows) { plain(known).eq_ignore_ascii_case(&plain(source)) } else { plain(known) == plain(source) }
    };
    let conn = open(path)?;
    lookup(&conn, thread)?;
    let mut stmt = conn.prepare("SELECT attachments FROM items WHERE thread=?1 AND kind='tool' AND attachments<>'[]' ORDER BY seq DESC LIMIT 200")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![thread], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    for row in rows {
        let attachments: Vec<ChatAttachment> = serde_json::from_str(&row.map_err(|e| e.to_string())?).unwrap_or_default();
        if let Some(found) = attachments.into_iter().find(|a| a.source_path.as_deref().is_some_and(&same)) { return Ok(Some(found)); }
    }
    Ok(None)
}

pub fn context_attachments_at(path: &Path, thread: &str) -> Result<Vec<ChatAttachment>, String> {
    let conn = open(path)?;
    lookup(&conn, thread)?;
    let mut stmt = conn.prepare(
        "SELECT a.metadata FROM chat_attachments a WHERE a.thread=?1 AND EXISTS (
            SELECT 1 FROM items i, json_each(i.attachments) f
            WHERE i.thread=a.thread AND json_extract(f.value,'$.id')=a.id
        ) ORDER BY a.rowid DESC LIMIT 24"
    ).map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![thread], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    rows.map(|r| serde_json::from_str(&r.map_err(|e| e.to_string())?).map_err(|e| e.to_string())).collect()
}

pub fn rename_at(path: &Path, id: &str, title: &str, now: i64) -> Result<ChatThreadSummary, String> {
    if !valid_id(id) {
        return Err("Invalid chat identity".into());
    }
    if title.len() > 4096 {
        return Err("Invalid title".into());
    }
    let title = title_text(title, 160);
    if title.is_empty() {
        return Err("A chat title cannot be empty".into());
    }
    let _guard = writer()?;
    let conn = open(path)?;
    lookup(&conn, id)?;
    conn.execute(
        "UPDATE threads SET title=?2,title_custom=1,updated_at=?3 WHERE id=?1",
        params![id, title, now],
    )
    .map_err(|e| e.to_string())?;
    lookup(&conn, id)
}

pub fn item_namespace_at(path: &Path, id: &str) -> Result<Option<String>, String> {
    let conn=open(path)?;
    lookup(&conn,id)?;
    conn.query_row("SELECT namespace FROM provider_epochs WHERE thread=?1",params![id],|r|r.get(0))
        .optional().map_err(|e|e.to_string())
}

pub fn configure_at(path: &Path, id: &str, patch: &Value, now: i64) -> Result<ChatThreadSummary, String> {
    if !valid_id(id) {
        return Err("Invalid chat identity".into());
    }
    let text_field = |key: &str, max: usize| -> Result<Option<Option<String>>, String> {
        match patch.get(key) {
            None => Ok(None),
            Some(Value::Null) => Ok(Some(None)),
            Some(Value::String(s)) if s.len() <= max => Ok(Some(Some(s.clone()))),
            Some(_) => Err(format!("Invalid {key}")),
        }
    };
    let model = text_field("model", 256)?;
    let effort = text_field("effort", 64)?;
    let mode = match patch.get("mode") {
        None => None,
        Some(v) => Some(
            v.as_str()
                .and_then(ChatPermissionMode::parse)
                .ok_or("Invalid permission mode")?,
        ),
    };
    let plan = match patch.get("plan") {
        None => None,
        Some(v) => Some(v.as_bool().ok_or("Invalid plan flag")?),
    };
    let provider = match patch.get("provider") {
        None => None,
        Some(v) => Some(
            v.as_str()
                .filter(|p| !p.is_empty() && p.len() <= 64 && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
                .ok_or("Invalid provider")?
                .to_string(),
        ),
    };
    let cwd = match patch.get("cwd") {
        None => None,
        Some(v) => Some(v.as_str().filter(|p| !p.is_empty() && p.len() <= 4096 && !p.chars().any(|c| c.is_control())).ok_or("Invalid working folder")?.to_string()),
    };
    let _guard = writer()?;
    let mut conn = open(path)?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let current=lookup(&tx, id)?;
    if matches!(current.status,ChatThreadStatus::Running|ChatThreadStatus::Waiting) || current.active_turn_id.is_some() || current.pending_approvals>0 {
        return Err("Settings change between turns. Stop the chat or wait for it to finish.".into());
    }
    if let Some(cwd) = cwd {
        let changed = tx.execute(
            "UPDATE threads SET cwd=?2 WHERE id=?1 AND deleted=0 AND native_id IS NULL AND status NOT IN ('running','waiting') AND NOT EXISTS(SELECT 1 FROM items i WHERE i.thread=?1)",
            params![id, cwd],
        ).map_err(|e| e.to_string())?;
        if changed == 0 { return Err("The working folder can only change on an unused draft.".into()); }
    }
    if let Some(provider) = provider.filter(|provider| provider != &current.config.provider) {
        tx.execute("UPDATE threads SET provider=?2,native_id=NULL,model=NULL,effort=NULL,plan=0,last_error=NULL WHERE id=?1",
            params![id,provider]).map_err(|e|e.to_string())?;
        tx.execute("INSERT INTO provider_epochs(thread,namespace) VALUES(?1,?2) ON CONFLICT(thread) DO UPDATE SET namespace=excluded.namespace",
            params![id,crate::core::new_uuid()]).map_err(|e|e.to_string())?;
    }
    if let Some(model) = model {
        tx.execute("UPDATE threads SET model=?2 WHERE id=?1", params![id, model])
            .map_err(|e| e.to_string())?;
    }
    if let Some(effort) = effort {
        tx.execute("UPDATE threads SET effort=?2 WHERE id=?1", params![id, effort])
            .map_err(|e| e.to_string())?;
    }
    if let Some(mode) = mode {
        tx.execute("UPDATE threads SET mode=?2 WHERE id=?1", params![id, mode.as_str()])
            .map_err(|e| e.to_string())?;
    }
    if let Some(plan) = plan {
        tx.execute("UPDATE threads SET plan=?2 WHERE id=?1", params![id, i64::from(plan)])
            .map_err(|e| e.to_string())?;
    }
    tx.execute("UPDATE threads SET updated_at=?2 WHERE id=?1 AND deleted=0", params![id, now])
        .map_err(|e| e.to_string())?;
    let summary = lookup(&tx, id)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(summary)
}

pub fn delete_at(path: &Path, id: &str, now: i64) -> Result<(), String> {
    if !valid_id(id) { return Err("Invalid chat identity".into()); }
    let _guard = writer()?;
    let mut conn = open(path)?;
    conn.pragma_update(None, "secure_delete", "ON").map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    lookup(&tx, id)?;
    tx.execute("DELETE FROM items WHERE thread=?1", params![id]).map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM turns WHERE thread=?1", params![id]).map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM provider_epochs WHERE thread=?1",params![id]).map_err(|e|e.to_string())?;
    tx.execute("DELETE FROM chat_attachments WHERE thread=?1", params![id]).map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE threads SET deleted=1,provider='',cwd='',title='',title_custom=0,model=NULL,
         effort=NULL,mode='ask',plan=0,native_id=NULL,status='idle',last_error=NULL,
         created_at=0,updated_at=?2,usage_in=0,usage_out=0,usage_cost=NULL,draft=NULL,draft_rev=0
         WHERE id=?1",
        params![id, now],
    ).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

pub fn set_draft_at(path: &Path, id: &str, sealed: &[u8], revision: i64) -> Result<i64, String> {
    if !valid_id(id) {
        return Err("Invalid chat identity".into());
    }
    if revision < 0 {
        return Err("A saved draft revision is required".into());
    }
    let _guard = writer()?;
    let mut conn = open(path)?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    lookup(&tx, id)?;
    let changed = tx
        .execute(
            "UPDATE threads SET draft=?2,draft_rev=draft_rev+1 WHERE id=?1 AND draft_rev=?3",
            params![id, sealed, revision],
        )
        .map_err(|e| e.to_string())?;
    if changed != 1 {
        return Err("Draft changed in another window. Your local text was kept; copy it or explicitly reload the saved draft before continuing.".into());
    }
    let revision: i64 = tx
        .query_row("SELECT draft_rev FROM threads WHERE id=?1", params![id], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(revision)
}

pub fn set_status_at(
    path: &Path,
    id: &str,
    status: ChatThreadStatus,
    last_error: Option<&str>,
    now: i64,
) -> Result<(), String> {
    let _guard = writer()?;
    let error: Option<String> = last_error.map(|e| e.chars().take(4096).collect());
    open(path)?
        .execute(
            "UPDATE threads SET status=?2,last_error=?3,updated_at=?4 WHERE id=?1 AND deleted=0",
            params![id, status.as_str(), error, now],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn resume_if_answered_at(path: &Path, id: &str, now: i64) -> Result<bool, String> {
    let _guard = writer()?;
    let changed = open(path)?
        .execute(
            "UPDATE threads SET status='running',updated_at=?2 WHERE id=?1 AND deleted=0 AND status='waiting'
               AND NOT EXISTS(SELECT 1 FROM items i WHERE i.thread=?1 AND i.kind='approval' AND i.approval IS NOT NULL
                 AND json_extract(i.approval,'$.decision') IS NULL)",
            params![id, now],
        )
        .map_err(|e| e.to_string())?;
    Ok(changed == 1)
}

pub fn set_native_id_at(path: &Path, id: &str, native: &str, now: i64) -> Result<(), String> {
    if native.is_empty() || native.len() > 256 {
        return Err("Invalid provider session identity".into());
    }
    let _guard = writer()?;
    open(path)?
        .execute(
            "UPDATE threads SET native_id=?2,updated_at=?3 WHERE id=?1 AND deleted=0",
            params![id, native, now],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn usage_at(path: &Path, id: &str) -> Result<ChatUsage, String> {
    open(path)?
        .query_row(
            "SELECT usage_in,usage_out,usage_cost FROM threads WHERE id=?1",
            params![id],
            |r| {
                Ok(ChatUsage {
                    input_tokens: r.get(0)?,
                    output_tokens: r.get(1)?,
                    cost_usd: r.get(2)?,
                })
            },
        )
        .map_err(|e| e.to_string())
}

pub fn set_usage_at(path: &Path, id: &str, usage: &ChatUsage, now: i64) -> Result<(), String> {
    let _guard = writer()?;
    open(path)?
        .execute(
            "UPDATE threads SET usage_in=?2,usage_out=?3,usage_cost=?4,updated_at=?5 WHERE id=?1 AND deleted=0",
            params![id, usage.input_tokens, usage.output_tokens, usage.cost_usd, now],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn title_from_first_message_at(path: &Path, id: &str, now: i64) -> Result<bool, String> {
    let _guard = writer()?;
    let conn = open(path)?;
    let first: Option<String> = conn
        .query_row(
            "SELECT text FROM items WHERE thread=?1 AND kind='user' ORDER BY seq LIMIT 1",
            params![id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some(first) = first else { return Ok(false) };
    let title = title_text(&first, TITLE_CHARS);
    if title.is_empty() {
        return Ok(false);
    }
    let changed = conn
        .execute(
            "UPDATE threads SET title=?2,updated_at=?3 WHERE id=?1 AND deleted=0 AND title_custom=0 AND title=?4",
            params![id, title, now, DEFAULT_TITLE],
        )
        .map_err(|e| e.to_string())?;
    Ok(changed == 1)
}

pub fn opening_exchange_at(path: &Path, id: &str) -> Result<Option<(String, String)>, String> {
    let conn = open(path)?;
    let first = |kind: &str| -> Result<Option<String>, String> {
        conn.query_row(
            "SELECT text FROM items WHERE thread=?1 AND kind=?2 AND trim(text)<>'' ORDER BY seq LIMIT 1",
            params![id, kind],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())
    };
    Ok(first("user")?.zip(first("assistant")?))
}

pub fn first_message_titled_at(path: &Path, limit: usize) -> Result<Vec<(String, String)>, String> {
    let conn = open(path)?;
    let mut stmt = conn
        .prepare(
            "SELECT t.id,t.title,(SELECT text FROM items WHERE thread=t.id AND kind='user' ORDER BY seq LIMIT 1)
               FROM threads t WHERE t.deleted=0 AND t.title_custom=0 AND t.title<>?1
              ORDER BY t.created_at DESC LIMIT ?2",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![DEFAULT_TITLE, limit.clamp(1, 200) as i64], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?))
        })
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for row in rows {
        let (id, title, first) = row.map_err(|e| e.to_string())?;
        if first.is_some_and(|first| title_text(&first, TITLE_CHARS) == title) {
            out.push((id, title));
        }
    }
    Ok(out)
}

pub fn set_generated_title_at(path: &Path, id: &str, from: &str, title: &str) -> Result<bool, String> {
    let title = title_text(title, TITLE_CHARS);
    if title.is_empty() || title == from {
        return Ok(false);
    }
    let _guard = writer()?;
    let conn = open(path)?;
    let changed = conn
        .execute(
            "UPDATE threads SET title=?2 WHERE id=?1 AND deleted=0 AND title_custom=0 AND title=?3",
            params![id, title, from],
        )
        .map_err(|e| e.to_string())?;
    Ok(changed == 1)
}

pub fn recover_at(path: &Path, now: i64) -> Result<usize, String> {
    let _guard = writer()?;
    let conn = open(path)?;
    let turns = conn
        .execute(
            "UPDATE turns SET status='interrupted',ended_at=?1,error='SpaleStudio was closed while this turn ran.' WHERE status='running'",
            params![now],
        )
        .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE threads SET status='idle',updated_at=?1 WHERE status IN ('running','waiting')",
        params![now],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE items SET streaming=0 WHERE streaming=1",
        [],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "DELETE FROM items WHERE kind='note' AND text IN ('Requesting…','Streaming…','Working…','Thinking…','Waiting…','Queued…','Running…')",
        [],
    )
    .map_err(|e| e.to_string())?;
    Ok(turns)
}


fn bounded_text(text: &str) -> String {
    if text.len() <= TEXT_BYTES {
        return text.to_string();
    }
    let mut end = TEXT_BYTES;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_string()
}

pub fn upsert_item_at(path: &Path, thread: &str, item: &ChatItem, now: i64) -> Result<ChatItem, String> {
    if item.id.is_empty() || item.id.len() > 200 {
        return Err("Invalid item identity".into());
    }
    let approval = match &item.approval {
        Some(a) => Some(serde_json::to_string(a).map_err(|e| e.to_string())?),
        None => None,
    };
    let created = if item.created_at > 0 { item.created_at } else { now };
    let _guard = writer()?;
    let conn = open(path)?;
    lookup(&conn, thread)?;
    conn.execute(
        "INSERT INTO items(thread,id,turn,kind,title,detail,status,text,exit_code,created_at,streaming,approval,attachments)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
         ON CONFLICT(thread,id) DO UPDATE SET turn=COALESCE(excluded.turn,items.turn), kind=excluded.kind,
           title=excluded.title, detail=excluded.detail, status=excluded.status, text=excluded.text,
           exit_code=excluded.exit_code, streaming=excluded.streaming, approval=excluded.approval, attachments=excluded.attachments",
        params![
            thread,
            item.id,
            item.turn_id,
            item.kind.as_str(),
            item.title,
            item.detail,
            item.status.map(|s| s.as_str()),
            bounded_text(&item.text),
            item.exit_code,
            created,
            i64::from(item.streaming),
            approval,
            serde_json::to_string(&item.attachments).map_err(|e| e.to_string())?
        ],
    )
    .map_err(|e| e.to_string())?;
    conn.execute("UPDATE threads SET updated_at=?2 WHERE id=?1 AND deleted=0", params![thread, now])
        .map_err(|e| e.to_string())?;
    conn.query_row(
        &format!("SELECT {ITEM_COLS} FROM items WHERE thread=?1 AND id=?2"),
        params![thread, item.id],
        item_row,
    )
    .map_err(|e| e.to_string())
}

pub fn item_at(path: &Path, thread: &str, id: &str) -> Result<Option<ChatItem>, String> {
    open(path)?
        .query_row(
            &format!("SELECT {ITEM_COLS} FROM items WHERE thread=?1 AND id=?2"),
            params![thread, id],
            item_row,
        )
        .optional()
        .map_err(|e| e.to_string())
}

pub fn set_item_text_at(path: &Path, thread: &str, id: &str, text: &str, streaming: bool, now: i64) -> Result<(), String> {
    let _guard = writer()?;
    let conn = open(path)?;
    conn.execute(
        "UPDATE items SET text=?3,streaming=?4 WHERE thread=?1 AND id=?2",
        params![thread, id, bounded_text(text), i64::from(streaming)],
    )
    .map_err(|e| e.to_string())?;
    conn.execute("UPDATE threads SET updated_at=?2 WHERE id=?1 AND deleted=0", params![thread, now])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn finish_streaming_at(path: &Path, thread: &str, turn: &str) -> Result<Vec<String>, String> {
    let _guard = writer()?;
    let conn = open(path)?;
    let mut stmt = conn
        .prepare("SELECT id FROM items WHERE thread=?1 AND turn=?2 AND streaming=1")
        .map_err(|e| e.to_string())?;
    let ids: Vec<String> = stmt
        .query_map(params![thread, turn], |r| r.get(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    drop(stmt);
    conn.execute(
        "UPDATE items SET streaming=0 WHERE thread=?1 AND turn=?2 AND streaming=1",
        params![thread, turn],
    )
    .map_err(|e| e.to_string())?;
    Ok(ids)
}

pub fn set_item_decision_at(
    path: &Path,
    thread: &str,
    request_id: &str,
    decision: &str,
) -> Result<Option<ChatItem>, String> {
    let _guard = writer()?;
    let conn = open(path)?;
    let found: Option<(String, String)> = conn
        .query_row(
            "SELECT id,approval FROM items WHERE thread=?1 AND kind='approval' AND approval IS NOT NULL
               AND json_extract(approval,'$.requestId')=?2 ORDER BY seq DESC LIMIT 1",
            params![thread, request_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((id, approval)) = found else { return Ok(None) };
    let mut approval: ChatApproval = serde_json::from_str(&approval).map_err(|e| e.to_string())?;
    approval.decision = Some(decision.to_string());
    conn.execute(
        "UPDATE items SET approval=?3 WHERE thread=?1 AND id=?2",
        params![thread, id, serde_json::to_string(&approval).map_err(|e| e.to_string())?],
    )
    .map_err(|e| e.to_string())?;
    conn.query_row(
        &format!("SELECT {ITEM_COLS} FROM items WHERE thread=?1 AND id=?2"),
        params![thread, id],
        item_row,
    )
    .optional()
    .map_err(|e| e.to_string())
}

pub fn expire_approvals_at(path: &Path, thread: &str, turn: &str, decision: &str) -> Result<Vec<ChatItem>, String> {
    let _guard = writer()?;
    let conn = open(path)?;
    let mut stmt = conn
        .prepare(
            "SELECT id,approval FROM items WHERE thread=?1 AND turn=?2 AND kind='approval' AND approval IS NOT NULL
               AND json_extract(approval,'$.decision') IS NULL",
        )
        .map_err(|e| e.to_string())?;
    let pending: Vec<(String, String)> = stmt
        .query_map(params![thread, turn], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    drop(stmt);
    let mut out = Vec::new();
    for (id, approval) in pending {
        let mut approval: ChatApproval = serde_json::from_str(&approval).map_err(|e| e.to_string())?;
        approval.decision = Some(decision.to_string());
        conn.execute(
            "UPDATE items SET approval=?3 WHERE thread=?1 AND id=?2",
            params![thread, id, serde_json::to_string(&approval).map_err(|e| e.to_string())?],
        )
        .map_err(|e| e.to_string())?;
        if let Some(item) = conn
            .query_row(&format!("SELECT {ITEM_COLS} FROM items WHERE thread=?1 AND id=?2"), params![thread, id], item_row)
            .optional()
            .map_err(|e| e.to_string())?
        {
            out.push(item);
        }
    }
    Ok(out)
}


pub enum TurnBegin {
    Started,
    Duplicate(String),
}

pub fn begin_turn_at(path: &Path, thread: &str, turn: &str, request: &str, now: i64) -> Result<TurnBegin, String> {
    if !valid_id(turn) || request.is_empty() || request.len() > 128 {
        return Err("Invalid turn identity".into());
    }
    let _guard = writer()?;
    let mut conn = open(path)?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
    lookup(&tx, thread)?;
    let existing: Option<String> = tx
        .query_row(
            "SELECT id FROM turns WHERE thread=?1 AND request=?2",
            params![thread, request],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(id) = existing {
        return Ok(TurnBegin::Duplicate(id));
    }
    tx.execute(
        "INSERT INTO turns(id,thread,request,status,started_at) VALUES(?1,?2,?3,'running',?4)",
        params![turn, thread, request, now],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(TurnBegin::Started)
}

pub fn end_turn_at(path: &Path, turn: &str, status: &str, error: Option<&str>, now: i64) -> Result<(), String> {
    let _guard = writer()?;
    let error: Option<String> = error.map(|e| e.chars().take(4096).collect());
    open(path)?
        .execute(
            "UPDATE turns SET status=?2,ended_at=?3,error=?4 WHERE id=?1",
            params![turn, status, now, error],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
pub fn turn_status_at(path: &Path, turn: &str) -> Result<Option<String>, String> {
    open(path)?
        .query_row("SELECT status FROM turns WHERE id=?1", params![turn], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat_providers::{ChatApprovalKind, ChatApprovalOption};

    fn scratch() -> (PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!("spale-chat-store-{}", crate::core::new_uuid()));
        (root.join("chat-threads.sqlite"), root)
    }
    fn cleanup(root: &Path) {
        let root = root.canonicalize().unwrap();
        let temp = std::env::temp_dir().canonicalize().unwrap();
        assert!(root.starts_with(temp) && root.file_name().unwrap().to_string_lossy().starts_with("spale-chat-store-"));
        std::fs::remove_dir_all(root).unwrap();
    }
    fn cfg(provider: &str, cwd: &str) -> ChatThreadConfig {
        ChatThreadConfig {
            provider: provider.into(),
            cwd: cwd.into(),
            model: None,
            effort: None,
            mode: ChatPermissionMode::Ask,
            plan: false,
        }
    }

    #[test]
    fn chats_belong_to_their_project_and_older_chats_go_to_the_first_project_that_lists_them() {
        let (path,root)=scratch();
        let ids=|v: Value| v["threads"].as_array().unwrap().iter().map(|t| t["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        create_at(&path,"legacy",&cfg("claude","D:/p"),None,1).unwrap();
        create_in_project_at(&path,"in-a",&cfg("claude","D:/p"),None,2,Some("proj_1_a")).unwrap();
        create_in_project_at(&path,"in-b",&cfg("codex",""),None,3,Some("proj_2_b")).unwrap();
        assert_eq!(ids(list_in_project_at(&path,None,40,None,Some("proj_1_a")).unwrap()),["in-a","legacy"]);
        assert_eq!(ids(list_in_project_at(&path,None,40,None,Some("proj_2_b")).unwrap()),["in-b"],"the adopted chat stays with the first project");
        assert_eq!(summary_at(&path,"legacy").unwrap().project_id.as_deref(),Some("proj_1_a"));
        assert_eq!(ids(list_at(&path,None,40,None).unwrap()).len(),3,"no project still lists every chat");
        assert!(list_in_project_at(&path,None,40,None,Some("x' OR 1=1")).is_err());
        assert!(create_in_project_at(&path,"bad",&cfg("claude","D:/p"),None,4,Some("../p")).is_err());
        cleanup(&root);
    }

    #[test]
    fn provider_switch_preserves_history_and_clears_only_incompatible_session_settings() {
        let (path,root)=scratch();
        create_at(&path,"t",&cfg("claude","D:/p"),None,1000).unwrap();
        configure_at(&path,"t",&json!({"model":"claude-model","effort":"high","plan":true,"mode":"readOnly"}),1001).unwrap();
        set_native_id_at(&path,"t","claude-native",1002).unwrap();
        upsert_item_at(&path,"t",&ChatItem::new("u1",ChatItemKind::User,"keep history"),1003).unwrap();
        let same=configure_at(&path,"t",&json!({"provider":"claude"}),1004).unwrap();
        assert_eq!(same.native_session_id.as_deref(),Some("claude-native"));
        assert!(item_namespace_at(&path,"t").unwrap().is_none());
        let switched=configure_at(&path,"t",&json!({"provider":"codex"}),1005).unwrap();
        assert_eq!(switched.config.provider,"codex");
        assert!(switched.native_session_id.is_none() && switched.config.model.is_none() && switched.config.effort.is_none());
        assert!(!switched.config.plan);
        assert_eq!(switched.config.mode,ChatPermissionMode::ReadOnly,"switching never silently upgrades permissions");
        assert_eq!(item_at(&path,"t","u1").unwrap().unwrap().text,"keep history");
        let epoch=item_namespace_at(&path,"t").unwrap().unwrap();
        set_native_id_at(&path,"t","codex-native",1006).unwrap();
        let back=configure_at(&path,"t",&json!({"provider":"claude","model":"new-model"}),1007).unwrap();
        assert!(back.native_session_id.is_none());
        assert_eq!(back.config.model.as_deref(),Some("new-model"));
        assert_ne!(item_namespace_at(&path,"t").unwrap().unwrap(),epoch);
        assert!(configure_at(&path,"t",&json!({"provider":"bad provider"}),1008).is_err());
        begin_turn_at(&path,"t","turn","request",1009).unwrap();
        assert!(configure_at(&path,"t",&json!({"provider":"codex"}),1010).is_err(),"active DB turn is busy even before thread status changes");
        assert_eq!(summary_at(&path,"t").unwrap().config.provider,"claude");
        cleanup(&root);
    }

    #[test]
    fn threads_are_created_listed_paged_renamed_configured_and_hidden() {
        let (path, root) = scratch();
        for n in 0..45 {
            let cwd = if n % 3 == 0 { "D:/other" } else { "D:/p" };
            create_at(&path, &format!("thread-{n}"), &cfg("claude", cwd), None, 1000 + n).unwrap();
        }
        let first = list_at(&path, None, 40, None).unwrap();
        assert_eq!(first["threads"].as_array().unwrap().len(), 40);
        assert_eq!(first["threads"][0]["id"], "thread-44", "newest first");
        assert_eq!(first["threads"][0]["title"], DEFAULT_TITLE);
        assert_eq!(first["threads"][0]["hasContent"], false);
        assert_eq!(first["more"], true);
        let second = list_at(&path, None, 40, first["nextBefore"].as_str()).unwrap();
        assert_eq!(second["threads"].as_array().unwrap().len(), 5);
        assert_eq!(second["more"], false);
        assert_eq!(second["threads"][4]["id"], "thread-0");
        assert_eq!(list_at(&path, Some("d:/other"), 100, None).unwrap()["threads"].as_array().unwrap().len(), 15);
        assert!(list_at(&path, None, 10, Some("0 OR 1=1")).is_err());

        let renamed = rename_at(&path, "thread-1", "  My   work\u{1b} ", 2000).unwrap();
        assert_eq!(renamed.title, "My work");
        assert!(rename_at(&path, "thread-1", "   ", 2000).is_err());
        assert!(title_from_first_message_at(&path, "thread-1", 2001).unwrap() == false, "no message yet");

        let configured = configure_at(
            &path,
            "thread-1",
            &json!({"model":"opus","effort":"high","mode":"fullAccess","plan":true}),
            2002,
        )
        .unwrap();
        assert_eq!(configured.config.model.as_deref(), Some("opus"));
        assert_eq!(configured.config.effort.as_deref(), Some("high"));
        assert_eq!(configured.config.mode, ChatPermissionMode::FullAccess);
        assert!(configured.config.plan);
        let cleared = configure_at(&path, "thread-1", &json!({"model":null}), 2003).unwrap();
        assert_eq!(cleared.config.model, None);
        assert_eq!(cleared.config.effort.as_deref(), Some("high"), "an absent key changes nothing");
        assert!(configure_at(&path, "thread-1", &json!({"mode":"yolo"}), 2004).is_err());

        delete_at(&path, "thread-1", 3000).unwrap();
        assert!(summary_at(&path, "thread-1").is_err());
        assert!(get_at(&path, "thread-1", 10, None).is_err());
        assert!(rename_at(&path, "thread-1", "x", 3001).is_err());
        assert_eq!(list_at(&path, None, 200, None).unwrap()["threads"].as_array().unwrap().len(), 44);
        let conn = open(&path).unwrap();
        let kept: i64 = conn.query_row("SELECT count(*) FROM threads WHERE deleted=1", [], |r| r.get(0)).unwrap();
        assert_eq!(kept, 1, "only an empty identity tombstone remains");
        drop(conn);
        assert!(create_at(&path, "../x", &cfg("claude", "D:/p"), None, 1).is_err());
        let draft = create_at(&path, "no-folder", &cfg("claude", ""), None, 1).unwrap();
        assert!(draft.config.cwd.is_empty());
        assert!(!draft.has_content);
        assert!(draft.native_session_id.is_none());
        assert!(create_at(&path, "invalid-folder", &cfg("claude", "D:/bad\nfolder"), None, 1).is_err());
        cleanup(&root);
    }

    #[test]
    fn items_append_replace_by_id_coalesce_text_and_page_backwards() {
        let (path, root) = scratch();
        create_at(&path, "t", &cfg("codex", "D:/p"), None, 1).unwrap();
        let mut user = ChatItem::new("u1", ChatItemKind::User, "hello there");
        user.turn_id = Some("turn-1".into());
        let stored = upsert_item_at(&path, "t", &user, 10).unwrap();
        assert_eq!(stored.seq, 1);
        assert_eq!(stored.created_at, 10, "createdAt 0 becomes now");
        let mut streaming = ChatItem::new("a1", ChatItemKind::Assistant, "");
        streaming.streaming = true;
        streaming.turn_id = Some("turn-1".into());
        streaming.created_at = 11;
        let stored = upsert_item_at(&path, "t", &streaming, 12).unwrap();
        assert_eq!(stored.seq, 2);
        assert_eq!(stored.created_at, 11);
        set_item_text_at(&path, "t", "a1", "Hel", true, 13).unwrap();
        set_item_text_at(&path, "t", "a1", "Hello", true, 14).unwrap();
        assert_eq!(item_at(&path, "t", "a1").unwrap().unwrap().text, "Hello");
        let mut final_text = streaming.clone();
        final_text.text = "Hello, world.".into();
        final_text.streaming = false;
        final_text.status = Some(ChatItemStatus::Completed);
        let replaced = upsert_item_at(&path, "t", &final_text, 15).unwrap();
        assert_eq!(replaced.seq, 2, "a replaced item keeps its seq");
        assert_eq!(replaced.text, "Hello, world.");
        assert!(!replaced.streaming);
        assert_eq!(replaced.status, Some(ChatItemStatus::Completed));

        for n in 0..10 {
            let mut tool = ChatItem::new(format!("tool-{n}"), ChatItemKind::Tool, "out");
            tool.title = Some("Read".into());
            tool.streaming = n == 9;
            tool.turn_id = Some("turn-1".into());
            upsert_item_at(&path, "t", &tool, 20 + n).unwrap();
        }
        assert_eq!(finish_streaming_at(&path, "t", "turn-1").unwrap(), vec!["tool-9".to_string()]);
        assert!(!item_at(&path, "t", "tool-9").unwrap().unwrap().streaming);

        let page = get_at(&path, "t", 5, None).unwrap();
        let items = page["items"].as_array().unwrap();
        assert_eq!(items.len(), 5);
        assert_eq!(items[0]["id"], "tool-5");
        assert_eq!(items[4]["id"], "tool-9");
        assert_eq!(page["moreItems"], true);
        assert_eq!(page["hasContent"], true);
        assert_eq!(page["title"], DEFAULT_TITLE);
        let earlier = get_at(&path, "t", 100, items[0]["seq"].as_i64()).unwrap();
        let items = earlier["items"].as_array().unwrap();
        assert_eq!(items.len(), 7);
        assert_eq!(items[0]["id"], "u1");
        assert_eq!(items[0]["kind"], "user");
        assert_eq!(items[1]["id"], "a1");
        assert_eq!(earlier["moreItems"], false);

        assert!(title_from_first_message_at(&path, "t", 50).unwrap());
        assert_eq!(summary_at(&path, "t").unwrap().title, "hello there");
        assert_eq!(first_message_titled_at(&path, 10).unwrap(), vec![("t".to_string(), "hello there".to_string())]);
        let (first, reply) = opening_exchange_at(&path, "t").unwrap().unwrap();
        assert_eq!(first, "hello there");
        assert!(!reply.is_empty(), "the first reply is part of what a title is written from");
        assert!(!set_generated_title_at(&path, "t", "something else", "Greeting").unwrap());
        let active = summary_at(&path, "t").unwrap().updated_at;
        assert!(set_generated_title_at(&path, "t", "hello there", "Greeting").unwrap());
        assert_eq!(summary_at(&path, "t").unwrap().title, "Greeting");
        assert_eq!(summary_at(&path, "t").unwrap().updated_at, active, "naming is not activity; the list order stays");
        assert!(first_message_titled_at(&path, 10).unwrap().is_empty(), "a named chat is not named again");
        assert!(!title_from_first_message_at(&path, "t", 50).unwrap(), "a written title stays");
        assert_eq!(summary_at(&path, "t").unwrap().title, "Greeting");
        rename_at(&path, "t", "Custom", 51).unwrap();
        assert!(!title_from_first_message_at(&path, "t", 52).unwrap(), "a custom title stays");
        assert!(!set_generated_title_at(&path, "t", "Custom", "Other").unwrap(), "a renamed chat keeps its name");

        let huge = "x".repeat(TEXT_BYTES + 5000);
        let big = ChatItem::new("big", ChatItemKind::Assistant, huge.clone());
        assert_eq!(upsert_item_at(&path, "t", &big, 60).unwrap().text.len(), TEXT_BYTES);
        set_item_text_at(&path, "t", "big", &huge, false, 61).unwrap();
        assert_eq!(item_at(&path, "t", "big").unwrap().unwrap().text.len(), TEXT_BYTES);
        cleanup(&root);
    }

    #[test]
    fn approvals_are_counted_answered_and_expired_by_request_id() {
        let (path, root) = scratch();
        create_at(&path, "t", &cfg("claude", "D:/p"), None, 1).unwrap();
        let mut card = ChatItem::new("ap1", ChatItemKind::Approval, "");
        card.turn_id = Some("turn-1".into());
        card.approval = Some(ChatApproval {
            request_id: "req-9".into(),
            kind: ChatApprovalKind::Command,
            summary: "Run `npm test`".into(),
            detail: Some("npm test".into()),
            options: vec![ChatApprovalOption { id: "allow".into(), label: "Allow once".into(), detail: None, destructive: None }],
            decision: None,
        });
        upsert_item_at(&path, "t", &card, 10).unwrap();
        let mut second = card.clone();
        second.id = "ap2".into();
        second.approval.as_mut().unwrap().request_id = "req-10".into();
        upsert_item_at(&path, "t", &second, 11).unwrap();
        assert_eq!(summary_at(&path, "t").unwrap().pending_approvals, 2);

        let answered = set_item_decision_at(&path, "t", "req-9", "allow").unwrap().unwrap();
        assert_eq!(answered.id, "ap1");
        assert_eq!(answered.approval.unwrap().decision.as_deref(), Some("allow"));
        assert_eq!(summary_at(&path, "t").unwrap().pending_approvals, 1);
        assert!(set_item_decision_at(&path, "t", "req-none", "allow").unwrap().is_none());

        set_status_at(&path, "t", ChatThreadStatus::Waiting, None, 12).unwrap();
        assert!(!resume_if_answered_at(&path, "t", 13).unwrap(), "one card still waits");
        assert_eq!(summary_at(&path, "t").unwrap().status, ChatThreadStatus::Waiting);

        let expired = expire_approvals_at(&path, "t", "turn-1", "unanswered").unwrap();
        assert_eq!(expired.len(), 1);
        assert_eq!(expired[0].id, "ap2");
        assert_eq!(summary_at(&path, "t").unwrap().pending_approvals, 0);
        assert!(resume_if_answered_at(&path, "t", 14).unwrap());
        assert_eq!(summary_at(&path, "t").unwrap().status, ChatThreadStatus::Running);
        set_status_at(&path, "t", ChatThreadStatus::Idle, None, 15).unwrap();
        assert!(!resume_if_answered_at(&path, "t", 16).unwrap(), "a finished thread stays finished");
        assert_eq!(summary_at(&path, "t").unwrap().status, ChatThreadStatus::Idle);
        cleanup(&root);
    }

    #[test]
    fn turns_dedupe_by_request_and_recovery_ends_what_a_dead_run_left() {
        let (path, root) = scratch();
        create_at(&path, "t", &cfg("claude", "D:/p"), None, 1).unwrap();
        assert!(matches!(begin_turn_at(&path, "t", "turn-a", "req-1", 10).unwrap(), TurnBegin::Started));
        match begin_turn_at(&path, "t", "turn-b", "req-1", 11).unwrap() {
            TurnBegin::Duplicate(id) => assert_eq!(id, "turn-a"),
            TurnBegin::Started => panic!("a repeated requestId started a second turn"),
        }
        assert_eq!(turn_status_at(&path, "turn-b").unwrap(), None);
        set_status_at(&path, "t", ChatThreadStatus::Running, None, 12).unwrap();
        let s = summary_at(&path, "t").unwrap();
        assert_eq!(s.status, ChatThreadStatus::Running);
        assert_eq!(s.active_turn_id.as_deref(), Some("turn-a"));
        end_turn_at(&path, "turn-a", "completed", None, 13).unwrap();
        assert_eq!(turn_status_at(&path, "turn-a").unwrap().as_deref(), Some("completed"));
        assert_eq!(summary_at(&path, "t").unwrap().active_turn_id, None);

        assert!(matches!(begin_turn_at(&path, "t", "turn-c", "req-2", 20).unwrap(), TurnBegin::Started));
        set_status_at(&path, "t", ChatThreadStatus::Waiting, None, 21).unwrap();
        let mut streaming = ChatItem::new("s", ChatItemKind::Assistant, "half");
        streaming.streaming = true;
        upsert_item_at(&path, "t", &streaming, 22).unwrap();
        assert_eq!(recover_at(&path, 30).unwrap(), 1);
        let s = summary_at(&path, "t").unwrap();
        assert_eq!(s.status, ChatThreadStatus::Idle);
        assert_eq!(s.active_turn_id, None);
        assert_eq!(turn_status_at(&path, "turn-c").unwrap().as_deref(), Some("interrupted"));
        assert!(!item_at(&path, "t", "s").unwrap().unwrap().streaming);

        upsert_item_at(&path, "t", &ChatItem::new("n1", ChatItemKind::Note, "Requesting…"), 33).unwrap();
        upsert_item_at(&path, "t", &ChatItem::new("n2", ChatItemKind::Note, "Compacting…"), 34).unwrap();
        upsert_item_at(&path, "t", &ChatItem::new("n3", ChatItemKind::Assistant, "Requesting…"), 35).unwrap();
        recover_at(&path, 36).unwrap();
        assert!(item_at(&path, "t", "n1").unwrap().is_none(), "the stored progress note is gone");
        assert!(item_at(&path, "t", "n2").unwrap().is_some(), "a real note stays");
        assert!(item_at(&path, "t", "n3").unwrap().is_some(), "only notes are swept");

        set_native_id_at(&path, "t", "sess-123", 31).unwrap();
        set_usage_at(&path, "t", &ChatUsage { input_tokens: 10, output_tokens: 5, cost_usd: Some(0.01) }, 32).unwrap();
        let s = summary_at(&path, "t").unwrap();
        assert_eq!(s.native_session_id.as_deref(), Some("sess-123"));
        assert_eq!(usage_at(&path, "t").unwrap(), s.usage);
        assert_eq!(s.usage.output_tokens, 5);
        cleanup(&root);
    }

    #[test]
    fn a_chat_is_blank_until_something_of_the_persons_is_in_it() {
        let (path, root) = scratch();
        let blank = |id: &str| {
            let listed = list_at(&path, None, 50, None).unwrap();
            let row = listed["threads"].as_array().unwrap().iter().find(|t| t["id"] == id).unwrap().clone();
            assert_eq!(row["blank"], summary_at(&path, id).unwrap().blank);
            row["blank"].as_bool().unwrap()
        };
        for id in ["text", "said", "named"] { create_at(&path, id, &cfg("claude", "D:/p"), None, 1).unwrap(); assert!(blank(id)); }
        create_at(&path, "titled", &cfg("claude", "D:/p"), Some("Mine"), 1).unwrap();
        assert!(!blank("titled"));
        set_draft_at(&path, "text", b"sealed", 0).unwrap();
        assert!(!blank("text"));
        set_draft_at(&path, "text", b"", 1).unwrap();
        assert!(blank("text"), "a draft taken out again leaves nothing");
        upsert_item_at(&path, "said", &ChatItem::new("i", ChatItemKind::User, "hi"), 2).unwrap();
        assert!(!blank("said"));
        rename_at(&path, "named", "Plans", 3).unwrap();
        assert!(!blank("named"));
        cleanup(&root);
    }

    #[test]
    fn drafts_are_cas_guarded() {
        let (path, root) = scratch();
        create_at(&path, "t", &cfg("claude", "D:/p"), None, 1).unwrap();
        assert_eq!(set_draft_at(&path, "t", b"sealed-a", 0).unwrap(), 1);
        assert!(set_draft_at(&path, "t", b"stale", 0).unwrap_err().contains("Draft changed in another window"));
        assert_eq!(set_draft_at(&path, "t", b"sealed-b", 1).unwrap(), 2);
        let conn = open(&path).unwrap();
        let saved: Vec<u8> = conn.query_row("SELECT draft FROM threads WHERE id='t'", [], |r| r.get(0)).unwrap();
        assert_eq!(saved, b"sealed-b");
        drop(conn);
        let got = get_at(&path, "t", 10, None).unwrap();
        assert_eq!(got["draft"], "");
        assert_eq!(got["draftRevision"], 2);
        cleanup(&root);
    }

    #[cfg(windows)]
    #[test]
    fn drafts_round_trip_through_dpapi() {
        let (path, root) = scratch();
        create_at(&path, "t", &cfg("claude", "D:/p"), None, 1).unwrap();
        let sealed = crate::session_history::protect_draft("private\ntext \u{043f}").unwrap();
        assert_ne!(sealed, b"private\ntext");
        set_draft_at(&path, "t", &sealed, 0).unwrap();
        let got = get_at(&path, "t", 10, None).unwrap();
        assert_eq!(got["draft"], "private\ntext \u{043f}");
        assert_eq!(got["draftRevision"], 1);
        cleanup(&root);
    }
    #[test]
    fn delete_purges_payloads_and_rejects_late_writers() {
        let (path, root) = scratch();
        create_at(&path, "purge", &cfg("claude", "D:/fixture"), None, 1).unwrap();
        create_at(&path, "keep", &cfg("claude", "D:/other"), None, 1).unwrap();
        begin_turn_at(&path, "purge", "turn-purge", "request", 2).unwrap();
        let item = ChatItem::new("item-purge", ChatItemKind::User, "private body");
        upsert_item_at(&path, "purge", &item, 2).unwrap();
        upsert_item_at(&path, "keep", &item, 2).unwrap();
        set_draft_at(&path, "purge", b"opaque encrypted draft", 0).unwrap();
        set_native_id_at(&path, "purge", "native-private", 2).unwrap();
        add_attachment_at(&path, "purge", &ChatAttachment {
            id: "attachment-purge".into(), name: "private.txt".into(), path: "D:/fixture/copy".into(),
            mime_type: "text/plain".into(), size: 3, source_path: Some("D:/original.txt".into()),
        }, true).unwrap();
        delete_at(&path, "purge", 3).unwrap();
        assert!(upsert_item_at(&path, "purge", &item, 4).is_err());
        assert!(begin_turn_at(&path, "purge", "late-turn", "late", 4).is_err());
        assert!(set_draft_at(&path, "purge", b"late", 0).is_err());
        set_native_id_at(&path, "purge", "late-native", 4).unwrap();
        set_status_at(&path, "purge", ChatThreadStatus::Error, Some("late-error"), 4).unwrap();
        let conn = open(&path).unwrap();
        for table in ["items", "turns", "chat_attachments"] {
            let count: i64 = conn.query_row(&format!("SELECT count(*) FROM {table} WHERE thread='purge'"), [], |r| r.get(0)).unwrap();
            assert_eq!(count, 0);
        }
        let empty: bool = conn.query_row("SELECT deleted=1 AND provider='' AND cwd='' AND title='' AND native_id IS NULL AND draft IS NULL AND last_error IS NULL FROM threads WHERE id='purge'", [], |r| r.get(0)).unwrap();
        assert!(empty);
        assert!(item_at(&path, "keep", "item-purge").unwrap().is_some());
        drop(conn);
        cleanup(&root);
    }

}


pub fn attachments_at(path: &Path, thread: &str, pending: bool) -> Result<Vec<ChatAttachment>, String> {
    let conn = open(path)?;
    let mut stmt = conn.prepare("SELECT metadata FROM chat_attachments WHERE thread=?1 AND (?2=0 OR pending=1) ORDER BY rowid").map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![thread, i64::from(pending)], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    rows.map(|r| serde_json::from_str(&r.map_err(|e| e.to_string())?).map_err(|e| e.to_string())).collect()
}

pub fn attachment_at(path: &Path, thread: &str, id: &str) -> Result<ChatAttachment, String> {
    let data: String = open(path)?.query_row("SELECT metadata FROM chat_attachments WHERE thread=?1 AND id=?2", params![thread,id], |r| r.get(0)).map_err(|_| "Attachment is not in this chat".to_string())?;
    serde_json::from_str(&data).map_err(|e| e.to_string())
}

pub fn add_attachment_at(path: &Path, thread: &str, attachment: &ChatAttachment, pending: bool) -> Result<(), String> {
    let _guard = writer()?;
    let conn = open(path)?;
    lookup(&conn, thread)?;
    if pending {
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM chat_attachments WHERE thread=?1 AND pending=1", params![thread], |r| r.get(0)).map_err(|e| e.to_string())?;
        if count >= 10 { return Err("A message can include at most 10 files".into()); }
    }
    conn.execute("INSERT INTO chat_attachments(id,thread,metadata,pending) VALUES(?1,?2,?3,?4)", params![attachment.id, thread, serde_json::to_string(attachment).map_err(|e|e.to_string())?, i64::from(pending)]).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn consume_attachments_at(path: &Path, thread: &str, ids: &[String]) -> Result<(), String> {
    let _guard = writer()?;
    let mut conn = open(path)?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for id in ids {
        tx.execute("UPDATE chat_attachments SET pending=0 WHERE thread=?1 AND id=?2", params![thread,id]).map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

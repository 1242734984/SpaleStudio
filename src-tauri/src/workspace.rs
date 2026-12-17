use crate::core;
use crate::core::now_iso;
use crate::data::{read_uid, uid_scope_for, write_uid, UID_SCOPE};
use rusqlite::types::Value as Sql;
use serde_json::{json, Value};

fn rows(sql: &str, params: Vec<Sql>) -> Vec<Value> {
    let Some(conn) = core::db_open() else { return Vec::new() };
    let Ok(mut stmt) = conn.prepare(sql) else { return Vec::new() };
    let names: Vec<String> = stmt.column_names().into_iter().map(String::from).collect();
    let mut out = Vec::new();
    if let Ok(mut rs) = stmt.query(rusqlite::params_from_iter(params)) {
        while let Ok(Some(r)) = rs.next() {
            let mut obj = serde_json::Map::new();
            for (i, name) in names.iter().enumerate() {
                obj.insert(
                    name.clone(),
                    match r.get_ref(i) {
                        Ok(rusqlite::types::ValueRef::Null) => Value::Null,
                        Ok(rusqlite::types::ValueRef::Integer(n)) => json!(n),
                        Ok(rusqlite::types::ValueRef::Real(f)) => json!(f),
                        Ok(rusqlite::types::ValueRef::Text(t)) => json!(String::from_utf8_lossy(t)),
                        _ => Value::Null,
                    },
                );
            }
            out.push(Value::Object(obj));
        }
    }
    out
}

fn one(sql: &str, params: Vec<Sql>) -> Option<Value> {
    rows(sql, params).into_iter().next()
}

fn exec(sql: &str, params: Vec<Sql>) -> bool {
    core::db_write(|conn| conn.execute(sql, rusqlite::params_from_iter(params))).is_some()
}

fn uuid_v4() -> String {
    let mut b = [0u8; 16];
    if getrandom::fill(&mut b).is_err() {
        let n = core::now_ms() as u128;
        b.copy_from_slice(&n.to_le_bytes());
    }
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
}

fn s(v: Option<&Value>) -> Option<String> {
    v.and_then(|x| x.as_str()).filter(|t| !t.is_empty()).map(String::from)
}

fn opt(v: Option<String>) -> Sql {
    match v {
        Some(t) => Sql::Text(t),
        None => Sql::Null,
    }
}

fn mark_last(id: &str, project_id: Option<String>) {
    exec(
        &format!("UPDATE workspaces SET is_last = 0 WHERE {UID_SCOPE} AND project_id IS ?2"),
        vec![Sql::Integer(read_uid()), opt(project_id)],
    );
    exec(
        &format!("UPDATE workspaces SET is_last = 1 WHERE {UID_SCOPE} AND id = ?2"),
        vec![Sql::Integer(read_uid()), Sql::Text(id.to_string())],
    );
}

fn touch_recent(id: &str) {
    let now = now_iso();
    let existing = one(
        &format!("SELECT id FROM workspace_recent WHERE {UID_SCOPE} AND workspace_id = ?2"),
        vec![Sql::Integer(read_uid()), Sql::Text(id.to_string())],
    );
    if existing.is_some() {
        exec(
            &format!(
                "UPDATE workspace_recent SET last_opened = ?2 \
                  WHERE {UID_SCOPE} AND workspace_id = ?3"
            ),
            vec![Sql::Integer(read_uid()), Sql::Text(now), Sql::Text(id.to_string())],
        );
    } else {
        exec(
            "INSERT INTO workspace_recent (user_id, workspace_id, last_opened, pinned) \
             VALUES (?1, ?2, ?3, 0)",
            vec![Sql::Integer(write_uid()), Sql::Text(id.to_string()), Sql::Text(now)],
        );
    }
}


fn scope_names(project_id: Option<&str>) -> Vec<(String, String)> {
    rows(
        &format!("SELECT id, name FROM workspaces WHERE {UID_SCOPE} AND project_id IS ?2"),
        vec![Sql::Integer(read_uid()), opt(project_id.map(String::from))],
    )
    .into_iter()
    .filter_map(|r| Some((r.get("id")?.as_str()?.to_string(), r.get("name").and_then(Value::as_str).unwrap_or("").to_string())))
    .collect()
}

fn stamp(body: &mut Value, id: &str, name: &str) {
    if let Some(o) = body.as_object_mut() {
        o.insert("id".into(), json!(id));
        o.insert("name".into(), json!(name));
        o.insert("ownerKey".into(), json!(crate::entity_names::owner_key("space", id)));
    }
}

pub fn save(data: &Value) -> Value {
    let now = now_iso();
    let name = s(data.get("name")).unwrap_or_else(|| "Untitled".into());
    let description = s(data.get("description")).unwrap_or_default();
    let project_id = s(data.get("projectId"));
    let project_name = s(data.get("projectName"));

    let id = match s(data.get("id")) {
        Some(id) => {
            let Some(owned) = one(
                &format!("SELECT id, name, project_id FROM workspaces WHERE {UID_SCOPE} AND id = ?2"),
                vec![Sql::Integer(read_uid()), Sql::Text(id.clone())],
            ) else {
                return Value::Null;
            };
            let current = owned.get("name").and_then(Value::as_str).unwrap_or("").to_string();
            let scope = project_id.clone().or_else(|| owned.get("project_id").and_then(Value::as_str).map(String::from));
            let mut name = crate::entity_names::clean(&name);
            if crate::entity_names::name_key(&name) != crate::entity_names::name_key(&current)
                && crate::entity_names::taken(&scope_names(scope.as_deref()), &name, Some(&id)).is_some() {
                crate::logline(&format!("[workspace] kept the name of space:{id}: another Space in its project is already called that"));
                name = current;
            }
            let mut body = data.clone();
            stamp(&mut body, &id, &name);
            exec(
                &format!(
                    "UPDATE workspaces SET name = ?2, description = ?3, state_json = ?4, \
                     project_id = COALESCE(?5, project_id), \
                     project_name = COALESCE(?6, project_name), \
                     updated_at = ?7 WHERE {UID_SCOPE} AND id = ?8"
                ),
                vec![
                    Sql::Integer(read_uid()),
                    Sql::Text(name.clone()),
                    Sql::Text(description),
                    Sql::Text(body.to_string()),
                    opt(project_id.clone()),
                    opt(project_name),
                    Sql::Text(now),
                    Sql::Text(id.clone()),
                ],
            );
            id
        }
        None => {
            let id = uuid_v4();
            let name = crate::entity_names::free_name(&scope_names(project_id.as_deref()), &name, None, "Untitled");
            let mut body = data.clone();
            stamp(&mut body, &id, &name);
            exec(
                "INSERT INTO workspaces (id, user_id, project_id, project_name, name, description, \
                 state_json, is_last, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9)",
                vec![
                    Sql::Text(id.clone()),
                    Sql::Integer(write_uid()),
                    opt(project_id.clone()),
                    opt(project_name),
                    Sql::Text(name.clone()),
                    Sql::Text(description),
                    Sql::Text(body.to_string()),
                    Sql::Text(now.clone()),
                    Sql::Text(now),
                ],
            );
            id
        }
    };

    mark_last(&id, project_id);
    touch_recent(&id);
    json!(id)
}

pub fn save_as(name: &str, data: &Value) -> Value {
    let now = now_iso();
    let id = uuid_v4();
    let project_id = s(data.get("projectId"));
    let project_name = s(data.get("projectName"));
    let name = crate::entity_names::clean(name);
    if name.is_empty() {
        return Value::Null;
    }
    if let Some((other, _)) = crate::entity_names::taken(&scope_names(project_id.as_deref()), &name, None) {
        crate::logline(&format!("[workspace] refused a new Space: space:{other} in its project already has that name"));
        return Value::Null;
    }
    let name = name.as_str();
    let mut body = data.clone();
    stamp(&mut body, &id, name);
    if !exec(
        "INSERT INTO workspaces (id, user_id, project_id, project_name, name, description, \
         state_json, is_last, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9)",
        vec![
            Sql::Text(id.clone()),
            Sql::Integer(write_uid()),
            opt(project_id.clone()),
            opt(project_name),
            Sql::Text(name.to_string()),
            Sql::Text(s(data.get("description")).unwrap_or_default()),
            Sql::Text(body.to_string()),
            Sql::Text(now.clone()),
            Sql::Text(now),
        ],
    ) {
        return Value::Null;
    }
    mark_last(&id, project_id);
    touch_recent(&id);
    json!(id)
}

pub fn rename(id: &str, name: &str) -> Value {
    let Some(row) = one(
        &format!("SELECT state_json, project_id, name FROM workspaces WHERE {UID_SCOPE} AND id = ?2"),
        vec![Sql::Integer(read_uid()), Sql::Text(id.to_string())],
    ) else {
        return json!(false);
    };
    let name = crate::entity_names::clean(name);
    if name.is_empty() {
        return json!(false);
    }
    let project_id = row.get("project_id").and_then(Value::as_str);
    let current = row.get("name").and_then(Value::as_str).unwrap_or("");
    let same = crate::entity_names::name_key(current) == crate::entity_names::name_key(&name);
    if let Some((other, _)) = crate::entity_names::taken(&scope_names(project_id), &name, Some(id)).filter(|_| !same) {
        crate::logline(&format!("[workspace] refused to rename space:{id}: space:{other} in its project already has that name"));
        return json!(false);
    }
    let name = name.as_str();
    let raw = row.get("state_json").and_then(|v| v.as_str()).unwrap_or("{}");
    let state = match serde_json::from_str::<Value>(raw) {
        Ok(mut v) => {
            if let Some(o) = v.as_object_mut() {
                o.insert("name".into(), json!(name));
                o.entry("ownerKey").or_insert_with(|| json!(crate::entity_names::owner_key("space", id)));
            }
            v.to_string()
        }
        Err(_) => raw.to_string(),
    };
    let ok = exec(
        &format!(
            "UPDATE workspaces SET name = ?2, state_json = ?3, updated_at = ?4 \
              WHERE {UID_SCOPE} AND id = ?5"
        ),
        vec![
            Sql::Integer(read_uid()),
            Sql::Text(name.to_string()),
            Sql::Text(state),
            Sql::Text(now_iso()),
            Sql::Text(id.to_string()),
        ],
    );
    if ok {
        touch_recent(id);
    }
    json!(ok)
}

/// The saved Space with the permission mode of one of its terminals changed, or None when it already says that or
/// holds no such terminal. The terminal is found by its history key, the one name it keeps for good. `read` says the
/// mode was seen on the agent's screen, so that a terminal with neither is in manual mode rather than in an unknown one.
fn with_terminal_mode(mut state: Value, history_key: &str, auto_accept: bool, permission: Option<&str>, read: bool) -> Option<Value> {
    let permission = permission.filter(|mode| !auto_accept && matches!(*mode, "auto" | "edits"));
    let mut changed = false;
    for terminal in state.get_mut("terminalConfigs")?.as_array_mut()? {
        if history_key.is_empty() || terminal.get("historyKey").and_then(Value::as_str) != Some(history_key) {
            continue;
        }
        let Some(fields) = terminal.as_object_mut() else { continue };
        if fields.get("autoAccept").and_then(Value::as_bool).unwrap_or(false) == auto_accept
            && fields.get("permission").and_then(Value::as_str) == permission
            && fields.get("modeRead").and_then(Value::as_bool).unwrap_or(false) == read {
            continue;
        }
        fields.remove("autoAccept");
        fields.remove("permission");
        fields.remove("modeRead");
        if auto_accept { fields.insert("autoAccept".into(), json!(true)); }
        if let Some(mode) = permission { fields.insert("permission".into(), json!(mode)); }
        if read { fields.insert("modeRead".into(), json!(true)); }
        changed = true;
    }
    changed.then_some(state)
}

/// Keeps the mode a terminal was changed to in its saved Space, so a Space closed and opened again starts its agents
/// the way they were left. Nothing else of the Space is written, nor when it was last opened.
pub fn terminal_mode(id: &str, history_key: &str, mode: &Value) -> Value {
    let Some(row) = one(
        &format!("SELECT state_json FROM workspaces WHERE {UID_SCOPE} AND id = ?2"),
        vec![Sql::Integer(read_uid()), Sql::Text(id.to_string())],
    ) else {
        return json!(false);
    };
    let raw = row.get("state_json").and_then(Value::as_str).unwrap_or("");
    let Ok(state) = serde_json::from_str::<Value>(raw) else { return json!(false) };
    let auto_accept = mode.get("autoAccept").and_then(Value::as_bool).unwrap_or(false);
    let read = mode.get("modeRead").and_then(Value::as_bool).unwrap_or(false);
    let Some(next) = with_terminal_mode(state, history_key, auto_accept, mode.get("permission").and_then(Value::as_str), read) else {
        return json!(false);
    };
    json!(exec(
        &format!("UPDATE workspaces SET state_json = ?2 WHERE {UID_SCOPE} AND id = ?3"),
        vec![Sql::Integer(read_uid()), Sql::Text(next.to_string()), Sql::Text(id.to_string())],
    ))
}

pub fn load(id: &str) -> Value {
    let out = read(id);
    if !out.is_null() {
        mark_last(id, out.get("projectId").and_then(|v| v.as_str()).map(String::from));
        touch_recent(id);
    }
    out
}

pub fn read(id: &str) -> Value {
    let Some(row) = one(
        &format!(
            "SELECT id, user_id, project_id, project_name, name, description, state_json, \
             created_at, updated_at FROM workspaces WHERE {UID_SCOPE} AND id = ?2"
        ),
        vec![Sql::Integer(read_uid()), Sql::Text(id.to_string())],
    ) else {
        return Value::Null;
    };
    let out = hydrate(&row);
    if out.is_null() {
        return Value::Null;
    }
    out
}

pub fn read_reviewed(id:&str)->Result<Value,String>{
    let row=one(&format!("SELECT id,user_id,project_id,project_name,name,description,state_json,created_at,updated_at FROM workspaces WHERE {UID_SCOPE} AND id=?2 AND length(CAST(state_json AS BLOB))<=16777216 AND coalesce(length(CAST(id AS BLOB)),0)+coalesce(length(CAST(project_id AS BLOB)),0)+coalesce(length(CAST(project_name AS BLOB)),0)+coalesce(length(CAST(name AS BLOB)),0)+coalesce(length(CAST(description AS BLOB)),0)+coalesce(length(CAST(created_at AS BLOB)),0)+coalesce(length(CAST(updated_at AS BLOB)),0)<=65536 LIMIT 1"),vec![Sql::Integer(read_uid()),Sql::Text(id.into())]).ok_or("Saved Space is unavailable or exceeds bounded review limits.")?;
    let value=hydrate(&row);if value.is_null(){return Err("Saved Space is not a valid saved composition.".into());}Ok(value)
}

fn blob_owned_by(blob: &Value, id: &str) -> bool {
    let owner = crate::entity_names::owner_key("space", id);
    match blob.get("ownerKey") {
        None | Some(Value::Null) => {
            if let Some(inner) = blob.get("id").and_then(Value::as_str).filter(|inner| *inner != id) {
                crate::logline(&format!("[workspace] space:{id} carries an older id ({inner}) in its saved state; the row id is used"));
            }
            true
        }
        Some(Value::String(key)) if *key == owner => true,
        Some(other) => {
            crate::logline(&format!("[workspace] refused space:{id}: its saved state is owned by {other}"));
            false
        }
    }
}

fn hydrate(row: &Value) -> Value {
    let raw = row.get("state_json").and_then(|v| v.as_str()).unwrap_or("");
    let Ok(mut v) = serde_json::from_str::<Value>(raw) else {
        return Value::Null;
    };
    let Some(_) = v.as_object_mut() else { return Value::Null };
    let Some(id) = row.get("id").and_then(Value::as_str) else { return Value::Null };
    if !blob_owned_by(&v, id) {
        return Value::Null;
    }
    let owner = crate::entity_names::owner_key("space", id);
    if let Some(o) = v.as_object_mut() {
        o.insert("ownerKey".into(), json!(owner));
    }
    core::drop_scrollback(&mut v);
    let Some(o) = v.as_object_mut() else { return Value::Null };
    for (from, to) in [
        ("id", "id"),
        ("user_id", "userId"),
        ("project_id", "projectId"),
        ("project_name", "projectName"),
        ("name", "name"),
        ("description", "description"),
        ("created_at", "createdAt"),
        ("updated_at", "updatedAt"),
    ] {
        if let Some(x) = row.get(from) {
            o.insert(to.into(), x.clone());
        }
    }
    v
}

fn list_select(cols: &str) -> String {
    let recent = uid_scope_for("r");
    format!(
        "SELECT {cols}, MAX(r.last_opened) as last_opened, MAX(r.pinned) as pinned \
           FROM workspaces w \
           LEFT JOIN workspace_recent r ON w.id = r.workspace_id AND {recent}"
    )
}

const LIST_COLS: &str = "w.id, w.name, w.project_id, w.project_name";
const LIST_ORDER: &str = "GROUP BY w.id ORDER BY pinned DESC, last_opened DESC";

pub fn list(project_id: Option<&str>) -> Value {
    let select = list_select(LIST_COLS);
    let scope = uid_scope_for("w");
    let raw = match project_id.filter(|p| !p.is_empty()) {
        Some(p) => rows(
            &format!("{select} WHERE {scope} AND w.project_id = ?2 {LIST_ORDER}"),
            vec![Sql::Integer(read_uid()), Sql::Text(p.to_string())],
        ),
        None => rows(
            &format!("{select} WHERE {scope} {LIST_ORDER}"),
            vec![Sql::Integer(read_uid())],
        ),
    };
    Value::Array(
        raw.into_iter()
            .map(|r| {
                json!({
                    "id": r.get("id").cloned().unwrap_or(Value::Null),
                    "name": r.get("name").cloned().unwrap_or(Value::Null),
                    "lastOpened": r.get("last_opened").and_then(|v| v.as_str()).unwrap_or(""),
                    "pinned": r.get("pinned").and_then(|v| v.as_i64()).unwrap_or(0) == 1,
                    "projectId": r.get("project_id").cloned().unwrap_or(Value::Null),
                    "projectName": r.get("project_name").cloned().unwrap_or(Value::Null),
                })
            })
            .collect::<Vec<_>>(),
    )
}

pub fn presets(project_id: Option<&str>) -> Value {
    let select = list_select(
        "w.id, w.name, \
         COALESCE(json_array_length(w.state_json, '$.terminals'), 0) AS terminals",
    );
    let scope = uid_scope_for("w");
    let order = format!("{LIST_ORDER} LIMIT 8");
    let raw = match project_id.filter(|p| !p.is_empty()) {
        Some(p) => rows(
            &format!("{select} WHERE {scope} AND w.project_id = ?2 {order}"),
            vec![Sql::Integer(read_uid()), Sql::Text(p.to_string())],
        ),
        None => rows(
            &format!("{select} WHERE {scope} {order}"),
            vec![Sql::Integer(read_uid())],
        ),
    };
    Value::Array(
        raw.into_iter()
            .filter_map(|r| {
                let n = r.get("terminals").and_then(|v| v.as_i64()).unwrap_or(0);
                (n > 0).then(|| {
                    json!({
                        "id": r.get("id").cloned().unwrap_or(Value::Null),
                        "name": r.get("name").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or("Untitled"),
                        "terminals": n,
                    })
                })
            })
            .collect::<Vec<_>>(),
    )
}

fn agent_counts_select() -> String {
    let count_at = |path: &str| {
        format!(
            "CASE WHEN json_valid(w.state_json) AND json_type(w.state_json, '{path}') = 'array' \
             THEN (SELECT COUNT(*) FROM json_each(w.state_json, '{path}') t \
                   WHERE json_extract(t.value, '$.type') = 'agent') \
             ELSE 0 END"
        )
    };
    list_select(&format!(
        "w.id, MAX({}, {}) AS agents",
        count_at("$.terminalConfigs"),
        count_at("$.terminals"),
    ))
}

pub fn agent_counts(project_id: Option<&str>) -> Value {
    let select = agent_counts_select();
    let scope = uid_scope_for("w");
    let raw = match project_id.filter(|p| !p.is_empty()) {
        Some(p) => rows(
            &format!("{select} WHERE {scope} AND w.project_id = ?2 {LIST_ORDER}"),
            vec![Sql::Integer(read_uid()), Sql::Text(p.to_string())],
        ),
        None => rows(
            &format!("{select} WHERE {scope} {LIST_ORDER}"),
            vec![Sql::Integer(read_uid())],
        ),
    };
    Value::Array(
        raw.into_iter()
            .map(|r| {
                json!({
                    "id": r.get("id").cloned().unwrap_or(Value::Null),
                    "agents": r.get("agents").and_then(|v| v.as_i64()).unwrap_or(0),
                })
            })
            .collect::<Vec<_>>(),
    )
}

fn windows_select() -> String {
    list_select(
        "w.id, \
         CASE WHEN json_valid(w.state_json) THEN MAX( \
             COALESCE(json_array_length(w.state_json, '$.terminalConfigs'), 0), \
             COALESCE(json_array_length(w.state_json, '$.terminals'), 0), \
             (SELECT COUNT(*) FROM json_tree(w.state_json, '$.dockLayout') t \
               WHERE t.key = 'component' AND t.atom NOT IN ('explorer', 'welcome'))) \
         ELSE NULL END AS windows",
    )
}

pub fn windows(project_id: Option<&str>) -> Value {
    let select = windows_select();
    let scope = uid_scope_for("w");
    let raw = match project_id.filter(|p| !p.is_empty()) {
        Some(p) => rows(
            &format!("{select} WHERE {scope} AND w.project_id = ?2 {LIST_ORDER}"),
            vec![Sql::Integer(read_uid()), Sql::Text(p.to_string())],
        ),
        None => rows(
            &format!("{select} WHERE {scope} {LIST_ORDER}"),
            vec![Sql::Integer(read_uid())],
        ),
    };
    Value::Array(
        raw.into_iter()
            .filter_map(|r| {
                let n = r.get("windows").and_then(|v| v.as_i64())?;
                Some(json!({
                    "id": r.get("id").cloned().unwrap_or(Value::Null),
                    "windows": n,
                }))
            })
            .collect::<Vec<_>>(),
    )
}

pub fn delete(id: &str) -> Value {
    let owned = one(
        &format!("SELECT id FROM workspaces WHERE {UID_SCOPE} AND id = ?2"),
        vec![Sql::Integer(read_uid()), Sql::Text(id.to_string())],
    );
    if owned.is_none() {
        return json!(false);
    }
    exec(
        &format!("DELETE FROM workspace_recent WHERE {UID_SCOPE} AND workspace_id = ?2"),
        vec![Sql::Integer(read_uid()), Sql::Text(id.to_string())],
    );
    json!(exec(
        &format!("DELETE FROM workspaces WHERE {UID_SCOPE} AND id = ?2"),
        vec![Sql::Integer(read_uid()), Sql::Text(id.to_string())],
    ))
}

pub fn last(project_id: Option<&Value>) -> Value {
    let select = "SELECT id, user_id, project_id, project_name, name, description, \
         state_json, created_at, updated_at FROM workspaces";
    let scoped =
        format!("{select} WHERE {UID_SCOPE} AND is_last = 1 AND project_id IS ?2");
    let row = match project_id {
        None => one(
            &format!("{select} WHERE {UID_SCOPE} AND is_last = 1 ORDER BY updated_at DESC"),
            vec![Sql::Integer(read_uid())],
        ),
        Some(v) => {
            let p = v.as_str().unwrap_or("");
            one(
                &scoped,
                vec![
                    Sql::Integer(read_uid()),
                    if p.is_empty() { Sql::Null } else { Sql::Text(p.to_string()) },
                ],
            )
        }
    };
    row.map(|r| hydrate(&r)).unwrap_or(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seeded() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE workspaces (id TEXT PRIMARY KEY, user_id INTEGER, project_id TEXT, \
             project_name TEXT, name TEXT, description TEXT, state_json TEXT, is_last INTEGER, \
             created_at TEXT, updated_at TEXT); \
             CREATE TABLE workspace_recent (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, \
             workspace_id TEXT, last_opened TEXT, pinned INTEGER);",
        )
        .unwrap();
        let put = |id: &str, blob: &str| {
            conn.execute(
                "INSERT INTO workspaces (id, user_id, state_json) VALUES (?1, 0, ?2)",
                rusqlite::params![id, blob],
            )
            .unwrap();
        };
        put(
            "modern",
            r#"{"terminalConfigs":[{"type":"agent"},{"type":"shell"},{"type":"agent"}]}"#,
        );
        put("legacy", r#"{"terminals":[{"type":"agent"}]}"#);
        put("shells-only", r#"{"terminalConfigs":[{"type":"shell"}]}"#);
        put("no-tiles", r#"{"name":"empty"}"#);
        put("corrupt", "{not json at all");
        put("null-blob", "");
        conn
    }

    #[test]
    fn a_saved_space_keeps_the_mode_its_terminal_was_changed_to() {
        let space = json!({"name":"One","terminalConfigs":[
            {"type":"agent","cliId":"claude","historyKey":"a","autoAccept":true},
            {"type":"agent","cliId":"claude","historyKey":"b","autoAccept":true},
            {"type":"terminal"}]});
        let auto = with_terminal_mode(space.clone(), "a", false, Some("auto"), false).unwrap();
        assert_eq!(auto["terminalConfigs"][0], json!({"type":"agent","cliId":"claude","historyKey":"a","permission":"auto"}));
        assert_eq!(auto["terminalConfigs"][1], space["terminalConfigs"][1], "the other tile is left alone");
        assert_eq!(auto["name"], "One");
        assert!(with_terminal_mode(auto.clone(), "a", false, Some("auto"), false).is_none(), "nothing is written twice");
        let manual = with_terminal_mode(auto.clone(), "a", false, None, false).unwrap();
        assert_eq!(manual["terminalConfigs"][0], json!({"type":"agent","cliId":"claude","historyKey":"a"}));
        let seen = with_terminal_mode(manual, "a", false, None, true).expect("manual that was read is not the same as not known");
        assert_eq!(seen["terminalConfigs"][0], json!({"type":"agent","cliId":"claude","historyKey":"a","modeRead":true}));
        let bypass = with_terminal_mode(auto, "a", true, Some("auto"), false).unwrap();
        assert_eq!(bypass["terminalConfigs"][0], json!({"type":"agent","cliId":"claude","historyKey":"a","autoAccept":true}));
        assert!(with_terminal_mode(space.clone(), "gone", false, None, false).is_none());
        assert!(with_terminal_mode(space.clone(), "", false, None, false).is_none(), "a tile without a key is never guessed");
        assert!(with_terminal_mode(space, "a", false, Some("root"), false).unwrap()["terminalConfigs"][0]["permission"].is_null(), "an unknown mode is not kept");
        assert!(with_terminal_mode(json!({"terminals":[]}), "a", true, None, false).is_none());
    }

    fn counts(conn: &rusqlite::Connection) -> Vec<(String, i64)> {
        let sql = format!(
            "{} WHERE {} {LIST_ORDER}",
            agent_counts_select(),
            uid_scope_for("w")
        );
        let mut stmt = conn.prepare(&sql).unwrap();
        let mut out: Vec<(String, i64)> = stmt
            .query_map([-1i64], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        out.sort();
        out
    }

    #[test]
    fn agent_tiles_are_counted_in_sqlite_and_a_corrupt_blob_counts_as_none() {
        let conn = seeded();
        assert_eq!(
            counts(&conn),
            vec![
                ("corrupt".to_string(), 0),
                ("legacy".to_string(), 1),
                ("modern".to_string(), 2),
                ("no-tiles".to_string(), 0),
                ("null-blob".to_string(), 0),
                ("shells-only".to_string(), 0),
            ]
        );
    }

    #[test]
    fn a_workspace_with_no_agents_is_still_listed() {
        let conn = seeded();
        assert!(counts(&conn).iter().any(|(id, n)| id == "shells-only" && *n == 0));
    }

    #[test]
    fn windows_are_tiles_or_layout_tabs_and_a_corrupt_blob_gives_no_number() {
        let conn = seeded();
        let put = |id: &str, blob: &str| {
            conn.execute(
                "INSERT INTO workspaces (id, user_id, state_json) VALUES (?1, 0, ?2)",
                rusqlite::params![id, blob],
            )
            .unwrap();
        };
        put("grid", r#"{"terminalConfigs":[{"type":"shell"}],"dockLayout":{"layout":{"children":[{"type":"tab","component":"explorer"},{"type":"tab","component":"terminal"}]}}}"#);
        put("tool-only", r#"{"terminalConfigs":[],"dockLayout":{"layout":{"children":[{"component":"welcome"},{"component":"spale-board"}]}}}"#);
        put("grid-and-editor", r#"{"terminalConfigs":[{"type":"agent"},{"type":"agent"}],"dockLayout":{"layout":{"children":[{"component":"terminal"},{"component":"terminal"},{"component":"editor"}]}}}"#);
        put("furniture", r#"{"terminalConfigs":[],"dockLayout":{"layout":{"children":[{"component":"explorer"},{"component":"welcome"}]}}}"#);
        let sql = format!("{} WHERE {} {LIST_ORDER}", windows_select(), uid_scope_for("w"));
        let mut stmt = conn.prepare(&sql).unwrap();
        let mut out: Vec<(String, Option<i64>)> = stmt
            .query_map([-1i64], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        out.sort();
        let get = |id: &str| out.iter().find(|(k, _)| k == id).map(|(_, n)| *n).unwrap();
        assert_eq!(get("grid"), Some(1));
        assert_eq!(get("tool-only"), Some(1));
        assert_eq!(get("grid-and-editor"), Some(3));
        assert_eq!(get("furniture"), Some(0));
        assert_eq!(get("modern"), Some(3));
        assert_eq!(get("legacy"), Some(1));
        assert_eq!(get("no-tiles"), Some(0));
        assert_eq!(get("corrupt"), None, "unreadable is not empty");
        assert_eq!(get("null-blob"), None);
    }

    fn in_fixture_profile(test: &str, phase_var: &str, body: impl FnOnce()) {
        if std::env::var(phase_var).is_ok() {
            crate::schema::ensure_app_database().unwrap();
            body();
            return;
        }
        let fixture = std::env::temp_dir().join(format!("spale-space-fixture-{}", crate::core::new_uuid()));
        std::fs::create_dir_all(&fixture).unwrap();
        let output = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", test, "--nocapture", "--test-threads=1"])
            .env(phase_var, "1").env("APPDATA", fixture.join("roaming"))
            .env("LOCALAPPDATA", fixture.join("local")).env("USERPROFILE", fixture.join("user"))
            .output().unwrap();
        assert!(output.status.success(), "{}\n{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
        assert!(String::from_utf8_lossy(&output.stdout).contains("1 passed"), "the fixture body did not run");
    }

    fn raw_insert(id: &str, project: Option<&str>, name: &str, blob: &str, created: &str) {
        core::db_write(|conn| conn.execute(
            "INSERT INTO workspaces (id, user_id, project_id, name, description, state_json, is_last, created_at, updated_at) \
             VALUES (?1, 0, ?2, ?3, '', ?4, 0, ?5, ?5)", rusqlite::params![id, project, name, blob, created])).unwrap();
    }

    #[test]
    fn space_names_are_unique_per_project_and_old_duplicates_keep_working() {
        in_fixture_profile("workspace::tests::space_names_are_unique_per_project_and_old_duplicates_keep_working", "SPALE_TEST_SPACE_NAMES", || {
            let a = save_as("SpaleStudio", &json!({"projectId":"p1","terminalConfigs":[{"historyKey":"line-a"}]}));
            let a = a.as_str().expect("first Space saved").to_string();
            assert!(save_as("  spalestudio ", &json!({"projectId":"p1"})).is_null(), "same name, other case and spacing");
            assert!(save_as("Spale\u{a0}Studio", &json!({"projectId":"p1"})).is_string(), "a different name is fine");
            assert!(save_as("spalestudio", &json!({"projectId":"p2"})).is_string(), "another project");
            assert!(save_as("spalestudio", &json!({})).is_string(), "the unfiled group");
            let b = save_as("Other", &json!({"projectId":"p1"})).as_str().unwrap().to_string();
            assert_eq!(rename(&b, "SPALESTUDIO"), json!(false));
            assert_eq!(rename(&b, " other "), json!(true), "its own name in another case");
            assert_eq!(read(&b)["name"], "other");
            assert!(save(&json!({"id":b,"name":"spalestudio","projectId":"p1","terminalConfigs":[]})).is_string());
            assert_eq!(read(&b)["name"], "other");
            let c = save(&json!({"name":"Other","projectId":"p1"})).as_str().unwrap().to_string();
            assert_eq!(read(&c)["name"], "Other 2");
            raw_insert("legacy-1", Some("p1"), "Legacy", r#"{"name":"Legacy","terminalConfigs":[{"historyKey":"l1"}]}"#, "2025-01-01");
            raw_insert("legacy-2", Some("p1"), "Legacy", r#"{"name":"Legacy","terminalConfigs":[{"historyKey":"l2"}]}"#, "2025-01-02");
            assert_eq!(read("legacy-1")["terminalConfigs"][0]["historyKey"], "l1");
            assert_eq!(read("legacy-2")["terminalConfigs"][0]["historyKey"], "l2");
            assert!(save(&json!({"id":"legacy-2","name":"Legacy","projectId":"p1"})).is_string());
            assert_eq!(rename("legacy-2", "legacy"), json!(true), "its own name, beside the old duplicate");
            assert_eq!(rename("legacy-2", "Legacy two"), json!(true));
            assert_eq!(rename("legacy-1", "legacy two"), json!(false));
            let list = list(Some("p1"));
            assert_eq!(list.as_array().unwrap().iter().filter(|w| w["id"] == a.as_str()).count(), 1);
        });
    }

    #[test]
    fn a_space_record_opens_only_as_itself() {
        in_fixture_profile("workspace::tests::a_space_record_opens_only_as_itself", "SPALE_TEST_SPACE_OWNER", || {
            raw_insert("twin-1", Some("p"), "Twin", r#"{"name":"Twin","terminalConfigs":[{"name":"one","historyKey":"k1"}]}"#, "2025-01-01");
            raw_insert("twin-2", Some("p"), "Twin", r#"{"id":"twin-1","name":"Twin","terminalConfigs":[{"name":"two","historyKey":"k2"}]}"#, "2025-01-02");
            for (id, tile) in [("twin-1", "one"), ("twin-2", "two")] {
                let record = load(id);
                assert_eq!(record["id"], id, "the row id wins over an older id inside");
                assert_eq!(record["ownerKey"], format!("space:{id}"));
                assert_eq!(record["terminalConfigs"][0]["name"], tile);
            }
            assert!(save(&json!({"id":"twin-1","name":"Twin","projectId":"p","terminalConfigs":[{"name":"one","historyKey":"k1"}]})).is_string());
            core::db_write(|conn| conn.execute("UPDATE workspaces SET state_json=(SELECT state_json FROM workspaces WHERE id='twin-1') WHERE id='twin-2'", [])).unwrap();
            assert!(read("twin-2").is_null(), "a blob owned by space:twin-1 never opens as twin-2");
            assert!(load("twin-2").is_null());
            assert!(read_reviewed("twin-2").is_err(), "automation's reviewed read refuses it too");
            assert_eq!(read("twin-1")["terminalConfigs"][0]["name"], "one");
            core::db_write(|conn| conn.execute("UPDATE workspaces SET state_json='{\"ownerKey\":\"swarm:twin-1\"}' WHERE id='twin-1'", [])).unwrap();
            assert!(read("twin-1").is_null());
        });
    }
}

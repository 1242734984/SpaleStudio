use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

const MAX_CONNECTIONS: usize = 32;
const MAX_MESSAGES: usize = 32;
const MAX_RECEIPTS: usize = 256;
const PENDING_MS: u64 = 10 * 60 * 1000;
const LEASE_MS: u64 = 8 * 60 * 60 * 1000;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Target {
    workspace_id: String,
    workspace_name: String,
    root_path: String,
    agent_id: String,
    agent_name: String,
    terminal_id: String,
    archive_id: String,
}
#[derive(Clone)]
struct Message {
    id: String,
    text: String,
    status: String,
    stage: usize,
    mail: Option<Value>,
}
struct Connection {
    id: String,
    key: String,
    name: String,
    target: Target,
    status: String,
    created: u64,
    expires: u64,
    messages: Vec<Message>,
    replies: Vec<Value>,
    next_reply: u64,
    rate_at: u64,
    rate_count: usize,
    remembered: bool,
    permit: bool,
}
#[derive(Default)]
struct State {
    discovery: String,
    targets: Vec<Target>,
    connections: HashMap<String, Connection>,
    request_times: Vec<u64>,
}
fn state() -> &'static Mutex<State> {
    static S: OnceLock<Mutex<State>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(State::default()))
}
fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn nonce() -> Result<String, &'static str> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| "Secure connection unavailable.")?;
    Ok(bytes.iter().map(|v| format!("{v:02x}")).collect())
}
fn same(a: &str, b: &str) -> bool {
    !a.is_empty()
        && a.len() == b.len()
        && a.bytes().zip(b.bytes()).fold(0u8, |n, (x, y)| n | (x ^ y)) == 0
}
fn text(v: &Value, key: &str, limit: usize) -> Result<String, &'static str> {
    let s = v[key].as_str().unwrap_or("").trim();
    if s.is_empty() || s.len() > limit || s.chars().any(char::is_control) {
        return Err("Invalid connection details.");
    }
    Ok(s.into())
}
fn alive(t: &Target) -> bool {
    crate::agentbus::current_agent_generation(&t.terminal_id, &t.archive_id)
}
fn prune(s: &mut State) {
    let time = now();
    for c in s.connections.values_mut() {
        if !matches!(c.status.as_str(), "pending" | "approved" | "denied") {
            continue;
        }
        if time > c.expires || !s.targets.iter().any(|t| t == &c.target) || !alive(&c.target) {
            c.status = "cancelled".into();
            c.key.clear();
            c.messages.clear();
            c.replies.clear();
        }
    }
}
pub fn helper_path() -> std::path::PathBuf {
    crate::core::bridge_dir().join("spale-connect.mjs")
}
pub fn initialize(port: u16) -> Result<(), &'static str> {
    let discovery = nonce()?;
    publish(&crate::core::bridge_dir(), port, &discovery)?;
    *state().lock().unwrap() = State {
        discovery,
        ..State::default()
    };
    Ok(())
}
pub(crate) fn publish(root: &std::path::Path, port: u16, discovery: &str) -> Result<(), &'static str> {
    std::fs::create_dir_all(root).map_err(|_| "Local connection unavailable.")?;
    std::fs::write(root.join("spale-connect.mjs"), include_str!(concat!(env!("OUT_DIR"), "/external_agent_helper.mjs")))
        .map_err(|_| "Local connection unavailable.")?;
    let locator =
        json!({"version":1,"url":format!("http://127.0.0.1:{port}"),"discovery":discovery});
    write_private(&root.join("agent-connection.json"), &locator.to_string())
        .map_err(|_| "Local connection unavailable.")
}
fn write_private(path: &std::path::Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(std::fs::Permissions::from_mode(0o600))?;
    }
    file.write_all(text.as_bytes())
}
pub fn sync(targets: &Value) -> Value {
    let Some(rows) = targets.as_array().filter(|v| v.len() <= 256) else {
        return json!({"ok":false,"error":"Invalid targets."});
    };
    let mut valid = Vec::new();
    for row in rows {
        let Ok(t) = serde_json::from_value::<Target>(row.clone()) else {
            return json!({"ok":false,"error":"Invalid target."});
        };
        if [
            &t.workspace_id,
            &t.workspace_name,
            &t.agent_id,
            &t.agent_name,
            &t.terminal_id,
            &t.archive_id,
        ]
        .iter()
        .any(|v| v.is_empty() || v.len() > 240 || v.chars().any(char::is_control))
            || t.root_path.len() > 4096
            || t.root_path.chars().any(char::is_control)
        {
            return json!({"ok":false,"error":"Invalid target."});
        }
        if alive(&t)
            && !valid.iter().any(|old: &Target| {
                old.workspace_id == t.workspace_id && old.agent_id == t.agent_id
            })
        {
            valid.push(t);
        }
    }
    let mut s = state().lock().unwrap();
    s.targets = valid;
    prune(&mut s);
    let mut messages = Vec::new();
    for c in s.connections.values().filter(|c| c.status == "approved") {
        for m in c.messages.iter().filter(|m| m.status == "queued") {
            messages.push(json!({"connectionId":c.id,"clientName":c.name,"target":c.target,"id":m.id,"text":m.text}));
        }
    }
    json!({"ok":true,"messages":messages})
}
fn public_connection(c: &Connection) -> Value {
    json!({"id":c.id,"name":c.name,"workspace":c.target.workspace_name,"agent":c.target.agent_name,
        "status":c.status,"createdAt":c.created,"expiresAt":c.expires,"remembered":c.remembered,"canSend":c.status=="approved"&&(c.remembered||c.permit)})
}
pub fn snapshot() -> Value {
    let mut s = state().lock().unwrap();
    prune(&mut s);
    let connections: Vec<_> = s
        .connections
        .values()
        .filter(|c| c.status == "approved" || (c.status == "denied" && c.remembered))
        .map(public_connection)
        .collect();
    json!({"available":!s.discovery.is_empty(),"helperPath":helper_path().to_string_lossy(),"connections":connections})
}
pub fn requests() -> Vec<Value> {
    let mut s = state().lock().unwrap();
    prune(&mut s);
    let mut rows:Vec<_>=s.connections.values().map(|c|json!({
        "id":c.id,"kind":"external","from":c.target.terminal_id,"archive":c.target.archive_id,
        "key":"external.connections","value":"once","previous":"ask","status":c.status,
        "clientName":c.name,"workspaceName":c.target.workspace_name,"agentName":c.target.agent_name,
        "target":format!("{} → {} / {}",c.name,c.target.workspace_name,c.target.agent_name),"createdAt":c.created
    })).collect();
    rows.sort_by_key(|r| std::cmp::Reverse(r["createdAt"].as_u64().unwrap_or(0)));
    rows
}
pub fn decide_remembered(id: &str, allow: bool, remember: bool) -> Value {
    let mut s = state().lock().unwrap();
    prune(&mut s);
    let Some(c) = s.connections.get_mut(id).filter(|c| c.status == "pending") else {
        return json!({"ok":false,"error":"This connection is no longer waiting."});
    };
    c.status = if allow { "approved" } else { "denied" }.into();
    c.remembered = remember;
    c.permit = allow;
    c.expires = now() + LEASE_MS;
    json!({"ok":true})
}
pub fn revoke(id: &str) -> Value {
    let mut s = state().lock().unwrap();
    let Some(c) = s.connections.get_mut(id) else {
        return json!({"ok":false,"error":"Connection not found."});
    };
    c.status = "cancelled".into();
    c.key.clear();
    c.messages.clear();
    c.replies.clear();
    json!({"ok":true})
}
pub fn revoke_all() {
    let mut s = state().lock().unwrap();
    for c in s.connections.values_mut() {
        c.status = "cancelled".into();
        c.key.clear();
        c.messages.clear();
        c.replies.clear();
    }
}
pub fn deliver(connection: &str, message: &str, scope: &str, mail: &Value) -> Value {
    let mut s = state().lock().unwrap();
    prune(&mut s);
    let Some(c) = s
        .connections
        .get_mut(connection)
        .filter(|c| c.status == "approved")
    else {
        return json!({"ok":false});
    };
    let target = c.target.clone();
    let Some(m) = c.messages.iter_mut().find(|m| m.id == message) else {
        return json!({"ok":false});
    };
    if m.status == "delivered" {
        return json!({"ok":true});
    }
    if scope.len() != 14
        || !scope.bytes().all(|b| b.is_ascii_hexdigit())
        || target.agent_name.is_empty()
        || target.agent_name == "."
        || target.agent_name == ".."
        || target
            .agent_name
            .chars()
            .any(|c| c.is_control() || "/\\:*?\"<>|".contains(c))
        || mail["id"] != format!("{}-{}", connection, message)
        || mail["from"] != connection
        || mail["to"] != target.agent_name
        || mail["type"] != "message"
        || mail.to_string().len() > 32_000
    {
        return json!({"ok":false,"error":"Invalid message delivery."});
    }
    if m.mail.is_none() {
        m.mail = Some(mail.clone());
    }
    let mail = m.mail.as_ref().unwrap().to_string();
    let base = std::path::Path::new(&target.root_path)
        .join(".spale")
        .join("swarms")
        .join(scope);
    let file = format!("{}-{}.json", connection, message);
    let paths = [
        base.join("inbox").join(&target.agent_name).join(&file),
        base.join("transcript").join(&file),
        base.join("nudges")
            .join(format!("{}.txt", target.agent_name)),
    ];
    let result = commit_stages(&mut m.stage, &|stage| {
        let value = if stage == 2 {
            "External message waiting."
        } else {
            &mail
        };
        let path = paths[stage].to_string_lossy();
        if !crate::core::folder_open_to_run(&path) {
            return false;
        }
        let Some(parent) = paths[stage].parent() else {
            return false;
        };
        let temp = paths[stage].with_extension("external-saving");
        std::fs::create_dir_all(parent)
            .and_then(|_| std::fs::write(&temp, value))
            .and_then(|_| std::fs::rename(&temp, &paths[stage]))
            .is_ok()
    });
    if result {
        m.status = "delivered".into();
        m.mail = None;
    }
    json!({"ok":result})
}
fn commit_stages(stage: &mut usize, write: &dyn Fn(usize) -> bool) -> bool {
    while *stage < 3 {
        if !write(*stage) {
            return false;
        }
        *stage += 1;
    }
    true
}
pub fn reply(from: &str, archive: &str, to: &str, message: &str) -> Value {
    let mut s = state().lock().unwrap();
    prune(&mut s);
    let Some(c) = s.connections.get_mut(to).filter(|c| {
        c.status == "approved" && c.target.terminal_id == from && c.target.archive_id == archive
    }) else {
        return json!({"ok":false,"error":"No approved connection to this agent."});
    };
    if c.replies.len() >= MAX_MESSAGES {
        return json!({"ok":false,"error":"Reply inbox full. Wait for the external terminal to read it."});
    }
    c.next_reply += 1;
    c.replies
        .push(json!({"id":c.next_reply,"from":c.target.agent_name,"text":message}));
    json!({"ok":true,"id":c.next_reply})
}
fn failure(code: u16, message: &str) -> (u16, Value) {
    (code, json!({"ok":false,"error":message}))
}
pub fn handle(
    method: &str,
    path: &str,
    query: &str,
    discovery: &str,
    id: &str,
    key: &str,
    body: &str,
) -> (u16, Value) {
    let allowed = crate::swarm_permissions::external_requests_allowed();
    let mut s = state().lock().unwrap();
    prune(&mut s);
    if matches!(path, "/external/agents" | "/external/connect") {
        if !same(&s.discovery, discovery) {
            return failure(404, "Not found.");
        }
        if !allowed {
            return failure(403, "External terminals are blocked in Swarm permissions.");
        }
        if method == "GET" && path == "/external/agents" {
            let targets:Vec<_>=s.targets.iter().filter(|t|alive(t)).map(|t|json!({
                "workspaceId":t.workspace_id,"workspace":t.workspace_name,"path":t.root_path,
                "agentId":t.agent_id,"agent":t.agent_name
            })).collect();
            return (200, json!({"ok":true,"agents":targets}));
        }
        if method != "POST" || path != "/external/connect" {
            return failure(404, "Not found.");
        }
        let Ok(v) = serde_json::from_str::<Value>(body) else {
            return failure(400, "Invalid request.");
        };
        let (Ok(workspace), Ok(agent), Ok(name)) = (
            text(&v, "workspaceId", 240),
            text(&v, "agentId", 240),
            text(&v, "name", 80),
        ) else {
            return failure(400, "Invalid connection details.");
        };
        let Some(target) = s
            .targets
            .iter()
            .find(|t| t.workspace_id == workspace && t.agent_id == agent && alive(t))
            .cloned()
        else {
            return failure(404, "Agent is no longer available.");
        };
        let time = now();
        s.request_times.retain(|t| time.saturating_sub(*t) < 60_000);
        if s.request_times.len() >= 5 {
            return failure(429, "Too many connection requests. Wait one minute.");
        }
        s.connections
            .retain(|_, c| matches!(c.status.as_str(), "pending" | "approved" | "denied"));
        if s.connections.len() >= MAX_CONNECTIONS {
            return failure(429, "Too many connections. Review Swarm permissions.");
        }
        let (Ok(id), Ok(key)) = (nonce(), nonce()) else {
            return failure(503, "Secure connection unavailable.");
        };
        let id = format!("external-{}", &id[..32]);
        s.request_times.push(time);
        s.connections.insert(
            id.clone(),
            Connection {
                id: id.clone(),
                key: key.clone(),
                name,
                target,
                status: "pending".into(),
                created: time,
                expires: time + PENDING_MS,
                messages: Vec::new(),
                replies: Vec::new(),
                next_reply: 0,
                rate_at: time,
                rate_count: 0,
                remembered: false,
                permit: false,
            },
        );
        return (200, json!({"ok":true,"id":id,"key":key,"status":"pending"}));
    }
    let Some(c) = s.connections.get_mut(id).filter(|c| same(&c.key, key)) else {
        return failure(404, "Connection ended or not found.");
    };
    if method == "GET" && path == "/external/status" {
        if let Some(id) = query.strip_prefix("message=") {
            return c
                .messages
                .iter()
                .find(|m| m.id == id)
                .map(|m| {
                    (
                        200,
                        json!({"ok":true,"message":{"id":m.id,"status":m.status}}),
                    )
                })
                .unwrap_or_else(|| failure(404, "Message not found."));
        }
        return (200, json!({"ok":true,"connection":public_connection(c)}));
    }
    if method == "POST" && path == "/external/request" {
        if !allowed {
            return failure(403, "External terminals are blocked.");
        }
        if c.status == "pending" {
            return (200, json!({"ok":true,"status":"pending"}));
        }
        if c.status == "denied" && c.remembered {
            return failure(403, "Operator blocked this connection for this session.");
        }
        if c.status == "approved" && (c.remembered || c.permit) {
            return (200, json!({"ok":true,"status":"approved"}));
        }
        if c.messages.iter().any(|m| m.status == "queued") {
            return failure(409, "Wait for the previous message to be delivered.");
        }
        if now().saturating_sub(c.created) < 10_000 {
            return failure(429, "Wait before asking again.");
        }
        c.status = "pending".into();
        c.created = now();
        c.expires = now() + PENDING_MS;
        return (200, json!({"ok":true,"status":"pending"}));
    }
    if c.status != "approved" {
        return failure(403, "Waiting for Operator approval. No access granted.");
    }
    if !allowed {
        return failure(403, "External terminals are blocked.");
    }
    if method == "POST" && path == "/external/send" {
        let Ok(v) = serde_json::from_str::<Value>(body) else {
            return failure(400, "Invalid message.");
        };
        let Ok(id) = text(&v, "id", 64) else {
            return failure(400, "Message ID required.");
        };
        if !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return failure(400, "Invalid message ID.");
        }
        let Some(raw) = v["text"]
            .as_str()
            .filter(|t| !t.trim().is_empty() && t.len() <= 16_000)
        else {
            return failure(400, "Message must be 1 to 16000 bytes.");
        };
        let text = crate::agentbus::sanitize(raw);
        if text.trim().is_empty() || raw.chars().count() > 4000 {
            return failure(400, "Message must be 1 to 4000 characters.");
        }
        if let Some(old) = c.messages.iter().find(|m| m.id == id) {
            if old.text != text {
                return failure(409, "Message ID already used.");
            }
            return (200, json!({"ok":true,"id":old.id,"status":old.status}));
        }
        if !c.remembered && !c.permit {
            return failure(403, "One-message allowance used. Request approval again.");
        }
        let time = now();
        if time.saturating_sub(c.rate_at) >= 60_000 {
            c.rate_at = time;
            c.rate_count = 0;
        }
        if c.rate_count >= 10 {
            return failure(429, "Wait before sending another message.");
        }
        if c.messages.len() >= MAX_RECEIPTS {
            return failure(429, "Connection message limit reached. Connect again.");
        }
        if c.messages.iter().filter(|m| m.status == "queued").count() >= MAX_MESSAGES {
            return failure(429, "Messages are waiting for delivery.");
        }
        c.permit = false;
        c.rate_count += 1;
        c.messages.push(Message {
            id: id.clone(),
            text,
            status: "queued".into(),
            stage: 0,
            mail: None,
        });
        return (200, json!({"ok":true,"id":id,"status":"queued"}));
    }
    if method == "GET" && path == "/external/inbox" {
        let since = query
            .strip_prefix("since=")
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0)
            .min(c.next_reply);
        c.replies.retain(|m| m["id"].as_u64().unwrap_or(0) > since);
        return (200, json!({"ok":true,"messages":c.replies}));
    }
    failure(404, "Not found.")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;
    static TEST: Mutex<()> = Mutex::new(());
    struct Fixture {
        id: String,
        key: String,
        target: Target,
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            crate::agentbus::unregister(&self.target.terminal_id);
            *state().lock().unwrap() = State::default();
        }
    }
    fn fixture() -> Fixture {
        let target = Target {
            workspace_id: "ws".into(),
            workspace_name: "My workspace".into(),
            root_path: "fixture-root".into(),
            agent_id: "coordinator".into(),
            agent_name: "Coordinator 1".into(),
            terminal_id: "external-test-cli".into(),
            archive_id: "external-test-generation".into(),
        };
        crate::agentbus::begin_generation(&target.terminal_id, &target.archive_id);
        crate::agentbus::register(
            &target.terminal_id,
            &target.agent_name,
            "fixture",
            &target.root_path,
        );
        *state().lock().unwrap() = State {
            discovery: "fixture-discovery-secret".into(),
            ..State::default()
        };
        assert_eq!(sync(&json!([target]))["ok"], true);
        let (code, r) = handle(
            "POST",
            "/external/connect",
            "",
            "fixture-discovery-secret",
            "",
            "",
            &json!({"workspaceId":"ws","agentId":"coordinator","name":"External Codex"})
                .to_string(),
        );
        assert_eq!(code, 200);
        Fixture {
            id: r["id"].as_str().unwrap().into(),
            key: r["key"].as_str().unwrap().into(),
            target,
        }
    }
    impl Fixture {
        fn call(&self, method: &str, path: &str, body: Value) -> (u16, Value) {
            handle(method, path, "", "", &self.id, &self.key, &body.to_string())
        }
        fn approve(&self, remember: bool) {
            assert_eq!(decide_remembered(&self.id, true, remember)["ok"], true);
        }
        fn send(&self, id: &str, text: &str) -> (u16, Value) {
            self.call("POST", "/external/send", json!({"id":id,"text":text}))
        }
        fn age(&self) {
            state()
                .lock()
                .unwrap()
                .connections
                .get_mut(&self.id)
                .unwrap()
                .created = now() - 11_000;
        }
    }
    #[test]
    fn discovery_and_pending_connection_do_not_grant_message_or_tool_access() {
        let _lock = TEST.lock().unwrap();
        let f = fixture();
        assert_eq!(
            handle("GET", "/external/agents", "", "wrong", "", "", "").0,
            404
        );
        let list = handle(
            "GET",
            "/external/agents",
            "",
            "fixture-discovery-secret",
            "",
            "",
            "",
        )
        .1;
        assert_eq!(list["agents"][0]["agent"], "Coordinator 1");
        for forbidden in [
            "archiveId",
            "terminalId",
            "discovery",
            "key",
            "token",
            "secret",
        ] {
            assert!(!list.to_string().contains(forbidden));
        }
        assert_eq!(f.send("m1", "hello").0, 403);
        for path in [
            "/external/approve",
            "/external/settings",
            "/external/files",
            "/external/exec",
            "/external/accounts",
            "/external/billing",
            "/external/api-keys",
            "/external/source",
        ] {
            assert_ne!(f.call("POST", path, json!({"allow":true})).0, 200);
        }
        assert_eq!(
            f.call("GET", "/external/status", Value::Null).1["connection"]["status"],
            "pending"
        );
        assert_eq!(
            handle("GET", "/external/status", "", "", &f.id, "wrong", "").0,
            404
        );
        for value in [
            &f.key,
            "fixture-discovery-secret",
            "external-test-generation",
            "fixture-root",
        ] {
            assert!(!snapshot().to_string().contains(value));
        }
    }
    #[test]
    fn one_message_allowance_is_idempotent_and_reply_is_bound_to_one_agent() {
        let _lock = TEST.lock().unwrap();
        let f = fixture();
        f.approve(false);
        for path in ["/external/accounts","/external/billing","/external/api-keys","/external/source"] {
            assert_ne!(f.call("GET",path,Value::Null).0,200);
            assert_ne!(f.call("POST",path,json!({"action":"read"})).0,200);
        }
        assert_eq!(f.send("m1", "hello").0, 200);
        assert_eq!(f.send("m1", "hello").0, 200);
        assert_eq!(f.send("m1", "changed").0, 409);
        assert_eq!(f.send("m2", "next").0, 403);
        assert_eq!(
            sync(&json!([f.target]))["messages"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            reply("sibling", &f.target.archive_id, &f.id, "wrong")["ok"],
            false
        );
        assert_eq!(
            reply(&f.target.terminal_id, "old-generation", &f.id, "wrong")["ok"],
            false
        );
        assert_eq!(
            reply(&f.target.terminal_id, &f.target.archive_id, &f.id, "reply")["ok"],
            true
        );
        assert_eq!(
            f.call("GET", "/external/inbox", Value::Null).1["messages"][0]["text"],
            "reply"
        );
        assert!(
            handle("GET", "/external/inbox", "since=1", "", &f.id, &f.key, "").1["messages"]
                .as_array()
                .unwrap()
                .is_empty()
        );
    }
    #[test]
    fn remembered_yes_and_no_apply_only_to_this_connection() {
        let _lock = TEST.lock().unwrap();
        let f = fixture();
        f.approve(true);
        assert_eq!(f.send("m1", "one").0, 200);
        assert_eq!(f.send("m2", "two").0, 200);
        assert_eq!(
            f.call("GET", "/external/status", Value::Null).1["connection"]["remembered"],
            true
        );
        revoke(&f.id);
        assert_eq!(f.send("m3", "three").0, 404);
        drop(f);
        let f = fixture();
        assert_eq!(decide_remembered(&f.id, false, true)["ok"], true);
        f.age();
        assert_eq!(f.call("POST", "/external/request", json!({})).0, 403);
        assert_eq!(f.send("m1", "one").0, 403);
        drop(f);
        let f = fixture();
        assert_eq!(decide_remembered(&f.id, false, false)["ok"], true);
        f.age();
        assert_eq!(
            f.call("POST", "/external/request", json!({})).1["status"],
            "pending"
        );
        assert_eq!(f.send("m1", "one").0, 403);
        f.approve(false);
        assert_eq!(f.send("m1", "one").0, 200);
    }
    #[test]
    fn closing_workspace_or_replacing_native_generation_revokes_capabilities() {
        let _lock = TEST.lock().unwrap();
        let f = fixture();
        f.approve(true);
        sync(&json!([]));
        assert_eq!(f.send("m1", "closed").0, 404);
        assert_eq!(
            reply(&f.target.terminal_id, &f.target.archive_id, &f.id, "late")["ok"],
            false
        );
        drop(f);
        let f = fixture();
        f.approve(true);
        crate::agentbus::begin_generation(&f.target.terminal_id, "replacement");
        assert_eq!(f.send("m1", "stale").0, 404);
        drop(f);
        let f = fixture();
        crate::agentbus::unregister(&f.target.terminal_id);
        assert_eq!(decide_remembered(&f.id, true, true)["ok"], false);
    }
    #[test]
    fn expired_or_revoked_connections_never_reopen_by_request() {
        let _lock = TEST.lock().unwrap();
        let f = fixture();
        f.approve(true);
        state()
            .lock()
            .unwrap()
            .connections
            .get_mut(&f.id)
            .unwrap()
            .expires = 0;
        assert_eq!(f.call("POST", "/external/request", json!({})).0, 404);
        drop(f);
        let f = fixture();
        f.approve(true);
        revoke_all();
        assert_eq!(f.call("GET", "/external/status", Value::Null).0, 404);
    }
    #[test]
    fn messages_rates_and_receipts_are_bounded_without_replaying_evicted_ids() {
        let _lock = TEST.lock().unwrap();
        let f = fixture();
        f.approve(true);
        assert_eq!(f.send("../escape", "hello").0, 400);
        assert_eq!(f.send("huge", &"a".repeat(4001)).0, 400);
        for i in 0..10 {
            assert_eq!(f.send(&format!("m{i}"), "hello").0, 200);
        }
        assert_eq!(f.send("rate", "hello").0, 429);
        for i in 10..MAX_MESSAGES {
            state()
                .lock()
                .unwrap()
                .connections
                .get_mut(&f.id)
                .unwrap()
                .rate_at = 0;
            assert_eq!(f.send(&format!("m{i}"), "hello").0, 200);
        }
        state()
            .lock()
            .unwrap()
            .connections
            .get_mut(&f.id)
            .unwrap()
            .rate_at = 0;
        assert_eq!(f.send("queue-full", "hello").0, 429);
        for m in &mut state()
            .lock()
            .unwrap()
            .connections
            .get_mut(&f.id)
            .unwrap()
            .messages
        {
            m.status = "delivered".into();
        }
        for i in MAX_MESSAGES..MAX_RECEIPTS {
            state()
                .lock()
                .unwrap()
                .connections
                .get_mut(&f.id)
                .unwrap()
                .rate_at = 0;
            assert_eq!(f.send(&format!("m{i}"), "hello").0, 200);
            state()
                .lock()
                .unwrap()
                .connections
                .get_mut(&f.id)
                .unwrap()
                .messages
                .last_mut()
                .unwrap()
                .status = "delivered".into();
        }
        assert_eq!(f.send("receipt-full", "hello").0, 429);
        assert_eq!(f.send("m0", "hello").1["status"], "delivered");
        for path in [
            "/external/approve",
            "/external/settings",
            "/external/files",
            "/external/exec",
        ] {
            assert_eq!(f.call("POST", path, json!({"allow":true})).0, 404);
        }
        for _ in 0..MAX_MESSAGES {
            assert_eq!(
                reply(&f.target.terminal_id, &f.target.archive_id, &f.id, "r")["ok"],
                true
            );
        }
        assert_eq!(
            reply(
                &f.target.terminal_id,
                &f.target.archive_id,
                &f.id,
                "overflow"
            )["ok"],
            false
        );
    }
    #[test]
    fn delivery_retry_does_not_recreate_an_inbox_file_after_consumption() {
        let stages = std::cell::RefCell::new(Vec::new());
        let mut stage = 0;
        assert!(!commit_stages(&mut stage, &|s| {
            stages.borrow_mut().push(s);
            s != 1
        }));
        assert_eq!(stage, 1);
        assert!(commit_stages(&mut stage, &|s| {
            stages.borrow_mut().push(s);
            true
        }));
        assert_eq!(*stages.borrow(), vec![0, 1, 1, 2]);
        assert!(commit_stages(&mut stage, &|_| panic!("already delivered")));
    }
}

#[cfg(test)]
mod native_round_trip {
    use super::*;
    use std::process::Command;
    fn hidden(command: &mut Command) {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
    }
    #[test]
    fn real_local_cli_mailbox_reply_and_shutdown() {
        let folder =
            std::env::temp_dir().join(format!("spale-external-native-{}", crate::core::new_uuid()));
        std::fs::create_dir_all(&folder).unwrap();
        let profile = folder.join("profile");
        let mut command = Command::new(std::env::current_exe().unwrap());
        command
            .args([
                "--exact",
                "external_agents::native_round_trip::isolated_child",
                "--ignored",
                "--nocapture",
            ])
            .env("APPDATA", &profile)
            .env("SPALE_EXTERNAL_TEST_ROOT", &folder);
        hidden(&mut command);
        let output = command.output().unwrap();
        assert!(
            output.status.success(),
            "isolated native round trip failed: {} {}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        let port = std::fs::read_to_string(folder.join("port.txt"))
            .unwrap()
            .parse::<u16>()
            .unwrap();
        assert!(
            std::net::TcpStream::connect(("127.0.0.1", port)).is_err(),
            "bus must stop when its owning process exits"
        );
    }
    #[test]
    #[ignore = "Run only through real_local_cli_mailbox_reply_and_shutdown with an isolated profile"]
    fn isolated_child() {
        let root = std::path::PathBuf::from(
            std::env::var("SPALE_EXTERNAL_TEST_ROOT").expect("isolated test root required"),
        );
        assert_eq!(crate::core::app_data_root(), root.join("profile"));
        let workspace = root.join("workspace");
        std::fs::create_dir_all(&workspace).unwrap();
        crate::schema::ensure_app_database().unwrap();
        let port = crate::agentbus::start(
            |_, _, _| panic!("external transport must not type into a shell"),
            |_, _| {},
        );
        assert_ne!(port, 0);
        std::fs::write(root.join("port.txt"), port.to_string()).unwrap();
        crate::agentbus::begin_generation("native-target", "native-generation");
        crate::agentbus::register(
            "native-target",
            "Coordinator 1",
            "fixture",
            &workspace.to_string_lossy(),
        );
        let target = json!({"workspaceId":"native-workspace","workspaceName":"Native workspace","rootPath":workspace.to_string_lossy(),
            "agentId":"native-agent","agentName":"Coordinator 1","terminalId":"native-target","archiveId":"native-generation"});
        sync(&json!([target]));
        let run = |args: &[&str]| {
            let mut command = Command::new("node");
            command.arg(helper_path()).args(args);
            hidden(&mut command);
            let output = command.output().unwrap();
            let value = serde_json::from_slice::<Value>(&output.stdout)
                .expect("helper must emit compact JSON");
            (output.status.success(), value)
        };
        let (ok, list) = run(&[
            "list",
            "--workspace",
            "native-workspace",
            "--agent",
            "Coordinator 1",
        ]);
        assert!(ok);
        assert_eq!(list["agents"].as_array().unwrap().len(), 1);
        let (ok, connection) = run(&[
            "connect",
            "--workspace",
            "native-workspace",
            "--agent",
            "native-agent",
            "--name",
            "Outside test CLI",
        ]);
        assert!(ok);
        assert_eq!(connection["status"], "pending");
        assert!(connection["key"].is_null());
        let file = connection["session"].as_str().unwrap();
        let id = requests()[0]["id"].as_str().unwrap().to_owned();
        let body = root.join("message.txt");
        std::fs::write(&body, "External hello").unwrap();
        let args = [
            "send",
            "--session",
            file,
            "--body-file",
            body.to_str().unwrap(),
            "--id",
            "native-message",
        ];
        assert!(!run(&args).0, "pending caller cannot send");
        assert_eq!(
            crate::swarm_permissions::decide_remembered(&id, true, crate::swarm_permissions::Scope::Session)["ok"],
            true
        );
        assert!(run(&args).0);
        let queued = sync(&json!([target]));
        assert_eq!(queued["messages"].as_array().unwrap().len(), 1);
        let mail = json!({"id":format!("{id}-native-message"),"from":id,"to":"Coordinator 1","type":"message","body":"External hello","timestamp":"1","sig":"test-signature"});
        let scope = "0123456789abcd";
        assert_eq!(
            deliver(&id, "native-message", "../outside", &mail)["ok"],
            false
        );
        assert_eq!(deliver(&id, "native-message", scope, &mail)["ok"], true);
        let base = workspace.join(".spale").join("swarms").join(scope);
        let name = format!("{id}-native-message.json");
        let inbox = base.join("inbox").join("Coordinator 1").join(&name);
        assert_eq!(
            serde_json::from_str::<Value>(&std::fs::read_to_string(&inbox).unwrap()).unwrap(),
            mail
        );
        let (ok, receipt) = run(&["status", "--session", file, "--id", "native-message"]);
        assert!(ok);
        assert_eq!(receipt["status"], "delivered");
        assert!(base.join("transcript").join(&name).is_file());
        assert!(base.join("nudges").join("Coordinator 1.txt").is_file());
        assert!(crate::core::contains_public(&workspace, &inbox));
        std::fs::remove_file(&inbox).unwrap();
        assert_eq!(deliver(&id, "native-message", scope, &mail)["ok"], true);
        assert!(!inbox.exists(), "retry must not duplicate consumed mail");
        let mut reply = Command::new("node");
        reply
            .arg(crate::agentbus::helper_path())
            .args(["send", &id, "Native reply"])
            .envs(crate::agentbus::env_for("native-target"));
        hidden(&mut reply);
        let result = reply.output().unwrap();
        assert!(result.status.success());
        let (ok, inbox) = run(&["wait", "--session", file, "--timeout", "1"]);
        assert!(ok);
        assert_eq!(inbox["messages"][0]["text"], "Native reply");
        crate::agentbus::unregister_generation("native-target", "native-generation");
        assert!(
            !run(&args).0,
            "closed agent must revoke the outside connection"
        );
    }
}

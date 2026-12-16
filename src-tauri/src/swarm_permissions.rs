use serde_json::{json, Value};
use std::sync::{Mutex, OnceLock};
use std::collections::{BTreeMap, BTreeSet};
use serde::{Serialize, Deserialize};

const MAX_PENDING: usize = 32;
const MAX_HISTORY: usize = 120;
#[derive(Clone, Default, Serialize, Deserialize)]
struct State {
    revision: u64,
    values: BTreeMap<String, String>,
    requests: Vec<Value>,
    /// What one agent may do without being asked about again while its session lasts: its terminal, that session, and
    /// the action. Never written down, so closing the agent or restarting the app ends it.
    #[serde(skip)]
    granted: BTreeSet<(String, String, String)>,
}
/// How far the person's yes to an action goes.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Scope { Once, Session, Always }
impl Scope {
    /// `true` is what a version before the choice of three said for "remember this session".
    pub fn of(answer: &Value) -> Scope {
        match answer.as_str() {
            Some("always") => Scope::Always,
            Some("session") => Scope::Session,
            _ if answer == true => Scope::Session,
            _ => Scope::Once,
        }
    }
}
fn path() -> std::path::PathBuf {
    #[cfg(test)]
    { std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join(format!("swarm-permissions-test-{}.json", std::process::id())) }
    #[cfg(not(test))]
    { crate::core::user_data_path().join("swarm-permissions.json") }
}
fn definitions() -> &'static Vec<Value> {
    static C: OnceLock<Vec<Value>> = OnceLock::new();
    C.get_or_init(|| serde_json::from_str(include_str!("../../src/shared/swarm-permissions.json")).expect("permission catalogue"))
}
fn state() -> &'static Mutex<State> {
    static S: OnceLock<Mutex<State>> = OnceLock::new();
    S.get_or_init(|| {
        let mut s: State = std::fs::read(path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        for r in &mut s.requests {
            if r["status"] == "pending" { r["status"] = json!("cancelled"); }
        }
        Mutex::new(s)
    })
}
fn persist(s: &State) -> Result<(), &'static str> {
    let file = path();
    let parent = file.parent().ok_or("Could not save permissions.")?;
    std::fs::create_dir_all(parent).map_err(|_| "Could not save permissions.")?;
    let tmp = file.with_extension("json.tmp");
    let bytes = serde_json::to_vec(s).map_err(|_| "Could not save permissions.")?;
    std::fs::write(&tmp, bytes).and_then(|_| std::fs::rename(&tmp, &file)).map_err(|_| "Could not save permissions.")
}
fn valid(key: &str, value: &str) -> bool {
    definitions().iter().any(|d| d["key"] == key && d["options"].as_array().is_some_and(|o| o.iter().any(|v| v["value"] == value)))
}
fn current(s: &State, key: &str) -> String {
    if let Some(d) = definitions().iter().find(|d| d["key"] == key) {
        if let Some(field) = d["resource"].as_str() {
            let v = crate::core::read_settings(crate::data::current_user_id());
            if let Some(v) = v["performance"].get(field) {
                let out = v.as_str().map(str::to_owned).unwrap_or_else(|| v.to_string());
                if valid(key, &out) { return out; }
            }
        }
        if let Some(field) = d["setting"].as_str() {
            let v = crate::core::read_settings(crate::data::current_user_id());
            if let Some(v) = v[field].as_str().filter(|v| valid(key, v)) { return v.to_string(); }
        }
        if let Some(v) = s.values.get(key).filter(|v| valid(key, v)) { return v.clone(); }
        return d["default"].as_str().unwrap_or("ask").to_string();
    }
    "ask".into()
}
fn view(s: &State) -> Value {
    let values: BTreeMap<_,_> = definitions().iter().filter_map(|d| d["key"].as_str()).map(|k| (k, current(s,k))).collect();
    let mut requests: Vec<_> = s.requests.iter().rev().map(|r| json!({
        "id":r["id"],"kind":r["kind"],"from":r["from"],"archive":r["archive"],
        "key":r["key"],"value":r["value"],"target":r["target"],"status":r["status"],
        "createdAt":r["createdAt"],"previous":r["previous"]
    })).collect();
    requests.extend(crate::external_agents::requests());
    requests.sort_by_key(|r| std::cmp::Reverse(r["createdAt"].as_u64().unwrap_or(0)));
    json!({"revision":s.revision,"values":values,"requests":requests,"connection":crate::agentbus::connection_status(),"external":crate::external_agents::snapshot()})
}
pub fn snapshot() -> Value {
    let mut s = state().lock().unwrap();
    let mut changed = false;
    for r in &mut s.requests {
        if r["status"] == "pending" && !crate::agentbus::generation_is_current(r["from"].as_str().unwrap_or(""),r["archive"].as_str().unwrap_or("")) {
            r["status"] = json!("cancelled"); changed = true;
        }
    }
    if changed { let _ = persist(&s); }
    s.granted.retain(|(from, archive, _)| crate::agentbus::generation_is_current(from, archive));
    view(&s)
}
fn apply(s: &mut State, key: &str, value: &str) -> Result<(), &'static str> {
    if !valid(key,value) { return Err("Unknown permission or setting."); }
    let definition = definitions().iter().find(|d| d["key"] == key).unwrap();
    if let Some(field) = definition["resource"].as_str() {
        let value = match value { "true" => json!(true), "false" => json!(false), v => json!(v) };
        let patch = json!({field:value});
        if crate::project::save_settings(&json!({"performance":patch})) != json!(true) { return Err("Could not save the resource setting."); }
        crate::resource::configure(&patch);
    } else if let Some(field) = definition["setting"].as_str() {
        if crate::project::save_settings(&json!({field:value})) != json!(true) { return Err("Could not save the memory setting."); }
    } else {
        s.values.insert(key.into(),value.into());
    }
    if key=="external.connections" && value=="deny" { crate::external_agents::revoke_all(); }
    s.revision += 1;
    Ok(())
}
fn external_setting(key: &str) -> bool {
    definitions().iter().any(|d| d["key"] == key && (d["resource"].is_string() || d["setting"].is_string()))
}
fn rollback_external(key: &str, value: &str) -> bool {
    if !external_setting(key) { return true; }
    apply(&mut State::default(), key, value).is_ok()
}
pub fn update(key: &str, value: &str, revision: u64) -> Value {
    let mut guard = state().lock().unwrap();
    if guard.revision != revision { return json!({"ok":false,"error":"Settings changed. Review the current value and try again."}); }
    let previous = current(&guard,key);
    let mut next = guard.clone();
    if let Err(e) = persist(&next).and_then(|_| apply(&mut next,key,value)) { return json!({"ok":false,"error":e}); }
    if let Err(e) = persist(&next) {
        if rollback_external(key,&previous) { return json!({"ok":false,"error":e}); }
        *guard = next;
        return json!({"ok":true,"snapshot":view(&guard),"warning":"The native setting changed, but its decision history could not be saved. Check available storage."});
    }
    *guard = next;
    json!({"ok":true,"snapshot":view(&guard)})
}

fn enqueue(s: &mut State, from: &str, archive: &str, kind: &str, key: &str, value: &str, target: &str, payload: Value) -> Result<Value,&'static str> {
    if from.is_empty() || archive.is_empty() { return Err("Unknown agent session."); }
    if let Some(old) = s.requests.iter().find(|r| r["status"] == "pending" && r["from"] == from && r["archive"] == archive && r["kind"] == kind && r["key"] == key && r["value"] == value && r["payload"] == payload) {
        return Ok(json!({"ok":true,"status":"pending","requestId":old["id"],"message":"Waiting for Operator approval. Keep this request ID; do not repeat the request."}));
    }
    if s.requests.iter().filter(|r| r["status"] == "pending" && r["from"] == from).count() >= 4 { return Err("Four requests are already waiting for this agent. Wait for the Operator."); }
    if s.requests.iter().filter(|r| r["status"] == "pending").count() >= MAX_PENDING { return Err("The Operator request queue is full. Wait for the pending decisions."); }
    let mut bytes = [0u8;16]; getrandom::fill(&mut bytes).map_err(|_| "Could not create a permission request.")?;
    let id: String = bytes.iter().map(|b|format!("{b:02x}")).collect();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
    s.requests.push(json!({"id":id,"kind":kind,"key":key,"value":value,"target":target,"payload":payload,
        "from":from,"archive":archive,"status":"pending","createdAt":now,"revision":s.revision,"previous":current(s,key)}));
    while s.requests.len() > MAX_HISTORY {
        if let Some(i) = s.requests.iter().position(|r|r["status"] != "pending") { s.requests.remove(i); } else { break; }
    }
    Ok(json!({"ok":true,"status":"pending","requestId":id,"message":"Waiting for Operator approval. The requested permission has NOT changed. Continue independent work. Use permissions status with this request ID to read the decision."}))
}
pub fn request(from: &str, archive: &str, payload: &Value) -> Result<Value,&'static str> {
    let key = payload["key"].as_str().unwrap_or("");
    let value = payload["value"].as_str().unwrap_or("");
    if !valid(key,value) { return Err("Unknown permission or setting. Use permissions list."); }
    let mut guard = state().lock().unwrap();
    let mut next = guard.clone();
    let out = enqueue(&mut next,from,archive,"setting",key,value,"",Value::Null)?;
    persist(&next)?;
    *guard = next;
    Ok(out)
}
pub fn list() -> Value { json!({"catalogue":definitions(),"values":snapshot()["values"],"changesRequireOperator":true}) }
pub fn status(from: &str, archive: &str, id: &str) -> Value {
    let _ = snapshot();
    let s = state().lock().unwrap();
    s.requests.iter().find(|r|r["id"] == id && r["from"] == from && r["archive"] == archive)
        .map(|r| json!({"ok":true,"requestId":r["id"],"status":r["status"],"key":r["key"],"value":r["value"]}))
        .unwrap_or_else(||json!({"ok":false,"error":"Request not found for this agent session."}))
}
pub fn gate(from: &str, archive: &str, payload: &Value) -> Result<Option<Value>, &'static str> {
    let action = payload["action"].as_str().unwrap_or("");
    let key = format!("workspace.{action}");
    let mut guard = state().lock().unwrap();
    let policy = current(&guard,&key);
    if policy == "deny" { return Err("Blocked by Operator settings. Request a permission change; never edit the permission file."); }
    if policy == "allow" || guard.granted.contains(&(from.into(), archive.into(), key.clone())) { return Ok(None); }
    let target = match action {
        "spawn" => format!("{} agent(s): {}",payload["count"].as_u64().unwrap_or(1),payload["cli"].as_str().unwrap_or("")),
        "layout" => format!("{} terminal tiles",payload["count"].as_u64().unwrap_or(1)),
        "close" => format!("Terminal {}",payload["terminalId"].as_str().unwrap_or("")),
        _ => payload["url"].as_str().or(payload["path"].as_str()).unwrap_or("").to_string(),
    };
    let mut next = guard.clone();
    let out = enqueue(&mut next,from,archive,"action",&key,"once",&target,payload.clone())?;
    persist(&next)?;
    *guard = next;
    Ok(Some(out))
}
pub fn ask_again(from: &str, archive: &str, payload: &Value) -> Result<Value, &'static str> {
    let key = format!("workspace.{}", payload["action"].as_str().unwrap_or(""));
    let mut guard = state().lock().unwrap();
    if current(&guard,&key) == "deny" { return Err("Blocked by Operator settings."); }
    let mut next = guard.clone();
    let out = enqueue(&mut next,from,archive,"action",&key,"once",payload["url"].as_str().unwrap_or(""),payload.clone())?;
    persist(&next)?;
    *guard = next;
    Ok(out)
}
pub fn blocks(key: &str) -> bool {
    current(&state().lock().unwrap(),key) == "deny"
}
pub fn status_of(id: &str) -> Option<String> {
    state().lock().unwrap().requests.iter().find(|r| r["id"] == id).and_then(|r| r["status"].as_str().map(str::to_string))
}
pub fn external_requests_allowed() -> bool {
    current(&state().lock().unwrap(),"external.connections") != "deny"
}
#[cfg(test)]
pub fn decide(id: &str, allow: bool) -> Value { decide_remembered(id,allow,Scope::Once) }
pub fn decide_remembered(id: &str, allow: bool, scope: Scope) -> Value {
    if id.starts_with("external-") {
        let result=crate::external_agents::decide_remembered(id,allow,scope != Scope::Once);
        return if result["ok"]==true {json!({"ok":true,"snapshot":snapshot()})} else {result};
    }
    decide_for(&mut state().lock().unwrap(), id, allow, scope, &crate::agentbus::generation_is_current, &persist)
}
#[cfg(test)]
fn decide_in(guard: &mut State, id: &str, allow: bool, owns: &dyn Fn(&str,&str)->bool, save: &dyn Fn(&State)->Result<(), &'static str>) -> Value {
    decide_for(guard, id, allow, Scope::Once, owns, save)
}
fn decide_for(guard: &mut State, id: &str, allow: bool, scope: Scope, owns: &dyn Fn(&str,&str)->bool, save: &dyn Fn(&State)->Result<(), &'static str>) -> Value {
    let Some(index) = guard.requests.iter().position(|r|r["id"] == id && r["status"] == "pending") else {
        return json!({"ok":false,"error":"This request has already been answered or cancelled."});
    };
    let r = guard.requests[index].clone();
    if !owns(r["from"].as_str().unwrap_or(""),r["archive"].as_str().unwrap_or("")) {
        guard.requests[index]["status"] = json!("cancelled"); let _ = save(guard);
        return json!({"ok":false,"error":"The agent session changed. Nothing was approved."});
    }
    if allow && r["payload"]["action"] == "close"
        && !owns(r["payload"]["terminalId"].as_str().unwrap_or(""),r["payload"]["targetArchiveId"].as_str().unwrap_or("")) {
        guard.requests[index]["status"] = json!("cancelled"); let _ = save(guard);
        return json!({"ok":false,"error":"The target terminal changed. Nothing was closed."});
    }
    if allow && (r["kind"] == "action" || r["kind"] == "storage")
        && current(guard,r["key"].as_str().unwrap_or("")) == "deny" {
        guard.requests[index]["status"] = json!("cancelled"); let _ = save(guard);
        return json!({"ok":false,"error":"This action is now blocked in Swarm permissions. Nothing was approved."});
    }
    let mut next = guard.clone();
    if allow && r["kind"] == "setting" {
        let key = r["key"].as_str().unwrap_or("");
        if r["previous"] != current(&guard,key) {
            next.requests[index]["status"] = json!("cancelled"); let _ = save(&next); *guard=next;
            return json!({"ok":false,"error":"This setting changed after the request. Ask the agent to request it again."});
        }
        if let Err(e) = apply(&mut next,key,r["value"].as_str().unwrap_or("")) { return json!({"ok":false,"error":e}); }
    }
    if allow && r["kind"] == "action" {
        let key = r["key"].as_str().unwrap_or("").to_string();
        match scope {
            Scope::Once => {}
            Scope::Session => { next.granted.insert((r["from"].as_str().unwrap_or("").into(), r["archive"].as_str().unwrap_or("").into(), key)); }
            Scope::Always => if let Err(e) = apply(&mut next, &key, "allow") { return json!({"ok":false,"error":e}); },
        }
    }
    if allow && r["kind"] == "storage" && !crate::core::folder_open_to_run(r["target"].as_str().unwrap_or("")) {
        return json!({"ok":false,"error":"Folder access has not been approved."});
    }
    next.requests[index]["status"] = json!(if allow {"approved"} else {"denied"});
    if let Err(e) = save(&next) {
        if allow && r["kind"] == "setting" && !rollback_external(r["key"].as_str().unwrap_or(""),r["previous"].as_str().unwrap_or("")) {
            *guard=next;
            return json!({"ok":true,"snapshot":view(guard),"warning":"The native setting changed, but its decision history could not be saved. Check available storage."});
        }
        return json!({"ok":false,"error":e});
    }
    *guard=next;
    json!({"ok":true,"snapshot":view(&guard),"action":if allow && r["kind"] == "action" { r["payload"].clone() } else { Value::Null }})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn catalogue_rejects_code_and_unknown_values() {
        assert!(valid("cli.mode","skip"));
        assert!(!valid("cli.mode","skip; whoami"));
        assert!(!valid("changesRequireOperator","false"));
        assert!(!valid("workspace.browser","yes"));
        let keys: std::collections::HashSet<_> = definitions().iter().map(|d|d["key"].as_str().unwrap()).collect();
        assert_eq!(keys.len(),definitions().len());
    }
    #[test] fn account_billing_credentials_and_code_are_not_agent_permissions() {
        for key in ["account.session", "account.password", "billing.plan", "billing.refund", "stripe.secret", "api.key", "auth.token", "server.source", "settings.read"] {
            for value in ["allow","true","read","export"] { assert!(!valid(key,value),"{key}"); }
        }
    }
    #[test] fn blocked_action_cannot_use_an_older_pending_approval() {
        let mut s=State::default();
        let id=pending(&mut s,"claude","action","workspace.browser","once",json!({"action":"browser","url":"https://example.com"}));
        s.values.insert("workspace.browser".into(),"deny".into());
        let result=decide_in(&mut s,&id,true,&|_,_|true,&|_|Ok(()));
        assert_eq!(result["ok"],false);
        assert!(result["action"].is_null());
        assert_eq!(s.requests[0]["status"],"cancelled");
    }
    #[test] fn user_projection_never_contains_action_payload() {
        let s=State { requests:vec![json!({"payload":{"command":"SECRET_CODE()"},"reason":"SECRET_CODE()","kind":"action"})], ..State::default() };
        assert!(!view(&s).to_string().contains("SECRET_CODE"));
    }
    fn pending(s: &mut State, from: &str, kind: &str, key: &str, value: &str, payload: Value) -> String {
        enqueue(s,from,"generation-a",kind,key,value,"",payload).unwrap()["requestId"].as_str().unwrap().into()
    }

    #[test] fn delivery_policy_is_closed_and_defaults_to_real_work_without_reminders() {
        let s=State::default();
        assert_eq!(current(&s,"swarm.delivery"),"messages-and-tasks");
        assert_eq!(current(&s,"swarm.progressNudges"),"false");
        assert_eq!(current(&s,"swarm.diagnostics"),"false");
        for value in ["messages-and-tasks","tasks-only","manual"] { assert!(valid("swarm.delivery",value)); }
        for value in ["true","false"] { assert!(valid("swarm.progressNudges",value)); }
        for value in ["allow-all","manual; run-code", "API_KEY=secret", "true"] { assert!(!valid("swarm.delivery",value)); }
        assert!(!valid("swarm.progressNudges","inherit"));
        assert!(!valid("swarm.diagnostics","inherit"));
        assert!(valid("swarm.diagnostics","true"));
        assert!(valid("swarm.diagnostics","false"));
        assert!(!valid("swarm.diagnostics","API_KEY=secret"));
        assert!(!valid("swarm.apiKey","secret"));
    }
    #[test] fn delivery_changes_need_operator_even_in_skip_mode() {
        let mut s=State::default();
        s.values.insert("cli.mode".into(),"skip".into());
        s.values.insert("swarm.delivery".into(),"manual".into());
        let id=pending(&mut s,"claude","setting","swarm.delivery","messages-and-tasks",Value::Null);
        assert_eq!(current(&s,"swarm.delivery"),"manual");
        assert_eq!(s.requests[0]["status"],"pending");
        assert_eq!(decide_in(&mut s,&id,false,&|_,_|true,&|_|Ok(()))["ok"],true);
        assert_eq!(current(&s,"swarm.delivery"),"manual");
        let id=pending(&mut s,"claude","setting","swarm.delivery","messages-and-tasks",Value::Null);
        assert_eq!(decide_in(&mut s,&id,true,&|_,_|true,&|_|Err("disk unavailable"))["ok"],false);
        assert_eq!(current(&s,"swarm.delivery"),"manual");
        assert_eq!(decide_in(&mut s,&id,true,&|_,_|true,&|_|Ok(()))["ok"],true);
        assert_eq!(current(&s,"swarm.delivery"),"messages-and-tasks");
        assert_eq!(current(&s,"swarm.progressNudges"),"false");
        let id=pending(&mut s,"claude","setting","swarm.progressNudges","true",Value::Null);
        assert_eq!(current(&s,"swarm.progressNudges"),"false");
        assert_eq!(decide_in(&mut s,&id,true,&|_,_|false,&|_|Ok(()))["ok"],false);
        assert_eq!(current(&s,"swarm.progressNudges"),"false");
    }

    #[test] fn all_cli_proposals_wait_even_in_skip_mode() {
        for provider in ["claude","codex","gemini","opencode","custom-cli"] {
            let mut s=State::default();
            s.values.insert("cli.mode".into(),"skip".into());
            s.values.insert("workspace.browser".into(),"allow".into());
            let id=pending(&mut s,provider,"setting","workspace.browser","deny",Value::Null);
            assert_eq!(s.requests[0]["status"],"pending");
            assert_eq!(current(&s,"workspace.browser"),"allow");
            let result=decide_in(&mut s,&id,true,&|_,_|true,&|_|Ok(()));
            assert_eq!(result["ok"],true);
            assert_eq!(current(&s,"workspace.browser"),"deny");
        }
    }
    #[test] fn duplicate_requests_coalesce_and_duplicate_answers_do_nothing() {
        let mut s=State::default();
        let id=pending(&mut s,"codex","setting","cli.mode","ask",Value::Null);
        assert_eq!(id,pending(&mut s,"codex","setting","cli.mode","ask",Value::Null));
        assert_eq!(s.requests.len(),1);
        assert_eq!(decide_in(&mut s,&id,false,&|_,_|true,&|_|Ok(()))["ok"],true);
        assert_eq!(current(&s,"cli.mode"),"inherit");
        assert_eq!(decide_in(&mut s,&id,true,&|_,_|true,&|_|Ok(()))["ok"],false);
    }
    #[test] fn stale_session_or_changed_setting_cannot_be_approved() {
        let mut s=State::default();
        let id=pending(&mut s,"codex","setting","cli.mode","skip",Value::Null);
        assert_eq!(decide_in(&mut s,&id,true,&|_,_|false,&|_|Ok(()))["ok"],false);
        assert_eq!(current(&s,"cli.mode"),"inherit");
        let id=pending(&mut s,"codex","setting","cli.mode","skip",Value::Null);
        s.values.insert("cli.mode".into(),"plan".into());
        assert_eq!(decide_in(&mut s,&id,true,&|_,_|true,&|_|Ok(()))["ok"],false);
        assert_eq!(current(&s,"cli.mode"),"plan");
    }
    #[test] fn failed_save_keeps_proposal_pending_without_changing_policy() {
        let mut s=State::default();
        let id=pending(&mut s,"codex","setting","cli.mode","skip",Value::Null);
        assert_eq!(decide_in(&mut s,&id,true,&|_,_|true,&|_|Err("disk unavailable"))["ok"],false);
        assert_eq!(current(&s,"cli.mode"),"inherit");
        assert_eq!(s.requests[0]["status"],"pending");
    }
    #[test] fn action_emitted_once_and_close_needs_both_generations() {
        let mut s=State::default();
        let payload=json!({"action":"layout","count":2});
        let id=pending(&mut s,"codex","action","workspace.layout","once",payload.clone());
        assert_eq!(decide_in(&mut s,&id,true,&|_,_|true,&|_|Ok(()))["action"],payload);
        assert!(decide_in(&mut s,&id,true,&|_,_|true,&|_|Ok(()))["action"].is_null());
        let id=pending(&mut s,"codex","action","workspace.close","once",json!({"action":"close","terminalId":"target","targetArchiveId":"old"}));
        assert_eq!(decide_in(&mut s,&id,true,&|id,_|id!="target",&|_|Ok(()))["ok"],false);
    }
    #[test] fn a_yes_goes_as_far_as_the_person_said_and_no_further() {
        let owns = |_: &str, _: &str| true;
        let save = |_: &State| Ok(());
        let browse = |s: &mut State, from: &str| pending(s, from, "action", "workspace.browser", "once", json!({"action":"browser","url":"https://example.com"}));
        let may = |s: &State, from: &str, key: &str| current(s, key) == "allow" || s.granted.contains(&(from.into(), "generation-a".into(), key.into()));
        let mut s = State::default();
        let id = browse(&mut s, "claude");
        assert_eq!(decide_for(&mut s, &id, true, Scope::Once, &owns, &save)["ok"], true);
        assert!(!may(&s, "claude", "workspace.browser"), "once is once");
        let id = browse(&mut s, "claude");
        let answer = decide_for(&mut s, &id, true, Scope::Session, &owns, &save);
        assert_eq!(answer["action"]["url"], "https://example.com", "what was asked for is done");
        assert!(may(&s, "claude", "workspace.browser"));
        assert!(!may(&s, "codex", "workspace.browser"), "another agent asks for itself");
        assert!(!may(&s, "claude", "workspace.spawn"), "and for another action this one asks again");
        assert_eq!(current(&s, "workspace.browser"), "ask", "the setting stays");
        assert!(!serde_json::to_string(&s).unwrap().contains("granted"), "a session's yes is not written down");
        let id = browse(&mut s, "codex");
        assert_eq!(decide_for(&mut s, &id, false, Scope::Always, &owns, &save)["ok"], true);
        assert!(!may(&s, "codex", "workspace.browser"), "a no allows nothing");
        let id = browse(&mut s, "codex");
        assert_eq!(decide_for(&mut s, &id, true, Scope::Always, &owns, &|_| Err("disk unavailable"))["ok"], false);
        assert_eq!(current(&s, "workspace.browser"), "ask", "one that could not be saved changes nothing");
        assert_eq!(decide_for(&mut s, &id, true, Scope::Always, &owns, &save)["ok"], true);
        assert_eq!(current(&s, "workspace.browser"), "allow");
        assert_eq!(current(&s, "workspace.spawn"), "ask");
        let id = pending(&mut s, "codex", "setting", "workspace.close", "deny", Value::Null);
        assert_eq!(decide_for(&mut s, &id, true, Scope::Always, &owns, &save)["ok"], true);
        assert_eq!(current(&s, "workspace.close"), "deny", "a change of a setting is that change and nothing wider");
        for (said, meant) in [(json!("always"), Scope::Always), (json!("session"), Scope::Session), (json!(true), Scope::Session), (json!(false), Scope::Once), (Value::Null, Scope::Once), (json!("forever"), Scope::Once)] {
            assert_eq!(Scope::of(&said), meant, "{said}");
        }
    }
    #[test] fn one_agent_cannot_fill_the_entire_operator_queue() {
        let mut s=State::default();
        for n in 0..4 { pending(&mut s,"codex","action","workspace.layout","once",json!({"count":n})); }
        assert!(enqueue(&mut s,"codex","generation-a","setting","cli.mode","ask","",Value::Null).is_err());
        assert!(enqueue(&mut s,"claude","generation-b","setting","cli.mode","ask","",Value::Null).is_ok());
    }

}

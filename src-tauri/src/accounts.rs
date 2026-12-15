use crate::{core, secrets};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const CLAUDE_LINKS: [&str; 10] = ["projects", "session-env", "sessions", "file-history", "todos", "plans", "skills", "agents", "commands", "plugins"];
const CLAUDE_COPIES: [&str; 2] = ["settings.json", "CLAUDE.md"];
const CODEX_LINKS: [&str; 6] = ["sessions", "archived_sessions", "skills", "rules", "memories", "plugins"];
const CODEX_COPIES: [&str; 3] = ["config.toml", "AGENTS.md", "hooks.json"];
const CLAUDE_IDENTITY: [&str; 7] = ["oauthAccount", "userID", "primaryApiKey", "customApiKeyResponses", "apiCreditLinkStatusCache", "modelAccessCache", "claudeCodeFirstTokenDate"];
const NAME_MAX: usize = 40;
const OWN: &str = "own";

static LOCK: Mutex<()> = Mutex::new(());

pub struct Homes {
    pub root: PathBuf,
    pub claude: PathBuf,
    pub claude_json: PathBuf,
    pub codex: PathBuf,
}

impl Homes {
    fn real() -> Homes {
        let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from).unwrap_or_default();
        let set = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
        let claude_dir = set("CLAUDE_CONFIG_DIR");
        Homes {
            root: core::user_data_path().join("cli-accounts"),
            claude_json: claude_dir.as_ref().map_or_else(|| home.join(".claude.json"), |d| d.join(".claude.json")),
            claude: claude_dir.unwrap_or_else(|| home.join(".claude")),
            codex: set("CODEX_HOME").unwrap_or_else(|| home.join(".codex")),
        }
    }
    fn list_path(&self) -> PathBuf { self.root.join("accounts.json") }
    fn folder(&self, id: &str) -> PathBuf { self.root.join(id) }
}

fn secret_name(id: &str) -> String { format!("cliAccount:{id}") }

fn load(h: &Homes) -> Value {
    let v = std::fs::read_to_string(h.list_path()).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
    v.filter(|v| v["accounts"].is_array()).unwrap_or_else(|| json!({ "accounts": [], "active": {} }))
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("spale-tmp");
    std::fs::write(&tmp, bytes).and_then(|_| std::fs::rename(&tmp, path)).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Could not save {}: {e}", path.display())
    })
}

fn save(h: &Homes, store: &Value) -> Result<(), String> {
    std::fs::create_dir_all(&h.root).map_err(|e| e.to_string())?;
    write_atomic(&h.list_path(), store.to_string().as_bytes())
}

fn accounts(store: &Value) -> Vec<Value> { store["accounts"].as_array().cloned().unwrap_or_default() }

fn find(store: &Value, id: &str) -> Option<Value> { accounts(store).into_iter().find(|a| a["id"] == id) }

fn active(store: &Value, cli: &str) -> Option<Value> {
    find(store, store["active"][cli].as_str()?)
}

fn link(target: &Path, at: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let done = std::process::Command::new("cmd.exe").arg("/c").arg("mklink").arg("/J").arg(at).arg(target)
            .creation_flags(0x0800_0000).output().map_err(|e| e.to_string())?;
        if done.status.success() { Ok(()) } else { Err(format!("Could not link {}", at.display())) }
    }
    #[cfg(not(windows))]
    { std::os::unix::fs::symlink(target, at).map_err(|e| e.to_string()) }
}

fn is_link(p: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(p) else { return false };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    { meta.file_type().is_symlink() }
}

fn share(real: &Path, dir: &Path, links: &[&str], copies: &[&str]) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    for name in links {
        let (source, at) = (real.join(name), dir.join(name));
        if source.is_dir() && std::fs::symlink_metadata(&at).is_err() { link(&source, &at)?; }
    }
    for name in copies {
        let (source, at) = (real.join(name), dir.join(name));
        let time = |p: &Path| std::fs::metadata(p).and_then(|m| m.modified()).ok();
        if source.is_file() && time(&source) > time(&at) {
            std::fs::copy(&source, &at).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn key_mark(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    chars[chars.len().saturating_sub(20)..].iter().collect()
}

fn claude_profile(h: &Homes, dir: &Path, key: Option<&str>) -> Result<(), String> {
    share(&h.claude, dir, &CLAUDE_LINKS, &CLAUDE_COPIES)?;
    let source = std::fs::read_to_string(&h.claude_json).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).unwrap_or_else(|| json!({}));
    let path = dir.join(".claude.json");
    let existing = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
    let mut profile = existing.clone().unwrap_or_else(|| {
        let mut fresh = source.clone();
        if let Some(map) = fresh.as_object_mut() {
            for k in CLAUDE_IDENTITY { map.remove(k); }
            if key.is_none() { map.remove("hasCompletedOnboarding"); }
        }
        fresh
    });
    if !profile.is_object() { profile = json!({}); }
    profile["mcpServers"] = source.get("mcpServers").cloned().unwrap_or_else(|| json!({}));
    if let Some(real) = source.get("projects").and_then(Value::as_object) {
        if !profile["projects"].is_object() { profile["projects"] = json!({}); }
        let mine = profile["projects"].as_object_mut().expect("just made an object");
        for (folder, value) in real { if !mine.contains_key(folder) { mine.insert(folder.clone(), value.clone()); } }
    }
    if let Some(key) = key {
        profile["hasCompletedOnboarding"] = json!(true);
        profile["customApiKeyResponses"] = json!({ "approved": [key_mark(key)], "rejected": [] });
    }
    if existing.as_ref() != Some(&profile) { write_atomic(&path, profile.to_string().as_bytes())?; }
    Ok(())
}

fn codex_profile(h: &Homes, dir: &Path, key: Option<&str>) -> Result<(), String> {
    share(&h.codex, dir, &CODEX_LINKS, &CODEX_COPIES)?;
    if let Some(key) = key {
        let auth = json!({ "auth_mode": "apikey", "OPENAI_API_KEY": key, "tokens": null, "last_refresh": null });
        write_atomic(&dir.join("auth.json"), auth.to_string().as_bytes())?;
    }
    Ok(())
}

fn env_with(h: &Homes, cli: &str, scope: Option<&str>, key_of: &dyn Fn(&str) -> Option<String>) -> Result<Vec<(String, String)>, String> {
    if cli != "claude" && cli != "codex" { return Ok(Vec::new()); }
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let store = load(h);
    let chosen = scope.and_then(|s| store["scopes"][s].as_str());
    if chosen == Some(OWN) { return Ok(Vec::new()); }
    let account = chosen.and_then(|id| find(&store, id)).filter(|a| a["cli"] == cli).or_else(|| active(&store, cli));
    let Some(account) = account else { return Ok(Vec::new()) };
    account_env(h, cli, &account, key_of)
}

fn folder_with(h: &Homes, cli: &str, scope: Option<&str>) -> Option<PathBuf> {
    if cli != "claude" && cli != "codex" { return None; }
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let store = load(h);
    let chosen = scope.and_then(|s| store["scopes"][s].as_str());
    if chosen == Some(OWN) { return None; }
    let account = chosen.and_then(|id| find(&store, id)).filter(|a| a["cli"] == cli).or_else(|| active(&store, cli))?;
    let dir = h.folder(account["id"].as_str()?);
    dir.is_dir().then_some(dir)
}

/// The settings folder of the account a CLI started in `scope` runs on, chosen as `env_for` chooses it; None is
/// the CLI's own folder. Only looks: no profile is made and no key is read.
pub fn folder_for(cli: &str, scope: Option<&str>) -> Option<PathBuf> {
    folder_with(&Homes::real(), cli, scope)
}

pub fn is_swarm_scope(raw: &str) -> bool {
    raw.len() <= 128 && raw.strip_prefix("swarm:").is_some_and(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
}

pub fn env_of(cli: &str, account: &str) -> Result<Vec<(String, String)>, String> {
    if account == OWN { return Ok(Vec::new()); }
    let h = Homes::real();
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let store = load(&h);
    let found = find(&store, account).filter(|a| a["cli"] == cli).ok_or("That account no longer exists.")?;
    account_env(&h, cli, &found, &|id| secrets::value_of(&secret_name(id)))
}

fn account_env(h: &Homes, cli: &str, account: &Value, key_of: &dyn Fn(&str) -> Option<String>) -> Result<Vec<(String, String)>, String> {
    let id = account["id"].as_str().unwrap_or_default();
    let name = account["name"].as_str().unwrap_or("that account");
    let key = if account["kind"] == "apiKey" {
        Some(key_of(id).ok_or_else(|| format!("The API key of {name} could not be read. Choose another account or add the key again."))?)
    } else { None };
    let dir = h.folder(id);
    let folder = dir.to_string_lossy().into_owned();
    if cli == "claude" {
        claude_profile(h, &dir, key.as_deref())?;
        let mut env = vec![("CLAUDE_CONFIG_DIR".to_string(), folder)];
        if let Some(key) = key { env.push(("ANTHROPIC_API_KEY".to_string(), key)); }
        Ok(env)
    } else {
        codex_profile(h, &dir, key.as_deref())?;
        Ok(vec![("CODEX_HOME".to_string(), folder)])
    }
}

/// The settings file of every Claude Code here: the person's own and each account's.
pub fn claude_configs() -> Vec<PathBuf> {
    let h = Homes::real();
    let accounts: Vec<PathBuf> = load(&h)["accounts"].as_array().into_iter().flatten()
        .filter(|a| a["cli"] == "claude").filter_map(|a| a["id"].as_str().map(|id| h.folder(id).join(".claude.json"))).collect();
    std::iter::once(h.claude_json).chain(accounts).collect()
}

pub fn env_for(cli: &str, scope: Option<&str>) -> Result<Vec<(String, String)>, String> {
    env_with(&Homes::real(), cli, scope, &|id| secrets::value_of(&secret_name(id)))
}

fn remove_folder(dir: &Path) -> Result<(), String> {
    if !dir.exists() { return Ok(()); }
    let aside = dir.with_extension("removing");
    std::fs::rename(dir, &aside).map_err(|_| "An agent is still using this account. Close it first.".to_string())?;
    let dir = aside.as_path();
    let Ok(entries) = std::fs::read_dir(dir) else { return Ok(()) };
    for entry in entries.flatten() {
        let path = entry.path();
        if is_link(&path) {
            std::fs::remove_dir(&path).or_else(|_| std::fs::remove_file(&path))
                .map_err(|e| format!("Could not unlink {}: {e}", path.display()))?;
        }
    }
    std::fs::remove_dir_all(dir).map_err(|e| e.to_string())
}

fn answer(store: &Value) -> Value {
    json!({ "ok": true, "accounts": accounts(store), "active": store["active"], "scopes": store["scopes"], "ownNames": store["ownNames"] })
}

fn new_id() -> Result<String, String> {
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).map_err(|_| "No randomness available".to_string())?;
    Ok(format!("a-{}", bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()))
}

fn add(h: &Homes, input: &Value, keep_key: &dyn Fn(&str, &str) -> bool) -> Result<Value, String> {
    let cli = input["cli"].as_str().filter(|c| matches!(*c, "claude" | "codex")).ok_or("Unknown CLI")?;
    let kind = input["kind"].as_str().filter(|k| matches!(*k, "login" | "apiKey")).ok_or("Unknown account type")?;
    let name: String = input["name"].as_str().unwrap_or("").trim().chars().take(NAME_MAX).collect();
    if name.is_empty() { return Err("Give the account a name.".into()); }
    let id = new_id()?;
    if kind == "apiKey" {
        let key = input["key"].as_str().unwrap_or("").trim();
        if key.len() < 16 || key.len() > 512 || !key.chars().all(|c| c.is_ascii_graphic()) { return Err("That does not look like an API key.".into()); }
        if !keep_key(&id, key) { return Err("The key could not be stored securely.".into()); }
    }
    let mut store = load(h);
    store["accounts"].as_array_mut().ok_or("Damaged account list")?.push(json!({ "id": id, "cli": cli, "name": name, "kind": kind }));
    store["active"][cli] = json!(id);
    save(h, &store)?;
    Ok(answer(&store))
}

fn remove(h: &Homes, id: &str, drop_key: &dyn Fn(&str)) -> Result<Value, String> {
    let mut store = load(h);
    let account = find(&store, id).ok_or("No such account")?;
    remove_folder(&h.folder(id))?;
    if account["kind"] == "apiKey" { drop_key(id); }
    store["accounts"].as_array_mut().ok_or("Damaged account list")?.retain(|a| a["id"] != id);
    let cli = account["cli"].as_str().unwrap_or_default();
    if store["active"][cli] == id { store["active"].as_object_mut().map(|m: &mut Map<String, Value>| m.remove(cli)); }
    if let Some(scopes) = store["scopes"].as_object_mut() { scopes.retain(|_, chosen| chosen != id); }
    save(h, &store)?;
    Ok(answer(&store))
}

fn activate(h: &Homes, cli: &str, id: Option<&str>) -> Result<Value, String> {
    if !matches!(cli, "claude" | "codex") { return Err("Unknown CLI".into()); }
    let mut store = load(h);
    match id {
        Some(id) => {
            if find(&store, id).is_none_or(|a| a["cli"] != cli) { return Err("No such account".into()); }
            store["active"][cli] = json!(id);
        }
        None => { store["active"].as_object_mut().map(|m: &mut Map<String, Value>| m.remove(cli)); }
    }
    save(h, &store)?;
    Ok(answer(&store))
}

fn rename(h: &Homes, cli: &str, id: &str, name: &str) -> Result<Value, String> {
    let name: String = name.trim().chars().filter(|c| !c.is_control()).take(NAME_MAX).collect();
    let mut store = load(h);
    if id == OWN {
        if !matches!(cli, "claude" | "codex") { return Err("Unknown CLI".into()); }
        if !store["ownNames"].is_object() { store["ownNames"] = json!({}); }
        let names = store["ownNames"].as_object_mut().ok_or("Damaged account list")?;
        if name.is_empty() { names.remove(cli); } else { names.insert(cli.into(), json!(name)); }
    } else {
        if name.is_empty() { return Err("Give the account a name.".into()); }
        let list = store["accounts"].as_array_mut().ok_or("Damaged account list")?;
        let account = list.iter_mut().find(|a| a["id"] == id).ok_or("No such account")?;
        account["name"] = json!(name);
    }
    save(h, &store)?;
    Ok(answer(&store))
}

fn assign(h: &Homes, scope: &str, id: Option<&str>) -> Result<Value, String> {
    if scope.is_empty() || scope.len() > 200 { return Err("Unknown conversation".into()); }
    let mut store = load(h);
    if !store["scopes"].is_object() { store["scopes"] = json!({}); }
    match id {
        Some(id) => {
            if id != OWN && find(&store, id).is_none() { return Err("No such account".into()); }
            store["scopes"][scope] = json!(id);
        }
        None => { store["scopes"].as_object_mut().map(|m: &mut Map<String, Value>| m.remove(scope)); }
    }
    save(h, &store)?;
    Ok(answer(&store))
}

pub fn handle(op: &str, input: &Value) -> Value {
    let h = Homes::real();
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let result = match op {
        "list" => Ok(answer(&load(&h))),
        "add" => add(&h, input, &|id, key| {
            let name = secret_name(id);
            let _ = secrets::set(&name, key);
            secrets::value_of(&name).as_deref() == Some(key)
        }),
        "remove" => remove(&h, input["id"].as_str().unwrap_or_default(), &|id| { let _ = secrets::delete(&secret_name(id)); }),
        "assign" => assign(&h, input["scope"].as_str().unwrap_or_default(), input["id"].as_str().filter(|s| !s.is_empty())),
        "activate" => activate(&h, input["cli"].as_str().unwrap_or_default(), input["id"].as_str().filter(|s| !s.is_empty())),
        "rename" => rename(&h, input["cli"].as_str().unwrap_or_default(), input["id"].as_str().unwrap_or_default(), input["name"].as_str().unwrap_or_default()),
        _ => Err("Unknown account operation".into()),
    };
    result.unwrap_or_else(|error| json!({ "ok": false, "error": error }))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture { base: PathBuf, h: Homes }
    impl Fixture {
        fn new() -> Self {
            let base = std::env::temp_dir().join(format!("spale-accounts-{}", core::new_uuid()));
            let h = Homes { root: base.join("root"), claude: base.join("claude"), claude_json: base.join("claude.json"), codex: base.join("codex") };
            std::fs::create_dir_all(h.claude.join("projects/p")).unwrap();
            std::fs::write(h.claude.join("projects/p/s.jsonl"), "history").unwrap();
            std::fs::write(h.claude.join(".credentials.json"), "the real login").unwrap();
            std::fs::write(h.claude.join("settings.json"), "{\"hooks\":1}").unwrap();
            std::fs::create_dir_all(h.codex.join("sessions/2026")).unwrap();
            std::fs::write(h.codex.join("config.toml"), "model = \"x\"").unwrap();
            std::fs::write(h.codex.join("auth.json"), "the real codex login").unwrap();
            std::fs::write(&h.claude_json, json!({
                "oauthAccount": {"emailAddress": "someone"}, "userID": "u", "hasCompletedOnboarding": true,
                "mcpServers": {"bridge": {}}, "projects": {"D:/a": {"hasTrustDialogAccepted": true}},
            }).to_string()).unwrap();
            Fixture { base, h }
        }
        fn add(&self, cli: &str, kind: &str) -> String {
            let out = add(&self.h, &json!({ "cli": cli, "kind": kind, "name": "Work", "key": "sk-test-0123456789abcdefghijkl" }), &|_, _| true).unwrap();
            out["active"][cli].as_str().unwrap().to_string()
        }
        fn env(&self, cli: &str) -> Result<Vec<(String, String)>, String> {
            env_with(&self.h, cli, None, &|_| Some("sk-test-0123456789abcdefghijkl".into()))
        }
    }
    impl Drop for Fixture { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.base); } }

    #[test]
    fn the_cli_own_login_needs_no_environment() {
        let f = Fixture::new();
        assert_eq!(f.env("claude").unwrap(), vec![]);
        assert_eq!(f.env("opencode").unwrap(), vec![]);
    }

    #[test]
    fn the_folder_an_agent_keeps_its_settings_in_is_its_accounts_and_looking_makes_nothing() {
        let f = Fixture::new();
        assert_eq!(folder_with(&f.h, "claude", None), None, "with no account the CLI is on its own folder");
        let id = f.add("claude", "login");
        assert_eq!(folder_with(&f.h, "claude", None), None, "an account whose folder was never made has nothing to read yet");
        assert!(!f.h.folder(&id).exists(), "looking made no folder");
        f.env("claude").unwrap();
        assert_eq!(folder_with(&f.h, "claude", None), Some(f.h.folder(&id)), "the active account");
        assert_eq!(folder_with(&f.h, "claude", Some("tile-1")), Some(f.h.folder(&id)), "a scope with no choice follows the active account");
        assign(&f.h, "tile-1", Some(OWN)).unwrap();
        assert_eq!(folder_with(&f.h, "claude", Some("tile-1")), None, "a scope set to the CLI's own login");
        assert_eq!(folder_with(&f.h, "codex", Some("tile-2")), None, "an account of one CLI is not another's");
        assert_eq!(folder_with(&f.h, "opencode", None), None);
    }

    #[test]
    fn a_login_account_shares_history_but_never_the_login() {
        let f = Fixture::new();
        let id = f.add("claude", "login");
        let env = f.env("claude").unwrap();
        let dir = f.h.folder(&id);
        assert_eq!(env, vec![("CLAUDE_CONFIG_DIR".to_string(), dir.to_string_lossy().into_owned())]);
        assert_eq!(std::fs::read_to_string(dir.join("projects/p/s.jsonl")).unwrap(), "history");
        assert!(!dir.join(".credentials.json").exists());
        let profile: Value = serde_json::from_str(&std::fs::read_to_string(dir.join(".claude.json")).unwrap()).unwrap();
        assert!(profile.get("oauthAccount").is_none() && profile.get("userID").is_none());
        assert!(profile.get("hasCompletedOnboarding").is_none());
        assert!(profile["mcpServers"]["bridge"].is_object());
        assert_eq!(profile["projects"]["D:/a"]["hasTrustDialogAccepted"], true);
    }

    #[test]
    fn what_the_app_writes_later_reaches_an_account_and_its_login_survives() {
        let f = Fixture::new();
        let id = f.add("claude", "login");
        f.env("claude").unwrap();
        let path = f.h.folder(&id).join(".claude.json");
        let mut signed_in: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        signed_in["oauthAccount"] = json!({"emailAddress": "other"});
        std::fs::write(&path, signed_in.to_string()).unwrap();
        std::fs::write(&f.h.claude_json, json!({ "mcpServers": {"new": {}}, "projects": {"D:/b": {}} }).to_string()).unwrap();
        f.env("claude").unwrap();
        let now: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(now["oauthAccount"]["emailAddress"], "other");
        assert!(now["mcpServers"]["new"].is_object() && now["projects"]["D:/b"].is_object() && now["projects"]["D:/a"].is_object());
    }

    #[test]
    fn an_api_key_account_passes_the_key_and_marks_it_approved() {
        let f = Fixture::new();
        let id = f.add("claude", "apiKey");
        let env = f.env("claude").unwrap();
        assert!(env.iter().any(|(k, v)| k == "ANTHROPIC_API_KEY" && v == "sk-test-0123456789abcdefghijkl"));
        let profile = std::fs::read_to_string(f.h.folder(&id).join(".claude.json")).unwrap();
        assert!(profile.contains("56789abcdefghijkl") && !profile.contains("sk-test"));
    }

    #[test]
    fn a_codex_key_goes_in_its_own_folder_and_the_real_login_stays() {
        let f = Fixture::new();
        let id = f.add("codex", "apiKey");
        let env = f.env("codex").unwrap();
        let dir = f.h.folder(&id);
        assert_eq!(env, vec![("CODEX_HOME".to_string(), dir.to_string_lossy().into_owned())]);
        let auth: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("auth.json")).unwrap()).unwrap();
        assert_eq!(auth["auth_mode"], "apikey");
        assert!(dir.join("sessions/2026").is_dir());
        assert_eq!(std::fs::read_to_string(dir.join("config.toml")).unwrap(), "model = \"x\"");
        assert_eq!(std::fs::read_to_string(f.h.codex.join("auth.json")).unwrap(), "the real codex login");
    }

    #[test]
    fn a_missing_key_refuses_to_start_instead_of_spending_another_account() {
        let f = Fixture::new();
        f.add("claude", "apiKey");
        assert!(env_with(&f.h, "claude", None, &|_| None).is_err());
    }

    #[test]
    fn answers_never_carry_a_key() {
        let f = Fixture::new();
        let out = add(&f.h, &json!({ "cli": "codex", "kind": "apiKey", "name": "K", "key": "sk-secret-value-0123456789" }), &|_, _| true).unwrap();
        assert!(!out.to_string().contains("sk-secret"));
        assert!(!std::fs::read_to_string(f.h.list_path()).unwrap().contains("sk-secret"));
    }

    #[test]
    fn deleting_an_account_leaves_the_real_history_alone() {
        let f = Fixture::new();
        let id = f.add("claude", "login");
        f.env("claude").unwrap();
        let dir = f.h.folder(&id);
        assert!(is_link(&dir.join("projects")));
        let out = remove(&f.h, &id, &|_| {}).unwrap();
        assert!(!dir.exists());
        assert_eq!(out["accounts"].as_array().unwrap().len(), 0);
        assert!(out["active"].get("claude").is_none());
        assert_eq!(std::fs::read_to_string(f.h.claude.join("projects/p/s.jsonl")).unwrap(), "history");
    }

    #[test]
    fn a_conversation_can_leave_the_default_and_keeps_its_choice() {
        let f = Fixture::new();
        let first = f.add("claude", "login");
        let second = f.add("claude", "login");
        let start = |scope| env_with(&f.h, "claude", scope, &|_| None).unwrap();
        let folder = |id: &str| vec![("CLAUDE_CONFIG_DIR".to_string(), f.h.folder(id).to_string_lossy().into_owned())];
        assign(&f.h, "chat:a", Some(&first)).unwrap();
        assign(&f.h, "chat:own", Some(OWN)).unwrap();
        assert_eq!(start(None), folder(&second));
        assert_eq!(start(Some("chat:a")), folder(&first));
        assert_eq!(start(Some("chat:other")), folder(&second));
        assert_eq!(start(Some("chat:own")), vec![]);
        assign(&f.h, "chat:a", None).unwrap();
        assert_eq!(start(Some("chat:a")), folder(&second));
    }

    #[test]
    fn a_choice_for_another_cli_or_a_removed_account_falls_back_to_the_default() {
        let f = Fixture::new();
        let claude = f.add("claude", "login");
        let codex = f.add("codex", "login");
        assign(&f.h, "chat:a", Some(&claude)).unwrap();
        let env = env_with(&f.h, "codex", Some("chat:a"), &|_| None).unwrap();
        assert_eq!(env[0].1, f.h.folder(&codex).to_string_lossy());
        f.env("claude").unwrap();
        let out = remove(&f.h, &claude, &|_| {}).unwrap();
        assert!(out["scopes"].get("chat:a").is_none());
    }

    #[cfg(windows)]
    #[test]
    fn an_account_in_use_is_refused_and_left_whole() {
        let f = Fixture::new();
        let id = f.add("claude", "login");
        f.env("claude").unwrap();
        let dir = f.h.folder(&id);
        let held = std::fs::File::open(dir.join(".claude.json")).unwrap();
        let refused = remove(&f.h, &id, &|_| {}).unwrap_err();
        assert!(refused.contains("still using"));
        assert!(dir.join("projects/p/s.jsonl").exists());
        assert_eq!(accounts(&load(&f.h)).len(), 1);
        drop(held);
    }

    #[test]
    fn an_account_and_the_cli_own_login_can_be_renamed() {
        let f = Fixture::new();
        let id = f.add("claude", "login");
        let out = rename(&f.h, "claude", &id, "  Personal  ").unwrap();
        assert_eq!(out["accounts"][0]["name"], "Personal");
        assert!(rename(&f.h, "claude", &id, "   ").is_err(), "an account keeps a name");
        assert_eq!(find(&load(&f.h), &id).unwrap()["name"], "Personal");
        assert!(rename(&f.h, "claude", "a-missing", "X").is_err());
        let long = "n".repeat(NAME_MAX + 10);
        assert_eq!(rename(&f.h, "claude", &id, &long).unwrap()["accounts"][0]["name"].as_str().unwrap().len(), NAME_MAX);

        let out = rename(&f.h, "claude", OWN, "Work Max").unwrap();
        assert_eq!(out["ownNames"]["claude"], "Work Max");
        assert!(out["ownNames"]["codex"].is_null(), "each CLI's own login is named on its own");
        assert!(rename(&f.h, "gemini", OWN, "X").is_err());
        let out = rename(&f.h, "claude", OWN, "").unwrap();
        assert!(out["ownNames"]["claude"].is_null(), "an empty name gives back the default");
    }

    #[test]
    fn an_account_of_one_cli_cannot_be_activated_for_the_other() {
        let f = Fixture::new();
        let id = f.add("claude", "login");
        assert!(activate(&f.h, "codex", Some(&id)).is_err());
        assert!(activate(&f.h, "claude", None).unwrap()["active"].get("claude").is_none());
    }
}

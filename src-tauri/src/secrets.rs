use crate::core;
#[path = "automation_provider_keys.rs"]
pub(crate) mod automation;
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use serde_json::{json, Value};
use std::sync::Mutex;

static SECURE_WRITE_LOCK: Mutex<()> = Mutex::new(());

const KNOWN: [&str; 2] = ["anthropicApiKey", "openaiApiKey"];

const PLUGIN_PREFIX: &str = "pluginKey:";
const PLUGIN_SLUG_MAX: usize = 40;
const CLI_ACCOUNT_PREFIX: &str = "cliAccount:";
pub const AGENT_KEY_PREFIX: &str = "agentKey:";
const SSH_PASSWORD_PREFIX: &str = "sshPassword:";
const CUSTOM_API_PREFIX: &str = crate::chat_providers::custom::KEY_PREFIX;

fn known_plugin_key(name: &str) -> bool {
    let Some(slug) = name.strip_prefix(PLUGIN_PREFIX).or_else(|| name.strip_prefix(CLI_ACCOUNT_PREFIX)).or_else(|| name.strip_prefix(AGENT_KEY_PREFIX))
        .or_else(|| name.strip_prefix(SSH_PASSWORD_PREFIX)).or_else(|| name.strip_prefix(CUSTOM_API_PREFIX)) else { return false };
    !slug.is_empty()
        && slug.len() <= PLUGIN_SLUG_MAX
        && slug.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn storage_key(name: &str) -> String {
    format!("spaleSecure:{name}")
}

fn known(name: &str) -> bool {
    KNOWN.contains(&name) || known_plugin_key(name)
}

fn write_store(map: &serde_json::Map<String, Value>) -> bool {
    let Some(key) = core::master_key_public() else { return false };
    let plain = match serde_json::to_vec(&Value::Object(map.clone())) {
        Ok(v) => v,
        Err(_) => return false,
    };
    let mut nonce = [0u8; 12];
    if getrandom::fill(&mut nonce).is_err() {
        return false;
    }
    let cipher = Aes256Gcm::new(<&Key<Aes256Gcm>>::from(&key));
    let Ok(sealed) = cipher.encrypt(<&Nonce<_>>::from(&nonce), plain.as_slice()) else {
        return false;
    };
    let mut out = Vec::with_capacity(3 + 12 + sealed.len());
    out.extend_from_slice(b"v10");
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&sealed);

    let path = core::user_data_path().join("secure.enc");
    let tmp = path.with_extension("enc.tmp");
    if std::fs::write(&tmp, &out).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return false;
    }
    if std::fs::rename(&tmp, &path).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return false;
    }
    true
}

fn encryption_available() -> bool {
    core::master_key_public().is_some()
}

pub fn status(name: &str) -> Value {
    if !known(name) {
        return json!("invalid");
    }
    if !encryption_available() {
        return json!("invalid");
    }
    let store = match core::read_secure_store() {
        Some(store) => store,
        None if core::secure_store_exists() => return json!("invalid"),
        None => return json!("unset"),
    };
    let present = store.get(&storage_key(name)).and_then(Value::as_str).is_some_and(|v| !v.is_empty());
    json!(if present { "set" } else { "unset" })
}

pub fn set(name: &str, value: &str) -> Value {
    if !known(name) {
        return json!("invalid");
    }
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 16_384 || trimmed.chars().any(char::is_control) {
        return json!("invalid");
    }
    if !encryption_available() {
        return json!("invalid");
    }
    let Ok(_guard) = SECURE_WRITE_LOCK.lock() else { return json!("invalid") };
    let mut map = match core::read_secure_store() {
        Some(m) => m,
        None if core::secure_store_exists() => return json!("invalid"),
        None => serde_json::Map::new(),
    };
    map.insert(storage_key(name), json!(trimmed));
    json!(if write_store(&map) { "set" } else { "invalid" })
}

pub fn delete(name: &str) -> Value {
    if !known(name) {
        return json!("invalid");
    }
    let Ok(_guard) = SECURE_WRITE_LOCK.lock() else { return json!("invalid") };
    let Some(mut map) = core::read_secure_store() else {
        return json!(if core::secure_store_exists() { "invalid" } else { "unset" });
    };
    if map.remove(&storage_key(name)).is_none() {
        return json!("unset");
    }
    json!(if write_store(&map) { "unset" } else { "invalid" })
}

pub fn value_of(name: &str) -> Option<String> {
    if !known(name) || !encryption_available() {
        return None;
    }
    core::read_secure_store()?
        .get(&storage_key(name))?
        .as_str()
        .map(String::from)
        .filter(|v| !v.is_empty())
}

pub fn ssh_password_set(slug: &str, host: &str, user: &str, password: &str) -> Value {
    let plain = |text: &str, most: usize| text.len() <= most && !text.chars().any(|c| c.is_control() || c.is_whitespace());
    if host.is_empty() || !plain(host, 255) || !plain(user, 64)
        || password.is_empty() || password.len() > 1024 || password.chars().any(char::is_control) {
        return json!("invalid");
    }
    set(&format!("{SSH_PASSWORD_PREFIX}{slug}"), &json!({"host": host, "user": user, "password": password}).to_string())
}

pub fn ssh_password_for(slug: &str, host: Option<&str>, user: Option<&str>) -> Option<String> {
    let saved: Value = serde_json::from_str(&value_of(&format!("{SSH_PASSWORD_PREFIX}{slug}"))?).ok()?;
    let saved_host = saved["host"].as_str().filter(|h| !h.is_empty())?;
    if !host.is_some_and(|host| host.eq_ignore_ascii_case(saved_host)) { return None; }
    let saved_user = saved["user"].as_str().unwrap_or("");
    if !saved_user.is_empty() && user != Some(saved_user) { return None; }
    saved["password"].as_str().filter(|p| !p.is_empty()).map(String::from)
}

/// What a person typed at ssh's own password question, kept for after a restart when they chose that in
/// Settings > SSH. It lives in this store under a name of its own: no name the interface or a plugin can ask for
/// (`known`) reaches it, and `offerable` never lists it. The key is the question as ssh spelled it, which names
/// the user and the computer; the value is given back only natively, to that same question (`sshtyped`).
const TYPED_SSH_PREFIX: &str = "spaleTypedSsh:";
const TYPED_SSH_MOST: usize = 64;

fn typed_ssh_usable(question: &str, answer: &str) -> bool {
    !question.is_empty() && question.len() <= 400 && !question.chars().any(char::is_control)
        && !answer.is_empty() && answer.len() <= 1024 && !answer.chars().any(char::is_control)
}

/// Puts the answer in `map`. `Some(true)` when the map changed, `Some(false)` when it already held it, `None`
/// when it cannot be kept: an answer that is not one line, or one more computer than the store keeps.
fn typed_ssh_keep_in(map: &mut serde_json::Map<String, Value>, question: &str, answer: &str) -> Option<bool> {
    if !typed_ssh_usable(question, answer) { return None; }
    let key = format!("{TYPED_SSH_PREFIX}{question}");
    if map.get(&key).and_then(Value::as_str) == Some(answer) { return Some(false); }
    if !map.contains_key(&key) && map.keys().filter(|k| k.starts_with(TYPED_SSH_PREFIX)).count() >= TYPED_SSH_MOST { return None; }
    map.insert(key, json!(answer));
    Some(true)
}

fn typed_ssh_questions_in(map: &serde_json::Map<String, Value>) -> Vec<String> {
    map.iter().filter(|(_, value)| value.as_str().is_some_and(|v| !v.is_empty()))
        .filter_map(|(key, _)| key.strip_prefix(TYPED_SSH_PREFIX)).map(String::from).collect()
}

fn typed_ssh_change(change: impl FnOnce(&mut serde_json::Map<String, Value>) -> Option<bool>) -> bool {
    if !encryption_available() { return false; }
    let Ok(_guard) = SECURE_WRITE_LOCK.lock() else { return false };
    let mut map = match core::read_secure_store() {
        Some(map) => map,
        None if core::secure_store_exists() => return false,
        None => serde_json::Map::new(),
    };
    match change(&mut map) { Some(true) => write_store(&map), Some(false) => true, None => false }
}

pub fn typed_ssh_keep(question: &str, answer: &str) -> bool {
    typed_ssh_change(|map| typed_ssh_keep_in(map, question, answer))
}

pub fn typed_ssh_kept(question: &str) -> Option<String> {
    if question.is_empty() || !encryption_available() { return None; }
    core::read_secure_store()?.get(&format!("{TYPED_SSH_PREFIX}{question}"))?.as_str().map(String::from).filter(|v| !v.is_empty())
}

/// Every ssh password in `map`: the ones saved with a computer and the ones typed and kept.
fn ssh_passwords_in(map: &serde_json::Map<String, Value>) -> Vec<String> {
    let saved = storage_key(SSH_PASSWORD_PREFIX);
    let mut found: Vec<String> = map.iter().filter_map(|(key, value)| {
        let text = value.as_str()?;
        if key.starts_with(TYPED_SSH_PREFIX) { return Some(text.to_string()); }
        if !key.starts_with(&saved) { return None; }
        serde_json::from_str::<Value>(text).ok()?["password"].as_str().map(String::from)
    }).filter(|password| !password.trim().is_empty()).collect();
    found.sort();
    found.dedup();
    found
}

/// Every ssh password this store holds. For one use, on this computer only: taking them out of the command
/// history, where versions before 1.8.85 wrote a line typed at ssh's question (`data::forget_history_lines`).
pub fn ssh_passwords() -> Vec<String> {
    if !encryption_available() { return Vec::new(); }
    core::read_secure_store().map(|map| ssh_passwords_in(&map)).unwrap_or_default()
}

/// The questions an answer is kept for, as ssh spelled them: they name a user and a computer, nothing secret.
pub fn typed_ssh_questions() -> Vec<String> {
    core::read_secure_store().map(|map| typed_ssh_questions_in(&map)).unwrap_or_default()
}

/// Forgets the answer kept for one question, or every one of them when `question` is empty.
pub fn typed_ssh_forget(question: &str) -> bool {
    if !core::secure_store_exists() { return true; }
    typed_ssh_change(|map| {
        let before = map.len();
        if question.is_empty() { map.retain(|key, _| !key.starts_with(TYPED_SSH_PREFIX)); }
        else { map.remove(&format!("{TYPED_SSH_PREFIX}{question}")); }
        Some(map.len() != before)
    })
}

pub fn offerable() -> Vec<String> {
    let Some(store) = core::read_secure_store() else { return Vec::new() };
    let mut names: Vec<String> = store
        .iter()
        .filter(|(_, value)| value.as_str().is_some_and(|v| !v.is_empty()))
        .filter_map(|(key, _)| key.strip_prefix("spaleSecure:"))
        .filter(|name| known(name) && !name.starts_with(CLI_ACCOUNT_PREFIX) && !name.starts_with(SSH_PASSWORD_PREFIX) && !name.starts_with(CUSTOM_API_PREFIX))
        .map(String::from)
        .collect();
    names.sort();
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_ssh_passwords_the_store_holds_are_the_saved_and_the_typed_ones_only() {
        let mut map = serde_json::Map::new();
        map.insert(storage_key("sshPassword:lab-pc"), json!(json!({"host": "lab-pc", "user": "me", "password": "saved one"}).to_string()));
        map.insert(storage_key("sshPassword:other-pc"), json!(json!({"host": "other-pc", "user": "", "password": ""}).to_string()));
        map.insert(storage_key("sshPassword:broken"), json!("not json"));
        map.insert(format!("{TYPED_SSH_PREFIX}me@lab-pc's password:"), json!("typed one"));
        map.insert(format!("{TYPED_SSH_PREFIX}me@twin-pc's password:"), json!("typed one"));
        map.insert(storage_key("agentKey:some-agent"), json!("an api key"));
        map.insert(storage_key("cliAccount:work"), json!(json!({"password": "not an ssh one"}).to_string()));
        assert_eq!(ssh_passwords_in(&map), vec!["saved one".to_string(), "typed one".to_string()]);
        assert!(ssh_passwords_in(&serde_json::Map::new()).is_empty());
    }

    #[test]
    fn what_was_typed_to_ssh_is_kept_under_a_name_nothing_else_can_ask_for() {
        let mut map = serde_json::Map::new();
        let question = "me@lab-pc's password:";
        assert_eq!(typed_ssh_keep_in(&mut map, question, "hunter2 with a space "), Some(true), "kept as typed, spaces and all");
        assert_eq!(map.get("spaleTypedSsh:me@lab-pc's password:"), Some(&json!("hunter2 with a space ")));
        assert_eq!(typed_ssh_keep_in(&mut map, question, "hunter2 with a space "), Some(false), "the same answer writes nothing");
        assert_eq!(typed_ssh_keep_in(&mut map, question, "newer"), Some(true), "a newer answer replaces the older");
        assert_eq!(typed_ssh_questions_in(&map), vec![question.to_string()]);
        // Not one line, empty, or too long: not kept.
        assert_eq!(typed_ssh_keep_in(&mut map, question, "two\nlines"), None);
        assert_eq!(typed_ssh_keep_in(&mut map, question, ""), None);
        assert_eq!(typed_ssh_keep_in(&mut map, "", "x"), None);
        assert_eq!(typed_ssh_keep_in(&mut map, question, &"a".repeat(1025)), None);
        // The interface's and a plugin's names never reach it, and it is never offered to an agent.
        assert!(!known("spaleTypedSsh:me@lab-pc's password:"));
        assert!(!known(&format!("sshPassword:{question}")));
        assert_eq!(status("spaleTypedSsh:me@lab-pc's password:"), json!("invalid"));
        assert_eq!(delete("spaleTypedSsh:me@lab-pc's password:"), json!("invalid"));
        // No more computers than the store keeps; one already kept can still change.
        let mut full = serde_json::Map::new();
        for n in 0..TYPED_SSH_MOST { assert_eq!(typed_ssh_keep_in(&mut full, &format!("me@pc-{n}'s password:"), "x"), Some(true)); }
        assert_eq!(typed_ssh_keep_in(&mut full, "me@one-more's password:", "x"), None);
        assert_eq!(typed_ssh_keep_in(&mut full, "me@pc-3's password:", "y"), Some(true));
    }

    #[test]
    fn only_the_keys_this_knows_about_are_accepted() {
        assert_eq!(status("madeUpKey"), json!("invalid"));
        assert_eq!(set("madeUpKey", "sk-whatever"), json!("invalid"));
        assert_eq!(delete("madeUpKey"), json!("invalid"));
    }

    #[test]
    fn an_empty_value_is_refused_rather_than_stored() {
        assert_eq!(set("anthropicApiKey", "   "), json!("invalid"));
        assert_eq!(set("anthropicApiKey", ""), json!("invalid"));
    }

    #[test]
    fn a_plugin_key_slot_is_a_namespace_and_not_a_free_for_all() {
        assert!(known_plugin_key("pluginKey:supabase"));
        assert!(known_plugin_key("pluginKey:cloudflare-docs"));
        assert!(known_plugin_key("pluginKey:c7"));
        assert!(!known_plugin_key("pluginKey:"));
        assert!(!known_plugin_key("pluginKey:Supabase"), "case must not fork the slot");
        assert!(!known_plugin_key("pluginKey:supa base"));
        assert!(!known_plugin_key("pluginKey:../session"));
        assert!(!known_plugin_key("pluginKey:a:b"));
        assert!(!known_plugin_key("plugin:supabase"));
        assert!(!known_plugin_key(&format!("pluginKey:{}", "a".repeat(41))));
        assert!(known_plugin_key("agentKey:stripe-test-key"));
        assert!(!known_plugin_key("agentKey:Stripe"));
        assert!(!known_plugin_key("agentKey:../session"));
        assert!(!known_plugin_key(&format!("agentKey:{}", "a".repeat(41))));
        assert_eq!(status("pluginKey:Supabase"), json!("invalid"));
        assert_eq!(set("pluginKey:sup abase", "x"), json!("invalid"));
    }

    #[test]
    fn a_computer_password_slot_is_named_like_the_others_and_refuses_a_bad_destination() {
        assert!(known_plugin_key("sshPassword:desk"));
        assert!(!known_plugin_key("sshPassword:Desk"));
        assert!(!known_plugin_key("sshPassword:../session"));
        assert_eq!(ssh_password_set("desk", "", "me", "secret"), json!("invalid"));
        assert_eq!(ssh_password_set("desk", "host name", "me", "secret"), json!("invalid"));
        assert_eq!(ssh_password_set("desk", "box", "me", ""), json!("invalid"));
        assert_eq!(ssh_password_set("desk", "box", "me", "line\nbreak"), json!("invalid"));
        assert_eq!(ssh_password_set("Desk", "box", "me", "secret"), json!("invalid"));
    }

    #[test]
    fn the_storage_name_is_namespaced() {
        assert_eq!(storage_key("anthropicApiKey"), "spaleSecure:anthropicApiKey");
    }
    #[test]
    fn plugin_tokens_with_control_characters_or_unbounded_length_are_rejected() {
        assert_eq!(set("pluginKey:supabase", "fixture\nsecond-line"),json!("invalid"));
        assert_eq!(set("pluginKey:github", &"x".repeat(16_385)),json!("invalid"));
    }

}

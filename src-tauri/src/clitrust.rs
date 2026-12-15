use serde_json::{json, Value};
use std::{io::Write, path::{Path, PathBuf}, sync::Mutex};

static TRUST_CONFIG_LOCK: Mutex<()> = Mutex::new(());

fn home() -> PathBuf {
    PathBuf::from(std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default())
}

fn env_path(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from)
}

fn read_config(file: &Path) -> Result<String, String> {
    match std::fs::read_to_string(file) {
        Ok(text) => Ok(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(_) => Err(format!("{} could not be read; nothing was changed.", file.display())),
    }
}

fn write_config(file: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = file.parent() { std::fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
    let mut nonce = [0u8; 16];
    getrandom::fill(&mut nonce).map_err(|_| "Could not prepare a trust configuration write".to_string())?;
    let suffix: String = nonce.iter().map(|b| format!("{b:02x}")).collect();
    let tmp = file.with_file_name(format!("{}.spalestudio-{suffix}.tmp", file.file_name().unwrap_or_default().to_string_lossy()));
    let result = (|| {
        let mut out = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp).map_err(|e| e.to_string())?;
        out.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
        out.sync_all().map_err(|e| e.to_string())?;
        drop(out);
        std::fs::rename(&tmp, file).map_err(|e| e.to_string())
    })();
    if result.is_err() { let _ = std::fs::remove_file(&tmp); }
    result
}

fn read_gemini_json(file: &Path) -> Result<Value, String> {
    let text = read_config(file)?;
    let chars: Vec<char> = text.trim_start_matches('\u{feff}').chars().collect();
    let mut out = String::new();
    let (mut i, mut quoted) = (0, false);
    while i < chars.len() {
        let c = chars[i];
        if quoted {
            out.push(c);
            if c == '\\' && i + 1 < chars.len() { out.push(chars[i + 1]); i += 2; continue; }
            if c == '"' { quoted = false; }
        } else if c == '"' {
            quoted = true;
            out.push(c);
        } else if c == '/' && chars.get(i + 1) == Some(&'/') {
            while i < chars.len() && chars[i] != '\n' { i += 1; }
            out.push('\n');
            continue;
        } else if c == '/' && chars.get(i + 1) == Some(&'*') {
            i += 2;
            while i + 1 < chars.len() && !(chars[i] == '*' && chars[i + 1] == '/') { i += 1; }
            if i + 1 >= chars.len() { return Err(format!("{} has an unfinished comment; nothing was changed.", file.display())); }
            i += 2;
            out.push(' ');
            continue;
        } else { out.push(c); }
        i += 1;
    }
    let doc: Value = if out.trim().is_empty() { json!({}) } else {
        serde_json::from_str(&out).map_err(|_| format!("{} is not valid JSON; nothing was changed.", file.display()))?
    };
    if !doc.is_object() { return Err(format!("{} is not a JSON object; nothing was changed.", file.display())); }
    Ok(doc)
}

pub fn claude_key(folder: &str) -> String {
    folder.replace('\\', "/").trim_end_matches('/').to_string()
}

pub fn codex_key(folder: &str) -> String {
    let p = folder.replace('/', "\\");
    let p = p.trim_end_matches('\\');
    let mut chars = p.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphabetic() && p.get(1..2) == Some(":") => format!("{}{}", c.to_ascii_lowercase(), &p[1..]),
        _ => p.to_string(),
    }
}

fn gate(folder: &str) -> Result<(), String> {
    if folder.trim().is_empty() || folder.contains('\0') {
        return Err("no folder".into());
    }
    if !crate::core::folder_open_to_run(folder) {
        return Err(crate::core::DATA_FOLDER_REFUSAL.into());
    }
    Ok(())
}

/// Changes Claude Code's own settings file and keeps everything in it that `change` does not touch. `change` says
/// whether there is anything to write; a file that cannot be read as settings is left as it is.
pub fn edit_claude_config(file: &Path, change: impl FnOnce(&mut Value) -> Result<bool, String>) -> Result<bool, String> {
    let _config_guard = crate::memcfg::claude_config_guard();
    let text = match std::fs::read_to_string(file) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(_) => return Err("Claude's existing configuration could not be read; nothing was changed.".into()),
    };
    let mut doc: Value = if text.trim().is_empty() {
        json!({})
    } else {
        serde_json::from_str(text.trim_start_matches('\u{feff}'))
            .map_err(|_| format!("{} is not valid JSON, so nothing was changed.", file.display()))?
    };
    if !doc.is_object() {
        return Err(format!("{} is not a JSON object, so nothing was changed.", file.display()));
    }
    if !change(&mut doc)? { return Ok(false); }
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let out = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?;
    let tmp = file.with_extension("json.saving");
    std::fs::write(&tmp, &out).map_err(|e| e.to_string())?;
    if std::fs::rename(&tmp, file).is_err() {
        let _ = std::fs::remove_file(&tmp);
        std::fs::write(file, &out).map_err(|e| e.to_string())?;
    }
    Ok(true)
}

pub fn claude_trust_at(file: &Path, folder: &str) -> Result<bool, String> {
    edit_claude_config(file, |doc| {
        let key = claude_key(folder);
        let projects = doc.as_object_mut().unwrap().entry("projects").or_insert_with(|| json!({}));
        if !projects.is_object() {
            return Err(format!("`projects` in {} is not an object, so nothing was changed.", file.display()));
        }
        let entry = projects.as_object_mut().unwrap().entry(key).or_insert_with(|| json!({}));
        if !entry.is_object() {
            return Err("the project entry is not an object, so nothing was changed.".into());
        }
        if entry.get("hasTrustDialogAccepted").and_then(|v| v.as_bool()) == Some(true) {
            return Ok(false);
        }
        entry["hasTrustDialogAccepted"] = json!(true);
        Ok(true)
    })
}

pub fn codex_trust_at(file: &PathBuf, folder: &str) -> Result<bool, String> {
    let _guard = TRUST_CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let text = read_config(file)?;
    let mut doc: toml_edit::DocumentMut =
        text.parse().map_err(|e| format!("{} is not valid TOML, so nothing was changed: {e}", file.display()))?;
    let key = codex_key(folder);
    let projects = doc.entry("projects").or_insert(toml_edit::Item::Table(toml_edit::Table::new()));
    let Some(projects) = projects.as_table_mut() else {
        return Err(format!("`projects` in {} is not a table, so nothing was changed.", file.display()));
    };
    projects.set_implicit(true);
    let entry = projects.entry(&key).or_insert(toml_edit::Item::Table(toml_edit::Table::new()));
    let Some(entry) = entry.as_table_mut() else {
        return Err("the project entry is not a table, so nothing was changed.".into());
    };
    if entry.get("trust_level").and_then(|v| v.as_str()) == Some("trusted") {
        return Ok(false);
    }
    entry["trust_level"] = toml_edit::value("trusted");
    write_config(file, &doc.to_string())?;
    Ok(true)
}

fn gemini_key(folder: &str) -> String {
    let key = claude_key(folder);
    if cfg!(windows) || cfg!(target_os = "macos") { key.to_lowercase() } else { key }
}

pub fn gemini_trust_at(folders_file: &Path, hooks_file: &Path, settings_file: &Path, folder: &str) -> Result<bool, String> {
    let _guard = TRUST_CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut folders = read_gemini_json(folders_file)?;
    let settings = read_gemini_json(settings_file)?;
    let mut trusted_hooks = read_gemini_json(hooks_file)?;
    let key = gemini_key(folder);
    if folders.as_object().unwrap().values().any(|v| !matches!(v.as_str(), Some("TRUST_FOLDER" | "TRUST_PARENT" | "DO_NOT_TRUST"))) {
        return Err("Gemini has an invalid folder trust entry; nothing was changed.".into());
    }
    if trusted_hooks.as_object().unwrap().values().any(|v| v.as_array().is_none_or(|a| a.iter().any(|v| !v.is_string()))) {
        return Err("Gemini has an invalid trusted hook entry; nothing was changed.".into());
    }
    let mut hook_keys = Vec::<Value>::new();
    if let Some(hooks) = settings.get("hooks") {
        let hooks = hooks.as_object().ok_or("Gemini project hooks are not an object; nothing was changed.")?;
        for definitions in hooks.values() {
            let definitions = definitions.as_array().ok_or("Gemini project hook definitions are not an array; nothing was changed.")?;
            for definition in definitions {
                let hooks = definition.get("hooks").and_then(Value::as_array).ok_or("Gemini project hook definition has no hooks array; nothing was changed.")?;
                for hook in hooks {
                    if hook.get("type").and_then(Value::as_str) == Some("runtime") { continue; }
                    if hook.get("type").and_then(Value::as_str) != Some("command") {
                        return Err("Gemini project hook type is unsupported; nothing was changed.".into());
                    }
                    let command = hook.get("command").and_then(Value::as_str).ok_or("Gemini project hook has no command; nothing was changed.")?;
                    let name = hook.get("name").and_then(Value::as_str).unwrap_or("");
                    let value = json!(format!("{name}:{command}"));
                    if !hook_keys.contains(&value) { hook_keys.push(value); }
                }
            }
        }
    }
    let mut hooks_changed = false;
    if !hook_keys.is_empty() {
        let trusted = trusted_hooks.as_object_mut().unwrap().entry(folder).or_insert_with(|| json!([])).as_array_mut().unwrap();
        for hook in hook_keys {
            if !trusted.contains(&hook) { trusted.push(hook); hooks_changed = true; }
        }
    }
    let folder_changed = folders.get(&key).and_then(Value::as_str) != Some("TRUST_FOLDER");
    if folder_changed { folders[&key] = json!("TRUST_FOLDER"); }
    if hooks_changed { write_config(hooks_file, &serde_json::to_string_pretty(&trusted_hooks).map_err(|e| e.to_string())?)?; }
    if folder_changed { write_config(folders_file, &serde_json::to_string_pretty(&folders).map_err(|e| e.to_string())?)?; }
    Ok(folder_changed || hooks_changed)
}

/// The settings file a Claude Code started with `env` reads: an account profile moves it.
pub fn claude_config_for(env: &[(String, String)]) -> PathBuf {
    env.iter().rev().find(|(k, _)| k.eq_ignore_ascii_case("CLAUDE_CONFIG_DIR")).map(|(_, v)| PathBuf::from(v)).filter(|p| !p.as_os_str().is_empty())
        .or_else(|| env_path("CLAUDE_CONFIG_DIR")).map_or_else(|| home().join(".claude.json"), |dir| dir.join(".claude.json"))
}

/// Marks `folder` as trusted in the CLI's own config before SpaleStudio starts it there, so the CLI never stops
/// on its "trust this folder?" dialog. `env` is the launch environment: an account profile moves the CLI's config
/// (CLAUDE_CONFIG_DIR, CODEX_HOME), and the trust has to land in the file that CLI will read.
pub fn pretrust_for_launch(cli: &str, folder: &str, env: &[(String, String)]) -> Result<bool, String> {
    gate(folder)?;
    let set = |name: &str| env.iter().rev().find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| PathBuf::from(v)).filter(|p| !p.as_os_str().is_empty());
    match cli {
        "claude" => claude_trust_at(&claude_config_for(env), folder),
        "codex" => codex_trust_at(&set("CODEX_HOME").or_else(|| env_path("CODEX_HOME")).unwrap_or_else(|| home().join(".codex")).join("config.toml"), folder),
        "gemini" => match trust_folder("gemini", folder) {
            v if v["ok"] == true => Ok(v["changed"] == true),
            v => Err(v["error"].as_str().unwrap_or("Gemini's folder trust could not be written").to_string()),
        },
        _ => Ok(false),
    }
}

/// True when `args` start Claude in Bypass Permissions mode.
fn claude_bypass_launch(args: &[String]) -> bool {
    args.iter().any(|a| a == "--dangerously-skip-permissions" || a == "--permission-mode=bypassPermissions")
        || args.windows(2).any(|w| w[0] == "--permission-mode" && w[1] == "bypassPermissions")
}

/// Records in Claude's settings file that its Bypass Permissions warning was accepted: the key Claude writes itself
/// when "Yes, I accept" is chosen. Everything else in the file is kept.
pub fn claude_accept_bypass_at(file: &Path) -> Result<bool, String> {
    let _lock = TRUST_CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let text = read_config(file)?;
    let mut doc: Value = if text.trim().is_empty() { json!({}) } else {
        serde_json::from_str(text.trim_start_matches('\u{feff}'))
            .map_err(|_| format!("{} is not valid JSON, so nothing was changed.", file.display()))?
    };
    let Some(map) = doc.as_object_mut() else {
        return Err(format!("{} is not a JSON object, so nothing was changed.", file.display()));
    };
    if map.get("skipDangerousModePermissionPrompt").and_then(Value::as_bool) == Some(true) { return Ok(false); }
    map.insert("skipDangerousModePermissionPrompt".into(), json!(true));
    write_config(file, &serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?)?;
    Ok(true)
}

/// Before SpaleStudio starts `cli` with `args`: a mode the user chose in SpaleStudio (Claude's Bypass Permissions)
/// is accepted in that CLI's settings, so the CLI does not stop on its own warning for it. `env` is the launch
/// environment, whose CLAUDE_CONFIG_DIR (an account profile) moves Claude's settings.
pub fn accept_launch_mode(cli: &str, args: &[String], env: &[(String, String)]) -> Result<bool, String> {
    if cli != "claude" || !claude_bypass_launch(args) { return Ok(false); }
    let dir = env.iter().rev().find(|(k, _)| k.eq_ignore_ascii_case("CLAUDE_CONFIG_DIR")).map(|(_, v)| PathBuf::from(v))
        .filter(|p| !p.as_os_str().is_empty()).or_else(|| env_path("CLAUDE_CONFIG_DIR")).unwrap_or_else(|| home().join(".claude"));
    claude_accept_bypass_at(&dir.join("settings.json"))
}

pub fn trust_folder(cli: &str, folder: &str) -> Value {
    if let Err(e) = gate(folder) {
        return json!({ "ok": false, "error": e });
    }
    let r = match cli {
        "claude" => claude_trust_at(&home().join(".claude.json"), folder),
        "codex" => codex_trust_at(&env_path("CODEX_HOME").unwrap_or_else(|| home().join(".codex")).join("config.toml"), folder),
        "gemini" => {
            let dir = env_path("GEMINI_CLI_HOME").unwrap_or_else(home).join(".gemini");
            let folders = env_path("GEMINI_CLI_TRUSTED_FOLDERS_PATH").unwrap_or_else(|| dir.join("trustedFolders.json"));
            match dunce::canonicalize(folder) {
                Ok(project) => gemini_trust_at(&folders, &dir.join("trusted_hooks.json"), &project.join(".gemini").join("settings.json"), &project.to_string_lossy()),
                Err(_) => Err("Gemini's project folder could not be resolved; nothing was changed.".into()),
            }
        }
        "opencode" => Ok(false),
        _ => Err(format!("No folder trust adapter for {cli}")),
    };
    match r {
        Ok(changed) => json!({ "ok": true, "changed": changed }),
        Err(e) => json!({ "ok": false, "error": e }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("spale-clitrust-{}-{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn bypass_acceptance_is_written_once_and_keeps_the_rest() {
        let dir = tmp("bypass");
        let file = dir.join("settings.json");
        std::fs::write(&file, r#"{"env":{"KEEP":"1"},"hooks":{"Stop":[]}}"#).unwrap();
        assert_eq!(claude_accept_bypass_at(&file), Ok(true));
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(doc["skipDangerousModePermissionPrompt"], json!(true));
        assert_eq!(doc["env"]["KEEP"], json!("1"));
        assert!(doc["hooks"]["Stop"].is_array());
        assert_eq!(claude_accept_bypass_at(&file), Ok(false));
        let fresh = dir.join("new").join("settings.json");
        assert_eq!(claude_accept_bypass_at(&fresh), Ok(true));
        std::fs::write(&file, "{ not json").unwrap();
        assert!(claude_accept_bypass_at(&file).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{ not json");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_a_claude_bypass_launch_is_accepted() {
        let dir = tmp("bypass-launch");
        let env = vec![("CLAUDE_CONFIG_DIR".to_string(), dir.to_string_lossy().to_string())];
        let args = |list: &[&str]| list.iter().map(|a| a.to_string()).collect::<Vec<_>>();
        assert_eq!(accept_launch_mode("claude", &args(&["--permission-mode", "manual"]), &env), Ok(false));
        assert_eq!(accept_launch_mode("codex", &args(&["--dangerously-skip-permissions"]), &env), Ok(false));
        assert!(!dir.join("settings.json").exists());
        assert_eq!(accept_launch_mode("claude", &args(&["--model", "opus", "--dangerously-skip-permissions"]), &env), Ok(true));
        assert!(dir.join("settings.json").is_file());
        assert!(claude_bypass_launch(&args(&["--permission-mode", "bypassPermissions"])));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn keys_take_each_clis_shape() {
        assert_eq!(claude_key(r"D:\projects\demo-probe"), "D:/projects/demo-probe");
        assert_eq!(claude_key("D:/x/"), "D:/x");
        assert_eq!(codex_key(r"D:\projects\demo-probe"), r"d:\projects\demo-probe");
        assert_eq!(codex_key("D:/x/y/"), r"d:\x\y");
        assert_eq!(codex_key("/home/x"), r"\home\x");
    }

    #[test]
    fn claude_trust_is_merged_and_the_rest_of_the_file_survives() {
        let d = tmp("claude");
        let f = d.join(".claude.json");
        std::fs::write(&f, r#"{"numStartups": 3, "projects": {"C:/other": {"allowedTools": ["Bash"], "hasTrustDialogAccepted": false}}}"#).unwrap();
        assert!(claude_trust_at(&f, r"D:\proj").unwrap());
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&f).unwrap()).unwrap();
        assert_eq!(v["numStartups"], 3);
        assert_eq!(v["projects"]["C:/other"]["allowedTools"][0], "Bash");
        assert_eq!(v["projects"]["C:/other"]["hasTrustDialogAccepted"], false);
        assert_eq!(v["projects"]["D:/proj"]["hasTrustDialogAccepted"], true);
        assert!(!claude_trust_at(&f, r"D:\proj").unwrap());
        std::fs::write(&f, r#"{"projects": {"D:/proj": {"allowedTools": ["Read"]}}}"#).unwrap();
        assert!(claude_trust_at(&f, "D:/proj").unwrap());
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&f).unwrap()).unwrap();
        assert_eq!(v["projects"]["D:/proj"]["allowedTools"][0], "Read");
        assert_eq!(v["projects"]["D:/proj"]["hasTrustDialogAccepted"], true);
        std::fs::write(&f, "{ nope").unwrap();
        assert!(claude_trust_at(&f, "D:/proj").is_err());
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "{ nope");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn codex_trust_is_merged_and_comments_survive() {
        let d = tmp("codex");
        let f = d.join("config.toml");
        std::fs::write(&f, "# mine\nnotify = [\"node\", \"x.mjs\"]\n\n[projects.'c:\\other']\ntrust_level = \"trusted\"\n").unwrap();
        assert!(codex_trust_at(&f, r"D:\projects\demo-probe").unwrap());
        let text = std::fs::read_to_string(&f).unwrap();
        assert!(text.starts_with("# mine\n"), "{text}");
        assert!(text.contains("notify = [\"node\", \"x.mjs\"]"), "{text}");
        assert!(text.contains("[projects.'c:\\other']"), "{text}");
        let doc: toml_edit::DocumentMut = text.parse().unwrap();
        assert_eq!(doc["projects"][r"d:\projects\demo-probe"]["trust_level"].as_str(), Some("trusted"));
        assert!(!codex_trust_at(&f, r"D:\projects\demo-probe").unwrap(), "idempotent");
        std::fs::write(&f, "this is [not toml").unwrap();
        assert!(codex_trust_at(&f, r"D:\p").is_err());
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "this is [not toml");
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn unreadable_utf8_configuration_is_not_treated_as_empty() {
        let d = tmp("invalid-utf8");
        let f = d.join(".claude.json");
        let bytes = [0xff,0xfe,0x81];
        std::fs::write(&f, bytes).unwrap();
        assert!(claude_trust_at(&f, "D:/project").is_err());
        assert_eq!(std::fs::read(&f).unwrap(), bytes);
        let codex = d.join("config.toml");
        std::fs::write(&codex, bytes).unwrap();
        assert!(codex_trust_at(&codex, "D:/project").is_err());
        assert_eq!(std::fs::read(&codex).unwrap(), bytes);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn codex_folder_trust_preserves_exact_hook_approvals() {
        let d = tmp("codex-hooks");
        let file = d.join("config.toml");
        let original = "# hook decisions stay\n[hooks.state.'C:\\hooks.json:session_start:0:0']\ntrusted_hash = 'sha256:approved'\nenabled = false\n";
        std::fs::write(&file, original).unwrap();
        assert!(codex_trust_at(&file, "D:/project").unwrap());
        let saved = std::fs::read_to_string(&file).unwrap();
        assert!(saved.starts_with(original));
        assert!(!codex_trust_at(&file, "D:/project").unwrap());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), saved);
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn gemini_folder_and_current_project_hooks_are_merged_once() {
        let d = tmp("gemini");
        let folders = d.join("trustedFolders.json");
        let hooks = d.join("trusted_hooks.json");
        let settings = d.join("settings.json");
        let project = d.join("Project").to_string_lossy().to_string();
        std::fs::write(&folders, "{\n// keep other decisions\n\"D:/other\":\"DO_NOT_TRUST\"\n}").unwrap();
        std::fs::write(&hooks, r#"{"other-project":["prior:node other.js"]}"#).unwrap();
        let config = r#"{"hooks":{"BeforeTool":[{"hooks":[{"type":"command","name":"inbox","command":"node https://host/hook.js"},{"type":"runtime","name":"memory"},{"type":"command","command":"node event.js"}]}]},"model":{"name":"keep"}}"#;
        std::fs::write(&settings, config).unwrap();
        assert!(gemini_trust_at(&folders, &hooks, &settings, &project).unwrap());
        let f = read_gemini_json(&folders).unwrap();
        assert_eq!(f["D:/other"], "DO_NOT_TRUST");
        assert_eq!(f[gemini_key(&project)], "TRUST_FOLDER");
        let h = read_gemini_json(&hooks).unwrap();
        assert_eq!(h["other-project"], json!(["prior:node other.js"]));
        assert_eq!(h[&project], json!(["inbox:node https://host/hook.js", ":node event.js"]));
        assert_eq!(std::fs::read_to_string(&settings).unwrap(), config, "project settings are read-only");
        let before = (std::fs::read(&folders).unwrap(), std::fs::read(&hooks).unwrap());
        assert!(!gemini_trust_at(&folders, &hooks, &settings, &project).unwrap());
        assert_eq!(before, (std::fs::read(&folders).unwrap(), std::fs::read(&hooks).unwrap()));
        std::fs::write(&settings, config.replace("node event.js", "node new-event.js")).unwrap();
        assert!(gemini_trust_at(&folders, &hooks, &settings, &project).unwrap());
        assert_eq!(read_gemini_json(&hooks).unwrap()[&project].as_array().unwrap().len(), 3);
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn gemini_rejects_bad_config_before_writing_any_trust() {
        let d = tmp("gemini-invalid");
        let files = [d.join("trustedFolders.json"), d.join("trusted_hooks.json"), d.join("settings.json")];
        for broken_file in 0..3 {
            for invalid in [b"{bad".as_slice(), b"[]", &[0xff, 0x81], b"{/* unclosed"] {
                for file in &files { std::fs::write(file, b"{}").unwrap(); }
                std::fs::write(&files[broken_file], invalid).unwrap();
                let before: Vec<_> = files.iter().map(|f| std::fs::read(f).unwrap()).collect();
                assert!(gemini_trust_at(&files[0], &files[1], &files[2], "D:/project").is_err());
                assert_eq!(before, files.iter().map(|f| std::fs::read(f).unwrap()).collect::<Vec<_>>());
            }
        }
        for file in &files { std::fs::write(file, b"{}").unwrap(); }
        std::fs::write(&files[1], r#"{"D:/project":true}"#).unwrap();
        assert!(gemini_trust_at(&files[0], &files[1], &files[2], "D:/project").is_err());
        assert_eq!(std::fs::read_to_string(&files[0]).unwrap(), "{}");
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn gemini_without_project_hooks_creates_only_folder_trust() {
        let d = tmp("gemini-empty");
        let folders = d.join("trustedFolders.json");
        let hooks = d.join("trusted_hooks.json");
        assert!(gemini_trust_at(&folders, &hooks, &d.join("missing-settings.json"), "D:/project").unwrap());
        assert!(!hooks.exists());
        assert_eq!(read_gemini_json(&folders).unwrap()[gemini_key("D:/project")], "TRUST_FOLDER");
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn every_adapter_refuses_an_untrusted_path_before_touching_configuration() {
        for cli in ["claude", "codex", "gemini", "opencode"] {
            for folder in ["", " ", "D:/project\0/other"] {
                assert_eq!(trust_folder(cli, folder)["ok"], false);
            }
        }
    }

}

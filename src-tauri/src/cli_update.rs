use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};

pub fn resolution(abs: &Path) -> Value {
    resolution_with(abs, &std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into()))
}
pub(crate) fn resolution_with(abs: &Path, comspec: &str) -> Value {
    let name = abs.to_string_lossy().into_owned();
    match abs.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "cmd" | "bat" => json!({"file":comspec,"args":["/d","/s","/c",name],"resolvedFrom":name}),
        "ps1" => json!({"file":"powershell.exe","args":["-ExecutionPolicy","Bypass","-NoProfile","-File",name],"resolvedFrom":name}),
        _ => json!({"file":name,"args":[],"resolvedFrom":name}),
    }
}
fn run(mode: &str, found: &Path) -> Result<Value, String> {
    let _installation=crate::automation_cli_install::probe_guard("codex")?;
    static SERIAL: OnceLock<Mutex<()>> = OnceLock::new();
    let _guard = SERIAL.get_or_init(|| Mutex::new(())).lock().map_err(|_|"Codex updater unavailable")?;
    let root = crate::core::user_data_path().join("tools").join("codex-updates");
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let helper = root.join("update.mjs");
    let source = include_str!(concat!(env!("OUT_DIR"), "/codex_update.mjs"));
    if std::fs::read_to_string(&helper).ok().as_deref() != Some(source) {
        std::fs::write(&helper, source).map_err(|e| e.to_string())?;
    }
    let node = crate::toolchain::locate_cli("node").ok_or("Node.js is required to prepare Codex updates")?;
    let npm = crate::toolchain::locate_cli("npm").and_then(|p| p.parent().map(|p| p.join("node_modules/npm/bin/npm-cli.js")))
        .filter(|p| p.is_file()).or_else(|| node.parent().map(|p| p.join("node_modules/npm/bin/npm-cli.js")).filter(|p| p.is_file()));
    drop(_guard);
    let mut command=Command::new(node);
    command.arg(&helper).arg(mode).arg(&root).arg(found)
        .arg(npm.unwrap_or_default()).creation_flags(0x0800_0000).stdin(Stdio::null());
    let output=crate::managed_process::run_provider_probe(command,None,std::time::Duration::from_secs(30*60),4*1024*1024,"codex")?;
    let value: Value = serde_json::from_slice(&output.stdout).map_err(|_|"Codex update returned no valid result".to_string())?;
    if value["error"].is_string() { return Ok(value); }
    if output.code!=Some(0) { return Err("Codex update did not finish successfully".into()); }
    Ok(value)
}
fn read_shared(path: &Path) -> std::io::Result<Vec<u8>> {
    use std::io::Read;
    use std::os::windows::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new().read(true).share_mode(1 | 2 | 4).open(path)?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn managed_launcher(root: &Path) -> Option<PathBuf> {
    let state_file = root.join("state.json");
    if std::fs::metadata(&state_file).ok()?.len() > 32_768 { return None; }
    let state: Value = serde_json::from_slice(&read_shared(&state_file).ok()?).ok()?;
    let managed = &state["managed"];
    let version = managed["version"].as_str()?;
    let parts: Vec<_> = version.split('.').collect();
    if parts.len() != 3 || parts.iter().any(|part| part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit())) { return None; }
    let directory = managed["directory"].as_str().unwrap_or(version);
    if directory != version {
        let suffix = directory.strip_prefix(&format!("{version}-"))?;
        if suffix.len() != 36 || !suffix.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') { return None; }
    }
    let launcher = root.join("versions").join(directory).join("codex.cmd");
    launcher.is_file().then_some(launcher)
}

pub fn locate_for_inspection(cli: &str) -> Option<PathBuf> {
    if cli == "codex" {
        let root = crate::core::user_data_path().join("tools").join("codex-updates");
        if let Some(path) = managed_launcher(&root) { return Some(path); }
    }
    crate::toolchain::locate_cli(cli)
}

fn updater_is_running(root: &Path) -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    let lock: Value = read_shared(&root.join("update.lock")).ok()
        .filter(|bytes| bytes.len() < 1024).and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or(Value::Null);
    let Some(pid) = lock["pid"].as_u64().and_then(|pid| u32::try_from(pid).ok()).filter(|pid| *pid > 0) else { return false; };
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return false; };
        let mut code = 0;
        let running = GetExitCodeProcess(handle, &mut code).is_ok() && code == 259;
        let _ = CloseHandle(handle);
        running
    }
}

fn status_at(root: &Path, running: impl FnOnce(&Path) -> bool) -> Value {
    let idle = json!({"agent":"codex","state":"idle","phase":"checking","progress":null,"progressKind":null,"installed":false,"updatedAt":0});
    let Some(mut value) = read_shared(&root.join("progress.json")).ok().filter(|bytes| bytes.len() < 8192)
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok()).filter(Value::is_object) else { return idle; };
    if !matches!(value["state"].as_str(), Some("checking" | "updating" | "ready" | "failed")) { return idle; }
    value["agent"] = json!("codex");
    if let Some(progress) = value["progress"].as_f64() { value["progress"] = json!(progress.clamp(0.0, 100.0)); }
    if matches!(value["state"].as_str(), Some("checking" | "updating")) && !running(root) {
        value["state"] = json!("failed"); value["phase"] = json!("failed");
        value["progress"] = Value::Null; value["progressKind"] = Value::Null;
        value["errorCode"] = json!("update-failed");
        value["message"] = json!("The Codex update stopped before it finished. Retry opening the agents.");
    }
    value
}

pub fn status(cli: &str) -> Value {
    if cli != "codex" { return json!({"agent":cli,"state":"idle","phase":"checking","progress":null,"progressKind":null,"installed":false,"updatedAt":0}); }
    status_at(&crate::core::user_data_path().join("tools").join("codex-updates"), updater_is_running)
}

pub fn prepare(cli: &str) -> Value { prepared(cli, "prepare") }
pub fn update(cli: &str) -> Value { prepared(cli, "update") }

fn prepared(cli: &str, mode: &str) -> Value {
    let Some(found) = crate::toolchain::locate_cli(cli).or_else(|| locate_for_inspection(cli)) else { return json!({"error":"not-found","agent":cli}); };
    if cli != "codex" || crate::toolchain::locate_cli("node").is_none() { return resolution(&found); }
    match run(mode, &found) {
        Ok(mut value) if value["error"].is_string() => { value["agent"] = json!(cli); value }
        Ok(value) => match value["path"].as_str().map(PathBuf::from).filter(|p| p.is_absolute() && p.is_file()) {
            Some(path) => { let mut result = resolution(&path); result["managedUpdates"] = json!(true); result["version"] = value["version"].clone(); result["updated"] = value["updated"].clone(); result["warning"] = value["warning"].clone(); result }
            None => json!({"error":"Codex update did not return an installed launcher","errorCode":"update-failed","agent":cli}),
        },
        Err(error) => json!({"error":error,"errorCode":"update-failed","agent":cli}),
    }
}
pub fn start_refresh() {
    let _ = std::thread::Builder::new().name("cli-update-discovery".into()).spawn(|| {
        loop {
            if let Some(found) = locate_for_inspection("codex") { let _ = run("refresh", &found); }
            std::thread::sleep(std::time::Duration::from_secs(6 * 60 * 60));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn progress_reads_without_waiting_and_abandoned_updates_are_not_left_running() {
        let root = std::env::temp_dir().join(format!("spale-update-progress-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir_all(&root).unwrap();
        let progress = root.join("progress.json");
        assert_eq!(status_at(&root, |_| panic!("idle must not probe a process"))["state"], "idle");
        std::fs::write(&progress, json!({"agent":"codex","state":"updating","phase":"downloading","progress":42,"progressKind":"bytes","installed":true,"updatedAt":123}).to_string()).unwrap();
        let current = status_at(&root, |_| true);
        assert_eq!(current["progress"], 42.0); assert_eq!(current["state"], "updating");
        let stopped = status_at(&root, |_| false);
        assert_eq!(stopped["state"], "failed"); assert_eq!(stopped["installed"], true);
        assert!(stopped["progress"].is_null());
        std::fs::write(&progress, json!({"state":"ready","phase":"ready","progress":100}).to_string()).unwrap();
        assert_eq!(status_at(&root, |_| panic!("ready must not probe a process"))["state"], "ready");
        std::fs::write(&progress, "invalid json").unwrap();
        assert_eq!(status_at(&root, |_| false)["state"], "idle");
        std::fs::remove_file(progress).unwrap(); std::fs::remove_dir(root).unwrap();
    }
    #[test]
    fn lock_process_probe_distinguishes_running_and_missing_helpers() {
        let root = std::env::temp_dir().join(format!("spale-update-pid-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir_all(&root).unwrap();
        let lock = root.join("update.lock");
        std::fs::write(&lock, json!({"pid":std::process::id()}).to_string()).unwrap();
        assert!(updater_is_running(&root));
        std::fs::write(&lock, json!({"pid":u32::MAX}).to_string()).unwrap();
        assert!(!updater_is_running(&root));
        std::fs::remove_file(lock).unwrap(); std::fs::remove_dir(root).unwrap();
    }
    #[test]
    fn private_launcher_survives_a_missing_global_shim_and_rejects_cache_paths() {
        let root = std::env::temp_dir().join(format!("spale-managed-launcher-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let directory = "0.155.1-12345678-1234-1234-1234-123456789abc";
        let launcher = root.join("versions").join(directory).join("codex.cmd");
        std::fs::create_dir_all(launcher.parent().unwrap()).unwrap();
        std::fs::write(&launcher, "fixture").unwrap();
        let state = root.join("state.json");
        std::fs::write(&state, json!({"managed":{"version":"0.155.1","directory":directory}}).to_string()).unwrap();
        assert_eq!(managed_launcher(&root), Some(launcher.clone()));
        for invalid in ["../outside", "0.155.1-../outside", "C:/outside"] {
            std::fs::write(&state, json!({"managed":{"version":"0.155.1","directory":invalid}}).to_string()).unwrap();
            assert_eq!(managed_launcher(&root), None);
        }
        std::fs::write(&state, json!({"managed":{"version":"../outside"}}).to_string()).unwrap();
        assert_eq!(managed_launcher(&root), None);
        std::fs::write(&state, json!({"managed":{"version":"0.155.1","directory":directory}}).to_string()).unwrap();
        std::fs::remove_file(&launcher).unwrap();
        assert_eq!(managed_launcher(&root), None);
        let cleanup = root.canonicalize().unwrap();
        let temporary = std::env::temp_dir().canonicalize().unwrap();
        assert_eq!(cleanup.parent(), Some(temporary.as_path()));
        assert!(cleanup.file_name().unwrap().to_string_lossy().starts_with("spale-managed-launcher-"));
        std::fs::remove_dir_all(cleanup).unwrap();
    }
}

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

const FRAME_DATA: u8 = 0;
const FRAME_SIZE: u8 = 1;
const FRAME_EXIT: u8 = 2;
const MAX_FRAME: usize = 1 << 20;
const HELLO_WAIT: Duration = Duration::from_secs(if cfg!(test) { 1 } else { 10 });

fn host_file(admin: bool) -> PathBuf {
    crate::core::user_data_path().join(if admin { "terminal-host-admin.json" } else { "terminal-host.json" })
}

fn settings_file() -> PathBuf { crate::core::user_data_path().join("terminal-host-settings.json") }

pub fn auto_start_in(text: Option<&str>) -> bool {
    text.and_then(|text| serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')).ok())
        .and_then(|v| v["autoStart"].as_bool()).unwrap_or(true)
}

fn auto_start() -> bool { auto_start_in(std::fs::read_to_string(settings_file()).ok().as_deref()) }

pub fn set_auto_start(on: bool) -> Result<Value, String> {
    let file = settings_file();
    if let Some(dir) = file.parent() { let _ = std::fs::create_dir_all(dir); }
    std::fs::write(&file, json!({ "autoStart": on }).to_string()).map_err(|e| format!("The setting could not be saved: {e}"))?;
    #[cfg(windows)]
    {
        if on { ensure_open_task(); }
        else { let _ = hidden("schtasks.exe").args(["/delete", "/tn", &format!("{TASK_FOLDER}{TASK_OPEN}"), "/f"]).output(); }
    }
    Ok(status())
}

const TASK_FOLDER: &str = r"\SpaleStudio\";
const TASK_OPEN: &str = "Open SpaleStudio";
const TASK_ADMIN: &str = "Administrator terminals";

fn hidden(program: &str) -> std::process::Command {
    let mut command = std::process::Command::new(program);
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; command.creation_flags(0x0800_0000); }
    command
}

fn new_token() -> Result<String, String> {
    let mut secret = [0u8; 32];
    getrandom::fill(&mut secret).map_err(|_| "No randomness for the terminal host's token.".to_string())?;
    Ok(secret.iter().map(|b| format!("{b:02x}")).collect())
}

fn publish(admin: bool) -> Result<(TcpListener, Arc<String>, u16), String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("The terminal host could not listen: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = new_token()?;
    let file = host_file(admin);
    if let Some(dir) = file.parent() { let _ = std::fs::create_dir_all(dir); }
    std::fs::write(&file, json!({ "port": port, "token": token, "pid": std::process::id() }).to_string())
        .map_err(|e| format!("The terminal host could not write where it is: {e}"))?;
    Ok((listener, Arc::new(token), port))
}

fn reach(admin: bool) -> Option<(Value, TcpStream)> {
    let host: Value = serde_json::from_str(&std::fs::read_to_string(host_file(admin)).ok()?).ok()?;
    let port = host["port"].as_u64()? as u16;
    let stream = TcpStream::connect_timeout(&std::net::SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_secs(2)).ok()?;
    Some((host, stream))
}

fn studio_open() -> bool { reach(false).is_some() }

#[cfg(windows)]
fn register_app_path() {
    let Ok(exe) = std::env::current_exe() else { return };
    if !crate::system::installed_program() { return; }
    let key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\App Paths\SpaleStudio.exe";
    let _ = hidden("reg.exe").args(["add", key, "/ve", "/d", &exe.to_string_lossy(), "/f"]).output();
    if let Some(dir) = exe.parent() { let _ = hidden("reg.exe").args(["add", key, "/v", "Path", "/d", &dir.to_string_lossy(), "/f"]).output(); }
}

/// The task that opens SpaleStudio on this desktop when another computer or spx asks over ssh. It runs as this
/// user at the normal level, so Windows lets this user make it without asking; only the administrator task needs
/// the prompt in Settings > SSH. It is made whenever it is missing and starting from other computers is on.
const REGISTER_OPEN_TASK: &str = r##"
  $cmd = Join-Path $env:SystemRoot 'System32\cmd.exe'
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
  $open = New-ScheduledTaskAction -Execute $cmd -Argument '/c start "" SpaleStudio.exe'
  $mine = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskPath '\SpaleStudio\' -TaskName 'Open SpaleStudio' -Action $open -Principal $mine -Settings $settings -Force | Out-Null
"##;

const OPEN_TASK_SCRIPT: &str = r##"
param([string]$Result)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  $user = if ($env:USERDOMAIN) { "$env:USERDOMAIN\$env:USERNAME" } else { $env:USERNAME }
  #REGISTER#
  'ok' | Set-Content -Encoding UTF8 -LiteralPath $Result
} catch {
  $_.Exception.Message | Set-Content -Encoding UTF8 -LiteralPath $Result
}
"##;

#[cfg(windows)]
fn open_task_exists() -> bool {
    hidden("schtasks.exe").args(["/query", "/tn", &format!("{TASK_FOLDER}{TASK_OPEN}")]).output().is_ok_and(|output| output.status.success())
}

#[cfg(windows)]
fn ensure_open_task() {
    if !crate::system::installed_program() || !auto_start() || open_task_exists() { return; }
    let dir = std::env::temp_dir().join(format!("spalestudio-open-task-{}", crate::core::new_uuid()));
    if std::fs::create_dir_all(&dir).is_err() { return; }
    let (script, result) = (dir.join("open-task.ps1"), dir.join("result.txt"));
    if std::fs::write(&script, format!("\u{feff}{}", OPEN_TASK_SCRIPT.replace("#REGISTER#", REGISTER_OPEN_TASK))).is_ok() {
        let _ = hidden("powershell.exe").args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
            .arg(&script).arg("-Result").arg(&result).output();
        let said = std::fs::read_to_string(&result).unwrap_or_default();
        let said = said.trim_start_matches('\u{feff}').trim();
        if said != "ok" { crate::logline(&format!("[terminal-host] the Open SpaleStudio task was not made: {}", if said.is_empty() { "no answer" } else { said })); }
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// The same task, made on another computer over ssh: a SpaleStudio there from before 1.8.73 never made it, so it
/// could be opened only by hand. ssh's own session has another USERDOMAIN than the desktop, so the account is
/// read from the sign-in itself.
const OPEN_TASK_THERE: &str = r##"
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (-not (Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\SpaleStudio.exe')) { [Console]::Error.WriteLine('SpaleStudio has not been opened there yet.'); exit 3 }
try {
  $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  #REGISTER#
  exit 0
} catch { [Console]::Error.WriteLine(($_.Exception.Message -replace '\s+', ' ')); exit 4 }
"##;

/// The command line that makes the task there, for whichever shell ssh opens on that computer.
fn open_task_there_command() -> String {
    use base64::Engine;
    let script = OPEN_TASK_THERE.replace("#REGISTER#", REGISTER_OPEN_TASK);
    let utf16: Vec<u8> = script.trim().encode_utf16().flat_map(u16::to_le_bytes).collect();
    format!("powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand {}", base64::engine::general_purpose::STANDARD.encode(utf16))
}

/// Lets this computer open SpaleStudio on `computer`, unless starting it from elsewhere was turned off there.
/// Opens nothing itself: a terminal asked for there (`--attach`) starts it and waits for it.
pub fn allow_open_there(computer: &Value, name: &str) -> Result<(), String> {
    let settings = crate::sshremote::read_small_text(computer, "AppData/Roaming/spalestudio/terminal-host-settings.json").ok();
    if !auto_start_in(settings.as_deref()) {
        return Err(format!("Starting SpaleStudio from your other computers is turned off on {name}. Open it there, or turn it back on in Settings > SSH > This computer there."));
    }
    crate::sshremote::run_there(computer, &open_task_there_command())
        .map_err(|why| format!("SpaleStudio could not be started on {name}: {}", if why.is_empty() { "that computer did not say why." } else { &why }))
}

#[cfg(windows)]
fn write_attach_launcher() {
    let Ok(exe) = std::env::current_exe() else { return };
    if !crate::system::installed_program() { return; }
    let file = crate::core::user_data_path().join("attach.cmd");
    let text = attach_launcher(&exe.to_string_lossy());
    if std::fs::read_to_string(&file).ok().as_deref() == Some(text.as_str()) { return; }
    if let Some(dir) = file.parent() { let _ = std::fs::create_dir_all(dir); }
    if let Err(e) = std::fs::write(&file, text) { crate::logline(&format!("[terminal-host] attach.cmd not written: {e}")); }
}

fn attach_launcher(exe: &str) -> String {
    format!("@echo off\r\nrem SpaleStudio: a real terminal on this computer for your other computers (ssh).\r\n\"{}\" --attach %*\r\n", exe.replace('%', "%%"))
}

const REMOTE_SKILL: &str = "spale-browser-remote";

pub fn remote_browser_skill() -> String {
    let text = crate::memcfg::BROWSER_SKILL.replace("\r\n", "\n");
    let body = text.splitn(3, "---\n").nth(2).unwrap_or(&text).trim_start();
    format!(
        "---\nname: {REMOTE_SKILL}\ndescription: Open, read, click and test web pages in SpaleStudio's Browser on the computer this terminal was opened from. Use it for every web page whenever the AGENT_BROWSER_CDP environment variable is set; never Chrome, Edge or a default browser then.\n---\n\n\
         This applies when the environment variable `AGENT_BROWSER_CDP` is set: SpaleStudio opened this terminal \
         from another computer, and the person watches the pages in the Browser there. Without that variable, \
         this skill does not apply.\n\n{body}"
    )
}

fn place_remote_browser_skill() {
    let Some(home) = std::env::var_os("USERPROFILE").map(PathBuf::from) else { return };
    let text = remote_browser_skill();
    for base in [".claude", ".agents"] {
        let dir = home.join(base).join("skills").join(REMOTE_SKILL);
        let file = dir.join("SKILL.md");
        match std::fs::read_to_string(&file) {
            Ok(old) if old == text => continue,
            Ok(old) if !old.contains(&format!("name: {REMOTE_SKILL}")) => continue,
            _ => {}
        }
        if let Err(e) = std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(&file, &text)) {
            note(&format!("browser skill not written in {}: {e}", dir.display()));
        }
    }
}

fn note(line: &str) {
    let file = crate::core::user_data_path().join("terminal-host.log");
    if std::fs::metadata(&file).is_ok_and(|m| m.len() > 256 * 1024) {
        let _ = std::fs::rename(&file, file.with_extension("log.old"));
    }
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    if let Ok(mut out) = std::fs::OpenOptions::new().create(true).append(true).open(&file) {
        let _ = writeln!(out, "{stamp} [{}] {line}", std::process::id());
    }
}

pub fn whole_text(pending: &mut Vec<u8>, bytes: &[u8]) -> String {
    pending.extend_from_slice(bytes);
    let mut text = String::with_capacity(pending.len());
    let mut rest: &[u8] = pending;
    loop {
        match std::str::from_utf8(rest) {
            Ok(all) => { text.push_str(all); rest = &[]; break; }
            Err(e) => {
                let good = e.valid_up_to();
                text.push_str(std::str::from_utf8(&rest[..good]).unwrap_or_default());
                match e.error_len() {
                    Some(bad) => { text.push('\u{FFFD}'); rest = &rest[good + bad..]; }
                    None => { rest = &rest[good..]; break; }
                }
            }
        }
    }
    *pending = rest.to_vec();
    text
}

pub fn write_frame(out: &mut impl Write, kind: u8, payload: &[u8]) -> std::io::Result<()> {
    let mut frame = Vec::with_capacity(5 + payload.len());
    frame.push(kind);
    frame.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    frame.extend_from_slice(payload);
    out.write_all(&frame)?;
    out.flush()
}

pub fn read_frame(input: &mut impl Read) -> std::io::Result<(u8, Vec<u8>)> {
    let mut head = [0u8; 5];
    input.read_exact(&mut head)?;
    let len = u32::from_le_bytes([head[1], head[2], head[3], head[4]]) as usize;
    if len > MAX_FRAME { return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "frame too large")); }
    let mut payload = vec![0u8; len];
    input.read_exact(&mut payload)?;
    Ok((head[0], payload))
}

fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}


static OWN: OnceLock<(u16, Arc<String>)> = OnceLock::new();

/// A control connection for a client inside this process (the web link), greeted with the token held here, so
/// the file on disk is never read for it. The host is started if it is not running yet.
pub fn control_link() -> Result<TcpStream, String> {
    start()?;
    let (port, token) = OWN.get().ok_or("SpaleStudio's terminal host is not running.")?;
    let mut stream = TcpStream::connect_timeout(&std::net::SocketAddr::from(([127, 0, 0, 1], *port)), Duration::from_secs(2))
        .map_err(|_| "SpaleStudio's terminal host could not be reached.".to_string())?;
    if !write_line(&mut stream, &json!({ "token": token.as_str(), "mode": "control" })) { return Err("SpaleStudio's terminal host could not be reached.".into()); }
    Ok(stream)
}

pub fn start() -> Result<Value, String> {
    static STARTED: OnceLock<Result<u16, String>> = OnceLock::new();
    let port = STARTED.get_or_init(|| {
        let (listener, token, port) = publish(false)?;
        let _ = OWN.set((port, token.clone()));
        #[cfg(windows)]
        { register_app_path(); write_attach_launcher(); let _ = std::thread::Builder::new().name("open-task".into()).spawn(ensure_open_task); }
        std::thread::Builder::new().name("terminal-host".into()).spawn(move || {
            for stream in listener.incoming().flatten() {
                let token = token.clone();
                let _ = std::thread::Builder::new().name("terminal-host-session".into()).spawn(move || { let _ = serve(stream, &token, Some(port)); });
            }
        }).map_err(|e| e.to_string())?;
        Ok(port)
    }).clone()?;
    Ok(json!({ "port": port }))
}

pub fn serve_admin() -> i32 {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Instant;
    if !studio_open() { return 1; }
    let Ok((listener, token, _)) = publish(true) else { return 1 };
    if listener.set_nonblocking(true).is_err() { return 1; }
    let active = Arc::new(AtomicUsize::new(0));
    let (mut idle_since, mut checked) = (Instant::now(), Instant::now());
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                let _ = stream.set_nonblocking(false);
                if !studio_open() { continue; }
                active.fetch_add(1, Ordering::SeqCst);
                let (token, active) = (token.clone(), active.clone());
                std::thread::spawn(move || { let _ = serve(stream, &token, None); active.fetch_sub(1, Ordering::SeqCst); });
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(250)),
            Err(_) => break,
        }
        if active.load(Ordering::SeqCst) > 0 { idle_since = Instant::now(); }
        if idle_since.elapsed() > Duration::from_secs(30 * 60) { break; }
        if checked.elapsed() > Duration::from_secs(30) {
            checked = Instant::now();
            if active.load(Ordering::SeqCst) == 0 && !studio_open() { break; }
        }
    }
    let _ = std::fs::remove_file(host_file(true));
    0
}

pub fn status() -> Value {
    let mine = std::fs::read_to_string(host_file(false)).ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .is_some_and(|v| v["pid"].as_u64() == Some(std::process::id() as u64));
    let task = |name: &str| hidden("schtasks.exe").args(["/query", "/tn", &format!("{TASK_FOLDER}{name}")]).output()
        .is_ok_and(|output| output.status.success());
    json!({ "running": mine, "opens": task(TASK_OPEN), "admin": task(TASK_ADMIN), "autoStart": auto_start() })
}

const PREPARE_SCRIPT: &str = r##"
param([string]$User, [string]$Admin, [string]$Result)
$ErrorActionPreference = 'Stop'
try {
  $cmd = Join-Path $env:SystemRoot 'System32\cmd.exe'
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
  $open = New-ScheduledTaskAction -Execute $cmd -Argument '/c start "" SpaleStudio.exe'
  $mine = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskPath '\SpaleStudio\' -TaskName 'Open SpaleStudio' -Action $open -Principal $mine -Settings $settings -Force | Out-Null
  if ($Admin -eq 'yes') {
    $host_ = New-ScheduledTaskAction -Execute $cmd -Argument '/c start "" SpaleStudio.exe --terminal-host-admin'
    $high = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Highest
    Register-ScheduledTask -TaskPath '\SpaleStudio\' -TaskName 'Administrator terminals' -Action $host_ -Principal $high -Settings $settings -Force | Out-Null
  } else {
    Unregister-ScheduledTask -TaskPath '\SpaleStudio\' -TaskName 'Administrator terminals' -Confirm:$false -ErrorAction SilentlyContinue
  }
  @{ ok = $true } | ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath $Result
} catch {
  @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath $Result
}
"##;

pub fn prepare(admin: bool) -> Result<Value, String> {
    let user = match (std::env::var("USERDOMAIN"), std::env::var("USERNAME")) {
        (Ok(domain), Ok(name)) if !domain.is_empty() => format!("{domain}\\{name}"),
        (_, Ok(name)) => name,
        _ => return Err("This account's name could not be read.".into()),
    };
    let plain = |text: &str| !text.contains('\'') && !text.chars().any(char::is_control);
    let dir = std::env::temp_dir().join(format!("spalestudio-terminal-tasks-{}", crate::core::new_uuid()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let (script, result) = (dir.join("tasks.ps1"), dir.join("result.json"));
    std::fs::write(&script, format!("\u{feff}{PREPARE_SCRIPT}")).map_err(|e| e.to_string())?;
    let (script_s, result_s) = (script.to_string_lossy().into_owned(), result.to_string_lossy().into_owned());
    if !plain(&user) || !plain(&script_s) || !plain(&result_s) { let _ = std::fs::remove_dir_all(&dir); return Err("A path here cannot be passed to Windows safely.".into()); }
    let args = format!("'-NoProfile','-ExecutionPolicy','Bypass','-File','{script_s}','-User','{user}','-Admin','{}','-Result','{result_s}'", if admin { "yes" } else { "no" });
    let run = hidden("powershell.exe").args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
        &format!("Start-Process -FilePath powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList {args}")]).output()
        .map_err(|_| "PowerShell could not be started.")?;
    let answer = std::fs::read_to_string(&result).ok();
    let _ = std::fs::remove_dir_all(&dir);
    match answer.and_then(|text| serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')).ok()) {
        Some(done) if done["ok"] == true => Ok(status()),
        Some(done) => Err(format!("Windows refused: {}", done["error"].as_str().unwrap_or("unknown reason"))),
        None => {
            let said = String::from_utf8_lossy(&run.stderr);
            if said.contains("canceled by the user") || said.contains("cancelled by the user") { Err("Windows did not get permission, so nothing was changed.".into()) }
            else { Err("The tasks could not be set up.".into()) }
        }
    }
}

fn run_task(name: &str) -> bool {
    hidden("schtasks.exe").args(["/run", "/tn", &format!("{TASK_FOLDER}{name}")]).output().is_ok_and(|output| output.status.success())
}

fn wait_for(admin: bool, seconds: u64) -> Option<(Value, TcpStream)> {
    let until = std::time::Instant::now() + Duration::from_secs(seconds);
    loop {
        if let Some(found) = reach(admin) { return Some(found); }
        if std::time::Instant::now() > until { return None; }
        std::thread::sleep(Duration::from_millis(500));
    }
}

fn find_host(admin: bool, say: &mut dyn FnMut(&str)) -> Result<(Value, TcpStream), String> {
    if let Some(found) = reach(admin) { return Ok(found); }
    if !studio_open() {
        if !auto_start() {
            return Err("SpaleStudio is not open on this computer, and starting it from your other computers is turned off here.\r\nOpen SpaleStudio here, or turn it back on in Settings > SSH > This computer.".into());
        }
        if !run_task(TASK_OPEN) {
            return Err("SpaleStudio is not open on this computer.\r\nOpen SpaleStudio here, or let your other computers start it (Settings > SSH on this computer).".into());
        }
        say("Opening SpaleStudio on this computer...\r\n");
        if wait_for(false, 90).is_none() {
            return Err("SpaleStudio opened on this computer but did not get ready.".into());
        }
        if !admin { return reach(false).ok_or_else(|| "SpaleStudio stopped answering.".to_string()); }
    }
    if !admin { return reach(false).ok_or_else(|| "SpaleStudio stopped answering.".to_string()); }
    if !run_task(TASK_ADMIN) {
        return Err("Administrator terminals are not allowed on this computer yet.\r\nAllow them once in Settings > SSH on this computer.".into());
    }
    say("Starting an administrator terminal...\r\n");
    wait_for(true, 30).ok_or_else(|| "The administrator terminal did not start.".to_string())
}

fn shell() -> String {
    std::env::var("ComSpec").ok().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "cmd.exe".into())
}


type Dispatch = Box<dyn Fn(u64, Value) + Send + Sync>;
static DISPATCH: OnceLock<Dispatch> = OnceLock::new();
fn controls() -> &'static Mutex<std::collections::HashMap<u64, TcpStream>> {
    static CONTROLS: OnceLock<Mutex<std::collections::HashMap<u64, TcpStream>>> = OnceLock::new();
    CONTROLS.get_or_init(Default::default)
}
static NEXT_CONTROL: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
/// One request line: files and Git carry up to 2 MiB of text, which JSON escaping makes larger.
const MAX_CONTROL_LINE: u64 = 4 << 20;

pub fn set_dispatch(dispatch: impl Fn(u64, Value) + Send + Sync + 'static) { let _ = DISPATCH.set(Box::new(dispatch)); }

fn write_line(stream: &mut TcpStream, message: &Value) -> bool {
    let mut text = message.to_string();
    text.push('\n');
    stream.write_all(text.as_bytes()).and_then(|()| stream.flush()).is_ok()
}

fn serve_control(stream: TcpStream, mut reader: BufReader<TcpStream>) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    let conn = NEXT_CONTROL.fetch_add(1, Ordering::SeqCst);
    controls().lock().unwrap_or_else(|e| e.into_inner()).insert(conn, stream.try_clone().map_err(|e| e.to_string())?);
    loop {
        let mut line = String::new();
        match reader.by_ref().take(MAX_CONTROL_LINE).read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let Ok(request) = serde_json::from_str::<Value>(line.trim()) else { continue };
        if let Some(browser) = request.get("browser") { relay_from_controller(conn, browser); continue; }
        if request["id"].is_null() || !request["method"].is_string() { continue; }
        match DISPATCH.get() {
            Some(dispatch) => dispatch(conn, request),
            None => { control_reply(conn, json!({ "id": request["id"], "error": "This SpaleStudio cannot answer that." })); }
        }
    }
    controls().lock().unwrap_or_else(|e| e.into_inner()).remove(&conn);
    relays().lock().unwrap_or_else(|e| e.into_inner()).retain(|_, relay| {
        if relay.controller != Some(conn) { return true; }
        let _ = relay.agent.shutdown(std::net::Shutdown::Both);
        false
    });
    Ok(())
}


#[derive(Clone)]
struct Seat {
    client: Option<u16>,
}

struct Relay {
    agent: TcpStream,
    controller: Option<u64>,
}

fn seats() -> &'static Mutex<std::collections::HashMap<String, Seat>> {
    static SEATS: OnceLock<Mutex<std::collections::HashMap<String, Seat>>> = OnceLock::new();
    SEATS.get_or_init(Default::default)
}
fn relays() -> &'static Mutex<std::collections::HashMap<u64, Relay>> {
    static RELAYS: OnceLock<Mutex<std::collections::HashMap<u64, Relay>>> = OnceLock::new();
    RELAYS.get_or_init(Default::default)
}
static NEXT_RELAY: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

fn control_send(conn: u64, message: &Value) -> bool {
    let mut open = controls().lock().unwrap_or_else(|e| e.into_inner());
    match open.get_mut(&conn) {
        Some(stream) => { let ok = write_line(stream, message); if !ok { open.remove(&conn); } ok }
        None => false,
    }
}

fn refuse(mut stream: &TcpStream, status: &str, why: &str) {
    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{why}", why.len());
}

fn serve_browser(stream: TcpStream, mut reader: BufReader<TcpStream>, first: String) -> Result<(), String> {
    use base64::Engine;
    use std::sync::atomic::Ordering;
    let mut head = first.clone();
    while !head.ends_with("\r\n\r\n") && !head.ends_with("\n\n") {
        let mut line = String::new();
        if reader.by_ref().take(8192).read_line(&mut line).map_err(|e| e.to_string())? == 0 { return Ok(()); }
        head.push_str(&line);
        if head.len() > 32 * 1024 { refuse(&stream, "431 Request Header Fields Too Large", ""); return Ok(()); }
    }
    if head.lines().any(|line| line.to_ascii_lowercase().starts_with("origin:")) {
        refuse(&stream, "403 Forbidden", "");
        return Ok(());
    }
    let token = first.split(' ').nth(1).and_then(|path| path.strip_prefix("/devtools/browser/")).unwrap_or("");
    let Some(seat) = seats().lock().unwrap_or_else(|e| e.into_inner()).get(token).cloned() else {
        refuse(&stream, "404 Not Found", "");
        return Ok(());
    };
    let relay = NEXT_RELAY.fetch_add(1, Ordering::SeqCst);
    relays().lock().unwrap_or_else(|e| e.into_inner()).insert(relay, Relay { agent: stream.try_clone().map_err(|e| e.to_string())?, controller: None });
    let open = json!({ "browser": { "conn": relay, "open": true, "client": seat.client, "head": head } });
    let linked = { let mut all = controls().lock().unwrap_or_else(|e| e.into_inner()); all.retain(|_, s| write_line(s, &open)); all.len() };
    let taken = || relays().lock().unwrap_or_else(|e| e.into_inner()).get(&relay).and_then(|r| r.controller);
    let until = std::time::Instant::now() + Duration::from_secs(if linked == 0 { 0 } else { 15 });
    let controller = loop {
        if let Some(controller) = taken() { break Some(controller); }
        if std::time::Instant::now() >= until { break None; }
        std::thread::sleep(Duration::from_millis(50));
    };
    let Some(controller) = controller else {
        relays().lock().unwrap_or_else(|e| e.into_inner()).remove(&relay);
        refuse(&stream, "503 Service Unavailable", "The Browser for this terminal is in SpaleStudio on the computer you opened it from, and that SpaleStudio is not linked to this one right now.");
        return Ok(());
    };
    stream.set_read_timeout(None).ok();
    reader.get_ref().set_read_timeout(None).ok();
    let mut buffer = vec![0u8; 32 * 1024];
    loop {
        match reader.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let data = base64::engine::general_purpose::STANDARD.encode(&buffer[..n]);
                if !control_send(controller, &json!({ "browser": { "conn": relay, "data": data } })) { break; }
            }
        }
    }
    if relays().lock().unwrap_or_else(|e| e.into_inner()).remove(&relay).is_some() {
        control_send(controller, &json!({ "browser": { "conn": relay, "close": true } }));
    }
    Ok(())
}

fn relay_from_controller(controller: u64, message: &Value) {
    use base64::Engine;
    let Some(conn) = message["conn"].as_u64() else { return };
    let mut all = relays().lock().unwrap_or_else(|e| e.into_inner());
    let Some(relay) = all.get_mut(&conn) else { return };
    if message["accept"] == true {
        relay.controller.get_or_insert(controller);
        return;
    }
    if relay.controller != Some(controller) { return; }
    if let Some(data) = message["data"].as_str() {
        let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(data) else { return };
        let Ok(mut agent) = relay.agent.try_clone() else { return };
        drop(all);
        if agent.write_all(&bytes).and_then(|()| agent.flush()).is_err() { let _ = agent.shutdown(std::net::Shutdown::Both); }
        return;
    }
    if message["close"] == true {
        if let Some(relay) = all.remove(&conn) { let _ = relay.agent.shutdown(std::net::Shutdown::Both); }
    }
}

pub fn control_reply(conn: u64, message: Value) -> Value {
    let mut open = controls().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(stream) = open.get_mut(&conn) { if !write_line(stream, &message) { open.remove(&conn); } }
    json!(true)
}

pub fn control_notify(event: Value) -> Value {
    let mut open = controls().lock().unwrap_or_else(|e| e.into_inner());
    open.retain(|_, stream| write_line(stream, &json!({ "event": event })));
    json!(true)
}

pub fn control_info() -> Value {
    let named = |key: &str| std::env::var(key).ok().filter(|value| !value.trim().is_empty());
    json!({ "computer": named("COMPUTERNAME"), "user": named("USERNAME") })
}

fn serve(stream: TcpStream, token: &str, browser: Option<u16>) -> Result<(), String> {
    use portable_pty::{CommandBuilder, NativePtySystem, PtySize, PtySystem};
    stream.set_read_timeout(Some(HELLO_WAIT)).ok();
    let mut reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);
    let mut line = String::new();
    reader.by_ref().take(4096).read_line(&mut line).map_err(|e| e.to_string())?;
    if line.starts_with("GET ") { return serve_browser(stream, reader, line); }
    let hello: Value = serde_json::from_str(line.trim()).map_err(|_| "bad hello".to_string())?;
    if !same(hello["token"].as_str().unwrap_or(""), token) { return Err("wrong token".into()); }
    stream.set_read_timeout(None).ok();
    reader.get_ref().set_read_timeout(None).ok();
    if hello["mode"] == "control" { return serve_control(stream, reader); }
    let size = |v: &Value, key: &str, fallback: u16| v[key].as_u64().map(|n| n.clamp(2, 1000) as u16).unwrap_or(fallback);
    let pty = NativePtySystem::default().openpty(PtySize { rows: size(&hello, "rows", 30), cols: size(&hello, "cols", 120), pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())?;
    let mut command = CommandBuilder::new(shell());
    command.env_clear();
    let env = crate::term::fresh_env();
    let path = env.iter().find(|(k, _)| k.eq_ignore_ascii_case("PATH")).map(|(_, v)| v.clone()).unwrap_or_default();
    for (k, v) in env { command.env(k, v); }
    let seat = browser.and_then(|port| {
        let token = new_token().ok()?;
        let client = hello["sshClient"].as_str().and_then(|said| said.split_whitespace().nth(1)).and_then(|port| port.parse::<u16>().ok());
        seats().lock().unwrap_or_else(|e| e.into_inner()).insert(token.clone(), Seat { client });
        Some((port, token))
    });
    if seat.is_some() { place_remote_browser_skill(); }
    if let Some((port, token)) = &seat {
        command.env("AGENT_BROWSER_CDP", format!("ws://127.0.0.1:{port}/devtools/browser/{token}"));
        command.env("AGENT_BROWSER_SESSION", format!("spale-there-{}", &token[..12]));
        command.env("AGENT_BROWSER_NO_VERSION_CHECK", "1");
        command.env("AGENT_BROWSER_IDLE_TIMEOUT_MS", "600000");
        if let Some(dir) = crate::browser_bridge::cli_dir() { command.env("PATH", format!("{dir};{path}")); }
    }
    if let Some(home) = std::env::var_os("USERPROFILE") { command.cwd(home); }
    let mut child = pty.slave.spawn_command(command).map_err(|e| e.to_string())?;
    drop(pty.slave);
    let from = hello["sshClient"].as_str().unwrap_or("?").to_string();
    note(&format!("terminal for {from}: started"));
    let killer = Arc::new(Mutex::new(child.clone_killer()));
    let out = Arc::new(Mutex::new(stream.try_clone().map_err(|e| e.to_string())?));

    let mut pty_reader = pty.master.try_clone_reader().map_err(|e| e.to_string())?;
    let screen_out = out.clone();
    let screen = std::thread::spawn(move || {
        let mut buffer = [0u8; 16 * 1024];
        loop {
            match pty_reader.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(n) => { if write_frame(&mut *screen_out.lock().unwrap_or_else(|e| e.into_inner()), FRAME_DATA, &buffer[..n]).is_err() { break; } }
            }
        }
    });
    let mut writer = pty.master.take_writer().map_err(|e| e.to_string())?;
    let master = pty.master;
    let input_killer = killer.clone();
    std::thread::spawn(move || {
        loop {
            match read_frame(&mut reader) {
                Ok((FRAME_DATA, bytes)) => {
                    if let Err(e) = writer.write_all(&bytes) { note(&format!("terminal: keys could not reach the shell: {e}")); break; }
                    let _ = writer.flush();
                }
                Ok((FRAME_SIZE, bytes)) if bytes.len() == 4 => {
                    let cols = u16::from_le_bytes([bytes[0], bytes[1]]).clamp(2, 1000);
                    let rows = u16::from_le_bytes([bytes[2], bytes[3]]).clamp(2, 1000);
                    let _ = master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 });
                }
                Ok(_) => {}
                Err(e) => { note(&format!("terminal: the ssh side went away: {e}")); break; }
            }
        }
        let _ = input_killer.lock().unwrap_or_else(|e| e.into_inner()).kill();
    });
    let code = child.wait().map(|status| status.exit_code() as i32).unwrap_or(1);
    note(&format!("terminal for {from}: the shell ended ({code})"));
    std::thread::sleep(Duration::from_millis(200));
    let _ = write_frame(&mut *out.lock().unwrap_or_else(|e| e.into_inner()), FRAME_EXIT, &code.to_le_bytes());
    let _ = out.lock().unwrap_or_else(|e| e.into_inner()).shutdown(std::net::Shutdown::Both);
    drop(screen);
    if let Some((_, token)) = seat { seats().lock().unwrap_or_else(|e| e.into_inner()).remove(&token); }
    Ok(())
}


pub fn attach(admin: bool) -> i32 {
    #[cfg(windows)]
    { win::attach(admin) }
    #[cfg(not(windows))]
    { let _ = admin; eprintln!("A terminal in this computer's own session works with SpaleStudio on Windows."); 1 }
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::os::windows::io::FromRawHandle;

    type Handle = isize;
    #[repr(C)] #[derive(Default, Clone, Copy)] struct Coord { x: i16, y: i16 }
    #[repr(C)] #[derive(Default, Clone, Copy)] struct SmallRect { left: i16, top: i16, right: i16, bottom: i16 }
    #[repr(C)] #[derive(Default, Clone, Copy)] struct BufferInfo { size: Coord, cursor: Coord, attributes: u16, window: SmallRect, max: Coord }
    #[link(name = "kernel32")]
    extern "system" {
        fn AttachConsole(pid: u32) -> i32;
        fn CreateFileW(name: *const u16, access: u32, share: u32, security: *const u8, disposition: u32, flags: u32, template: Handle) -> Handle;
        fn GetConsoleMode(handle: Handle, mode: *mut u32) -> i32;
        fn SetConsoleMode(handle: Handle, mode: u32) -> i32;
        fn GetConsoleScreenBufferInfo(handle: Handle, info: *mut BufferInfo) -> i32;
        fn SetConsoleCP(page: u32) -> i32;
        fn SetConsoleOutputCP(page: u32) -> i32;
        fn GetConsoleCP() -> u32;
        fn GetConsoleOutputCP() -> u32;
        fn SetStdHandle(which: u32, handle: Handle) -> i32;
        fn WriteConsoleW(handle: Handle, text: *const u16, count: u32, written: *mut u32, reserved: *const u8) -> i32;
    }

    fn draw(output: Handle, text: &str) -> std::io::Result<()> {
        let wide: Vec<u16> = text.encode_utf16().collect();
        let mut at = 0;
        while at < wide.len() {
            let mut end = (at + 8192).min(wide.len());
            if end < wide.len() && (0xD800..0xDC00).contains(&wide[end - 1]) { end -= 1; }
            let mut written = 0u32;
            if unsafe { WriteConsoleW(output, wide[at..end].as_ptr(), (end - at) as u32, &mut written, std::ptr::null()) } == 0 {
                return Err(std::io::Error::last_os_error());
            }
            if written == 0 { return Err(std::io::Error::new(std::io::ErrorKind::WriteZero, "the console took nothing")); }
            at += written as usize;
        }
        Ok(())
    }
    const ATTACH_PARENT_PROCESS: u32 = u32::MAX;
    const GENERIC_RW: u32 = 0x8000_0000 | 0x4000_0000;
    const SHARE_RW: u32 = 0x1 | 0x2;
    const OPEN_EXISTING: u32 = 3;
    const INVALID: Handle = -1;
    const STD_INPUT: u32 = -10i32 as u32;
    const STD_OUTPUT: u32 = -11i32 as u32;
    const STD_ERROR: u32 = -12i32 as u32;
    const IN_PROCESSED: u32 = 0x1; const IN_LINE: u32 = 0x2; const IN_ECHO: u32 = 0x4; const IN_VT: u32 = 0x200;
    const OUT_PROCESSED: u32 = 0x1; const OUT_VT: u32 = 0x4; const OUT_NO_AUTO_CR: u32 = 0x8;

    fn open(name: &str) -> Handle {
        let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        unsafe { CreateFileW(wide.as_ptr(), GENERIC_RW, SHARE_RW, std::ptr::null(), OPEN_EXISTING, 0, 0) }
    }
    fn size(out: Handle) -> (u16, u16) {
        let mut info = BufferInfo::default();
        if unsafe { GetConsoleScreenBufferInfo(out, &mut info) } == 0 { return (120, 30); }
        (((info.window.right - info.window.left) + 1).max(2) as u16, ((info.window.bottom - info.window.top) + 1).max(2) as u16)
    }

    pub fn attach(admin: bool) -> i32 {
        unsafe { AttachConsole(ATTACH_PARENT_PROCESS); }
        let (input, output) = (open("CONIN$"), open("CONOUT$"));
        if input == INVALID || output == INVALID { return 1; }
        unsafe { SetStdHandle(STD_INPUT, input); SetStdHandle(STD_OUTPUT, output); SetStdHandle(STD_ERROR, output); }
        let mut console_out = unsafe { std::fs::File::from_raw_handle(output as _) };
        let found = {
            let mut say = |text: &str| { let _ = console_out.write_all(text.as_bytes()); let _ = console_out.flush(); };
            find_host(admin, &mut say)
        };
        let (host, stream) = match found {
            Ok(found) => found,
            Err(why) => {
                let _ = console_out.write_all(format!("{why}\r\nNo terminal was opened there.\r\n").as_bytes());
                let _ = console_out.flush();
                return 1;
            }
        };
        let (mut in_mode, mut out_mode) = (0u32, 0u32);
        let (in_page, out_page) = unsafe { (GetConsoleCP(), GetConsoleOutputCP()) };
        unsafe {
            GetConsoleMode(input, &mut in_mode); GetConsoleMode(output, &mut out_mode);
            SetConsoleMode(input, (in_mode & !(IN_PROCESSED | IN_LINE | IN_ECHO)) | IN_VT);
            SetConsoleMode(output, out_mode | OUT_PROCESSED | OUT_VT | OUT_NO_AUTO_CR);
            SetConsoleCP(65001); SetConsoleOutputCP(65001);
        }
        let restore = move || unsafe { SetConsoleMode(input, in_mode); SetConsoleMode(output, out_mode); SetConsoleCP(in_page); SetConsoleOutputCP(out_page); };
        let (cols, rows) = size(output);
        let mut to_host = match stream.try_clone() { Ok(s) => s, Err(_) => { restore(); return 1; } };
        let hello = json!({ "token": host["token"], "cols": cols, "rows": rows, "sshClient": std::env::var("SSH_CLIENT").ok() }).to_string() + "\n";
        if to_host.write_all(hello.as_bytes()).is_err() { restore(); return 1; }
        let to_host = Arc::new(Mutex::new(to_host));

        let keys_out = to_host.clone();
        std::thread::spawn(move || {
            let mut console_in = unsafe { std::fs::File::from_raw_handle(input as _) };
            let mut buffer = [0u8; 4096];
            loop {
                match console_in.read(&mut buffer) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => { if write_frame(&mut *keys_out.lock().unwrap_or_else(|e| e.into_inner()), FRAME_DATA, &buffer[..n]).is_err() { break; } }
                }
            }
            std::mem::forget(console_in);
        });
        let size_out = to_host.clone();
        std::thread::spawn(move || {
            let mut last = (cols, rows);
            loop {
                std::thread::sleep(Duration::from_millis(200));
                let now = size(output);
                if now != last {
                    last = now;
                    let mut payload = now.0.to_le_bytes().to_vec();
                    payload.extend_from_slice(&now.1.to_le_bytes());
                    if write_frame(&mut *size_out.lock().unwrap_or_else(|e| e.into_inner()), FRAME_SIZE, &payload).is_err() { break; }
                }
            }
        });
        let mut from_host = stream;
        let mut code = 0;
        let mut pending = Vec::new();
        let mut failed = 0u32;
        loop {
            match read_frame(&mut from_host) {
                Ok((FRAME_DATA, bytes)) => {
                    let text = whole_text(&mut pending, &bytes);
                    if text.is_empty() { continue; }
                    match draw(output, &text).or_else(|_| console_out.write_all(text.as_bytes()).and_then(|()| console_out.flush())) {
                        Ok(()) => failed = 0,
                        Err(e) => {
                            failed += 1;
                            if failed == 1 { note(&format!("attach: the ssh console did not take the screen: {e}")); }
                            if failed >= 64 { note("attach: the ssh console is gone; ending"); break; }
                        }
                    }
                }
                Ok((FRAME_EXIT, bytes)) if bytes.len() == 4 => { code = i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]); break; }
                Ok(_) => {}
                Err(e) => {
                    note(&format!("attach: SpaleStudio here stopped answering: {e}"));
                    let _ = draw(output, &format!("\r\n[SpaleStudio on this computer stopped answering: {e}]\r\n"));
                    code = 1;
                    break;
                }
            }
        }
        note(&format!("attach: ended ({code})"));
        restore();
        std::mem::forget(console_out);
        code
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_browser_connection_is_relayed_to_the_linked_computer() {
        use base64::Engine;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || { for stream in listener.incoming().flatten() { std::thread::spawn(move || { let _ = serve(stream, "relay-tok", Some(port)); }); } });
        seats().lock().unwrap().insert("seat-1".into(), Seat { client: Some(51234) });
        let mut control = TcpStream::connect(("127.0.0.1", port)).unwrap();
        control.write_all(b"{\"token\":\"relay-tok\",\"mode\":\"control\"}\n").unwrap();
        let mut lines = BufReader::new(control.try_clone().unwrap()).lines();
        let mut next = |wanted: &dyn Fn(&Value) -> bool| loop {
            let line: Value = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
            if wanted(&line) { break line; }
        };
        std::thread::sleep(Duration::from_millis(200));
        let answer = |request: &str| {
            let mut agent = TcpStream::connect(("127.0.0.1", port)).unwrap();
            agent.write_all(request.as_bytes()).unwrap();
            let mut said = String::new();
            let _ = agent.read_to_string(&mut said);
            said
        };
        assert!(answer("GET /devtools/browser/wrong HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").starts_with("HTTP/1.1 404"));
        assert!(answer("GET /devtools/browser/seat-1 HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: http://evil.example\r\n\r\n").starts_with("HTTP/1.1 403"));
        let mut agent = TcpStream::connect(("127.0.0.1", port)).unwrap();
        agent.write_all(b"GET /devtools/browser/seat-1 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\nhello").unwrap();
        let open = next(&|line| line["browser"]["head"].as_str().is_some_and(|head| head.contains("seat-1")));
        assert_eq!(open["browser"]["open"], true);
        assert_eq!(open["browser"]["client"], 51234, "which ssh it came in on");
        assert!(open["browser"]["head"].as_str().unwrap().starts_with("GET /devtools/browser/seat-1 HTTP/1.1\r\n"));
        let conn = open["browser"]["conn"].as_u64().unwrap();
        control.write_all(format!("{}\n", json!({"browser":{"conn":conn,"accept":true}})).as_bytes()).unwrap();
        let data = next(&|line| line["browser"]["conn"] == conn && line["browser"]["data"].is_string());
        assert_eq!(base64::engine::general_purpose::STANDARD.decode(data["browser"]["data"].as_str().unwrap()).unwrap(), b"hello");
        let back = base64::engine::general_purpose::STANDARD.encode(b"world");
        control.write_all(format!("{}\n", json!({"browser":{"conn":conn,"data":back}})).as_bytes()).unwrap();
        let mut got = [0u8; 5];
        agent.read_exact(&mut got).unwrap();
        assert_eq!(&got, b"world");
        control.write_all(format!("{}\n", json!({"browser":{"conn":conn,"close":true}})).as_bytes()).unwrap();
        agent.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut rest = Vec::new();
        assert_eq!(agent.read_to_end(&mut rest).unwrap(), 0);
        seats().lock().unwrap().remove("seat-1");
    }

    #[test]
    fn the_screen_is_drawn_in_whole_characters() {
        let line = "ab\u{2500}\u{2502} \u{2713} \u{1F600}cd";
        let bytes = line.as_bytes();
        for cut in 0..=bytes.len() {
            let mut pending = Vec::new();
            let mut drawn = whole_text(&mut pending, &bytes[..cut]);
            assert!(pending.len() < 4, "only an unfinished character waits");
            drawn.push_str(&whole_text(&mut pending, &bytes[cut..]));
            assert_eq!(drawn, line, "cut at {cut}");
            assert!(pending.is_empty());
        }
        let mut pending = Vec::new();
        assert_eq!(whole_text(&mut pending, b"a\x94b\xffc"), "a\u{FFFD}b\u{FFFD}c");
        assert_eq!(whole_text(&mut pending, b"x\xe2\x94"), "x");
        assert_eq!(pending, b"\xe2\x94");
        assert_eq!(whole_text(&mut pending, b"\x80!"), "\u{2500}!");
    }

    #[test]
    fn a_quiet_terminal_and_a_quiet_link_stay_open() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() { std::thread::spawn(move || { let _ = serve(stream, "quiet", None); }); }
        });
        let quiet = HELLO_WAIT * 3;

        let mut control = TcpStream::connect(("127.0.0.1", port)).unwrap();
        control.write_all(b"{\"token\":\"quiet\",\"mode\":\"control\"}\n").unwrap();
        control.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut lines = BufReader::new(control.try_clone().unwrap()).lines();

        let mut term = TcpStream::connect(("127.0.0.1", port)).unwrap();
        term.write_all(b"{\"token\":\"quiet\",\"cols\":100,\"rows\":30}\n").unwrap();
        term.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
        let (mut seen, mut code, mut typed) = (String::new(), None, false);
        while code.is_none() {
            match read_frame(&mut term) {
                Ok((FRAME_DATA, bytes)) => {
                    seen.push_str(&String::from_utf8_lossy(&bytes));
                    if seen.contains("\u{1b}[6n") && !typed {
                        typed = true;
                        write_frame(&mut term, FRAME_DATA, b"\x1b[1;1R").unwrap();
                        std::thread::sleep(quiet);
                        write_frame(&mut term, FRAME_DATA, b"echo still-%COMPUTERNAME%-here\r").unwrap();
                        std::thread::sleep(Duration::from_millis(500));
                        write_frame(&mut term, FRAME_DATA, b"exit 7\r").unwrap();
                    }
                }
                Ok((FRAME_EXIT, bytes)) => code = Some(i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])),
                Ok(_) => {}
                Err(error) => panic!("{error}; saw: {seen}"),
            }
        }
        let name = std::env::var("COMPUTERNAME").unwrap_or_default();
        assert!(seen.contains(&format!("still-{name}-here")), "the shell ended while quiet: {seen}");
        assert_eq!(code, Some(7));

        control_notify(json!({ "kind": "quiet-test" }));
        loop {
            let line: Value = serde_json::from_str(&lines.next().expect("the quiet link was closed").expect("the quiet link was closed")).unwrap();
            if line["event"]["kind"] == "quiet-test" { break; }
        }
    }

    #[test]
    fn a_remote_terminal_agent_is_told_to_use_this_browser() {
        let skill = remote_browser_skill();
        assert!(skill.starts_with("---\nname: spale-browser-remote\ndescription: "), "{skill}");
        assert_eq!(skill.matches("\n---\n").count(), 1, "one front matter: {skill}");
        assert!(skill.contains("AGENT_BROWSER_CDP"));
        assert!(skill.contains("agent-browser open http://127.0.0.1:3000"), "the project skill's body");
        assert!(skill.contains("Never launch Chrome, Edge or a default browser"));
    }

    #[test]
    fn the_launcher_starts_this_studio_by_its_path() {
        let text = attach_launcher(r"C:\Users\Alex Example\AppData\Local\Programs\SpaleStudio\SpaleStudio.exe");
        assert!(text.contains("\r\n\"C:\\Users\\Alex Example\\AppData\\Local\\Programs\\SpaleStudio\\SpaleStudio.exe\" --attach %*\r\n"), "{text}");
        assert!(!text.contains("start "), "never through the shell's name lookup");
        assert!(attach_launcher(r"D:\100%\SpaleStudio.exe").contains(r#""D:\100%%\SpaleStudio.exe""#));
    }

    fn script_in(command: &str) -> String {
        use base64::Engine;
        let bytes = base64::engine::general_purpose::STANDARD.decode(command.rsplit(' ').next().unwrap()).unwrap();
        String::from_utf16(&bytes.chunks(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect::<Vec<_>>()).unwrap()
    }

    #[test]
    fn the_open_task_made_over_ssh_is_the_one_made_here() {
        let command = open_task_there_command();
        assert!(command.len() < 8000, "cmd.exe, the shell ssh opens on Windows, takes 8191 characters: {}", command.len());
        assert!(!command.contains(['"', '%', '\n']), "nothing a shell there would read");
        let there = script_in(&command);
        assert!(!there.contains("#REGISTER#") && there.contains(REGISTER_OPEN_TASK.trim()));
        assert!(OPEN_TASK_SCRIPT.contains("#REGISTER#") && REGISTER_OPEN_TASK.contains(&format!("-TaskPath '{TASK_FOLDER}' -TaskName '{TASK_OPEN}'")));
        assert!(!there.contains("Start-ScheduledTask") && !there.contains("Highest"), "it opens nothing and asks for no more rights");
    }

    /// Makes the task here under a name of its own, looks at it and removes it.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn live_the_open_task_is_made() {
        use base64::Engine;
        let name = format!("Open SpaleStudio test {}", std::process::id());
        let script = script_in(&open_task_there_command()).replace("'Open SpaleStudio'", &format!("'{name}'"));
        assert!(script.contains(&name));
        let coded = base64::engine::general_purpose::STANDARD.encode(script.encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<u8>>());
        // As ssh runs it there: one line given to cmd.exe, with no desktop shell's USERDOMAIN.
        let made = hidden("cmd.exe").env("USERDOMAIN", "WORKGROUP").arg("/c")
            .arg(format!("powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand {coded}")).output().unwrap();
        let found = hidden("schtasks.exe").args(["/query", "/xml", "/tn", &format!("{TASK_FOLDER}{name}")]).output().unwrap();
        let _ = hidden("schtasks.exe").args(["/delete", "/f", "/tn", &format!("{TASK_FOLDER}{name}")]).output();
        assert!(made.status.success(), "{}", String::from_utf8_lossy(&made.stderr));
        let xml = String::from_utf8_lossy(&found.stdout).into_owned();
        assert!(xml.contains("SpaleStudio.exe") && xml.contains("InteractiveToken") && !xml.contains("HighestAvailable"), "{xml}");
    }

    #[test]
    fn auto_start_is_on_unless_turned_off() {
        assert!(auto_start_in(None));
        assert!(auto_start_in(Some("not json")));
        assert!(auto_start_in(Some("{}")));
        assert!(auto_start_in(Some(r#"{"autoStart":true}"#)));
        assert!(!auto_start_in(Some(r#"{"autoStart":false}"#)));
        assert!(!auto_start_in(Some("\u{feff}{\"autoStart\":false}")));
    }

    #[test]
    fn control_requests_reach_the_window_and_answers_come_back() {
        set_dispatch(|conn, request| { control_reply(conn, json!({ "id": request["id"], "result": { "echo": request["params"] } })); });
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || { for stream in listener.incoming().flatten() { std::thread::spawn(move || { let _ = serve(stream, "c0ntrol", None); }); } });

        let mut wrong = TcpStream::connect(("127.0.0.1", port)).unwrap();
        wrong.write_all(b"{\"token\":\"nope\",\"mode\":\"control\"}\n{\"id\":1,\"method\":\"hello\",\"params\":{}}\n").unwrap();
        wrong.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let mut nothing = String::new();
        assert!(BufReader::new(&wrong).read_line(&mut nothing).map(|n| n == 0).unwrap_or(true), "a wrong token gets no answer: {nothing}");

        let mut link = TcpStream::connect(("127.0.0.1", port)).unwrap();
        link.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        link.write_all(b"{\"token\":\"c0ntrol\",\"mode\":\"control\"}\n{\"id\":7,\"method\":\"swarm.read\",\"params\":{\"id\":\"s1\"}}\n").unwrap();
        let mut reader = BufReader::new(link.try_clone().unwrap());
        let mut line = String::new();
        let mut read = |line: &mut String| loop {
            line.clear();
            reader.read_line(line).unwrap();
            if !line.contains("\"browser\"") { break; }
        };
        read(&mut line);
        let answer: Value = serde_json::from_str(line.trim()).unwrap();
        assert_eq!(answer["id"], 7);
        assert_eq!(answer["result"]["echo"]["id"], "s1");
        control_notify(json!({ "kind": "swarm" }));
        read(&mut line);
        assert_eq!(serde_json::from_str::<Value>(line.trim()).unwrap()["event"]["kind"], "swarm");

        // 2 MiB of a file's text is more than 3 MiB once JSON escapes it, and it is still one request.
        let text = "a \"b\"\n\t".repeat((2 << 20) / 7);
        let request = format!("{}\n", json!({ "id": 8, "method": "files.write", "params": { "path": "notes.txt", "text": text } }));
        assert!(request.len() > 3 << 20 && request.len() <= MAX_CONTROL_LINE as usize, "{}", request.len());
        link.write_all(request.as_bytes()).unwrap();
        read(&mut line);
        let answer: Value = serde_json::from_str(line.trim()).unwrap();
        assert!(answer["id"] == 8 && answer["result"]["echo"]["text"] == text.as_str(), "the whole line is read");
    }

    #[test]
    fn frames_round_trip_and_a_huge_one_is_refused() {
        let mut wire = Vec::new();
        write_frame(&mut wire, FRAME_DATA, b"dir\r").unwrap();
        write_frame(&mut wire, FRAME_SIZE, &[120, 0, 30, 0]).unwrap();
        let mut input = &wire[..];
        assert_eq!(read_frame(&mut input).unwrap(), (FRAME_DATA, b"dir\r".to_vec()));
        assert_eq!(read_frame(&mut input).unwrap(), (FRAME_SIZE, vec![120, 0, 30, 0]));
        let mut huge = vec![FRAME_DATA];
        huge.extend_from_slice(&((MAX_FRAME as u32) + 1).to_le_bytes());
        assert!(read_frame(&mut &huge[..]).is_err());
        assert!(same("abc", "abc") && !same("abc", "abd") && !same("abc", "ab"));
    }

    #[cfg(windows)]
    #[test]
    fn the_host_runs_a_shell_for_the_token_and_nobody_else() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() { std::thread::spawn(move || { let _ = serve(stream, "right", None); }); }
        });
        let mut wrong = TcpStream::connect(("127.0.0.1", port)).unwrap();
        wrong.write_all(b"{\"token\":\"wrong\",\"cols\":80,\"rows\":24}\n").unwrap();
        wrong.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        assert!(read_frame(&mut wrong).is_err(), "a wrong token gets nothing");

        let mut right = TcpStream::connect(("127.0.0.1", port)).unwrap();
        right.write_all(b"{\"token\":\"right\",\"cols\":100,\"rows\":30}\n").unwrap();
        right.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
        let (mut seen, mut code, mut typed) = (String::new(), None, false);
        while code.is_none() {
            match read_frame(&mut right) {
                Ok((FRAME_DATA, bytes)) => {
                    seen.push_str(&String::from_utf8_lossy(&bytes));
                    if seen.contains("\u{1b}[6n") && !typed {
                        typed = true;
                        write_frame(&mut right, FRAME_DATA, b"\x1b[1;1R").unwrap();
                        std::thread::sleep(Duration::from_millis(300));
                        write_frame(&mut right, FRAME_DATA, b"echo spale-host-%COMPUTERNAME%-ok\r").unwrap();
                        std::thread::sleep(Duration::from_millis(500));
                        write_frame(&mut right, FRAME_DATA, b"exit 7\r").unwrap();
                    }
                }
                Ok((FRAME_EXIT, bytes)) => code = Some(i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])),
                Ok(_) => {}
                Err(error) => panic!("{error}; saw: {seen}"),
            }
        }
        let name = std::env::var("COMPUTERNAME").unwrap_or_default();
        assert!(seen.contains(&format!("spale-host-{name}-ok")), "{seen}");
        assert_eq!(code, Some(7));
    }

    #[cfg(windows)]
    #[test]
    fn attach_carries_a_console_to_the_host_and_back() {
        use portable_pty::{CommandBuilder, NativePtySystem, PtySize, PtySystem};
        let exe = std::env::current_exe().unwrap().parent().and_then(|deps| deps.parent()).map(|debug| debug.join("spale-shell.exe"));
        let Some(exe) = exe.filter(|exe| exe.is_file()) else { return };
        let appdata = std::env::temp_dir().join(format!("spale-attach-{}", crate::core::new_uuid()));
        std::fs::create_dir_all(appdata.join("spalestudio")).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::fs::write(appdata.join("spalestudio").join("terminal-host.json"), json!({"port": port, "token": "t0k", "pid": 1}).to_string()).unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() { std::thread::spawn(move || { let _ = serve(stream, "t0k", None); }); }
        });

        let pty = NativePtySystem::default().openpty(PtySize { rows: 30, cols: 110, pixel_width: 0, pixel_height: 0 }).unwrap();
        let mut command = CommandBuilder::new("cmd.exe");
        command.args(["/d", "/c", &format!("start /wait {} --attach", exe.display())]);
        command.env("APPDATA", &appdata);
        let mut child = pty.slave.spawn_command(command).unwrap();
        drop(pty.slave);
        let mut reader = pty.master.try_clone_reader().unwrap();
        let mut writer = pty.master.take_writer().unwrap();
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        std::thread::spawn(move || {
            let mut buffer = [0u8; 8192];
            while let Ok(n) = reader.read(&mut buffer) { if n == 0 || tx.send(String::from_utf8_lossy(&buffer[..n]).into_owned()).is_err() { break; } }
        });
        let name = std::env::var("COMPUTERNAME").unwrap_or_default();
        let (mut seen, mut answered, mut stage) = (String::new(), 0usize, 0);
        let deadline = std::time::Instant::now() + Duration::from_secs(40);
        while std::time::Instant::now() < deadline {
            if let Ok(chunk) = rx.recv_timeout(Duration::from_millis(200)) { seen.push_str(&chunk); }
            let asked = seen.matches("\u{1b}[6n").count();
            while answered < asked { writer.write_all(b"\x1b[1;1R").unwrap(); writer.flush().unwrap(); answered += 1; }
            if stage == 0 && seen.contains(">") && answered > 0 {
                std::thread::sleep(Duration::from_millis(800));
                writer.write_all(b"echo attach-%COMPUTERNAME%-ok\r").unwrap(); writer.flush().unwrap();
                stage = 1;
            } else if stage == 1 && seen.contains(&format!("attach-{name}-ok")) {
                writer.write_all(b"exit 5\r").unwrap(); writer.flush().unwrap();
                stage = 2;
            }
            if stage == 2 { if let Ok(Some(_)) = child.try_wait() { let _ = std::fs::remove_dir_all(&appdata); return; } }
        }
        let _ = child.kill();
        panic!("attach did not carry the console (stage {stage}): {seen}");
    }

    #[test]
    fn a_screen_full_of_box_characters_and_held_keys_keep_the_terminal() {
        use portable_pty::{CommandBuilder, NativePtySystem, PtySize, PtySystem};
        let exe = std::env::current_exe().unwrap().parent().and_then(|deps| deps.parent()).map(|debug| debug.join("spale-shell.exe"));
        let Some(exe) = exe.filter(|exe| exe.is_file()) else { return };
        let appdata = std::env::temp_dir().join(format!("spale-attach-{}", crate::core::new_uuid()));
        std::fs::create_dir_all(appdata.join("spalestudio")).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::fs::write(appdata.join("spalestudio").join("terminal-host.json"), json!({"port": port, "token": "t0k", "pid": 1}).to_string()).unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() { std::thread::spawn(move || { let _ = serve(stream, "t0k", None); }); }
        });
        let pty = NativePtySystem::default().openpty(PtySize { rows: 30, cols: 110, pixel_width: 0, pixel_height: 0 }).unwrap();
        let mut command = CommandBuilder::new("cmd.exe");
        command.args(["/d", "/c", &format!("start /wait {} --attach", exe.display())]);
        command.env("APPDATA", &appdata);
        let mut child = pty.slave.spawn_command(command).unwrap();
        drop(pty.slave);
        let mut reader = pty.master.try_clone_reader().unwrap();
        let mut writer = pty.master.take_writer().unwrap();
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        std::thread::spawn(move || {
            let mut buffer = [0u8; 8192];
            while let Ok(n) = reader.read(&mut buffer) { if n == 0 || tx.send(String::from_utf8_lossy(&buffer[..n]).into_owned()).is_err() { break; } }
        });
        let (mut seen, mut answered, mut stage) = (String::new(), 0usize, 0);
        let deadline = std::time::Instant::now() + Duration::from_secs(90);
        while std::time::Instant::now() < deadline {
            if let Ok(chunk) = rx.recv_timeout(Duration::from_millis(100)) { seen.push_str(&chunk); }
            let asked = seen.matches("\u{1b}[6n").count();
            while answered < asked { writer.write_all(b"\x1b[1;1R").unwrap(); writer.flush().unwrap(); answered += 1; }
            if let Ok(Some(status)) = child.try_wait() {
                let log = std::fs::read_to_string(appdata.join("spalestudio").join("terminal-host.log")).unwrap_or_default();
                let tail: String = seen.chars().rev().take(1500).collect::<Vec<_>>().into_iter().rev().collect();
                panic!("the terminal closed at stage {stage} ({status:?}); log:\n{log}\nlast screen:\n{tail}");
            }
            if stage == 0 && seen.contains(">") && answered > 0 {
                std::thread::sleep(Duration::from_millis(800));
                seen.clear();
                writer.write_all("powershell -NoProfile -Command \"[Console]::OutputEncoding=[Text.Encoding]::UTF8; 1..600 | % { ([string][char]0x2500)*37 + [char]0x2502 + [char]0x2713 + ' ' + $_ }; 'boxes-' + 'done'\"\r".as_bytes()).unwrap();
                writer.flush().unwrap();
                stage = 1;
            } else if stage == 1 && seen.contains("boxes-done") {
                for _ in 0..150 { writer.write_all(b"\x7f").unwrap(); writer.flush().unwrap(); std::thread::sleep(Duration::from_millis(15)); }
                seen.clear();
                writer.write_all(b"echo still-%COMPUTERNAME%-here\r").unwrap(); writer.flush().unwrap();
                stage = 2;
            } else if stage == 2 && seen.contains(&format!("still-{}-here", std::env::var("COMPUTERNAME").unwrap_or_default())) {
                writer.write_all(b"exit 0\r").unwrap(); writer.flush().unwrap();
                stage = 3;
            }
            if stage == 3 { std::thread::sleep(Duration::from_millis(1500)); let _ = child.kill(); let _ = std::fs::remove_dir_all(&appdata); return; }
        }
        let _ = child.kill();
        let tail: String = seen.chars().rev().take(1500).collect::<Vec<_>>().into_iter().rev().collect();
        panic!("the terminal did not get through (stage {stage}): {tail}");
    }
}

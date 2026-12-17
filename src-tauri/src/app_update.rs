//! SpaleStudio updates itself from its own releases on GitHub.
//!
//! Every release carries `latest.json` (made by `scripts/release-manifest.mjs`): the version, what is new, and the
//! size and SHA-256 of its installer. A look at it sends nothing about this computer or the person. The installer is
//! downloaded only when the person asks, goes on where a broken download stopped, and is run only when its SHA-256 is
//! the one the release names. It runs after SpaleStudio has closed and starts the new one. The next start says whether
//! the update was really installed.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const RELEASES: &str = "https://github.com/spixyy7/SpaleStudio/releases";
const MANIFEST_LIMIT: u64 = 64 * 1024;
const INSTALLER_LIMIT: u64 = 1024 * 1024 * 1024;
/// How long one try of a download may take. A slow one goes on where this one stopped.
const ONE_TRY: Duration = Duration::from_secs(120);
const DRY_TRIES: u32 = 4;

pub const EVENT: &str = "app-update:state";

#[derive(Clone, Debug, PartialEq)]
struct Release { version: String, published: String, notes: Vec<String>, size: u64, sha256: String }

#[derive(Clone, Copy, Debug, PartialEq)]
enum Phase { Idle, Checking, Current, Available, Downloading, Ready }

impl Phase {
    fn word(self) -> &'static str {
        match self {
            Phase::Idle => "idle", Phase::Checking => "checking", Phase::Current => "current",
            Phase::Available => "available", Phase::Downloading => "downloading", Phase::Ready => "ready",
        }
    }
}

struct State {
    phase: Phase,
    release: Option<Release>,
    received: u64,
    checked_at: Option<i64>,
    error: Option<String>,
    /// The download now running. A cancelled one finds another number here and stops.
    run: u64,
    /// The installer SpaleStudio starts as the last thing it does.
    armed: Option<PathBuf>,
}

static STATE: Mutex<State> = Mutex::new(State { phase: Phase::Idle, release: None, received: 0, checked_at: None, error: None, run: 0, armed: None });

fn with<T>(act: impl FnOnce(&mut State) -> T) -> T { act(&mut STATE.lock().unwrap_or_else(|e| e.into_inner())) }

pub type Tell = Arc<dyn Fn(Value) + Send + Sync>;

fn installed() -> &'static str { env!("CARGO_PKG_VERSION") }

/// Where the releases are. A debug build can be given a server on this computer instead, to try an update without one.
fn releases() -> (String, bool) {
    #[cfg(debug_assertions)]
    if let Some(base) = std::env::var("SPALE_UPDATE_FEED").ok().filter(|base| base.starts_with("http://127.0.0.1:")) {
        return (base, true);
    }
    (RELEASES.into(), false)
}

fn folder() -> PathBuf { crate::core::user_data_path().join("updates") }
fn installer_name(version: &str) -> String { format!("SpaleStudio_{version}_x64-setup.exe") }
fn pending_file(folder: &Path) -> PathBuf { folder.join("pending.json") }

fn number(version: &str) -> Option<[u32; 3]> {
    let parts: Vec<&str> = version.split('.').collect();
    if parts.len() != 3 || parts.iter().any(|p| p.is_empty() || p.len() > 6 || !p.bytes().all(|b| b.is_ascii_digit())) { return None; }
    Some([parts[0].parse().ok()?, parts[1].parse().ok()?, parts[2].parse().ok()?])
}

fn newer(version: &str, than: &str) -> bool { matches!((number(version), number(than)), (Some(a), Some(b)) if a > b) }

/// What `latest.json` says. The address of the installer is never read from it: it follows from the version.
fn read_manifest(text: &[u8]) -> Result<Release, String> {
    let wrong = || "The newest release could not be read.".to_string();
    let value: Value = serde_json::from_slice(text).map_err(|_| wrong())?;
    let version = value["version"].as_str().filter(|v| number(v).is_some()).ok_or_else(wrong)?;
    let file = &value["installer"];
    let sha256 = file["sha256"].as_str().filter(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit())).ok_or_else(wrong)?;
    let size = file["size"].as_u64().filter(|size| (1..=INSTALLER_LIMIT).contains(size)).ok_or_else(wrong)?;
    if file["name"].as_str() != Some(installer_name(version).as_str()) { return Err(wrong()); }
    let published = value["published"].as_str().filter(|d| d.len() == 10 && d.bytes().all(|b| b.is_ascii_digit() || b == b'-')).unwrap_or("");
    let notes = value["notes"].as_array().map(|all| all.iter().filter_map(Value::as_str).map(str::trim).filter(|n| !n.is_empty())
        .take(20).map(|note| note.chars().take(400).collect()).collect()).unwrap_or_default();
    Ok(Release { version: version.into(), published: published.into(), notes, size, sha256: sha256.to_ascii_lowercase() })
}

/// The proxy Windows is set to, as its settings spell it: one address for everything, or one for each protocol.
fn proxy_of(setting: &str) -> Option<String> {
    let setting = setting.trim();
    let one = if setting.contains('=') {
        setting.split(';').filter_map(|part| part.trim().split_once('=')).find(|(of, _)| of.eq_ignore_ascii_case("https")).map(|(_, to)| to.trim())?
    } else { setting.split(';').next()?.trim() };
    let address = one.strip_prefix("http://").unwrap_or(one).trim_end_matches('/');
    let (host, port) = address.rsplit_once(':')?;
    let fine = !host.is_empty() && port.parse::<u16>().is_ok_and(|p| p > 0) && address.bytes().all(|b| b.is_ascii_alphanumeric() || b".-:[]".contains(&b));
    fine.then(|| format!("http://{address}"))
}

#[cfg(windows)]
fn system_proxy() -> Option<String> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ};
    const KEY: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings");
    unsafe {
        let (mut on, mut size) = (0u32, 4u32);
        let read = RegGetValueW(HKEY_CURRENT_USER, KEY, w!("ProxyEnable"), RRF_RT_REG_DWORD, None, Some(&mut on as *mut u32 as *mut _), Some(&mut size));
        if read.is_err() || on == 0 { return None; }
        let mut text = [0u16; 2048];
        let mut size = std::mem::size_of_val(&text) as u32;
        RegGetValueW(HKEY_CURRENT_USER, KEY, w!("ProxyServer"), RRF_RT_REG_SZ, None, Some(text.as_mut_ptr() as *mut _), Some(&mut size)).ok().ok()?;
        let text = &text[..text.iter().position(|c| *c == 0).unwrap_or(text.len())];
        proxy_of(&String::from_utf16_lossy(text))
    }
}
#[cfg(not(windows))]
fn system_proxy() -> Option<String> { None }

/// The ways out to the internet, in the order they are tried: as Windows is set, then straight.
fn ways(local: bool) -> Vec<ureq::Agent> {
    let proxies = if local { Vec::new() } else { system_proxy().and_then(|p| ureq::Proxy::new(&p).ok()).into_iter().collect() };
    proxies.into_iter().map(Some).chain([None]).map(|proxy| {
        ureq::Agent::config_builder().https_only(!local).proxy(proxy).max_redirects(5).http_status_as_error(false)
            .user_agent("SpaleStudio").timeout_connect(Some(Duration::from_secs(15))).timeout_recv_response(Some(Duration::from_secs(25)))
            .timeout_recv_body(Some(ONE_TRY)).build().into()
    }).collect()
}

const UNREACHED: &str = "GitHub could not be reached. Check the internet connection and try again.";

fn ask(base: &str, ways: &[ureq::Agent]) -> Result<Release, String> {
    for way in ways {
        let Ok(mut answer) = way.get(format!("{base}/latest/download/latest.json")).call() else { continue };
        match answer.status().as_u16() {
            200 => {}
            404 => return Err("The newest release cannot be installed from here yet. Try again later, or get it from its page.".into()),
            _ => continue,
        }
        let mut text = Vec::new();
        if answer.body_mut().as_reader().take(MANIFEST_LIMIT + 1).read_to_end(&mut text).is_err() { continue; }
        return read_manifest(&text);
    }
    Err(UNREACHED.into())
}

fn digest_of(file: &Path) -> Option<String> {
    let mut file = std::fs::File::open(file).ok()?;
    let mut hash = Sha256::new();
    let mut piece = vec![0u8; 256 * 1024];
    loop {
        let read = file.read(&mut piece).ok()?;
        if read == 0 { break; }
        hash.update(&piece[..read]);
    }
    Some(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn is_whole(file: &Path, release: &Release) -> bool {
    std::fs::metadata(file).is_ok_and(|m| m.len() == release.size) && digest_of(file).as_deref() == Some(release.sha256.as_str())
}

/// One try: what is missing of the file is asked for and added to it. `live` is told how much there is and says
/// whether to go on.
fn one_try(way: &ureq::Agent, url: &str, part: &Path, size: u64, live: &dyn Fn(u64) -> bool) -> Result<(), String> {
    let mut have = std::fs::metadata(part).map(|m| m.len()).unwrap_or(0);
    let mut asked = way.get(url);
    if have > 0 { asked = asked.header("Range", format!("bytes={have}-")); }
    let mut answer = asked.call().map_err(|_| UNREACHED.to_string())?;
    let goes_on = answer.status().as_u16() == 206
        && answer.headers().get("content-range").and_then(|v| v.to_str().ok()).is_some_and(|r| r.starts_with(&format!("bytes {have}-")));
    match answer.status().as_u16() {
        200 => {}
        206 if goes_on => {}
        206 => return Err("The download could not be continued.".into()),
        other => return Err(format!("GitHub answered {other} instead of the installer.")),
    }
    let mut file = std::fs::OpenOptions::new().create(true).write(true).append(goes_on).truncate(!goes_on).open(part)
        .map_err(|e| format!("The installer could not be saved: {e}"))?;
    if !goes_on { have = 0; }
    let mut body = answer.body_mut().as_reader().take(size - have);
    let mut piece = vec![0u8; 64 * 1024];
    loop {
        if !live(have) { return Err(String::new()); }
        let read = body.read(&mut piece).map_err(|_| "The download was interrupted.".to_string())?;
        if read == 0 { return Ok(()); }
        file.write_all(&piece[..read]).map_err(|e| format!("The installer could not be saved: {e}"))?;
        have += read as u64;
    }
}

/// The installer in `folder`, whole and checked. A try that brought something is followed by another for the rest.
fn fetch(base: &str, mut ways: Vec<ureq::Agent>, release: &Release, folder: &Path, rest: Duration, live: &dyn Fn(u64) -> bool) -> Result<PathBuf, String> {
    let file = folder.join(installer_name(&release.version));
    if is_whole(&file, release) { return Ok(file); }
    std::fs::create_dir_all(folder).map_err(|e| format!("The installer could not be saved: {e}"))?;
    let part = folder.join(format!("{}.part", installer_name(&release.version)));
    let url = format!("{base}/download/v{}/{}", release.version, installer_name(&release.version));
    let (mut dry, mut again) = (0, false);
    loop {
        let have = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
        if have >= release.size {
            if is_whole(&part, release) { break; }
            let _ = std::fs::remove_file(&part);
            // What an earlier run left can be wrong. What was downloaded whole just now and is wrong stays wrong.
            if again { return Err("The downloaded file is not the one this release names, so it was not installed.".into()); }
            again = true;
            continue;
        }
        let tried = one_try(&ways[0], &url, &part, release.size, live);
        if !live(std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0)) { return Err(String::new()); }
        if std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0) > have { dry = 0; continue; }
        dry += 1;
        if dry >= DRY_TRIES { return Err(tried.err().unwrap_or_else(|| "The download was interrupted.".into())); }
        ways.rotate_left(1);
        std::thread::sleep(rest * dry);
    }
    let _ = std::fs::remove_file(&file);
    std::fs::rename(&part, &file).map_err(|e| format!("The installer could not be saved: {e}"))?;
    Ok(file)
}

/// Only the copy the installer put in place can be updated by it.
fn can_install() -> bool { releases().1 || crate::system::installed_program() }

pub fn state() -> Value {
    with(|s| {
        let mut out = json!({ "installed": installed(), "phase": s.phase.word(), "canInstall": can_install(), "page": RELEASES,
            "checkedAt": s.checked_at, "error": s.error });
        if let Some(release) = s.release.as_ref().filter(|_| !matches!(s.phase, Phase::Current)) {
            out["version"] = json!(release.version);
            out["published"] = json!(release.published);
            out["notes"] = json!(release.notes);
            out["size"] = json!(release.size);
            out["received"] = json!(if s.phase == Phase::Ready { release.size } else { s.received });
        }
        out
    })
}

/// Looks for a newer release. One already being downloaded, or found by a look that is under way, is left alone.
pub fn check(tell: &Tell) -> Value {
    let before = with(|s| {
        if matches!(s.phase, Phase::Checking | Phase::Downloading) { return None; }
        let before = s.phase;
        s.phase = Phase::Checking;
        s.error = None;
        Some(before)
    });
    let Some(before) = before else { return state() };
    tell(state());
    let (base, local) = releases();
    let found = ask(&base, &ways(local));
    let ready = found.as_ref().is_ok_and(|r| newer(&r.version, installed()) && is_whole(&folder().join(installer_name(&r.version)), r));
    with(|s| {
        match found {
            Ok(release) => {
                s.checked_at = Some(crate::core::now_ms());
                s.phase = if !newer(&release.version, installed()) { Phase::Current } else if ready { Phase::Ready } else { Phase::Available };
                s.received = 0;
                s.release = Some(release);
            }
            // What an earlier look found still stands.
            Err(error) => { s.phase = before; s.error = Some(error); }
        }
    });
    tell(state());
    state()
}

/// Starts the download and returns at once; how far it is comes with `EVENT`.
pub fn download(tell: Tell) -> Result<Value, String> {
    if !can_install() { return Err("This copy was not put here by the installer, so it cannot update itself.".into()); }
    let started = with(|s| {
        let release = s.release.clone().filter(|r| newer(&r.version, installed()))?;
        if s.phase != Phase::Available { return None; }
        s.run += 1;
        s.phase = Phase::Downloading;
        s.error = None;
        s.received = 0;
        Some((s.run, release))
    });
    let Some((run, release)) = started else { return Ok(state()) };
    std::thread::spawn(move || {
        let told = Mutex::new(Instant::now());
        let live = |have: u64| {
            if !with(|s| { let mine = s.run == run; if mine { s.received = have; } mine }) { return false; }
            let mut last = told.lock().unwrap_or_else(|e| e.into_inner());
            if last.elapsed() >= Duration::from_millis(250) { *last = Instant::now(); tell(state()); }
            true
        };
        let (base, local) = releases();
        let done = fetch(&base, ways(local), &release, &folder(), Duration::from_secs(2), &live);
        let mine = with(|s| {
            if s.run != run { return false; }
            match done {
                Ok(_) => s.phase = Phase::Ready,
                Err(error) => { crate::logline(&format!("[update] {} was not downloaded: {error}", release.version)); s.phase = Phase::Available; s.error = Some(error); }
            }
            true
        });
        if mine { tell(state()); }
    });
    Ok(state())
}

/// Stops the download. What has arrived is kept, and the next one goes on from there.
pub fn cancel() -> Value {
    with(|s| if s.phase == Phase::Downloading { s.run += 1; s.phase = Phase::Available; s.received = 0; s.error = None; });
    state()
}

/// The last thing before SpaleStudio closes for an update: the installer is checked once more, and will be started
/// when everything here has ended. `project` is the file of the open project, which the next start opens again.
pub fn arm(project: &str) -> Result<Value, String> {
    let release = with(|s| s.release.clone().filter(|_| s.phase == Phase::Ready)).ok_or("There is no downloaded update to install.")?;
    let file = folder().join(installer_name(&release.version));
    if !can_install() || !is_whole(&file, &release) {
        with(|s| { s.phase = Phase::Available; s.error = Some("The downloaded installer is gone or was changed. Download it again.".into()); });
        return Err("The downloaded installer is gone or was changed. Download it again.".into());
    }
    let pending = json!({ "from": installed(), "to": release.version, "at": crate::core::now_iso(), "project": project });
    std::fs::write(pending_file(&folder()), pending.to_string()).map_err(|e| format!("The update could not be prepared: {e}"))?;
    with(|s| s.armed = Some(file));
    Ok(state())
}

/// The window stayed open after all.
pub fn disarm() -> Value {
    if with(|s| s.armed.take()).is_some() { let _ = std::fs::remove_file(pending_file(&folder())); }
    state()
}

/// As SpaleStudio ends: shows only how far the installer is, keeps what the person set up, and starts SpaleStudio again.
const INSTALLER_SWITCHES: [&str; 3] = ["/P", "/UPDATE", "/R"];

#[cfg(windows)]
pub fn start_armed() {
    use std::os::windows::process::CommandExt;
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    let Some(file) = with(|s| s.armed.take()) else { return };
    // Out of this process's job, which ends everything started here together with it.
    match std::process::Command::new(&file).args(INSTALLER_SWITCHES).creation_flags(CREATE_BREAKAWAY_FROM_JOB).spawn() {
        Ok(_) => crate::logline("[update] the installer was started"),
        Err(error) => crate::logline(&format!("[update] the installer could not be started: {error}")),
    }
}
#[cfg(not(windows))]
pub fn start_armed() {}

/// Whether this start is the one after a close for an update.
pub fn returning() -> bool { pending_file(&folder()).is_file() }

/// What became of the update the last run closed for, told once; null when it did not close for one. Installers no
/// longer needed are removed.
pub fn outcome() -> Value { outcome_in(&folder(), installed()) }

fn outcome_in(folder: &Path, installed: &str) -> Value {
    for file in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let name = file.file_name().to_string_lossy().into_owned();
        let version = name.strip_prefix("SpaleStudio_").and_then(|rest| rest.split('_').next());
        if version.is_some_and(|version| number(version).is_some() && !newer(version, installed)) { let _ = std::fs::remove_file(file.path()); }
    }
    let file = pending_file(folder);
    let Some(pending) = std::fs::read(&file).ok().and_then(|text| serde_json::from_slice::<Value>(&text).ok()) else { return Value::Null };
    let _ = std::fs::remove_file(&file);
    let (Some(from), Some(to)) = (pending["from"].as_str(), pending["to"].as_str()) else { return Value::Null };
    if number(from).is_none() || number(to).is_none() { return Value::Null; }
    let project = pending["project"].as_str().filter(|file| file.to_ascii_lowercase().ends_with(".spv") && Path::new(file).is_file());
    json!({ "from": from, "to": to, "installed": !newer(to, installed), "project": project })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spale-update-{name}-{}-{}", std::process::id(), crate::core::now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn hex(bytes: &[u8]) -> String { Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect() }

    fn manifest(version: &str, file: &[u8]) -> Value {
        json!({ "v": 1, "version": version, "published": "2026-12-18", "notes": ["One thing.", " ", "Another."],
            "installer": { "name": installer_name(version), "size": file.len(), "sha256": hex(file) } })
    }

    /// A release server on loopback. `cut`: every answer but the last ends after that many bytes, as a broken line does.
    fn serve(version: &'static str, file: Vec<u8>, cut: Option<usize>) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let asked = Arc::new(Mutex::new(Vec::new()));
        let seen = asked.clone();
        std::thread::spawn(move || for stream in listener.incoming().flatten() {
            let mut stream = stream;
            let mut text = Vec::new();
            let mut piece = [0u8; 1024];
            while !text.windows(4).any(|w| w == b"\r\n\r\n") { match stream.read(&mut piece) { Ok(n) if n > 0 => text.extend_from_slice(&piece[..n]), _ => break } }
            let text = String::from_utf8_lossy(&text).into_owned();
            let path = text.split_whitespace().nth(1).unwrap_or("").to_string();
            let from = text.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("range: bytes=").map(|r| r.trim_end_matches('-').parse::<usize>().unwrap()));
            seen.lock().unwrap().push(format!("{path} {}", from.map(|f| f.to_string()).unwrap_or_default()).trim().to_string());
            if path == "/latest/download/latest.json" {
                let body = manifest(version, &file).to_string();
                let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            } else if path == format!("/download/v{version}/{}", installer_name(version)) {
                let rest = &file[from.unwrap_or(0)..];
                let head = match from { Some(f) => format!("206 Partial Content\r\nContent-Range: bytes {f}-{}/{}", file.len() - 1, file.len()), None => "200 OK".into() };
                let _ = write!(stream, "HTTP/1.1 {head}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", rest.len());
                let _ = stream.write_all(&rest[..cut.unwrap_or(rest.len()).min(rest.len())]);
            } else { let _ = write!(stream, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"); }
        });
        (base, asked)
    }

    #[test]
    fn a_version_is_newer_by_its_numbers() {
        assert!(newer("1.8.98", "1.8.97") && newer("1.10.0", "1.9.9") && newer("2.0.0", "1.99.99"));
        assert!(!newer("1.8.97", "1.8.97") && !newer("1.8.9", "1.8.10") && !newer("1.8", "1.7.0") && !newer("1.8.98-beta", "1.8.97"));
    }

    #[test]
    fn a_release_is_read_only_when_it_names_its_own_installer() {
        let good = manifest("9.1.2", b"setup");
        let release = read_manifest(good.to_string().as_bytes()).unwrap();
        assert_eq!((release.version.as_str(), release.size, release.notes.len()), ("9.1.2", 5, 2));
        for (path, value) in [("version", json!("9.1")), ("version", json!("../../x"))] { let mut bad = good.clone(); bad[path] = value; assert!(read_manifest(bad.to_string().as_bytes()).is_err()); }
        for (path, value) in [("name", json!("other.exe")), ("name", json!("..\\SpaleStudio_9.1.2_x64-setup.exe")), ("sha256", json!("12")), ("size", json!(0)), ("size", json!(INSTALLER_LIMIT + 1))] {
            let mut bad = good.clone(); bad["installer"][path] = value; assert!(read_manifest(bad.to_string().as_bytes()).is_err(), "{path}");
        }
        assert!(read_manifest(b"<html>").is_err());
    }

    #[test]
    fn windows_proxy_settings_are_read_as_they_are_spelled() {
        assert_eq!(proxy_of("127.0.0.1:7897").as_deref(), Some("http://127.0.0.1:7897"));
        assert_eq!(proxy_of("http://proxy.example:8080/").as_deref(), Some("http://proxy.example:8080"));
        assert_eq!(proxy_of("http=10.0.0.1:80;https=10.0.0.2:443;socks=10.0.0.3:1080").as_deref(), Some("http://10.0.0.2:443"));
        for none in ["", "socks=127.0.0.1:1080", "proxy.example", "a b:80", "user:pw@host:80", "host:0"] { assert_eq!(proxy_of(none), None, "{none}"); }
    }

    #[test]
    fn an_installer_comes_whole_over_a_line_that_breaks() {
        let file: Vec<u8> = (0..300_000u32).map(|n| (n % 251) as u8).collect();
        let (base, asked) = serve("9.1.2", file.clone(), Some(120_000));
        let release = ask(&base, &ways(true)).unwrap();
        let dir = scratch("breaks");
        let most = AtomicUsize::new(0);
        let saved = fetch(&base, ways(true), &release, &dir, Duration::ZERO, &|have| { most.fetch_max(have as usize, Ordering::SeqCst); true }).unwrap();
        assert!(std::fs::read(&saved).unwrap() == file);
        assert_eq!(most.load(Ordering::SeqCst), file.len());
        let asked = asked.lock().unwrap();
        assert_eq!(asked.len(), 4, "{asked:?}");
        assert!(asked[2].ends_with(" 120000") && asked[3].ends_with(" 240000"), "{asked:?}");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_file_that_is_not_the_named_one_is_never_kept() {
        let (base, _) = serve("9.1.2", b"another program".to_vec(), None);
        let mut release = ask(&base, &ways(true)).unwrap();
        release.sha256 = hex(b"the real program");
        let dir = scratch("other");
        let error = fetch(&base, ways(true), &release, &dir, Duration::ZERO, &|_| true).unwrap_err();
        assert!(error.contains("not the one this release names"), "{error}");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn what_an_earlier_run_left_is_continued_or_replaced() {
        let file: Vec<u8> = (0..90_000u32).map(|n| (n % 13) as u8).collect();
        let (base, asked) = serve("9.1.2", file.clone(), None);
        let release = ask(&base, &ways(true)).unwrap();
        let dir = scratch("left");
        let part = dir.join("SpaleStudio_9.1.2_x64-setup.exe.part");
        std::fs::write(&part, &file[..50_000]).unwrap();
        assert!(std::fs::read(fetch(&base, ways(true), &release, &dir, Duration::ZERO, &|_| true).unwrap()).unwrap() == file);
        assert!(asked.lock().unwrap().last().unwrap().ends_with(" 50000"));
        std::fs::remove_file(dir.join(installer_name("9.1.2"))).unwrap();
        std::fs::write(&part, vec![7u8; 50_000]).unwrap();
        assert!(std::fs::read(fetch(&base, ways(true), &release, &dir, Duration::ZERO, &|_| true).unwrap()).unwrap() == file, "a wrong beginning is thrown away");
        let calls = asked.lock().unwrap().len();
        fetch(&base, ways(true), &release, &dir, Duration::ZERO, &|_| true).unwrap();
        assert_eq!(asked.lock().unwrap().len(), calls, "a whole one is not downloaded again");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_cancelled_download_stops_and_keeps_what_came() {
        let file = vec![3u8; 900_000];
        let (base, _) = serve("9.1.2", file, None);
        let release = ask(&base, &ways(true)).unwrap();
        let dir = scratch("cancel");
        let error = fetch(&base, ways(true), &release, &dir, Duration::ZERO, &|have| have < 200_000).unwrap_err();
        assert!(error.is_empty());
        let kept = std::fs::metadata(dir.join("SpaleStudio_9.1.2_x64-setup.exe.part")).unwrap().len();
        assert!((200_000..900_000).contains(&kept), "{kept}");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_server_that_is_not_there_gives_up_with_a_reason() {
        let closed = { let l = TcpListener::bind("127.0.0.1:0").unwrap(); format!("http://127.0.0.1:{}", l.local_addr().unwrap().port()) };
        assert_eq!(ask(&closed, &ways(true)).unwrap_err(), UNREACHED);
        let (base, _) = serve("9.1.2", b"x".to_vec(), None);
        assert!(ask(&format!("{base}/nothing"), &ways(true)).unwrap_err().contains("get it from its page"));
    }

    #[test]
    fn the_next_start_tells_once_what_became_of_the_update() {
        let dir = scratch("outcome");
        for name in ["SpaleStudio_1.8.98_x64-setup.exe", "SpaleStudio_1.8.97_x64-setup.exe.part", "SpaleStudio_1.8.99_x64-setup.exe", "other.txt"] { std::fs::write(dir.join(name), "x").unwrap(); }
        let project = dir.join("Boats.spv");
        std::fs::write(&project, "{}").unwrap();
        std::fs::write(pending_file(&dir), json!({ "from": "1.8.97", "to": "1.8.98", "project": project }).to_string()).unwrap();
        assert_eq!(outcome_in(&dir, "1.8.98"), json!({ "from": "1.8.97", "to": "1.8.98", "installed": true, "project": project }));
        assert_eq!(outcome_in(&dir, "1.8.98"), Value::Null);
        let mut left: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|f| f.file_name().to_string_lossy().into_owned()).collect();
        left.sort();
        assert_eq!(left, ["Boats.spv", "SpaleStudio_1.8.99_x64-setup.exe", "other.txt"]);
        for gone in [json!(dir.join("Gone.spv")), json!(dir.join("other.txt")), json!(""), json!(null)] {
            std::fs::write(pending_file(&dir), json!({ "from": "1.8.98", "to": "1.8.99", "project": gone }).to_string()).unwrap();
            assert_eq!(outcome_in(&dir, "1.8.98"), json!({ "from": "1.8.98", "to": "1.8.99", "installed": false, "project": null }));
        }
        std::fs::write(pending_file(&dir), "{}").unwrap();
        assert_eq!(outcome_in(&dir, "1.8.98"), Value::Null);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// `cargo test app_update::tests::the_real_feed -- --ignored` after a release was published.
    #[test]
    #[ignore = "asks GitHub"]
    fn the_real_feed() {
        let release = ask(RELEASES, &ways(false)).unwrap();
        println!("{release:?}");
        let dir = scratch("real");
        let file = fetch(RELEASES, ways(false), &release, &dir, Duration::from_secs(1), &|_| true).unwrap();
        assert!(is_whole(&file, &release));
        let _ = std::fs::remove_dir_all(dir);
    }
}

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

pub struct Destination {
    pub slug: String, pub host: String, pub user: String, pub port: Option<u16>, pub key_file: String,
    /// For a computer that is not saved here, reached the way a terminal's own ssh reached it.
    jump: String, config_file: String,
    /// What the person typed to that ssh's own questions, each with the question it answered (`sshtyped`).
    typed: Vec<(String, String)>,
    /// One more file of host keys this visit trusts: a computer reached through another one is known by the key
    /// that computer in between holds for it (`keys_known_there`).
    known: Option<PathBuf>,
    direct: Option<PathBuf>,
}

fn local_sftp_server() -> Option<PathBuf> {
    let path = PathBuf::from(std::env::var_os("SystemRoot")?).join("System32").join("OpenSSH").join("sftp-server.exe");
    path.is_file().then_some(path)
}

impl Destination {
    pub fn from(value: &Value) -> Result<Self, String> {
        let text = |key: &str| value[key].as_str().unwrap_or("").trim().to_string();
        let host = text("host");
        let plain = |s: &str, most: usize| s.len() <= most && !s.chars().any(|c| c.is_control() || c.is_whitespace() || c == '"');
        // Nothing here may be read by ssh as an option of its own.
        let jump = text("jump");
        if host.is_empty() || host.starts_with('-') || !plain(&host, 255) || !plain(&text("user"), 64) || text("user").starts_with('-')
            || !plain(&jump, 255) || jump.starts_with('-') { return Err("That computer's address cannot be used.".into()); }
        let asked = (cfg!(test) && value["direct"] == true) || (cfg!(debug_assertions) && std::env::var_os("SPALE_SFTP_DIRECT").is_some());
        let direct = if asked { local_sftp_server() } else { None };
        Ok(Self { slug: text("id"), host, user: text("user"), port: value["port"].as_u64().map(|p| p as u16).filter(|p| *p > 0), key_file: text("keyFile"), jump, config_file: text("configFile"), typed: Vec::new(), known: None, direct })
    }
    fn target(&self) -> String { if self.user.is_empty() { self.host.clone() } else { format!("{}@{}", self.user, self.host) } }
    fn secret(&self) -> Option<String> {
        if self.slug.is_empty() { return None; }
        crate::secrets::ssh_password_for(&self.slug, Some(&self.host), (!self.user.is_empty()).then_some(self.user.as_str()))
    }
    /// What the person typed to the questions of the ssh this visit follows (`sshtyped`).
    pub(crate) fn with_typed(mut self, typed: Vec<(String, String)>) -> Self { self.typed = typed; self }
    pub(crate) fn with_known_hosts(mut self, file: PathBuf) -> Self { self.known = Some(file); self }
    /// Whether this visit answers ssh with what was typed, rather than with a password saved here or not at all:
    /// only then is a refusal a reason to drop what was typed.
    pub(crate) fn hands_typed(&self) -> bool { !self.typed.is_empty() && self.secret().is_none() }
    /// The sftp that visits this computer; every file visit, the chat's upload included, starts here.
    pub(crate) fn sftp(&self) -> Result<Command, String> { self.sftp_over(false) }
    /// `packed` for text on its way over a slow line: it arrives about three times as fast.
    fn sftp_over(&self, packed: bool) -> Result<Command, String> {
        Ok(match &self.direct {
            Some(server) => { let mut direct = crate::sshkey::openssh("sftp"); direct.arg("-D").arg(server); direct }
            None => { let mut over_ssh = self.command("sftp", "-P")?; if packed { over_ssh.arg("-C"); } over_ssh.arg(self.target()); over_ssh }
        })
    }
    fn command(&self, tool: &str, port_flag: &str) -> Result<Command, String> {
        let mut command = crate::sshkey::openssh(tool);
        command.arg("-oStrictHostKeyChecking=yes").arg("-oNumberOfPasswordPrompts=1").arg("-oConnectTimeout=15");
        if let Some(port) = self.port { command.arg(port_flag).arg(port.to_string()); }
        if !self.key_file.is_empty() && Path::new(&self.key_file).is_file() { command.arg("-i").arg(&self.key_file); }
        if !self.config_file.is_empty() && Path::new(&self.config_file).is_file() { command.arg("-F").arg(&self.config_file); }
        if !self.jump.is_empty() { command.arg("-J").arg(&self.jump); }
        if let Some(known) = self.known.as_ref().map(|file| file.to_string_lossy().replace('\\', "/")).filter(|file| !file.contains('"')) {
            // Beside the person's own files, not in place of them.
            command.arg(format!("-oUserKnownHostsFile=~/.ssh/known_hosts ~/.ssh/known_hosts2 \"{known}\""));
        }
        match self.secret() {
            Some(secret) => {
                let me = askpass_helper()?;
                command.arg("-oBatchMode=no").env("SSH_ASKPASS", me).env("SSH_ASKPASS_REQUIRE", "force").env("DISPLAY", ":0")
                    .env(crate::sshupload::ASKPASS_FLAG, "1").env(crate::sshupload::ASKPASS_SECRET, secret);
            }
            None if !self.typed.is_empty() => {
                let me = askpass_helper()?;
                command.arg("-oBatchMode=no").env("SSH_ASKPASS", me).env("SSH_ASKPASS_REQUIRE", "force").env("DISPLAY", ":0")
                    .env(crate::sshupload::ASKPASS_FLAG, "1").env(crate::sshupload::ASKPASS_ANSWERS, crate::sshtyped::handed(&self.typed));
            }
            None => { command.arg("-oBatchMode=yes"); }
        }
        Ok(command)
    }
}

/// The program ssh runs to get an answer: this app itself (`sshupload::answer_askpass`).
fn askpass_helper() -> Result<PathBuf, String> {
    // A test's own program is the test harness, which answers nothing: a try against a real server names a built app.
    #[cfg(test)]
    if let Some(built) = std::env::var_os("SPALE_TEST_ASKPASS_HELPER") { return Ok(built.into()); }
    std::env::current_exe().map_err(|_| "SpaleStudio could not find itself to answer ssh.".to_string())
}

const REFUSED: &str = "That computer did not let SpaleStudio in";
/// Whether an error from here says the other computer turned the app away at its door.
pub fn refused(error: &str) -> bool { error.starts_with(REFUSED) }

pub(crate) fn last_said(stderr: &str) -> String {
    // sftp ends on "Connection closed" whatever turned it away: the reason is on a line before that one. A
    // sign-in that was refused names the ways it tried ("Permission denied (publickey,password)."); a file that
    // may not be read says "Permission denied" with nothing after it, and is not this.
    if stderr.contains(crate::sshupload::NOBODY_ANSWERED) { return format!("{REFUSED}: it asked something that was not answered when its ssh was."); }
    if stderr.lines().any(|line| line.contains("Permission denied (")) {
        return format!("{REFUSED}: save its password or passphrase with it, or add the key to ssh-agent.");
    }
    let said = stderr.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("**") && !l.starts_with("Attached to ")).last().unwrap_or("").to_string();
    if said.contains("Permission denied") { format!("{REFUSED}: save its password or passphrase with it, or add the key to ssh-agent.") }
    else if said.contains("Host key verification failed") { "That computer's host key is not known yet. Connect to it once with ssh in a terminal.".into() }
    else { said }
}


struct Forward { child: Child, computer: String, remote_port: u16 }
fn forwards() -> &'static Mutex<HashMap<u16, Forward>> {
    static FORWARDS: OnceLock<Mutex<HashMap<u16, Forward>>> = OnceLock::new();
    FORWARDS.get_or_init(Default::default)
}

pub fn forward(computer: &Value, name: &str, remote_port: u16) -> Result<Value, String> {
    if remote_port == 0 { return Err("Choose the port the page is served on there.".into()); }
    let destination = Destination::from(computer)?;
    {
        let mut open = forwards().lock().unwrap_or_else(|e| e.into_inner());
        open.retain(|_, f| f.child.try_wait().ok().flatten().is_none());
        if let Some((local, _)) = open.iter().find(|(_, f)| f.computer == name && f.remote_port == remote_port) {
            return Ok(json!({ "localPort": local }));
        }
    }
    let local = TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map_err(|e| e.to_string())?.port();
    let mut command = destination.command("ssh", "-p")?;
    command.args(["-N", "-oExitOnForwardFailure=yes", "-oServerAliveInterval=30", "-L", &format!("127.0.0.1:{local}:127.0.0.1:{remote_port}")])
        .arg(destination.target()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; command.creation_flags(0x0800_0000); }
    let mut child = command.spawn().map_err(|_| "ssh is not on this computer. Add the OpenSSH Client in Windows optional features.".to_string())?;
    let started = Instant::now();
    loop {
        if let Ok(Some(_)) = child.try_wait() {
            let mut said = String::new();
            if let Some(mut err) = child.stderr.take() { let _ = err.read_to_string(&mut said); }
            let why = last_said(&said);
            return Err(if why.is_empty() { "The page could not be reached on that computer.".into() } else { why });
        }
        if TcpStream::connect_timeout(&std::net::SocketAddr::from(([127, 0, 0, 1], local)), Duration::from_millis(300)).is_ok() { break; }
        if started.elapsed() > Duration::from_secs(25) { let _ = child.kill(); return Err("Reaching that computer took too long.".into()); }
        std::thread::sleep(Duration::from_millis(200));
    }
    forwards().lock().unwrap_or_else(|e| e.into_inner()).insert(local, Forward { child, computer: name.to_string(), remote_port });
    Ok(json!({ "localPort": local }))
}

/// An ssh whose own input and output are a connection to `port` on that computer. It opens no port here, and ends
/// when the program that holds it does.
pub(crate) fn through(computer: &Value, port: u16) -> Result<Child, String> {
    let destination = Destination::from(computer)?;
    let mut command = destination.command("ssh", "-p")?;
    command.arg("-W").arg(format!("127.0.0.1:{port}")).arg(destination.target()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; command.creation_flags(0x0800_0000); }
    command.spawn().map_err(|_| "ssh is not on this computer. Add the OpenSSH Client in Windows optional features.".to_string())
}

pub fn forward_stop(local: u16) -> Value {
    if let Some(mut f) = forwards().lock().unwrap_or_else(|e| e.into_inner()).remove(&local) { let _ = f.child.kill(); let _ = f.child.wait(); }
    json!(true)
}

pub fn forward_list() -> Value {
    let mut open = forwards().lock().unwrap_or_else(|e| e.into_inner());
    open.retain(|_, f| f.child.try_wait().ok().flatten().is_none());
    json!(open.iter().map(|(local, f)| json!({ "localPort": local, "remotePort": f.remote_port, "computer": f.computer })).collect::<Vec<_>>())
}


const QUICK: Duration = Duration::from_secs(120);
const MOVING: Duration = Duration::from_secs(45 * 60);

fn sftp(destination: &Destination, script: &str) -> Result<String, String> {
    sftp_run(destination, script, QUICK).map(|(out, _)| out)
}

fn sftp_run(destination: &Destination, script: &str, limit: Duration) -> Result<(String, String), String> {
    sftp_with(destination.sftp()?, script, limit)
}

fn sftp_with(mut command: Command, script: &str, limit: Duration) -> Result<(String, String), String> {
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; command.creation_flags(0x0800_0000); }
    let mut child = command.spawn().map_err(|_| "sftp is not on this computer. Add the OpenSSH Client in Windows optional features.".to_string())?;
    let out = child.stdout.take(); let err = child.stderr.take();
    let read = |pipe: Option<Box<dyn Read + Send>>| std::thread::spawn(move || { let mut t = String::new(); if let Some(mut p) = pipe { let _ = p.read_to_string(&mut t); } t });
    let out = read(out.map(|p| Box::new(p) as Box<dyn Read + Send>));
    let err = read(err.map(|p| Box::new(p) as Box<dyn Read + Send>));
    if let Some(mut stdin) = child.stdin.take() { let _ = stdin.write_all(script.as_bytes()); }
    let started = Instant::now();
    loop {
        if child.try_wait().map_err(|e| e.to_string())?.is_some() { break; }
        if started.elapsed() > limit { let _ = child.kill(); return Err("That computer took too long to answer.".into()); }
        std::thread::sleep(Duration::from_millis(100));
    }
    let (stdout, stderr) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    if stdout.contains("Remote working directory:") || stdout.lines().any(|l| l.starts_with('-') || l.starts_with('d')) { return Ok((stdout, stderr)); }
    let why = last_said(&stderr);
    Err(if why.is_empty() { "That computer did not answer.".into() } else { why })
}

/// One visit with file commands of the app's own (`get`, `ls`): what they printed.
pub(crate) fn visit_files(destination: &Destination, commands: &str, limit: Duration) -> Result<String, String> {
    sftp_with(destination.sftp_over(true)?, &format!("pwd\n{commands}bye\n"), limit).map(|(out, _)| out)
}

fn quoted(path: &str) -> Result<String, String> {
    if path.contains('"') || path.chars().any(char::is_control) { return Err("That path cannot be used.".into()); }
    Ok(format!("\"{}\"", path.replace('\\', "/")))
}

pub fn parse_listing_line(line: &str) -> Option<Value> {
    let kind = line.chars().next()?;
    if !matches!(kind, 'd' | '-' | 'l') { return None; }
    let fields: Vec<&str> = line.split_whitespace().collect();
    if fields.len() < 9 { return None; }
    let mut rest = line;
    for _ in 0..8 { rest = rest.trim_start(); rest = &rest[rest.find(char::is_whitespace)?..]; }
    let name = rest.trim_start();
    let name = if kind == 'l' { name.split(" -> ").next().unwrap_or(name) } else { name }.to_string();
    if name.is_empty() || name == "." || name == ".." { return None; }
    Some(json!({ "name": name, "dir": kind == 'd', "size": fields[4].parse::<u64>().unwrap_or(0), "modified": fields[5..8].join(" ") }))
}

pub fn list(computer: &Value, path: &str) -> Result<Value, String> {
    let destination = Destination::from(computer)?;
    let go = if path.trim().is_empty() { String::new() } else { format!("cd {}\n", quoted(path.trim())?) };
    let out = sftp(&destination, &format!("{go}pwd\nls -la\nbye\n"))?;
    let here = out.lines().find_map(|l| l.trim().strip_prefix("Remote working directory: ").map(str::to_string)).unwrap_or_default();
    let mut entries: Vec<Value> = out.lines().filter_map(parse_listing_line).collect();
    entries.sort_by(|a, b| b["dir"].as_bool().cmp(&a["dir"].as_bool()).then_with(|| a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase())));
    Ok(json!({ "path": here, "entries": entries }))
}

fn local_copy(computer_name: &str, remote: &str) -> PathBuf {
    let clean = |s: &str| s.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '-' }).collect::<String>();
    let name = remote.rsplit(['/', '\\']).next().unwrap_or("file");
    crate::core::user_data_path().join("remote-files").join(clean(computer_name)).join(clean(&crate::core::new_uuid()[..8])).join(clean(name))
}

pub fn fetch(computer: &Value, name: &str, remote: &str) -> Result<Value, String> {
    let destination = Destination::from(computer)?;
    let target = local_copy(name, remote);
    std::fs::create_dir_all(target.parent().ok_or("No folder for the copy.")?).map_err(|e| e.to_string())?;
    let local = target.to_string_lossy().replace('\\', "/");
    let out = sftp(&destination, &format!("pwd\nget {} {}\nbye\n", quoted(remote)?, quoted(&local)?))?;
    let _ = out;
    let size = std::fs::metadata(&target).map_err(|_| "The file did not arrive.".to_string())?.len();
    if size > 20 * 1024 * 1024 { let _ = std::fs::remove_file(&target); return Err("That file is larger than 20 MB.".into()); }
    Ok(json!({ "localPath": target.to_string_lossy() }))
}

pub fn read_small_text(computer: &Value, remote: &str) -> Result<String, String> {
    let destination = Destination::from(computer)?;
    let dir = std::env::temp_dir().join(format!("spale-remote-{}", crate::core::new_uuid()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join("copy");
    let local = target.to_string_lossy().replace('\\', "/");
    let result = sftp(&destination, &format!("pwd\nget {} {}\nbye\n", quoted(remote)?, quoted(&local)?)).and_then(|_| {
        let size = std::fs::metadata(&target).map_err(|_| "That file is not there.".to_string())?.len();
        if size > 64 * 1024 { return Err("That file is too large.".into()); }
        std::fs::read_to_string(&target).map_err(|e| e.to_string())
    });
    let _ = std::fs::remove_dir_all(&dir);
    result
}

/// Several small text files in one visit, each from the home folder there. One that is not there, or is too
/// large to be a settings file, is None; the visit itself failing is the error.
fn read_small_texts_at(destination: &Destination, remotes: &[&str]) -> Result<Vec<Option<String>>, String> {
    let dir = std::env::temp_dir().join(format!("spale-remote-{}", crate::core::new_uuid()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let copies: Vec<PathBuf> = (0..remotes.len()).map(|at| dir.join(format!("copy-{at}"))).collect();
    let mut script = String::from("pwd\n");
    let asked = remotes.iter().zip(&copies).try_for_each(|(remote, copy)| {
        script.push_str(&format!("get {} {}\n", quoted(remote)?, quoted(&copy.to_string_lossy().replace('\\', "/"))?));
        Ok::<(), String>(())
    });
    script.push_str("bye\n");
    let result = asked.and_then(|_| sftp(destination, &script)).map(|_| copies.iter().map(|copy| {
        let small = std::fs::metadata(copy).is_ok_and(|meta| meta.is_file() && meta.len() <= 64 * 1024);
        small.then(|| std::fs::read_to_string(copy).ok()).flatten()
    }).collect());
    let _ = std::fs::remove_dir_all(&dir);
    result
}

/// The model and effort a CLI has saved on that computer, read from its own settings files there.
pub fn cli_defaults(computer: &Value, cli: &str, profile: &str) -> Result<Value, String> {
    cli_defaults_at(&Destination::from(computer)?, cli, profile)
}

/// The same on a computer that is not saved here, where ssh's own questions are answered with what the person
/// typed to them in the terminal whose ssh is being followed there.
pub fn cli_defaults_as_typed(computer: &Value, cli: &str, profile: &str, typed: Vec<(String, String)>) -> Result<Value, String> {
    cli_defaults_at(&Destination::from(computer)?.with_typed(typed), cli, profile)
}

pub(crate) fn cli_defaults_at(computer: &Destination, cli: &str, profile: &str) -> Result<Value, String> {
    let mut files: Vec<String> = crate::clidefaults::files_there(cli).iter().map(|file| file.to_string()).collect();
    if files.is_empty() { return Err("That agent keeps no settings that can be read.".into()); }
    files.extend(crate::clidefaults::profile_file_there(cli, profile));
    let files: Vec<&str> = files.iter().map(String::as_str).collect();
    let texts = read_small_texts_at(computer, &files)?;
    let agent_files = crate::clidefaults::agent_files_there(cli, &texts);
    let agent = if agent_files.is_empty() { None } else {
        let names: Vec<&str> = agent_files.iter().map(String::as_str).collect();
        read_small_texts_at(computer, &names).ok().and_then(|found| found.into_iter().flatten().next())
    };
    Ok(crate::clidefaults::answer_from(cli, &texts, agent.as_deref(), profile))
}

pub fn run_there(computer: &Value, command: &str) -> Result<(), String> {
    let destination = Destination::from(computer)?;
    let mut ssh = destination.command("ssh", "-p")?;
    ssh.arg(destination.target()).arg(command).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; ssh.creation_flags(0x0800_0000); }
    let output = ssh.output().map_err(|_| "ssh is not on this computer.".to_string())?;
    if output.status.success() { Ok(()) } else { Err(last_said(&String::from_utf8_lossy(&output.stderr))) }
}

fn ask_there(destination: &Destination, command: &str) -> Result<(String, String), String> {
    let mut ssh = destination.command("ssh", "-p")?;
    ssh.arg(destination.target()).arg(command).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; ssh.creation_flags(0x0800_0000); }
    let output = ssh.output().map_err(|_| "ssh is not on this computer.".to_string())?;
    let (out, err) = (String::from_utf8_lossy(&output.stdout).into_owned(), String::from_utf8_lossy(&output.stderr).into_owned());
    if err.contains("Permission denied") || err.contains("Host key verification failed") || output.status.code() == Some(255) {
        return Err(last_said(&err));
    }
    Ok((out, err))
}

/// How a computer is named in a file of host keys: its name, or `[name]:port` when the port is not ssh's own.
pub(crate) fn known_hosts_name(host: &str, port: Option<u16>) -> String {
    match port.filter(|port| *port != 22) { Some(port) => format!("[{host}]:{port}"), None => host.to_string() }
}

/// The lines of a host-key file for `name`, from what `ssh-keygen -F` printed on another computer. A found line
/// may name the computer by a hash; the key on it is what counts. A line that is not a key is left out, as is a
/// revoked key and a certificate authority.
pub(crate) fn known_hosts_lines(found: &str, name: &str) -> Vec<String> {
    let word = |text: &str, also: &str| !text.is_empty() && text.len() <= 2048 && text.bytes().all(|b| b.is_ascii_alphanumeric() || also.as_bytes().contains(&b));
    found.lines().filter_map(|line| {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with('@') { return None; }
        let mut parts = line.split_whitespace();
        let (_, kind, key) = (parts.next()?, parts.next()?, parts.next()?);
        (word(kind, "-.@") && kind.len() <= 64 && word(key, "+/=")).then(|| format!("{name} {kind} {key}"))
    }).collect()
}

/// The host keys the computer `through` holds for `host`: what the person's own ssh, typed on that computer,
/// trusted when it went on to `host`. The app's visit to `host` through that computer trusts the same and no
/// other. Empty when that computer knows none.
pub(crate) fn keys_known_there(through: &Destination, host: &str, port: Option<u16>) -> Result<Vec<String>, String> {
    if host.is_empty() || host.len() > 255 || !host.bytes().all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b)) || host.starts_with('-') {
        return Err("That computer's address cannot be used.".into());
    }
    let name = known_hosts_name(host, port);
    // Double quotes keep the brackets of a port away from every shell there; the name has nothing else to guard.
    let (found, _) = ask_there(through, &format!("ssh-keygen -F \"{name}\""))?;
    Ok(known_hosts_lines(&found, &name))
}

fn bin_name_ok(name: &str) -> bool {
    !name.is_empty() && name.len() <= 40 && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
}

/// Which of `bins` the other computer can start: `where.exe` answers on Windows, `command -v` in a login shell elsewhere.
pub fn agent_clis(computer: &Value, bins: &Value) -> Result<Value, String> {
    let names: Vec<String> = bins.as_array().map(|a| a.iter().filter_map(|v| v.as_str()).filter(|n| bin_name_ok(n)).map(String::from).take(32).collect()).unwrap_or_default();
    if names.is_empty() { return Ok(json!([])); }
    let destination = Destination::from(computer)?;
    let (out, err) = ask_there(&destination, &format!("where.exe {}", names.join(" ")))?;
    let windows = out.lines().any(|l| l.trim().len() > 2 && l.trim().as_bytes().get(1) == Some(&b':')) || err.contains("Could not find files");
    let found: Vec<String> = if windows {
        let stems: Vec<String> = out.lines().filter_map(|l| Path::new(l.trim()).file_stem().map(|s| s.to_string_lossy().to_lowercase())).collect();
        names.iter().filter(|n| stems.iter().any(|s| s == &n.to_lowercase())).cloned().collect()
    } else {
        let script = format!("for b in {}; do command -v \"$b\" >/dev/null 2>&1 && echo \"$b\"; done; true", names.join(" "));
        let (out, _) = ask_there(&destination, &format!("sh -lc '{script}'"))?;
        let said: Vec<&str> = out.lines().map(str::trim).collect();
        names.iter().filter(|n| said.contains(&n.as_str())).cloned().collect()
    };
    Ok(json!(found))
}

pub fn send_back(computer: &Value, local: &str, remote: &str) -> Result<Value, String> {
    let destination = Destination::from(computer)?;
    let base = crate::core::user_data_path().join("remote-files");
    let file = PathBuf::from(local);
    if !file.canonicalize().ok().zip(base.canonicalize().ok()).is_some_and(|(f, b)| f.starts_with(b)) { return Err("Only a file opened from that computer can be sent back.".into()); }
    let out = sftp(&destination, &format!("pwd\nput {} {}\nls -la {}\nbye\n", quoted(local)?, quoted(remote)?, quoted(remote)?))?;
    let name = remote.rsplit(['/', '\\']).next().unwrap_or("");
    if !out.lines().filter_map(parse_listing_line).any(|e| e["name"].as_str().is_some_and(|n| n.ends_with(name))) {
        return Err("The file was not saved there.".into());
    }
    Ok(json!(true))
}


const MOST_ENTRIES: usize = 20_000;
const DEEPEST: usize = 40;

fn joined(folder: &str, name: &str) -> String {
    format!("{}/{}", folder.replace('\\', "/").trim_end_matches('/'), name)
}

fn parted(path: &str) -> Option<(String, String)> {
    let clean = path.replace('\\', "/");
    let clean = clean.trim_end_matches('/');
    let (parent, name) = clean.rsplit_once('/')?;
    if name.is_empty() { return None; }
    let parent = if parent.is_empty() { "/".to_string() } else if parent.ends_with(':') { format!("{parent}/") } else { parent.to_string() };
    Some((parent, name.to_string()))
}

fn name_ok(name: &str) -> bool {
    let name = name.trim();
    !name.is_empty() && name != "." && name != ".." && name.len() <= 255
        && !name.chars().any(|c| c.is_control() || matches!(c, '/' | '\\' | '"' | ':' | '*' | '?' | '<' | '>' | '|'))
}

fn names_in(out: &str, folder: &str) -> Option<Vec<Value>> {
    let wanted = folder.replace('\\', "/");
    let wanted = wanted.trim_end_matches('/');
    let mut inside = false;
    let mut entered = false;
    let mut found = Vec::new();
    for line in out.lines() {
        if let Some(here) = line.trim().strip_prefix("Remote working directory: ") {
            inside = here.trim_end_matches('/') == wanted;
            if inside { entered = true; found.clear(); }
        } else if inside { if let Some(entry) = parse_listing_line(line) { found.push(entry); } }
    }
    entered.then_some(found)
}

fn has_name(entries: &[Value], name: &str) -> bool { entries.iter().any(|e| e["name"].as_str() == Some(name)) }

pub fn upload(computer: &Value, locals: &Value, remote_dir: &str) -> Result<Value, String> {
    let destination = Destination::from(computer)?;
    let paths: Vec<PathBuf> = locals.as_array().map(|list| list.iter().filter_map(|v| v.as_str()).map(PathBuf::from).collect()).unwrap_or_default();
    if paths.is_empty() { return Err("Choose what to send.".into()); }
    if paths.len() > 500 { return Err("That is more than 500 things at once. Send their folder instead.".into()); }
    let folder = remote_dir.trim();
    if folder.is_empty() { return Err("Open the folder to send them to first.".into()); }
    let mut script = String::from("pwd\n");
    let mut names = Vec::new();
    for path in &paths {
        let name = path.file_name().and_then(|n| n.to_str()).ok_or("One of those has a name that cannot be sent.")?.to_string();
        let local = quoted(&path.to_string_lossy())?;
        if path.is_dir() { script.push_str(&format!("put -r {local} {}\n", quoted(folder)?)); }
        else if path.is_file() { script.push_str(&format!("put {local} {}\n", quoted(&joined(folder, &name))?)); }
        else { return Err(format!("{name} is not on this computer any more.")); }
        names.push(name);
    }
    script.push_str(&format!("cd {}\npwd\nls -la\nbye\n", quoted(folder)?));
    let (out, err) = sftp_run(&destination, &script, MOVING)?;
    let there = names_in(&out, folder).ok_or("That folder is not there any more.")?;
    let missing: Vec<&String> = names.iter().filter(|name| !has_name(&there, name)).collect();
    if let Some(first) = missing.first() {
        let why = last_said(&err);
        return Err(format!("{first} did not arrive{}{}", if missing.len() > 1 { format!(", nor did {} more", missing.len() - 1) } else { String::new() }, if why.is_empty() { ".".to_string() } else { format!(": {why}") }));
    }
    Ok(json!({ "sent": names.len() }))
}

fn free_path(folder: &Path, name: &str) -> PathBuf {
    let first = folder.join(name);
    if !first.exists() { return first; }
    let (stem, ext) = match name.rsplit_once('.') { Some((stem, ext)) if !stem.is_empty() => (stem.to_string(), format!(".{ext}")), _ => (name.to_string(), String::new()) };
    (2..10_000).map(|n| folder.join(format!("{stem} ({n}){ext}"))).find(|p| !p.exists()).unwrap_or(first)
}

pub fn download(computer: &Value, remote: &str, dir: bool, local_dir: &str) -> Result<Value, String> {
    let destination = Destination::from(computer)?;
    let folder = PathBuf::from(local_dir);
    if !folder.is_dir() { return Err("Choose a folder on this computer to save it in.".into()); }
    let (_, name) = parted(remote).ok_or("That cannot be brought here.")?;
    if !name_ok(&name) { return Err(format!("{name} has a name this computer cannot keep.")); }
    let target = free_path(&folder, &name);
    let local = quoted(&target.to_string_lossy())?;
    let (_, err) = sftp_run(&destination, &format!("pwd\nget {}{} {local}\nbye\n", if dir { "-r " } else { "" }, quoted(remote)?), MOVING)?;
    if !target.exists() {
        let why = last_said(&err);
        return Err(if why.is_empty() { "It did not arrive.".into() } else { why });
    }
    Ok(json!({ "localPath": target.to_string_lossy() }))
}

fn home_of(destination: &Destination) -> Result<String, String> {
    let out = sftp(destination, "pwd\nbye\n")?;
    Ok(out.lines().find_map(|l| l.trim().strip_prefix("Remote working directory: ")).unwrap_or("").trim_end_matches('/').to_string())
}

fn holds_home(folder: &str, home: &str) -> bool {
    let (folder, home) = (folder.trim_end_matches('/').to_lowercase(), home.trim_end_matches('/').to_lowercase());
    !home.is_empty() && (home == folder || home.starts_with(&format!("{folder}/")))
}

fn walk(destination: &Destination, root: &str) -> Result<(Vec<String>, Vec<String>), String> {
    let mut files = Vec::new();
    let mut folders = vec![root.to_string()];
    let mut level = vec![root.to_string()];
    for _ in 0..DEEPEST {
        if level.is_empty() { return Ok((files, folders)); }
        let mut script = String::from("pwd\n");
        for folder in &level { script.push_str(&format!("cd {}\npwd\nls -la\n", quoted(folder)?)); }
        script.push_str("bye\n");
        let out = sftp(destination, &script)?;
        let mut next = Vec::new();
        for folder in &level {
            let Some(entries) = names_in(&out, folder) else { continue };
            for entry in entries {
                let path = joined(folder, entry["name"].as_str().unwrap_or(""));
                if entry["dir"] == true { folders.push(path.clone()); next.push(path); } else { files.push(path); }
            }
        }
        if files.len() + folders.len() > MOST_ENTRIES { return Err(format!("That folder holds more than {MOST_ENTRIES} things. Delete it in a terminal there.")); }
        level = next;
    }
    Err("That folder goes deeper than SpaleStudio follows. Delete it in a terminal there.".into())
}

pub fn remove(computer: &Value, remote: &str, dir: bool) -> Result<Value, String> {
    let destination = Destination::from(computer)?;
    let (parent, name) = parted(remote).ok_or("That cannot be deleted from here.")?;
    let clean = remote.replace('\\', "/");
    let clean = clean.trim_end_matches('/').to_string();
    let depth = clean.split('/').filter(|part| !part.is_empty() && !part.ends_with(':')).count();
    if dir && depth < 2 { return Err(format!("{name} is too close to the top of that computer to delete from here.")); }
    let mut script = String::from("pwd\n");
    let mut count = 1;
    if dir {
        if holds_home(&clean, &home_of(&destination)?) {
            return Err(format!("{name} is the folder you sign in to there, or holds it. It is not deleted from here."));
        }
        let (files, folders) = walk(&destination, &clean)?;
        count = files.len() + folders.len();
        for file in &files { script.push_str(&format!("rm {}\n", quoted(file)?)); }
        for folder in folders.iter().rev() { script.push_str(&format!("rmdir {}\n", quoted(folder)?)); }
    } else {
        script.push_str(&format!("rm {}\n", quoted(&clean)?));
    }
    script.push_str(&format!("cd {}\npwd\nls -la\nbye\n", quoted(&parent)?));
    let (out, err) = sftp_run(&destination, &script, MOVING)?;
    let left = names_in(&out, &parent).ok_or("That folder is not there any more.")?;
    if has_name(&left, &name) {
        let why = last_said(&err);
        return Err(if why.is_empty() { format!("{name} could not be deleted.") } else { format!("{name} could not be deleted: {why}") });
    }
    Ok(json!({ "removed": count }))
}

pub fn rename(computer: &Value, remote: &str, new_name: &str) -> Result<Value, String> {
    let destination = Destination::from(computer)?;
    let (parent, old) = parted(remote).ok_or("That cannot be renamed from here.")?;
    let new_name = new_name.trim();
    if !name_ok(new_name) { return Err("That name cannot be used: no slashes, quotes or colons.".into()); }
    if new_name == old { return Ok(json!(true)); }
    let target = joined(&parent, new_name);
    let before = names_in(&sftp(&destination, &format!("pwd\ncd {}\npwd\nls -la\nbye\n", quoted(&parent)?))?, &parent).ok_or("That folder is not there any more.")?;
    if has_name(&before, new_name) { return Err(format!("{new_name} is already in that folder.")); }
    let (out, err) = sftp_run(&destination, &format!("pwd\nrename {} {}\ncd {}\npwd\nls -la\nbye\n", quoted(remote)?, quoted(&target)?, quoted(&parent)?), QUICK)?;
    let after = names_in(&out, &parent).ok_or("That folder is not there any more.")?;
    if !has_name(&after, new_name) {
        let why = last_said(&err);
        return Err(if why.is_empty() { "It was not renamed.".into() } else { why });
    }
    Ok(json!(true))
}

pub fn make_folder(computer: &Value, parent: &str, name: &str) -> Result<Value, String> {
    let destination = Destination::from(computer)?;
    let name = name.trim();
    if !name_ok(name) { return Err("That name cannot be used: no slashes, quotes or colons.".into()); }
    if parent.trim().is_empty() { return Err("Open the folder to make it in first.".into()); }
    let (out, err) = sftp_run(&destination, &format!("pwd\nmkdir {}\ncd {}\npwd\nls -la\nbye\n", quoted(&joined(parent, name))?, quoted(parent)?), QUICK)?;
    let there = names_in(&out, parent).ok_or("That folder is not there any more.")?;
    if !there.iter().any(|e| e["name"].as_str() == Some(name) && e["dir"] == true) {
        let why = last_said(&err);
        return Err(if why.is_empty() { "The folder was not made.".into() } else { why });
    }
    Ok(json!(true))
}

pub fn send_between(from: &Value, remote: &str, dir: bool, to: &Value, to_dir: &str) -> Result<Value, String> {
    let hold = crate::core::user_data_path().join("remote-files").join(format!("passing-{}", &crate::core::new_uuid()[..8]));
    std::fs::create_dir_all(&hold).map_err(|e| e.to_string())?;
    let result = download(from, remote, dir, &hold.to_string_lossy()).and_then(|brought| {
        let local = brought["localPath"].as_str().unwrap_or("").to_string();
        upload(to, &json!([local]), to_dir)
    });
    let _ = std::fs::remove_dir_all(&hold);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_computer_reached_through_another_is_known_by_the_key_that_one_holds_for_it() {
        // What `ssh-keygen -F` prints: a comment, then the line as the file has it, plain or hashed.
        let found = "# Host inner-pc found: line 3\n|1|c2FsdA==|aGFzaA== ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyOnlyForThisTest\n\
            # Host inner-pc found: line 9\ninner-pc ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTY= a comment\n\
            @revoked inner-pc ssh-rsa AAAAB3NzaC1yc2E=\n@cert-authority *.lab ssh-rsa AAAAB3NzaC1yc2E=\n\
            inner-pc not;a;kind AAAA\ninner-pc ssh-rsa not*base64\njust-a-word\n";
        assert_eq!(known_hosts_lines(found, "inner-pc"), vec![
            "inner-pc ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyOnlyForThisTest".to_string(),
            "inner-pc ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTY=".to_string(),
        ]);
        assert!(known_hosts_lines("", "inner-pc").is_empty());
        assert_eq!(known_hosts_name("inner-pc", None), "inner-pc");
        assert_eq!(known_hosts_name("inner-pc", Some(22)), "inner-pc");
        assert_eq!(known_hosts_name("inner-pc", Some(2222)), "[inner-pc]:2222");
        // A name that could be read as more than a name on the other computer is never sent there.
        let through = Destination::from(&json!({"host":"lab-pc","user":"me"})).unwrap();
        for bad in ["", "-oProxyCommand=calc", "inner pc", "inner;calc", "inner$(calc)", "inner\"pc", "inner`x`"] {
            assert!(keys_known_there(&through, bad, None).is_err(), "{bad:?}");
        }
        // The visit trusts that file beside the person's own, and still checks the key.
        let there = Destination::from(&json!({"host":"inner-pc","user":"me","jump":"me@lab-pc:2222"})).unwrap()
            .with_known_hosts(PathBuf::from(r"C:\Users\me\AppData\Roaming\spalestudio\ssh-known\one.hosts"));
        let args: Vec<String> = there.command("ssh", "-p").unwrap().get_args().map(|arg| arg.to_string_lossy().into_owned()).collect();
        assert!(args.contains(&"-oStrictHostKeyChecking=yes".to_string()), "{args:?}");
        assert!(args.contains(&"-oUserKnownHostsFile=~/.ssh/known_hosts ~/.ssh/known_hosts2 \"C:/Users/me/AppData/Roaming/spalestudio/ssh-known/one.hosts\"".to_string()), "{args:?}");
        assert!(args.windows(2).any(|pair| pair[0] == "-J" && pair[1] == "me@lab-pc:2222"), "{args:?}");
        let plain = Destination::from(&json!({"host":"lab-pc"})).unwrap();
        assert!(!plain.command("ssh", "-p").unwrap().get_args().any(|arg| arg.to_string_lossy().contains("UserKnownHostsFile")), "nothing added to an ordinary visit");
    }


    #[test]
    fn a_visit_asks_nothing_unless_a_question_was_answered_by_hand() {
        let said = |command: &Command| {
            let args: Vec<String> = command.get_args().map(|arg| arg.to_string_lossy().into_owned()).collect();
            let handed = command.get_envs().find(|(name, _)| *name == crate::sshupload::ASKPASS_ANSWERS)
                .and_then(|(_, value)| value.map(|value| value.to_string_lossy().into_owned()));
            (args, handed)
        };
        let mut lab = Destination::from(&json!({"host": "lab-pc", "user": "me", "port": 2222})).unwrap();
        let (args, handed) = said(&lab.command("ssh", "-p").unwrap());
        assert!(args.contains(&"-oBatchMode=yes".to_string()) && handed.is_none(), "{args:?}");
        assert!(args.contains(&"-oNumberOfPasswordPrompts=1".to_string()) && args.contains(&"-oStrictHostKeyChecking=yes".to_string()));

        // With what was typed to that ssh's own question, the question may be asked, once, and only this
        // call's ssh is handed the answer.
        lab.typed = vec![("me@lab-pc's password:".into(), "hunter2".into())];
        let (args, handed) = said(&lab.command("ssh", "-p").unwrap());
        assert!(args.contains(&"-oBatchMode=no".to_string()) && !args.contains(&"-oBatchMode=yes".to_string()), "{args:?}");
        assert!(args.contains(&"-oNumberOfPasswordPrompts=1".to_string()));
        assert!(!args.iter().any(|arg| arg.contains("hunter2")), "never on the command line");
        let handed = handed.expect("the answers go with the call");
        assert_eq!(crate::sshtyped::answer_to(&handed, "me@lab-pc's password: ").as_deref(), Some("hunter2"));
        assert_eq!(crate::sshtyped::answer_to(&handed, "root@lab-pc's password: "), None);
        assert!(lab.hands_typed());
        // A file sent from the chat goes by the same sftp, with the same answers.
        let (args, handed) = said(&lab.sftp().unwrap());
        assert!(args.contains(&"-oBatchMode=no".to_string()), "{args:?}");
        assert!(args.windows(2).any(|pair| pair == ["-P", "2222"]) && args.last().map(String::as_str) == Some("me@lab-pc"), "{args:?}");
        assert!(handed.is_some_and(|handed| crate::sshtyped::answer_to(&handed, "me@lab-pc's password: ").as_deref() == Some("hunter2")));
        let (args, _) = said(&lab.sftp_over(true).unwrap());
        assert!(args.windows(2).any(|pair| pair == ["-C", "me@lab-pc"]), "{args:?}");
        let lab = lab.with_typed(Vec::new());
        assert!(!lab.hands_typed());
        assert!(said(&lab.sftp().unwrap()).0.contains(&"-oBatchMode=yes".to_string()));

        assert!(refused(&last_said("me@lab-pc: Permission denied (publickey,password).")));
        // sftp says why on the line before its last one.
        assert!(refused(&last_said("me@lab-pc: Permission denied (publickey,password).\r\nConnection closed\r\n")));
        // A question nobody had typed an answer to is a door that stayed shut, with nothing tried at it.
        assert!(refused(&last_said(&format!("{}\nConnection closed", crate::sshupload::NOBODY_ANSWERED))));
        assert!(!refused(&last_said("ssh: connect to host lab-pc port 22: Connection timed out")));
        assert!(!refused(&last_said("remote open(\"/root/notes\"): Permission denied\nConnection closed")), "a file that may not be read is not a sign-in refused");
    }

    #[test]
    #[ignore = "needs an ssh server that takes a password and a built app to answer for this one: set SPALE_REAL_SSH_TYPED and SPALE_TEST_ASKPASS_HELPER"]
    fn a_real_ssh_server_lets_the_visit_in_with_what_was_typed_and_with_nothing_else() {
        // SPALE_REAL_SSH_TYPED is {"host","user","configFile","question","password","model","profile","profileModel"}:
        // the question as that server's ssh words it, and what its Codex has saved, alone and on that profile.
        let real: Value = serde_json::from_str(&std::env::var("SPALE_REAL_SSH_TYPED").expect("set SPALE_REAL_SSH_TYPED")).unwrap();
        let text = |key: &str| real[key].as_str().unwrap_or_else(|| panic!("{key} is missing")).to_string();
        let computer = json!({"host": text("host"), "user": text("user"), "configFile": text("configFile")});
        let question = crate::sshtyped::question(&text("question")).expect("one of ssh's own questions");
        let typed = vec![(question.clone(), text("password"))];

        let read = cli_defaults_as_typed(&computer, "codex", "", typed.clone()).unwrap();
        assert_eq!(read["model"], real["model"], "{read}");
        let on_profile = cli_defaults_as_typed(&computer, "codex", &text("profile"), typed).unwrap();
        assert_eq!(on_profile["model"], real["profileModel"], "{on_profile}");

        // The same answer kept under another question is given to nobody, a wrong one is refused, and with
        // nothing typed nothing is asked at all.
        let elsewhere = vec![("someone@elsewhere's password:".to_string(), text("password"))];
        assert!(refused(&cli_defaults_as_typed(&computer, "codex", "", elsewhere).unwrap_err()));
        let wrong = vec![(question, "not the password".to_string())];
        assert!(refused(&cli_defaults_as_typed(&computer, "codex", "", wrong).unwrap_err()));
        assert!(refused(&cli_defaults(&computer, "codex", "").unwrap_err()));
    }

    #[test]
    fn listings_and_destinations_are_read_carefully() {
        let file = parse_listing_line("-rw-r--r--    1 alex  alex      1234 Nov 15 10:00 my notes.txt").unwrap();
        assert_eq!(file["name"], "my notes.txt");
        assert_eq!(file["dir"], false);
        assert_eq!(file["size"], 1234);
        let dir = parse_listing_line("drwxr-xr-x    1 alex  alex         0 Nov 15  2026 projects").unwrap();
        assert_eq!(dir["dir"], true);
        assert!(parse_listing_line("drwxr-xr-x    1 alex  alex         0 Nov 15 10:00 .").is_none());
        assert!(parse_listing_line("sftp> ls -la").is_none());
        assert!(Destination::from(&json!({"host": "box", "user": "me"})).is_ok());
        assert!(Destination::from(&json!({"host": "bad host", "user": "me"})).is_err());
        assert!(Destination::from(&json!({"host": "box\"x"})).is_err());
        assert!(quoted("C:\\Users\\me\\a b.txt").unwrap() == "\"C:/Users/me/a b.txt\"");
        assert!(quoted("a\"b").is_err());
    }

    #[test]
    fn paths_and_names_there_are_taken_apart_carefully() {
        assert_eq!(joined("/C:/Users/me/", "a b.txt"), "/C:/Users/me/a b.txt");
        assert_eq!(joined("C:\\Users\\me", "x"), "C:/Users/me/x");
        assert_eq!(parted("/home/me/notes.txt"), Some(("/home/me".into(), "notes.txt".into())));
        assert_eq!(parted("/C:/Users"), Some(("/C:/".into(), "Users".into())), "a drive's own folder keeps its slash");
        assert_eq!(parted("/etc"), Some(("/".into(), "etc".into())));
        assert_eq!(parted("/"), None);
        for good in ["notes.txt", "my folder", "a [1] (2).md", ".env"] { assert!(name_ok(good), "{good}"); }
        for bad in ["", " ", ".", "..", "a/b", "a\\b", "a\"b", "C:", "what?", "a*b", "line\nbreak"] { assert!(!name_ok(bad), "{bad:?}"); }
        assert_eq!(parse_listing_line("lrwxrwxrwx    1 me  me   11 Nov 15 10:00 current -> /srv/app-2").unwrap()["name"], "current");
        let out = "sftp> pwd\nRemote working directory: /home/me\nsftp> cd \"/srv/a\"\nsftp> pwd\nRemote working directory: /srv/a\nsftp> ls -la\n-rw-r--r--    1 me  me   4 Nov 15 10:00 one.txt\nsftp> cd \"/srv/missing\"\nsftp> pwd\nRemote working directory: /srv/a\nsftp> ls -la\n-rw-r--r--    1 me  me   4 Nov 15 10:00 one.txt\n";
        assert_eq!(names_in(out, "/srv/a").map(|e| e.len()), Some(1));
        assert!(names_in(out, "/srv/missing").is_none(), "a folder that could not be entered has no listing");
    }

    #[test]
    fn the_sign_in_folder_and_what_holds_it_are_never_deleted() {
        assert!(holds_home("/C:/Users/alex", "/C:/Users/alex"));
        assert!(holds_home("/c:/users/ALEX/", "/C:/Users/alex"), "letter case and a last slash change nothing");
        assert!(holds_home("/C:/Users", "/C:/Users/alex"));
        assert!(holds_home("/home", "/home/me"));
        assert!(!holds_home("/C:/Users/alex/Documents/old", "/C:/Users/alex"));
        assert!(!holds_home("/home/me2", "/home/me"), "a name that only starts the same is another folder");
        assert!(!holds_home("/srv/app", ""));
        let computer = json!({ "host": "box", "user": "me" });
        for top in ["/C:/Users", "/home", "/C:/"] {
            let said = remove(&computer, top, true).unwrap_err();
            assert!(said.contains("too close") || said.contains("cannot be deleted"), "{top}: {said}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn files_are_sent_brought_renamed_and_deleted_for_real() {
        if local_sftp_server().is_none() { eprintln!("no local sftp server here: not run"); return; }
        let base = std::env::temp_dir().join(format!("spale-sftp-test-{}", crate::core::new_uuid()));
        let (here, there, back) = (base.join("here"), base.join("there"), base.join("back"));
        for dir in [&here, &there, &back] { std::fs::create_dir_all(dir).unwrap(); }
        std::fs::create_dir_all(here.join("proj").join("inner")).unwrap();
        std::fs::write(here.join("notes [1].txt"), "one").unwrap();
        std::fs::write(here.join("proj").join("top.txt"), "top").unwrap();
        std::fs::write(here.join("proj").join("inner").join("deep.txt"), "two").unwrap();
        let computer = json!({ "host": "this", "user": "", "direct": true });
        let remote = |path: &Path| format!("/{}", path.to_string_lossy().replace('\\', "/"));
        let folder = remote(&there);

        let sent = upload(&computer, &json!([here.join("notes [1].txt").to_string_lossy(), here.join("proj").to_string_lossy()]), &folder).unwrap();
        assert_eq!(sent["sent"], 2);
        assert_eq!(std::fs::read_to_string(there.join("proj").join("inner").join("deep.txt")).unwrap(), "two");
        let listed = list(&computer, &folder).unwrap();
        let names: Vec<&str> = listed["entries"].as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["proj", "notes [1].txt"], "folders first");
        assert!(upload(&computer, &json!([here.join("gone.txt").to_string_lossy()]), &folder).unwrap_err().contains("not on this computer"));

        make_folder(&computer, &folder, "new folder").unwrap();
        assert!(there.join("new folder").is_dir());
        rename(&computer, &format!("{folder}/notes [1].txt"), "renamed (2).txt").unwrap();
        assert!(there.join("renamed (2).txt").is_file() && !there.join("notes [1].txt").exists());
        assert!(rename(&computer, &format!("{folder}/renamed (2).txt"), "proj").unwrap_err().contains("already"));
        assert!(there.join("renamed (2).txt").is_file() && there.join("proj").join("top.txt").is_file());
        assert!(rename(&computer, &format!("{folder}/renamed (2).txt"), "a/b").is_err());

        let first = download(&computer, &format!("{folder}/renamed (2).txt"), false, &back.to_string_lossy()).unwrap();
        assert_eq!(std::fs::read_to_string(first["localPath"].as_str().unwrap()).unwrap(), "one");
        let second = download(&computer, &format!("{folder}/renamed (2).txt"), false, &back.to_string_lossy()).unwrap();
        assert!(second["localPath"].as_str().unwrap().ends_with("renamed (2) (2).txt"), "{second}");
        download(&computer, &format!("{folder}/proj"), true, &back.to_string_lossy()).unwrap();
        assert_eq!(std::fs::read_to_string(back.join("proj").join("inner").join("deep.txt")).unwrap(), "two");

        let passed = send_between(&computer, &format!("{folder}/proj"), true, &computer, &format!("{folder}/new folder")).unwrap();
        assert_eq!(passed["sent"], 1);
        assert_eq!(std::fs::read_to_string(there.join("new folder").join("proj").join("top.txt")).unwrap(), "top");

        remove(&computer, &format!("{folder}/renamed (2).txt"), false).unwrap();
        assert!(!there.join("renamed (2).txt").exists());
        let gone = remove(&computer, &format!("{folder}/proj"), true).unwrap();
        assert_eq!(gone["removed"], 4, "proj, inner, top.txt and deep.txt");
        assert!(!there.join("proj").exists());
        assert!(there.join("new folder").join("proj").join("inner").join("deep.txt").is_file(), "its copy next door is untouched");
        assert!(here.join("proj").join("inner").join("deep.txt").is_file(), "and so is what was sent from");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn nothing_but_a_copy_made_here_is_sent_back() {
        let err = send_back(&json!({"host": "box", "user": "me"}), "C:/Windows/win.ini", "x").unwrap_err();
        assert!(err.contains("Only a file opened"), "{err}");
    }
}

//! Which account to sign in as on another computer. The computer itself says it only when SpaleStudio is open
//! there and was let through its firewall (`tailnet_card`), so this computer also keeps the accounts an ssh in a
//! terminal here got in with, and can find out whether an account is let in before a terminal is opened on it.
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::{BufRead, BufReader};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const MOST: usize = 64;
/// An ssh still connected after this long was let in: a server hangs up on one that was not within two minutes.
const STAYS: Duration = Duration::from_secs(180);
const REACH: Duration = Duration::from_secs(6);
const KNOCK: Duration = Duration::from_secs(14);
const WATCHERS: usize = 24;

/// An account that got in, at an address of this person's own networks, with the host key that answered there:
/// the same key at another address is the same computer on another network.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub(crate) struct Account { pub address: String, pub port: u16, pub user: String, #[serde(default)] pub key: String }

fn file() -> PathBuf { crate::core::user_data_path().join("ssh-accounts.json") }

fn read_from(file: &Path) -> Vec<Account> {
    let Ok(text) = std::fs::read_to_string(file) else { return Vec::new() };
    let mut kept: Vec<Account> = serde_json::from_str::<Value>(&text).ok()
        .and_then(|value| serde_json::from_value(value["accounts"].clone()).ok()).unwrap_or_default();
    kept.retain(|one| crate::tailnet_card::user_ok(&one.user) && !one.address.is_empty());
    kept.truncate(MOST);
    kept
}

pub(crate) fn known() -> Vec<Account> { read_from(&file()) }

fn with(mut kept: Vec<Account>, new: Account) -> Vec<Account> {
    kept.retain(|one| !(one.address == new.address && one.port == new.port));
    kept.insert(0, new);
    kept.truncate(MOST);
    kept
}

fn remember_in(file: &Path, new: Account) {
    static WRITING: Mutex<()> = Mutex::new(());
    let _one = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let kept = read_from(file);
    if kept.first() == Some(&new) { return; }
    let text = json!({ "v": 1, "accounts": with(kept, new) }).to_string();
    let part = file.with_extension("part");
    if let Some(folder) = file.parent() { let _ = std::fs::create_dir_all(folder); }
    if std::fs::write(&part, text).and_then(|()| std::fs::rename(&part, file)).is_err() { let _ = std::fs::remove_file(&part); }
}

/// The account kept for a computer: by its host key when both are known, so an address that went to another
/// computer names nobody; by its address otherwise.
pub(crate) fn user_of(known: &[Account], address: &str, port: u16, key: &str) -> Option<String> {
    let here = |one: &&Account| one.address == address && one.port == port && (one.key.is_empty() || key.is_empty() || one.key == key);
    known.iter().find(here).or_else(|| known.iter().find(|one| !key.is_empty() && one.key == key)).map(|one| one.user.clone())
}

/// Names the account of each computer found that did not say it itself.
pub(crate) fn fill(found: &mut [Value], known: &[Account]) {
    for row in found.iter_mut().filter(|row| row["ssh"] == true && !row["user"].is_string()) {
        let user = user_of(known, row["address"].as_str().unwrap_or(""), 22, row["key"].as_str().unwrap_or(""));
        if let Some(user) = user { row["user"] = json!(user); }
    }
}

fn own_network(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_private() || (o[0] == 100 && (64..128).contains(&o[1]))
}

/// What an ssh of a terminal says of an account, once it is connected: nothing when it named no account, went
/// through another computer, or went outside this person's own networks.
fn named_by(remote: &crate::terminal_runtime::Remote) -> Option<(Account, u32, u64)> {
    if remote.jump.is_some() || remote.config.is_some() { return None; }
    let user = remote.user.as_deref().filter(|user| crate::tailnet_card::user_ok(user) && *user != "git")?;
    let address: Ipv4Addr = remote.address.as_deref()?.parse().ok()?;
    if !own_network(address) { return None; }
    let (pid, started) = remote.process_id.split_once(':')?;
    Some((Account { address: address.to_string(), port: remote.port.unwrap_or(22), user: user.into(), key: String::new() }, pid.parse().ok()?, started.parse().ok()?))
}

/// Looks at the ssh programs running in the terminals here, the agents' own included. One that ends well, or
/// stays connected, got in: its account is kept. Nothing is asked of the other computer for it but its host key.
pub(crate) fn watch(rows: &[crate::terminal_runtime::Process]) {
    static SEEN: Mutex<Option<HashSet<String>>> = Mutex::new(None);
    static WATCHING: AtomicUsize = AtomicUsize::new(0);
    for remote in rows.iter().filter_map(|row| row.remote.as_ref()) {
        let Some((account, pid, started)) = named_by(remote) else { continue };
        {
            let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
            let seen = seen.get_or_insert_with(HashSet::new);
            if seen.contains(&remote.process_id) || WATCHING.load(Ordering::SeqCst) >= WATCHERS { continue; }
            if seen.len() >= 1024 { seen.clear(); }
            seen.insert(remote.process_id.clone());
        }
        WATCHING.fetch_add(1, Ordering::SeqCst);
        let started = std::thread::Builder::new().name("ssh-account".into()).spawn(move || {
            if crate::terminal_runtime::ssh_got_in(pid, started, STAYS) { learned(account); }
            WATCHING.fetch_sub(1, Ordering::SeqCst);
        });
        if started.is_err() { WATCHING.fetch_sub(1, Ordering::SeqCst); }
    }
}

fn learned(account: Account) {
    let held = known().into_iter().find(|one| one.address == account.address && one.port == account.port);
    if held.is_some_and(|one| one.user == account.user && !one.key.is_empty()) { return; }
    let Ok(ip) = account.address.parse::<Ipv4Addr>() else { return };
    let key = crate::sshhostkey::host_key(SocketAddr::from((ip, account.port)), REACH).map(|key| hex(&key)).unwrap_or_default();
    remember_in(&file(), Account { key, ..account });
}

pub(crate) fn hex(key: &[u8]) -> String { key.iter().map(|byte| format!("{byte:02x}")).collect() }

/// What ssh itself would use for a computer, the person's own ssh config included.
#[derive(Debug, Default, PartialEq)]
struct Effective { user: String, host: String, port: u16, through: bool }

fn read_effective(text: &str) -> Effective {
    let of = |name: &str| text.lines().find_map(|line| line.trim_end().strip_prefix(name)?.strip_prefix(' ')).unwrap_or("").trim().to_string();
    let set = |name: &str| { let value = of(name); !value.is_empty() && value != "none" };
    Effective { user: of("user"), host: of("hostname"), port: of("port").parse().unwrap_or(22), through: set("proxyjump") || set("proxycommand") }
}

fn effective(host: &str, port: Option<u16>) -> Option<Effective> {
    let mut ssh = crate::sshkey::openssh("ssh");
    ssh.arg("-G");
    if let Some(port) = port { ssh.arg("-p").arg(port.to_string()); }
    let out = ssh.arg(host).stdin(Stdio::null()).output().ok().filter(|out| out.status.success())?;
    Some(read_effective(&String::from_utf8_lossy(&out.stdout))).filter(|one| !one.host.is_empty())
}

fn plain_name(host: &str) -> bool { !host.is_empty() && !host.contains(['.', ':']) && !host.eq_ignore_ascii_case("localhost") }

/// The address of the one computer that is on and has this name on a network whose names only its client knows
/// (StarVPN, Oray): ssh itself cannot find it by that name.
fn named_on(cards: &[crate::sshhost::Card], name: &str) -> Option<Ipv4Addr> {
    let mut on = cards.iter().filter_map(|card| card.net.as_ref()?.list.as_ref()).flat_map(|list| list.devices.iter())
        .filter(|device| device.online && device.name.eq_ignore_ascii_case(name)).map(|device| device.address);
    let first = on.next()?;
    on.next().is_none().then_some(first)
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Door { In, Refused, Unknown }

/// What a line of ssh says of the door. A refusal counts only where a key is the one way in: a server that also
/// takes a password has not turned the account away, it was not asked with one.
fn door_in(line: &str) -> Option<Door> {
    if line.starts_with("Authenticated to ") { return Some(Door::In); }
    let ways = line.split_once(": Permission denied (")?.1;
    Some(if ways.contains("password") || ways.contains("keyboard-interactive") { Door::Unknown } else { Door::Refused })
}

/// Signs in with the key and hangs up: no shell is opened and no command is run there, and no password is sent.
fn knock(target: &str, port: u16, key_file: &str, known_hosts: Option<&Path>) -> (Door, String) {
    let mut ssh = crate::sshkey::openssh("ssh");
    ssh.args(["-N", "-n", "-T", "-oBatchMode=yes", "-oPreferredAuthentications=publickey", "-oStrictHostKeyChecking=yes", "-oLogLevel=VERBOSE",
        "-oConnectTimeout=8", "-oClearAllForwardings=yes", "-oForwardAgent=no", "-oControlMaster=no", "-oControlPath=none", "-oPermitLocalCommand=no"]);
    if let Some(file) = known_hosts { ssh.arg(format!("-oUserKnownHostsFile=\"{}\"", file.to_string_lossy().replace('\\', "/"))); }
    if !key_file.is_empty() && Path::new(key_file).is_file() { ssh.arg("-i").arg(key_file); }
    ssh.arg("-p").arg(port.to_string()).arg(target).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    let Ok(mut child) = ssh.spawn() else { return (Door::Unknown, String::new()) };
    let (tell, told) = std::sync::mpsc::channel();
    if let Some(err) = child.stderr.take() {
        std::thread::spawn(move || for line in BufReader::new(err).split(b'\n').map_while(Result::ok).take(400) {
            if tell.send(String::from_utf8_lossy(&line).trim_end().to_string()).is_err() { break; }
        });
    }
    let (until, mut door, mut said) = (Instant::now() + KNOCK, Door::Unknown, String::new());
    while let Ok(line) = told.recv_timeout(until.saturating_duration_since(Instant::now())) {
        if let Some(seen) = door_in(&line) { door = seen; break; }
        said.push_str(&line);
        said.push('\n');
    }
    let _ = child.kill();
    let _ = child.wait();
    (door, said)
}

/// `knock` at a computer whose host key may not be known here yet. The key that answered is then trusted for this
/// one try only, in a file of its own: the person is still asked about it by ssh in their terminal. A key that
/// changed since this computer knew it is never tried.
fn knocked(target: &str, name: &str, port: u16, key_file: &str, key: &[u8]) -> Door {
    use base64::Engine;
    let (door, said) = knock(target, port, key_file, None);
    if door != Door::Unknown || !said.contains("Host key verification failed") || said.contains("HAS CHANGED") { return door; }
    let kind = key.get(..4).map(|size| u32::from_be_bytes([size[0], size[1], size[2], size[3]]) as usize)
        .and_then(|size| key.get(4..4usize.checked_add(size)?)).and_then(|kind| std::str::from_utf8(kind).ok());
    let Some(kind) = kind.filter(|kind| !kind.is_empty() && kind.bytes().all(|b| b.is_ascii_alphanumeric() || b"-.@".contains(&b))) else { return door };
    let once = std::env::temp_dir().join(format!("spale-host-key-{}", crate::core::new_uuid()));
    let line = format!("{} {kind} {}\n", crate::sshremote::known_hosts_name(name, Some(port)), base64::engine::general_purpose::STANDARD.encode(key));
    let door = if std::fs::write(&once, line).is_ok() { knock(target, port, key_file, Some(&once)).0 } else { door };
    let _ = std::fs::remove_file(&once);
    door
}

/// Whether ssh has a key here it can use without asking: with none, a refusal says nothing of the account.
fn key_ready(key_file: &str) -> bool {
    let key = crate::sshkey::passphrase_needed(key_file);
    key.is_object() && (key["protected"] != true || key["unlocked"] == true)
}

/// Finds out how to sign in to a computer that is being added or opened. `user` is the account to use, empty when
/// nobody knows it; `host` is where it is, an address when a name StarVPN or Oray knows was given; `state` is `in`,
/// `refused` (the account `tried` was turned away with this computer's key) or `unknown`.
pub fn check(computer: &Value) -> Result<Value, String> {
    let there = crate::sshremote::Destination::from(computer)?;
    let ssh = effective(&there.host, there.port).unwrap_or_default();
    let unnamed = plain_name(&there.host) && !ssh.through && (ssh.host.is_empty() || ssh.host.eq_ignore_ascii_case(&there.host));
    let Some(address) = unnamed.then(|| named_on(&crate::sshhost::cards(), &there.host)).flatten() else { return Ok(check_at(&there, &there.host, &ssh)) };
    let address = address.to_string();
    let first = check_at(&there, &address, &effective(&address, there.port).unwrap_or_default());
    if first["state"] != "refused" { return Ok(first); }
    // Its ssh server may let this computer in only where the name leads by itself, over Tailscale for one.
    let by_name = check_at(&there, &there.host, &ssh);
    Ok(if by_name["state"] == "in" { by_name } else { first })
}

fn check_at(there: &crate::sshremote::Destination, host: &str, ssh: &Effective) -> Value {
    let answer = |user: &str, state: &str, tried: &str| json!({ "host": host, "user": user, "state": state, "tried": tried });
    let at = if ssh.through || ssh.host.is_empty() { None } else {
        (ssh.host.as_str(), ssh.port).to_socket_addrs().ok().and_then(|mut all| all.find(SocketAddr::is_ipv4))
    };
    let Some(SocketAddr::V4(at)) = at else { return answer(&there.user, "unknown", "") };
    let (known, address) = (known(), at.ip().to_string());
    let answered = crate::sshhostkey::host_key(SocketAddr::V4(at), REACH);
    let key = answered.as_deref().map(hex).unwrap_or_default();
    let user = if there.user.is_empty() { user_of(&known, &address, at.port(), &key).unwrap_or_default() } else { there.user.clone() };
    let tried = if user.is_empty() { ssh.user.clone() } else { user.clone() };
    let Some(answered) = answered.filter(|_| !tried.is_empty() && key_ready(&there.key_file)) else { return answer(&user, "unknown", &tried) };
    match knocked(&format!("{tried}@{host}"), &ssh.host, at.port(), &there.key_file, &answered) {
        Door::In => { keep(&at, &tried, key); answer(&tried, "in", &tried) }
        Door::Refused => answer(&user, "refused", &tried),
        Door::Unknown => answer(&user, "unknown", &tried),
    }
}

fn keep(at: &SocketAddrV4, user: &str, key: String) {
    if own_network(*at.ip()) && crate::tailnet_card::user_ok(user) {
        remember_in(&file(), Account { address: at.ip().to_string(), port: at.port(), user: user.into(), key });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::terminal_runtime::Remote;

    fn account(address: &str, user: &str, key: &str) -> Account { Account { address: address.into(), port: 22, user: user.into(), key: key.into() } }

    #[test]
    fn an_account_is_kept_per_address_and_the_last_one_that_got_in_counts() {
        let file = std::env::temp_dir().join(format!("spale-ssh-accounts-{}.json", crate::core::new_uuid()));
        assert!(read_from(&file).is_empty());
        remember_in(&file, account("192.168.50.3", "old", "aa"));
        remember_in(&file, account("100.64.10.30", "alex", "bb"));
        remember_in(&file, account("192.168.50.3", "kim", "aa"));
        assert_eq!(read_from(&file), vec![account("192.168.50.3", "kim", "aa"), account("100.64.10.30", "alex", "bb")]);
        for n in 0..80 { remember_in(&file, account(&format!("10.0.0.{n}"), "kim", "")); }
        assert_eq!(read_from(&file).len(), MOST);
        std::fs::write(&file, r#"{"accounts":[{"address":"10.0.0.1","port":22,"user":"-oProxyCommand=x"},{"address":"10.0.0.2","port":22,"user":"kim"}]}"#).unwrap();
        assert_eq!(read_from(&file), vec![account("10.0.0.2", "kim", "")], "a name ssh could read as an option is not taken");
        std::fs::write(&file, "not json").unwrap();
        assert!(read_from(&file).is_empty());
        std::fs::remove_file(&file).unwrap();
    }

    #[test]
    fn a_host_key_finds_the_account_on_another_network_and_an_address_alone_does_not_outlive_its_computer() {
        let known = [account("100.64.10.30", "alex", "c4e4"), account("192.168.1.40", "kim", "")];
        assert_eq!(user_of(&known, "192.168.50.3", 22, "c4e4").as_deref(), Some("alex"), "the same computer over StarVPN");
        assert_eq!(user_of(&known, "100.64.10.30", 22, "").as_deref(), Some("alex"));
        assert_eq!(user_of(&known, "100.64.10.30", 22, "07e2"), None, "another computer has that address now");
        assert_eq!(user_of(&known, "100.64.10.30", 2222, ""), None, "another ssh server there");
        assert_eq!(user_of(&known, "192.168.1.40", 22, "07e2").as_deref(), Some("kim"));
        assert_eq!(user_of(&known, "192.168.50.9", 22, ""), None);
    }

    #[test]
    fn a_computer_that_did_not_name_its_account_gets_the_one_kept_here() {
        let row = |address: &str, ssh: bool, user: Option<&str>, key: Option<&str>| json!({ "address": address, "ssh": ssh, "user": user, "key": key });
        let mut found = vec![row("192.168.50.3", true, None, Some("c4e4")), row("100.64.10.30", true, Some("said"), Some("c4e4")),
            row("192.168.50.4", true, None, None), row("192.168.50.5", false, None, Some("c4e4"))];
        fill(&mut found, &[account("100.64.10.30", "alex", "c4e4")]);
        assert_eq!(found.iter().map(|row| row["user"].as_str()).collect::<Vec<_>>(), vec![Some("alex"), Some("said"), None, None]);
    }

    #[test]
    fn only_an_ssh_straight_to_a_computer_of_ones_own_networks_names_an_account() {
        let remote = |user: &str, address: &str| Remote { kind: "ssh", process_id: "41:900".into(), host: Some("desk".into()), user: Some(user.into()),
            address: Some(address.into()), ..Default::default() };
        assert_eq!(named_by(&remote("alex", "192.168.50.3")), Some((account("192.168.50.3", "alex", ""), 41, 900)));
        assert!(named_by(&remote("alex", "100.64.10.30")).is_some());
        assert_eq!(named_by(&Remote { port: Some(2222), ..remote("alex", "10.0.0.4") }).unwrap().0.port, 2222);
        for (user, address) in [("alex", "140.82.121.4"), ("git", "192.168.50.3"), ("a b", "192.168.50.3"), ("alex", "198.18.0.9"), ("alex", "fe80::1")] {
            assert!(named_by(&remote(user, address)).is_none(), "{user}@{address}");
        }
        assert!(named_by(&Remote { user: None, ..remote("alex", "192.168.50.3") }).is_none());
        assert!(named_by(&Remote { address: None, ..remote("alex", "192.168.50.3") }).is_none(), "not connected yet");
        assert!(named_by(&Remote { jump: Some("hop".into()), ..remote("alex", "192.168.50.3") }).is_none());
        assert!(named_by(&Remote { config: Some("other".into()), ..remote("alex", "192.168.50.3") }).is_none());
    }

    #[test]
    fn sshs_own_words_say_whether_the_account_was_let_in() {
        assert_eq!(door_in(r#"Authenticated to 192.168.50.3 ([192.168.50.3]:22) using "publickey"."#), Some(Door::In));
        assert_eq!(door_in("alex@192.168.50.3: Permission denied (publickey)."), Some(Door::Refused));
        assert_eq!(door_in("alex@192.168.50.3: Permission denied (publickey,password,keyboard-interactive)."), Some(Door::Unknown));
        assert_eq!(door_in("Host key verification failed."), None);
        assert_eq!(door_in("** WARNING: connection is not using a post-quantum key exchange algorithm."), None);
    }

    #[test]
    fn what_ssh_would_use_is_read_from_its_own_answer() {
        let said = "host desk\r\nuser alex\r\nhostname 192.168.50.3\r\nport 2222\r\nuserknownhostsfile ~/.ssh/known_hosts\r\n";
        assert_eq!(read_effective(said), Effective { user: "alex".into(), host: "192.168.50.3".into(), port: 2222, through: false });
        assert!(read_effective("user a\nhostname b\nport 22\nproxyjump hop\n").through);
        assert!(!read_effective("user a\nhostname b\nport 22\nproxycommand none\n").through);
    }

    #[test]
    fn a_name_is_found_where_only_the_networks_own_client_knows_it() {
        use crate::sshhost::{Card, CardDevice, CardList, CardNet, STARVPN};
        let device = |name: &str, last: u8, online: bool| CardDevice { name: name.into(), address: Ipv4Addr::new(192, 168, 50, last), os: "windows".into(), online };
        let cards = [Card { kind: &STARVPN, installed: true, net: Some(CardNet { alias: "StarVPN".into(), address: Ipv4Addr::new(192, 168, 50, 4), prefix: 24, near: Vec::new(),
            list: Some(CardList { me: "here".into(), devices: vec![device("Desk", 3, true), device("pad", 5, false), device("twin", 6, true), device("twin", 7, true), device("Lab", 8, false), device("Lab", 9, true)] }) }) }];
        assert_eq!(named_on(&cards, "desk"), Some(Ipv4Addr::new(192, 168, 50, 3)));
        assert_eq!(named_on(&cards, "lab"), Some(Ipv4Addr::new(192, 168, 50, 9)), "the one that is on");
        assert_eq!(named_on(&cards, "pad"), None, "off");
        assert_eq!(named_on(&cards, "twin"), None, "two of them: nothing is guessed");
        assert!(plain_name("desk") && !plain_name("192.168.50.3") && !plain_name("desk.example") && !plain_name("fe80::1") && !plain_name("localhost"));
    }

    #[test]
    fn a_computer_that_does_not_answer_is_left_as_it_was_typed() {
        let nobody = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let told = check(&json!({ "host": "127.0.0.1", "user": "alex", "port": nobody })).unwrap();
        assert_eq!((told["state"].as_str(), told["user"].as_str(), told["host"].as_str()), (Some("unknown"), Some("alex"), Some("127.0.0.1")));
        assert!(check(&json!({ "host": "-oProxyCommand=x" })).is_err());
    }

    #[test]
    #[ignore]
    fn live_check() {
        for target in std::env::var("SPALE_SSH_CHECK").unwrap_or_default().split(',').filter(|t| !t.is_empty()) {
            let (user, host) = target.split_once('@').unwrap_or(("", target));
            let started = Instant::now();
            println!("LIVE {target} {} ms {}", started.elapsed().as_millis(), check(&json!({ "host": host, "user": user })).map(|v| v.to_string()).unwrap_or_else(|e| e));
            println!("     took {} ms", started.elapsed().as_millis());
        }
    }
}

use serde_json::{json, Value};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;

const PROBE: Duration = Duration::from_millis(500);
const PROBE_TAILNET: Duration = Duration::from_millis(2500);
const PARALLEL: usize = 64;
const WIDEST_PREFIX: u8 = 24;
const WIDEST_CARD_PREFIX: u8 = 22;
const PROBE_CARD: Duration = Duration::from_millis(1200);
const PARALLEL_CARD: usize = 256;

const NOT_LOCAL: &[&str] = &[
    "oray", "pgy", "starvpn", "stars", "星空", "tailscale", "wireguard", "wintun", "openvpn", "vpn", "tap-", "tap ", "tun", "hyper-v", "vethernet",
    "virtualbox", "vmware", "npcap", "loopback", "clash", "mihomo", "sing-box", "v2ray", "zerotier", "hamachi",
    "radmin", "nordlynx", "proton", "mullvad", "expressvpn", "bluetooth", "docker", "wsl",
];

#[derive(Clone, Debug, PartialEq)]
struct Network { name: String, address: Ipv4Addr, prefix: u8 }

fn not_local(alias: &str, description: &str) -> bool {
    let text = format!("{alias} {description}").to_ascii_lowercase();
    NOT_LOCAL.iter().any(|word| text.contains(word))
}

fn hosts(net: &Network) -> Vec<Ipv4Addr> { hosts_within(net, WIDEST_PREFIX) }

fn hosts_within(net: &Network, widest: u8) -> Vec<Ipv4Addr> {
    let prefix = net.prefix.max(widest).min(30);
    let mask = u32::MAX << (32 - prefix);
    let base = u32::from(net.address) & mask;
    let last = base | !mask;
    (base + 1..last).map(Ipv4Addr::from).filter(|ip| *ip != net.address).collect()
}

fn local_address(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_private() && !ip.is_link_local() && !(o[0] == 100 && (64..128).contains(&o[1]))
}

#[cfg(windows)]
fn powershell(script: &str) -> Option<String> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
        .creation_flags(0x0800_0000)
        .output().ok()?;
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(windows)]
fn private_networks() -> Vec<Network> {
    const SCRIPT: &str = r#"$ErrorActionPreference='SilentlyContinue'
$out = foreach ($p in Get-NetConnectionProfile) {
  if (@('Private','DomainAuthenticated') -notcontains [string]$p.NetworkCategory) { continue }
  $a = Get-NetAdapter -InterfaceIndex $p.InterfaceIndex
  foreach ($ip in Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $p.InterfaceIndex) {
    [pscustomobject]@{ name=[string]$p.Name; alias=[string]$p.InterfaceAlias; description=[string]$a.InterfaceDescription; address=[string]$ip.IPAddress; prefix=[int]$ip.PrefixLength }
  }
}
ConvertTo-Json -Compress @($out)"#;
    let Some(text) = powershell(SCRIPT) else { return Vec::new() };
    let rows: Vec<Value> = match serde_json::from_str::<Value>(&text) {
        Ok(Value::Array(rows)) => rows,
        Ok(row @ Value::Object(_)) => vec![row],
        _ => return Vec::new(),
    };
    rows.iter().filter_map(|row| {
        let s = |k: &str| row[k].as_str().unwrap_or("").to_string();
        if not_local(&s("alias"), &s("description")) { return None; }
        let address: Ipv4Addr = s("address").parse().ok()?;
        if !local_address(address) { return None; }
        let prefix = u8::try_from(row["prefix"].as_u64()?).ok().filter(|p| (8..=30).contains(p))?;
        Some(Network { name: s("name"), address, prefix })
    }).collect()
}
#[cfg(not(windows))]
fn private_networks() -> Vec<Network> { Vec::new() }

fn ssh_open(addresses: &[Ipv4Addr], wait: Duration) -> Vec<Ipv4Addr> { ssh_open_by(addresses, wait, PARALLEL) }

fn ssh_open_by(addresses: &[Ipv4Addr], wait: Duration, parallel: usize) -> Vec<Ipv4Addr> {
    let mut open = Vec::new();
    for chunk in addresses.chunks(parallel) {
        let found: Vec<Ipv4Addr> = std::thread::scope(|scope| {
            let probes: Vec<_> = chunk.iter().map(|ip| {
                let ip = *ip;
                scope.spawn(move || TcpStream::connect_timeout(&SocketAddr::from((ip, 22)), wait).is_ok().then_some(ip))
            }).collect();
            probes.into_iter().filter_map(|p| p.join().ok().flatten()).collect()
        });
        open.extend(found);
    }
    open
}

#[cfg(windows)]
fn names(addresses: &[Ipv4Addr]) -> Vec<String> {
    if addresses.is_empty() { return Vec::new(); }
    let list = addresses.iter().map(|ip| format!("'{ip}'")).collect::<Vec<_>>().join(",");
    let script = format!(r#"$ErrorActionPreference='SilentlyContinue'
$jobs = foreach ($ip in @({list})) {{ [System.Net.Dns]::GetHostEntryAsync($ip) }}
$out = foreach ($t in $jobs) {{ if ($t.Wait(1500) -and $t.Result) {{ [string]$t.Result.HostName }} else {{ '' }} }}
ConvertTo-Json -Compress @($out)"#);
    let found: Vec<String> = powershell(&script).and_then(|text| match serde_json::from_str::<Value>(&text).ok()? {
        Value::Array(rows) => Some(rows.iter().map(|v| v.as_str().unwrap_or("").to_string()).collect()),
        Value::String(one) => Some(vec![one]),
        _ => None,
    }).unwrap_or_default();
    addresses.iter().enumerate().map(|(i, ip)| {
        let name = found.get(i).cloned().unwrap_or_default();
        let short = name.split('.').next().unwrap_or("").to_string();
        if short.is_empty() || short == ip.to_string() || name == ip.to_string() { String::new() } else { short }
    }).collect()
}
#[cfg(not(windows))]
fn names(addresses: &[Ipv4Addr]) -> Vec<String> { vec![String::new(); addresses.len()] }

fn card_addresses(net: &crate::sshhost::CardNet) -> Vec<Ipv4Addr> {
    let mut addresses = hosts_within(&Network { name: String::new(), address: net.address, prefix: net.prefix }, WIDEST_CARD_PREFIX);
    for ip in &net.near {
        if *ip != net.address && net.holds(*ip) && !addresses.contains(ip) { addresses.push(*ip); }
    }
    addresses
}

type Said = Option<(String, String, String)>;

fn said_at(addresses: &[Ipv4Addr]) -> Vec<Said> {
    std::thread::scope(|scope| {
        let asks: Vec<_> = addresses.iter().map(|ip| { let ip = *ip; scope.spawn(move || crate::tailnet_card::ask(ip)) }).collect();
        asks.into_iter().map(|ask| ask.join().ok().flatten()).collect()
    })
}

#[derive(Clone, Debug, Default, PartialEq)]
struct Asked { open: bool, key: Option<String>, said: Said }

use crate::sshaccount::hex;

fn ssh_at(addresses: &[Ipv4Addr], wait: Duration) -> Vec<Option<Option<String>>> {
    std::thread::scope(|scope| {
        let asks: Vec<_> = addresses.iter().map(|ip| {
            let at = SocketAddr::from((*ip, 22));
            scope.spawn(move || crate::sshhostkey::probe(at, wait).map(|key| key.as_deref().map(hex)))
        }).collect();
        asks.into_iter().map(|ask| ask.join().ok().flatten()).collect()
    })
}

fn asked(addresses: &[Ipv4Addr], wait: Duration) -> Vec<Asked> {
    let (ssh, said) = std::thread::scope(|scope| {
        let said = scope.spawn(|| said_at(addresses));
        (ssh_at(addresses, wait), said.join().unwrap_or_default())
    });
    (0..addresses.len()).map(|i| {
        let ssh = ssh.get(i).cloned().flatten();
        Asked { open: ssh.is_some(), key: ssh.flatten(), said: said.get(i).cloned().flatten() }
    }).collect()
}

fn listed_found(kind: &crate::sshhost::CardKind, on: &[&crate::sshhost::CardDevice], asked: &[Asked]) -> Vec<Value> {
    on.iter().enumerate().map(|(i, device)| {
        let asked = asked.get(i).cloned().unwrap_or_default();
        json!({
            "name": device.name, "address": device.address.to_string(), "dns": "", "os": device.os,
            "source": kind.id, "network": kind.name, "ssh": asked.open, "key": asked.key,
            "user": asked.said.as_ref().map(|s| s.0.clone()), "studio": asked.said.as_ref().map(|s| s.2.clone()),
        })
    }).collect()
}

fn carry_accounts(found: &mut [Value]) {
    let known: Vec<(String, Value, Value)> = found.iter().filter(|row| row["user"].is_string())
        .filter_map(|row| Some((row["key"].as_str()?.to_string(), row["user"].clone(), row["studio"].clone()))).collect();
    for row in found.iter_mut().filter(|row| !row["user"].is_string()) {
        let Some(mine) = row["key"].as_str().map(str::to_string) else { continue };
        if let Some((_, user, studio)) = known.iter().find(|(theirs, _, _)| *theirs == mine) {
            row["user"] = user.clone();
            row["studio"] = studio.clone();
        }
    }
}

fn keys_to_read(found: &[Value], kept: bool) -> Vec<Ipv4Addr> {
    let answering = || found.iter().filter(|row| row["ssh"] == true);
    if !(kept || answering().any(|row| row["user"].is_string())) || !answering().any(|row| !row["user"].is_string()) { return Vec::new(); }
    answering().filter(|row| !row["key"].is_string()).filter_map(|row| row["address"].as_str()?.parse().ok()).take(16).collect()
}

fn card_found(card: &crate::sshhost::Card) -> (Value, Vec<Value>) {
    let state = json!({ "installed": card.installed, "running": card.net.is_some() });
    let Some(net) = &card.net else { return (state, Vec::new()) };
    if let Some(list) = &net.list {
        let on: Vec<&crate::sshhost::CardDevice> = list.devices.iter().filter(|device| device.online).collect();
        let asked = asked(&on.iter().map(|device| device.address).collect::<Vec<_>>(), PROBE_TAILNET);
        return (state, listed_found(card.kind, &on, &asked));
    }
    let open = ssh_open_by(&card_addresses(net), PROBE_CARD, PARALLEL_CARD);
    let (named, said) = std::thread::scope(|scope| {
        let said = scope.spawn(|| said_at(&open));
        (names(&open), said.join().unwrap_or_default())
    });
    (state, scanned_found(card.kind, &open, &named, &said))
}

fn scanned_found(kind: &crate::sshhost::CardKind, open: &[Ipv4Addr], named: &[String], said: &[Said]) -> Vec<Value> {
    open.iter().enumerate().map(|(i, ip)| {
        let said = said.get(i).cloned().flatten();
        let name = named.get(i).filter(|name| !name.is_empty()).cloned().or_else(|| said.as_ref().map(|s| s.1.clone())).unwrap_or_default();
        json!({
            "name": name, "address": ip.to_string(), "dns": "", "os": "",
            "source": kind.id, "network": kind.name, "ssh": true,
            "user": said.as_ref().map(|s| s.0.clone()), "studio": said.as_ref().map(|s| s.2.clone()),
        })
    }).collect()
}

fn cards_found() -> Vec<(&'static str, Value, Vec<Value>)> {
    let cards = crate::sshhost::cards();
    std::thread::scope(|scope| {
        let asks: Vec<_> = cards.iter().map(|card| (card.kind.id, scope.spawn(move || card_found(card)))).collect();
        asks.into_iter().filter_map(|(id, ask)| ask.join().ok().map(|(state, found)| (id, state, found))).collect()
    })
}

pub fn discover() -> Value { find(private_networks()) }

/// The computers on the person's own private networks (Tailscale, StarVPN, Oray) right now. Nothing on the local
/// network is tried one address after another for this.
pub fn connected() -> Vec<Value> { find(Vec::new())["found"].as_array().cloned().unwrap_or_default() }

/// Whether an ssh server answers at a computer's address or name.
pub fn ssh_answers(host: &str) -> bool {
    use std::net::ToSocketAddrs;
    (host, 22).to_socket_addrs().is_ok_and(|mut to| to.any(|to| TcpStream::connect_timeout(&to, PROBE_TAILNET).is_ok()))
}

fn find(networks: Vec<Network>) -> Value {
    let on_cards = std::thread::spawn(cards_found);
    let tail = crate::sshhost::tailscale();
    let mut found: Vec<Value> = Vec::new();
    let peers: Vec<(Value, Ipv4Addr)> = tail["peers"].as_array().map(|peers| peers.iter().filter(|p| p["online"] == true)
        .filter_map(|p| {
            let ip = p["ips"].as_array()?.iter().filter_map(|v| v.as_str()?.parse::<Ipv4Addr>().ok()).next()?;
            Some((p.clone(), ip))
        }).collect()).unwrap_or_default();
    let addresses: Vec<Ipv4Addr> = peers.iter().map(|(_, ip)| *ip).collect();
    let answers = asked(&addresses, PROBE_TAILNET);
    for (i, (peer, ip)) in peers.iter().enumerate() {
        let asked = answers.get(i).cloned().unwrap_or_default();
        found.push(json!({
            "name": peer["name"], "address": ip.to_string(), "dns": peer["dns"], "os": peer["os"],
            "source": "tailscale", "network": "Tailscale", "ssh": asked.open, "key": asked.key,
            "user": asked.said.as_ref().map(|s| s.0.clone()), "studio": asked.said.as_ref().map(|s| s.2.clone()),
        }));
    }
    let mut local: Vec<Value> = Vec::new();
    for net in &networks {
        let open = ssh_open(&hosts(net), PROBE);
        let named = names(&open);
        for (i, ip) in open.iter().enumerate() {
            local.push(json!({
                "name": named.get(i).cloned().unwrap_or_default(), "address": ip.to_string(), "dns": "", "os": "",
                "source": "lan", "network": net.name, "ssh": true,
            }));
        }
    }
    let mut out = json!({
        "tailscale": { "installed": tail["installed"], "running": tail["running"] },
        "networks": networks.iter().map(|n| json!({ "name": n.name, "address": format!("{}/{}", n.address, n.prefix) })).collect::<Vec<_>>(),
    });
    for kind in crate::sshhost::CARDS { out[kind.id] = json!({ "installed": false, "running": false }); }
    let mut on_card: Vec<Value> = Vec::new();
    for (id, state, rows) in on_cards.join().unwrap_or_default() {
        out[id] = state;
        on_card.extend(rows);
    }
    for row in on_card.into_iter().chain(local) {
        if !found.iter().any(|f| f["address"] == row["address"]) { found.push(row); }
    }
    let kept = crate::sshaccount::known();
    let unread = keys_to_read(&found, !kept.is_empty());
    for (ip, key) in unread.iter().zip(ssh_at(&unread, PROBE_TAILNET)) {
        let Some(key) = key.flatten() else { continue };
        if let Some(row) = found.iter_mut().find(|row| row["address"] == ip.to_string()) { row["key"] = json!(key); }
    }
    carry_accounts(&mut found);
    crate::sshaccount::fill(&mut found, &kept);
    for row in &mut found {
        if let Some(row) = row.as_object_mut() { row.remove("key"); }
    }
    out["found"] = Value::Array(found);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vpns_and_virtual_switches_are_not_local_networks() {
        for (alias, description) in [("Tailscale", "Tailscale Tunnel"), ("OpenVPN Wintun", "Wintun Userspace Tunnel"),
            ("vEthernet (WSL)", "Hyper-V Virtual Ethernet Adapter"), ("Clash", "Meta Tunnel"), ("Ethernet 3", "TAP-Windows Adapter V9"),
            ("WireGuard", "WireGuard Tunnel")] {
            assert!(not_local(alias, description), "{alias} / {description}");
        }
        for (alias, description) in [("Wi-Fi", "Intel(R) Wi-Fi 6 AX201 160MHz"), ("Ethernet", "Realtek PCIe GbE Family Controller")] {
            assert!(!not_local(alias, description), "{alias} / {description}");
        }
    }

    #[test]
    fn a_card_networks_card_is_never_taken_for_a_local_network() {
        for (alias, description) in [("Ethernet 3", "OrayBoxVPN Virtual Ethernet Adapter"), ("oray_vnc", "")] {
            assert!(not_local(alias, description), "{alias} / {description}");
            assert!(crate::sshhost::ORAY.is(alias, description), "{alias} / {description}");
        }
        for (alias, description) in [("StarVPN Wintun", "StarVPN Wintun Tunnel"), ("stars0", "Wintun Userspace Tunnel"), ("星空组网", "")] {
            assert!(not_local(alias, description), "{alias} / {description}");
            assert!(crate::sshhost::STARVPN.is(alias, description), "{alias} / {description}");
        }
        for kind in crate::sshhost::CARDS {
            for word in kind.words { assert!(not_local(word, ""), "{word}"); }
        }
    }

    #[test]
    fn on_a_card_network_this_computers_slash_22_and_its_late_neighbours_are_asked() {
        let net = crate::sshhost::CardNet { alias: "Ethernet 3".into(), address: Ipv4Addr::new(172, 16, 1, 5), prefix: 16,
            near: vec![Ipv4Addr::new(172, 16, 9, 40), Ipv4Addr::new(172, 16, 2, 7), Ipv4Addr::new(192, 168, 1, 1), Ipv4Addr::new(172, 16, 1, 5)], list: None };
        let asked = card_addresses(&net);
        assert_eq!(asked.first(), Some(&Ipv4Addr::new(172, 16, 0, 1)));
        assert!(asked.contains(&Ipv4Addr::new(172, 16, 3, 254)) && !asked.contains(&Ipv4Addr::new(172, 16, 4, 1)));
        assert!(!asked.contains(&net.address) && !asked.contains(&Ipv4Addr::new(192, 168, 1, 1)));
        assert_eq!(asked.len(), 1022, "the /22 without this computer, and the one neighbour outside it");
        assert_eq!(asked.last(), Some(&Ipv4Addr::new(172, 16, 9, 40)));
        let small = crate::sshhost::CardNet { prefix: 24, near: Vec::new(), ..net };
        assert_eq!(card_addresses(&small).len(), 253);
    }

    #[test]
    fn a_card_network_that_is_off_is_not_asked_and_one_that_is_on_is_named() {
        let off = crate::sshhost::Card { kind: &crate::sshhost::STARVPN, installed: true, net: None };
        assert_eq!(card_found(&off), (json!({ "installed": true, "running": false }), Vec::new()));
        let alone = crate::sshhost::Card { kind: &crate::sshhost::STARVPN, installed: true,
            net: Some(crate::sshhost::CardNet { alias: "StarVPN".into(), address: Ipv4Addr::new(127, 99, 99, 1), prefix: 30, near: Vec::new(), list: None }) };
        assert_eq!(card_found(&alone).0, json!({ "installed": true, "running": true }));
    }

    #[test]
    fn a_network_whose_client_lists_its_devices_shows_the_ones_that_are_on_by_name() {
        use crate::sshhost::{Card, CardDevice, CardList, CardNet, STARVPN};
        let device = |name: &str, last: u8, os: &str, online: bool| CardDevice { name: name.into(), address: Ipv4Addr::new(127, 99, 98, last), os: os.into(), online };
        let (desk, phone, laptop) = (device("desk", 2, "windows", true), device("phone", 1, "android", false), device("laptop", 4, "linux", true));
        let said = vec![Some(("alex".to_string(), "DESK".to_string(), "1.8.55".to_string())), None];
        let answers = [Asked { open: true, key: Some("0a0b".into()), said: said[0].clone() }, Asked::default()];
        let rows = listed_found(&STARVPN, &[&desk, &laptop], &answers);
        assert_eq!(rows, vec![
            json!({ "name": "desk", "address": "127.99.98.2", "dns": "", "os": "windows", "source": "starvpn", "network": "StarVPN", "ssh": true, "key": "0a0b", "user": "alex", "studio": "1.8.55" }),
            json!({ "name": "laptop", "address": "127.99.98.4", "dns": "", "os": "linux", "source": "starvpn", "network": "StarVPN", "ssh": false, "key": null, "user": null, "studio": null }),
        ]);
        assert_eq!(hex(&[0, 10, 255]), "000aff");
        let scanned = scanned_found(&crate::sshhost::ORAY, &[Ipv4Addr::new(172, 16, 1, 9), Ipv4Addr::new(172, 16, 1, 10), Ipv4Addr::new(172, 16, 1, 11)],
            &["".to_string(), "nas".to_string()], &[said[0].clone(), said[0].clone(), None]);
        assert_eq!(scanned.iter().map(|row| (row["name"].as_str().unwrap(), row["user"].as_str())).collect::<Vec<_>>(),
            vec![("DESK", Some("alex")), ("nas", Some("alex")), ("", None)]);
        assert_eq!((scanned[0]["network"].as_str(), scanned[0]["ssh"].as_bool()), (Some("Oray"), Some(true)));
        let listed = Card { kind: &STARVPN, installed: true, net: Some(CardNet { alias: "StarVPN".into(), address: Ipv4Addr::new(127, 99, 98, 3), prefix: 24,
            near: Vec::new(), list: Some(CardList { me: "Example".into(), devices: vec![desk, phone] }) }) };
        let (state, found) = card_found(&listed);
        assert_eq!(state, json!({ "installed": true, "running": true }));
        assert_eq!(found.iter().map(|row| row["name"].as_str().unwrap_or("")).collect::<Vec<_>>(), vec!["desk"]);
        assert!(found[0]["ssh"].is_boolean(), "{found:?}");
        let empty = Card { kind: &STARVPN, installed: true, net: Some(CardNet { alias: "StarVPN".into(), address: Ipv4Addr::new(127, 99, 98, 3), prefix: 24,
            near: Vec::new(), list: Some(CardList::default()) }) };
        assert_eq!(card_found(&empty).1, Vec::<Value>::new());
    }

    #[test]
    fn a_computer_on_two_networks_keeps_the_account_it_named_on_one() {
        let row = |address: &str, network: &str, user: Option<&str>, ssh: bool, key: Option<&str>| json!({ "name": "pc", "address": address, "network": network,
            "ssh": ssh, "key": key, "user": user, "studio": user.map(|_| "1.8.53") });
        let mut found = vec![
            row("100.64.10.30", "Tailscale", Some("alex"), true, Some("c4e4")),
            row("100.64.10.56", "Tailscale", None, false, None),
            row("192.168.50.2", "StarVPN", None, true, Some("c4e4")),
            row("192.168.1.40", "Home", None, true, None),
            json!({ "name": "old row", "address": "192.168.1.41", "ssh": true }),
        ];
        assert_eq!(keys_to_read(&found, false), vec![Ipv4Addr::new(192, 168, 1, 40), Ipv4Addr::new(192, 168, 1, 41)]);
        found[3]["key"] = json!("07e2");
        found[4]["key"] = json!("c4e4");
        carry_accounts(&mut found);
        assert_eq!((found[2]["user"].as_str(), found[2]["studio"].as_str()), (Some("alex"), Some("1.8.53")), "the same host key: the same computer");
        assert_eq!(found[4]["user"], "alex", "and so is the one at home with that key");
        assert!(found[3]["user"].is_null(), "another key is another computer");
        assert!(found[1]["user"].is_null(), "no key read there: nothing is guessed");
        assert_eq!(found[0]["user"], "alex");
        let nobody = vec![row("192.168.50.2", "StarVPN", None, true, None), row("192.168.1.40", "Home", None, true, None)];
        let everybody = vec![row("100.64.10.30", "Tailscale", Some("alex"), true, None)];
        assert!(keys_to_read(&nobody, false).is_empty() && keys_to_read(&everybody, false).is_empty() && keys_to_read(&everybody, true).is_empty());
        assert_eq!(keys_to_read(&nobody, true).len(), 2, "an account kept here may be one of theirs");
        let mut same = vec![row("100.64.10.30", "Tailscale", Some("alex"), true, None), row("192.168.50.2", "StarVPN", None, true, None)];
        carry_accounts(&mut same);
        assert!(same[1]["user"].is_null());
    }

    #[test]
    fn a_local_network_is_its_hosts_or_this_computers_slash_24() {
        let net = Network { name: "Home".into(), address: Ipv4Addr::new(192, 168, 1, 23), prefix: 24 };
        let all = hosts(&net);
        assert_eq!(all.len(), 253, "254 hosts without this computer");
        assert!(!all.contains(&Ipv4Addr::new(192, 168, 1, 0)) && !all.contains(&Ipv4Addr::new(192, 168, 1, 255)));
        assert!(!all.contains(&net.address));
        let wide = Network { name: "Office".into(), address: Ipv4Addr::new(10, 1, 7, 9), prefix: 16 };
        let near = hosts(&wide);
        assert_eq!(near.first(), Some(&Ipv4Addr::new(10, 1, 7, 1)));
        assert_eq!(near.last(), Some(&Ipv4Addr::new(10, 1, 7, 254)));
    }

    #[test]
    fn only_private_addresses_outside_tailscale_count_as_local() {
        assert!(local_address(Ipv4Addr::new(192, 168, 0, 10)));
        assert!(local_address(Ipv4Addr::new(10, 0, 0, 2)));
        assert!(!local_address(Ipv4Addr::new(100, 64, 10, 30)), "Tailscale's range");
        assert!(!local_address(Ipv4Addr::new(169, 254, 3, 4)), "link-local");
        assert!(!local_address(Ipv4Addr::new(8, 8, 8, 8)), "public");
    }

    #[test]
    #[ignore]
    fn live_discovery_on_this_computer() {
        let started = std::time::Instant::now();
        let found = discover();
        println!("LIVE {} ms {}", started.elapsed().as_millis(), found);
    }

    #[test]
    fn port_22_is_found_where_something_listens() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, port)), PROBE).is_ok());
    }
}

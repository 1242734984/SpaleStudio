//! Every browser the Claude extension can show, named by what a person knows it by: which browser it is, which
//! computer it is on and the page in front in it. The extension itself says only "Browser 1" and an id, for the
//! browsers of all of a person's computers together.
//!
//! The browsers here are read from this computer (`this_computer::own_browsers`). Those of the person's other
//! computers are told by the SpaleStudio there, over ssh, with the protocol's read-only call `bridge.ownBrowsers`.
//! Nothing is started there. Which computer a browser is on is kept for the next time; a page's title never is.

use crate::this_computer::{device_id, name, own_browsers, printable, OwnBrowser};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const MOST: usize = 64;
const TITLE: usize = 120;
/// How long a title told by another computer counts as the page open there now.
const FRESH: Duration = Duration::from_secs(90);
/// Several views of one question ask at once: they share one round.
const ROUND: Duration = Duration::from_secs(10);
const KNOCK: Duration = Duration::from_millis(2500);
/// An ssh signs in anew for each step, which takes 4 to 10 seconds over a VPN: the sign-in is part of these.
const ANSWER: Duration = Duration::from_secs(20);
const WHOLE: Duration = Duration::from_secs(25);

#[derive(Clone, Debug, PartialEq)]
pub struct Place {
    pub device: String,
    pub browser: String,
    pub computer: String,
    pub here: bool,
    /// The name of the browser's profile, only where the same browser is there more than once.
    pub profile: Option<String>,
    pub tab: Option<String>,
}

/// A window as it stands on the screen.
#[derive(Clone, Debug)]
pub struct Window { pub program: String, pub title: String, pub identity: Option<String> }

fn program_of(browser: &str) -> &'static str {
    match browser { "Brave" => "brave.exe", "Edge" => "msedge.exe", "Vivaldi" => "vivaldi.exe", "Opera" => "opera.exe", _ => "chrome.exe" }
}

/// The page titles a window's title can stand for: "GitHub - Brave" is GitHub's, and Edge adds its profile and the
/// number of other tabs. Empty for a window that says it is private, or is not a browser window at all.
fn pages_of(browser: &str, title: &str) -> Vec<String> {
    let plain = title.replace('\u{200b}', "");
    let named = match browser { "Chrome" => "Google Chrome", "Edge" => "Microsoft Edge", other => other };
    let Some(page) = plain.strip_suffix(named).and_then(|rest| rest.strip_suffix(" - ")) else { return Vec::new() };
    if browser != "Edge" { return vec![page.trim().to_string()]; }
    if page.ends_with("InPrivate") || page.ends_with("[InPrivate]") { return Vec::new(); }
    let mut out = vec![page.trim().to_string()];
    if let Some((left, _)) = page.rsplit_once(" - ") { out.push(left.trim().to_string()); }
    for at in 0..out.len() {
        let counted = out[at].strip_suffix(" more pages").or_else(|| out[at].strip_suffix(" more page")).and_then(|rest| rest.rsplit_once(" and "));
        if let Some((left, count)) = counted {
            if count.bytes().all(|b| b.is_ascii_digit()) { let left = left.to_string(); out.push(left); }
        }
    }
    out
}

/// Whether a window belongs to this profile. Chromium names a window's profile in the identity it gives Windows:
/// "Brave" for the first one, "Brave.UserData.Profile1" for another.
fn of_profile(window: &Window, own: &OwnBrowser, alone: bool) -> bool {
    let Some(identity) = window.identity.as_deref().filter(|id| !id.is_empty()) else { return alone };
    if own.folder.is_empty() { return true; }
    let folder: String = own.folder.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '.').collect();
    match identity.split_once(".UserData.") { Some((_, profile)) => profile == folder, None => own.folder == "Default" }
}

/// The first of these titles that a page in the profile's history has. A private window looks like any other from
/// outside, but its pages are never in there: a title that is not found is not told. Nothing else is read from it.
fn in_history(profile: &Path, titles: &[String]) -> Option<String> {
    let path = profile.join("History").to_string_lossy().replace('\\', "/").replace('%', "%25").replace('?', "%3f").replace('#', "%23");
    let flags = rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_URI | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX;
    // The browser holds its lock as long as it runs; `immutable` reads past it and never writes or locks anything.
    let history = rusqlite::Connection::open_with_flags(format!("file:///{}?immutable=1", path.trim_start_matches('/')), flags).ok()?;
    titles.iter().find(|title| history.query_row("SELECT 1 FROM urls WHERE trim(title) = ?1 LIMIT 1", [title.as_str()], |_| Ok(())).is_ok()).cloned()
}

/// The page in front in this browser: of its windows, the first from the front that is not private.
fn front_tab(own: &OwnBrowser, alone: bool, windows: &[Window]) -> Option<String> {
    windows.iter().filter(|window| window.program.eq_ignore_ascii_case(program_of(own.browser)) && of_profile(window, own, alone)).find_map(|window| {
        let pages: Vec<String> = pages_of(own.browser, &window.title).into_iter().filter(|page| !page.is_empty()).collect();
        let empty = pages.iter().find(|page| *page == "New Tab").cloned();
        empty.or_else(|| in_history(&own.path, &pages))
    }).map(|title| printable(&title, TITLE)).filter(|title| !title.is_empty())
}

fn own_places() -> Vec<Place> {
    let own = own_browsers();
    let windows = if own.is_empty() { Vec::new() } else { crate::desk::browser_windows() };
    let computer = name();
    own.iter().map(|one| {
        let alone = own.iter().filter(|other| other.browser == one.browser).count() == 1;
        Place {
            device: one.device.clone(), browser: one.browser.into(), computer: computer.clone(), here: true,
            profile: (!alone).then(|| one.person.clone()).flatten(), tab: front_tab(one, alone, &windows),
        }
    }).collect()
}

/// `bridge.ownBrowsers`: what another SpaleStudio of this person is told.
pub fn own_json() -> Value {
    let browsers: Vec<Value> = own_places().into_iter()
        .map(|one| json!({ "device": one.device, "browser": one.browser, "profile": one.profile, "tab": one.tab })).collect();
    json!({ "computer": name(), "browsers": browsers })
}

/// What another computer told of its browsers, under the name this person gave that computer.
fn told(answer: &Value, called: &str) -> Vec<Place> {
    let text = |row: &Value, key: &str, most: usize| row[key].as_str().map(|text| printable(text, most)).filter(|text| !text.is_empty());
    let computer = Some(printable(called, 24)).filter(|name| !name.is_empty()).or_else(|| text(answer, "computer", 24));
    let Some(computer) = computer else { return Vec::new() };
    answer["browsers"].as_array().into_iter().flatten().take(16).filter_map(|row| Some(Place {
        device: text(row, "device", 36).filter(|id| device_id(id))?, browser: text(row, "browser", 16)?, computer: computer.clone(),
        here: false, profile: text(row, "profile", 24), tab: text(row, "tab", TITLE),
    })).collect()
}

/// One of the person's other computers: the name they gave it, and every way it was reached before.
#[derive(Debug, PartialEq)]
pub(crate) struct Way { pub name: String, pub tries: Vec<Value> }

impl Way {
    pub fn called(&self) -> String {
        if self.name.is_empty() { self.tries[0]["host"].as_str().unwrap_or_default().to_string() } else { self.name.clone() }
    }
}

/// The computers saved here and the ones an ssh from here got in to. The same host key is the same computer.
pub(crate) fn ways(settings: &Value, accounts: &[crate::sshaccount::Account]) -> Vec<Way> {
    let host = |row: &Value| row["host"].as_str().unwrap_or_default().trim().to_lowercase();
    let mut out: Vec<(Way, Vec<String>)> = settings["sshComputers"].as_array().into_iter().flatten().filter(|row| !host(row).is_empty()).map(|row| {
        let mut row = row.clone();
        let known = accounts.iter().find(|one| one.address == host(&row));
        if row["user"].as_str().unwrap_or_default().trim().is_empty() {
            if let Some(one) = known { row["user"] = json!(one.user); }
        }
        let key = known.map(|one| one.key.clone()).filter(|key| !key.is_empty());
        (Way { name: row["name"].as_str().unwrap_or_default().trim().to_string(), tries: vec![row] }, key.into_iter().collect())
    }).collect();
    for one in accounts {
        if out.iter().any(|(way, _)| way.tries.iter().any(|row| host(row) == one.address)) { continue; }
        let row = json!({ "host": one.address, "port": one.port, "user": one.user });
        match out.iter_mut().find(|(_, keys)| !one.key.is_empty() && keys.contains(&one.key)) {
            Some((way, _)) => way.tries.push(row),
            None => out.push((Way { name: String::new(), tries: vec![row] }, vec![one.key.clone()])),
        }
    }
    out.into_iter().map(|(way, _)| way).take(16).collect()
}

/// Why a computer that is on did not say which browsers it has: its SpaleStudio is older than this call, or is
/// closed or out of reach.
fn silence(error: &str) -> &'static str {
    if error.contains("own window makes that call") || error.contains("does not do that") { "old" } else { "quiet" }
}

/// What the SpaleStudio on that computer answers to one question that only reads, asked at the addresses it has in
/// turn. None for a computer that is off or out of reach.
pub(crate) fn ask_way(way: &Way, method: &str, wait: Duration) -> Option<Result<Value, String>> {
    ask_way_each(way, &[method], wait).map(|told| told.and_then(|mut answers| answers.remove(0)))
}

/// The same for several questions in one visit. It counts as answered when the first one is.
pub(crate) fn ask_way_each(way: &Way, methods: &[&str], wait: Duration) -> Option<Result<Vec<Result<Value, String>>, String>> {
    use std::net::{TcpStream, ToSocketAddrs};
    let mut last = None;
    for computer in &way.tries {
        let host = computer["host"].as_str().unwrap_or_default().trim();
        let port = computer["port"].as_u64().and_then(|port| u16::try_from(port).ok()).filter(|port| *port > 0).unwrap_or(22);
        let direct = computer["jump"].as_str().unwrap_or_default().is_empty();
        if direct && !(host, port).to_socket_addrs().is_ok_and(|mut at| at.any(|at| TcpStream::connect_timeout(&at, KNOCK).is_ok())) { continue; }
        let told = crate::remote_link::ask_each(computer, &way.called(), methods, wait);
        match told.and_then(|answers| match &answers[0] { Err(error) => Err(error.clone()), Ok(_) => Ok(answers) }) {
            Ok(answers) => return Some(Ok(answers)),
            Err(error) => {
                let old = silence(&error) == "old";
                last = Some(error);
                if old { break; }
            }
        }
    }
    last.map(Err)
}

/// None for a computer that is off: no browser of it is connected either.
fn visit(way: &Way) -> Option<Result<Vec<Place>, &'static str>> {
    ask_way(way, "bridge.ownBrowsers", ANSWER).map(|said| said.map(|answer| told(&answer, &way.name)).map_err(|error| silence(&error)))
}

#[derive(Default)]
struct Elsewhere { round: Option<Instant>, seen: HashMap<String, (Place, Instant)>, silent: BTreeMap<String, &'static str> }

fn elsewhere() -> &'static Mutex<Elsewhere> {
    static ELSEWHERE: OnceLock<Mutex<Elsewhere>> = OnceLock::new();
    ELSEWHERE.get_or_init(Default::default)
}

/// Asks every other computer at once. One that answers late is still kept for the next time.
fn look_elsewhere() {
    // A test that runs every tool of the memory server must not visit the person's other computers.
    if cfg!(test) && std::env::var_os("SPALE_LIVE_COMPUTERS").is_none() { return; }
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    if elsewhere().lock().unwrap_or_else(|e| e.into_inner()).round.is_some_and(|at| at.elapsed() < ROUND) { return; }
    let (done, waiting) = mpsc::channel::<()>();
    for way in ways(&crate::core::read_settings(None), &crate::sshaccount::known()) {
        let done = done.clone();
        let _ = std::thread::Builder::new().name("browsers-elsewhere".into()).spawn(move || {
            let found = visit(&way);
            {
                let mut all = elsewhere().lock().unwrap_or_else(|e| e.into_inner());
                all.silent.remove(&way.called());
                match &found {
                    Some(Ok(places)) => for place in places { all.seen.insert(place.device.clone(), (place.clone(), Instant::now())); },
                    Some(Err(why)) => { all.silent.insert(way.called(), why); }
                    None => {}
                }
            }
            if let Some(Ok(places)) = found { keep_in(&file(), &places); }
            let _ = done.send(());
        });
    }
    drop(done);
    let until = Instant::now() + WHOLE;
    while waiting.recv_timeout(until.saturating_duration_since(Instant::now())).is_ok() {}
    elsewhere().lock().unwrap_or_else(|e| e.into_inner()).round = Some(Instant::now());
}

fn file() -> PathBuf { crate::core::user_data_path().join("claude-browsers.json") }

fn kept_in(file: &Path) -> Vec<Place> {
    let kept: Value = std::fs::read_to_string(file).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
    kept["browsers"].as_array().into_iter().flatten().take(MOST).filter_map(|row| {
        let one = json!({ "browsers": [{ "device": row["device"], "browser": row["browser"], "profile": row["profile"] }] });
        told(&one, row["computer"].as_str()?).pop()
    }).collect()
}

/// Which computer each browser is on, for a question asked while that computer cannot answer. Never a title.
fn keep_in(file: &Path, places: &[Place]) {
    static WRITING: Mutex<()> = Mutex::new(());
    let _one = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let before = kept_in(file);
    let mut all: Vec<Place> = places.iter().map(|one| Place { tab: None, ..one.clone() }).collect();
    all.extend(before.iter().filter(|old| !places.iter().any(|new| new.device == old.device)).cloned());
    all.truncate(MOST);
    if places.is_empty() || all.iter().all(|one| before.contains(one)) { return; }
    let rows: Vec<Value> = all.iter().map(|one| json!({ "device": one.device, "browser": one.browser, "profile": one.profile, "computer": one.computer })).collect();
    let part = file.with_extension(format!("part{}", std::process::id()));
    if let Some(folder) = file.parent() { let _ = std::fs::create_dir_all(folder); }
    let written = std::fs::write(&part, json!({ "v": 1, "browsers": rows }).to_string()).and_then(|()| std::fs::rename(&part, file));
    if written.is_err() { let _ = std::fs::remove_file(&part); }
}

/// The browsers here first, then the others; and the computers that are on but did not say which they have.
fn all(ask: bool) -> (Vec<Place>, Vec<(String, &'static str)>) {
    let mut out = own_places();
    if ask { look_elsewhere(); }
    let known = elsewhere().lock().unwrap_or_else(|e| e.into_inner());
    let mut others: Vec<Place> = known.seen.values()
        .map(|(place, at)| Place { tab: place.tab.clone().filter(|_| at.elapsed() < FRESH), ..place.clone() }).collect();
    others.extend(kept_in(&file()).into_iter().filter(|kept| !known.seen.contains_key(&kept.device)));
    others.retain(|other| !out.iter().any(|own| own.device == other.device));
    others.sort_by(|a, b| (a.computer.to_lowercase(), &a.browser, &a.profile).cmp(&(b.computer.to_lowercase(), &b.browser, &b.profile)));
    out.append(&mut others);
    (out, known.silent.iter().map(|(name, why)| (name.clone(), *why)).collect())
}

/// `bridge.browserPlaces`: what a question about browsers shows. Without `ask` it answers at once from what is known.
pub fn places_json(ask: bool) -> Value {
    let (places, silent) = all(ask);
    let browsers: Vec<Value> = places.into_iter().map(|one| json!({
        "device": one.device, "browser": one.browser, "profile": one.profile, "computer": one.computer, "here": one.here, "tab": one.tab,
    })).collect();
    let silent: Vec<Value> = silent.into_iter().map(|(name, why)| json!({ "computer": name, "why": why })).collect();
    json!({ "browsers": browsers, "silent": silent })
}

/// The choice an agent offers for a browser, written so that it says the same in a plain terminal.
fn option(place: &Place) -> Value {
    let browser = match &place.profile { Some(profile) => format!("{} ({profile})", place.browser), None => place.browser.clone() };
    let mut about = String::new();
    if place.here { about += "This computer. "; }
    if let Some(tab) = &place.tab { about += &format!("Current tab: {} ", printable(tab, 80)); }
    json!({ "label": format!("{browser} on {}", place.computer), "description": format!("{about}({})", place.device) })
}

/// The same for agents, with the choice to offer for each.
pub fn for_agents() -> Value {
    let (places, silent) = all(true);
    let browsers: Vec<Value> = places.iter().map(|one| json!({
        "deviceId": one.device, "browser": one.browser, "profile": one.profile, "computer": one.computer,
        "onThisComputer": one.here, "currentTab": one.tab, "option": option(one),
    })).collect();
    json!({ "browsers": browsers, "didNotAnswer": silent.into_iter().map(|(name, _)| name).collect::<Vec<_>>() })
}

#[cfg(test)]
mod tests {
    use super::*;

    const HERE: &str = "11111111-2222-4333-8444-555555555555";
    const THERE: &str = "99999999-2222-4333-8444-555555555555";

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spale-browser-places-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn window(program: &str, title: &str, identity: &str) -> Window {
        Window { program: program.into(), title: title.into(), identity: (!identity.is_empty()).then(|| identity.into()) }
    }

    fn place(device: &str, computer: &str, tab: Option<&str>) -> Place {
        Place { device: device.into(), browser: "Brave".into(), computer: computer.into(), here: false, profile: None, tab: tab.map(Into::into) }
    }

    #[test]
    fn a_windows_title_gives_the_page_in_front() {
        assert_eq!(pages_of("Brave", "Tencent Cloud - Brave"), ["Tencent Cloud"]);
        assert_eq!(pages_of("Chrome", "a - b - Google Chrome"), ["a - b"]);
        assert_eq!(pages_of("Edge", "Docs and 3 more pages - Personal - Microsoft\u{200b} Edge"), ["Docs and 3 more pages - Personal", "Docs and 3 more pages", "Docs"]);
        assert!(pages_of("Edge", "Probe page - [InPrivate] - Microsoft\u{200b} Edge").is_empty());
        assert!(pages_of("Brave", "Save as").is_empty() && pages_of("Chrome", "x - Brave").is_empty());
    }

    #[test]
    fn only_a_page_of_that_profile_that_its_history_knows_is_told() {
        let root = scratch("history");
        let profile = root.join("A #1% dir").join("Default");
        std::fs::create_dir_all(&profile).unwrap();
        let history = rusqlite::Connection::open(profile.join("History")).unwrap();
        history.execute_batch("CREATE TABLE urls(id INTEGER PRIMARY KEY, url LONGVARCHAR, title LONGVARCHAR);
            INSERT INTO urls(url, title) VALUES('https://a.example', ' GitHub '), ('https://b.example', 'It''s mail');").unwrap();
        // As the browser itself does for as long as it runs.
        history.execute_batch("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;").unwrap();
        let own = OwnBrowser { browser: "Brave", device: HERE.into(), name: "x".into(), folder: "Default".into(), path: profile, person: None, used: std::time::SystemTime::UNIX_EPOCH };
        let front = |windows: &[Window]| front_tab(&own, false, windows);
        let private = window("brave.exe", "A secret - Brave", "Brave");
        assert_eq!(front(std::slice::from_ref(&private)), None, "a private window's page is in no history");
        assert_eq!(front(&[private, window("Brave.exe", "It's mail - Brave", "Brave"), window("brave.exe", "GitHub - Brave", "Brave")]).as_deref(), Some("It's mail"));
        assert_eq!(front(&[window("chrome.exe", "GitHub - Brave", "Brave"), window("brave.exe", "GitHub - Brave", "Brave.UserData.Profile1")]), None, "another browser, another profile");
        assert_eq!(front(&[window("brave.exe", "GitHub - Brave", "")]), None, "two profiles and a window that names neither");
        assert_eq!(front_tab(&own, true, &[window("brave.exe", "New Tab - Brave", "")]).as_deref(), Some("New Tab"));
        let work = OwnBrowser { folder: "Profile 1".into(), ..own.clone() };
        assert!(of_profile(&window("brave.exe", "", "Brave.UserData.Profile1"), &work, false) && !of_profile(&window("brave.exe", "", "Brave"), &work, false));
        drop(history);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn what_another_computer_tells_is_taken_only_as_far_as_it_is_well_formed() {
        let answer = json!({ "computer": "DESK-PC", "browsers": [
            { "device": THERE, "browser": "Brave", "profile": null, "tab": "Pull requests\u{1b}[31m \"x\"" },
            { "device": "not an id", "browser": "Brave" }, { "device": HERE },
        ] });
        assert_eq!(told(&answer, "Desk"), [place(THERE, "Desk", Some("Pull requests [31m x"))]);
        assert_eq!(told(&answer, "")[0].computer, "DESK-PC", "a computer that is not saved goes by its own name");
        assert!(told(&json!("no"), "Desk").is_empty() && told(&json!({ "browsers": [{ "device": THERE, "browser": "Brave" }] }), "").is_empty());
    }

    #[test]
    fn a_computer_is_asked_once_by_every_way_it_was_reached() {
        let account = |address: &str, user: &str, key: &str| crate::sshaccount::Account { address: address.into(), port: 22, user: user.into(), key: key.into() };
        let settings = json!({ "sshComputers": [{ "id": "1", "name": "Desk", "host": "192.168.50.3" }, { "id": "2", "name": "Empty", "host": " " }] });
        let accounts = [account("100.64.10.9", "kim", "bb"), account("192.168.50.3", "alex", "aa"), account("100.64.10.3", "alex", "aa"),
            account("100.64.10.8", "sam", ""), account("100.64.10.7", "sam", "")];
        let found = ways(&settings, &accounts);
        let told: Vec<(String, Vec<&str>)> = found.iter().map(|way| (way.called(), way.tries.iter().map(|row| row["host"].as_str().unwrap()).collect())).collect();
        let way = |name: &str, tries: &[&'static str]| (name.to_string(), tries.to_vec());
        assert_eq!(told, [way("Desk", &["192.168.50.3", "100.64.10.3"]), way("100.64.10.9", &["100.64.10.9"]), way("100.64.10.8", &["100.64.10.8"]), way("100.64.10.7", &["100.64.10.7"])]);
        assert_eq!((&found[0].tries[0]["user"], &found[0].tries[0]["id"]), (&json!("alex"), &json!("1")), "saved without an account: the one that got in");
    }

    #[test]
    fn the_computer_of_a_browser_is_kept_and_its_page_is_not() {
        let dir = scratch("kept");
        let file = dir.join("claude-browsers.json");
        keep_in(&file, &[]);
        assert!(!file.exists());
        keep_in(&file, &[place(THERE, "Desk", Some("My bank"))]);
        assert!(!std::fs::read_to_string(&file).unwrap().contains("bank"));
        assert_eq!(kept_in(&file), [place(THERE, "Desk", None)]);
        keep_in(&file, &[place(HERE, "Laptop", None)]);
        keep_in(&file, &[place(THERE, "Desktop", Some("x"))]);
        assert_eq!(kept_in(&file), [place(THERE, "Desktop", None), place(HERE, "Laptop", None)], "a computer given another name");
        std::fs::write(&file, "{ not json").unwrap();
        assert!(kept_in(&file).is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_choice_says_the_browser_the_computer_and_the_page() {
        assert_eq!(option(&place(THERE, "Desk", Some("GitHub"))), json!({ "label": "Brave on Desk", "description": format!("Current tab: GitHub ({THERE})") }));
        let own = Place { here: true, profile: Some("Work".into()), ..place(HERE, "LAB-PC", None) };
        assert_eq!(option(&own), json!({ "label": "Brave (Work) on LAB-PC", "description": format!("This computer. ({HERE})") }));
        assert_eq!((silence("Only SpaleStudio's own window makes that call."), silence("This SpaleStudio does not do that."), silence("That file is not there.")), ("old", "old", "quiet"));
    }

    /// With the browsers there really are, and with SPALE_LIVE_COMPUTERS=1 the other computers too.
    #[test]
    #[ignore]
    fn live_every_browser_by_computer_and_page() {
        println!("{:#}\n{:#}", own_json(), for_agents());
    }
}

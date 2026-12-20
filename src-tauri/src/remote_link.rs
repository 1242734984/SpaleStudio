use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const HOST_FILE_THERE: &str = "AppData/Roaming/spalestudio/terminal-host.json";
const SETTINGS_THERE: &str = "AppData/Roaming/spalestudio/terminal-host-settings.json";

struct Link {
    writer: Arc<Mutex<TcpStream>>,
    pending: Arc<Mutex<HashMap<u64, Sender<Value>>>>,
    next: AtomicU64,
    alive: Arc<AtomicBool>,
    /// It is the link of that computer here: only then does its end say so.
    kept: Arc<AtomicBool>,
}

type Relays = Arc<Mutex<HashMap<u64, TcpStream>>>;

type TileFinder = Box<dyn Fn(Option<u16>, &str) -> Option<(String, String)> + Send + Sync>;
static TILES: OnceLock<TileFinder> = OnceLock::new();
pub fn set_tile_finder(find: impl Fn(Option<u16>, &str) -> Option<(String, String)> + Send + Sync + 'static) { let _ = TILES.set(Box::new(find)); }

fn send(writer: &Mutex<TcpStream>, message: &Value) -> bool {
    let line = format!("{message}\n");
    let mut stream = writer.lock().unwrap_or_else(|e| e.into_inner());
    stream.write_all(line.as_bytes()).and_then(|()| stream.flush()).is_ok()
}

fn relay_line(name: &str, computer: &Value, message: &Value, writer: &Arc<Mutex<TcpStream>>, relays: &Relays) {
    use base64::Engine;
    let Some(conn) = message["conn"].as_u64() else { return };
    if message["open"] == true {
        let client = message["client"].as_u64().and_then(|port| u16::try_from(port).ok()).filter(|port| *port > 0);
        let head = message["head"].as_str().unwrap_or("").to_string();
        let (name, computer, writer, relays) = (name.to_string(), computer.clone(), writer.clone(), relays.clone());
        let _ = std::thread::Builder::new().name("remote-browser".into()).spawn(move || take_relay(&name, &computer, conn, client, &head, &writer, &relays));
        return;
    }
    if let Some(data) = message["data"].as_str() {
        let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(data) else { return };
        let socket = relays.lock().unwrap_or_else(|e| e.into_inner()).get(&conn).and_then(|s| s.try_clone().ok());
        if let Some(mut socket) = socket {
            if socket.write_all(&bytes).and_then(|()| socket.flush()).is_err() { let _ = socket.shutdown(std::net::Shutdown::Both); }
        }
        return;
    }
    if message["close"] == true {
        if let Some(socket) = relays.lock().unwrap_or_else(|e| e.into_inner()).remove(&conn) { let _ = socket.shutdown(std::net::Shutdown::Both); }
    }
}

fn take_relay(name: &str, computer: &Value, conn: u64, client: Option<u16>, head: &str, writer: &Mutex<TcpStream>, relays: &Relays) {
    let Some((terminal, archive)) = TILES.get().and_then(|find| find(client, computer["host"].as_str().unwrap_or(""))) else { return };
    let Some(grant) = crate::browser_bridge::remote_grant(&terminal, &archive, computer, name) else { return };
    pipe_relay(crate::browser_bridge::port(), &grant, conn, head, writer, relays);
}

fn with_grant(head: &str, grant: &str) -> Option<String> {
    let (first, rest) = head.split_once("\r\n")?;
    let mut words = first.split(' ');
    if words.next() != Some("GET") || !words.next()?.starts_with("/devtools/browser/") { return None; }
    let version = words.next().filter(|v| v.starts_with("HTTP/")).unwrap_or("HTTP/1.1");
    Some(format!("GET /devtools/browser/{grant} {version}\r\n{rest}"))
}

fn pipe_relay(port: u16, grant: &str, conn: u64, head: &str, writer: &Mutex<TcpStream>, relays: &Relays) {
    use base64::Engine;
    if port == 0 { return; }
    let Some(request) = with_grant(head, grant) else { return };
    let Ok(mut socket) = TcpStream::connect_timeout(&std::net::SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_secs(5)) else { return };
    if socket.write_all(request.as_bytes()).is_err() { return; }
    let Ok(kept) = socket.try_clone() else { return };
    relays.lock().unwrap_or_else(|e| e.into_inner()).insert(conn, kept);
    if !send(writer, &json!({ "browser": { "conn": conn, "accept": true } })) { return; }
    let mut buffer = vec![0u8; 32 * 1024];
    loop {
        match socket.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let data = base64::engine::general_purpose::STANDARD.encode(&buffer[..n]);
                if !send(writer, &json!({ "browser": { "conn": conn, "data": data } })) { break; }
            }
        }
    }
    if relays.lock().unwrap_or_else(|e| e.into_inner()).remove(&conn).is_some() {
        send(writer, &json!({ "browser": { "conn": conn, "close": true } }));
    }
}

fn links() -> &'static Mutex<HashMap<String, Arc<Link>>> {
    static LINKS: OnceLock<Mutex<HashMap<String, Arc<Link>>>> = OnceLock::new();
    LINKS.get_or_init(Default::default)
}

type Events = Box<dyn Fn(&str, Value) + Send + Sync>;
static EVENTS: OnceLock<Events> = OnceLock::new();
pub fn set_events(events: impl Fn(&str, Value) + Send + Sync + 'static) { let _ = EVENTS.set(Box::new(events)); }

fn own_host() -> Option<(u16, String)> {
    if !(cfg!(debug_assertions) && std::env::var_os("SPALE_REMOTE_DIRECT").is_some()) { return None; }
    let host: Value = serde_json::from_str(&std::fs::read_to_string(crate::core::user_data_path().join("terminal-host.json")).ok()?).ok()?;
    Some((u16::try_from(host["port"].as_u64()?).ok().filter(|port| *port > 0)?, host["token"].as_str()?.to_string()))
}

/// Where the SpaleStudio on `computer` listens there, and its token.
fn host_there(computer: &Value) -> Result<(u16, String), String> {
    let host: Value = serde_json::from_str(&crate::sshremote::read_small_text(computer, HOST_FILE_THERE)?)
        .map_err(|_| "That computer's SpaleStudio did not say where it is.".to_string())?;
    let port = host["port"].as_u64().filter(|p| *p > 0 && *p < 65536).ok_or("That computer's SpaleStudio did not say where it is.")? as u16;
    let token = host["token"].as_str().ok_or("That computer's SpaleStudio did not say where it is.")?.to_string();
    Ok((port, token))
}

fn knock(local: u16) -> Result<TcpStream, String> {
    TcpStream::connect_timeout(&std::net::SocketAddr::from(([127, 0, 0, 1], local)), Duration::from_secs(5))
        .map_err(|_| "That computer's SpaleStudio could not be reached.".to_string())
}

type Answers = Vec<Result<Value, String>>;

/// Questions to the SpaleStudio on another computer, with an answer, or why there is none, for each of them in turn.
/// Unlike `connect` it starts nothing there. The link it opens stays, so a page of that computer opened later has it
/// at once instead of after two sign-ins there, which take seconds each on a slow line.
pub fn ask_each(computer: &Value, name: &str, methods: &[&str], wait: Duration) -> Result<Answers, String> {
    let (link, _) = linked(computer, name)?;
    let until = Instant::now() + wait;
    let asked: Vec<_> = methods.iter().map(|method| put(&link, method, json!({}))).collect();
    let told: Answers = asked.into_iter().map(|one| one.and_then(|(id, answer)| take(&link, id, &answer, until))).collect();
    if told.iter().any(|one| matches!(one, Err(why) if why == LATE)) { stuck(name, &link); }
    if let Some(Err(why)) = told.iter().all(Result::is_err).then(|| told.first()).flatten() { return Err(why.clone()); }
    for (method, answer) in methods.iter().zip(&told) { if let Ok(answer) = answer { keep(name, method, &json!({}), answer); } }
    Ok(told)
}

const ENDED: &str = "The connection to that computer ended.";
const LATE: &str = "That computer's SpaleStudio did not answer in time.";
const HELLO: Duration = Duration::from_secs(8);

/// Where the SpaleStudio on each computer listens there, and its token. Reading it is a sign-in there of its own, so
/// it is read once and kept for as long as it answers there: it changes only when that one starts again.
fn hosts() -> &'static Mutex<HashMap<String, (u16, String)>> {
    static HOSTS: OnceLock<Mutex<HashMap<String, (u16, String)>>> = OnceLock::new();
    HOSTS.get_or_init(Default::default)
}
/// The sidebar has a saved computer without a port, a page with port 0: both are the same one.
fn host_key(computer: &Value) -> String {
    let port = computer["port"].as_u64().filter(|port| *port > 0).unwrap_or(22);
    format!("{}@{}:{port}", computer["user"].as_str().unwrap_or("").trim(), computer["host"].as_str().unwrap_or("").trim().to_lowercase())
}
fn where_there(computer: &Value, fresh: bool) -> Result<(u16, String), String> {
    let key = host_key(computer);
    if !fresh { if let Some(kept) = hosts().lock().unwrap_or_else(|e| e.into_inner()).get(&key).cloned() { return Ok(kept); } }
    let found = host_there(computer)?;
    hosts().lock().unwrap_or_else(|e| e.into_inner()).insert(key, found.clone());
    Ok(found)
}

/// One opening at a time for each computer: the sidebar and a page asking together share the one link.
fn gate(name: &str) -> Arc<Mutex<()>> {
    static GATES: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();
    GATES.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner()).entry(name.to_string()).or_default().clone()
}

fn live(name: &str) -> Option<Arc<Link>> {
    links().lock().unwrap_or_else(|e| e.into_inner()).get(name).filter(|link| link.alive.load(Ordering::SeqCst)).cloned()
}

fn end(link: &Link) { let _ = link.writer.lock().unwrap_or_else(|e| e.into_inner()).shutdown(std::net::Shutdown::Both); }

/// A link whose answer did not come is not asked again: on a line that loses large packets, what comes after the lost
/// answer waits behind it for good. Its ssh goes with it, since the same holds there, and the next link is a new one.
fn stuck(name: &str, link: &Arc<Link>) {
    let mut open = links().lock().unwrap_or_else(|e| e.into_inner());
    if open.get(name).is_some_and(|now| Arc::ptr_eq(now, link)) { open.remove(name); }
    drop(open);
    end(link);
    crate::sshremote::forward_stop_others(&format!("{name} SpaleStudio"), 0);
}

/// A new link that its SpaleStudio greeted, with what it said.
fn greeted(computer: &Value, name: &str, fresh: bool) -> Result<(Arc<Link>, Value), String> {
    let link = open(computer, name, fresh)?;
    match ask(&link, "hello", json!({}), HELLO) {
        Ok(hello) => Ok((link, hello)),
        Err(why) => { stuck(name, &link); hosts().lock().unwrap_or_else(|e| e.into_inner()).remove(&host_key(computer)); Err(why) }
    }
}

/// The link to that computer's SpaleStudio, the open one or a new one, and the greeting when it is new. It starts
/// nothing there: when it is closed there, this fails.
fn linked(computer: &Value, name: &str) -> Result<(Arc<Link>, Option<Value>), String> {
    if let Some(link) = live(name) { return Ok((link, None)); }
    let gate = gate(name);
    let _one = gate.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(link) = live(name) { return Ok((link, None)); }
    let known = own_host().is_none() && hosts().lock().unwrap_or_else(|e| e.into_inner()).contains_key(&host_key(computer));
    let (link, hello) = match greeted(computer, name, false) {
        // What was kept may be from before it started again there: read where it is now.
        Err(_) if known => greeted(computer, name, true)?,
        other => other?,
    };
    link.kept.store(true, Ordering::SeqCst);
    if let Some(old) = links().lock().unwrap_or_else(|e| e.into_inner()).insert(name.to_string(), link.clone()) { end(&old); }
    Ok((link, Some(hello)))
}

/// What each computer last answered to the questions that only read, so that a page of it shows that at once and
/// asks again behind it. Kept here only, for as long as this program runs.
const KEPT: [&str; 5] = ["sessions.list", "workspaces.list", "overview", "chats.list", "app.info"];
fn seen() -> &'static Mutex<HashMap<String, serde_json::Map<String, Value>>> {
    static SEEN: OnceLock<Mutex<HashMap<String, serde_json::Map<String, Value>>>> = OnceLock::new();
    SEEN.get_or_init(Default::default)
}
fn keep(name: &str, method: &str, params: &Value, answer: &Value) {
    if !KEPT.contains(&method) || params.as_object().is_some_and(|asked| !asked.is_empty()) { return; }
    seen().lock().unwrap_or_else(|e| e.into_inner()).entry(name.to_string()).or_default().insert(method.to_string(), answer.clone());
}
/// `remoteSeen`: those answers of that computer, by question.
pub fn last_seen(name: &str) -> Value { Value::Object(seen().lock().unwrap_or_else(|e| e.into_inner()).get(name).cloned().unwrap_or_default()) }

fn open(computer: &Value, name: &str, fresh: bool) -> Result<Arc<Link>, String> {
    let (local, token) = match own_host() {
        Some(own) => own,
        None => {
            let (port, token) = where_there(computer, fresh)?;
            let label = format!("{name} SpaleStudio");
            // The way to where it listened before it started again leads nowhere now.
            crate::sshremote::forward_stop_others(&label, port);
            (crate::sshremote::forward(computer, &label, port)?["localPort"].as_u64().unwrap_or(0) as u16, token)
        }
    };
    link_at(local, &token, computer, name)
}

/// A link over the port here that leads to that computer's SpaleStudio, greeted with its token.
fn link_at(local: u16, token: &str, computer: &Value, name: &str) -> Result<Arc<Link>, String> {
    let stream = knock(local)?;
    let mut writer = stream.try_clone().map_err(|e| e.to_string())?;
    writer.write_all(format!("{}\n", json!({ "token": token, "mode": "control" })).as_bytes()).map_err(|e| e.to_string())?;
    let link = Arc::new(Link {
        writer: Arc::new(Mutex::new(writer)), pending: Arc::new(Mutex::new(HashMap::new())), next: AtomicU64::new(1),
        alive: Arc::new(AtomicBool::new(true)), kept: Arc::new(AtomicBool::new(false)),
    });
    let (pending, alive, kept, who) = (link.pending.clone(), link.alive.clone(), link.kept.clone(), name.to_string());
    let (browser_writer, there) = (link.writer.clone(), computer.clone());
    let relays: Relays = Arc::new(Mutex::new(HashMap::new()));
    std::thread::Builder::new().name("remote-link".into()).spawn(move || {
        let mut reader = BufReader::new(stream);
        loop {
            let mut line = String::new();
            match reader.read_line(&mut line) { Ok(0) | Err(_) => break, Ok(_) => {} }
            let Ok(message) = serde_json::from_str::<Value>(line.trim()) else { continue };
            if let Some(browser) = message.get("browser") {
                relay_line(&who, &there, browser, &browser_writer, &relays);
            } else if let Some(id) = message["id"].as_u64() {
                if let Some(answer) = pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id) { let _ = answer.send(message); }
            } else if !message["event"].is_null() {
                if let Some(events) = EVENTS.get() { events(&who, message["event"].clone()); }
            }
        }
        alive.store(false, Ordering::SeqCst);
        for (_, socket) in relays.lock().unwrap_or_else(|e| e.into_inner()).drain() { let _ = socket.shutdown(std::net::Shutdown::Both); }
        for (_, answer) in pending.lock().unwrap_or_else(|e| e.into_inner()).drain() { let _ = answer.send(json!({ "error": ENDED })); }
        // A link that was only tried, and given up here, was never that computer's link: its end is no news.
        if kept.load(Ordering::SeqCst) {
            crate::browser_bridge::remote_gone(&who);
            if let Some(events) = EVENTS.get() { events(&who, json!({ "kind": "closed" })); }
        }
    }).map_err(|e| e.to_string())?;
    Ok(link)
}

/// A question sent over the link, with where its answer will come.
fn put(link: &Link, method: &str, params: Value) -> Result<(u64, std::sync::mpsc::Receiver<Value>), String> {
    if !link.alive.load(Ordering::SeqCst) { return Err(ENDED.into()); }
    let id = link.next.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = channel();
    link.pending.lock().unwrap_or_else(|e| e.into_inner()).insert(id, tx);
    let line = format!("{}\n", json!({ "id": id, "method": method, "params": params }));
    if link.writer.lock().unwrap_or_else(|e| e.into_inner()).write_all(line.as_bytes()).is_err() {
        link.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
        return Err(ENDED.into());
    }
    Ok((id, rx))
}

fn take(link: &Link, id: u64, answer: &std::sync::mpsc::Receiver<Value>, until: Instant) -> Result<Value, String> {
    match answer.recv_timeout(until.saturating_duration_since(Instant::now())) {
        Ok(answer) => match answer["error"].as_str() { Some(error) => Err(error.to_string()), None => Ok(answer["result"].clone()) },
        Err(_) => { link.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id); Err(LATE.into()) }
    }
}

fn ask(link: &Link, method: &str, params: Value, wait: Duration) -> Result<Value, String> {
    let (id, answer) = put(link, method, params)?;
    take(link, id, &answer, Instant::now() + wait)
}

pub fn connect(computer: &Value, name: &str) -> Result<Value, String> {
    if let Some(link) = live(name) {
        if let Ok(hello) = ask(&link, "hello", json!({}), HELLO) { return Ok(hello); }
        // It stopped answering: a new one is opened in its place.
        stuck(name, &link);
    }
    let (link, hello) = match linked(computer, name) {
        Ok(found) => found,
        Err(_) => started(computer, name)?,
    };
    match hello { Some(hello) => Ok(hello), None => ask(&link, "hello", json!({}), HELLO) }
}

/// Starts SpaleStudio there, when that computer allows it, and links to it once it is ready. Only once when a page
/// and its chats ask together: the one that waited finds the link the other made.
fn started(computer: &Value, name: &str) -> Result<(Arc<Link>, Option<Value>), String> {
    let starting = gate(&format!("{name}\u{0}start"));
    let _one = starting.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(link) = live(name) { return Ok((link, None)); }
    if !crate::terminal_host::auto_start_in(crate::sshremote::read_small_text(computer, SETTINGS_THERE).ok().as_deref()) {
        return Err(format!("SpaleStudio is not open on {name}, and starting it from your other computers is turned off there. Open it on {name}, or turn it back on in Settings > SSH > This computer there."));
    }
    crate::sshremote::run_there(computer, r#"schtasks /run /tn "\SpaleStudio\Open SpaleStudio""#)
        .map_err(|_| format!("SpaleStudio is not open on {name}, and it could not be started from here. Open it there, or allow it in Settings > SSH on {name}."))?;
    let until = Instant::now() + Duration::from_secs(90);
    loop {
        std::thread::sleep(Duration::from_secs(3));
        if let Ok(found) = linked(computer, name) { return Ok(found); }
        if Instant::now() > until { return Err(format!("SpaleStudio started on {name} but did not get ready.")); }
    }
}

pub fn call(name: &str, method: &str, params: Value) -> Result<Value, String> {
    let link = links().lock().unwrap_or_else(|e| e.into_inner()).get(name).cloned()
        .ok_or_else(|| format!("Not connected to {name}."))?;
    let answer = ask(&link, method, params.clone(), Duration::from_secs(60));
    if matches!(&answer, Err(why) if why == LATE) { stuck(name, &link); }
    let answer = answer?;
    keep(name, method, &params, &answer);
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn the_request_carries_this_tiles_grant() {
        let head = "GET /devtools/browser/theirs HTTP/1.1\r\nHost: 127.0.0.1:5555\r\nUpgrade: websocket\r\n\r\n";
        assert_eq!(with_grant(head, "ours").as_deref(), Some("GET /devtools/browser/ours HTTP/1.1\r\nHost: 127.0.0.1:5555\r\nUpgrade: websocket\r\n\r\n"));
        assert_eq!(with_grant("POST /devtools/browser/x HTTP/1.1\r\n\r\n", "ours"), None, "only the opening GET");
        assert_eq!(with_grant("GET /json HTTP/1.1\r\n\r\n", "ours"), None, "only the browser endpoint");
    }

    /// A SpaleStudio there that reads the greeting and `asked` questions, then sends `reply` and stays or hangs up.
    fn there(reply: &'static str, asked: usize, stays: bool) -> (u16, std::thread::JoinHandle<Vec<String>>) {
        let host = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = host.local_addr().unwrap().port();
        (port, std::thread::spawn(move || {
            let (mut socket, _) = host.accept().unwrap();
            let lines: Vec<String> = BufReader::new(socket.try_clone().unwrap()).lines().take(asked + 1).map(Result::unwrap).collect();
            socket.write_all(reply.as_bytes()).unwrap();
            if stays { std::thread::sleep(Duration::from_millis(800)); }
            lines
        }))
    }

    #[test]
    fn questions_go_together_and_each_has_its_own_answer_past_whatever_else_comes() {
        let (port, seen) = there(concat!(
            "{\"browser\":{\"conn\":4,\"open\":true}}\n{\"event\":{\"kind\":\"session\"}}\n",
            "{\"id\":3,\"result\":3}\n{\"id\":9,\"result\":0}\n{\"id\":2,\"error\":\"Only SpaleStudio's own window makes that call.\"}\n{\"id\":1,\"result\":{\"computer\":\"DESK\"}}\n",
        ), 3, true);
        let link = link_at(port, "secret", &json!({}), "desk-test").unwrap();
        let until = Instant::now() + Duration::from_secs(5);
        let asked: Vec<_> = ["app.info", "a", "b"].iter().map(|method| put(&link, method, json!({})).unwrap()).collect();
        let told: Answers = asked.into_iter().map(|(id, answer)| take(&link, id, &answer, until)).collect();
        assert_eq!(told, vec![Ok(json!({ "computer": "DESK" })), Err("Only SpaleStudio's own window makes that call.".into()), Ok(json!(3))]);
        assert_eq!(ask(&link, "late", json!({}), Duration::from_millis(250)), Err("That computer's SpaleStudio did not answer in time.".into()));
        let lines = seen.join().unwrap();
        assert_eq!(serde_json::from_str::<Value>(&lines[0]).unwrap(), json!({ "token": "secret", "mode": "control" }));
        assert_eq!(serde_json::from_str::<Value>(&lines[1]).unwrap(), json!({ "id": 1, "method": "app.info", "params": {} }));
    }

    #[test]
    fn when_the_link_ends_every_question_hears_so_and_it_is_not_used_again() {
        let (port, seen) = there("", 1, false);
        let link = link_at(port, "secret", &json!({}), "gone-test").unwrap();
        let (id, answer) = put(&link, "sessions.list", json!({})).unwrap();
        assert_eq!(take(&link, id, &answer, Instant::now() + Duration::from_secs(5)), Err(ENDED.into()));
        seen.join().unwrap();
        for _ in 0..50 { if !link.alive.load(Ordering::SeqCst) { break; } std::thread::sleep(Duration::from_millis(20)); }
        assert!(put(&link, "hello", json!({})).is_err(), "a link that ended is opened again, not asked");
    }

    #[test]
    fn only_what_only_reads_is_kept_to_show_at_once() {
        keep("keep-test", "sessions.list", &json!({}), &json!({ "sessions": [1] }));
        keep("keep-test", "session.transcript", &json!({}), &json!({ "items": [] }));
        keep("keep-test", "chats.list", &json!({ "after": "x" }), &json!({ "chats": [] }));
        keep("keep-test", "sessions.list", &json!({}), &json!({ "sessions": [2] }));
        assert_eq!(last_seen("keep-test"), json!({ "sessions.list": { "sessions": [2] } }));
        assert_eq!(last_seen("nobody-test"), json!({}));
    }

    #[test]
    fn a_browser_connection_goes_both_ways() {
        let bridge = TcpListener::bind("127.0.0.1:0").unwrap();
        let bridge_port = bridge.local_addr().unwrap().port();
        let seen = std::thread::spawn(move || {
            let (mut socket, _) = bridge.accept().unwrap();
            let mut head = Vec::new();
            let mut byte = [0u8; 1];
            while !head.ends_with(b"\r\n\r\n") { socket.read_exact(&mut byte).unwrap(); head.push(byte[0]); }
            socket.write_all(b"HTTP/1.1 101 Switching Protocols\r\n\r\n").unwrap();
            let mut ping = [0u8; 4];
            socket.read_exact(&mut ping).unwrap();
            socket.write_all(&ping).unwrap();
            String::from_utf8(head).unwrap()
        });
        let link = TcpListener::bind("127.0.0.1:0").unwrap();
        let writer = Arc::new(Mutex::new(TcpStream::connect(link.local_addr().unwrap()).unwrap()));
        let (there, _) = link.accept().unwrap();
        let mut lines = BufReader::new(there).lines();
        let relays: Relays = Arc::new(Mutex::new(HashMap::new()));
        let (w, r) = (writer.clone(), relays.clone());
        let head = "GET /devtools/browser/theirs HTTP/1.1\r\nHost: 127.0.0.1:5555\r\n\r\n".to_string();
        std::thread::spawn(move || pipe_relay(bridge_port, "ours", 7, &head, &w, &r));
        let next = |lines: &mut std::io::Lines<BufReader<TcpStream>>| serde_json::from_str::<Value>(&lines.next().unwrap().unwrap()).unwrap();
        assert_eq!(next(&mut lines), json!({"browser":{"conn":7,"accept":true}}));
        let data = |message: &Value| base64::Engine::decode(&base64::engine::general_purpose::STANDARD, message["browser"]["data"].as_str().unwrap()).unwrap();
        assert_eq!(data(&next(&mut lines)), b"HTTP/1.1 101 Switching Protocols\r\n\r\n");
        relay_line("pc", &json!({}), &json!({"conn":7,"data":"cGluZw=="}), &writer, &relays);
        assert_eq!(data(&next(&mut lines)), b"ping");
        assert_eq!(next(&mut lines), json!({"browser":{"conn":7,"close":true}}), "the bridge closing is said");
        assert!(seen.join().unwrap().starts_with("GET /devtools/browser/ours HTTP/1.1\r\n"));
        assert!(relays.lock().unwrap().is_empty());
    }
}

pub fn disconnect(name: &str) -> Value {
    if let Some(link) = links().lock().unwrap_or_else(|e| e.into_inner()).remove(name) {
        let _ = link.writer.lock().unwrap_or_else(|e| e.into_inner()).shutdown(std::net::Shutdown::Both);
    }
    json!(true)
}

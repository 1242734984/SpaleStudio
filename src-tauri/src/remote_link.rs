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
/// Unlike `connect` it starts nothing there, and when no link to it is open it asks over an ssh of its own, which ends
/// with the answers, or with this program.
pub fn ask_each(computer: &Value, name: &str, methods: &[&str], wait: Duration) -> Result<Answers, String> {
    let link = links().lock().unwrap_or_else(|e| e.into_inner()).get(name).cloned();
    if let Some(link) = link.filter(|link| link.alive.load(Ordering::SeqCst)) {
        return Ok(methods.iter().map(|method| ask(&link, method, json!({}), wait)).collect());
    }
    if let Some((local, token)) = own_host() {
        let stream = knock(local)?;
        return answers(stream.try_clone().map_err(|e| e.to_string())?, stream, &token, methods, wait);
    }
    // Where it listens is read once and kept for as long as it answers there: it changes only when it starts again.
    static KNOWN: OnceLock<Mutex<HashMap<String, (u16, String)>>> = OnceLock::new();
    let known = KNOWN.get_or_init(Default::default);
    let key = format!("{}@{}:{}", computer["user"].as_str().unwrap_or(""), computer["host"].as_str().unwrap_or(""), computer["port"]);
    let kept = known.lock().unwrap_or_else(|e| e.into_inner()).get(&key).cloned();
    if let Some((port, token)) = kept {
        match ask_through(computer, port, &token, methods, wait) {
            Err(error) if error == ENDED => { known.lock().unwrap_or_else(|e| e.into_inner()).remove(&key); }
            answer => return answer,
        }
    }
    let (port, token) = host_there(computer)?;
    let answer = ask_through(computer, port, &token, methods, wait);
    if !matches!(&answer, Err(error) if error == ENDED) { known.lock().unwrap_or_else(|e| e.into_inner()).insert(key, (port, token)); }
    answer
}

const ENDED: &str = "The connection to that computer ended.";

fn ask_through(computer: &Value, port: u16, token: &str, methods: &[&str], wait: Duration) -> Result<Answers, String> {
    let mut ssh = crate::sshremote::through(computer, port)?;
    let answer = match (ssh.stdin.take(), ssh.stdout.take()) {
        (Some(to), Some(from)) => answers(to, from, token, methods, wait),
        _ => Err("That computer's SpaleStudio could not be reached.".into()),
    };
    let _ = ssh.kill();
    let _ = ssh.wait();
    answer
}

/// The answers to the questions, past everything else the other side sends on its own. No answer at all is an error.
fn answers(mut to: impl Write, from: impl Read + Send + 'static, token: &str, methods: &[&str], wait: Duration) -> Result<Answers, String> {
    let mut asked = format!("{}\n", json!({ "token": token, "mode": "control" }));
    for (at, method) in methods.iter().enumerate() { asked += &format!("{}\n", json!({ "id": at + 1, "method": method, "params": {} })); }
    to.write_all(asked.as_bytes()).and_then(|()| to.flush()).map_err(|_| "That computer's SpaleStudio could not be reached.".to_string())?;
    let (found, answer) = channel();
    let most = methods.len() as u64;
    std::thread::Builder::new().name("remote-question".into()).spawn(move || {
        for line in BufReader::new(from).lines() {
            let Ok(line) = line else { break };
            let Ok(message) = serde_json::from_str::<Value>(line.trim()) else { continue };
            if message["id"].as_u64().is_some_and(|id| (1..=most).contains(&id)) && found.send(message).is_err() { break; }
        }
    }).map_err(|e| e.to_string())?;
    let until = Instant::now() + wait;
    let mut told: Vec<Option<Result<Value, String>>> = methods.iter().map(|_| None).collect();
    let mut why = String::new();
    while told.iter().any(Option::is_none) {
        match answer.recv_timeout(until.saturating_duration_since(Instant::now())) {
            Ok(message) => {
                let at = message["id"].as_u64().unwrap_or(1) as usize - 1;
                told[at] = Some(match message["error"].as_str() { Some(error) => Err(error.to_string()), None => Ok(message["result"].clone()) });
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => { why = "That computer's SpaleStudio did not answer in time.".into(); break; }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => { why = ENDED.into(); break; }
        }
    }
    if told.iter().all(Option::is_none) { return Err(why); }
    Ok(told.into_iter().map(|one| one.unwrap_or_else(|| Err(why.clone()))).collect())
}

fn open(computer: &Value, name: &str) -> Result<Arc<Link>, String> {
    let (local, token) = match own_host() {
        Some(own) => own,
        None => {
            let (port, token) = host_there(computer)?;
            (crate::sshremote::forward(computer, &format!("{name} SpaleStudio"), port)?["localPort"].as_u64().unwrap_or(0) as u16, token)
        }
    };
    let stream = knock(local)?;
    let mut writer = stream.try_clone().map_err(|e| e.to_string())?;
    writer.write_all(format!("{}\n", json!({ "token": token, "mode": "control" })).as_bytes()).map_err(|e| e.to_string())?;
    let link = Arc::new(Link { writer: Arc::new(Mutex::new(writer)), pending: Arc::new(Mutex::new(HashMap::new())), next: AtomicU64::new(1), alive: Arc::new(AtomicBool::new(true)) });
    let (pending, alive, who) = (link.pending.clone(), link.alive.clone(), name.to_string());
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
        crate::browser_bridge::remote_gone(&who);
        for (_, answer) in pending.lock().unwrap_or_else(|e| e.into_inner()).drain() { let _ = answer.send(json!({ "error": "The connection to that computer ended." })); }
        if let Some(events) = EVENTS.get() { events(&who, json!({ "kind": "closed" })); }
    }).map_err(|e| e.to_string())?;
    Ok(link)
}

fn ask(link: &Link, method: &str, params: Value, wait: Duration) -> Result<Value, String> {
    if !link.alive.load(Ordering::SeqCst) { return Err("The connection to that computer ended.".into()); }
    let id = link.next.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = channel();
    link.pending.lock().unwrap_or_else(|e| e.into_inner()).insert(id, tx);
    let line = format!("{}\n", json!({ "id": id, "method": method, "params": params }));
    if link.writer.lock().unwrap_or_else(|e| e.into_inner()).write_all(line.as_bytes()).is_err() {
        link.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
        return Err("The connection to that computer ended.".into());
    }
    match rx.recv_timeout(wait) {
        Ok(answer) => match answer["error"].as_str() { Some(error) => Err(error.to_string()), None => Ok(answer["result"].clone()) },
        Err(_) => { link.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id); Err("That computer's SpaleStudio did not answer in time.".into()) }
    }
}

pub fn connect(computer: &Value, name: &str) -> Result<Value, String> {
    if let Some(link) = links().lock().unwrap_or_else(|e| e.into_inner()).get(name).cloned() {
        if let Ok(hello) = ask(&link, "hello", json!({}), Duration::from_secs(8)) { return Ok(hello); }
    }
    let attempt = || -> Result<(Arc<Link>, Value), String> {
        let link = open(computer, name)?;
        let hello = ask(&link, "hello", json!({}), Duration::from_secs(8))?;
        Ok((link, hello))
    };
    let (link, hello) = match attempt() {
        Ok(found) => found,
        Err(_) => {
            if !crate::terminal_host::auto_start_in(crate::sshremote::read_small_text(computer, SETTINGS_THERE).ok().as_deref()) {
                return Err(format!("SpaleStudio is not open on {name}, and starting it from your other computers is turned off there. Open it on {name}, or turn it back on in Settings > SSH > This computer there."));
            }
            crate::sshremote::run_there(computer, r#"schtasks /run /tn "\SpaleStudio\Open SpaleStudio""#)
                .map_err(|_| format!("SpaleStudio is not open on {name}, and it could not be started from here. Open it there, or allow it in Settings > SSH on {name}."))?;
            let until = Instant::now() + Duration::from_secs(90);
            loop {
                std::thread::sleep(Duration::from_secs(3));
                if let Ok(found) = attempt() { break found; }
                if Instant::now() > until { return Err(format!("SpaleStudio started on {name} but did not get ready.")); }
            }
        }
    };
    links().lock().unwrap_or_else(|e| e.into_inner()).insert(name.to_string(), link);
    Ok(hello)
}

pub fn call(name: &str, method: &str, params: Value) -> Result<Value, String> {
    let link = links().lock().unwrap_or_else(|e| e.into_inner()).get(name).cloned()
        .ok_or_else(|| format!("Not connected to {name}."))?;
    ask(&link, method, params, Duration::from_secs(60))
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

    #[test]
    fn one_question_is_answered_past_whatever_else_comes() {
        let host = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = host.local_addr().unwrap().port();
        let there = std::thread::spawn(move || {
            let mut asked = Vec::new();
            for reply in [r#"{"id":1,"result":{"computer":"DESK"}}"#, r#"{"id":1,"error":"Only SpaleStudio's own window makes that call."}"#, ""] {
                let (mut socket, _) = host.accept().unwrap();
                let mut lines = BufReader::new(socket.try_clone().unwrap()).lines();
                asked.push([lines.next().unwrap().unwrap(), lines.next().unwrap().unwrap()]);
                socket.write_all(format!("{{\"browser\":{{\"conn\":4,\"open\":true}}}}\n{{\"event\":{{\"kind\":\"session\"}}}}\n{reply}\n").as_bytes()).unwrap();
                if reply.is_empty() { std::thread::sleep(Duration::from_millis(600)); }
            }
            asked
        });
        let ask = |wait: u64| {
            let stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
            answers(stream.try_clone().unwrap(), stream, "secret", &["bridge.ownBrowsers"], Duration::from_millis(wait)).and_then(|mut told| told.remove(0))
        };
        assert_eq!(ask(5000), Ok(json!({ "computer": "DESK" })));
        assert_eq!(ask(5000), Err("Only SpaleStudio's own window makes that call.".into()));
        assert_eq!(ask(250), Err("That computer's SpaleStudio did not answer in time.".into()));
        let asked = there.join().unwrap();
        assert_eq!(serde_json::from_str::<Value>(&asked[0][0]).unwrap(), json!({ "token": "secret", "mode": "control" }));
        assert_eq!(serde_json::from_str::<Value>(&asked[0][1]).unwrap(), json!({ "id": 1, "method": "bridge.ownBrowsers", "params": {} }));
    }

    #[test]
    fn several_questions_go_in_one_visit_and_each_has_its_own_answer() {
        let host = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = host.local_addr().unwrap().port();
        let there = std::thread::spawn(move || {
            let (mut socket, _) = host.accept().unwrap();
            let lines: Vec<String> = BufReader::new(socket.try_clone().unwrap()).lines().take(4).map(Result::unwrap).collect();
            socket.write_all(b"{\"id\":3,\"result\":3}\n{\"id\":9,\"result\":0}\n{\"id\":1,\"result\":1}\n").unwrap();
            lines
        });
        let stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let told = answers(stream.try_clone().unwrap(), stream, "secret", &["a", "b", "c"], Duration::from_secs(5)).unwrap();
        assert_eq!(told, vec![Ok(json!(1)), Err(ENDED.to_string()), Ok(json!(3))]);
        assert_eq!(there.join().unwrap().len(), 4);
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

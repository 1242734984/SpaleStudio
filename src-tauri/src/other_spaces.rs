//! The SpaleSpaces and chats open on this person's other computers, for the left side of the window.
//!
//! Only computers this one signs in to are asked: the ones saved here, and the ones on the person's own networks that
//! an ssh from here got in to before. They are asked over ssh, with the sign-in kept for them, by methods of the
//! protocol that only read (`ASKED`), with the token the SpaleStudio there made when it started. Nothing is started
//! there, nothing new listens anywhere, and a computer that has no SpaleStudio or turned the sign-in away is not
//! visited again until the person asks.

use crate::browser_places::{ask_way_each, ways, Way};
use crate::this_computer::printable;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const ANSWER: Duration = Duration::from_secs(20);
const WHOLE: Duration = Duration::from_secs(25);
/// How long a SpaleStudio that is closed, or too old to answer, is left alone.
const LATER: Duration = Duration::from_secs(300);
const MOST_SPACES: usize = 40;
const MOST_TERMINALS: usize = 64;
const MOST_CHATS: usize = 60;
const ASKED: [&str; 4] = ["workspaces.list", "sessions.list", "overview", "app.info"];

/// Why a computer that is on told nothing: it "refused" the sign-in, has "none" of these programs, has one that is
/// too "old" for the question, or is "quiet": closed, or not answering.
fn silence(error: &str) -> &'static str {
    if crate::sshremote::refused(error) { "refused" }
    else if error.contains("That file is not there.") { "none" }
    else if error.contains("does not do that") || error.contains("window makes that call") { "old" }
    else { "quiet" }
}

fn rests(why: &str, since: Duration) -> bool {
    match why { "refused" | "none" => true, "old" | "quiet" => since < LATER, _ => false }
}

fn id(value: &Value) -> Option<String> {
    value.as_str().filter(|id| !id.is_empty() && id.len() <= 200 && !id.chars().any(char::is_control)).map(str::to_string)
}

/// A word the programs use among themselves, such as the name of an agent CLI or of a state.
fn word(value: &Value) -> Option<&str> {
    value.as_str().filter(|word| (1..=40).contains(&word.len()) && word.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
}

/// What another computer said of its SpaleSpaces, with nothing in it but each one's name and, of its terminals, the
/// id, the name, the agent in it and whether it works. The folders they stand in and what they show are left out.
fn spaces_of(answer: &Value, sessions: &Value) -> Vec<Value> {
    let known: HashMap<String, &Value> = sessions["sessions"].as_array().into_iter().flatten().filter_map(|row| Some((id(&row["id"])?, row))).collect();
    answer["workspaces"].as_array().into_iter().flatten().take(MOST_SPACES).filter_map(|row| {
        let name = printable(row["name"].as_str().unwrap_or_default(), 80);
        let terminals: Vec<String> = row["sessionIds"].as_array().into_iter().flatten().take(MOST_TERMINALS).filter_map(id).collect();
        let shells: Vec<Value> = terminals.iter().filter_map(|id| known.get(id).map(|row| (id, row))).map(|(id, row)| json!({
            "id": id, "name": printable(row["name"].as_str().unwrap_or_default(), 80), "cli": word(&row["cliId"]), "state": word(&row["state"]),
        })).collect();
        let swarm = terminals.iter().find_map(|one| known.get(one).and_then(|row| id(&row["swarm"]["id"])));
        Some(json!({ "id": id(&row["id"])?, "name": if name.is_empty() { "SpaleSpace".to_string() } else { name }, "terminals": terminals, "shells": shells, "swarm": swarm }))
    }).collect()
}

/// Of its chats only the title, the agent and whether it works: nothing that was said in them.
fn chats_of(answer: &Value) -> Vec<Value> {
    answer["chats"].as_array().into_iter().flatten().take(MOST_CHATS).filter_map(|row| {
        let title = printable(row["title"].as_str().unwrap_or_default(), 120);
        Some(json!({ "id": id(&row["id"])?, "title": if title.is_empty() { "Chat".to_string() } else { title }, "provider": word(&row["provider"]),
            "status": word(&row["status"]), "updatedAt": row["updatedAt"].as_u64() }))
    }).collect()
}

/// What one visit brought. A SpaleStudio too old for one of the later questions still tells the rest.
#[derive(Default)]
struct Seen { spaces: Vec<Value>, chats: Vec<Value>, computer: String, version: String }

fn seen_in(answers: &[Result<Value, String>]) -> Seen {
    let of = |at: usize| answers.get(at).and_then(|one| one.as_ref().ok()).cloned().unwrap_or(Value::Null);
    let app = of(3);
    Seen {
        spaces: spaces_of(&of(0), &of(1)), chats: chats_of(&of(2)),
        computer: printable(app["computer"].as_str().unwrap_or_default(), 24), version: printable(app["version"].as_str().unwrap_or_default(), 24),
    }
}

type Resting = HashMap<String, (&'static str, Instant)>;
fn resting() -> &'static Mutex<Resting> {
    static RESTING: OnceLock<Mutex<Resting>> = OnceLock::new();
    RESTING.get_or_init(Default::default)
}

/// Where one computer's row goes the moment it is known, so that a slow computer holds back only itself.
type Heard = Box<dyn Fn(&Value) + Send + Sync>;
static HEARD: OnceLock<Heard> = OnceLock::new();
pub fn set_heard(heard: impl Fn(&Value) + Send + Sync + 'static) { let _ = HEARD.set(Box::new(heard)); }

fn visit(way: &Way, again: bool) -> (&'static str, Seen) {
    let at = &way.tries[0];
    let key = format!("{}@{}:{}", at["user"].as_str().unwrap_or_default(), at["host"].as_str().unwrap_or_default(), at["port"]);
    let kept = resting().lock().unwrap_or_else(|e| e.into_inner()).get(&key).copied();
    if let Some((why, _)) = kept.filter(|(why, since)| !again && rests(why, since.elapsed())) { return (why, Seen::default()); }
    let answer = ask_way_each(way, &ASKED, ANSWER);
    let mut resting = resting().lock().unwrap_or_else(|e| e.into_inner());
    resting.remove(&key);
    match answer {
        None => ("off", Seen::default()),
        Some(Ok(answers)) => ("on", seen_in(&answers)),
        Some(Err(error)) => { let why = silence(&error); resting.insert(key, (why, Instant::now())); (why, Seen::default()) }
    }
}

/// How a computer is shown before it answers. One that is not saved carries how it was reached, so that it can be
/// saved when the person opens something on it.
fn row_of(way: &Way) -> Value {
    let at = &way.tries[0];
    let mut row = json!({ "id": at["id"], "name": way.called(), "state": "quiet", "spaces": [], "chats": [] });
    if id(&at["id"]).is_none() {
        let host = at["host"].as_str().unwrap_or_default();
        row["id"] = json!(format!("known:{host}"));
        row["known"] = json!({ "host": host, "port": at["port"].as_u64().unwrap_or(22), "user": at["user"].as_str().unwrap_or_default() });
    }
    row
}

fn filled(row: &mut Value, state: &str, seen: Seen) {
    row["state"] = json!(state);
    row["spaces"] = json!(seen.spaces);
    row["chats"] = json!(seen.chats);
    if !seen.version.is_empty() { row["version"] = json!(seen.version); }
    if !seen.computer.is_empty() && row["known"].is_object() { row["name"] = json!(seen.computer); }
}

/// One that is not saved is only shown when its SpaleStudio answers.
fn shows(row: &Value) -> bool { row["known"].is_null() || row["state"] == "on" }

/// `otherSpaces`: every saved computer, what it is doing now and what is open there, and after them the ones that an
/// ssh from here got in to, when their SpaleStudio answers. With `again` the ones that were left alone are asked too.
pub fn look(again: bool) -> Value {
    // A test that calls everything must not visit the person's other computers.
    if cfg!(test) && std::env::var_os("SPALE_LIVE_COMPUTERS").is_none() { return json!({ "computers": [] }); }
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let asked: Vec<Way> = ways(&crate::core::read_settings(None), &crate::sshaccount::known());
    let (done, answers) = mpsc::channel();
    let mut rows: Vec<Value> = asked.iter().map(row_of).collect();
    for (at, way) in asked.into_iter().enumerate() {
        let done = done.clone();
        let _ = std::thread::Builder::new().name("spaces-elsewhere".into()).spawn(move || { let _ = done.send((at, visit(&way, again))); });
    }
    drop(done);
    let until = Instant::now() + WHOLE;
    while let Ok((at, (state, seen))) = answers.recv_timeout(until.saturating_duration_since(Instant::now())) {
        filled(&mut rows[at], state, seen);
        if let Some(heard) = HEARD.get().filter(|_| shows(&rows[at])) { heard(&rows[at]); }
    }
    rows.retain(shows);
    json!({ "computers": rows })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_names_ids_and_states_come_over() {
        let sessions = json!({ "sessions": [
            { "id": "t1", "name": "Rey\u{7}", "cliId": "claude", "state": "working", "cwd": "C:\\work\\harbour", "question": "Delete it?", "workspaceId": "open-1" },
            { "id": "t2", "name": "Shell", "cliId": null, "state": "idle; rm", "swarm": null }, { "id": "t9", "name": "Elsewhere" },
            { "id": "t3", "name": "Lead", "cliId": "codex", "state": "idle", "swarm": { "id": "swarm-1", "role": "builder" } },
        ] });
        let spaces = spaces_of(&json!({ "workspaces": [
            { "id": "open-1", "name": "Harbour\u{1b}[31m notes", "path": "C:\\work\\harbour", "sessionIds": ["t1", 7, "", "t2"], "more": { "a": 1 } },
            { "name": "no id" }, { "id": "open-2", "name": "  " }, "text", { "id": "open-3", "name": "Crew", "sessionIds": ["t3"] },
        ] }), &sessions);
        assert_eq!(spaces, vec![
            json!({ "id": "open-1", "name": "Harbour [31m notes", "terminals": ["t1", "t2"], "swarm": null, "shells": [
                { "id": "t1", "name": "Rey", "cli": "claude", "state": "working" }, { "id": "t2", "name": "Shell", "cli": null, "state": null }] }),
            json!({ "id": "open-2", "name": "SpaleSpace", "terminals": [], "shells": [], "swarm": null }),
            json!({ "id": "open-3", "name": "Crew", "terminals": ["t3"], "shells": [{ "id": "t3", "name": "Lead", "cli": "codex", "state": "idle" }], "swarm": "swarm-1" }),
        ]);
        assert!(spaces_of(&json!({ "workspaces": "x" }), &sessions).is_empty() && spaces_of(&Value::Null, &Value::Null).is_empty());
        let many: Vec<Value> = (0..200).map(|at| json!({ "id": format!("w{at}"), "name": "x" })).collect();
        assert_eq!(spaces_of(&json!({ "workspaces": many }), &Value::Null).len(), MOST_SPACES);

        let chats = chats_of(&json!({ "swarms": [{ "goal": "secret" }], "chats": [
            { "id": "c1", "title": "Plan the week", "provider": "claude", "status": "idle", "updatedAt": 12, "cwd": "C:\\work", "lastError": "x" }, { "title": "no id" }, { "id": "c2" },
        ] }));
        assert_eq!(chats, vec![
            json!({ "id": "c1", "title": "Plan the week", "provider": "claude", "status": "idle", "updatedAt": 12 }),
            json!({ "id": "c2", "title": "Chat", "provider": null, "status": null, "updatedAt": null }),
        ]);
    }

    #[test]
    fn one_question_an_older_one_does_not_know_costs_only_that() {
        let seen = seen_in(&[Ok(json!({ "workspaces": [{ "id": "w", "name": "Work", "sessionIds": ["t"] }] })), Err("This SpaleStudio does not do that.".into()),
            Ok(json!({ "chats": [{ "id": "c", "title": "Hello" }] })), Ok(json!({ "computer": "HARBOUR", "version": "1.9.0" }))]);
        assert_eq!((seen.spaces.len(), seen.chats.len(), seen.computer.as_str(), seen.version.as_str()), (1, 1, "HARBOUR", "1.9.0"));
        assert_eq!(seen.spaces[0]["shells"], json!([]));
    }

    #[test]
    fn a_computer_that_is_not_saved_says_how_it_was_reached() {
        let known = [crate::sshaccount::Account { address: "100.64.0.9".into(), port: 22, user: "me".into(), key: "k".into() }];
        let rows: Vec<Value> = ways(&json!({ "sshComputers": [{ "id": "harbour", "name": "Harbour", "host": "192.168.50.9", "user": "me" }] }), &known).iter().map(row_of).collect();
        assert_eq!((rows[0]["id"].as_str(), rows[0]["known"].is_null()), (Some("harbour"), true));
        assert_eq!(rows[1], json!({ "id": "known:100.64.0.9", "name": "100.64.0.9", "state": "quiet", "spaces": [], "chats": [], "known": { "host": "100.64.0.9", "port": 22, "user": "me" } }));
    }

    #[test]
    fn a_row_is_whole_as_soon_as_its_computer_answered() {
        let mut saved = json!({ "id": "harbour", "name": "Harbour", "state": "quiet", "spaces": [], "chats": [] });
        filled(&mut saved, "on", Seen { chats: vec![json!({ "id": "c" })], computer: "HARBOUR-PC".into(), version: "1.9.0".into(), ..Seen::default() });
        assert_eq!(saved, json!({ "id": "harbour", "name": "Harbour", "state": "on", "spaces": [], "chats": [{ "id": "c" }], "version": "1.9.0" }));
        let mut known = json!({ "id": "known:1.2.3.4", "name": "1.2.3.4", "state": "quiet", "known": { "host": "1.2.3.4" } });
        filled(&mut known, "off", Seen::default());
        assert!(shows(&saved) && !shows(&known));
        filled(&mut known, "on", Seen { computer: "LAB".into(), ..Seen::default() });
        assert!(shows(&known) && known["name"] == "LAB");
    }

    #[test]
    fn a_computer_that_said_no_is_left_alone() {
        assert_eq!(silence("That file is not there."), "none");
        assert_eq!(silence("This SpaleStudio does not do that."), "old");
        assert_eq!(silence("The connection to that computer ended."), "quiet");
        for why in ["refused", "none"] { assert!(rests(why, Duration::from_secs(86_400)), "{why}: only when the person asks"); }
        for why in ["quiet", "old"] { assert!(rests(why, Duration::from_secs(60)) && !rests(why, LATER + Duration::from_secs(1)), "{why}: after a while"); }
        assert!(!rests("on", Duration::ZERO));
    }

    /// With SPALE_LIVE_COMPUTERS and the person's own settings: how many computers answered, never what they said.
    #[test]
    fn the_computers_there_are_now() {
        let first = Instant::now();
        let seen = look(true);
        let took = first.elapsed();
        let rows = seen["computers"].as_array().unwrap();
        if std::env::var_os("SPALE_LIVE_COMPUTERS").is_none() { assert!(rows.is_empty()); return; }
        for row in rows {
            println!("{}{}: {} SpaleSpace(s), {} chat(s)", row["state"].as_str().unwrap(), if row["known"].is_null() { "" } else { ", not saved" },
                row["spaces"].as_array().unwrap().len(), row["chats"].as_array().unwrap().len());
        }
        // The link the first look opened stays: the next one goes over it, without signing in there again.
        let next = Instant::now();
        let again = look(false);
        println!("first look {:.1} s, the next {:.1} s", took.as_secs_f32(), next.elapsed().as_secs_f32());
        let _ = again;
    }
}

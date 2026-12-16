//! The SpaleSpaces open on this person's other computers, for the left side of the window.
//!
//! Only the computers saved here are asked, and only over ssh, with the sign-in kept for them: each one is asked
//! `workspaces.list`, a method of the protocol that only reads, with the token its SpaleStudio made when it started.
//! Nothing is started there, nothing new listens anywhere, and a computer that has no SpaleStudio or turned the
//! sign-in away is not visited again until the person asks.

use crate::browser_places::{ask_way, ways, Way};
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

/// What another computer said, with nothing in it but each SpaleSpace's name and the ids of its terminals. The
/// folders they stand in are left out.
fn spaces_of(answer: &Value) -> Vec<Value> {
    let id = |value: &Value| value.as_str().filter(|id| !id.is_empty() && id.len() <= 200 && !id.chars().any(char::is_control)).map(str::to_string);
    answer["workspaces"].as_array().into_iter().flatten().take(MOST_SPACES).filter_map(|row| {
        let name = printable(row["name"].as_str().unwrap_or_default(), 80);
        let terminals: Vec<String> = row["sessionIds"].as_array().into_iter().flatten().take(MOST_TERMINALS).filter_map(id).collect();
        Some(json!({ "id": id(&row["id"])?, "name": if name.is_empty() { "SpaleSpace".to_string() } else { name }, "terminals": terminals }))
    }).collect()
}

type Resting = HashMap<String, (&'static str, Instant)>;
fn resting() -> &'static Mutex<Resting> {
    static RESTING: OnceLock<Mutex<Resting>> = OnceLock::new();
    RESTING.get_or_init(Default::default)
}

fn visit(way: &Way, again: bool) -> (&'static str, Vec<Value>) {
    let at = &way.tries[0];
    let key = format!("{}@{}:{}", at["user"].as_str().unwrap_or_default(), at["host"].as_str().unwrap_or_default(), at["port"]);
    let kept = resting().lock().unwrap_or_else(|e| e.into_inner()).get(&key).copied();
    if let Some((why, _)) = kept.filter(|(why, since)| !again && rests(why, since.elapsed())) { return (why, Vec::new()); }
    let answer = ask_way(way, "workspaces.list", ANSWER);
    let mut resting = resting().lock().unwrap_or_else(|e| e.into_inner());
    resting.remove(&key);
    match answer {
        None => ("off", Vec::new()),
        Some(Ok(answer)) => ("on", spaces_of(&answer)),
        Some(Err(error)) => { let why = silence(&error); resting.insert(key, (why, Instant::now())); (why, Vec::new()) }
    }
}

/// `otherSpaces`: every saved computer, what it is doing now and the SpaleSpaces open there. With `again` the ones
/// that were left alone are asked too.
pub fn look(again: bool) -> Value {
    // A test that calls everything must not visit the person's other computers.
    if cfg!(test) && std::env::var_os("SPALE_LIVE_COMPUTERS").is_none() { return json!({ "computers": [] }); }
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let saved: Vec<Way> = ways(&crate::core::read_settings(None), &crate::sshaccount::known()).into_iter()
        .filter(|way| way.tries[0]["id"].as_str().is_some_and(|id| !id.is_empty())).collect();
    let (done, answers) = mpsc::channel();
    let mut rows: Vec<Value> = saved.iter().map(|way| json!({ "id": way.tries[0]["id"], "name": way.called(), "state": "quiet", "spaces": [] })).collect();
    for (at, way) in saved.into_iter().enumerate() {
        let done = done.clone();
        let _ = std::thread::Builder::new().name("spaces-elsewhere".into()).spawn(move || { let _ = done.send((at, visit(&way, again))); });
    }
    drop(done);
    let until = Instant::now() + WHOLE;
    while let Ok((at, (state, spaces))) = answers.recv_timeout(until.saturating_duration_since(Instant::now())) {
        rows[at]["state"] = json!(state);
        rows[at]["spaces"] = json!(spaces);
    }
    json!({ "computers": rows })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_names_and_terminal_ids_come_over() {
        let spaces = spaces_of(&json!({ "workspaces": [
            { "id": "open-1", "name": "Harbour\u{1b}[31m notes", "path": "C:\\work\\harbour", "sessionIds": ["t1", 7, "", "t2"], "more": { "a": 1 } },
            { "name": "no id" }, { "id": "open-2", "name": "  " }, "text",
        ] }));
        assert_eq!(spaces, vec![
            json!({ "id": "open-1", "name": "Harbour [31m notes", "terminals": ["t1", "t2"] }),
            json!({ "id": "open-2", "name": "SpaleSpace", "terminals": [] }),
        ]);
        assert!(spaces_of(&json!({ "workspaces": "x" })).is_empty() && spaces_of(&Value::Null).is_empty());
        let many: Vec<Value> = (0..200).map(|at| json!({ "id": format!("w{at}"), "name": "x" })).collect();
        assert_eq!(spaces_of(&json!({ "workspaces": many })).len(), MOST_SPACES);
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
        let seen = look(true);
        let rows = seen["computers"].as_array().unwrap();
        if std::env::var_os("SPALE_LIVE_COMPUTERS").is_none() { assert!(rows.is_empty()); return; }
        for row in rows { println!("{}: {} SpaleSpace(s)", row["state"].as_str().unwrap(), row["spaces"].as_array().unwrap().len()); }
    }
}

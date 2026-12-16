//! The conversation an agent on another computer holds, so that a terminal comes back into that very one.
//!
//! Claude Code there keeps a small file for each session it is running and writes each conversation into a file of
//! its own. Both are read over ssh's own file transfer (`sshremote`): nothing is started and nothing written there.
//! A conversation read once is kept in this computer's data folder, and only what was said since is fetched the
//! next time, because the CLI only ever adds to that file.

use crate::sshremote::Destination;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

const MOST_RUNS: usize = 64;
const RUN_BYTES: u64 = 64 * 1024;
/// What a chat shows is the end of a conversation. Of a longer one only this much of the end is fetched, so that one
/// of hundreds of megabytes comes as fast as any other, and within a minute over a slow line.
const END_BYTES: u64 = 3 * 512 * 1024;
const KEPT_DAYS: u64 = 30;
/// Said while a conversation is on its way: asking again brings the rest of it.
const ARRIVING: &str = "The conversation is still arriving.";

pub fn conversation_id(text: &str) -> bool {
    text.len() == 36 && text.bytes().enumerate().all(|(at, b)| if matches!(at, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() })
}

fn run_in(text: &str) -> Option<Value> {
    let doc: Value = serde_json::from_str(text).ok()?;
    if doc["kind"].as_str().is_some_and(|kind| kind != "interactive") || doc["entrypoint"].as_str().is_some_and(|from| from.starts_with("sdk")) { return None; }
    let conversation = doc["sessionId"].as_str().filter(|id| conversation_id(id))?;
    let cwd = doc["cwd"].as_str().filter(|cwd| !cwd.is_empty() && cwd.len() <= 1024 && !cwd.chars().any(char::is_control))?;
    Some(json!({ "pid": doc["pid"].as_u64()?, "conversation": conversation, "cwd": cwd, "started": doc["startedAt"].as_u64().unwrap_or(0) }))
}

/// The Claude Code sessions that computer has on its list: which conversation each holds, where, and since when.
pub fn runs(there: &Destination) -> Result<Value, String> {
    let dir = std::env::temp_dir().join(format!("spale-remote-{}", crate::core::new_uuid()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let into = dir.to_string_lossy().replace('\\', "/");
    let read = crate::sshremote::visit_files(there, &format!("get .claude/sessions/*.json \"{into}/\"\n"), Duration::from_secs(60)).map(|_| {
        let files = std::fs::read_dir(&dir).into_iter().flatten().flatten().map(|entry| entry.path());
        let small = files.filter(|path| std::fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() <= RUN_BYTES)).take(MOST_RUNS);
        json!(small.filter_map(|path| run_in(&std::fs::read_to_string(path).ok()?)).collect::<Vec<_>>())
    });
    let _ = std::fs::remove_dir_all(&dir);
    read
}

/// The folder a computer's conversations are kept in here: one for each account at each address.
fn kept_for(root: &Path, there: &Destination) -> PathBuf {
    let clean: String = format!("{}@{}", there.user, there.host).chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '@') { c.to_ascii_lowercase() } else { '-' }).take(120).collect();
    root.join(clean).join("projects")
}

fn drop_old(root: &Path) {
    let old = |path: &Path| std::fs::metadata(path).and_then(|meta| meta.modified()).ok().and_then(|at| at.elapsed().ok()).is_some_and(|age| age.as_secs() > KEPT_DAYS * 86_400);
    for account in std::fs::read_dir(root).into_iter().flatten().flatten() {
        for file in std::fs::read_dir(account.path().join("projects").join("there")).into_iter().flatten().flatten() {
            if old(&file.path()) { let _ = std::fs::remove_file(file.path()); }
        }
    }
}

/// One page of a conversation there, as `provider_history::read` gives it. The first page fetches what was said since
/// the last time, and so does one whose cursor starts with `+`; any other page is read from what is here.
pub fn read(there: &Destination, id: &str, cursor: &str) -> Result<Value, String> {
    read_in(&crate::core::user_data_path().join("remote-history"), there, id, cursor)
}

fn read_in(root: &Path, there: &Destination, id: &str, cursor: &str) -> Result<Value, String> {
    if !conversation_id(id) { return Err("That is not a conversation's id.".into()); }
    let projects = kept_for(root, there);
    let (fetching, cursor) = match cursor.strip_prefix('+') { Some(rest) => (true, rest), None => (cursor.is_empty(), cursor) };
    if fetching {
        static ONE: Mutex<()> = Mutex::new(());
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        drop_old(root);
        fetch(there, id, &projects.join("there"))?;
    }
    page(&projects, id, cursor)
}

/// The next page with something in it: what was left out of a long conversation reads as pages with nothing in them.
fn page(projects: &Path, id: &str, cursor: &str) -> Result<Value, String> {
    let mut cursor = cursor.to_string();
    let mut left = 64;
    loop {
        let page = crate::provider_history::read_claude_in(projects.to_path_buf(), &json!({ "provider": "claude", "id": id, "cursor": cursor, "tail": 4 * 1024 * 1024 }))?;
        let next = page["nextCursor"].as_str().unwrap_or_default().to_string();
        left -= 1;
        let empty = page["messages"].as_array().is_none_or(Vec::is_empty);
        if !empty || page["more"] != true || next.is_empty() || next == cursor || left == 0 { return Ok(page); }
        cursor = next;
    }
}

fn fetch(there: &Destination, id: &str, folder: &Path) -> Result<(), String> {
    std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let target = folder.join(format!("{id}.jsonl"));
    let local = target.to_string_lossy().replace('\\', "/");
    if local.contains('"') { return Err("No folder for the copy.".into()); }
    let found = crate::sshremote::visit_files(there, &format!("ls -l .claude/projects/*/{id}.jsonl\n"), Duration::from_secs(60))?;
    let size = found.lines().filter_map(crate::sshremote::parse_listing_line).find(|row| row["dir"] == false).and_then(|row| row["size"].as_u64())
        .ok_or("That conversation is not on that computer any more.")?;
    let have = std::fs::metadata(&target).map(|meta| meta.len()).unwrap_or(0);
    if have == size { return Ok(()); }
    // Shorter there than here: it is not the file this copy was made from.
    if have > size { let _ = std::fs::remove_file(&target); }
    if have > size || size - have > END_BYTES { stand_in(&target, id, size).map_err(|e| e.to_string())?; }
    let start = std::fs::metadata(&target).map(|meta| meta.len()).unwrap_or(0);
    let visit = crate::sshremote::visit_files(there, &format!("reget .claude/projects/*/{id}.jsonl \"{local}\"\n"), Duration::from_secs(180));
    let got = std::fs::metadata(&target).map(|meta| meta.len()).unwrap_or(0);
    if got >= size { return Ok(()); }
    // What arrived stays, and the next visit goes on from there.
    if got > start { return Err(ARRIVING.into()); }
    visit.and(Err("The conversation did not arrive. Try again.".into()))
}

/// A file that stands for all of a long conversation but its end: as long as what is left out, so that the transfer
/// goes on from there, and beginning with a line that says whose it is. Nothing for a short one.
fn stand_in(target: &Path, id: &str, size: u64) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = std::fs::File::create(target)?;
    if size <= END_BYTES { return Ok(()); }
    file.write_all(format!("{}\n", json!({ "type": "left-out", "sessionId": id, "cwd": "" })).as_bytes())?;
    file.set_len(size - END_BYTES)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0f1e2d3c-4b5a-4978-8a6b-5c4d3e2f1a0b";

    #[test]
    fn a_running_session_is_believed_only_when_a_person_has_it_open() {
        let doc = |change: Value| {
            let mut doc = json!({ "pid": 41, "sessionId": ID, "cwd": "C:\\work\\app", "startedAt": 1_797_424_553_012u64, "kind": "interactive", "entrypoint": "cli" });
            for (key, value) in change.as_object().unwrap() { doc[key] = value.clone(); }
            doc.to_string()
        };
        assert_eq!(run_in(&doc(json!({}))), Some(json!({ "pid": 41, "conversation": ID, "cwd": "C:\\work\\app", "started": 1_797_424_553_012u64 })));
        for other in [json!({ "kind": "print" }), json!({ "entrypoint": "sdk-cli" }), json!({ "sessionId": "../x" }), json!({ "cwd": "a\nb" }), json!({ "pid": null })] {
            assert_eq!(run_in(&doc(other.clone())), None, "{other}");
        }
        assert_eq!(run_in("{\"pid\":"), None);
    }

    #[test]
    fn a_conversation_kept_here_is_read_page_by_page_without_another_visit() {
        let dir = std::env::temp_dir().join(format!("spale-ssh-conversation-{}", crate::core::new_uuid()));
        std::fs::create_dir_all(&dir).unwrap();
        let there = Destination::from(&json!({ "host": "desk-pc", "user": "Alex", "direct": true })).unwrap();
        assert_eq!(kept_for(&dir, &there), dir.join("alex@desk-pc").join("projects"));
        assert!(read_in(&dir, &there, "../../x", "").is_err());
        // What is here is read without a visit when a cursor is given.
        let folder = kept_for(&dir, &there).join("there");
        std::fs::create_dir_all(&folder).unwrap();
        let row = |role: &str, text: &str| json!({ "type": role, "sessionId": ID, "cwd": "C:\\work", "timestamp": "2026-12-16T10:00:00.000Z", "message": { "role": role, "content": text } }).to_string();
        std::fs::write(folder.join(format!("{ID}.jsonl")), format!("{}\n{}\n", row("user", "Fix the login"), row("assistant", "Done."))).unwrap();
        let page = crate::provider_history::read_claude_in(kept_for(&dir, &there), &json!({ "provider": "claude", "id": ID })).unwrap();
        let said: Vec<&str> = page["messages"].as_array().unwrap().iter().filter_map(|m| m["text"].as_str()).collect();
        assert_eq!(said, ["Fix the login", "Done."]);
        let more = read_in(&dir, &there, ID, page["nextCursor"].as_str().unwrap()).unwrap();
        assert!(more["messages"].as_array().unwrap().is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn of_a_long_conversation_only_the_end_is_fetched_and_it_reads_from_there() {
        let dir = std::env::temp_dir().join(format!("spale-ssh-conversation-{}", crate::core::new_uuid()));
        let folder = dir.join("projects").join("there");
        std::fs::create_dir_all(&folder).unwrap();
        let target = folder.join(format!("{ID}.jsonl"));
        let row = |text: &str| format!("{}\n", json!({ "type": "user", "sessionId": ID, "message": { "role": "user", "content": text } }));
        let end = format!("{}{}", "x".repeat((END_BYTES as usize) - 2 * row("one").len() - 1), "\n") + &row("one") + &row("two");
        stand_in(&target, ID, 400 * 1024 * 1024).unwrap();
        assert_eq!(std::fs::metadata(&target).unwrap().len(), 400 * 1024 * 1024 - END_BYTES);
        std::io::Write::write_all(&mut std::fs::OpenOptions::new().append(true).open(&target).unwrap(), end.as_bytes()).unwrap();
        let first = page(&dir.join("projects"), ID, "").unwrap();
        let said: Vec<&str> = first["messages"].as_array().unwrap().iter().filter(|m| m["role"] == "user").filter_map(|m| m["text"].as_str()).collect();
        assert_eq!(said, ["one", "two"]);
        stand_in(&target, ID, 100).unwrap();
        assert_eq!(std::fs::metadata(&target).unwrap().len(), 0, "a short one is fetched whole");
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// With a computer there really is: SPALE_LIVE_SSH="user@host".
    #[test]
    #[ignore]
    fn live_the_conversations_of_another_computer() {
        let Ok(target) = std::env::var("SPALE_LIVE_SSH") else { return };
        let (user, host) = target.split_once('@').unwrap();
        let there = Destination::from(&json!({ "host": host, "user": user })).unwrap();
        let found = runs(&there).unwrap();
        println!("{} running", found.as_array().unwrap().len());
        let dir = std::env::temp_dir().join(format!("spale-ssh-conversation-{}", crate::core::new_uuid()));
        for run in found.as_array().unwrap() {
            for _ in 0..2 {
                let began = std::time::Instant::now();
                let page = read_in(&dir, &there, run["conversation"].as_str().unwrap(), "");
                println!("{} ms: {:?}", began.elapsed().as_millis(), page.map(|page| (page["messages"].as_array().unwrap().len(), page["more"].clone())));
            }
        }
        let _ = std::fs::remove_dir_all(dir);
    }
}

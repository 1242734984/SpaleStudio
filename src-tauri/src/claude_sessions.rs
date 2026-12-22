//! Claude Code keeps a small file for every session it is running, `<its folder>/sessions/<pid>.json`, naming the
//! conversation that process holds and the folder it was started in. Read here for a process the app has already
//! seen as a terminal's agent, it tells which conversation that terminal holds without a hook: an agent typed into
//! a terminal by hand has none of the app's own launch behind it, and hooks are an add-on that may be off.
//!
//! Only two things are taken from the file, the conversation and its folder, and only when the file is about the
//! very process asked for: the same pid started at the same instant, so a pid used again by another program is
//! never mistaken for it.

use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Running { pub native: String, pub cwd: String }

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Turn { pub native: String, pub state: &'static str, pub at: i64 }

const MAX_BYTES: u64 = 64 * 1024;

fn text(value: &serde_json::Value) -> Option<String> {
    match value {
        serde_json::Value::String(text) => Some(text.clone()),
        serde_json::Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

/// Claude Code's own folder for a process started with this environment: the account folder the app gave it, else
/// the one the app itself would use.
pub fn config_dir(env: &[(String, String)]) -> Option<PathBuf> {
    let absolute = |path: PathBuf| path.is_absolute().then_some(path);
    env.iter().find(|(key, _)| key.eq_ignore_ascii_case("CLAUDE_CONFIG_DIR")).and_then(|(_, dir)| absolute(PathBuf::from(dir)))
        .or_else(|| std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).and_then(absolute))
        .or_else(|| std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from)
            .and_then(absolute).map(|home| home.join(".claude")))
}

/// The conversation the Claude Code process `pid`, started at `generation`, says it holds. `None` when it keeps no
/// such file (an older version, or not started yet), when the file is about another process, or when it is not an
/// interactive session.
pub fn running_at(dir: &Path, pid: u32, generation: u64) -> Option<Running> {
    let doc = session_of(dir, pid, generation)?;
    let native = native_of(&doc)?;
    let cwd = doc["cwd"].as_str()?;
    if cwd.is_empty() || cwd.len() > 32768 || cwd.chars().any(char::is_control) || !Path::new(cwd).is_absolute() { return None; }
    Some(Running { native, cwd: cwd.into() })
}

pub fn turn_at(dir: &Path, pid: u32, generation: u64) -> Option<Turn> {
    let doc = session_of(dir, pid, generation)?;
    let native = native_of(&doc)?;
    let state = match doc["status"].as_str()? {
        "busy" => "working",
        "waiting" => "waiting",
        "idle" => "idle",
        _ => return None,
    };
    let at = doc["statusUpdatedAt"].as_i64().filter(|at| *at > 0)?;
    Some(Turn { native, state, at })
}

fn session_of(dir: &Path, pid: u32, generation: u64) -> Option<serde_json::Value> {
    let path = dir.join("sessions").join(format!("{pid}.json"));
    let meta = std::fs::symlink_metadata(&path).ok()?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_BYTES { return None; }
    let doc: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).ok()?).ok()?;
    if text(&doc["pid"])? != pid.to_string() || text(&doc["procStart"])? != generation.to_string() { return None; }
    if doc["kind"].as_str().is_some_and(|kind| kind != "interactive") { return None; }
    Some(doc)
}

fn native_of(doc: &serde_json::Value) -> Option<String> {
    let native = doc["sessionId"].as_str()?;
    (!native.is_empty() && native.len() <= 128
        && native.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))).then(|| native.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ID: &str = "0f1e2d3c-4b5a-4978-8a6b-5c4d3e2f1a0b";
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("spale-claude-sessions-{}", crate::core::new_uuid()));
            std::fs::create_dir_all(dir.join("sessions")).unwrap();
            Self(dir)
        }
        fn write(&self, pid: u32, doc: serde_json::Value) {
            std::fs::write(self.0.join("sessions").join(format!("{pid}.json")), doc.to_string()).unwrap();
        }
        fn cwd() -> String { std::env::temp_dir().to_string_lossy().into_owned() }
    }
    impl Drop for Fixture { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); } }

    #[test]
    fn tells_the_conversation_of_exactly_the_process_asked_for() {
        let f = Fixture::new();
        let cwd = Fixture::cwd();
        f.write(41, json!({"pid":41,"sessionId":ID,"cwd":cwd,"procStart":"134000000000000042","kind":"interactive"}));
        assert_eq!(running_at(&f.0, 41, 134000000000000042), Some(Running { native: ID.into(), cwd: cwd.clone() }));
        // Written as text or as numbers, and without a kind (an older version): the same answer.
        f.write(42, json!({"pid":"42","sessionId":ID,"cwd":cwd,"procStart":134000000000000042u64}));
        assert_eq!(running_at(&f.0, 42, 134000000000000042).map(|run| run.native), Some(ID.into()));
        assert_eq!(running_at(&f.0, 41, 134000000000000043), None, "the same pid started at another instant is another program");
        assert_eq!(running_at(&f.0, 43, 134000000000000042), None, "no file, no answer");
        f.write(44, json!({"pid":45,"sessionId":ID,"cwd":cwd,"procStart":"1"}));
        assert_eq!(running_at(&f.0, 44, 1), None, "a file about another pid is not believed");
    }

    #[test]
    fn refuses_what_could_not_be_a_conversation_to_come_back_to() {
        let f = Fixture::new();
        let cwd = Fixture::cwd();
        f.write(1, json!({"pid":1,"sessionId":ID,"cwd":cwd,"procStart":"7","kind":"print"}));
        assert_eq!(running_at(&f.0, 1, 7), None, "a one-shot run is not the terminal's conversation");
        f.write(2, json!({"pid":2,"sessionId":"../escape","cwd":cwd,"procStart":"7"}));
        assert_eq!(running_at(&f.0, 2, 7), None);
        f.write(3, json!({"pid":3,"sessionId":ID,"cwd":"relative\\folder","procStart":"7"}));
        assert_eq!(running_at(&f.0, 3, 7), None);
        f.write(4, json!({"pid":4,"sessionId":ID,"cwd":format!("{cwd}\nsecond"),"procStart":"7"}));
        assert_eq!(running_at(&f.0, 4, 7), None);
        std::fs::write(f.0.join("sessions").join("5.json"), b"{\"pid\":5,").unwrap();
        assert_eq!(running_at(&f.0, 5, 7), None, "a file caught half written is read again later");
        std::fs::write(f.0.join("sessions").join("6.json"), vec![b' '; MAX_BYTES as usize + 1]).unwrap();
        assert_eq!(running_at(&f.0, 6, 7), None);
    }

    #[test]
    fn tells_whether_the_process_works_waits_or_is_idle() {
        let f = Fixture::new();
        let cwd = Fixture::cwd();
        let write = |pid: u32, status: serde_json::Value, at: serde_json::Value| f.write(pid, json!({"pid":pid,"sessionId":ID,"cwd":cwd,"procStart":"9",
            "kind":"interactive","status":status,"statusUpdatedAt":at}));
        for (pid, said, state) in [(1, "busy", "working"), (2, "waiting", "waiting"), (3, "idle", "idle")] {
            write(pid, json!(said), json!(1797947343940i64));
            assert_eq!(turn_at(&f.0, pid, 9), Some(Turn { native: ID.into(), state, at: 1797947343940 }));
        }
        assert_eq!(turn_at(&f.0, 1, 10), None, "another program under the same pid");
        write(4, json!("dreaming"), json!(1797947343940i64));
        assert_eq!(turn_at(&f.0, 4, 9), None, "a state not known here says nothing");
        write(5, serde_json::Value::Null, serde_json::Value::Null);
        assert_eq!(turn_at(&f.0, 5, 9), None, "a version that writes no state");
        assert!(running_at(&f.0, 5, 9).is_some());
    }

    #[test]
    fn the_folder_given_to_the_process_comes_first() {
        let given = std::env::temp_dir().join("spale-claude-account");
        let env = vec![("claude_config_dir".to_string(), given.to_string_lossy().into_owned())];
        assert_eq!(config_dir(&env), Some(given));
        assert_ne!(config_dir(&[("CLAUDE_CONFIG_DIR".to_string(), "relative".to_string())]), Some(PathBuf::from("relative")));
    }
}

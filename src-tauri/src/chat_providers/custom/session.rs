use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::Mutex;

static WRITE: Mutex<()> = Mutex::new(());

pub const PRUNE_MARKER: &str = "\n\n[... tool result middle pruned ...]\n\n";
const PRUNE_OVER: usize = 8192;
const PRUNE_HEAD: usize = 4096;
const PRUNE_TAIL: usize = 1024;
const KEEP_RECENT: usize = 6;

pub const COMPACTION_INSTRUCTION: &str = "You are performing a CONTEXT CHECKPOINT COMPACTION. Create a handoff summary for another LLM that will resume the task.

Include:
- Current progress and key decisions made
- Important context, constraints, or user preferences
- What remains to be done (clear next steps)
- Any critical data, examples, or references needed to continue

Be concise, structured, and focused on helping the next LLM seamlessly continue the work.

- Output only the checkpoint text: do not call any tool.
- If the conversation contains an earlier <checkpoint> block, preserve facts that are still true and merge newer information into this summary instead of copying it forward.";

const CHECKPOINT_PREAMBLE: &str = "This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.";

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub messages: Vec<Value>,
    #[serde(default)]
    pub granted: BTreeSet<String>,
    #[serde(default)]
    pub chars_per_token: Option<f64>,
}

fn folder() -> PathBuf {
    crate::core::user_data_path().join("custom-agent")
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

impl Session {
    pub fn new() -> Self {
        Self { id: crate::core::new_uuid(), ..Self::default() }
    }

    pub fn load(id: &str) -> Option<Self> {
        if !valid_id(id) {
            return None;
        }
        let text = std::fs::read_to_string(folder().join(format!("{id}.json"))).ok()?;
        serde_json::from_str(&text).ok()
    }

    pub fn save(&self) -> Result<(), String> {
        if !valid_id(&self.id) {
            return Err("Invalid session id".into());
        }
        let _guard = WRITE.lock().unwrap_or_else(|e| e.into_inner());
        let dir = folder();
        std::fs::create_dir_all(&dir).map_err(|e| format!("The conversation could not be saved: {e}"))?;
        let path = dir.join(format!("{}.json", self.id));
        let tmp = path.with_extension("json.tmp");
        let text = serde_json::to_string(self).map_err(|e| e.to_string())?;
        std::fs::write(&tmp, text).map_err(|e| format!("The conversation could not be saved: {e}"))?;
        std::fs::rename(&tmp, &path).map_err(|e| format!("The conversation could not be saved: {e}"))
    }

    pub fn set_system(&mut self, system: &str) {
        let message = json!({ "role": "system", "content": system });
        match self.messages.first() {
            Some(first) if first["role"] == "system" => self.messages[0] = message,
            _ => self.messages.insert(0, message),
        }
    }

    pub fn forget_old_reasoning(&mut self) {
        for message in &mut self.messages {
            if let Some(object) = message.as_object_mut() {
                object.remove("reasoning_content");
            }
        }
    }

    pub fn chars(&self) -> usize {
        self.messages.iter().map(message_chars).sum()
    }

    pub fn estimate(&self, extra_chars: usize) -> u64 {
        let ratio = self.chars_per_token.filter(|r| *r > 0.5 && *r < 12.0).unwrap_or(3.0);
        ((self.chars() + extra_chars) as f64 / ratio).ceil() as u64
    }

    pub fn learn(&mut self, extra_chars: usize, prompt_tokens: i64) {
        if prompt_tokens > 200 {
            let ratio = (self.chars() + extra_chars) as f64 / prompt_tokens as f64;
            if ratio > 0.5 && ratio < 12.0 {
                self.chars_per_token = Some(ratio);
            }
        }
    }

    pub fn prune_tool_results(&mut self) -> usize {
        let keep_from = self.messages.len().saturating_sub(KEEP_RECENT);
        let mut pruned = 0;
        for message in self.messages.iter_mut().take(keep_from) {
            if message["role"] != "tool" {
                continue;
            }
            let Some(text) = message["content"].as_str() else { continue };
            if text.chars().count() <= PRUNE_OVER || text.contains(PRUNE_MARKER) {
                continue;
            }
            let chars: Vec<char> = text.chars().collect();
            let head: String = chars[..PRUNE_HEAD].iter().collect();
            let tail: String = chars[chars.len() - PRUNE_TAIL..].iter().collect();
            message["content"] = json!(format!("{head}{PRUNE_MARKER}{tail}"));
            pruned += 1;
        }
        pruned
    }

    pub fn split_for_summary(&self, keep_tokens: u64) -> Option<usize> {
        let ratio = self.chars_per_token.unwrap_or(3.0);
        let mut kept = 0f64;
        let mut split = None;
        for index in (1..self.messages.len()).rev() {
            kept += message_chars(&self.messages[index]) as f64 / ratio;
            let role = self.messages[index]["role"].as_str().unwrap_or("");
            if role == "user" || (role == "assistant" && index > 1) {
                split = Some(index);
            }
            if kept >= keep_tokens as f64 && split.is_some() {
                break;
            }
        }
        split.filter(|s| *s > 1)
    }

    pub fn replace_with_checkpoint(&mut self, split: usize, summary: &str) {
        let checkpoint = json!({
            "role": "user",
            "content": format!("{CHECKPOINT_PREAMBLE}\n\n<checkpoint>\n{}\n</checkpoint>", summary.trim()),
        });
        let rest = self.messages.split_off(split);
        self.messages.truncate(1);
        self.messages.push(checkpoint);
        self.messages.extend(rest);
    }

    pub fn drop_oldest(&mut self) -> bool {
        let Some(next_user) = self.messages.iter().enumerate().skip(2).find(|(_, m)| m["role"] == "user").map(|(i, _)| i) else {
            return false;
        };
        self.messages.drain(1..next_user);
        true
    }
}

fn message_chars(message: &Value) -> usize {
    let content = match &message["content"] {
        Value::String(s) => s.len(),
        Value::Null => 0,
        other => other.to_string().len(),
    };
    let calls = message.get("tool_calls").map(|c| c.to_string().len()).unwrap_or(0);
    let reasoning = message["reasoning_content"].as_str().map(str::len).unwrap_or(0);
    content + calls + reasoning + 16
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conversation() -> Session {
        let mut s = Session::new();
        s.set_system("sys");
        s.messages.push(json!({ "role": "user", "content": "first" }));
        s.messages.push(json!({ "role": "assistant", "content": "", "tool_calls": [{ "id": "a", "type": "function", "function": { "name": "read", "arguments": "{}" } }] }));
        s.messages.push(json!({ "role": "tool", "tool_call_id": "a", "content": "x".repeat(20_000) }));
        s.messages.push(json!({ "role": "assistant", "content": "done" }));
        s.messages.push(json!({ "role": "user", "content": "second" }));
        s.messages.push(json!({ "role": "assistant", "content": "ok" }));
        s
    }

    #[test]
    fn the_system_message_stays_first_and_is_replaced() {
        let mut s = conversation();
        s.set_system("new sys");
        assert_eq!(s.messages[0]["content"], "new sys");
        assert_eq!(s.messages.iter().filter(|m| m["role"] == "system").count(), 1);
    }

    #[test]
    fn old_tool_results_keep_their_head_and_tail() {
        let mut s = conversation();
        for _ in 0..KEEP_RECENT {
            s.messages.push(json!({ "role": "user", "content": "later" }));
        }
        assert_eq!(s.prune_tool_results(), 1);
        let text = s.messages[3]["content"].as_str().unwrap();
        assert!(text.contains(PRUNE_MARKER));
        assert_eq!(text.len(), PRUNE_HEAD + PRUNE_TAIL + PRUNE_MARKER.len());
        assert_eq!(s.prune_tool_results(), 0, "a pruned result is not pruned twice");
    }

    #[test]
    fn a_checkpoint_replaces_the_old_span_without_splitting_a_tool_call() {
        let mut s = conversation();
        let split = s.split_for_summary(1).unwrap();
        assert_ne!(s.messages[split]["role"], "tool");
        s.replace_with_checkpoint(split, "summary here");
        assert_eq!(s.messages[0]["role"], "system");
        assert!(s.messages[1]["content"].as_str().unwrap().contains("<checkpoint>\nsummary here\n</checkpoint>"));
        assert!(s.messages.iter().skip(2).all(|m| m["role"] != "tool" || s.messages.iter().any(|a| a.get("tool_calls").is_some())));
    }

    #[test]
    fn dropping_the_oldest_turn_keeps_the_system_message() {
        let mut s = conversation();
        assert!(s.drop_oldest());
        assert_eq!(s.messages[0]["role"], "system");
        assert_eq!(s.messages[1]["content"], "second");
        assert!(!s.drop_oldest(), "the last turn stays");
    }

    #[test]
    fn the_estimate_learns_from_the_servers_count() {
        let mut s = conversation();
        let before = s.estimate(0);
        s.learn(0, (s.chars() / 4) as i64);
        assert!(s.estimate(0) < before);
    }
}

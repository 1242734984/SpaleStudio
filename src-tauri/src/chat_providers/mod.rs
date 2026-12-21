pub mod antigravity;
pub mod claude;
pub mod cline;
pub mod codex;
pub mod custom;
pub(crate) mod images;
pub mod kimi;
pub mod opencode;

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::mpsc::Sender;

pub const TEXT_BYTES: usize = 256 * 1024;
#[allow(dead_code)]
pub const TOOL_TEXT_BYTES: usize = 64 * 1024;


#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum ChatPermissionMode {
    Ask,
    AcceptEdits,
    FullAccess,
    ReadOnly,
}
impl ChatPermissionMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ask => "ask",
            Self::AcceptEdits => "acceptEdits",
            Self::FullAccess => "fullAccess",
            Self::ReadOnly => "readOnly",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "ask" => Self::Ask,
            "acceptEdits" => Self::AcceptEdits,
            "fullAccess" => Self::FullAccess,
            "readOnly" => Self::ReadOnly,
            _ => return None,
        })
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ChatItemKind {
    User,
    Assistant,
    Reasoning,
    Tool,
    Command,
    Error,
    Note,
    Approval,
}
impl ChatItemKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::Assistant => "assistant",
            Self::Reasoning => "reasoning",
            Self::Tool => "tool",
            Self::Command => "command",
            Self::Error => "error",
            Self::Note => "note",
            Self::Approval => "approval",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "user" => Self::User,
            "assistant" => Self::Assistant,
            "reasoning" => Self::Reasoning,
            "tool" => Self::Tool,
            "command" => Self::Command,
            "error" => Self::Error,
            "note" => Self::Note,
            "approval" => Self::Approval,
            _ => return None,
        })
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ChatItemStatus {
    InProgress,
    Completed,
    Failed,
}
impl ChatItemStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InProgress => "inProgress",
            Self::Completed => "completed",
            Self::Failed => "failed",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "inProgress" => Self::InProgress,
            "completed" => Self::Completed,
            "failed" => Self::Failed,
            _ => return None,
        })
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ChatThreadStatus {
    Idle,
    Running,
    Waiting,
    Error,
}
impl ChatThreadStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Running => "running",
            Self::Waiting => "waiting",
            Self::Error => "error",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "idle" => Self::Idle,
            "running" => Self::Running,
            "waiting" => Self::Waiting,
            "error" => Self::Error,
            _ => return None,
        })
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ChatApprovalKind {
    Tool,
    Command,
    FileChange,
    Permission,
    Question,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatApprovalOption {
    pub id: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub destructive: Option<bool>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatApproval {
    pub request_id: String,
    pub kind: ChatApprovalKind,
    pub summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    pub options: Vec<ChatApprovalOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decision: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatAttachment {
    pub id: String,
    pub name: String,
    pub path: String,
    pub mime_type: String,
    pub size: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_path: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatItem {
    pub id: String,
    pub kind: ChatItemKind,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub detail: Option<String>,
    #[serde(default)]
    pub status: Option<ChatItemStatus>,
    #[serde(default)]
    pub streaming: bool,
    #[serde(default)]
    pub exit_code: Option<i32>,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub seq: i64,
    #[serde(default)]
    pub turn_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval: Option<ChatApproval>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<ChatAttachment>,
    #[serde(skip)]
    pub(crate) received_images: Vec<images::ReceivedImage>,
}
impl ChatItem {
    pub fn new(id: impl Into<String>, kind: ChatItemKind, text: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            kind,
            text: text.into(),
            title: None,
            detail: None,
            status: None,
            streaming: false,
            exit_code: None,
            created_at: 0,
            seq: 0,
            turn_id: None,
            approval: None,
            attachments: Vec::new(),
            received_images: Vec::new(),
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatUsage {
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cost_usd: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatThreadConfig {
    pub provider: String,
    pub cwd: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    pub mode: ChatPermissionMode,
    #[serde(default)]
    pub plan: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatThreadSummary {
    #[serde(flatten)]
    pub config: ChatThreadConfig,
    pub id: String,
    pub title: String,
    pub status: ChatThreadStatus,
    pub native_session_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub has_content: bool,
    pub last_error: Option<String>,
    pub usage: ChatUsage,
    pub active_turn_id: Option<String>,
    pub pending_approvals: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// Nothing of the person's is in it: no message, unsent text, file or name of their own. It stands in no list.
    #[serde(default)]
    pub blank: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatEffortChoice {
    pub id: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_default: Option<bool>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatModelChoice {
    pub id: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_default: Option<bool>,
    #[serde(default)]
    pub efforts: Vec<ChatEffortChoice>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ModelsSource {
    Catalogue,
    Help,
    Binary,
    None,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatProviderCapabilities {
    pub provider: String,
    pub label: String,
    pub installed: bool,
    pub models_source: ModelsSource,
    pub models: Vec<ChatModelChoice>,
    pub modes: Vec<ChatPermissionMode>,
    pub supports_plan: bool,
    pub supports_resume: bool,
    pub checked_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}


#[allow(dead_code)]
pub struct TurnContext<'a> {
    pub thread: &'a ChatThreadConfig,
    pub thread_id: &'a str,
    pub native_id: Option<&'a str>,
    pub turn_id: &'a str,
    pub text: &'a str,
    pub recovery_text: Option<&'a str>,
    pub attachments: &'a [ChatAttachment],
    pub cwd: &'a Path,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TurnStatus {
    Completed,
    Failed,
    Interrupted,
}
impl TurnStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Interrupted => "interrupted",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Emit {
    Item(ChatItem),
    Delta { item_id: String, text: String },
    NativeId(String),
    Usage(ChatUsage),
    Approval(ChatItem),
    TurnDone { status: TurnStatus, error: Option<String> },
}

pub trait ChatProvider: Send {
    fn capabilities(&self) -> ChatProviderCapabilities;
    fn start_turn(&mut self, ctx: TurnContext, sink: Sender<Emit>) -> Result<(), String>;
    fn cancel(&mut self) -> Result<(), String>;
    fn approve(&mut self, request_id: &str, decision: &str) -> Result<(), String>;
    fn stop(&mut self);
    fn stop_confirmed(&mut self) -> Result<(), String> {
        Err("This chat provider cannot confirm process shutdown".into())
    }
}


pub struct ProviderEntry {
    pub id: &'static str,
    pub bin: &'static str,
    pub label: &'static str,
    pub new: fn(PathBuf) -> Box<dyn ChatProvider>,
}

fn boxed_claude(exe: PathBuf) -> Box<dyn ChatProvider> {
    Box::new(claude::new(exe))
}
fn boxed_codex(exe: PathBuf) -> Box<dyn ChatProvider> {
    Box::new(codex::new(exe))
}
fn boxed_opencode(exe: PathBuf) -> Box<dyn ChatProvider> {
    Box::new(opencode::new(exe))
}
fn boxed_cline(exe: PathBuf) -> Box<dyn ChatProvider> {
    Box::new(cline::new(exe))
}
fn boxed_kimi(exe: PathBuf) -> Box<dyn ChatProvider> {
    Box::new(kimi::new(exe))
}

fn boxed_antigravity(exe: PathBuf) -> Box<dyn ChatProvider> {
    Box::new(antigravity::new(exe))
}

fn boxed_custom(exe: PathBuf) -> Box<dyn ChatProvider> {
    Box::new(custom::new(exe))
}

static PROVIDERS: [ProviderEntry; 7] = [
    ProviderEntry { id: "claude", bin: "claude", label: "Claude", new: boxed_claude },
    ProviderEntry { id: "codex", bin: "codex", label: "Codex", new: boxed_codex },
    ProviderEntry { id: "opencode", bin: "opencode", label: "OpenCode", new: boxed_opencode },
    ProviderEntry { id: "cline", bin: "cline", label: "Cline", new: boxed_cline },
    ProviderEntry { id: "kimi", bin: "kimi", label: "Kimi", new: boxed_kimi },
    ProviderEntry { id: "antigravity", bin: "agy", label: "Antigravity", new: boxed_antigravity },
    ProviderEntry { id: custom::PROVIDER, bin: "", label: "Custom API", new: boxed_custom },
];

pub fn providers() -> &'static [ProviderEntry] {
    &PROVIDERS
}

pub fn lookup(id: &str) -> Option<&'static ProviderEntry> {
    PROVIDERS.iter().find(|p| p.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wire_names_match_chat_types_ts() {
        let item = ChatItem {
            approval: Some(ChatApproval {
                request_id: "r1".into(),
                kind: ChatApprovalKind::FileChange,
                summary: "Edit a.ts".into(),
                detail: None,
                options: vec![ChatApprovalOption { id: "allow".into(), label: "Allow once".into(), detail: None, destructive: None }],
                decision: None,
            }),
            status: Some(ChatItemStatus::InProgress),
            exit_code: Some(0),
            turn_id: Some("t".into()),
            ..ChatItem::new("i1", ChatItemKind::Approval, "")
        };
        let v = serde_json::to_value(&item).unwrap();
        assert_eq!(v["kind"], "approval");
        assert_eq!(v["status"], "inProgress");
        assert_eq!(v["exitCode"], 0);
        assert_eq!(v["turnId"], "t");
        assert_eq!(v["createdAt"], 0);
        assert_eq!(v["approval"]["requestId"], "r1");
        assert_eq!(v["approval"]["kind"], "fileChange");
        assert!(v["approval"].get("decision").is_none(), "an unanswered card carries no decision key");
        let back: ChatItem = serde_json::from_value(v).unwrap();
        assert_eq!(back, item);

        let caps = ChatProviderCapabilities {
            provider: "codex".into(),
            label: "Codex".into(),
            installed: true,
            models_source: ModelsSource::Catalogue,
            models: vec![],
            modes: vec![ChatPermissionMode::Ask, ChatPermissionMode::FullAccess],
            supports_plan: false,
            supports_resume: true,
            checked_at: 1,
            reason: None,
        };
        let v = serde_json::to_value(&caps).unwrap();
        assert_eq!(v["modelsSource"], "catalogue");
        assert_eq!(v["modes"], serde_json::json!(["ask", "fullAccess"]));
        assert_eq!(v["supportsResume"], true);
        assert!(v.get("reason").is_none());

        let summary = ChatThreadSummary {
            config: ChatThreadConfig { provider: "claude".into(), cwd: "D:/p".into(), model: None, effort: None, mode: ChatPermissionMode::ReadOnly, plan: true },
            id: "a".into(),
            title: "New chat".into(),
            status: ChatThreadStatus::Waiting,
            native_session_id: None,
            created_at: 1,
            updated_at: 2,
            has_content: false,
            last_error: None,
            usage: ChatUsage::default(),
            active_turn_id: None,
            pending_approvals: 0,
            project_id: None,
            blank: true,
        };
        let v = serde_json::to_value(&summary).unwrap();
        assert_eq!(v["mode"], "readOnly");
        assert_eq!(v["plan"], true);
        assert_eq!(v["status"], "waiting");
        assert_eq!(v["nativeSessionId"], serde_json::Value::Null);
        assert_eq!(v["usage"]["costUsd"], serde_json::Value::Null);
    }

    #[test]
    fn every_registered_adapter_constructs_and_answers_capabilities() {
        assert_eq!(providers().len(), 7);
        for entry in providers() {
            let provider = (entry.new)(PathBuf::from("C:/nowhere/cli.exe"));
            let caps = provider.capabilities();
            assert_eq!(caps.provider, entry.id);
            assert!(lookup(entry.id).is_some());
        }
        assert!(lookup("gemini").is_none());
    }
}

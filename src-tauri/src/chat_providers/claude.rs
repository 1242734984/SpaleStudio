use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use super::{
    ChatApproval, ChatApprovalKind, ChatApprovalOption, ChatItem, ChatItemKind, ChatItemStatus, ChatModelChoice,
    ChatPermissionMode, ChatProvider, ChatProviderCapabilities, ChatThreadConfig, ChatUsage, Emit, ModelsSource,
    TurnContext, TurnStatus, TEXT_BYTES, TOOL_TEXT_BYTES,
};
use crate::chat_process::{self, ChatProcess, Line, Spawn};

pub const PROVIDER: &str = "claude";
pub const READ_ONLY_TOOLS: &str = "Read,Glob,Grep";
const EXIT_GRACE: Duration = Duration::from_secs(5);
const NOTE_LIMIT: usize = 40;
const SUMMARY_CHARS: usize = 96;
const TITLE_CHARS: usize = 200;
const DETAIL_BYTES: usize = 4 * 1024;
const NOTE_BYTES: usize = 2 * 1024;
const STDERR_IN_ERROR: usize = 1500;
const DENY_MESSAGE: &str = "Declined in SpaleChat";
const TRUNCATED: &str = "… truncated";

pub struct ClaudeProvider {
    exe: PathBuf,
    live: Option<LiveTurn>,
    exit_grace: Duration,
    #[cfg(test)]
    test_launch: Option<TestLaunch>,
}

struct LiveTurn {
    process: Arc<ChatProcess>,
    state: Arc<Mutex<Parser>>,
}

#[cfg(test)]
struct TestLaunch {
    exe: PathBuf,
    args: Vec<String>,
}

pub fn new(exe: PathBuf) -> ClaudeProvider {
    ClaudeProvider {
        exe,
        live: None,
        exit_grace: EXIT_GRACE,
        #[cfg(test)]
        test_launch: None,
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

enum Signal {
    Write(String),
    ResultSeen,
    Closed,
}

impl ChatProvider for ClaudeProvider {
    fn capabilities(&self) -> ChatProviderCapabilities {
        let installed = self.exe.is_file() || crate::toolchain::locate_cli(PROVIDER).is_some();
        let now = crate::core::now_ms();
        let (models, models_source) = if installed { cached_models(now) } else { (Vec::new(), ModelsSource::None) };
        ChatProviderCapabilities {
            provider: PROVIDER.into(),
            label: "Claude".into(),
            installed,
            models_source,
            models,
            modes: if installed {
                vec![
                    ChatPermissionMode::Ask,
                    ChatPermissionMode::AcceptEdits,
                    ChatPermissionMode::FullAccess,
                    ChatPermissionMode::ReadOnly,
                ]
            } else {
                Vec::new()
            },
            supports_plan: installed,
            supports_resume: installed,
            checked_at: now,
            reason: (!installed).then(|| "not installed".to_string()),
        }
    }

    fn start_turn(&mut self, ctx: TurnContext, sink: Sender<Emit>) -> Result<(), String> {
        if let Some(old) = self.live.take() {
            lock(&old.state).stopping = true;
            old.process.kill();
        }
        #[cfg(test)]
        let checked = self.test_launch.is_some();
        #[cfg(not(test))]
        let checked = false;
        if !checked && !self.exe.is_file() {
            return Err(format!("Claude Code was not found at {}", self.exe.display()));
        }
        let message = user_message_with_attachments(ctx.text, ctx.attachments)?;
        let args = build_args(ctx.thread, ctx.cwd, ctx.native_id, &help_modes());
        let state = Arc::new(Mutex::new(Parser::new(ctx.turn_id, ctx.native_id.is_none() && ctx.thread.model.is_none())));
        let (signal_tx, signal_rx) = mpsc::channel::<Signal>();
        let callback = {
            let state = Arc::clone(&state);
            let sink = sink.clone();
            move |line: Line| {
                let outs = lock(&state).feed(line);
                for out in outs {
                    match out {
                        Out::Emit(e) => {
                            let _ = sink.send(e);
                        }
                        Out::Write(line) => {
                            let _ = signal_tx.send(Signal::Write(line));
                        }
                        Out::ResultSeen => {
                            let _ = signal_tx.send(Signal::ResultSeen);
                        }
                        Out::Closed => {
                            let _ = signal_tx.send(Signal::Closed);
                        }
                    }
                }
            }
        };
        let profile = crate::agent::claude_resource_context(&self.exe, &args, ctx.cwd, "spalechat");
        let spec = Spawn {
            exe: &self.exe,
            args: &args,
            cwd: ctx.cwd,
            env: &[],
            provider: PROVIDER,
            thread_id: ctx.thread_id,
            profile: Some(profile),
        };
        let process = Arc::new(self.launch(&spec, callback)?);
        let waiter = {
            let (process, state, grace) = (Arc::clone(&process), Arc::clone(&state), self.exit_grace);
            std::thread::Builder::new()
                .name("chat-claude-wait".into())
                .spawn(move || see_out(process, state, sink, signal_rx, grace))
        };
        if let Err(e) = waiter {
            lock(&state).stopping = true;
            process.kill();
            return Err(format!("Could not start the turn's process watcher: {e}"));
        }
        if let Err(e) = process.write_line(&message) {
            crate::logline(&format!("[chat] claude: the message was not written: {e}"));
            process.close_stdin();
        }
        self.live = Some(LiveTurn { process, state });
        Ok(())
    }

    fn cancel(&mut self) -> Result<(), String> {
        let Some(live) = &self.live else {
            return Err("No turn is running.".into());
        };
        {
            let mut p = lock(&live.state);
            if p.done {
                return Ok(());
            }
            p.cancel_requested = true;
        }
        if live.process.write_line(&interrupt_line(&crate::core::new_uuid())).is_err() {
            live.process.kill();
            return Ok(());
        }
        let (process, state, grace) = (Arc::clone(&live.process), Arc::clone(&live.state), self.exit_grace);
        let timer = std::thread::Builder::new().name("chat-claude-cancel".into()).spawn(move || {
            std::thread::sleep(grace);
            if !lock(&state).done {
                process.kill();
            }
        });
        if timer.is_err() {
            live.process.kill();
        }
        Ok(())
    }

    fn approve(&mut self, request_id: &str, decision: &str) -> Result<(), String> {
        if !matches!(decision, "allow" | "deny") {
            return Err(format!("Unknown decision: {decision}"));
        }
        let live = self.live.as_ref().ok_or("This chat is not waiting for an answer.")?;
        let pending = {
            let mut p = lock(&live.state);
            if p.done {
                return Err("The turn has already ended.".into());
            }
            p.pending.remove(request_id).ok_or("This request is no longer open.")?
        };
        let line = approval_response_line(request_id, decision, &pending.input);
        if let Err(e) = live.process.write_line(&line) {
            lock(&live.state).pending.insert(request_id.to_string(), pending);
            return Err(e);
        }
        Ok(())
    }

    fn stop_confirmed(&mut self) -> Result<(), String> {
        if let Some(live) = self.live.as_ref() {
            live.state.try_lock().map_err(|_| "The chat output is busy; retry deletion")?.stopping = true;
            live.process.kill_confirmed()?;
        }
        self.live.take();
        Ok(())
    }

    fn stop(&mut self) {
        if let Some(live) = self.live.take() {
            lock(&live.state).stopping = true;
            live.process.kill();
        }
    }
}

impl Drop for ClaudeProvider {
    fn drop(&mut self) {
        self.stop();
    }
}

impl ClaudeProvider {
    fn launch(&self, spec: &Spawn, on_line: impl FnMut(Line) + Send + 'static) -> Result<ChatProcess, String> {
        #[cfg(test)]
        if let Some(t) = &self.test_launch {
            let spec = Spawn {
                exe: &t.exe,
                args: &t.args,
                cwd: Path::new(""),
                env: &[],
                provider: spec.provider,
                thread_id: spec.thread_id,
                profile: None,
            };
            return chat_process::spawn_admitted(&spec, None, on_line);
        }
        chat_process::spawn(spec, on_line)
    }
}

fn see_out(process: Arc<ChatProcess>, state: Arc<Mutex<Parser>>, sink: Sender<Emit>, rx: Receiver<Signal>, grace: Duration) {
    let mut result_at: Option<Instant> = None;
    let mut killed = false;
    loop {
        let next = match result_at {
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
            Some(at) => rx.recv_timeout(grace.saturating_sub(at.elapsed())),
        };
        match next {
            Ok(Signal::Write(line)) => {
                if let Err(e) = process.write_line(&line) {
                    crate::logline(&format!("[chat] claude: control answer not written: {e}"));
                }
            }
            Ok(Signal::ResultSeen) => {
                process.close_stdin();
                result_at = Some(Instant::now());
            }
            Ok(Signal::Closed) | Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) if !killed => {
                killed = true;
                process.kill();
            }
            Err(RecvTimeoutError::Timeout) => break,
        }
    }
    let exited = process.wait(Duration::from_secs(2));
    process.kill();
    let code = exited.or_else(|| process.try_wait()).flatten();
    let (done, interrupted) = {
        let p = lock(&state);
        (p.done, p.cancel_requested || p.stopping)
    };
    if !done {
        let emit = if interrupted {
            Emit::TurnDone { status: TurnStatus::Interrupted, error: None }
        } else {
            Emit::TurnDone { status: TurnStatus::Failed, error: Some(exit_message(code, &process.stderr_tail())) }
        };
        let _ = sink.send(emit);
    }
}

fn exit_message(code: Option<i32>, stderr: &str) -> String {
    let mut message = match code {
        Some(c) => format!("Claude Code exited with code {c} before finishing the turn."),
        None => "Claude Code stopped before finishing the turn.".to_string(),
    };
    let tail = stderr.trim();
    if !tail.is_empty() {
        message.push(' ');
        message.push_str(&clip(tail, STDERR_IN_ERROR));
    }
    message
}


pub(crate) fn build_args(cfg: &ChatThreadConfig, cwd: &Path, native_id: Option<&str>, help_modes: &[String]) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--permission-prompts",
        "host",
        "--permission-mode",
        permission_mode_word(cfg.mode, cfg.plan, help_modes),
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    if cfg.mode == ChatPermissionMode::ReadOnly {
        args.extend(["--allowedTools".to_string(), READ_ONLY_TOOLS.to_string()]);
    }
    args.extend(["--mcp-config".to_string(), mcp_config(cwd), "--strict-mcp-config".to_string()]);
    args.extend(["--append-system-prompt".to_string(), system_prompt(cwd)]);
    if let Some(model) = cfg.model.as_deref().filter(|m| !m.trim().is_empty()) {
        args.extend(["--model".to_string(), model.to_string()]);
    }
    if let Some(effort) = cfg.effort.as_deref().filter(|e| !e.trim().is_empty()) {
        args.extend(["--effort".to_string(), effort.to_string()]);
    }
    if let Some(id) = native_id.filter(|id| !id.trim().is_empty()) {
        args.extend(["--resume".to_string(), id.to_string()]);
    }
    args
}

fn permission_mode_word(mode: ChatPermissionMode, plan: bool, help_modes: &[String]) -> &'static str {
    if plan || mode == ChatPermissionMode::ReadOnly {
        return "plan";
    }
    match mode {
        ChatPermissionMode::Ask => {
            let has = |m: &str| help_modes.iter().any(|h| h == m);
            if !help_modes.is_empty() && !has("manual") && has("default") {
                "default"
            } else {
                "manual"
            }
        }
        ChatPermissionMode::AcceptEdits => "acceptEdits",
        ChatPermissionMode::FullAccess => "bypassPermissions",
        ChatPermissionMode::ReadOnly => "plan",
    }
}

fn help_modes() -> Vec<String> {
    crate::clicaps::cached(PROVIDER, PROVIDER)
        .and_then(|v| {
            v["permissionModes"]
                .as_array()
                .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        })
        .unwrap_or_default()
}

fn mcp_config(cwd: &Path) -> String {
    let mut servers = Map::new();
    if let Ok(text) = std::fs::read_to_string(cwd.join(".mcp.json")) {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            if let Some(entry) = v["mcpServers"][crate::memcfg::SERVER].as_object() {
                servers.insert(crate::memcfg::SERVER.to_string(), Value::Object(entry.clone()));
            }
        }
    }
    json!({ "mcpServers": servers }).to_string()
}

fn system_prompt(cwd: &Path) -> String {
    format!(
        "You are SpaleChat, the chat assistant inside SpaleStudio, working in the folder {}. \
         The person reads your replies as a conversation in a chat pane beside their terminals: \
         answer in Markdown without tables, keep code in fenced blocks, and say plainly what you did or could not do. {}",
        cwd.display(), crate::this_computer::line()
    )
}

fn cached_models(now: i64) -> (Vec<ChatModelChoice>, ModelsSource) {
    let Some(v) = crate::clicaps::chat_capabilities_cached(PROVIDER, PROVIDER) else {
        return (Vec::new(), ModelsSource::None);
    };
    let age = now.saturating_sub(v["checkedAt"].as_i64().unwrap_or(0));
    if age < 0 || age as u64 > crate::clicaps::FRESH_MS {
        return (Vec::new(), ModelsSource::None);
    }
    let models: Vec<ChatModelChoice> = serde_json::from_value(v["models"].clone()).unwrap_or_default();
    if models.is_empty() {
        return (models, ModelsSource::None);
    }
    let source = match v["modelsSource"].as_str() {
        Some("catalogue") => ModelsSource::Catalogue,
        Some("help") => ModelsSource::Help,
        Some("binary") => ModelsSource::Binary,
        _ => ModelsSource::None,
    };
    (models, source)
}


#[cfg(test)]
pub(crate) fn user_message_line(text: &str) -> String {
    json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "text", "text": text }] } }).to_string()
}

pub(crate) fn user_message_with_attachments(text: &str, attachments: &[super::ChatAttachment]) -> Result<String, String> {
    use base64::Engine;
    let mut content = vec![json!({"type":"text","text":text})];
    for attachment in attachments.iter().filter(|a| crate::chat_files::vision_image(a)) {
        let bytes = crate::chat_files::read_attachment(attachment)?;
        content.push(json!({"type":"image","source":{"type":"base64","media_type":attachment.mime_type,"data":base64::engine::general_purpose::STANDARD.encode(bytes)}}));
    }
    Ok(json!({"type":"user","message":{"role":"user","content":content}}).to_string())
}

pub(crate) fn interrupt_line(request_id: &str) -> String {
    json!({ "type": "control_request", "request_id": request_id, "request": { "subtype": "interrupt" } }).to_string()
}

fn approval_response_line(request_id: &str, decision: &str, input: &Value) -> String {
    let response = if decision == "allow" {
        json!({ "behavior": "allow", "updatedInput": input })
    } else {
        json!({ "behavior": "deny", "message": DENY_MESSAGE })
    };
    json!({ "type": "control_response", "response": { "subtype": "success", "request_id": request_id, "response": response } })
        .to_string()
}

fn error_response_line(request_id: &str, error: &str) -> String {
    json!({ "type": "control_response", "response": { "subtype": "error", "request_id": request_id, "error": error } }).to_string()
}


#[derive(Debug, Clone, PartialEq)]
enum Out {
    Emit(Emit),
    Write(String),
    ResultSeen,
    Closed,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum BlockKind {
    Text,
    Thinking,
    ToolUse,
    Ignored,
}

struct Block {
    item_id: String,
    kind: BlockKind,
    tool_id: Option<String>,
    text: String,
    full: bool,
    closed: bool,
}

struct StreamMsg {
    id: String,
    blocks: BTreeMap<u64, Block>,
}

struct ToolInfo {
    item_id: String,
    name: String,
    kind: ChatItemKind,
    title: Option<String>,
    detail: Option<String>,
    subagent: bool,
    /// The call's input as its row showed it while running: a file written or an edit keeps it as its text, so the
    /// row opens on the code (`components/chat/ToolCode.tsx`), not on "The file … has been updated successfully."
    input: Option<String>,
}

/// The tools whose input, not their output, is what their row shows once they succeeded.
fn shows_input(name: &str) -> bool {
    matches!(name, "Write" | "Edit" | "MultiEdit" | "NotebookEdit")
}

struct PendingApproval {
    input: Value,
    card: ChatApproval,
}

struct Parser {
    turn_id: String,
    model_note: bool,
    msg: Option<StreamMsg>,
    /// How many blocks of each message have come whole. Claude Code sends every block of a message as an
    /// `assistant` line of its own, each time from index 0, while the stream counts through the message.
    whole: HashMap<String, usize>,
    /// The tokens of this turn's messages so far, so that they are counted while it runs. The turn's result says them once more.
    spent: ChatUsage,
    messages: usize,
    tools: HashMap<String, ToolInfo>,
    pending: HashMap<String, PendingApproval>,
    notes: usize,
    done: bool,
    cancel_requested: bool,
    stopping: bool,
    image_budget: super::images::ImageBudget,
}

impl Parser {
    fn new(turn_id: &str, model_note: bool) -> Self {
        Self {
            turn_id: turn_id.to_string(),
            model_note,
            msg: None,
            whole: HashMap::new(),
            spent: ChatUsage::default(),
            messages: 0,
            tools: HashMap::new(),
            pending: HashMap::new(),
            notes: 0,
            done: false,
            cancel_requested: false,
            stopping: false,
            image_budget: super::images::ImageBudget::default(),
        }
    }

    fn feed(&mut self, line: Line) -> Vec<Out> {
        self.image_budget.next_frame();
        let mut out = Vec::new();
        match line {
            Line::Closed => out.push(Out::Closed),
            Line::Dropped(message) => self.note(&mut out, &message),
            Line::Text(text) => {
                let trimmed = text.trim();
                if trimmed.is_empty() {
                    return out;
                }
                match serde_json::from_str::<Value>(trimmed) {
                    Ok(v) if v.is_object() => self.event(&mut out, &v),
                    _ => self.note(&mut out, &format!("Claude Code wrote: {}", clip(trimmed, NOTE_BYTES))),
                }
            }
        }
        let mut notice = false;
        for event in &mut out {
            if let Out::Emit(Emit::Item(item)) = event {
                notice |= self.image_budget.retain(&mut item.received_images);
            }
        }
        if notice { self.note(&mut out, super::images::BUDGET_NOTE); }
        out
    }

    fn event(&mut self, out: &mut Vec<Out>, v: &Value) {
        match v["type"].as_str().unwrap_or("") {
            "system" => self.system(out, v),
            "stream_event" => self.stream(out, &v["event"]),
            "assistant" => self.assistant(out, v),
            "user" => self.user(out, v),
            "result" => self.result(out, v),
            "control_request" => self.control_request(out, v),
            "control_response" => {
                if v["response"]["subtype"] == "error" {
                    let error = v["response"]["error"].as_str().unwrap_or("unknown error");
                    self.note(out, &format!("Claude Code refused a request: {error}"));
                }
            }
            "control_cancel_request" => {
                if let Some(id) = v["request_id"].as_str() {
                    self.withdraw(out, id);
                }
            }
            "rate_limit_event" => {
                let info = &v["rate_limit_info"];
                if let Some(status) = info["status"].as_str().filter(|s| *s != "allowed") {
                    let window = info["rateLimitType"]
                        .as_str()
                        .map(|w| format!(" ({})", w.replace('_', "-")))
                        .unwrap_or_default();
                    let resets = info["resetsAt"]
                        .as_i64()
                        .map(|at| at - crate::core::now_ms() / 1000)
                        .filter(|secs| *secs > 0)
                        .map(|secs| format!("; resets in {} min", (secs + 59) / 60))
                        .unwrap_or_default();
                    self.note(out, &format!("Rate limit {status}{window}{resets}"));
                }
            }
            "auth_status" => {
                if let Some(error) = v["error"].as_str().filter(|e| !e.is_empty()) {
                    self.note(out, &format!("Sign-in: {error}"));
                }
            }
            "elicitation" => self.note(out, "Claude Code asked for input an MCP server wants; this chat cannot provide it."),
            "keep_alive" | "tool_progress" | "tool_use_summary" | "status" | "hook_started" | "hook_response"
            | "hook_progress" | "task_started" | "task_progress" | "task_notification" | "prompt_suggestion"
            | "elicitation_complete" => {}
            other => self.note(out, &format!("Unhandled Claude Code event: {}", clip(other, 80))),
        }
    }

    fn system(&mut self, out: &mut Vec<Out>, v: &Value) {
        let subtype = v["subtype"].as_str().unwrap_or("");
        match subtype {
            "init" => {
                if let Some(id) = v["session_id"].as_str().filter(|s| !s.is_empty()) {
                    out.push(Out::Emit(Emit::NativeId(id.to_string())));
                }
                if self.model_note {
                    self.model_note = false;
                    if let Some(model) = v["model"].as_str().filter(|m| !m.is_empty()) {
                        self.note(out, &format!("Model: {model}"));
                    }
                }
            }
            "turn_starting" | "turn_duration" | "post_turn_summary" | "thinking_tokens" | "hook_started"
            | "hook_response" | "hook_progress" | "task_started" | "task_progress" | "task_notification" => {}
            "status" => {
                if let Some(status) = v["status"].as_str().filter(|s| !s.is_empty()) {
                    const PROGRESS: [&str; 7] = ["requesting", "streaming", "working", "thinking", "waiting", "queued", "running"];
                    if !PROGRESS.contains(&status.to_ascii_lowercase().as_str()) {
                        self.note(out, &format!("{}…", humanize(status)));
                    }
                }
            }
            _ => {
                let text = system_note(subtype, v);
                self.note(out, &text);
            }
        }
    }

    fn note(&mut self, out: &mut Vec<Out>, text: &str) {
        self.notes += 1;
        if self.notes > NOTE_LIMIT {
            if self.notes == NOTE_LIMIT + 1 {
                let id = format!("note-{}-{}", self.turn_id, self.notes);
                let item = ChatItem::new(id, ChatItemKind::Note, "Further notices from Claude Code in this turn are not shown.");
                out.push(Out::Emit(Emit::Item(item)));
            }
            return;
        }
        let id = format!("note-{}-{}", self.turn_id, self.notes);
        out.push(Out::Emit(Emit::Item(ChatItem::new(id, ChatItemKind::Note, clip(text, NOTE_BYTES)))));
    }

    fn synthetic_msg_id(&mut self) -> String {
        self.messages += 1;
        format!("{}-m{}", self.turn_id, self.messages)
    }

    fn stream(&mut self, out: &mut Vec<Out>, ev: &Value) {
        match ev["type"].as_str().unwrap_or("") {
            "message_start" => {
                self.close_open_blocks(out);
                let id = match ev["message"]["id"].as_str().filter(|s| !s.is_empty()) {
                    Some(id) => {
                        self.messages += 1;
                        id.to_string()
                    }
                    None => self.synthetic_msg_id(),
                };
                self.msg = Some(StreamMsg { id, blocks: BTreeMap::new() });
                let usage = &ev["message"]["usage"];
                self.spent.input_tokens += ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].iter().filter_map(|key| usage[*key].as_i64()).sum::<i64>();
            }
            "message_delta" => {
                if let Some(wrote) = ev["usage"]["output_tokens"].as_i64().filter(|n| *n > 0) {
                    self.spent.output_tokens += wrote;
                    out.push(Out::Emit(Emit::Usage(self.spent)));
                }
            }
            "content_block_start" => {
                let index = ev["index"].as_u64().unwrap_or(0);
                let cb = &ev["content_block"];
                if self.msg.is_none() {
                    let id = self.synthetic_msg_id();
                    self.msg = Some(StreamMsg { id, blocks: BTreeMap::new() });
                }
                let Some(msg) = self.msg.as_mut() else { return };
                let block = match cb["type"].as_str().unwrap_or("") {
                    "text" => {
                        let item_id = format!("{}-text-{index}", msg.id);
                        let text = cb["text"].as_str().unwrap_or("");
                        let mut item = ChatItem::new(&item_id, ChatItemKind::Assistant, text);
                        item.streaming = true;
                        out.push(Out::Emit(Emit::Item(item)));
                        Block { item_id, kind: BlockKind::Text, tool_id: None, text: text.to_string(), full: false, closed: false }
                    }
                    "thinking" => {
                        let item_id = format!("{}-think-{index}", msg.id);
                        let text = cb["thinking"].as_str().unwrap_or("");
                        let mut item = ChatItem::new(&item_id, ChatItemKind::Reasoning, text);
                        item.streaming = true;
                        out.push(Out::Emit(Emit::Item(item)));
                        Block { item_id, kind: BlockKind::Thinking, tool_id: None, text: text.to_string(), full: false, closed: false }
                    }
                    "tool_use" | "server_tool_use" | "mcp_tool_use" => {
                        let tool_id = match cb["id"].as_str().filter(|s| !s.is_empty()) {
                            Some(id) => id.to_string(),
                            None => format!("{}-tool-{index}", msg.id),
                        };
                        let name = cb["name"].as_str().filter(|s| !s.is_empty()).unwrap_or("tool");
                        let info = ToolInfo {
                            item_id: format!("tool-{tool_id}"),
                            name: name.to_string(),
                            kind: tool_kind(name),
                            title: Some(name.to_string()),
                            detail: None,
                            subagent: false,
                            input: None,
                        };
                        let mut item = tool_item(&info, String::new(), ChatItemStatus::InProgress);
                        item.streaming = true;
                        out.push(Out::Emit(Emit::Item(item)));
                        let block = Block {
                            item_id: info.item_id.clone(),
                            kind: BlockKind::ToolUse,
                            tool_id: Some(tool_id.clone()),
                            text: String::new(),
                            full: false,
                            closed: false,
                        };
                        self.tools.insert(tool_id, info);
                        block
                    }
                    _ => Block { item_id: String::new(), kind: BlockKind::Ignored, tool_id: None, text: String::new(), full: true, closed: true },
                };
                msg.blocks.insert(index, block);
            }
            "content_block_delta" => {
                let index = ev["index"].as_u64().unwrap_or(0);
                let delta = &ev["delta"];
                let kind = delta["type"].as_str().unwrap_or("");
                let piece = match kind {
                    "text_delta" => delta["text"].as_str(),
                    "thinking_delta" => delta["thinking"].as_str(),
                    "input_json_delta" => delta["partial_json"].as_str(),
                    _ => None,
                };
                let Some(piece) = piece.filter(|p| !p.is_empty()) else { return };
                if !self.msg.as_ref().is_some_and(|m| m.blocks.contains_key(&index)) {
                    let block_kind = match kind {
                        "text_delta" => BlockKind::Text,
                        "thinking_delta" => BlockKind::Thinking,
                        _ => return,
                    };
                    if self.msg.is_none() {
                        let id = self.synthetic_msg_id();
                        self.msg = Some(StreamMsg { id, blocks: BTreeMap::new() });
                    }
                    let Some(msg) = self.msg.as_mut() else { return };
                    let (word, item_kind) = match block_kind {
                        BlockKind::Text => ("text", ChatItemKind::Assistant),
                        _ => ("think", ChatItemKind::Reasoning),
                    };
                    let item_id = format!("{}-{word}-{index}", msg.id);
                    let mut item = ChatItem::new(&item_id, item_kind, "");
                    item.streaming = true;
                    out.push(Out::Emit(Emit::Item(item)));
                    msg.blocks.insert(
                        index,
                        Block { item_id, kind: block_kind, tool_id: None, text: String::new(), full: false, closed: false },
                    );
                }
                let Some(block) = self.msg.as_mut().and_then(|m| m.blocks.get_mut(&index)) else { return };
                if block.kind == BlockKind::Ignored || block.full {
                    return;
                }
                let limit = if block.kind == BlockKind::ToolUse { TOOL_TEXT_BYTES } else { TEXT_BYTES };
                if block.text.len() + piece.len() > limit {
                    block.full = true;
                    return;
                }
                block.text.push_str(piece);
                out.push(Out::Emit(Emit::Delta { item_id: block.item_id.clone(), text: piece.to_string() }));
            }
            "content_block_stop" => {
                let index = ev["index"].as_u64().unwrap_or(0);
                let Some(msg) = self.msg.as_mut() else { return };
                let Some(block) = msg.blocks.get_mut(&index) else { return };
                if block.closed { return; }
                block.closed = true;
                if let Some(item) = closed_item(block, &mut self.tools) {
                    out.push(Out::Emit(Emit::Item(item)));
                }
            }
            _ => {}
        }
    }

    fn close_open_blocks(&mut self, out: &mut Vec<Out>) {
        let Some(msg) = self.msg.take() else { return };
        for block in msg.blocks.values() {
            if !block.closed {
                if let Some(item) = closed_item(block, &mut self.tools) {
                    out.push(Out::Emit(Emit::Item(item)));
                }
            }
        }
    }

    fn assistant(&mut self, out: &mut Vec<Out>, v: &Value) {
        let message = &v["message"];
        let mid = match message["id"].as_str().filter(|s| !s.is_empty()) {
            Some(id) => id.to_string(),
            None => self.synthetic_msg_id(),
        };
        let subagent = v["parent_tool_use_id"].as_str().is_some();
        let is_error = v.get("error").is_some_and(|e| !e.is_null()) || message["isApiErrorMessage"] == true;
        let streamed = match self.msg.take() {
            // A subagent's message comes while the chat's own one may still be streaming.
            Some(m) if subagent && m.id != mid => {
                self.msg = Some(m);
                None
            }
            Some(m) if m.id == mid || m.id.starts_with(&self.turn_id) => Some(m),
            Some(m) => {
                self.msg = Some(m);
                self.close_open_blocks(out);
                None
            }
            None => None,
        };
        let content: Vec<Value> = message["content"].as_array().cloned().unwrap_or_default();
        let before = self.whole.get(&mid).copied().unwrap_or(0);
        self.whole.insert(mid.clone(), before + content.len());
        for (i, block) in content.iter().enumerate() {
            let i = before + i;
            let streamed_id = streamed.as_ref().and_then(|m| m.blocks.get(&(i as u64))).map(|b| b.item_id.clone());
            match block["type"].as_str().unwrap_or("") {
                "text" => {
                    let id = streamed_id.unwrap_or_else(|| format!("{mid}-text-{i}"));
                    let text = clip(block["text"].as_str().unwrap_or(""), TEXT_BYTES);
                    let mut item = ChatItem::new(id, if is_error { ChatItemKind::Error } else { ChatItemKind::Assistant }, text);
                    if is_error {
                        item.status = Some(ChatItemStatus::Failed);
                    }
                    out.push(Out::Emit(Emit::Item(item)));
                }
                "image" => {
                    if let Some(image) = super::images::claude_block(block) {
                        let id = streamed_id.unwrap_or_else(|| format!("{mid}-image-{i}"));
                        let mut item = ChatItem::new(id, ChatItemKind::Assistant, "");
                        item.received_images.push(image);
                        out.push(Out::Emit(Emit::Item(item)));
                    }
                }
                "thinking" => {
                    let id = streamed_id.unwrap_or_else(|| format!("{mid}-think-{i}"));
                    let text = clip(block["thinking"].as_str().unwrap_or(""), TEXT_BYTES);
                    out.push(Out::Emit(Emit::Item(ChatItem::new(id, ChatItemKind::Reasoning, text))));
                }
                "tool_use" | "server_tool_use" | "mcp_tool_use" => {
                    let tool_id = match block["id"].as_str().filter(|s| !s.is_empty()) {
                        Some(id) => id.to_string(),
                        None => format!("{mid}-tool-{i}"),
                    };
                    let name = block["name"].as_str().filter(|s| !s.is_empty()).unwrap_or("tool");
                    let input = &block["input"];
                    let (title, detail) = describe(name, input);
                    let text = if input.is_null() { String::new() } else { clip(&pretty(input), TOOL_TEXT_BYTES) };
                    let info = ToolInfo {
                        item_id: format!("tool-{tool_id}"),
                        name: name.to_string(),
                        kind: tool_kind(name),
                        title,
                        detail,
                        subagent: subagent || self.tools.get(&tool_id).is_some_and(|t| t.subagent),
                        input: (!text.is_empty()).then(|| text.clone()),
                    };
                    out.push(Out::Emit(Emit::Item(tool_item(&info, text, ChatItemStatus::InProgress))));
                    self.tools.insert(tool_id, info);
                }
                "web_search_tool_result" | "web_fetch_tool_result" | "mcp_tool_result" => {
                    self.tool_result(out, block);
                }
                _ => {}
            }
        }
        if let Some(mut m) = streamed {
            for (index, block) in m.blocks.iter_mut() {
                if (*index as usize) < before + content.len() { block.closed = true; }
            }
            // The rest of this message is still streaming: the next block goes on under the same message.
            if m.id == mid { self.msg = Some(m); return; }
            for block in m.blocks.values().filter(|block| !block.closed) {
                if let Some(item) = closed_item(block, &mut self.tools) {
                    out.push(Out::Emit(Emit::Item(item)));
                }
            }
        }
    }

    fn user(&mut self, out: &mut Vec<Out>, v: &Value) {
        let Some(blocks) = v["message"]["content"].as_array() else { return };
        for block in blocks {
            if block["type"] == "tool_result" {
                self.tool_result(out, block);
            }
        }
    }

    fn tool_result(&mut self, out: &mut Vec<Out>, block: &Value) {
        let tool_id = block["tool_use_id"].as_str().unwrap_or("");
        let is_error = block["is_error"].as_bool().unwrap_or(false);
        let (text, truncated) = tail(&tool_result_text(&block["content"]), TOOL_TEXT_BYTES);
        let status = if is_error { ChatItemStatus::Failed } else { ChatItemStatus::Completed };
        let mut item = match self.tools.get(tool_id) {
            Some(info) => {
                let text = match &info.input {
                    Some(input) if !is_error && shows_input(&info.name) => input.clone(),
                    _ => text,
                };
                let mut item = tool_item(info, text, status);
                if truncated {
                    item.detail = Some(match &item.detail {
                        Some(d) if !d.is_empty() => format!("{d} · {TRUNCATED}"),
                        _ => TRUNCATED.to_string(),
                    });
                }
                item
            }
            None => {
                let mut item = ChatItem::new(format!("tool-{tool_id}"), ChatItemKind::Tool, text);
                item.status = Some(status);
                if truncated {
                    item.detail = Some(TRUNCATED.to_string());
                }
                item
            }
        };
        item.received_images = super::images::claude_blocks(&block["content"]);
        out.push(Out::Emit(Emit::Item(item)));
    }

    fn result(&mut self, out: &mut Vec<Out>, v: &Value) {
        self.close_open_blocks(out);
        let usage = &v["usage"];
        let n = |key: &str| usage[key].as_i64().unwrap_or(0);
        out.push(Out::Emit(Emit::Usage(ChatUsage {
            input_tokens: n("input_tokens") + n("cache_creation_input_tokens") + n("cache_read_input_tokens"),
            output_tokens: n("output_tokens"),
            cost_usd: v["total_cost_usd"].as_f64(),
        })));
        let subtype = v["subtype"].as_str().unwrap_or("");
        let is_error = v["is_error"].as_bool().unwrap_or(false) || (!subtype.is_empty() && subtype != "success");
        let (status, error) = if self.cancel_requested || self.stopping {
            (TurnStatus::Interrupted, None)
        } else if is_error {
            (TurnStatus::Failed, Some(result_error(subtype, v)))
        } else {
            (TurnStatus::Completed, None)
        };
        self.done = true;
        self.pending.clear();
        out.push(Out::Emit(Emit::TurnDone { status, error }));
        out.push(Out::ResultSeen);
    }

    fn control_request(&mut self, out: &mut Vec<Out>, v: &Value) {
        let Some(request_id) = v["request_id"].as_str().filter(|s| !s.is_empty()) else { return };
        let request = &v["request"];
        let subtype = request["subtype"].as_str().unwrap_or("");
        if subtype != "can_use_tool" {
            out.push(Out::Write(error_response_line(request_id, &format!("{subtype} is not supported by SpaleChat"))));
            self.note(out, &format!("Claude Code asked for {} — SpaleChat cannot answer it.", humanize(subtype)));
            return;
        }
        let name = request["tool_name"].as_str().filter(|s| !s.is_empty()).unwrap_or("tool");
        let display = request["display_name"].as_str().filter(|s| !s.is_empty()).unwrap_or(name);
        let input = request["input"].clone();
        let (kind, summary, mut detail) = approval_of(name, &input);
        if let Some(description) = request["description"].as_str().filter(|d| !d.trim().is_empty()) {
            let description = clip(&first_line(description), TITLE_CHARS);
            detail = Some(match detail {
                Some(d) if !d.is_empty() && d != description => format!("{description}\n{d}"),
                _ => description,
            });
        }
        if let Some(blocked) = request["blocked_path"].as_str().filter(|b| !b.is_empty()) {
            let line = format!("Outside the working folder: {blocked}");
            detail = Some(match detail {
                Some(d) if !d.is_empty() => format!("{d}\n{line}"),
                _ => line,
            });
        }
        let card = ChatApproval {
            request_id: request_id.to_string(),
            kind,
            summary,
            detail: detail.map(|d| clip(&d, DETAIL_BYTES)),
            options: vec![
                ChatApprovalOption { id: "allow".into(), label: "Allow once".into(), detail: None, destructive: None },
                ChatApprovalOption { id: "deny".into(), label: "Deny".into(), detail: None, destructive: None },
            ],
            decision: None,
        };
        let mut item = ChatItem::new(format!("approval-{request_id}"), ChatItemKind::Approval, "");
        item.title = Some(display.to_string());
        item.approval = Some(card.clone());
        self.pending.insert(request_id.to_string(), PendingApproval { input, card });
        out.push(Out::Emit(Emit::Approval(item)));
    }

    fn withdraw(&mut self, out: &mut Vec<Out>, request_id: &str) {
        let Some(pending) = self.pending.remove(request_id) else { return };
        let mut card = pending.card;
        card.decision = Some("withdrawn".into());
        let mut item = ChatItem::new(format!("approval-{request_id}"), ChatItemKind::Approval, "");
        item.approval = Some(card);
        out.push(Out::Emit(Emit::Item(item)));
    }
}

fn closed_item(block: &Block, tools: &mut HashMap<String, ToolInfo>) -> Option<ChatItem> {
    match block.kind {
        BlockKind::Text => Some(ChatItem::new(&block.item_id, ChatItemKind::Assistant, &block.text)),
        BlockKind::Thinking => Some(ChatItem::new(&block.item_id, ChatItemKind::Reasoning, &block.text)),
        BlockKind::ToolUse => {
            let tool = tools.get_mut(block.tool_id.as_deref()?)?;
            let input: Value = serde_json::from_str(&block.text).unwrap_or(Value::Null);
            let text = if input.is_null() {
                block.text.clone()
            } else {
                let (title, detail) = describe(&tool.name, &input);
                tool.title = title;
                tool.detail = detail;
                let text = clip(&pretty(&input), TOOL_TEXT_BYTES);
                tool.input = Some(text.clone());
                text
            };
            Some(tool_item(tool, text, ChatItemStatus::InProgress))
        }
        BlockKind::Ignored => None,
    }
}

fn tool_item(tool: &ToolInfo, text: String, status: ChatItemStatus) -> ChatItem {
    let mut item = ChatItem::new(&tool.item_id, tool.kind, text);
    item.title = tool.title.clone();
    item.detail = match (&tool.detail, tool.subagent) {
        (Some(d), true) => Some(format!("subagent · {d}")),
        (None, true) => Some("subagent".into()),
        (d, false) => d.clone(),
    };
    item.status = Some(status);
    item
}

fn tool_kind(name: &str) -> ChatItemKind {
    match name {
        "Bash" | "PowerShell" => ChatItemKind::Command,
        _ => ChatItemKind::Tool,
    }
}

fn describe(name: &str, input: &Value) -> (Option<String>, Option<String>) {
    match tool_kind(name) {
        ChatItemKind::Command => {
            let title = str_field(input, &["command"])
                .map(|c| clip(&first_line(c), TITLE_CHARS))
                .unwrap_or_else(|| name.to_string());
            (Some(title), str_field(input, &["description"]).map(|d| clip(&first_line(d), TITLE_CHARS)))
        }
        _ => (Some(name.to_string()), input_summary(name, input)),
    }
}

fn str_field<'a>(input: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|k| input[*k].as_str().filter(|s| !s.trim().is_empty()))
}

fn input_summary(name: &str, input: &Value) -> Option<String> {
    let text = match name {
        "Edit" | "MultiEdit" | "Write" | "Read" | "NotebookEdit" => {
            str_field(input, &["file_path", "notebook_path", "path"]).map(str::to_string)
        }
        "Glob" | "Grep" => str_field(input, &["pattern"]).map(|p| match str_field(input, &["path"]) {
            Some(path) => format!("{p} in {path}"),
            None => p.to_string(),
        }),
        "WebFetch" => str_field(input, &["url"]).map(str::to_string),
        "WebSearch" => str_field(input, &["query"]).map(str::to_string),
        "Agent" | "Task" => str_field(input, &["description", "prompt"]).map(str::to_string),
        "Skill" => str_field(input, &["skill", "name"]).map(str::to_string),
        "TodoWrite" => input["todos"].as_array().map(|t| format!("{} tasks", t.len())),
        _ => match input {
            Value::Object(map) => map
                .values()
                .find_map(|v| v.as_str().filter(|s| !s.trim().is_empty()))
                .map(str::to_string)
                .or_else(|| (!map.is_empty()).then(|| compact(input))),
            _ => None,
        },
    };
    text.map(|t| clip(&first_line(&t), TITLE_CHARS))
}

fn approval_of(name: &str, input: &Value) -> (ChatApprovalKind, String, Option<String>) {
    let head = |s: &str| clip(&first_line(s), SUMMARY_CHARS);
    match name {
        "Bash" | "PowerShell" => {
            let command = str_field(input, &["command"]).unwrap_or("");
            let summary = if command.is_empty() { format!("Run a {name} command") } else { format!("Run `{}`", head(command)) };
            (ChatApprovalKind::Command, summary, (!command.is_empty()).then(|| clip(command, DETAIL_BYTES)))
        }
        "Edit" | "MultiEdit" | "NotebookEdit" => {
            let path = str_field(input, &["file_path", "notebook_path"]).unwrap_or("a file");
            let mut detail = Vec::new();
            if let Some(old) = str_field(input, &["old_string"]) {
                detail.push(format!("- {}", clip(old, 600)));
            }
            if let Some(new) = str_field(input, &["new_string", "new_source"]) {
                detail.push(format!("+ {}", clip(new, 600)));
            }
            if let Some(edits) = input["edits"].as_array() {
                detail.push(format!("{} edits", edits.len()));
            }
            (ChatApprovalKind::FileChange, format!("Edit {path}"), (!detail.is_empty()).then(|| detail.join("\n")))
        }
        "Write" => {
            let path = str_field(input, &["file_path"]).unwrap_or("a file");
            (ChatApprovalKind::FileChange, format!("Write {path}"), str_field(input, &["content"]).map(|c| clip(c, DETAIL_BYTES)))
        }
        "AskUserQuestion" => {
            let detail = input["questions"]
                .as_array()
                .map(|qs| qs.iter().filter_map(|q| q["question"].as_str()).collect::<Vec<_>>().join("\n"))
                .filter(|d| !d.is_empty())
                .or_else(|| str_field(input, &["question", "prompt"]).map(str::to_string));
            (ChatApprovalKind::Question, "Answer a question".into(), detail.map(|d| clip(&d, DETAIL_BYTES)))
        }
        "Read" => (ChatApprovalKind::Tool, format!("Read {}", str_field(input, &["file_path"]).map(head).unwrap_or_else(|| "a file".into())), None),
        "Glob" | "Grep" => {
            let what = input_summary(name, input).unwrap_or_else(|| "files".into());
            (ChatApprovalKind::Tool, format!("Search {}", head(&what)), None)
        }
        "WebFetch" => (ChatApprovalKind::Tool, format!("Fetch {}", str_field(input, &["url"]).map(head).unwrap_or_else(|| "a page".into())), None),
        "WebSearch" => (ChatApprovalKind::Tool, format!("Search the web for {}", str_field(input, &["query"]).map(head).unwrap_or_default()), None),
        "Agent" | "Task" => {
            let what = str_field(input, &["description", "prompt"]).map(head).unwrap_or_default();
            (ChatApprovalKind::Tool, format!("Run an agent: {what}"), str_field(input, &["prompt"]).map(|p| clip(p, DETAIL_BYTES)))
        }
        "Skill" => (ChatApprovalKind::Tool, format!("Use skill {}", str_field(input, &["skill", "name"]).map(head).unwrap_or_default()), None),
        _ => {
            let summary = match name.strip_prefix("mcp__").map(|rest| rest.split_once("__")) {
                Some(Some((server, tool))) => format!("Use {tool} from {server}"),
                _ => format!("Use {name}"),
            };
            let detail = match input {
                Value::Object(map) if !map.is_empty() => Some(clip(&pretty(input), DETAIL_BYTES)),
                _ => None,
            };
            (ChatApprovalKind::Tool, summary, detail)
        }
    }
}

fn tool_result_text(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .map(|b| match b["type"].as_str() {
                Some("text") => b["text"].as_str().unwrap_or("").to_string(),
                Some("image") => "[image]".to_string(),
                _ => compact(b),
            })
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Null => String::new(),
        other => compact(other),
    }
}

fn result_error(subtype: &str, v: &Value) -> String {
    if let Some(text) = v["result"].as_str().filter(|s| !s.trim().is_empty()) {
        return clip(text.trim(), NOTE_BYTES);
    }
    if let Some(errors) = v["errors"].as_array() {
        let joined: Vec<String> = errors
            .iter()
            .map(|e| match e {
                Value::String(s) => s.clone(),
                other => other["message"].as_str().map(str::to_string).unwrap_or_else(|| compact(other)),
            })
            .filter(|s| !s.is_empty())
            .collect();
        if !joined.is_empty() {
            return clip(&joined.join("; "), NOTE_BYTES);
        }
    }
    match subtype {
        "error_max_turns" => "Claude Code stopped at its maximum number of turns.".into(),
        "error_max_budget_usd" => "Claude Code stopped at the spending limit.".into(),
        "error_during_execution" => "Claude Code hit an error while working.".into(),
        "error_max_structured_output_retries" => "Claude Code could not produce the requested output shape.".into(),
        other => format!("Claude Code ended the turn with {other}."),
    }
}

fn system_note(subtype: &str, v: &Value) -> String {
    let skip = ["type", "subtype", "session_id", "uuid", "parent_tool_use_id", "timestamp"];
    let mut parts = Vec::new();
    if let Some(map) = v.as_object() {
        for (key, value) in map {
            if skip.contains(&key.as_str()) {
                continue;
            }
            match value {
                Value::String(s) if !s.is_empty() => parts.push(format!("{key}: {s}")),
                Value::Number(n) => parts.push(format!("{key}: {n}")),
                Value::Bool(b) => parts.push(format!("{key}: {b}")),
                Value::Object(_) | Value::Array(_) => parts.push(format!("{key}: {}", clip(&compact(value), 400))),
                _ => {}
            }
        }
    }
    let head = humanize(subtype);
    if parts.is_empty() {
        head
    } else {
        format!("{head} — {}", parts.join(" · "))
    }
}

fn humanize(word: &str) -> String {
    let spaced = word.replace('_', " ");
    let mut chars = spaced.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

fn compact(v: &Value) -> String {
    serde_json::to_string(v).unwrap_or_default()
}

fn pretty(v: &Value) -> String {
    serde_json::to_string_pretty(v).unwrap_or_default()
}

fn first_line(s: &str) -> String {
    let mut lines = s.lines();
    let first = lines.next().unwrap_or("").trim();
    if lines.any(|l| !l.trim().is_empty()) {
        format!("{first} …")
    } else {
        first.to_string()
    }
}

fn char_floor(s: &str, at: usize) -> usize {
    let mut i = at.min(s.len());
    while i > 0 && !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

fn clip(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let cut = char_floor(s, max.saturating_sub("…".len()));
    format!("{}…", &s[..cut])
}

fn tail(s: &str, max: usize) -> (String, bool) {
    if s.len() <= max {
        return (s.to_string(), false);
    }
    let keep = max.saturating_sub("…".len());
    let mut start = s.len() - keep;
    while start < s.len() && !s.is_char_boundary(start) {
        start += 1;
    }
    (format!("…{}", &s[start..]), true)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TURN: &str = "turn-1";
    const FIXTURE: &str = include_str!("fixtures/claude-turn.jsonl");

    fn config(mode: ChatPermissionMode, plan: bool) -> ChatThreadConfig {
        ChatThreadConfig { provider: "claude".into(), cwd: "D:/projects/demo".into(), model: None, effort: None, mode, plan }
    }

    fn feed_all(parser: &mut Parser, lines: &str) -> Vec<Out> {
        lines.lines().filter(|l| !l.trim().is_empty()).flat_map(|l| parser.feed(Line::Text(l.to_string()))).collect()
    }

    fn items(outs: &[Out]) -> Vec<&ChatItem> {
        outs.iter()
            .filter_map(|o| match o {
                Out::Emit(Emit::Item(i)) | Out::Emit(Emit::Approval(i)) => Some(i),
                _ => None,
            })
            .collect()
    }

    fn last_item<'a>(outs: &'a [Out], id: &str) -> &'a ChatItem {
        items(outs).into_iter().filter(|i| i.id == id).last().unwrap_or_else(|| panic!("no item {id}"))
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spale-chat-claude-{name}-{}", crate::core::new_uuid()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn remove_scratch(dir: PathBuf) {
        let canon = dir.canonicalize().unwrap();
        let temp = std::env::temp_dir().canonicalize().unwrap();
        assert!(canon.starts_with(temp) && canon.file_name().unwrap().to_string_lossy().starts_with("spale-chat-claude-"));
        let _ = std::fs::remove_dir_all(canon);
    }

    #[test]
    fn args_follow_the_mode_map_and_the_thread_settings() {
        let cwd = Path::new("D:/projects/demo");
        let none: Vec<String> = vec![];
        let args = build_args(&config(ChatPermissionMode::Ask, false), cwd, None, &none);
        let prefix: Vec<&str> = vec![
            "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
            "--include-partial-messages", "--permission-prompts", "host", "--permission-mode", "manual",
            "--mcp-config",
        ];
        assert_eq!(&args[..prefix.len()], prefix.as_slice(), "{args:?}");
        assert_eq!(args[prefix.len() + 1], "--strict-mcp-config");
        assert_eq!(args[prefix.len() + 2], "--append-system-prompt");
        let prompt = &args[prefix.len() + 3];
        assert!(prompt.contains("SpaleChat") && prompt.contains("SpaleStudio") && prompt.contains("D:/projects/demo") && prompt.contains("without tables"), "{prompt}");
        assert_eq!(args.len(), prefix.len() + 4, "no model, effort or resume unless set: {args:?}");
        let mcp: Value = serde_json::from_str(&args[prefix.len()]).unwrap();
        assert_eq!(mcp, json!({ "mcpServers": {} }), "a folder without .mcp.json gets no servers");

        let word = |mode, plan, help: &[&str]| {
            let help: Vec<String> = help.iter().map(|s| s.to_string()).collect();
            let a = build_args(&config(mode, plan), cwd, None, &help);
            let at = a.iter().position(|x| x == "--permission-mode").unwrap();
            (a[at + 1].clone(), a.iter().position(|x| x == "--allowedTools").map(|p| a[p + 1].clone()))
        };
        assert_eq!(word(ChatPermissionMode::Ask, false, &["acceptEdits", "auto", "bypassPermissions", "manual", "dontAsk", "plan"]), ("manual".into(), None));
        assert_eq!(word(ChatPermissionMode::Ask, false, &["acceptEdits", "default", "plan"]).0, "default", "an older help without manual falls back to default");
        assert_eq!(word(ChatPermissionMode::Ask, false, &["acceptEdits", "plan"]).0, "manual", "a help naming neither keeps this build's word");
        assert_eq!(word(ChatPermissionMode::AcceptEdits, false, &[]).0, "acceptEdits");
        assert_eq!(word(ChatPermissionMode::FullAccess, false, &[]).0, "bypassPermissions");
        assert_eq!(word(ChatPermissionMode::ReadOnly, false, &[]), ("plan".into(), Some("Read,Glob,Grep".into())));
        assert_eq!(word(ChatPermissionMode::FullAccess, true, &[]), ("plan".into(), None), "Plan wins over the mode");
        assert_eq!(word(ChatPermissionMode::Ask, true, &[]).0, "plan");

        let mut cfg = config(ChatPermissionMode::AcceptEdits, false);
        cfg.model = Some("opus".into());
        cfg.effort = Some("high".into());
        let a = build_args(&cfg, cwd, Some("9d2f7d2e-0c1a-4a8e-9a1b-3c5e7f9a1b2c"), &none);
        let tail: Vec<&str> = a[a.len() - 6..].iter().map(String::as_str).collect();
        assert_eq!(tail, ["--model", "opus", "--effort", "high", "--resume", "9d2f7d2e-0c1a-4a8e-9a1b-3c5e7f9a1b2c"]);
        cfg.model = Some("  ".into());
        cfg.effort = None;
        let a = build_args(&cfg, cwd, Some(""), &none);
        assert!(!a.iter().any(|x| x == "--model" || x == "--effort" || x == "--resume"), "blank settings pass no flag: {a:?}");
    }

    #[test]
    fn the_mcp_config_carries_only_the_memory_server() {
        let dir = scratch("mcp");
        std::fs::write(
            dir.join(".mcp.json"),
            r#"{"mcpServers":{"their-browser":{"command":"node","args":["x.js"]},"spale-memory":{"type":"stdio","command":"C:\\Spale\\spale-shell.exe","args":["--mcp-memory","--cwd","D:\\projects\\demo","--agent","claude-code"]}},"other":1}"#,
        )
        .unwrap();
        let v: Value = serde_json::from_str(&mcp_config(&dir)).unwrap();
        let servers = v["mcpServers"].as_object().unwrap();
        assert_eq!(servers.len(), 1, "{v}");
        assert_eq!(v["mcpServers"]["spale-memory"]["type"], "stdio");
        assert_eq!(v["mcpServers"]["spale-memory"]["command"], "C:\\Spale\\spale-shell.exe");
        assert_eq!(v["mcpServers"]["spale-memory"]["args"][4], "claude-code");
        std::fs::write(dir.join(".mcp.json"), "not json").unwrap();
        assert_eq!(serde_json::from_str::<Value>(&mcp_config(&dir)).unwrap(), json!({ "mcpServers": {} }));
        remove_scratch(dir);
    }

    #[cfg(windows)]
    #[test]
    fn the_argv_survives_windows_command_line_quoting() {
        let Some(node) = crate::toolchain::locate_cli("node").filter(|p| p.extension().is_some_and(|e| e == "exe")) else {
            eprintln!("node not installed; argv quoting not checked here");
            return;
        };
        let dir = scratch("argv");
        std::fs::write(
            dir.join(".mcp.json"),
            r#"{"mcpServers":{"spale-memory":{"type":"stdio","command":"C:\\Spale Studio\\spale-shell.exe","args":["--mcp-memory","--cwd","D:\\projects\\demo \"quoted\"","--agent","claude-code"]}}}"#,
        )
        .unwrap();
        let mut cfg = config(ChatPermissionMode::ReadOnly, false);
        cfg.model = Some("sonnet".into());
        let args = build_args(&cfg, &dir, Some("sess-1"), &[]);
        let mut cmd = std::process::Command::new(node);
        cmd.arg("-e").arg("process.stdout.write(JSON.stringify(process.argv.slice(1)))").arg("--").args(&args);
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(chat_process::CREATE_NO_WINDOW);
        }
        let output = cmd.output().unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        let seen: Vec<String> = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(seen, args, "every argument reached the child unchanged");
        let mcp: Value = serde_json::from_str(&seen[seen.iter().position(|a| a == "--mcp-config").unwrap() + 1]).unwrap();
        assert_eq!(mcp["mcpServers"]["spale-memory"]["command"], "C:\\Spale Studio\\spale-shell.exe");
        assert_eq!(mcp["mcpServers"]["spale-memory"]["args"][2], "D:\\projects\\demo \"quoted\"");
        remove_scratch(dir);
    }

    #[test]
    fn stdin_lines_have_the_documented_shapes() {
        let user: Value = serde_json::from_str(&user_message_line("hello\nthere \"you\"")).unwrap();
        assert_eq!(user, json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "text", "text": "hello\nthere \"you\"" }] } }));
        assert!(!user_message_line("a\nb").contains('\n'), "one line per message");

        let interrupt: Value = serde_json::from_str(&interrupt_line("abc")).unwrap();
        assert_eq!(interrupt, json!({ "type": "control_request", "request_id": "abc", "request": { "subtype": "interrupt" } }));

        let input = json!({ "command": "npm test" });
        let allow: Value = serde_json::from_str(&approval_response_line("req-1", "allow", &input)).unwrap();
        assert_eq!(
            allow,
            json!({ "type": "control_response", "response": { "subtype": "success", "request_id": "req-1", "response": { "behavior": "allow", "updatedInput": { "command": "npm test" } } } })
        );
        let deny: Value = serde_json::from_str(&approval_response_line("req-1", "deny", &input)).unwrap();
        assert_eq!(deny["response"]["response"], json!({ "behavior": "deny", "message": DENY_MESSAGE }));
        let error: Value = serde_json::from_str(&error_response_line("req-2", "nope")).unwrap();
        assert_eq!(error, json!({ "type": "control_response", "response": { "subtype": "error", "request_id": "req-2", "error": "nope" } }));
    }

    #[test]
    fn a_recorded_turn_becomes_items_deltas_usage_and_a_completed_turn() {
        let mut parser = Parser::new(TURN, true);
        let outs = feed_all(&mut parser, FIXTURE);

        assert_eq!(outs[0], Out::Emit(Emit::NativeId("9d2f7d2e-0c1a-4a8e-9a1b-3c5e7f9a1b2c".into())));
        let model_note = last_item(&outs, &format!("note-{TURN}-1"));
        assert_eq!(model_note.kind, ChatItemKind::Note);
        assert_eq!(model_note.text, "Model: claude-fable-5-1");

        let think_id = "msg_01A-think-0";
        let opened = items(&outs).into_iter().find(|i| i.id == think_id).unwrap();
        assert_eq!(opened.kind, ChatItemKind::Reasoning);
        assert!(opened.streaming && opened.text.is_empty());
        let deltas: Vec<(&str, &str)> = outs
            .iter()
            .filter_map(|o| match o {
                Out::Emit(Emit::Delta { item_id, text }) => Some((item_id.as_str(), text.as_str())),
                _ => None,
            })
            .collect();
        assert_eq!(
            deltas,
            vec![
                (think_id, "The person wants the test suite run."),
                ("msg_01A-text-1", "Running the tests"),
                ("msg_01A-text-1", " now."),
                ("tool-toolu_01B", "{\"command\": \"npm te"),
                ("tool-toolu_01B", "st\", \"description\": \"Run the test suite\"}"),
                ("msg_01C-text-0", "All 3 tests pass."),
            ],
            "signature deltas are not text"
        );
        let thinks: Vec<&ChatItem> = items(&outs).into_iter().filter(|i| i.id == think_id).collect();
        assert_eq!(thinks.len(), 3, "open, stop, final");
        assert_eq!(thinks[1].text, "The person wants the test suite run.");
        assert!(!thinks[1].streaming);
        assert_eq!(thinks[2].text, "The person wants the test suite run.");
        let text = last_item(&outs, "msg_01A-text-1");
        assert_eq!((text.kind, text.text.as_str(), text.streaming), (ChatItemKind::Assistant, "Running the tests now.", false));

        let tools: Vec<&ChatItem> = items(&outs).into_iter().filter(|i| i.id == "tool-toolu_01B").collect();
        assert_eq!(tools[0].kind, ChatItemKind::Command);
        assert_eq!(tools[0].title.as_deref(), Some("Bash"));
        assert!(tools[0].streaming);
        assert_eq!(tools[0].status, Some(ChatItemStatus::InProgress));
        let stopped = tools[1];
        assert_eq!(stopped.title.as_deref(), Some("npm test"));
        assert_eq!(stopped.detail.as_deref(), Some("Run the test suite"));
        assert!(!stopped.streaming);
        assert!(stopped.text.contains("\"command\": \"npm test\""), "{}", stopped.text);
        let done = tools.last().unwrap();
        assert_eq!(done.status, Some(ChatItemStatus::Completed));
        assert_eq!(done.text, "> demo@1.0.0 test\n> node test.js\n\n3 passing");
        assert_eq!(done.title.as_deref(), Some("npm test"));
        assert_eq!(done.kind, ChatItemKind::Command);
        assert_eq!(done.detail.as_deref(), Some("Run the test suite"));

        let card = outs
            .iter()
            .find_map(|o| match o {
                Out::Emit(Emit::Approval(i)) => Some(i),
                _ => None,
            })
            .unwrap();
        assert_eq!(card.id, "approval-req-7f3a");
        let approval = card.approval.as_ref().unwrap();
        assert_eq!(approval.request_id, "req-7f3a");
        assert_eq!(approval.kind, ChatApprovalKind::Command);
        assert_eq!(approval.summary, "Run `npm test`");
        assert_eq!(approval.detail.as_deref(), Some("Run the test suite\nnpm test"));
        assert_eq!(approval.options.iter().map(|o| (o.id.as_str(), o.label.as_str())).collect::<Vec<_>>(), vec![("allow", "Allow once"), ("deny", "Deny")]);
        assert!(approval.decision.is_none());

        let n = outs.len();
        assert_eq!(
            outs[n - 3],
            Out::Emit(Emit::Usage(ChatUsage { input_tokens: 30 + 1200 + 8000, output_tokens: 95, cost_usd: Some(0.0421) })),
            "cache tokens count as input"
        );
        assert_eq!(outs[n - 2], Out::Emit(Emit::TurnDone { status: TurnStatus::Completed, error: None }));
        assert_eq!(outs[n - 1], Out::ResultSeen);
        assert!(parser.done);
        assert!(parser.pending.is_empty(), "a turn's end forgets its open requests");
        let final_text = last_item(&outs, "msg_01C-text-0");
        assert_eq!(final_text.text, "All 3 tests pass.");
        assert!(!outs.iter().any(|o| matches!(o, Out::Write(_))), "nothing to write back for a can_use_tool the card answers");

        let mut second = Parser::new("turn-2", false);
        let outs = feed_all(&mut second, FIXTURE.lines().next().unwrap());
        assert_eq!(outs, vec![Out::Emit(Emit::NativeId("9d2f7d2e-0c1a-4a8e-9a1b-3c5e7f9a1b2c".into()))]);
    }

    #[test]
    fn permission_requests_of_every_kind_become_cards_and_other_requests_are_refused() {
        let mut parser = Parser::new(TURN, false);
        let req = |id: &str, tool: &str, input: Value| {
            json!({ "type": "control_request", "request_id": id, "request": { "subtype": "can_use_tool", "tool_name": tool, "display_name": tool, "input": input, "tool_use_id": format!("toolu_{id}") } }).to_string()
        };
        let lines = [
            req("e1", "Edit", json!({ "file_path": "src/app.ts", "old_string": "let a = 1", "new_string": "const a = 1" })),
            req("w1", "Write", json!({ "file_path": "notes.md", "content": "# Notes\nbody" })),
            req("r1", "Read", json!({ "file_path": "README.md" })),
            req("g1", "Grep", json!({ "pattern": "todo", "path": "src" })),
            req("m1", "mcp__spale-memory__memory_search", json!({ "query": "release" })),
            req("q1", "AskUserQuestion", json!({ "questions": [{ "question": "Ship it?" }] })),
            json!({ "type": "control_request", "request_id": "h1", "request": { "subtype": "hook_callback", "callback_id": "x" } }).to_string(),
        ]
        .join("\n");
        let outs = feed_all(&mut parser, &lines);
        let cards: Vec<&ChatApproval> = outs
            .iter()
            .filter_map(|o| match o {
                Out::Emit(Emit::Approval(i)) => i.approval.as_ref(),
                _ => None,
            })
            .collect();
        assert_eq!(cards.len(), 6);
        assert_eq!((cards[0].kind, cards[0].summary.as_str()), (ChatApprovalKind::FileChange, "Edit src/app.ts"));
        assert_eq!(cards[0].detail.as_deref(), Some("- let a = 1\n+ const a = 1"));
        assert_eq!((cards[1].kind, cards[1].summary.as_str(), cards[1].detail.as_deref()), (ChatApprovalKind::FileChange, "Write notes.md", Some("# Notes\nbody")));
        assert_eq!((cards[2].kind, cards[2].summary.as_str()), (ChatApprovalKind::Tool, "Read README.md"));
        assert_eq!(cards[3].summary, "Search todo in src");
        assert_eq!(cards[4].summary, "Use memory_search from spale-memory");
        assert_eq!(cards[4].detail.as_deref(), Some("{\n  \"query\": \"release\"\n}"));
        assert_eq!((cards[5].kind, cards[5].summary.as_str(), cards[5].detail.as_deref()), (ChatApprovalKind::Question, "Answer a question", Some("Ship it?")));
        assert_eq!(parser.pending.len(), 6);

        let written: Vec<Value> = outs
            .iter()
            .filter_map(|o| match o {
                Out::Write(l) => Some(serde_json::from_str(l).unwrap()),
                _ => None,
            })
            .collect();
        assert_eq!(written.len(), 1, "a hook_callback is answered with an error, not a card");
        assert_eq!(written[0]["response"]["subtype"], "error");
        assert_eq!(written[0]["response"]["request_id"], "h1");
        assert!(written[0]["response"]["error"].as_str().unwrap().contains("hook_callback"));
        let note = items(&outs).into_iter().find(|i| i.kind == ChatItemKind::Note).unwrap();
        assert_eq!(note.text, "Claude Code asked for Hook callback — SpaleChat cannot answer it.");

        let outs = feed_all(&mut parser, &json!({ "type": "control_cancel_request", "request_id": "e1" }).to_string());
        let card = last_item(&outs, "approval-e1");
        assert_eq!(card.approval.as_ref().unwrap().decision.as_deref(), Some("withdrawn"));
        assert_eq!(card.approval.as_ref().unwrap().summary, "Edit src/app.ts");
        assert!(!parser.pending.contains_key("e1"));
        assert!(feed_all(&mut parser, &json!({ "type": "control_cancel_request", "request_id": "e1" }).to_string()).is_empty(), "withdrawing twice is silent");
    }

    #[test]
    fn result_errors_fail_the_turn_and_a_cancelled_turn_is_interrupted() {
        let error = |subtype: &str, extra: Value| {
            let mut v = json!({ "type": "result", "subtype": subtype, "is_error": true, "duration_ms": 1, "duration_api_ms": 1, "num_turns": 1, "stop_reason": null, "session_id": "s", "total_cost_usd": 0.01, "usage": { "input_tokens": 5, "output_tokens": 2 } });
            if let Some(map) = extra.as_object() {
                for (k, val) in map {
                    v[k] = val.clone();
                }
            }
            v.to_string()
        };
        let mut p = Parser::new(TURN, false);
        let outs = feed_all(&mut p, &error("error_during_execution", json!({ "errors": ["API rate limit reached", { "message": "retry later" }] })));
        assert_eq!(outs[0], Out::Emit(Emit::Usage(ChatUsage { input_tokens: 5, output_tokens: 2, cost_usd: Some(0.01) })));
        assert_eq!(outs[1], Out::Emit(Emit::TurnDone { status: TurnStatus::Failed, error: Some("API rate limit reached; retry later".into()) }));
        assert_eq!(outs[2], Out::ResultSeen);

        let mut p = Parser::new(TURN, false);
        let outs = feed_all(&mut p, &error("error_max_turns", json!({})));
        assert_eq!(outs[1], Out::Emit(Emit::TurnDone { status: TurnStatus::Failed, error: Some("Claude Code stopped at its maximum number of turns.".into()) }));

        let mut p = Parser::new(TURN, false);
        let outs = feed_all(&mut p, &error("success", json!({ "result": "  The request was refused.  " })));
        assert_eq!(outs[1], Out::Emit(Emit::TurnDone { status: TurnStatus::Failed, error: Some("The request was refused.".into()) }), "is_error wins over a success subtype");

        let mut p = Parser::new(TURN, false);
        p.cancel_requested = true;
        let outs = feed_all(&mut p, &error("success", json!({ "is_error": false, "result": "partial" })));
        assert_eq!(outs[1], Out::Emit(Emit::TurnDone { status: TurnStatus::Interrupted, error: None }));
        let mut p = Parser::new(TURN, false);
        p.stopping = true;
        let outs = feed_all(&mut p, &error("error_during_execution", json!({})));
        assert_eq!(outs[1], Out::Emit(Emit::TurnDone { status: TurnStatus::Interrupted, error: None }));

        let mut p = Parser::new(TURN, false);
        let stream = [
            json!({ "type": "stream_event", "event": { "type": "message_start", "message": { "id": "msg_X" } } }).to_string(),
            json!({ "type": "stream_event", "event": { "type": "content_block_start", "index": 0, "content_block": { "type": "text", "text": "" } } }).to_string(),
            json!({ "type": "stream_event", "event": { "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "half a" } } }).to_string(),
            error("success", json!({ "is_error": false })),
        ]
        .join("\n");
        let outs = feed_all(&mut p, &stream);
        let closed = last_item(&outs, "msg_X-text-0");
        assert_eq!((closed.text.as_str(), closed.streaming), ("half a", false));
        let n = outs.len();
        assert!(matches!(&outs[n - 2], Out::Emit(Emit::TurnDone { status: TurnStatus::Completed, .. })));
    }


    #[test]
    fn received_large_claude_image_frames_reach_the_adapter() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let mut parser=Parser::new(TURN,false);
        let mut bytes=b"\x89PNG\r\n\x1a\n".to_vec(); bytes.resize(2*1024*1024,0);
        let frame=json!({"type":"assistant","message":{"id":"large-answer","content":[
            {"type":"image","source":{"type":"base64","media_type":"image/png","data":STANDARD.encode(&bytes)}}
        ]}}).to_string();
        assert!(frame.len()>crate::chat_process::LINE_BYTES);
        let mut out=Vec::new();
        crate::chat_process::read_lines(std::io::Cursor::new(frame),crate::chat_process::stdout_limit("claude"),|line|out.extend(parser.feed(line)));
        let image=last_item(&out,"large-answer-image-0");
        assert!(matches!(&image.received_images[..], [super::super::images::ReceivedImage::Inline {bytes:got,..}] if got == &bytes));
    }

    #[test]
    fn received_claude_images_keep_stable_tool_and_image_only_assistant_items() {
        let mut parser = Parser::new(TURN, false);
        let image = json!({"type":"image","source":{"type":"base64","media_type":"image/png","data":"iVBORw0KGgpmaXh0dXJl"}});
        let events = [
            json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"picture","content":[image]}]}}).to_string(),
            json!({"type":"assistant","message":{"id":"answer","content":[image]}}).to_string(),
        ].join("\n");
        let out = feed_all(&mut parser, &events);
        assert_eq!(last_item(&out,"tool-picture").received_images.len(),1);
        let assistant = last_item(&out,"answer-image-0");
        assert_eq!(assistant.kind,ChatItemKind::Assistant);
        assert!(assistant.text.is_empty());
        assert_eq!(assistant.received_images.len(),1);
        assert!(!serde_json::to_string(assistant).unwrap().contains("iVBOR"));
    }

    #[test]
    fn tokens_are_counted_while_a_turn_runs() {
        let mut p = Parser::new(TURN, false);
        let stream = |event: Value| json!({ "type": "stream_event", "event": event }).to_string();
        let lines = [
            stream(json!({ "type": "message_start", "message": { "id": "msg_1", "usage": { "input_tokens": 3, "cache_read_input_tokens": 100, "output_tokens": 1 } } })),
            stream(json!({ "type": "message_delta", "delta": { "stop_reason": "tool_use" }, "usage": { "output_tokens": 40 } })),
            stream(json!({ "type": "message_start", "message": { "id": "msg_2", "usage": { "input_tokens": 5 } } })),
            stream(json!({ "type": "message_delta", "delta": { "stop_reason": "end_turn" }, "usage": { "output_tokens": 60 } })),
        ]
        .join("\n");
        let seen: Vec<_> = feed_all(&mut p, &lines).into_iter().filter_map(|out| if let Out::Emit(Emit::Usage(u)) = out { Some((u.input_tokens, u.output_tokens, u.cost_usd)) } else { None }).collect();
        assert_eq!(seen, [(103, 40, None), (108, 100, None)]);
    }

    #[test]
    fn an_answer_sent_block_by_block_stands_once() {
        let mut p = Parser::new(TURN, false);
        let stream = |event: Value| json!({ "type": "stream_event", "event": event }).to_string();
        let whole = |block: Value| json!({ "type": "assistant", "message": { "id": "msg_N", "content": [block] }, "parent_tool_use_id": null }).to_string();
        let lines = [
            stream(json!({ "type": "message_start", "message": { "id": "msg_N" } })),
            stream(json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "thinking", "thinking": "" } })),
            whole(json!({ "type": "thinking", "thinking": "", "signature": "s" })),
            stream(json!({ "type": "content_block_stop", "index": 0 })),
            stream(json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "text", "text": "" } })),
            stream(json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "text_delta", "text": "Test received." } })),
            json!({ "type": "assistant", "message": { "id": "msg_SUB", "content": [{ "type": "tool_use", "id": "toolu_s", "name": "Grep", "input": { "pattern": "x" } }] }, "parent_tool_use_id": "toolu_p" }).to_string(),
            whole(json!({ "type": "text", "text": "Test received." })),
            stream(json!({ "type": "content_block_stop", "index": 1 })),
            stream(json!({ "type": "message_stop" })),
        ]
        .join("\n");
        let outs = feed_all(&mut p, &lines);
        let ids: std::collections::BTreeSet<&str> = items(&outs).into_iter().filter(|i| i.kind == ChatItemKind::Assistant).map(|i| i.id.as_str()).collect();
        assert_eq!(ids.into_iter().collect::<Vec<_>>(), ["msg_N-text-1"]);
        let answer = last_item(&outs, "msg_N-text-1");
        assert_eq!((answer.text.as_str(), answer.streaming), ("Test received.", false));
    }

    #[test]
    fn a_file_written_or_edited_keeps_its_input_unless_it_failed() {
        let mut p = Parser::new(TURN, false);
        let write = json!({ "file_path": "src/acme.ts", "content": "export const a = 1;\n" });
        let edit = json!({ "file_path": "src/acme.ts", "old_string": "a = 1", "new_string": "a = 2" });
        let lines = [
            json!({ "type": "assistant", "message": { "id": "msg_W", "content": [
                { "type": "tool_use", "id": "toolu_W", "name": "Write", "input": write },
                { "type": "tool_use", "id": "toolu_E", "name": "Edit", "input": edit },
                { "type": "tool_use", "id": "toolu_B", "name": "Bash", "input": { "command": "ls" } },
            ] }, "parent_tool_use_id": null }).to_string(),
            json!({ "type": "user", "message": { "role": "user", "content": [
                { "type": "tool_result", "tool_use_id": "toolu_W", "content": "File created successfully at: src/acme.ts" },
                { "type": "tool_result", "tool_use_id": "toolu_E", "content": "String to replace not found", "is_error": true },
                { "type": "tool_result", "tool_use_id": "toolu_B", "content": "acme.ts" },
            ] }, "parent_tool_use_id": null }).to_string(),
        ]
        .join("\n");
        let outs = feed_all(&mut p, &lines);
        let written = last_item(&outs, "tool-toolu_W");
        assert_eq!((written.status, written.text.as_str()), (Some(ChatItemStatus::Completed), pretty(&write).as_str()));
        let edited = last_item(&outs, "tool-toolu_E");
        assert_eq!((edited.status, edited.text.as_str()), (Some(ChatItemStatus::Failed), "String to replace not found"));
        assert_eq!(last_item(&outs, "tool-toolu_B").text, "acme.ts");
    }

    #[test]
    fn tool_results_are_bounded_from_the_tail_and_text_from_the_head() {
        let mut p = Parser::new(TURN, false);
        let big = "x".repeat(TOOL_TEXT_BYTES) + "END";
        let lines = [
            json!({ "type": "assistant", "message": { "id": "msg_T", "content": [{ "type": "tool_use", "id": "toolu_R", "name": "Read", "input": { "file_path": "big.log" } }] }, "parent_tool_use_id": null }).to_string(),
            json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": "toolu_R", "content": [{ "type": "text", "text": big }, { "type": "image", "source": {} }], "is_error": true }] }, "parent_tool_use_id": null }).to_string(),
            json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": "toolu_unknown", "content": "late answer" }] } }).to_string(),
            json!({ "type": "user", "message": { "role": "user", "content": "a synthetic user line" } }).to_string(),
        ]
        .join("\n");
        let outs = feed_all(&mut p, &lines);
        let opened = items(&outs)[0];
        assert_eq!((opened.id.as_str(), opened.kind, opened.title.as_deref(), opened.detail.as_deref()), ("tool-toolu_R", ChatItemKind::Tool, Some("Read"), Some("big.log")));
        assert_eq!(opened.status, Some(ChatItemStatus::InProgress));
        assert_eq!(opened.text, "{\n  \"file_path\": \"big.log\"\n}");
        let result = last_item(&outs, "tool-toolu_R");
        assert_eq!(result.status, Some(ChatItemStatus::Failed));
        assert!(result.text.len() <= TOOL_TEXT_BYTES, "{}", result.text.len());
        assert!(result.text.starts_with('…') && result.text.ends_with("END\n[image]"), "the tail is kept");
        assert_eq!(result.detail.as_deref(), Some("big.log · … truncated"));
        let late = last_item(&outs, "tool-toolu_unknown");
        assert_eq!((late.kind, late.text.as_str(), late.title.as_deref()), (ChatItemKind::Tool, "late answer", None));
        assert_eq!(items(&outs).len(), 3, "a plain-string user line is not an item");

        let mut p = Parser::new(TURN, false);
        let huge = "y".repeat(TEXT_BYTES + 10);
        let lines = [
            json!({ "type": "stream_event", "event": { "type": "content_block_start", "index": 0, "content_block": { "type": "text", "text": "" } } }).to_string(),
            json!({ "type": "stream_event", "event": { "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": huge } } }).to_string(),
            json!({ "type": "stream_event", "event": { "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "tail" } } }).to_string(),
            json!({ "type": "assistant", "message": { "id": "msg_H", "content": [{ "type": "text", "text": huge }] }, "parent_tool_use_id": null }).to_string(),
        ]
        .join("\n");
        let outs = feed_all(&mut p, &lines);
        assert!(!outs.iter().any(|o| matches!(o, Out::Emit(Emit::Delta { .. }))), "an over-bound delta never reaches the sink");
        let final_text = last_item(&outs, &format!("{TURN}-m1-text-0"));
        assert!(final_text.text.len() <= TEXT_BYTES && final_text.text.ends_with('…'));
        assert_eq!(final_text.kind, ChatItemKind::Assistant);
    }

    #[test]
    fn system_frames_become_notes_and_chatter_stays_out() {
        let mut p = Parser::new(TURN, false);
        let lines = [
            json!({ "type": "system", "subtype": "model_fallback", "from": "claude-opus-5", "to": "claude-sonnet-5", "session_id": "s", "uuid": "u" }).to_string(),
            json!({ "type": "system", "subtype": "api_error", "error": { "status": 529, "message": "overloaded" }, "retry_attempt": 2 }).to_string(),
            json!({ "type": "system", "subtype": "status", "status": "compacting" }).to_string(),
            json!({ "type": "system", "subtype": "status", "status": "requesting" }).to_string(),
            json!({ "type": "system", "subtype": "status", "status": null }).to_string(),
            json!({ "type": "system", "subtype": "turn_duration", "duration_ms": 12 }).to_string(),
            json!({ "type": "keep_alive" }).to_string(),
            json!({ "type": "tool_progress", "tool_use_id": "t", "elapsed_time_seconds": 3 }).to_string(),
            json!({ "type": "control_response", "response": { "subtype": "success", "request_id": "ours" } }).to_string(),
            json!({ "type": "control_response", "response": { "subtype": "error", "request_id": "ours", "error": "set_model failed" } }).to_string(),
            json!({ "type": "rate_limit_event", "rate_limit_info": { "status": "allowed" } }).to_string(),
            json!({ "type": "rate_limit_event", "rate_limit_info": { "status": "rejected", "resetsAt": 1 } }).to_string(),
            "this is not json".to_string(),
            json!({ "type": "brand_new_frame" }).to_string(),
        ]
        .join("\n");
        let mut outs = feed_all(&mut p, &lines);
        outs.extend(p.feed(Line::Dropped("The CLI wrote a 2048 KiB line; lines over 1024 KiB are dropped.".into())));
        let notes: Vec<String> = items(&outs).into_iter().filter(|i| i.kind == ChatItemKind::Note).map(|i| i.text.clone()).collect();
        assert_eq!(
            notes,
            vec![
                "Model fallback — from: claude-opus-5 · to: claude-sonnet-5",
                "Api error — error: {\"message\":\"overloaded\",\"status\":529} · retry_attempt: 2",
                "Compacting…",
                "Claude Code refused a request: set_model failed",
                "Rate limit rejected",
                "Claude Code wrote: this is not json",
                "Unhandled Claude Code event: brand_new_frame",
                "The CLI wrote a 2048 KiB line; lines over 1024 KiB are dropped.",
            ]
        );
        assert_eq!(items(&outs).len(), notes.len(), "chatter made no items");
        assert!(items(&outs).iter().all(|i| i.id.starts_with(&format!("note-{TURN}-"))));

        let mut p = Parser::new(TURN, false);
        let flood: String = (0..NOTE_LIMIT + 10).map(|_| "junk\n".to_string()).collect();
        let outs = feed_all(&mut p, &flood);
        assert_eq!(items(&outs).len(), NOTE_LIMIT + 1);
        assert_eq!(items(&outs).last().unwrap().text, "Further notices from Claude Code in this turn are not shown.");
    }

    #[test]
    fn subagent_tool_calls_are_marked_and_server_tools_close_inside_the_message() {
        let mut p = Parser::new(TURN, false);
        let lines = [
            json!({ "type": "assistant", "message": { "id": "msg_S", "content": [{ "type": "tool_use", "id": "toolu_sub", "name": "Grep", "input": { "pattern": "TODO" } }] }, "parent_tool_use_id": "toolu_parent" }).to_string(),
            json!({ "type": "assistant", "message": { "id": "msg_W", "content": [
                { "type": "server_tool_use", "id": "srvtoolu_1", "name": "web_search", "input": { "query": "rust mpsc" } },
                { "type": "web_search_tool_result", "tool_use_id": "srvtoolu_1", "content": [{ "type": "web_search_result", "title": "std::sync::mpsc", "url": "https://doc.rust-lang.org" }] },
                { "type": "text", "text": "Found it." }
            ] }, "parent_tool_use_id": null }).to_string(),
        ]
        .join("\n");
        let outs = feed_all(&mut p, &lines);
        let sub = last_item(&outs, "tool-toolu_sub");
        assert_eq!(sub.detail.as_deref(), Some("subagent · TODO"));
        assert_eq!(sub.title.as_deref(), Some("Grep"));
        let search = last_item(&outs, "tool-srvtoolu_1");
        assert_eq!(search.status, Some(ChatItemStatus::Completed));
        assert!(search.text.contains("std::sync::mpsc"));
        assert_eq!(search.title.as_deref(), Some("web_search"));
        assert_eq!(search.detail.as_deref(), Some("rust mpsc"));
        assert_eq!(last_item(&outs, "msg_W-text-2").text, "Found it.");
    }

    #[test]
    fn capabilities_offer_every_mode_plan_and_resume_when_installed() {
        let provider = new(PathBuf::from("C:/nowhere/claude.exe"));
        let caps = provider.capabilities();
        assert_eq!(caps.provider, "claude");
        assert_eq!(caps.label, "Claude");
        if caps.installed {
            assert_eq!(
                caps.modes,
                vec![ChatPermissionMode::Ask, ChatPermissionMode::AcceptEdits, ChatPermissionMode::FullAccess, ChatPermissionMode::ReadOnly]
            );
            assert!(caps.supports_plan && caps.supports_resume);
            assert!(caps.reason.is_none());
        } else {
            assert!(caps.modes.is_empty() && !caps.supports_plan && !caps.supports_resume);
            assert_eq!(caps.reason.as_deref(), Some("not installed"));
        }
        assert!(caps.checked_at > 0);
        let (models, source) = cached_models(0);
        assert!(models.is_empty() && source == ModelsSource::None);

        let mut provider = new(PathBuf::from("C:/nowhere/claude.exe"));
        assert_eq!(provider.cancel(), Err("No turn is running.".into()));
        assert_eq!(provider.approve("r", "allow"), Err("This chat is not waiting for an answer.".into()));
        assert_eq!(provider.approve("r", "maybe"), Err("Unknown decision: maybe".into()));
        provider.stop();
    }

    #[test]
    fn a_missing_executable_fails_the_turn_before_the_governor() {
        let mut provider = new(PathBuf::from("C:/nowhere/claude.exe"));
        let cfg = config(ChatPermissionMode::Ask, false);
        let (tx, _rx) = mpsc::channel();
        let ctx = TurnContext { recovery_text: None, attachments: &[], thread: &cfg, thread_id: "t1", native_id: None, turn_id: TURN, text: "hi", cwd: Path::new("") };
        let err = provider.start_turn(ctx, tx).unwrap_err();
        assert!(err.contains("not found") && err.contains("nowhere"), "{err}");
    }


    #[cfg(windows)]
    fn fixture_provider(command: &str, grace: Duration) -> ClaudeProvider {
        let mut provider = new(PathBuf::from("C:/nowhere/claude.exe"));
        provider.exit_grace = grace;
        provider.test_launch = Some(TestLaunch {
            exe: PathBuf::from("cmd.exe"),
            args: ["/d", "/c", command].iter().map(|s| s.to_string()).collect(),
        });
        provider
    }

    #[cfg(windows)]
    fn drain_until_done(rx: &Receiver<Emit>) -> Vec<Emit> {
        let mut got = Vec::new();
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match rx.recv_timeout(left) {
                Ok(e) => {
                    let done = matches!(e, Emit::TurnDone { .. });
                    got.push(e);
                    if done {
                        return got;
                    }
                }
                Err(_) => panic!("no TurnDone within 15 s; got {got:#?}"),
            }
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_fixture_process_streams_through_the_provider_and_ends_the_turn() {
        let dir = scratch("proc");
        let file = dir.join("turn.jsonl");
        std::fs::write(&file, FIXTURE).unwrap();
        let mut provider = fixture_provider(&format!("type {}", file.display()), Duration::from_secs(5));
        let cfg = config(ChatPermissionMode::Ask, false);
        let (tx, rx) = mpsc::channel();
        let ctx = TurnContext { recovery_text: None, attachments: &[], thread: &cfg, thread_id: "t1", native_id: None, turn_id: TURN, text: "run the tests", cwd: Path::new("") };
        provider.start_turn(ctx, tx).unwrap();
        let emits = drain_until_done(&rx);
        assert_eq!(emits[0], Emit::NativeId("9d2f7d2e-0c1a-4a8e-9a1b-3c5e7f9a1b2c".into()));
        assert!(emits.iter().any(|e| matches!(e, Emit::Approval(i) if i.id == "approval-req-7f3a")));
        assert!(emits.iter().filter(|e| matches!(e, Emit::Delta { .. })).count() == 6);
        assert_eq!(emits.last().unwrap(), &Emit::TurnDone { status: TurnStatus::Completed, error: None });
        let live = provider.live.as_ref().unwrap();
        assert!(live.process.wait(Duration::from_secs(5)).is_some(), "the fixture process exited on its own");
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err(), "a finished turn says nothing more");
        assert_eq!(provider.cancel(), Ok(()), "cancel after the result is a no-op");
        assert_eq!(provider.approve("req-7f3a", "allow"), Err("The turn has already ended.".into()));
        provider.stop();
        assert!(provider.live.is_none());
        remove_scratch(dir);
    }

    #[cfg(windows)]
    #[test]
    fn a_process_that_dies_without_a_result_fails_the_turn_with_its_stderr() {
        let mut provider = fixture_provider("echo boom 1>&2& exit 3", Duration::from_secs(5));
        let cfg = config(ChatPermissionMode::AcceptEdits, false);
        let (tx, rx) = mpsc::channel();
        let ctx = TurnContext { recovery_text: None, attachments: &[], thread: &cfg, thread_id: "t1", native_id: Some("old-session"), turn_id: TURN, text: "hi", cwd: Path::new("") };
        provider.start_turn(ctx, tx).unwrap();
        let emits = drain_until_done(&rx);
        assert_eq!(emits.len(), 1, "{emits:#?}");
        match &emits[0] {
            Emit::TurnDone { status: TurnStatus::Failed, error: Some(e) } => {
                assert!(e.contains("exited with code 3") && e.contains("boom"), "{e}");
            }
            other => panic!("{other:?}"),
        }
        let (tx, rx) = mpsc::channel();
        let ctx = TurnContext { recovery_text: None, attachments: &[], thread: &cfg, thread_id: "t1", native_id: Some("old-session"), turn_id: "turn-2", text: "again", cwd: Path::new("") };
        provider.start_turn(ctx, tx).unwrap();
        assert!(matches!(drain_until_done(&rx)[0], Emit::TurnDone { status: TurnStatus::Failed, .. }));
        provider.stop();
    }

    #[cfg(windows)]
    #[test]
    fn cancel_interrupts_then_kills_a_process_that_ignores_it_and_stop_interrupts_too() {
        let mut provider = fixture_provider("ping.exe -n 30 127.0.0.1 >nul", Duration::from_millis(300));
        let cfg = config(ChatPermissionMode::FullAccess, false);
        let (tx, rx) = mpsc::channel();
        let ctx = TurnContext { recovery_text: None, attachments: &[], thread: &cfg, thread_id: "t1", native_id: None, turn_id: TURN, text: "wait", cwd: Path::new("") };
        provider.start_turn(ctx, tx).unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(200)).is_err(), "ping says nothing");
        let started = Instant::now();
        provider.cancel().unwrap();
        let emits = drain_until_done(&rx);
        assert!(started.elapsed() < Duration::from_secs(8), "the kill followed the grace period, not ping's 30 s");
        assert_eq!(emits, vec![Emit::TurnDone { status: TurnStatus::Interrupted, error: None }]);
        assert!(provider.live.as_ref().unwrap().process.try_wait().is_some());

        let mut provider = fixture_provider("ping.exe -n 30 127.0.0.1 >nul", Duration::from_secs(5));
        let (tx, rx) = mpsc::channel();
        let ctx = TurnContext { recovery_text: None, attachments: &[], thread: &cfg, thread_id: "t1", native_id: None, turn_id: "turn-2", text: "wait", cwd: Path::new("") };
        provider.start_turn(ctx, tx).unwrap();
        provider.stop();
        assert!(provider.live.is_none());
        assert_eq!(drain_until_done(&rx), vec![Emit::TurnDone { status: TurnStatus::Interrupted, error: None }]);
    }
}

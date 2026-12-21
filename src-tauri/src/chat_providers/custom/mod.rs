pub mod api;
pub mod session;
pub mod tools;

use super::{
    ChatApproval, ChatApprovalOption, ChatItem, ChatItemKind, ChatItemStatus, ChatModelChoice, ChatPermissionMode,
    ChatProvider, ChatProviderCapabilities, ChatUsage, Emit, ModelsSource, TurnContext, TurnStatus, TEXT_BYTES,
};
use api::{ApiError, Endpoint, Piece};
use serde_json::{json, Value};
use session::Session;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
use tools::{Decision, Kind, Workspace};

pub const PROVIDER: &str = "custom";
pub const KEY_PREFIX: &str = "customApiKey:";
const MAX_STEPS: usize = 200;
const DEFAULT_CONTEXT: u64 = 32_768;
const DEFAULT_OUTPUT: u64 = 8_192;
const COMPACT_AT: f64 = 0.8;
const RETAIN: f64 = 0.16;

#[derive(Clone, Debug, PartialEq)]
pub struct ModelConfig {
    pub id: String,
    pub label: String,
    pub context: u64,
    pub max_output: u64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ApiConfig {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub models: Vec<ModelConfig>,
}

fn valid_api_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

pub fn apis_from(settings: &Value) -> Vec<ApiConfig> {
    let Some(list) = settings["customApis"].as_array() else { return Vec::new() };
    list.iter().filter_map(|api| {
        let id = api["id"].as_str()?.trim().to_string();
        let base_url = api["baseUrl"].as_str()?.trim().to_string();
        if !valid_api_id(&id) || !(base_url.starts_with("http://") || base_url.starts_with("https://")) {
            return None;
        }
        let name = api["name"].as_str().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&id).to_string();
        let models = api["models"].as_array().map(|models| models.iter().filter_map(|m| {
            let id = m["id"].as_str()?.trim().to_string();
            if id.is_empty() || id.len() > 256 {
                return None;
            }
            let label = m["label"].as_str().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&id).to_string();
            let context = m["context"].as_u64().filter(|c| *c >= 1024).unwrap_or(DEFAULT_CONTEXT);
            let max_output = m["maxOutput"].as_u64().filter(|c| *c >= 256).unwrap_or(DEFAULT_OUTPUT).min(context / 2);
            Some(ModelConfig { id, label, context, max_output })
        }).collect()).unwrap_or_default();
        Some(ApiConfig { id, name, base_url, models })
    }).collect()
}

fn apis() -> Vec<ApiConfig> {
    apis_from(&crate::core::read_settings(crate::data::current_user_id()))
}

fn choice_id(api: &ApiConfig, model: &ModelConfig) -> String {
    format!("{}/{}", api.id, model.id)
}

fn pick(apis: &[ApiConfig], wanted: Option<&str>) -> Option<(ApiConfig, ModelConfig)> {
    let all = apis.iter().flat_map(|a| a.models.iter().map(move |m| (a, m)));
    let found = match wanted.filter(|w| !w.is_empty()) {
        Some(w) => all.clone().find(|(a, m)| choice_id(a, m) == w),
        None => None,
    };
    found.or_else(|| if wanted.is_some_and(|w| !w.is_empty()) { None } else { all.clone().next() })
        .map(|(a, m)| (a.clone(), m.clone()))
}

fn context_text(tokens: u64) -> String {
    if tokens >= 1024 && tokens % 1024 == 0 { format!("{}k context", tokens / 1024) } else { format!("{tokens} tokens context") }
}

pub fn capabilities_from(apis: &[ApiConfig]) -> ChatProviderCapabilities {
    let mut models = Vec::new();
    for api in apis {
        for model in &api.models {
            models.push(ChatModelChoice {
                id: choice_id(api, model),
                label: model.label.clone(),
                detail: Some(format!("{} · {}", api.name, context_text(model.context))),
                is_default: if models.is_empty() { Some(true) } else { None },
                efforts: Vec::new(),
            });
        }
    }
    let ready = !models.is_empty();
    ChatProviderCapabilities {
        provider: PROVIDER.into(),
        label: "Custom API".into(),
        installed: ready,
        models_source: if ready { ModelsSource::Catalogue } else { ModelsSource::None },
        models,
        modes: if ready {
            vec![ChatPermissionMode::Ask, ChatPermissionMode::AcceptEdits, ChatPermissionMode::FullAccess, ChatPermissionMode::ReadOnly]
        } else {
            Vec::new()
        },
        supports_plan: ready,
        supports_resume: ready,
        checked_at: crate::core::now_ms(),
        reason: if ready { None } else { Some("Add a model API under Settings → Custom APIs".into()) },
    }
}

fn endpoint_for(api: &ApiConfig) -> Endpoint {
    Endpoint { base_url: api.base_url.clone(), api_key: crate::secrets::value_of(&format!("{KEY_PREFIX}{}", api.id)) }
}

fn today() -> String {
    let days = (crate::core::now_ms() / 86_400_000) as i64;
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

fn policy_text(mode: ChatPermissionMode, plan: bool, cwd: &Path) -> String {
    let folder = cwd.display();
    let base = match mode {
        ChatPermissionMode::ReadOnly => "Current file policy: read-only. read, glob and grep run at once inside the working folder. write and edit are not available, and every shell command waits for the user's approval: run only commands that change nothing. Do not refuse a required modification from this policy alone: say what you would change.".to_string(),
        ChatPermissionMode::Ask => format!("Current file policy: ask before acting. read, glob and grep run at once inside the working folder {folder}. Every write, edit and shell command waits for the user's approval, and so does reading outside the working folder."),
        ChatPermissionMode::AcceptEdits => format!("Current file policy: workspace-write. write and edit may modify files under the working folder {folder} at once. A change outside it, every shell command, and reading outside the working folder wait for the user's approval."),
        ChatPermissionMode::FullAccess => "Current file policy: full access. Tools run without asking, inside and outside the working folder.".to_string(),
    };
    let plan = if plan {
        "\n\nPlan mode: investigate and then present a plan for the change. Do not modify files in this mode; write and edit are refused. End with the plan itself."
    } else {
        ""
    };
    format!("{base} An action the user denies is reported as [denied by the user]; that is their answer, so do not retry it another way.{plan}")
}

pub fn system_prompt(model: &str, mode: ChatPermissionMode, plan: bool, cwd: &Path) -> String {
    let shell = tools::shell_name();
    let os = if cfg!(windows) { "Windows" } else { std::env::consts::OS };
    let shell_kind = if cfg!(windows) { "PowerShell" } else { "bash" };
    format!(
"You are an AI agent powered by SpaleStudio.

You are a coding agent powered by the {model} model.

Send the user a 1–2 sentence update before starting and at natural checkpoints so they can follow along. Say what you just found or finished, and what you're doing next.

Tokens prefixed with @ are paths the user explicitly referenced. Relative paths resolve from the working folder; absolute paths identify files or directories on the host. A trailing slash marks a directory: list it when its contents matter. Anything else is a file: use the read tool when its contents are needed, and do not claim to have inspected it before reading. @\"...\" quotes a path containing spaces.

Check the [exit code: N] marker on every {shell} result; investigate failures before moving on.

Use the read tool — not shell commands like cat, Get-Content, sed, head, or tail — to inspect text files. Use offset and limit to read a line range or continue a large file.

Read an existing file before overwriting it with write and prefer edit for targeted changes.

Read a file before editing it unless you just created or edited it in this session.

Use the glob tool — not shell find or Get-ChildItem -Recurse — to discover files by path pattern.

Use the grep tool — not shell grep, rg or Select-String — to search file contents. Use read on a matched file when you need surrounding context.

Prefer showing the primary results within your final response alongside a brief explanation. Answer in the language of the user's request.

Environment:
- Working folder: {cwd}
- Operating system: {os}; the {shell} tool runs {shell_kind}
- Today's date: {date}

{policy}",
        cwd = cwd.display(),
        date = today(),
        policy = policy_text(mode, plan, cwd),
    )
}

struct Shared {
    cancelled: AtomicBool,
    finished: AtomicBool,
    answers: Mutex<HashMap<String, Option<String>>>,
    wake: Condvar,
    sink: Sender<Emit>,
    running: Mutex<Option<u32>>,
}

impl Shared {
    fn emit(&self, e: Emit) {
        if !self.cancelled.load(Ordering::SeqCst) {
            let _ = self.sink.send(e);
        }
    }

    fn done(&self, status: TurnStatus, error: Option<String>) {
        if !self.finished.swap(true, Ordering::SeqCst) {
            let _ = self.sink.send(Emit::TurnDone { status, error });
        }
    }

    fn stop(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.wake.notify_all();
        let pid = *self.running.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(pid) = pid {
            let _ = std::thread::Builder::new().name("custom-kill".into()).spawn(move || {
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    let _ = std::process::Command::new("taskkill").args(["/T", "/F", "/PID", &pid.to_string()])
                        .creation_flags(0x0800_0000).stdin(std::process::Stdio::null())
                        .stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status();
                }
                #[cfg(not(windows))]
                let _ = pid;
            });
        }
    }

    fn wait_answer(&self, request: &str) -> Option<String> {
        let mut answers = self.answers.lock().unwrap_or_else(|e| e.into_inner());
        answers.insert(request.to_string(), None);
        loop {
            if self.cancelled.load(Ordering::SeqCst) {
                answers.remove(request);
                return None;
            }
            if let Some(Some(answer)) = answers.get(request) {
                let answer = answer.clone();
                answers.remove(request);
                return Some(answer);
            }
            answers = self.wake.wait_timeout(answers, Duration::from_millis(500)).unwrap_or_else(|e| e.into_inner()).0;
        }
    }
}

pub struct CustomProvider {
    turn: Option<Arc<Shared>>,
}

pub fn new(_exe: PathBuf) -> CustomProvider {
    CustomProvider { turn: None }
}

struct Job {
    shared: Arc<Shared>,
    session: Session,
    fresh: bool,
    model: ModelConfig,
    endpoint: Endpoint,
    mode: ChatPermissionMode,
    plan: bool,
    cwd: PathBuf,
    turn: String,
    text: String,
}

impl ChatProvider for CustomProvider {
    fn capabilities(&self) -> ChatProviderCapabilities {
        capabilities_from(&apis())
    }

    fn start_turn(&mut self, ctx: TurnContext, sink: Sender<Emit>) -> Result<(), String> {
        if self.turn.as_ref().is_some_and(|t| !t.finished.load(Ordering::SeqCst)) {
            return Err("This chat is still working. Stop it or wait for it to finish.".into());
        }
        let all = apis();
        let (api, model) = pick(&all, ctx.thread.model.as_deref()).ok_or_else(|| match ctx.thread.model.as_deref() {
            Some(m) if !m.is_empty() => format!("The model {m} is no longer under Settings → Custom APIs. Choose another model."),
            _ => "No model API is set. Add one under Settings → Custom APIs.".to_string(),
        })?;
        let loaded = ctx.native_id.and_then(Session::load);
        let fresh = loaded.is_none();
        let session = loaded.unwrap_or_else(Session::new);
        let text = if fresh && ctx.native_id.is_some() { ctx.recovery_text.unwrap_or(ctx.text) } else { ctx.text };
        let shared = Arc::new(Shared {
            cancelled: AtomicBool::new(false),
            finished: AtomicBool::new(false),
            answers: Mutex::new(HashMap::new()),
            wake: Condvar::new(),
            sink,
            running: Mutex::new(None),
        });
        let job = Job {
            shared: Arc::clone(&shared),
            session,
            fresh,
            endpoint: endpoint_for(&api),
            model,
            mode: ctx.thread.mode,
            plan: ctx.thread.plan,
            cwd: ctx.cwd.to_path_buf(),
            turn: ctx.turn_id.to_string(),
            text: text.to_string(),
        };
        std::thread::Builder::new().name("custom-agent".into()).spawn(move || run(job))
            .map_err(|e| format!("The agent could not start: {e}"))?;
        self.turn = Some(shared);
        Ok(())
    }

    fn cancel(&mut self) -> Result<(), String> {
        let Some(turn) = self.turn.as_ref() else { return Err("Nothing is running.".into()) };
        turn.stop();
        turn.done(TurnStatus::Interrupted, None);
        Ok(())
    }

    fn approve(&mut self, request_id: &str, decision: &str) -> Result<(), String> {
        let Some(turn) = self.turn.as_ref() else { return Err("This chat is not waiting for an answer.".into()) };
        let mut answers = turn.answers.lock().unwrap_or_else(|e| e.into_inner());
        match answers.get_mut(request_id) {
            Some(slot @ None) => {
                *slot = Some(decision.to_string());
                turn.wake.notify_all();
                Ok(())
            }
            _ => Err("This chat is not waiting for that answer.".into()),
        }
    }

    fn stop(&mut self) {
        if let Some(turn) = self.turn.take() {
            turn.stop();
            turn.done(TurnStatus::Interrupted, None);
        }
    }

    fn stop_confirmed(&mut self) -> Result<(), String> {
        self.stop();
        Ok(())
    }
}

impl Drop for CustomProvider {
    fn drop(&mut self) {
        self.stop();
    }
}

fn is_overflow(error: &ApiError) -> bool {
    let text = match error {
        ApiError::Status(code, message) if *code == 400 || *code == 413 || *code == 422 => message.to_lowercase(),
        ApiError::Other(message) => message.to_lowercase(),
        _ => return false,
    };
    ["context length", "context_length", "context window", "maximum context", "too long", "max_seq_len", "exceeds", "too many tokens", "prompt is too long"]
        .iter().any(|k| text.contains(k))
}

fn names(error: &ApiError, field: &str) -> bool {
    matches!(error, ApiError::Status(400 | 422, m) if m.contains(field))
}

struct Step {
    completion_field: bool,
    usage_option: bool,
    turn_input: i64,
    turn_output: i64,
}

impl Job {
    fn stopped(&self) -> bool {
        self.shared.cancelled.load(Ordering::SeqCst)
    }

    fn save(&self) {
        if self.stopped() {
            return;
        }
        if let Err(e) = self.session.save() {
            crate::logline(&format!("[chat] custom agent: {e}"));
        }
    }

    fn note(&self, id: &str, text: &str) {
        let mut item = ChatItem::new(id, ChatItemKind::Note, text);
        item.status = Some(ChatItemStatus::Completed);
        self.shared.emit(Emit::Item(item));
    }

    fn fail(&self, message: String) {
        if self.stopped() {
            return;
        }
        let mut item = ChatItem::new(format!("{}-error", self.turn), ChatItemKind::Error, message.as_str());
        item.status = Some(ChatItemStatus::Failed);
        self.shared.emit(Emit::Item(item));
        self.shared.done(TurnStatus::Failed, Some(message));
    }

    fn tools_chars(&self, tools: &[Value]) -> usize {
        tools.iter().map(|t| t.to_string().len()).sum()
    }

    fn budget(&self) -> u64 {
        self.model.context.saturating_sub(self.model.max_output).saturating_sub(512).max(1024)
    }

    fn compact(&mut self, tools: &[Value], step: &mut Step, force: bool, n: usize) -> Result<(), ApiError> {
        let extra = self.tools_chars(tools);
        let limit = (self.budget() as f64 * COMPACT_AT) as u64;
        if !force && self.session.estimate(extra) <= limit {
            return Ok(());
        }
        let pruned = self.session.prune_tool_results();
        if !force && self.session.estimate(extra) <= limit {
            if pruned > 0 {
                self.note(&format!("{}-pruned-{n}", self.turn), "Older tool output was shortened to keep the conversation within the model's context.");
            }
            return Ok(());
        }
        let keep = (self.model.context as f64 * RETAIN) as u64;
        if let Some(split) = self.session.split_for_summary(keep) {
            let mut messages: Vec<Value> = self.session.messages[..split].to_vec();
            messages.push(json!({ "role": "user", "content": session::COMPACTION_INSTRUCTION }));
            let body = api::request_body(&self.model.id, &messages, tools, self.model.max_output.min(4096), step.completion_field, false);
            let shared = Arc::clone(&self.shared);
            match api::stream(&self.endpoint, &body, &|| shared.cancelled.load(Ordering::SeqCst), &mut |_| {}) {
                Ok(reply) if !reply.text.trim().is_empty() => {
                    self.session.replace_with_checkpoint(split, &reply.text);
                    self.note(&format!("{}-compacted-{n}", self.turn), "The conversation was summarized to fit the model's context.");
                }
                Err(ApiError::Cancelled) => return Err(ApiError::Cancelled),
                _ => {}
            }
        }
        while self.session.estimate(extra) > self.budget() && self.session.drop_oldest() {}
        Ok(())
    }

    fn approval(&self, n: usize, call_id: &str, name: &str, args: &Value, ws: &Workspace, outside: bool, grant: &str) -> Option<String> {
        let (kind, summary, detail) = tools::approval_summary(name, args, ws, outside);
        let request = format!("{}-{n}-{call_id}", self.turn);
        let mut item = ChatItem::new(format!("{request}-approval"), ChatItemKind::Approval, "");
        item.title = Some(name.to_string());
        let mut options = vec![ChatApprovalOption { id: "allow".into(), label: "Allow once".into(), detail: None, destructive: None }];
        if self.mode != ChatPermissionMode::ReadOnly || name != tools::shell_name() {
            options.push(ChatApprovalOption { id: "session".into(), label: tools::grant_label(grant).into(), detail: None, destructive: None });
        }
        options.push(ChatApprovalOption { id: "deny".into(), label: "Deny".into(), detail: None, destructive: None });
        item.approval = Some(ChatApproval { request_id: request.clone(), kind, summary, detail, options, decision: None });
        self.shared.emit(Emit::Approval(item));
        self.shared.wait_answer(&request)
    }

    fn call_tool(&mut self, n: usize, call: &api::Call) -> Option<String> {
        let ws = Workspace::new(&self.cwd);
        let item_id = format!("{}-tool-{n}-{}", self.turn, call.id);
        let args: Value = if call.arguments.trim().is_empty() {
            json!({})
        } else {
            match serde_json::from_str(&call.arguments) {
                Ok(v) => v,
                Err(e) => return Some(format!("Error: the arguments were not valid JSON ({e}). Send them again as one JSON object.")),
            }
        };
        let Some(kind) = tools::kind_of(&call.name) else {
            return Some(format!("Error: there is no tool named {}.", call.name));
        };
        if kind == Kind::Write && (self.plan || self.mode == ChatPermissionMode::ReadOnly) {
            return Some(match tools::decide(self.mode, self.plan, kind, false, &|_| false) {
                Decision::Refuse(why) => why,
                _ => "[denied]".into(),
            });
        }
        let outside = kind != Kind::Todo && !ws.contains(&tools::target_of(&call.name, &args, &ws));
        let granted = self.session.granted.clone();
        match tools::decide(self.mode, self.plan, kind, outside, &|g| granted.contains(g)) {
            Decision::Run => {}
            Decision::Refuse(why) => return Some(why),
            Decision::Ask { grant } => match self.approval(n, &call.id, &call.name, &args, &ws, outside, grant).as_deref() {
                Some("allow") => {}
                Some("session") => {
                    self.session.granted.insert(grant.to_string());
                }
                Some(_) => return Some("[denied by the user] The user did not allow this action.".into()),
                None => return None,
            },
        }
        if self.stopped() {
            return None;
        }
        let stop = &self.shared.cancelled;
        let outcome = match call.name.as_str() {
            "read" => tools::read(&item_id, &args, &ws),
            "glob" => tools::glob(&item_id, &args, &ws, stop),
            "grep" => tools::grep(&item_id, &args, &ws, stop),
            "write" => tools::write(&item_id, &args, &ws),
            "edit" => tools::edit(&item_id, &args, &ws),
            "todo_write" => tools::todo(&format!("{}-todos", self.turn), &args),
            _ => {
                let mut started = ChatItem::new(&item_id, ChatItemKind::Command, "");
                started.title = Some(tools::head(args["command"].as_str().unwrap_or(""), 512));
                started.detail = args["description"].as_str().map(String::from);
                started.status = Some(ChatItemStatus::InProgress);
                started.streaming = true;
                self.shared.emit(Emit::Item(started));
                tools::command(&item_id, &args, &ws, stop, &self.shared.running)
            }
        };
        if let Some(mut item) = outcome.item {
            item.streaming = false;
            self.shared.emit(Emit::Item(item));
        }
        if self.stopped() {
            return None;
        }
        Some(outcome.result)
    }

    fn one_request(&mut self, n: usize, tools: &[Value], step: &mut Step) -> Result<api::Reply, ApiError> {
        let body = api::request_body(&self.model.id, &self.session.messages, tools, self.model.max_output, step.completion_field, step.usage_option);
        let text_id = format!("{}-a{n}", self.turn);
        let reasoning_id = format!("{}-r{n}", self.turn);
        let (mut text_open, mut reasoning_open) = (false, false);
        let shared = Arc::clone(&self.shared);
        let reply = api::stream(&self.endpoint, &body, &|| shared.cancelled.load(Ordering::SeqCst), &mut |piece| match piece {
            Piece::Text(t) => {
                if !text_open {
                    text_open = true;
                    let mut item = ChatItem::new(&text_id, ChatItemKind::Assistant, "");
                    item.streaming = true;
                    shared.emit(Emit::Item(item));
                }
                shared.emit(Emit::Delta { item_id: text_id.clone(), text: t.to_string() });
            }
            Piece::Reasoning(r) => {
                if !reasoning_open {
                    reasoning_open = true;
                    let mut item = ChatItem::new(&reasoning_id, ChatItemKind::Reasoning, "");
                    item.streaming = true;
                    shared.emit(Emit::Item(item));
                }
                shared.emit(Emit::Delta { item_id: reasoning_id.clone(), text: r.to_string() });
            }
        })?;
        if reasoning_open {
            let mut item = ChatItem::new(&reasoning_id, ChatItemKind::Reasoning, tools::head(&reply.reasoning, TEXT_BYTES));
            item.status = Some(ChatItemStatus::Completed);
            self.shared.emit(Emit::Item(item));
        }
        if text_open {
            let mut item = ChatItem::new(&text_id, ChatItemKind::Assistant, tools::head(&reply.text, TEXT_BYTES));
            item.status = Some(ChatItemStatus::Completed);
            self.shared.emit(Emit::Item(item));
        }
        Ok(reply)
    }

    fn request(&mut self, n: usize, tools: &[Value], step: &mut Step) -> Result<api::Reply, ApiError> {
        let mut overflowed = false;
        loop {
            match self.one_request(n, tools, step) {
                Err(e) if names(&e, "max_tokens") && !step.completion_field => step.completion_field = true,
                Err(e) if names(&e, "max_completion_tokens") && step.completion_field => step.completion_field = false,
                Err(e) if names(&e, "stream_options") && step.usage_option => step.usage_option = false,
                Err(e) if is_overflow(&e) && !overflowed => {
                    overflowed = true;
                    self.compact(tools, step, true, n)?;
                }
                other => return other,
            }
        }
    }

    fn turn(&mut self) {
        if self.fresh {
            self.shared.emit(Emit::NativeId(self.session.id.clone()));
        }
        self.session.forget_old_reasoning();
        self.session.set_system(&system_prompt(&self.model.id, self.mode, self.plan, &self.cwd));
        self.session.messages.push(json!({ "role": "user", "content": self.text }));
        self.save();
        let writes = !(self.plan || self.mode == ChatPermissionMode::ReadOnly);
        let tools = tools::definitions(writes);
        let mut step = Step { completion_field: false, usage_option: true, turn_input: 0, turn_output: 0 };
        for n in 0..MAX_STEPS {
            if self.stopped() {
                return;
            }
            if let Err(e) = self.compact(&tools, &mut step, false, n) {
                if !matches!(e, ApiError::Cancelled) {
                    self.fail(e.text());
                }
                return;
            }
            let chars_before = self.session.chars();
            let extra = self.tools_chars(&tools);
            let reply = match self.request(n, &tools, &mut step) {
                Ok(r) => r,
                Err(ApiError::Cancelled) => return,
                Err(e) => return self.fail(e.text()),
            };
            if let Some((input, output)) = reply.usage {
                if self.session.chars() == chars_before {
                    self.session.learn(extra, input);
                }
                step.turn_input += input;
                step.turn_output += output;
                self.shared.emit(Emit::Usage(ChatUsage { input_tokens: step.turn_input, output_tokens: step.turn_output, cost_usd: None }));
            }
            let mut message = json!({ "role": "assistant", "content": reply.text });
            if !reply.calls.is_empty() {
                message["tool_calls"] = json!(reply.calls.iter().map(|c| json!({
                    "id": c.id, "type": "function", "function": { "name": c.name, "arguments": if c.arguments.trim().is_empty() { "{}" } else { c.arguments.as_str() } }
                })).collect::<Vec<_>>());
                if !reply.reasoning.is_empty() {
                    message["reasoning_content"] = json!(reply.reasoning);
                }
            }
            self.session.messages.push(message);
            if reply.calls.is_empty() {
                self.save();
                if reply.finish.as_deref() == Some("length") {
                    self.note(&format!("{}-cut", self.turn), "The answer reached the model's output limit and was cut off.");
                }
                self.shared.done(TurnStatus::Completed, None);
                return;
            }
            for call in &reply.calls {
                let Some(result) = self.call_tool(n, call) else { return };
                self.session.messages.push(json!({ "role": "tool", "tool_call_id": call.id, "content": result }));
            }
            self.save();
        }
        self.fail(format!("The agent stopped after {MAX_STEPS} steps without finishing. Send a message to let it go on."));
    }
}

fn run(mut job: Job) {
    job.turn();
    if !job.stopped() {
        job.shared.done(TurnStatus::Completed, None);
    }
}

fn key_name(id: &str) -> Result<String, String> {
    if valid_api_id(id) { Ok(format!("{KEY_PREFIX}{id}")) } else { Err("Invalid API id".into()) }
}

pub fn handle(op: &str, input: &Value) -> Value {
    let result: Result<Value, String> = (|| match op {
        "models" => {
            let base = input["baseUrl"].as_str().map(str::trim).filter(|b| b.starts_with("http://") || b.starts_with("https://"))
                .ok_or("Enter an http:// or https:// base URL.")?;
            let typed = input["apiKey"].as_str().map(str::trim).filter(|k| !k.is_empty()).map(String::from);
            let stored = match input["id"].as_str() {
                Some(id) if typed.is_none() && valid_api_id(id) => crate::secrets::value_of(&key_name(id)?),
                _ => None,
            };
            let models = api::list_models(&Endpoint { base_url: base.to_string(), api_key: typed.or(stored) })?;
            Ok(json!({ "ok": true, "models": models }))
        }
        "test" => {
            let id = input["id"].as_str().ok_or("An API id is required")?;
            let all = apis();
            let api = all.iter().find(|a| a.id == id).ok_or("Save the API first.")?;
            let model = input["model"].as_str().and_then(|m| api.models.iter().find(|x| x.id == m)).or_else(|| api.models.first())
                .ok_or("Add a model first.")?;
            let body = api::request_body(&model.id, &[json!({ "role": "user", "content": "Reply with just the word: ok" })], &[], model.max_output.min(2048), false, false);
            let started = std::time::Instant::now();
            let reply = api::stream(&endpoint_for(api), &body, &|| false, &mut |_| {}).map_err(|e| e.text())?;
            let text = if reply.text.trim().is_empty() && !reply.reasoning.trim().is_empty() { "(it only thought; no answer within the output limit)".to_string() } else { tools::head(reply.text.trim(), 200) };
            Ok(json!({ "ok": true, "reply": text, "ms": started.elapsed().as_millis() as u64 }))
        }
        "keyStatus" => Ok(json!({ "ok": true, "status": crate::secrets::status(&key_name(input["id"].as_str().unwrap_or(""))?) })),
        "setKey" => {
            let value = input["value"].as_str().ok_or("A key is required")?;
            Ok(json!({ "ok": true, "status": crate::secrets::set(&key_name(input["id"].as_str().unwrap_or(""))?, value) }))
        }
        "deleteKey" => Ok(json!({ "ok": true, "status": crate::secrets::delete(&key_name(input["id"].as_str().unwrap_or(""))?) })),
        other => Err(format!("Unknown custom API operation: {other}")),
    })();
    result.unwrap_or_else(|error| json!({ "ok": false, "error": error }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> Value {
        json!({ "customApis": [
            { "id": "chen", "name": "chen", "baseUrl": "http://192.168.188.2:5000/v1", "models": [
                { "id": "Cyber-Frost-35B-EXL3-v2-16GB", "label": "Cyber-Frost 35B", "context": 49152, "maxOutput": 8192 },
                { "id": "other", "context": 10 }
            ] },
            { "id": "Bad Id", "baseUrl": "http://x" },
            { "id": "nourl", "baseUrl": "ftp://x" }
        ] })
    }

    #[test]
    fn apis_come_from_the_settings_and_bad_rows_are_left_out() {
        let apis = apis_from(&settings());
        assert_eq!(apis.len(), 1);
        assert_eq!(apis[0].models[0].context, 49152);
        assert_eq!(apis[0].models[1].label, "other");
        assert_eq!(apis[0].models[1].context, DEFAULT_CONTEXT, "a context too small to be real falls back");
        assert!(apis_from(&json!({})).is_empty());
    }

    #[test]
    fn capabilities_list_every_model_and_all_four_modes() {
        let caps = capabilities_from(&apis_from(&settings()));
        assert!(caps.installed && caps.supports_resume && caps.supports_plan);
        assert_eq!(caps.models[0].id, "chen/Cyber-Frost-35B-EXL3-v2-16GB");
        assert_eq!(caps.models[0].detail.as_deref(), Some("chen · 48k context"));
        assert_eq!(caps.models[0].is_default, Some(true));
        assert_eq!(caps.modes.len(), 4);
        let empty = capabilities_from(&[]);
        assert!(!empty.installed && empty.modes.is_empty() && empty.reason.is_some());
    }

    #[test]
    fn a_model_is_picked_by_id_or_the_first_by_default() {
        let apis = apis_from(&settings());
        assert_eq!(pick(&apis, None).unwrap().1.id, "Cyber-Frost-35B-EXL3-v2-16GB");
        assert_eq!(pick(&apis, Some("chen/other")).unwrap().1.id, "other");
        assert!(pick(&apis, Some("chen/gone")).is_none(), "a removed model is not silently swapped");
    }

    #[test]
    fn the_prompt_states_the_folder_and_the_mode() {
        let p = system_prompt("m", ChatPermissionMode::AcceptEdits, false, Path::new("D:/proj"));
        assert!(p.contains("coding agent powered by the m model"));
        assert!(p.contains("workspace-write") && p.contains("D:/proj"));
        let p = system_prompt("m", ChatPermissionMode::FullAccess, true, Path::new("D:/proj"));
        assert!(p.contains("Plan mode"));
    }

    #[test]
    fn todays_date_is_a_real_date() {
        let d = today();
        assert_eq!(d.len(), 10);
        assert!(d.starts_with("20"));
    }

    #[test]
    #[ignore]
    fn live_turn_against_a_real_api() {
        let url = std::env::var("SPALE_CUSTOM_LIVE_URL").expect("SPALE_CUSTOM_LIVE_URL");
        let model = std::env::var("SPALE_CUSTOM_LIVE_MODEL").expect("SPALE_CUSTOM_LIVE_MODEL");
        let key = std::env::var("SPALE_CUSTOM_LIVE_KEY").ok().filter(|k| !k.is_empty());
        let mode = match std::env::var("SPALE_CUSTOM_LIVE_MODE").as_deref() {
            Ok("ask") => ChatPermissionMode::Ask,
            Ok("readOnly") => ChatPermissionMode::ReadOnly,
            Ok("full") => ChatPermissionMode::FullAccess,
            _ => ChatPermissionMode::AcceptEdits,
        };
        let answer = std::env::var("SPALE_CUSTOM_LIVE_ANSWER").unwrap_or_else(|_| "allow".into());
        let cwd = std::env::temp_dir().join(format!("spale-custom-live-{}", crate::core::now_ms()));
        std::fs::create_dir_all(&cwd).unwrap();
        std::fs::write(cwd.join("notes.txt"), "alpha line\nbeta line\n").unwrap();
        let prompt = std::env::var("SPALE_CUSTOM_LIVE_PROMPT").unwrap_or_else(|_| "Read notes.txt, then create upper.txt containing only its first line in capital letters, then run a command that prints how many files are in this folder. Finish with one short sentence.".into());
        let (tx, rx) = std::sync::mpsc::channel();
        let shared = Arc::new(Shared {
            cancelled: AtomicBool::new(false),
            finished: AtomicBool::new(false),
            answers: Mutex::new(HashMap::new()),
            wake: Condvar::new(),
            sink: tx,
            running: Mutex::new(None),
        });
        let mut provider = CustomProvider { turn: Some(Arc::clone(&shared)) };
        let job = Job {
            shared: Arc::clone(&shared),
            session: Session::new(),
            fresh: true,
            model: ModelConfig { label: model.clone(), id: model, context: 49_152, max_output: 4096 },
            endpoint: Endpoint { base_url: url, api_key: key },
            mode,
            plan: false,
            cwd: cwd.clone(),
            turn: "live".into(),
            text: prompt,
        };
        let worker = std::thread::spawn(move || run(job));
        let started = std::time::Instant::now();
        let mut deltas = 0usize;
        loop {
            match rx.recv_timeout(Duration::from_secs(300)) {
                Ok(Emit::Delta { .. }) => deltas += 1,
                Ok(Emit::Item(i)) => println!("ITEM {:?} {:?} title={:?} detail={:?} exit={:?} text={:?}", i.kind, i.status, i.title, i.detail, i.exit_code, tools::head(&i.text, 300)),
                Ok(Emit::Approval(i)) => {
                    let a = i.approval.unwrap();
                    println!("APPROVAL {:?} {} -> answering {answer}", a.kind, a.summary);
                    std::thread::sleep(Duration::from_millis(200));
                    if answer == "cancel" {
                        provider.cancel().unwrap();
                    } else {
                        provider.approve(&a.request_id, &answer).unwrap();
                    }
                }
                Ok(Emit::Usage(u)) => println!("USAGE in={} out={}", u.input_tokens, u.output_tokens),
                Ok(Emit::NativeId(id)) => println!("SESSION {id}"),
                Ok(Emit::TurnDone { status, error }) => {
                    println!("DONE {status:?} {error:?} after {:?}, {deltas} deltas", started.elapsed());
                    break;
                }
                Err(e) => panic!("no end: {e}"),
            }
        }
        worker.join().unwrap();
        for entry in std::fs::read_dir(&cwd).unwrap().flatten() {
            println!("FILE {} = {:?}", entry.file_name().to_string_lossy(), std::fs::read_to_string(entry.path()).unwrap_or_default());
        }
        let _ = std::fs::remove_dir_all(&cwd);
    }

    #[test]
    fn overflow_errors_are_recognised() {
        assert!(is_overflow(&ApiError::Status(400, "This model's maximum context length is 8192 tokens".into())));
        assert!(is_overflow(&ApiError::Other("Prompt exceeds max_seq_len".into())));
        assert!(!is_overflow(&ApiError::Status(401, "bad key".into())));
    }
}

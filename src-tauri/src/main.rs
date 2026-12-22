#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]


mod agent;
mod i18n;
mod channel_delivery;
mod other_spaces;
mod popout;
mod accounts;
mod agentspeed;
mod usagelimits;
mod agentusage;
mod leveldb;
mod this_computer;
mod browser_places;
mod sshconversation;
mod clitrust;
mod agentbus;
mod swarm_permissions;
mod external_agents;
mod automation;
mod automation_runner;
mod automation_android;
mod automation_files_git;
mod automation_content;
mod automation_projects;
mod automation_browser;
mod automation_history;
mod automation_import;
mod automation_floating;
mod automation_owner_views;
mod automation_os;
mod automation_artifacts;
mod automation_runner_controls;
mod automation_metadata;
mod automation_global_settings;
mod automation_android_setup;
mod automation_wsl;
mod automation_game_mode;
mod automation_ai_model;
mod automation_setup_metadata;
mod automation_explorer;
mod automation_skills_local;
mod automation_android_disconnect;
mod automation_android_avds;
mod automation_pair_interjection;
mod automation_terminal_transfer;
mod automation_teleport;
mod automation_adb;
mod automation_host_settings;
mod automation_android_install;
mod automation_chat_folder;
mod automation_setup_path;
mod automation_provider_settings;
mod automation_cli_install;
mod automation_android_signing;
mod automation_admin_console;
mod automation_profile_logs;
mod automation_terminal_insert;
mod agenthooks;
mod addons_hooks;
mod board;
mod entity_names;
mod browser;
mod browser_bridge;
mod browser_crew;
mod browser_edits;
mod ipc_security;
mod ai;
mod android;
mod android_emulator;
mod android_gpu;
mod android_diagnostics;
mod terminal_diagnostics;
mod androidnew;
mod androidproj;
mod androidsdk;
mod claude_sessions;
mod claudeapi;
mod clip;
mod core;
mod data;
mod dialogs;
mod files;
mod dropped_files;
mod float;
mod fsdir;
mod fault_log;
mod fsgit;
mod gamemode;
mod hooks;
mod clicaps;
mod slashcmds;
mod clidefaults;
mod cli_update;
mod app_update;
mod clinehub;
mod terminal_output;
mod hooks_load_watch;
mod registry;
mod links;
mod launch_config;
mod lifetime;
mod mcp;
mod memcfg;
mod memchange;
mod memdistill;
mod memindex;
mod memjournal;
mod memmcp;
mod agent_bridge;
mod memvault;
mod notes;
mod overlay;
mod swarmfs;
mod picker;
mod procs;
mod project;
mod resource;
mod provider_resources;
#[cfg(test)]
mod resource_measurement;
mod renderer_memory;
mod webview_recovery;
mod full_screen;
mod main_viewport;
mod managed_process;
mod background_work;
mod resource_policy;
mod resource_system;
mod swarm_history;
mod swarm_branches;
mod swarm_workflow;
mod terminal_archive;
mod terminal_continuity;
mod session_history;
mod session_history_migration;
mod agent_draft_close;
mod chat_process;
mod chat_files;
mod chat_providers;
mod chat_runtime;
mod chat_store;
mod gui_input;
mod provider_history;
mod runner;
mod schema;
mod secrets;
mod sshkey;
mod sshhostkey;
mod moonlight;
mod sshsignins;
mod sunshine;
mod sshhost;
mod sshdiscover;
mod sshaccount;
mod tailnet_card;
mod sshupload;
mod terminal_host;
mod phone_trust;
mod desk;
mod sshremote;
mod sshtyped;
mod remote_link;
mod remote_paths;
mod web_link;
mod agent_secrets;
mod settings_storage;
mod setup;
mod shells;
mod skillsfs;
mod shortcuts;
mod stream;
mod system;
mod diagnostic_report;
mod diagnostic_details;
mod machine_profile;
mod term;
mod terminal_runtime;
mod toolchain;
mod toolinstall;
mod tray;
mod treewatch;
mod workspace;

use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;


static LOG_TO_STDERR: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static ADDONS_OPEN_REQUEST: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub fn logline_to_stderr() {
    LOG_TO_STDERR.store(true, std::sync::atomic::Ordering::SeqCst);
}

pub fn logline(msg: &str) {
    static LOG_TX: std::sync::OnceLock<std::sync::mpsc::SyncSender<String>> = std::sync::OnceLock::new();
    let tx = LOG_TX.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::sync_channel::<String>(4096);
        let spawned = std::thread::Builder::new().name("logline".into()).spawn(move || {
            use std::io::Write;
            for line in rx {
                if LOG_TO_STDERR.load(std::sync::atomic::Ordering::SeqCst) {
                    eprintln!("{line}");
                } else {
                    println!("{line}");
                    let _ = std::io::stdout().flush();
                }
                let path = core::user_data_path().join("boot.log");
                let _ = std::fs::create_dir_all(core::user_data_path());
                if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
                    if f.metadata().map(|m| m.len()).unwrap_or(0) > 1_000_000 {
                        drop(f);
                        let _ = std::fs::write(&path, b"");
                        let Ok(fresh) = std::fs::OpenOptions::new().append(true).open(&path) else { continue };
                        f = fresh;
                    }
                    let _ = writeln!(f, "{line}");
                }
            }
        });
        if spawned.is_err() {
            eprintln!("[logline] no logging thread; lines will be lost");
        }
        tx
    });
    let _ = tx.try_send(msg.to_string());
}

#[derive(Default)]
struct Events(Mutex<Vec<(String, tauri::ipc::Channel<serde_json::Value>)>>);

impl Events {
    fn subscribe(&self, label: String, ch: tauri::ipc::Channel<serde_json::Value>) {
        let mut channels = self.0.lock().unwrap();
        channels.retain(|(owner, _)| owner != &label);
        channels.push((label, ch));
    }

    fn unsubscribe(&self, label: &str) { self.0.lock().unwrap().retain(|(owner,_)| owner != label); }

    fn emit(&self, name: &str, payload: serde_json::Value) {
        self.deliver(name, payload, None);
    }

    fn emit_to(&self, label: &str, name: &str, payload: serde_json::Value) {
        self.deliver(name, payload, Some(label));
    }

    fn deliver(&self, name: &str, payload: serde_json::Value, only: Option<&str>) {
        let message = serde_json::json!({ "event": name, "payload": payload });
        self.0.lock().unwrap().retain(|(label, ch)| {
            if only.is_some_and(|want| want != label) {
                return true;
            }
            channel_delivery::send(ch, message.clone()).is_ok()
        });
    }
}

fn draft_window_labels(app: &tauri::AppHandle) -> Vec<String> {
    app.windows().into_keys()
        .filter(|label| label == "main" || label.starts_with("float-")).collect()
}

struct NativeDraftClose {
    request: String,
    target: String,
    all_windows: bool,
    committed: bool,
    ready_to_close: bool,
    done: std::sync::mpsc::SyncSender<Result<(), String>>,
}
static NATIVE_DRAFT_CLOSE: Mutex<Option<NativeDraftClose>> = Mutex::new(None);

fn draft_close_labels(app: &tauri::AppHandle, target: &str, all_windows: bool) -> Vec<String> {
    if all_windows { draft_window_labels(app) }
    else if app.get_window(target).is_some() { vec![target.to_string()] }
    else { Vec::new() }
}
fn register_draft_window(label: &str) -> Result<(), String> {
    let pending = NATIVE_DRAFT_CLOSE.lock().map_err(|_| "Native draft close is unavailable")?;
    if pending.as_ref().is_some_and(|p| p.committed) {
        return Err("A window is closing. Draft editing cannot start until it finishes.".into());
    }
    agent_draft_close::register(label)
}
fn release_native_drafts(app: &tauri::AppHandle, request: &str) {
    let events = app.state::<Arc<Events>>();
    let _ = agent_draft_close::release(request, &|label, event, payload| {
        events.emit_to(label, event, payload);
    });
}

fn native_draft_close_requested(app: &tauri::AppHandle, label: &str) -> Option<bool> {
    let mut state = NATIVE_DRAFT_CLOSE.lock().unwrap_or_else(|e| e.into_inner());
    let pending = state.as_ref().filter(|p| p.target == label)?;
    if !pending.ready_to_close { return Some(false); }
    let validation = agent_draft_close::validate(&pending.request,
        draft_close_labels(app, &pending.target, pending.all_windows));
    if let Err(error) = validation {
        let pending = state.take().unwrap();
        release_native_drafts(app, &pending.request);
        let _ = pending.done.try_send(Err(error));
        return Some(false);
    }
    state.as_mut().unwrap().committed = true;
    Some(true)
}
fn native_draft_window_destroyed(app: &tauri::AppHandle, label: &str) {
    let mut state = NATIVE_DRAFT_CLOSE.lock().unwrap_or_else(|e| e.into_inner());
    let _ = agent_draft_close::unregister(label);
    if state.as_ref().is_some_and(|p| p.target == label) {
        if state.as_ref().is_some_and(|p| final_app_exit(&p.target, p.all_windows, p.committed, p.ready_to_close)) {
            let _ = state.as_ref().unwrap().done.try_send(Ok(()));
            drop(state);
            app.exit(0);
            return;
        }
        let pending = state.take().unwrap();
        release_native_drafts(app, &pending.request);
        let _ = pending.done.try_send(Ok(()));
    }
}

fn final_app_close(target: &str, all_windows: bool) -> bool { target == "main" && all_windows }
fn final_app_exit(target: &str, all_windows: bool, committed: bool, ready_to_close: bool) -> bool {
    final_app_close(target, all_windows) && committed && ready_to_close
}

fn finish_confirmed_app_close(
    proof: impl FnOnce() -> Result<(), String>,
    drain: impl FnOnce() -> Result<(), String>,
    close: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    proof()?;
    drain()?;
    close()
}

fn close_draft_window(app: &tauri::AppHandle, target: &str, all_windows: bool) -> Result<(), String> {
    let events = app.state::<Arc<Events>>();
    let request = agent_draft_close::prepare(draft_close_labels(app, target, all_windows),
        &|label, event, payload| events.emit_to(label, event, payload))?;
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let final_quit = final_app_close(target, all_windows);
    {
        let mut state = NATIVE_DRAFT_CLOSE.lock().unwrap_or_else(|e| e.into_inner());
        if state.is_some() {
            release_native_drafts(app, &request);
            return Err("Another native window close is still in progress.".into());
        }
        *state = Some(NativeDraftClose { request: request.clone(), target: target.into(),
            all_windows, committed: false, ready_to_close: false, done: tx });
    }
    let proof = || {
        let mut state = NATIVE_DRAFT_CLOSE.lock().unwrap_or_else(|e| e.into_inner());
        let pending = state.as_mut().filter(|p| p.request == request).ok_or("The native close request changed.")?;
        agent_draft_close::validate(&request, draft_close_labels(app, target, all_windows))?;
        if app.get_window(target).is_none() { return Err("The window already closed. Its identity cannot be reused.".into()); }
        pending.committed = final_quit;
        Ok(())
    };
    let dispatch = || {
        let mut state = NATIVE_DRAFT_CLOSE.lock().unwrap_or_else(|e| e.into_inner());
        let pending = state.as_mut().filter(|p| p.request == request).ok_or("The native close request changed.")?;
        agent_draft_close::validate(&request, draft_close_labels(app, target, all_windows))?;
        let window = app.get_window(target).ok_or("The window already closed. Its identity cannot be reused.")?;
        pending.ready_to_close = true;
        window.close().map_err(|e| e.to_string())
    };
    let closing = if final_quit {
        finish_confirmed_app_close(proof, || app.state::<Arc<term::Terminals>>().end_project(), dispatch)
    } else {
        proof().and_then(|()| dispatch())
    };
    if let Err(error) = closing {
        let mut state = NATIVE_DRAFT_CLOSE.lock().unwrap_or_else(|e| e.into_inner());
        if state.as_ref().is_some_and(|p| p.request == request) { state.take(); }
        release_native_drafts(app, &request);
        return Err(error);
    }
    match rx.recv_timeout(std::time::Duration::from_secs(8)) {
        Ok(result) => result,
        Err(_) => {
            let mut state = NATIVE_DRAFT_CLOSE.lock().unwrap_or_else(|e| e.into_inner());
            if state.as_ref().is_some_and(|p| p.request == request && p.committed) {
                return Err("The native window is still closing. Its saved drafts remain protected.".into());
            }
            if state.as_ref().is_some_and(|p| p.request == request) {
                state.take();
                release_native_drafts(app, &request);
            }
            Err("The native window did not close. It remains open; retry close.".into())
        }
    }
}

#[cfg(test)]
mod native_final_close_tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn app_quit_policy_keeps_independent_float_and_main_only_close_local() {
        assert!(final_app_close("main", true));
        assert!(!final_app_close("main", false));
        assert!(!final_app_close("float-one", false));
        assert!(!final_app_close("float-one", true));
        assert!(final_app_exit("main", true, true, true));
        assert!(!final_app_exit("main", true, false, false));
        assert!(!final_app_exit("main", true, true, false));
        assert!(!final_app_exit("main", true, false, true));
        assert!(!final_app_exit("main", false, true, true));
        assert!(!final_app_exit("float-one", true, true, true));
    }

    #[test]
    fn proof_and_final_durability_precede_window_destruction() {
        let events = RefCell::new(Vec::new());
        let cancelled = finish_confirmed_app_close(
            || Err("draft cancelled".into()),
            || { events.borrow_mut().push("drain"); Ok(()) },
            || { events.borrow_mut().push("close"); Ok(()) },
        );
        assert_eq!(cancelled.unwrap_err(), "draft cancelled");
        assert!(events.borrow().is_empty());
        let failed = finish_confirmed_app_close(
            || { events.borrow_mut().push("proof"); Ok(()) },
            || { events.borrow_mut().push("drain"); Err("disk unavailable".into()) },
            || { events.borrow_mut().push("close"); Ok(()) },
        );
        assert_eq!(failed.unwrap_err(), "disk unavailable");
        assert_eq!(*events.borrow(), vec!["proof", "drain"]);
        events.borrow_mut().clear();
        finish_confirmed_app_close(
            || { events.borrow_mut().push("proof"); Ok(()) },
            || { events.borrow_mut().push("drain"); Ok(()) },
            || { events.borrow_mut().push("close"); Ok(()) },
        ).unwrap();
        assert_eq!(*events.borrow(), vec!["proof", "drain", "close"]);
    }
}

fn emit_agent_hook(events: &Arc<Events>, app: &tauri::AppHandle, name: &str, mut payload: serde_json::Value) {
    if name == "claude:hookEvent" {
        app.state::<Arc<term::Terminals>>().history_hook(&payload);
        browser_bridge::agent_event(&payload);
        if let Some(event) = payload.get_mut("event").and_then(serde_json::Value::as_object_mut) {
            event.insert("spale_notifications_enabled".into(), serde_json::json!(hooks::is_installed()));
        }
    }
    events.emit(name, payload);
}

#[derive(Default)]
struct FrameMailbox { in_flight:bool, pending:Option<Vec<u8>> }
impl FrameMailbox {
    fn offer(&mut self,packet:Vec<u8>)->Option<Vec<u8>>{
        if self.in_flight {self.pending=Some(packet);None}
        else{self.in_flight=true;Some(packet)}
    }
    fn ack(&mut self)->Option<Vec<u8>>{
        let next=self.pending.take();self.in_flight=next.is_some();next
    }
}
struct FrameSubscriber {label:String,id:u64,channel:tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>,mailbox:FrameMailbox}
#[derive(Default)]
struct Frames(Mutex<Vec<FrameSubscriber>>);
impl Frames {
    fn subscribe(&self,label:String,id:u64,channel:tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>){
        let mut subs=self.0.lock().unwrap();subs.retain(|s|s.label!=label);
        subs.push(FrameSubscriber{label,id,channel,mailbox:FrameMailbox::default()});
    }
    fn unsubscribe(&self,label:&str,id:Option<u64>){self.0.lock().unwrap().retain(|s|s.label!=label||id.is_some_and(|id|id!=s.id));}
    fn send(&self,packet:Vec<u8>){
        self.0.lock().unwrap().retain_mut(|s|match s.mailbox.offer(packet.clone()){
            Some(packet)=>channel_delivery::send(&s.channel,tauri::ipc::InvokeResponseBody::Raw(packet)).is_ok(),None=>true,
        });
    }
    fn ack(&self,label:&str,id:u64){
        self.0.lock().unwrap().retain_mut(|s|{
            if s.label!=label||s.id!=id{return true;}
            s.mailbox.ack().is_none_or(|p|channel_delivery::send(&s.channel,tauri::ipc::InvokeResponseBody::Raw(p)).is_ok())
        });
    }
}
#[tauri::command]
fn frames_ack(id:u64,window:tauri::Window,webview:tauri::Webview,frames:tauri::State<'_,Arc<Frames>>)->Result<(),String>{ipc_security::require_app(&webview)?;frames.ack(window.label(),id);Ok(())}
#[cfg(test)]
mod frame_mailbox_tests {
    use super::FrameMailbox;
    #[test] fn stalled_renderer_retains_only_latest_frame(){
        let mut q=FrameMailbox::default();assert_eq!(q.offer(vec![0]),Some(vec![0]));
        for i in 1..=255{assert_eq!(q.offer(vec![i]),None);}
        assert_eq!(q.ack(),Some(vec![255]));assert_eq!(q.ack(),None);assert!(!q.in_flight);
    }
}

#[tauri::command]
fn frames_subscribe(
    channel: tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>,
    frames: tauri::State<'_, Arc<Frames>>,
    window:tauri::Window,
    id:u64,
    webview:tauri::Webview,
) -> Result<(),String> {
    ipc_security::require_app(&webview)?;
    frames.subscribe(window.label().to_string(),id,channel);
    Ok(())
}
#[tauri::command]
fn frames_unsubscribe(id:u64,window:tauri::Window,webview:tauri::Webview,frames:tauri::State<'_,Arc<Frames>>)->Result<(),String> {ipc_security::require_app(&webview)?;frames.unsubscribe(window.label(),Some(id));Ok(())}

#[tauri::command]
fn events_subscribe(
    channel: tauri::ipc::Channel<serde_json::Value>,
    events: tauri::State<'_, Arc<Events>>,
    window: tauri::Window,
    webview: tauri::Webview,
) -> Result<(), String> {
    ipc_security::require_app(&webview)?;
    events.subscribe(window.label().to_string(), channel);
    Ok(())
}

#[derive(Default)]
struct CallLog(Mutex<Vec<String>>);


#[tauri::command]
async fn bridge(
    method: String,
    args: serde_json::Value,
    state: tauri::State<'_, Arc<CallLog>>,
    terms: tauri::State<'_, Arc<term::Terminals>>,
    events: tauri::State<'_, Arc<Events>>,
    frames: tauri::State<'_, Arc<Frames>>,
    app: tauri::AppHandle,
    window: tauri::Window,
    webview: tauri::Webview,
) -> Result<serde_json::Value, String> {
    ipc_security::require_app(&webview)?;
    let (log, terms, events, frames) = (
        Arc::clone(state.inner()),
        Arc::clone(terms.inner()),
        Arc::clone(events.inner()),
        Arc::clone(frames.inner()),
    );
    if WINDOW_THREAD_METHODS.contains(&method.as_str()) {
        let (tx, rx) = std::sync::mpsc::channel();
        let handle = app.clone();
        handle
            .run_on_main_thread(move || {
                let _ = tx.send(bridge_sync(method, args, log, terms, events, frames, app, window));
            })
            .map_err(|e| format!("the window's thread could not be reached: {e}"))?;
        return tauri::async_runtime::spawn_blocking(move || rx.recv())
            .await
            .map_err(|e| format!("the bridge call did not finish: {e}"))?
            .map_err(|_| "the window did not answer".to_string())?;
    }
    tauri::async_runtime::spawn_blocking(move || bridge_sync(method, args, log, terms, events, frames, app, window))
        .await
        .map_err(|e| format!("the bridge call did not finish: {e}"))?
}

const WINDOW_THREAD_METHODS: [&str; 9] = [
    "setWindowTitle",
    "popoutClose",
    "windowIsMaximized",
    "windowMinimize",
    "windowStartDrag",
    "windowMaximize",
    "windowToggleMaximize",
    "windowClose",
    "toggleFullscreen",
];

#[allow(clippy::too_many_arguments)]
#[allow(non_snake_case)]
fn bridge_sync(
    method: String,
    args: serde_json::Value,
    state: Arc<CallLog>,
    terms: Arc<term::Terminals>,
    events: Arc<Events>,
    frames: Arc<Frames>,
    app: tauri::AppHandle,
    window: tauri::Window,
) -> Result<serde_json::Value, String> {
    {
        let mut log = state.0.lock().unwrap();
        if log.len() >= 1024 { log.drain(..256); }
        log.push(method.clone());
        logline(&format!("[bridge] #{:<3} {}", log.len(), method));
    }
    let started = std::time::Instant::now();

    let S = |i: usize| args.get(i).and_then(|v| v.as_str()).unwrap_or("");
    let B = |i: usize| args.get(i).and_then(|v| v.as_bool()).unwrap_or(false);
    let N = |i: usize| -> i64 {
        args.get(i)
            .and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|t| t.parse().ok())))
            .unwrap_or(0)
    };
    let A = |i: usize| -> &serde_json::Value {
        args.get(i).unwrap_or(&serde_json::Value::Null)
    };
    let LIST = |i: usize| -> Vec<String> {
        args.get(i)
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
            .unwrap_or_default()
    };
    let ID = || -> String {
        args.as_array()
            .and_then(|a| a.last())
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string()
    };

    let out = match method.as_str() {
        "wslPlanRead" | "wslPrepareLaunch" | "wslHelperSnapshot" |
        "automationStatus" | "automationEnable" | "automationDisable" | "automationConnectionConfig" |
        "automationTake" | "automationComplete" | "automationActive" | "automationInternalLaunchArgs" | "automationInternalLaunchWitness" | "automationRestoreViewsPrepare" | "automationRunnerRead" | "automationRunnerStart" | "automationNativeExecute" | "automationProjectAccept" | "automationProjectFinish" |
        "automationPairInterjectionPlan" | "automationPairInterjectionBind" | "automationPairInterjectionRelease" | "automationTerminalTransferSource" | "automationCreateSkillDraft" | "automationUpdateSkillDraft" | "automationCliInstallSnapshot" |
        "automationTerminalInsertPlan" | "automationTerminalInsertBind" | "automationTerminalInsertRelease" | "terminalInsertOwnerEnded" |
        "automationExportNote" | "automationMemoryLayoutRead" | "automationMemoryLayoutSave" | "automationDeleteSkillDraft" | "automationProjectSnapshot" | "automationProjectRename" | "automationProjectSaveAs" | "automationCheckPaths" |
        "automationReportsCrashRead" | "automationReportsCrashSave" | "automationReportsCrashDismiss" |
        "automationMetadataProviderKeys" | "automationMetadataMcp" => {
            if window.label() != "main" { return Err("Automation controls belong to the main app document".into()); }
            let result = match method.as_str() {
                "wslPlanRead" => automation_wsl::read_plan(S(0))?,
                "wslPrepareLaunch" => automation_wsl::prepare_launch(A(0))?,
                "wslHelperSnapshot" => automation_projects::views::helper_snapshot(S(0),S(1),S(2))?,
                "automationStatus" => automation::status(),
                "automationEnable" => automation::enable(app.clone(), A(0))?,
                "automationDisable" => automation::disable(),
                "automationConnectionConfig" => automation::connection_config()?,
                "automationTake" => automation::take(S(0))?,
                "automationActive" => serde_json::json!(automation::still_active(S(0), S(1))),
                "automationInternalLaunchWitness" => automation::internal_launch_witness(S(0),S(1),S(2))?,
                "automationRestoreViewsPrepare" => automation::restore_views_prepare(S(0),S(1),A(2))?,
                "automationInternalLaunchArgs" => automation::internal_launch_args(S(0), S(1))?,
                "automationRunnerRead" => automation::runner_read(S(0), S(1))?,
                "automationRunnerStart" => automation::runner_start(S(0), S(1), &terms)?,
                "automationNativeExecute" => automation::native_execute(&app, S(0), S(1))?,
                "automationPairInterjectionPlan" => automation::pair_interjection_plan(S(0),S(1),A(2),&terms)?,
                "automationPairInterjectionBind" => automation::pair_interjection_bind(S(0),S(1),A(2),A(3))?,
                "automationPairInterjectionRelease" => automation_pair_interjection::release(S(0),S(1),S(2))?,
                "automationTerminalTransferSource" => automation::terminal_transfer_source(S(0),S(1),&terms)?,
                "automationCliInstallSnapshot" => automation_cli_install::snapshot(),
                "automationTerminalInsertPlan" => automation::terminal_insert_plan(S(0),S(1),&terms)?,
                "automationTerminalInsertBind" => automation::terminal_insert_bind(S(0),S(1),A(2))?,
                "automationTerminalInsertRelease" => automation_terminal_insert::release(S(0),S(1),S(2))?,
                "terminalInsertOwnerEnded" => { automation_terminal_insert::invalidate_target(S(0)); serde_json::json!(true) },
                "automationCreateSkillDraft" => skillsfs::create_private(S(0),S(1)),
                "automationUpdateSkillDraft" => skillsfs::update_private(S(0),S(1),S(2)),
                "automationProjectAccept" => automation::project_accept(S(0),S(1))?,
                "automationProjectFinish" => automation::project_finish(S(0),B(1))?,
                "automationExportNote" => automation_content::export_note(S(0),S(1),S(2))?,
                "automationMemoryLayoutRead" => automation_content::memory_layout_read(S(0))?,
                "automationMemoryLayoutSave" => automation_content::memory_layout_save(S(0),S(1),A(2))?,
                "automationDeleteSkillDraft" => automation_content::delete_skill_draft(S(0),S(1))?,
                "automationProjectSnapshot" => automation_projects::snapshot(S(0))?,
                "automationProjectRename" => automation_projects::rename(S(0),S(1),S(2))?,
                "automationProjectSaveAs" => automation_projects::save_as(S(0),S(1),S(2))?,
                "automationCheckPaths" => automation::check_job_paths(S(0),S(1),A(2))?,
                "automationReportsCrashRead" => system::automation_crash_snapshot()?,
                "automationReportsCrashSave" => system::automation_crash_save(S(0),S(1))?,
                "automationReportsCrashDismiss" => system::automation_crash_dismiss(S(0))?,
                "automationMetadataProviderKeys" => automation_metadata::provider_keys(),
                "automationMetadataMcp" => mcp::automation_server_metadata(),
                _ => automation::complete(S(0), S(1), B(2), A(3).clone())?,
            };
            if matches!(method.as_str(), "automationEnable" | "automationDisable") {
                events.emit("automation:changed", automation::status());
            }
            result
        }
        "automationFloatingExecute" => {
            if window.label()!="main" {return Err("Only the main app may dispatch detached automation".into());}
            automation_floating::execute(&app,S(0),S(1),S(2))?
        },
        "automationFloatingCheck" => automation_floating::check(window.label(),S(0),A(1))?,
        "automationFloatingComplete" => automation_floating::complete(window.label(),S(0),A(1),args.get(2).and_then(|v|v.as_str()))?,
        "automationFloatingSaveNote" => automation_floating::save_note(window.label(),S(0),A(1),A(2))?,
        "automationFloatingSaveMemory" => automation_floating::save_memory(window.label(),S(0),A(1),A(2))?,
        "automationMemoryEditorSave" => {
            if window.label()!="main" {return Err("Only the main editor may save this automation receipt".into());}
            automation::memory_editor_save(S(0),S(1),S(2),A(3),A(4))?
        },
        "automationNoteEditorSave" => {
            if window.label()!="main" {return Err("Only the main editor may save this automation receipt".into());}
            automation::note_editor_save(S(0),S(1),A(2).as_i64().ok_or("Invalid Note identity")?,A(3),A(4))?
        },
        "automationFloatingDock" => automation_floating::dock(&app,window.label(),S(0),S(1),A(2))?,
        "ownerViewRequest" => automation_owner_views::request(&app,window.label(),S(0),A(1))?,
        "ownerViewClaim" => automation_owner_views::claim(window.label(),S(0))?,
        "ownerViewCheck" => automation_owner_views::check(window.label(),S(0))?,
        "ownerViewComplete" => automation_owner_views::complete(window.label(),S(0),A(1))?,
        "openExternalUrl" => {
            links::open_external(args.get(0).and_then(|v| v.as_str()).unwrap_or(""));
            serde_json::json!(true)
        }

        "getSettings" | "loadSettings" => core::read_settings(data::current_user_id()),
        "saveSettings" => {
            let out = project::save_settings(A(0));
            if out == serde_json::json!(true) && A(0).get("performance").is_some() { resource::configure(&A(0)["performance"]); }
            if out == serde_json::json!(true) { i18n::settings_saved(A(0)); }
            tray::apply_settings(&app);
            system::apply_login_item(tray::settings().start_on_startup);
            out
        }
        "traySetStatus" => tray::set_status(&app, A(0)),
        "brandSetTheme" => tray::set_theme(&app, S(0)),

        "workspaceSave" => workspace::save(A(0)),
        "workspaceSaveAs" => workspace::save_as(S(0), A(1)),
        "workspaceRename" => workspace::rename(S(0), S(1)),
        "workspaceTerminalMode" => workspace::terminal_mode(S(0), S(1), A(2)),
        "claudeLastMode" => {
            let ev = events.clone();
            let (conversation, id) = (S(0).to_string(), S(1).to_string());
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": agentusage::claude_last_mode(&conversation) }));
            });
            serde_json::Value::Null
        }
        "workspaceLoad" => workspace::load(S(0)),
        "workspaceRead" => workspace::read(S(0)),
        "workspaceList" => workspace::list(args.get(0).and_then(|v| v.as_str())),
        "workspacePresets" => workspace::presets(args.get(0).and_then(|v| v.as_str())),
        "workspaceWindows" => workspace::windows(args.get(0).and_then(|v| v.as_str())),
        "workspaceAgentCounts" => workspace::agent_counts(args.get(0).and_then(|v| v.as_str())),
        "workspaceDelete" => workspace::delete(S(0)),
        "workspaceGetLast" => workspace::last(args.get(0)),

        "projectOpenPath" => project::open_path(S(0)),
        "projectSave" => project::save(S(0), A(1)),
        "projectCreateFile" => project::create_file(S(0), S(1), A(2)),
        "projectRenameFile" => project::rename_file(S(0), A(1)),
        "projectRemoveRecent" => project::remove_recent(S(0)),
        "projectCurrentSet" => {
            automation::project_changed(S(0));
            events.emit("automation:changed", automation::status());
            if S(0).is_empty() { terms.end_project()?; }
            else { lifetime::project_begin()?; }
            project::set_current(Some(S(0)));
            serde_json::Value::Null
        }
        "projectProcessesEnd" => { terms.end_project()?; serde_json::Value::Bool(true) },
        "projectProcessesEndIfIdle" => {
            if window.label()!="main"{return Err("Reviewed project switching belongs to the main app document".into());}
            lifetime::project_processes_end_if_idle(||{if !terms.list().as_array().is_some_and(|sessions|sessions.is_empty()){return Err("Close existing terminal sessions before switching projects by automation".into());}Ok(())})?;serde_json::Value::Bool(true)
        },
        "projectSetRecentPinned" => project::set_recent_pinned(S(0), B(1)),
        "projectSaveSession" => project::save_session(A(0)),
        "projectLoadSession" => project::load_session(A(0).as_str()),
        "projectClearSession" => project::clear_session(),

        "getPlaces" => project::places(),
        "getSession" => project::get_session(),



        "projectGetRecent" => project::recent(),
        "notesGetAll" => notes::all(),
        "notesCreate" => notes::create(A(0)),
        "notesUpdate" => notes::update(N(0), A(1)),
        "notesDelete" => notes::delete(N(0)),
        "notesDuplicate" => notes::duplicate(N(0)),
        "notesSearch" => notes::search(S(0)),
        "notebooksGetAll" => notes::notebooks(),
        "notebooksCreate" => notes::notebook_create(S(0), S(1), S(2)),
        "notebooksUpdate" => notes::notebook_update(N(0), S(1), S(2), S(3)),
        "notebooksDelete" => notes::notebook_delete(N(0)),
        "studySessionsGet" => notes::study_sessions(N(0)),
        "studySessionSave" => notes::study_session_save(A(0)),
        "studyStatsGet" => notes::study_stats(),

        "networkGetMode" => {
            let settings = core::read_settings(data::current_user_id());
            match settings.get("networkMode").and_then(|v| v.as_str()) {
                Some(m @ ("offline" | "lan" | "online")) => serde_json::json!(m),
                _ => serde_json::json!("online"),
            }
        }
        "gameModeGet" => gamemode::get(),
        "gameModeSetEnabled" => {
            let next = gamemode::set_enabled(B(0));
            let ev = events.clone();
            gamemode::changed(&next, &move |name, payload| ev.emit(name, payload));
            next
        }
        "claudeHooksState" => hooks::state(),
        "claudeHooksInstall" => {
            let ev = events.clone();
            hooks::install(move |name, payload| emit_agent_hook(&ev, &app, name, payload))
        }
        "claudeHooksUninstall" => hooks::uninstall(),
        "swarmHooksEnsure" => {
            let ev = events.clone();
            addons_hooks::ensure_ready_for_swarm(S(0), move |name, payload| emit_agent_hook(&ev, &app, name, payload))
        }
        "addonsHooksStatus" => addons_hooks::status(),
        "addonsHooksInstall" => {
            let ev = events.clone();
            addons_hooks::install(S(0), move |name, payload| emit_agent_hook(&ev, &app, name, payload))
        }
        "addonsHooksUninstall" => addons_hooks::uninstall(S(0)),
        "agentHooksList" => agenthooks::list(),
        "agentHooksInstall" => agenthooks::install(S(0)),
        "agentHooksUninstall" => agenthooks::uninstall(S(0)),
        "agentHooksInstallAll" => agenthooks::install_all(),
        "agentHooksUninstallAll" => agenthooks::uninstall_all(),
        "getHomePath" => serde_json::json!(std::env::var("USERPROFILE").unwrap_or_default()),

        "terminalCreate" => {
            let mut o = args.get(0).cloned().unwrap_or(serde_json::json!({}));
            if !o.is_object() { return Err("Terminal options must be an object.".into()); }
            o["_resourceWindow"] = serde_json::json!(window.label());
            let cwd = o.get("cwd").and_then(|v| v.as_str()).unwrap_or("");
            if !cwd.is_empty() && !core::folder_open_to_run(cwd) {
                return Err("Nothing runs in SpaleStudio's own data folder, where its keys and secrets are kept.".into());
            }
            terms.create(&o)?
        }
        "terminalWrite" => {
            let id = args.get(0).and_then(|v| v.as_str()).unwrap_or("");
            let data = args.get(1).and_then(|v| v.as_str()).unwrap_or("");
            terms.write(id, data);
            serde_json::json!(true)
        }
        "terminalSubmit" => {
            terms.submit_confirmed(S(0))?;
            serde_json::json!(true)
        }
        "terminalPaste" => {
            let id = args.get(0).and_then(|v| v.as_str()).unwrap_or("");
            let data = args.get(1).and_then(|v| v.as_str()).unwrap_or("");
            terms.paste_confirmed(id, &gui_input::paste(data, args.get(2).and_then(|v| v.as_str()))?)?;
            serde_json::json!(true)
        }
        "terminalResize" => {
            let id = args.get(0).and_then(|v| v.as_str()).unwrap_or("");
            let cols = args.get(1).and_then(|v| v.as_u64()).unwrap_or(120) as u16;
            let rows = args.get(2).and_then(|v| v.as_u64()).unwrap_or(30) as u16;
            terms.resize(id, cols, rows);
            serde_json::json!(true)
        }
        "terminalClose" => {
            let id = args.get(0).and_then(|v| v.as_str()).unwrap_or("");
            let outcome = terms.close_and_flush(id)?;
            if args.get(1).is_some_and(|options| options["report"] == true) {
                serde_json::json!({"ok": true, "recorded": outcome.recorded, "survivors": outcome.survivors,
                    "escaped": outcome.escaped, "remaining": outcome.remaining, "waitedMs": outcome.waited_ms})
            } else {
                serde_json::json!(true)
            }
        }
        "terminalList" => terms.list(),
        "terminalRuntimeStates" => terms.runtime_states(),
        "terminalRecoverShell" => terms.recover_shell(S(0), S(1), A(2).as_u64().unwrap_or(120).min(500) as u16,
            A(3).as_u64().unwrap_or(30).min(200) as u16)?,

        "fsReadDirectory" => fsdir::read_directory(S(0), A(1))?,
        "pickerListFolders" => picker::list_folders(S(0)),
        "pickerNotePicked" => picker::note_picked(S(0)),
        "fsListNames" => fsgit::list_names(args.get(0).and_then(|v| v.as_str()).unwrap_or(""))?,
        "fsReadFile" => fsgit::read_file(args.get(0).and_then(|v| v.as_str()).unwrap_or(""))?,
        "fsOpenExternal" => fsgit::open_external(args.get(0).and_then(|v| v.as_str()).unwrap_or(""))?,
        "fsReveal" => fsgit::reveal(args.get(0).and_then(|v| v.as_str()).unwrap_or(""))?,
        "gitIsRepo" => fsgit::is_repo(args.get(0).and_then(|v| v.as_str()).unwrap_or("")),
        "automationGitState" => fsgit::automation_state(S(0))?,
        "automationGitStatus" => fsgit::automation_status(S(0)),
        "automationDeviceSnapshot" => automation_android::device_snapshot(S(0))?,
        "automationFileFingerprint" => { if !core::folder_open_to_run(S(0)) {return Err(core::DATA_FOLDER_REFUSAL.into());} automation_android::file_fingerprint(S(0))? },
        "gitGetStatus" => fsgit::get_status(args.get(0).and_then(|v| v.as_str()).unwrap_or("")),
        "gitGetConfig" => fsgit::get_config(args.get(0).and_then(|v| v.as_str()).unwrap_or("")),

        "setWindowTitle" => {
            let t = args.get(0).and_then(|v| v.as_str()).unwrap_or("SpaleStudio");
            let _ = window.set_title(t);
            serde_json::json!(true)
        }
        "getHistory" => data::get_history(N(0)),
        "getHistoryForTerminal" => data::get_history_for_terminal(S(0), N(1)),
        "addHistory" => data::add_history(A(0)),
        "clearHistory" => data::clear_history(),
        "togglePin" => data::toggle_pin(N(0)),
        "deleteHistory" => data::delete_history(N(0)),
        "searchHistory" => data::search_history(S(0)),
        "usageSummary" => data::usage_summary(N(0)),

        "getSnippets" => data::get_snippets(),
        "addSnippet" => data::add_snippet(A(0)),
        "updateSnippet" => data::update_snippet(N(0), A(1)),
        "deleteSnippet" => data::delete_snippet(N(0)),
        "searchSnippets" => data::search_snippets(S(0)),

        "getAgents" => data::get_agents(args.get(0).and_then(|v| v.as_str())),
        "createAgent" => data::create_agent(A(0)),
        "updateAgent" => data::update_agent(N(0), A(1)),
        "deleteAgent" => data::delete_agent(N(0)),
        "duplicateAgent" => data::duplicate_agent(N(0)),

        "getConversations" => data::get_conversations(N(0)),
        "createConversation" => data::create_conversation(A(0)),
        "deleteConversation" => data::delete_conversation(N(0)),
        "getMessages" => data::get_messages(N(0)),
        "addMessage" => data::add_message(N(0), S(1), S(2)),

        "getAgentMemory" => data::get_agent_memory(N(0), args.get(1).and_then(|v| v.as_str())),
        "addAgentMemory" => data::add_agent_memory(A(0)),
        "updateAgentMemory" => data::update_agent_memory(N(0), S(1)),
        "deleteAgentMemory" => data::delete_agent_memory(N(0)),
        "cliCapabilities" => {
            let cli = S(0).to_string();
            let bin = S(1).to_string();
            let force = B(2);
            let cached = if force { None } else { clicaps::cached(&cli, &bin) };
            let fresh = cached
                .as_ref()
                .map(|v| {
                    let now = crate::core::now_ms() as u64;
                    let at = v.get("checkedAt").and_then(|x| x.as_u64()).unwrap_or(0);
                    now.saturating_sub(at) < clicaps::FRESH_MS
                })
                .unwrap_or(false);
            if fresh {
                return Ok(cached.unwrap_or_default());
            }
            if clicaps::begin_reading(&cli) {
                let ev = events.clone();
                let (c2, b2) = (cli.clone(), bin.clone());
                std::thread::spawn(move || {
                    let early = ev.clone();
                    let v = clicaps::capabilities_with(&c2, &b2, true, Some(&move |p| early.emit("cli:capabilities", p)));
                    clicaps::end_reading(&c2);
                    ev.emit("cli:capabilities", v);
                });
            }
            cached.unwrap_or_else(|| serde_json::json!({ "cli": cli, "pending": true }))
        }
        "cliDefaults" => clidefaults::answer(S(0), S(1), S(2), S(3)),
        "cliSlashCommands" => {
            let (cli, bin, cwd) = (S(0).to_string(), S(1).to_string(), S(2).to_string());
            let found = slashcmds::scan(&cli, &cwd);
            let known = if slashcmds::probes(&cli) { slashcmds::probed(&cli, &cwd) } else { None };
            let fresh = known.as_ref().is_some_and(|(_, fresh)| *fresh);
            let asking = slashcmds::probes(&cli) && !fresh && slashcmds::begin_probe(&cli, &cwd);
            if asking {
                let ev = events.clone();
                let (c2, b2, d2, found2) = (cli.clone(), bin, cwd.clone(), found.clone());
                std::thread::spawn(move || {
                    let reported = slashcmds::probe(&c2, &b2, &d2);
                    slashcmds::end_probe(&c2, &d2);
                    if let Some(reported) = reported {
                        ev.emit("cli:slashCommands", slashcmds::answer(&c2, &d2, slashcmds::merged(reported, found2), false));
                    }
                });
            }
            slashcmds::answer(&cli, &cwd, slashcmds::merged(known.map(|(list, _)| list).unwrap_or_default(), found), asking)
        }
        "clineHubEnsure" => clinehub::ensure(S(0))?,
        "cliPreparationStatus" => cli_update::status(S(0)),
        "appUpdateState" => app_update::state(),
        "appUpdateOutcome" => app_update::outcome(),
        "appUpdateCancel" => app_update::cancel(),
        "appUpdateDisarm" => app_update::disarm(),
        "appUpdateCheck" => {
            let id = S(0).to_string();
            let ev = events.clone();
            std::thread::spawn(move || {
                let tell: app_update::Tell = { let ev = ev.clone(); Arc::new(move |state| ev.emit(app_update::EVENT, state)) };
                ev.emit("call:done", serde_json::json!({ "id": id, "result": app_update::check(&tell) }));
            });
            serde_json::Value::Null
        }
        "appUpdateDownload" => {
            let ev = events.clone();
            app_update::download(Arc::new(move |state| ev.emit(app_update::EVENT, state)))?
        }
        "appUpdateArm" => {
            if window.label() != "main" { return Err("Only the main window closes SpaleStudio for an update.".into()); }
            app_update::arm(S(0))?
        }
        "cliPrepareLaunch" | "cliUpdateNow" => {
            let cli = S(0).to_string();
            let id = S(1).to_string();
            let ev = events.clone();
            let newest = method == "cliUpdateNow";
            std::thread::spawn(move || {
                let result = if newest { cli_update::update(&cli) } else { cli_update::prepare(&cli) };
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "cliResolve" => {
            let id = args.get(0).and_then(|v| v.as_str()).unwrap_or("");
            let base = id;
            let unsupported = machine_profile::unsupported_cli(base);
            let found = if unsupported.is_some() { None } else { toolchain::locate_cli_with_source(base) };
            match found {
                None if unsupported.is_some() => serde_json::json!({ "error": unsupported, "agent": id, "errorCode": "cpu-unsupported" }),
                None => serde_json::json!({ "error": "not-found", "agent": id }),
                Some((abs, source)) => { let mut r = cli_update::resolution(&abs); r["source"] = serde_json::json!(source); r }
            }
        }
        "runnerDetectConfigs" => {
            let dir = args.get(0).and_then(|v| v.as_str()).unwrap_or("");
            let mut out = Vec::new();
            if !dir.is_empty() && core::folder_open_to_run(dir) {
                let d = std::path::Path::new(dir);
                for (marker, name, command) in [
                    ("package.json", "npm run dev", "npm run dev"),
                    ("Cargo.toml", "cargo run", "cargo run"),
                    ("gradlew.bat", "gradlew build", "gradlew build"),
                    ("Makefile", "make", "make"),
                ] {
                    if d.join(marker).exists() {
                        out.push(serde_json::json!({
                            "name": name, "command": command, "cwd": dir,
                        }));
                    }
                }
            }
            serde_json::Value::Array(out)
        }
        "getCwd" => serde_json::json!(std::env::current_dir()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default()),
        "windowIsMaximized" => {
            serde_json::json!(full_screen::fills(&window))
        }
        "windowMinimize" => {
            let _ = window.minimize();
            serde_json::json!(true)
        }
        "windowStartDrag" => {
            let _ = window.start_dragging();
            serde_json::json!(true)
        }
        "windowMaximize" | "windowToggleMaximize" => {
            if full_screen::leave(&window) { return Ok(serde_json::json!(full_screen::fills(&window))); }
            let maxed = window.is_maximized().unwrap_or(false);
            let _ = if maxed { window.unmaximize() } else { window.maximize() };
            serde_json::json!(!maxed)
        }
        "windowClose" => {
            let _ = window.close();
            serde_json::json!(true)
        }
        "popoutClose" => {
            if window.label() != "main" { return Err("Only the main window closes its pop-outs".into()); }
            popout::close(&app, S(0))?;
            serde_json::json!(true)
        }
        "agentDraftRegister" => { register_draft_window(window.label())?; serde_json::json!(true) },
        "agentDraftCloseAck" => { agent_draft_close::ack(window.label(),S(0),B(1),S(2))?; serde_json::json!(true) },
        "confirmClose" => {
            if window.label() != "main" {
                return Err("Only the main window can confirm application close.".into());
            }
            close_draft_window(&app, "main", true)?;
            serde_json::json!(true)
        }
        "extensionsList" => serde_json::json!({ "available": [], "installed": {} }),

        "gitGetBranches" => fsgit::get_branches(args.get(0).and_then(|v| v.as_str()).unwrap_or("")),
        "gitGetLog" => fsgit::get_log(
            args.get(0).and_then(|v| v.as_str()).unwrap_or(""),
            args.get(1).and_then(|v| v.as_i64()).unwrap_or(50),
        ),
        "gitStashList" => fsgit::stash_list(args.get(0).and_then(|v| v.as_str()).unwrap_or("")),

        "terminalStart" => {
            let id = args.get(0).and_then(|v| v.as_str()).unwrap_or("");
            let cols = args.get(1).and_then(|v| v.as_u64()).unwrap_or(120) as u16;
            let rows = args.get(2).and_then(|v| v.as_u64()).unwrap_or(30) as u16;
            let ticket = args.get(3).and_then(|v| v.get("resourceTicket")).and_then(|v| v.as_str());
            terms.start_with_ticket(id, cols, rows, ticket, Some(window.label()))?;
            serde_json::json!(true)
        }

        "fsStat" => files::stat(args.get(0).and_then(|v| v.as_str()).unwrap_or("")),
        "fsWriteFile" => files::write_file(args.get(0).and_then(|v| v.as_str()).unwrap_or(""), args.get(1).and_then(|v| v.as_str()).unwrap_or("")),
        "fsWriteFileBase64" => files::write_file_base64(S(0), S(1)),
        "fsCreateFile" => files::create_file(args.get(0).and_then(|v| v.as_str()).unwrap_or(""), args.get(1).and_then(|v| v.as_str()).unwrap_or("")),
        "fsCreateFolder" => files::create_folder(args.get(0).and_then(|v| v.as_str()).unwrap_or(""), args.get(1).and_then(|v| v.as_str()).unwrap_or("")),
        "fsCreateFolderAnywhere" => files::create_folder_anywhere(args.get(0).and_then(|v| v.as_str()).unwrap_or(""), args.get(1).and_then(|v| v.as_str()).unwrap_or("")),
        "fsRename" => files::rename(args.get(0).and_then(|v| v.as_str()).unwrap_or(""), args.get(1).and_then(|v| v.as_str()).unwrap_or("")),
        "fsDuplicate" => files::duplicate(args.get(0).and_then(|v| v.as_str()).unwrap_or("")),
        "fsDelete" => files::delete(args.get(0).and_then(|v| v.as_str()).unwrap_or("")),
        "fsGetParent" => files::parent_of(args.get(0).and_then(|v| v.as_str()).unwrap_or("")),
        "fsSearch" => files::search(args.get(0).and_then(|v| v.as_str()).unwrap_or(""), args.get(1).and_then(|v| v.as_str()).unwrap_or("")),

        "editorSaveDraft" => files::save_draft(args.get(0).and_then(|v| v.as_str()).unwrap_or(""), args.get(1).and_then(|v| v.as_str()).unwrap_or(""), args.get(2).and_then(|v| v.as_i64())),
        "editorLoadDraft" => files::load_draft(args.get(0).and_then(|v| v.as_str()).unwrap_or("")),
        "editorDropDraft" => files::drop_draft(args.get(0).and_then(|v| v.as_str()).unwrap_or("")),

        "archiveList" => files::archive_list(args.get(0).and_then(|v| v.as_str()).unwrap_or("")),
        "archiveExtractAll" => files::archive_extract(args.get(0).and_then(|v| v.as_str()).unwrap_or(""), args.get(1).and_then(|v| v.as_str()).unwrap_or(""), None),
        "archiveExtractFile" => files::archive_extract(args.get(0).and_then(|v| v.as_str()).unwrap_or(""), args.get(2).and_then(|v| v.as_str()).unwrap_or(""), Some(args.get(1).and_then(|v| v.as_str()).unwrap_or(""))),

        "floatCreate" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let opts = A(0).clone();
            let handle = app.clone();
            std::thread::spawn(move || {
                let made = float::create(&handle, &opts, INIT);
                ev.emit("call:done", serde_json::json!({ "id": id, "result": made }));
            });
            serde_json::Value::Null
        }
        "floatClose" => {
            let panel = S(0).to_string();
            let out = float::close(&app, &panel)?;
            events.emit_to("main", "float:closed", serde_json::json!({ "panelId": panel }));
            out
        }
        "floatSetAlwaysOnTop" => float::set_always_on_top(&app, S(0), B(1))?,
        "floatMinimize" => float::minimize(&app, S(0)),
        "floatMaximize" => float::maximize(&app, S(0)),
        "floatGetIds" => float::ids(),
        "floatOpenTerminalLink" => float::open_terminal_link(&app, window.label(), S(0))?,
        "floatTerminalLinkAck" => float::terminal_link_ack(window.label(), S(0), args.get(1).and_then(|value|value.as_str()))?,
        "floatTabDrag" => {
            let translated = float::tab_drag(&app, A(0));
            events.emit_to("main", "float:tabDrag", translated);
            serde_json::Value::Null
        }
        "floatTabDropDone" => {
            let panel = S(0).to_string();
            events.emit_to(
                &float::label_of(&panel),
                "float:tabDropDone",
                serde_json::json!({ "filePath": S(1), "accepted": B(2) }),
            );
            serde_json::Value::Null
        }
        "terminalQueuedLaunch" => {
            terms.queued_launch(S(0),window.label())?;
            serde_json::json!(true)
        }
        "terminalExecutionRequest" => {
            match terms.execution_request(S(0),window.label(),A(1)) {
                Ok(lease)=>serde_json::json!({"ok":true,"lease":lease}),
                Err(reason)=>serde_json::json!({"ok":false,"queued":reason.starts_with("RESOURCE_QUEUED:"),"reason":reason.trim_start_matches("RESOURCE_QUEUED:").trim()}),
            }
        },
        "terminalExecutionCancel" => {terms.execution_cancel(S(0),window.label(),S(1))?;serde_json::json!({"ok":true})},
        "terminalExecutionGui" => {terms.execution_gui(S(0),window.label(),S(1),S(2),S(3),S(4),N(5).max(0) as u64,args.get(6).and_then(|v|v.as_str()))?;serde_json::json!({"ok":true})},
        "terminalExecutionPaste" => {terms.execution_paste(S(0),window.label(),S(1),false)?;serde_json::json!(true)},
        "terminalExecutionSubmit" => {terms.execution_paste(S(0),window.label(),S(1),true)?;serde_json::json!(true)},
        "floatDockBack" => float::dock_back(&app, window.label(), S(0), S(1), A(2))?,
        "floatDockBackAck" => float::dock_back_ack(window.label(), S(0), args.get(1).and_then(|v|v.as_str()))?,
        "floatRequestDockBack" => {
            if window.label() != "main" { return Err("Only the workspace may gather its detached panels".into()); }
            float::request_dock_back(&app, S(0))?
        },
        "floatSaveBounds" => {
            float::save_bounds(S(0), N(1) as f64, N(2) as f64, N(3) as f64, N(4) as f64);
            serde_json::Value::Null
        }

        "fsWatchFile" => {
            let ev = events.clone();
            system::watch(S(0), move |name, payload| ev.emit(name, payload))
        }
        "fsUnwatchFile" => system::unwatch(S(0)),
        "fsWatchTree" => {
            let ev = events.clone();
            treewatch::watch_tree(S(0), move |name, payload| ev.emit(name, payload))?
        }
        "fsWatchTreeDirs" => treewatch::watch_dirs(S(0), &LIST(1)),
        "fsWatchTreeFiles" => treewatch::watch_files(S(0), B(1)),
        "fsUnwatchTree" => treewatch::unwatch_tree(S(0)),
        "fsWatchTreeDescribe" => treewatch::describe(),
        "fsMoveInto" => files::move_into(S(0), S(1)),
        "fsCopyInto" => files::copy_into(S(0), S(1)),
        "fsImportBegin" => files::import_begin(S(0), S(1)),
        "fsImportChunk" => files::import_chunk(S(0), S(1)),
        "fsImportEnd" => files::import_end(S(0), B(1)),
        "getFileUrl" => system::file_url(S(0)),

        "nativeNotify" => {
            let ev = events.clone();
            system::notify(&app, S(0), S(1), A(2), A(3), move |name, payload| ev.emit(name, payload))
        }
        "notificationTakeRoute" => system::taken_route(),
        "notificationAckRoute" => system::acknowledge_route(S(0)),

        "crashGetPending" => system::crash_get_pending(),
        "crashDismiss" => system::crash_dismiss(),
        "crashOpenFolder" => system::crash_open_folder(),
        "crashSaveReport" => {
            let saved = system::crash_save(A(0));
            system::crash_dismiss();
            saved
        }

        "androidStartStreamMirror" | "androidStartScreenMirror" => {
            let ev = events.clone(); let fr = frames.clone();
            let device=S(0).to_string(); let config=A(1).clone(); let id=S(2).to_string();
            let generation=stream::prepare(&config);
            tauri::async_runtime::spawn_blocking(move || {
                let notify=ev.clone();
                let result=stream::start(generation,&device,&config,
                    move |frame,meta|fr.send(stream::packet(&frame,&meta)),
                    move |state,provider|notify.emit("android:streamState",serde_json::json!({"state":state,"provider":provider})));
                ev.emit("call:done",serde_json::json!({"id":id,"result":result}));
            });
            serde_json::Value::Null
        }
        "androidStopStreamMirror" | "androidStopScreenMirror" => stream::stop_session(S(0)),
        "terminalDiagnostics" => terminal_diagnostics::handle(S(0), A(1)),
        #[cfg(debug_assertions)]
        "terminalDebug" => terminal_diagnostics::debug(A(0)),
        "androidPreviewFault" => { android_diagnostics::fault(S(0)); serde_json::json!({"success":true}) },
        #[cfg(debug_assertions)]
        "androidDebug" => android_diagnostics::debug(A(0)),
        "androidDeviceTouch" => {
            let ev=events.clone(); let device=S(0).to_string(); let phase=S(1).to_string();
            let (x,y)=(N(2) as f64,N(3) as f64); let id=S(4).to_string();
            tauri::async_runtime::spawn(async move {
                let result=match android_emulator::touch(&device,&phase,x,y).await {
                    Some(Ok(()))=>serde_json::json!({"success":true}),
                    Some(Err(_))=>{android_diagnostics::fault("touch-failed");serde_json::json!({"success":false,"error":"Emulator touch failed"})},
                    None=>tauri::async_runtime::spawn_blocking(move||android::motion(&device,&phase,x,y)).await.unwrap_or(serde_json::json!({"success":false})),
                };
                ev.emit("call:done",serde_json::json!({"id":id,"result":result}));
            });
            serde_json::Value::Null
        }
        "androidIsScreenMirroring" => stream::is_mirroring(),
        "androidGetStreamStats" => stream::stats(),
        "androidUpdateStreamConfig" => serde_json::json!({ "success": true }),

        "androidDetectToolchain" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": androidsdk::detect_toolchain() }));
            });
            serde_json::Value::Null
        }
        "androidListAvds" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": androidsdk::list_avds() }));
            });
            serde_json::Value::Null
        }
        "androidCreateAvd" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let o = A(0).clone();
            std::thread::spawn(move || {
                let result = androidsdk::create_avd_request(&o);
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "androidDeleteAvd" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let name = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": androidsdk::delete_avd(&name) }));
            });
            serde_json::Value::Null
        }
        "androidLaunchEmulator" => {
            let ev = events.clone();
            let id = S(2).to_string();
            let (name, headless) = (S(0).to_string(), A(1).get("headless").and_then(serde_json::Value::as_bool).or_else(||A(1).as_bool()).unwrap_or(true));
            std::thread::spawn(move || {
                let notify=ev.clone();
                let result=androidsdk::launch_emulator(&name,headless,move|avd,error,launch_id|notify.emit("android:emulatorCrash",serde_json::json!({"avdName":avd,"error":error,"launchId":launch_id})));
                ev.emit("call:done",serde_json::json!({"id":id,"result":result}));
            });
            serde_json::Value::Null
        }
        "androidKillEmulator" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let request = A(0).clone();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": androidsdk::kill_emulator(&request) }));
            });
            serde_json::Value::Null
        }
        "androidListEmulatorGpuAdapters" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({"id":id,"result":androidsdk::list_emulator_gpu_adapters()}));
            });
            serde_json::Value::Null
        }
        "androidEmulatorLaunchStatus" => androidsdk::emulator_launch_status(A(0)),
        "androidGetEmulatorLaunchDiagnostics" => androidsdk::emulator_launch_diagnostics(S(0)),
        "androidEmulatorGraphicsSettings" => androidsdk::emulator_graphics_settings(A(0).as_bool() == Some(true)),
        "androidGetEmulatorSettings" => androidsdk::get_emulator_settings(),
        "androidSaveEmulatorSettings" => androidsdk::save_emulator_settings(A(0)),
        "androidApplyEmulatorSettingsToAvd" => androidsdk::apply_emulator_settings(S(0), A(1)),
        "androidListSystemImages" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": androidsdk::list_system_images() }));
            });
            serde_json::Value::Null
        }
        "androidListDeviceProfiles" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": androidsdk::list_device_profiles() }));
            });
            serde_json::Value::Null
        }
        "androidInstallSystemImage" => {
            let ev = events.clone();
            let call = S(1).to_string();
            let image = S(0).to_string();
            std::thread::spawn(move || {
                let reporter = ev.clone();
                let id = image.clone();
                let result = androidsdk::install_system_image(&image, &|percent, message| {
                    reporter.emit(
                        "android:installProgress",
                        serde_json::json!({ "id": id, "percent": percent, "message": message }),
                    );
                });
                ev.emit("call:done", serde_json::json!({ "id": call, "result": result }));
            });
            serde_json::Value::Null
        }
        "androidInstallToolAsync" | "androidInstallSdkComponent" | "androidInstallSdkComponentAsync" => {
            let ev = events.clone();
            let call = S(1).to_string();
            let tool = S(0).to_string();
            std::thread::spawn(move || {
                let reporter = ev.clone();
                let id = tool.clone();
                let result = toolinstall::install_tool(&tool, &|percent, message| {
                    reporter.emit(
                        "android:installProgress",
                        serde_json::json!({ "id": id, "percent": percent, "message": message }),
                    );
                });
                ev.emit("call:done", serde_json::json!({ "id": call, "result": result }));
            });
            serde_json::Value::Null
        }
        "androidGetToolInstallCommand" => toolinstall::manual_command(S(0)),
        "androidGetHostArch" => toolinstall::host_arch(),
        "androidGetSystemHardwareInfo" => androidsdk::system_hardware(),
        "systemMemory" => system::memory(),
        "resourceSnapshot" => resource::snapshot(),
        "resourceConfigure" => resource::configure(A(0)),
        "resourceRequest" => resource::request(A(0), window.label()),
        "resourceStartQueued" => resource::start_queued(A(0), window.label()),
        "resourceCancel" => resource::cancel(A(0), window.label()),
        "resourceReport" => resource::report(A(0), window.label()),
        "resourceSimulate" => resource::simulate(A(0)),
        "swarmHistory" => swarm_history::handle(S(0), A(1).clone()),
        "terminalParkExecution" => match terms.park_execution(S(0), window.label(), N(1), N(2)) {
            Ok(()) => serde_json::json!({"ok":true}),
            Err(reason) => serde_json::json!({"ok":false,"reason":reason}),
        },
        "terminalAcquireExecution" => match terms.acquire_execution(S(0), window.label()) {
            Ok(()) => serde_json::json!({"ok":true}),
            Err(reason) => serde_json::json!({"ok":false,"queued":reason.starts_with("RESOURCE_QUEUED:"),"reason":reason.trim_start_matches("RESOURCE_QUEUED: ")}),
        },
        "terminalCancelExecution" => match terms.cancel_execution(S(0), window.label()) {
            Ok(()) => serde_json::json!({"ok":true}),
            Err(reason) => serde_json::json!({"ok":false,"reason":reason}),
        },
        "terminalCheckAgentStart" => match terms.check_agent_start(S(0)) { Ok(()) => serde_json::json!({"ok":true}), Err(reason) => serde_json::json!({"ok":false,"reason":reason}) },
        "terminalArchiveRead" => terminal_archive::read(S(0), N(1).max(0) as u64, N(2).clamp(1024, 256 * 1024) as usize)?,
        "agentSessionHistory" => session_history::handle(S(0), A(1)),
        "chatThreads" => chat_runtime::handle(S(0), A(1)),
        "customApi" => {
            let ev = events.clone();
            let (op, input, id) = (S(0).to_string(), A(1).clone(), S(2).to_string());
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": chat_providers::custom::handle(&op, &input) }));
            });
            serde_json::Value::Null
        }
        "cliAccounts" => accounts::handle(S(0), A(1)),
        "usageLimits" => usagelimits::handle(A(0)),
        "providerHistoryList" => provider_history::list(A(0))?,
        "providerHistoryRead" => provider_history::read(A(0))?,
        "terminalGuiWrite" => { terms.gui_write(S(0), S(1), S(2), S(3), N(4).max(0) as u64, args.get(5).and_then(|v| v.as_str()))?; serde_json::json!({"ok":true}) },
        "terminalGuiInterrupt" => { terms.gui_interrupt(S(0), S(1))?; serde_json::json!({"ok":true}) },
        "terminalArchiveStatus" => terminal_archive::status(S(0))?,
        "terminalArchiveFlush" => terminal_archive::flush(S(0))?,
        "terminalArchiveCheckpoint" => terminal_archive::checkpoint(A(0))?,
        "terminalArchiveRestore" => terminal_archive::restore(S(0))?,
        "terminalContinuation" => {
            let fallback = match args.get(1) {
                None | Some(serde_json::Value::Null) => None,
                Some(value) => Some(value.as_str().ok_or("Invalid terminal history archive identity")?),
            };
            terminal_continuity::resolve(S(0), fallback)?
        },
        "terminalContinuationReconnect" => terms.reconnect_continuation(&A(0))?,
        "terminalHistoryFork" => terms.fork_history(S(0), S(1))?,
        "terminalHistoryForkBatch" => terms.fork_history_batch(&A(0))?,
        "terminalHistoryClaim" => terminal_continuity::claim(S(0), A(1))?,

        "addonsTakeOpenRequest" => serde_json::json!(window.label() == "main"
            && ADDONS_OPEN_REQUEST.swap(false, std::sync::atomic::Ordering::AcqRel)),
        "setupWasShown" => setup::was_shown(),
        "setupMarkShown" => setup::mark_shown(),
        "setupSetLocation" => setup::set_location(S(0)),
        "setupCancel" => setup::cancel(),
        "setupDetect" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": setup::detect() }));
            });
            serde_json::Value::Null
        }
        "setupAddToPath" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let dir = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": setup::add_to_path(&dir) }));
            });
            serde_json::Value::Null
        }
        "setupRun" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let ids = LIST(0);
            std::thread::spawn(move || {
                let p = ev.clone();
                let result = setup::run(&ids, move |name, payload| p.emit(name, payload));
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }

        "externalAgentSync" => external_agents::sync(&A(0)),
        "externalAgentDeliver" => external_agents::deliver(S(0),S(1),S(2),&A(3)),
        "externalAgentRevoke" => {
            let result=external_agents::revoke(S(0));
            events.emit("swarm-permissions:changed",swarm_permissions::snapshot());
            result
        }
        "swarmWorkflowCapabilities" => serde_json::json!({"schema":1,"roles":true,"taskOwnerBundles":true}),
        "swarmWorkflowPublish" | "swarmWorkflowWithdraw" | "swarmWorkflowList" | "swarmWorkflowRead" |
        "swarmWorkflowApprove" | "swarmWorkflowDecide" | "swarmWorkflowClaim" | "swarmWorkflowCommit" |
        "swarmWorkflowReceipt" | "swarmWorkflowReceipts" | "swarmWorkflowProject" => {
            let result=swarm_workflow::authority::handle(method.trim_start_matches("swarmWorkflow"),&[A(0).clone(),A(1).clone()]);
            if matches!(method.as_str(),"swarmWorkflowApprove"|"swarmWorkflowDecide"|"swarmWorkflowCommit") {
                events.emit("swarm-workflow:changed",serde_json::json!({"schema":1}));
            }
            result
        }
        "swarmWakeBudget" => resource::wake_budget::handle(window.label(), S(0), A(1)),
        "swarmPermissionsGet" => swarm_permissions::snapshot(),
        "swarmPermissionsSet" => {
            let result=swarm_permissions::update(S(0),S(1),A(2).as_u64().unwrap_or(u64::MAX));
            events.emit("swarm-permissions:changed",swarm_permissions::snapshot());
            result
        }
        "swarmPermissionsDecide" => {
            let result=swarm_permissions::decide_remembered(S(0),B(1),swarm_permissions::Scope::of(A(2)));
            if result["ok"] == true && result["action"].is_object() {
                browser_bridge::approved(&result["action"]);
                events.emit("agent-bus:workspace",result["action"].clone());
            }
            events.emit("swarm-permissions:changed",swarm_permissions::snapshot());
            result
        }
        "agentSecretPending" | "agentSecretAnswer" | "agentSecretForget" => {
            if window.label() != "main" { return Err("Only the main app answers an agent's request".into()); }
            match method.as_str() {
                "agentSecretPending" => agent_secrets::pending(),
                "agentSecretForget" => agent_secrets::forget(S(0)),
                _ => {
                    let result = agent_secrets::answer(S(0), A(1));
                    events.emit(agent_secrets::EVENT, serde_json::json!({ "schema": 1 }));
                    result
                }
            }
        }
        "agentBusList" => agentbus::agents(),
        "agentBusHistory" => agentbus::history(),
        "agentBusSetEnabled" => agentbus::set_enabled(B(0)),
        "agentBusIsEnabled" => agentbus::is_enabled(),
        "agentBusHold" => agentbus::hold(S(0), B(1), S(2)),
        "agentBusSetWorkspaces" => {
            if window.label() == "main" { agentbus::set_workspaces(A(0)) } else { serde_json::json!({ "ok": false }) }
        }

        "overlayToggle" => {
            let ev = events.clone();
            let id = S(0).to_string();
            let handle = app.clone();
            let allowed = core::read_settings(data::current_user_id())
                .get("overlay")
                .and_then(|o| o.get("enabled"))
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            std::thread::spawn(move || {
                let open = overlay::toggle(&handle, INIT, allowed);
                ev.emit("call:done", serde_json::json!({ "id": id, "result": open }));
            });
            serde_json::Value::Null
        }
        "overlayIsOpen" => serde_json::json!(overlay::is_open(&app)),
        "overlaySetInteractive" => {
            let ev = events.clone();
            overlay::set_interactive(&app, B(0), &move |name, payload| ev.emit(name, payload))
        }
        "overlayIsInteractive" => overlay::is_interactive(),
        "overlayPushState" => {
            let ev = events.clone();
            overlay::push_state(&app, A(0), &move |name, payload| ev.emit(name, payload));
            serde_json::Value::Null
        }
        "overlayShowHint" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let accelerator = S(0).to_string();
            let handle = app.clone();
            std::thread::spawn(move || {
                let p = ev.clone();
                let shown = overlay::show_hint(&handle, INIT, &accelerator, move |name, payload| {
                    p.emit(name, payload);
                });
                ev.emit("call:done", serde_json::json!({ "id": id, "result": shown }));
            });
            serde_json::Value::Null
        }

        "gameModeSetWatchlist" => {
            let next = gamemode::set_watchlist(&LIST(0));
            let ev = events.clone();
            gamemode::changed(&next, &move |name, payload| ev.emit(name, payload));
            next
        }
        "gameModeSetExes" => {
            let next = gamemode::set_exes(&LIST(0));
            let ev = events.clone();
            gamemode::changed(&next, &move |name, payload| ev.emit(name, payload));
            next
        }
        "gameModeIconFor" => gamemode::icon_for(S(0)),
        "gameModeOpenWindows" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": gamemode::open_windows() }));
            });
            serde_json::Value::Null
        }

        "runnerRunnableExtensions" => runner::runnable_extensions(),
        "runnerResolveRun" => runner::resolve_run(S(0), S(1)),
        "runnerResolveBuild" => runner::resolve_build(S(0), S(1)),
        "runnerPrepareLaunch" => runner::prepare_launch(S(0), S(1)),
        "androidGetAdvancedBuildCommand" => androidproj::advanced_build_command(A(0)),
        "androidFindBuildOutput" => androidproj::find_build_output(A(0)),
        "androidValidateBuildConfig" => androidproj::validate_build_config(A(0)),
        "androidFixGradleCache" => androidproj::fix_gradle_cache(S(0)),
        "androidOpenWindowsFeatures" => androidsdk::open_windows_features(),
        "androidSetSdkLocation" => androidsdk::set_sdk_root(S(0)),
        "androidCreateProject" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let opts = A(0).clone();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": androidnew::create_project(&opts) }));
            });
            serde_json::Value::Null
        }
        "androidCheckToolUpdates" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": androidnew::check_tool_updates() }));
            });
            serde_json::Value::Null
        }

        "androidRestartAdb" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": android::restart_adb() }));
            });
            serde_json::Value::Null
        }
        "androidPrewarmDeviceShell" => android::prewarm_shell(S(0)),
        "androidCleanupDeviceShell" => android::cleanup_shell(S(0)),

        "androidDeviceTap" => android::tap(S(0), N(1) as f64, N(2) as f64),
        "androidDeviceSwipe" => android::swipe(S(0), N(1) as f64, N(2) as f64, N(3) as f64, N(4) as f64, N(5)),
        "androidDeviceMotionStart" => android::motion(S(0), "start", N(1) as f64, N(2) as f64),
        "androidDeviceMotionMove" => android::motion(S(0), "move", N(1) as f64, N(2) as f64),
        "androidDeviceMotionEnd" => android::motion(S(0), "end", N(1) as f64, N(2) as f64),
        "androidDeviceKeyEvent" => android::key_event(S(0), N(1)),
        "androidDeviceInputText" => android::input_text(S(0), S(1)),

        "androidGetDeviceScreenSize" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let device = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": android::screen_size(&device) }));
            });
            serde_json::Value::Null
        }

        "androidFilesList" => {
            let ev = events.clone();
            let id = S(2).to_string();
            let (device, path) = (S(0).to_string(), S(1).to_string());
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": android::files_list(&device, &path) }));
            });
            serde_json::Value::Null
        }
        "androidFilesMkdir" => android::files_mkdir(S(0), S(1)),
        "androidFilesRm" => android::files_rm(S(0), S(1), B(2)),
        "androidFilesMv" => android::files_mv(S(0), S(1), S(2)),
        "androidFilesStorage" => android::files_storage(S(0), S(1)),
        "androidFilesPull" => {
            let ev = events.clone();
            let id = S(3).to_string();
            let (device, remote, local) = (S(0).to_string(), S(1).to_string(), S(2).to_string());
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": android::files_pull(&device, &remote, &local) }));
            });
            serde_json::Value::Null
        }
        "androidFilesPush" => {
            let ev = events.clone();
            let id = S(3).to_string();
            let (device, local, remote) = (S(0).to_string(), S(1).to_string(), S(2).to_string());
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": android::files_push(&device, &local, &remote) }));
            });
            serde_json::Value::Null
        }

        "androidInstallApk" => {
            let ev = events.clone();
            let id = S(2).to_string();
            let (apk, device) = (S(0).to_string(), S(1).to_string());
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": android::install_apk(&apk, &device) }));
            });
            serde_json::Value::Null
        }
        "androidUninstallApp" => {
            let ev = events.clone();
            let id = S(2).to_string();
            let (device, package) = (S(0).to_string(), S(1).to_string());
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": android::uninstall_app(&device, &package) }));
            });
            serde_json::Value::Null
        }
        "androidLaunchApp" => {
            let ev = events.clone();
            let n = args.as_array().map(|a| a.len()).unwrap_or(0);
            let id = args.get(n.saturating_sub(1)).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let activity = if n >= 4 { S(2).to_string() } else { String::new() };
            let (device, package) = (S(0).to_string(), S(1).to_string());
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": android::launch_app(&device, &package, &activity) }));
            });
            serde_json::Value::Null
        }

        "androidWifiPair" => {
            let ev = events.clone();
            let id = S(3).to_string();
            let (host, port, code) = (S(0).to_string(), S(1).to_string(), S(2).to_string());
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": android::wifi_pair(&host, &port, &code) }));
            });
            serde_json::Value::Null
        }
        "androidWifiConnect" => {
            let ev = events.clone();
            let id = S(2).to_string();
            let (host, port) = (S(0).to_string(), S(1).to_string());
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": android::wifi_connect(&host, &port) }));
            });
            serde_json::Value::Null
        }
        "androidWifiDisconnect" => android::wifi_disconnect(S(0)),
        "androidScanMdns" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": android::scan_mdns() }));
            });
            serde_json::Value::Null
        }

        "androidDetectProject" => androidproj::detect_project(S(0)),
        "androidDetectModules" => androidproj::detect_modules(S(0)),
        "androidDetectBuildVariants" => androidproj::detect_variants(S(0), S(1)),
        "androidGetBuildCommand" => androidproj::build_command(S(0), S(1)),
        "androidGetCleanCommand" => androidproj::clean_command(S(0)),
        "androidGetRunCommand" => androidproj::run_command(S(0), S(1), S(2), S(3)),
        "androidFindApk" => androidproj::find_apk(S(0)),
        "androidListBuildOutputs" => androidproj::list_build_outputs(S(0)),
        "androidDeleteBuildOutput" => androidproj::delete_build_output(S(0)),
        "androidCopyBuildOutput" => if args.as_array().is_some_and(|v|v.len()>2) {androidproj::copy_configured_build_output(S(0),S(1),args.get(2).and_then(|v|v.as_str()),args.get(3).unwrap_or(&serde_json::Value::Null))}else{androidproj::copy_build_output(S(0), S(1))},
        "androidListLayoutFiles" => androidproj::list_layout_files(S(0)),
        "androidReadLayoutXml" => androidproj::read_layout_xml(S(0)),
        "androidRevealInExplorer" => {
            if core::folder_open_to_run(S(0)) {
                agent::reveal_in_explorer(std::path::Path::new(S(0)));
            }
            serde_json::Value::Null
        }
        "androidWatchLayoutDir" => {
            let ev = events.clone();
            system::watch(S(0), move |name, payload| {
                let _ = name;
                ev.emit("android:layoutFileChanged", payload);
            })
        }
        "androidUnwatchLayoutDir" => system::unwatch(S(0)),

        "aiListModels" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": ai::list_models() }));
            });
            serde_json::Value::Null
        }
        "aiSetModel" => ai::set_model(S(0)),
        "assistChat" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let req = A(0).clone();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": ai::assist_chat(&req) }));
            });
            serde_json::Value::Null
        }
        "summarizeTerminalContext" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let payload = A(0).clone();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": ai::summarize_terminal(&payload) }));
            });
            serde_json::Value::Null
        }
        "nameConversation" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let payload = A(0).clone();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": ai::name_conversation(&payload) }));
            });
            serde_json::Value::Null
        }
        "aiCompleteCode" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let req = A(0).clone();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": ai::complete_code(&req) }));
            });
            serde_json::Value::Null
        }

        "toolchainDetectAll" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": toolchain::detect_all() }));
            });
            serde_json::Value::Null
        }
        "toolchainDetectOne" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let which = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": toolchain::detect_one(&which) }));
            });
            serde_json::Value::Null
        }

        "networkSetMode" => {
            let mode = S(0);
            if !matches!(mode, "offline" | "lan" | "online") {
                serde_json::json!({ "success": false, "error": "That is not a network mode." })
            } else {
                project::save_settings(&serde_json::json!({ "networkMode": mode }));
                serde_json::json!({ "success": true })
            }
        }

        "agentBusSend" => {
            let clean = agentbus::sanitize(S(1));
            if clean.is_empty() {
                serde_json::json!({ "ok": false, "error": "Nothing to send." })
            } else {
                let running = terms.list().as_array().is_some_and(|list| {
                    list.iter()
                        .any(|t| t.get("id").and_then(|v| v.as_str()) == Some(S(0)))
                });
                if running {
                    agentbus::write_then_submit(&|id, text| terms.paste_confirmed(id, text), S(0), &agentbus::send_line(&clean, B(2)))?;
                    serde_json::json!({ "ok": true })
                } else {
                    serde_json::json!({ "ok": false, "error": "That agent is not running any more." })
                }
            }
        }

        "extensionsInstallFromFile" | "extensionsInstallFromPath" => serde_json::json!({
            "ok": false,
            "error": "This build has no extensions to install.",
        }),
        "extensionsUninstall" | "extensionsSetEnabled" => serde_json::json!({
            "ok": false,
            "error": "Nothing is installed.",
        }),

        "shortcutCheckConflict" => shortcuts::check_conflict(&app, S(0)),
        "shortcutSet" => {
            let ev = events.clone();
            shortcuts::set(&app, S(0), S(1), move |name, payload| ev.emit(name, payload))
        }

        "spaleSettingsSetKey" => secrets::set(S(0), S(1)),
        "spaleSettingsGetKeyStatus" => secrets::status(S(0)),
        "spaleSettingsDeleteKey" => secrets::delete(S(0)),
        "sshPasswordSet" => secrets::ssh_password_set(S(0), S(1), S(2), S(3)),
        "sshKeyFolder" => sshkey::default_folder(),
        "sshKeyCreate" => sshkey::create(S(0), S(1))?,
        "sshKeyPrivate" => sshkey::private_key(S(0), S(1))?,
        "sshKeyRename" => sshkey::rename(S(0), S(1), S(2))?,
        "sshKeyPassphraseNeeded" => sshkey::passphrase_needed(S(0)),
        "sshHostStatus" => sshhost::status()?,
        "sunshineStatus" => sunshine::status(),
        "sunshineReady" => sunshine::make_ready(),
        "sunshinePair" => sunshine::pair(S(0), S(1), A(2).as_array().map(Vec::as_slice).unwrap_or(&[]))?,
        "moonlightStatus" => moonlight::status(),
        "moonlightPaired" => moonlight::paired(S(0))?,
        "moonlightPair" => moonlight::pair(S(0), S(1))?,
        "moonlightPairGiveUp" => moonlight::give_up_pairing(),
        "moonlightStream" => moonlight::stream(S(0), S(1))?,
        "sshHostApply" => sshhost::apply(A(0), false)?,
        "sshDiscover" => sshdiscover::discover(),
        // The browsers the Claude extension has here, also for this person's SpaleStudio on another computer.
        "ownBrowsers" => browser_places::own_json(),
        "browserPlaces" => browser_places::places_json(B(0)),
        "otherSpaces" => other_spaces::look(B(0)),
        "sshAccount" => sshaccount::check(A(0))?,
        "sshStudioAllowOpen" => { terminal_host::allow_open_there(A(0), &S(1))?; serde_json::json!(true) }

        "netOnline" => serde_json::json!(procs::internet_reachable()),

        "clipboardWriteText" => clip::write_text(&app, S(0)),
        "clipboardSnapshot" => clip::snapshot(&app),

        "toggleFullscreen" => {
            let now = full_screen::toggle(&window);
            let win = window.clone();
            let handle = app.clone();
            std::thread::spawn(move || {
                use tauri::Manager as _;
                for _ in 0..5 {
                    std::thread::sleep(std::time::Duration::from_millis(120));
                    if let (Ok(size), Some(wv)) = (win.inner_size(), handle.get_webview("main")) {
                        let _ = wv.set_position(tauri::PhysicalPosition::new(0, 0));
                        let _ = wv.set_size(size);
                    }
                }
            });
            serde_json::json!(now)
        }
        "claudeIsConfigured" => claudeapi::is_configured(),
        "claudeStop" => claudeapi::stop(S(0)),
        "claudeSend" => {
            let ev = events.clone();
            claudeapi::send(S(0).to_string(), A(1), args.get(2).and_then(|v| v.as_str()),
                move |name, payload| ev.emit(name, payload))
        }

        "agentLogList" => agent::log_list(),
        "agentLogRead" => agent::log_read(S(0)),
        "agentLogDelete" => agent::log_delete(S(0)),
        "agentLogClearAll" => agent::log_clear_all(),
        "agentLogReveal" => agent::log_reveal(),
        "agentLogGetDir" => agent::log_get_dir(),

        "claudeCodeDetect" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": agent::claude_detect() }));
            });
            serde_json::Value::Null
        }
        "claudeSessionsList" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": agent::claude_sessions() }));
            });
            serde_json::Value::Null
        }

        "selectDirectory" | "androidSelectDirectory" => {
            let ev = events.clone();
            let id = S(0).to_string();
            app.dialog().file().pick_folder(move |picked| {
                let result = match picked.and_then(|p| p.into_path().ok()) {
                    Some(dir) => serde_json::json!(dir.to_string_lossy()),
                    None => serde_json::Value::Null,
                };
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "selectFile" | "androidSelectFile" => {
            let ev = events.clone();
            let id = S(0).to_string();
            app.dialog().file().pick_file(move |picked| {
                let result = match picked.and_then(|p| p.into_path().ok()) {
                    Some(f) => serde_json::json!(f.to_string_lossy()),
                    None => serde_json::Value::Null,
                };
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "systemSelectFiles" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let title = A(0)
                .get("title")
                .and_then(|t| t.as_str())
                .unwrap_or("Select Files")
                .to_string();
            app.dialog().file().set_title(&title).pick_files(move |picked| {
                let files: Vec<String> = picked
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|p| p.into_path().ok())
                    .map(|p| p.to_string_lossy().to_string())
                    .collect();
                ev.emit("call:done", serde_json::json!({ "id": id, "result": files }));
            });
            serde_json::Value::Null
        }
        "systemSaveFile" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let opts = A(0).clone();
            let title = opts
                .get("title")
                .and_then(|t| t.as_str())
                .unwrap_or("Save File")
                .to_string();
            let default_name = opts
                .get("defaultName")
                .and_then(|t| t.as_str())
                .unwrap_or("")
                .to_string();
            let mut d = app.dialog().file().set_title(&title);
            if !default_name.is_empty() {
                d = d.set_file_name(&default_name);
            }
            d.save_file(move |picked| {
                let result = match picked.and_then(|p| p.into_path().ok()) {
                    Some(f) => serde_json::json!(f.to_string_lossy()),
                    None => serde_json::Value::Null,
                };
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "projectOpen" => {
            let ev = events.clone();
            let id = S(0).to_string();
            app.dialog()
                .file()
                .set_parent(&window)
                .set_title(i18n::text("Open Project"))
                .add_filter("SpaleStudio Project", &["spv"])
                .pick_file(move |picked| {
                    let result = match picked.and_then(|p| p.into_path().ok()) {
                        Some(f) => project::open_path(&f.to_string_lossy()),
                        None => serde_json::Value::Null,
                    };
                    ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
                });
            serde_json::Value::Null
        }
        "projectSaveAs" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let data = A(0).clone();
            let suggested = data
                .get("metadata")
                .and_then(|m| m.get("name"))
                .and_then(|n| n.as_str())
                .filter(|n| !n.is_empty())
                .unwrap_or("Untitled")
                .to_string();
            app.dialog()
                .file()
                .set_parent(&window)
                .set_title(i18n::text("Save Project As"))
                .set_file_name(&format!("{suggested}.spv"))
                .add_filter("SpaleStudio Project", &["spv"])
                .save_file(move |picked| {
                    let result = match picked.and_then(|p| p.into_path().ok()) {
                        Some(f) => {
                            let path = f.to_string_lossy().to_string();
                            if project::save(&path, &data) == serde_json::json!(true) {
                                serde_json::json!(path)
                            } else {
                                serde_json::json!(false)
                            }
                        }
                        None => serde_json::Value::Null,
                    };
                    ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
                });
            serde_json::Value::Null
        }

        "showConfirmDialog" => {
            let ev = events.clone();
            let id = S(3).to_string();
            let p = dialogs::palette();
            let html = dialogs::document(p, &dialogs::confirm_body(p, S(0), S(1), S(2)));
            dialogs::show(&app, html, 420.0, 190.0, "cancel".into(), move |answer| {
                ev.emit("call:done", serde_json::json!({
                    "id": id, "result": answer.starts_with("ok"),
                }));
            });
            serde_json::Value::Null
        }
        "showAdminConsent" => {
            let ev = events.clone();
            let id = S(2).to_string();
            let p = dialogs::palette();
            let html = dialogs::document(p, &dialogs::admin_consent_body(S(0), S(1)));
            dialogs::show(&app, html, 460.0, 282.0, "cancel".into(), move |answer| {
                let result = answer.strip_prefix("ok:").filter(|a| matches!(*a, "allow" | "deny" | "allow:remember" | "deny:remember"))
                    .unwrap_or("deny").to_string();
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "showInputDialog" => {
            let ev = events.clone();
            let id = S(3).to_string();
            let p = dialogs::palette();
            let html = dialogs::document(p, &dialogs::input_body(S(0), S(1), S(2)));
            dialogs::show(&app, html, 420.0, 206.0, "cancel".into(), move |answer| {
                let result = match answer.strip_prefix("ok:") {
                    Some(text) => serde_json::json!(text),
                    None => serde_json::Value::Null,
                };
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "showCloseDialog" => {
            let ev = events.clone();
            let id = S(1).to_string();
            let p = dialogs::palette();
            let html = dialogs::document(p, &dialogs::close_body(B(0)));
            dialogs::show(&app, html, 430.0, 200.0, "2".into(), move |answer| {
                let n: i64 = answer.parse().unwrap_or(2);
                ev.emit("call:done", serde_json::json!({ "id": id, "result": n }));
            });
            serde_json::Value::Null
        }

        "gitAdd" => fsgit::add(S(0), &LIST(1)),
        "gitAddAll" => fsgit::add_all(S(0)),
        "gitUnstage" => fsgit::unstage(S(0), &LIST(1)),
        "gitDiscard" => fsgit::discard(S(0), &LIST(1)),
        "gitCommit" => fsgit::commit(S(0), S(1)),
        "gitInit" => fsgit::init(S(0)),
        "gitFetch" => fsgit::fetch(S(0)),
        "gitPull" => fsgit::pull(S(0)),
        "gitPush" => fsgit::push(S(0), B(1)),
        "gitCreateBranch" => fsgit::create_branch(S(0), S(1), B(2)),
        "gitDeleteBranch" => fsgit::delete_branch(S(0), S(1), B(2)),
        "gitSwitchBranch" => fsgit::switch_branch(S(0), S(1)),
        "gitStash" => fsgit::stash(S(0), args.get(1).and_then(|v| v.as_str())),
        "gitStashPop" => fsgit::stash_pop(S(0)),
        "gitAddRemote" => fsgit::add_remote(S(0), S(1), S(2)),
        "gitRemoveRemote" => fsgit::remove_remote(S(0), S(1)),
        "gitSetConfig" => fsgit::set_config(S(0), S(1)),
        "gitClone" => fsgit::clone(S(0), S(1)),
        "gitGetDiff" => fsgit::get_diff(S(0), S(1), B(2)),

        "gitDiscoverRepository" => fsgit::discover_repository(S(0)),
        "gitDiscoverRepositories" => {
            let ev = events.clone();
            let id = ID();
            let path = S(0).to_string();
            let depth = args.get(1).and_then(|v| v.as_i64()).unwrap_or(3);
            std::thread::spawn(move || {
                let result = fsgit::discover_repositories(&path, depth);
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "gitGetDiffText" => {
            let ev = events.clone();
            let id = ID();
            let repo = S(0).to_string();
            let opts = A(1).clone();
            std::thread::spawn(move || {
                let result = fsgit::get_diff_text(&repo, &opts).unwrap_or_else(fsgit::failure);
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "gitReviewDiffs" => {
            let ev = events.clone();
            let id = ID();
            let repo = S(0).to_string();
            let opts = A(1).clone();
            std::thread::spawn(move || {
                let result = fsgit::review_diffs(&repo, &opts).unwrap_or_else(fsgit::failure);
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "gitGetRecentLog" => fsgit::get_recent_log(
            S(0),
            args.get(1).and_then(|v| v.as_i64()).unwrap_or(30),
        )?,
        "gitGetHistoryComparison" => {
            let ev = events.clone();
            let id = ID();
            let repo = S(0).to_string();
            let limit = args.get(1).and_then(|v| v.as_i64()).unwrap_or(30);
            std::thread::spawn(move || {
                let result = fsgit::get_history_comparison(&repo, limit).unwrap_or_else(fsgit::failure);
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "gitGetCommit" => fsgit::get_commit(S(0), S(1))?,
        "gitGetCommitDiff" => {
            let ev = events.clone();
            let id = ID();
            let repo = S(0).to_string();
            let oid = S(1).to_string();
            let paths = LIST(2);
            let max_bytes = args.get(3).and_then(|v| v.as_u64()).map(|n| n as usize);
            std::thread::spawn(move || {
                let result = fsgit::get_commit_diff(&repo, &oid, &paths, max_bytes).unwrap_or_else(fsgit::failure);
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "gitCreateWorktree" => {
            let ev = events.clone();
            let id = ID();
            let repo = S(0).to_string();
            let opts = A(1).clone();
            std::thread::spawn(move || {
                let result = fsgit::create_worktree(&repo, &opts).unwrap_or_else(fsgit::failure);
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "systemGetInfo" => fsgit::system_info(S(0)),

        "androidListDevices" | "androidGetDevices" => procs::list_devices(),
        "androidAdbState" => procs::adb_state(),

        "boardProjectsGet" => board::projects(),
        "boardProjectOpened" => board::project_opened(S(0)),
        "boardProjectResolve" => board::project_resolve(A(0)),
        "boardProjectCreate" => board::project_create(S(0)),
        "boardProjectDelete" => board::project_delete(S(0)),
        "boardSummary" => board::summary(),
        "boardTasksGet" => board::tasks(S(0)),
        "boardTaskCreate" => board::task_create(
            S(0),
            S(1),
            args.get(2).and_then(|v| v.as_str()),
        ),
        "boardTaskMove" => board::task_move(S(0), S(1)),
        "boardTaskSync" => board::task_sync(S(0), S(1), S(2), A(3), args.get(4).and_then(|v| v.as_str())),
        "boardTaskRemoveSource" => board::task_remove_source(S(0), S(1), S(2), args.get(3).and_then(|v| v.as_str())),
        "boardTaskRename" => board::task_rename(S(0), S(1)),
        "boardTaskDelete" => board::task_delete(S(0)),

        "browserMount" => {
            let ev = events.clone();
            let count = args.as_array().map_or(0, Vec::len);
            let id = S(count.saturating_sub(1)).to_string();
            let scope = if count >= 5 { browser::scope_argument(args.get(3))? } else { None };
            let request = browser::prepare_mount(scope.as_deref())?;
            let bounds = A(0).clone();
            let url = S(1).to_string();
            let fullscreen = B(2);
            let resume_existing = count >= 6 && B(4);
            let handle = app.clone();
            std::thread::spawn(move || {
                let push = ev.clone();
                let emitter: browser::Emitter =
                    Arc::new(move |name: &str, payload: serde_json::Value| push.emit(name, payload));
                let result = match browser::mount(&handle, emitter, &bounds, &url, fullscreen, request, resume_existing) {
                    Ok(v) => v,
                    Err(e) => serde_json::json!({ "ok": false, "error": e }),
                };
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "browserBridgeBind" if window.label() == "main" => browser_bridge::bind(S(0), S(1)),
        "browserBridgeStop" if window.label() == "main" => browser_bridge::stop(S(0)),
        "browserBridgeRelease" if window.label() == "main" => browser_bridge::release(S(0)),
        "browserBridgeStatus" => browser_bridge::status(),
        #[cfg(debug_assertions)]
        "browserBridgeDevGrant" if window.label() == "main" => browser_bridge::dev_grant(S(0)),
        #[cfg(debug_assertions)]
        "browserBridgeDevCrew" if window.label() == "main" => browser_bridge::dev_crew(S(0), S(1)),
        "browserNavigate" => browser::navigate(S(0), browser::scope_argument(args.get(1))?.as_deref())?,
        "browserSetVisible" => browser::set_visible(B(0), browser::scope_argument(args.get(1))?.as_deref())?,
        "browserReload" => browser::reload(browser::scope_argument(args.get(0))?.as_deref())?,
        "browserStop" => browser::stop(browser::scope_argument(args.get(0))?.as_deref())?,
        "browserGoBack" => browser::go_back(browser::scope_argument(args.get(0))?.as_deref())?,
        "browserGoForward" => browser::go_forward(browser::scope_argument(args.get(0))?.as_deref())?,
        "browserDestroy" => browser::destroy(browser::scope_argument(args.get(0))?.as_deref())?,
        "browserCapture" => {
            let ev = events.clone();
            let count = args.as_array().map_or(0, Vec::len);
            let id = S(count.saturating_sub(1)).to_string();
            let scope = if count >= 2 { browser::scope_argument(args.get(0))? } else { None };
            std::thread::spawn(move || {
                let result = match browser::capture(scope.as_deref()) {
                    Ok(bytes) => serde_json::json!({ "ok": true, "bytes": bytes }),
                    Err(e) => serde_json::json!({ "ok": false, "error": e }),
                };
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }
        "browserCaptureToFile" => {
            let ev = events.clone();
            let dir = S(0).to_string();
            let count = args.as_array().map_or(0, Vec::len);
            let id = S(count.saturating_sub(1)).to_string();
            let scope = if count >= 3 { browser::scope_argument(args.get(1))? } else { None };
            std::thread::spawn(move || {
                let result = match browser::capture_to_file(&dir, scope.as_deref()) {
                    Ok(v) => v,
                    Err(e) => serde_json::json!({ "ok": false, "error": e }),
                };
                ev.emit("call:done", serde_json::json!({ "id": id, "result": result }));
            });
            serde_json::Value::Null
        }

        "terminalGetCwd" => match terms.get_cwd(S(0), B(1)) {
            Some(cwd) => serde_json::json!(cwd),
            None => serde_json::Value::Null,
        },
        "terminalSetCwdHint" => {
            terms.set_cwd_hint(S(0), S(1));
            serde_json::json!(true)
        }
        "terminalSshPassword" => terms.answer_ssh_password(S(0), S(1))?,
        "terminalSshAsked" => terms.ssh_asked(S(0), S(1), S(2)),
        "terminalSshInner" => terms.ssh_went_on(S(0), S(1), S(2)),
        "terminalSshTyped" => terms.answer_ssh_typed(S(0))?,
        "terminalSshReach" => terms.ssh_reach_of(S(0)),
        // Who a typed password is kept for after a restart (`me@lab-pc`), never the password itself.
        "sshTypedKept" => serde_json::json!(secrets::typed_ssh_questions().iter().filter_map(|question| sshtyped::asked_of(question)).collect::<Vec<_>>()),
        "sshTypedForget" => serde_json::json!(secrets::typed_ssh_forget("")),
        "terminalSshDisconnect" => terms.disconnect_ssh(S(0))?,
        "terminalHostStart" => {
            let ev = events.clone();
            terminal_host::set_dispatch(move |conn, request| ev.emit("remote:request", serde_json::json!({ "conn": conn, "request": request })));
            let ev = events.clone();
            remote_link::set_events(move |computer, event| ev.emit("remote:event", serde_json::json!({ "computer": computer, "event": event })));
            let ev = events.clone();
            other_spaces::set_heard(move |row| ev.emit("otherSpaces:heard", row.clone()));
            tailnet_card::start();
            terminal_host::start()?
        }
        "remoteControlReply" => terminal_host::control_reply(args.get(0).and_then(|v| v.as_u64()).unwrap_or(0), A(1).clone()),
        "remoteControlNotify" => terminal_host::control_notify(A(0).clone()),
        "remoteControlInfo" => terminal_host::control_info(),
        "remotePathsReal" => remote_paths::reals(&LIST(0)),
        "deskPrograms" => desk::programs(),
        "deskInstalled" => desk::installed(S(0)),
        "deskLaunch" => desk::launch(S(0))?,
        "deskClose" => desk::close(u32::try_from(N(0)).map_err(|_| "That is not a program id.".to_string())?)?,
        "deskMedia" => desk::media()?,
        "deskMediaControl" => desk::media_control(S(0), S(1))?,
        "deskScreen" => desk::capture(N(0), N(1), N(2))?,
        "deskInput" => desk::input(S(0), N(1), args.get(2).and_then(|v| v.as_f64()), args.get(3).and_then(|v| v.as_f64()), S(4), S(5), N(6))?,
        "browserPhoneTabs" => browser::phone_tabs(),
        "browserPhonePage" => browser::phone_page(S(0), S(1), A(2))?,
        "remoteConnect" => remote_link::connect(A(0), S(1))?,
        "remoteCall" => remote_link::call(S(0), S(1), A(2).clone())?,
        "remoteDisconnect" => remote_link::disconnect(S(0)),
        "remoteSeen" => remote_link::last_seen(S(0)),
        "terminalHostStatus" => terminal_host::status(),
        "terminalHostPrepare" => terminal_host::prepare(args.get(0).and_then(|v| v.as_bool()).unwrap_or(false))?,
        "terminalHostAutoStart" => terminal_host::set_auto_start(args.get(0).and_then(|v| v.as_bool()).unwrap_or(true))?,
        "phoneTrustStatus" => phone_trust::status(),
        "phoneTrustSet" => phone_trust::set(args.get(0).and_then(|v| v.as_bool()).unwrap_or(false))?,
        "webLinkStatus" => web_link::status(),
        "webLinkSet" => web_link::set(B(0))?,
        "webLinkNewKey" => web_link::new_key()?,
        "sshForward" => sshremote::forward(A(0), S(1), args.get(2).and_then(|v| v.as_u64()).unwrap_or(0) as u16)?,
        "sshForwardStop" => sshremote::forward_stop(args.get(0).and_then(|v| v.as_u64()).unwrap_or(0) as u16),
        "sshForwardList" => sshremote::forward_list(),
        "sshFilesList" => sshremote::list(A(0), S(1))?,
        "sshAgentClis" => sshremote::agent_clis(A(0), A(1))?,
        "sshCliDefaults" => terms.saved_ssh_cli_defaults(A(0), S(1), S(2), S(3))?,
        "terminalSshCliDefaults" => terms.ssh_cli_defaults(S(0), S(1), S(2), S(3))?,
        "terminalSshConversations" => terms.ssh_conversations(A(1), S(0), S(2))?,
        "terminalSshConversationRead" => terms.ssh_conversation_read(A(1), S(0), S(2), S(3), S(4))?,
        "sshFilesFetch" => sshremote::fetch(A(0), S(1), S(2))?,
        "sshFilesSendBack" => sshremote::send_back(A(0), S(1), S(2))?,
        "sshFilesUpload" => sshremote::upload(A(0), A(1), S(2))?,
        "sshFilesDownload" => sshremote::download(A(0), S(1), B(2), S(3))?,
        "sshFilesDelete" => sshremote::remove(A(0), S(1), B(2))?,
        "sshFilesRename" => sshremote::rename(A(0), S(1), S(2))?,
        "sshFilesNewFolder" => sshremote::make_folder(A(0), S(1), S(2))?,
        "sshFilesSendOn" => sshremote::send_between(A(0), S(1), B(2), A(3), S(4))?,
        "terminalSshUpload" => terms.ssh_upload(S(0), S(1), S(2), args.get(3).and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default(), A(4))?,
        "terminalHasChild" => serde_json::json!(terms.has_child(S(0))),
        "terminalDetectShells" => {
            let ev = events.clone();
            let id = S(0).to_string();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": shells::detect_json() }));
            });
            serde_json::Value::Null
        }
        "terminalOpenElevated" => shells::open_elevated(S(0), S(1))?,

        "swarmMkdirAll" => swarmfs::mkdir_all(S(0)),
        "swarmWriteFile" => swarmfs::write_file(S(0), S(1), B(2)),
        "swarmListDir" => swarmfs::list_dir(S(0)),
        "swarmReadFiles" => swarmfs::read_files(&LIST(0)),
        "swarmRemove" => swarmfs::remove(S(0)),
        "swarmCopyFile" => swarmfs::copy_file(S(0), S(1)),
        "swarmSetExecutable" => swarmfs::set_executable(S(0)),
        "swarmProcessHasChildren" => swarmfs::process_has_children(N(0)),
        "agentUsageBatch" => {
            let ev = events.clone();
            let id = S(2).to_string();
            let root = S(0).to_string();
            let roster = A(1).clone();
            std::thread::spawn(move || {
                ev.emit("call:done", serde_json::json!({ "id": id, "result": agentusage::usage_batch(&root, &roster) }));
            });
            serde_json::Value::Null
        }

        "cliTrustFolder" => clitrust::trust_folder(S(0), S(1)),
        "swarmBranchPrepare" => swarm_branches::prepare(S(0), S(1)),
        "swarmBranchStatus" => swarm_branches::status(S(0)),
        "swarmBranchList" => swarm_branches::branches(S(0), A(1)),
        "swarmBranchMerge" => swarm_branches::merge(S(0), S(1), S(2), S(3)),
        "swarmBranchChanges" => swarm_branches::changes(S(0), S(1), S(2)),
        "swarmBranchTakeOver" => swarm_branches::take_over(S(0)),
        "swarmBranchUndo" => swarm_branches::undo(S(0), S(1), S(2)),
        "swarmBranchRemove" => swarm_branches::remove(S(0), S(1), S(2), S(3)),

        "skillsList" => skillsfs::list(),
        "skillsWrite" => skillsfs::write(S(0), S(1)),
        "skillsCreate" => skillsfs::create(S(0), S(1)),
        "skillsDelete" => skillsfs::delete(S(0)),
        "skillsPlacement" => skillsfs::placement(),
        "skillsScanInstalled" => skillsfs::scan_installed(S(0)),
        "skillsInstalledOperation" => skillsfs::installed_operation(A(0)),
        "memoryHubsGet" => memvault::memory_hubs_get()?,
        "memoryHubAdd" => memvault::memory_hub_add(S(0).to_string())?,
        "memoryHubRemove" => memvault::memory_hub_remove(S(0).to_string())?,
        "memoryNotesGet" => memvault::memory_notes_get()?,
        "memoryNoteGet" => memvault::memory_note_get(S(0).to_string())?,
        "memoryNoteCreate" => memvault::memory_note_create(S(0).to_string(), S(1).to_string())?,
        "memoryNoteSave" => memvault::memory_note_save(S(0).to_string(), S(1).to_string(), S(2).to_string())?,
        "memoryNoteDelete" => memvault::memory_note_delete(S(0).to_string())?,
        "memoryGraph" => memvault::memory_graph()?,
        "memoryLayoutSave" => memvault::memory_layout_save(S(0).to_string(), args.get(1).cloned().unwrap_or(serde_json::Value::Null))?,
        "memorySummary" => memvault::memory_summary()?,

        "agentBridgeStatus" => agent_bridge::status(),
        "agentBridgeInstall" => agent_bridge::install(args.get(0).and_then(serde_json::Value::as_array).map(|rows|rows.iter().filter_map(|v|v.as_str().map(String::from)).collect()).unwrap_or_default())?,
        "agentBridgeUninstall" => agent_bridge::uninstall(args.get(0).and_then(serde_json::Value::as_array).map(|rows|rows.iter().filter_map(|v|v.as_str().map(String::from)).collect()).unwrap_or_default())?,
        "mcpGetSource" => mcp::mcp_get_source()?,
        "mcpEnsureSource" => mcp::mcp_ensure_source()?,
        "mcpSaveSource" => mcp::mcp_save_source(S(0).to_string())?,
        "mcpOpenSourceFile" => mcp::mcp_open_source_file()?,
        "mcpValidatePluginSetup" => mcp::mcp_validate_plugin_setup(S(0).to_string(), args.get(1).cloned().unwrap_or(serde_json::Value::Null))?,
        "mcpReadAll" => mcp::mcp_read_all(args.get(0).and_then(|v| v.as_str()))?,
        "mcpDetectTools" => mcp::mcp_detect_tools()?,
        "mcpSyncAll" => mcp::mcp_sync_all()?,
        "mcpSyncTo" => mcp::mcp_sync_to(
            S(0).to_string(),
            args.get(1)
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                .unwrap_or_default(),
        )?,
        "mcpUpsertSourceServer" => mcp::mcp_upsert_source_server(S(0).to_string(), args.get(1).cloned().unwrap_or(serde_json::Value::Null))?,
        "mcpSetSourceServerEnabled" => mcp::mcp_set_source_server_enabled(S(0).to_string(), B(1))?,
        "mcpDeleteSourceServer" => mcp::mcp_delete_source_server(S(0).to_string())?,
        "mcpRemoveFromAll" => mcp::mcp_remove_from_all(S(0).to_string())?,
        "mcpRemoveFrom" => mcp::mcp_remove_from(
            S(0).to_string(),
            args.get(1)
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                .unwrap_or_default(),
        )?,
        "mcpImportToSource" => mcp::mcp_import_to_source(S(0).to_string())?,
        "mcpVerifyConnection" => mcp::mcp_verify_connection(S(0).to_string(), args.get(1).and_then(|v| v.as_str()).map(String::from))?,
        "memoryHubRename" => memvault::memory_hub_rename(S(0).to_string(), S(1).to_string())?,
        "memorySectionCreate" => memvault::memory_section_create(S(0).to_string(), S(1).to_string())?,
        "memorySectionRename" => memvault::memory_section_rename(S(0).to_string(), S(1).to_string(), S(2).to_string())?,
        "memorySectionDelete" => memvault::memory_section_delete(S(0).to_string(), S(1).to_string())?,
        "memorySectionAssign" => memvault::memory_section_assign(S(0).to_string(), S(1).to_string(), S(2).to_string())?,
        "memoryDiscoverHubs" => memvault::memory_discover_hubs(
            args.get(0).and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()),
            args.get(1).and_then(|v| v.as_u64()).map(|n| n as usize),
        )?,
        "memoryHubTrustAndAdd" => memvault::memory_hub_trust_and_add(S(0).to_string())?,
        "memoryGlobalHubState" => memvault::memory_global_hub_state()?,
        "memorySeedGlobalHub" => memvault::memory_seed_global_hub()?,
        "memoryProjectHubState" => memvault::memory_project_hub_state(S(0).to_string())?,
        "memoryProjectHubCreate" => memvault::memory_project_hub_create(S(0).to_string())?,
        "memoryCapture" => memjournal::memory_capture(S(0).to_string(), A(1))?,
        "memoryKeepNote" => memjournal::memory_keep_note(S(0).to_string(), S(1).to_string(), S(2).to_string())?,
        "memoryCaptureNote" => {
            memjournal::memory_capture_note(S(0).to_string(), S(1).to_string(), S(2).to_string())?
        }
        "memoryRecall" => memjournal::memory_recall(
            S(0).to_string(),
            args.get(1).and_then(|v| v.as_u64()).map(|n| n as usize),
        )?,
        "memoryJournalTail" => memjournal::memory_journal_tail(
            S(0).to_string(),
            args.get(1).and_then(|v| v.as_u64()).map(|n| n as usize),
        )?,
        "memoryJournalStats" => memjournal::memory_journal_stats()?,

        "memorySearch" => memindex::memory_search(
            S(0).to_string(),
            args.get(1).and_then(|v| v.as_str()).map(String::from),
            args.get(2).and_then(|v| v.as_u64()).map(|n| n as usize),
        )?,
        "memoryChanges" => memchange::memory_changes(
            args.get(0).and_then(|v| v.as_str()).map(String::from),
            args.get(1).and_then(|v| v.as_i64()),
            args.get(2).and_then(|v| v.as_u64()).map(|n| n as usize),
        )?,
        "memoryMcpEnsure" => memcfg::memory_mcp_ensure(
            S(0).to_string(),
            args.get(1).and_then(|v| v.as_str()).map(String::from),
        )?,
        "memoryMcpRemove" => memcfg::memory_mcp_remove(S(0).to_string())?,
        "memoryMcpState" => memcfg::memory_mcp_state(S(0).to_string())?,

        "memoryDistillNow" => memdistill::memory_distill_now(S(0).to_string())?,
        "memoryDistillStatus" => memdistill::memory_distill_status()?,


        _ => {
            let _ = args;
            return Err(format!("{method} is not available in this build."));
        }
    };
    let took = started.elapsed().as_millis();
    if took >= 50 {
        logline(&format!("[bridge] {method} took {took} ms"));
    }
    Ok(out)
}

pub mod ui_watch {
    use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
    pub static GEOMETRY: AtomicU64 = AtomicU64::new(0);
    pub fn geometry() { GEOMETRY.fetch_add(1, Relaxed); }
}

fn watch_event_loop(app: tauri::AppHandle) {
    let thread = ThreadClock::current();
    let _ = std::thread::Builder::new().name("event-loop-watch".into()).spawn(move || {
        let mut busy_before = thread.as_ref().and_then(ThreadClock::busy);
        let mut since = std::time::Instant::now();
        let mut geometry_before = ui_watch::GEOMETRY.load(std::sync::atomic::Ordering::Relaxed);
        loop {
            std::thread::sleep(std::time::Duration::from_secs(5));
            let sent = std::time::Instant::now();
            let (tx, rx) = std::sync::mpsc::channel();
            if app.run_on_main_thread(move || { let _ = tx.send(()); }).is_err() { return; }
            let answered = rx.recv_timeout(std::time::Duration::from_secs(600)).is_ok();
            let ms = sent.elapsed().as_millis();
            let busy_now = thread.as_ref().and_then(ThreadClock::busy);
            let span = since.elapsed();
            let percent = match (busy_before, busy_now) {
                (Some(a), Some(b)) => (b.saturating_sub(a) as f64 / span.as_nanos().max(1) as f64 * 100.0).round() as u64,
                _ => 0,
            };
            let geometry = ui_watch::GEOMETRY.load(std::sync::atomic::Ordering::Relaxed);
            if ms >= 2000 || !answered || percent >= 70 {
                logline(&format!(
                    "[main] {} UTC event loop {} {ms} ms; thread busy {percent}% of the last {} s; {} webview moves asked for",
                    browser::timestamp(), if answered { "answered after" } else { "had not answered after" },
                    span.as_secs(), geometry.wrapping_sub(geometry_before)));
            }
            busy_before = busy_now;
            since = std::time::Instant::now();
            geometry_before = geometry;
        }
    });
}

struct ThreadClock(#[cfg(windows)] isize);

impl ThreadClock {
    #[cfg(windows)]
    fn current() -> Option<Self> {
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn GetCurrentThreadId() -> u32;
            fn OpenThread(access: u32, inherit: i32, id: u32) -> isize;
        }
        const THREAD_QUERY_LIMITED_INFORMATION: u32 = 0x0800;
        let handle = unsafe { OpenThread(THREAD_QUERY_LIMITED_INFORMATION, 0, GetCurrentThreadId()) };
        (handle != 0).then_some(Self(handle))
    }
    #[cfg(not(windows))]
    fn current() -> Option<Self> { None }

    #[cfg(windows)]
    fn busy(&self) -> Option<u64> {
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn GetThreadTimes(thread: isize, creation: *mut u64, exit: *mut u64, kernel: *mut u64, user: *mut u64) -> i32;
        }
        let (mut creation, mut exit, mut kernel, mut user) = (0u64, 0u64, 0u64, 0u64);
        let ok = unsafe { GetThreadTimes(self.0, &mut creation, &mut exit, &mut kernel, &mut user) } != 0;
        ok.then(|| (kernel + user) * 100)
    }
    #[cfg(not(windows))]
    fn busy(&self) -> Option<u64> { None }
}
#[cfg(all(test, windows))]
mod thread_clock_tests {
    use super::ThreadClock;
    #[test] fn a_spinning_thread_reads_as_busy(){
        let clock=ThreadClock::current().expect("a handle to this thread");
        let before=clock.busy().expect("thread times");
        // Spin until the clock reports 150 ms of CPU, so a machine busy with other tests only makes
        // this slower, never wrong; a clock that never counts still fails at the deadline.
        let start=std::time::Instant::now();let mut x=0u64;let mut used=0;
        while used<150_000_000&&start.elapsed()<std::time::Duration::from_secs(20){
            for _ in 0..100_000{x=x.wrapping_add(std::hint::black_box(1));}
            used=clock.busy().expect("thread times")-before;
        }
        std::hint::black_box(x);
        assert!(used>=150_000_000,"{used} ns of CPU after {:?} of spinning",start.elapsed());
    }
}

#[tauri::command]
fn jslog(level: String, message: String, webview: tauri::Webview) -> Result<(), String> {
    ipc_security::require_app(&webview)?;
    logline(&format!("[renderer:{level}] {message}"));
    Ok(())
}

#[tauri::command]
fn terminal_subscribe(
    window: tauri::Window,
    channel: tauri::ipc::Channel<serde_json::Value>,
    terms: tauri::State<'_, Arc<term::Terminals>>,
    webview: tauri::Webview,
) -> Result<(), String> {
    ipc_security::require_app(&webview)?;
    terms.subscribe_window(window.label().to_string(), channel);
    Ok(())
}

#[tauri::command]
fn call_summary(state: tauri::State<'_, Arc<CallLog>>, webview: tauri::Webview) -> Result<Vec<String>, String> {
    ipc_security::require_app(&webview)?;
    Ok(state.0.lock().unwrap().clone())
}

const INIT: &str = include_str!(concat!(env!("OUT_DIR"), "/window_init.js"));

/// The WebView2 switches of every window that keeps its data in the app's own folder. WebView2 runs one browser for
/// all of them and refuses a window that asks that browser for other switches, so each of them passes exactly these.
/// The first three features are Tauri's own defaults, kept: no mini menu over selected text or PDFs, and no
/// SmartScreen check of the app's own pages. The rest keep a page whose window is hidden at the pace of a shown one:
/// SpaleStudio started with no window (`--server`, or straight to the tray) still answers its other computers, the
/// phone and its terminals from that page, and Chromium would otherwise hold every timer of a hidden page to once a
/// second, after five minutes to once a minute, and lower the priority of its process.
pub(crate) const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,IntensiveWakeUpThrottling \
    --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

#[cfg(test)]
mod browser_args_tests {
    #[test]
    fn every_window_on_the_apps_own_folder_asks_webview2_for_the_same_switches() {
        let args = super::BROWSER_ARGS;
        assert!(args.starts_with("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,"), "Tauri's own are kept");
        for switch in ["IntensiveWakeUpThrottling", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"] {
            assert!(args.split([' ', ',', '=']).any(|part| part == switch), "{switch}");
        }
        assert_eq!(args.matches("--disable-features").count(), 1, "a second list would take the place of the first");
        // A popout is opened by WebView2 from its opener's page and runs in the opener's browser: it has no switches of its own.
        let (built, given) = (concat!("WebviewWindowBuilder", "::new("), concat!(".additional_browser_args", "(crate::BROWSER_ARGS)"));
        for (file, source) in [("dialogs.rs", include_str!("dialogs.rs")), ("float.rs", include_str!("float.rs")), ("overlay.rs", include_str!("overlay.rs"))] {
            assert_eq!(source.matches(built).count(), source.matches(given).count(), "{file}");
        }
        let own = include_str!("main.rs");
        assert_eq!(own.matches(built).count(), own.matches(concat!(".additional_browser_args", "(BROWSER_ARGS)")).count(), "main.rs");
    }
}

#[cfg(windows)]
fn set_native_window_icon(win: &tauri::WebviewWindow) {
    set_native_window_icon_bytes(win, tray::brand(&dialogs::theme_id()).ico);
}

#[cfg(windows)]
static WINDOW_ICONS: Mutex<(isize, isize)> = Mutex::new((0, 0));

#[cfg(windows)]
fn set_native_window_icon_bytes(win: &tauri::WebviewWindow, ico: &[u8]) {
    use std::ffi::c_void;

    #[link(name = "user32")]
    extern "system" {
        fn SendMessageW(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> isize;
        fn GetSystemMetrics(index: i32) -> i32;
        fn CreateIconFromResourceEx(
            bits: *const u8,
            size: u32,
            icon: i32,
            version: u32,
            cx: i32,
            cy: i32,
            flags: u32,
        ) -> *mut c_void;
        fn DestroyIcon(icon: *mut c_void) -> i32;
    }

    const WM_SETICON: u32 = 0x0080;
    const ICON_SMALL: usize = 0;
    const ICON_BIG: usize = 1;
    const SM_CXICON: i32 = 11;
    const SM_CXSMICON: i32 = 49;

    fn frame(ico: &[u8], edge: u32) -> Option<&[u8]> {
        let count = usize::from(u16::from_le_bytes([*ico.get(4)?, *ico.get(5)?]));
        let mut best: Option<(u32, &[u8])> = None;
        for i in 0..count {
            let e = ico.get(6 + i * 16..6 + i * 16 + 16)?;
            let w = if e[0] == 0 { 256 } else { u32::from(e[0]) };
            let size = u32::from_le_bytes([e[8], e[9], e[10], e[11]]) as usize;
            let off = u32::from_le_bytes([e[12], e[13], e[14], e[15]]) as usize;
            let Some(bytes) = ico.get(off..off + size) else { continue };
            let better = match best {
                None => true,
                Some((bw, _)) => {
                    if bw == edge { false }
                    else if w == edge { true }
                    else if w >= edge { bw < edge || w < bw }
                    else { bw < edge && w > bw }
                }
            };
            if better { best = Some((w, bytes)); }
        }
        best.map(|(_, b)| b)
    }

    let Ok(hwnd) = win.hwnd() else { return };
    let hwnd = hwnd.0 as *mut c_void;

    let make = |edge: i32| -> *mut c_void {
        let edge = edge.max(1);
        match frame(ico, edge as u32) {
            Some(f) => unsafe {
                CreateIconFromResourceEx(f.as_ptr(), f.len() as u32, 1, 0x0003_0000, edge, edge, 0)
            },
            None => std::ptr::null_mut(),
        }
    };
    let (large, small) = unsafe { (make(GetSystemMetrics(SM_CXICON)), make(GetSystemMetrics(SM_CXSMICON))) };
    if large.is_null() && small.is_null() {
        return;
    }

    let mut ours = WINDOW_ICONS.lock().unwrap_or_else(|e| e.into_inner());
    unsafe {
        if !large.is_null() {
            let prev = SendMessageW(hwnd, WM_SETICON, ICON_BIG, large as isize);
            if prev != 0 && prev == ours.0 { DestroyIcon(prev as *mut c_void); }
            ours.0 = large as isize;
        }
        if !small.is_null() {
            let prev = SendMessageW(hwnd, WM_SETICON, ICON_SMALL, small as isize);
            if prev != 0 && prev == ours.1 { DestroyIcon(prev as *mut c_void); }
            ours.1 = small as isize;
        }
    }
}

fn main() {
    if std::env::var_os(sshupload::ASKPASS_FLAG).is_some() { std::process::exit(sshupload::answer_askpass()); }
    if std::env::args_os().nth(1).is_some_and(|arg| arg == "--attach") {
        std::process::exit(terminal_host::attach(std::env::args_os().any(|arg| arg == "--admin")));
    }
    if std::env::args_os().nth(1).is_some_and(|arg| arg == "--terminal-host-admin") { std::process::exit(terminal_host::serve_admin()); }
    launch_config::install_refusal_report(|cause, place, file, cli| {
        logline(&format!("[launch] refused by the local configuration check (cause {cause}, place {place}, file {file}, cli {cli})"));
        diagnostic_report::native_error(serde_json::json!({
            "component":"terminal","operation":"create-terminal","errorType":"Error","errorCode":"launch-config-refused",
            "facts":{"launchRefusalCause":cause,"launchRefusalPlace":place,"launchRefusalFile":file,"launchRefusalCli":cli},
        }));
    });
    ADDONS_OPEN_REQUEST.store(std::env::args_os().any(|arg| arg == "--open-agent-setup"),
        std::sync::atomic::Ordering::Release);
    if android_gpu::maybe_serve() { return; }

    if agent_bridge::maybe_serve() { return; }
    if memmcp::maybe_serve() {
        return;
    }

    diagnostic_report::install_panic_hook();
    webview_recovery::wait_for_previous();

    #[cfg(debug_assertions)]
    if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none() {
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--remote-debugging-port=9333");
    }

    lifetime::bind_children_to_our_lifetime();

    tray::SERVING.store(std::env::args_os().any(|arg| arg == "--server"), std::sync::atomic::Ordering::SeqCst);

    core::prune_webview_cache();

    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder
        .invoke_system(include_str!(concat!(env!("OUT_DIR"), "/ipc-windows.js")))
        .channel_interceptor(channel_delivery::intercept);
    builder
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if args.iter().any(|arg| arg == "--open-agent-setup") {
                ADDONS_OPEN_REQUEST.store(true, std::sync::atomic::Ordering::Release);
                if let Some(events) = app.try_state::<Arc<Events>>() {
                    events.emit("spalestudio:open-addons", serde_json::json!({ "kind": "hooks" }));
                }
            }
            // Asked to run as a server while already running: it is one, and its window stays as it is.
            if !args.iter().any(|arg| arg == "--server") { tray::raise(app); }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(Arc::new(CallLog::default()))
        .manage(Arc::new(term::Terminals::default()))
        .manage(Arc::new(Events::default()))
        .manage(Arc::new(Frames::default()))
        .invoke_handler(tauri::generate_handler![bridge, jslog, call_summary, terminal_subscribe, events_subscribe, frames_subscribe, frames_unsubscribe, frames_ack])
        .on_page_load(|view, payload| {
            if view.label()=="main" && payload.event()==tauri::webview::PageLoadEvent::Started {
                automation_pair_interjection::invalidate_owner();
                automation_terminal_insert::invalidate_owner();
                popout::close_all(view.app_handle());
            }
            if payload.event()==tauri::webview::PageLoadEvent::Started {
                resource::wake_budget::reset_for_window(view.label());
            }
            main_viewport::on_page_load(view, payload.event());
        })
        .on_window_event(|window, event| {
            main_viewport::on_window_event(window, event);
            full_screen::on_window_event(window, event);
            if matches!(event, tauri::WindowEvent::Focused(true)) {
                renderer_memory::focused(window);
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                float::forget_destroyed(window.label());
                dropped_files::detach(window.label());
                native_draft_window_destroyed(window.app_handle(), window.label());
                resource::forget_window(window.label());
                window.state::<Arc<term::Terminals>>().unsubscribe_window(window.label());
                window.state::<Arc<Events>>().unsubscribe(window.label());
                window.state::<Arc<Frames>>().unsubscribe(window.label(),None);
            }
        })
        .setup(|app| {
            renderer_memory::init(app.handle());
            watch_event_loop(app.handle().clone());
            cli_update::start_refresh();
            {
                let events = app.state::<Arc<Events>>().inner().clone();
                resource::start(move |name, payload| events.emit(name, payload));
            }
            {
                let events = app.state::<Arc<Events>>().inner().clone();
                chat_runtime::start(move |name, payload| events.emit(name, payload));
            }
            {
                let events = app.state::<Arc<Events>>().inner().clone();
                clicaps::start_refresh(move |name, payload| events.emit(name, payload));
            }
            system::start_crash_watch();

            match schema::ensure_app_database() {
                Ok(0) => {}
                Ok(n) => logline(&format!("[db] schema: applied {n} migration(s)")),
                Err(e) => logline(&format!("[db] schema: {e}")),
            }
            // Versions before 1.8.85 wrote a line typed at ssh's password question into the command history. The
            // passwords this app holds itself are the ones it can know, and takes out again.
            std::thread::spawn(|| {
                let gone = data::forget_history_lines(&secrets::ssh_passwords());
                if gone > 0 { logline(&format!("[history] took out {gone} line(s) that were an ssh password kept here")); }
            });

            // The tray first: whether the window may start hidden depends on there being a way back to it.
            tray::apply_settings(app.handle());
            // The person who pressed "Restart and update" was at the window, so it comes back as one.
            let hidden = !app_update::returning() && tray::starts_hidden(&tray::settings(), tray::serving(), tray::exists(app.handle()));
            if hidden { tray::started_hidden(); }
            // A window started hidden is built hidden, never shown and hidden again; it is maximized when first shown.
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .on_navigation(|url| ipc_security::app_document(url, cfg!(debug_assertions)))
                .on_new_window({ let app = app.handle().clone(); move |url, features| popout::handle_new_window(&app, url, features) })
                .title("SpaleStudio")
                .disable_drag_drop_handler()
                .decorations(false)
                .inner_size(1400.0, 900.0)
                .min_inner_size(900.0, 600.0)
                .maximized(!hidden)
                .visible(!hidden)
                .additional_browser_args(BROWSER_ARGS)
                .initialization_script(INIT)
                .build()?;
            #[cfg(debug_assertions)]
            if std::env::var_os("SPALE_DEVTOOLS").is_some() {
                win.open_devtools();
            }

            if !hidden { let _ = win.maximize(); }
            if let Some(window) = app.get_window("main") { let _ = main_viewport::sync(&window); }
            #[cfg(windows)]
            set_native_window_icon(&win);
            dropped_files::attach(&win);
            webview_recovery::attach(&win);
            full_screen::attach(&win);

            if hidden { logline(if tray::serving() { "[window] started as a server, with no window" } else { "[window] started in the tray" }); }
            system::apply_login_item(tray::settings().start_on_startup);
            logline(&format!(
                "[window] maximized={:?} size={:?}",
                win.is_maximized(),
                win.inner_size()
            ));
            {
                let events = app.state::<Arc<Events>>().inner().clone();
                let handle = app.handle().clone();
                let hidden = win.clone();
                win.on_window_event(move |e| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                        if let Some(allow) = native_draft_close_requested(&handle, "main") {
                            if !allow { api.prevent_close(); }
                            return;
                        }
                        if !tray::QUITTING.load(std::sync::atomic::Ordering::SeqCst)
                            && tray::hides_on_close(&tray::settings(), tray::serving(), tray::exists(&handle))
                        {
                            api.prevent_close();
                            events.emit("app:flush-session", serde_json::Value::Null);
                            let _ = hidden.hide();
                            return;
                        }
                        api.prevent_close();
                        events.emit("app:before-close", serde_json::Value::Null);
                    }
                });
            }

            {
                let events = app.state::<Arc<Events>>().inner().clone();
                memchange::set_emitter(move |name, payload| events.emit(name, payload));
                memchange::start_tailer();
            }

            if let Err(error) = hooks::start_addon_status_service() {
                logline(&format!("[addon-status] {error}"));
            }

            std::thread::spawn(this_computer::at_start);

            if addons_hooks::has_managed_hooks() {
                let events = app.state::<Arc<Events>>().inner().clone();
                let handle = app.handle().clone();
                if let Err(error) = hooks::ensure_existing_listener(move |name, payload| emit_agent_hook(&events, &handle, name, payload)) {
                    logline(&format!("[agent-hooks] {error}"));
                }
            } else if !addons_hooks::is_managed_bundle() && hooks::is_installed() {
                // Bringing them up to date writes Claude Code's own settings and the relay they call: only the
                // installed SpaleStudio does that, so a build being tried never points them at itself.
                if system::installed_program() {
                    let events = app.state::<Arc<Events>>().inner().clone();
                    let handle = app.handle().clone();
                    hooks::start_listening(move |name, payload| emit_agent_hook(&events, &handle, name, payload));
                } else {
                    logline("[claude-hooks] not the installed SpaleStudio: its hook entries are left as they are");
                }
            }

            {
                let events = app.state::<Arc<Events>>().inner().clone();
                let terms = app.state::<Arc<term::Terminals>>().inner().clone();
                let verifier = Arc::clone(&terms);
                agentbus::set_verifier(move |id| verifier.bus_tile_agent(id));
                let tiles = Arc::clone(&terms);
                remote_link::set_tile_finder(move |client_port, host| tiles.ssh_tile_for(client_port, host));
                let witness_terms = Arc::clone(&terms);
                agentbus::set_witness_provider(move |id| witness_terms.verified_agent_process(id));
                agentbus::root_inbox_plugin::enable();
                let language_events = events.clone();
                i18n::start(app.handle().clone(), move |name, payload| language_events.emit(name, payload));
                let secret_events = events.clone();
                agent_secrets::start(move |name, payload| secret_events.emit(name, payload));
                let bridge_events = events.clone();
                let bridge_port = browser_bridge::start(Arc::new(move |name: &str, payload: serde_json::Value| bridge_events.emit(name, payload)), app.handle());
                logline(&format!("[browser-bridge] listening on 127.0.0.1:{bridge_port}"));
                let port = agentbus::start(
                    move |id, archive, data| terms.paste_confirmed_for(id, archive, data),
                    move |name, payload| events.emit(name, payload),
                );
                logline(&format!("[agent-bus] listening on 127.0.0.1:{port}"));
            }

            android::start_shell_reaper();

            {
                let events = app.state::<Arc<Events>>().inner().clone();
                let settings = core::read_settings(data::current_user_id());
                let map = settings
                    .get("shortcutMap")
                    .cloned()
                    .unwrap_or_else(|| serde_json::json!({
                        "openClaudeTerminal": "Ctrl+Shift+C",
                        "toggleOverlay": "Alt+`",
                    }));
                let handle = app.handle().clone();
                shortcuts::register_all(&handle, &map, move |name, payload| events.emit(name, payload));
            }

            system::register_toast_identity(&app.handle().clone());

            web_link::start_with_app(app.handle());

            let _ = win.emit("ready", ());
            Ok(())
        })
        .build({
            let mut ctx = tauri::generate_context!();
            if cfg!(debug_assertions) {
                ctx.config_mut().identifier = "com.spalestudio.dev".into();
            }
            ctx
        })
        .expect("SpaleStudio could not start")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                web_link::stop();
                automation::disable();
                agent_secrets::shutdown();
                system::end_crash_watch();
                app_update::start_armed();
            }
        });
}

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

#[derive(Clone, Default)]
struct FloatingPanel {
    panel_id: String,
    terminal_session_id: Option<String>,
    component: String,
    generation: String,
    config: Value,
    owner_scope: Value,
}

fn registry() -> &'static Mutex<HashMap<String, FloatingPanel>> {
    static R: OnceLock<Mutex<HashMap<String, FloatingPanel>>> = OnceLock::new();
    R.get_or_init(|| Mutex::new(HashMap::new()))
}

fn terminal_session_id(opts: &Value) -> Option<String> {
    if !matches!(opts["component"].as_str(), Some("terminal" | "agent")) { return None; }
    let config = &opts["config"];
    let full = config["session"]["id"].as_str();
    let short = config["sessionId"].as_str();
    if full.is_some() && short.is_some() && full != short { return None; }
    let id = full.or(short)?;
    (!id.is_empty() && id.len() <= 256 && !id.chars().any(char::is_control)).then(|| id.to_string())
}

fn label_for(panel_id: &str) -> String {
    let safe: String = panel_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .take(48)
        .collect();
    format!("float-{safe}")
}

fn bounds_path() -> PathBuf {
    crate::core::user_data_path().join("floating-bounds.json")
}

fn load_bounds() -> Value {
    std::fs::read_to_string(bounds_path())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_else(|| json!({}))
}

pub fn save_bounds(panel_id: &str, x: f64, y: f64, width: f64, height: f64) {
    let mut all = load_bounds();
    if let Some(o) = all.as_object_mut() {
        o.insert(
            panel_id.to_string(),
            json!({ "x": x, "y": y, "width": width, "height": height }),
        );
    }
    if let Ok(text) = serde_json::to_string_pretty(&all) {
        let _ = std::fs::write(bounds_path(), text);
    }
}

fn encode_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*'
            | b'\'' | b'(' | b')' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub fn create(
    app: &tauri::AppHandle,
    opts: &Value,
    init_script: &str,
) -> Value {
    use base64::Engine;
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

    let panel_id = opts.get("panelId").and_then(|v| v.as_str()).unwrap_or("");
    let component = opts.get("component").and_then(|v| v.as_str()).unwrap_or("");
    if panel_id.is_empty() || component.is_empty() {
        return json!(false);
    }
    let label = label_for(panel_id);

    if let Some(existing)=app.get_webview_window(&label) {
        let _=existing.set_focus();return json!(true);
    }

    let config_b64 = match opts.get("config") {
        Some(Value::Null) | None => String::new(),
        Some(c) => base64::engine::general_purpose::STANDARD.encode(c.to_string()),
    };
    let mut query = format!(
        "floating=true&panelId={}&component={}",
        encode_component(panel_id),
        encode_component(component)
    );
    if !config_b64.is_empty() {
        query.push_str(&format!("&config={}", encode_component(&config_b64)));
    }

    let saved = load_bounds();
    let b = saved.get(panel_id).or_else(|| opts.get("config").and_then(|c|c.get("floatingBoundsKey")).and_then(Value::as_str).and_then(|key|saved.get(key)));
    let num = |k: &str, d: f64| b.and_then(|x| x.get(k)).and_then(|v| v.as_f64()).unwrap_or(d);
    let (w, h) = (num("width", 700.0), num("height", 500.0));

    let mut builder = WebviewWindowBuilder::new(
        app,
        &label,
        WebviewUrl::App(format!("index.html?{query}").into()),
    )
    .title(component)
    .decorations(false)
    .disable_drag_drop_handler()
    .inner_size(w, h)
    .min_inner_size(320.0, 200.0)
    .background_color(tauri::window::Color(0x13, 0x12, 0x11, 255))
    .on_navigation(|url| crate::ipc_security::app_document(url, cfg!(debug_assertions)))
    .additional_browser_args(crate::BROWSER_ARGS)
    .initialization_script(init_script);

    if let (Some(x), Some(y)) = (
        b.and_then(|x| x.get("x")).and_then(|v| v.as_f64()),
        b.and_then(|x| x.get("y")).and_then(|v| v.as_f64()),
    ) {
        if on_some_screen(app, x, y) {
            builder = builder.position(x, y);
        }
    }

    match builder.build() {
        Ok(window) => {
            crate::dropped_files::attach(&window);
            crate::webview_recovery::attach(&window);
            crate::full_screen::attach(&window);
            let owner=app.clone();let panel=panel_id.to_string();let window_label=label.clone();
            window.on_window_event(move|event| {
                if let tauri::WindowEvent::CloseRequested{api,..}=event {
                    if let Some(allow)=crate::native_draft_close_requested(&owner,&window_label) {
                        if !allow {api.prevent_close();}
                        return;
                    }
                    api.prevent_close();
                    owner.state::<std::sync::Arc<crate::Events>>().emit_to(&window_label,"agent-drafts:request-close",json!({"panelId":panel}));
                }
            });
            let captured=FloatingPanel {
                panel_id: panel_id.to_string(), terminal_session_id: terminal_session_id(opts),
                component: component.to_string(), generation: crate::core::new_uuid(),
                config: opts.get("config").cloned().unwrap_or(Value::Null),
                owner_scope: crate::automation::floating_owner_scope(),
            };
            registry().lock().unwrap().insert(label,captured);
            json!(true)
        }
        Err(_) => json!(false),
    }
}

fn on_some_screen(app: &tauri::AppHandle, x: f64, y: f64) -> bool {
    let Ok(monitors) = app.available_monitors() else { return false };
    monitors.iter().any(|m| {
        let p = m.position();
        let s = m.size();
        x >= p.x as f64
            && x < (p.x as f64 + s.width as f64)
            && y >= p.y as f64
            && y < (p.y as f64 + s.height as f64)
    })
}

type DockAck = std::sync::mpsc::SyncSender<Result<(), String>>;
fn dock_acks() -> &'static Mutex<HashMap<String, DockAck>> {
    static ACKS: OnceLock<Mutex<HashMap<String, DockAck>>> = OnceLock::new();
    ACKS.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn dock_back(app: &tauri::AppHandle, source: &str, panel: &str, component: &str, config: &Value) -> Result<Value, String> {
    use tauri::Manager;
    let label = label_for(panel);
    if source != label || registry().lock().unwrap().get(&label).map(|entry| entry.panel_id.as_str()) != Some(panel) {
        return Err("The detached panel no longer belongs to this window".into());
    }
    if config.to_string().len() > 64 * 1024 * 1024 { return Err("This panel is too large to transfer safely".into()); }
    let request = crate::core::new_uuid();
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    dock_acks().lock().unwrap().insert(request.clone(), tx);
    app.state::<std::sync::Arc<crate::Events>>().emit_to("main", "float:dockBack", json!({
        "panelId":panel,"component":component,"config":config,"requestId":request,
    }));
    let adopted = rx.recv_timeout(std::time::Duration::from_secs(8))
        .map_err(|_| "The workspace did not receive this panel; its window remains open".to_string());
    dock_acks().lock().unwrap().remove(&request);
    adopted??;
    close(app, panel)
}

pub fn dock_back_ack(source: &str, request: &str, error: Option<&str>) -> Result<Value, String> {
    if source != "main" { return Err("Only the main workspace may receive a detached panel".into()); }
    let mut pending = dock_acks().lock().unwrap();
    let Some(sender) = pending.remove(request) else { return Err("This panel transfer is no longer pending".into()); };
    sender.try_send(match error.filter(|e| !e.is_empty()) {
        Some(error) => Err(error.chars().take(600).collect()), None => Ok(()),
    }).map_err(|_| "This panel transfer was already answered".to_string())?;
    Ok(Value::Null)
}

pub fn request_dock_back(app: &tauri::AppHandle, panel: &str) -> Result<Value, String> {
    use tauri::Manager;
    let label=label_for(panel);
    if app.get_window(&label).is_none() { return Ok(Value::Null); }
    app.state::<std::sync::Arc<crate::Events>>().emit_to(&label,"float:requestDockBack",json!({"panelId":panel}));
    let deadline=std::time::Instant::now()+std::time::Duration::from_secs(18);
    while app.get_window(&label).is_some() {
        if std::time::Instant::now()>=deadline { return Err("The detached panel could not return. The project remains open; check that window and retry".into()); }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    Ok(Value::Null)
}

pub fn close(app: &tauri::AppHandle, panel_id: &str) -> Result<Value, String> {
    crate::close_draft_window(app, &label_for(panel_id), false)?;
    Ok(Value::Null)
}

pub fn forget_destroyed(label: &str) {
    registry().lock().unwrap_or_else(|e|e.into_inner()).remove(label);
}

pub fn set_always_on_top(app: &tauri::AppHandle, panel_id: &str, value: bool) -> Result<Value, String> {
    use tauri::Manager;
    let window = app.get_webview_window(&label_for(panel_id))
        .ok_or_else(|| "This detached window is no longer open.".to_string())?;
    window.set_always_on_top(value)
        .map_err(|_| "Could not change this window's pin state. Please try again.".to_string())?;
    let _ = window.set_focus();
    Ok(Value::Null)
}

pub fn minimize(app: &tauri::AppHandle, panel_id: &str) -> Value {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window(&label_for(panel_id)) {
        let _ = w.minimize();
    }
    Value::Null
}

pub fn maximize(app: &tauri::AppHandle, panel_id: &str) -> Value {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window(&label_for(panel_id)) {
        if w.is_maximized().unwrap_or(false) {
            let _ = w.unmaximize();
        } else {
            let _ = w.maximize();
        }
    }
    Value::Null
}

pub fn ids() -> Value {
    json!(registry().lock().unwrap().values().map(|entry| entry.panel_id.clone()).collect::<Vec<_>>())
}

type LinkAck = std::sync::mpsc::SyncSender<Result<(), String>>;
fn link_acks() -> &'static Mutex<HashMap<String, LinkAck>> {
    static ACKS: OnceLock<Mutex<HashMap<String, LinkAck>>> = OnceLock::new();
    ACKS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn terminal_link_payload(source: &str, panels: &HashMap<String, FloatingPanel>, raw: &str) -> Result<Value, String> {
    let panel = panels.get(source).filter(|panel| source == label_for(&panel.panel_id))
        .ok_or_else(|| "This detached terminal is no longer open.".to_string())?;
    let session = panel.terminal_session_id.as_ref()
        .ok_or_else(|| "Only a detached terminal can open this link.".to_string())?;
    if raw.len() > 8192 || raw.chars().any(char::is_control) {
        return Err("Only HTTP or HTTPS links can open in Browser.".into());
    }
    let url = url::Url::parse(raw.trim()).map_err(|_| "Only HTTP or HTTPS links can open in Browser.".to_string())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none_or(str::is_empty)
        || !url.username().is_empty() || url.password().is_some() {
        return Err("Only HTTP or HTTPS links can open in Browser.".into());
    }
    Ok(json!({"panelId":panel.panel_id,"sessionId":session,"url":url.as_str()}))
}

pub fn open_terminal_link(app: &tauri::AppHandle, source: &str, raw: &str) -> Result<Value, String> {
    use tauri::Manager;
    let mut payload = terminal_link_payload(source, &registry().lock().unwrap_or_else(|e|e.into_inner()), raw)?;
    if app.get_window(source).is_none() || app.get_window("main").is_none() {
        return Err("The main workspace is not available to open this link.".into());
    }
    let request = crate::core::new_uuid();
    let expires_at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "The system clock is not available.".to_string())?.as_millis() + 7500;
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    link_acks().lock().unwrap().insert(request.clone(), tx);
    payload["requestId"] = json!(request);
    payload["expiresAt"] = json!(expires_at);
    app.state::<std::sync::Arc<crate::Events>>().emit_to("main", "float:terminalLink", payload);
    let received = rx.recv_timeout(std::time::Duration::from_secs(8))
        .map_err(|_| "The main workspace did not receive this link. Please try again.".to_string());
    link_acks().lock().unwrap().remove(&request);
    received??;
    crate::tray::raise(app);
    Ok(Value::Null)
}

pub fn terminal_link_ack(source: &str, request: &str, error: Option<&str>) -> Result<Value, String> {
    if source != "main" { return Err("Only the main workspace may receive this link.".into()); }
    let Some(sender) = link_acks().lock().unwrap().remove(request) else {
        return Err("This terminal link request is no longer pending.".into());
    };
    sender.try_send(match error.filter(|error| !error.is_empty()) {
        Some(error) => Err(error.chars().take(600).collect()), None => Ok(()),
    }).map_err(|_| "This terminal link request was already answered.".to_string())?;
    Ok(Value::Null)
}

pub fn tab_drag(app: &tauri::AppHandle, payload: &Value) -> Value {
    use tauri::Manager;
    let Some(main) = app.get_window("main") else { return Value::Null };
    let screen_x = payload.get("screenX").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let screen_y = payload.get("screenY").and_then(|v| v.as_f64()).unwrap_or(0.0);

    let origin = main.inner_position().ok();
    let size = main.inner_size().ok();
    let (x, y, inside) = match (origin, size) {
        (Some(o), Some(s)) => {
            let x = screen_x - o.x as f64;
            let y = screen_y - o.y as f64;
            let inside = x >= 0.0
                && y >= 0.0
                && x <= s.width as f64
                && y <= s.height as f64
                && !main.is_minimized().unwrap_or(false);
            (x, y, inside)
        }
        _ => (0.0, 0.0, false),
    };

    let mut out = payload.clone();
    if let Some(o) = out.as_object_mut() {
        o.insert("x".into(), json!(x));
        o.insert("y".into(), json!(y));
        o.insert("inside".into(), json!(inside));
    }
    out
}

pub fn label_of(panel_id: &str) -> String {
    label_for(panel_id)
}

pub fn automation_identity(panel_id: &str) -> Result<Value, String> {
    let label=label_for(panel_id);
    let panels=registry().lock().unwrap_or_else(|e|e.into_inner());
    let panel=panels.get(&label).filter(|panel|panel.panel_id==panel_id)
        .ok_or("The detached panel no longer exists")?;
    Ok(json!({"panelId":panel.panel_id,"label":label,"component":panel.component,
        "generation":panel.generation,"config":panel.config,"ownerScope":panel.owner_scope}))
}

pub(crate) struct TerminalDeliveryOwners(std::sync::MutexGuard<'static,HashMap<String,FloatingPanel>>);
pub(crate) fn terminal_delivery_owners()->TerminalDeliveryOwners{
    TerminalDeliveryOwners(registry().lock().unwrap_or_else(|e|e.into_inner()))
}
fn terminal_delivery_identity(panels:&HashMap<String,FloatingPanel>,source:&str,primary:&str,terminal:&str)->Result<Value,String>{
    if source=="main"&&primary=="main"{return Ok(json!({"window":"main","panelId":null,"generation":null}));}
    let panel=panels.get(source).filter(|p|p.terminal_session_id.as_deref()==Some(terminal)&&!p.generation.is_empty())
        .ok_or("The detached terminal owner ended or changed")?;
    Ok(json!({"window":source,"panelId":panel.panel_id,"generation":panel.generation}))
}
impl TerminalDeliveryOwners{
    pub(crate) fn identity(&self,source:&str,primary:&str,terminal:&str)->Result<Value,String>{terminal_delivery_identity(&self.0,source,primary,terminal)}
    pub(crate) fn validate(&self,identity:&Value,terminal:&str)->Result<(),String>{
        let source=identity["window"].as_str().ok_or("Resident input has no captured window owner")?;
        if self.identity(source,"main",terminal)?!=*identity{return Err("The resident input window generation changed; create a fresh request".into());}
        Ok(())
    }
}

#[cfg(test)]pub(crate) struct TerminalOwnerFixture{pub source:String,pub terminal:String}
#[cfg(test)]impl TerminalOwnerFixture{
    pub(crate) fn new(terminal:&str)->Self{
        let source=format!("float-fixture-{}",crate::core::new_uuid());
        registry().lock().unwrap().insert(source.clone(),FloatingPanel{panel_id:source.clone(),terminal_session_id:Some(terminal.into()),component:"terminal".into(),generation:crate::core::new_uuid(),..Default::default()});
        Self{source,terminal:terminal.into()}
    }
    pub(crate) fn identity(&self)->Value{terminal_delivery_owners().identity(&self.source,"main",&self.terminal).unwrap()}
    pub(crate) fn replace(&self){registry().lock().unwrap().get_mut(&self.source).unwrap().generation=crate::core::new_uuid();}
}
#[cfg(test)]impl Drop for TerminalOwnerFixture{fn drop(&mut self){forget_destroyed(&self.source);}}

pub fn automation_dock_back(app:&tauri::AppHandle,source:&str,panel:&str,component:&str,config:&Value,generation:&str)->Result<Value,String> {
    use tauri::Manager;
    let identity=automation_identity(panel)?;
    if identity["label"].as_str()!=Some(source)||identity["generation"].as_str()!=Some(generation)
        ||identity["component"].as_str()!=Some(component)||!matches!(component,"note-editor"|"spale-memory") {
        return Err("The reviewed detached editor generation changed".into());
    }
    dock_back(app,source,panel,component,config)?;
    let deadline=std::time::Instant::now()+std::time::Duration::from_secs(6);
    while app.get_window(source).is_some() {
        if automation_identity(panel).ok().is_some_and(|value|value["generation"].as_str()!=Some(generation)) {
            return Err("The detached window was replaced after adoption; inspect both owners".into());
        }
        if std::time::Instant::now()>=deadline{return Err("The destination accepted the draft but source closure is unconfirmed; inspect both owners before retrying".into());}
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    Ok(json!({"docked":true,"panelId":panel}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]fn automation_terminal_delivery_binds_native_window_and_retains_identity_through_enqueue(){
        let fixture=TerminalOwnerFixture::new("fixture-terminal");let exact=fixture.identity();
        {
            let owners=terminal_delivery_owners();
            assert!(owners.identity(&fixture.source,"main","another-terminal").is_err());
            assert!(owners.identity("float-missing","main","fixture-terminal").is_err());
            owners.validate(&exact,"fixture-terminal").unwrap();
            assert!(registry().try_lock().is_err(),"replacement/destruction cannot race guarded input acceptance");
            assert_eq!(owners.identity("main","main","fixture-terminal").unwrap()["window"],"main","controller ownership remains main while the view is detached");
        }
        fixture.replace();assert!(terminal_delivery_owners().validate(&exact,"fixture-terminal").is_err());
        let current=fixture.identity();drop(fixture);
        assert!(terminal_delivery_owners().validate(&current,"fixture-terminal").is_err());
    }

    #[test]
    fn terminal_link_uses_created_panel_identity_not_request_fields() {
        let opts = json!({"component":"terminal","config":{"sessionId":"session-one","session":{"id":"session-one"}}});
        assert_eq!(terminal_session_id(&opts).as_deref(), Some("session-one"));
        assert!(terminal_session_id(&json!({"component":"editor","config":{"sessionId":"session-one"}})).is_none());
        assert!(terminal_session_id(&json!({"component":"terminal","config":{"sessionId":"different","session":{"id":"session-one"}}})).is_none());
        let panels = HashMap::from([("float-panel_one".into(), FloatingPanel {
            panel_id:"panel-one".into(), terminal_session_id:terminal_session_id(&opts),
            ..Default::default()
        })]);
        let request = terminal_link_payload("float-panel_one", &panels, "https://example.com/docs").unwrap();
        assert_eq!(request["panelId"], "panel-one");
        assert_eq!(request["sessionId"], "session-one");
        for label in ["main", "browser-row-1", "float-unknown"] {
            assert!(terminal_link_payload(label, &panels, "https://example.com").is_err());
        }
    }

    #[test]
    fn terminal_links_only_accept_bounded_http_urls_without_credentials() {
        let panels = HashMap::from([("float-one".into(), FloatingPanel {
            panel_id:"one".into(), terminal_session_id:Some("session-one".into()),
            ..Default::default()
        })]);
        for url in ["https://example.com", "http://localhost:5173/path?q=test#section"] {
            assert!(terminal_link_payload("float-one", &panels, url).is_ok());
        }
        for url in ["", "about:blank", "javascript:alert(1)", "file:///C:/data.txt", "data:text/html,hello", "https://user:pass@example.com", "https://example.com/\npath"] {
            assert!(terminal_link_payload("float-one", &panels, url).is_err());
        }
        assert!(terminal_link_payload("float-one", &panels, &format!("https://example.com/{}", "x".repeat(8192))).is_err());
    }

    #[test]
    fn terminal_link_ack_is_main_only_single_use_and_surfaces_refusal() {
        let request=crate::core::new_uuid();
        let (tx,rx)=std::sync::mpsc::sync_channel(1);
        link_acks().lock().unwrap().insert(request.clone(),tx);
        assert!(terminal_link_ack("float-one",&request,None).is_err());
        assert!(rx.try_recv().is_err());
        assert!(terminal_link_ack("main","expired-request",None).is_err());
        terminal_link_ack("main",&request,Some("The workspace closed.")).unwrap();
        assert_eq!(rx.recv().unwrap(),Err("The workspace closed.".into()));
        assert!(terminal_link_ack("main",&request,None).is_err());
    }

    #[test]
    fn a_panel_id_cannot_become_something_else_in_a_label() {
        assert_eq!(label_for("editor1"), "float-editor1");
        assert_eq!(label_for("../../evil"), "float-______evil");
        assert_eq!(label_for("a b/c"), "float-a_b_c");
        assert!(label_for(&"x".repeat(500)).len() <= 54);
    }

    #[test]
    fn dock_adoption_ack_is_bound_to_main_and_a_live_unique_request() {
        let request=crate::core::new_uuid();
        let (tx,rx)=std::sync::mpsc::sync_channel(1);
        dock_acks().lock().unwrap().insert(request.clone(),tx);
        assert!(dock_back_ack("float-editor",&request,None).is_err());
        assert!(rx.try_recv().is_err());
        assert!(dock_back_ack("main","expired-request",None).is_err());
        dock_back_ack("main",&request,Some("conflicting unsaved edits")).unwrap();
        assert!(dock_back_ack("main",&request,None).is_err());
        assert_eq!(rx.recv().unwrap(),Err("conflicting unsaved edits".into()));
        dock_acks().lock().unwrap().remove(&request);
        assert!(dock_back_ack("main",&request,None).is_err());
    }

    #[test]
    fn base64_survives_the_query_string() {
        let encoded = encode_component("ab+cd/ef=");
        assert!(!encoded.contains('+') && !encoded.contains('/'));
        assert_eq!(encoded, "ab%2Bcd%2Fef%3D");
    }
}

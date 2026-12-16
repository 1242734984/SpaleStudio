use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MAX_INSTALLED: usize = 400;
const MAX_CAPTURE_WIDTH: i64 = 3840;
const MAX_TYPED_CHARS: usize = 2000;
const MAX_WHEEL_NOTCHES: i64 = 100;
const MAX_COMBINATION_KEYS: usize = 6;

const HELD_MOST: std::time::Duration = std::time::Duration::from_secs(5);

fn held_after(action: &str, held: Option<std::time::Instant>, now: std::time::Instant) -> Option<std::time::Instant> {
    match action {
        "down" => Some(now),
        "move" => held.map(|_| now),
        "up" | "click" | "double" => None,
        _ => held,
    }
}

fn held_too_long(held: Option<std::time::Instant>, now: std::time::Instant) -> bool {
    held.is_some_and(|since| now.saturating_duration_since(since) > HELD_MOST)
}

#[cfg(windows)]
mod hold {
    use super::*;
    use std::sync::{Mutex, Once};
    use std::time::{Duration, Instant};
    use windows::Win32::UI::Input::KeyboardAndMouse::MOUSEEVENTF_LEFTUP;

    static HELD: Mutex<Option<Instant>> = Mutex::new(None);
    static WATCH: Once = Once::new();

    pub fn note(action: &str) {
        {
            let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
            *held = held_after(action, *held, Instant::now());
            if held.is_none() { return; }
        }
        WATCH.call_once(|| {
            let _ = std::thread::Builder::new().name("desk-held-button".into()).spawn(|| loop {
                std::thread::sleep(Duration::from_millis(400));
                let let_go = {
                    let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
                    let too_long = held_too_long(*held, Instant::now());
                    if too_long { *held = None; }
                    too_long
                };
                if let_go { let _ = win::pointer(None, &[MOUSEEVENTF_LEFTUP], 0); }
            });
        });
    }
}

fn start_menu_roots() -> Vec<PathBuf> {
    ["ProgramData", "APPDATA"]
        .iter()
        .filter_map(|key| std::env::var(key).ok())
        .map(|root| Path::new(&root).join("Microsoft").join("Windows").join("Start Menu").join("Programs"))
        .filter(|path| path.is_dir())
        .collect()
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<(String, PathBuf)>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if depth < 4 { walk(&path, depth + 1, out); }
            continue;
        }
        let launchable = path.extension().and_then(|e| e.to_str()).is_some_and(|e| ["lnk", "url", "appref-ms"].iter().any(|k| e.eq_ignore_ascii_case(k)));
        let Some(name) = path.file_stem().and_then(|s| s.to_str()).map(str::to_string) else { continue };
        if launchable && !name.to_ascii_lowercase().contains("uninstall") { out.push((name, path)); }
    }
}

fn start_menu() -> Vec<(String, PathBuf)> {
    let mut found = Vec::new();
    for root in start_menu_roots() { walk(&root, 0, &mut found); }
    found.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()).then(a.1.cmp(&b.1)));
    found.dedup_by(|a, b| a.0.eq_ignore_ascii_case(&b.0));
    found
}

pub fn installed(query: &str) -> Value {
    let wanted = query.trim().to_lowercase();
    let all = start_menu();
    let matching: Vec<Value> = all.iter()
        .filter(|(name, _)| wanted.is_empty() || name.to_lowercase().contains(&wanted))
        .take(MAX_INSTALLED)
        .map(|(name, path)| json!({ "name": name, "path": path.to_string_lossy() }))
        .collect();
    json!({ "programs": matching, "total": all.len() })
}

#[cfg(windows)]
const BROWSERS: &[&str] = &["chrome.exe", "brave.exe", "msedge.exe", "vivaldi.exe", "opera.exe"];

/// The windows of the Chromium browsers on this desktop, the one in front first.
#[cfg(windows)]
pub fn browser_windows() -> Vec<crate::browser_places::Window> {
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    let ready = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
    let found = win::windows().into_iter().filter_map(|window| {
        let program = Path::new(&win::image_of(window.pid)?).file_name()?.to_string_lossy().into_owned();
        BROWSERS.iter().any(|name| program.eq_ignore_ascii_case(name))
            .then(|| crate::browser_places::Window { program, title: window.title, identity: win::identity(window.hwnd) })
    }).collect();
    if ready { unsafe { CoUninitialize() }; }
    found
}
#[cfg(not(windows))]
pub fn browser_windows() -> Vec<crate::browser_places::Window> { Vec::new() }

#[cfg(windows)]
mod win {
    use super::*;
    use windows::core::{BOOL, HSTRING, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::System::Threading::{GetCurrentProcessId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows::Win32::UI::Input::KeyboardAndMouse::*;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::*;

    pub struct Window { pub hwnd: HWND, pub pid: u32, pub title: String }

    unsafe extern "system" fn collect(hwnd: HWND, data: LPARAM) -> BOOL {
        let list = &mut *(data.0 as *mut Vec<Window>);
        let tool = (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32) & WS_EX_TOOLWINDOW.0 != 0;
        let owned = GetWindow(hwnd, GW_OWNER).is_ok_and(|owner| !owner.is_invalid());
        let length = GetWindowTextLengthW(hwnd);
        let mut cloaked = 0u32;
        let hidden = windows::Win32::Graphics::Dwm::DwmGetWindowAttribute(hwnd, windows::Win32::Graphics::Dwm::DWMWA_CLOAKED, (&mut cloaked as *mut u32).cast(), 4).is_ok() && cloaked != 0;
        if IsWindowVisible(hwnd).as_bool() && !tool && !owned && !hidden && length > 0 {
            let mut text = vec![0u16; length as usize + 1];
            let read = GetWindowTextW(hwnd, &mut text).max(0) as usize;
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            let title = String::from_utf16_lossy(&text[..read]);
            if !title.trim().is_empty() && title != "Program Manager" { list.push(Window { hwnd, pid, title }); }
        }
        BOOL(1)
    }

    pub fn windows() -> Vec<Window> {
        let mut list: Vec<Window> = Vec::new();
        unsafe { let _ = EnumWindows(Some(collect), LPARAM(&mut list as *mut Vec<Window> as isize)); }
        list
    }

    pub fn image_of(pid: u32) -> Option<String> {
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buffer = vec![0u16; 1024];
            let mut size = buffer.len() as u32;
            let read = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut size);
            let _ = CloseHandle(handle);
            read.ok()?;
            Some(String::from_utf16_lossy(&buffer[..size as usize]))
        }
    }

    /// The identity a window has in the taskbar, which a Chromium browser makes from the profile it belongs to.
    pub fn identity(hwnd: HWND) -> Option<String> {
        use windows::Win32::Foundation::PROPERTYKEY;
        use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow};
        const ID: PROPERTYKEY = PROPERTYKEY { fmtid: windows::core::GUID::from_u128(0x9F4C2855_9F79_4B39_A8D0_E1D42DE1D5F3), pid: 5 };
        let store: IPropertyStore = unsafe { SHGetPropertyStoreForWindow(hwnd) }.ok()?;
        let value = unsafe { store.GetValue(&ID) }.ok()?;
        windows::core::BSTR::try_from(&value).ok().map(|text| text.to_string()).filter(|text| !text.is_empty())
    }

    pub fn own_pid() -> u32 { unsafe { GetCurrentProcessId() } }

    pub fn close(windows: &[HWND]) -> usize {
        windows.iter().filter(|hwnd| unsafe { PostMessageW(Some(**hwnd), WM_CLOSE, WPARAM(0), LPARAM(0)) }.is_ok()).count()
    }

    pub fn open(path: &Path) -> Result<(), String> {
        let code = unsafe { ShellExecuteW(None, &HSTRING::from("open"), &HSTRING::from(path.as_os_str()), None, None, SW_SHOWNORMAL) };
        if code.0 as isize > 32 { Ok(()) } else { Err(format!("Windows could not open it (code {}).", code.0 as isize)) }
    }

    pub fn key(vk: VIRTUAL_KEY) -> bool {
        let press = |flags: KEYBD_EVENT_FLAGS| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } };
        let inputs = [press(KEYBD_EVENT_FLAGS(0)), press(KEYEVENTF_KEYUP)];
        unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) == 2 }
    }

    fn send(inputs: &[INPUT]) -> bool {
        !inputs.is_empty() && unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) } as usize == inputs.len()
    }

    fn mouse(flags: MOUSE_EVENT_FLAGS, dx: i32, dy: i32, data: i32) -> INPUT {
        INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx, dy, mouseData: data as u32, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
    }

    fn keyboard(vk: VIRTUAL_KEY, scan: u16, flags: KEYBD_EVENT_FLAGS) -> INPUT {
        INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
    }

    pub fn pointer(at: Option<(i32, i32)>, buttons: &[MOUSE_EVENT_FLAGS], wheel: i32) -> Result<bool, String> {
        let mut inputs = Vec::new();
        if let Some((x, y)) = at {
            let (left, top, width, height) = unsafe { (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN), GetSystemMetrics(SM_CXVIRTUALSCREEN), GetSystemMetrics(SM_CYVIRTUALSCREEN)) };
            if width <= 1 || height <= 1 { return Err("No screen was found.".into()); }
            let scaled = |value: i32, start: i32, size: i32| (((value - start) as f64 * 65535.0) / (size - 1) as f64).round().clamp(0.0, 65535.0) as i32;
            inputs.push(mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, scaled(x, left, width), scaled(y, top, height), 0));
        }
        for button in buttons { inputs.push(mouse(*button, 0, 0, 0)); }
        if wheel != 0 { inputs.push(mouse(MOUSEEVENTF_WHEEL, 0, 0, wheel * WHEEL_DELTA as i32)); }
        Ok(send(&inputs))
    }

    pub fn write(text: &str) -> bool {
        let mut inputs = Vec::new();
        for letter in text.chars().filter(|letter| *letter != '\r') {
            let named = match letter { '\n' => Some(VK_RETURN), '\t' => Some(VK_TAB), _ => None };
            if let Some(vk) = named {
                inputs.push(keyboard(vk, 0, KEYBD_EVENT_FLAGS(0)));
                inputs.push(keyboard(vk, 0, KEYEVENTF_KEYUP));
                continue;
            }
            for unit in letter.encode_utf16(&mut [0u16; 2]).iter() {
                inputs.push(keyboard(VIRTUAL_KEY(0), *unit, KEYEVENTF_UNICODE));
                inputs.push(keyboard(VIRTUAL_KEY(0), *unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
            }
        }
        send(&inputs)
    }

    pub fn named_key(name: &str) -> Option<(VIRTUAL_KEY, bool)> {
        let plain = |vk: VIRTUAL_KEY| Some((vk, false));
        let extended = |vk: VIRTUAL_KEY| Some((vk, true));
        match name {
            "ctrl" | "control" => plain(VK_CONTROL),
            "alt" => plain(VK_MENU),
            "shift" => plain(VK_SHIFT),
            "win" | "windows" | "meta" => extended(VK_LWIN),
            "enter" | "return" => plain(VK_RETURN),
            "tab" => plain(VK_TAB),
            "esc" | "escape" => plain(VK_ESCAPE),
            "space" => plain(VK_SPACE),
            "backspace" => plain(VK_BACK),
            "delete" | "del" => extended(VK_DELETE),
            "home" => extended(VK_HOME),
            "end" => extended(VK_END),
            "pageup" => extended(VK_PRIOR),
            "pagedown" => extended(VK_NEXT),
            "left" => extended(VK_LEFT),
            "right" => extended(VK_RIGHT),
            "up" => extended(VK_UP),
            "down" => extended(VK_DOWN),
            _ => {
                let bytes = name.as_bytes();
                if bytes.len() == 1 && bytes[0].is_ascii_alphanumeric() { return plain(VIRTUAL_KEY(bytes[0].to_ascii_uppercase() as u16)); }
                let number = name.strip_prefix('f').filter(|rest| !rest.starts_with('0')).and_then(|rest| rest.parse::<u16>().ok()).filter(|n| (1..=12).contains(n))?;
                plain(VIRTUAL_KEY(VK_F1.0 + number - 1))
            }
        }
    }

    pub fn combination(keys: &[(VIRTUAL_KEY, bool)]) -> bool {
        let flags = |extended: bool, up: bool| KEYBD_EVENT_FLAGS(if extended { KEYEVENTF_EXTENDEDKEY.0 } else { 0 } | if up { KEYEVENTF_KEYUP.0 } else { 0 });
        let inputs: Vec<INPUT> = keys.iter().map(|(vk, extended)| keyboard(*vk, 0, flags(*extended, false)))
            .chain(keys.iter().rev().map(|(vk, extended)| keyboard(*vk, 0, flags(*extended, true))))
            .collect();
        send(&inputs)
    }

    unsafe extern "system" fn monitor(handle: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
        let list = &mut *(data.0 as *mut Vec<(RECT, bool)>);
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if GetMonitorInfoW(handle, &mut info).as_bool() { list.push((info.rcMonitor, info.dwFlags & 1 != 0)); }
        BOOL(1)
    }

    pub fn monitors() -> Vec<(RECT, bool)> {
        let mut list: Vec<(RECT, bool)> = Vec::new();
        unsafe { let _ = EnumDisplayMonitors(None, None, Some(monitor), LPARAM(&mut list as *mut Vec<(RECT, bool)> as isize)); }
        list
    }

    pub fn grab(area: RECT, width: i32, height: i32, rgba: bool) -> Result<Vec<u8>, String> {
        unsafe {
            let screen = GetDC(None);
            if screen.is_invalid() { return Err("The screen could not be read.".into()); }
            let memory = CreateCompatibleDC(Some(screen));
            let bitmap = CreateCompatibleBitmap(screen, width, height);
            let previous = SelectObject(memory, bitmap.into());
            SetStretchBltMode(memory, HALFTONE);
            let copied = StretchBlt(memory, 0, 0, width, height, Some(screen), area.left, area.top, area.right - area.left, area.bottom - area.top, SRCCOPY | CAPTUREBLT).as_bool();
            let mut info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: width, biHeight: -height, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
            let mut pixels = vec![0u8; (width * height * 4) as usize];
            let lines = if copied { GetDIBits(memory, bitmap, 0, height as u32, Some(pixels.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS) } else { 0 };
            SelectObject(memory, previous);
            let _ = DeleteObject(bitmap.into());
            let _ = DeleteDC(memory);
            ReleaseDC(None, screen);
            if lines != height { return Err("The screen could not be copied.".into()); }
            if rgba { for pixel in pixels.chunks_exact_mut(4) { pixel.swap(0, 2); pixel[3] = 255; } }
            Ok(pixels)
        }
    }
}

#[cfg(windows)]
pub fn programs() -> Value {
    let own = win::own_pid();
    let mut by_pid: Vec<(u32, Vec<String>)> = Vec::new();
    for window in win::windows() {
        match by_pid.iter_mut().find(|(pid, _)| *pid == window.pid) {
            Some((_, titles)) => titles.push(window.title),
            None => by_pid.push((window.pid, vec![window.title])),
        }
    }
    let programs: Vec<Value> = by_pid.into_iter().map(|(pid, titles)| {
        let image = win::image_of(pid);
        let name = image.as_deref().and_then(|p| Path::new(p).file_stem()).map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| titles[0].clone());
        json!({ "pid": pid, "name": name, "title": titles[0], "windows": titles, "path": image, "self": pid == own })
    }).collect();
    json!({ "programs": programs })
}

#[cfg(windows)]
pub fn close(pid: u32) -> Result<Value, String> {
    if pid == win::own_pid() { return Err("SpaleStudio does not close itself from here.".into()); }
    let windows: Vec<_> = win::windows().into_iter().filter(|w| w.pid == pid).map(|w| w.hwnd).collect();
    if windows.is_empty() { return Err("No window of that program is open.".into()); }
    Ok(json!({ "ok": true, "asked": win::close(&windows) }))
}

#[cfg(windows)]
pub fn launch(target: &str) -> Result<Value, String> {
    let wanted = target.trim();
    if wanted.is_empty() { return Err("Say which program to open.".into()); }
    let entries = start_menu();
    let entry = entries.iter().find(|(name, path)| name.eq_ignore_ascii_case(wanted) || path.to_string_lossy().eq_ignore_ascii_case(wanted))
        .ok_or("That is not a Start menu entry here. programs.installed lists them.")?;
    win::open(&entry.1)?;
    Ok(json!({ "ok": true, "name": entry.0 }))
}

fn jpeg_of(bgra: &[u8], width: i32, height: i32, quality: u8) -> Result<Vec<u8>, String> {
    let (wide, high) = (u16::try_from(width).map_err(|_| "That picture is too wide.")?, u16::try_from(height).map_err(|_| "That picture is too tall.")?);
    let mut jpeg = Vec::with_capacity(bgra.len() / 24);
    let mut encoder = jpeg_encoder::Encoder::new(&mut jpeg, quality.clamp(1, 100));
    encoder.set_sampling_factor(jpeg_encoder::SamplingFactor::R_4_2_0);
    encoder.encode(bgra, wide, high, jpeg_encoder::ColorType::Bgra).map_err(|e| e.to_string())?;
    Ok(jpeg)
}

#[cfg(windows)]
pub fn capture(monitor: i64, max_width: i64, quality: i64) -> Result<Value, String> {
    let monitors = win::monitors();
    if monitors.is_empty() { return Err("No screen was found.".into()); }
    let index = if monitor >= 0 && (monitor as usize) < monitors.len() { monitor as usize } else { monitors.iter().position(|m| m.1).unwrap_or(0) };
    let area = monitors[index].0;
    let (full_width, full_height) = (area.right - area.left, area.bottom - area.top);
    if full_width <= 0 || full_height <= 0 { return Err("That screen has no size.".into()); }
    let target = if max_width > 0 { max_width.min(MAX_CAPTURE_WIDTH) as i32 } else { full_width.min(MAX_CAPTURE_WIDTH as i32) }.min(full_width).max(16);
    let height = ((full_height as i64 * target as i64) / full_width as i64).max(16) as i32;
    use base64::Engine;
    let screens = || monitors.iter().enumerate().map(|(i, (r, primary))| json!({ "index": i, "primary": primary, "width": r.right - r.left, "height": r.bottom - r.top, "x": r.left, "y": r.top })).collect::<Vec<_>>();
    if quality > 0 {
        let pixels = win::grab(area, target, height, false)?;
        let jpeg = jpeg_of(&pixels, target, height, quality.min(100) as u8)?;
        return Ok(json!({ "jpeg": base64::engine::general_purpose::STANDARD.encode(&jpeg), "width": target, "height": height, "monitor": index, "monitors": screens() }));
    }
    let pixels = win::grab(area, target, height, true)?;
    let mut png = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png, target as u32, height as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer.write_image_data(&pixels).map_err(|e| e.to_string())?;
    }
    Ok(json!({
        "png": base64::engine::general_purpose::STANDARD.encode(&png),
        "width": target, "height": height, "monitor": index,
        "monitors": screens(),
    }))
}

#[cfg(windows)]
#[allow(clippy::too_many_arguments)]
pub fn input(action: &str, monitor: i64, x: Option<f64>, y: Option<f64>, text: &str, keys: &str, amount: i64) -> Result<Value, String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP};
    match action {
        "type" => {
            if text.is_empty() { return Err("Say the text to type.".into()); }
            if text.chars().count() > MAX_TYPED_CHARS { return Err(format!("text is at most {MAX_TYPED_CHARS} characters at a time.")); }
            return Ok(json!({ "ok": win::write(text) }));
        }
        "key" => {
            if keys.trim().is_empty() { return Err("Say the keys to press, such as ctrl+c, alt+tab or enter.".into()); }
            let names: Vec<String> = keys.split('+').map(|name| name.trim().to_ascii_lowercase()).collect();
            if names.len() > MAX_COMBINATION_KEYS { return Err(format!("keys is at most {MAX_COMBINATION_KEYS} keys held together.")); }
            let mut pressed = Vec::new();
            for name in &names {
                let key = win::named_key(name).ok_or_else(|| format!("\"{name}\" is not a key this knows. keys is letters, digits, f1 to f12, enter, tab, esc, space, backspace, delete, home, end, pageup, pagedown, left, right, up, down, with ctrl, alt, shift or win, joined by +."))?;
                if pressed.contains(&key) { return Err(format!("\"{name}\" is in keys twice.")); }
                pressed.push(key);
            }
            return Ok(json!({ "ok": win::combination(&pressed) }));
        }
        "move" | "click" | "double" | "right" | "scroll" | "down" | "up" => {}
        _ => return Err("action is move, click, double, right, scroll, down, up, type or key.".into()),
    }
    let place = match (x, y) {
        (Some(x), Some(y)) => {
            if !(0.0..=1.0).contains(&x) || !(0.0..=1.0).contains(&y) { return Err("x and y are fractions of the screen, from 0 to 1.".into()); }
            let monitors = win::monitors();
            if monitors.is_empty() { return Err("No screen was found.".into()); }
            if monitor >= monitors.len() as i64 { return Err("That screen is not here. screen.capture lists them.".into()); }
            let index = if monitor >= 0 { monitor as usize } else { monitors.iter().position(|m| m.1).unwrap_or(0) };
            let area = monitors[index].0;
            let (width, height) = (area.right - area.left, area.bottom - area.top);
            if width <= 0 || height <= 0 { return Err("That screen has no size.".into()); }
            Some((index, area.left + (x * (width - 1) as f64).round() as i32, area.top + (y * (height - 1) as f64).round() as i32))
        }
        (None, None) if action == "move" => return Err("Say where to move: x and y, from 0 to 1.".into()),
        (None, None) => None,
        _ => return Err("Give both x and y, or neither to act where the pointer is.".into()),
    };
    if action == "scroll" && (amount == 0 || amount.abs() > MAX_WHEEL_NOTCHES) { return Err(format!("amount is the wheel notches to scroll, from -{MAX_WHEEL_NOTCHES} to {MAX_WHEEL_NOTCHES} and not 0; negative scrolls down.")); }
    let (down, up) = if action == "right" { (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP) } else { (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP) };
    let buttons = match action { "click" | "right" => vec![down, up], "double" => vec![down, up, down, up], "down" => vec![down], "up" => vec![up], _ => Vec::new() };
    let sent = win::pointer(place.map(|(_, px, py)| (px, py)), &buttons, if action == "scroll" { amount as i32 } else { 0 })?;
    hold::note(action);
    Ok(match place {
        Some((index, px, py)) => json!({ "ok": sent, "monitor": index, "x": px, "y": py }),
        None => json!({ "ok": sent }),
    })
}

#[cfg(windows)]
mod media {
    use super::*;
    use windows::Media::Control::{GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager, GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status};

    fn status_word(status: Status) -> &'static str {
        match status {
            Status::Playing => "playing",
            Status::Paused => "paused",
            Status::Stopped => "stopped",
            Status::Changing => "changing",
            Status::Opened => "opened",
            _ => "closed",
        }
    }

    fn describe(session: &Session, current: &str) -> Value {
        let app = session.SourceAppUserModelId().map(|s| s.to_string_lossy()).unwrap_or_default();
        let props = session.TryGetMediaPropertiesAsync().and_then(|op| op.join()).ok();
        let text = |read: Option<windows::core::Result<windows::core::HSTRING>>| read.and_then(|r| r.ok()).map(|s| s.to_string_lossy()).filter(|s| !s.is_empty());
        let info = session.GetPlaybackInfo().ok();
        let status = info.as_ref().and_then(|i| i.PlaybackStatus().ok()).map(status_word).unwrap_or("closed");
        let controls = info.as_ref().and_then(|i| i.Controls().ok());
        let can = |check: fn(&windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackControls) -> windows::core::Result<bool>| controls.as_ref().and_then(|c| check(c).ok()).unwrap_or(false);
        json!({
            "id": app, "app": app, "current": app == current, "state": status,
            "title": text(props.as_ref().map(|p| p.Title())), "artist": text(props.as_ref().map(|p| p.Artist())), "album": text(props.as_ref().map(|p| p.AlbumTitle())),
            "can": { "play": can(|c| c.IsPlayEnabled()), "pause": can(|c| c.IsPauseEnabled()), "next": can(|c| c.IsNextEnabled()), "previous": can(|c| c.IsPreviousEnabled()) },
        })
    }

    fn manager() -> Result<Manager, String> {
        Manager::RequestAsync().and_then(|op| op.join()).map_err(|e| format!("Windows media controls are not available: {e}"))
    }

    pub fn sessions() -> Result<Value, String> {
        let manager = manager()?;
        let current = manager.GetCurrentSession().and_then(|s| s.SourceAppUserModelId()).map(|s| s.to_string_lossy()).unwrap_or_default();
        let list = manager.GetSessions().map_err(|e| e.to_string())?;
        let count = list.Size().map_err(|e| e.to_string())?;
        let players: Vec<Value> = (0..count).filter_map(|i| list.GetAt(i).ok()).map(|s| describe(&s, &current)).collect();
        Ok(json!({ "players": players, "current": if current.is_empty() { Value::Null } else { json!(current) } }))
    }

    pub fn control(app: &str, action: &str) -> Result<Value, String> {
        if !["play", "pause", "toggle", "next", "previous"].contains(&action) {
            return Err("action is play, pause, toggle, next, previous, volumeUp, volumeDown or mute.".into());
        }
        let manager = manager()?;
        let session = if app.is_empty() {
            manager.GetCurrentSession().map_err(|_| "Nothing is playing media right now.".to_string())?
        } else {
            let list = manager.GetSessions().map_err(|e| e.to_string())?;
            let count = list.Size().map_err(|e| e.to_string())?;
            (0..count).filter_map(|i| list.GetAt(i).ok())
                .find(|s| s.SourceAppUserModelId().map(|id| id.to_string_lossy().eq_ignore_ascii_case(app)).unwrap_or(false))
                .ok_or("That player is not open.")?
        };
        let done = match action {
            "play" => session.TryPlayAsync(),
            "pause" => session.TryPauseAsync(),
            "toggle" => session.TryTogglePlayPauseAsync(),
            "next" => session.TrySkipNextAsync(),
            "previous" => session.TrySkipPreviousAsync(),
            _ => return Err("action is play, pause, toggle, next, previous, volumeUp, volumeDown or mute.".into()),
        }.and_then(|op| op.join()).map_err(|e| e.to_string())?;
        Ok(json!({ "ok": done, "player": describe(&session, "") }))
    }
}

#[cfg(windows)]
pub fn media() -> Result<Value, String> { media::sessions() }

#[cfg(windows)]
pub fn media_control(app: &str, action: &str) -> Result<Value, String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{VK_VOLUME_DOWN, VK_VOLUME_MUTE, VK_VOLUME_UP};
    let key = match action { "volumeUp" => Some(VK_VOLUME_UP), "volumeDown" => Some(VK_VOLUME_DOWN), "mute" => Some(VK_VOLUME_MUTE), _ => None };
    if let Some(key) = key { return Ok(json!({ "ok": win::key(key) })); }
    media::control(app, action)
}

#[cfg(not(windows))]
pub fn programs() -> Value { json!({ "programs": [] }) }
#[cfg(not(windows))]
pub fn close(_: u32) -> Result<Value, String> { Err("Only on Windows.".into()) }
#[cfg(not(windows))]
pub fn launch(_: &str) -> Result<Value, String> { Err("Only on Windows.".into()) }
#[cfg(not(windows))]
pub fn capture(_: i64, _: i64, _: i64) -> Result<Value, String> { Err("Only on Windows.".into()) }
#[cfg(not(windows))]
pub fn media() -> Result<Value, String> { Err("Only on Windows.".into()) }
#[cfg(not(windows))]
pub fn media_control(_: &str, _: &str) -> Result<Value, String> { Err("Only on Windows.".into()) }
#[cfg(not(windows))]
#[allow(clippy::too_many_arguments)]
pub fn input(_: &str, _: i64, _: Option<f64>, _: Option<f64>, _: &str, _: &str, _: i64) -> Result<Value, String> { Err("Only on Windows.".into()) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_button_held_from_elsewhere_is_let_go_when_no_word_comes() {
        use std::time::{Duration, Instant};
        let start = Instant::now();
        let later = |seconds: u64| start + Duration::from_secs(seconds);
        assert_eq!(held_after("move", None, start), None);
        let held = held_after("down", None, start);
        assert_eq!(held, Some(start));
        assert_eq!(held_after("move", held, later(3)), Some(later(3)));
        for other in ["scroll", "right", "type", "key"] { assert_eq!(held_after(other, held, later(3)), held, "{other}"); }
        for end in ["up", "click", "double"] { assert_eq!(held_after(end, held, later(1)), None, "{end}"); }
        assert!(!held_too_long(held, later(4)) && !held_too_long(held, start + HELD_MOST) && held_too_long(held, later(6)));
        assert!(!held_too_long(held_after("move", held, later(4)), later(8)), "a drag that keeps moving is never cut");
        assert!(!held_too_long(None, later(60)));
    }

    #[cfg(windows)]
    #[test]
    #[ignore]
    fn live_capture_speed() {
        use std::time::Instant;
        let median = |mut took: Vec<u128>| { took.sort_unstable(); took[took.len() / 2] };
        for (width, quality) in [(1280, 72), (1920, 72), (1280, 0)] {
            let mut took = Vec::new();
            let mut size = 0;
            for _ in 0..9 {
                let start = Instant::now();
                let shot = capture(-1, width, quality).unwrap();
                took.push(start.elapsed().as_millis());
                size = shot["jpeg"].as_str().or(shot["png"].as_str()).map_or(0, str::len);
            }
            println!("LIVE {width} wide, quality {quality}: {} ms, {} KB as text", median(took), size / 1024);
        }
        let area = win::monitors().into_iter().find(|m| m.1).unwrap().0;
        let mut took = Vec::new();
        for _ in 0..9 { let start = Instant::now(); win::grab(area, 1280, 720, false).unwrap(); took.push(start.elapsed().as_millis()); }
        println!("LIVE the grab alone, 1280 wide: {} ms", median(took));
        let pixels = win::grab(area, 1280, 720, false).unwrap();
        for quality in [50u8, 60, 72, 85] {
            let mut took = Vec::new();
            let mut size = 0;
            for _ in 0..9 { let start = Instant::now(); size = jpeg_of(&pixels, 1280, 720, quality).unwrap().len(); took.push(start.elapsed().as_micros()); }
            println!("LIVE the JPEG alone, quality {quality}: {:.1} ms, {} KB", median(took) as f64 / 1000.0, size / 1024);
        }
        let jpeg = jpeg_of(&pixels, 1280, 720, 72).unwrap();
        assert_eq!(&jpeg[..2], [0xFF, 0xD8]);
    }

    #[test]
    fn a_jpeg_is_made_from_the_pixels_as_windows_keeps_them() {
        let mut bgra = Vec::new();
        for _ in 0..16 { for x in 0..16 { bgra.extend_from_slice(if x < 8 { &[0, 0, 255, 0] } else { &[255, 0, 0, 0] }); } }
        let jpeg = jpeg_of(&bgra, 16, 16, 90).unwrap();
        assert_eq!((&jpeg[..2], &jpeg[jpeg.len() - 2..]), (&[0xFF, 0xD8][..], &[0xFF, 0xD9][..]), "starts and ends as a JPEG");
        assert!(jpeg.len() < bgra.len(), "{} bytes", jpeg.len());
        for quality in [0u8, 1, 50, 100, 255] { assert!(jpeg_of(&bgra, 16, 16, quality).is_ok(), "{quality}"); }
        assert!(jpeg_of(&bgra, 70_000, 16, 72).is_err());
        assert!(jpeg_of(&bgra[..8], 16, 16, 72).is_err(), "fewer pixels than the size says");
    }

    #[test]
    fn start_menu_entries_are_launchable_links_without_uninstallers() {
        let dir = std::env::temp_dir().join(format!("spale-desk-{}", std::process::id()));
        let nested = dir.join("Tools");
        std::fs::create_dir_all(&nested).unwrap();
        for file in ["Editor.lnk", "Uninstall Editor.lnk", "readme.txt"] { std::fs::write(dir.join(file), b"").unwrap(); }
        std::fs::write(nested.join("Site.url"), b"").unwrap();
        let mut found = Vec::new();
        walk(&dir, 0, &mut found);
        let mut names: Vec<String> = found.into_iter().map(|(name, _)| name).collect();
        names.sort();
        assert_eq!(names, vec!["Editor".to_string(), "Site".to_string()]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

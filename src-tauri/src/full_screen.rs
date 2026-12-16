//! Full screen (F11, or a video made to fill the screen) is a state of its own, beside maximized and restored, and
//! while it lasts Windows gets no frame from the window: nothing at its edges takes the mouse, and the taskbar goes
//! behind it. Two things went wrong with that, and this is where they are kept right for every window of the app:
//!
//! - A window that was maximized when it went full screen kept the taskbar's place free, so it ended in an empty
//!   strip with no taskbar in it. `attach` gives it the whole screen.
//! - A window could be restored, dragged or snapped away from full screen without ever leaving it: a small window with
//!   no frame, which could not be resized. The button that restores a window leads out of full screen (`leave`), and
//!   a window found to fill its screen no longer is taken out of it (`on_window_event`).

use tauri::{Manager, Runtime, Window, WindowEvent};

/// Puts the window in full screen, or takes it out. Whether it is in full screen now.
pub fn toggle<R: Runtime>(window: &Window<R>) -> bool {
    !leave(window) && window.set_fullscreen(true).is_ok()
}

/// Takes the window out of full screen, back to what it was before: maximized, or its own size. False when it was not
/// in full screen.
pub fn leave<R: Runtime>(window: &Window<R>) -> bool {
    window.is_fullscreen().unwrap_or(false) && window.set_fullscreen(false).is_ok()
}

/// Whether the window fills its screen, so that its button is the one that restores it.
pub fn fills<R: Runtime>(window: &Window<R>) -> bool {
    window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false)
}

type Place = (i32, i32, u32, u32);

/// A window that goes full screen gets its size in steps, so it is judged only once that is over.
const SETTLED: std::time::Duration = std::time::Duration::from_millis(600);

fn left_its_screen(window: Place, screen: Place) -> bool { window != screen }

fn strayed<R: Runtime>(window: &Window<R>) -> bool {
    if !window.is_fullscreen().unwrap_or(false) || window.is_minimized().unwrap_or(true) || !window.is_visible().unwrap_or(false) { return false; }
    let (Ok(at), Ok(size), Ok(Some(screen))) = (window.outer_position(), window.outer_size(), window.current_monitor()) else { return false; };
    left_its_screen((at.x, at.y, size.width, size.height), (screen.position().x, screen.position().y, screen.size().width, screen.size().height))
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    use std::sync::atomic::{AtomicBool, Ordering};
    static LOOKING: AtomicBool = AtomicBool::new(false);
    if !matches!(event, WindowEvent::Resized(_)) || !window.is_fullscreen().unwrap_or(false) || LOOKING.swap(true, Ordering::SeqCst) { return; }
    let (app, label) = (window.app_handle().clone(), window.label().to_string());
    std::thread::spawn(move || {
        std::thread::sleep(SETTLED);
        LOOKING.store(false, Ordering::SeqCst);
        let Some(window) = app.get_window(&label) else { return; };
        if !strayed(&window) { return; }
        // Leaving brings back what the window was before full screen. It was taken somewhere else since, so it stays
        // the size it has now when that was not maximized.
        let restored = !window.is_maximized().unwrap_or(false);
        if leave(&window) && restored && window.is_maximized().unwrap_or(false) { let _ = window.unmaximize(); }
    });
}

#[cfg(windows)]
pub fn attach<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    let target = window.clone();
    // A window's messages can only be followed from the thread that made it.
    let _ = window.run_on_main_thread(move || {
        use windows::Win32::{Foundation::HWND, UI::Shell::SetWindowSubclass};
        if let Ok(handle) = target.hwnd() { unsafe { let _ = SetWindowSubclass(HWND(handle.0), Some(native::follow), native::ID, 0); } }
    });
}
#[cfg(not(windows))]
pub fn attach<R: Runtime>(_: &tauri::WebviewWindow<R>) {}

#[cfg(windows)]
mod native {
    use windows::Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        UI::{
            Shell::{DefSubclassProc, RemoveWindowSubclass},
            WindowsAndMessaging::{GetWindowLongPtrW, GWL_STYLE, WM_NCCALCSIZE, WM_NCDESTROY, WS_CAPTION, WS_MAXIMIZE, WS_SIZEBOX, WS_VISIBLE},
        },
    };

    pub const ID: usize = 0x5350_4653;

    /// Every window here has a frame, also the ones that draw their own title bar, except while it is full screen.
    pub fn full_and_maximized(style: u32) -> bool {
        style & WS_MAXIMIZE.0 != 0 && style & WS_VISIBLE.0 != 0 && style & (WS_CAPTION.0 | WS_SIZEBOX.0) == 0
    }

    pub unsafe extern "system" fn follow(window: HWND, message: u32, wide: WPARAM, long: LPARAM, _: usize, _: usize) -> LRESULT {
        match message {
            // Answered with nothing changed, the whole window is its inside. Left to the window library, a maximized
            // one is cut down to the screen without the taskbar.
            WM_NCCALCSIZE if wide.0 != 0 && full_and_maximized(unsafe { GetWindowLongPtrW(window, GWL_STYLE) } as u32) => return LRESULT(0),
            WM_NCDESTROY => unsafe { let _ = RemoveWindowSubclass(window, Some(follow), ID); },
            _ => {}
        }
        unsafe { DefSubclassProc(window, message, wide, long) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_that_no_longer_fills_its_screen_is_not_in_full_screen() {
        let screen = (0, 0, 2560, 1440);
        assert!(!left_its_screen(screen, screen));
        assert!(left_its_screen((444, 163, 1416, 909), screen), "restored");
        assert!(left_its_screen((0, 0, 1280, 1440), screen), "snapped to a side");
        assert!(left_its_screen((-1920, 0, 2560, 1440), screen), "dragged off");
    }

    #[cfg(windows)]
    #[test]
    fn only_a_maximized_window_without_its_frame_gets_the_whole_screen() {
        assert!(native::full_and_maximized(0x1500_0000), "full screen, from maximized");
        assert!(!native::full_and_maximized(0x1400_0000), "full screen, from its own size: already right");
        assert!(!native::full_and_maximized(0x15CF_0000), "maximized, which leaves the taskbar its place");
        assert!(!native::full_and_maximized(0x14CF_0000), "its own size");
    }
}

//! Windows: Voxpery's own bar ("Voxpery is sharing your screen", Stop sharing, Hide) while the user
//! shares a screen or window.
//!
//! WebView2 shows a bar of its own that names the page's address ("tauri.localhost is sharing your
//! screen") and has no setting to change or turn it off. That bar is an ordinary top-level window
//! of the WebView2 browser process, so it is hidden, but only once Voxpery's bar is on screen: if
//! either window is missing, the user still has a bar that can stop the share.
//!
//! The page of the main window opens and closes the bar (`useWindowsShareBar.ts`); the bar's page
//! (`share-bar.html`) measures itself, asks to be shown and reports the buttons. The bar is left
//! out of screen captures, so viewers do not see it, and never takes the keyboard from a game.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows_sys::Win32::Foundation::{HWND, LPARAM, RECT};
use windows_sys::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
};
use windows_sys::Win32::Graphics::Gdi::{CreateRoundRectRgn, SetWindowRgn};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowLongW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId,
    IsWindowVisible, SetWindowPos, ShowWindowAsync, GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE,
    SWP_SHOWWINDOW, SW_HIDE, WS_EX_TOPMOST,
};

/// Each share gets a new window (`share-bar-1`, `share-bar-2`, …), so a new bar never waits for
/// the previous one to finish closing. `capabilities/share-bar.json` names the same prefix.
const LABEL_PREFIX: &str = "share-bar-";
const STOP_REQUESTED_EVENT: &str = "voxpery://stop-screen-share";

/// Space between the bar and the taskbar, in unscaled pixels.
const BOTTOM_MARGIN: f64 = 16.0;
const CORNER_DIAMETER: f64 = 20.0;
/// The bar's outline on Windows 11, as 0x00BBGGRR (`#33436b`).
const BORDER_COLOR: u32 = 0x006b_4333;

/// WebView2 can show its bar a moment after the capture has started.
const BROWSER_BAR_WAIT: Duration = Duration::from_secs(10);
const BROWSER_BAR_POLL: Duration = Duration::from_millis(100);
/// The browser's bar is one line high, also at the largest display scales.
const BROWSER_BAR_MAX_HEIGHT: i32 = 240;

#[derive(Default)]
pub struct ShareBarState {
    /// Counts opened and closed bars; work for an older number stops.
    current: AtomicU64,
}

impl ShareBarState {
    fn next(&self) -> u64 {
        self.current.fetch_add(1, Ordering::AcqRel) + 1
    }

    fn is_current(&self, id: u64) -> bool {
        self.current.load(Ordering::Acquire) == id
    }
}

fn bar_id(label: &str) -> Option<u64> {
    label.strip_prefix(LABEL_PREFIX)?.parse().ok()
}

/// Closes every bar and stops waiting for the browser's.
pub fn close(app: &AppHandle) {
    app.state::<ShareBarState>().next();
    destroy_bars(app);
}

fn destroy_bars(app: &AppHandle) {
    for (label, window) in app.webview_windows() {
        if bar_id(&label).is_some() {
            let _ = window.destroy();
        }
    }
}

/// Opens the bar for a share that has just started. It stays hidden until its page is drawn.
/// Async because a window built in a synchronous command blocks the event loop on Windows.
#[tauri::command]
pub async fn desktop_show_share_bar(
    app: AppHandle,
    entire_screen: bool,
    audio: bool,
) -> Result<(), String> {
    destroy_bars(&app);
    let id = app.state::<ShareBarState>().next();
    let page = format!(
        "share-bar.html?source={}&audio={}",
        if entire_screen { "screen" } else { "window" },
        u8::from(audio)
    );
    // Created on the main display, where it is shown, so that it is drawn at that display's scale.
    let (x, y) = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| {
            let area = monitor.work_area();
            let scale = monitor.scale_factor();
            (
                f64::from(area.position.x) / scale,
                f64::from(area.position.y) / scale,
            )
        })
        .unwrap_or_default();
    let window = WebviewWindowBuilder::new(
        &app,
        format!("{LABEL_PREFIX}{id}"),
        WebviewUrl::App(page.into()),
    )
    // Must match the main window: WebView2 windows with one data folder share their settings.
    .additional_browser_args(crate::WEBVIEW2_ARGS)
    .use_https_scheme(true)
    .title("Voxpery")
    .visible(false)
    .focused(false)
    .focusable(false)
    .decorations(false)
    .shadow(false)
    .resizable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .content_protected(true)
    .position(x, y)
    .inner_size(560.0, 48.0)
    .build()
    .map_err(|error| error.to_string())?;
    // The bar goes away with the share or its Hide button, not with Alt+F4.
    window.on_window_event(|event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
        }
    });
    if !app.state::<ShareBarState>().is_current(id) {
        let _ = window.destroy();
    }
    Ok(())
}

/// The share ended, or the user pressed Hide.
#[tauri::command]
pub fn desktop_close_share_bar(app: AppHandle) {
    close(&app);
}

/// The bar's Stop button. The main page ends the share and then closes the bar.
#[tauri::command]
pub fn desktop_share_bar_stop(app: AppHandle) -> Result<(), String> {
    app.emit_to("main", STOP_REQUESTED_EVENT, ())
        .map_err(|error| error.to_string())
}

/// The bar's page is drawn and needs `width` × `height` physical pixels: shows the bar in the
/// middle above the taskbar, then hides the browser's.
#[tauri::command]
pub async fn desktop_share_bar_ready(
    window: WebviewWindow,
    width: u32,
    height: u32,
) -> Result<(), String> {
    let app = window.app_handle().clone();
    let id = bar_id(window.label()).ok_or("not a share bar")?;
    if !app.state::<ShareBarState>().is_current(id) {
        return Ok(());
    }
    let monitor = app
        .primary_monitor()
        .map_err(|error| error.to_string())?
        .ok_or("no display")?;
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let width = width.clamp(1, area.size.width) as i32;
    let height = height.clamp(1, area.size.height) as i32;
    let x = area.position.x + (area.size.width as i32 - width) / 2;
    let y = area.position.y + area.size.height as i32 - height - (BOTTOM_MARGIN * scale) as i32;
    let hwnd = window.hwnd().map_err(|error| error.to_string())?.0;
    round_corners(hwnd, width, height, scale);
    // `window.show()` would activate the bar, and a full-screen game would minimize itself.
    let shown = unsafe {
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            x,
            y,
            width,
            height,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        )
    };
    if shown == 0 {
        return Err("the share bar could not be shown".into());
    }
    let main = app.get_webview_window("main").ok_or("no main window")?;
    std::thread::Builder::new()
        .name("voxpery-share-bar".into())
        .spawn(move || hide_browser_bar(&main, id))
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Windows 11 rounds and outlines the window itself; Windows 10 refuses the attribute and gets a
/// rounded window shape instead.
fn round_corners(hwnd: HWND, width: i32, height: i32, scale: f64) {
    if set_window_attribute(
        hwnd,
        DWMWA_WINDOW_CORNER_PREFERENCE as u32,
        DWMWCP_ROUND as u32,
    ) {
        set_window_attribute(hwnd, DWMWA_BORDER_COLOR as u32, BORDER_COLOR);
        return;
    }
    let diameter = (CORNER_DIAMETER * scale) as i32;
    unsafe {
        // The window owns the region from here on.
        let region = CreateRoundRectRgn(0, 0, width + 1, height + 1, diameter, diameter);
        SetWindowRgn(hwnd, region, 1);
    }
}

fn set_window_attribute(hwnd: HWND, attribute: u32, value: u32) -> bool {
    let size = std::mem::size_of_val(&value) as u32;
    unsafe { DwmSetWindowAttribute(hwnd, attribute, (&raw const value).cast(), size) >= 0 }
}

fn hide_browser_bar(main: &WebviewWindow, id: u64) {
    let Some(process_id) = browser_process_id(main) else {
        return;
    };
    let Some(host) = main
        .url()
        .ok()
        .and_then(|url| url.host_str().map(str::to_owned))
    else {
        return;
    };
    let app = main.app_handle();
    let deadline = Instant::now() + BROWSER_BAR_WAIT;
    while app.state::<ShareBarState>().is_current(id) {
        if let Some(bar) = find_browser_bar(process_id, &host) {
            unsafe { ShowWindowAsync(bar, SW_HIDE) };
            return;
        }
        if Instant::now() >= deadline {
            return;
        }
        std::thread::sleep(BROWSER_BAR_POLL);
    }
}

/// The WebView2 process that draws the browser's own windows for this app only.
fn browser_process_id(main: &WebviewWindow) -> Option<u32> {
    let (sender, receiver) = mpsc::channel();
    main.with_webview(move |webview| {
        let Some(webview) = webview.downcast_ref::<tauri_runtime_wry::Webview>() else {
            return;
        };
        let mut process_id = 0;
        let read = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.BrowserProcessId(&mut process_id))
        };
        if read.is_ok() && process_id != 0 {
            let _ = sender.send(process_id);
        }
    })
    .ok()?;
    receiver.recv_timeout(Duration::from_secs(2)).ok()
}

struct Search<'a> {
    process_id: u32,
    host: &'a str,
    found: Option<HWND>,
}

fn find_browser_bar(process_id: u32, host: &str) -> Option<HWND> {
    let mut search = Search {
        process_id,
        host,
        found: None,
    };
    unsafe { EnumWindows(Some(visit_window), (&raw mut search) as LPARAM) };
    search.found
}

/// Called by Windows for each top-level window; returns 0 to stop.
unsafe extern "system" fn visit_window(hwnd: HWND, search: LPARAM) -> i32 {
    let search = unsafe { &mut *(search as *mut Search) };
    let mut process_id = 0;
    unsafe { GetWindowThreadProcessId(hwnd, &mut process_id) };
    if process_id != search.process_id || unsafe { IsWindowVisible(hwnd) } == 0 {
        return 1;
    }
    let on_top = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32 & WS_EX_TOPMOST != 0;
    let mut rect = RECT::default();
    let mut title = [0u16; 512];
    let title_length = unsafe {
        GetWindowRect(hwnd, &mut rect);
        GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32)
    };
    let title = String::from_utf16_lossy(&title[..title_length.max(0) as usize]);
    if is_browser_bar(&title, rect.bottom - rect.top, on_top, search.host) {
        search.found = Some(hwnd);
        return 0;
    }
    1
}

/// The browser's bar stays above other windows, is one line high, and its (hidden) title is its
/// text in the system's language, which names the page's host.
fn is_browser_bar(title: &str, height: i32, on_top: bool, host: &str) -> bool {
    on_top && (1..=BROWSER_BAR_MAX_HEIGHT).contains(&height) && title.contains(host)
}

#[cfg(test)]
mod tests {
    use super::{bar_id, is_browser_bar};

    #[test]
    fn finds_only_the_browsers_own_bar() {
        let host = "tauri.localhost";
        assert!(is_browser_bar(
            "tauri.localhost is sharing your screen.",
            48,
            true,
            host
        ));
        assert!(is_browser_bar(
            "tauri.localhost ekranınızı ve sesinizi paylaşıyor.",
            144,
            true,
            host
        ));
        // Developer tools and dialogs are not above other windows, and the page is taller.
        assert!(!is_browser_bar(
            "DevTools - tauri.localhost/",
            200,
            false,
            host
        ));
        assert!(!is_browser_bar(
            "Choose what to share with tauri.localhost",
            640,
            true,
            host
        ));
        // Voxpery's own bar.
        assert!(!is_browser_bar("Voxpery", 48, true, host));
        assert!(!is_browser_bar("", 48, true, host));
    }

    #[test]
    fn reads_the_number_of_a_bar() {
        assert_eq!(bar_id("share-bar-12"), Some(12));
        assert_eq!(bar_id("main"), None);
        assert_eq!(bar_id("share-bar-x"), None);
    }
}

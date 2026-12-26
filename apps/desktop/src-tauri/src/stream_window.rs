//! Windows and macOS: the window that shows a watched screen share outside Voxpery, on top of
//! other apps while its pin is on.
//!
//! A separate Tauri window with its own page would have to join the call a second time and
//! download the stream again. Instead the page of the main window opens an empty window with
//! `window.open` (`streamWindow.ts`); both share one web process, so the main page draws the
//! picture it already has in there. Without a page of its own the window needs no permissions.
//!
//! Closing it only hides it, and the next stream uses it again: destroying a window while the app
//! runs can crash or freeze it (tauri issue 16811).

use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{
    AppHandle, Emitter, EventLoopMessage, Manager, Runtime, Url, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
};

pub const LABEL: &str = "stream";
const CLOSED_EVENT: &str = "voxpery://stream-window-closed";

const MIN_WIDTH: f64 = 240.0;
const MIN_HEIGHT: f64 = 135.0;

/// The only page that the main window may open in a new window is an empty one, once.
fn may_open(url: &Url, exists: bool) -> bool {
    url.as_str() == "about:blank" && !exists
}

/// Answers `window.open` of the main page.
pub fn open<R: Runtime>(
    app: &AppHandle<R>,
    url: Url,
    features: NewWindowFeatures<EventLoopMessage, R>,
) -> NewWindowResponse<R> {
    if !may_open(&url, app.get_webview_window(LABEL).is_some()) {
        return NewWindowResponse::Deny;
    }
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .window_features(features)
        .on_navigation(|url| url.as_str() == "about:blank")
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .title("Voxpery")
        .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
        .always_on_top(true)
        .build();
    let window = match window {
        Ok(window) => window,
        Err(error) => {
            crate::app_log::write(&format!("stream window could not be opened: {error}"));
            return NewWindowResponse::Deny;
        }
    };
    let own = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = own.hide();
            let _ = own.app_handle().emit_to("main", CLOSED_EVENT, ());
        }
    });
    NewWindowResponse::Create { window }
}

/// The main window is gone. The app ends with its last window, so this one goes too.
pub fn destroy(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
}

/// Shows the window that `window.open` made, for the stream named in `title`.
#[tauri::command]
pub async fn desktop_show_stream_window(
    app: AppHandle,
    title: String,
    pinned: bool,
) -> Result<(), String> {
    let window = app.get_webview_window(LABEL).ok_or("no stream window")?;
    let show = || -> tauri::Result<()> {
        window.set_title(&title)?;
        window.set_always_on_top(pinned)?;
        window.unminimize()?;
        window.show()
    };
    show().map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn desktop_pin_stream_window(app: AppHandle, pinned: bool) -> Result<(), String> {
    let window = app.get_webview_window(LABEL).ok_or("no stream window")?;
    window
        .set_always_on_top(pinned)
        .map_err(|error| error.to_string())
}

/// The stream went back to Voxpery or ended; `focus_app` brings Voxpery to the front.
#[tauri::command]
pub async fn desktop_hide_stream_window(app: AppHandle, focus_app: bool) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.hide();
    }
    if focus_app {
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.unminimize();
            let _ = main.show();
            let _ = main.set_focus();
            #[cfg(target_os = "windows")]
            crate::webview_visibility::set_page_visible(&main, true);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::may_open;

    #[test]
    fn only_one_empty_window_can_be_opened() {
        let url = |value: &str| value.parse().unwrap();
        assert!(may_open(&url("about:blank"), false));
        assert!(!may_open(&url("about:blank"), true));
        assert!(!may_open(&url("https://example.com/"), false));
        assert!(!may_open(&url("https://tauri.localhost/"), false));
    }
}

//! Windows: tells WebView2 when the main window is minimized or hidden to the tray.
//!
//! WebView2 cannot see that its host window left the screen, so the page keeps running as
//! visible: animation frames keep firing and a watched screen share keeps downloading and
//! decoding at full resolution. Microsoft asks hosts to set the controller's `IsVisible` to
//! false while the window is minimized or hidden; hiding the webview does that (wry also hides
//! the webview's own child window, never the app window). The page then reports
//! `document.hidden`, stops drawing and drops remote video subscriptions, while voice, the
//! WebSocket, notifications and push-to-talk keep running. Showing the webview reverses it.
//!
//! macOS needs nothing: WebKit already treats a minimized window as hidden. Linux (CEF) is not
//! handled here because blocking window getters deadlock inside CEF window events.

use std::sync::atomic::{AtomicBool, Ordering};

/// Whether the page was last told it is hidden. The app has one main window.
static PAGE_HIDDEN: AtomicBool = AtomicBool::new(false);

/// Records the wanted visibility; returns it only when it differs from the last one applied.
fn transition(page_hidden: &AtomicBool, visible: bool) -> Option<bool> {
    let was_hidden = page_hidden.swap(!visible, Ordering::AcqRel);
    (was_hidden == visible).then_some(visible)
}

/// Shows or hides the page of the main window, doing nothing when it already is.
pub fn set_page_visible(window: &tauri::WebviewWindow, visible: bool) {
    let Some(visible) = transition(&PAGE_HIDDEN, visible) else {
        return;
    };
    let webview: &tauri::Webview = window.as_ref();
    let result = if visible {
        webview.show()
    } else {
        webview.hide()
    };
    if result.is_err() {
        // Let the next window event try again.
        PAGE_HIDDEN.store(visible, Ordering::Release);
    }
}

/// From a window event (resize, minimize, restore, focus): the page is visible only while the
/// window is shown and not minimized. The getters run on the main thread, where wry answers
/// them directly.
pub fn sync_with_window(window: &tauri::WebviewWindow) {
    let minimized = window.is_minimized().unwrap_or(false);
    let shown = window.is_visible().unwrap_or(true);
    set_page_visible(window, shown && !minimized);
}

#[cfg(test)]
mod tests {
    use super::transition;
    use std::sync::atomic::AtomicBool;

    #[test]
    fn only_a_change_of_visibility_reaches_the_webview() {
        let hidden = AtomicBool::new(false);
        assert_eq!(transition(&hidden, true), None);
        assert_eq!(transition(&hidden, false), Some(false));
        assert_eq!(transition(&hidden, false), None);
        assert_eq!(transition(&hidden, true), Some(true));
        assert_eq!(transition(&hidden, true), None);
    }
}

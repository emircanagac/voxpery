//! Quitting from the tray, closing the window when it does not go to the tray, and restarting
//! after a server change first let the page leave its voice channel. Otherwise nothing tells the
//! server or LiveKit that the user left, and others keep seeing them in the channel until the
//! server's reconnect grace period and LiveKit notice the dropped connection.
//!
//! The app asks the page with the `voxpery://quit-requested` event; the page leaves voice and
//! answers with `desktop_ready_to_quit`. Without an answer it quits after a short wait, so a page
//! that is stuck cannot keep the app open.
//!
//! A page that holds a downloaded update asks for more time with `desktop_install_update_on_quit`
//! and installs it before it answers (on Windows the installer ends the app itself).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub const QUIT_REQUESTED_EVENT: &str = "voxpery://quit-requested";
const PAGE_ANSWER_TIMEOUT: Duration = Duration::from_millis(1500);
const UPDATE_INSTALL_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExitAction {
    Quit,
    Restart,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PageAnswer {
    /// The page installs an update first; `Ready` follows.
    Installing,
    Ready,
}

#[derive(Default)]
pub struct ExitState {
    exiting: AtomicBool,
    /// The app is quitting for good, not restarting.
    quitting: AtomicBool,
    page_answer: Mutex<Option<mpsc::Sender<PageAnswer>>>,
}

impl ExitState {
    /// Set once the app has asked the page to leave and will quit or restart.
    pub fn is_exiting(&self) -> bool {
        self.exiting.load(Ordering::Acquire)
    }

    fn page_answered(&self) {
        let sender = self
            .page_answer
            .lock()
            .ok()
            .and_then(|mut slot| slot.take());
        if let Some(sender) = sender {
            let _ = sender.send(PageAnswer::Ready);
        }
    }

    /// Whether the app waits for the page to install an update: only while it is quitting and has
    /// not given up on the page yet.
    fn page_installs(&self) -> bool {
        self.quitting.load(Ordering::Acquire)
            && self.page_answer.lock().is_ok_and(|slot| {
                slot.as_ref()
                    .is_some_and(|sender| sender.send(PageAnswer::Installing).is_ok())
            })
    }
}

fn wait_for_page(answers: &mpsc::Receiver<PageAnswer>) {
    if answers.recv_timeout(PAGE_ANSWER_TIMEOUT) == Ok(PageAnswer::Installing) {
        let _ = answers.recv_timeout(UPDATE_INSTALL_TIMEOUT);
    }
}

fn finish<R: Runtime>(app: &AppHandle<R>, action: ExitAction) {
    match action {
        ExitAction::Quit => app.exit(0),
        ExitAction::Restart => app.restart(),
    }
}

/// Lets the page leave voice, then quits or restarts. A second request while the page is
/// answering (a second Quit click) finishes at once.
pub fn leave_voice_then<R: Runtime>(app: &AppHandle<R>, action: ExitAction) {
    let Some(state) = app.try_state::<ExitState>() else {
        finish(app, action);
        return;
    };
    if state.exiting.swap(true, Ordering::AcqRel) {
        finish(app, action);
        return;
    }
    state
        .quitting
        .store(action == ExitAction::Quit, Ordering::Release);
    let (sender, answers) = mpsc::channel();
    if let Ok(mut slot) = state.page_answer.lock() {
        *slot = Some(sender);
    }
    if app.emit_to("main", QUIT_REQUESTED_EVENT, ()).is_err() {
        finish(app, action);
        return;
    }
    let worker = app.clone();
    let spawned = std::thread::Builder::new()
        .name("voxpery-exit".into())
        .spawn(move || {
            wait_for_page(&answers);
            finish(&worker, action);
        });
    if spawned.is_err() {
        finish(app, action);
    }
}

/// The page has left voice (or was not in voice) and the app may quit now. Does nothing unless
/// the app asked first.
#[tauri::command]
pub fn desktop_ready_to_quit(state: tauri::State<'_, ExitState>) {
    state.page_answered();
}

/// Whether this system lets the app replace itself on the way out. On Linux installing can ask for
/// the administrator password, which must not appear after the user has quit.
#[cfg(target_os = "linux")]
fn can_install_on_quit() -> bool {
    false
}

/// Not while Windows signs out or shuts down: it would stop the installer halfway.
#[cfg(target_os = "windows")]
fn can_install_on_quit() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SHUTTINGDOWN};
    unsafe { GetSystemMetrics(SM_SHUTTINGDOWN) == 0 }
}

/// Only where this user may replace the app; otherwise macOS would ask for the administrator
/// password after the user has quit.
#[cfg(target_os = "macos")]
fn can_install_on_quit() -> bool {
    let writable = |path: &std::path::Path| {
        std::process::Command::new("/bin/test")
            .arg("-w")
            .arg(path)
            .status()
            .is_ok_and(|status| status.success())
    };
    // Voxpery.app/Contents/MacOS/voxpery
    std::env::current_exe().is_ok_and(|exe| {
        exe.ancestors()
            .nth(3)
            .is_some_and(|bundle| writable(bundle) && bundle.parent().is_some_and(writable))
    })
}

/// Asked by the page while the app quits, when it holds a downloaded update: true means it may
/// install it now, and the app waits for that. The window goes away at once.
#[tauri::command]
pub fn desktop_install_update_on_quit(app: AppHandle, state: tauri::State<'_, ExitState>) -> bool {
    if !can_install_on_quit() || !state.page_installs() {
        return false;
    }
    #[cfg(target_os = "windows")]
    crate::save_window_state(&app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_asked_for_answer_releases_the_wait() {
        let state = ExitState::default();
        // An answer nobody waits for changes nothing.
        state.page_answered();
        assert!(!state.is_exiting());

        let (sender, answers) = mpsc::channel();
        *state.page_answer.lock().unwrap() = Some(sender);
        state.page_answered();
        assert_eq!(
            answers.recv_timeout(Duration::from_millis(10)),
            Ok(PageAnswer::Ready)
        );
        // The answer is used once.
        state.page_answered();
        assert!(answers.recv_timeout(Duration::from_millis(10)).is_err());
    }

    #[test]
    fn an_update_is_installed_only_while_the_app_quits_and_still_waits() {
        let state = ExitState::default();
        assert!(!state.page_installs());

        // A restart (after a server change) starts the app again itself.
        let (sender, answers) = mpsc::channel();
        *state.page_answer.lock().unwrap() = Some(sender);
        assert!(!state.page_installs());

        state.quitting.store(true, Ordering::Release);
        assert!(state.page_installs());
        state.page_answered();
        let started = std::time::Instant::now();
        wait_for_page(&answers);
        assert!(started.elapsed() < PAGE_ANSWER_TIMEOUT);
        assert!(!state.page_installs());

        // The app has stopped waiting for the page.
        let (sender, answers) = mpsc::channel();
        *state.page_answer.lock().unwrap() = Some(sender);
        drop(answers);
        assert!(!state.page_installs());
    }
}

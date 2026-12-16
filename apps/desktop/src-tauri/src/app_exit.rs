//! Quitting from the tray, closing the window when it does not go to the tray, and restarting
//! after a server change first let the page leave its voice channel. Otherwise nothing tells the
//! server or LiveKit that the user left, and others keep seeing them in the channel until the
//! server's reconnect grace period and LiveKit notice the dropped connection.
//!
//! The app asks the page with the `voxpery://quit-requested` event; the page leaves voice and
//! answers with `desktop_ready_to_quit`. Without an answer it quits after a short wait, so a page
//! that is stuck cannot keep the app open.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub const QUIT_REQUESTED_EVENT: &str = "voxpery://quit-requested";
const PAGE_ANSWER_TIMEOUT: Duration = Duration::from_millis(1500);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExitAction {
    Quit,
    Restart,
}

#[derive(Default)]
pub struct ExitState {
    exiting: AtomicBool,
    page_ready: Mutex<Option<mpsc::Sender<()>>>,
}

impl ExitState {
    /// Set once the app has asked the page to leave and will quit or restart.
    pub fn is_exiting(&self) -> bool {
        self.exiting.load(Ordering::Acquire)
    }

    fn page_answered(&self) {
        let sender = self.page_ready.lock().ok().and_then(|mut slot| slot.take());
        if let Some(sender) = sender {
            let _ = sender.send(());
        }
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
    let (sender, page_ready) = mpsc::channel();
    if let Ok(mut slot) = state.page_ready.lock() {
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
            let _ = page_ready.recv_timeout(PAGE_ANSWER_TIMEOUT);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_asked_for_answer_releases_the_wait() {
        let state = ExitState::default();
        // An answer nobody waits for changes nothing.
        state.page_answered();
        assert!(!state.is_exiting());

        let (sender, page_ready) = mpsc::channel();
        *state.page_ready.lock().unwrap() = Some(sender);
        state.page_answered();
        assert_eq!(page_ready.recv_timeout(Duration::from_millis(10)), Ok(()));
        // The answer is used once.
        state.page_answered();
        assert!(page_ready.recv_timeout(Duration::from_millis(10)).is_err());
    }
}

//! Push-to-talk and the mute and deafen shortcuts in other applications.
//!
//! A registered hotkey (`RegisterHotKey`, `XGrabKey`, `RegisterEventHotKey`) takes its key away
//! from every other application, so a push-to-talk letter could no longer be typed anywhere.
//! Instead, this module only watches input: a low-level hook on Windows, XInput2 raw events on
//! Linux and a listen-only event tap on macOS. Every key is passed on unchanged; the listener
//! compares each key with the assigned bindings and keeps nothing else: no key is stored,
//! logged or sent anywhere. Only a press or release of an assigned binding reaches the page, as
//! the `voxpery://push-to-talk`, `voxpery://mute-shortcut` and `voxpery://deafen-shortcut` events.
//!
//! The page turns the listener on only while the user is in a voice channel and turns it off
//! when they leave. Bindings are validated here against the keys the settings can assign.

use std::sync::{mpsc, Mutex};
use tauri::Emitter;

mod bindings;
#[cfg_attr(target_os = "windows", path = "input_hook/windows.rs")]
#[cfg_attr(target_os = "linux", path = "input_hook/linux.rs")]
#[cfg_attr(target_os = "macos", path = "input_hook/macos.rs")]
mod platform;

use bindings::{InputEvent, ListenerStatus};

pub const PUSH_TO_TALK_EVENT: &str = "voxpery://push-to-talk";
pub const MUTE_SHORTCUT_EVENT: &str = "voxpery://mute-shortcut";
pub const DEAFEN_SHORTCUT_EVENT: &str = "voxpery://deafen-shortcut";

#[derive(Default)]
pub struct InputHookState {
    listener: Mutex<Option<platform::Listener>>,
}

fn start_event_forwarding(app: &tauri::AppHandle) {
    if bindings::has_event_sender() {
        return;
    }
    let (sender, receiver) = mpsc::channel::<InputEvent>();
    if !bindings::set_event_sender(sender) {
        return;
    }
    let app = app.clone();
    let _ = std::thread::Builder::new()
        .name("voxpery-input-events".into())
        .spawn(move || {
            for event in receiver {
                let _ = match event {
                    InputEvent::PushToTalk { pressed } => app.emit_to(
                        "main",
                        PUSH_TO_TALK_EVENT,
                        if pressed { "Pressed" } else { "Released" },
                    ),
                    InputEvent::MuteShortcut => app.emit_to("main", MUTE_SHORTCUT_EVENT, "Pressed"),
                    InputEvent::DeafenShortcut => {
                        app.emit_to("main", DEAFEN_SHORTCUT_EVENT, "Pressed")
                    }
                };
            }
        });
}

/// Sets the push-to-talk key and the mute and deafen shortcuts to listen for, or stops listening
/// when all are absent. Each value must be one the settings can assign.
#[tauri::command]
pub async fn desktop_set_input_bindings(
    app: tauri::AppHandle,
    state: tauri::State<'_, InputHookState>,
    push_to_talk: Option<String>,
    mute_shortcut: Option<String>,
    deafen_shortcut: Option<String>,
) -> Result<ListenerStatus, String> {
    let wanted = bindings::parse_bindings(
        push_to_talk.as_deref(),
        mute_shortcut.as_deref(),
        deafen_shortcut.as_deref(),
    )?;
    let mut listener = state
        .listener
        .lock()
        .map_err(|_| "input listener unavailable".to_string())?;
    bindings::set_matcher(None);
    if let Some(previous) = listener.take() {
        previous.stop();
    }
    if wanted == bindings::Bindings::default() {
        return Ok(ListenerStatus::default());
    }
    start_event_forwarding(&app);
    match platform::start(&wanted) {
        Ok((started, native, status)) => {
            bindings::set_matcher(Some(native));
            *listener = Some(started);
            Ok(status)
        }
        // The page still handles the bindings while Voxpery is focused.
        Err(status) => Ok(status),
    }
}

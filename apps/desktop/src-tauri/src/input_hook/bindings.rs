//! Bindings the listener watches for and the matching of raw input against them. Nothing here
//! depends on Tauri or on a platform, so the rules are unit-tested on every system.

use serde::Serialize;
use std::sync::mpsc;
use std::sync::{Mutex, OnceLock};

/// A key the settings can assign. Names follow the page's shortcut names.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Key {
    /// `A`..=`Z`
    Letter(u8),
    /// `0`..=`9` on the main keyboard
    Digit(u8),
    /// F1..=F24
    Function(u8),
    Named(NamedKey),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NamedKey {
    Space,
    ArrowDown,
    ArrowLeft,
    ArrowRight,
    ArrowUp,
    Backspace,
    Delete,
    End,
    Enter,
    Home,
    Insert,
    PageDown,
    PageUp,
    Tab,
    Backquote,
    Backslash,
    BracketLeft,
    BracketRight,
    Comma,
    Equal,
    Minus,
    Period,
    Quote,
    Semicolon,
    Slash,
}

const NAMED_KEYS: &[(&str, NamedKey)] = &[
    ("Space", NamedKey::Space),
    ("ArrowDown", NamedKey::ArrowDown),
    ("ArrowLeft", NamedKey::ArrowLeft),
    ("ArrowRight", NamedKey::ArrowRight),
    ("ArrowUp", NamedKey::ArrowUp),
    ("Backspace", NamedKey::Backspace),
    ("Delete", NamedKey::Delete),
    ("End", NamedKey::End),
    ("Enter", NamedKey::Enter),
    ("Home", NamedKey::Home),
    ("Insert", NamedKey::Insert),
    ("PageDown", NamedKey::PageDown),
    ("PageUp", NamedKey::PageUp),
    ("Tab", NamedKey::Tab),
    ("Backquote", NamedKey::Backquote),
    ("Backslash", NamedKey::Backslash),
    ("BracketLeft", NamedKey::BracketLeft),
    ("BracketRight", NamedKey::BracketRight),
    ("Comma", NamedKey::Comma),
    ("Equal", NamedKey::Equal),
    ("Minus", NamedKey::Minus),
    ("Period", NamedKey::Period),
    ("Quote", NamedKey::Quote),
    ("Semicolon", NamedKey::Semicolon),
    ("Slash", NamedKey::Slash),
];

/// The side buttons of a mouse.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MouseButton {
    /// "Mouse4", usually Back
    Back,
    /// "Mouse5", usually Forward
    Forward,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PushToTalk {
    Key(Key),
    Mouse(MouseButton),
}

/// Modifiers of the microphone shortcut. `ctrl` is the page's `CommandOrControl`: Control on
/// Windows and Linux, Command or Control on macOS.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Modifiers {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MuteShortcut {
    pub modifiers: Modifiers,
    pub key: Key,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Bindings {
    pub push_to_talk: Option<PushToTalk>,
    pub mute: Option<MuteShortcut>,
}

const MAX_BINDING_LEN: usize = 64;

fn parse_key(name: &str) -> Option<Key> {
    let bytes = name.as_bytes();
    if bytes.len() == 1 {
        let byte = bytes[0];
        if byte.is_ascii_uppercase() {
            return Some(Key::Letter(byte));
        }
        if byte.is_ascii_digit() {
            return Some(Key::Digit(byte));
        }
        return None;
    }
    if let Some(number) = name.strip_prefix('F') {
        let valid = !number.starts_with('0') && number.bytes().all(|b| b.is_ascii_digit());
        return match number.parse::<u8>() {
            Ok(n @ 1..=24) if valid => Some(Key::Function(n)),
            _ => None,
        };
    }
    NAMED_KEYS
        .iter()
        .find(|(candidate, _)| *candidate == name)
        .map(|(_, key)| Key::Named(*key))
}

pub fn parse_push_to_talk(value: &str) -> Result<PushToTalk, String> {
    if value.len() > MAX_BINDING_LEN {
        return Err("invalid push-to-talk key".into());
    }
    match value {
        "Mouse4" => Ok(PushToTalk::Mouse(MouseButton::Back)),
        "Mouse5" => Ok(PushToTalk::Mouse(MouseButton::Forward)),
        _ => parse_key(value)
            .map(PushToTalk::Key)
            .ok_or_else(|| "invalid push-to-talk key".into()),
    }
}

/// The keys the microphone shortcut may use; without a modifier only letters, digits and
/// function keys, so a plain Space or arrow cannot toggle the microphone.
fn mute_key_allowed(key: Key, has_modifier: bool) -> bool {
    match key {
        Key::Letter(_) | Key::Digit(_) | Key::Function(_) => true,
        Key::Named(named) => {
            has_modifier
                && !matches!(
                    named,
                    NamedKey::Backspace
                        | NamedKey::Delete
                        | NamedKey::End
                        | NamedKey::Enter
                        | NamedKey::Home
                        | NamedKey::Insert
                        | NamedKey::PageDown
                        | NamedKey::PageUp
                        | NamedKey::Tab
                )
        }
    }
}

pub fn parse_mute_shortcut(value: &str) -> Result<MuteShortcut, String> {
    let invalid = || "invalid microphone shortcut".to_string();
    if value.len() > MAX_BINDING_LEN {
        return Err(invalid());
    }
    let mut parts: Vec<&str> = value.split('+').collect();
    let key = parts.pop().and_then(parse_key).ok_or_else(invalid)?;
    let mut modifiers = Modifiers::default();
    for part in parts {
        let flag = match part {
            "CommandOrControl" => &mut modifiers.ctrl,
            "Alt" => &mut modifiers.alt,
            "Shift" => &mut modifiers.shift,
            _ => return Err(invalid()),
        };
        if *flag {
            return Err(invalid());
        }
        *flag = true;
    }
    let has_modifier = modifiers.ctrl || modifiers.alt || modifiers.shift;
    if !mute_key_allowed(key, has_modifier) {
        return Err(invalid());
    }
    Ok(MuteShortcut { modifiers, key })
}

pub fn parse_bindings(
    push_to_talk: Option<&str>,
    mute_shortcut: Option<&str>,
) -> Result<Bindings, String> {
    Ok(Bindings {
        push_to_talk: push_to_talk.map(parse_push_to_talk).transpose()?,
        mute: mute_shortcut.map(parse_mute_shortcut).transpose()?,
    })
}

/// Bindings as the platform reports input: key codes of the platform.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct NativeBindings {
    pub push_to_talk_key: Option<u32>,
    pub push_to_talk_mouse: Option<MouseButton>,
    pub mute: Option<(u32, Modifiers)>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InputEvent {
    PushToTalk { pressed: bool },
    MuteShortcut,
}

/// Turns raw presses and releases into binding events, once per press: held keys repeat
/// presses, which are ignored until the release.
#[derive(Debug, Default)]
pub struct Matcher {
    bindings: NativeBindings,
    push_to_talk_down: bool,
    mute_down: bool,
}

impl Matcher {
    pub fn new(bindings: NativeBindings) -> Self {
        Self {
            bindings,
            ..Self::default()
        }
    }

    pub fn is_mute_key(&self, code: u32) -> bool {
        matches!(self.bindings.mute, Some((mute_code, _)) if mute_code == code)
    }

    /// Held keys repeat their press; only the first one counts. A release always counts, so a
    /// key held while the listener restarted cannot leave push-to-talk open.
    fn push_to_talk(&mut self, pressed: bool) -> Option<InputEvent> {
        if pressed && self.push_to_talk_down {
            return None;
        }
        self.push_to_talk_down = pressed;
        Some(InputEvent::PushToTalk { pressed })
    }

    pub fn key(
        &mut self,
        code: u32,
        pressed: bool,
        modifiers: Modifiers,
    ) -> [Option<InputEvent>; 2] {
        let mut events = [None, None];
        if self.bindings.push_to_talk_key == Some(code) {
            events[0] = self.push_to_talk(pressed);
        }
        if let Some((mute_code, mute_modifiers)) = self.bindings.mute {
            if mute_code == code {
                if !pressed {
                    self.mute_down = false;
                } else if !self.mute_down && modifiers == mute_modifiers {
                    self.mute_down = true;
                    events[1] = Some(InputEvent::MuteShortcut);
                }
            }
        }
        events
    }

    pub fn mouse(&mut self, button: MouseButton, pressed: bool) -> Option<InputEvent> {
        if self.bindings.push_to_talk_mouse != Some(button) {
            return None;
        }
        self.push_to_talk(pressed)
    }
}

static MATCHER: Mutex<Option<Matcher>> = Mutex::new(None);
static EVENTS: OnceLock<Mutex<mpsc::Sender<InputEvent>>> = OnceLock::new();

/// Where binding events go; set once, the first time a listener starts.
pub fn set_event_sender(sender: mpsc::Sender<InputEvent>) -> bool {
    EVENTS.set(Mutex::new(sender)).is_ok()
}

pub fn has_event_sender() -> bool {
    EVENTS.get().is_some()
}

/// The bindings the platform listener reports against; `None` ignores all input.
pub fn set_matcher(bindings: Option<NativeBindings>) {
    if let Ok(mut matcher) = MATCHER.lock() {
        *matcher = bindings.map(Matcher::new);
    }
}

fn send(event: InputEvent) {
    if let Some(sender) = EVENTS.get() {
        if let Ok(sender) = sender.lock() {
            let _ = sender.send(event);
        }
    }
}

/// Called by the platform listener for every key; must return quickly. `modifiers` is read only
/// for the key of the microphone shortcut.
pub fn on_key(code: u32, pressed: bool, modifiers: impl FnOnce() -> Modifiers) {
    let events = match MATCHER.lock() {
        Ok(mut guard) => match guard.as_mut() {
            Some(matcher) => {
                let held = if matcher.is_mute_key(code) {
                    modifiers()
                } else {
                    Modifiers::default()
                };
                matcher.key(code, pressed, held)
            }
            None => return,
        },
        Err(_) => return,
    };
    for event in events.into_iter().flatten() {
        send(event);
    }
}

/// Called by the platform listener for every side-button press or release.
pub fn on_mouse(button: MouseButton, pressed: bool) {
    let event = match MATCHER.lock() {
        Ok(mut guard) => guard.as_mut().and_then(|m| m.mouse(button, pressed)),
        Err(_) => return,
    };
    if let Some(event) = event {
        send(event);
    }
}

/// Whether the listener sees keys in other applications. When it does not (Wayland, a missing
/// macOS permission), the bindings work only while Voxpery is focused, through the page.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListenerStatus {
    pub system_wide: bool,
    pub needs_permission: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    const NO_MODIFIERS: Modifiers = Modifiers {
        ctrl: false,
        alt: false,
        shift: false,
    };

    #[test]
    fn push_to_talk_accepts_only_assignable_keys_and_side_buttons() {
        assert_eq!(
            parse_push_to_talk("U"),
            Ok(PushToTalk::Key(Key::Letter(b'U')))
        );
        assert_eq!(
            parse_push_to_talk("7"),
            Ok(PushToTalk::Key(Key::Digit(b'7')))
        );
        assert_eq!(
            parse_push_to_talk("F24"),
            Ok(PushToTalk::Key(Key::Function(24)))
        );
        assert_eq!(
            parse_push_to_talk("Backquote"),
            Ok(PushToTalk::Key(Key::Named(NamedKey::Backquote)))
        );
        assert_eq!(
            parse_push_to_talk("Mouse4"),
            Ok(PushToTalk::Mouse(MouseButton::Back))
        );
        assert_eq!(
            parse_push_to_talk("Mouse5"),
            Ok(PushToTalk::Mouse(MouseButton::Forward))
        );
        for invalid in [
            "",
            "u",
            "F0",
            "F25",
            "F01",
            "Escape",
            "Control",
            "Mouse1",
            "Mouse3",
            "Ş",
            "AB",
            "CommandOrControl+U",
        ] {
            assert!(parse_push_to_talk(invalid).is_err(), "{invalid}");
        }
        assert!(parse_push_to_talk(&"A".repeat(65)).is_err());
    }

    #[test]
    fn mute_shortcut_follows_the_settings_rules() {
        assert_eq!(
            parse_mute_shortcut("CommandOrControl+Shift+M"),
            Ok(MuteShortcut {
                modifiers: Modifiers {
                    ctrl: true,
                    alt: false,
                    shift: true
                },
                key: Key::Letter(b'M'),
            })
        );
        assert!(parse_mute_shortcut("F9").is_ok());
        assert!(parse_mute_shortcut("Alt+Space").is_ok());
        for invalid in [
            "",
            "Space",
            "ArrowUp",
            "Shift+Enter",
            "Alt+Alt+M",
            "Super+M",
            "CommandOrControl+",
            "Mouse4",
            "M+Shift",
        ] {
            assert!(parse_mute_shortcut(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn push_to_talk_reports_one_press_and_one_release_for_a_held_key() {
        let mut matcher = Matcher::new(NativeBindings {
            push_to_talk_key: Some(85),
            ..NativeBindings::default()
        });
        let pressed = Some(InputEvent::PushToTalk { pressed: true });
        let released = Some(InputEvent::PushToTalk { pressed: false });
        assert_eq!(matcher.key(85, true, NO_MODIFIERS), [pressed, None]);
        // Auto-repeat while held, other keys and held modifiers change nothing.
        assert_eq!(matcher.key(85, true, NO_MODIFIERS), [None, None]);
        assert_eq!(matcher.key(65, true, NO_MODIFIERS), [None, None]);
        assert_eq!(matcher.key(85, false, NO_MODIFIERS), [released, None]);
        let shift = Modifiers {
            shift: true,
            ..NO_MODIFIERS
        };
        assert_eq!(matcher.key(85, true, shift), [pressed, None]);
    }

    #[test]
    fn a_release_without_a_seen_press_still_closes_push_to_talk() {
        let mut matcher = Matcher::new(NativeBindings {
            push_to_talk_key: Some(85),
            ..NativeBindings::default()
        });
        assert_eq!(
            matcher.key(85, false, NO_MODIFIERS),
            [Some(InputEvent::PushToTalk { pressed: false }), None]
        );
    }

    #[test]
    fn mute_shortcut_toggles_once_per_press_with_its_exact_modifiers() {
        let ctrl_shift = Modifiers {
            ctrl: true,
            alt: false,
            shift: true,
        };
        let mut matcher = Matcher::new(NativeBindings {
            mute: Some((77, ctrl_shift)),
            ..NativeBindings::default()
        });
        let toggled = Some(InputEvent::MuteShortcut);
        assert_eq!(matcher.key(77, true, NO_MODIFIERS), [None, None]);
        assert_eq!(matcher.key(77, false, NO_MODIFIERS), [None, None]);
        assert_eq!(matcher.key(77, true, ctrl_shift), [None, toggled]);
        assert_eq!(matcher.key(77, true, ctrl_shift), [None, None]);
        assert_eq!(matcher.key(77, false, ctrl_shift), [None, None]);
        assert_eq!(matcher.key(77, true, ctrl_shift), [None, toggled]);
    }

    #[test]
    fn a_side_button_can_hold_push_to_talk() {
        let mut matcher = Matcher::new(NativeBindings {
            push_to_talk_mouse: Some(MouseButton::Back),
            ..NativeBindings::default()
        });
        assert_eq!(matcher.mouse(MouseButton::Forward, true), None);
        assert_eq!(
            matcher.mouse(MouseButton::Back, true),
            Some(InputEvent::PushToTalk { pressed: true })
        );
        assert_eq!(matcher.mouse(MouseButton::Back, true), None);
        assert_eq!(
            matcher.mouse(MouseButton::Back, false),
            Some(InputEvent::PushToTalk { pressed: false })
        );
    }
}

//! Windows: low-level keyboard and mouse hooks on a thread of their own. Each hook procedure
//! ends in `CallNextHookEx`, which passes the input on unchanged: a key is never swallowed.
//! The mouse hook is installed only when a side button holds push-to-talk.
//!
//! Windows does not call the keyboard hook while a window of a process that registered raw
//! keyboard input is focused; main.rs keeps the window library from registering it.

use super::bindings::{
    on_key, on_mouse, Bindings, Key, ListenerStatus, Modifiers, MouseButton, NamedKey,
    NativeBindings, PushToTalk, ToggleShortcut,
};
use std::ptr;
use std::sync::mpsc;
use std::thread::JoinHandle;
use windows_sys::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Threading::GetCurrentThreadId;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VIRTUAL_KEY, VK_CONTROL, VK_MENU, VK_SHIFT,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, GetMessageW, PeekMessageW, PostThreadMessageW, SetWindowsHookExW,
    UnhookWindowsHookEx, HC_ACTION, HHOOK, KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT, PM_NOREMOVE,
    WH_KEYBOARD_LL, WH_MOUSE_LL, WINDOWS_HOOK_ID, WM_KEYDOWN, WM_KEYUP, WM_QUIT, WM_SYSKEYDOWN,
    WM_SYSKEYUP, WM_USER, WM_XBUTTONDOWN, WM_XBUTTONUP, XBUTTON1, XBUTTON2,
};

type HookProc = unsafe extern "system" fn(i32, WPARAM, LPARAM) -> LRESULT;

pub struct Listener {
    thread_id: u32,
    thread: Option<JoinHandle<()>>,
}

impl Listener {
    pub fn stop(mut self) {
        // SAFETY: posts a message to the hook thread's queue; no memory is shared.
        unsafe { PostThreadMessageW(self.thread_id, WM_QUIT, 0, 0) };
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// The virtual-key code Windows reports for a key: the key that types the character on the
/// active layout, as the page records it.
fn virtual_key(key: Key) -> u32 {
    match key {
        Key::Letter(ascii) | Key::Digit(ascii) => u32::from(ascii),
        Key::Function(number) => 0x70 + u32::from(number) - 1,
        Key::Named(named) => match named {
            NamedKey::Backspace => 0x08,
            NamedKey::Tab => 0x09,
            NamedKey::Enter => 0x0D,
            NamedKey::Space => 0x20,
            NamedKey::PageUp => 0x21,
            NamedKey::PageDown => 0x22,
            NamedKey::End => 0x23,
            NamedKey::Home => 0x24,
            NamedKey::ArrowLeft => 0x25,
            NamedKey::ArrowUp => 0x26,
            NamedKey::ArrowRight => 0x27,
            NamedKey::ArrowDown => 0x28,
            NamedKey::Insert => 0x2D,
            NamedKey::Delete => 0x2E,
            NamedKey::Semicolon => 0xBA,
            NamedKey::Equal => 0xBB,
            NamedKey::Comma => 0xBC,
            NamedKey::Minus => 0xBD,
            NamedKey::Period => 0xBE,
            NamedKey::Slash => 0xBF,
            NamedKey::Backquote => 0xC0,
            NamedKey::BracketLeft => 0xDB,
            NamedKey::Backslash => 0xDC,
            NamedKey::BracketRight => 0xDD,
            NamedKey::Quote => 0xDE,
        },
    }
}

fn native_bindings(bindings: &Bindings) -> NativeBindings {
    let (push_to_talk_key, push_to_talk_mouse) = match bindings.push_to_talk {
        Some(PushToTalk::Key(key)) => (Some(virtual_key(key)), None),
        Some(PushToTalk::Mouse(button)) => (None, Some(button)),
        None => (None, None),
    };
    let toggle = |shortcut: ToggleShortcut| (virtual_key(shortcut.key), shortcut.modifiers);
    NativeBindings {
        push_to_talk_key,
        push_to_talk_mouse,
        mute: bindings.mute.map(toggle),
        deafen: bindings.deafen.map(toggle),
    }
}

fn is_down(key: VIRTUAL_KEY) -> bool {
    // SAFETY: reads the asynchronous key state; the high bit is set while the key is down.
    unsafe { GetAsyncKeyState(i32::from(key)) < 0 }
}

fn held_modifiers() -> Modifiers {
    Modifiers {
        ctrl: is_down(VK_CONTROL),
        alt: is_down(VK_MENU),
        shift: is_down(VK_SHIFT),
    }
}

unsafe extern "system" fn keyboard_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let pressed = match wparam as u32 {
            WM_KEYDOWN | WM_SYSKEYDOWN => Some(true),
            WM_KEYUP | WM_SYSKEYUP => Some(false),
            _ => None,
        };
        if let Some(pressed) = pressed {
            // SAFETY: for HC_ACTION, lparam points to the KBDLLHOOKSTRUCT of this key.
            let info = unsafe { &*(lparam as *const KBDLLHOOKSTRUCT) };
            on_key(info.vkCode, pressed, held_modifiers);
        }
    }
    // SAFETY: passes the key on to the next hook and to the application, unchanged.
    unsafe { CallNextHookEx(ptr::null_mut(), code, wparam, lparam) }
}

unsafe extern "system" fn mouse_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let pressed = match wparam as u32 {
            WM_XBUTTONDOWN => Some(true),
            WM_XBUTTONUP => Some(false),
            _ => None,
        };
        if let Some(pressed) = pressed {
            // SAFETY: for HC_ACTION, lparam points to the MSLLHOOKSTRUCT of this input.
            let info = unsafe { &*(lparam as *const MSLLHOOKSTRUCT) };
            match (info.mouseData >> 16) as u16 {
                XBUTTON1 => on_mouse(MouseButton::Back, pressed),
                XBUTTON2 => on_mouse(MouseButton::Forward, pressed),
                _ => {}
            }
        }
    }
    // SAFETY: passes the input on to the next hook and to the application, unchanged.
    unsafe { CallNextHookEx(ptr::null_mut(), code, wparam, lparam) }
}

fn install(kind: WINDOWS_HOOK_ID, procedure: HookProc) -> Option<HHOOK> {
    // SAFETY: a low-level hook runs in this process, on the thread that installs it.
    let hook =
        unsafe { SetWindowsHookExW(kind, Some(procedure), GetModuleHandleW(ptr::null()), 0) };
    (!hook.is_null()).then_some(hook)
}

fn run_hooks(keyboard: bool, mouse: bool, ready: mpsc::Sender<Option<u32>>) {
    // SAFETY: MSG is plain data; zeroed is a valid value.
    let mut message: MSG = unsafe { std::mem::zeroed() };
    // Creates this thread's message queue before its id is shared, so `stop` can post to it.
    // SAFETY: `message` is a valid MSG for the call to write.
    unsafe { PeekMessageW(&mut message, ptr::null_mut(), WM_USER, WM_USER, PM_NOREMOVE) };
    let keyboard_hook = keyboard
        .then(|| install(WH_KEYBOARD_LL, keyboard_hook))
        .flatten();
    let mouse_hook = mouse.then(|| install(WH_MOUSE_LL, mouse_hook)).flatten();
    if keyboard_hook.is_some() == keyboard && mouse_hook.is_some() == mouse {
        // SAFETY: returns the id of the calling thread.
        let _ = ready.send(Some(unsafe { GetCurrentThreadId() }));
        // The hooks are called from inside GetMessageW; WM_QUIT from `stop` ends the loop.
        // SAFETY: `message` is a valid MSG for the call to write.
        while unsafe { GetMessageW(&mut message, ptr::null_mut(), 0, 0) } > 0 {}
    } else {
        let _ = ready.send(None);
    }
    for hook in [keyboard_hook, mouse_hook].into_iter().flatten() {
        // SAFETY: the hook was installed by this thread and is removed once.
        unsafe { UnhookWindowsHookEx(hook) };
    }
}

pub fn start(
    bindings: &Bindings,
) -> Result<(Listener, NativeBindings, ListenerStatus), ListenerStatus> {
    let native = native_bindings(bindings);
    let keyboard = native.watches_keys();
    let mouse = native.push_to_talk_mouse.is_some();
    let (ready_sender, ready) = mpsc::channel();
    let thread = std::thread::Builder::new()
        .name("voxpery-input-hook".into())
        .spawn(move || run_hooks(keyboard, mouse, ready_sender))
        .map_err(|_| ListenerStatus::default())?;
    match ready.recv() {
        Ok(Some(thread_id)) => Ok((
            Listener {
                thread_id,
                thread: Some(thread),
            },
            native,
            ListenerStatus {
                system_wide: true,
                needs_permission: false,
            },
        )),
        _ => {
            let _ = thread.join();
            Err(ListenerStatus::default())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_map_to_the_virtual_keys_windows_reports() {
        assert_eq!(virtual_key(Key::Letter(b'U')), 0x55);
        assert_eq!(virtual_key(Key::Digit(b'0')), 0x30);
        assert_eq!(virtual_key(Key::Function(1)), 0x70);
        assert_eq!(virtual_key(Key::Function(24)), 0x87);
        assert_eq!(virtual_key(Key::Named(NamedKey::Space)), 0x20);
        assert_eq!(virtual_key(Key::Named(NamedKey::Quote)), 0xDE);
        let native = native_bindings(&Bindings {
            push_to_talk: Some(PushToTalk::Mouse(MouseButton::Forward)),
            mute: None,
            deafen: super::super::bindings::parse_toggle_shortcut("Shift+D").ok(),
        });
        assert_eq!(native.push_to_talk_key, None);
        assert_eq!(native.deafen.map(|(key, _)| key), Some(0x44));
        assert_eq!(native.push_to_talk_mouse, Some(MouseButton::Forward));
    }
}

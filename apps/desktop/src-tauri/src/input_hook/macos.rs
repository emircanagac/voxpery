//! macOS: a listen-only event tap (`kCGEventTapOptionListenOnly`) on a thread of its own. A
//! listen-only tap cannot change or drop events. It needs the Input Monitoring permission, which
//! macOS asks for the first time; until it is granted, the bindings work only while Voxpery is
//! focused.

use super::bindings::{
    on_key, on_mouse, Bindings, Key, ListenerStatus, Modifiers, MouseButton, NamedKey,
    NativeBindings, PushToTalk, ToggleShortcut,
};
use std::ffi::c_void;
use std::ptr;
use std::sync::atomic::{AtomicPtr, Ordering};
use std::sync::mpsc;
use std::thread::JoinHandle;

type CFMachPortRef = *mut c_void;
type CFRunLoopRef = *mut c_void;
type CFRunLoopSourceRef = *mut c_void;
type CFStringRef = *const c_void;
type CGEventRef = *mut c_void;
type CGEventTapProxy = *mut c_void;
type CGEventTapCallBack =
    unsafe extern "C" fn(CGEventTapProxy, u32, CGEventRef, *mut c_void) -> CGEventRef;

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventTapCreate(
        tap: u32,
        place: u32,
        options: u32,
        events_of_interest: u64,
        callback: CGEventTapCallBack,
        user_info: *mut c_void,
    ) -> CFMachPortRef;
    fn CGEventTapEnable(tap: CFMachPortRef, enable: bool);
    fn CGEventGetIntegerValueField(event: CGEventRef, field: u32) -> i64;
    fn CGEventGetFlags(event: CGEventRef) -> u64;
    fn CGPreflightListenEventAccess() -> bool;
    fn CGRequestListenEventAccess() -> bool;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    static kCFRunLoopCommonModes: CFStringRef;
    fn CFMachPortCreateRunLoopSource(
        allocator: *const c_void,
        port: CFMachPortRef,
        order: isize,
    ) -> CFRunLoopSourceRef;
    fn CFMachPortInvalidate(port: CFMachPortRef);
    fn CFRunLoopGetCurrent() -> CFRunLoopRef;
    fn CFRunLoopAddSource(run_loop: CFRunLoopRef, source: CFRunLoopSourceRef, mode: CFStringRef);
    fn CFRunLoopRun();
    fn CFRunLoopStop(run_loop: CFRunLoopRef);
    fn CFRelease(object: *const c_void);
}

const SESSION_EVENT_TAP: u32 = 1;
const HEAD_INSERT_EVENT_TAP: u32 = 0;
const TAP_OPTION_LISTEN_ONLY: u32 = 1;
const KEY_DOWN: u32 = 10;
const KEY_UP: u32 = 11;
const OTHER_MOUSE_DOWN: u32 = 25;
const OTHER_MOUSE_UP: u32 = 26;
const TAP_DISABLED_BY_TIMEOUT: u32 = 0xFFFF_FFFE;
const TAP_DISABLED_BY_USER_INPUT: u32 = 0xFFFF_FFFF;
const MOUSE_EVENT_BUTTON_NUMBER: u32 = 3;
const KEYBOARD_EVENT_KEYCODE: u32 = 9;
const FLAG_SHIFT: u64 = 0x0002_0000;
const FLAG_CONTROL: u64 = 0x0004_0000;
const FLAG_ALTERNATE: u64 = 0x0008_0000;
const FLAG_COMMAND: u64 = 0x0010_0000;

struct RunLoop(CFRunLoopRef);
// SAFETY: CFRunLoopStop may be called from any thread.
unsafe impl Send for RunLoop {}

pub struct Listener {
    run_loop: RunLoop,
    thread: Option<JoinHandle<()>>,
}

impl Listener {
    pub fn stop(mut self) {
        // SAFETY: the run loop belongs to the listener thread, which is still running.
        unsafe { CFRunLoopStop(self.run_loop.0) };
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// The virtual key code (kVK_*) of a key; positions of an ANSI keyboard. F21-F24 do not exist.
fn key_code(key: Key) -> Option<u32> {
    Some(match key {
        Key::Letter(ascii) => match ascii {
            b'A' => 0x00,
            b'S' => 0x01,
            b'D' => 0x02,
            b'F' => 0x03,
            b'H' => 0x04,
            b'G' => 0x05,
            b'Z' => 0x06,
            b'X' => 0x07,
            b'C' => 0x08,
            b'V' => 0x09,
            b'B' => 0x0B,
            b'Q' => 0x0C,
            b'W' => 0x0D,
            b'E' => 0x0E,
            b'R' => 0x0F,
            b'Y' => 0x10,
            b'T' => 0x11,
            b'O' => 0x1F,
            b'U' => 0x20,
            b'I' => 0x22,
            b'P' => 0x23,
            b'L' => 0x25,
            b'J' => 0x26,
            b'K' => 0x28,
            b'N' => 0x2D,
            b'M' => 0x2E,
            _ => return None,
        },
        Key::Digit(ascii) => match ascii {
            b'1' => 0x12,
            b'2' => 0x13,
            b'3' => 0x14,
            b'4' => 0x15,
            b'6' => 0x16,
            b'5' => 0x17,
            b'9' => 0x19,
            b'7' => 0x1A,
            b'8' => 0x1C,
            b'0' => 0x1D,
            _ => return None,
        },
        Key::Function(number) => match number {
            1 => 0x7A,
            2 => 0x78,
            3 => 0x63,
            4 => 0x76,
            5 => 0x60,
            6 => 0x61,
            7 => 0x62,
            8 => 0x64,
            9 => 0x65,
            10 => 0x6D,
            11 => 0x67,
            12 => 0x6F,
            13 => 0x69,
            14 => 0x6B,
            15 => 0x71,
            16 => 0x6A,
            17 => 0x40,
            18 => 0x4F,
            19 => 0x50,
            20 => 0x5A,
            _ => return None,
        },
        Key::Named(named) => match named {
            NamedKey::Equal => 0x18,
            NamedKey::Minus => 0x1B,
            NamedKey::BracketRight => 0x1E,
            NamedKey::BracketLeft => 0x21,
            NamedKey::Enter => 0x24,
            NamedKey::Quote => 0x27,
            NamedKey::Semicolon => 0x29,
            NamedKey::Backslash => 0x2A,
            NamedKey::Comma => 0x2B,
            NamedKey::Slash => 0x2C,
            NamedKey::Period => 0x2F,
            NamedKey::Tab => 0x30,
            NamedKey::Space => 0x31,
            NamedKey::Backquote => 0x32,
            NamedKey::Backspace => 0x33,
            NamedKey::Insert => 0x72,
            NamedKey::Home => 0x73,
            NamedKey::PageUp => 0x74,
            NamedKey::Delete => 0x75,
            NamedKey::End => 0x77,
            NamedKey::PageDown => 0x79,
            NamedKey::ArrowLeft => 0x7B,
            NamedKey::ArrowRight => 0x7C,
            NamedKey::ArrowDown => 0x7D,
            NamedKey::ArrowUp => 0x7E,
        },
    })
}

fn native_bindings(bindings: &Bindings) -> NativeBindings {
    let (push_to_talk_key, push_to_talk_mouse) = match bindings.push_to_talk {
        Some(PushToTalk::Key(key)) => (key_code(key), None),
        Some(PushToTalk::Mouse(button)) => (None, Some(button)),
        None => (None, None),
    };
    let toggle =
        |shortcut: ToggleShortcut| key_code(shortcut.key).map(|code| (code, shortcut.modifiers));
    NativeBindings {
        push_to_talk_key,
        push_to_talk_mouse,
        mute: bindings.mute.and_then(toggle),
        deafen: bindings.deafen.and_then(toggle),
    }
}

fn modifiers_of(event: CGEventRef) -> Modifiers {
    // SAFETY: the event is valid for the duration of the callback.
    let flags = unsafe { CGEventGetFlags(event) };
    Modifiers {
        ctrl: flags & (FLAG_CONTROL | FLAG_COMMAND) != 0,
        alt: flags & FLAG_ALTERNATE != 0,
        shift: flags & FLAG_SHIFT != 0,
    }
}

unsafe extern "C" fn tap_callback(
    _proxy: CGEventTapProxy,
    kind: u32,
    event: CGEventRef,
    user_info: *mut c_void,
) -> CGEventRef {
    match kind {
        KEY_DOWN | KEY_UP => {
            // SAFETY: the event is valid for the duration of the callback.
            let code = unsafe { CGEventGetIntegerValueField(event, KEYBOARD_EVENT_KEYCODE) };
            on_key(code as u32, kind == KEY_DOWN, || modifiers_of(event));
        }
        OTHER_MOUSE_DOWN | OTHER_MOUSE_UP => {
            // SAFETY: the event is valid for the duration of the callback.
            let button = unsafe { CGEventGetIntegerValueField(event, MOUSE_EVENT_BUTTON_NUMBER) };
            match button {
                3 => on_mouse(MouseButton::Back, kind == OTHER_MOUSE_DOWN),
                4 => on_mouse(MouseButton::Forward, kind == OTHER_MOUSE_DOWN),
                _ => {}
            }
        }
        TAP_DISABLED_BY_TIMEOUT | TAP_DISABLED_BY_USER_INPUT => {
            // SAFETY: user_info is the tap slot owned by the listener thread, which outlives the tap.
            let tap = unsafe { &*(user_info as *const AtomicPtr<c_void>) }.load(Ordering::Acquire);
            if !tap.is_null() {
                // SAFETY: the tap is valid until the listener thread invalidates it.
                unsafe { CGEventTapEnable(tap, true) };
            }
        }
        _ => {}
    }
    event
}

fn run_tap(mask: u64, ready: mpsc::Sender<Option<RunLoop>>) {
    let slot = Box::new(AtomicPtr::<c_void>::new(ptr::null_mut()));
    let user_info = &*slot as *const AtomicPtr<c_void> as *mut c_void;
    // SAFETY: a listen-only tap with a callback that only reads events; `slot` outlives the tap.
    let tap = unsafe {
        CGEventTapCreate(
            SESSION_EVENT_TAP,
            HEAD_INSERT_EVENT_TAP,
            TAP_OPTION_LISTEN_ONLY,
            mask,
            tap_callback,
            user_info,
        )
    };
    if tap.is_null() {
        let _ = ready.send(None);
        return;
    }
    slot.store(tap, Ordering::Release);
    // SAFETY: `tap` is a valid mach port; the source and run loop belong to this thread.
    unsafe {
        let source = CFMachPortCreateRunLoopSource(ptr::null(), tap, 0);
        if source.is_null() {
            CFMachPortInvalidate(tap);
            CFRelease(tap);
            let _ = ready.send(None);
            return;
        }
        let run_loop = CFRunLoopGetCurrent();
        CFRunLoopAddSource(run_loop, source, kCFRunLoopCommonModes);
        CGEventTapEnable(tap, true);
        let _ = ready.send(Some(RunLoop(run_loop)));
        // Runs until `stop` stops this run loop.
        CFRunLoopRun();
        CGEventTapEnable(tap, false);
        CFMachPortInvalidate(tap);
        CFRelease(source);
        CFRelease(tap);
    }
    drop(slot);
}

pub fn start(
    bindings: &Bindings,
) -> Result<(Listener, NativeBindings, ListenerStatus), ListenerStatus> {
    let needs_permission = ListenerStatus {
        system_wide: false,
        needs_permission: true,
    };
    // SAFETY: plain permission queries; the request shows the system prompt at most once.
    if !unsafe { CGPreflightListenEventAccess() } {
        unsafe { CGRequestListenEventAccess() };
        return Err(needs_permission);
    }
    let native = native_bindings(bindings);
    let mut mask = 0u64;
    if native.watches_keys() {
        mask |= (1 << KEY_DOWN) | (1 << KEY_UP);
    }
    if native.push_to_talk_mouse.is_some() {
        mask |= (1 << OTHER_MOUSE_DOWN) | (1 << OTHER_MOUSE_UP);
    }
    if mask == 0 {
        return Err(ListenerStatus::default());
    }
    let (ready_sender, ready) = mpsc::channel();
    let thread = std::thread::Builder::new()
        .name("voxpery-input-tap".into())
        .spawn(move || run_tap(mask, ready_sender))
        .map_err(|_| ListenerStatus::default())?;
    match ready.recv() {
        Ok(Some(run_loop)) => Ok((
            Listener {
                run_loop,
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
            Err(needs_permission)
        }
    }
}

//! Linux on X11: XInput2 raw key and button events of the root window, on a thread with an X
//! connection of its own. Raw events are copies for listeners; the keys still reach the focused
//! application. Wayland shows other applications' keys to no one, so there the listener is not
//! started and the page handles the bindings while Voxpery is focused.

use super::bindings::{
    on_key, on_mouse, Bindings, Key, ListenerStatus, Modifiers, MouseButton, NamedKey,
    NativeBindings, PushToTalk, ToggleShortcut,
};
use std::os::raw::{c_int, c_uint, c_ulong};
use std::ptr;
use std::sync::mpsc;
use std::sync::OnceLock;
use std::thread::JoinHandle;
use x11_dl::{xinput2, xlib};

struct X11 {
    xlib: xlib::Xlib,
    xinput2: xinput2::XInput2,
}

/// libX11 and libXi, loaded once for the process.
fn x11() -> Option<&'static X11> {
    static X11_LIBRARIES: OnceLock<Option<X11>> = OnceLock::new();
    X11_LIBRARIES
        .get_or_init(|| {
            Some(X11 {
                xlib: xlib::Xlib::open().ok()?,
                xinput2: xinput2::XInput2::open().ok()?,
            })
        })
        .as_ref()
}

pub struct Listener {
    window: xlib::Window,
    thread: Option<JoinHandle<()>>,
}

impl Listener {
    pub fn stop(mut self) {
        // Wakes the listener thread with a message to its own window, sent through a second
        // connection: an Xlib display is not shared between threads.
        let sent = x11().is_some_and(|x| {
            // SAFETY: the display is opened, used and closed on this thread; the window exists
            // until the listener thread receives this message.
            unsafe {
                let display = (x.xlib.XOpenDisplay)(ptr::null());
                if display.is_null() {
                    return false;
                }
                let mut event: xlib::XEvent = std::mem::zeroed();
                event.client_message.type_ = xlib::ClientMessage;
                event.client_message.window = self.window;
                event.client_message.format = 32;
                let status = (x.xlib.XSendEvent)(
                    display,
                    self.window,
                    xlib::False,
                    xlib::NoEventMask,
                    &mut event,
                );
                (x.xlib.XFlush)(display);
                (x.xlib.XCloseDisplay)(display);
                status != 0
            }
        });
        if let Some(thread) = self.thread.take() {
            // Without the message the thread would never end; it then stays idle, matching
            // nothing, instead of blocking this call.
            if sent {
                let _ = thread.join();
            }
        }
    }
}

/// The keysym of a key, as the page records it (the character on the active layout).
fn keysym(key: Key) -> c_ulong {
    match key {
        Key::Letter(ascii) => c_ulong::from(ascii.to_ascii_lowercase()),
        Key::Digit(ascii) => c_ulong::from(ascii),
        Key::Function(number) => 0xFFBE + c_ulong::from(number) - 1,
        Key::Named(named) => match named {
            NamedKey::Space => 0x0020,
            NamedKey::Quote => 0x0027,
            NamedKey::Comma => 0x002C,
            NamedKey::Minus => 0x002D,
            NamedKey::Period => 0x002E,
            NamedKey::Slash => 0x002F,
            NamedKey::Semicolon => 0x003B,
            NamedKey::Equal => 0x003D,
            NamedKey::BracketLeft => 0x005B,
            NamedKey::Backslash => 0x005C,
            NamedKey::BracketRight => 0x005D,
            NamedKey::Backquote => 0x0060,
            NamedKey::Backspace => 0xFF08,
            NamedKey::Tab => 0xFF09,
            NamedKey::Enter => 0xFF0D,
            NamedKey::Home => 0xFF50,
            NamedKey::ArrowLeft => 0xFF51,
            NamedKey::ArrowUp => 0xFF52,
            NamedKey::ArrowRight => 0xFF53,
            NamedKey::ArrowDown => 0xFF54,
            NamedKey::PageUp => 0xFF55,
            NamedKey::PageDown => 0xFF56,
            NamedKey::End => 0xFF57,
            NamedKey::Insert => 0xFF63,
            NamedKey::Delete => 0xFFFF,
        },
    }
}

const CONTROL_KEYSYMS: [c_ulong; 2] = [0xFFE3, 0xFFE4];
const SHIFT_KEYSYMS: [c_ulong; 2] = [0xFFE1, 0xFFE2];
const ALT_KEYSYMS: [c_ulong; 2] = [0xFFE9, 0xFFEA];
const BUTTON_BACK: c_int = 8;
const BUTTON_FORWARD: c_int = 9;

struct KeyCodes<'a> {
    x: &'a X11,
    display: *mut xlib::Display,
}

impl KeyCodes<'_> {
    fn of(&self, keysym: c_ulong) -> Option<u32> {
        // SAFETY: the display is open and used only by the listener thread.
        let code = unsafe { (self.x.xlib.XKeysymToKeycode)(self.display, keysym) };
        (code != 0).then_some(u32::from(code))
    }

    fn native_bindings(&self, bindings: &Bindings) -> NativeBindings {
        let (push_to_talk_key, push_to_talk_mouse) = match bindings.push_to_talk {
            Some(PushToTalk::Key(key)) => (self.of(keysym(key)), None),
            Some(PushToTalk::Mouse(button)) => (None, Some(button)),
            None => (None, None),
        };
        let toggle = |shortcut: ToggleShortcut| {
            self.of(keysym(shortcut.key))
                .map(|code| (code, shortcut.modifiers))
        };
        NativeBindings {
            push_to_talk_key,
            push_to_talk_mouse,
            mute: bindings.mute.and_then(toggle),
            deafen: bindings.deafen.and_then(toggle),
        }
    }

    fn all(&self, keysyms: [c_ulong; 2]) -> Vec<usize> {
        keysyms
            .into_iter()
            .filter_map(|keysym| self.of(keysym).map(|code| code as usize))
            .collect()
    }
}

struct Ready {
    window: xlib::Window,
    native: NativeBindings,
}

fn run_listener(bindings: Bindings, ready: mpsc::Sender<Option<Ready>>) {
    let Some(x) = x11() else {
        let _ = ready.send(None);
        return;
    };
    // SAFETY: the display is opened, used and closed on this thread only.
    let display = unsafe { (x.xlib.XOpenDisplay)(ptr::null()) };
    if display.is_null() {
        let _ = ready.send(None);
        return;
    }
    // SAFETY: as above; every pointer passed to Xlib is valid for the call.
    unsafe { listen(x, display, &bindings, &ready) };
    // SAFETY: closes this thread's display once.
    unsafe { (x.xlib.XCloseDisplay)(display) };
}

/// Selects raw events on the root window and reports bindings until `stop` sends its message.
unsafe fn listen(
    x: &X11,
    display: *mut xlib::Display,
    bindings: &Bindings,
    ready: &mpsc::Sender<Option<Ready>>,
) {
    let mut opcode: c_int = 0;
    let mut first_event: c_int = 0;
    let mut first_error: c_int = 0;
    let has_xinput = (x.xlib.XQueryExtension)(
        display,
        c"XInputExtension".as_ptr(),
        &mut opcode,
        &mut first_event,
        &mut first_error,
    ) != 0;
    let (mut major, mut minor): (c_int, c_int) = (2, 0);
    if !has_xinput || (x.xinput2.XIQueryVersion)(display, &mut major, &mut minor) != 0 {
        let _ = ready.send(None);
        return;
    }

    let key_codes = KeyCodes { x, display };
    let native = key_codes.native_bindings(bindings);
    let control = key_codes.all(CONTROL_KEYSYMS);
    let shift = key_codes.all(SHIFT_KEYSYMS);
    let alt = key_codes.all(ALT_KEYSYMS);

    let root = (x.xlib.XDefaultRootWindow)(display);
    let mut mask = [0u8; ((xinput2::XI_LASTEVENT + 7) / 8) as usize];
    if native.watches_keys() {
        xinput2::XISetMask(&mut mask, xinput2::XI_RawKeyPress);
        xinput2::XISetMask(&mut mask, xinput2::XI_RawKeyRelease);
    }
    if native.push_to_talk_mouse.is_some() {
        xinput2::XISetMask(&mut mask, xinput2::XI_RawButtonPress);
        xinput2::XISetMask(&mut mask, xinput2::XI_RawButtonRelease);
    }
    let mut event_mask = xinput2::XIEventMask {
        deviceid: xinput2::XIAllMasterDevices,
        mask_len: mask.len() as c_int,
        mask: mask.as_mut_ptr(),
    };
    (x.xinput2.XISelectEvents)(display, root, &mut event_mask, 1);
    // A window of its own, never shown, to receive the stop message.
    let window = (x.xlib.XCreateWindow)(
        display,
        root,
        0,
        0,
        1,
        1,
        0,
        0,
        xlib::InputOnly as c_uint,
        ptr::null_mut(),
        0,
        ptr::null_mut(),
    );
    (x.xlib.XFlush)(display);
    let _ = ready.send(Some(Ready { window, native }));

    let mut held = [false; 256];
    loop {
        let mut event: xlib::XEvent = std::mem::zeroed();
        (x.xlib.XNextEvent)(display, &mut event);
        match event.get_type() {
            xlib::ClientMessage if event.client_message.window == window => break,
            xlib::GenericEvent => {
                let mut cookie = event.generic_event_cookie;
                if cookie.extension != opcode || (x.xlib.XGetEventData)(display, &mut cookie) == 0 {
                    continue;
                }
                let raw = &*(cookie.data as *const xinput2::XIRawEvent);
                let detail = raw.detail;
                match cookie.evtype {
                    xinput2::XI_RawKeyPress | xinput2::XI_RawKeyRelease => {
                        let pressed = cookie.evtype == xinput2::XI_RawKeyPress;
                        if let Some(slot) =
                            usize::try_from(detail).ok().and_then(|i| held.get_mut(i))
                        {
                            *slot = pressed;
                        }
                        let any = |codes: &[usize]| codes.iter().any(|&code| held[code]);
                        on_key(detail as u32, pressed, || Modifiers {
                            ctrl: any(&control),
                            alt: any(&alt),
                            shift: any(&shift),
                        });
                    }
                    xinput2::XI_RawButtonPress | xinput2::XI_RawButtonRelease => {
                        let pressed = cookie.evtype == xinput2::XI_RawButtonPress;
                        match detail {
                            BUTTON_BACK => on_mouse(MouseButton::Back, pressed),
                            BUTTON_FORWARD => on_mouse(MouseButton::Forward, pressed),
                            _ => {}
                        }
                    }
                    _ => {}
                }
                (x.xlib.XFreeEventData)(display, &mut cookie);
            }
            _ => {}
        }
    }
    (x.xlib.XDestroyWindow)(display, window);
}

fn is_wayland_session() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some_and(|value| !value.is_empty())
        || std::env::var("XDG_SESSION_TYPE")
            .is_ok_and(|value| value.eq_ignore_ascii_case("wayland"))
}

pub fn start(
    bindings: &Bindings,
) -> Result<(Listener, NativeBindings, ListenerStatus), ListenerStatus> {
    let focused_only = ListenerStatus::default();
    if is_wayland_session() {
        return Err(focused_only);
    }
    let bindings = *bindings;
    let (ready_sender, ready) = mpsc::channel();
    let thread = std::thread::Builder::new()
        .name("voxpery-input-xi2".into())
        .spawn(move || run_listener(bindings, ready_sender))
        .map_err(|_| focused_only)?;
    match ready.recv() {
        Ok(Some(Ready { window, native })) => Ok((
            Listener {
                window,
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
            Err(focused_only)
        }
    }
}

//! The tray icon: it shows the voice state and unread messages, and its menu controls the call.
//! The page says what to show (`src/hooks/useDesktopTrayVoice.ts`) in the app's language; a choice
//! in the menu goes back to it as an event, so the buttons in the window and the menu do the same.

use std::sync::Mutex;

use image::ImageReader;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub const TRAY_ID: &str = "main-tray";
const VOICE_ACTION_EVENT: &str = "voxpery://tray-voice-action";
const MENU_MUTE: &str = "voice-mute";
const MENU_DEAFEN: &str = "voice-deafen";
const MENU_LEAVE: &str = "voice-leave";

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VoiceIcon {
    Voice,
    Speaking,
    Muted,
    Deafened,
}

/// The call as the page describes it, with texts in the app's language.
#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayVoice {
    icon: VoiceIcon,
    tooltip: String,
    menu: VoiceMenu,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct VoiceMenu {
    channel: String,
    mute: VoiceMenuItem,
    deafen: VoiceMenuItem,
    leave: String,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct VoiceMenuItem {
    text: String,
    checked: bool,
    enabled: bool,
}

#[derive(Default)]
struct Shown {
    unread: bool,
    voice: Option<TrayVoice>,
    /// Flipped on every new icon, see `apply_icon_variant`.
    variant: bool,
}

#[derive(Default)]
pub struct TrayState(Mutex<Shown>);

/// `&` starts a keyboard shortcut in a menu row.
fn menu_text(text: &str) -> String {
    text.replace('&', "&&")
}

pub fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let voice = app
        .state::<TrayState>()
        .0
        .lock()
        .ok()
        .and_then(|shown| shown.voice.clone());
    let menu = Menu::new(app)?;
    if let Some(TrayVoice { menu: rows, .. }) = voice {
        let check = |id: &str, item: &VoiceMenuItem| {
            CheckMenuItem::with_id(
                app,
                id,
                menu_text(&item.text),
                item.enabled,
                item.checked,
                None::<&str>,
            )
        };
        menu.append_items(&[
            &MenuItem::new(app, menu_text(&rows.channel), false, None::<&str>)?,
            &check(MENU_MUTE, &rows.mute)?,
            &check(MENU_DEAFEN, &rows.deafen)?,
            &MenuItem::with_id(app, MENU_LEAVE, menu_text(&rows.leave), true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
        ])?;
    }
    menu.append_items(&[
        &MenuItem::with_id(app, "show", "Show Voxpery", true, None::<&str>)?,
        &MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?,
    ])?;
    Ok(menu)
}

fn refresh_menu<R: Runtime>(app: &AppHandle<R>) {
    if let (Some(tray), Ok(menu)) = (app.tray_by_id(TRAY_ID), build_menu(app)) {
        let _ = tray.set_menu(Some(menu));
    }
}

/// A choice in the voice part of the menu; false for the other rows.
pub fn handle_menu_event<R: Runtime>(app: &AppHandle<R>, id: &str) -> bool {
    let action = match id {
        MENU_MUTE => "mute",
        MENU_DEAFEN => "deafen",
        MENU_LEAVE => "leave",
        _ => return false,
    };
    // The system moves the check mark by itself. It goes back to the state the page last gave, and
    // the page sends the new one if the choice changed something.
    refresh_menu(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit(VOICE_ACTION_EVENT, action);
    }
    true
}

pub fn set_unread<R: Runtime>(app: &AppHandle<R>, unread: bool) {
    let state = app.state::<TrayState>();
    let Ok(mut shown) = state.0.lock() else {
        return;
    };
    shown.unread = unread;
    refresh_tray_icon(app, &mut shown);
}

/// `None` while not in voice.
#[tauri::command]
pub async fn desktop_update_tray_voice(
    app: AppHandle,
    voice: Option<TrayVoice>,
) -> Result<(), String> {
    let menu_changed = {
        let state = app.state::<TrayState>();
        let mut shown = state.0.lock().map_err(|error| error.to_string())?;
        if shown.voice == voice {
            return Ok(());
        }
        let icon_changed =
            shown.voice.as_ref().map(|now| now.icon) != voice.as_ref().map(|next| next.icon);
        let menu_changed =
            shown.voice.as_ref().map(|now| &now.menu) != voice.as_ref().map(|next| &next.menu);
        shown.voice = voice;
        if icon_changed {
            refresh_tray_icon(&app, &mut shown);
        }
        if let Some(tray) = app.tray_by_id(TRAY_ID) {
            let tooltip = shown.voice.as_ref().map_or("Voxpery", |v| &v.tooltip);
            let _ = tray.set_tooltip(Some(tooltip));
        }
        menu_changed
    };
    if menu_changed {
        refresh_menu(&app);
    }
    Ok(())
}

fn apply_icon_variant(
    mut rgba: Vec<u8>,
    width: u32,
    height: u32,
    variant: bool,
) -> tauri::image::Image<'static> {
    let mut variant_applied = false;
    for idx in (0..rgba.len()).step_by(4) {
        if rgba[idx + 3] == 0 {
            rgba[idx] = if variant { 1 } else { 0 };
            variant_applied = true;
            break;
        }
    }

    if !variant_applied && width > 0 && height > 0 {
        let idx = ((height - 1) * width * 4) as usize;
        rgba[idx] = rgba[idx].saturating_sub(variant as u8);
    }

    tauri::image::Image::new_owned(rgba, width, height)
}

fn blend_pixel(rgba: &mut [u8], idx: usize, r: u8, g: u8, b: u8, a: u8) {
    let alpha = a as f32 / 255.0;
    let inv_alpha = 1.0 - alpha;

    rgba[idx] = ((r as f32 * alpha) + (rgba[idx] as f32 * inv_alpha)).round() as u8;
    rgba[idx + 1] = ((g as f32 * alpha) + (rgba[idx + 1] as f32 * inv_alpha)).round() as u8;
    rgba[idx + 2] = ((b as f32 * alpha) + (rgba[idx + 2] as f32 * inv_alpha)).round() as u8;
    rgba[idx + 3] = ((255.0 * alpha) + (rgba[idx + 3] as f32 * inv_alpha)).round() as u8;
}

pub fn make_base_tray_icon(
    voice: Option<VoiceIcon>,
    variant: bool,
) -> Option<tauri::image::Image<'static>> {
    let bytes: &[u8] = match voice {
        None => include_bytes!("../icons/tray.png"),
        Some(VoiceIcon::Voice) => include_bytes!("../icons/tray-voice.png"),
        Some(VoiceIcon::Speaking) => include_bytes!("../icons/tray-speaking.png"),
        Some(VoiceIcon::Muted) => include_bytes!("../icons/tray-muted.png"),
        Some(VoiceIcon::Deafened) => include_bytes!("../icons/tray-deafened.png"),
    };
    let img = ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()?
        .decode()
        .ok()?
        .to_rgba8();

    let (width, height) = img.dimensions();
    Some(apply_icon_variant(img.into_raw(), width, height, variant))
}

fn make_unread_tray_icon(
    voice: Option<VoiceIcon>,
    variant: bool,
) -> Option<tauri::image::Image<'static>> {
    let base = make_base_tray_icon(voice, variant)?;
    let width = base.width();
    let height = base.height();
    let mut rgba = base.rgba().to_vec();

    let icon_size = width.min(height) as i32;
    let core_radius = (icon_size as f32 * 0.17).round() as i32;
    let border_radius = core_radius + 2;
    let glow_radius = core_radius + 5;
    let shadow_radius = core_radius + 7;
    let center_x = width as i32 - (core_radius + 7);
    let center_y = height as i32 - (core_radius + 7);
    let highlight_x = center_x - (core_radius / 3).max(1);
    let highlight_y = center_y - (core_radius / 2).max(1);
    let highlight_radius = (core_radius / 2).max(2);

    for y in 0..height as i32 {
        for x in 0..width as i32 {
            let dx = x - center_x;
            let dy = y - center_y;
            let distance_sq = dx * dx + dy * dy;
            let idx = ((y as u32 * width + x as u32) * 4) as usize;
            let hx = x - highlight_x;
            let hy = y - highlight_y;
            let highlight_distance_sq = hx * hx + hy * hy;

            if distance_sq <= shadow_radius * shadow_radius {
                blend_pixel(&mut rgba, idx, 4, 8, 18, 44);
            }

            if distance_sq <= glow_radius * glow_radius {
                blend_pixel(&mut rgba, idx, 86, 201, 255, 96);
            }

            if distance_sq <= border_radius * border_radius {
                blend_pixel(&mut rgba, idx, 10, 17, 28, 242);
            }

            if distance_sq <= core_radius * core_radius {
                blend_pixel(&mut rgba, idx, 116, 220, 255, 255);
            }

            if highlight_distance_sq <= highlight_radius * highlight_radius {
                blend_pixel(&mut rgba, idx, 226, 247, 255, 160);
            }
        }
    }

    Some(tauri::image::Image::new_owned(rgba, width, height))
}

/// The dot Windows draws over the corner of the taskbar button. Windows has no badge count there
/// (`set_badge_count` does nothing), only this small picture.
#[cfg(any(target_os = "windows", test))]
pub fn make_unread_overlay_icon() -> tauri::image::Image<'static> {
    const SIZE: i32 = 32;
    let mut rgba = vec![0; (SIZE * SIZE * 4) as usize];
    for y in 0..SIZE {
        for x in 0..SIZE {
            // Distances in half pixels from the middle, so the circle is even on all sides.
            let (dx, dy) = (2 * x + 1 - SIZE, 2 * y + 1 - SIZE);
            let distance = ((dx * dx + dy * dy) as f32).sqrt() / 2.0;
            let coverage = |radius: f32| ((radius + 0.5 - distance).clamp(0.0, 1.0) * 255.0) as u8;
            let idx = ((y * SIZE + x) * 4) as usize;
            blend_pixel(&mut rgba, idx, 10, 17, 28, coverage(15.0));
            blend_pixel(&mut rgba, idx, 116, 220, 255, coverage(12.0));
        }
    }
    tauri::image::Image::new_owned(rgba, SIZE as u32, SIZE as u32)
}

fn refresh_tray_icon<R: Runtime>(app: &AppHandle<R>, shown: &mut Shown) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    let voice = shown.voice.as_ref().map(|voice| voice.icon);
    let make = if shown.unread {
        make_unread_tray_icon
    } else {
        make_base_tray_icon
    };
    let _ = tray.set_icon(make(voice, shown.variant));
    shown.variant = !shown.variant;
    let _ = tray.set_icon(make(voice, shown.variant));
}

#[cfg(test)]
mod tests {
    use super::{
        make_base_tray_icon, make_unread_overlay_icon, make_unread_tray_icon, menu_text, TrayVoice,
        VoiceIcon,
    };

    #[test]
    fn taskbar_dot_is_a_disc_on_a_transparent_square() {
        let icon = make_unread_overlay_icon();
        let pixel = |x: usize, y: usize| &icon.rgba()[(y * 32 + x) * 4..][..4];
        assert_eq!((icon.width(), icon.height()), (32, 32));
        assert_eq!(pixel(16, 16), [116, 220, 255, 255]);
        assert_eq!(pixel(0, 0)[3], 0);
        assert_eq!(pixel(31, 31)[3], 0);
        assert_eq!(pixel(1, 16), pixel(30, 15));
    }

    #[test]
    fn tray_artwork_has_visible_color_and_transparent_margins() {
        let icon = make_base_tray_icon(None, false).expect("embedded tray PNG must decode");
        assert_eq!((icon.width(), icon.height()), (64, 64));
        let pixels: Vec<_> = icon.rgba().as_chunks::<4>().0.iter().collect();
        // The original logo has a narrower silhouette than the former small-icon redraw.
        assert!(pixels.iter().filter(|p| p[3] > 200).count() > pixels.len() / 3);
        assert!(pixels
            .iter()
            .any(|p| p[0] > 240 && p[1] > 240 && p[2] > 240 && p[3] > 200));
        assert!(pixels
            .iter()
            .any(|p| p[0] > 200 && p[1] > 80 && p[1] < 180 && p[3] > 200));
        assert_eq!(pixels[0][3], 0);
    }

    #[test]
    fn tray_refresh_variants_do_not_change_visible_artwork() {
        let base = make_base_tray_icon(None, false).unwrap();
        let alternate = make_base_tray_icon(None, true).unwrap();
        for (a, b) in base
            .rgba()
            .as_chunks::<4>()
            .0
            .iter()
            .zip(alternate.rgba().as_chunks::<4>().0)
        {
            assert_eq!(a[3], b[3]);
            if a[3] > 0 {
                assert_eq!(a, b);
            }
        }
        let unread = make_unread_tray_icon(None, false).unwrap();
        assert_eq!(
            (unread.width(), unread.height()),
            (base.width(), base.height())
        );
        assert_ne!(unread.rgba(), base.rgba());
    }

    #[test]
    fn every_voice_state_has_its_own_icon_with_and_without_the_unread_dot() {
        use VoiceIcon::{Deafened, Muted, Speaking, Voice};
        let states = [
            None,
            Some(Voice),
            Some(Speaking),
            Some(Muted),
            Some(Deafened),
        ];
        let mut seen = Vec::new();
        for state in states {
            let base = make_base_tray_icon(state, false).expect("embedded tray PNG must decode");
            let unread = make_unread_tray_icon(state, false).unwrap();
            assert_eq!((base.width(), base.height()), (64, 64));
            // The dot covers the lower right corner in every state.
            let dot = &unread.rgba()[(46 * 64 + 46) * 4..][..3];
            assert!(dot[2] > 200 && dot[0] < 200, "{state:?}: {dot:?}");
            seen.push(base.rgba().to_vec());
            seen.push(unread.rgba().to_vec());
        }
        for (index, icon) in seen.iter().enumerate() {
            assert!(!seen[..index].contains(icon));
        }
    }

    #[test]
    fn reads_the_call_as_the_page_sends_it() {
        let voice: TrayVoice = serde_json::from_value(serde_json::json!({
            "icon": "muted",
            "tooltip": "Voxpery: General, microphone off",
            "menu": {
                "channel": "General",
                "mute": { "text": "Mute microphone", "checked": true, "enabled": true },
                "deafen": { "text": "Deafen", "checked": false, "enabled": true },
                "leave": "Leave voice"
            }
        }))
        .unwrap();
        assert_eq!(voice.icon, VoiceIcon::Muted);
        assert!(voice.menu.mute.checked);
        assert_eq!(menu_text("Ops & chat"), "Ops && chat");
    }
}

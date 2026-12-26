#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use image::ImageReader;
#[cfg(any(target_os = "windows", target_os = "macos"))]
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::Manager;

mod app_exit;
mod app_log;
mod custom_server;
mod input_hook;
#[cfg(target_os = "linux")]
mod linux_focus;
mod notifications;
mod secure_storage;
#[cfg(target_os = "windows")]
mod share_bar;
#[cfg(target_os = "windows")]
mod webview_visibility;

/// Engine flags of the Windows webview. Setting any replaces wry's own list, so the first two repeat
/// wry's defaults (no "mini menu" or SmartScreen; sound may start without a click).
///
/// The last one turns off WebRTC's frame dropper. It does not trust the rate control of graphics card
/// encoders: when a game's picture changes suddenly and the encoder briefly sends more than its
/// target, it throws frames away before encoding until the excess is paid back, which froze a screen
/// share at 2-3 fps for several seconds even on a free line. WebRTC still lowers the bitrate on a busy line.
#[cfg(target_os = "windows")]
const WEBVIEW2_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
    --autoplay-policy=no-user-gesture-required \
    --force-fieldtrials=WebRTC-FrameDropper/Disabled/";

struct DesktopRuntimeState {
    minimize_to_tray_on_close: AtomicBool,
    allow_close_for_update: AtomicBool,
    tray_icon_variant: AtomicBool,
    // Whether the system tray icon was created. On Linux this decides how the
    // window leaves the screen on close: hide it when the tray can bring it back,
    // otherwise only minimize so it is not lost on desktops without a tray host.
    #[cfg(target_os = "linux")]
    tray_available: AtomicBool,
    pending_deep_links: Mutex<Vec<String>>,
}

impl Default for DesktopRuntimeState {
    fn default() -> Self {
        Self {
            minimize_to_tray_on_close: AtomicBool::new(true),
            allow_close_for_update: AtomicBool::new(false),
            tray_icon_variant: AtomicBool::new(false),
            #[cfg(target_os = "linux")]
            tray_available: AtomicBool::new(false),
            pending_deep_links: Mutex::new(Vec::new()),
        }
    }
}

fn is_autostart_launch() -> bool {
    std::env::args().any(|arg| arg == "--autostart")
}

/// Written when the user starts an in-app update. The updater relaunches the new version with the
/// old process's arguments, so a copy that was started at login would come back hidden with
/// `--autostart`; the marker tells it that the user is waiting for the window instead.
const UPDATE_RELAUNCH_MARKER: &str = "update-relaunch";
const UPDATE_RELAUNCH_MAX_AGE_SECS: u64 = 30 * 60;

fn unix_now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0)
}

/// A marker counts only for a relaunch shortly after the update started, never for a later login.
fn is_fresh_update_marker(contents: &str, now_secs: u64) -> bool {
    contents.trim().parse::<u64>().is_ok_and(|written| {
        written <= now_secs && now_secs - written <= UPDATE_RELAUNCH_MAX_AGE_SECS
    })
}

fn update_relaunch_marker_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join(UPDATE_RELAUNCH_MARKER))
}

fn write_update_relaunch_marker(app: &tauri::AppHandle) {
    let Some(path) = update_relaunch_marker_path(app) else {
        return;
    };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(path, unix_now_secs().to_string());
}

/// Removes the marker and reports whether this launch is the relaunch after a user-started update.
fn take_update_relaunch_marker(app: &tauri::AppHandle) -> bool {
    let Some(path) = update_relaunch_marker_path(app) else {
        return false;
    };
    let Ok(contents) = std::fs::read_to_string(&path) else {
        return false;
    };
    let _ = std::fs::remove_file(&path);
    is_fresh_update_marker(&contents, unix_now_secs())
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_skip_taskbar(false);
        let _ = w.unminimize();
        let _ = w.maximize();
        let _ = w.show();
        let _ = w.set_focus();
        #[cfg(target_os = "windows")]
        webview_visibility::set_page_visible(&w, true);
        #[cfg(target_os = "linux")]
        redraw_linux_webview_after_show(&w);
    }
}

/// Linux: when the window comes back from the tray or for a `voxpery://` sign-in return, CEF
/// can keep showing only the page background and fixed-position layers, without the page
/// itself, until the app restarts. Hiding and showing the webview once the window manager has
/// mapped the window gives Chromium an explicit hidden-to-visible transition (CEF `WasHidden`,
/// X11 unmap and map of the browser window), after which it draws the whole page again.
#[cfg(target_os = "linux")]
fn redraw_linux_webview_after_show(window: &tauri::WebviewWindow) {
    static PENDING: AtomicBool = AtomicBool::new(false);
    if PENDING.swap(true, Ordering::AcqRel) {
        return;
    }
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        PENDING.store(false, Ordering::Release);
        let webview = window.as_ref();
        let _ = webview.hide();
        let _ = webview.show();
        // Unmapping the browser window drops its X11 keyboard focus.
        linux_focus::focus_webview_keyboard(&window);
    });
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

fn make_base_tray_icon(variant: bool) -> Option<tauri::image::Image<'static>> {
    let bytes = include_bytes!("../icons/tray.png");
    let img = ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()?
        .decode()
        .ok()?
        .to_rgba8();

    let (width, height) = img.dimensions();
    Some(apply_icon_variant(img.into_raw(), width, height, variant))
}

fn make_unread_tray_icon(variant: bool) -> Option<tauri::image::Image<'static>> {
    let base = make_base_tray_icon(variant)?;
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
fn make_unread_overlay_icon() -> tauri::image::Image<'static> {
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

fn refresh_tray_icon(tray: &tauri::tray::TrayIcon, unread: bool, variant: bool) {
    let _ = if unread {
        tray.set_icon(make_unread_tray_icon(!variant))
    } else {
        tray.set_icon(make_base_tray_icon(!variant))
    };

    let _ = if unread {
        tray.set_icon(make_unread_tray_icon(variant))
    } else {
        tray.set_icon(make_base_tray_icon(variant))
    };
}

#[tauri::command]
fn desktop_set_minimize_to_tray_on_close(
    enabled: bool,
    state: tauri::State<'_, DesktopRuntimeState>,
) {
    state
        .minimize_to_tray_on_close
        .store(enabled, Ordering::Relaxed);
}

/// Whether this install is updated by the app itself or by a package store. Flatpak installs
/// are updated by Flathub, so the web app keeps the in-app updater off there.
fn is_flatpak_install() -> bool {
    cfg!(target_os = "linux")
        && (std::env::var_os("FLATPAK_ID").is_some()
            || std::path::Path::new("/.flatpak-info").exists())
}

/// Written next to the executable by the AUR package (`linux/aur/PKGBUILD`).
const PACMAN_PACKAGE_MARKER: &str = "voxpery-aur-package";

/// The AUR package repackages the .deb, so the in-app updater would install a .deb that pacman
/// does not track; that install is updated by the system package manager instead.
fn is_pacman_package_install() -> bool {
    cfg!(target_os = "linux")
        && std::env::current_exe()
            .map(|exe| exe.with_file_name(PACMAN_PACKAGE_MARKER).exists())
            .unwrap_or(false)
}

/// On Windows the updater ends the process itself, without the exit event that saves the window's
/// size and position.
#[cfg(target_os = "windows")]
fn save_window_state(app: &tauri::AppHandle) {
    use tauri_plugin_window_state::AppHandleExt;
    let _ = app.save_window_state(window_state_flags());
}

fn window_state_flags() -> tauri_plugin_window_state::StateFlags {
    use tauri_plugin_window_state::StateFlags;
    StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED
}

#[tauri::command]
fn desktop_update_channel() -> &'static str {
    if is_flatpak_install() {
        "flatpak"
    } else if is_pacman_package_install() {
        "pacman"
    } else {
        "app"
    }
}

#[tauri::command]
fn desktop_prepare_for_update_install(
    app: tauri::AppHandle,
    state: tauri::State<'_, DesktopRuntimeState>,
) {
    state.allow_close_for_update.store(true, Ordering::Relaxed);
    write_update_relaunch_marker(&app);
    #[cfg(target_os = "windows")]
    save_window_state(&app);
}

#[tauri::command]
fn desktop_take_pending_deep_links(state: tauri::State<'_, DesktopRuntimeState>) -> Vec<String> {
    state
        .pending_deep_links
        .lock()
        .map(|mut pending| std::mem::take(&mut *pending))
        .unwrap_or_default()
}

// Async so it runs off the main thread: it reads window state (`is_focused`), and on the Linux
// CEF runtime a blocking getter issued from a synchronous command on the main thread waits for
// that same thread and freezes the app.
#[tauri::command]
async fn desktop_update_unread_feedback(
    unread_count: u32,
    unread_increased: bool,
    app: tauri::AppHandle,
    state: tauri::State<'_, DesktopRuntimeState>,
) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        #[cfg(target_os = "windows")]
        let _ = window.set_overlay_icon((unread_count > 0).then(make_unread_overlay_icon));
        #[cfg(not(target_os = "windows"))]
        let _ = window.set_badge_count(if unread_count > 0 { Some(1) } else { None });
        let window_focused = window.is_focused().unwrap_or(false);
        let _ = window.request_user_attention(if unread_increased && !window_focused {
            Some(tauri::UserAttentionType::Critical)
        } else {
            None
        });
    }

    if let Some(tray) = app.tray_by_id("main-tray") {
        let next_variant = !state.tray_icon_variant.fetch_xor(true, Ordering::Relaxed);
        refresh_tray_icon(&tray, unread_count > 0, next_variant);
        let _ = tray.set_tooltip(Some("Voxpery"));
    }
    Ok(())
}

/// Linux: the page calls this after each click, because a click inside the focused window can
/// take X11 keyboard focus away from the CEF browser without a new window focus event.
/// Async so it runs off the main thread; other platforms do nothing.
#[tauri::command]
async fn desktop_refocus_webview_keyboard(app: tauri::AppHandle) {
    #[cfg(target_os = "linux")]
    {
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        linux_focus::refocus_webview_keyboard(window).await;
    }
    #[cfg(not(target_os = "linux"))]
    let _ = app;
}

#[tauri::command]
fn desktop_open_media_permission_settings(kind: String) -> Result<(), String> {
    let target = match kind.as_str() {
        "camera" => "camera",
        "screen" => "screen",
        _ => "microphone",
    };

    #[cfg(target_os = "windows")]
    {
        let uri = match target {
            "camera" => "ms-settings:privacy-webcam",
            "screen" => "ms-settings:privacy-screenshots",
            _ => "ms-settings:privacy-microphone",
        };
        Command::new("cmd")
            .args(["/C", "start", "", uri])
            .spawn()
            .map_err(|err| format!("Failed to open Windows privacy settings: {err}"))?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let uri = match target {
            "camera" => "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera",
            "screen" => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
            }
            _ => "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
        };
        Command::new("open")
            .arg(uri)
            .spawn()
            .map_err(|err| format!("Failed to open macOS privacy settings: {err}"))?;
        Ok(())
    }

    #[cfg(target_os = "linux")]
    {
        Err(format!(
            "Open your desktop privacy settings manually and verify portal/PipeWire services are running for {target} access."
        ))
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("Opening media permission settings is not supported on this platform.".into())
    }
}

// Linux runs on Chromium (CEF): CEF helper processes start through this entry point.
#[cfg_attr(target_os = "linux", tauri_runtime_cef::cef_entry_point)]
fn main() {
    // Dev-only convenience: auto-allow media permissions on Windows WebView2.
    // Never enable in production builds.
    #[cfg(all(target_os = "windows", debug_assertions))]
    std::env::set_var(
        "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
        "--use-fake-ui-for-media-stream",
    );

    let builder = tauri::Builder::default();
    #[cfg(not(target_os = "linux"))]
    let builder = builder.runtime(tauri_runtime_wry::Wry::default());
    // The window library also reads the keyboard and mouse as raw input while its window is
    // focused, and Windows then stops calling this process's own keyboard hook, so push-to-talk
    // and the microphone shortcut (input_hook/windows.rs) worked only behind other windows.
    // Nothing here uses those raw events: `Always` filters them out and unregisters raw input.
    #[cfg(target_os = "windows")]
    let builder = builder.device_event_filter(tauri::DeviceEventFilter::Always);
    // System WebKitGTK builds ship without WebRTC, so Linux uses the Chromium runtime.
    #[cfg(target_os = "linux")]
    let builder = {
        use tauri::webview::{PermissionKind, PermissionResponse};
        builder
            // Chromium can add the system's sound to a screen share on Linux through a PulseAudio
            // (or PipeWire-Pulse) loopback, but the feature is off by default; it is what offers
            // "Share system audio" for windows and the entire screen in the share picker.
            .runtime(
                tauri_runtime_cef::Cef::default()
                    .enable_features(["PulseaudioLoopbackForScreenShare"]),
            )
            // CEF calls this on its UI thread: it must not block, so it cannot ask the webview
            // for its URL (that waits on the same thread and freezes the app). The main window
            // only loads the app's own origin (external links open in the system browser), and
            // Chromium's default permissions policy keeps cross-origin frames from using the
            // microphone or camera, so these requests come from the app itself.
            .on_permission_request(|_webview, kind| match kind {
                PermissionKind::Microphone | PermissionKind::Camera => PermissionResponse::Allow,
                _ => PermissionResponse::Default,
            })
    };
    let mut builder = builder
        .manage(DesktopRuntimeState::default())
        .manage(notifications::NotificationTargets::default())
        .manage(input_hook::InputHookState::default())
        .manage(app_exit::ExitState::default())
        .invoke_handler(tauri::generate_handler![
            desktop_set_minimize_to_tray_on_close,
            desktop_prepare_for_update_install,
            desktop_take_pending_deep_links,
            desktop_update_unread_feedback,
            desktop_open_media_permission_settings,
            desktop_refocus_webview_keyboard,
            desktop_update_channel,
            custom_server::desktop_custom_server,
            custom_server::desktop_probe_custom_server,
            custom_server::desktop_set_custom_server,
            notifications::desktop_show_notification,
            input_hook::desktop_set_input_bindings,
            app_exit::desktop_ready_to_quit,
            app_exit::desktop_install_update_on_quit,
            #[cfg(target_os = "windows")]
            share_bar::desktop_show_share_bar,
            #[cfg(target_os = "windows")]
            share_bar::desktop_close_share_bar,
            #[cfg(target_os = "windows")]
            share_bar::desktop_share_bar_ready,
            #[cfg(target_os = "windows")]
            share_bar::desktop_share_bar_stop
        ]);
    #[cfg(target_os = "windows")]
    {
        builder = builder.manage(share_bar::ShareBarState::default());
    }

    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        use tauri::menu::{Menu, MenuItem};
        use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
        use tauri::WindowEvent;
        use tauri::{Emitter, Manager};

        builder = builder
            // Register single-instance handling before the other desktop plugins so an OAuth
            // protocol launch cannot race the webview's JavaScript listener during startup.
            .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
                let deep_link = args
                    .iter()
                    .find(|arg| arg.starts_with("voxpery://auth/"))
                    .cloned();
                let is_startup_instance = args.iter().any(|arg| arg == "--autostart");

                if deep_link.is_some() || !is_startup_instance {
                    show_main_window(app);
                }

                if let Some(url) = deep_link {
                    if let Ok(mut pending) =
                        app.state::<DesktopRuntimeState>().pending_deep_links.lock()
                    {
                        if !pending.contains(&url) {
                            pending.push(url.clone());
                        }
                    }
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.emit("custom-deep-link", url);
                    }
                }
            }))
            .plugin(tauri_plugin_http::init())
            .plugin(secure_storage::init())
            .plugin(tauri_plugin_opener::init())
            .plugin(tauri_plugin_notification::init())
            .plugin(tauri_plugin_process::init())
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_deep_link::init())
            .plugin(
                tauri_plugin_window_state::Builder::default()
                    .with_state_flags(window_state_flags())
                    // Not the screen share bar, which places itself.
                    .with_filter(|label| label == "main")
                    .build(),
            )
            .setup(|app| {
                if let Ok(dir) = app.path().app_log_dir() {
                    app_log::start(dir);
                    #[cfg(target_os = "windows")]
                    app_log::watch_main_thread(app.handle().clone());
                }
                notifications::register_click_handler(app.handle());
                // The main window is created here (config `create: false`) so a custom server
                // can extend its CSP and API base before the app's scripts run.
                let custom = custom_server::load(app.handle());
                if let Some(server) = &custom {
                    app.add_capability(
                        tauri::ipc::CapabilityBuilder::new("custom-server")
                            .window("main")
                            .permission_scoped(
                                "http:default",
                                vec![serde_json::json!({ "url": format!("{}/**", server.api_origin) })],
                                Vec::<serde_json::Value>::new(),
                            ),
                    )?;
                }
                app.manage(custom_server::ActiveServer(custom.clone()));
                let main_config = app
                    .config()
                    .app
                    .windows
                    .iter()
                    .find(|window| window.label == "main")
                    .cloned()
                    .ok_or("main window configuration is missing")?;
                let mut main_builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &main_config)?;
                #[cfg(target_os = "windows")]
                {
                    main_builder = main_builder.additional_browser_args(WEBVIEW2_ARGS);
                }
                if let Some(server) = custom {
                    main_builder = main_builder
                        .initialization_script(custom_server::initialization_script(&server))
                        .on_web_resource_request(move |_request, response| {
                            let extended = response
                                .headers()
                                .get("Content-Security-Policy")
                                .and_then(|value| value.to_str().ok())
                                .map(|csp| custom_server::extend_csp(csp, &server));
                            if let Some(Ok(value)) = extended.map(|csp| tauri::http::HeaderValue::from_str(&csp)) {
                                response.headers_mut().insert("Content-Security-Policy", value);
                            }
                        });
                }
                main_builder.build()?;

                app.handle().plugin(tauri_plugin_autostart::init(
                    tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                    Some(vec!["--autostart"]),
                ))?;

                // System tray: icon + menu (Show, Quit)
                let show_i = MenuItem::with_id(app, "show", "Show Voxpery", true, None::<&str>)?;
                let quit_i = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
                let menu = Menu::with_items(app, &[&show_i, &quit_i])?;
                let tray = TrayIconBuilder::with_id("main-tray")
                    .icon(
                        make_base_tray_icon(false)
                            .unwrap_or_else(|| app.default_window_icon().unwrap().clone()),
                    )
                    .menu(&menu)
                    .tooltip("Voxpery")
                    .show_menu_on_left_click(true)
                    .on_menu_event(move |app, event| match event.id.as_ref() {
                        "show" => {
                            show_main_window(app);
                        }
                        "quit" => {
                            app_exit::leave_voice_then(app, app_exit::ExitAction::Quit);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            let app = tray.app_handle();
                            show_main_window(app);
                        }
                    })
                    .build(app);
                #[cfg(target_os = "linux")]
                {
                    app.state::<DesktopRuntimeState>()
                        .tray_available
                        .store(tray.is_ok(), Ordering::Relaxed);
                    if tray.is_err() {
                        eprintln!("Voxpery tray is unavailable; the window remains accessible from the taskbar");
                    }
                }
                #[cfg(not(target_os = "linux"))]
                let _tray = tray?;

                // Close behavior is user-controlled. Default matches typical chat apps and keeps
                // the app in the tray until the user disables it from settings.
                if let Some(main_win) = app.get_webview_window("main") {
                    if take_update_relaunch_marker(app.handle()) {
                        // Back from an update the user started: bring the window to the front.
                        show_main_window(app.handle());
                    } else if is_autostart_launch() {
                        #[cfg(target_os = "linux")]
                        {
                            if app.state::<DesktopRuntimeState>().tray_available.load(Ordering::Relaxed) {
                                let _ = main_win.set_skip_taskbar(true);
                                let _ = main_win.hide();
                            } else {
                                let _ = main_win.minimize();
                            }
                        }
                        #[cfg(not(target_os = "linux"))]
                        {
                            let _ = main_win.set_skip_taskbar(true);
                            let _ = main_win.hide();
                        }
                        #[cfg(target_os = "windows")]
                        webview_visibility::set_page_visible(&main_win, false);
                    }

                    let main_win_clone = main_win.clone();
                    let app_handle = app.handle().clone();
                    main_win.on_window_event(move |event| match event {
                        WindowEvent::CloseRequested { api, .. } => {
                            let state = app_handle.state::<DesktopRuntimeState>();
                            let allow_close = state.allow_close_for_update.load(Ordering::Relaxed);
                            let minimize_to_tray =
                                state.minimize_to_tray_on_close.load(Ordering::Relaxed);

                            if allow_close || app_handle.state::<app_exit::ExitState>().is_exiting() {
                                return;
                            }
                            api.prevent_close();
                            if !minimize_to_tray {
                                app_exit::leave_voice_then(&app_handle, app_exit::ExitAction::Quit);
                                return;
                            }
                            // On Linux, hide the window so the tray icon is the way back, like
                            // on the other platforms. Minimizing is not enough: tiling Wayland
                            // compositors (Hyprland, sway) have no minimized state, so the window
                            // would just stay on screen and the close would appear to do nothing.
                            // Fall back to minimize only when no tray was created, so the window
                            // is still recoverable from the taskbar on desktops without a tray host.
                            #[cfg(target_os = "linux")]
                            {
                                if state.tray_available.load(Ordering::Relaxed) {
                                    let _ = main_win_clone.set_skip_taskbar(true);
                                    let _ = main_win_clone.hide();
                                } else {
                                    let _ = main_win_clone.minimize();
                                }
                            }
                            #[cfg(not(target_os = "linux"))]
                            let _ = main_win_clone.hide();
                            #[cfg(target_os = "windows")]
                            webview_visibility::set_page_visible(&main_win_clone, false);
                        }
                        // WebView2 does not notice a minimized window on its own (see
                        // webview_visibility.rs); minimizing and restoring arrive as resizes.
                        // The app ends with its last window.
                        #[cfg(target_os = "windows")]
                        WindowEvent::Destroyed => share_bar::destroy(&app_handle),
                        #[cfg(target_os = "windows")]
                        WindowEvent::Resized(_) | WindowEvent::Focused(true) => {
                            webview_visibility::sync_with_window(&main_win_clone);
                        }
                        // CEF on Linux can leave X11 keyboard focus outside the browser after
                        // the window is shown or reactivated; typing then never reaches the page.
                        #[cfg(target_os = "linux")]
                        WindowEvent::Focused(true) => {
                            linux_focus::focus_webview_keyboard(&main_win_clone);
                        }
                        _ => {}
                    });
                }

                Ok(())
            });
    }

    let context = tauri::generate_context!();
    let app = builder
        .build(context)
        .expect("error while building Voxpery");
    app.run(|app, event| {
        // On Linux, CEF hands a deep link from a second launch to this instance as `Opened`
        // (the single-instance callback never sees it); macOS delivers deep links the same
        // way. The webview receives the URL through the deep-link plugin; bring it forward.
        if let tauri::RunEvent::Opened { urls } = &event {
            if urls.iter().any(|url| url.scheme() == "voxpery") {
                show_main_window(app);
            }
        }
    });
}

#[cfg(test)]
mod update_relaunch_tests {
    use super::{is_fresh_update_marker, UPDATE_RELAUNCH_MAX_AGE_SECS};

    #[test]
    fn only_a_recent_marker_shows_the_window_after_an_update() {
        let now = 1_800_000_000;
        assert!(is_fresh_update_marker(&now.to_string(), now));
        assert!(is_fresh_update_marker(&format!("{}\n", now - 60), now));
        assert!(is_fresh_update_marker(
            &(now - UPDATE_RELAUNCH_MAX_AGE_SECS).to_string(),
            now
        ));
        // A marker left by an update that never relaunched must not affect a later login.
        assert!(!is_fresh_update_marker(
            &(now - UPDATE_RELAUNCH_MAX_AGE_SECS - 1).to_string(),
            now
        ));
        assert!(!is_fresh_update_marker(&(now + 5).to_string(), now));
        assert!(!is_fresh_update_marker("garbage", now));
    }
}

#[cfg(test)]
mod icon_tests {
    use super::{make_base_tray_icon, make_unread_overlay_icon, make_unread_tray_icon};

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
        let icon = make_base_tray_icon(false).expect("embedded tray PNG must decode");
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
        let base = make_base_tray_icon(false).unwrap();
        let alternate = make_base_tray_icon(true).unwrap();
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
        let unread = make_unread_tray_icon(false).unwrap();
        assert_eq!(
            (unread.width(), unread.height()),
            (base.width(), base.height())
        );
        assert_ne!(unread.rgba(), base.rgba());
    }

    #[test]
    fn windows_ico_includes_small_dpi_frames_and_original_large_artwork() {
        let ico = include_bytes!("../icons/icon.ico");
        assert_eq!(u16::from_le_bytes([ico[2], ico[3]]), 1);
        let count = u16::from_le_bytes([ico[4], ico[5]]) as usize;
        let sizes: Vec<_> = (0..count)
            .map(|index| {
                let entry = 6 + index * 16;
                assert_eq!(ico[entry], ico[entry + 1]);
                let size = if ico[entry] == 0 {
                    256
                } else {
                    ico[entry] as u32
                };
                let start =
                    u32::from_le_bytes(ico[entry + 12..entry + 16].try_into().unwrap()) as usize;
                let length =
                    u32::from_le_bytes(ico[entry + 8..entry + 12].try_into().unwrap()) as usize;
                let png = &ico[start..start + length];
                let decoded = image::load_from_memory(png)
                    .expect("ICO PNG frame must decode")
                    .to_rgba8();
                assert_eq!(decoded.dimensions(), (size, size));
                assert!(
                    decoded.pixels().filter(|p| p[3] > 200).count() > (size * size / 3) as usize
                );
                if size == 32 {
                    assert_eq!(png, include_bytes!("../icons/32x32.png"));
                }
                size
            })
            .collect();
        assert_eq!(sizes, [16, 20, 24, 32, 40, 48, 64, 256]);
    }
}

#[cfg(test)]
mod ipc_access_tests {
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{get_ipc_response, mock_builder, INVOKE_KEY};
    use tauri::webview::InvokeRequest;

    fn request(cmd: &str, frame_url: &str) -> InvokeRequest {
        InvokeRequest {
            cmd: cmd.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: frame_url.parse().unwrap(),
            body: InvokeBody::default(),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        }
    }

    #[test]
    fn app_commands_answer_only_the_bundled_app() {
        let app = mock_builder()
            .invoke_handler(tauri::generate_handler![
                crate::custom_server::desktop_custom_server,
                crate::custom_server::desktop_set_custom_server
            ])
            .manage(crate::custom_server::ActiveServer(None))
            .build(tauri::generate_context!(test = true))
            .expect("the test app builds");
        let main = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();

        // The bundled app (`tauri://localhost` in the mock runtime) may call its commands.
        assert!(get_ipc_response(
            &main,
            request("desktop_custom_server", "tauri://localhost/")
        )
        .is_ok());

        // A remote page inside the window, such as a custom server's captcha frame, may not.
        for frame in [
            "https://chat.example.org/api/auth/captcha-frame",
            "https://api.voxpery.com/api/auth/captcha-frame",
        ] {
            for cmd in ["desktop_custom_server", "desktop_set_custom_server"] {
                assert!(
                    get_ipc_response(&main, request(cmd, frame)).is_err(),
                    "{cmd} must be refused for {frame}"
                );
            }
        }

        // The screen share bar has a window of its own and may not use the main window's commands.
        let share_bar = tauri::WebviewWindowBuilder::new(&app, "share-bar", Default::default())
            .build()
            .unwrap();
        for cmd in ["desktop_custom_server", "desktop_set_custom_server"] {
            assert!(get_ipc_response(&share_bar, request(cmd, "tauri://localhost/")).is_err());
        }
    }
}

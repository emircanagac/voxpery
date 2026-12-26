//! A small local log for faults that leave no other trace: panics, a window that stops answering,
//! and what happened just before (app start, screen share bar).
//!
//! The file stays on this computer and is never sent anywhere. It holds no messages, names, keys
//! or addresses: a panic is written with its place in the code, without values it carried.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

const FILE_NAME: &str = "voxpery.log";
const OLD_FILE_NAME: &str = "voxpery.old.log";
/// At this size the file becomes the old one, so both together stay under twice this.
const MAX_FILE_BYTES: u64 = 128 * 1024;
const MAX_LINE_CHARS: usize = 400;

static LOG_DIR: OnceLock<PathBuf> = OnceLock::new();

/// Starts writing to `dir`, and records every panic from here on.
pub fn start(dir: PathBuf) {
    if fs::create_dir_all(&dir).is_err() || LOG_DIR.set(dir).is_err() {
        return;
    }
    let report = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let place = info
            .location()
            .map(|place| format!("{}:{}", short_path(place.file()), place.line()))
            .unwrap_or_default();
        let thread = std::thread::current();
        write(&format!(
            "panic in thread {} at {place}: {}",
            thread.name().unwrap_or("unnamed"),
            without_values(info.payload_as_str().unwrap_or("unknown"))
        ));
        report(info);
    }));
    write(&format!(
        "Voxpery {} started on {} {}",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH
    ));
}

/// Adds a line. Must not be given anything the user wrote or any secret.
pub fn write(message: &str) {
    if let Some(dir) = LOG_DIR.get() {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|since| since.as_secs())
            .unwrap_or_default();
        // Without the file the app works as before.
        let _ = append(dir, now, message);
    }
}

fn append(dir: &Path, now: u64, message: &str) -> std::io::Result<()> {
    let path = dir.join(FILE_NAME);
    if fs::metadata(&path).is_ok_and(|file| file.len() >= MAX_FILE_BYTES) {
        fs::rename(&path, dir.join(OLD_FILE_NAME))?;
    }
    let line: String = message
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(MAX_LINE_CHARS)
        .collect();
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    file.write_all(format!("{} {line}\n", utc_time(now)).as_bytes())
}

/// The path from the crate on: the start of it can name the user who built the app.
fn short_path(path: &str) -> &str {
    let mut from = path.len();
    for _ in 0..3 {
        match path[..from].rfind(['/', '\\']) {
            Some(index) => from = index,
            None => return path,
        }
    }
    &path[from + 1..]
}

/// `unwrap` and `expect` end their message with the error itself, which can name a file or address.
fn without_values(message: &str) -> &str {
    message.split_once(": ").map_or(message, |(what, _)| what)
}

/// Seconds since 1970 as `2026-12-25T21:07:09Z`.
fn utc_time(seconds: u64) -> String {
    let days = (seconds / 86_400) as i64;
    let time = seconds % 86_400;
    // Days to a calendar date, counted in 400-year cycles that start on 1 March.
    let shifted = days + 719_468;
    let cycle = shifted.div_euclid(146_097);
    let day_of_cycle = shifted.rem_euclid(146_097);
    let year_of_cycle = (day_of_cycle - day_of_cycle / 1_460 + day_of_cycle / 36_524
        - day_of_cycle / 146_096)
        / 365;
    let day_of_year =
        day_of_cycle - (365 * year_of_cycle + year_of_cycle / 4 - year_of_cycle / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 {
        shifted_month + 3
    } else {
        shifted_month - 9
    };
    let year = year_of_cycle + cycle * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        time / 3_600,
        time / 60 % 60,
        time % 60
    )
}

/// Notes when the window stops answering and when it answers again. Windows then shows the app
/// as "not responding", and without this nothing tells what happened before.
#[cfg(target_os = "windows")]
pub fn watch_main_thread(app: tauri::AppHandle) {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Duration;
    use tauri::Manager;

    const CHECK_EVERY: Duration = Duration::from_secs(5);
    /// Checks without an answer. Counted instead of timed, so a computer that slept is no freeze.
    const FROZEN_AFTER: u32 = 2;

    let _ = std::thread::Builder::new()
        .name("voxpery-watchdog".into())
        .spawn(move || {
            let answered = Arc::new(AtomicBool::new(true));
            let mut missed = 0;
            loop {
                if answered.swap(false, Ordering::AcqRel) {
                    if missed >= FROZEN_AFTER {
                        write("the main window answers again");
                    }
                    missed = 0;
                    let reply = answered.clone();
                    let asked =
                        app.run_on_main_thread(move || reply.store(true, Ordering::Release));
                    if asked.is_err() {
                        return;
                    }
                } else {
                    missed += 1;
                    if missed == FROZEN_AFTER {
                        write("the main window has not answered for 10 seconds");
                    }
                }
                std::thread::sleep(CHECK_EVERY);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_log_small_and_one_line_per_entry() {
        let dir = std::env::temp_dir().join(format!("voxpery-log-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        append(&dir, 0, "first\nline").unwrap();
        let written = fs::read_to_string(dir.join(FILE_NAME)).unwrap();
        assert_eq!(written, "1970-01-01T00:00:00Z first line\n");
        for _ in 0..1_000 {
            append(&dir, 0, &"x".repeat(1_000)).unwrap();
        }
        let size = |name| fs::metadata(dir.join(name)).unwrap().len();
        assert!(size(FILE_NAME) < MAX_FILE_BYTES + 1_000);
        assert!(size(OLD_FILE_NAME) < MAX_FILE_BYTES + 1_000);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn writes_the_time_in_utc() {
        assert_eq!(utc_time(951_827_696), "2000-02-29T12:34:56Z");
        assert_eq!(utc_time(1_798_239_600), "2026-12-25T23:00:00Z");
        assert_eq!(utc_time(1_798_761_599), "2026-12-31T23:59:59Z");
    }

    #[test]
    fn leaves_out_values_and_user_names() {
        assert_eq!(
            without_values("called `Result::unwrap()` on an `Err` value: C:\\Users\\ada\\key"),
            "called `Result::unwrap()` on an `Err` value"
        );
        assert_eq!(
            short_path("C:\\Users\\ada\\.cargo\\registry\\tao-0.38\\src\\window.rs"),
            "tao-0.38\\src\\window.rs"
        );
        assert_eq!(short_path("src/main.rs"), "src/main.rs");
    }
}

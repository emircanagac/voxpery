//! The names of uploaded files as people see them.

use std::borrow::Cow;

/// Characters that are never part of a name people read: line breaks and other control
/// characters, and those that draw nothing or turn the text around, so that `photo<RLO>gpj.zip`
/// looks like `photopiz.jpg`. The joiners stay: Persian words, some Indian scripts and combined
/// emoji need them, and they change no order. Arabic and Hebrew letters carry their own direction.
fn is_misleading(c: char) -> bool {
    c.is_control()
        || matches!(c,
            '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}'..='\u{1160}' | '\u{17b4}'..='\u{17b5}'
            | '\u{180b}'..='\u{180f}' | '\u{200b}' | '\u{200e}'..='\u{200f}'
            | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{3164}' | '\u{feff}'
            | '\u{ffa0}' | '\u{fff0}'..='\u{fffb}' | '\u{e0000}'..='\u{e001f}')
}

/// The name without characters that hide or reorder others. Used when a file arrives and again
/// when a message is shown, for files sent before the check at arrival existed.
pub fn readable_file_name(name: &str) -> Cow<'_, str> {
    if !name.contains(is_misleading) {
        return Cow::Borrowed(name);
    }
    let cleaned: String = name.chars().filter(|c| !is_misleading(*c)).collect();
    if cleaned.trim().is_empty() {
        return Cow::Borrowed("file");
    }
    Cow::Owned(cleaned)
}

#[cfg(test)]
mod tests {
    use super::readable_file_name;

    #[test]
    fn names_cannot_hide_their_real_ending() {
        for (sent, shown) in [
            ("foto\u{202e}gpj.zip", "fotogpj.zip"),
            ("a\u{2066}b\u{2069}.txt", "ab.txt"),
            ("setup.e\u{200b}xe", "setup.exe"),
            ("line\nbreak\u{0}.txt", "linebreak.txt"),
            ("\u{202e}\u{200b}", "file"),
        ] {
            assert_eq!(readable_file_name(sent), shown, "{sent:?}");
        }
    }

    #[test]
    fn names_in_every_script_stay_as_they_are() {
        for name in [
            "tatil fotoğrafı.jpg",
            "صورة العائلة.png",
            "תמונה משפחתית.pdf",
            "می\u{200c}خواهم.txt",
            "👨‍👩‍👧 ❤️.png",
            "写真　2026.heic",
        ] {
            assert_eq!(readable_file_name(name), name);
        }
    }
}

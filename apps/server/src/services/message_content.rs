/// Where a message is stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MessageSource {
    Channel,
    DirectMessage,
}

pub const MAX_MESSAGE_CHARACTERS: usize = 4000;

pub fn exceeds_message_limit(content: &str) -> bool {
    content.len() > MAX_MESSAGE_CHARACTERS * 4 || content.chars().count() > MAX_MESSAGE_CHARACTERS
}

/// Whether a name or message shows anything: spaces, control characters and characters that draw
/// nothing (a zero-width space, a joiner on its own, a direction mark) do not count.
pub fn has_visible_text(text: &str) -> bool {
    text.chars().any(|c| {
        !(c.is_whitespace()
            || c.is_control()
            || matches!(c,
                '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}'..='\u{1160}' | '\u{17b4}'..='\u{17b5}'
                | '\u{180b}'..='\u{180f}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}'
                | '\u{2060}'..='\u{206f}' | '\u{2800}' | '\u{3164}' | '\u{fe00}'..='\u{fe0f}'
                | '\u{feff}' | '\u{ffa0}' | '\u{fff0}'..='\u{fffb}' | '\u{1bca0}'..='\u{1bca3}'
                | '\u{1d173}'..='\u{1d17a}' | '\u{e0000}'..='\u{e0fff}'))
    })
}

#[cfg(test)]
mod tests {
    use super::{exceeds_message_limit, has_visible_text};

    #[test]
    fn text_that_draws_nothing_is_not_visible() {
        for blank in [
            "",
            " \n\t",
            "\u{200b}",
            "\u{200d}\u{fe0f}",
            "\u{2800} \u{3164}",
            "\u{202e}",
        ] {
            assert!(!has_visible_text(blank), "{blank:?}");
        }
        for shown in ["a", "\u{200b}a", "👨‍👩‍👧", "❤️", ".", "ğ", "日本"] {
            assert!(has_visible_text(shown), "{shown:?}");
        }
    }

    #[test]
    fn counts_unicode_characters_instead_of_utf8_bytes() {
        assert!(!exceeds_message_limit(&"😀".repeat(4000)));
        assert!(exceeds_message_limit(&"😀".repeat(4001)));
        assert!(exceeds_message_limit(&"a".repeat(4001)));
    }
}

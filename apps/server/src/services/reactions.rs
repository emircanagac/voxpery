//! What may be put under a message as a reaction, in server channels and direct messages alike.

use unicode_properties::{emoji::EmojiStatus, UnicodeEmoji};

use crate::errors::AppError;

/// Longer than every emoji there is: two people kissing, both with a skin tone, take ten.
const MAX_REACTION_CHARS: usize = 16;

const JOINER: char = '\u{200d}';
const EMOJI_STYLE: char = '\u{fe0f}';
const KEYCAP: char = '\u{20e3}';
const TAG_END: char = '\u{e007f}';

/// The emoji of a new reaction. Clients only offer emoji, but the request could carry any text,
/// which everybody in the channel would see without passing AutoMod.
pub fn reaction_to_add(raw: &str) -> Result<String, AppError> {
    let emoji = reaction_to_remove(raw)?;
    if !is_single_emoji(&emoji) {
        return Err(AppError::Validation(
            "Only an emoji can be used as a reaction".into(),
        ));
    }
    Ok(emoji)
}

/// The reaction to take back. Reactions from before the check above can hold other text, and
/// whoever added them must still be able to remove them.
pub fn reaction_to_remove(raw: &str) -> Result<String, AppError> {
    let emoji = raw.trim();
    if emoji.is_empty() {
        return Err(AppError::Validation("Emoji is required".into()));
    }
    if emoji.chars().count() > MAX_REACTION_CHARS {
        return Err(AppError::Validation("Emoji is too long".into()));
    }
    if emoji.chars().any(char::is_whitespace) {
        return Err(AppError::Validation("Emoji cannot include spaces".into()));
    }
    Ok(emoji.to_string())
}

/// Whether the text is exactly one emoji: a flag, a keycap, or one or more pictures joined into
/// one, each with an optional skin tone, emoji style or tag (UTS #51).
fn is_single_emoji(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    if let [first, second] = chars[..] {
        if is_regional_indicator(first) && is_regional_indicator(second) {
            return true;
        }
    }
    if let [key, rest @ ..] = &chars[..] {
        if key.is_ascii_digit() || matches!(key, '#' | '*') {
            return matches!(rest, [KEYCAP] | [EMOJI_STYLE, KEYCAP]);
        }
    }
    chars.split(|c| *c == JOINER).all(is_emoji_element)
}

fn is_emoji_element(chars: &[char]) -> bool {
    let Some((picture, mut rest)) = chars.split_first() else {
        return false;
    };
    if !is_picture(*picture) {
        return false;
    }
    if let [next, after @ ..] = rest {
        if *next == EMOJI_STYLE || is_skin_tone(*next) {
            rest = after;
        }
    }
    match rest {
        [] => true,
        // The flags of England, Scotland and Wales: a black flag that spells the region.
        [tags @ .., TAG_END] => {
            !tags.is_empty() && tags.iter().all(|c| matches!(c, '\u{e0020}'..='\u{e007e}'))
        }
        _ => false,
    }
}

/// A character that is an emoji of its own. Digits and flag letters only become one with others.
fn is_picture(c: char) -> bool {
    c.is_emoji_char()
        && !is_regional_indicator(c)
        && c.emoji_status() != EmojiStatus::EmojiOtherAndEmojiComponent
}

fn is_regional_indicator(c: char) -> bool {
    matches!(c, '\u{1f1e6}'..='\u{1f1ff}')
}

fn is_skin_tone(c: char) -> bool {
    matches!(c, '\u{1f3fb}'..='\u{1f3ff}')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_kind_of_emoji_is_a_reaction() {
        for emoji in [
            "👍",
            "👍🏽",
            "❤",
            "❤️",
            "☺️",
            "#️⃣",
            "7⃣",
            "🇹🇷",
            "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
            "🏳️‍🌈",
            "👨‍👩‍👧‍👦",
            "👩🏻‍❤️‍💋‍👨🏿",
            "🧑🏽‍💻",
            "🕵️‍♀️",
            "©️",
            "🫠",
            "🏽",
        ] {
            assert_eq!(
                reaction_to_add(&format!(" {emoji} ")).unwrap(),
                emoji,
                "{emoji:?}"
            );
        }
    }

    #[test]
    fn text_and_invisible_characters_are_refused_but_can_be_taken_back() {
        for text in [
            "SALAK",
            "a",
            "1",
            "#",
            "\u{200b}",
            "\u{200d}",
            "\u{fe0f}",
            "👍👍",
            "👍a",
            "a👍",
            "👍\u{200b}",
            "👍\u{200d}",
            "👍\u{202e}",
            "👍🏽🏽",
            "👍\u{e0061}",
            "👍\u{e007f}",
            "🇹",
            "🇹🇷🇹",
            "12\u{20e3}",
            "→x",
        ] {
            assert!(reaction_to_add(text).is_err(), "{text:?}");
            assert_eq!(reaction_to_remove(text).unwrap(), text, "{text:?}");
        }
        for nothing in ["", "  ", "👍 👍", "👍👍👍👍👍👍👍👍👍👍👍👍👍👍👍👍👍"]
        {
            assert!(reaction_to_add(nothing).is_err(), "{nothing:?}");
            assert!(reaction_to_remove(nothing).is_err(), "{nothing:?}");
        }
    }
}

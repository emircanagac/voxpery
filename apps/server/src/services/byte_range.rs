//! The `Range` request header, for files that a player reads and seeks in parts.

/// Part of a file, both ends included.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
}

impl ByteRange {
    pub fn length(self) -> u64 {
        self.end - self.start + 1
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum RequestedRange {
    /// No range, or one this server does not follow (several parts, another unit): send it all.
    Whole,
    Part(ByteRange),
    /// The part starts after the end of the file.
    Unsatisfiable,
}

/// Reads a `Range` header for a file of `size` bytes, as RFC 9110 section 14 asks.
pub fn parse(header: Option<&str>, size: u64) -> RequestedRange {
    let Some((first, last)) = header
        .and_then(|value| value.trim().strip_prefix("bytes="))
        .and_then(|value| value.split_once('-'))
    else {
        return RequestedRange::Whole;
    };
    let digits = |text: &str| -> Option<u64> {
        text.bytes()
            .all(|byte| byte.is_ascii_digit())
            .then(|| text.parse().ok())
            .flatten()
    };
    let (start, end) = match (first.trim(), last.trim()) {
        ("", last) => match digits(last) {
            // The last bytes of the file.
            Some(0) => return RequestedRange::Unsatisfiable,
            Some(count) => (size.saturating_sub(count), u64::MAX),
            None => return RequestedRange::Whole,
        },
        (first, "") => match digits(first) {
            Some(start) => (start, u64::MAX),
            None => return RequestedRange::Whole,
        },
        (first, last) => match (digits(first), digits(last)) {
            (Some(start), Some(end)) if start <= end => (start, end),
            _ => return RequestedRange::Whole,
        },
    };
    if start >= size {
        return RequestedRange::Unsatisfiable;
    }
    RequestedRange::Part(ByteRange {
        start,
        end: end.min(size - 1),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_ranges_players_send() {
        let part = |start, end| RequestedRange::Part(ByteRange { start, end });
        for (header, expected) in [
            (None, RequestedRange::Whole),
            (Some("bytes=0-"), part(0, 99)),
            (Some("bytes=0-1"), part(0, 1)),
            (Some("bytes=40-59"), part(40, 59)),
            (Some("bytes=90-500"), part(90, 99)),
            (Some("bytes=-10"), part(90, 99)),
            (Some("bytes=-500"), part(0, 99)),
            (Some("bytes=100-"), RequestedRange::Unsatisfiable),
            (Some("bytes=-0"), RequestedRange::Unsatisfiable),
            (Some("bytes=0-1,5-6"), RequestedRange::Whole),
            (Some("bytes=9-3"), RequestedRange::Whole),
            (Some("bytes=+1-3"), RequestedRange::Whole),
            (Some("bytes=-"), RequestedRange::Whole),
            (Some("items=0-1"), RequestedRange::Whole),
        ] {
            assert_eq!(parse(header, 100), expected, "{header:?}");
        }
        assert_eq!(parse(Some("bytes=0-"), 0), RequestedRange::Unsatisfiable);
        assert_eq!(ByteRange { start: 40, end: 59 }.length(), 20);
    }
}

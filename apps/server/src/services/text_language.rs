//! The languages the server writes its own texts in: emails and the pages it renders itself.
//! Everything inside the app is translated by the app.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextLanguage {
    English,
    Turkish,
}

impl TextLanguage {
    /// The language a client names; English when it names none we write in.
    pub fn from_code(code: Option<&str>) -> Self {
        code.and_then(Self::known).unwrap_or(Self::English)
    }

    /// The first language of an `Accept-Language` header we write in, or English.
    pub fn from_accept_language(header: &str) -> Self {
        header
            .split(',')
            .filter_map(|entry| entry.split([';', '-']).next())
            .find_map(|code| Self::known(&code.trim().to_ascii_lowercase()))
            .unwrap_or(Self::English)
    }

    pub fn code(self) -> &'static str {
        match self {
            Self::English => "en",
            Self::Turkish => "tr",
        }
    }

    fn known(code: &str) -> Option<Self> {
        match code {
            "en" => Some(Self::English),
            "tr" => Some(Self::Turkish),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_named_language_counts_only_when_we_write_in_it() {
        assert_eq!(TextLanguage::from_code(Some("tr")), TextLanguage::Turkish);
        for code in [None, Some("en"), Some("de"), Some("<b>")] {
            assert_eq!(TextLanguage::from_code(code), TextLanguage::English);
        }
    }

    #[test]
    fn the_browser_language_is_the_first_one_we_know() {
        for (header, expected) in [
            ("tr-TR,tr;q=0.9,en-US;q=0.8", TextLanguage::Turkish),
            ("de-DE, TR;q=0.8, en;q=0.5", TextLanguage::Turkish),
            ("en-US,en;q=0.9,tr;q=0.8", TextLanguage::English),
            ("de,fr;q=0.5", TextLanguage::English),
            ("", TextLanguage::English),
        ] {
            assert_eq!(TextLanguage::from_accept_language(header), expected);
        }
    }
}

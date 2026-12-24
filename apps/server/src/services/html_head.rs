//! Reads the title and the `<meta>` tags from the start of an HTML page. A small scanner is enough
//! for that: nothing here is ever shown as HTML, and a page that is written unusually only loses
//! its card.

use encoding_rs::{Encoding, UTF_8};

#[derive(Debug, Default)]
pub struct Head {
    pub title: Option<String>,
    /// `name` or `property` in lower case, and `content`.
    metas: Vec<(String, String)>,
}

impl Head {
    pub fn meta(&self, name: &str) -> Option<&str> {
        self.metas
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, content)| content.as_str())
    }
}

/// `content_type` is the page's header; it names the character set before the page itself does.
pub fn read_head(content_type: &str, html: &[u8]) -> Head {
    let encoding = charset_after(content_type)
        .or_else(|| {
            let start = &html[..html.len().min(2048)];
            charset_after(&String::from_utf8_lossy(start).to_ascii_lowercase())
        })
        .unwrap_or(UTF_8);
    scan_head(&encoding.decode(html).0)
}

fn charset_after(text: &str) -> Option<&'static Encoding> {
    let (_, value) = text.split_once("charset=")?;
    let label: String = value
        .trim_start_matches(['"', '\'', ' '])
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':'))
        .collect();
    Encoding::for_label(label.as_bytes())
}

fn scan_head(html: &str) -> Head {
    let mut head = Head::default();
    let mut rest = html;
    while let Some(start) = rest.find('<') {
        rest = &rest[start + 1..];
        if let Some(comment) = rest.strip_prefix("!--") {
            let Some(end) = comment.find("-->") else {
                break;
            };
            rest = &comment[end + 3..];
            continue;
        }
        let name_length = rest
            .find(|c: char| !c.is_ascii_alphanumeric())
            .unwrap_or(rest.len());
        let name = rest[..name_length].to_ascii_lowercase();
        if name.is_empty() {
            // An end tag or a stray `<`.
            continue;
        }
        let (attributes, after) = read_attributes(&rest[name_length..]);
        rest = after;
        match name.as_str() {
            "meta" => {
                let value = |wanted: &str| {
                    attributes
                        .iter()
                        .find(|(name, _)| name == wanted)
                        .map(|(_, value)| value)
                };
                if let (Some(key), Some(content)) = (
                    value("property").or_else(|| value("name")),
                    value("content"),
                ) {
                    head.metas
                        .push((key.trim().to_ascii_lowercase(), content.clone()));
                }
            }
            "title" | "script" | "style" | "noscript" | "template" => {
                let end = find_end_tag(rest, &name);
                if name == "title" && head.title.is_none() {
                    head.title = Some(decode_entities(&rest[..end]));
                }
                rest = &rest[end..];
            }
            "body" => break,
            _ => {}
        }
    }
    head
}

/// Where `</name` starts, or the end of the text.
fn find_end_tag(text: &str, name: &str) -> usize {
    let mut from = 0;
    while let Some(found) = text[from..].find("</") {
        let start = from + found;
        let is_end = text
            .as_bytes()
            .get(start + 2..start + 2 + name.len())
            .is_some_and(|tag| tag.eq_ignore_ascii_case(name.as_bytes()));
        if is_end {
            return start;
        }
        from = start + 2;
    }
    text.len()
}

/// Reads the attributes of a tag; `text` starts right after the tag's name. Returns them with
/// lower-case names, and the text after the tag.
fn read_attributes(text: &str) -> (Vec<(String, String)>, &str) {
    let mut attributes = Vec::new();
    let mut rest = text;
    loop {
        rest = rest.trim_start_matches(|c: char| c.is_whitespace() || c == '/');
        if rest.is_empty() {
            return (attributes, rest);
        }
        if let Some(after) = rest.strip_prefix('>') {
            return (attributes, after);
        }
        // A `=` in front of a name belongs to the name, so this always moves forward.
        let name_end = rest
            .char_indices()
            .skip(1)
            .find(|(_, c)| c.is_whitespace() || matches!(c, '=' | '>' | '/'))
            .map_or(rest.len(), |(at, _)| at);
        let name = rest[..name_end].to_ascii_lowercase();
        rest = rest[name_end..].trim_start();
        let Some(after_equals) = rest.strip_prefix('=') else {
            attributes.push((name, String::new()));
            continue;
        };
        rest = after_equals.trim_start();
        let quote = rest.chars().next().filter(|c| matches!(c, '"' | '\''));
        let value = match quote {
            Some(quote) => {
                rest = &rest[1..];
                let end = rest.find(quote).unwrap_or(rest.len());
                let value = &rest[..end];
                rest = rest.get(end + 1..).unwrap_or_default();
                value
            }
            None => {
                let end = rest
                    .find(|c: char| c.is_whitespace() || c == '>')
                    .unwrap_or(rest.len());
                let value = &rest[..end];
                rest = &rest[end..];
                value
            }
        };
        attributes.push((name, decode_entities(value)));
    }
}

fn decode_entities(text: &str) -> String {
    let mut decoded = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find('&') {
        decoded.push_str(&rest[..start]);
        rest = &rest[start + 1..];
        // The longest name below has eight letters, the longest number (`#x10FFFF`) as well.
        let entity = rest
            .char_indices()
            .take(10)
            .find(|(_, c)| *c == ';')
            .and_then(|(end, _)| Some((entity_char(&rest[..end])?, end)));
        match entity {
            Some((c, end)) => {
                decoded.push(c);
                rest = &rest[end + 1..];
            }
            None => decoded.push('&'),
        }
    }
    decoded.push_str(rest);
    decoded
}

/// Numeric references, and the names that appear in titles of European languages.
fn entity_char(name: &str) -> Option<char> {
    if let Some(number) = name.strip_prefix('#') {
        let code = match number.strip_prefix(['x', 'X']) {
            Some(hex) => u32::from_str_radix(hex, 16).ok()?,
            None => number.parse().ok()?,
        };
        return char::from_u32(code).filter(|c| *c != '\0');
    }
    Some(match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => ' ',
        "hellip" => '…',
        "ndash" => '–',
        "mdash" => '—',
        "lsquo" => '‘',
        "rsquo" => '’',
        "ldquo" => '“',
        "rdquo" => '”',
        "laquo" => '«',
        "raquo" => '»',
        "bull" => '•',
        "middot" => '·',
        "copy" => '©',
        "reg" => '®',
        "trade" => '™',
        "euro" => '€',
        "ccedil" => 'ç',
        "Ccedil" => 'Ç',
        "gbreve" => 'ğ',
        "Gbreve" => 'Ğ',
        "imath" | "inodot" => 'ı',
        "Idot" => 'İ',
        "scedil" => 'ş',
        "Scedil" => 'Ş',
        "auml" => 'ä',
        "Auml" => 'Ä',
        "ouml" => 'ö',
        "Ouml" => 'Ö',
        "uuml" => 'ü',
        "Uuml" => 'Ü',
        "szlig" => 'ß',
        "agrave" => 'à',
        "aacute" => 'á',
        "acirc" => 'â',
        "atilde" => 'ã',
        "aring" => 'å',
        "aelig" => 'æ',
        "egrave" => 'è',
        "eacute" => 'é',
        "Eacute" => 'É',
        "ecirc" => 'ê',
        "euml" => 'ë',
        "iacute" => 'í',
        "icirc" => 'î',
        "iuml" => 'ï',
        "ntilde" => 'ñ',
        "oacute" => 'ó',
        "ocirc" => 'ô',
        "otilde" => 'õ',
        "oslash" => 'ø',
        "ugrave" => 'ù',
        "uacute" => 'ú',
        "ucirc" => 'û',
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_metas_however_they_are_written() {
        let head = scan_head(
            r#"<!doctype html><HTML><head prefix="og: x">
            <!-- <meta name="hidden" content="in a comment"> -->
            <script>var x = '<meta name="hidden" content="in a script"><title>no</title>';</script>
            <META content='He said "hi" > all' NAME="Description" />
            <meta property=og:title content=Plain><meta charset=utf-8>
            <title data-x="a>b">Caf&eacute; &lt;3 &#x1F98A; AT&T &unknown;</title>
            </head><body><meta name="hidden" content="in the body">"#,
        );
        assert_eq!(head.title.as_deref(), Some("Café <3 🦊 AT&T &unknown;"));
        assert_eq!(head.meta("description"), Some(r#"He said "hi" > all"#));
        assert_eq!(head.meta("og:title"), Some("Plain"));
        assert_eq!(head.meta("hidden"), None);
    }

    #[test]
    fn reads_the_character_set_of_the_header_or_the_page() {
        // "Işık" in Windows-1254.
        let title = b"<title>I\xfe\xfdk</title>";
        assert_eq!(
            read_head("text/html; charset=windows-1254", title)
                .title
                .as_deref(),
            Some("Işık")
        );
        let page = [&b"<meta charset=\"iso-8859-9\">"[..], title].concat();
        assert_eq!(read_head("text/html", &page).title.as_deref(), Some("Işık"));
        assert_eq!(
            read_head("text/html", "<title>Işık</title>".as_bytes())
                .title
                .as_deref(),
            Some("Işık")
        );
    }

    #[test]
    fn survives_broken_pages() {
        for html in [
            "<",
            "<meta",
            "<meta =",
            "<meta name",
            "<meta name=",
            "<meta name='x",
            "<title>never ends",
            "<!-- never ends",
            "<script>",
            "</",
            "< meta name=x content=y>",
            "<meta === content=\"&#xffffffff;&\">",
            "<ğ><title>ş</tit",
        ] {
            scan_head(html);
        }
        // Cut in the middle of a character.
        read_head("text/html", &"<title>ş".as_bytes()[..8]);
    }
}

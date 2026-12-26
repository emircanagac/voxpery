//! What Voxpery's emails say and how they look.
//!
//! Mail programs drop scripts, style sheets and SVG, and many hide pictures at first. The
//! layout is therefore made of tables with inline styles, and it reads the same without the
//! fox. Every email also goes out as plain text.
use super::html_text::escape_html;
use lettre::message::{header::ContentType, Attachment, MultiPart, SinglePart};

/// The fox at twice the size it is shown in, for sharp screens.
const FOX_PNG: &[u8] = include_bytes!("../assets/fox-email.png");
const FOX_CONTENT_ID: &str = "voxpery-fox";

/// The language an email is written in: the one the person uses the app in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EmailLanguage {
    English,
    Turkish,
}

impl EmailLanguage {
    /// The language a client names in its request; English when it names none we write in.
    pub fn from_request(code: Option<&str>) -> Self {
        match code {
            Some("tr") => Self::Turkish,
            _ => Self::English,
        }
    }

    fn code(self) -> &'static str {
        match self {
            Self::English => "en",
            Self::Turkish => "tr",
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub enum EmailKind {
    VerifyAddress,
    ResetPassword,
}

struct EmailText {
    subject: &'static str,
    heading: &'static str,
    /// The sentence after "Hi name,".
    request: &'static str,
    button: &'static str,
    not_asked: &'static str,
}

struct SharedText {
    greeting: &'static str,
    expiry: &'static str,
    fallback: &'static str,
}

fn shared_text(language: EmailLanguage) -> SharedText {
    match language {
        EmailLanguage::English => SharedText {
            greeting: "Hi",
            expiry: "The link works for 1 hour.",
            fallback: "Button not working? Open this address:",
        },
        EmailLanguage::Turkish => SharedText {
            greeting: "Merhaba",
            expiry: "Bağlantı 1 saat geçerlidir.",
            fallback: "Düğme çalışmıyor mu? Bu adresi aç:",
        },
    }
}

fn email_text(kind: EmailKind, language: EmailLanguage) -> EmailText {
    match (kind, language) {
        (EmailKind::VerifyAddress, EmailLanguage::English) => EmailText {
            subject: "Verify your Voxpery email address",
            heading: "Confirm your email",
            request: "press the button to confirm that this address is yours.",
            button: "Confirm my email",
            not_asked: "You did not ask for this? Ignore this email, nothing changes.",
        },
        (EmailKind::VerifyAddress, EmailLanguage::Turkish) => EmailText {
            subject: "Voxpery e-posta adresini doğrula",
            heading: "E-postanı doğrula",
            request: "bu adresin sana ait olduğunu doğrulamak için düğmeye bas.",
            button: "E-postamı doğrula",
            not_asked: "Bunu sen istemediysen bu e-postayı yok say, hiçbir şey değişmez.",
        },
        (EmailKind::ResetPassword, EmailLanguage::English) => EmailText {
            subject: "Reset your Voxpery password",
            heading: "Reset your password",
            request: "press the button to choose a new password.",
            button: "Choose a new password",
            not_asked: "You did not ask for this? Ignore this email, your password stays the same.",
        },
        (EmailKind::ResetPassword, EmailLanguage::Turkish) => EmailText {
            subject: "Voxpery şifreni sıfırla",
            heading: "Şifreni sıfırla",
            request: "yeni bir şifre seçmek için düğmeye bas.",
            button: "Yeni şifre seç",
            not_asked: "Bunu sen istemediysen bu e-postayı yok say, şifren aynı kalır.",
        },
    }
}

/// Mail programs turn text such as `example.com` into a link, and a username may look like
/// that. An invisible joiner after each period keeps the name plain text.
fn name_without_links(username: &str) -> String {
    username.replace('.', ".\u{2060}")
}

pub struct EmailContent {
    pub subject: &'static str,
    pub html: String,
    pub plain: String,
}

impl EmailContent {
    pub fn new(kind: EmailKind, language: EmailLanguage, username: &str, link: &str) -> Self {
        let text = email_text(kind, language);
        let shared = shared_text(language);
        let name = name_without_links(username);
        Self {
            subject: text.subject,
            html: html_body(&text, &shared, language, &escape_html(&name), link),
            plain: format!(
                "{greeting} {name},\n\n{heading}\n{link}\n\n{expiry}\n{not_asked}\n\nVoxpery\n",
                greeting = shared.greeting,
                heading = text.heading,
                expiry = shared.expiry,
                not_asked = text.not_asked,
            ),
        }
    }

    /// Plain text and HTML of the same email; the fox travels with the HTML, so nothing is
    /// loaded from a server when the email is opened.
    pub fn into_body(self) -> MultiPart {
        MultiPart::alternative()
            .singlepart(SinglePart::plain(self.plain))
            .multipart(
                MultiPart::related()
                    .singlepart(SinglePart::html(self.html))
                    .singlepart(Attachment::new_inline(FOX_CONTENT_ID.to_string()).body(
                        FOX_PNG.to_vec(),
                        ContentType::parse("image/png").expect("a valid content type"),
                    )),
            )
    }
}

fn html_body(
    text: &EmailText,
    shared: &SharedText,
    language: EmailLanguage,
    name: &str,
    link: &str,
) -> String {
    let link = escape_html(link);
    const FONT: &str = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
    format!(
        r##"<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>{subject}</title>
<style>
@media (prefers-color-scheme: dark) {{
  .page {{ background-color: #0f1320 !important; }}
  .card {{ background-color: #1a1f33 !important; }}
  .strong {{ color: #f2f4fb !important; }}
  .text {{ color: #c3c9dc !important; }}
  .line {{ border-top-color: #333a54 !important; }}
  .link {{ color: #8fb2ff !important; }}
}}
</style>
</head>
<body class="page" style="margin:0;padding:0;background-color:#edf0f7;">
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#edf0f7" style="background-color:#edf0f7;">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:480px;background-color:#ffffff;border-radius:14px;overflow:hidden;">
<tr><td align="center" bgcolor="#1b2040" style="background-color:#1b2040;padding:20px 24px;border-radius:14px 14px 0 0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding-right:10px;"><img src="cid:{cid}" width="44" height="44" alt="" style="display:block;border:0;"></td>
<td style="{FONT}font-size:21px;font-weight:700;color:#ffffff;">Voxpery</td>
</tr></table>
</td></tr>
<tr><td align="center" style="{FONT}padding:28px 28px 24px;">
<h1 class="strong" style="{FONT}margin:0 0 10px;font-size:23px;line-height:30px;font-weight:700;color:#171c2e;">{heading}</h1>
<p class="text" style="margin:0 0 22px;font-size:16px;line-height:24px;color:#4b5368;">{greeting} {name}, {request}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" bgcolor="#2d5fc9" style="background-color:#2d5fc9;border-radius:10px;">
<a href="{link}" target="_blank" style="{FONT}display:inline-block;padding:13px 32px;font-size:16px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">{button}</a>
</td>
</tr></table>
<p class="text" style="margin:16px 0 0;font-size:14px;line-height:20px;color:#5b6379;">{expiry}</p>
</td></tr>
<tr><td align="center" class="line" style="{FONT}padding:18px 28px 24px;border-top:1px solid #e1e5ee;">
<p class="text" style="margin:0;font-size:13px;line-height:20px;color:#5b6379;">{fallback}<br><a href="{link}" target="_blank" class="link" style="color:#2d5fc9;text-decoration:none;word-break:break-all;">{link}</a></p>
<p class="text" style="margin:16px 0 0;font-size:13px;line-height:20px;color:#5b6379;">{not_asked}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
"##,
        lang = language.code(),
        cid = FOX_CONTENT_ID,
        subject = text.subject,
        heading = text.heading,
        greeting = shared.greeting,
        request = text.request,
        button = text.button,
        expiry = shared.expiry,
        fallback = shared.fallback,
        not_asked = text.not_asked,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINK: &str = "https://chat.example.org/verify-email?token=abc&x=1";

    #[test]
    fn every_email_has_its_link_in_both_parts() {
        for kind in [EmailKind::VerifyAddress, EmailKind::ResetPassword] {
            for language in [EmailLanguage::English, EmailLanguage::Turkish] {
                let email = EmailContent::new(kind, language, "nova", LINK);
                let escaped = LINK.replace('&', "&amp;");
                assert_eq!(
                    email.html.matches(&format!("href=\"{escaped}\"")).count(),
                    2
                );
                assert!(email.plain.contains(LINK));
                assert!(email.html.contains("nova") && email.plain.contains("nova"));
                assert!(email.html.contains(&format!("cid:{FOX_CONTENT_ID}")));
            }
        }
    }

    #[test]
    fn the_language_comes_from_the_request_and_is_english_otherwise() {
        assert_eq!(
            EmailLanguage::from_request(Some("tr")),
            EmailLanguage::Turkish
        );
        for code in [None, Some("en"), Some("de"), Some("<b>")] {
            assert_eq!(EmailLanguage::from_request(code), EmailLanguage::English);
        }
    }

    #[test]
    fn a_username_is_neither_markup_nor_a_link() {
        let email = EmailContent::new(
            EmailKind::VerifyAddress,
            EmailLanguage::English,
            "<img src=x>evil.example",
            LINK,
        );
        assert!(!email.html.contains("<img src=x>"));
        assert!(email.html.contains("&lt;img src=x&gt;"));
        assert!(!email.html.contains("evil.example") && !email.plain.contains("evil.example"));
    }

    #[test]
    fn the_message_carries_text_html_and_the_fox() {
        let email = EmailContent::new(
            EmailKind::ResetPassword,
            EmailLanguage::Turkish,
            "nova",
            LINK,
        );
        let raw = String::from_utf8(email.into_body().formatted()).unwrap();
        for part in [
            "multipart/alternative",
            "text/plain",
            "multipart/related",
            "text/html",
            "image/png",
            "Content-ID: <voxpery-fox>",
        ] {
            assert!(raw.contains(part), "missing {part}");
        }
    }
}

//! Shared pieces of the pages the server renders in the browser: registration (Google and
//! desktop email) and the way back to the desktop app. All of them have one layout.
//!
//! Both flows bind a short-lived, path-scoped HttpOnly cookie whose secret is never stored,
//! and render the same legal acknowledgement controls.

use super::registration_page_texts::text;
use super::*;

/// Remembers the app's language while the browser goes through sign-in or registration.
const LANGUAGE_COOKIE: &str = "voxpery_page_language";

/// Keeps the language the app named when it opened the browser.
pub(super) fn language_cookie(state: &AppState, code: Option<&str>) -> Option<HeaderValue> {
    let language = TextLanguage::from_code(Some(code?));
    let cookie = pending_cookie(state, LANGUAGE_COOKIE, "/api/auth", language.code(), 1800);
    HeaderValue::from_str(&cookie).ok()
}

/// The language named by the app, else the browser's own.
pub(super) fn page_language(headers: &HeaderMap) -> TextLanguage {
    let header = |name| headers.get(name).and_then(|value| value.to_str().ok());
    let prefix = format!("{LANGUAGE_COOKIE}=");
    let named = header(header::COOKIE).and_then(|cookies| {
        cookies
            .split(';')
            .find_map(|part| part.trim().strip_prefix(&prefix))
    });
    match named {
        Some(code) => TextLanguage::from_code(Some(code)),
        None => {
            TextLanguage::from_accept_language(header(header::ACCEPT_LANGUAGE).unwrap_or_default())
        }
    }
}

pub(super) struct BrowserPage<'a> {
    pub(super) language: TextLanguage,
    pub(super) nonce: &'a str,
    /// English; shown in the page's language.
    pub(super) title: &'a str,
    pub(super) lead: &'a str,
    /// Room for two columns of fields.
    pub(super) wide: bool,
    /// Ready HTML under the title.
    pub(super) content: &'a str,
    /// Script text, run with the page's nonce.
    pub(super) script: &'a str,
}

impl BrowserPage<'_> {
    pub(super) fn html(&self) -> String {
        let title = text(self.language, self.title);
        let script = match self.script {
            "" => String::new(),
            script => format!("<script nonce=\"{}\">{script}</script>", self.nonce),
        };
        format!(
            r#"<!doctype html>
<html lang="{language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>{title} - Voxpery</title>
<style nonce="{nonce}">{style}</style></head>
<body><main{wide}><div class="fox" aria-hidden="true">{fox}</div><h1>{title}</h1><p>{lead}</p>
{content}</main>
{script}</body></html>"#,
            language = self.language.code(),
            nonce = self.nonce,
            style = include_str!("registration_pages.css"),
            wide = if self.wide { " class=\"wide\"" } else { "" },
            fox = include_str!("../assets/fox.svg"),
            lead = text(self.language, self.lead),
            content = self.content,
        )
    }
}

/// Why a form was refused, without the kind of the error before it.
pub(super) fn refusal_text(error: &AppError) -> String {
    match error {
        AppError::Validation(message) | AppError::TooManyRequests(message) => message.clone(),
        _ => error.to_string(),
    }
}

/// The message about a refused form, in the page's language.
pub(super) fn form_error(language: TextLanguage, message: Option<&str>) -> String {
    message
        .map(|message| {
            format!(
                "<p class=error role=alert>{}</p>",
                escape_html(text(language, message))
            )
        })
        .unwrap_or_default()
}

/// A new pending-registration cookie secret and the hash stored server-side.
pub(super) fn new_pending_secret() -> (String, String) {
    let secret = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let hash = BASE64URL.encode(Sha256::digest(secret.as_bytes()));
    (secret, hash)
}

pub(super) fn pending_cookie(
    state: &AppState,
    name: &str,
    path: &str,
    value: &str,
    max_age: u32,
) -> String {
    format!(
        "{name}={value}; HttpOnly; Path={path}; SameSite=Lax; Max-Age={max_age}{}",
        if state.cookie_secure { "; Secure" } else { "" }
    )
}

/// Hash of the pending-registration cookie secret, or a user-facing expiry error.
pub(super) fn pending_cookie_hash(headers: &HeaderMap, name: &str) -> Result<String, AppError> {
    let prefix = format!("{name}=");
    let secret = headers
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|cookies| {
            cookies
                .split(';')
                .find_map(|part| part.trim().strip_prefix(&prefix))
        })
        .filter(|value| value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(|| {
            AppError::Validation(
                "Registration expired. Return to Voxpery and sign in again.".into(),
            )
        })?;
    Ok(BASE64URL.encode(Sha256::digest(secret.as_bytes())))
}

/// Public web origin that serves /terms, /privacy and /kvkk. A self-hosted server's own
/// documents take their place when its operator published them.
pub(super) fn legal_links_origin(state: &AppState) -> &str {
    state
        .frontend_url
        .as_deref()
        .or_else(|| {
            state
                .cors_origins
                .iter()
                .find(|origin| origin.starts_with("https://") || origin.starts_with("http://"))
                .map(String::as_str)
        })
        .unwrap_or("http://localhost:5173")
}

/// Checkbox and hidden-version inputs for the three current legal documents.
pub(super) fn legal_acknowledgement_inputs(
    state: &AppState,
    language: TextLanguage,
    accepted: [bool; 3],
) -> String {
    let legal_origin = legal_links_origin(state);
    let documents = legal_documents();
    [
        (
            "terms_accepted",
            "terms_version",
            "terms",
            "I accept the {}",
            "Terms of Service",
            current_terms_version(),
            documents.terms_url.as_deref(),
        ),
        (
            "privacy_notice_acknowledged",
            "privacy_notice_version",
            "privacy",
            "I have read the {}",
            "Privacy Notice",
            current_privacy_notice_version(),
            documents.privacy_url.as_deref(),
        ),
        (
            "kvkk_notice_acknowledged",
            "kvkk_notice_version",
            "kvkk",
            "I have read the {}",
            "KVKK Notice",
            current_kvkk_notice_version(),
            documents.kvkk_url.as_deref(),
        ),
    ]
    .iter()
    .enumerate()
    .map(|(index, (name, version_name, path, sentence, document, version, url))| {
        let href = url.map_or_else(|| format!("{legal_origin}/{path}"), str::to_string);
        let link = format!(
            "<a href=\"{}\" target=_blank rel=noreferrer>{}</a>",
            escape_html(&href),
            text(language, document),
        );
        format!(
            "<label class=check><input type=checkbox name={name} value=true required {}><span>{}</span></label><input type=hidden name={version_name} value=\"{}\">",
            if accepted[index] { "checked" } else { "" },
            text(language, sentence).replace("{}", &link),
            escape_html(version),
        )
    })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(entries: &[(HeaderName, &str)]) -> HeaderMap {
        entries
            .iter()
            .map(|(name, value)| (name.clone(), HeaderValue::from_str(value).unwrap()))
            .collect()
    }

    #[test]
    fn a_page_speaks_the_language_of_the_app_then_of_the_browser() {
        let browser = (header::ACCEPT_LANGUAGE, "tr-TR,tr;q=0.9");
        assert_eq!(
            page_language(&headers(&[
                browser.clone(),
                (header::COOKIE, "a=b; voxpery_page_language=en")
            ])),
            TextLanguage::English
        );
        assert_eq!(page_language(&headers(&[browser])), TextLanguage::Turkish);
        assert_eq!(page_language(&HeaderMap::new()), TextLanguage::English);
    }

    #[test]
    fn a_page_allows_only_its_own_style_and_script() {
        let html = BrowserPage {
            language: TextLanguage::Turkish,
            nonce: "test-nonce",
            title: "Your account is ready",
            lead: "You can close this page.",
            wide: false,
            content: "",
            script: "run()",
        }
        .html();
        assert!(html.contains("<html lang=\"tr\">") && html.contains("<h1>Hesabın hazır</h1>"));
        assert!(html.contains("<script nonce=\"test-nonce\">run()</script>"));
        // The policy allows neither inline styles nor anything loaded from elsewhere.
        assert!(!html.contains("style=\"") && !html.contains("src="));
    }
}

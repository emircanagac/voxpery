//! Cards below a message with the title, text and picture of the pages it links to.
//!
//! The server reads the pages after the message is saved, so sending never waits for another site
//! and readers never contact it: they get the text from here and the picture through the image
//! proxy. Only `https` pages on the public internet are read, each redirect is checked like the
//! link itself, and nothing at all is requested while `LINK_PREVIEWS_ENABLED` is off.

use std::{sync::Arc, time::Duration};

use futures::StreamExt;
use reqwest::{header, Url};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use tokio::sync::Semaphore;
use uuid::Uuid;

use crate::{
    errors::AppError,
    models::message::{LinkPreview, MessageWithAuthor},
    services::{
        avatar_images::validate_external_image_url, html_head::read_head,
        message_content::MessageSource, public_fetch::public_host_client,
        rate_limit::enforce_rate_limit,
    },
    AppState,
};

const MAX_LINKS_PER_MESSAGE: usize = 3;
const MAX_LINK_BYTES: usize = 2048;
const MAX_TITLE_CHARS: usize = 200;
const MAX_DESCRIPTION_CHARS: usize = 300;

/// For one page with all its redirects.
const PAGE_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_REDIRECTS: usize = 3;
/// Reading stops where the page's head ends; some sites (YouTube) put their titles after several
/// hundred kilobytes of scripts.
const MAX_PAGE_BYTES: usize = 1024 * 1024;
const USER_AGENT: &str = "Mozilla/5.0 (compatible; VoxperyBot/1.0; +https://voxpery.com)";

/// Pages read at the same time, for all users together.
static PAGE_READS: Semaphore = Semaphore::const_new(8);
const PAGE_READ_WAIT: Duration = Duration::from_secs(10);
const READS_PER_USER_PER_MINUTE: usize = 30;
/// Keeps this server from being used to flood another site with requests.
const READS_PER_HOST_PER_MINUTE: usize = 60;

/// The links of a message that can get a card, in order and without repeats. Links inside code and
/// the pictures of GIFs and stickers (`![gif](https://…)`) get none.
pub fn previewable_links(content: &str) -> Vec<Url> {
    let text = without_code(content);
    let mut links: Vec<Url> = Vec::new();
    let mut rest = text.as_str();
    while let Some(start) = rest.find("https://") {
        let (before, link) = rest.split_at(start);
        let end = link
            .find(|c: char| c.is_whitespace() || matches!(c, '<' | '>'))
            .unwrap_or(link.len());
        rest = &link[end..];
        if before.ends_with("](") && before.contains("![") {
            continue;
        }
        let Some(url) = previewable_url(link_in_text(&link[..end])) else {
            continue;
        };
        if !links.contains(&url) {
            links.push(url);
            if links.len() == MAX_LINKS_PER_MESSAGE {
                break;
            }
        }
    }
    links
}

/// An `https` address on the public internet, without a sign-in or an unusual port in it.
fn previewable_url(raw: &str) -> Option<Url> {
    if raw.len() > MAX_LINK_BYTES {
        return None;
    }
    let url = validate_external_image_url(raw, "Link").ok()?;
    let plain = url.port().is_none() && url.username().is_empty() && url.password().is_none();
    plain.then_some(url)
}

/// Replaces code blocks and inline code with spaces, as the web app does before it looks for links.
fn without_code(content: &str) -> String {
    let mut text = String::with_capacity(content.len());
    let mut rest = content;
    while let Some(start) = rest.find('`') {
        let (before, code) = rest.split_at(start);
        text.push_str(before);
        let block = code
            .strip_prefix("```")
            .and_then(|inside| inside.find("```"))
            .map(|end| end + 6);
        let inline = || {
            let end = code[1..].find('`')?;
            (end > 0 && !code[1..=end].contains('\n')).then_some(end + 2)
        };
        match block.or_else(inline) {
            Some(length) => {
                text.push(' ');
                rest = &code[length..];
            }
            None => {
                text.push('`');
                rest = &code[1..];
            }
        }
    }
    text.push_str(rest);
    text
}

/// The link without the punctuation, quotes and formatting marks that follow it; the same rule as
/// `linkInText` in the web app.
fn link_in_text(raw: &str) -> &str {
    let mut link = raw;
    while let Some(last) = link.chars().next_back() {
        let opening = match last {
            ')' => Some('('),
            ']' => Some('['),
            '}' => Some('{'),
            _ => None,
        };
        let count = |wanted: char| link.chars().filter(|c| *c == wanted).count();
        let ends_sentence = match opening {
            Some(opening) => count(last) > count(opening),
            None => ".,!?;:…'\"’”»*~|".contains(last),
        };
        if !ends_sentence {
            break;
        }
        link = &link[..link.len() - last.len_utf8()];
    }
    link
}

/// Reads the pages a saved message links to and stores their cards with it. Returns whether the
/// message has cards now. Does nothing while the feature is off or the message has changed since.
pub async fn store_link_previews(
    state: &Arc<AppState>,
    source: MessageSource,
    message_id: Uuid,
    author_id: Uuid,
    content: &str,
) -> Result<bool, AppError> {
    if !state.link_previews_enabled {
        return Ok(false);
    }
    let links = previewable_links(content);
    if links.is_empty() {
        return Ok(false);
    }
    let reads = links
        .iter()
        .map(|link| link_preview(state, link, author_id));
    let previews: Vec<LinkPreview> = futures::future::join_all(reads)
        .await
        .into_iter()
        .flatten()
        .collect();
    if previews.is_empty() {
        return Ok(false);
    }
    let query = match source {
        MessageSource::Channel => {
            "UPDATE messages SET link_previews = $1
             WHERE id = $2 AND content = $3 AND NOT link_previews_hidden"
        }
        MessageSource::DirectMessage => {
            "UPDATE dm_messages SET link_previews = $1
             WHERE id = $2 AND content = $3 AND NOT link_previews_hidden"
        }
    };
    let stored = sqlx::query(query)
        .bind(sqlx::types::Json(&previews))
        .bind(message_id)
        .bind(content)
        .execute(&state.db)
        .await?;
    Ok(stored.rows_affected() > 0)
}

/// Fills in the cards of messages that have some.
pub async fn attach_link_previews(
    state: &AppState,
    messages: &mut [MessageWithAuthor],
    source: MessageSource,
) -> Result<(), AppError> {
    // Their pictures come from other sites, so stored cards are not shown either while it is off.
    if !state.link_previews_enabled || messages.is_empty() {
        return Ok(());
    }
    let query = match source {
        MessageSource::Channel => {
            "SELECT id, link_previews FROM messages
             WHERE id = ANY($1) AND link_previews IS NOT NULL AND NOT link_previews_hidden"
        }
        MessageSource::DirectMessage => {
            "SELECT id, link_previews FROM dm_messages
             WHERE id = ANY($1) AND link_previews IS NOT NULL AND NOT link_previews_hidden"
        }
    };
    let message_ids: Vec<Uuid> = messages.iter().map(|message| message.id).collect();
    let mut previews: std::collections::HashMap<Uuid, sqlx::types::Json<Vec<LinkPreview>>> =
        sqlx::query_as(query)
            .bind(&message_ids)
            .fetch_all(&state.db)
            .await?
            .into_iter()
            .collect();
    for message in messages.iter_mut() {
        message.link_previews = previews
            .remove(&message.id)
            .map(|cards| cards.0)
            .unwrap_or_default();
    }
    Ok(())
}

/// Takes the cards off a message for everyone, for good.
pub async fn hide_link_previews(
    db: &PgPool,
    source: MessageSource,
    message_id: Uuid,
) -> Result<(), AppError> {
    let query = match source {
        MessageSource::Channel => {
            "UPDATE messages SET link_previews = NULL, link_previews_hidden = TRUE WHERE id = $1"
        }
        MessageSource::DirectMessage => {
            "UPDATE dm_messages SET link_previews = NULL, link_previews_hidden = TRUE WHERE id = $1"
        }
    };
    sqlx::query(query).bind(message_id).execute(db).await?;
    Ok(())
}

/// Forgets what was read from pages more than a day ago.
pub async fn purge_expired_cache(db: &PgPool) -> Result<u64, sqlx::Error> {
    let deleted = sqlx::query(
        "DELETE FROM link_preview_cache WHERE fetched_at < NOW() - INTERVAL '24 hours'",
    )
    .execute(db)
    .await?;
    Ok(deleted.rows_affected())
}

/// What a page says about itself.
#[derive(Debug, Clone, PartialEq, Eq, sqlx::FromRow)]
struct Page {
    host: String,
    title: Option<String>,
    description: Option<String>,
    image_url: Option<String>,
}

async fn link_preview(state: &AppState, link: &Url, author_id: Uuid) -> Option<LinkPreview> {
    let page = match cached_page(&state.db, link).await {
        Ok(Some(page)) => page,
        Ok(None) => read_and_cache_page(state, link, author_id).await?,
        Err(error) => {
            tracing::warn!("Reading the link preview cache failed: {error}");
            return None;
        }
    };
    Some(LinkPreview {
        url: link.to_string(),
        host: page.host,
        title: page.title?,
        description: page.description,
        image_url: page.image_url,
    })
}

/// Pages are cached by their address without the part after `#`, which sites never receive.
fn cache_key(link: &Url) -> Vec<u8> {
    let mut address = link.clone();
    address.set_fragment(None);
    Sha256::digest(address.as_str().as_bytes()).to_vec()
}

async fn cached_page(db: &PgPool, link: &Url) -> Result<Option<Page>, sqlx::Error> {
    sqlx::query_as(
        "SELECT host, title, description, image_url FROM link_preview_cache
         WHERE url_hash = $1
           AND fetched_at > NOW() - CASE WHEN title IS NULL THEN INTERVAL '10 minutes'
                                         ELSE INTERVAL '24 hours' END",
    )
    .bind(cache_key(link))
    .fetch_optional(db)
    .await
}

async fn read_and_cache_page(state: &AppState, link: &Url, author_id: Uuid) -> Option<Page> {
    enforce_rate_limit(
        &state.redis,
        format!("link_preview:user:{author_id}"),
        READS_PER_USER_PER_MINUTE,
        Duration::from_secs(60),
        "Too many link previews",
    )
    .await
    .ok()?;
    let _slot = tokio::time::timeout(PAGE_READ_WAIT, PAGE_READS.acquire())
        .await
        .ok()?
        .ok()?;
    let page = tokio::time::timeout(PAGE_TIMEOUT, read_page(state, link.clone()))
        .await
        .unwrap_or(Err(AppError::NotFound("Page timed out".into())))
        // A page that cannot be read is remembered as well, so that it is not asked again at once.
        .unwrap_or_else(|_| Page {
            host: site_name(link),
            title: None,
            description: None,
            image_url: None,
        });
    let stored = sqlx::query(
        "INSERT INTO link_preview_cache (url_hash, host, title, description, image_url)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (url_hash) DO UPDATE
         SET host = EXCLUDED.host, title = EXCLUDED.title, description = EXCLUDED.description,
             image_url = EXCLUDED.image_url, fetched_at = NOW()",
    )
    .bind(cache_key(link))
    .bind(&page.host)
    .bind(&page.title)
    .bind(&page.description)
    .bind(&page.image_url)
    .execute(&state.db)
    .await;
    if let Err(error) = stored {
        tracing::warn!("Storing a link preview failed: {error}");
    }
    Some(page)
}

/// Requests a page, following redirects by hand: every address is checked before it is contacted.
async fn read_page(state: &AppState, link: Url) -> Result<Page, AppError> {
    let unavailable = || AppError::NotFound("Page unavailable".into());
    let mut address = link;
    for _ in 0..=MAX_REDIRECTS {
        let host = address.host_str().ok_or_else(unavailable)?.to_string();
        enforce_rate_limit(
            &state.redis,
            format!("link_preview:host:{host}"),
            READS_PER_HOST_PER_MINUTE,
            Duration::from_secs(60),
            "Too many link previews",
        )
        .await?;
        let response = public_host_client(&host, 443, PAGE_TIMEOUT)
            .await?
            .get(address.clone())
            .header(header::USER_AGENT, USER_AGENT)
            .header(header::ACCEPT, "text/html,application/xhtml+xml")
            .send()
            .await
            .map_err(|_| unavailable())?;
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get(header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or_else(unavailable)?;
            address = redirect_target(&address, location).ok_or_else(unavailable)?;
            continue;
        }
        if !response.status().is_success() {
            return Err(unavailable());
        }
        let content_type = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if !content_type.starts_with("text/html")
            && !content_type.starts_with("application/xhtml+xml")
        {
            return Err(unavailable());
        }
        let html = read_until_head_ends(response).await;
        return Ok(page_from_html(&address, &content_type, &html));
    }
    Err(unavailable())
}

/// Where a redirect leads, under the same rules as a link in a message.
fn redirect_target(from: &Url, location: &str) -> Option<Url> {
    previewable_url(from.join(location).ok()?.as_str())
}

/// Collects the page up to the end of its head, or as much of it as is read at most.
async fn read_until_head_ends(response: reqwest::Response) -> Vec<u8> {
    const HEAD_END: &[u8] = b"</head";
    let mut html: Vec<u8> = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(Ok(chunk)) = stream.next().await {
        // The end tag can be split between two chunks.
        let searched = html.len().saturating_sub(HEAD_END.len());
        let room = MAX_PAGE_BYTES - html.len();
        html.extend_from_slice(&chunk[..chunk.len().min(room)]);
        let ended = html[searched..]
            .windows(HEAD_END.len())
            .any(|window| window.eq_ignore_ascii_case(HEAD_END));
        if ended || html.len() == MAX_PAGE_BYTES {
            break;
        }
    }
    html
}

fn page_from_html(address: &Url, content_type: &str, html: &[u8]) -> Page {
    let head = read_head(content_type, html);
    let first = |names: &[&str], max_chars: usize| {
        names
            .iter()
            .filter_map(|name| head.meta(name))
            .map(|text| card_text(text, max_chars))
            .find(|text| !text.is_empty())
    };
    let title = first(&["og:title", "twitter:title"], MAX_TITLE_CHARS).or_else(|| {
        let title = card_text(head.title.as_deref().unwrap_or_default(), MAX_TITLE_CHARS);
        (!title.is_empty()).then_some(title)
    });
    let image_url = [
        "og:image:secure_url",
        "og:image",
        "og:image:url",
        "twitter:image",
    ]
    .iter()
    .filter_map(|name| head.meta(name))
    .find_map(|image| card_image(address, image));
    Page {
        host: site_name(address),
        description: first(
            &["og:description", "twitter:description", "description"],
            MAX_DESCRIPTION_CHARS,
        )
        .filter(|description| Some(description) != title.as_ref()),
        title,
        image_url,
    }
}

fn site_name(address: &Url) -> String {
    let host = address.host_str().unwrap_or_default();
    host.strip_prefix("www.").unwrap_or(host).to_string()
}

/// One line without control characters or marks that change the reading direction.
fn card_text(text: &str, max_chars: usize) -> String {
    let visible: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .filter(|c| {
            !matches!(c, '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}'
                | '\u{2060}'..='\u{2069}' | '\u{feff}')
        })
        .collect();
    let line = visible.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= max_chars {
        return line;
    }
    let start: String = line.chars().take(max_chars - 1).collect();
    format!("{}…", start.trim_end())
}

/// The page's picture as an address the image proxy accepts.
fn card_image(page: &Url, raw: &str) -> Option<String> {
    let mut image = page.join(raw.trim()).ok()?;
    if image.scheme() == "http" {
        image.set_scheme("https").ok()?;
    }
    previewable_url(image.as_str()).map(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn links(content: &str) -> Vec<String> {
        previewable_links(content)
            .into_iter()
            .map(String::from)
            .collect()
    }

    #[test]
    fn finds_the_links_that_can_get_a_card() {
        assert_eq!(
            links("see https://example.com/a, (https://example.com/wiki/Rust_(language)) ok."),
            [
                "https://example.com/a",
                "https://example.com/wiki/Rust_(language)"
            ]
        );
        assert_eq!(
            links("**https://example.com/b** ||https://example.com/c||"),
            ["https://example.com/b", "https://example.com/c"]
        );
        // Repeats count once, and only the first three links get a card.
        assert_eq!(
            links("https://a.example https://a.example https://b.example https://c.example https://d.example"),
            ["https://a.example/", "https://b.example/", "https://c.example/"]
        );
    }

    #[test]
    fn leaves_out_code_and_media() {
        assert!(links("`https://example.com` and ```\nhttps://example.com\n```").is_empty());
        assert!(links("![gif](https://media.example.com/a.gif)").is_empty());
        assert!(links("![Sticker](https://media.example.com/a.webp)").is_empty());
        assert_eq!(
            links("a ` b https://example.com/x"),
            ["https://example.com/x"]
        );
        assert_eq!(
            links("``` https://example.com/x"),
            ["https://example.com/x"]
        );
        assert_eq!(
            links("ğ`ş`ı https://example.com/ü"),
            ["https://example.com/%C3%BC"]
        );
    }

    #[test]
    fn never_reads_local_addresses_or_other_ports() {
        for link in [
            "http://example.com/",
            "https://localhost/",
            "https://printer.local/",
            "https://metadata.google.internal/",
            "https://127.0.0.1/",
            "https://10.0.0.5/admin",
            "https://192.168.1.1/",
            "https://169.254.169.254/latest/meta-data",
            "https://[::1]/",
            "https://[::ffff:10.0.0.1]/",
            "https://0x7f000001/",
            "https://2130706433/",
            "https://example.com:8443/",
            "https://user:secret@example.com/",
        ] {
            assert!(links(link).is_empty(), "{link}");
        }
    }

    #[test]
    fn checks_every_redirect_like_a_link() {
        let from = Url::parse("https://example.com/a/b").unwrap();
        let target = |location: &str| redirect_target(&from, location).map(String::from);
        assert_eq!(target("c").as_deref(), Some("https://example.com/a/c"));
        assert_eq!(
            target("//www.example.org/x").as_deref(),
            Some("https://www.example.org/x")
        );
        for location in [
            "http://example.com/",
            "https://127.0.0.1/",
            "https://[::1]/",
            "https://localhost/",
            "https://example.com:22/",
            "//10.0.0.1/",
            "file:///etc/passwd",
        ] {
            assert_eq!(target(location), None, "{location}");
        }
    }

    #[test]
    fn a_card_shows_what_the_page_says_about_itself() {
        let address = Url::parse("https://www.example.com/news/1").unwrap();
        let html = r#"<html><head><title>Fallback</title>
            <meta property="og:title" content="Fish &amp; chips
               &#8211; the story">
            <meta name="description" content="Plain">
            <meta property='og:description' content='About fish'>
            <meta property="og:image" content="http://img.example.com/a.jpg?w=1&amp;h=2">
            </head>"#;
        assert_eq!(
            page_from_html(&address, "text/html; charset=utf-8", html.as_bytes()),
            Page {
                host: "example.com".into(),
                title: Some("Fish & chips – the story".into()),
                description: Some("About fish".into()),
                image_url: Some("https://img.example.com/a.jpg?w=1&h=2".into()),
            }
        );
        let plain = page_from_html(
            &address,
            "text/html",
            b"<title> Only a title </title><meta name=twitter:image content=/pic.png>",
        );
        assert_eq!(plain.title.as_deref(), Some("Only a title"));
        assert_eq!(plain.description, None);
        assert_eq!(
            plain.image_url.as_deref(),
            Some("https://www.example.com/pic.png")
        );
    }

    #[test]
    fn a_card_has_no_local_pictures_and_no_endless_text() {
        let address = Url::parse("https://example.com/").unwrap();
        let html = format!(
            "<meta property=og:title content=\"\u{202e}{}\"><meta property=og:image content=\"https://10.0.0.1/a.png\">",
            "ğ".repeat(500)
        );
        let page = page_from_html(&address, "text/html", html.as_bytes());
        let title = page.title.unwrap();
        assert_eq!(title.chars().count(), MAX_TITLE_CHARS);
        assert!(title.starts_with('ğ') && title.ends_with('…'));
        assert_eq!(page.image_url, None);
        assert_eq!(page_from_html(&address, "text/html", b"").title, None);
    }
}

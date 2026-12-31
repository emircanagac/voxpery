//! PostgreSQL cannot store the NUL character in text, so a request that carries one is refused
//! here with a clear answer, before it reaches a query and fails there as a server error.

use std::{
    pin::Pin,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    task::{Context, Poll},
};

use axum::{
    body::{Body, Bytes},
    extract::Request,
    http::{header, HeaderMap},
    middleware::Next,
    response::{IntoResponse, Response},
};
use futures::Stream;

use crate::errors::AppError;

pub async fn refuse_nul_text(request: Request, next: Next) -> Response {
    if request
        .uri()
        .path_and_query()
        .is_some_and(|address| address.as_str().contains("%00"))
    {
        return refusal();
    }
    let Some(format) = TextFormat::of(request.headers()) else {
        return next.run(request).await;
    };

    // Read along while the handler receives the body: limits on its size and checks that come
    // before reading it stay as they are, and nothing is kept in memory twice.
    let found = Arc::new(AtomicBool::new(false));
    let (parts, body) = request.into_parts();
    let watched = WatchedBody {
        inner: Box::pin(body.into_data_stream()),
        scanner: NulScanner::new(format),
        found: found.clone(),
    };
    let response = next
        .run(Request::from_parts(parts, Body::from_stream(watched)))
        .await;
    if found.load(Ordering::Relaxed) {
        return refusal();
    }
    response
}

fn refusal() -> Response {
    AppError::Validation(
        "The text contains a character that cannot be used. Remove it and try again.".into(),
    )
    .into_response()
}

/// How a NUL is written in the body. Uploads are multipart: their files may hold any byte, and
/// their names are cleaned where they are received.
#[derive(Clone, Copy, PartialEq, Eq)]
enum TextFormat {
    /// `\u0000` in a string; a raw one is not valid JSON.
    Json,
    /// `%00`, or the raw byte.
    Form,
}

impl TextFormat {
    fn of(headers: &HeaderMap) -> Option<Self> {
        let content_type = headers.get(header::CONTENT_TYPE)?.to_str().ok()?;
        let mime = content_type
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        if mime == "application/json" || mime.ends_with("+json") {
            Some(Self::Json)
        } else if mime == "application/x-www-form-urlencoded" {
            Some(Self::Form)
        } else {
            None
        }
    }
}

/// Finds a written NUL in a body that arrives in pieces.
struct NulScanner {
    format: TextFormat,
    /// How many characters of the written NUL were just read.
    matched: usize,
}

impl NulScanner {
    fn new(format: TextFormat) -> Self {
        Self { format, matched: 0 }
    }

    fn finds_nul(&mut self, piece: &[u8]) -> bool {
        piece.iter().any(|byte| self.completes_nul(*byte))
    }

    fn completes_nul(&mut self, byte: u8) -> bool {
        let (pattern, start): (&[u8], u8) = match self.format {
            TextFormat::Json => (b"\\u0000", b'\\'),
            TextFormat::Form if byte == 0 => return true,
            TextFormat::Form => (b"%00", b'%'),
        };
        if byte == pattern[self.matched] {
            self.matched += 1;
        } else if byte == start && !(self.format == TextFormat::Json && self.matched == 1) {
            self.matched = 1;
        } else {
            // In JSON this also skips the second backslash of `\\`, so the text `\u0000` written
            // out as `\\u0000` is not taken for the character.
            self.matched = 0;
        }
        if self.matched == pattern.len() {
            self.matched = 0;
            return true;
        }
        false
    }
}

struct WatchedBody {
    inner: Pin<Box<dyn Stream<Item = Result<Bytes, axum::Error>> + Send>>,
    scanner: NulScanner,
    found: Arc<AtomicBool>,
}

impl Stream for WatchedBody {
    type Item = Result<Bytes, axum::Error>;

    fn poll_next(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        if self.found.load(Ordering::Relaxed) {
            return Poll::Ready(None);
        }
        let next = self.inner.as_mut().poll_next(context);
        if let Poll::Ready(Some(Ok(piece))) = &next {
            if self.scanner.finds_nul(piece) {
                self.found.store(true, Ordering::Relaxed);
                // The handler never sees the whole body, so it cannot act on it.
                return Poll::Ready(Some(Err(axum::Error::new(std::io::Error::other(
                    "NUL character in the text",
                )))));
            }
        }
        next
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn finds(format: TextFormat, body: &str) -> bool {
        let whole = NulScanner::new(format).finds_nul(body.as_bytes());
        let mut scanner = NulScanner::new(format);
        let mut in_pieces = false;
        for byte in body.as_bytes().chunks(1) {
            in_pieces |= scanner.finds_nul(byte);
        }
        assert_eq!(whole, in_pieces, "{body}");
        whole
    }

    #[test]
    fn finds_a_nul_however_the_body_is_split() {
        for body in [
            r#"{"a":"\u0000"}"#,
            r#"{"a":"x\\\u0000"}"#,
            r#"{"a":"\n\u0000"}"#,
            r#"{"a":"\u00\u0000"}"#,
            r#"{"a":"\u0001\u00001"}"#,
        ] {
            assert!(finds(TextFormat::Json, body), "{body}");
        }
        for body in ["a=%00", "a=%%00", "a=%0%00", "a=\0"] {
            assert!(finds(TextFormat::Form, body), "{body}");
        }
    }

    #[test]
    fn leaves_text_that_only_looks_like_one() {
        for body in [
            r#"{"a":"\\u0000"}"#,
            r#"{"a":"\\\\u0000"}"#,
            r#"{"a":"u0000 %00"}"#,
        ] {
            assert!(!finds(TextFormat::Json, body), "{body}");
        }
        for body in ["a=%2500", "a=%01%20", "a=00"] {
            assert!(!finds(TextFormat::Form, body), "{body}");
        }
    }
}

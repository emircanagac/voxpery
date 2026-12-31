use axum::{
    http::{header::RETRY_AFTER, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

/// Application-level error types.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("Authentication required")]
    Unauthorized,

    #[error("Invalid credentials")]
    InvalidCredentials,

    #[error("User already exists")]
    UserAlreadyExists,

    #[error("Not found: {0}")]
    NotFound(String),

    #[error("Forbidden: {0}")]
    Forbidden(String),

    #[error("Validation error: {0}")]
    Validation(String),

    /// The server does not take this file as it is; sending it again changes nothing.
    #[error("Attachment refused: {0}")]
    AttachmentRefused(String),

    #[error("Conflict: {0}")]
    Conflict(String),

    #[error("Too many requests: {0}")]
    TooManyRequests(String),

    #[error("Feature disabled: {0}")]
    FeatureDisabled(String),

    #[error("Reauthentication required: {0}")]
    ReauthenticationRequired(String),

    #[error("Current legal documents must be acknowledged")]
    LegalConsentRequired,

    #[error("Verify your email address to continue")]
    EmailVerificationRequired,

    /// The operator disabled this account; it cannot sign in.
    #[error("This account has been disabled")]
    AccountDisabled,

    /// The password or Google sign-in was right, and the account also asks for a code. The text is
    /// for clients from before two-step sign-in; the others show their own page.
    #[error("This account uses two-step sign-in. Update Voxpery to enter your code.")]
    TwoStepRequired { challenge: String },

    /// The code step took too long or had too many wrong codes, or the account changed meanwhile.
    #[error("This sign-in is no longer valid. Please sign in again.")]
    TwoStepExpired,

    /// A dependency (database, Redis) could not answer. Unlike `Unauthorized`, it says nothing
    /// about the caller's session: clients keep it and try again.
    #[error("Service temporarily unavailable")]
    ServiceUnavailable,

    #[error("Database error: {0}")]
    Database(#[from] sqlx::Error),

    #[error("Internal error: {0}")]
    Internal(String),
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, message, code) = match &self {
            AppError::Unauthorized => (StatusCode::UNAUTHORIZED, self.to_string(), None),
            AppError::InvalidCredentials => (StatusCode::UNAUTHORIZED, self.to_string(), None),
            AppError::UserAlreadyExists => (StatusCode::CONFLICT, self.to_string(), None),
            AppError::NotFound(msg) => (StatusCode::NOT_FOUND, msg.clone(), None),
            AppError::Forbidden(msg) => (StatusCode::FORBIDDEN, msg.clone(), None),
            AppError::Validation(msg) => (StatusCode::BAD_REQUEST, msg.clone(), None),
            AppError::AttachmentRefused(msg) => (
                StatusCode::BAD_REQUEST,
                msg.clone(),
                Some("ATTACHMENT_REFUSED"),
            ),
            AppError::Conflict(msg) => (StatusCode::CONFLICT, msg.clone(), None),
            AppError::TooManyRequests(msg) => (StatusCode::TOO_MANY_REQUESTS, msg.clone(), None),
            AppError::FeatureDisabled(msg) => (
                StatusCode::SERVICE_UNAVAILABLE,
                msg.clone(),
                Some("FEATURE_DISABLED"),
            ),
            AppError::ReauthenticationRequired(msg) => {
                (StatusCode::FORBIDDEN, msg.clone(), Some("REAUTH_REQUIRED"))
            }
            AppError::LegalConsentRequired => (
                StatusCode::PRECONDITION_REQUIRED,
                self.to_string(),
                Some("LEGAL_CONSENT_REQUIRED"),
            ),
            AppError::EmailVerificationRequired => (
                StatusCode::FORBIDDEN,
                self.to_string(),
                Some("EMAIL_VERIFICATION_REQUIRED"),
            ),
            AppError::AccountDisabled => (
                StatusCode::FORBIDDEN,
                self.to_string(),
                Some("ACCOUNT_DISABLED"),
            ),
            AppError::TwoStepRequired { .. } => (
                StatusCode::FORBIDDEN,
                self.to_string(),
                Some("TWO_STEP_REQUIRED"),
            ),
            AppError::TwoStepExpired => (
                StatusCode::FORBIDDEN,
                self.to_string(),
                Some("TWO_STEP_EXPIRED"),
            ),
            AppError::ServiceUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                self.to_string(),
                Some("SERVICE_UNAVAILABLE"),
            ),
            AppError::Database(e) => {
                tracing::error!("Database error: {}", e);
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal server error".into(),
                    None,
                )
            }
            AppError::Internal(msg) => {
                tracing::error!("Internal error: {}", msg);
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal server error".into(),
                    None,
                )
            }
        };

        let body = if let AppError::TwoStepRequired { challenge } = &self {
            Json(json!({
                "error": message,
                "code": code,
                "challenge": challenge,
            }))
        } else if let Some(code) = code {
            Json(json!({
                "error": message,
                "code": code,
            }))
        } else {
            Json(json!({
                "error": message,
            }))
        };

        let mut response = (status, body).into_response();
        if matches!(self, AppError::ServiceUnavailable) {
            response
                .headers_mut()
                .insert(RETRY_AFTER, HeaderValue::from_static("5"));
        }
        response
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_status_codes() {
        let test_cases = [
            (AppError::Unauthorized, StatusCode::UNAUTHORIZED),
            (AppError::InvalidCredentials, StatusCode::UNAUTHORIZED),
            (AppError::UserAlreadyExists, StatusCode::CONFLICT),
            (AppError::NotFound("x".into()), StatusCode::NOT_FOUND),
            (AppError::Forbidden("x".into()), StatusCode::FORBIDDEN),
            (AppError::Validation("x".into()), StatusCode::BAD_REQUEST),
            (
                AppError::AttachmentRefused("x".into()),
                StatusCode::BAD_REQUEST,
            ),
            (AppError::Conflict("x".into()), StatusCode::CONFLICT),
            (
                AppError::TooManyRequests("x".into()),
                StatusCode::TOO_MANY_REQUESTS,
            ),
            (
                AppError::FeatureDisabled("x".into()),
                StatusCode::SERVICE_UNAVAILABLE,
            ),
            (
                AppError::ReauthenticationRequired("x".into()),
                StatusCode::FORBIDDEN,
            ),
            (
                AppError::LegalConsentRequired,
                StatusCode::PRECONDITION_REQUIRED,
            ),
            (AppError::EmailVerificationRequired, StatusCode::FORBIDDEN),
            (
                AppError::TwoStepRequired {
                    challenge: "x".into(),
                },
                StatusCode::FORBIDDEN,
            ),
            (AppError::TwoStepExpired, StatusCode::FORBIDDEN),
            (
                AppError::ServiceUnavailable,
                StatusCode::SERVICE_UNAVAILABLE,
            ),
        ];
        for (err, expected) in test_cases {
            let res = err.into_response();
            assert_eq!(res.status(), expected, "AppError variant status");
        }
    }
}

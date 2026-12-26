//! Signed grants for playing one video or sound of a message. A `<video>` or `<audio>` element
//! cannot carry the desktop Bearer token and asks for parts of the file for as long as it plays,
//! so its address holds a grant that outlives the short signed address of the file.
//!
//! A grant covers one attachment for one signed-in session. Every request still checks that the
//! session is signed in ([`super::image_proxy_grant::session_is_active`]) and that the user can
//! see a message with the file.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use hmac::Mac;
use uuid::Uuid;

use super::image_proxy_grant::{mac_for, sign, GrantSession, MAX_GRANT_SECS};

fn message(attachment_id: Uuid, session: &GrantSession, exp: i64) -> String {
    format!(
        "attachment-media:{attachment_id}:{}:{}:{}:{exp}",
        session.user_id, session.token_version, session.sign_in
    )
}

pub fn issue(secret: &str, attachment_id: Uuid, session: &GrantSession, now: i64) -> String {
    let exp = now + MAX_GRANT_SECS;
    let sig = sign(secret, &message(attachment_id, session, exp));
    format!(
        "{}.{}.{}.{exp}.{sig}",
        session.user_id.simple(),
        session.token_version,
        session.sign_in
    )
}

/// The session a correctly signed, unexpired grant for this attachment belongs to.
pub fn verify(secret: &str, grant: &str, attachment_id: Uuid, now: i64) -> Option<GrantSession> {
    let [user, version, sign_in, exp, sig] =
        grant.split('.').collect::<Vec<_>>().try_into().ok()?;
    let session = GrantSession {
        user_id: Uuid::try_parse(user).ok()?,
        token_version: version.parse().ok()?,
        sign_in: sign_in.to_string(),
    };
    let exp = exp.parse::<i64>().ok()?;
    if exp < now || exp > now + MAX_GRANT_SECS {
        return None;
    }
    let sig = URL_SAFE_NO_PAD.decode(sig).ok()?;
    mac_for(secret, &message(attachment_id, &session, exp))
        .verify_slice(&sig)
        .is_ok()
        .then_some(session)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "test-secret-with-at-least-32-characters";
    const NOW: i64 = 1_800_000_000;

    #[test]
    fn a_grant_covers_one_attachment_of_one_session_for_a_few_hours() {
        let session = GrantSession {
            user_id: Uuid::new_v4(),
            token_version: 3,
            sign_in: Uuid::new_v4().simple().to_string(),
        };
        let attachment = Uuid::new_v4();
        let grant = issue(SECRET, attachment, &session, NOW);
        assert_eq!(
            verify(SECRET, &grant, attachment, NOW + MAX_GRANT_SECS),
            Some(session.clone())
        );
        assert_eq!(
            verify(SECRET, &grant, attachment, NOW + MAX_GRANT_SECS + 1),
            None
        );
        assert_eq!(verify(SECRET, &grant, Uuid::new_v4(), NOW), None);
        assert_eq!(
            verify("another-secret-of-32-characters!", &grant, attachment, NOW),
            None
        );
        let other_user = grant.replacen(
            &session.user_id.simple().to_string(),
            &Uuid::new_v4().simple().to_string(),
            1,
        );
        assert_eq!(verify(SECRET, &other_user, attachment, NOW), None);
        assert_eq!(verify(SECRET, "a.b.c", attachment, NOW), None);
    }
}

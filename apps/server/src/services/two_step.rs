//! Two-step sign-in: time-based codes from an authenticator app (RFC 6238 with the settings every
//! app supports: SHA-1, six digits, 30 seconds) and single-use recovery codes.

use aes_gcm::{
    aead::{Aead, Payload},
    Aes256Gcm, KeyInit as _,
};
use argon2::Argon2;
use hmac::{Hmac, Mac};
use rand::{Rng, RngExt};
use sha1::Sha1;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::{errors::AppError, services::auth::run_password_work, timestamp::Timestamp};

const STEP_SECS: i64 = 30;
const CODE_DIGITS: usize = 6;
/// Codes of the neighbouring steps count too: phone clocks differ and typing takes a moment.
const ACCEPTED_DRIFT_STEPS: i64 = 1;
/// 160 bits, what RFC 4226 recommends.
const SECRET_BYTES: usize = 20;
const NONCE_BYTES: usize = 12;
const SALT_BYTES: usize = 16;
const RECOVERY_HASH_BYTES: usize = 32;

pub const RECOVERY_CODE_COUNT: usize = 10;
/// Without the letters and digits people mix up. Eight of 31 give about 40 bits, and only a few
/// can be tried per day.
const RECOVERY_ALPHABET: &[u8; 31] = b"abcdefghjkmnpqrstuvwxyz23456789";
const RECOVERY_CODE_LEN: usize = 8;

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut bytes = [0u8; N];
    rand::rng().fill_bytes(&mut bytes);
    bytes
}

/// The key an authenticator app shares with the server.
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(Vec<u8>);

impl Secret {
    pub fn generate() -> Self {
        Self(random_bytes::<SECRET_BYTES>().to_vec())
    }

    /// The form people type into an app that cannot scan the picture.
    pub fn to_base32(&self) -> String {
        const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        let mut out = String::with_capacity(self.0.len().div_ceil(5) * 8);
        for chunk in self.0.chunks(5) {
            let mut group = [0u8; 5];
            group[..chunk.len()].copy_from_slice(chunk);
            let bits = group
                .iter()
                .fold(0u64, |bits, byte| bits << 8 | *byte as u64);
            for index in 0..(chunk.len() * 8).div_ceil(5) {
                out.push(ALPHABET[(bits >> (35 - index * 5)) as usize & 31] as char);
            }
        }
        out
    }

    /// What the QR code says. `account` tells entries of several accounts apart in the app.
    pub fn uri(&self, account: &str) -> String {
        format!(
            "otpauth://totp/Voxpery:{}?secret={}&issuer=Voxpery&algorithm=SHA1&digits={CODE_DIGITS}&period={STEP_SECS}",
            urlencoding::encode(account),
            self.to_base32()
        )
    }

    fn code(&self, step: i64) -> String {
        let mut mac = <Hmac<Sha1> as hmac::KeyInit>::new_from_slice(&self.0)
            .expect("HMAC accepts keys of any size");
        mac.update(&step.to_be_bytes());
        let digest = mac.finalize().into_bytes();
        let offset = (digest[digest.len() - 1] & 0x0f) as usize;
        let value = u32::from_be_bytes([
            digest[offset] & 0x7f,
            digest[offset + 1],
            digest[offset + 2],
            digest[offset + 3],
        ]);
        format!("{:06}", value % 10u32.pow(CODE_DIGITS as u32))
    }

    /// The time step `code` belongs to, if it is one of the codes that count at `now`.
    pub fn matching_step(&self, code: &str, now: i64) -> Option<i64> {
        let current = now.div_euclid(STEP_SECS);
        let mut found = None;
        for step in current - ACCEPTED_DRIFT_STEPS..=current + ACCEPTED_DRIFT_STEPS {
            let different = self
                .code(step)
                .bytes()
                .zip(code.bytes())
                .fold(code.len() ^ CODE_DIGITS, |diff, (a, b)| {
                    diff | (a ^ b) as usize
                });
            if different == 0 {
                found = Some(step);
            }
        }
        found
    }
}

fn cipher(server_secret: &str) -> Aes256Gcm {
    let key = super::image_proxy_grant::mac_for(server_secret, "two-step-sign-in:encryption:v1")
        .finalize()
        .into_bytes();
    Aes256Gcm::new(&key)
}

/// Encrypts a secret for storage, bound to its account: a copied row is worth nothing elsewhere.
pub fn seal(server_secret: &str, user_id: Uuid, secret: &Secret) -> Result<Vec<u8>, AppError> {
    let nonce = random_bytes::<NONCE_BYTES>();
    let sealed = cipher(server_secret)
        .encrypt(
            &nonce.into(),
            Payload {
                msg: &secret.0,
                aad: user_id.as_bytes(),
            },
        )
        .map_err(|_| AppError::Internal("Encrypting a two-step secret failed".into()))?;
    Ok([nonce.as_slice(), &sealed].concat())
}

/// `None` when it was sealed with another key or for another account.
pub fn open(server_secret: &str, user_id: Uuid, sealed: &[u8]) -> Option<Secret> {
    let (nonce, message) = sealed.split_first_chunk::<NONCE_BYTES>()?;
    cipher(server_secret)
        .decrypt(
            &(*nonce).into(),
            Payload {
                msg: message,
                aad: user_id.as_bytes(),
            },
        )
        .ok()
        .map(Secret)
}

/// A code as people type it, with spaces, dashes and capitals.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TypedCode {
    App(String),
    Recovery(String),
}

impl TypedCode {
    pub fn parse(input: &str) -> Option<Self> {
        if input.len() > 64 {
            return None;
        }
        let code: String = input
            .chars()
            .filter(|c| !c.is_whitespace() && *c != '-')
            .map(|c| c.to_ascii_lowercase())
            .collect();
        if code.len() == CODE_DIGITS && code.bytes().all(|b| b.is_ascii_digit()) {
            Some(Self::App(code))
        } else if code.len() == RECOVERY_CODE_LEN
            && code.bytes().all(|b| RECOVERY_ALPHABET.contains(&b))
        {
            Some(Self::Recovery(code))
        } else {
            None
        }
    }
}

fn recovery_hash(code: &str, salt: &[u8]) -> Result<Vec<u8>, AppError> {
    let mut hash = vec![0u8; RECOVERY_HASH_BYTES];
    Argon2::default()
        .hash_password_into(code.as_bytes(), salt, &mut hash)
        .map_err(|error| AppError::Internal(format!("Hashing a recovery code failed: {error}")))?;
    Ok(hash)
}

/// New recovery codes: as shown to the account once, and as they are stored.
pub struct RecoveryCodes {
    pub shown: Vec<String>,
    salt: [u8; SALT_BYTES],
    hashes: Vec<Vec<u8>>,
}

impl RecoveryCodes {
    /// The codes share a salt, so checking one costs one slow hash and not ten.
    pub async fn generate() -> Result<Self, AppError> {
        run_password_work(|| {
            let salt = random_bytes::<SALT_BYTES>();
            let mut codes = std::collections::BTreeSet::new();
            while codes.len() < RECOVERY_CODE_COUNT {
                let mut rng = rand::rng();
                let code: String = (0..RECOVERY_CODE_LEN)
                    .map(|_| {
                        RECOVERY_ALPHABET[rng.random_range(0..RECOVERY_ALPHABET.len())] as char
                    })
                    .collect();
                codes.insert(code);
            }
            Ok(Self {
                hashes: codes
                    .iter()
                    .map(|code| recovery_hash(code, &salt))
                    .collect::<Result<_, _>>()?,
                shown: codes
                    .iter()
                    .map(|code| format!("{}-{}", &code[..4], &code[4..]))
                    .collect(),
                salt,
            })
        })
        .await
    }

    async fn store(&self, conn: &mut PgConnection, user_id: Uuid) -> Result<(), sqlx::Error> {
        sqlx::query("DELETE FROM user_recovery_codes WHERE user_id = $1")
            .bind(user_id)
            .execute(&mut *conn)
            .await?;
        sqlx::query(
            "INSERT INTO user_recovery_codes (user_id, code_hash)
             SELECT $1, unnest($2::bytea[])",
        )
        .bind(user_id)
        .bind(&self.hashes)
        .execute(&mut *conn)
        .await?;
        Ok(())
    }
}

/// Unused recovery codes of an account that has two-step sign-in on; `None` when it is off.
pub async fn recovery_codes_left(db: &PgPool, user_id: Uuid) -> Result<Option<i64>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT (SELECT COUNT(*) FROM user_recovery_codes c WHERE c.user_id = t.user_id)
         FROM user_two_step t WHERE t.user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await
}

pub async fn is_on(db: &PgPool, user_id: Uuid) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM user_two_step WHERE user_id = $1)")
        .bind(user_id)
        .fetch_one(db)
        .await
}

/// Turns two-step sign-in on; `step` is the step of the code that proved the app has the secret.
/// False when it was on already.
pub async fn turn_on(
    db: &PgPool,
    user_id: Uuid,
    sealed: &[u8],
    step: i64,
    codes: &RecoveryCodes,
) -> Result<bool, sqlx::Error> {
    let mut tx = db.begin().await?;
    let added = sqlx::query(
        "INSERT INTO user_two_step (user_id, secret, recovery_salt, last_used_step)
         VALUES ($1, $2, $3, $4) ON CONFLICT (user_id) DO NOTHING",
    )
    .bind(user_id)
    .bind(sealed)
    .bind(codes.salt.as_slice())
    .bind(step)
    .execute(&mut *tx)
    .await?
    .rows_affected()
        > 0;
    if added {
        codes.store(&mut tx, user_id).await?;
    }
    tx.commit().await?;
    Ok(added)
}

/// Forgets the secret and the recovery codes.
pub async fn turn_off(db: &PgPool, user_id: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM user_two_step WHERE user_id = $1")
        .bind(user_id)
        .execute(db)
        .await?;
    Ok(())
}

/// Replaces every recovery code. False when two-step sign-in is off.
pub async fn replace_recovery_codes(
    db: &PgPool,
    user_id: Uuid,
    codes: &RecoveryCodes,
) -> Result<bool, sqlx::Error> {
    let mut tx = db.begin().await?;
    let on = sqlx::query("UPDATE user_two_step SET recovery_salt = $2 WHERE user_id = $1")
        .bind(user_id)
        .bind(codes.salt.as_slice())
        .execute(&mut *tx)
        .await?
        .rows_affected()
        > 0;
    if on {
        codes.store(&mut tx, user_id).await?;
    }
    tx.commit().await?;
    Ok(on)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodeCheck {
    /// The code is used up now.
    Accepted,
    Refused,
    /// The stored secret cannot be read: the server's key changed. Recovery codes still work.
    SecretUnreadable,
}

/// Checks a code and uses it up, so that of two requests with one code only one succeeds.
pub async fn use_code(
    db: &PgPool,
    server_secret: &str,
    user_id: Uuid,
    code: &TypedCode,
) -> Result<CodeCheck, AppError> {
    let Some((sealed, salt)) = sqlx::query_as::<_, (Vec<u8>, Vec<u8>)>(
        "SELECT secret, recovery_salt FROM user_two_step WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?
    else {
        return Ok(CodeCheck::Refused);
    };
    let used = match code {
        TypedCode::App(code) => {
            let Some(secret) = open(server_secret, user_id, &sealed) else {
                tracing::error!(
                    "A stored two-step secret cannot be decrypted; was JWT_SECRET or TWO_STEP_SECRET_KEY changed? (see docs/OPERATIONS_RUNBOOK.md)"
                );
                return Ok(CodeCheck::SecretUnreadable);
            };
            let Some(step) = secret.matching_step(code, Timestamp::now().timestamp()) else {
                return Ok(CodeCheck::Refused);
            };
            sqlx::query(
                "UPDATE user_two_step SET last_used_step = $2
                 WHERE user_id = $1 AND last_used_step < $2",
            )
            .bind(user_id)
            .bind(step)
            .execute(db)
            .await?
        }
        TypedCode::Recovery(code) => {
            let code = code.clone();
            let hash = run_password_work(move || recovery_hash(&code, &salt)).await?;
            sqlx::query("DELETE FROM user_recovery_codes WHERE user_id = $1 AND code_hash = $2")
                .bind(user_id)
                .bind(hash)
                .execute(db)
                .await?
        }
    };
    Ok(if used.rows_affected() > 0 {
        CodeCheck::Accepted
    } else {
        CodeCheck::Refused
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rfc_secret() -> Secret {
        Secret(b"12345678901234567890".to_vec())
    }

    #[test]
    fn makes_the_codes_of_rfc_6238() {
        // Appendix B, SHA-1; the last six of its eight digits.
        for (time, code) in [
            (59, "287082"),
            (1_111_111_109, "081804"),
            (1_111_111_111, "050471"),
            (1_234_567_890, "005924"),
            (2_000_000_000, "279037"),
            (20_000_000_000, "353130"),
        ] {
            assert_eq!(rfc_secret().code(time / STEP_SECS), code);
            assert_eq!(
                rfc_secret().matching_step(code, time),
                Some(time / STEP_SECS)
            );
        }
    }

    #[test]
    fn accepts_the_neighbouring_steps_and_nothing_else() {
        let secret = rfc_secret();
        let step = 1_111_111_109 / STEP_SECS;
        let code = secret.code(step);
        for (now_step, found) in [
            (step - 2, false),
            (step - 1, true),
            (step, true),
            (step + 1, true),
            (step + 2, false),
        ] {
            assert_eq!(
                secret.matching_step(&code, now_step * STEP_SECS).is_some(),
                found
            );
        }
        for wrong in ["", "08180", "0818040", "81804"] {
            assert_eq!(secret.matching_step(wrong, step * STEP_SECS), None);
        }
    }

    #[test]
    fn writes_the_key_for_authenticator_apps() {
        assert_eq!(rfc_secret().to_base32(), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        assert_eq!(Secret(b"foobar".to_vec()).to_base32(), "MZXW6YTBOI");
        assert_eq!(
            rfc_secret().uri("so me"),
            "otpauth://totp/Voxpery:so%20me?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Voxpery&algorithm=SHA1&digits=6&period=30"
        );
        assert_ne!(Secret::generate().0, Secret::generate().0);
    }

    #[test]
    fn a_sealed_secret_opens_only_for_its_account_and_key() {
        let user = Uuid::new_v4();
        let sealed = seal("server-key", user, &rfc_secret()).unwrap();
        assert!(!sealed
            .windows(SECRET_BYTES)
            .any(|part| part == rfc_secret().0));
        assert!(open("server-key", user, &sealed) == Some(rfc_secret()));
        assert!(open("other-key", user, &sealed).is_none());
        assert!(open("server-key", Uuid::new_v4(), &sealed).is_none());
        let mut changed = sealed.clone();
        *changed.last_mut().unwrap() ^= 1;
        assert!(open("server-key", user, &changed).is_none());
        assert!(open("server-key", user, &sealed[..8]).is_none());
        // Sealing twice never gives the same bytes.
        assert_ne!(seal("server-key", user, &rfc_secret()).unwrap(), sealed);
    }

    #[test]
    fn reads_codes_the_way_people_type_them() {
        assert_eq!(
            TypedCode::parse(" 123 456 "),
            Some(TypedCode::App("123456".into()))
        );
        assert_eq!(
            TypedCode::parse("K7QM-4trx"),
            Some(TypedCode::Recovery("k7qm4trx".into()))
        );
        for wrong in ["", "12345", "1234567", "k7qm-4tr", "k7qm-4tr0", "ç7qm4trx"] {
            assert_eq!(TypedCode::parse(wrong), None, "{wrong}");
        }
        assert_eq!(TypedCode::parse(&"1".repeat(100_000)), None);
    }

    #[tokio::test]
    async fn recovery_codes_are_distinct_readable_and_stored_as_hashes() {
        let codes = RecoveryCodes::generate().await.unwrap();
        assert_eq!(codes.shown.len(), RECOVERY_CODE_COUNT);
        assert_eq!(codes.hashes.len(), RECOVERY_CODE_COUNT);
        for (shown, hash) in codes.shown.iter().zip(&codes.hashes) {
            let Some(TypedCode::Recovery(code)) = TypedCode::parse(shown) else {
                panic!("{shown} is not readable");
            };
            assert_eq!(&recovery_hash(&code, &codes.salt).unwrap(), hash);
        }
        let distinct: std::collections::HashSet<_> = codes.shown.iter().collect();
        assert_eq!(distinct.len(), RECOVERY_CODE_COUNT);
    }
}

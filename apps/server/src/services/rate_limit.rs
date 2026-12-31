use std::time::Duration;

use redis::aio::ConnectionManager;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::errors::AppError;
use crate::services::shared_redis::SharedRedis;

const RATE_LIMIT_SCRIPT: &str = r#"
local key = KEYS[1]
local cutoff_ms = tonumber(ARGV[1])
local now_ms = tonumber(ARGV[2])
local member = ARGV[3]
local max_requests = tonumber(ARGV[4])
local ttl_secs = tonumber(ARGV[5])

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff_ms)

local current = redis.call('ZCARD', key)
if current >= max_requests then
  redis.call('EXPIRE', key, ttl_secs)
  return 0
end

redis.call('ZADD', key, now_ms, member)
redis.call('EXPIRE', key, ttl_secs)
return 1
"#;

const SLIDING_WINDOW_COUNT_SCRIPT: &str = r#"
local key = KEYS[1]
redis.call('ZREMRANGEBYSCORE', key, '-inf', tonumber(ARGV[1]))
redis.call('ZADD', key, tonumber(ARGV[2]), ARGV[3])
redis.call('EXPIRE', key, tonumber(ARGV[4]))
return redis.call('ZCARD', key)
"#;

/// Fixed-window counters (failed logins) are incremented and given their expiry in one atomic
/// step, so a counter is never left without one. A key that already has none, for example after
/// an interrupted two-step `INCR` + `EXPIRE`, gets the window again; an existing expiry is kept,
/// so repeated failures do not extend the window.
const FIXED_WINDOW_INCREMENT_SCRIPT: &str = r#"
local count = redis.call('INCR', KEYS[1])
if redis.call('TTL', KEYS[1]) < 0 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return count
"#;

/// Reads a fixed-window counter and gives it the window when it has no expiry, so a counter that
/// already blocks every attempt (and is therefore never incremented again) still runs out.
const FIXED_WINDOW_READ_SCRIPT: &str = r#"
local count = tonumber(redis.call('GET', KEYS[1]) or '0') or 0
if count > 0 and redis.call('TTL', KEYS[1]) == -1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return count
"#;

/// Takes one back from a fixed-window counter that still exists. A window that ran out meanwhile
/// is not started again, and the counter never drops below zero.
const FIXED_WINDOW_DECREMENT_SCRIPT: &str = r#"
local count = tonumber(redis.call('GET', KEYS[1]) or '0') or 0
if count <= 0 then
  return 0
end
return redis.call('DECR', KEYS[1])
"#;

/// Longest key part kept verbatim in Redis. Longer values (only possible from unvalidated
/// client input) are stored as a fixed-length hash so request bodies cannot grow Redis memory.
const MAX_VERBATIM_KEY_LEN: usize = 128;

/// Builds a Redis key from a fixed namespace and a caller-influenced value, hashing the value
/// when it is too long to store verbatim.
pub fn bounded_redis_key(namespace: &str, value: &str) -> String {
    if value.len() <= MAX_VERBATIM_KEY_LEN {
        return format!("{namespace}:{value}");
    }
    let digest = Sha256::digest(value.as_bytes());
    let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    format!("{namespace}:sha256:{hex}")
}

fn rate_limit_key(key: &str) -> String {
    bounded_redis_key("rate", key)
}

fn rate_limit_member(now_ms: i64, request_id: Uuid) -> String {
    format!("{now_ms}:{request_id}")
}

fn now_epoch_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

/// Enforce a sliding-window rate limit using Redis sorted sets.
///
/// - Stores each hit as a member in a ZSET with score = timestamp (ms since epoch).
/// - Uses a Redis Lua script so cleanup, count, insert, and expiry are atomic.
/// - Stores a unique member for each hit so same-millisecond requests cannot collapse.
pub async fn enforce_rate_limit(
    redis: &SharedRedis,
    key: String,
    max_requests: usize,
    window: Duration,
    message: &str,
) -> Result<(), AppError> {
    let mut conn = redis
        .connection()
        .await
        .map_err(|e| AppError::Internal(format!("Rate limit Redis connection failed: {e}")))?;

    let now_ms = now_epoch_millis();
    let window_ms = window.as_millis() as i64;
    let cutoff = now_ms.saturating_sub(window_ms);
    let redis_key = rate_limit_key(&key);
    let member = rate_limit_member(now_ms, Uuid::new_v4());
    let ttl_secs = window.as_secs().saturating_add(60).max(1);

    let allowed: i64 = redis::Script::new(RATE_LIMIT_SCRIPT)
        .key(&redis_key)
        .arg(cutoff)
        .arg(now_ms)
        .arg(member)
        .arg(max_requests as i64)
        .arg(ttl_secs as i64)
        .invoke_async(&mut conn)
        .await
        .map_err(|e| AppError::Internal(format!("Rate limit script failed: {e}")))?;

    if allowed == 0 {
        return Err(AppError::TooManyRequests(message.to_string()));
    }

    Ok(())
}

/// Reactions added or removed per user, shared by server channels and DMs.
const REACTIONS_PER_WINDOW: usize = 30;
const REACTION_WINDOW: Duration = Duration::from_secs(10);
/// Read markers per user, shared by server channels and DMs.
const READ_MARKS_PER_MINUTE: usize = 120;

/// Each reaction change is broadcast to everyone who can see the channel, so one account may
/// not flood it.
pub async fn enforce_reaction_rate_limit(
    redis: &SharedRedis,
    user_id: Uuid,
) -> Result<(), AppError> {
    enforce_rate_limit(
        redis,
        format!("reactions:user:{user_id}"),
        REACTIONS_PER_WINDOW,
        REACTION_WINDOW,
        "Too many reactions. Please slow down.",
    )
    .await
}

pub async fn enforce_read_mark_rate_limit(
    redis: &SharedRedis,
    user_id: Uuid,
) -> Result<(), AppError> {
    enforce_rate_limit(
        redis,
        format!("notifications:read:user:{user_id}"),
        READ_MARKS_PER_MINUTE,
        Duration::from_secs(60),
        "Too many read updates. Please slow down.",
    )
    .await
}

/// Changes to servers and their channels, categories, roles and members per user. Generous for a
/// person who sets up a server, too low to keep every member's client reloading.
const COMMUNITY_CHANGES_PER_MINUTE: usize = 120;
/// Changes to group conversations (name, members) per user.
const GROUP_CHANGES_PER_MINUTE: usize = 20;
/// Pins set or removed per user, shared by server channels and DMs.
const PIN_CHANGES_PER_MINUTE: usize = 30;
/// Messages deleted per user, shared by server channels and DMs.
const MESSAGE_DELETES_PER_MINUTE: usize = 60;

/// Counts one write request against the user's budget for changes to servers. The members of a
/// server hear about each change, and their clients may reload data for it.
pub async fn enforce_community_change_rate_limit(
    redis: &SharedRedis,
    user_id: Uuid,
) -> Result<(), AppError> {
    enforce_rate_limit(
        redis,
        format!("community:changes:user:{user_id}"),
        COMMUNITY_CHANGES_PER_MINUTE,
        Duration::from_secs(60),
        "Too many changes. Please wait a minute and try again.",
    )
    .await
}

pub async fn enforce_group_change_rate_limit(
    redis: &SharedRedis,
    user_id: Uuid,
) -> Result<(), AppError> {
    enforce_rate_limit(
        redis,
        format!("dm_group:changes:user:{user_id}"),
        GROUP_CHANGES_PER_MINUTE,
        Duration::from_secs(60),
        "Too many changes to groups. Please wait a minute and try again.",
    )
    .await
}

pub async fn enforce_pin_rate_limit(redis: &SharedRedis, user_id: Uuid) -> Result<(), AppError> {
    enforce_rate_limit(
        redis,
        format!("pins:user:{user_id}"),
        PIN_CHANGES_PER_MINUTE,
        Duration::from_secs(60),
        "Too many pin changes. Please wait a minute and try again.",
    )
    .await
}

pub async fn enforce_message_delete_rate_limit(
    redis: &SharedRedis,
    user_id: Uuid,
) -> Result<(), AppError> {
    enforce_rate_limit(
        redis,
        format!("messages:delete:user:{user_id}"),
        MESSAGE_DELETES_PER_MINUTE,
        Duration::from_secs(60),
        "Too many messages deleted. Please wait a minute and try again.",
    )
    .await
}

/// Records one event in the sliding window stored at `redis_key` and returns how many events
/// the window now holds. Like [`enforce_rate_limit`] it runs atomically with a unique member per
/// event, so concurrent and same-millisecond events are all counted; it never refuses.
pub async fn record_sliding_window_event(
    redis: &SharedRedis,
    redis_key: &str,
    window: Duration,
) -> redis::RedisResult<i64> {
    let mut conn = redis.connection().await?;
    let now_ms = now_epoch_millis();
    let cutoff = now_ms.saturating_sub(window.as_millis() as i64);
    let ttl_secs = window.as_secs().saturating_add(60).max(1);
    redis::Script::new(SLIDING_WINDOW_COUNT_SCRIPT)
        .key(redis_key)
        .arg(cutoff)
        .arg(now_ms)
        .arg(rate_limit_member(now_ms, Uuid::new_v4()))
        .arg(ttl_secs as i64)
        .invoke_async(&mut conn)
        .await
}

fn fixed_window_ttl_secs(window: Duration) -> i64 {
    window.as_secs().max(1) as i64
}

/// Adds one to the fixed-window counter at `key` and returns the new count. The window starts
/// with the first increment and later increments do not extend it.
pub async fn increment_fixed_window_counter(
    conn: &mut ConnectionManager,
    key: &str,
    window: Duration,
) -> redis::RedisResult<i64> {
    redis::Script::new(FIXED_WINDOW_INCREMENT_SCRIPT)
        .key(key)
        .arg(fixed_window_ttl_secs(window))
        .invoke_async(conn)
        .await
}

/// Takes back one increment of the fixed-window counter at `key` and returns the new count. The
/// window keeps its end.
pub async fn decrement_fixed_window_counter(
    conn: &mut ConnectionManager,
    key: &str,
) -> redis::RedisResult<i64> {
    redis::Script::new(FIXED_WINDOW_DECREMENT_SCRIPT)
        .key(key)
        .invoke_async(conn)
        .await
}

/// Returns the fixed-window counter at `key` (0 when absent) and restores its expiry if it lost it.
pub async fn read_fixed_window_counter(
    conn: &mut ConnectionManager,
    key: &str,
    window: Duration,
) -> redis::RedisResult<i64> {
    redis::Script::new(FIXED_WINDOW_READ_SCRIPT)
        .key(key)
        .arg(fixed_window_ttl_secs(window))
        .invoke_async(conn)
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use redis::AsyncCommands;

    fn redis_test_client() -> Option<SharedRedis> {
        let url = std::env::var("TEST_REDIS_URL").ok()?;
        Some(SharedRedis::new(
            redis::Client::open(url).expect("TEST_REDIS_URL must be a valid Redis URL"),
        ))
    }

    #[test]
    fn long_rate_limit_keys_are_stored_as_fixed_length_hashes() {
        assert_eq!(rate_limit_key("auth:login:alice"), "rate:auth:login:alice");

        let long = format!("auth:login:{}", "x".repeat(1024 * 1024));
        let other = format!("auth:login:{}y", "x".repeat(1024 * 1024));
        let key = rate_limit_key(&long);
        assert!(key.starts_with("rate:sha256:"));
        assert_eq!(key.len(), "rate:sha256:".len() + 64);
        assert_eq!(key, rate_limit_key(&long));
        assert_ne!(key, rate_limit_key(&other));
    }

    #[test]
    fn rate_limit_members_are_unique_per_request() {
        let now_ms = 1_700_000_000_000;
        let first = rate_limit_member(now_ms, Uuid::from_u128(1));
        let second = rate_limit_member(now_ms, Uuid::from_u128(2));

        assert_ne!(first, second);
        assert!(first.starts_with(&format!("{now_ms}:")));
        assert!(second.starts_with(&format!("{now_ms}:")));
    }

    #[tokio::test]
    async fn allows_requests_under_limit() {
        let Some(client) = redis_test_client() else {
            return;
        };
        let key = format!("test:under_limit:{}", now_epoch_millis());
        let window = Duration::from_secs(60);
        for _ in 0..3 {
            enforce_rate_limit(&client, key.clone(), 5, window, "limit")
                .await
                .unwrap();
        }
    }

    #[tokio::test]
    async fn rejects_over_limit() {
        let Some(client) = redis_test_client() else {
            return;
        };
        let key = format!("test:over_limit:{}", now_epoch_millis());
        let window = Duration::from_secs(60);
        let max = 2usize;
        enforce_rate_limit(&client, key.clone(), max, window, "limit")
            .await
            .unwrap();
        enforce_rate_limit(&client, key.clone(), max, window, "limit")
            .await
            .unwrap();
        let err = enforce_rate_limit(&client, key.clone(), max, window, "limit")
            .await
            .unwrap_err();
        match &err {
            crate::errors::AppError::TooManyRequests(msg) => assert_eq!(msg, "limit"),
            _ => panic!("expected TooManyRequests"),
        }
    }

    #[tokio::test]
    async fn window_expires_old_entries() {
        let Some(client) = redis_test_client() else {
            return;
        };
        let key = format!("test:window:{}", now_epoch_millis());
        let window = Duration::from_millis(200);
        enforce_rate_limit(&client, key.clone(), 1, window, "limit")
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(400)).await;
        // After window, one more request should be allowed
        enforce_rate_limit(&client, key.clone(), 1, window, "limit")
            .await
            .unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn concurrent_requests_are_capped_atomically() {
        let Some(client) = redis_test_client() else {
            return;
        };
        let key = format!("test:concurrent:{}", now_epoch_millis());
        let window = Duration::from_secs(60);
        let max = 5usize;

        let attempts = (0..32).map(|_| {
            let client = client.clone();
            let key = key.clone();
            tokio::spawn(async move {
                enforce_rate_limit(&client, key, max, window, "limit")
                    .await
                    .is_ok()
            })
        });

        let results = futures::future::join_all(attempts).await;
        let allowed = results
            .into_iter()
            .filter(|result| result.as_ref().is_ok_and(|allowed| *allowed))
            .count();

        assert_eq!(allowed, max);

        let mut conn = client.connection().await.unwrap();
        let stored: isize = conn.zcard(rate_limit_key(&key)).await.unwrap();
        assert_eq!(stored, max as isize);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn sliding_window_counts_every_concurrent_event() {
        let Some(client) = redis_test_client() else {
            return;
        };
        let key = format!("test:sliding-count:{}", Uuid::new_v4());
        let window = Duration::from_secs(60);

        let events = (0..32).map(|_| {
            let client = client.clone();
            let key = key.clone();
            tokio::spawn(async move {
                record_sliding_window_event(&client, &key, window)
                    .await
                    .unwrap()
            })
        });
        let mut counts: Vec<i64> = futures::future::join_all(events)
            .await
            .into_iter()
            .map(Result::unwrap)
            .collect();
        counts.sort_unstable();

        // Each event saw a distinct count, so none collapsed into another.
        assert_eq!(counts, (1..=32).collect::<Vec<i64>>());
        let mut conn = client.connection().await.unwrap();
        let _: () = conn.del(&key).await.unwrap();
    }

    #[tokio::test]
    async fn fixed_window_counter_expires_from_the_first_increment() {
        let Some(client) = redis_test_client() else {
            return;
        };
        let key = format!("test:fixed-window:{}", Uuid::new_v4());
        let window = Duration::from_secs(600);
        let mut conn = client.connection().await.unwrap();

        let count = increment_fixed_window_counter(&mut conn, &key, window)
            .await
            .unwrap();
        assert_eq!(count, 1);
        let ttl: i64 = conn.ttl(&key).await.unwrap();
        assert!((1..=600).contains(&ttl), "ttl {ttl}");

        // Later increments keep the window the first one started.
        let _: bool = conn.expire(&key, 30).await.unwrap();
        let count = increment_fixed_window_counter(&mut conn, &key, window)
            .await
            .unwrap();
        assert_eq!(count, 2);
        let ttl: i64 = conn.ttl(&key).await.unwrap();
        assert!((1..=30).contains(&ttl), "ttl {ttl}");
        let _: () = conn.del(&key).await.unwrap();
    }

    #[tokio::test]
    async fn taking_back_an_increment_keeps_the_window_and_never_goes_below_zero() {
        let Some(client) = redis_test_client() else {
            return;
        };
        let key = format!("test:fixed-window-decrement:{}", Uuid::new_v4());
        let mut conn = client.connection().await.unwrap();
        assert_eq!(
            decrement_fixed_window_counter(&mut conn, &key)
                .await
                .unwrap(),
            0
        );
        let exists: bool = conn.exists(&key).await.unwrap();
        assert!(!exists, "taking back must not create the counter");

        increment_fixed_window_counter(&mut conn, &key, Duration::from_secs(600))
            .await
            .unwrap();
        let _: bool = conn.expire(&key, 30).await.unwrap();
        for _ in 0..2 {
            assert_eq!(
                decrement_fixed_window_counter(&mut conn, &key)
                    .await
                    .unwrap(),
                0
            );
        }
        let ttl: i64 = conn.ttl(&key).await.unwrap();
        assert!((1..=30).contains(&ttl), "ttl {ttl}");
        let _: () = conn.del(&key).await.unwrap();
    }

    #[tokio::test]
    async fn fixed_window_counter_without_expiry_regains_it_on_increment() {
        let Some(client) = redis_test_client() else {
            return;
        };
        let key = format!("test:fixed-window-repair:{}", Uuid::new_v4());
        let window = Duration::from_secs(600);
        let mut conn = client.connection().await.unwrap();

        // A counter without an expiry, as an interrupted INCR + EXPIRE could leave it.
        let _: () = conn.set(&key, 3).await.unwrap();
        let ttl: i64 = conn.ttl(&key).await.unwrap();
        assert_eq!(ttl, -1);

        let count = increment_fixed_window_counter(&mut conn, &key, window)
            .await
            .unwrap();
        assert_eq!(count, 4);
        let ttl: i64 = conn.ttl(&key).await.unwrap();
        assert!((1..=600).contains(&ttl), "ttl {ttl}");
        let _: () = conn.del(&key).await.unwrap();
    }

    #[tokio::test]
    async fn reading_a_blocking_counter_without_expiry_restores_it() {
        let Some(client) = redis_test_client() else {
            return;
        };
        let key = format!("test:fixed-window-read:{}", Uuid::new_v4());
        let window = Duration::from_secs(600);
        let mut conn = client.connection().await.unwrap();

        let count = read_fixed_window_counter(&mut conn, &key, window)
            .await
            .unwrap();
        assert_eq!(count, 0);
        let exists: bool = conn.exists(&key).await.unwrap();
        assert!(!exists, "reading must not create the counter");

        // A counter past every limit is only read, never incremented, so reading must repair it.
        let _: () = conn.set(&key, 50).await.unwrap();
        let count = read_fixed_window_counter(&mut conn, &key, window)
            .await
            .unwrap();
        assert_eq!(count, 50);
        let ttl: i64 = conn.ttl(&key).await.unwrap();
        assert!((1..=600).contains(&ttl), "ttl {ttl}");

        // An existing expiry is left as it is.
        let _: bool = conn.expire(&key, 30).await.unwrap();
        read_fixed_window_counter(&mut conn, &key, window)
            .await
            .unwrap();
        let ttl: i64 = conn.ttl(&key).await.unwrap();
        assert!((1..=30).contains(&ttl), "ttl {ttl}");
        let _: () = conn.del(&key).await.unwrap();
    }
}

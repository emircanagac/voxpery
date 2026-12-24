//! Requests to addresses that users wrote: only to hosts on the public internet. The host is
//! resolved once, every address it resolves to is checked, and the connection goes to exactly those
//! addresses, so a name that changes its answer in between cannot reach the local network.

use std::{collections::HashSet, net::SocketAddr, time::Duration};

use reqwest::redirect::Policy;
use tokio::net::lookup_host;

use crate::{errors::AppError, services::avatar_images::is_private_or_local_ip};

fn validate_public_resolved_addrs(
    addrs: impl IntoIterator<Item = SocketAddr>,
) -> Result<Vec<SocketAddr>, AppError> {
    let mut seen = HashSet::new();
    let resolved: Vec<SocketAddr> = addrs
        .into_iter()
        .filter(|addr| seen.insert(*addr))
        .collect();
    if resolved.is_empty() {
        return Err(AppError::Validation(
            "Image URL host could not be resolved".into(),
        ));
    }

    if resolved
        .iter()
        .map(SocketAddr::ip)
        .any(|ip| is_private_or_local_ip(&ip))
    {
        return Err(AppError::Validation(
            "Image URL cannot resolve to local or private network addresses".into(),
        ));
    }

    Ok(resolved)
}

async fn resolve_public_host_addrs(host: &str, port: u16) -> Result<Vec<SocketAddr>, AppError> {
    let addrs = lookup_host((host, port))
        .await
        .map_err(|_| AppError::Validation("Image URL host could not be resolved".into()))?;

    validate_public_resolved_addrs(addrs)
}

fn build_pinned_client(
    host: &str,
    resolved_addrs: &[SocketAddr],
    timeout: Duration,
) -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .redirect(Policy::none())
        .timeout(timeout)
        .no_proxy()
        .resolve_to_addrs(host, resolved_addrs)
        .build()
        .map_err(|e| AppError::Internal(format!("HTTP client build failed: {e}")))
}

/// A client that reaches only the public addresses of `host` and follows no redirects: each new
/// address has to be checked again.
pub async fn public_host_client(
    host: &str,
    port: u16,
    timeout: Duration,
) -> Result<reqwest::Client, AppError> {
    let addrs = resolve_public_host_addrs(host, port).await?;
    build_pinned_client(host, &addrs, timeout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn rejects_private_dns_resolution() {
        let err = resolve_public_host_addrs("localhost", 443)
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));
    }

    #[test]
    fn rejects_mixed_private_and_public_resolved_addrs() {
        let addrs = [
            SocketAddr::from(([93, 184, 216, 34], 443)),
            SocketAddr::from(([127, 0, 0, 1], 443)),
        ];

        let err = validate_public_resolved_addrs(addrs).unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));
    }

    #[test]
    fn keeps_unique_public_resolved_addrs() {
        let addr = SocketAddr::from(([93, 184, 216, 34], 443));
        let resolved = validate_public_resolved_addrs([addr, addr]).unwrap();
        assert_eq!(resolved, vec![addr]);
    }

    #[test]
    fn builds_proxy_client_with_pinned_public_addrs() {
        let addrs = [SocketAddr::from(([93, 184, 216, 34], 443))];
        let client = build_pinned_client("example.com", &addrs, Duration::from_secs(1));
        assert!(client.is_ok());
    }
}

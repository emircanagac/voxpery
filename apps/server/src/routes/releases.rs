use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::{extract::State, routing::get, Json, Router};
use serde::{Deserialize, Serialize};
use tokio::sync::{Mutex, RwLock};

use crate::{errors::AppError, AppState};

const GITHUB_RELEASES_LATEST_URL: &str =
    "https://api.github.com/repos/emircanagac/voxpery/releases/latest";
const RELEASE_FRESH_FOR: Duration = Duration::from_secs(900);
/// How long a failed request to GitHub is remembered. Anyone may ask for the release without
/// signing in, so an unreachable GitHub must not be asked again on every request.
const FAILURE_REMEMBERED_FOR: Duration = Duration::from_secs(60);

/// The newest release as GitHub last described it, shared by all requests.
#[derive(Debug)]
pub struct LatestRelease {
    source_url: String,
    known: RwLock<KnownRelease>,
    /// Held while GitHub is asked, so requests at the same moment send one question.
    asking: Mutex<()>,
}

#[derive(Debug, Default)]
struct KnownRelease {
    answer: Option<(LatestReleaseResponse, Instant)>,
    failed_at: Option<Instant>,
}

/// What is known without asking GitHub.
enum Known {
    /// Good enough for now: a recent answer, or the last one while GitHub is not reachable.
    Usable(LatestReleaseResponse),
    /// GitHub did not answer a moment ago, and nothing older is known.
    Unavailable,
    /// GitHub should be asked. An older answer, if there is one, does for everyone who would
    /// only wait for somebody else's question.
    Outdated(Option<LatestReleaseResponse>),
}

impl Default for LatestRelease {
    fn default() -> Self {
        Self::from_url(GITHUB_RELEASES_LATEST_URL)
    }
}

impl LatestRelease {
    pub fn from_url(source_url: &str) -> Self {
        Self {
            source_url: source_url.to_string(),
            known: RwLock::default(),
            asking: Mutex::default(),
        }
    }

    async fn known(&self) -> Known {
        let known = self.known.read().await;
        let failed_recently = known
            .failed_at
            .is_some_and(|at| at.elapsed() < FAILURE_REMEMBERED_FOR);
        match &known.answer {
            Some((answer, at)) if failed_recently || at.elapsed() < RELEASE_FRESH_FOR => {
                Known::Usable(answer.clone())
            }
            None if failed_recently => Known::Unavailable,
            answer => Known::Outdated(answer.as_ref().map(|(answer, _)| answer.clone())),
        }
    }

    async fn get(&self, client: &reqwest::Client) -> Result<LatestReleaseResponse, AppError> {
        let _asking = match self.known().await {
            Known::Usable(answer) => return Ok(answer),
            Known::Unavailable => return Err(AppError::ServiceUnavailable),
            Known::Outdated(Some(older)) => match self.asking.try_lock() {
                Ok(asking) => asking,
                Err(_) => return Ok(older),
            },
            Known::Outdated(None) => self.asking.lock().await,
        };
        // Whoever held the lock before may have brought the answer.
        let older = match self.known().await {
            Known::Usable(answer) => return Ok(answer),
            Known::Unavailable => return Err(AppError::ServiceUnavailable),
            Known::Outdated(older) => older,
        };
        match fetch_latest_release(client, &self.source_url).await {
            Ok(answer) => {
                *self.known.write().await = KnownRelease {
                    answer: Some((answer.clone(), Instant::now())),
                    failed_at: None,
                };
                Ok(answer)
            }
            Err(error) => {
                tracing::warn!("The latest release could not be read from GitHub: {error}");
                self.known.write().await.failed_at = Some(Instant::now());
                older.ok_or(AppError::ServiceUnavailable)
            }
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct LatestReleaseResponse {
    pub tag: Option<String>,
    pub html_url: String,
    pub published_at: Option<String>,
    pub downloads: LatestReleaseDownloads,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct LatestReleaseDownloads {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub windows: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub macos: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linux: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubReleaseResponse {
    tag_name: Option<String>,
    html_url: Option<String>,
    published_at: Option<String>,
    assets: Option<Vec<GithubReleaseAsset>>,
}

#[derive(Debug, Deserialize)]
struct GithubReleaseAsset {
    name: String,
    browser_download_url: String,
}

pub fn router(_state: Arc<AppState>) -> Router<Arc<AppState>> {
    Router::new().route("/latest", get(latest_release))
}

async fn latest_release(
    State(state): State<Arc<AppState>>,
) -> Result<Json<LatestReleaseResponse>, AppError> {
    let release = state.latest_release.get(&state.release_http_client).await?;
    Ok(Json(release))
}

async fn fetch_latest_release(
    client: &reqwest::Client,
    url: &str,
) -> Result<LatestReleaseResponse, reqwest::Error> {
    let release = client
        .get(url)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await?
        .error_for_status()?
        .json::<GithubReleaseResponse>()
        .await?;

    let assets = release.assets.unwrap_or_default();

    Ok(LatestReleaseResponse {
        tag: release.tag_name,
        html_url: release.html_url.unwrap_or_else(|| {
            "https://github.com/emircanagac/voxpery/releases/latest".to_string()
        }),
        published_at: release.published_at,
        downloads: LatestReleaseDownloads {
            windows: pick_windows_installer(&assets),
            macos: pick_macos_installer(&assets),
            linux: pick_linux_installer(&assets),
        },
    })
}

fn installable_assets(assets: &[GithubReleaseAsset]) -> impl Iterator<Item = &GithubReleaseAsset> {
    assets.iter().filter(|asset| {
        let name = asset.name.to_ascii_lowercase();
        !name.ends_with(".sig")
            && !name.ends_with(".sha256")
            && !name.ends_with(".json")
            && !name.ends_with(".txt")
    })
}

fn pick_windows_installer(assets: &[GithubReleaseAsset]) -> Option<String> {
    installable_assets(assets)
        .find(|asset| asset.name.to_ascii_lowercase().ends_with(".exe"))
        .or_else(|| {
            installable_assets(assets)
                .find(|asset| asset.name.to_ascii_lowercase().ends_with(".msi"))
        })
        .map(|asset| asset.browser_download_url.clone())
}

fn pick_macos_installer(assets: &[GithubReleaseAsset]) -> Option<String> {
    installable_assets(assets)
        .find(|asset| asset.name.to_ascii_lowercase().ends_with(".dmg"))
        .or_else(|| {
            installable_assets(assets)
                .find(|asset| asset.name.to_ascii_lowercase().contains(".app.tar.gz"))
        })
        .map(|asset| asset.browser_download_url.clone())
}

fn pick_linux_installer(assets: &[GithubReleaseAsset]) -> Option<String> {
    installable_assets(assets)
        .find(|asset| asset.name.to_ascii_lowercase().ends_with(".appimage"))
        .or_else(|| {
            installable_assets(assets)
                .find(|asset| asset.name.to_ascii_lowercase().ends_with(".deb"))
        })
        .or_else(|| {
            installable_assets(assets)
                .find(|asset| asset.name.to_ascii_lowercase().ends_with(".rpm"))
        })
        .map(|asset| asset.browser_download_url.clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    /// A stand-in for GitHub that counts the questions and can be told to fail.
    async fn release_source() -> (LatestRelease, Arc<AtomicUsize>, Arc<AtomicBool>) {
        let (asked, failing) = (
            Arc::new(AtomicUsize::new(0)),
            Arc::new(AtomicBool::new(true)),
        );
        let (count, fails) = (asked.clone(), failing.clone());
        let app = Router::<()>::new().route(
            "/latest",
            get(move || {
                let (count, fails) = (count.clone(), fails.clone());
                async move {
                    count.fetch_add(1, Ordering::SeqCst);
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    if fails.load(Ordering::SeqCst) {
                        return Err(axum::http::StatusCode::FORBIDDEN);
                    }
                    Ok(Json(serde_json::json!({ "tag_name": "v9.9.9" })))
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let release = LatestRelease::from_url(&format!("http://{address}/latest"));
        (release, asked, failing)
    }

    async fn ask_together(release: &LatestRelease) -> Vec<Result<Option<String>, AppError>> {
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        futures::future::join_all(
            (0..5).map(|_| async { release.get(&client).await.map(|answer| answer.tag) }),
        )
        .await
    }

    #[tokio::test]
    async fn an_unreachable_github_is_asked_once_and_answers_503() {
        let (release, asked, failing) = release_source().await;
        for _ in 0..2 {
            for answer in ask_together(&release).await {
                assert!(matches!(answer, Err(AppError::ServiceUnavailable)));
            }
        }
        assert_eq!(asked.load(Ordering::SeqCst), 1);

        // Once the failure is forgotten, one request asks again for everybody.
        failing.store(false, Ordering::SeqCst);
        release.known.write().await.failed_at = None;
        for answer in ask_together(&release).await {
            assert_eq!(answer.unwrap().as_deref(), Some("v9.9.9"));
        }
        assert_eq!(asked.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn an_older_answer_is_used_while_github_does_not_answer() {
        let (release, asked, failing) = release_source().await;
        failing.store(false, Ordering::SeqCst);
        ask_together(&release).await;
        assert_eq!(asked.load(Ordering::SeqCst), 1);

        failing.store(true, Ordering::SeqCst);
        // As if the answer were old: it stays, but it is no longer fresh.
        let long_ago = Instant::now().checked_sub(RELEASE_FRESH_FOR).unwrap();
        release.known.write().await.answer.as_mut().unwrap().1 = long_ago;
        for _ in 0..2 {
            for answer in ask_together(&release).await {
                assert_eq!(answer.unwrap().as_deref(), Some("v9.9.9"));
            }
        }
        assert_eq!(asked.load(Ordering::SeqCst), 2);
    }

    fn asset(name: &str, url: &str) -> GithubReleaseAsset {
        GithubReleaseAsset {
            name: name.to_string(),
            browser_download_url: url.to_string(),
        }
    }

    #[test]
    fn picks_expected_platform_installers() {
        let assets = vec![
            asset("Voxpery_0.1.6_x64-setup.exe", "https://example.com/app.exe"),
            asset("Voxpery_0.1.6_x64.dmg", "https://example.com/app.dmg"),
            asset("Voxpery_0.1.6_amd64.deb", "https://example.com/app.deb"),
        ];

        assert_eq!(
            pick_windows_installer(&assets).as_deref(),
            Some("https://example.com/app.exe")
        );
        assert_eq!(
            pick_macos_installer(&assets).as_deref(),
            Some("https://example.com/app.dmg")
        );
        assert_eq!(
            pick_linux_installer(&assets).as_deref(),
            Some("https://example.com/app.deb")
        );
    }

    #[test]
    fn ignores_signature_and_metadata_assets() {
        let assets = vec![
            asset("latest.json", "https://example.com/latest.json"),
            asset(
                "Voxpery_0.1.6_x64-setup.exe.sig",
                "https://example.com/app.exe.sig",
            ),
            asset("Voxpery_0.1.6_x64-setup.exe", "https://example.com/app.exe"),
        ];

        assert_eq!(
            pick_windows_installer(&assets).as_deref(),
            Some("https://example.com/app.exe")
        );
    }
}

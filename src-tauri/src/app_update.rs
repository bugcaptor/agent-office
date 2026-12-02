//! 앱 업데이트 확인과 설치 파일 받기.
//!
//! GitHub 최신 릴리즈(`.github/workflows/release.yml`이 올린 것)를 확인해 새 버전을 알리고,
//! 사람이 "받기"를 누르면 이 OS용 설치 파일을 받아 GitHub가 준 SHA-256(`digest`)으로
//! 대조한 뒤 OS에 연다(macOS는 DMG 마운트 창, Windows는 setup.exe 실행). 설치 자체는
//! 사람이 마친다 — Tauri updater 플러그인·별도 서명 키는 쓰지 않는다.
//!
//! 받기는 렌더러가 준 URL을 쓰지 않는다. Rust가 최신 릴리즈를 다시 조회해 정한 파일만
//! 받으므로 렌더러가 임의 주소를 받게 할 수 없다.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const RELEASES_LATEST_API: &str = "https://api.github.com/repos/bugcaptor/agent-office/releases/latest";
const DOWNLOAD_PREFIX: &str = "https://github.com/bugcaptor/agent-office/releases/download/";
const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// 받은 설치 파일을 두는 곳(`app_data_dir` 아래). 받을 때마다 비운다.
pub const UPDATES_DIR: &str = "updates";

/// 이 빌드가 받을 설치 파일 이름의 끝. 릴리즈가 만들지 않는 플랫폼이면 `None`
/// (그때는 릴리즈 페이지만 연다).
pub fn asset_suffix() -> Option<&'static str> {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        Some("_aarch64.dmg")
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        Some("_x64-setup.exe")
    } else {
        None
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAsset {
    pub name: String,
    pub size: u64,
    #[serde(skip)]
    pub url: String,
    #[serde(skip)]
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
    pub newer: bool,
    pub notes: String,
    pub page_url: String,
    pub published_at: Option<String>,
    /// 이 OS용 설치 파일. 없으면 받기 대신 릴리즈 페이지를 연다.
    pub asset: Option<UpdateAsset>,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub received: u64,
    pub total: u64,
}

#[derive(Deserialize)]
struct GhRelease {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    html_url: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<GhAsset>,
}

#[derive(Deserialize)]
struct GhAsset {
    name: String,
    size: u64,
    browser_download_url: String,
    #[serde(default)]
    digest: Option<String>,
}

/// `v1.2.3` / `1.2.3` → (1, 2, 3). 접미사(`-beta`)가 붙거나 세 자리가 아니면 `None`.
pub fn parse_version(text: &str) -> Option<(u64, u64, u64)> {
    let mut parts = text.trim().trim_start_matches('v').split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

pub fn is_newer(latest: &str, current: &str) -> bool {
    match (parse_version(latest), parse_version(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

/// `sha256:<64자 hex>`에서 hex만(소문자). 형식이 다르면 `None`.
fn sha256_of_digest(digest: &str) -> Option<String> {
    let hex = digest.strip_prefix("sha256:")?;
    (hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit())).then(|| hex.to_ascii_lowercase())
}

fn pick_asset(assets: &[GhAsset], suffix: Option<&str>) -> Option<UpdateAsset> {
    let suffix = suffix?;
    assets.iter().find_map(|a| {
        let safe_name = !a.name.contains(['/', '\\']) && !a.name.starts_with('.');
        if !safe_name || !a.name.ends_with(suffix) || !a.browser_download_url.starts_with(DOWNLOAD_PREFIX) {
            return None;
        }
        // 대조할 해시가 없는 파일은 받지 않는다.
        let sha256 = sha256_of_digest(a.digest.as_deref()?)?;
        Some(UpdateAsset { name: a.name.clone(), size: a.size, url: a.browser_download_url.clone(), sha256 })
    })
}

fn info_from_release(release: GhRelease, current: &str, suffix: Option<&str>) -> UpdateInfo {
    let latest = release.tag_name.trim_start_matches('v').to_string();
    UpdateInfo {
        newer: is_newer(&latest, current),
        current: current.to_string(),
        latest,
        notes: release.body.unwrap_or_default(),
        page_url: release.html_url,
        published_at: release.published_at,
        asset: pick_asset(&release.assets, suffix),
    }
}

fn client(timeout: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("agent-office/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .timeout(timeout)
        .tls_built_in_webpki_certs(true)
        .tls_built_in_native_certs(true)
        .build()
        .map_err(|e| e.to_string())
}

pub async fn check() -> Result<UpdateInfo, String> {
    check_against(env!("CARGO_PKG_VERSION")).await
}

async fn check_against(current: &str) -> Result<UpdateInfo, String> {
    let resp = client(CHECK_TIMEOUT)?
        .get(RELEASES_LATEST_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("GitHub HTTP {}", status.as_u16()));
    }
    let release: GhRelease = resp.json().await.map_err(|e| e.to_string())?;
    Ok(info_from_release(release, current, asset_suffix()))
}

/// 동시에 두 번 받지 않게 막는다.
static DOWNLOADING: AtomicBool = AtomicBool::new(false);

struct DownloadGuard;
impl DownloadGuard {
    fn acquire() -> Result<Self, String> {
        DOWNLOADING
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| DownloadGuard)
            .map_err(|_| "already-downloading".to_string())
    }
}
impl Drop for DownloadGuard {
    fn drop(&mut self) {
        DOWNLOADING.store(false, Ordering::SeqCst);
    }
}

fn clear_dir(dir: &Path) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// 최신 릴리즈를 다시 조회해 이 OS용 설치 파일을 `dir`에 받고 SHA-256을 대조한다.
/// 받은 파일 경로와 그 버전을 돌려준다.
pub async fn download(dir: &Path, on_progress: impl FnMut(DownloadProgress)) -> Result<(PathBuf, String), String> {
    download_against(dir, env!("CARGO_PKG_VERSION"), on_progress).await
}

async fn download_against(
    dir: &Path,
    current: &str,
    mut on_progress: impl FnMut(DownloadProgress),
) -> Result<(PathBuf, String), String> {
    let _guard = DownloadGuard::acquire()?;
    let info = check_against(current).await?;
    if !info.newer {
        return Err("not-newer".into());
    }
    let asset = info.asset.ok_or_else(|| "no-asset".to_string())?;

    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    clear_dir(dir);
    let part = dir.join(format!("{}.part", asset.name));
    let target = dir.join(&asset.name);

    let mut resp = client(DOWNLOAD_TIMEOUT)?.get(&asset.url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("download HTTP {}", resp.status().as_u16()));
    }
    let total = resp.content_length().unwrap_or(asset.size);
    let mut file = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut received = 0u64;
    let mut reported = 0u64;
    on_progress(DownloadProgress { received, total });
    let result: Result<(), String> = async {
        while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
            file.write_all(&chunk).map_err(|e| e.to_string())?;
            hasher.update(&chunk);
            received += chunk.len() as u64;
            // 1% 또는 512KiB마다 한 번만 알린다.
            if received - reported >= (total / 100).max(512 * 1024) {
                reported = received;
                on_progress(DownloadProgress { received, total });
            }
        }
        file.flush().map_err(|e| e.to_string())
    }
    .await;
    drop(file);
    if let Err(e) = result {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    on_progress(DownloadProgress { received, total });

    let actual = format!("{:x}", hasher.finalize());
    if actual != asset.sha256 {
        let _ = std::fs::remove_file(&part);
        return Err("checksum-mismatch".into());
    }
    std::fs::rename(&part, &target).map_err(|e| e.to_string())?;
    Ok((target, info.latest))
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEX: &str = "f359eaa470d818f110073134741a05b5cc930877f8302ced25a238de62a8cb8c";

    fn asset(name: &str, digest: Option<&str>) -> GhAsset {
        GhAsset {
            name: name.into(),
            size: 10,
            browser_download_url: format!("{DOWNLOAD_PREFIX}v0.8.1/{name}"),
            digest: digest.map(Into::into),
        }
    }

    #[test]
    fn versions_compare_numerically() {
        assert_eq!(parse_version("v0.10.2"), Some((0, 10, 2)));
        assert_eq!(parse_version("1.2"), None);
        assert_eq!(parse_version("1.2.3-beta"), None);
        assert!(is_newer("0.10.0", "0.9.9"));
        assert!(is_newer("v1.0.0", "0.8.0"));
        assert!(!is_newer("0.8.0", "0.8.0"));
        assert!(!is_newer("0.7.9", "0.8.0"));
        assert!(!is_newer("garbage", "0.8.0"));
    }

    #[test]
    fn picks_platform_asset_with_digest_only() {
        let digest = format!("sha256:{HEX}");
        let assets = vec![
            asset("agent-office_0.8.1_x64-setup.exe", Some(&digest)),
            asset("agent-office_0.8.1_aarch64.dmg", Some(&digest)),
        ];
        let mac = pick_asset(&assets, Some("_aarch64.dmg")).unwrap();
        assert_eq!(mac.name, "agent-office_0.8.1_aarch64.dmg");
        assert_eq!(mac.sha256, HEX);
        assert_eq!(pick_asset(&assets, Some("_x64-setup.exe")).unwrap().name, "agent-office_0.8.1_x64-setup.exe");
        assert!(pick_asset(&assets, None).is_none());
        // 해시 없음·형식 틀림·다른 저장소 주소·경로가 섞인 이름은 받지 않는다.
        assert!(pick_asset(&[asset("a_aarch64.dmg", None)], Some("_aarch64.dmg")).is_none());
        assert!(pick_asset(&[asset("a_aarch64.dmg", Some("sha1:abc"))], Some("_aarch64.dmg")).is_none());
        let mut foreign = asset("a_aarch64.dmg", Some(&digest));
        foreign.browser_download_url = "https://example.com/a_aarch64.dmg".into();
        assert!(pick_asset(&[foreign], Some("_aarch64.dmg")).is_none());
        assert!(pick_asset(&[asset("../a_aarch64.dmg", Some(&digest))], Some("_aarch64.dmg")).is_none());
    }

    #[test]
    fn release_json_becomes_update_info() {
        let json = format!(
            r#"{{"tag_name":"v0.8.1","body":"- 새 기능","html_url":"https://github.com/bugcaptor/agent-office/releases/tag/v0.8.1",
            "published_at":"2026-12-03T00:00:00Z","draft":false,
            "assets":[{{"name":"agent-office_0.8.1_aarch64.dmg","size":42,
            "browser_download_url":"{DOWNLOAD_PREFIX}v0.8.1/agent-office_0.8.1_aarch64.dmg","digest":"sha256:{HEX}"}}]}}"#
        );
        let release: GhRelease = serde_json::from_str(&json).unwrap();
        let info = info_from_release(release, "0.8.0", Some("_aarch64.dmg"));
        assert!(info.newer);
        assert_eq!(info.latest, "0.8.1");
        assert_eq!(info.notes, "- 새 기능");
        assert_eq!(info.asset.as_ref().unwrap().size, 42);
        // 렌더러에는 이름·크기만 간다.
        let value = serde_json::to_value(&info).unwrap();
        assert_eq!(value["asset"], serde_json::json!({ "name": "agent-office_0.8.1_aarch64.dmg", "size": 42 }));
        assert_eq!(value["pageUrl"], "https://github.com/bugcaptor/agent-office/releases/tag/v0.8.1");
    }

    /// 실제 GitHub 응답으로 확인한다: `cargo test --lib app_update -- --ignored`
    #[tokio::test]
    #[ignore = "network"]
    async fn live_check_reads_latest_release() {
        let info = check().await.expect("check");
        assert!(parse_version(&info.latest).is_some(), "{info:?}");
        if asset_suffix().is_some() {
            let asset = info.asset.expect("platform asset with digest");
            assert_eq!(asset.sha256.len(), 64);
        }
    }

    /// 실제 최신 릴리즈의 이 OS용 설치 파일을 받아 SHA-256 대조까지 한다(수십 MB).
    #[tokio::test]
    #[ignore = "network, downloads the real installer"]
    async fn live_download_verifies_checksum() {
        if asset_suffix().is_none() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("agent-office-update-test-{}", std::process::id()));
        let mut calls = 0;
        let (path, version) = download_against(&dir, "0.0.1", |_| calls += 1).await.expect("download");
        assert!(path.is_file() && calls >= 2, "{path:?} {calls}");
        assert!(parse_version(&version).is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_one_download_at_a_time() {
        let first = DownloadGuard::acquire().unwrap();
        assert!(DownloadGuard::acquire().is_err());
        drop(first);
        assert!(DownloadGuard::acquire().is_ok());
    }
}

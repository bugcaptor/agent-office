// src-tauri/src/ipc/commands/app_update.rs
//
// 앱 업데이트: 최신 릴리즈 확인과, 사람이 "받기"를 누른 뒤의 설치 파일 받기·열기.
// 로직은 `crate::app_update`.

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

use crate::app_update::{self, DownloadProgress, UpdateInfo};

#[tauri::command(rename_all = "camelCase")]
pub async fn check_app_update() -> Result<UpdateInfo, String> {
    app_update::check().await
}

/// 받아서 SHA-256을 대조한 설치 파일을 OS에 연다(macOS DMG 창, Windows setup.exe 실행).
/// 연 파일의 버전을 돌려준다.
#[tauri::command(rename_all = "camelCase")]
pub async fn download_app_update(app: AppHandle, channel: Channel<DownloadProgress>) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join(app_update::UPDATES_DIR);
    let (path, version) = app_update::download(&dir, |p| {
        let _ = channel.send(p);
    })
    .await?;
    app.opener()
        .open_path(path.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| format!("open-failed: {e}"))?;
    Ok(version)
}

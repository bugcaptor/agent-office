// src-tauri/src/ipc/commands/repo_memo.rs
//
// 저장소 공유 메모 창(렌더러 `repoMemo/`) 커맨드. 웹 상태판(`webdash/memo_routes.rs`)과 같은
// `repo_memo::screen` 계약을 감싼다: 목록·저장소 하나 읽기·쓰기, 작업 폴더의 저장소 찾기.
use tauri::State;

use crate::repo_memo::screen::{self, Overview, RepoRef, ScreenMemo, ScreenWrite};
use crate::repo_memo::Written;
use crate::state::AppState;

/// 상태와 저장소 목록(메모가 있는 것 + 이 머신·붙은 머신 캐릭터들이 쓰는 것).
#[tauri::command]
pub async fn repo_memo_overview(app_state: State<'_, AppState>) -> Result<Overview, String> {
    let chars = crate::webdash::snapshot::character_repos(&app_state.control_ctx, &app_state.web_dash).await;
    let app_data = app_state.app_data_dir.clone();
    tokio::task::spawn_blocking(move || screen::overview(&app_data, &chars)).await.map_err(|e| e.to_string())
}

/// 폴더가 든 저장소(git이 아니면 kind `none`).
#[tauri::command]
pub async fn repo_memo_repo_of(dir: String, app_state: State<'_, AppState>) -> Result<RepoRef, String> {
    let app_data = app_state.app_data_dir.clone();
    tokio::task::spawn_blocking(move || RepoRef::from(crate::repo_memo::repo_of_dir(&app_data, std::path::Path::new(&dir))))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn repo_memo_read(repo: RepoRef, app_state: State<'_, AppState>) -> Result<ScreenMemo, String> {
    let id = repo.id();
    if id.kind == "none" || id.key.is_empty() {
        return Err(crate::repo_memo::NO_REPO.into());
    }
    let app_data = app_state.app_data_dir.clone();
    tokio::task::spawn_blocking(move || screen::read(&app_data, &id)).await.map_err(|e| e.to_string())
}

/// 쓰기 하나. 오류는 코드(`repo-memo-*`, 판이 다르면 `repo-memo-conflict`).
#[tauri::command]
pub async fn repo_memo_write(request: ScreenWrite, app_state: State<'_, AppState>) -> Result<Written, String> {
    let app_data = app_state.app_data_dir.clone();
    tokio::task::spawn_blocking(move || screen::write(&app_data, request, screen::human())).await.map_err(|e| e.to_string())?
}

// src-tauri/src/ipc/commands/repo_registry.rs
//
// 저장소 등록부(`repo_registry`) 커맨드. 렌더러 스토어 `repoRegistry/repoRegistryStore.ts`가 쓴다.
use tauri::State;

use crate::repo_registry::{self, migrate::Summary, RepoEntry, RepoStore};
use crate::state::AppState;

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

/// 등록부 전부, 층 순서(아래층부터).
#[tauri::command]
pub async fn repo_list(app_state: State<'_, AppState>) -> Result<Vec<RepoEntry>, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || RepoStore::new(&data).list()).await
}

/// 폴더가 든 저장소를 맨 위 층으로 더한다. 같은 저장소(key)가 있으면 `repo-exists`, git이 아니면 `repo-not-git`.
#[tauri::command]
pub async fn repo_add(path: String, app_state: State<'_, AppState>) -> Result<RepoEntry, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || {
        let machine = crate::link::load_machine_id(Some(&data));
        repo_registry::add(&data, &path, &machine)
    })
    .await
}

#[tauri::command]
pub async fn repo_rename(id: String, name: String, app_state: State<'_, AppState>) -> Result<RepoEntry, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || repo_registry::rename(&data, &id, &name)).await
}

#[tauri::command]
pub async fn repo_remove(id: String, app_state: State<'_, AppState>) -> Result<(), String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || repo_registry::remove(&data, &id)).await
}

/// `ids`: 아래층부터 모든 항목의 id.
#[tauri::command]
pub async fn repo_reorder(ids: Vec<String>, app_state: State<'_, AppState>) -> Result<Vec<RepoEntry>, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || repo_registry::reorder(&data, &ids)).await
}

/// 이번 기동의 저장소 분리 이주 요약(한 번만 돌려준다).
#[tauri::command]
pub fn repo_migration_notice() -> Option<Summary> {
    repo_registry::migrate::take_notice()
}

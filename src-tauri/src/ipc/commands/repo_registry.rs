// src-tauri/src/ipc/commands/repo_registry.rs
//
// 저장소 등록부(`repo_registry`) 커맨드. 렌더러 스토어 `repoRegistry/repoRegistryStore.ts`가 쓴다.
use tauri::State;

use crate::repo_registry::{self, migrate::Summary, RepoEntry, RepoStore};
use crate::state::AppState;

/// 등록부 파일이 바뀌었다(앱 밖 `office-task repos add|remove` 포함). 렌더러가 목록을 다시 읽는다.
pub const EVENT_REPO_REGISTRY_CHANGED: &str = "repo-registry-changed";

/// 렌더러에 보내는 등록부 항목: 저장된 값에 지금 폴더가 있는지를 붙인다(`folderMissing`, 없을 때만).
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoView {
    #[serde(flatten)]
    entry: RepoEntry,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    folder_missing: bool,
}

impl From<RepoEntry> for RepoView {
    fn from(entry: RepoEntry) -> Self {
        Self { folder_missing: entry.folder_missing(), entry }
    }
}

fn views(repos: Vec<RepoEntry>) -> Vec<RepoView> {
    repos.into_iter().map(RepoView::from).collect()
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

/// 등록부 전부, 층 순서(아래층부터).
#[tauri::command]
pub async fn repo_list(app_state: State<'_, AppState>) -> Result<Vec<RepoView>, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || RepoStore::new(&data).list().map(views)).await
}

/// 폴더가 든 저장소를 맨 위 층으로 더한다. 같은 체크아웃이 있으면 `repo-exists`, git이 아니면 `repo-not-git`.
#[tauri::command]
pub async fn repo_add(path: String, app_state: State<'_, AppState>) -> Result<RepoView, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || {
        let machine = crate::link::load_machine_id(Some(&data));
        repo_registry::add(&data, &path, &machine).map(RepoView::from)
    })
    .await
}

#[tauri::command]
pub async fn repo_rename(id: String, name: String, app_state: State<'_, AppState>) -> Result<RepoView, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || repo_registry::rename(&data, &id, &name).map(RepoView::from)).await
}

/// 저장소의 워크트리 기본값(true 워크트리·false 저장소에서 바로, null이면 머신 기본값 따름).
#[tauri::command]
pub async fn repo_set_worktree(id: String, worktree: Option<bool>, app_state: State<'_, AppState>) -> Result<RepoView, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || repo_registry::set_worktree(&data, &id, worktree).map(RepoView::from)).await
}

/// 폴더 메모(한 줄, 이모지 가능). 빈 글이면 지운다.
#[tauri::command]
pub async fn repo_set_note(id: String, note: String, app_state: State<'_, AppState>) -> Result<RepoView, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || repo_registry::set_note(&data, &id, &note).map(RepoView::from)).await
}

#[tauri::command]
pub async fn repo_set_default_checkout(id: String, app_state: State<'_, AppState>) -> Result<Vec<RepoView>, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || repo_registry::set_default_checkout(&data, &id).map(views)).await
}

#[tauri::command]
pub async fn repo_remove(id: String, app_state: State<'_, AppState>) -> Result<Vec<RepoView>, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || {
        repo_registry::remove(&data, &id)?;
        RepoStore::new(&data).list().map(views)
    }).await
}

/// `ids`: 아래층부터 모든 항목의 id.
#[tauri::command]
pub async fn repo_reorder(ids: Vec<String>, app_state: State<'_, AppState>) -> Result<Vec<RepoView>, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || repo_registry::reorder(&data, &ids).map(views)).await
}

/// 업무 작업 폴더를 준비하고 그 경로를 돌려준다(브랜치 바꾸기·워크트리 만들기·하위 경로). `repo`가 없거나
/// `{none:true}`면 홈, 등록부에 없는 저장소면 `work-repo-missing`, git 준비 실패는 `link-*` 이유 코드. `label`은 워크트리를
/// 새로 만들 때 이름(슬러그)을 지을 글(주인 업무 제목, 업무 없이 시작이면 첫 지시) — 요약기가 켜져 있으면 영문 이름을 묻는다.
#[tauri::command(rename_all = "camelCase")]
pub async fn repo_prepare_work(
    task_id: String,
    repo: Option<serde_json::Value>,
    label: Option<String>,
    app_state: State<'_, AppState>,
) -> Result<String, String> {
    let data = app_state.app_data_dir.clone();
    let namer = {
        let settings = app_state.settings.read().unwrap();
        repo_registry::worktree_name::WorktreeNamer::new(label.as_deref().unwrap_or(""), &settings, &app_state.key_store)
    };
    blocking(move || repo_registry::prepare_work_dir(&data, repo.as_ref(), &task_id, &crate::session::manager::home_dir(), &namer)).await
}

/// 이번 기동의 저장소 분리 이주 요약(한 번만 돌려준다).
#[tauri::command]
pub fn repo_migration_notice() -> Option<Summary> {
    repo_registry::migrate::take_notice()
}

/// 앱 타워 저장소 상세의 메모 목차·스크립트 수·최근 세션·git(웹 `/api/repos/:id`의 같은 칸).
#[tauri::command]
pub async fn repo_detail_extra(id: String, app_state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let data = app_state.app_data_dir.clone();
    let agents = app_state.store.load().agents;
    blocking(move || crate::webdash::repo_routes::detail_extra(&data, &agents, &id)).await
}

/// 저장소의 업무 워크트리(`.worktrees/*`)와 상태(정리할 수 있는지와 이유). 저장소 탭의 워크트리 목록.
#[tauri::command]
pub async fn repo_worktrees(id: String, app_state: State<'_, AppState>) -> Result<Vec<repo_registry::worktrees::RepoWorktree>, String> {
    let (root, items, cwds) = worktree_inputs(&app_state, &id)?;
    blocking(move || Ok(repo_registry::worktrees::list(&root, &items, &cwds, crate::types::now_ms()))).await
}

/// 워크트리 정리: 병합됐고 깨끗하고 쓰는 세션이 없는 것만 지운다. `only`면 그 하나만, `ids`면 그 목록만(정리 검토에서
/// 사람이 고른 것 — 지금 다시 판정한다). `byHand`(저장소 탭 줄마다 지우기)면 업무가 안 끝났거나 막 만든 것도 지운다.
#[tauri::command(rename_all = "camelCase")]
pub async fn repo_worktrees_clean(
    id: String,
    only: Option<String>,
    ids: Option<Vec<String>>,
    by_hand: Option<bool>,
    app_state: State<'_, AppState>,
) -> Result<repo_registry::worktrees::WorktreeCleanResult, String> {
    let (root, items, cwds) = worktree_inputs(&app_state, &id)?;
    let by_hand = by_hand.unwrap_or(false);
    let only: Option<Vec<String>> = ids.or(only.map(|id| vec![id]));
    blocking(move || Ok(repo_registry::worktrees::clean(&root, &items, &cwds, crate::types::now_ms(), only.as_deref(), by_hand))).await
}

/// 세션이 떠나려는 워크트리의 남은 작업(병합 안 된 커밋·커밋 안 한 변경). `paths`는 세션 시작 폴더·지금 폴더, `target`은
/// 새로 열 폴더(그 워크트리 안이면 떠나는 게 아니다). 재시작·종료 전 확인 창이 쓴다.
#[tauri::command(rename_all = "camelCase")]
pub async fn worktree_leaving_work(paths: Vec<String>, target: Option<String>) -> Result<Vec<repo_registry::worktrees::WorktreeWork>, String> {
    blocking(move || Ok(repo_registry::worktrees::leaving_work(&paths, target.as_deref()))).await
}

/// 등록부 항목의 폴더, 지금 업무 목록, 살아 있는 세션의 시작 폴더.
fn worktree_inputs(app_state: &AppState, id: &str) -> Result<(std::path::PathBuf, Vec<crate::types::WorkItem>, Vec<String>), String> {
    let entry = RepoStore::new(&app_state.app_data_dir).list()?.into_iter().find(|e| e.id == id).ok_or("repo-not-found")?;
    let items = app_state.work_panels_store.load_work_items()?;
    Ok((std::path::PathBuf::from(entry.path), items, app_state.manager.session_cwds()))
}

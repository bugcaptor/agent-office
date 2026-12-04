// src-tauri/src/ipc/commands/repo_scripts.rs
//
// 저장소 스크립트 창(렌더러 `repoScripts/`) 커맨드. 사람이 앱에서 쓰는 쪽이라 만든 이는 `human`이고,
// **활성화(`repo_scripts_set_enabled`)는 여기에만 있다** — 웹 라우트·`office-script`에는 없다.
use tauri::State;

use crate::repo_scripts::{self, Edit, RunView, Script, Started, View};
use crate::state::AppState;

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

/// 캐릭터 작업 폴더 저장소의 스크립트와 이 클론의 실행들.
#[tauri::command(rename_all = "camelCase")]
pub async fn repo_scripts_for_agent(agent_id: String, app_state: State<'_, AppState>) -> Result<View, String> {
    let ctl = app_state.control_ctx.clone();
    blocking(move || repo_scripts::view(&ctl, &agent_id)).await
}

/// 그 캐릭터 저장소에 새 스크립트(비활성으로 시작).
#[tauri::command(rename_all = "camelCase")]
pub async fn repo_scripts_add(
    agent_id: String,
    label: String,
    script: String,
    note: String,
    timeout_min: Option<u32>,
    app_state: State<'_, AppState>,
) -> Result<Script, String> {
    let ctl = app_state.control_ctx.clone();
    blocking(move || {
        let t = repo_scripts::target_of(&ctl, &agent_id)?;
        repo_scripts::add(&ctl.app_data_dir, &t.repo, &label, &script, &note, timeout_min, "human")
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn repo_scripts_edit(key: String, id: String, change: Edit, app_state: State<'_, AppState>) -> Result<Script, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || repo_scripts::edit(&data, &key, &id, &change, "human")).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn repo_scripts_delete(key: String, id: String, app_state: State<'_, AppState>) -> Result<(), String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || repo_scripts::delete(&data, &key, &id)).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn repo_scripts_reorder(key: String, ids: Vec<String>, app_state: State<'_, AppState>) -> Result<(), String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || repo_scripts::reorder(&data, &key, &ids)).await
}

/// 사람이 켜고 끈다. 지금 내용(지문)에 묶인다.
#[tauri::command(rename_all = "camelCase")]
pub async fn repo_scripts_set_enabled(key: String, id: String, enabled: bool, app_state: State<'_, AppState>) -> Result<(), String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || repo_scripts::set_enabled(&data, &key, &id, enabled)).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn repo_scripts_run(agent_id: String, script_id: String, force: bool, app_state: State<'_, AppState>) -> Result<Started, String> {
    let ctl = app_state.control_ctx.clone();
    blocking(move || repo_scripts::start(&ctl, &agent_id, &script_id, force, "app")).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn repo_scripts_stop(agent_id: String, run_id: String, app_state: State<'_, AppState>) -> Result<(), String> {
    let ctl = app_state.control_ctx.clone();
    blocking(move || repo_scripts::stop(&ctl, &agent_id, &run_id)).await
}

/// 실패를 LLM으로 설명받는다(사람이 고른 provider, 없으면 요약기 설정). 바로 `pending`을 돌려준다.
#[tauri::command(rename_all = "camelCase")]
pub async fn repo_scripts_explain(agent_id: String, run_id: String, provider: Option<String>, app_state: State<'_, AppState>) -> Result<RunView, String> {
    let ctl = app_state.control_ctx.clone();
    blocking(move || repo_scripts::explain(ctl, &agent_id, &run_id, provider.as_deref())).await
}

/// 실패를 그 캐릭터에게 메시지로 맡긴다(웹 직접 입력과 같은 길: 입력 대기면 바로, 작업 중이면 대기열).
#[tauri::command(rename_all = "camelCase")]
pub async fn repo_scripts_handoff(agent_id: String, run_id: String, app_state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let ctl = app_state.control_ctx.clone();
    let (ctl2, agent2, run2) = (ctl.clone(), agent_id.clone(), run_id.clone());
    let run = blocking(move || repo_scripts::finished_run(&ctl2, &agent2, &run2)).await?;
    let body = crate::webdash::AgentCommandBody { text: Some(repo_scripts::handoff_text(&run)), quiet: true, ..Default::default() };
    let out = crate::webdash::agent_op(ctl, app_state.web_dash.clone(), &agent_id, "message", body).await?;
    repo_scripts::mark_handed_off(&run.id);
    Ok(out)
}

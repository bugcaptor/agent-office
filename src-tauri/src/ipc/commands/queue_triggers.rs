// src-tauri/src/ipc/commands/queue_triggers.rs
//
// 작업 큐 트리거(`queue_trigger`) 커맨드. 사람이 앱(큐 상세)에서 쓰는 쪽이라 고친 이는 `human`이고,
// **켜기(`queue_trigger_set_enabled`)는 여기에만 있다** — 웹 라우트·`office-task trigger`에는 없다.
// 실행·상태가 바뀌면 `queue-triggers-changed`(루트 id), 사람에게 알릴 실패는 `queue-trigger-alert`(`Alert`)로 알린다.
use tauri::State;

use crate::queue_trigger::{self, Change, RunRecord, TestReport, TriggerView};
use crate::state::AppState;

pub const EVENT_QUEUE_TRIGGERS_CHANGED: &str = "queue-triggers-changed";
pub const EVENT_QUEUE_TRIGGER_ALERT: &str = "queue-trigger-alert";

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

fn view_or_unknown(data: &std::path::Path, root: &str) -> Result<TriggerView, String> {
    queue_trigger::view(data, root)?.ok_or_else(|| "queue-trigger-unknown".into())
}

/// 이 머신의 트리거 전부.
#[tauri::command(rename_all = "camelCase")]
pub async fn queue_triggers_list(app_state: State<'_, AppState>) -> Result<Vec<TriggerView>, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || queue_trigger::list(&data)).await
}

/// 만들거나 고친다(언제나 꺼진 채로 저장).
#[tauri::command(rename_all = "camelCase")]
pub async fn queue_trigger_set(root_id: String, change: Change, app_state: State<'_, AppState>) -> Result<TriggerView, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || {
        queue_trigger::set(&data, &root_id, &change, "human")?;
        view_or_unknown(&data, &root_id)
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn queue_trigger_delete(root_id: String, app_state: State<'_, AppState>) -> Result<(), String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || queue_trigger::delete(&data, &root_id)).await
}

/// 사람이 켜고 끈다. 지금 내용과 큐 담당(지문)에 묶인다.
#[tauri::command(rename_all = "camelCase")]
pub async fn queue_trigger_set_enabled(root_id: String, enabled: bool, app_state: State<'_, AppState>) -> Result<TriggerView, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || {
        queue_trigger::set_enabled(&data, &root_id, enabled)?;
        view_or_unknown(&data, &root_id)
    })
    .await
}

/// 시험 실행: 끝날 때까지 기다려 만들어질 것을 돌려준다. 요청·본 key는 그대로.
#[tauri::command(rename_all = "camelCase")]
pub async fn queue_trigger_test(root_id: String) -> Result<TestReport, String> {
    blocking(move || queue_trigger::runner().test(&root_id)).await
}

/// 지금 한 번 돌린다(켜져 있고 큐도 켜져 있어야 한다). 시작한 실행을 바로 돌려준다.
#[tauri::command(rename_all = "camelCase")]
pub async fn queue_trigger_run_now(root_id: String) -> Result<RunRecord, String> {
    blocking(move || queue_trigger::runner().start(&root_id, "manual")).await
}

/// 도는 실행(시험 포함)을 끊는다.
#[tauri::command(rename_all = "camelCase")]
pub async fn queue_trigger_stop(root_id: String) -> Result<(), String> {
    blocking(move || queue_trigger::runner().stop(&root_id)).await
}

/// 본 key를 모두 잊는다.
#[tauri::command(rename_all = "camelCase")]
pub async fn queue_trigger_reset_seen(root_id: String, app_state: State<'_, AppState>) -> Result<TriggerView, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || {
        queue_trigger::reset_seen(&data, &root_id)?;
        view_or_unknown(&data, &root_id)
    })
    .await
}

/// 최근 실행(오래된 것부터, 도는 것이 맨 뒤).
#[tauri::command(rename_all = "camelCase")]
pub async fn queue_trigger_runs(root_id: String, app_state: State<'_, AppState>) -> Result<Vec<RunRecord>, String> {
    let data = app_state.app_data_dir.clone();
    blocking(move || Ok(queue_trigger::runs(&data, &root_id))).await
}

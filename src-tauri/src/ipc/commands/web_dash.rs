// src-tauri/src/ipc/commands/web_dash.rs
//
// 웹 상태판(`crate::webdash`) 설정·토큰·렌더러 다리 커맨드.
use std::collections::HashMap;

use tauri::State;

use crate::state::AppState;
use crate::webdash::{WebDashAuditEntry, WebDashConfig, WebDashLevel, WebDashStatus};

#[tauri::command(rename_all = "camelCase")]
pub fn web_dash_status(app_state: State<'_, AppState>) -> WebDashStatus {
    app_state.web_dash.status()
}

/// 설정을 저장하고 서버를 그에 맞춘다(켜기·끄기·주소·포트 변경).
#[tauri::command(rename_all = "camelCase")]
pub async fn web_dash_configure(
    config: WebDashConfig,
    app_state: State<'_, AppState>,
) -> Result<WebDashStatus, String> {
    let dash = app_state.web_dash.clone();
    dash.configure(config, app_state.control_ctx.clone(), dash.clone()).await
}

/// 초대 토큰(접속 주소)을 새로 만든다. 옛 초대 주소로는 등록할 수 없고, 등록된 기기는 그대로다.
#[tauri::command(rename_all = "camelCase")]
pub fn web_dash_rotate_token(app_state: State<'_, AppState>) -> Result<WebDashStatus, String> {
    app_state.web_dash.rotate_token()?;
    Ok(app_state.web_dash.status())
}

/// 기기 등록 요청을 고른 등급으로 허용한다.
#[tauri::command(rename_all = "camelCase")]
pub fn web_dash_pair_approve(request_id: String, level: WebDashLevel, app_state: State<'_, AppState>) -> Result<WebDashStatus, String> {
    app_state.web_dash.approve_pair(&request_id, level)?;
    Ok(app_state.web_dash.status())
}

#[tauri::command(rename_all = "camelCase")]
pub fn web_dash_pair_deny(request_id: String, app_state: State<'_, AppState>) -> Result<WebDashStatus, String> {
    app_state.web_dash.deny_pair(&request_id)?;
    Ok(app_state.web_dash.status())
}

#[tauri::command(rename_all = "camelCase")]
pub fn web_dash_device_level(device_id: String, level: WebDashLevel, app_state: State<'_, AppState>) -> Result<WebDashStatus, String> {
    app_state.web_dash.set_device_level(&device_id, level)?;
    Ok(app_state.web_dash.status())
}

#[tauri::command(rename_all = "camelCase")]
pub fn web_dash_device_rename(device_id: String, name: String, app_state: State<'_, AppState>) -> Result<WebDashStatus, String> {
    app_state.web_dash.rename_device(&device_id, &name)?;
    Ok(app_state.web_dash.status())
}

#[tauri::command(rename_all = "camelCase")]
pub fn web_dash_device_revoke(device_id: String, app_state: State<'_, AppState>) -> Result<WebDashStatus, String> {
    app_state.web_dash.revoke_device(&device_id)?;
    Ok(app_state.web_dash.status())
}

/// 모든 기기를 해제하고 초대도 새로 만든다(비상).
#[tauri::command(rename_all = "camelCase")]
pub fn web_dash_device_revoke_all(app_state: State<'_, AppState>) -> Result<WebDashStatus, String> {
    app_state.web_dash.revoke_all_devices()?;
    Ok(app_state.web_dash.status())
}

/// 최근 접속 기록(새것이 앞).
#[tauri::command(rename_all = "camelCase")]
pub fn web_dash_audit(limit: Option<usize>, app_state: State<'_, AppState>) -> Vec<WebDashAuditEntry> {
    app_state.web_dash.audit.recent(limit.unwrap_or(50).min(500))
}

/// 렌더러에만 있는 캐릭터 라벨을 웹 상태판에 넘긴다(통째로 교체).
#[tauri::command(rename_all = "camelCase")]
pub fn web_dash_publish_labels(labels: HashMap<String, serde_json::Value>, app_state: State<'_, AppState>) {
    app_state.web_dash.set_labels(labels);
}

/// 이 머신 풍경(🎨)을 Rust 상태에 올린다 — 웹 상태판 `/api/state`의 `scene`, 연동 호스트에 올리는 저장소 보고의 `scene`.
#[tauri::command(rename_all = "camelCase")]
pub fn office_scene_publish(scene: String, app_state: State<'_, AppState>) {
    app_state.web_dash.set_scene(&scene);
}

/// 웹 명령(`web-dash-control` 이벤트)에 대한 렌더러의 답. `error`가 있으면 거절이다.
#[tauri::command(rename_all = "camelCase")]
pub fn web_dash_control_reply(
    request_id: String,
    error: Option<String>,
    data: Option<serde_json::Value>,
    app_state: State<'_, AppState>,
) -> bool {
    let result = match error {
        Some(e) => Err(e),
        None => Ok(data.unwrap_or(serde_json::Value::Null)),
    };
    app_state.web_dash.bridge.reply(&request_id, result)
}

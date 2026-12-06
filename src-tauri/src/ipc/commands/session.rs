// src-tauri/src/ipc/commands/session.rs
//
// Session lifecycle commands: create/dispose/handoff/adopt, PTY IO
// (write/resize/subscribe), and the notification queue tied to a live
// session. See `super`(`ipc::commands`) module doc for the shared
// no-lock-across-await contract.

use tauri::{ipc::Channel, State};

use crate::session_events::types::AgentEventProfile;
use crate::state::AppState;
use crate::types::*;

#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TerminalInputSource {
    Human,
    TerminalResponse,
}

#[derive(Debug, Default, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionOpts {
    pub cols: Option<u16>,
    pub rows: Option<u16>,
    pub cwd: Option<String>,
    pub shell: Option<String>,
    pub startup_command: Option<String>,
    pub personality_prompt: Option<String>,
    pub agent_name: Option<String>,
    pub agent_role: Option<String>,
    pub replace_session_id: Option<String>,
    /// 태스크 대화 세션. 기본 false.
    #[serde(default)]
    pub task_chat: bool,
}

pub(crate) fn event_profile(agent_id: &str, opts: &SessionOpts) -> AgentEventProfile {
    AgentEventProfile {
        name: opts
            .agent_name
            .clone()
            .unwrap_or_else(|| agent_id.to_string()),
        role: opts.agent_role.clone(),
    }
}

#[tauri::command(rename_all = "camelCase")]
pub async fn create_session(
    app_state: State<'_, AppState>,
    agent_id: String,
    opts: Option<SessionOpts>,
) -> Result<CreateSessionResult, String> {
    create_session_inner(&app_state, agent_id, opts).await
}

pub(crate) async fn create_session_inner(
    app_state: &AppState,
    agent_id: String,
    opts: Option<SessionOpts>,
) -> Result<CreateSessionResult, String> {
    let o = opts.unwrap_or_default();
    let profile = event_profile(&agent_id, &o);
    let replace_session_id = o.replace_session_id.as_deref();
    let result = spawn_session(
        &app_state.manager,
        &app_state.observer,
        &app_state.observer_server,
        &app_state.settings,
        CreateSessionRequest {
            agent_id: agent_id.clone(),
            cols: o.cols,
            rows: o.rows,
            cwd: o.cwd,
            shell: o.shell,
            startup_command: o.startup_command,
            personality_prompt: o.personality_prompt,
            autostart_claude: None, // 항상 기본 false (SessionManager::create의 unwrap_or(false))
            task_chat: o.task_chat,
        },
        profile,
        replace_session_id,
    )
    .await?;
    if replace_session_id.is_some() {
        app_state.work_send_runtime.stop(&agent_id);
        app_state.gate.remove_agent(&agent_id);
    }
    Ok(result)
}

/// 세션 스폰의 **단일 본문**. `State<'_, AppState>` 없이 필요한 Arc만 받으므로
/// Tauri 커맨드·control 서버·웹 RPC 셋이 전부 이걸 부른다 — 진입점이 늘 때마다
/// 본문을 복제하던 부채(1p)를 여기서 끊는다.
///
/// observer가 켜져 있으면 서버를 먼저 지연 기동하고, 스폰 자체는
/// `catch_unwind`로 감싼다: Tauri에서 커맨드가 패닉하면 invoke 프라미스가
/// 영원히 settle되지 않아 프런트가 "starting"에 고착된다(2026-07-11 실사고).
pub(crate) async fn spawn_session(
    manager: &std::sync::Arc<crate::session::manager::SessionManager>,
    observer: &std::sync::Arc<crate::observer::ObserverRuntime>,
    observer_server: &std::sync::Arc<crate::observer::server::ObserverServerState>,
    settings: &std::sync::Arc<std::sync::RwLock<crate::persistence::settings_store::AppSettings>>,
    req: CreateSessionRequest,
    profile: AgentEventProfile,
    replace_session_id: Option<&str>,
) -> Result<CreateSessionResult, String> {
    let observer_enabled = settings.read().unwrap().observer_enabled;
    if observer_enabled {
        let _ = observer_server.ensure(observer.clone()).await;
    }
    let manager = manager.clone();
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
        manager.create_or_replace(req, profile, replace_session_id)
    }));
    result.map_err(|panic| {
        let msg = panic_message(&panic);
        eprintln!("agent-office: create_session panicked: {msg}");
        format!("세션 생성 중 내부 오류(panic): {msg}")
    })?
}

/// `catch_unwind`가 잡은 패닉 페이로드에서 사람이 읽을 메시지를 뽑는다.
/// `create_session`/`handoff_sessions`/`adopt_detached_sessions`가 공유 —
/// Tauri 커맨드가 패닉하면 invoke 프라미스가 영원히 settle되지 않으므로
/// (2026-07-11 실사고), 어떤 커맨드든 내부 패닉을 반드시 Err로 바꿔
/// 돌려줘야 한다.
fn panic_message(panic: &(dyn std::any::Any + Send)) -> String {
    panic
        .downcast_ref::<&str>()
        .map(|s| s.to_string())
        .or_else(|| panic.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "unknown panic".into())
}

/// 렌더러 셸 선택 드롭다운용: 호스트에 설치된 Windows 셸 목록(다른
/// 플랫폼은 빈 배열).
#[tauri::command(rename_all = "camelCase")]
pub async fn list_available_shells() -> Result<Vec<crate::session::shells::AvailableShell>, String>
{
    Ok(crate::session::shells::detect_shells())
}

#[tauri::command(rename_all = "camelCase")]
pub async fn dispose_session(
    app_state: State<'_, AppState>,
    agent_id: String,
    expected_session_id: Option<String>,
    expected_human_input_revision: Option<u64>,
) -> Result<(), String> {
    if let Some(expected) = expected_session_id.as_deref() {
        let revision = expected_human_input_revision.ok_or("work-send-human-input")?;
        app_state.gate.with_human_revision(&agent_id, revision, || app_state.manager.dispose_matching(&agent_id, Some(expected)))?;
        app_state.work_send_runtime.stop(&agent_id);
    } else {
        app_state.work_send_runtime.stop(&agent_id);
        app_state.manager.dispose(&agent_id);
    }
    app_state.gate.remove_agent(&agent_id);
    Ok(())
}

/// 세션 핸드오프 기능 지원 여부. unix
/// 전용 -- Windows는 항상 false(모달은 기존 2버튼 유지).
#[tauri::command(rename_all = "camelCase")]
pub async fn handoff_supported() -> Result<bool, String> {
    Ok(cfg!(unix))
}

/// 앱 종료 확인 모달에서 "터미널 유지하고 종료" 선택 시 호출. Running
/// 세션들을 sessiond로 넘기고 넘긴 개수를 반환한다 -- 프론트는 이 수와
/// 무관하게 창을 닫고 종료를 진행한다. 비unix에서는
/// `SessionManager::handoff_all`이 항상 0을 반환하는 no-op이다.
///
/// `snapshots`(agentId -> 직렬화된 xterm 화면)는 실증에서 발견된 빈틈 수정:
/// 데몬은 핸드오프 *이후* 출력만 링버퍼에 담으므로, 종료 직전 화면(예: ls
/// 결과)은 프론트가 xterm SerializeAddon으로 직렬화해 실어 보내지 않으면
/// 재입양 후 사라진다.
#[tauri::command(rename_all = "camelCase")]
pub async fn handoff_sessions(
    app_state: State<'_, AppState>,
    snapshots: std::collections::HashMap<String, String>,
) -> Result<usize, String> {
    app_state.work_send_runtime.stop_all();
    let manager = app_state.manager.clone();
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
        manager.handoff_all(&snapshots)
    }));
    result.map_err(|panic| {
        let msg = panic_message(&panic);
        eprintln!("agent-office: handoff_sessions panicked: {msg}");
        format!("세션 핸드오프 중 내부 오류(panic): {msg}")
    })
}

/// 입양의 known 집합. 프로필 파일을 읽지 못하면 None — 그 집합은 신뢰할 수
/// 없으므로(빈 집합이면 넘겨 둔 세션이 전부 Kill된다) 입양 자체를 건너뛴다.
pub(crate) fn adoption_known_agent_ids(
    store: &crate::persistence::profile_store::ProfileStore,
) -> Option<std::collections::HashSet<String>> {
    let state = store.try_load().ok()?;
    Some(state.agents.into_iter().map(|a| a.id).collect())
}

/// 부트스트랩 시 1회 호출: sessiond에 남아 있는 세션들을 되찾는다.
/// 영속 프로필에 없는 agentId는 데몬에 Kill 지시되고 반환되지 않는다.
/// 프로필 파일을 읽지 못하면 아무것도 입양·Kill하지 않는다 — 세션은 데몬에
/// 남아 파일이 복구된 뒤의 입양을 기다린다.
/// 비unix에서는 `SessionManager::adopt_detached`가 항상 빈 벡터를 반환한다.
#[tauri::command(rename_all = "camelCase")]
pub async fn adopt_detached_sessions(
    app_state: State<'_, AppState>,
) -> Result<Vec<AdoptedSessionInfo>, String> {
    let manager = app_state.manager.clone();
    let Some(known_agent_ids) = adoption_known_agent_ids(&app_state.store) else {
        eprintln!("agent-office: profiles unreadable, skipping session adoption (no kills)");
        return Ok(Vec::new());
    };
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
        manager.adopt_detached(&known_agent_ids)
    }));
    result.map_err(|panic| {
        let msg = panic_message(&panic);
        eprintln!("agent-office: adopt_detached_sessions panicked: {msg}");
        format!("세션 입양 중 내부 오류(panic): {msg}")
    })
}

#[tauri::command(rename_all = "camelCase")]
pub async fn write_input(
    app_state: State<'_, AppState>,
    agent_id: String,
    data: String,
    source: Option<TerminalInputSource>,
) -> Result<(), String> {
    match source.unwrap_or(TerminalInputSource::Human) {
        TerminalInputSource::Human => app_state.gate.note_human(&agent_id, &data),
        TerminalInputSource::TerminalResponse => app_state.gate.note_terminal_response(&agent_id, &data),
    }
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub async fn resize_session(
    app_state: State<'_, AppState>,
    agent_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    app_state.manager.resize(&agent_id, cols, rows);
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub async fn subscribe_output(
    app_state: State<'_, AppState>,
    agent_id: String,
    channel: Channel<OutputChunk>,
) -> Result<(), String> {
    app_state.manager.attach_output(&agent_id, channel);
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub async fn unsubscribe_output(
    app_state: State<'_, AppState>,
    agent_id: String,
) -> Result<(), String> {
    app_state.manager.detach_output(&agent_id);
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub async fn list_notifications(
    app_state: State<'_, AppState>,
    agent_id: String,
) -> Result<Vec<NotificationEvent>, String> {
    Ok(app_state.manager.pending_notifications(&agent_id))
}

#[tauri::command(rename_all = "camelCase")]
pub async fn clear_notifications(
    app_state: State<'_, AppState>,
    agent_id: String,
    ids: Option<Vec<String>>,
) -> Result<(), String> {
    if let Some(sid) = app_state.manager.session_id_for(&agent_id) {
        app_state.hub.clear(&sid, ids);
    }
    Ok(())
}

/// 지금 에이전트 CLI가 도는 캐릭터들(`session::agent_cli`). 렌더러가 시작할 때 한 번 읽고
/// 이후는 `agent-cli` 이벤트로 따라간다. CLI가 안 도는 캐릭터는 싣지 않는다.
#[tauri::command(rename_all = "camelCase")]
pub async fn get_agent_clis(
    app_state: State<'_, AppState>,
) -> Result<Vec<crate::session::agent_cli::AgentCliEvent>, String> {
    Ok(app_state.control_ctx.agent_cli.snapshot())
}

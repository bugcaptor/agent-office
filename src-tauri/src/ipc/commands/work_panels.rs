use crate::{
    state::AppState,
    types::{AutoRunJudgeRequest, AutoRunJudgeResult, WorkFollowUpRequest, WorkSendRequest, WorkSendResult, WorkSendTarget},
};
use tauri::State;

fn validate_target(app_state: &AppState, agent_id: &str) -> Result<(), String> {
    let profiles = app_state.store.load();
    let profile = profiles
        .agents
        .iter()
        .find(|p| p.id == agent_id)
        .ok_or("work-send-agent-missing")?;
    if profile
        .startup_command
        .as_ref()
        .is_some_and(|c| !c.trim().is_empty())
    {
        return Err("work-send-profile-unsupported".into());
    }
    Ok(())
}

/// 업무 기본 에이전트의 모델 칸에 띄울 추천 목록. 그 CLI가 현재 로그인한
/// 계정에서 읽어 온다. 실행 허용 목록이 아니다 — 목록에 없는 사용자 별칭도
/// 그대로 실행에 넘긴다.
#[tauri::command(rename_all = "camelCase")]
pub async fn work_agent_models(cli: String) -> Result<Vec<String>, String> {
    Ok(crate::summarizer::list_cli_models(&cli).await)
}
#[tauri::command(rename_all = "camelCase")]
/// 보내기 전 점검. `cwd`(업무를 보낼 폴더, `~`는 홈)를 주면 살아 있는 세션이 다른 폴더에서 시작했을 때
/// `cwdMismatch`·`restartRequired`를 켠다.
pub async fn inspect_work_send_target(
    agent_id: String,
    cwd: Option<String>,
    app_state: State<'_, AppState>,
) -> Result<WorkSendTarget, String> {
    validate_target(&app_state, &agent_id)?;
    app_state
        .work_send_runtime
        .inspect_at(&app_state.gate, &agent_id, cwd.as_deref())
}
#[tauri::command(rename_all = "camelCase")]
pub async fn send_work_item(
    request: WorkSendRequest,
    app_state: State<'_, AppState>,
) -> Result<WorkSendResult, String> {
    validate_target(&app_state, &request.agent_id)?;
    app_state
        .work_send_runtime
        .send(
            &app_state.gate,
            app_state.app_data_dir.clone(),
            request,
        )
        .await
}

/// 자동 진행의 후속 지시. 실행 중인 CLI에 프롬프트 하나를 넣는다.
#[tauri::command(rename_all = "camelCase")]
pub async fn send_work_follow_up(
    request: WorkFollowUpRequest,
    app_state: State<'_, AppState>,
) -> Result<WorkSendResult, String> {
    validate_target(&app_state, &request.agent_id)?;
    // 플랜 자동 진행은 사람 입력으로 멈추지 않는다. 오래 묵은 미제출 표식은 풀고 넣는다.
    app_state.gate.release_stale_uncommitted(&request.agent_id);
    app_state.work_send_runtime.follow_up(&app_state.gate, request).await
}
/// 작업 큐 실패 보고를 의뢰한 캐릭터 세션에 넣는다(`crate::peer::PeerState::deliver_queue_report`).
/// 세션이 꺼져 있으면 열어서 넣고, 다른 머신 캐릭터(`기기id:캐릭터id`)는 연동으로 넘긴다.
#[tauri::command(rename_all = "camelCase")]
pub async fn deliver_queue_report(agent_id: String, text: String) -> Result<serde_json::Value, String> {
    let peer = crate::peer::current().ok_or("peer-not-ready")?;
    peer.deliver_queue_report(&agent_id, &text).await
}
/// 그 캐릭터 세션의 마지막 에이전트 응답. Claude는 훅이 알려 준 전사, Codex·Pi는 cwd의 최신 전사.
#[tauri::command(rename_all = "camelCase")]
pub async fn work_last_reply(
    agent_id: String,
    cli: String,
    cwd: String,
    app_state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let lookup: std::sync::Arc<dyn crate::session_log::agent_transcript::AgentSessionLookup> =
        app_state.claude_resume_store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        use crate::session_log::agent_transcript::{claude, codex, pi};
        let mut source = match cli.as_str() {
            "claude" => claude::source(lookup),
            "codex" => codex::source(),
            "pi" => pi::source(),
            _ => None,
        }?;
        crate::auto_run::last_reply(source.as_mut(), &agent_id, &cwd)
    })
    .await
    .map_err(|e| e.to_string())
}
/// 작업자가 `office-task report`로 남긴 그 태스크의 보고. `since`(epoch ms) 전에 쓰인 것은 없는 것으로 친다.
#[tauri::command(rename_all = "camelCase")]
pub fn auto_run_report(task_id: String, since: u64, app_state: State<'_, AppState>) -> Option<String> {
    crate::auto_run::read_report(&app_state.app_data_dir.join("work-inbox"), &task_id, since, std::time::SystemTime::now())
}
/// CLI 자동 진행 요청(`autorun-control` 이벤트)에 대한 렌더러의 답. `error`가 있으면 거절이다.
#[tauri::command(rename_all = "camelCase")]
pub fn autorun_control_reply(request_id: String, error: Option<String>, app_state: State<'_, AppState>) -> bool {
    let result = match error {
        Some(e) => Err(e),
        None => Ok(serde_json::Value::Null),
    };
    app_state.control_ctx.autorun.reply(&request_id, result)
}
/// CLI 토의 요청(`discussion-control` 이벤트)에 대한 렌더러의 답. `error`가 있으면 거절이다.
#[tauri::command(rename_all = "camelCase")]
pub fn discussion_control_reply(request_id: String, error: Option<String>, app_state: State<'_, AppState>) -> bool {
    let result = match error {
        Some(e) => Err(e),
        None => Ok(serde_json::Value::Null),
    };
    app_state.control_ctx.discussion.reply(&request_id, result)
}
/// 판단자는 요청으로 임의 실행 파일을 받지 않는다. Claude·Codex는 요약 설정의 명령을 쓴다.
#[tauri::command(rename_all = "camelCase")]
pub async fn auto_run_judge(
    request: AutoRunJudgeRequest,
    app_state: State<'_, AppState>,
) -> Result<AutoRunJudgeResult, String> {
    use crate::persistence::settings_store::SummaryProvider;
    use crate::types::JudgeCli;
    let program = match request.cli {
        JudgeCli::Pi => "pi".to_string(),
        cli => {
            let (provider, default) = if cli == JudgeCli::Codex {
                (SummaryProvider::Codex, "codex")
            } else {
                (SummaryProvider::Claude, "claude")
            };
            let guard = app_state.settings.read().unwrap();
            let picked = guard.summary_models.for_provider(provider).command.trim();
            if picked.is_empty() { default.to_string() } else { picked.to_string() }
        }
    };
    let dir = crate::auto_run::judge_dir(&app_state.app_data_dir);
    crate::auto_run::judge(&program, &dir, request).await
}

#[tauri::command]
pub fn scan_work_inbox(app_state: State<'_, AppState>) -> Result<Vec<crate::persistence::work_inbox::InboxEntry>, String> {
    crate::persistence::work_inbox::scan(&app_state.app_data_dir.join("work-inbox"), std::time::SystemTime::now())
}
#[tauri::command(rename_all = "camelCase")]
pub fn ack_work_inbox(file_names: Vec<String>, app_state: State<'_, AppState>) -> Result<(), String> {
    crate::persistence::work_inbox::ack(&app_state.app_data_dir.join("work-inbox"), &file_names)
}
#[tauri::command]
pub fn reject_work_inbox(rejections: Vec<crate::persistence::work_inbox::Rejection>, app_state: State<'_, AppState>) -> Result<(), String> {
    crate::persistence::work_inbox::reject_files(&app_state.app_data_dir.join("work-inbox"), &rejections)
}
#[tauri::command]
pub fn warn_work_inbox(warnings: Vec<crate::persistence::work_inbox::Warning>, app_state: State<'_, AppState>) -> Result<(), String> {
    crate::persistence::work_inbox::append_warnings(&app_state.app_data_dir.join("work-inbox"), &warnings, chrono::Utc::now())
}

/// 업무 목록 내보내기. 직렬화는 렌더러가 하고, 여기서는 고른 위치에 쓰기만 한다.
/// `filter_name`은 다이얼로그 형식 이름(현재 언어). 저장한 경로, 취소 시 None.
#[tauri::command(rename_all = "camelCase")]
pub async fn export_work_items_file(
    app: tauri::AppHandle,
    default_name: String,
    filter_name: String,
    content: String,
) -> Result<Option<String>, String> {
    super::save_text_with_dialog(&app, default_name, &filter_name, "json", content).await
}
/// 업무 목록 가져오기. 고른 파일의 텍스트만 돌려주고 파싱·검증은 렌더러가 한다.
#[tauri::command(rename_all = "camelCase")]
pub async fn import_work_items_file(
    app: tauri::AppHandle,
    filter_name: String,
) -> Result<Option<String>, String> {
    super::open_text_with_dialog(&app, &filter_name, &["json"]).await
}

/// 플랜 마크다운을 지금 보드(렌더러 상태)와 맞춘다. `{ok, change}` 또는 `{ok: false, issues}`. 쓰기는 렌더러가 한다.
#[tauri::command]
pub fn plan_md_resolve(request: crate::plan_md::ResolveRequest) -> serde_json::Value {
    crate::plan_md::resolve_request(request)
}
/// 플랜 하나를 마크다운으로. 실패하면 `{code, message, value}` 문제 하나.
#[tauri::command(rename_all = "camelCase")]
pub fn plan_md_export(root_id: String, items: Vec<crate::types::WorkItem>, repos: Vec<crate::repo_registry::RepoEntry>) -> Result<String, crate::plan_md::Issue> {
    crate::plan_md::export(&root_id, &items, &repos)
}
/// 채워 쓸 플랜 템플릿. `lang`은 UI 언어 코드.
#[tauri::command]
pub fn plan_md_template(lang: String) -> String {
    crate::plan_md::template(crate::plan_md::template_lang(&lang))
}
/// 플랜 마크다운 저장(.md). 저장한 경로, 취소 시 None.
#[tauri::command(rename_all = "camelCase")]
pub async fn save_plan_md_file(app: tauri::AppHandle, default_name: String, filter_name: String, content: String) -> Result<Option<String>, String> {
    super::save_text_with_dialog(&app, default_name, &filter_name, "md", content).await
}
/// 플랜 마크다운 열기(.md·.markdown·.txt). 텍스트, 취소 시 None.
#[tauri::command(rename_all = "camelCase")]
pub async fn open_plan_md_file(app: tauri::AppHandle, filter_name: String) -> Result<Option<String>, String> {
    super::open_text_with_dialog(&app, &filter_name, &["md", "markdown", "txt"]).await
}

/// 태스크 대화 열기. `task-chat-<taskId>` 세션을 만들고 맥락 묶음을
/// 첫 프롬프트로 넣는다. 캐릭터 프로필 검사(`validate_target`)는 하지 않는다 — 대화 세션은 캐릭터가 없다.
#[tauri::command(rename_all = "camelCase")]
pub async fn open_task_chat(
    request: crate::types::TaskChatRequest,
    app_state: State<'_, AppState>,
) -> Result<crate::types::TaskChatResult, String> {
    crate::task_chat::open(&app_state, request).await
}

/// 일반 에이전트 열기. 캐릭터 없는 `office-agent` 세션을 만들고 지시를 첫 프롬프트로 넣는다.
/// `restart`면 살아 있는 일반 에이전트 세션을 버리고 새로 연다.
#[tauri::command(rename_all = "camelCase")]
pub async fn open_office_agent(
    request: crate::types::OfficeAgentRequest,
    restart: Option<bool>,
    app_state: State<'_, AppState>,
) -> Result<crate::types::TaskChatResult, String> {
    crate::office_agent::open(&app_state, request, restart.unwrap_or(false)).await
}

/// 토의 참가자 세션 열기. `discuss-<토의 id>.<참가자>` 세션을 만들고 역할 카드·토의 규칙·주제를
/// 첫 프롬프트로 넣는다. 캐릭터 본 터미널과 업무 상태는 건드리지 않는다.
#[tauri::command(rename_all = "camelCase")]
pub async fn open_discussion_session(
    request: crate::types::DiscussionSessionRequest,
    app_state: State<'_, AppState>,
) -> Result<crate::types::DiscussionSessionResult, String> {
    crate::discussion_session::open(&app_state, request).await
}
/// 토의 세션에 차례 지시 하나를 넣는다. `submittedAt`이 발언 수집의 기준 시각이다.
#[tauri::command(rename_all = "camelCase")]
pub async fn send_discussion_turn(
    request: WorkFollowUpRequest,
    app_state: State<'_, AppState>,
) -> Result<WorkSendResult, String> {
    crate::discussion_session::send_turn(&app_state, request).await
}
/// 한 차례의 발언(제출 → 마지막 응답 순). 아직 없으면 null.
#[tauri::command(rename_all = "camelCase")]
pub async fn collect_discussion_utterance(
    request: crate::types::DiscussionCollectRequest,
    app_state: State<'_, AppState>,
) -> Result<Option<crate::types::CollectedUtterance>, String> {
    crate::discussion_session::collect_utterance(&app_state, request).await
}

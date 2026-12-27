pub mod agy_resume_recorder;
pub mod claude;
pub mod claude_resume_recorder;
pub mod codex;
pub mod codex_usage;
pub mod event;
pub mod forwarder;
pub mod hook_command;
pub mod permission;
pub mod server;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use crate::notification::hub::NotificationHub;
use claude::ClaudeAdapter;
use codex::CodexAdapter;

pub use event::{
    AdapterSessionPlan, CommandWrapperSpec, ObserverAdapterError, ObserverEvent, ObserverProvider,
    ObserverSessionContext, RawObserverHook, WrapperArg,
};

pub trait ObserverAdapter: Send + Sync {
    fn provider(&self) -> ObserverProvider;
    fn prepare_session(
        &self,
        context: &ObserverSessionContext,
    ) -> Result<AdapterSessionPlan, ObserverAdapterError>;
    fn map_hook(&self, raw: &RawObserverHook<'_>) -> Option<ObserverEvent>;

    /// 입양 시 세션 아티팩트(예: Claude 설정 파일) 복구(이슈 #40). `path`가 이
    /// 어댑터의 소관이면 멱등 재작성 후 `Ok(true)`, 아니면 `Ok(false)`. 기본은
    /// no-op이라 아티팩트가 없는 어댑터(codex 등)는 구현할 필요가 없다.
    fn restore_session_artifact(
        &self,
        _path: &std::path::Path,
    ) -> Result<bool, ObserverAdapterError> {
        Ok(false)
    }
}

/// Claude 훅 body에서 뽑은 native 세션 ID를 소비하는 주입점(리줌 기능).
/// 프로덕션 구현은 `claude_resume_recorder::ClaudeResumeRecorder`, 테스트는
/// 페이크. 부재 시 `ingest`는 캡처를 no-op으로 건너뛴다.
pub trait ClaudeSessionSink: Send + Sync {
    /// ao_session_id = agent-office UUID(훅 라우팅 키), native = Claude 세션 ID.
    /// `transcript_path`는 훅 body가 알려 준 JSONL 절대 경로 — 세션 로그가
    /// 이걸로 대화를 끌어온다(CLAUDE_CONFIG_DIR을 옮겨도 맞는 유일한 경로).
    fn record(
        &self,
        ao_session_id: &str,
        native_session_id: &str,
        cwd: Option<&str>,
        transcript_path: Option<&str>,
    );
}

/// agy 훅 body에서 뽑은 `conversationId`(리줌 ID)를 소비하는 주입점
/// (기록까지만 -- 재개 UI는 범위
/// 밖). `ClaudeSessionSink`와 모양이 같지만 provider가 달라(스토어 파일도
/// `agy-resume.json`으로 분리, persistence::agy_resume_store) 트레잇을
/// 나눈다. 부재 시 `ingest_agy_source`는 캡처를 no-op으로 건너뛴다.
pub trait AgySessionSink: Send + Sync {
    /// ao_session_id = agent-office UUID(훅 라우팅 키), conversation_id = agy
    /// native 대화 ID. `transcript_path`는 훅 body의 `transcriptPath`(실측:
    /// `transcript_full.jsonl`을 가리킨다).
    fn record(
        &self,
        ao_session_id: &str,
        conversation_id: &str,
        cwd: Option<&str>,
        transcript_path: Option<&str>,
    );
}

/// 메인 세션 Stop 훅의 `last_assistant_message`(자르지 않은 원문)를 받는 주입점(Codex·Claude).
/// 토의 발언 수집이 쓴다(`discussion_session::DiscussionReplies`). 훅은 세션별로 오고 턴 종료
/// 신호보다 먼저 기록되므로, 전사 파일 찾기(Codex는 cwd의 최신 스레드라 섞인다)나 전사가 아직
/// 덜 써진 때(Claude)에 기대지 않는다.
pub trait StopReplySink: Send + Sync {
    fn record(&self, ao_session_id: &str, text: &str);
}

pub struct ObserverRuntime {
    hub: Arc<NotificationHub>,
    adapters: Vec<Arc<dyn ObserverAdapter>>,
    claude_session_sink: Option<Arc<dyn ClaudeSessionSink>>,
    agy_session_sink: Option<Arc<dyn AgySessionSink>>,
    stop_reply_sink: Option<Arc<dyn StopReplySink>>,
    /// agy 세션(ao_session_id)별 사용량 워터마크 — 대화 db `steps.idx` 기준.
    /// `ClaudeAdapter::transcript_usage_watermark`와 같은 자리: 세션이
    /// 끝나도 지워지지 않는 누수가 있지만 세션당 정수 하나 규모라 무시할 만하다.
    agy_usage_watermark: Mutex<HashMap<String, i64>>,
    /// 권한 요청·선택지 중계(Claude `PermissionRequest` 훅 → 웹 상태판).
    permissions: Arc<permission::PermissionRelay>,
    /// 세션별 마지막으로 훅을 보낸 CLI 이름과 수신 시각(유닉스 ms).
    /// `chat_queue`가 Windows·원격·래퍼 환경에서도 작업 중 입력 가능 CLI를 판별하는 데 쓴다.
    session_cli: Mutex<HashMap<String, (&'static str, u64)>>,
}

impl ObserverRuntime {
    pub fn production(
        hub: Arc<NotificationHub>,
        settings_dir: PathBuf,
        forwarder_executable: PathBuf,
    ) -> Self {
        Self::production_with(hub, settings_dir, forwarder_executable, None)
    }

    /// Claude 훅 설정 파일에 함께 실을 추가 조각(동료 대화의 플러그인 선언)을
    /// 주입할 수 있는 변형. 스폰과 입양 복구가 같은 공급자를 쓰게 어댑터가 쥔다.
    pub fn production_with(
        hub: Arc<NotificationHub>,
        settings_dir: PathBuf,
        forwarder_executable: PathBuf,
        claude_extra_settings: Option<Arc<dyn Fn() -> Option<serde_json::Value> + Send + Sync>>,
    ) -> Self {
        let mut claude = ClaudeAdapter::new(settings_dir, forwarder_executable.clone());
        if let Some(provider) = claude_extra_settings {
            claude = claude.with_extra_settings(provider);
        }
        Self::new(
            hub,
            vec![
                Arc::new(claude),
                Arc::new(CodexAdapter::new(forwarder_executable)),
            ],
        )
    }

    pub fn new(hub: Arc<NotificationHub>, adapters: Vec<Arc<dyn ObserverAdapter>>) -> Self {
        let permissions = Arc::new(permission::PermissionRelay::new());
        // 터미널에서 답한 것으로 보이면 웹 대기열의 요청도 내린다.
        let relay = permissions.clone();
        hub.set_answer_listener(Arc::new(move |session_id: &str| relay.settle_session(session_id)));
        Self {
            hub,
            adapters,
            claude_session_sink: None,
            agy_session_sink: None,
            stop_reply_sink: None,
            agy_usage_watermark: Mutex::new(HashMap::new()),
            permissions,
            session_cli: Mutex::new(HashMap::new()),
        }
    }

    /// 권한 요청 중계. 옵저버 서버(`/permission`)가 넣고 웹 상태판이 답한다.
    pub fn permissions(&self) -> &Arc<permission::PermissionRelay> {
        &self.permissions
    }

    /// 이 세션에서 특정 CLI의 훅을 받았음을 기록한다.
    pub fn note_session_cli(&self, session_id: &str, cli: &'static str) {
        self.session_cli
            .lock()
            .unwrap()
            .insert(session_id.to_string(), (cli, crate::types::now_ms()));
    }

    /// 세션에서 CLI가 끝났음을 알렸을 때 기록을 지운다.
    fn clear_session_cli(&self, session_id: &str) {
        self.session_cli.lock().unwrap().remove(session_id);
    }

    /// 세션에서 마지막으로 훅을 보낸 CLI와 받은 시각(유닉스 ms). `session::agent_cli`가
    /// 포그라운드로 CLI를 가리지 못할 때(Windows·브로커·kilo) 쓴다.
    pub fn session_cli_record(&self, session_id: &str) -> Option<(&'static str, u64)> {
        self.session_cli.lock().unwrap().get(session_id).copied()
    }

    /// 지금 진행 중인 턴(`turn_since`에 시작)을 연·이어 가는 CLI.
    /// 같은 훅 안의 시각 오차만 허용하고(`HOOK_TURN_SLACK_MS`), `shell_activity`의
    /// `BUSY_ONSET_MS`(1200ms)보다 짧게 두어 CLI 종료 뒤 일반 셸 배치 명령과 섞지 않는다.
    pub fn active_cli_for_turn(&self, session_id: &str, turn_since: u64) -> Option<&'static str> {
        const HOOK_TURN_SLACK_MS: u64 = 1_000;
        let map = self.session_cli.lock().unwrap();
        let &(cli, at) = map.get(session_id)?;
        (at.saturating_add(HOOK_TURN_SLACK_MS) >= turn_since).then_some(cli)
    }

    /// Claude 리줌 캡처 sink를 배선한다(builder 스타일 — production/new의
    /// 기존 시그니처를 깨지 않으려고 선택 주입으로 뒀다).
    pub fn with_claude_session_sink(mut self, sink: Arc<dyn ClaudeSessionSink>) -> Self {
        self.claude_session_sink = Some(sink);
        self
    }

    /// agy 리줌 캡처 sink를 배선한다(위와 같은 builder 스타일).
    pub fn with_agy_session_sink(mut self, sink: Arc<dyn AgySessionSink>) -> Self {
        self.agy_session_sink = Some(sink);
        self
    }

    /// Codex 마지막 응답 sink를 배선한다(위와 같은 builder 스타일).
    pub fn with_stop_reply_sink(mut self, sink: Arc<dyn StopReplySink>) -> Self {
        self.stop_reply_sink = Some(sink);
        self
    }

    pub fn prepare_session(&self, context: &ObserverSessionContext) -> AdapterSessionPlan {
        let mut merged = AdapterSessionPlan::default();
        for adapter in &self.adapters {
            match adapter.prepare_session(context) {
                Ok(plan) => merged.merge(plan),
                Err(error) => eprintln!(
                    "observer adapter preparation failed provider={}: {error}",
                    adapter.provider().as_str(),
                ),
            }
        }
        merged
    }

    /// 입양 시 세션 아티팩트 복구(이슈 #40). `cleanup_paths`가 비면 no-op이라
    /// observer OFF 세션·codex-only 세션은 자연히 건너뛴다(claude만 cleanup_paths에
    /// 파일을 싣는다). 각 path를 소관 어댑터가 **멱등 재작성**한다 — 앱이 꺼진 사이
    /// 파일이 사라졌거나 낡은 forwarder 경로가 남아 있어도 현재 값으로 복원된다.
    /// 실패는 로그만 남기고 입양을 막지 않는다(claude 재실행만 다음 부트까지 제한).
    pub fn restore_session_artifacts(&self, session_id: &str, cleanup_paths: &[PathBuf]) {
        for path in cleanup_paths {
            let existed = path.exists();
            for adapter in &self.adapters {
                match adapter.restore_session_artifact(path) {
                    Ok(false) => continue,
                    Ok(true) => {
                        eprintln!(
                            "agent-office: observer artifact restore session={session_id} provider={} path={} existed={existed}",
                            adapter.provider().as_str(),
                            path.display(),
                        );
                        break;
                    }
                    Err(error) => {
                        eprintln!(
                            "agent-office: observer artifact restore failed session={session_id} provider={} path={} error={error}",
                            adapter.provider().as_str(),
                            path.display(),
                        );
                        break;
                    }
                }
            }
        }
    }

    pub fn ingest(&self, provider: ObserverProvider, session_id: &str, raw: RawObserverHook<'_>) {
        if provider == ObserverProvider::Claude && raw.event_name == "SessionEnd" {
            self.clear_session_cli(session_id);
        } else {
            self.note_session_cli(session_id, provider.as_str());
        }
        let Some(adapter) = self
            .adapters
            .iter()
            .find(|adapter| adapter.provider() == provider)
        else {
            return;
        };
        // Claude 훅 body에는 모든 이벤트마다 native session_id가 실려 온다.
        // map_hook이 None으로 걸러내는 서브에이전트 훅(agent_id 있는 Stop 등)이라도
        // session_id는 메인 세션 것이므로 리줌 기록엔 유효 — map_hook 결과와
        // 무관하게 여기서 먼저 캡처한다.
        if provider == ObserverProvider::Claude {
            if let (Some(sink), Some(native)) = (
                &self.claude_session_sink,
                event::native_session_id(raw.body),
            ) {
                sink.record(
                    session_id,
                    &native,
                    event::hook_cwd(raw.body).as_deref(),
                    event::transcript_path(raw.body).as_deref(),
                );
            }
        }
        if provider == ObserverProvider::Claude {
            self.settle_permissions(session_id, &raw);
        }
        let Some(event) = adapter.map_hook(&raw) else {
            return;
        };
        // map_hook이 서브에이전트 Stop(agent_id 있음)을 걸렀으므로 여기 오는 Stop은 메인 세션 것이다.
        // 턴 종료 신호(hub)보다 먼저 기록해야 그 신호를 받고 바로 모으는 수집이 놓치지 않는다.
        if matches!(provider, ObserverProvider::Codex | ObserverProvider::Claude) && matches!(event, ObserverEvent::Stop { .. }) {
            if let (Some(sink), Some(text)) = (&self.stop_reply_sink, event::last_assistant_message(raw.body)) {
                sink.record(session_id, &text);
            }
        }
        self.hub.ingest_observer(session_id, event);
    }

    /// 터미널에서 먼저 답한 권한 요청을 웹 대기열에서 내린다. 같은 도구 호출이 끝났거나
    /// (PostToolUse) 턴 경계를 지났으면(새 프롬프트·메인 Stop·세션 시작/끝) 더 기다릴 답이 없다.
    fn settle_permissions(&self, session_id: &str, raw: &RawObserverHook<'_>) {
        match raw.event_name {
            "PostToolUse" | "PostToolUseFailure" => {
                let Ok(body) = serde_json::from_slice::<serde_json::Value>(raw.body) else {
                    return;
                };
                if let (Some(name), Some(input)) = (body.get("tool_name").and_then(|v| v.as_str()), body.get("tool_input")) {
                    self.permissions.settle_tool(session_id, name, input);
                }
            }
            "Stop" if event::agent_id(raw.body).is_some() => {}
            "UserPromptSubmit" | "Stop" | "SessionStart" | "SessionEnd" => self.permissions.settle_session(session_id),
            // idle_prompt: 입력창에서 기다린다 — 떠 있는 대화상자가 없다(터미널에서 거절·Esc로 끝난 요청).
            "Notification" if claude::is_idle_notification(raw.body) => self.permissions.settle_session(session_id),
            _ => {}
        }
    }

    pub fn ingest_pi_source(&self, session_id: &str, source: &str, body: &[u8]) {
        self.note_session_cli(session_id, "pi");
        let event = match source {
            "prompt" => ObserverEvent::Prompt {
                text: event::prompt_text(body),
                cwd: event::hook_cwd(body),
            },
            // pi 확장은 `tool_execution_start`의 {toolName,args}를 {tool_name,
            // tool_input}로, `message_end`(assistant)의 텍스트를 {assistant}로
            // 실어 보낸다 — Claude의 PostToolUse 매핑과 같은 라벨 실황 두 갈래.
            "tool" => ObserverEvent::Tool {
                text: event::pi_tool_activity_text(body),
                assistant: event::pi_assistant_text(body),
                tokens: event::turn_tokens(body),
            },
            "stop" => ObserverEvent::Stop {
                message: event::message(body),
                running: None,
                tokens: event::pi_stop_tokens(body),
            },
            _ => return,
        };
        self.hub.ingest_observer(session_id, event);
    }

    /// Kilo Code CLI(kilo/kilocode) 플러그인 이벤트 처리.
    /// pi와 같은 갈래(agent 쿼리, provider/event 계약을 타지 않는다)이지만
    /// 소스 종류가 더 많다 — 플러그인이 자식 세션 회계(sub-start/sub-stop)와
    /// 권한 알림(hook)까지 직접 구분해 보낸다. `stop`의 `running`이 0보다
    /// 크면 hub가 완료 알림을 억제한다(hub.rs, "백그라운드 서브에이전트가
    /// 아직 도는 중의 Stop은 완료가 아니다" 원칙, pi/agy와 동일).
    pub fn ingest_kilo_source(&self, session_id: &str, source: &str, body: &[u8]) {
        self.note_session_cli(session_id, "kilo");
        let event = match source {
            "prompt" => ObserverEvent::Prompt {
                text: event::prompt_text(body),
                cwd: event::hook_cwd(body),
            },
            "tool" => ObserverEvent::Tool {
                text: event::kilo_tool_activity_text(body),
                assistant: None,
                // Kilo는 전사/rollout 파일이 없어 플러그인이 `step-finish`
                // 파트를 합산해 body에 실어 보낸다.
                // 5초 스로틀을 통과한 도구 이벤트에만 실리고, 나머지는 None.
                tokens: event::turn_tokens(body),
            },
            "hook" => ObserverEvent::Attention {
                message: event::message(body),
            },
            "sub-start" => ObserverEvent::SubStart,
            "sub-stop" => ObserverEvent::SubStop,
            "stop" => ObserverEvent::Stop {
                message: event::message(body),
                running: event::kilo_running_subagents(body),
                tokens: event::turn_tokens(body),
            },
            _ => return,
        };
        self.hub.ingest_observer(session_id, event);
    }

    /// Antigravity CLI(agy) 훅 이벤트 처리.
    /// `cwd_override`는 `agy() 셸 래퍼`가 `X-Agent-Office-Cwd`
    /// 헤더로 실어 보낸 호출 시점 `$PWD`(스파이크 실측: `workspacePaths`가
    /// 빈 배열로 올 수 있다) — body의 `workspacePaths[0]`이 없을 때만 쓴다.
    pub fn ingest_agy_source(
        &self,
        session_id: &str,
        source: &str,
        body: &[u8],
        cwd_override: Option<&str>,
    ) {
        self.note_session_cli(session_id, "agy");
        // 리뷰 지적: 아래에서 body를 여러 헬퍼에 나눠 넘기면서도 JSON 파싱은
        // 여기서 딱 한 번만 한다(`_from_value` 코어 함수들이 이미 파싱된
        // `Value`를 받는다). 파싱 실패면 빈 객체로 강등 -- 각 헬퍼가
        // 필드 부재를 그대로 None/기본값으로 처리하므로 동작은 동일하다.
        let value: serde_json::Value =
            serde_json::from_slice(body).unwrap_or(serde_json::Value::Null);
        let cwd = || {
            event::agy_workspace_cwd_from_value(&value).or_else(|| cwd_override.map(str::to_string))
        };
        // 모든 이벤트에 conversationId가 실려 온다 — map 결과와 무관하게 먼저
        // 캡처한다(claude_resume_recorder와 같은 원칙).
        if let (Some(sink), Some(conversation_id)) = (
            &self.agy_session_sink,
            event::agy_conversation_id_from_value(&value),
        ) {
            sink.record(
                session_id,
                &conversation_id,
                cwd().as_deref(),
                event::agy_transcript_path_from_value(&value).as_deref(),
            );
        }
        // `ask_question` 대화상자: 웹 대기열에 올리고 '답을 기다림'으로 바꾼다. 같은 호출의
        // PostToolUse(터미널이든 웹이든 답한 뒤)나 턴 경계에서 내린다.
        let call = value.get("toolCall");
        let call_name = call.and_then(|c| c.get("name")).and_then(|v| v.as_str());
        match source {
            "ask" => {
                if self.permissions.open_agy_question(session_id, &value).is_some() {
                    let message = call
                        .and_then(|c| c.get("args"))
                        .and_then(permission::agy_questions)
                        .and_then(|qs| qs.into_iter().next())
                        .map(|q| q.question);
                    self.hub.ingest_observer(session_id, ObserverEvent::Attention { message });
                }
                return;
            }
            "tool" if call_name == Some(permission::AGY_ASK_TOOL) => {
                let id = call.and_then(|c| c.get("id")).and_then(|v| v.as_str()).filter(|s| !s.is_empty());
                self.permissions.settle_agy_call(session_id, id);
            }
            "prompt" | "stop" => self.permissions.settle_agy_call(session_id, None),
            _ => {}
        }
        let event = match source {
            // 턴 시작 판정(스파이크 실측 1): invocationNum은 0부터 세고,
            // 같은 턴 안에서 반복되는 PreInvocation은 1, 2…로 오르므로 0이
            // 아니면 버린다.
            "prompt" => {
                if event::agy_invocation_num_from_value(&value) != Some(0) {
                    return;
                }
                // 이 세션(ao_session_id)의 사용량 워터마크가 아직 없으면(첫
                // 프롬프트) 지금 db의 max(idx)로 찍어 둔다 — 리줌·입양된
                // 대화의 첫 Stop이 그 이전 전체 히스토리를 이번 턴 몫으로
                // 잘못 합산하는 사고를 막는다. 새 대화면 db가 아직
                // 없거나 비어 있어 아무것도 안 찍히고, 그때는 agy_turn_usage의
                // "워터마크 없으면 전체 합산"이 곧 이번 턴 전체와 같으므로 옳다.
                if let Some(conversation_id) = event::agy_conversation_id_from_value(&value) {
                    let mut watermarks = self.agy_usage_watermark.lock().unwrap();
                    if !watermarks.contains_key(session_id) {
                        let db_path = agy_conversation_db_path(&conversation_id);
                        if let Some(max_idx) = event::agy_db_max_idx(&db_path) {
                            watermarks.insert(session_id.to_string(), max_idx);
                        }
                    }
                }
                ObserverEvent::Prompt {
                    text: event::agy_prompt_text_from_value(&value),
                    cwd: cwd(),
                }
            }
            "tool" => ObserverEvent::Tool {
                text: event::agy_tool_activity_text_from_value(&value),
                assistant: None,
                // agy 전사에는 토큰 수가 없다 — Stop에서 대화 db로
                // 한 번에 합산한다(pi처럼 여기는 계속 None).
                tokens: None,
            },
            "stop" => {
                let tokens = event::agy_conversation_id_from_value(&value).and_then(|conversation_id| {
                    let db_path = agy_conversation_db_path(&conversation_id);
                    let baseline = self.agy_usage_watermark.lock().unwrap().get(session_id).copied();
                    let (usage, new_watermark) = event::agy_turn_usage(&db_path, baseline)?;
                    self.agy_usage_watermark
                        .lock()
                        .unwrap()
                        .insert(session_id.to_string(), new_watermark);
                    usage.non_empty().map(|mut tokens| {
                        tokens.model = value
                            .get("modelName")
                            .and_then(|v| v.as_str())
                            .map(str::to_string);
                        tokens
                    })
                });
                ObserverEvent::Stop {
                    message: Some(event::agy_stop_message_from_value(&value)),
                    running: None,
                    tokens,
                }
            }
            _ => return,
        };
        self.hub.ingest_observer(session_id, event);
    }
}

/// agy 대화 db 경로: `~/.gemini/antigravity-cli/conversations/<conversationId>.db`
/// (SQLite, WAL 모드, agy가 열어둔 채 읽기 전용으로 열어야 한다).
/// 홈 디렉터리는 `agy_hooks_file.rs`와 같은 `session::manager::home_dir()`을 쓴다.
fn agy_conversation_db_path(conversation_id: &str) -> PathBuf {
    PathBuf::from(crate::session::manager::home_dir())
        .join(".gemini")
        .join("antigravity-cli")
        .join("conversations")
        .join(format!("{conversation_id}.db"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notification::hub::{NotificationHub, SystemClock};
    use crate::observer::claude::ClaudeAdapter;
    use crate::observer::codex::CodexAdapter;
    use crate::state::fake::RecordingEvents;
    use crate::state::{AppEvents, SessionRegistry};
    use crate::types::{ActivityKind, SessionState};
    use std::sync::{Arc, Mutex};

    struct FakeAdapter {
        provider: ObserverProvider,
        plan: Result<AdapterSessionPlan, ObserverAdapterError>,
        mapped: Option<ObserverEvent>,
    }

    impl ObserverAdapter for FakeAdapter {
        fn provider(&self) -> ObserverProvider {
            self.provider
        }

        fn prepare_session(
            &self,
            _context: &ObserverSessionContext,
        ) -> Result<AdapterSessionPlan, ObserverAdapterError> {
            self.plan.clone()
        }

        fn map_hook(&self, _raw: &RawObserverHook<'_>) -> Option<ObserverEvent> {
            self.mapped.clone()
        }
    }

    fn test_hub() -> Arc<NotificationHub> {
        let registry = Arc::new(SessionRegistry::new());
        let events: Arc<dyn AppEvents> = Arc::new(RecordingEvents::default());
        Arc::new(NotificationHub::new(
            registry,
            events,
            Arc::new(SystemClock),
            std::time::Duration::from_millis(3_000),
        ))
    }

    fn wrapper(command: &str) -> CommandWrapperSpec {
        CommandWrapperSpec {
            command: command.into(),
            prefix_args: vec![],
            skip_if_present: vec![],
            ..Default::default()
        }
    }

    fn assert_common_mapping(adapter: &dyn ObserverAdapter) {
        let prompt = r#"{"prompt":"버그 고쳐줘"}"#.as_bytes();
        assert_eq!(
            adapter.map_hook(&RawObserverHook {
                event_name: "UserPromptSubmit",
                body: prompt,
            }),
            Some(ObserverEvent::Prompt {
                text: Some("버그 고쳐줘".into()),
                // body에 cwd가 없으므로 hook_cwd → None(양 어댑터 공통).
                cwd: None,
            }),
        );
        assert_eq!(
            adapter.map_hook(&RawObserverHook {
                event_name: "PostToolUse",
                body: b"{}",
            }),
            Some(ObserverEvent::Tool {
                text: None,
                assistant: None,
                tokens: None,
            }),
        );
        assert_eq!(
            adapter.map_hook(&RawObserverHook {
                event_name: "SubagentStart",
                body: b"{}",
            }),
            Some(ObserverEvent::SubStart),
        );
        assert_eq!(
            adapter.map_hook(&RawObserverHook {
                event_name: "SubagentStop",
                body: b"{}",
            }),
            Some(ObserverEvent::SubStop),
        );
        assert_eq!(
            adapter.map_hook(&RawObserverHook {
                event_name: "Unknown",
                body: b"{}",
            }),
            None,
        );
    }

    #[test]
    fn both_adapters_satisfy_the_shared_observer_event_contract() {
        let dir = std::env::temp_dir().join(format!(
            "agent-office-shared-observer-adapter-test-{}",
            uuid::Uuid::new_v4(),
        ));
        let claude = ClaudeAdapter::new(dir.clone(), std::env::current_exe().unwrap());
        let codex = CodexAdapter::new(std::env::current_exe().unwrap());

        assert_eq!(claude.provider(), ObserverProvider::Claude);
        assert_eq!(codex.provider(), ObserverProvider::Codex);
        assert_common_mapping(&claude);
        assert_common_mapping(&codex);

        assert_eq!(
            claude.map_hook(&RawObserverHook {
                event_name: "Notification",
                body: br#"{"notification_type":"permission_prompt","message":"claude attention"}"#,
            }),
            Some(ObserverEvent::Attention {
                message: Some("claude attention".into()),
            }),
        );
        assert_eq!(
            claude.map_hook(&RawObserverHook {
                event_name: "Stop",
                body: br#"{"message":"claude stop"}"#,
            }),
            Some(ObserverEvent::Stop {
                message: Some("claude stop".into()),
                running: None,
                tokens: None,
            }),
        );
        assert_eq!(
            codex.map_hook(&RawObserverHook {
                event_name: "PermissionRequest",
                body: br#"{"tool_input":{"description":"codex attention"}}"#,
            }),
            Some(ObserverEvent::Attention {
                message: Some("codex attention".into()),
            }),
        );
        // 이슈 #39: 이제 codex Stop 의 last_assistant_message 는 완료 본문으로
        // 노출된다(예전엔 의도적으로 버려 message: None 이었다).
        assert_eq!(
            codex.map_hook(&RawObserverHook {
                event_name: "Stop",
                body: r#"{"last_assistant_message":"코덱스 작업 완료"}"#.as_bytes(),
            }),
            Some(ObserverEvent::Stop {
                message: Some("코덱스 작업 완료".into()),
                running: None,
                tokens: None,
            }),
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn informational_claude_notification_does_not_interrupt_prompt_to_tool_activity() {
        let registry = Arc::new(SessionRegistry::new());
        registry.insert("s1", "a1", SessionState::Running);
        let recorded = Arc::new(RecordingEvents::default());
        let hub = Arc::new(NotificationHub::new(
            registry,
            recorded.clone(),
            Arc::new(SystemClock),
            std::time::Duration::from_millis(3_000),
        ));
        let runtime = ObserverRuntime::new(
            hub,
            vec![Arc::new(ClaudeAdapter::new(
                std::env::temp_dir().join(format!(
                    "agent-office-informational-notification-test-{}",
                    uuid::Uuid::new_v4(),
                )),
                std::env::current_exe().unwrap(),
            ))],
        );

        runtime.ingest(
            ObserverProvider::Claude,
            "s1",
            RawObserverHook {
                event_name: "UserPromptSubmit",
                body: br#"{"prompt":"continue"}"#,
            },
        );
        runtime.ingest(
            ObserverProvider::Claude,
            "s1",
            RawObserverHook {
                event_name: "Notification",
                body: br#"{"notification_type":"agent_completed","message":"background work finished"}"#,
            },
        );
        runtime.ingest(
            ObserverProvider::Claude,
            "s1",
            RawObserverHook {
                event_name: "PostToolUse",
                body: br#"{"tool_name":"Bash","tool_input":{"command":"git status"}}"#,
            },
        );

        assert!(
            recorded.notifications().is_empty(),
            "informational Notification must not reach the hub"
        );
        assert_eq!(
            recorded
                .activities()
                .iter()
                .map(|event| event.kind)
                .collect::<Vec<_>>(),
            vec![ActivityKind::Prompt, ActivityKind::Tool],
        );
    }

    #[test]
    fn production_runtime_registers_exactly_one_equal_adapter_per_provider() {
        let settings_dir = std::env::temp_dir().join(format!(
            "agent-office-production-observer-test-{}",
            uuid::Uuid::new_v4(),
        ));
        let runtime = ObserverRuntime::production(
            test_hub(),
            settings_dir.clone(),
            std::env::current_exe().unwrap(),
        );

        assert_eq!(runtime.adapters.len(), 2);
        assert_eq!(
            runtime
                .adapters
                .iter()
                .map(|adapter| adapter.provider())
                .collect::<Vec<_>>(),
            vec![ObserverProvider::Claude, ObserverProvider::Codex],
        );

        let _ = std::fs::remove_dir_all(settings_dir);
    }

    #[test]
    fn one_adapter_failure_keeps_the_other_adapter_plan() {
        let hub = test_hub();
        let claude = Arc::new(FakeAdapter {
            provider: ObserverProvider::Claude,
            plan: Err(ObserverAdapterError::new("settings write failed")),
            mapped: None,
        });
        let codex = Arc::new(FakeAdapter {
            provider: ObserverProvider::Codex,
            plan: Ok(AdapterSessionPlan {
                env: vec![("AO_CODEX".into(), "1".into())],
                wrappers: vec![wrapper("codex")],
                cleanup_paths: vec![],
            }),
            mapped: None,
        });
        let runtime = ObserverRuntime::new(hub, vec![claude, codex]);
        let plan = runtime.prepare_session(&ObserverSessionContext::new(
            "ao-session",
            "http://127.0.0.1:4000/hook",
        ));
        assert_eq!(plan.env, vec![("AO_CODEX".into(), "1".into())]);
        assert_eq!(
            plan.wrappers
                .iter()
                .map(|w| w.command.as_str())
                .collect::<Vec<_>>(),
            vec!["codex"]
        );
    }

    #[test]
    fn codex_failure_keeps_the_claude_adapter_plan() {
        let hub = test_hub();
        let claude = Arc::new(FakeAdapter {
            provider: ObserverProvider::Claude,
            plan: Ok(AdapterSessionPlan {
                env: vec![("AGENT_OFFICE_SETTINGS".into(), "marker.json".into())],
                wrappers: vec![wrapper("claude")],
                cleanup_paths: vec![],
            }),
            mapped: None,
        });
        let codex = Arc::new(FakeAdapter {
            provider: ObserverProvider::Codex,
            plan: Err(ObserverAdapterError::new("forwarder path invalid")),
            mapped: None,
        });
        let runtime = ObserverRuntime::new(hub, vec![claude, codex]);
        let plan = runtime.prepare_session(&ObserverSessionContext::new(
            "ao-session",
            "http://127.0.0.1:4000/hook",
        ));
        assert_eq!(plan.wrappers[0].command, "claude");
        assert_eq!(plan.env[0].0, "AGENT_OFFICE_SETTINGS");
    }

    #[test]
    fn both_adapter_failures_produce_an_empty_fail_open_plan() {
        let hub = test_hub();
        let adapters: Vec<Arc<dyn ObserverAdapter>> =
            [ObserverProvider::Claude, ObserverProvider::Codex]
                .into_iter()
                .map(|provider| {
                    Arc::new(FakeAdapter {
                        provider,
                        plan: Err(ObserverAdapterError::new("injected preparation failure")),
                        mapped: None,
                    }) as Arc<dyn ObserverAdapter>
                })
                .collect();
        let runtime = ObserverRuntime::new(hub, adapters);
        let plan = runtime.prepare_session(&ObserverSessionContext::new(
            "ao-session",
            "http://127.0.0.1:4000/hook",
        ));
        assert_eq!(plan, AdapterSessionPlan::default());
    }

    #[test]
    fn switching_providers_keeps_the_same_agent_office_session_identity() {
        let registry = Arc::new(SessionRegistry::new());
        registry.insert("s1", "a1", SessionState::Running);
        let recorded = Arc::new(RecordingEvents::default());
        let hub = Arc::new(NotificationHub::new(
            registry,
            recorded.clone(),
            Arc::new(SystemClock),
            std::time::Duration::from_millis(3_000),
        ));
        let runtime = ObserverRuntime::new(
            hub,
            vec![
                Arc::new(FakeAdapter {
                    provider: ObserverProvider::Claude,
                    plan: Ok(AdapterSessionPlan::default()),
                    mapped: Some(ObserverEvent::Prompt {
                        text: Some("marker".into()),
                        cwd: None,
                    }),
                }),
                Arc::new(FakeAdapter {
                    provider: ObserverProvider::Codex,
                    plan: Ok(AdapterSessionPlan::default()),
                    mapped: Some(ObserverEvent::Stop {
                        message: None,
                        running: None,
                        tokens: None,
                    }),
                }),
            ],
        );
        runtime.ingest(
            ObserverProvider::Claude,
            "s1",
            RawObserverHook {
                event_name: "UserPromptSubmit",
                body: br#"{"session_id":"native-claude","prompt":"marker"}"#,
            },
        );
        runtime.ingest(
            ObserverProvider::Codex,
            "s1",
            RawObserverHook {
                event_name: "Stop",
                body: br#"{"session_id":"native-codex","turn_id":"native-turn"}"#,
            },
        );
        assert_eq!(recorded.activities()[0].session_id, "s1");
        assert_eq!(recorded.notifications()[0].session_id, "s1");
    }

    type SinkCall = (String, String, Option<String>, Option<String>);

    #[derive(Default)]
    struct FakeSink {
        calls: std::sync::Mutex<Vec<SinkCall>>,
    }

    impl ClaudeSessionSink for FakeSink {
        fn record(
            &self,
            ao_session_id: &str,
            native_session_id: &str,
            cwd: Option<&str>,
            transcript_path: Option<&str>,
        ) {
            self.calls.lock().unwrap().push((
                ao_session_id.to_string(),
                native_session_id.to_string(),
                cwd.map(str::to_string),
                transcript_path.map(str::to_string),
            ));
        }
    }

    impl FakeSink {
        fn calls(&self) -> Vec<SinkCall> {
            self.calls.lock().unwrap().clone()
        }
    }

    fn claude_runtime_with_sink(
        mapped: Option<ObserverEvent>,
        sink: Arc<FakeSink>,
    ) -> ObserverRuntime {
        ObserverRuntime::new(
            test_hub(),
            vec![Arc::new(FakeAdapter {
                provider: ObserverProvider::Claude,
                plan: Ok(AdapterSessionPlan::default()),
                mapped,
            })],
        )
        .with_claude_session_sink(sink)
    }

    #[test]
    fn claude_hook_records_native_session_id_and_cwd_to_sink() {
        let sink = Arc::new(FakeSink::default());
        let runtime = claude_runtime_with_sink(
            Some(ObserverEvent::Tool {
                text: None,
                assistant: None,
                tokens: None,
            }),
            sink.clone(),
        );
        runtime.ingest(
            ObserverProvider::Claude,
            "s1",
            RawObserverHook {
                event_name: "PostToolUse",
                body: br#"{"session_id":"native-1","cwd":"/w/project","transcript_path":"/data/claude/projects/-w-project/native-1.jsonl"}"#,
            },
        );
        // 전사 경로까지 실어 나른다 -- 세션 로그가 CLAUDE_CONFIG_DIR 위치를
        // 추측하지 않고 이 경로로 바로 붙는다.
        assert_eq!(
            sink.calls(),
            vec![(
                "s1".into(),
                "native-1".into(),
                Some("/w/project".into()),
                Some("/data/claude/projects/-w-project/native-1.jsonl".into())
            )]
        );
    }

    #[test]
    fn claude_hook_records_even_when_map_hook_filters_the_event() {
        // map_hook이 None을 반환해도(서브에이전트 훅 등) session_id는 캡처돼야 한다.
        let sink = Arc::new(FakeSink::default());
        let runtime = claude_runtime_with_sink(None, sink.clone());
        runtime.ingest(
            ObserverProvider::Claude,
            "s1",
            RawObserverHook {
                event_name: "SubagentStop",
                body: br#"{"session_id":"native-2","agent_id":"sub-a"}"#,
            },
        );
        assert_eq!(
            sink.calls(),
            vec![("s1".into(), "native-2".into(), None, None)]
        );
    }

    #[derive(Default)]
    struct FakeReplies(std::sync::Mutex<Vec<(String, String)>>);
    impl StopReplySink for FakeReplies {
        fn record(&self, ao_session_id: &str, text: &str) {
            self.0.lock().unwrap().push((ao_session_id.into(), text.into()));
        }
    }

    #[test]
    fn main_session_stop_passes_the_untruncated_last_message_to_the_reply_sink() {
        let replies = Arc::new(FakeReplies::default());
        let runtime_for = |provider, mapped| {
            ObserverRuntime::new(
                test_hub(),
                vec![Arc::new(FakeAdapter { provider, plan: Ok(AdapterSessionPlan::default()), mapped })],
            )
            .with_stop_reply_sink(replies.clone())
        };
        let stop = || Some(ObserverEvent::Stop { message: None, running: None, tokens: None });
        let long = "x".repeat(10_000);
        let body = serde_json::json!({ "last_assistant_message": long }).to_string();
        runtime_for(ObserverProvider::Codex, stop()).ingest(ObserverProvider::Codex, "s1", RawObserverHook { event_name: "Stop", body: body.as_bytes() });
        // Claude도 Stop 훅에 마지막 응답을 싣는다. 전사가 덜 써졌어도 이것으로 받는다.
        runtime_for(ObserverProvider::Claude, stop()).ingest(ObserverProvider::Claude, "s3", RawObserverHook { event_name: "Stop", body: br#"{"last_assistant_message":"claude reply"}"# });
        // Stop이 아닌 이벤트·빈 응답은 넘기지 않는다.
        runtime_for(ObserverProvider::Codex, Some(ObserverEvent::SubStart)).ingest(ObserverProvider::Codex, "s2", RawObserverHook { event_name: "SubagentStart", body: body.as_bytes() });
        runtime_for(ObserverProvider::Codex, stop()).ingest(ObserverProvider::Codex, "s4", RawObserverHook { event_name: "Stop", body: br#"{"last_assistant_message":"  "}"# });
        assert_eq!(*replies.0.lock().unwrap(), vec![("s1".to_string(), long), ("s3".to_string(), "claude reply".to_string())]);
    }

    #[test]
    fn claude_subagent_stops_do_not_reach_the_reply_sink() {
        let dir = std::env::temp_dir().join(format!("agent-office-observer-reply-sink-{}", uuid::Uuid::new_v4()));
        let replies = Arc::new(FakeReplies::default());
        let runtime = ObserverRuntime::new(test_hub(), vec![Arc::new(ClaudeAdapter::new(dir.clone(), std::env::current_exe().unwrap()))])
            .with_stop_reply_sink(replies.clone());
        let ingest = |event_name, body: &[u8]| runtime.ingest(ObserverProvider::Claude, "s1", RawObserverHook { event_name, body });
        // 서브에이전트가 끝날 때의 응답이 메인 세션 발언을 덮으면 안 된다.
        ingest("SubagentStop", br#"{"agent_id":"sub-1","last_assistant_message":"sub reply"}"#);
        ingest("Stop", br#"{"agent_id":"sub-1","last_assistant_message":"sub reply"}"#);
        assert!(replies.0.lock().unwrap().is_empty());
        ingest("Stop", br#"{"last_assistant_message":"main reply"}"#);
        assert_eq!(*replies.0.lock().unwrap(), vec![("s1".to_string(), "main reply".to_string())]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn codex_hook_does_not_record_to_claude_sink() {
        let sink = Arc::new(FakeSink::default());
        let runtime = ObserverRuntime::new(
            test_hub(),
            vec![Arc::new(FakeAdapter {
                provider: ObserverProvider::Codex,
                plan: Ok(AdapterSessionPlan::default()),
                mapped: Some(ObserverEvent::Stop {
                    message: None,
                    running: None,
                    tokens: None,
                }),
            })],
        )
        .with_claude_session_sink(sink.clone());
        runtime.ingest(
            ObserverProvider::Codex,
            "s1",
            RawObserverHook {
                event_name: "Stop",
                body: br#"{"session_id":"native-codex"}"#,
            },
        );
        assert!(sink.calls().is_empty());
    }

    #[test]
    fn claude_hook_without_session_id_is_a_sink_noop() {
        let sink = Arc::new(FakeSink::default());
        let runtime = claude_runtime_with_sink(
            Some(ObserverEvent::Tool {
                text: None,
                assistant: None,
                tokens: None,
            }),
            sink.clone(),
        );
        runtime.ingest(
            ObserverProvider::Claude,
            "s1",
            RawObserverHook {
                event_name: "PostToolUse",
                body: br#"{"cwd":"/w/project"}"#,
            },
        );
        assert!(sink.calls().is_empty());
    }

    /// 이슈 #40: restore_session_artifact 호출을 기록하고 소관 파일이면 Ok(true)를
    /// 돌려주는 어댑터(runtime.restore_session_artifacts 위임 검증용).
    struct RestoreAdapter {
        provider: ObserverProvider,
        owns_suffix: &'static str,
        calls: std::sync::Mutex<Vec<std::path::PathBuf>>,
    }

    impl ObserverAdapter for RestoreAdapter {
        fn provider(&self) -> ObserverProvider {
            self.provider
        }
        fn prepare_session(
            &self,
            _context: &ObserverSessionContext,
        ) -> Result<AdapterSessionPlan, ObserverAdapterError> {
            Ok(AdapterSessionPlan::default())
        }
        fn map_hook(&self, _raw: &RawObserverHook<'_>) -> Option<ObserverEvent> {
            None
        }
        fn restore_session_artifact(
            &self,
            path: &std::path::Path,
        ) -> Result<bool, ObserverAdapterError> {
            self.calls.lock().unwrap().push(path.to_path_buf());
            Ok(path
                .to_string_lossy()
                .ends_with(self.owns_suffix))
        }
    }

    #[test]
    fn restore_delegates_to_the_owning_adapter_and_skips_empty() {
        let claude = Arc::new(RestoreAdapter {
            provider: ObserverProvider::Claude,
            owns_suffix: ".settings.json",
            calls: std::sync::Mutex::new(vec![]),
        });
        let codex = Arc::new(RestoreAdapter {
            provider: ObserverProvider::Codex,
            owns_suffix: ".never",
            calls: std::sync::Mutex::new(vec![]),
        });
        let runtime = ObserverRuntime::new(test_hub(), vec![claude.clone(), codex.clone()]);

        // 빈 cleanup_paths(observer OFF 세션)는 no-op — 어떤 어댑터도 안 부른다.
        runtime.restore_session_artifacts("s0", &[]);
        assert!(claude.calls.lock().unwrap().is_empty());
        assert!(codex.calls.lock().unwrap().is_empty());

        // claude 소관 경로: claude가 Ok(true)를 주면 거기서 멈춘다(codex 미호출).
        let path = std::path::PathBuf::from("/data/observer/claude/ao-s1.settings.json");
        runtime.restore_session_artifacts("s1", std::slice::from_ref(&path));
        assert_eq!(claude.calls.lock().unwrap().as_slice(), std::slice::from_ref(&path));
        assert!(codex.calls.lock().unwrap().is_empty(), "stop at first owner");
    }

    #[test]
    fn missing_provider_does_not_fallback_to_another_adapter() {
        let registry = Arc::new(SessionRegistry::new());
        registry.insert("s1", "a1", SessionState::Running);
        let recorded = Arc::new(RecordingEvents::default());
        let hub = Arc::new(NotificationHub::new(
            registry,
            recorded.clone(),
            Arc::new(SystemClock),
            std::time::Duration::from_millis(3_000),
        ));
        let runtime = ObserverRuntime::new(
            hub,
            vec![Arc::new(FakeAdapter {
                provider: ObserverProvider::Claude,
                plan: Ok(AdapterSessionPlan::default()),
                mapped: Some(ObserverEvent::Tool {
                    text: None,
                    assistant: None,
                    tokens: None,
                }),
            })],
        );

        runtime.ingest(
            ObserverProvider::Codex,
            "s1",
            RawObserverHook {
                event_name: "PostToolUse",
                body: b"{}",
            },
        );

        assert!(recorded.activities().is_empty());
        assert!(recorded.notifications().is_empty());
    }

    // ── agy(Antigravity CLI) ─────────────────────────────────────────────

    struct FakeAgySink {
        calls: Mutex<Vec<(String, String, Option<String>, Option<String>)>>,
    }

    impl Default for FakeAgySink {
        fn default() -> Self {
            Self {
                calls: Mutex::new(Vec::new()),
            }
        }
    }

    impl AgySessionSink for FakeAgySink {
        fn record(
            &self,
            ao_session_id: &str,
            conversation_id: &str,
            cwd: Option<&str>,
            transcript_path: Option<&str>,
        ) {
            self.calls.lock().unwrap().push((
                ao_session_id.to_string(),
                conversation_id.to_string(),
                cwd.map(str::to_string),
                transcript_path.map(str::to_string),
            ));
        }
    }

    fn agy_runtime() -> (Arc<ObserverRuntime>, Arc<RecordingEvents>) {
        let registry = Arc::new(SessionRegistry::new());
        registry.insert("s1", "a1", SessionState::Running);
        let recorded = Arc::new(RecordingEvents::default());
        let hub = Arc::new(NotificationHub::new(
            registry,
            recorded.clone(),
            Arc::new(SystemClock),
            std::time::Duration::from_millis(3_000),
        ));
        (Arc::new(ObserverRuntime::new(hub, vec![])), recorded)
    }

    /// Kilo 사용량 배선: 플러그인이 `tool`(partial)·
    /// `stop` body에 실은 `tokens`가 알림과 독립된 turn_usage 채널로 나가야
    /// 한다. tokens가 없는 body는 usage 레코드를 만들지 않는다.
    #[test]
    fn ingest_kilo_source_emits_turn_usage_from_tool_and_stop_bodies() {
        let (runtime, recorded) = agy_runtime();

        runtime.ingest_kilo_source("s1", "prompt", br#"{"prompt":"hi","cwd":"/w"}"#);
        runtime.ingest_kilo_source(
            "s1",
            "tool",
            br#"{"tool_name":"bash","tool_input":{"command":"ls"}}"#,
        );
        runtime.ingest_kilo_source(
            "s1",
            "tool",
            br#"{"tool_name":"read","tool_input":{"filePath":"/w/a.rs"},"tokens":{"input":100,"output":20,"cacheRead":5,"cacheWrite":0,"model":"claude-sonnet-4-5"}}"#,
        );
        runtime.ingest_kilo_source(
            "s1",
            "stop",
            br#"{"message":"Kilo finished a task","running":0,"tokens":{"input":40,"output":8,"model":"claude-sonnet-4-5","byModel":[{"input":40,"output":8,"model":"claude-sonnet-4-5"}]}}"#,
        );

        let usages = recorded.usages();
        assert_eq!(usages.len(), 2, "one partial (tool) + one final (stop)");
        assert_eq!(usages[0].session_id, "s1");
        assert_eq!(usages[0].tokens.input, Some(100));
        assert_eq!(usages[0].tokens.cache_read, Some(5));
        assert!(usages[0].partial);
        assert_eq!(usages[1].tokens.input, Some(40));
        assert_eq!(usages[1].tokens.output, Some(8));
        assert_eq!(usages[1].tokens.model.as_deref(), Some("claude-sonnet-4-5"));
        assert!(!usages[1].partial);

        let notifications = recorded.notifications();
        assert_eq!(notifications.len(), 1);
        assert_eq!(notifications[0].message, "Kilo finished a task");
    }

    /// pi 확장은 턴 안 assistant usage를 모아 `stop`에 kilo와 같은 `tokens` 모양으로 싣는다(실측 body).
    #[test]
    fn ingest_pi_stop_emits_turn_usage() {
        let (runtime, recorded) = agy_runtime();
        runtime.ingest_pi_source("s1", "prompt", br#"{"prompt":"hi","cwd":"/w"}"#);
        runtime.ingest_pi_source(
            "s1",
            "stop",
            br#"{"message":"Pi finished a task","tokens":{"input":6,"output":111,"cacheRead":8345,"cacheWrite":8477,"model":"claude-haiku-5-5","byModel":[{"input":6,"output":111,"cacheRead":8345,"cacheWrite":8477,"model":"claude-haiku-5-5"}]}}"#,
        );
        runtime.ingest_pi_source("s1", "stop", br#"{"message":"Pi finished a task"}"#);
        let usages = recorded.usages();
        assert_eq!(usages.len(), 1);
        assert_eq!(usages[0].tokens.output, Some(111));
        assert_eq!(usages[0].tokens.cache_write, Some(8477));
        assert_eq!(usages[0].tokens.model.as_deref(), Some("claude-haiku-5-5"));
    }

    #[test]
    fn ingest_pi_tool_reports_usage_without_finishing_turn_and_stop_accepts_zero_delta() {
        let (runtime, recorded) = agy_runtime();
        runtime.ingest_pi_source("s1", "prompt", br#"{"prompt":"hi"}"#);
        runtime.ingest_pi_source(
            "s1",
            "tool",
            br#"{"tool_name":"read","tokens":{"input":10,"output":4,"context":{"tokens":12000,"window":200000},"byModel":[{"input":10,"output":4,"model":"custom","estimatedCostNanoUsd":12000000}]}}"#,
        );
        let running = recorded.usages();
        assert_eq!(running.len(), 1);
        assert!(running[0].partial);
        assert_eq!(running[0].tokens.context.unwrap().tokens, Some(12_000));
        assert_eq!(running[0].tokens.by_model.as_ref().unwrap()[0].estimated_cost_nano_usd, Some(12_000_000));
        assert!(recorded.notifications().is_empty());

        runtime.ingest_pi_source(
            "s1",
            "stop",
            br#"{"tokens":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"context":{"window":200000},"byModel":[]}}"#,
        );
        let completed = recorded.usages();
        assert_eq!(completed.len(), 2);
        assert!(completed[1].ends_turn());
        assert_eq!(completed[1].tokens.input, Some(0));
        assert_eq!(completed[1].tokens.context.unwrap().tokens, None);
    }

    /// 스파이크 실측 1: invocationNum이 0일 때만 턴을 연다 — 같은 턴 안의
    /// 반복 PreInvocation(1, 2…)은 버린다.
    #[test]
    fn ingest_agy_source_opens_a_turn_only_on_invocation_zero() {
        let (runtime, recorded) = agy_runtime();

        runtime.ingest_agy_source(
            "s1",
            "prompt",
            br#"{"invocationNum":1,"workspacePaths":["/w"]}"#,
            None,
        );
        assert!(recorded.activities().is_empty(), "invocationNum != 0 must be dropped");

        runtime.ingest_agy_source(
            "s1",
            "prompt",
            br#"{"invocationNum":0,"workspacePaths":["/w"]}"#,
            None,
        );
        let activities = recorded.activities();
        assert_eq!(activities.len(), 1);
        assert_eq!(activities[0].kind, crate::types::ActivityKind::Prompt);
        assert_eq!(activities[0].cwd.as_deref(), Some("/w"));
    }

    /// 스파이크 실측: workspacePaths가 빈 배열이면 헤더로 넘어온
    /// cwd_override(agy() 셸 래퍼의 `$PWD`)로 강등한다.
    #[test]
    fn ingest_agy_source_falls_back_to_cwd_override_when_workspace_paths_is_empty() {
        let (runtime, recorded) = agy_runtime();

        runtime.ingest_agy_source(
            "s1",
            "prompt",
            br#"{"invocationNum":0,"workspacePaths":[]}"#,
            Some("/fallback/pwd"),
        );

        let activities = recorded.activities();
        assert_eq!(activities.len(), 1);
        assert_eq!(activities[0].cwd.as_deref(), Some("/fallback/pwd"));
    }

    #[test]
    fn ingest_agy_source_maps_tool_and_stop() {
        let (runtime, recorded) = agy_runtime();

        runtime.ingest_agy_source(
            "s1",
            "tool",
            br#"{"name":"run_terminal_cmd","command":"ls"}"#,
            None,
        );
        runtime.ingest_agy_source("s1", "stop", br#"{"terminationReason":"model_stop"}"#, None);
        runtime.ingest_agy_source("s2-unknown-session", "stop", br#"{}"#, None);
        runtime.ingest_agy_source("s1", "unknown-source", br#"{}"#, None);

        let activities = recorded.activities();
        // tool + Stop이 부수적으로 내는 SubCount 1건(pi/claude와 같은 hub 동작).
        assert_eq!(activities.len(), 2);
        assert_eq!(activities[0].kind, crate::types::ActivityKind::Tool);
        assert_eq!(activities[0].text.as_deref(), Some("run_terminal_cmd: ls"));
        assert_eq!(activities[1].kind, crate::types::ActivityKind::SubCount);

        let notifications = recorded.notifications();
        assert_eq!(notifications.len(), 1);
        assert_eq!(notifications[0].session_id, "s1");
        assert_eq!(notifications[0].message, "Antigravity finished a task");
    }

    #[test]
    fn ingest_agy_ask_question_waits_for_an_answer_until_the_call_ends() {
        let (runtime, recorded) = agy_runtime();
        runtime.permissions().set_enabled(true);
        let ask = br#"{"hookEventName":"PreToolUse","toolCall":{"id":"c1","name":"ask_question","args":{"questions":[{"question":"Color?","options":["Red","Blue"],"is_multi_select":false}]}}}"#;
        runtime.ingest_agy_source("s1", "ask", ask, None);
        assert_eq!(runtime.permissions().list("s1").len(), 1);
        let notifications = recorded.notifications();
        assert_eq!(notifications.len(), 1);
        assert_eq!(notifications[0].message, "Color?");

        // 다른 도구가 끝나도 질문은 남고, 같은 호출의 PostToolUse에서 내린다.
        runtime.ingest_agy_source("s1", "tool", br#"{"toolCall":{"id":"c0","name":"run_command","args":{}}}"#, None);
        assert_eq!(runtime.permissions().list("s1").len(), 1);
        runtime.ingest_agy_source("s1", "tool", br#"{"toolCall":{"id":"c1","name":"ask_question","args":{}}}"#, None);
        assert!(runtime.permissions().list("s1").is_empty());

        // 턴이 끝나면 남은 질문도 내린다.
        runtime.ingest_agy_source("s1", "ask", ask, None);
        runtime.ingest_agy_source("s1", "stop", br#"{}"#, None);
        assert!(runtime.permissions().list("s1").is_empty());
    }

    #[test]
    fn ingest_agy_source_reports_error_termination_distinctly() {
        let (runtime, recorded) = agy_runtime();
        runtime.ingest_agy_source("s1", "stop", br#"{"terminationReason":"error"}"#, None);

        let notifications = recorded.notifications();
        assert_eq!(notifications.len(), 1);
        assert_eq!(notifications[0].message, "Antigravity stopped with an error");
    }

    /// db가 없는 conversationId(테스트가 실제로 만들 리 없는 UUID)로 prompt/
    /// stop을 보내도 죽지 않고, usage 이벤트가 나오지 않아야 한다 — 새로 배선한
    /// 워터마크 시딩·합산 경로가 "db 없음"을 조용히 no-op으로 처리하는지 확인
    /// (프로토콜/sqlite 세부는 event.rs 단위 테스트가 커버, 여기선 배선만 본다).
    #[test]
    fn ingest_agy_source_usage_wiring_is_a_noop_when_conversation_db_is_missing() {
        let (runtime, recorded) = agy_runtime();
        let missing_conversation_id = format!("agent-office-test-missing-{}", uuid::Uuid::new_v4());

        runtime.ingest_agy_source(
            "s1",
            "prompt",
            format!(r#"{{"invocationNum":0,"workspacePaths":["/w"],"conversationId":"{missing_conversation_id}"}}"#)
                .as_bytes(),
            None,
        );
        runtime.ingest_agy_source(
            "s1",
            "stop",
            format!(
                r#"{{"terminationReason":"model_stop","conversationId":"{missing_conversation_id}","modelName":"gemini-3.8-flash-medium"}}"#
            )
            .as_bytes(),
            None,
        );

        assert!(recorded.usages().is_empty());
        let notifications = recorded.notifications();
        assert_eq!(notifications.len(), 1);
        assert_eq!(notifications[0].message, "Antigravity finished a task");
    }

    /// conversationId 캡처는 map 결과와 무관하게 먼저 일어난다 —
    /// invocationNum 필터로 버려지는 반복 PreInvocation에서도 기록돼야 한다.
    #[test]
    fn ingest_agy_source_records_conversation_id_even_when_the_event_is_dropped() {
        let registry = Arc::new(SessionRegistry::new());
        registry.insert("s1", "a1", SessionState::Running);
        let recorded = Arc::new(RecordingEvents::default());
        let hub = Arc::new(NotificationHub::new(
            registry,
            recorded,
            Arc::new(SystemClock),
            std::time::Duration::from_millis(3_000),
        ));
        let sink = Arc::new(FakeAgySink::default());
        let runtime = ObserverRuntime::new(hub, vec![]).with_agy_session_sink(sink.clone());

        runtime.ingest_agy_source(
            "s1",
            "prompt",
            br#"{"invocationNum":1,"conversationId":"conv-1","workspacePaths":["/w"],"transcriptPath":"/t.jsonl"}"#,
            None,
        );

        let calls = sink.calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(
            calls[0],
            (
                "s1".to_string(),
                "conv-1".to_string(),
                Some("/w".to_string()),
                Some("/t.jsonl".to_string()),
            ),
        );
    }

    #[test]
    fn active_cli_for_turn_tracks_hooks_and_ignores_later_shell_turns() {
        let (runtime, _recorded) = agy_runtime();
        let now = crate::types::now_ms();
        runtime.ingest_agy_source("s1", "prompt", br#"{"invocationNum":0}"#, None);
        assert_eq!(runtime.active_cli_for_turn("s1", now), Some("agy"));
        // 훅 없이 1.2초 이상 뒤 셸 배치 명령으로 열린 턴은 이전 CLI 턴으로 오인하지 않는다.
        assert_eq!(runtime.active_cli_for_turn("s1", now + 2_000), None);

        runtime.ingest_pi_source("s2", "prompt", br#"{"prompt":"hi"}"#);
        assert_eq!(runtime.active_cli_for_turn("s2", now), Some("pi"));
        runtime.ingest_kilo_source("s2", "prompt", br#"{"prompt":"hi"}"#);
        assert_eq!(runtime.active_cli_for_turn("s2", now), Some("kilo"));
    }

    #[test]
    fn claude_post_tool_use_failure_settles_pending_permission_and_clears_session_on_end() {
        let registry = Arc::new(SessionRegistry::new());
        registry.insert("s1", "a1", SessionState::Running);
        let recorded = Arc::new(RecordingEvents::default());
        let hub = Arc::new(NotificationHub::new(
            registry,
            recorded,
            Arc::new(SystemClock),
            std::time::Duration::from_millis(3_000),
        ));
        let dir = std::env::temp_dir().join(format!("ao-obs-test-{}", uuid::Uuid::new_v4()));
        let exe = if cfg!(windows) {
            PathBuf::from(r"C:\agent-office.exe")
        } else {
            PathBuf::from("/opt/agent-office")
        };
        let runtime = ObserverRuntime::new(hub, vec![Arc::new(ClaudeAdapter::new(dir.clone(), exe))]);
        runtime.permissions().set_enabled(true);
        let perm_body = br#"{"tool_name":"Bash","tool_input":{"command":"false"}}"#;
        let (_id, _rx) = runtime.permissions().open("s1", perm_body).unwrap();
        assert_eq!(runtime.permissions().list("s1").len(), 1);

        let now = crate::types::now_ms();
        runtime.ingest(
            ObserverProvider::Claude,
            "s1",
            RawObserverHook {
                event_name: "PostToolUseFailure",
                body: br#"{"tool_name":"Bash","tool_input":{"command":"false"},"is_interrupt":false}"#,
            },
        );
        assert!(runtime.permissions().list("s1").is_empty());
        assert_eq!(runtime.active_cli_for_turn("s1", now), Some("claude"));

        runtime.ingest(
            ObserverProvider::Claude,
            "s1",
            RawObserverHook { event_name: "SessionEnd", body: br#"{}"# },
        );
        assert_eq!(runtime.active_cli_for_turn("s1", now), None);
        let _ = std::fs::remove_dir_all(dir);
    }
}

// src-tauri/tests/contract_fixtures.rs
//
// `src/shared/contract-fixtures/*.json`에 고정한 IPC·저장 형식을 실제
// Rust serde 출력/입력과 비교한다. TS 미러 타입은 이 검사로 검증되지 않으며
// 양쪽 타입의 수동 동기화와 프런트 타입 검사가 별도로 필요하다.
// 문자열 비교가 아니라 `serde_json::Value`
// 동등 비교를 쓴다 — 키 순서 무관, casing·null-vs-생략까지 검증된다.
//
// Serialize + Deserialize 둘 다 구현한 타입(AgentProfile/PersistedState,
// SessionEventRecord, AppSettings)은 완전 왕복
// (from_str::<T> -> to_value -> 픽스처와 비교)을 한다.
//
// 이벤트/응답 타입 다수는 backend->renderer 단방향이라 `Serialize`만
// derive돼 있다(`Deserialize`가 없다) -- 이런 타입은 픽스처와 동등한 Rust
// 값을 직접 만들어 `to_value`로 직렬화한 뒤 픽스처를 일반 `Value`로 파싱한
// 것과 비교한다(수신 방향 대신 "우리가 이 모양으로 내보낸다"를 검증).
//
// `CreateSessionRequest`는 반대로 `Deserialize`만 있다(renderer->backend
// 전용) -- 이 경우 `from_str::<T>`로 역직렬화 성공 + 필드값 검증만 한다.

use agent_office_lib::ipc::commands::settings::GetAppSettingsResult;
use agent_office_lib::persistence::settings_store::{
    AppSettings, ExternalEditor, ExternalTerminal, FileIndexBackend, MascotLightsFace,
    MascotLightsLabel, MascotLightsMode, SummaryModels, SummaryProvider,
};
use agent_office_lib::session_events::types::SessionEventRecord;
use agent_office_lib::types::{
    ActivityEvent, ActivityKind, AdoptedSessionInfo, AwardsFile,
    CharacterFieldDecision, CharacterImageKind, CharacterImageSource, CharacterImageState,
    CharacterProposalKind, CharacterProposalStatus, CharacterProposalsFile,
    CollectedUtterance, CreateSessionRequest, CreateSessionResult, DiscussionCollectRequest, DiscussionCollection,
    DiscussionSessionRequest, DiscussionSessionResult, DiscussionUtteranceSource, MemoSheet, MemoSheetMeta,
    DiscussionLimitReason, DiscussionPauseReason, DiscussionPhase, DiscussionRun, DiscussionStance, DiscussionState, DiscussionUtteranceKind, DiscussionsFile, NotificationEvent, NotificationSource, OutputChunk, PersistedState, RolesFile, SessionEventTokens,
    SessionExitInfo, SessionState, SessionStateEvent, TaskChatRequest, TaskChatResult, TurnUsageEvent,
    WorkCli, WorkItem, WorkStatus,
};
use agent_office_lib::usage::{
    AntigravityLiveOutcome, AntigravityLiveStatus,
    ClaudeLiveStatus, CodexLiveOutcome, CodexLiveStatus, FetchTransport, LiveFetchOutcome,
    ApiKeyLiveOutcome, ApiKeyLiveStatus, OpenRouterUsage,
    Provider, ProviderUsage, TokenSource, UsageSnapshot, UsageWindow, UsageWindowKind,
};
use agent_office_lib::workdir::{GitCommitEntry, GitFileHistoryResult, GitFileStatus, GitStatusResult};

use serde_json::Value;

/// 픽스처 파일을 컴파일타임에 문자열로 포함한다.
macro_rules! fixture {
    ($name:literal) => {
        include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../src/shared/contract-fixtures/",
            $name
        ))
    };
}

/// 픽스처 JSON 문자열과 임의의 `serde_json::Value`가 동등한지 검증한다
/// (키 순서 무관, 파싱된 구조 비교).
fn assert_value_eq(fixture_json: &str, actual: Value) {
    let expected: Value = serde_json::from_str(fixture_json).expect("fixture must be valid JSON");
    assert_eq!(actual, expected, "fixture JSON:\n{fixture_json}");
}

/// Serialize + Deserialize 둘 다 갖춘 타입의 완전 왕복 검증:
/// 픽스처 -> T -> Value, 그리고 픽스처를 그대로 Value로 파싱한 것과 비교.
fn assert_roundtrip<T>(fixture_json: &str)
where
    T: serde::de::DeserializeOwned + serde::Serialize,
{
    let parsed: T = serde_json::from_str(fixture_json)
        .unwrap_or_else(|e| panic!("deserialize failed: {e}\nfixture:\n{fixture_json}"));
    let actual = serde_json::to_value(&parsed).expect("serialize back to Value");
    assert_value_eq(fixture_json, actual);
}

// ---------------------------------------------------------------------
// Serialize-only 타입: 픽스처와 동등한 값을 직접 구성해 to_value 비교.
// ---------------------------------------------------------------------

#[test]
fn session_state_event_exit_matches_fixture() {
    let fixture_json = fixture!("session-state-event.exit.json");
    let value = SessionStateEvent {
        session_id: "s1".into(),
        agent_id: "a1".into(),
        state: SessionState::Exited,
        exit: Some(SessionExitInfo {
            session_id: "s1".into(),
            exit_code: Some(1),
            signal: None,
            intentional: false,
        }),
        at: 1720000000001,
        // PTY 세션 -- None이면 직렬화에서 빠져 기존 픽스처와 동일하다.
        external: None,
        cwd: None,
        repo_key: None,
        home: None,
        not_kept_on_exit: None,
    };
    assert_value_eq(fixture_json, serde_json::to_value(&value).unwrap());
}

#[test]
fn notification_event_matches_fixture() {
    let fixture_json = fixture!("notification-event.json");
    let value = NotificationEvent {
        id: "n1".into(),
        session_id: "s1".into(),
        agent_id: "a1".into(),
        source: NotificationSource::Hook,
        message: "needs input".into(),
        dedup_key: "hook:s1".into(),
        at: 1720000000002,
    };
    assert_value_eq(fixture_json, serde_json::to_value(&value).unwrap());
}

/// 알림과 분리된 "turn-usage" 채널. `tokens`는 Option이 아니므로(계약상
/// 값이 있을 때만 방출) 픽스처도 항상 필드를 갖는다.
#[test]
fn turn_usage_event_matches_fixture() {
    let fixture_json = fixture!("turn-usage-event.json");
    let value = TurnUsageEvent {
        agent_id: "a1".into(),
        session_id: "s1".into(),
        at: 1783728200000,
        tokens: SessionEventTokens {
            input: Some(1200),
            output: Some(3400),
            cache_read: Some(98000),
            cache_write: Some(2500),
            model: Some("claude-opus-5".into()),
            by_model: Some(vec![
                agent_office_lib::types::SessionModelTokens {
                    input: Some(1000),
                    output: Some(3000),
                    cache_read: Some(90000),
                    cache_write: Some(2500),
                    model: Some("claude-opus-5".into()),
                    estimated_cost_nano_usd: Some(12_500_000),
                },
                agent_office_lib::types::SessionModelTokens {
                    input: Some(200),
                    output: Some(400),
                    cache_read: Some(8000),
                    cache_write: None,
                    model: Some("gpt-5.6-sol".into()),
                    estimated_cost_nano_usd: None,
                },
            ]),
            context: Some(agent_office_lib::types::SessionContextUsage { tokens: Some(98_000), window: 200_000 }),
        },
        partial: false,
        subagents_running: false,
    };
    assert_value_eq(fixture_json, serde_json::to_value(&value).unwrap());
}

#[test]
fn output_chunk_matches_fixture() {
    let fixture_json = fixture!("output-chunk.json");
    let value = OutputChunk {
        session_id: "s1".into(),
        agent_id: "a1".into(),
        data: "hello".into(),
        frames: 3,
        seq: 42,
        bytes: 5,
    };
    assert_value_eq(fixture_json, serde_json::to_value(&value).unwrap());
}

#[test]
fn create_session_result_matches_fixture() {
    let fixture_json = fixture!("create-session-result.json");
    let value = CreateSessionResult {
        session_id: "s1".into(),
        state: SessionState::Starting,
    };
    assert_value_eq(fixture_json, serde_json::to_value(&value).unwrap());
}

#[test]
fn adopted_session_info_matches_fixture() {
    let fixture_json = fixture!("adopted-session-info.json");
    let value = AdoptedSessionInfo {
        agent_id: "a1".into(),
        session_id: "s1".into(),
        rows: 24,
        cols: 80,
        cwd: Some("/Users/me/dev/app".into()),
        repo_key: Some("github.com/acme/app".into()),
        home: None,
    };
    assert_value_eq(fixture_json, serde_json::to_value(&value).unwrap());
}

#[test]
fn activity_event_prompt_matches_fixture() {
    let fixture_json = fixture!("activity-event.prompt.json");
    let value = ActivityEvent {
        agent_id: "a1".into(),
        session_id: "s1".into(),
        kind: ActivityKind::Prompt,
        at: 1720000000005,
        text: Some("버그 고쳐줘".into()),
        assistant_text: None,
        cwd: None,
        count: None,
    };
    assert_value_eq(fixture_json, serde_json::to_value(&value).unwrap());
}

#[test]
fn usage_snapshot_matches_fixture() {
    let fixture_json = fixture!("usage-snapshot.json");
    let value = UsageSnapshot {
        claude: Some(ProviderUsage {
            provider: Provider::Claude,
            fetched_at_ms: 1784281391475,
            plan_label: Some("max_20x".into()),
            windows: vec![
                UsageWindow {
                    kind: UsageWindowKind::Session,
                    label: None,
                    used_percent: 61.0,
                    resets_at_ms: Some(1784281800243),
                    window_minutes: None,
                    is_active: Some(true),
                },
                UsageWindow {
                    kind: UsageWindowKind::WeeklyModel,
                    label: Some("Fable".into()),
                    used_percent: 24.0,
                    resets_at_ms: Some(1784606400000),
                    window_minutes: None,
                    is_active: Some(false),
                },
            ],
        }),
        codex: Some(ProviderUsage {
            provider: Provider::Codex,
            fetched_at_ms: 1784287217595,
            plan_label: Some("prolite".into()),
            windows: vec![
                UsageWindow {
                    kind: UsageWindowKind::Weekly,
                    label: None,
                    used_percent: 11.0,
                    resets_at_ms: Some(1784786662000),
                    window_minutes: Some(10080),
                    is_active: None,
                },
                // 모델별 5시간 창 — Codex는 `label`에 모델명을 실어 보낸다.
                UsageWindow {
                    kind: UsageWindowKind::SessionModel,
                    label: Some("GPT-5.3-Codex-Spark".into()),
                    used_percent: 4.0,
                    resets_at_ms: Some(1784297554000),
                    window_minutes: Some(300),
                    is_active: None,
                },
            ],
        }),
        // 실시간 조회가 실패해도 스냅샷은 파일 캐시로 정상 반환된다 — 대신
        // 사유가 실려 나가 UI가 "표시값이 왜 낡았는지"를 말할 수 있다.
        // 픽스처는 실제로 흔한 조합(Keychain이 막혀 파일 토큰으로 폴백 →
        // 그 토큰이 만료돼 401)에 폴백 체인의 모양까지 얹어 굳혀 둔다:
        // `via`는 마지막으로 값을 얻어낸 수단(여기선 curl 우회)이라 실패
        // 중에도 남고, `detail`은 갈래별 결과를 " · "로 이어 붙인 형태다.
        claude_live: ClaudeLiveStatus {
            outcome: LiveFetchOutcome::Unauthorized,
            token_source: Some(TokenSource::File),
            detail: Some("HTTP 401 · curl: HTTP 401 · claude: 사용량 미제공".into()),
            last_attempt_ms: Some(1784281400000),
            last_success_ms: Some(1784280000000),
            via: Some(FetchTransport::Curl),
        },
        // Codex 쪽은 갈래가 없어 진단이 단순하다 — app-server RPC 한 번이
        // 전부라 `via`/`tokenSource`가 없고, 미로그인이 가장 흔한 실패다.
        codex_live: CodexLiveStatus {
            outcome: CodexLiveOutcome::RpcError,
            detail: Some("not logged in".into()),
            last_attempt_ms: Some(1784281400000),
            last_success_ms: None,
        },
        // OpenCode Go는 앱 설정의 키로 조회하는 구독이다 — 모양은 Claude/Codex와
        // 같은 윈도 배열이고, 월간 창이 따로 있다.
        opencode: Some(ProviderUsage {
            provider: Provider::Opencode,
            fetched_at_ms: 1784281300000,
            plan_label: Some("Go".into()),
            windows: vec![
                UsageWindow {
                    kind: UsageWindowKind::Session,
                    label: None,
                    used_percent: 12.0,
                    resets_at_ms: Some(1784290000000),
                    window_minutes: Some(300),
                    is_active: None,
                },
                UsageWindow {
                    kind: UsageWindowKind::Monthly,
                    label: None,
                    used_percent: 3.0,
                    resets_at_ms: Some(1785000000000),
                    window_minutes: None,
                    is_active: None,
                },
            ],
        }),
        opencode_live: ApiKeyLiveStatus {
            outcome: ApiKeyLiveOutcome::Ok,
            detail: None,
            last_attempt_ms: Some(1784281300000),
            last_success_ms: Some(1784281300000),
        },
        // OpenRouter는 금액(USD)이다. 한도를 건 키라 limit·리셋 시각이 있고,
        // 지금은 서버 오류지만 직전 성공 값이 그대로 실려 나간다.
        openrouter: Some(OpenRouterUsage {
            fetched_at_ms: 1784281000000,
            label: Some("sk-or-v1-abc...1cc".into()),
            usage_daily: Some(0.29),
            usage_weekly: Some(0.3),
            usage_monthly: Some(0.35),
            usage_total: 9.54,
            limit: Some(20.0),
            limit_remaining: Some(19.7),
            limit_reset: Some("weekly".into()),
            limit_resets_at_ms: Some(1784592000000),
            is_free_tier: false,
        }),
        openrouter_live: ApiKeyLiveStatus {
            outcome: ApiKeyLiveOutcome::HttpError,
            detail: Some("HTTP 502".into()),
            last_attempt_ms: Some(1784281400000),
            last_success_ms: Some(1784281000000),
        },
        // Antigravity는 파일 캐시가 없어 실시간 조회(`agy -p /usage`) 성공분만 실린다.
        // 버킷이 모델 그룹 소속이라 창 종류는 모델별 갈래이고, 안 쓴 그룹(리셋
        // 1970-01-01)·모르는 창은 백엔드가 버린다.
        antigravity: Some(ProviderUsage {
            provider: Provider::Antigravity,
            fetched_at_ms: 1784281300000,
            plan_label: None,
            windows: vec![
                UsageWindow {
                    kind: UsageWindowKind::WeeklyModel,
                    label: Some("Gemini Models".into()),
                    used_percent: 1.05,
                    resets_at_ms: Some(1784620227000),
                    window_minutes: Some(10080),
                    is_active: None,
                },
                UsageWindow {
                    kind: UsageWindowKind::SessionModel,
                    label: Some("Gemini Models".into()),
                    used_percent: 1.2,
                    resets_at_ms: Some(1784290000000),
                    window_minutes: Some(300),
                    is_active: None,
                },
            ],
        }),
        antigravity_live: AntigravityLiveStatus {
            outcome: AntigravityLiveOutcome::Ok,
            detail: None,
            last_attempt_ms: Some(1784281300000),
            last_success_ms: Some(1784281300000),
        },
    };
    assert_value_eq(fixture_json, serde_json::to_value(&value).unwrap());
}

#[test]
fn get_app_settings_result_matches_fixture() {
    let fixture_json = fixture!("get-app-settings-result.json");
    let value = GetAppSettingsResult {
        settings: AppSettings {
            version: 1,
            language: "system".to_string(),
            summarizer_enabled: false,
            summary_provider: SummaryProvider::Claude,
            summary_models: SummaryModels::default(),
            diary_enabled: false,
            observer_enabled: false,
            typing_sound_enabled: true,
            notify_sound_enabled: true,
            sound_volume: 0.5,
            external_terminal: ExternalTerminal::Terminal,
            external_editor: ExternalEditor::System,
            workdir_viewer: Default::default(),
            folder_editor: Default::default(),
            attention_hold_ms: 5000,
            git_status_enabled: true,
            workdir_show_ignored: false,
            file_index_backend: FileIndexBackend::Walker,
            cli_enabled: false,
            cli_auto_run_enabled: false,
            keep_awake_enabled: false,
            session_log_enabled: true,
            run_recipes_enabled: false,
            repo_memo_enabled: true,
            character_proposal_enabled: true,
            work_worktree_default: true,
            worktree_sweep_mode: agent_office_lib::persistence::settings_store::WorktreeSweepMode::Ask,
            worktree_sweep_minutes: 30,
            tower_idle_pause_minutes: 5,
            mascot_enabled: false,
            mascot_lights_mode: MascotLightsMode::Off,
            mascot_lights_vertical: false,
            mascot_lights_projects: Vec::new(),
            mascot_lights_face: MascotLightsFace::Sprite,
            mascot_lights_label: MascotLightsLabel::Auto,
            mascot_speech_enabled: true,
            usage_float_enabled: true,
            session_cost_enabled: true,
            agent_shortcuts: [("agent-1".to_string(), "Alt+Meta+Digit1".to_string())]
                .into_iter()
                .collect(),
            notify_jump_shortcut: "Alt+Meta+KeyJ".into(),
            repo_start_shortcut: "Alt+Meta+KeyR".into(),
            update_check_enabled: true,
            skipped_update_version: "0.8.1".into(),
        },
        first_run: true,
    };
    assert_value_eq(fixture_json, serde_json::to_value(&value).unwrap());
}

#[test]
fn git_status_result_matches_fixture() {
    let fixture_json = fixture!("git-status-result.json");
    let value = GitStatusResult {
        is_repo: true,
        branch: Some("main".into()),
        ahead: 2,
        behind: 0,
        entries: vec![GitFileStatus {
            path: "src/lib.rs".into(),
            status: "M".into(),
            xy: " M".into(),
        }],
        timed_out: false,
        canceled: false,
        truncated: false,
    };
    assert_value_eq(fixture_json, serde_json::to_value(&value).unwrap());
}

#[test]
fn git_file_history_result_matches_fixture() {
    let fixture_json = fixture!("git-file-history-result.json");
    let value = GitFileHistoryResult {
        commits: vec![GitCommitEntry {
            hash: "abcdef0123456789abcdef0123456789abcdef01".into(),
            short_hash: "abcdef0".into(),
            author: "bugcaptor".into(),
            date: "2026-07-19".into(),
            subject: "fix: something".into(),
        }],
        has_more: false,
        timed_out: false,
        canceled: false,
    };
    assert_value_eq(fixture_json, serde_json::to_value(&value).unwrap());
}

// ---------------------------------------------------------------------
// Deserialize-only 타입: 역직렬화 성공 + 필드값 검증(재직렬화 불가).
// ---------------------------------------------------------------------

#[test]
fn create_session_request_deserializes_from_fixture() {
    let fixture_json = fixture!("create-session-request.json");
    let value: CreateSessionRequest = serde_json::from_str(fixture_json)
        .unwrap_or_else(|e| panic!("deserialize failed: {e}\nfixture:\n{fixture_json}"));
    assert_eq!(value.agent_id, "a1");
    assert_eq!(value.cols, Some(80));
    assert_eq!(value.rows, Some(24));
    assert_eq!(value.cwd.as_deref(), Some("/tmp/proj"));
    assert_eq!(value.shell.as_deref(), Some("pwsh"));
    assert_eq!(value.startup_command.as_deref(), Some("echo hi"));
    assert_eq!(value.personality_prompt.as_deref(), Some("친절하게 대답해"));
    assert_eq!(value.autostart_claude, Some(false));
    assert!(!value.task_chat);
}

#[test]
fn open_task_chat_request_deserializes_from_fixture() {
    let fixture_json = fixture!("open-task-chat-request.json");
    let value: TaskChatRequest = serde_json::from_str(fixture_json)
        .unwrap_or_else(|e| panic!("deserialize failed: {e}\nfixture:\n{fixture_json}"));
    assert_eq!(value.task_id, "t-5b198451");
    assert_eq!(value.cwd.as_deref(), Some("/tmp/proj"));
    assert_eq!(value.agent.cli, WorkCli::Codex);
    assert_eq!(value.agent.effort.as_deref(), Some("high"));
    assert_eq!((value.shell.as_deref(), value.cols, value.rows), (Some("pwsh"), Some(120), Some(32)));
    let task = &value.context.task;
    assert_eq!(task.status, WorkStatus::InProgress);
    assert_eq!(task.assignee.as_deref(), Some("하나"));
    assert_eq!(task.depends_on[0].status, WorkStatus::Done);
    assert_eq!(task.dependents[0].id, "t-c");
    assert_eq!(task.sessions[0].agent_id, "V1StGXR8_Z5jdHi6B-myT");
    assert_eq!(task.sessions[0].sent_at, Some(1_798_000_000_000));
    let plan = value.context.plan.as_ref().unwrap();
    assert_eq!(plan.state.as_deref(), Some("paused"));
    assert_eq!(plan.pause_reason.as_deref(), Some("judge-stop"));
    assert_eq!(plan.log[1].text.as_deref(), Some("테스트를 돌려"));
    assert_eq!(plan.log[0].text, None);
    assert_eq!(plan.handoff_notes[0].text, "JSON을 쓴다");
}

#[test]
fn open_task_chat_result_serializes_to_fixture() {
    let value = TaskChatResult { agent_id: "task-chat-t-5b198451".into(), session_id: "0f0e0d0c-0000".into() };
    assert_value_eq(fixture!("open-task-chat-result.json"), serde_json::to_value(&value).unwrap());
}

#[test]
fn open_discussion_session_request_deserializes_from_fixture() {
    let value: DiscussionSessionRequest = serde_json::from_str(fixture!("open-discussion-session-request.json")).unwrap();
    assert_eq!(value.discussion_id, "Xk3pQ9aB");
    assert_eq!(value.agent_id, "V1StGXR8_Z5jdHi6B-myT");
    assert_eq!((value.cols, value.rows), (Some(120), Some(32)));
    assert!(value.turn.starts_with("첫 라운드"));
}

#[test]
fn open_discussion_session_result_serializes_to_fixture() {
    let value = DiscussionSessionResult {
        agent_id: "discuss-Xk3pQ9aB.V1StGXR8_Z5jdHi6B-myT".into(),
        session_id: "0f0e0d0c-0000".into(),
        submitted_at: 1_798_000_000_000,
        collection: DiscussionCollection::LastReply,
        observed: true,
    };
    assert_value_eq(fixture!("open-discussion-session-result.json"), serde_json::to_value(&value).unwrap());
}

#[test]
fn collect_discussion_utterance_request_deserializes_from_fixture() {
    let value: DiscussionCollectRequest = serde_json::from_str(fixture!("collect-discussion-utterance-request.json")).unwrap();
    assert_eq!(value.agent_id, "discuss-Xk3pQ9aB.V1StGXR8_Z5jdHi6B-myT");
    assert_eq!(value.cli, WorkCli::Codex);
    assert_eq!(value.since, 1_798_000_000_000);
}

#[test]
fn collected_utterance_serializes_to_fixture() {
    let value = CollectedUtterance { text: "JSON을 유지하되 스키마 버전을 둡니다.".into(), source: DiscussionUtteranceSource::LastReply };
    assert_value_eq(fixture!("collected-utterance.json"), serde_json::to_value(&value).unwrap());
}

// ---------------------------------------------------------------------
// Serialize + Deserialize 둘 다 있는 타입: 완전 왕복.
// ---------------------------------------------------------------------

#[test]
fn persisted_state_full_roundtrips() {
    assert_roundtrip::<PersistedState>(fixture!("persisted-state.full.json"));
}

#[test]
fn persisted_state_full_keeps_default_role_id() {
    let parsed: PersistedState = serde_json::from_str(fixture!("persisted-state.full.json")).unwrap();
    assert_eq!(parsed.agents[0].default_role_id.as_deref(), Some("preset-critic"));
}

#[test]
fn roles_file_roundtrips() {
    assert_roundtrip::<RolesFile>(fixture!("roles-file.json"));
    let parsed: RolesFile = serde_json::from_str(fixture!("roles-file.json")).unwrap();
    assert_eq!(parsed.roles[0].stance, DiscussionStance::Moderator);
    assert_eq!(parsed.roles[1].stance, DiscussionStance::DevilsAdvocate);
    assert!(parsed.roles[0].agent.is_none());
}

#[test]
fn discussions_file_roundtrips() {
    assert_roundtrip::<DiscussionsFile>(fixture!("discussions-file.json"));
    let parsed: DiscussionsFile = serde_json::from_str(fixture!("discussions-file.json")).unwrap();
    let [full, ready, running, review] = &parsed.discussions[..] else { panic!("four discussions") };
    assert_eq!((full.state, ready.state), (DiscussionState::Finished, DiscussionState::Ready));
    assert_eq!(full.participants[1].agent.cli, WorkCli::Codex);
    assert_eq!(full.transcript[3].kind, DiscussionUtteranceKind::Answer);
    assert!(full.transcript[3].agent_id.is_none());
    assert!(ready.cwd.is_none() && ready.decision_memo_path.is_none() && ready.started_at.is_none());
    assert!(full.run.is_none() && ready.run.is_none());
    let run = running.run.as_ref().expect("running discussion keeps its run state");
    assert_eq!(run.phase, DiscussionPhase::Speakers);
    assert_eq!(run.pause_reason, Some(DiscussionPauseReason::HumanInput));
    assert_eq!((run.turns[0].sent_at, run.turns[1].sent_at), (Some(1720001100500), None));
    assert_eq!(run.seen["p3"].count, 3);
    // 사람 토론자: 이름·역할만 저장한다. 사람만 빠진 토의는 사람 칸이 없다.
    assert_eq!(running.human.as_ref().map(|h| (h.name.as_str(), h.role_id.as_deref())), Some(("Sol", Some("preset-critic"))));
    assert!(full.human.is_none() && ready.human.is_none());
    assert_eq!((full.active_ms, running.active_ms, running.active_since), (Some(610000), Some(245000), None));
    // 정리 뒤 사람의 결론 확인을 기다리는 토의: 실행 상태는 없고 메모 경로가 있다.
    assert_eq!(review.state, DiscussionState::Review);
    assert!(review.run.is_none() && review.ended_at.is_some());
    assert!(review.decision_memo_path.as_deref().is_some_and(|p| p.ends_with("discussions/memos/disc-review.md")));
    for d in &parsed.discussions {
        assert_eq!(agent_office_lib::persistence::discussion_store::discussion_problem(d), None);
    }
}

/// `work-items.json`은 렌더러가 쓰지만 저장은 Rust `WorkItem`을 한 번 거친다
/// (`save_work_items`). 그래서 Rust 미러에 빠진 필드는 에러 없이 다음 저장 때
/// 디스크에서 사라진다. 모든 필드를 채운 업무가 그대로 왕복하는지 본다 — TS 쪽은
/// `workItemsFixture.test.ts`가 이 픽스처가 `WorkItem`의 키를 모두 담는지 본다.
#[test]
fn work_items_file_roundtrips() {
    assert_roundtrip::<Vec<WorkItem>>(fixture!("work-items-file.json"));
    let parsed: Vec<WorkItem> = serde_json::from_str(fixture!("work-items-file.json")).unwrap();
    let [full, min] = &parsed[..] else { panic!("two work items") };
    assert_eq!((&full.status, &min.status), (&WorkStatus::InProgress, &WorkStatus::Todo));
    assert_eq!(full.agent.as_ref().map(|a| &a.cli), Some(&WorkCli::Codex));
    assert!(full.plan && !min.plan && min.depends_on.is_empty() && min.auto_run.is_none());
}

#[test]
fn discussion_run_forced_wrap_roundtrips() {
    assert_roundtrip::<DiscussionRun>(fixture!("discussion-run.forced-wrap.json"));
    let run: DiscussionRun = serde_json::from_str(fixture!("discussion-run.forced-wrap.json")).unwrap();
    assert_eq!((run.phase, run.forced, run.forced_at_ms), (DiscussionPhase::WrapUp, Some(DiscussionLimitReason::Time), Some(1800000)));
    assert_eq!(run.pause_reason, Some(DiscussionPauseReason::UsageWait));
    let wait = run.usage_wait.expect("usage wait");
    assert_eq!((wait.agent_id.as_str(), wait.provider.as_str(), wait.kind.as_str()), ("p1", "claude", "session"));
    assert!(wait.label.is_none() && wait.add_percent.is_none());
    assert_eq!(run.usage_override, Some(true));
}

#[test]
fn persisted_state_minimal_roundtrips() {
    assert_roundtrip::<PersistedState>(fixture!("persisted-state.minimal.json"));
}

#[test]
fn session_event_record_started_roundtrips() {
    assert_roundtrip::<SessionEventRecord>(fixture!("session-event-record.started.json"));
}

#[test]
fn session_event_record_tool_roundtrips() {
    assert_roundtrip::<SessionEventRecord>(fixture!("session-event-record.tool.json"));
}

#[test]
fn session_event_record_stop_with_tokens_roundtrips() {
    // 과거 파일 호환: kind=Stop에 tokens가 실린 레코드도 여전히 읽힌다(신규
    // 기록 경로는 더 이상 이 모양을 만들지 않지만, 파일 포맷은 계속 지원한다).
    assert_roundtrip::<SessionEventRecord>(fixture!("session-event-record.stop.json"));
}

#[test]
fn session_event_record_usage_roundtrips() {
    // 신규 기록 경로: 턴 사용량은 kind=Usage 레코드에 실린다(`turn_usage`가 만듦).
    assert_roundtrip::<SessionEventRecord>(fixture!("session-event-record.usage.json"));
}

#[test]
fn session_event_record_bot_prompt_origin_roundtrips() {
    assert_roundtrip::<SessionEventRecord>(fixture!("session-event-record.prompt.bot.json"));
}

#[test]
fn memo_sheet_current_roundtrips() {
    assert_roundtrip::<MemoSheet>(fixture!("memo-sheet.current.json"));
}

#[test]
fn memo_sheet_archived_roundtrips() {
    assert_roundtrip::<MemoSheet>(fixture!("memo-sheet.archived.json"));
}

#[test]
fn memo_sheet_meta_roundtrips() {
    assert_roundtrip::<MemoSheetMeta>(fixture!("memo-sheet-meta.json"));
}

#[test]
fn awards_file_roundtrips() {
    assert_roundtrip::<AwardsFile>(fixture!("awards-file.json"));
}

#[test]
fn awards_record_keeps_null_winner_and_omits_absent_archetype() {
    // `winner`는 옵셔널이 아니라 nullable이다 -- 수상자 없는 달도 키가 나가야
    // 렌더러가 "확정됐지만 수상자 없음"과 "미확정"을 구분한다. 반대로
    // `archetype`은 부재여야 한다(TS `archetype?`).
    let parsed: AwardsFile = serde_json::from_str(fixture!("awards-file.json")).unwrap();
    let value = serde_json::to_value(&parsed).unwrap();
    let awards = value["awards"].as_array().unwrap();

    let empty = &awards[0];
    assert!(empty.get("winner").is_some(), "winner 키가 사라지면 안 된다");
    assert!(empty["winner"].is_null());

    let winner = &awards[1]["winner"];
    assert_eq!(winner["archetype"], "engineer");
    let mut stripped = parsed.awards[1].winner.clone().unwrap();
    stripped.archetype = None;
    let stripped = serde_json::to_value(&stripped).unwrap();
    assert!(stripped.get("archetype").is_none());
}

#[test]
fn web_dash_status_serializes_to_fixture() {
    use agent_office_lib::webdash::{
        WebDashBind, WebDashConfig, WebDashDevice, WebDashFeatures, WebDashLevel, WebDashPairRequest, WebDashStatus,
    };
    let fixture = include_str!("../../src/shared/contract-fixtures/web-dash-status.json");
    let status = WebDashStatus {
        config: WebDashConfig {
            enabled: true,
            bind: WebDashBind::Both,
            port: 7788,
            images: true,
            features: WebDashFeatures { shell: true, files: true, asks: false },
            tailnet_owner_only: true,
        },
        running: true,
        urls: vec!["http://100.101.2.3:7788/#t=0123abcd".into(), "http://127.0.0.1:7788/#t=0123abcd".into()],
        error: Some("web-dash-no-network".into()),
        clients: 2,
        https_error: Some("web-dash-https-not-enabled".into()),
        lan_fingerprint: Some("AB:CD".into()),
        devices: vec![WebDashDevice {
            id: "d-7f3a91c2".into(),
            name: "iPhone · Safari".into(),
            level: WebDashLevel::Control,
            created_at: 1764633600000,
            last_seen_at: 1764662400000,
            last_ip: Some("100.101.2.9".into()),
            tailnet_user: Some("me@example.com".into()),
        }],
        pending: vec![WebDashPairRequest {
            id: "p-4b2e8d10".into(),
            name: "iPad · Chrome".into(),
            ip: "100.101.2.14".into(),
            code: "4821".into(),
            created_at: 1764662700000,
            tailnet_user: Some("me@example.com".into()),
        }],
    };
    assert_value_eq(fixture, serde_json::to_value(&status).unwrap());
    // 설정은 렌더러 -> 백엔드로도 오간다(web_dash_configure).
    let config: WebDashConfig = serde_json::from_value(serde_json::from_str::<Value>(fixture).unwrap()["config"].clone()).unwrap();
    assert_eq!(config, status.config);
}

#[test]
fn link_status_serializes_to_fixture() {
    use agent_office_lib::link::{
        LinkClientState, LinkClientStatus, LinkConfig, LinkDevice, LinkHostStatus, LinkMode, LinkPairing, LinkStatus,
    };
    let fixture = include_str!("../../src/shared/contract-fixtures/link-status.json");
    let status = LinkStatus {
        config: LinkConfig { mode: LinkMode::Host, host_address: "https://192.168.0.5:7788".into() },
        protocol: 1,
        app_version: "0.7.2".into(),
        machine_id: "6f1c2a9e-0000-4000-8000-000000000001".into(),
        host: Some(LinkHostStatus {
            pairing: Some(LinkPairing { code: "ABCDEFGH".into(), expires_at: 1795000300000 }),
            devices: vec![
                LinkDevice {
                    id: "d-1a2b3c4d".into(),
                    name: "studio-pc".into(),
                    machine_id: "6f1c2a9e-0000-4000-8000-000000000002".into(),
                    paired_at: 1795000000000,
                    last_seen_at: Some(1795000200000),
                    app_version: Some("0.7.2".into()),
                    connected: true,
                    connected_at: Some(1795000100000),
                    address: Some("192.168.0.9".into()),
                },
                LinkDevice {
                    id: "d-5e6f7a8b".into(),
                    name: "laptop".into(),
                    machine_id: "6f1c2a9e-0000-4000-8000-000000000003".into(),
                    paired_at: 1795000000000,
                    last_seen_at: None,
                    app_version: None,
                    connected: false,
                    connected_at: None,
                    address: None,
                },
            ],
        }),
        client: Some(LinkClientStatus {
            state: LinkClientState::Rejected,
            paired: true,
            host_name: Some("host-mac".into()),
            device_id: Some("d-1a2b3c4d".into()),
            address: Some("https://192.168.0.5:7788".into()),
            pinned_fingerprint: Some("AB:CD".into()),
            error: Some("link-protocol-mismatch".into()),
            host_protocol: Some(2),
            host_app_version: Some("0.9.0".into()),
            retry_at: None,
            connected_at: None,
            pending: 3,
        }),
    };
    assert_value_eq(fixture, serde_json::to_value(&status).unwrap());
    // 설정은 렌더러 -> 백엔드로도 오간다(link_configure).
    let config: LinkConfig = serde_json::from_value(serde_json::from_str::<Value>(fixture).unwrap()["config"].clone()).unwrap();
    assert_eq!(config, status.config);
}

#[test]
fn link_remote_serializes_to_fixture() {
    use agent_office_lib::link::remote::{RemoteCharacter, RemoteFloor, RemoteMachine, RemoteOffice};
    let fixture = include_str!("../../src/shared/contract-fixtures/link-remote.json");
    let office = RemoteOffice {
        machines: vec![
            RemoteMachine {
                device_id: "d-5e6f7a8b".into(),
                name: "laptop".into(),
                online: false,
                characters: vec![RemoteCharacter {
                    id: "d-5e6f7a8b:agent-c".into(),
                    agent_id: "agent-c".into(),
                    name: "Cleo".into(),
                    role: "".into(),
                    cwd: None,
                    appearance: Value::Null,
                    portrait: None,
                    session_state: None,
                    needs_human: false,
                    // 끊긴 머신: null.
                    live_cli: Some(None),
                    repo: None,
                    repo_key: None,
                    repo_id: None,
                }],
                repos: vec![],
                floors: None,
                // 옛 버전 머신(풍경을 보내지 않음): 싣지 않는다.
                scene: None,
            },
            RemoteMachine {
                device_id: "d-1a2b3c4d".into(),
                name: "studio-pc".into(),
                online: true,
                characters: vec![
                    RemoteCharacter {
                        id: "d-1a2b3c4d:agent-a".into(),
                        agent_id: "agent-a".into(),
                        name: "Ada".into(),
                        role: "backend".into(),
                        cwd: None,
                        appearance: serde_json::json!({
                            "archetype": "human",
                            "seed": "ada-seed",
                            "colors": { "hair": "#aa3311" },
                            "spriteUpdatedAt": 1_700_000_000_001u64,
                            "minimiUpdatedAt": null,
                        }),
                        portrait: Some(1_700_000_000_002),
                        session_state: Some("running".into()),
                        needs_human: true,
                        live_cli: Some(Some("claude".into())),
                        repo: Some(agent_office_lib::repo_memo::screen::RepoRef {
                            key: "github.com/acme/app".into(),
                            name: "acme/app".into(),
                            kind: "remote".into(),
                        }),
                        repo_key: Some("github.com/acme/app".into()),
                        repo_id: None,
                    },
                    RemoteCharacter {
                        id: "d-1a2b3c4d:agent-b".into(),
                        agent_id: "agent-b".into(),
                        name: "Bo".into(),
                        role: "".into(),
                        cwd: None,
                        appearance: serde_json::json!({ "archetype": null, "seed": "bo-seed", "colors": null }),
                        portrait: None,
                        session_state: Some("exited".into()),
                        needs_human: false,
                        // 옛 버전 머신(스냅숏에 `liveCli` 키 없음): 싣지 않는다.
                        live_cli: None,
                        repo: None,
                        repo_key: None,
                        repo_id: None,
                    },
                ],
                repos: vec!["github.com/acme/app".into()],
                floors: Some(vec![
                    RemoteFloor { id: None, key: "folder:d-1a2b3c4d:/home/u/notes".into(), name: "notes".into(), kind: "folder".into(), note: None },
                    RemoteFloor { id: None, key: "github.com/acme/app".into(), name: "app".into(), kind: "remote".into(), note: Some("🤖 자동 작업용".into()) },
                ]),
                scene: Some("beach".into()),
            },
        ],
    };
    assert_value_eq(fixture, serde_json::to_value(&office).unwrap());
}

#[test]
fn character_proposals_file_roundtrips_with_nullable_fields_and_results() {
    assert_roundtrip::<CharacterProposalsFile>(fixture!("character-proposals-file.json"));
    let parsed: CharacterProposalsFile =
        serde_json::from_str(fixture!("character-proposals-file.json")).unwrap();
    let [full, min] = &parsed.proposals[..] else {
        panic!("two proposals");
    };
    assert_eq!(full.kind, CharacterProposalKind::SelfEdit);
    assert_eq!(full.status, CharacterProposalStatus::Applied);
    assert_eq!(full.fields.minimi_request, Some(None));
    assert_eq!(full.fields.startup_command, Some(None));
    assert_eq!(full.fields.cwd, Some(Some("/Users/me/work/app".to_string())));
    assert_eq!(full.images[0].kind, CharacterImageKind::Portrait);
    assert_eq!(full.images[0].source, CharacterImageSource::Codex);
    assert_eq!(full.images[0].state, CharacterImageState::Ready);
    let results = full.field_results.as_ref().unwrap();
    assert_eq!(results["name"].decision, CharacterFieldDecision::Edited);
    assert_eq!(results["name"].applied_value, Some(serde_json::json!("Ada")));
    assert_eq!(results["startupCommand"].decision, CharacterFieldDecision::Edited);
    assert_eq!(results["startupCommand"].applied_value, Some(serde_json::Value::Null));
    assert_eq!(results["role"].decision, CharacterFieldDecision::Applied);
    assert_eq!(results["role"].applied_value, None);
    assert_eq!(results["shell"].decision, CharacterFieldDecision::Rejected);

    assert_eq!(min.kind, CharacterProposalKind::New);
    assert_eq!(min.status, CharacterProposalStatus::Pending);
    assert!(min.proposer_agent_id.is_none());
    assert!(min.fields.cwd.is_none());
    assert!(min.field_results.is_none());
    assert!(min.resolved_at.is_none());
}

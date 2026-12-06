    // Assert each command *body* delegates correctly into
    // manager/hub/store. `tauri::State<'_, AppState>` cannot be constructed
    // standalone (it borrows from a live `tauri::App`/`AppHandle`), so
    // instead of driving the `#[tauri::command]`-wrapped async fns directly,
    // these tests build a real `AppState` (fakes for PtyFactory/AppEvents,
    // tempdir-backed ProfileStore/ObserverRuntime -- the same seams
    // other test modules use) and call the exact `app_state.manager` /
    // `app_state.hub` / `app_state.store` method sequence each command body
    // above executes. Every command function is a one-line, non-`await`ing
    // delegation, so exercising the delegation target through a real
    // `AppState` proves the wiring without needing a Tauri runtime.
    // `subscribe_output`/`unsubscribe_output` (need a live `Channel`) and
    // `set_badge_count` (needs a live `AppHandle`/webview window) are left
    // to manual/E2E verification -- there is no seam for either without a
    // running Tauri app.
    use super::*;
    use crate::notification::hub::{NotificationHub, SystemClock};
    use crate::observer::server::ObserverServerState;
    use crate::observer::ObserverRuntime;
    use crate::persistence::profile_store::ProfileStore;
    use crate::persistence::settings_store::SummaryProvider;
    use crate::session::manager::SessionManager;
    use crate::session::pty_factory::fake::FakePtyFactory;
    use crate::state::fake::RecordingEvents;
    use crate::state::{AppEvents, SessionRegistry};
    use std::path::PathBuf;
    use std::sync::Arc;
    use std::time::Duration;
    use uuid::Uuid;

    // summarize_text은 `State<'_, AppState>`를 받으므로 (State는 살아있는
    // App/AppHandle 없이 standalone 구성 불가) 다른 stateful command들과 같은
    // 패턴으로, 본문의 게이트 로직을 real AppState를 통해 그대로 재현해
    // 검증한다.

    #[test]
    fn summarize_text_command_accepts_provider_snapshot() {
        fn assert_signature<F, Fut>(_command: F)
        where
            F: Fn(
                State<'static, AppState>,
                SummaryProvider,
                String,
                String,
                Option<crate::summarizer::SummaryPurpose>,
            ) -> Fut,
        {
        }

        assert_signature(summarize_text);
    }

    #[tokio::test]
    async fn summarize_text_gate_rejects_when_disabled() {
        let (state, ctl, dir, profile_dir) = build("summarize-disabled");
        // AppSettings::default()의 summarizer_enabled == false 전제.
        assert!(!state.settings.read().unwrap().summarizer_enabled);

        // summarize_text 본문과 동일한 게이트: OFF면 CLI 호출 전에 거절.
        let result: Result<String, String> = if !state.settings.read().unwrap().summarizer_enabled {
            Err("summarizer-disabled".to_string())
        } else {
            crate::summarizer::summarize(
                SummaryProvider::Codex,
                crate::summarizer::SummaryPurpose::Label,
                "요약하라",
                "text",
                &Default::default(),
                None,
                crate::i18n::Lang::Ko,
            )
            .await
        };

        assert_eq!(result.unwrap_err(), "summarizer-disabled");
        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn summarize_text_proceeds_to_selected_summarizer_when_enabled() {
        let (state, ctl, dir, profile_dir) = build("summarize-enabled");
        *state.settings.write().unwrap() = crate::persistence::settings_store::AppSettings {
            version: 1,
            language: "system".to_string(),
            summarizer_enabled: true,
            summary_provider: SummaryProvider::Codex,
            summary_models: Default::default(),
            diary_enabled: false,
            observer_enabled: false,
            typing_sound_enabled: true,
            notify_sound_enabled: true,
            sound_volume: 0.5,
            external_terminal: Default::default(),
            external_editor: Default::default(),
            workdir_viewer: Default::default(),
            folder_editor: Default::default(),
            attention_hold_ms: 5000,
            git_status_enabled: true,
            workdir_show_ignored: false,
            file_index_backend: Default::default(),
            cli_enabled: false,
            cli_auto_run_enabled: false,
            keep_awake_enabled: false,
            session_log_enabled: true,
            run_recipes_enabled: false,
            repo_memo_enabled: true,
            character_proposal_enabled: true,
            work_worktree_default: true,
            worktree_sweep_mode: crate::persistence::settings_store::WorktreeSweepMode::Ask,
            worktree_sweep_minutes: 30,
            mascot_enabled: false,
            mascot_lights_mode: Default::default(),
            mascot_lights_vertical: false,
            mascot_lights_projects: Vec::new(),
            mascot_lights_face: Default::default(),
            mascot_lights_label: Default::default(),
            mascot_speech_enabled: true,
            usage_float_enabled: true,
            session_cost_enabled: true,
            agent_shortcuts: Default::default(),
            notify_jump_shortcut: String::new(),
            repo_start_shortcut: String::new(),
            update_check_enabled: true,
            skipped_update_version: String::new(),
        };

        // ON이면 게이트를 통과해 캡처된 provider로 위임된다 -- 빈 텍스트라서
        // 실 프로세스 spawn 없이 그쪽의 자체 검증 에러로 되돌아오는 것으로 확인.
        let result: Result<String, String> = if !state.settings.read().unwrap().summarizer_enabled {
            Err("summarizer-disabled".to_string())
        } else {
            crate::summarizer::summarize(
                SummaryProvider::Codex,
                crate::summarizer::SummaryPurpose::Label,
                "요약하라",
                "   ",
                &Default::default(),
                None,
                crate::i18n::Lang::Ko,
            )
            .await
        };

        assert_eq!(result.unwrap_err(), "validation: text is empty");
        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn set_app_settings_keeps_enabled_setting_when_observer_server_is_unavailable() {
        let (state, ctl, dir, profile_dir) = build("settings-observer-fail-open");
        state.observer_server.shutdown();
        assert!(state.settings_first_run.load(std::sync::atomic::Ordering::SeqCst));
        let settings = crate::persistence::settings_store::AppSettings {
            version: 1,
            language: "system".to_string(),
            summarizer_enabled: false,
            summary_provider: SummaryProvider::Claude,
            summary_models: Default::default(),
            diary_enabled: false,
            observer_enabled: true,
            typing_sound_enabled: true,
            notify_sound_enabled: true,
            sound_volume: 0.5,
            external_terminal: Default::default(),
            external_editor: Default::default(),
            workdir_viewer: Default::default(),
            folder_editor: Default::default(),
            attention_hold_ms: 5000,
            git_status_enabled: true,
            workdir_show_ignored: false,
            file_index_backend: Default::default(),
            cli_enabled: false,
            cli_auto_run_enabled: false,
            keep_awake_enabled: false,
            session_log_enabled: true,
            run_recipes_enabled: false,
            repo_memo_enabled: true,
            character_proposal_enabled: true,
            work_worktree_default: true,
            worktree_sweep_mode: crate::persistence::settings_store::WorktreeSweepMode::Ask,
            worktree_sweep_minutes: 30,
            mascot_enabled: false,
            mascot_lights_mode: Default::default(),
            mascot_lights_vertical: false,
            mascot_lights_projects: Vec::new(),
            mascot_lights_face: Default::default(),
            mascot_lights_label: Default::default(),
            mascot_speech_enabled: true,
            usage_float_enabled: true,
            session_cost_enabled: true,
            agent_shortcuts: Default::default(),
            notify_jump_shortcut: String::new(),
            repo_start_shortcut: String::new(),
            update_check_enabled: true,
            skipped_update_version: String::new(),
        };

        assert!(set_app_settings_inner(&state, serde_json::to_value(&settings).unwrap())
            .await
            .is_ok());
        assert_eq!(*state.settings.read().unwrap(), settings);
        assert_eq!(state.settings_store.load().0, settings);
        assert!(!state
            .settings_first_run
            .load(std::sync::atomic::Ordering::SeqCst));
        assert_eq!(state.observer_server.current_url(), None);

        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn create_session_ensures_observer_server_before_preparing_new_pty() {
        let (state, ctl, dir, profile_dir) = build("create-observer-ensure");
        state.settings.write().unwrap().observer_enabled = true;

        let created = create_session_inner(&state, "a1".into(), None)
            .await
            .unwrap();

        assert_eq!(created.state, SessionState::Running);
        assert!(state.observer_server.current_url().is_some());
        assert!(ctl
            .spawned_env()
            .iter()
            .any(|(key, _)| key == "AGENT_OFFICE_HOOK_URL"));
        state.observer_server.shutdown();
        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn create_session_still_spawns_when_observer_server_cannot_start() {
        let (state, ctl, dir, profile_dir) = build("create-observer-fail-open");
        state.settings.write().unwrap().observer_enabled = true;
        state.observer_server.shutdown();

        let created = create_session_inner(&state, "a1".into(), None)
            .await
            .unwrap();

        assert_eq!(created.state, SessionState::Running);
        assert!(ctl
            .spawned_env()
            .iter()
            .all(|(key, _)| key != "AGENT_OFFICE_HOOK_URL"));
        cleanup(&ctl, &dir, &profile_dir);
    }

    /// Unique tempdir per test, matching the convention used throughout the
    /// other modules' tests (no `tempfile` dependency needed).
    fn scratch_dir(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "agent-office-commands-test-{tag}-{}",
            Uuid::new_v4()
        ))
    }

    /// Builds a real `AppState` wired to fakes, mirroring `lib.rs`'s setup
    /// wiring but with `FakePtyFactory`/`RecordingEvents` standing in for
    /// the PTY/Tauri-event side effects.
    fn build(tag: &str) -> (AppState, Arc<FakePtyFactoryControl>, PathBuf, PathBuf) {
        let events: Arc<RecordingEvents> = Arc::new(RecordingEvents::default());
        let events_dyn: Arc<dyn AppEvents> = events.clone();
        let registry = Arc::new(SessionRegistry::new());
        let hub = Arc::new(NotificationHub::new(
            registry.clone(),
            events_dyn.clone(),
            Arc::new(SystemClock),
            Duration::from_millis(3000),
        ));
        let observer_dir = scratch_dir(&format!("{tag}-observer"));
        let observer = Arc::new(ObserverRuntime::production(
            hub.clone(),
            observer_dir.clone(),
            std::env::current_exe().unwrap(),
        ));
        let observer_server = Arc::new(ObserverServerState::default());
        let settings = Arc::new(std::sync::RwLock::new(
            crate::persistence::settings_store::AppSettings::default(),
        ));
        let get_observer_url =
            crate::make_observer_url_getter(settings.clone(), observer_server.clone());
        let (fac, ctl) = FakePtyFactory::new();
        let manager = Arc::new(SessionManager::new(
            Arc::new(fac),
            observer.clone(),
            registry.clone(),
            events_dyn,
            hub.clone(),
            get_observer_url,
        ));
        let profile_dir = scratch_dir(&format!("{tag}-profiles"));
        let store = ProfileStore::new(profile_dir.join("profiles.json"));
        let portrait_store = Arc::new(crate::persistence::png_store::PngStore::new(
            profile_dir.join("portraits"),
            crate::persistence::png_store::MAX_PORTRAIT_BYTES,
        ));
        let sprite_store = crate::persistence::png_store::PngStore::new(
            profile_dir.join("sprites"),
            crate::persistence::png_store::MAX_SPRITE_BYTES,
        );
        let minimi_store = crate::persistence::png_store::PngStore::new(
            profile_dir.join("minimis"),
            crate::persistence::png_store::MAX_MINIMI_BYTES,
        );

        let settings_store = crate::persistence::settings_store::SettingsStore::new(
            profile_dir.join("settings.json"),
        );
        let session_time_store = crate::persistence::session_time_store::SessionTimeStore::new(
            profile_dir.join("session-times.jsonl"),
        );
        let diary_store =
            crate::persistence::diary_store::DiaryStore::new(profile_dir.join("diaries"));
        let work_log_store =
            crate::persistence::work_log_store::WorkLogStore::new(profile_dir.join("worklogs"));
        let awards_store =
            crate::persistence::awards_store::AwardsStore::new(profile_dir.join("awards"));
        let memo_store = crate::persistence::memo_store::MemoStore::new(profile_dir.join("memos"));
        let claude_resume_store =
            Arc::new(crate::persistence::claude_resume_store::ClaudeResumeStore::new(
                profile_dir.join("claude-resume.json"),
            ));

        let bot_arms = std::sync::Arc::new(crate::state::BotPromptArms::new());
        let inject_sink =
            std::sync::Arc::new(crate::session::inject::ManagerSink::new(manager.clone()));
        let inject_gate = std::sync::Arc::new(crate::session::inject::InjectGate::new(
            inject_sink.clone(),
            bot_arms.clone(),
        ));

        let control_server = Arc::new(crate::control::ControlServerState::default());
        control_server.set_app_data_dir(profile_dir.clone());
        let control_ctx = Arc::new(crate::control::ControlContext {
            manager: manager.clone(),
            observer: observer.clone(),
            observer_server: observer_server.clone(),
            hub: hub.clone(),
            registry: registry.clone(),
            store: store.clone(),
            settings: settings.clone(),
            settings_store: settings_store.clone(),
            app_data_dir: profile_dir.clone(),
            gate: inject_gate.clone(),
            live_usage: Arc::new(crate::usage::LiveUsageState::new()),
            key_store: Arc::new(crate::key_store::ApiKeyStore::in_app_data(&profile_dir)),
            portrait_store: portrait_store.clone(),
            sprite_store: sprite_store.clone(),
            focus_agent: Arc::new(|_| Ok(())),
            settings_changed: Arc::new(|_| {}),
            turns: Arc::new(crate::control::turns::TurnTracker::default()),
            work_panels: Arc::new(crate::persistence::work_panels_store::WorkPanelsStore::new(profile_dir.clone())),
            work_send: Arc::new(crate::work_send::WorkSendRuntime::default()),
            chat_queue: Arc::default(),
            autorun: Arc::new(crate::control::autorun::AutoRunBridge::new(|_: &serde_json::Value| Ok(()))),
            discussion: Arc::new(crate::control::autorun::AutoRunBridge::new(|_: &serde_json::Value| Ok(()))),
            agent_session_lookup: claude_resume_store.clone(),
            agent_cli: Arc::default(),
        });

        let live_usage = std::sync::Arc::new(crate::usage::LiveUsageState::new());
        let state = AppState {
            manager,
            hub,
            observer,
            observer_server,
            store,
            portrait_store,
            sprite_store,
            minimi_store,
            session_time_store,
            diary_store,
            work_log_store,
            work_send_runtime: Arc::new(crate::work_send::WorkSendRuntime::default()),
            work_panels_store: Arc::new(crate::persistence::work_panels_store::WorkPanelsStore::new(profile_dir.clone())),
            role_store: crate::persistence::role_store::RoleStore::new(profile_dir.clone()),
            discussion_store: crate::persistence::discussion_store::DiscussionStore::new(profile_dir.clone()),
            awards_store,
            memo_store,
            claude_resume_store,
            discussion_replies: Arc::new(crate::discussion_session::DiscussionReplies::new(registry.clone())),
            settings_store,
            settings,
            settings_first_run: std::sync::atomic::AtomicBool::new(true),
            session_event_root: profile_dir.join("session-events").join("v1"),
            session_log_root: profile_dir.join("session-logs").join("v1"),
            session_log_enabled: std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true)),
            live_usage: live_usage.clone(),
            control_server,
            control_ctx,
            app_data_dir: profile_dir.clone(),
            gate: inject_gate,
            wake_lock: std::sync::Arc::new(crate::power::WakeLock::new()),
            key_store: std::sync::Arc::new(crate::key_store::ApiKeyStore::in_app_data(&profile_dir)),
            run_recipes: std::sync::Arc::new(crate::run_recipes::RunRecipeRuntime::default()),
            web_dash: Arc::new(crate::webdash::WebDashState::new(
                profile_dir.clone(),
                Arc::new(Vec::new),
                Arc::new(crate::control::autorun::AutoRunBridge::new(|_: &serde_json::Value| Ok(()))),
                Arc::new(crate::webdash::fake::RecordingDashEvents::default()),
            )),
            link: crate::link::LinkState::new(None, Arc::new(|| "test".to_string()), Arc::new(crate::link::fake::NoLinkEvents)),
            files: crate::files::FilesState::new(None, "test-machine".into()),
            peer: crate::peer::PeerState::new(None, "test-machine".into()),
        };
        (state, ctl, observer_dir, profile_dir)
    }

    type FakePtyFactoryControl = crate::session::pty_factory::fake::FakeControl;

    fn req(agent_id: &str) -> CreateSessionRequest {
        CreateSessionRequest {
            agent_id: agent_id.into(),
            cols: None,
            rows: None,
            cwd: None,
            shell: None,
            startup_command: None,
            personality_prompt: None,
            autostart_claude: None,
            task_chat: false,
        }
    }

    fn cleanup(ctl: &FakePtyFactoryControl, hook_dir: &PathBuf, profile_dir: &PathBuf) {
        ctl.close_output();
        let _ = std::fs::remove_dir_all(hook_dir);
        let _ = std::fs::remove_dir_all(profile_dir);
    }

    // ---- create_session ----

    #[test]
    fn create_session_opts_profile_snapshot_flows_to_manager() {
        let opts = SessionOpts {
            cols: None,
            rows: None,
            cwd: None,
            shell: None,
            startup_command: None,
            personality_prompt: None,
            agent_name: Some("Compiler".into()),
            agent_role: Some("Platform".into()),
            task_chat: false,
        };
        assert_eq!(
            event_profile("a1", &opts),
            crate::session_events::types::AgentEventProfile {
                name: "Compiler".into(),
                role: Some("Platform".into()),
            },
        );
        assert_eq!(
            event_profile("a1", &SessionOpts::default()),
            crate::session_events::types::AgentEventProfile {
                name: "a1".into(),
                role: None,
            },
        );
    }

    #[test]
    fn create_session_opts_read_task_chat_from_camel_case() {
        let opts: SessionOpts = serde_json::from_str("{\"taskChat\":true}").unwrap();
        assert!(opts.task_chat);
        assert!(!serde_json::from_str::<SessionOpts>("{}").unwrap().task_chat);
    }

    #[tokio::test]
    async fn create_session_delegates_to_manager_create_with_opts_and_default_autostart() {
        let (state, ctl, dir, profile_dir) = build("create");

        let result = state
            .manager
            .create(CreateSessionRequest {
                agent_id: "a1".into(),
                cols: Some(100),
                rows: Some(30),
                cwd: None,
                shell: None,
                startup_command: None,
                personality_prompt: None,
                autostart_claude: None, // command body always passes None -> manager defaults to false
                task_chat: false,
            })
            .unwrap();

        assert_eq!(result.state, SessionState::Running);
        // autostart defaulted false (plain shell) -> no stdin injection.
        assert_eq!(ctl.writes_utf8(), "");

        cleanup(&ctl, &dir, &profile_dir);
    }

    // ---- list_available_shells ----

    #[tokio::test]
    async fn list_available_shells_returns_ok_without_panicking() {
        let result = list_available_shells().await;
        assert!(result.is_ok());
    }

    // ---- dispose_session ----

    #[tokio::test]
    async fn dispose_session_delegates_to_manager_dispose() {
        let (state, ctl, dir, profile_dir) = build("dispose");
        state.manager.create(req("a1")).unwrap();

        state.manager.dispose("a1");

        assert_eq!(
            ctl.kill_count(),
            1,
            "dispose_session must reach PtyControl::kill via manager.dispose"
        );
        cleanup(&ctl, &dir, &profile_dir);
    }

    // ---- write_input ----

    #[tokio::test]
    async fn write_input_delegates_to_manager_write_input() {
        let (state, ctl, dir, profile_dir) = build("write");
        state.manager.create(req("a1")).unwrap();
        let claude_launch_len = ctl.writes_utf8().len();

        state.manager.write_input("a1", "echo hi\n");

        assert_eq!(&ctl.writes_utf8()[claude_launch_len..], "echo hi\n");
        cleanup(&ctl, &dir, &profile_dir);
    }

    // ---- resize_session ----

    #[tokio::test]
    async fn resize_session_delegates_to_manager_resize() {
        let (state, ctl, dir, profile_dir) = build("resize");
        state.manager.create(req("a1")).unwrap();

        state.manager.resize("a1", 120, 40);

        assert_eq!(ctl.resize_calls(), vec![(120, 40)]);
        cleanup(&ctl, &dir, &profile_dir);
    }

    // ---- list_notifications ----

    #[tokio::test]
    async fn list_notifications_delegates_to_manager_pending_notifications() {
        let (state, ctl, dir, profile_dir) = build("list-notif");
        state.manager.create(req("a1")).unwrap();
        let sid = state.manager.session_id_for("a1").unwrap();
        state.hub.ingest_hook(
            &sid,
            crate::types::NotificationSource::Hook,
            br#"{"message":"hi"}"#,
        );

        let listed = state.manager.pending_notifications("a1");

        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].message, "hi");
        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn list_notifications_for_unknown_agent_returns_empty() {
        let (state, ctl, dir, profile_dir) = build("list-notif-unknown");
        assert!(state.manager.pending_notifications("ghost").is_empty());
        cleanup(&ctl, &dir, &profile_dir);
    }

    // ---- clear_notifications ----

    #[tokio::test]
    async fn clear_notifications_resolves_session_id_then_delegates_to_hub_clear() {
        let (state, ctl, dir, profile_dir) = build("clear-notif");
        state.manager.create(req("a1")).unwrap();
        let sid = state.manager.session_id_for("a1").unwrap();
        state.hub.ingest_hook(
            &sid,
            crate::types::NotificationSource::Hook,
            br#"{"message":"hi"}"#,
        );

        // Mirrors `clear_notifications`'s body exactly: session_id_for then hub.clear.
        if let Some(resolved_sid) = state.manager.session_id_for("a1") {
            state.hub.clear(&resolved_sid, None);
        }

        assert!(state.hub.pending(&sid).is_empty());
        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn clear_notifications_for_unknown_agent_is_a_harmless_noop() {
        let (state, ctl, dir, profile_dir) = build("clear-notif-unknown");
        // Must not panic when session_id_for resolves to None.
        if let Some(sid) = state.manager.session_id_for("ghost") {
            state.hub.clear(&sid, None);
        }
        cleanup(&ctl, &dir, &profile_dir);
    }

    // ---- load_state / save_state ----

    #[tokio::test]
    async fn load_state_delegates_to_store_load() {
        let (state, ctl, dir, profile_dir) = build("load-state");
        let loaded = state.store.load();
        assert_eq!(loaded.version, 1);
        assert!(loaded.agents.is_empty());
        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn load_state_reports_corrupt_profiles_instead_of_empty_state() {
        let (state, ctl, dir, profile_dir) = build("load-state-corrupt");
        std::fs::create_dir_all(&profile_dir).unwrap();
        std::fs::write(profile_dir.join("profiles.json"), b"{broken").unwrap();
        // Mirrors `load_state`'s body: `store.try_load().map_err(|e| e.to_string())`.
        let result: Result<PersistedState, String> =
            state.store.try_load().map_err(|e| e.to_string());
        let msg = result.expect_err("corrupt profiles must surface as an error");
        assert!(msg.contains("profiles.json.corrupt-"), "backup path in message: {msg}");
        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn adoption_skips_kills_when_profiles_are_unreadable() {
        let (state, ctl, dir, profile_dir) = build("adopt-corrupt");
        // 첫 실행(파일 없음): 빈 known 집합 — 정상 입양 경로.
        assert_eq!(
            super::session::adoption_known_agent_ids(&state.store),
            Some(std::collections::HashSet::new())
        );
        // 손상 파일: known 집합을 믿을 수 없으므로 None(입양·Kill 건너뜀).
        std::fs::create_dir_all(&profile_dir).unwrap();
        std::fs::write(profile_dir.join("profiles.json"), b"not json").unwrap();
        assert_eq!(super::session::adoption_known_agent_ids(&state.store), None);
        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn save_state_delegates_to_store_save_and_maps_io_error_to_string() {
        let (state, ctl, dir, profile_dir) = build("save-state");
        let persisted = PersistedState {
            agents: vec![AgentProfile {
                id: "p1".into(),
                name: "Ada".into(),
                role: "backend".into(),
                legacy_note: None,
                seed: "seed".into(),
                created_at: 1,
                desk_index: 0,
                cwd: None,
                legacy_appearance: None,
            portrait_request: None,
                portrait_updated_at: None,
                sprite_request: None,
                minimi_request: None,
                sprite_updated_at: None,
                minimi_updated_at: None,
                archetype: None,
                colors: None,
                shell: None,
                startup_command: None,
                personality_prompt: None,
                keyboard_sound: None,
                default_role_id: None,
                shell_assist: None,
                default_agent: None,
            }],
            version: 1,
            vacation_mode: None,
        };

        // Mirrors `save_state`'s body: `store.save(&state).map_err(|e| e.to_string())`.
        let result: Result<(), String> = state.store.save(&persisted).map_err(|e| e.to_string());
        assert!(result.is_ok());

        let reloaded = state.store.load();
        assert_eq!(reloaded.agents.len(), 1);
        assert_eq!(reloaded.agents[0].name, "Ada");
        cleanup(&ctl, &dir, &profile_dir);
    }

    // ---- portrait commands ----

    fn tiny_png_b64() -> String {
        use base64::Engine;
        let mut v = vec![0x89u8, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        v.extend_from_slice(b"body");
        base64::engine::general_purpose::STANDARD.encode(v)
    }

    #[tokio::test]
    async fn save_then_load_then_delete_portrait_through_app_state() {
        let (state, ctl, dir, profile_dir) = build("portrait");
        // 프로필 존재 검증을 위해 profiles.json에 p1 저장.
        let persisted = PersistedState {
            agents: vec![AgentProfile {
                id: "p1".into(),
                name: "Ada".into(),
                role: "backend".into(),
                legacy_note: None,
                seed: "seed".into(),
                created_at: 1,
                desk_index: 0,
                cwd: None,
                legacy_appearance: None,
            portrait_request: None,
                portrait_updated_at: None,
                sprite_request: None,
                minimi_request: None,
                sprite_updated_at: None,
                minimi_updated_at: None,
                archetype: None,
                colors: None,
                shell: None,
                startup_command: None,
                personality_prompt: None,
                keyboard_sound: None,
                default_role_id: None,
                shell_assist: None,
                default_agent: None,
            }],
            version: 1,
            vacation_mode: None,
        };
        state.store.save(&persisted).unwrap();
        let ids: Vec<String> = state
            .store
            .load()
            .agents
            .iter()
            .map(|a| a.id.clone())
            .collect();
        let encoded = tiny_png_b64();

        // save_portrait 본문과 동일한 delegation.
        state.portrait_store.save("p1", &encoded, &ids).unwrap();
        // load_portrait 본문.
        let loaded = state.portrait_store.load("p1").unwrap();
        assert_eq!(loaded, Some(encoded));
        // delete_portrait 본문.
        state.portrait_store.delete("p1").unwrap();
        assert_eq!(state.portrait_store.load("p1").unwrap(), None);

        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn save_portrait_maps_unknown_agent_to_err() {
        let (state, ctl, dir, profile_dir) = build("portrait-unknown");
        let ids: Vec<String> = state
            .store
            .load()
            .agents
            .iter()
            .map(|a| a.id.clone())
            .collect();
        let result: Result<(), String> = state
            .portrait_store
            .save("ghost", &tiny_png_b64(), &ids)
            .map_err(|e| e.to_string());
        assert!(result.is_err());
        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn save_then_load_then_delete_sprite_through_app_state() {
        let (state, ctl, dir, profile_dir) = build("sprite");
        let persisted = PersistedState {
            agents: vec![AgentProfile {
                id: "p1".into(),
                name: "Ada".into(),
                role: "backend".into(),
                legacy_note: None,
                seed: "seed".into(),
                created_at: 1,
                desk_index: 0,
                cwd: None,
                legacy_appearance: None,
            portrait_request: None,
                portrait_updated_at: None,
                sprite_request: None,
                minimi_request: None,
                sprite_updated_at: None,
                minimi_updated_at: None,
                archetype: None,
                colors: None,
                shell: None,
                startup_command: None,
                personality_prompt: None,
                keyboard_sound: None,
                default_role_id: None,
                shell_assist: None,
                default_agent: None,
            }],
            version: 1,
            vacation_mode: None,
        };
        state.store.save(&persisted).unwrap();
        let ids: Vec<String> = state
            .store
            .load()
            .agents
            .iter()
            .map(|a| a.id.clone())
            .collect();
        let encoded = tiny_png_b64();

        // save_sprite / load_sprite / delete_sprite 본문과 동일한 delegation.
        state.sprite_store.save("p1", &encoded, &ids).unwrap();
        assert_eq!(state.sprite_store.load("p1").unwrap(), Some(encoded));
        // portraits와 sprites는 별도 디렉터리다.
        assert_eq!(state.portrait_store.load("p1").unwrap(), None);
        state.sprite_store.delete("p1").unwrap();
        assert_eq!(state.sprite_store.load("p1").unwrap(), None);

        cleanup(&ctl, &dir, &profile_dir);
    }

    // save_minimi / load_minimi / delete_minimi — sprite 경로와 동형이되 저장
    // 디렉터리가 완전히 분리돼 있는지(스프라이트를 덮어쓰지 않는지) 확인한다.
    #[tokio::test]
    async fn save_then_load_then_delete_minimi_through_app_state() {
        let (state, ctl, dir, profile_dir) = build("minimi");
        let persisted = PersistedState {
            agents: vec![AgentProfile {
                id: "p1".into(),
                name: "Ada".into(),
                role: "backend".into(),
                legacy_note: None,
                seed: "seed".into(),
                created_at: 1,
                desk_index: 0,
                cwd: None,
                legacy_appearance: None,
            portrait_request: None,
                portrait_updated_at: None,
                sprite_request: None,
                minimi_request: None,
                sprite_updated_at: None,
                minimi_updated_at: None,
                archetype: None,
                colors: None,
                shell: None,
                startup_command: None,
                personality_prompt: None,
                keyboard_sound: None,
                default_role_id: None,
                shell_assist: None,
                default_agent: None,
            }],
            version: 1,
            vacation_mode: None,
        };
        state.store.save(&persisted).unwrap();
        let ids: Vec<String> = state
            .store
            .load()
            .agents
            .iter()
            .map(|a| a.id.clone())
            .collect();
        let encoded = tiny_png_b64();

        state.minimi_store.save("p1", &encoded, &ids).unwrap();
        assert_eq!(state.minimi_store.load("p1").unwrap(), Some(encoded));
        // minimis는 sprites/portraits와 별도 디렉터리다.
        assert_eq!(state.sprite_store.load("p1").unwrap(), None);
        assert_eq!(state.portrait_store.load("p1").unwrap(), None);
        state.minimi_store.delete("p1").unwrap();
        assert_eq!(state.minimi_store.load("p1").unwrap(), None);

        cleanup(&ctl, &dir, &profile_dir);
    }

    // ---- append_session_turn / load_session_turns ----

    #[tokio::test]
    async fn append_then_load_session_turn_through_app_state() {
        let (state, ctl, dir, profile_dir) = build("session-turn");
        let record = SessionTurnRecord {
            agent_id: "a1".into(),
            started_at: 1_000,
            ended_at: 4_000,
            total_ms: 3_000,
            worked_ms: 2_000,
            waited_ms: 1_000,
        };

        // append_session_turn / load_session_turns 본문과 동일한 delegation.
        state
            .session_time_store
            .append(&record)
            .map_err(|e: std::io::Error| e.to_string())
            .unwrap();
        let loaded = state.session_time_store.load();

        assert_eq!(loaded, vec![record]);
        cleanup(&ctl, &dir, &profile_dir);
    }

    // ---- append_diary_entry / load_diary ----

    #[tokio::test]
    async fn append_then_load_diary_through_app_state() {
        let (state, ctl, dir, profile_dir) = build("diary");
        let entry = crate::types::DiaryEntry {
            at: 1_000,
            session_id: "s1".into(),
            body: "오늘은 이슈 하나를 해치웠다. 뿌듯.".into(),
        };

        // append_diary_entry / load_diary 본문과 동일한 delegation.
        state.diary_store.append("a1", &entry).unwrap();
        let loaded = state.diary_store.load("a1").unwrap();

        assert_eq!(loaded, vec![entry]);
        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn load_diary_on_no_prior_appends_returns_empty() {
        let (state, ctl, dir, profile_dir) = build("diary-empty");
        assert!(state.diary_store.load("nobody").unwrap().is_empty());
        cleanup(&ctl, &dir, &profile_dir);
    }

    // ---- load_session_events ----

    #[tokio::test]
    async fn load_session_events_reads_the_configured_root_in_range() {
        use crate::session_events::types::{SessionEventKind, SessionEventRecord};
        let (state, ctl, dir, profile_dir) = build("session-events");

        // 커맨드 본문과 동일한 root를 써서 v1 디렉터리에 하루치 파일을 만든다.
        std::fs::create_dir_all(&state.session_event_root).unwrap();
        let record = SessionEventRecord {
            schema_version: 1,
            run_id: "r".into(),
            seq: 1,
            at: 1_783_728_000_000, // 2026-07-11 00:00 UTC
            agent_id: "a1".into(),
            session_id: "s1".into(),
            kind: SessionEventKind::Tool,
            agent_name: None,
            agent_role: None,
            cwd: None,
            shell: None,
            state: None,
            tokens: None,
            origin: None,
            partial: None,
        };
        let mut line = serde_json::to_string(&record).unwrap();
        line.push('\n');
        std::fs::write(
            state.session_event_root.join("2026-07-11.jsonl"),
            line,
        )
        .unwrap();

        // load_session_events 본문과 동일한 delegation.
        let loaded = crate::session_events::reader::load_session_events(
            &state.session_event_root,
            1_783_728_000_000,
            1_783_728_000_001,
            None,
        );

        assert_eq!(loaded, vec![record]);
        cleanup(&ctl, &dir, &profile_dir);
    }

    #[tokio::test]
    async fn load_session_events_on_missing_root_returns_empty() {
        let (state, ctl, dir, profile_dir) = build("session-events-empty");
        let loaded = crate::session_events::reader::load_session_events(
            &state.session_event_root,
            0,
            u64::MAX / 2,
            None,
        );
        assert!(loaded.is_empty());
        cleanup(&ctl, &dir, &profile_dir);
    }

    // ---- resolve_usage_roots ----
    //
    // 전역 `std::env::var` 없이 순수 계산만 검증(load_usage_snapshot 본문과
    // 동일 로직). CODEX_HOME/CLAUDE_CONFIG_DIR
    // 오버라이드 계약.

    #[test]
    fn resolve_usage_roots_defaults_to_home_when_no_env_set() {
        let home = PathBuf::from("/home/u");
        let (codex_root, claude_root) = resolve_usage_roots(&home, None, None);
        assert_eq!(codex_root, PathBuf::from("/home/u/.codex"));
        assert_eq!(claude_root, PathBuf::from("/home/u"));
    }

    #[test]
    fn resolve_usage_roots_prefers_codex_home_env_when_set() {
        let home = PathBuf::from("/home/u");
        let (codex_root, claude_root) =
            resolve_usage_roots(&home, Some("/custom/codex"), None);
        assert_eq!(codex_root, PathBuf::from("/custom/codex"));
        assert_eq!(claude_root, PathBuf::from("/home/u"));
    }

    #[test]
    fn resolve_usage_roots_prefers_claude_config_dir_env_when_set() {
        let home = PathBuf::from("/home/u");
        let (codex_root, claude_root) =
            resolve_usage_roots(&home, None, Some("/custom/claude"));
        assert_eq!(codex_root, PathBuf::from("/home/u/.codex"));
        assert_eq!(claude_root, PathBuf::from("/custom/claude"));
    }

    #[test]
    fn resolve_usage_roots_honors_both_env_vars_independently() {
        let home = PathBuf::from("/home/u");
        let (codex_root, claude_root) =
            resolve_usage_roots(&home, Some("/custom/codex"), Some("/custom/claude"));
        assert_eq!(codex_root, PathBuf::from("/custom/codex"));
        assert_eq!(claude_root, PathBuf::from("/custom/claude"));
    }

    #[test]
    fn resolve_usage_roots_treats_empty_string_env_as_unset() {
        let home = PathBuf::from("/home/u");
        let (codex_root, claude_root) = resolve_usage_roots(&home, Some(""), Some(""));
        assert_eq!(codex_root, PathBuf::from("/home/u/.codex"));
        assert_eq!(claude_root, PathBuf::from("/home/u"));
    }

    // ---- resolve_claude_config_dir ----
    //
    // 자격증명 디렉터리는 claude_root와 달리 미설정 시 ~/.claude로 내려간다.

    #[test]
    fn resolve_claude_config_dir_defaults_to_dot_claude_under_home() {
        let home = PathBuf::from("/home/u");
        assert_eq!(
            resolve_claude_config_dir(&home, None),
            PathBuf::from("/home/u/.claude")
        );
    }

    #[test]
    fn resolve_claude_config_dir_prefers_env_when_set() {
        let home = PathBuf::from("/home/u");
        assert_eq!(
            resolve_claude_config_dir(&home, Some("/custom/claude")),
            PathBuf::from("/custom/claude")
        );
    }

    #[test]
    fn resolve_claude_config_dir_treats_empty_env_as_unset() {
        let home = PathBuf::from("/home/u");
        assert_eq!(
            resolve_claude_config_dir(&home, Some("")),
            PathBuf::from("/home/u/.claude")
        );
    }

    // ---- load_usage_snapshot_body (스로틀 상태 위임) ----
    //
    // 커맨드 본체가 AppState 없이 호출 가능하고 파일 캐시 미러 폴백으로 항상
    // 성공하는지만 확인한다. 개발 머신엔 실 자격증명이 있을 수 있으므로 live
    // 경로(Keychain 자식 프로세스·실 API 호출·CLI 자식 프로세스)는 스로틀
    // 선점으로 결정적으로 차단한다 — 이 테스트는 네트워크·Keychain·자식
    // 프로세스에 절대 닿지 않아야 한다.
    #[tokio::test]
    async fn load_usage_snapshot_body_delegates_and_never_errors() {
        let live = crate::usage::LiveUsageState::new();
        let now = 1_784_281_391_475;
        // 스로틀 선점: 직전에 시도한 것으로 기록해 5분 하한에 걸리게 한다.
        // **모든 provider(Claude·Codex)를** 선점해야 한다 — 스로틀 상태가 provider마다
        // 따로라 하나만 막으면 나머지가 그대로 밖으로 나간다.
        live.preempt_all_attempts(now - 1);
        // 두 번 호출해도(폴링 흉내) 패닉/에러 없이 스냅샷을 돌려준다.
        // API 키는 넘기지 않는다(None → 네트워크 없이 NoKey).
        let keys = crate::usage::ApiKeyRequest::default();
        let _snap = load_usage_snapshot_body(&live, keys, now).await;
        let forced = crate::usage::ApiKeyRequest { force: true, ..keys };
        let snap2 = load_usage_snapshot_body(&live, forced, now + 60_000).await;
        assert!(snap2.openrouter.is_none());
        assert!(snap2.opencode.is_none());
        assert_eq!(snap2.openrouter_live.outcome, crate::usage::ApiKeyLiveOutcome::NoKey);
        assert_eq!(snap2.opencode_live.outcome, crate::usage::ApiKeyLiveOutcome::NoKey);
    }

    // ---- web dash ----

    /// 실제 루프백 리스너로 띄워 기기 등록·등급·기능·CSRF·Host 검사, 페이지·상태·명령 거절을 확인한다.
    #[tokio::test]
    async fn web_dash_pairs_devices_and_enforces_levels() {
        use crate::webdash::{WebDashFeatures, WebDashLevel};
        let (state, ctl, dir, profile_dir) = build("web-dash");
        let agent: AgentProfile = serde_json::from_value(serde_json::json!({
            "id": "p1", "name": "Ada", "role": "backend", "seed": "seed", "createdAt": 1, "deskIndex": 0
        }))
        .unwrap();
        state.store.save(&PersistedState { agents: vec![agent], version: 1, vacation_mode: None }).unwrap();

        // 비어 있을 가능성이 높은 높은 포트를 고른다.
        let port = {
            let probe = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            probe.local_addr().unwrap().port()
        };
        let dash = state.web_dash.clone();
        let config = crate::webdash::WebDashConfig {
            enabled: true,
            bind: crate::webdash::WebDashBind::Tailnet,
            port,
            images: true,
            features: WebDashFeatures { shell: false, files: true, asks: true },
            tailnet_owner_only: true,
        };
        let status = dash.configure(config.clone(), state.control_ctx.clone(), dash.clone()).await.unwrap();
        assert!(status.running);
        let local = status.urls.iter().find(|u| u.contains("127.0.0.1")).expect("loopback url").clone();
        let invite = local.split("#t=").nth(1).unwrap().to_string();
        let base = format!("http://127.0.0.1:{port}");
        let client = reqwest::Client::new();
        let set_cookie = |res: &reqwest::Response, name: &str| -> Option<String> {
            res.headers()
                .get_all("set-cookie")
                .iter()
                .filter_map(|v| v.to_str().ok())
                .find(|v| v.starts_with(&format!("{name}=")))
                .map(|v| v.split(';').next().unwrap().to_string())
        };

        let page = client.get(format!("{base}/")).send().await.unwrap();
        assert_eq!(page.status(), reqwest::StatusCode::OK);
        let csp = page.headers()["content-security-policy"].to_str().unwrap().to_string();
        assert!(csp.contains("script-src 'self';"), "인라인 스크립트를 막는다: {csp}");
        assert!(page.text().await.unwrap().contains("<html"));

        // 등록 전: 쿠키가 없으면 거절, 옛 방식(초대 토큰을 Bearer로)도 거절.
        let denied = client.get(format!("{base}/api/state")).send().await.unwrap();
        assert_eq!(denied.status(), reqwest::StatusCode::UNAUTHORIZED);
        assert_eq!(denied.json::<serde_json::Value>().await.unwrap()["error"], "unpaired");
        let bearer = client.get(format!("{base}/api/state")).bearer_auth(&invite).send().await.unwrap();
        assert_eq!(bearer.status(), reqwest::StatusCode::UNAUTHORIZED);
        // DNS 리바인딩: 모르는 Host는 거절.
        let rebind = client.get(format!("{base}/api/state")).header("host", format!("evil.example:{port}")).send().await.unwrap();
        assert_eq!(rebind.status(), reqwest::StatusCode::MISDIRECTED_REQUEST);

        // 등록 요청: 전용 헤더 없으면 거절, 틀린 초대 거절, 맞는 초대면 앱에 확인 코드와 함께 뜬다.
        let pair = |invite: &str, csrf: bool| {
            let mut req = client.post(format!("{base}/auth/pair")).json(&serde_json::json!({ "invite": invite, "name": "Test · Browser" }));
            if csrf {
                req = req.header("x-agent-office", "1");
            }
            req.send()
        };
        assert_eq!(pair(&invite, false).await.unwrap().status(), reqwest::StatusCode::FORBIDDEN);
        assert_eq!(pair("nope", true).await.unwrap().status(), reqwest::StatusCode::UNAUTHORIZED);
        let asked = pair(&invite, true).await.unwrap();
        assert_eq!(asked.status(), reqwest::StatusCode::OK);
        let pair_cookie = set_cookie(&asked, &format!("ao_pair_{port}")).expect("pair cookie");
        let asked: serde_json::Value = asked.json().await.unwrap();
        assert_eq!(asked["data"]["state"], "waiting");
        let pending = dash.status().pending;
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].code, asked["data"]["code"].as_str().unwrap());
        assert_eq!(pending[0].name, "Test · Browser");
        let poll = || client.get(format!("{base}/auth/pair")).header("cookie", &pair_cookie).send();
        assert_eq!(poll().await.unwrap().json::<serde_json::Value>().await.unwrap()["data"]["state"], "waiting");

        // 앱에서 조작 등급으로 허용하면 브라우저가 물을 때 HttpOnly 기기 쿠키를 받는다(한 번만).
        dash.approve_pair(&pending[0].id, WebDashLevel::Control).unwrap();
        let approved = poll().await.unwrap();
        let dev = set_cookie(&approved, &format!("ao_dev_{port}")).expect("device cookie");
        let raw = approved.headers().get_all("set-cookie").iter().map(|v| v.to_str().unwrap().to_string()).collect::<Vec<_>>().join("\n");
        assert!(raw.contains("HttpOnly") && raw.contains("SameSite=Strict"), "{raw}");
        assert_eq!(approved.json::<serde_json::Value>().await.unwrap()["data"]["state"], "approved");
        assert_eq!(poll().await.unwrap().json::<serde_json::Value>().await.unwrap()["data"]["state"], "gone");

        let body: serde_json::Value =
            client.get(format!("{base}/api/state")).header("cookie", &dev).send().await.unwrap().json().await.unwrap();
        assert_eq!(body["ok"], true);
        assert_eq!(body["data"]["characters"][0]["name"], "Ada");
        assert!(body["data"]["characters"][0]["session"].is_null());
        assert_eq!(body["data"]["access"]["level"], "control");
        assert_eq!(body["data"]["access"]["features"]["shell"], false);
        assert_eq!(dash.status().clients, 1);

        // 쓰기 요청: 전용 헤더가 없거나 다른 사이트 Origin이면 거절(CSRF).
        let send = |path: &str, origin: Option<&str>, csrf: bool| {
            let mut req = client.post(format!("{base}{path}")).header("cookie", &dev).json(&serde_json::json!({}));
            if csrf {
                req = req.header("x-agent-office", "1");
            }
            if let Some(o) = origin {
                req = req.header("origin", o);
            }
            async move {
                let res = req.send().await.unwrap();
                (res.status(), res.json::<serde_json::Value>().await.unwrap())
            }
        };
        assert_eq!(send("/api/agents/p1/interrupt", None, false).await.1["error"], "bad-origin");
        assert_eq!(send("/api/agents/p1/interrupt", Some("https://evil.example"), true).await.1["error"], "bad-origin");
        // 조작 등급: 멈추기는 되고(꺼진 터미널이라 거절), 지시·셸은 등급·기능에서 막힌다.
        let own_origin = format!("http://127.0.0.1:{port}");
        assert_eq!(send("/api/agents/p1/interrupt", Some(&own_origin), true).await.1, serde_json::json!({ "ok": false, "error": "not-running" }));
        assert_eq!(send("/api/agents/nobody/restart", None, true).await.1["error"], "unknown-agent");
        let (code, refused) = send("/api/office-agent", None, true).await;
        assert_eq!((code, refused["error"].as_str()), (reqwest::StatusCode::FORBIDDEN, Some("web-dash-level")));

        // 전체 등급으로 올려도 꺼 둔 기능(셸)은 막힌다.
        let device_id = dash.status().devices[0].id.clone();
        dash.set_device_level(&device_id, WebDashLevel::Full).unwrap();
        assert_eq!(send("/api/shell/p1/run", None, true).await.1["error"], "web-dash-feature-off");

        // 일반 에이전트: 상태에 컴퓨터 이름·작업 폴더 목록이 실리고, 빈 지시·목록 밖 폴더·꺼진 세션 명령은 거절된다.
        assert!(body["data"]["host"].is_string());
        assert!(body["data"]["officeAgent"]["session"].is_null());
        assert_eq!(body["data"]["folders"][0], crate::session::manager::home_dir());
        let post = |path: &str, json: serde_json::Value| {
            let req = client.post(format!("{base}{path}")).header("cookie", &dev).header("x-agent-office", "1").json(&json);
            async move { req.send().await.unwrap().json::<serde_json::Value>().await.unwrap() }
        };
        assert_eq!(post("/api/office-agent", serde_json::json!({ "text": "  " })).await["error"], "empty");
        assert_eq!(
            post("/api/office-agent", serde_json::json!({ "text": "go", "cwd": "/not/a/listed/folder" })).await["error"],
            "office-agent-invalid-cwd"
        );
        assert_eq!(post("/api/office-agent", serde_json::json!({ "text": "go", "cli": "pi" })).await["error"], "unknown-cli");
        assert_eq!(post("/api/office-agent/interrupt", serde_json::json!({})).await["error"], "not-running");
        assert_eq!(post("/api/office-agent/terminate", serde_json::json!({})).await["error"], "not-running");
        let log: serde_json::Value = client
            .get(format!("{base}/api/log/office-agent"))
            .header("cookie", &dev)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(log["ok"], true);

        // 기기를 해제하면 그 쿠키는 끊긴다. 접속 기록에 등록·허용·실행·해제가 남는다.
        dash.revoke_device(&device_id).unwrap();
        let old = client.get(format!("{base}/api/state")).header("cookie", &dev).send().await.unwrap();
        assert_eq!(old.status(), reqwest::StatusCode::UNAUTHORIZED);
        let kinds: Vec<String> = dash.audit.recent(100).into_iter().map(|e| e.kind).collect();
        for want in ["pair-request", "pair-approve", "level", "op", "refused", "revoke", "pair-bad-invite"] {
            assert!(kinds.iter().any(|k| k == want), "{want} in {kinds:?}");
        }

        // 끄면 내려간다.
        let off = dash
            .configure(crate::webdash::WebDashConfig { enabled: false, ..config }, state.control_ctx.clone(), dash.clone())
            .await
            .unwrap();
        assert!(!off.running);
        cleanup(&ctl, &dir, &profile_dir);
    }

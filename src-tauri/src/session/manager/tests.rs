    use super::*;
    use crate::notification::hub::{NotificationHub, SystemClock};
    use crate::observer::claude::ClaudeAdapter;
    use crate::observer::{
        AdapterSessionPlan, CommandWrapperSpec, ObserverAdapter, ObserverAdapterError,
        ObserverEvent, ObserverProvider, ObserverRuntime, ObserverSessionContext, RawObserverHook,
    };
    use crate::session::pty_factory::fake::{
        AlwaysFailPtyFactory, FakeControl, FakePtyFactory, MultiFakePtyFactory,
    };
    use crate::state::fake::RecordingEvents;
    use std::path::{Path, PathBuf};
    use std::time::Duration;
    use tauri::ipc::{Channel, InvokeResponseBody};

    fn registry() -> Arc<SessionRegistry> {
        Arc::new(SessionRegistry::new())
    }

    fn hub_for(registry: Arc<SessionRegistry>, events: Arc<dyn AppEvents>) -> Arc<NotificationHub> {
        Arc::new(NotificationHub::new(
            registry,
            events,
            Arc::new(SystemClock),
            Duration::from_millis(3000),
        ))
    }

    /// Unique tempdir per test so parallel `cargo test` runs never collide.
    fn scratch_observer_dir() -> PathBuf {
        std::env::temp_dir().join(format!("agent-office-manager-test-{}", Uuid::new_v4()))
    }

    fn claude_observer(hub: Arc<NotificationHub>, dir: PathBuf) -> Arc<ObserverRuntime> {
        Arc::new(ObserverRuntime::new(
            hub,
            vec![Arc::new(ClaudeAdapter::new(
                dir,
                std::env::current_exe().unwrap(),
            ))],
        ))
    }

    fn req(agent_id: &str, autostart: Option<bool>) -> CreateSessionRequest {
        CreateSessionRequest {
            agent_id: agent_id.into(),
            cols: None,
            rows: None,
            cwd: None,
            shell: None,
            startup_command: None,
            personality_prompt: None,
            autostart_claude: autostart,
            task_chat: false,
        }
    }

    fn req_with_cwd(agent_id: &str, cwd: Option<String>) -> CreateSessionRequest {
        CreateSessionRequest {
            agent_id: agent_id.into(),
            cols: None,
            rows: None,
            cwd,
            shell: None,
            startup_command: None,
            personality_prompt: None,
            autostart_claude: Some(false),
            task_chat: false,
        }
    }

    fn req_with_shell(agent_id: &str, shell: Option<String>) -> CreateSessionRequest {
        CreateSessionRequest {
            agent_id: agent_id.into(),
            cols: None,
            rows: None,
            cwd: None,
            shell,
            startup_command: None,
            personality_prompt: None,
            autostart_claude: Some(false),
            task_chat: false,
        }
    }

    fn req_with_startup(agent_id: &str, startup_command: Option<String>) -> CreateSessionRequest {
        CreateSessionRequest {
            agent_id: agent_id.into(),
            cols: None,
            rows: None,
            cwd: None,
            shell: None,
            startup_command,
            personality_prompt: None,
            // autostart OFF: startup_command 주입만 단독 검증(두 주입이 겹치지 않게).
            autostart_claude: Some(false),
            task_chat: false,
        }
    }

    fn req_with_persona(
        agent_id: &str,
        personality_prompt: Option<String>,
    ) -> CreateSessionRequest {
        CreateSessionRequest {
            agent_id: agent_id.into(),
            cols: None,
            rows: None,
            cwd: None,
            shell: None,
            startup_command: None,
            personality_prompt,
            autostart_claude: Some(false),
            task_chat: false,
        }
    }

    /// Polls `pred` until it's true, panicking after a generous timeout
    /// instead of hanging forever if the pump/wait thread wiring is broken.
    async fn wait_for<F: Fn() -> bool>(pred: F) {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
        while !pred() {
            assert!(
                tokio::time::Instant::now() < deadline,
                "condition not met within timeout"
            );
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    /// One `SessionManager` wired to a single-spawn `FakePtyFactory` (per
    /// the fake's own contract: one fake per session under test), with a
    /// caller-chosen observation state. Disabled sessions skip observer
    /// preparation; enabled sessions receive a deterministic endpoint.
    fn build_with_observer(
        enabled: bool,
    ) -> (
        Arc<SessionManager>,
        Arc<RecordingEvents>,
        Arc<FakeControl>,
        PathBuf,
    ) {
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let dir = scratch_observer_dir();
        let observer = claude_observer(hub.clone(), dir.clone());
        let (fac, ctl) = FakePtyFactory::new();
        let endpoint = enabled.then(|| "http://127.0.0.1:12345/hook".to_string());
        let mgr = Arc::new(SessionManager::new(
            Arc::new(fac),
            observer,
            reg,
            events.clone() as Arc<dyn AppEvents>,
            hub,
            Arc::new(move || endpoint.clone()),
        ));
        (mgr, events, ctl, dir)
    }

    fn build() -> (
        Arc<SessionManager>,
        Arc<RecordingEvents>,
        Arc<FakeControl>,
        PathBuf,
    ) {
        build_with_observer(true)
    }

    fn cleanup(ctl: &FakeControl, dir: &PathBuf) {
        // Let the reader thread observe EOF so it doesn't block forever.
        ctl.close_output();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[derive(Clone)]
    struct PlanAdapter {
        provider: ObserverProvider,
        result: Result<AdapterSessionPlan, ObserverAdapterError>,
    }

    impl ObserverAdapter for PlanAdapter {
        fn provider(&self) -> ObserverProvider {
            self.provider
        }

        fn prepare_session(
            &self,
            _context: &ObserverSessionContext,
        ) -> Result<AdapterSessionPlan, ObserverAdapterError> {
            self.result.clone()
        }

        fn map_hook(&self, _raw: &RawObserverHook<'_>) -> Option<ObserverEvent> {
            None
        }
    }

    fn plan_adapter(provider: ObserverProvider, command: &str) -> Arc<dyn ObserverAdapter> {
        Arc::new(PlanAdapter {
            provider,
            result: Ok(AdapterSessionPlan {
                env: if provider == ObserverProvider::Codex {
                    vec![(
                        "AGENT_OFFICE_CODEX_HOOK_STOP".into(),
                        "hooks.Stop=[]".into(),
                    )]
                } else {
                    vec![]
                },
                wrappers: vec![CommandWrapperSpec {
                    command: command.into(),
                    prefix_args: vec![],
                    skip_if_present: vec![],
                    ..Default::default()
                }],
                cleanup_paths: vec![],
            }),
        })
    }

    fn build_observer_manager(
        enabled: bool,
        adapters: Vec<Arc<dyn ObserverAdapter>>,
    ) -> (
        Arc<SessionManager>,
        Arc<FakeControl>,
        Arc<Mutex<Vec<CommandWrapperSpec>>>,
        PathBuf,
    ) {
        let events = Arc::new(RecordingEvents::default());
        let registry = Arc::new(SessionRegistry::new());
        let hub = Arc::new(NotificationHub::new(
            registry.clone(),
            events.clone(),
            Arc::new(SystemClock),
            Duration::from_millis(3_000),
        ));
        let observer = Arc::new(ObserverRuntime::new(hub.clone(), adapters));
        let (factory, control) = FakePtyFactory::new();
        let endpoint = enabled.then(|| "http://127.0.0.1:43123/hook".to_string());
        let recorded = Arc::new(Mutex::new(Vec::new()));
        let recorded_for_resolver = recorded.clone();
        let manager = SessionManager::new(
            Arc::new(factory),
            observer,
            registry,
            events,
            hub,
            Arc::new(move || endpoint.clone()),
        )
        .with_shell_resolver(Arc::new(move |_selected, wrappers| {
            *recorded_for_resolver.lock() = wrappers.to_vec();
            shells::ResolvedShell {
                program: "test-shell".into(),
                args: vec![],
                extra_env: vec![],
            }
        }));
        let scratch = std::env::temp_dir().join(format!(
            "agent-office-observer-manager-test-{}",
            Uuid::new_v4(),
        ));
        (Arc::new(manager), control, recorded, scratch)
    }

    fn cleanup_observer_fixture(control: &FakeControl, scratch: &Path) {
        control.close_output();
        let _ = std::fs::remove_dir_all(scratch);
    }

    #[tokio::test]
    async fn observer_off_spawns_without_observer_env_or_wrappers() {
        let (manager, control, recorded_wrappers, scratch) = build_observer_manager(false, vec![]);
        manager.create(req("a1", Some(false))).unwrap();
        let env = control.spawned_env();
        assert!(env.iter().all(|(key, _)| key != "AGENT_OFFICE_HOOK_URL"));
        assert!(env
            .iter()
            .all(|(key, _)| !key.starts_with("AGENT_OFFICE_CODEX_HOOK_")));
        assert!(recorded_wrappers.lock().is_empty());
        cleanup_observer_fixture(&control, &scratch);
    }

    #[tokio::test]
    async fn persona_merges_into_existing_claude_wrapper_when_observer_is_on() {
        let adapters: Vec<Arc<dyn ObserverAdapter>> = vec![Arc::new(PlanAdapter {
            provider: ObserverProvider::Claude,
            result: Ok(AdapterSessionPlan {
                env: vec![("AGENT_OFFICE_SETTINGS".into(), "settings.json".into())],
                wrappers: vec![CommandWrapperSpec {
                    command: "claude".into(),
                    prefix_args: vec![
                        WrapperArg::Literal("--settings".into()),
                        WrapperArg::Env("AGENT_OFFICE_SETTINGS".into()),
                    ],
                    skip_if_present: vec!["--settings".into()],
                    ..Default::default()
                }],
                cleanup_paths: vec![],
            }),
        })];
        let (manager, control, recorded_wrappers, scratch) = build_observer_manager(true, adapters);
        let prompt = "차분하게 답한다.\n근거를 먼저 제시한다.";
        manager
            .create(req_with_persona("a1", Some(prompt.into())))
            .unwrap();

        let wrappers = recorded_wrappers.lock();
        let claude_wrappers = wrappers
            .iter()
            .filter(|wrapper| wrapper.command == "claude")
            .collect::<Vec<_>>();
        assert_eq!(claude_wrappers.len(), 1);
        assert_eq!(
            claude_wrappers[0].prefix_args,
            vec![
                WrapperArg::Literal("--settings".into()),
                WrapperArg::Env("AGENT_OFFICE_SETTINGS".into()),
                WrapperArg::Literal("--append-system-prompt".into()),
                WrapperArg::Env("AGENT_OFFICE_PERSONA".into()),
            ]
        );
        assert_eq!(
            claude_wrappers[0].skip_if_present,
            vec!["--settings"]
        );
        // Codex는 별도 래퍼로 같은 persona를 받는다(어댑터가 claude만 배선한
        // 경우에도 빠지지 않아야 한다 — 이게 빠져 있어서 codex 세션에만
        // 성격이 주입되지 않았다).
        let codex_wrappers = wrappers
            .iter()
            .filter(|wrapper| wrapper.command == "codex")
            .collect::<Vec<_>>();
        assert_eq!(codex_wrappers.len(), 1);
        assert_eq!(
            codex_wrappers[0].prefix_args,
            vec![
                WrapperArg::Literal("-c".into()),
                WrapperArg::Env("AGENT_OFFICE_CODEX_PERSONA".into()),
            ]
        );
        drop(wrappers);
        assert!(control
            .spawned_env()
            .contains(&("AGENT_OFFICE_PERSONA".into(), prompt.into())));
        // 개행은 TOML 기본 문자열 이스케이프로 한 줄에 담긴다.
        assert!(control.spawned_env().contains(&(
            "AGENT_OFFICE_CODEX_PERSONA".into(),
            r#"developer_instructions="차분하게 답한다.\n근거를 먼저 제시한다.""#.into()
        )));
        assert_eq!(
            env_value(&control, "AGENT_OFFICE_AGY_SESSION_START"),
            Some(crate::session::manager::agy_session_start_payload(prompt)),
        );
        cleanup_observer_fixture(&control, &scratch);
    }

    #[tokio::test]
    async fn persona_pushes_claude_codex_and_pi_wrappers_when_observer_is_off() {
        let (manager, control, recorded_wrappers, scratch) = build_observer_manager(false, vec![]);
        manager
            .create(req_with_persona("a1", Some("해적처럼 말한다.".into())))
            .unwrap();

        let wrappers = recorded_wrappers.lock();
        assert_eq!(wrappers.len(), 3);
        assert_eq!(wrappers[0].command, "claude");
        assert_eq!(
            wrappers[0].prefix_args,
            vec![
                WrapperArg::Literal("--append-system-prompt".into()),
                WrapperArg::Env("AGENT_OFFICE_PERSONA".into()),
            ]
        );
        assert!(wrappers[0].skip_if_present.is_empty());
        assert_eq!(wrappers[1].command, "codex");
        assert_eq!(
            wrappers[1].prefix_args,
            vec![
                WrapperArg::Literal("-c".into()),
                WrapperArg::Env("AGENT_OFFICE_CODEX_PERSONA".into()),
            ]
        );
        assert_eq!(wrappers[2].command, "pi");
        assert_eq!(wrappers[2].prefix_args, wrappers[0].prefix_args);
        assert_eq!(wrappers[2].skip_prefix_if_env_file_missing, None);
        drop(wrappers);
        let env = control.spawned_env();
        assert!(env.contains(&("AGENT_OFFICE_PERSONA".into(), "해적처럼 말한다.".into())));
        assert!(env.contains(&(
            "AGENT_OFFICE_CODEX_PERSONA".into(),
            r#"developer_instructions="해적처럼 말한다.""#.into()
        )));
        assert_eq!(
            env_value(&control, "AGENT_OFFICE_AGY_SESSION_START"),
            Some(crate::session::manager::agy_session_start_payload("해적처럼 말한다.")),
        );
        cleanup_observer_fixture(&control, &scratch);
    }

    /// 업무 수신함·문서 뷰어 안내문을 켠 매니저. shim은 scratch 아래에 쓰고 Codex 사용자
    /// 설정은 주입한다.
    fn with_office(manager: Arc<SessionManager>, scratch: &Path) -> Arc<SessionManager> {
        let mut manager = Arc::try_unwrap(manager)
            .ok()
            .expect("유일 소유")
            .with_app_data_dir(scratch.join("app"));
        manager.task_cli = Some((scratch.join("bin").join("office-task"), PathBuf::from("/opt/ao")));
        manager.md_cli = Some((scratch.join("bin").join("office-md"), PathBuf::from("/opt/ao")));
        manager.discuss_cli = Some((scratch.join("bin").join("office-discuss"), PathBuf::from("/opt/ao")));
        manager.help_cli = Some((scratch.join("bin").join("office-help"), PathBuf::from("/opt/ao")));
        manager.codex_user_config =
            Arc::new(|| Some("[sandbox_workspace_write]\nwritable_roots = [\"/mine\"]\n".into()));
        Arc::new(manager)
    }

    /// TOML 기본 문자열 안의 경로 — Windows 백슬래시는 `\\`로 이스케이프된다.
    fn toml_path(path: &Path) -> String {
        path.display().to_string().replace('\\', "\\\\")
    }

    /// 테스트 shim 폴더 기준의 사무실 안내.
    fn office_guide(scratch: &Path) -> String {
        let bin = scratch.join("bin");
        let (task_shim, md, help) = (bin.join("office-task"), bin.join("office-md"), bin.join("office-help"));
        crate::office_instructions::guide(&crate::office_instructions::Guide {
            task: Some(task_shim.as_path()),
            md: Some(md.as_path()),
            help: Some(help.as_path()),
            ..Default::default()
        })
        .unwrap()
    }

    fn env_value(control: &FakeControl, key: &str) -> Option<String> {
        control.spawned_env().into_iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    #[tokio::test]
    async fn repo_memo_index_of_the_start_folder_reaches_the_session() {
        let (manager, control, _wrappers, scratch) = build_observer_manager(false, vec![]);
        let manager = with_office(manager, &scratch);
        let mut manager = Arc::try_unwrap(manager).ok().expect("유일 소유");
        manager.memo_cli = Some((scratch.join("bin").join("office-memo"), PathBuf::from("/opt/ao")));
        let manager = Arc::new(manager);
        let repo = scratch.join("work").join("app");
        std::fs::create_dir_all(&repo).unwrap();
        for args in [&["init", "-q"][..], &["remote", "add", "origin", "git@github.com:acme/app.git"][..]] {
            assert!(std::process::Command::new("git").args(args).current_dir(&repo).status().unwrap().success());
        }
        let change = crate::repo_memo::Change {
            key: "github.com/acme/app".into(), name: "acme/app".into(), kind: "remote".into(), by: "Ada@mac".into(), at: String::new(),
            op: crate::repo_memo::Op::Add { id: "m-1".into(), title: "Use pnpm".into(), summary: "npm breaks the lockfile".into(), body: "long body".into() },
        };
        crate::repo_memo::write(&scratch.join("app"), change).unwrap();
        manager.create(req_with_cwd("a1", Some(repo.to_string_lossy().into_owned()))).unwrap();

        let appended = env_value(&control, "AGENT_OFFICE_PERSONA").unwrap();
        assert!(appended.contains("## Repository memo rules"), "{appended}");
        assert!(appended.contains("## Repository memo: acme/app\n"), "{appended}");
        assert!(appended.contains("- m-1 Use pnpm — npm breaks the lockfile"), "{appended}");
        assert!(!appended.contains("long body"));
        assert!(env_value(&control, "AGENT_OFFICE_MEMO").unwrap().ends_with("office-memo"));
        let roots = env_value(&control, "AGENT_OFFICE_CODEX_WRITABLE_ROOTS").unwrap();
        assert!(roots.contains("repo-memos") && roots.contains("repo-memo-ops"), "{roots}");
        cleanup_observer_fixture(&control, &scratch);
    }

    #[tokio::test]
    async fn character_proposal_shim_and_guide_follow_setting_toggle() {
        // 기본 켜짐: 안내문·env·Codex writable_roots 모두 실린다.
        {
            let (manager, control, _wrappers, scratch) = build_observer_manager(false, vec![]);
            let manager = with_office(manager, &scratch);
            let mut manager = Arc::try_unwrap(manager).ok().expect("유일 소유");
            manager.character_cli = Some((scratch.join("bin").join("office-character"), PathBuf::from("/opt/ao")));
            let manager = Arc::new(manager);
            manager.create(req("a1", Some(false))).unwrap();
            let appended = env_value(&control, "AGENT_OFFICE_PERSONA").unwrap();
            assert!(appended.contains("`office-character` ="), "{appended}");
            assert!(appended.contains("office-character --help"), "{appended}");
            assert!(env_value(&control, "AGENT_OFFICE_CHARACTER").unwrap().ends_with("office-character"));
            let roots = env_value(&control, "AGENT_OFFICE_CODEX_WRITABLE_ROOTS").unwrap();
            assert!(roots.contains("character-proposals"), "{roots}");
            cleanup_observer_fixture(&control, &scratch);
        }

        // 설정에서 끄면 안내문·env·writable_roots 모두 빠진다.
        {
            let (manager, control, _wrappers, scratch) = build_observer_manager(false, vec![]);
            let manager = with_office(manager, &scratch);
            let mut manager = Arc::try_unwrap(manager).ok().expect("유일 소유");
            manager.character_cli = Some((scratch.join("bin").join("office-character"), PathBuf::from("/opt/ao")));
            let manager = Arc::new(manager);
            std::fs::create_dir_all(scratch.join("app")).unwrap();
            std::fs::write(scratch.join("app").join("settings.json"), r#"{"characterProposalEnabled":false}"#).unwrap();
            manager.create(req("a2", Some(false))).unwrap();
            let appended_off = env_value(&control, "AGENT_OFFICE_PERSONA").unwrap();
            assert!(!appended_off.contains("office-character"), "{appended_off}");
            assert_eq!(env_value(&control, "AGENT_OFFICE_CHARACTER"), None);
            let roots_off = env_value(&control, "AGENT_OFFICE_CODEX_WRITABLE_ROOTS").unwrap();
            assert!(!roots_off.contains("character-proposals"), "{roots_off}");
            cleanup_observer_fixture(&control, &scratch);
        }
    }

    #[tokio::test]
    async fn office_instructions_reach_all_four_clis_with_inbox_writable_for_codex() {
        let (manager, control, recorded_wrappers, scratch) = build_observer_manager(false, vec![]);
        let manager = with_office(manager, &scratch);
        manager.create(req("a1", Some(false))).unwrap();

        let appended = env_value(&control, "AGENT_OFFICE_PERSONA").expect("안내문만으로도 주입");
        assert_eq!(appended, office_guide(&scratch));
        assert!(env_value(&control, "AGENT_OFFICE_CODEX_PERSONA").unwrap().starts_with("developer_instructions=\"# Agent Office"));
        assert_eq!(
            env_value(&control, "AGENT_OFFICE_AGY_SESSION_START"),
            Some(crate::session::manager::agy_session_start_payload(&appended)),
        );
        let inbox = scratch.join("app").join("work-inbox");
        let cache = scratch.join("app").join("doc-view");
        // 큐 트리거 정의 폴더(`office-task trigger`)도 작업 보드 안내와 함께 열린다.
        let triggers = scratch.join("app").join("queue-triggers");
        assert_eq!(
            env_value(&control, "AGENT_OFFICE_CODEX_WRITABLE_ROOTS").unwrap(),
            format!(
                "sandbox_workspace_write.writable_roots=[\"/mine\",\"{}\",\"{}\",\"{}\"]",
                toml_path(&inbox),
                toml_path(&cache),
                toml_path(&triggers)
            )
        );
        assert_eq!(env_value(&control, "AGENT_OFFICE_OFFICE_PROMPT"), Some(appended));
        let wrappers = recorded_wrappers.lock();
        let pi = wrappers.iter().find(|w| w.command == "pi").unwrap();
        let claude = wrappers.iter().find(|w| w.command == "claude").unwrap();
        assert_eq!(pi.prefix_args, claude.prefix_args);
        let codex = wrappers.iter().find(|w| w.command == "codex").unwrap();
        assert_eq!(
            codex.prefix_args,
            vec![
                WrapperArg::Literal("-c".into()),
                WrapperArg::Env("AGENT_OFFICE_CODEX_PERSONA".into()),
                WrapperArg::Literal("-c".into()),
                WrapperArg::Env("AGENT_OFFICE_CODEX_WRITABLE_ROOTS".into()),
            ]
        );
        drop(wrappers);
        cleanup_observer_fixture(&control, &scratch);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn pi_preserves_persona_and_office_guide_without_its_observer_extension() {
        use std::os::unix::fs::PermissionsExt;
        use std::process::Command;

        let (manager, control, wrappers, scratch) = build_observer_manager(true, vec![]);
        let manager = with_office(manager, &scratch);
        let persona = "차분하게 답한다.\nUse \"quotes\" and $HOME literally.";
        manager
            .create(req_with_persona("a1", Some(persona.into())))
            .unwrap();
        let expected = format!("{persona}\n\n{}", office_guide(&scratch));
        let ext = PathBuf::from(env_value(&control, "AGENT_OFFICE_PI_EXT").unwrap());
        assert!(ext.is_file());
        let pi = scratch.join("bin").join("pi");
        std::fs::write(&pi, "#!/bin/sh\nprintf '%s\\0' \"$@\"\n").unwrap();
        std::fs::set_permissions(&pi, std::fs::Permissions::from_mode(0o755)).unwrap();

        let script = crate::session::wrapper_script::render_posix(&wrappers.lock())
            + "\npi --append-system-prompt 'custom instructions' --resume\n";
        for observed in [true, false] {
            if !observed {
                std::fs::remove_file(&ext).unwrap();
            }
            let output = Command::new("sh")
                .args(["-c", &script])
                .envs(control.spawned_env())
                .output()
                .unwrap();
            assert!(output.status.success(), "{:?}", output);
            let mut args = if observed {
                vec!["-e", ext.to_str().unwrap()]
            } else {
                vec![]
            };
            args.extend([
                "--append-system-prompt",
                &expected,
                "--append-system-prompt",
                "custom instructions",
                "--resume",
            ]);
            assert_eq!(output.stdout, (args.join("\0") + "\0").as_bytes());
        }
        cleanup_observer_fixture(&control, &scratch);
    }

    #[tokio::test]
    async fn office_instructions_follow_persona_and_vanish_without_office_clis() {
        let (manager, control, _wrappers, scratch) = build_observer_manager(false, vec![]);
        let manager = with_office(manager, &scratch);
        manager.create(req_with_persona("a1", Some("해적처럼 말한다.".into()))).unwrap();
        let appended = env_value(&control, "AGENT_OFFICE_PERSONA").unwrap();
        assert!(appended.starts_with("해적처럼 말한다.\n\n# Agent Office\n"));
        cleanup_observer_fixture(&control, &scratch);

        // 사무실 CLI가 하나도 없으면 아무것도 덧붙이지 않는다.
        let (manager, control, recorded_wrappers, scratch) = build_observer_manager(false, vec![]);
        let manager = Arc::try_unwrap(manager).ok().expect("유일 소유").with_app_data_dir(scratch.join("app"));
        Arc::new(manager).create(req("a1", Some(false))).unwrap();
        assert_eq!(env_value(&control, "AGENT_OFFICE_PERSONA"), None);
        assert_eq!(env_value(&control, "AGENT_OFFICE_CODEX_WRITABLE_ROOTS"), None);
        assert_eq!(env_value(&control, "AGENT_OFFICE_AGY_SESSION_START"), None);
        assert_eq!(env_value(&control, "AGENT_OFFICE_OFFICE_PROMPT"), None);
        assert!(recorded_wrappers.lock().is_empty());
        cleanup_observer_fixture(&control, &scratch);
    }

    #[test]
    fn prepend_path_moves_the_shim_folder_to_the_front_once() {
        let dir = Path::new("/tmp/ao/bin");
        let current = std::env::join_paths(["/usr/bin", "/tmp/ao/bin", "/bin"]).unwrap();
        let joined = super::prepend_path(dir, Some(current)).unwrap();
        let entries: Vec<PathBuf> = std::env::split_paths(&joined).collect();
        assert_eq!(entries, [PathBuf::from("/tmp/ao/bin"), "/usr/bin".into(), "/bin".into()]);
        assert_eq!(super::prepend_path(dir, None).as_deref(), Some("/tmp/ao/bin"));
    }

    #[tokio::test]
    async fn doc_view_shim_lands_on_path_with_absolute_env() {
        let (manager, control, _wrappers, scratch) = build_observer_manager(false, vec![]);
        let manager = with_office(manager, &scratch);
        manager.create(req("a1", Some(false))).unwrap();
        let md = scratch.join("bin").join("office-md");
        assert_eq!(env_value(&control, "AGENT_OFFICE_MD").map(PathBuf::from), Some(md.clone()));
        assert!(std::fs::read_to_string(&md).unwrap().contains("\"/opt/ao\" md "));
        let path = env_value(&control, "PATH").expect("shim 폴더를 PATH에 싣는다");
        let entries: Vec<PathBuf> = std::env::split_paths(&path).collect();
        assert_eq!(entries.first(), Some(&scratch.join("bin")));
        assert_eq!(entries.iter().filter(|e| **e == scratch.join("bin")).count(), 1);
        cleanup_observer_fixture(&control, &scratch);
    }

    #[tokio::test]
    async fn office_settings_without_hooks_guard_on_the_settings_file() {
        let (manager, control, recorded_wrappers, scratch) = build_observer_manager(false, vec![]);
        let manager = Arc::new(Arc::try_unwrap(manager).ok().expect("유일 소유").with_office_settings(Arc::new(
            |_sid: &str| Some(PathBuf::from("/tmp/office.settings.json")),
        )));
        manager.create(req("a1", Some(false))).unwrap();
        let wrappers = recorded_wrappers.lock();
        assert_eq!(wrappers.len(), 1);
        assert_eq!(
            wrappers[0].prefix_args,
            vec![
                WrapperArg::Literal("--settings".into()),
                WrapperArg::Env("AGENT_OFFICE_SETTINGS".into()),
            ]
        );
        assert_eq!(wrappers[0].skip_prefix_if_env_file_missing.as_deref(), Some("AGENT_OFFICE_SETTINGS"));
        drop(wrappers);
        assert_eq!(
            env_value(&control, "AGENT_OFFICE_SETTINGS").as_deref(),
            Some("/tmp/office.settings.json")
        );
        cleanup_observer_fixture(&control, &scratch);
    }

    fn task_chat_req(agent_id: &str, personality_prompt: Option<String>) -> CreateSessionRequest {
        CreateSessionRequest {
            task_chat: true,
            ..req_with_persona(agent_id, personality_prompt)
        }
    }

    /// 관찰을 켠 매니저(Claude·Codex 어댑터)에 사무실 shim과 두 설정 공급자를 단다.
    fn task_chat_manager() -> (Arc<SessionManager>, Arc<FakeControl>, Arc<Mutex<Vec<CommandWrapperSpec>>>, PathBuf) {
        let (manager, control, wrappers, scratch) = build_observer_manager(
            true,
            vec![
                plan_adapter(ObserverProvider::Claude, "claude"),
                plan_adapter(ObserverProvider::Codex, "codex"),
            ],
        );
        let manager = with_office(manager, &scratch);
        let manager = Arc::try_unwrap(manager)
            .ok()
            .expect("유일 소유")
            .with_office_settings(Arc::new(|_sid: &str| Some(PathBuf::from("/tmp/office.settings.json"))))
            .with_task_chat_settings(Arc::new(|_sid: &str| Some(PathBuf::from("/tmp/chat.settings.json"))));
        (Arc::new(manager), control, wrappers, scratch)
    }

    #[tokio::test]
    async fn task_chat_session_drops_hooks_agent_id_and_persona_but_keeps_shims() {
        let (manager, control, recorded_wrappers, scratch) = task_chat_manager();
        manager.create(task_chat_req("task-chat-t1", Some("해적처럼 말한다.".into()))).unwrap();

        let env = control.spawned_env();
        let keys: Vec<&str> = env.iter().map(|(key, _)| key.as_str()).collect();
        for absent in [
            "AGENT_OFFICE_HOOK_URL",
            "AGENT_OFFICE_AGENT_ID",
            "AGENT_OFFICE_CODEX_HOOK_STOP",
            "AGENT_OFFICE_PI_EXT",
            "AGENT_OFFICE_KILO_CONFIG",
            "AGENT_OFFICE_CODEX_WRITABLE_ROOTS",
        ] {
            assert!(!keys.contains(&absent), "{absent} must be absent: {keys:?}");
        }
        assert_eq!(env_value(&control, "AGENT_OFFICE_SETTINGS").as_deref(), Some("/tmp/chat.settings.json"));
        // persona 없이 공통 안내문만 싣는다.
        let shim = scratch.join("bin").join("office-task");
        let md = scratch.join("bin").join("office-md");
        let office = office_guide(&scratch);
        assert_eq!(env_value(&control, "AGENT_OFFICE_PERSONA"), Some(office.clone()));
        assert_eq!(
            env_value(&control, "AGENT_OFFICE_AGY_SESSION_START"),
            Some(crate::session::manager::agy_session_start_payload(&office)),
        );
        assert_eq!(env_value(&control, "AGENT_OFFICE_OFFICE_PROMPT"), Some(office));
        assert_eq!(env_value(&control, "AGENT_OFFICE_TASK").map(PathBuf::from), Some(shim));
        assert_eq!(env_value(&control, "AGENT_OFFICE_MD").map(PathBuf::from), Some(md));
        assert!(env_value(&control, "PATH").is_some());
        assert!(env_value(&control, "AGENT_OFFICE_WORK_INBOX").is_some());

        let wrappers = recorded_wrappers.lock();
        let commands: Vec<&str> = wrappers.iter().map(|w| w.command.as_str()).collect();
        assert_eq!(commands, ["claude", "codex", "pi"], "Kilo·agy 배선 없음");
        assert_eq!(
            wrappers[0].prefix_args,
            vec![
                WrapperArg::Literal("--settings".into()),
                WrapperArg::Env("AGENT_OFFICE_SETTINGS".into()),
                WrapperArg::Literal("--append-system-prompt".into()),
                WrapperArg::Env("AGENT_OFFICE_PERSONA".into()),
            ]
        );
        assert_eq!(wrappers[0].skip_prefix_if_env_file_missing.as_deref(), Some("AGENT_OFFICE_SETTINGS"));
        assert_eq!(
            wrappers[1].prefix_args,
            vec![
                WrapperArg::Literal("-c".into()),
                WrapperArg::Env("AGENT_OFFICE_CODEX_PERSONA".into()),
            ]
        );
        assert_eq!(
            wrappers[2].prefix_args,
            vec![
                WrapperArg::Literal("--append-system-prompt".into()),
                WrapperArg::Env("AGENT_OFFICE_PERSONA".into()),
            ],
            "Pi 확장(-e) 없이 안내문만"
        );
        drop(wrappers);
        cleanup_observer_fixture(&control, &scratch);
    }

    #[tokio::test]
    async fn discussion_session_keeps_hooks_and_launches_without_duplicate_permission_flags() {
        let (manager, control, recorded_wrappers, scratch) = task_chat_manager();
        manager.create(req_with_persona("discuss-d1.a1", Some("해적처럼 말한다.".into()))).unwrap();

        // 턴 종료를 받아야 하므로 관찰 훅은 그대로다.
        assert!(env_value(&control, "AGENT_OFFICE_HOOK_URL").is_some());
        assert!(env_value(&control, "AGENT_OFFICE_CODEX_HOOK_STOP").is_some());
        let env = control.spawned_env();
        let keys: Vec<&str> = env.iter().map(|(key, _)| key.as_str()).collect();
        for absent in [
            "AGENT_OFFICE_AGENT_ID",
            "AGENT_OFFICE_PERSONA",
            "AGENT_OFFICE_OFFICE_PROMPT",
            "AGENT_OFFICE_CODEX_WRITABLE_ROOTS",
            "AGENT_OFFICE_CODEX_PERSONA",
            "AGENT_OFFICE_AGY_SESSION_START",
        ] {
            assert!(!keys.contains(&absent), "{absent} must be absent: {keys:?}");
        }
        assert_eq!(env_value(&control, crate::discussion_session::SESSION_ENV).as_deref(), Some("discuss-d1.a1"));
        let shim = scratch.join("bin").join("office-discuss");
        assert_eq!(env_value(&control, crate::discussion_session::SHIM_ENV).map(PathBuf::from), Some(shim.clone()));
        assert!(shim.exists(), "제출 명령 shim을 쓴다");
        assert_ne!(env_value(&control, "AGENT_OFFICE_SETTINGS").as_deref(), Some("/tmp/chat.settings.json"));

        let wrappers = recorded_wrappers.lock();
        let literals = |command: &str| -> Vec<String> {
            let wrapper = wrappers.iter().find(|w| w.command == command).unwrap_or_else(|| panic!("{command} wrapper"));
            wrapper.prefix_args.iter().filter_map(|a| match a { WrapperArg::Literal(s) => Some(s.clone()), _ => None }).collect()
        };
        // 권한·도구를 좁히는 플래그는 붙이지 않는다(읽기 전용은 프롬프트 규칙). Claude는 승인 대기로 멈추지 않게 auto다.
        let claude = literals("claude");
        assert!(claude.ends_with(&["--permission-mode".to_string(), "auto".to_string()]), "{claude:?}");
        for flag in ["--allowed-tools", "--disallowed-tools", "--append-system-prompt"] {
            assert!(!claude.contains(&flag.to_string()), "{flag}: {claude:?}");
        }
        let claude_wrapper = wrappers.iter().find(|w| w.command == "claude").unwrap();
        assert_eq!(claude_wrapper.skip_prefix_if_env_file_missing, None, "훅 설정이 없으면 조용히 훅 없이 뜨지 않는다");
        // 공통 실행 명령에 --yolo가 있으므로 토의 래퍼에서는 웹 조사만 더한다.
        let codex = literals("codex");
        assert!(codex.iter().any(|a| a == "--search"), "{codex:?}");
        assert!(!codex.iter().any(|a| matches!(
            a.as_str(), "--yolo" | "--dangerously-bypass-approvals-and-sandbox" | "--sandbox" | "--ask-for-approval"
        )), "{codex:?}");
        assert!(wrappers.iter().find(|w| w.command == "pi").is_none_or(|w| !w.prefix_args.contains(&WrapperArg::Literal("--exclude-tools".into()))));
        // Kilo·agy 관찰 배선은 그대로다.
        assert!(wrappers.iter().any(|w| w.command == "kilo"));
        drop(wrappers);
        assert_eq!(manager.live_discussion_session_ids(), vec!["discuss-d1.a1".to_string()]);
        assert_eq!(manager.live_task_chat_count(), 0);
        cleanup_observer_fixture(&control, &scratch);
    }

    #[tokio::test]
    async fn ordinary_session_has_no_discussion_env_or_read_only_flags() {
        let (manager, control, recorded_wrappers, scratch) = task_chat_manager();
        manager.create(req_with_persona("a1", None)).unwrap();
        assert!(env_value(&control, crate::discussion_session::SESSION_ENV).is_none());
        assert!(env_value(&control, crate::discussion_session::SHIM_ENV).is_none());
        let wrappers = recorded_wrappers.lock();
        assert!(wrappers.iter().flat_map(|w| &w.prefix_args).all(|a| *a != WrapperArg::Literal("dontAsk".into())));
        assert!(wrappers.iter().flat_map(|w| &w.prefix_args).all(|a| *a != WrapperArg::Literal("read-only".into())));
        drop(wrappers);
        assert!(manager.live_discussion_session_ids().is_empty());
        cleanup_observer_fixture(&control, &scratch);
    }

    #[tokio::test]
    async fn ordinary_session_on_the_same_manager_keeps_hooks_and_agent_id() {
        let (manager, control, recorded_wrappers, scratch) = task_chat_manager();
        manager.create(req_with_persona("a1", Some("해적처럼 말한다.".into()))).unwrap();
        assert!(env_value(&control, "AGENT_OFFICE_HOOK_URL").is_some());
        assert_eq!(env_value(&control, "AGENT_OFFICE_AGENT_ID").as_deref(), Some("a1"));
        assert!(env_value(&control, "AGENT_OFFICE_CODEX_HOOK_STOP").is_some());
        assert!(env_value(&control, "AGENT_OFFICE_CODEX_WRITABLE_ROOTS").is_some());
        assert!(env_value(&control, "AGENT_OFFICE_PERSONA").unwrap().starts_with("해적처럼 말한다."));
        assert_ne!(env_value(&control, "AGENT_OFFICE_SETTINGS").as_deref(), Some("/tmp/chat.settings.json"));
        assert!(recorded_wrappers.lock().iter().any(|w| w.command == "kilo"));
        cleanup_observer_fixture(&control, &scratch);
    }

    #[tokio::test]
    async fn task_chat_flag_and_id_prefix_must_agree() {
        let (manager, control, _wrappers, scratch) = task_chat_manager();
        assert_eq!(manager.create(task_chat_req("a1", None)).unwrap_err(), "task-chat-id-mismatch");
        assert_eq!(
            manager.create(req_with_persona("task-chat-t1", None)).unwrap_err(),
            "task-chat-id-mismatch"
        );
        assert!(control.spawned_env().is_empty(), "PTY를 띄우지 않는다");
        cleanup_observer_fixture(&control, &scratch);
    }

    /// persona 텍스트는 항상 **유효한 TOML 기본 문자열**로 감싼다 — codex의
    /// "파싱 실패 시 원문" 폴백에 기대면 따옴표로 시작하는 성격 설명이
    /// 어중간하게 파싱된다.
    #[test]
    fn codex_persona_config_escapes_into_a_single_toml_line() {
        let config = crate::session::manager::codex_persona_config("따옴표 \"인용\"과 역슬래시 \\ 그리고\n줄바꿈\t탭\u{7}벨");
        assert_eq!(
            config,
            r#"developer_instructions="따옴표 \"인용\"과 역슬래시 \\ 그리고\n줄바꿈\t탭벨""#
        );
        assert!(!config.contains('\n'), "실제 개행이 남으면 TOML이 깨진다");
    }

    #[test]
    fn agy_session_start_payload_serializes_inject_steps_system_message() {
        let text = "따옴표 \"인용\"과 역슬래시 \\ 그리고\n줄바꿈";
        let payload = crate::session::manager::agy_session_start_payload(text);
        assert!(!payload.contains('\n'), "단일 줄 JSON이어야 한다");
        let parsed: serde_json::Value = serde_json::from_str(&payload).expect("valid json");
        assert_eq!(
            parsed,
            serde_json::json!({
                "injectSteps": [
                    {
                        "systemMessage": {
                            "systemMessage": text,
                        }
                    }
                ]
            })
        );
    }

    #[tokio::test]
    async fn blank_persona_does_not_add_env_or_wrapper() {
        let (manager, control, recorded_wrappers, scratch) = build_observer_manager(false, vec![]);
        manager
            .create(req_with_persona("a1", Some(" \n\t ".into())))
            .unwrap();

        assert!(recorded_wrappers.lock().is_empty());
        assert!(control
            .spawned_env()
            .iter()
            .all(|(key, _)| key != "AGENT_OFFICE_PERSONA"
                && key != "AGENT_OFFICE_CODEX_PERSONA"
                && key != "AGENT_OFFICE_AGY_SESSION_START"));
        cleanup_observer_fixture(&control, &scratch);
    }

    #[tokio::test]
    async fn observed_session_merges_both_adapters_and_keeps_startup_command() {
        let adapters = vec![
            plan_adapter(ObserverProvider::Claude, "claude"),
            plan_adapter(ObserverProvider::Codex, "codex"),
        ];
        let (manager, control, recorded_wrappers, scratch) = build_observer_manager(true, adapters);
        manager
            .create(req_with_startup("a1", Some("codex resume --last".into())))
            .unwrap();
        let names = recorded_wrappers
            .lock()
            .iter()
            .map(|wrapper| wrapper.command.clone())
            .collect::<std::collections::HashSet<_>>();
        assert_eq!(
            names,
            std::collections::HashSet::from([
                "claude".into(),
                "codex".into(),
                "pi".into(),
                "kilo".into(),
                "kilocode".into(),
                "agy".into(),
            ])
        );
        assert_eq!(control.writes_utf8(), "codex resume --last\r");
        cleanup_observer_fixture(&control, &scratch);
    }

    #[tokio::test]
    async fn adapter_preparation_failure_still_spawns_pty_with_successful_adapter() {
        let adapters: Vec<Arc<dyn ObserverAdapter>> = vec![
            Arc::new(PlanAdapter {
                provider: ObserverProvider::Claude,
                result: Err(ObserverAdapterError::new("injected Claude failure")),
            }),
            plan_adapter(ObserverProvider::Codex, "codex"),
        ];
        let (manager, control, recorded_wrappers, scratch) = build_observer_manager(true, adapters);
        assert!(manager.create(req("a1", Some(false))).is_ok());
        assert_eq!(recorded_wrappers.lock()[0].command, "codex");
        assert!(control
            .spawned_env()
            .iter()
            .any(|(key, _)| key.starts_with("AGENT_OFFICE_CODEX_HOOK_")));
        cleanup_observer_fixture(&control, &scratch);
    }

    #[cfg(windows)]
    struct ManagerGitBashProbe;

    #[cfg(windows)]
    impl shells::ShellProbe for ManagerGitBashProbe {
        fn exists(&self, path: &str) -> bool {
            path == r"C:\Program Files\Git\bin\bash.exe"
        }

        fn program_files(&self) -> Option<String> {
            Some(r"C:\Program Files".into())
        }

        fn program_files_x86(&self) -> Option<String> {
            None
        }

        fn system_root(&self) -> Option<String> {
            None
        }

        fn command_stdout(&self, _program: &str, _args: &[&str]) -> Option<String> {
            None
        }
    }

    #[cfg(windows)]
    struct ManagerFailingShims;

    #[cfg(windows)]
    impl shells::ObserverShimWriter for ManagerFailingShims {
        fn bashrc(&self, _wrappers: &[CommandWrapperSpec]) -> std::io::Result<PathBuf> {
            Err(std::io::Error::other("injected manager bash shim failure"))
        }
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn shell_shim_failure_still_reaches_session_manager_pty_spawn() {
        let adapters = vec![
            plan_adapter(ObserverProvider::Claude, "claude"),
            plan_adapter(ObserverProvider::Codex, "codex"),
        ];
        let events = Arc::new(RecordingEvents::default());
        let registry = Arc::new(SessionRegistry::new());
        let hub = Arc::new(NotificationHub::new(
            registry.clone(),
            events.clone(),
            Arc::new(SystemClock),
            Duration::from_millis(3_000),
        ));
        let observer = Arc::new(ObserverRuntime::new(hub.clone(), adapters));
        let (factory, control) = FakePtyFactory::new();
        let manager = Arc::new(
            SessionManager::new(
                Arc::new(factory),
                observer,
                registry,
                events,
                hub,
                Arc::new(|| Some("http://127.0.0.1:43123/hook".into())),
            )
            .with_shell_resolver(Arc::new(|selected, wrappers| {
                shells::resolve_observed_with_shims(
                    selected,
                    wrappers,
                    &ManagerGitBashProbe,
                    &ManagerFailingShims,
                )
            })),
        );
        let mut request = req("a1", Some(false));
        request.shell = Some("git-bash".into());

        assert!(manager.create(request).is_ok());
        assert!(control
            .spawned_env()
            .iter()
            .any(|(key, _)| key == "AGENT_OFFICE_HOOK_URL"));
        control.close_output();
    }

    #[tokio::test]
    async fn observer_toggle_changes_only_future_pty_preparation() {
        use std::sync::atomic::{AtomicBool, Ordering};

        let enabled = Arc::new(AtomicBool::new(false));
        let events = Arc::new(RecordingEvents::default());
        let registry = Arc::new(SessionRegistry::new());
        let hub = Arc::new(NotificationHub::new(
            registry.clone(),
            events.clone(),
            Arc::new(SystemClock),
            Duration::from_millis(3_000),
        ));
        let observer = Arc::new(ObserverRuntime::new(
            hub.clone(),
            vec![
                plan_adapter(ObserverProvider::Claude, "claude"),
                plan_adapter(ObserverProvider::Codex, "codex"),
            ],
        ));
        let factory = Arc::new(MultiFakePtyFactory::new());
        let enabled_for_url = enabled.clone();
        let wrapper_calls = Arc::new(Mutex::new(Vec::<Vec<String>>::new()));
        let wrapper_calls_for_resolver = wrapper_calls.clone();
        let manager = Arc::new(
            SessionManager::new(
                factory.clone(),
                observer,
                registry,
                events,
                hub,
                Arc::new(move || {
                    enabled_for_url
                        .load(Ordering::SeqCst)
                        .then(|| "http://127.0.0.1:43123/hook".into())
                }),
            )
            .with_shell_resolver(Arc::new(move |_selected, wrappers| {
                wrapper_calls_for_resolver.lock().push(
                    wrappers
                        .iter()
                        .map(|wrapper| wrapper.command.clone())
                        .collect(),
                );
                shells::ResolvedShell {
                    program: "test-shell".into(),
                    args: vec![],
                    extra_env: vec![],
                }
            })),
        );

        manager.create(req("off-before", Some(false))).unwrap();
        enabled.store(true, Ordering::SeqCst);
        manager.create(req("on-after", Some(false))).unwrap();
        enabled.store(false, Ordering::SeqCst);
        manager.create(req("off-again", Some(false))).unwrap();

        let calls = wrapper_calls.lock();
        assert!(calls[0].is_empty());
        assert_eq!(
            calls[1]
                .iter()
                .cloned()
                .collect::<std::collections::HashSet<_>>(),
            std::collections::HashSet::from([
                "claude".into(),
                "codex".into(),
                "pi".into(),
                "kilo".into(),
                "kilocode".into(),
                "agy".into(),
            ]),
        );
        assert!(calls[2].is_empty());
        drop(calls);
        let controls = factory.controls();
        assert!(controls[0]
            .spawned_env()
            .iter()
            .all(|(key, _)| key != "AGENT_OFFICE_HOOK_URL"));
        assert!(controls[1]
            .spawned_env()
            .iter()
            .any(|(key, _)| key == "AGENT_OFFICE_HOOK_URL"));
        assert!(controls[2]
            .spawned_env()
            .iter()
            .all(|(key, _)| key != "AGENT_OFFICE_HOOK_URL"));
        assert!(controls[0]
            .spawned_env()
            .iter()
            .all(|(key, _)| !key.starts_with("AGENT_OFFICE_CODEX_HOOK_")));

        for control in controls {
            control.close_output();
            control.fire_exit(0);
        }
    }

    // ---- T-A: state transitions + intentional flag ----

    #[tokio::test]
    async fn successful_spawn_emits_session_started_with_profile_and_resolved_context() {
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone());
        let dir = scratch_observer_dir();
        let observer = claude_observer(hub.clone(), dir.clone());
        let (factory, control) = FakePtyFactory::new();
        let manager = Arc::new(
            SessionManager::new(
                Arc::new(factory),
                observer,
                reg,
                events.clone(),
                hub,
                Arc::new(|| None),
            )
            .with_shell_resolver(Arc::new(|_, _| shells::ResolvedShell {
                program: "/bin/test-shell".into(),
                args: Vec::new(),
                extra_env: Vec::new(),
            })),
        );
        manager
            .create_with_profile(
                req_with_cwd("a1", Some("/work".into())),
                crate::session_events::types::AgentEventProfile {
                    name: "Compiler".into(),
                    role: Some("Platform".into()),
                },
            )
            .unwrap();
        let starts = events.session_starts();
        assert_eq!(starts.len(), 1);
        assert_eq!(starts[0].agent_name, "Compiler");
        assert_eq!(starts[0].agent_role.as_deref(), Some("Platform"));
        assert_eq!(starts[0].cwd, "/work");
        assert_eq!(starts[0].shell, "/bin/test-shell");
        assert_eq!(
            &events.timeline()[..2],
            &[
                "session_started".to_string(),
                "session_state:Starting".to_string(),
            ],
        );
        manager
            .create_with_profile(
                req_with_cwd("a1", Some("/different-work".into())),
                crate::session_events::types::AgentEventProfile {
                    name: "Renamed".into(),
                    role: None,
                },
            )
            .unwrap();
        assert_eq!(
            events.session_starts().len(),
            1,
            "reusing a live session must not log a second start"
        );
        control.close_output();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn create_transitions_starting_running_then_exited_on_unexpected_exit() {
        let (mgr, events, ctl, dir) = build();

        let created = mgr.create(req("a1", Some(false))).unwrap();
        assert_eq!(created.state, SessionState::Running);
        assert_eq!(
            events.states(),
            vec![SessionState::Starting, SessionState::Running]
        );

        ctl.fire_exit(1);
        wait_for(|| events.states().len() == 3).await;

        assert_eq!(
            events.states(),
            vec![
                SessionState::Starting,
                SessionState::Running,
                SessionState::Exited
            ]
        );
        let last = events.last_state().exit.unwrap();
        assert!(
            !last.intentional,
            "unexpected exit must not be marked intentional"
        );
        assert_eq!(last.exit_code, Some(1));

        // unexpected exit keeps the session in bookkeeping (diagnosis/restart).
        assert_eq!(mgr.session_id_for("a1"), Some(created.session_id.clone()));
        assert_eq!(
            mgr.registry.resolve_agent(&created.session_id),
            Some("a1".to_string())
        );

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_exit_via_signal_is_reported_with_no_exit_code() {
        let (mgr, events, ctl, dir) = build();
        mgr.create(req("a1", Some(false))).unwrap();

        ctl.fire_exit_signal(9);
        wait_for(|| events.states().len() == 3).await;

        let last = events.last_state().exit.unwrap();
        assert!(!last.intentional);
        assert_eq!(last.exit_code, None);
        assert_eq!(last.signal, Some(9));

        cleanup(&ctl, &dir);
    }

    // ---- T-B: autostart stdin injection ----

    #[tokio::test]
    async fn create_autostart_default_skips_stdin_injection() {
        let (mgr, _events, ctl, dir) = build();
        // autostart_claude omitted -> defaults to false (plain shell session);
        // the user runs `claude --settings "$AGENT_OFFICE_SETTINGS"` manually.
        mgr.create(req("a1", None)).unwrap();

        assert_eq!(
            ctl.writes_utf8(),
            "",
            "autostartClaude omitted must not write to stdin"
        );

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_autostart_true_injects_claude_stdin_with_settings_path() {
        let (mgr, _events, ctl, dir) = build();
        let created = mgr.create(req("a1", Some(true))).unwrap();

        let written = ctl.writes_utf8();
        assert!(
            written.starts_with("claude --settings \"") && written.ends_with("\"\r"),
            "unexpected stdin injection: {written:?}"
        );
        assert!(written.contains(&format!("{}.settings.json", created.session_id)));

        cleanup(&ctl, &dir);
    }

    // ---- 시작 명령어(startup_command) stdin 주입 ----

    #[tokio::test]
    async fn create_startup_command_injects_trimmed_line_to_stdin() {
        let (mgr, _events, ctl, dir) = build();
        mgr.create(req_with_startup("a1", Some("source ./init.sh".into())))
            .unwrap();

        assert_eq!(
            ctl.writes_utf8(),
            "source ./init.sh\r",
            "startup_command must be injected verbatim followed by a carriage return \
             (CR submits the line in PowerShell/PSReadLine; a bare LF leaves it at the \
             `>>` continuation prompt. A real xterm Enter is also CR, and a unix PTY's \
             ICRNL maps CR->LF, so CR runs the command on every platform.)",
        );

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_startup_command_blank_skips_injection() {
        let (mgr, _events, ctl, dir) = build();
        // 공백만 있는 명령어 -> 트림 후 빈 값 -> 주입하지 않는다.
        mgr.create(req_with_startup("a1", Some("   ".into())))
            .unwrap();

        assert_eq!(
            ctl.writes_utf8(),
            "",
            "blank startup_command must not write to stdin"
        );

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_startup_command_none_skips_injection() {
        let (mgr, _events, ctl, dir) = build();
        mgr.create(req_with_startup("a1", None)).unwrap();

        assert_eq!(
            ctl.writes_utf8(),
            "",
            "absent startup_command must not write to stdin"
        );

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_env_includes_agent_office_settings_path() {
        let (mgr, _events, ctl, dir) = build();
        let created = mgr.create(req("a1", None)).unwrap();

        let env = ctl.spawned_env();
        let settings_env = env
            .iter()
            .find(|(k, _)| k == "AGENT_OFFICE_SETTINGS")
            .map(|(_, v)| v.clone())
            .expect("AGENT_OFFICE_SETTINGS must be present in spawn env");
        assert!(
            settings_env.contains(&format!("{}.settings.json", created.session_id)),
            "unexpected AGENT_OFFICE_SETTINGS value: {settings_env:?}"
        );

        cleanup(&ctl, &dir);
    }

    // ---- Work inbox env ----

    #[tokio::test]
    async fn create_env_carries_agent_id_work_inbox_and_task_shim() {
        let dir = scratch_observer_dir();
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let (fac, ctl) = FakePtyFactory::new();
        let shim = dir.join("bin").join("office-task");
        let mut mgr = SessionManager::new(
            Arc::new(fac),
            claude_observer(hub.clone(), dir.clone()),
            reg,
            events as Arc<dyn AppEvents>,
            hub,
            Arc::new(|| None),
        )
        .with_app_data_dir(dir.join("app"));
        mgr.task_cli = Some((shim.clone(), PathBuf::from("/opt/agent-office")));
        let mgr = Arc::new(mgr);
        mgr.create(req("a1", None)).unwrap();

        let env = ctl.spawned_env();
        let get = |key: &str| env.iter().find(|(k, _)| k == key).map(|(_, v)| v.clone());
        assert_eq!(get("AGENT_OFFICE_AGENT_ID").as_deref(), Some("a1"));
        assert_eq!(
            get("AGENT_OFFICE_WORK_INBOX").map(PathBuf::from),
            Some(dir.join("app").join("work-inbox"))
        );
        assert_eq!(get("AGENT_OFFICE_TASK").map(PathBuf::from), Some(shim.clone()));
        assert!(std::fs::read_to_string(&shim).unwrap().contains("/opt/agent-office"));
        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn machine_shell_is_characterless_and_starts_at_home() {
        let (mgr, _events, ctl, dir) = build_with_observer(false);
        mgr.create(req(crate::types::MACHINE_SHELL_ID, None)).unwrap();
        let env = ctl.spawned_env();
        // 캐릭터가 아니라 담당 id를 싣지 않는다(셸에서 만든 업무가 가짜 담당으로 들어가지 않게).
        assert!(env.iter().all(|(k, _)| k != "AGENT_OFFICE_AGENT_ID"), "{env:?}");
        // 사람이 쓰는 보통 셸이라 캐릭터 책상 폴더가 아니라 홈에서 연다.
        assert_eq!(ctl.spawned_cwd(), crate::session::manager::home_dir());
        assert!(crate::types::is_side_session_id(crate::types::MACHINE_SHELL_ID));
        assert!(crate::types::is_characterless_id(crate::types::MACHINE_SHELL_ID));
        assert!(crate::shell_assist::is_enabled(crate::types::MACHINE_SHELL_ID));
        assert!(!crate::shell_assist::is_enabled("a1"));
        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn repo_terminal_is_plain_shell_at_requested_cwd_without_agent_wiring() {
        let (mgr, _events, ctl, dir) = build_with_observer(true);
        let repo_dir = dir.join("my-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let id = format!("{}1", crate::types::REPO_TERMINAL_PREFIX);
        let mut r = req(&id, None);
        r.cwd = Some(repo_dir.to_string_lossy().into_owned());
        r.personality_prompt = Some("should-be-ignored".into());
        mgr.create(r).unwrap();
        let env = ctl.spawned_env();
        // 캐릭터·에이전트 관찰·래퍼·안내문·셸 도우미를 모두 싣지 않는 순수 저장소 셸이다.
        for forbidden in [
            "AGENT_OFFICE_AGENT_ID",
            "AGENT_OFFICE_HOOK_URL",
            "AGENT_OFFICE_SETTINGS",
            "AGENT_OFFICE_PERSONA",
            "AGENT_OFFICE_OFFICE_PROMPT",
            "AGENT_OFFICE_CODEX_PERSONA",
            "AGENT_OFFICE_CODEX_WRITABLE_ROOTS",
            "AGENT_OFFICE_AGY_SESSION_START",
            "AGENT_OFFICE_PI_EXT",
            "AGENT_OFFICE_KILO_CONFIG",
        ] {
            assert!(env.iter().all(|(k, _)| k != forbidden), "unexpected {forbidden} in {env:?}");
        }
        assert_eq!(ctl.spawned_cwd(), repo_dir);
        assert!(crate::types::is_repo_terminal_id(&id));
        assert!(crate::types::is_side_session_id(&id));
        assert!(crate::types::is_characterless_id(&id));
        assert!(!crate::shell_assist::is_enabled(&id));
        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_env_omits_inbox_paths_without_app_data_or_task_cli() {
        let (mgr, _events, ctl, dir) = build_with_observer(false);
        mgr.create(req("a1", None)).unwrap();
        let env = ctl.spawned_env();
        assert!(env.contains(&("AGENT_OFFICE_AGENT_ID".into(), "a1".into())));
        assert!(env.iter().all(|(k, _)| {
            !matches!(k.as_str(), "AGENT_OFFICE_WORK_INBOX" | "AGENT_OFFICE_TASK" | "AGENT_OFFICE_MD" | "PATH")
        }));
        cleanup(&ctl, &dir);
    }

    // ---- Observer opt-in OFF skips wiring ----

    #[tokio::test]
    async fn create_with_hooks_disabled_skips_settings_file_and_hook_env() {
        // URL getter가 None을 주면(옵저버 opt-in OFF): --settings 파일을 쓰지
        // 않고, AGENT_OFFICE_SETTINGS/AGENT_OFFICE_HOOK_URL env도 없다.
        let (mgr, _events, ctl, dir) = build_with_observer(false);
        mgr.create(req("a1", None)).unwrap();

        // 훅 설정 파일이 안 쓰였다.
        assert!(
            !dir.exists() || std::fs::read_dir(&dir).unwrap().next().is_none(),
            "no settings file should be written when hooks are disabled"
        );
        // env에 훅 관련 키가 없다.
        let env = ctl.spawned_env();
        let keys: Vec<&str> = env.iter().map(|(k, _)| k.as_str()).collect();
        assert!(keys.contains(&"AGENT_OFFICE_SESSION"));
        assert!(!keys.contains(&"AGENT_OFFICE_SETTINGS"));
        assert!(!keys.contains(&"AGENT_OFFICE_HOOK_URL"));
        assert!(!keys.contains(&"ZDOTDIR"));

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_autostart_with_hooks_disabled_injects_plain_claude() {
        let (mgr, _events, ctl, dir) = build_with_observer(false);
        mgr.create(req("a1", Some(true))).unwrap();

        assert_eq!(
            ctl.writes_utf8(),
            "claude\r",
            "hooks-OFF autostart must inject a bare `claude` with no --settings"
        );

        cleanup(&ctl, &dir);
    }

    // ---- Task B: zsh ZDOTDIR shim wiring ----

    /// Like `build()`, but with an overridden `shell_resolver` so the test
    /// doesn't depend on the host's actual `$SHELL`.
    fn build_with_shell_resolver(
        resolver: Arc<
            dyn Fn(Option<&str>, &[CommandWrapperSpec]) -> shells::ResolvedShell + Send + Sync,
        >,
    ) -> (
        Arc<SessionManager>,
        Arc<RecordingEvents>,
        Arc<FakeControl>,
        PathBuf,
    ) {
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let dir = scratch_observer_dir();
        let observer = claude_observer(hub.clone(), dir.clone());
        let (fac, ctl) = FakePtyFactory::new();
        let mgr = Arc::new(
            SessionManager::new(
                Arc::new(fac),
                observer,
                reg,
                events.clone() as Arc<dyn AppEvents>,
                hub,
                Arc::new(|| Some("http://127.0.0.1:12345/hook".into())),
            )
            .with_shell_resolver(resolver),
        );
        (mgr, events, ctl, dir)
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn create_pushes_zdotdir_env_when_shell_resolver_returns_zsh() {
        let shim_dir = std::env::temp_dir().join(format!(
            "agent-office-manager-zdotdir-test-{}",
            Uuid::new_v4(),
        ));
        let shim_dir_for_resolver = shim_dir.clone();
        let (mgr, _events, ctl, dir) =
            build_with_shell_resolver(Arc::new(move |_selected, wrappers| {
                let path = crate::session::zsh_wrapper::write_observer_shim(
                    &shim_dir_for_resolver,
                    wrappers,
                )
                .unwrap();
                shells::ResolvedShell {
                    program: "/bin/zsh".to_string(),
                    args: vec!["-l".to_string(), "-i".to_string()],
                    extra_env: vec![("ZDOTDIR".into(), path.to_string_lossy().into_owned())],
                }
            }));
        mgr.create(req("a1", None)).unwrap();

        let env = ctl.spawned_env();
        let zdotdir = env
            .iter()
            .find(|(k, _)| k == "ZDOTDIR")
            .map(|(_, v)| v.clone())
            .expect("ZDOTDIR must be present in spawn env for a zsh session");
        assert!(
            PathBuf::from(&zdotdir).join(".zshrc").is_file(),
            "ZDOTDIR must point at a directory containing the written .zshrc shim: {zdotdir}"
        );

        cleanup(&ctl, &dir);
        let _ = std::fs::remove_dir_all(shim_dir);
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn create_does_not_push_zdotdir_env_for_non_zsh_shells() {
        let (mgr, _events, ctl, dir) =
            build_with_shell_resolver(Arc::new(|_selected, _wrappers| shells::ResolvedShell {
                program: "/bin/bash".to_string(),
                args: vec!["-l".to_string(), "-i".to_string()],
                extra_env: vec![],
            }));
        mgr.create(req("a1", None)).unwrap();

        let env = ctl.spawned_env();
        assert!(
            !env.iter().any(|(k, _)| k == "ZDOTDIR"),
            "ZDOTDIR must not be set for a non-zsh shell: {env:?}"
        );

        cleanup(&ctl, &dir);
    }

    // ---- cwd: leading `~` expansion ----

    #[tokio::test]
    async fn create_expands_leading_tilde_slash_in_cwd() {
        let (mgr, _events, ctl, dir) = build();
        mgr.create(req_with_cwd("a1", Some("~/some/dir".into())))
            .unwrap();

        assert_eq!(ctl.spawned_cwd(), format!("{}/some/dir", home_dir()));

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_opens_the_desk_instead_of_bare_tilde_or_home() {
        // 홈을 고르면(`~`·홈 경로) 에이전트가 홈 전체를 작업 폴더로 삼지 않게 캐릭터 책상에서 연다.
        for cwd in ["~".to_string(), home_dir()] {
            let (mgr, _events, ctl, dir) = build();
            mgr.create(req_with_cwd("a1", Some(cwd))).unwrap();

            let desk = std::path::Path::new(&desk_root()).join("a1");
            assert_eq!(ctl.spawned_cwd(), desk.to_string_lossy());
            assert!(desk.is_dir(), "책상 폴더를 만들어 둔다");

            cleanup(&ctl, &dir);
        }
    }

    #[tokio::test]
    async fn desk_folder_is_named_after_the_character_and_counts_as_no_repo() {
        let (mgr, _events, ctl, dir) = build();
        mgr.create_with_profile(
            req_with_cwd("a1", None),
            crate::session_events::types::AgentEventProfile { name: " 에이다/2:β ".into(), role: None },
        )
        .unwrap();

        let desk = ctl.spawned_cwd();
        assert_eq!(desk, std::path::Path::new(&desk_root()).join("에이다_2_β").to_string_lossy());
        assert!(is_no_repo_dir(&desk) && is_no_repo_dir(&home_dir()) && is_no_repo_dir(&desk_root()));
        assert!(!is_no_repo_dir(&format!("{desk}/sub")), "책상 안 하위 폴더는 저장소일 수 있다");
        assert_eq!(mgr.repo_key_of("a1"), None);
        assert_eq!(desk_dir("..", "id-x"), std::path::Path::new(&desk_root()).join("id-x").to_string_lossy(), "이름이 비면 id");

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_does_not_expand_tilde_user_form() {
        // `~someuser/dir` is left untouched -- only bare `~` and `~/...` expand.
        let (mgr, _events, ctl, dir) = build();
        mgr.create(req_with_cwd("a1", Some("~someuser/dir".into())))
            .unwrap();

        assert_eq!(ctl.spawned_cwd(), "~someuser/dir");

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_passes_through_absolute_cwd_unchanged() {
        let (mgr, _events, ctl, dir) = build();
        mgr.create(req_with_cwd("a1", Some("/abs/path".into())))
            .unwrap();

        assert_eq!(ctl.spawned_cwd(), "/abs/path");

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_defaults_cwd_to_the_desk_when_omitted() {
        let (mgr, _events, ctl, dir) = build();
        mgr.create(req_with_cwd("a1", None)).unwrap();

        assert_eq!(ctl.spawned_cwd(), std::path::Path::new(&desk_root()).join("a1").to_string_lossy());

        cleanup(&ctl, &dir);
    }

    // ---- same agentId reuse ----

    #[tokio::test]
    async fn create_reuses_existing_session_for_same_agent_id_while_alive() {
        let (mgr, events, ctl, dir) = build();
        let first = mgr.create(req("a1", Some(false))).unwrap();
        // A 2nd real spawn would panic (FakePtyFactory allows exactly one
        // spawn), so a successful reuse call here proves no new PTY was made.
        let second = mgr.create(req("a1", Some(false))).unwrap();

        assert_eq!(first.session_id, second.session_id);
        assert_eq!(second.state, SessionState::Running);
        assert_eq!(
            events.states(),
            vec![SessionState::Starting, SessionState::Running],
            "reuse must not re-run the Starting/Running pipeline"
        );

        cleanup(&ctl, &dir);
    }

    // ---- dispose -> Disposed, bookkeeping removed ----

    #[tokio::test]
    async fn dispose_kills_pty_and_on_exit_transitions_to_disposed_and_removes_bookkeeping() {
        let (mgr, events, ctl, dir) = build();
        let created = mgr.create(req("a1", Some(false))).unwrap();
        let settings = dir.join(format!("{}.settings.json", created.session_id));
        assert!(
            settings.exists(),
            "settings file should exist while running"
        );

        mgr.dispose("a1");
        assert_eq!(ctl.kill_count(), 1, "dispose must call PtyControl::kill");
        assert!(
            !settings.exists(),
            "dispose must remove observer cleanup paths"
        );

        ctl.fire_exit(0);
        wait_for(|| events.states().len() == 3).await;

        let last = events.last_state();
        assert_eq!(last.state, SessionState::Disposed);
        assert!(
            last.exit.as_ref().unwrap().intentional,
            "kill-triggered exit must be intentional"
        );

        assert_eq!(
            mgr.session_id_for("a1"),
            None,
            "agentId must be removed from the sessions map"
        );
        assert_eq!(
            mgr.registry.resolve_agent(&created.session_id),
            None,
            "Disposed session must be removed from the registry (E8: later hooks are discarded)"
        );
        assert!(
            !settings.exists(),
            "intentional exit cleanup must remain idempotent"
        );

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn dispose_all_kills_every_live_session() {
        let (mgr, events, ctl, dir) = build();
        mgr.create(req("a1", Some(false))).unwrap();

        mgr.dispose_all();

        assert_eq!(ctl.kill_count(), 1);
        ctl.fire_exit(0);
        wait_for(|| events.states().last() == Some(&SessionState::Disposed)).await;
        cleanup(&ctl, &dir);
    }

    // ---- 세션 핸드오프 회귀: handed_off ----
    //
    // 실제 UDS/sessiond 왕복은 sessiond::protocol/daemon/client 유닛 테스트가
    // 커버한다. 여기서는 핸드오프가 "성공했다고 치고" 세션에 handed_off를
    // 직접 세팅해(Fake에는 handoff/reader_interrupt가 애초에 없으므로
    // handoff_one 자체는 구동할 수 없다 -- private 필드에 직접 접근하는 이
    // 시뮬레이션이 Fake의 handoff 시뮬레이션 훅이다) 그
    // 이후 dispose_all/on_exit이 정말로 손을 떼는지만 검증한다.

    #[tokio::test]
    async fn handed_off_session_is_skipped_by_dispose_all_and_on_exit() {
        let (mgr, events, ctl, dir) = build();
        mgr.create(req("a1", Some(false))).unwrap();
        let states_before = events.states().len();

        {
            let sess = mgr.find("a1").expect("session must exist right after create");
            sess.handed_off.store(true, Ordering::SeqCst);
        }

        mgr.dispose_all();
        assert_eq!(
            ctl.kill_count(),
            0,
            "dispose_all must not kill a handed-off session"
        );
        assert!(
            std::fs::read_dir(&dir)
                .map(|mut entries| entries.next().is_some())
                .unwrap_or(false),
            "dispose_all must not remove a handed-off session's cleanup_paths"
        );

        // wait 스레드가 나중에 완주해도(on_exit 진입) 상태 전이가 없어야 한다.
        ctl.fire_exit(0);
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        assert_eq!(
            events.states().len(),
            states_before,
            "on_exit must not emit a state transition for a handed-off session"
        );

        // 세션은 맵에 그대로 남는다 -- 제거는 handoff_one의 성공 경로 책임이지
        // dispose_all/on_exit의 책임이 아니다.
        assert!(mgr.find("a1").is_some());

        ctl.close_output();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn handoff_all_discards_task_chats_and_leaves_characters() {
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let dir = scratch_observer_dir();
        let factory = Arc::new(MultiFakePtyFactory::new());
        let mgr = Arc::new(SessionManager::new(
            factory.clone(),
            claude_observer(hub.clone(), dir.clone()),
            reg,
            events.clone() as Arc<dyn AppEvents>,
            hub,
            Arc::new(|| None),
        ));
        mgr.create(req("a1", Some(false))).unwrap();
        mgr.create(CreateSessionRequest { task_chat: true, ..req("task-chat-t1", Some(false)) }).unwrap();
        mgr.create(req("discuss-d1.a1", Some(false))).unwrap();
        let controls = factory.controls();

        // app_data_dir이 없어 캐릭터 세션은 넘기지 못하지만(0), 대화·토의 세션은 그래도 버린다.
        assert_eq!(mgr.handoff_all(&std::collections::HashMap::new()), 0);
        assert_eq!(controls[0].kill_count(), 0, "캐릭터 세션은 건드리지 않는다");
        assert_eq!(controls[1].kill_count(), 1, "대화 세션은 버린다");
        assert_eq!(controls[2].kill_count(), 1, "토의 세션은 버린다");
        controls[1].fire_exit(0);
        controls[2].fire_exit(0);
        wait_for(|| mgr.find("task-chat-t1").is_none() && mgr.find("discuss-d1.a1").is_none()).await;
        assert!(mgr.find("a1").is_some());

        for control in &controls {
            control.close_output();
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn dispose_ignores_handed_off_session_directly() {
        let (mgr, _events, ctl, dir) = build();
        mgr.create(req("a1", Some(false))).unwrap();
        mgr.find("a1").unwrap().handed_off.store(true, Ordering::SeqCst);

        mgr.dispose("a1");

        assert_eq!(ctl.kill_count(), 0, "dispose() must skip a handed-off session");
        cleanup(&ctl, &dir);
    }

    // ---- write/resize: Running guard ----

    #[tokio::test]
    async fn session_bound_input_rejects_stale_identity_and_exited_session() {
        let (mgr, events, ctl, dir) = build();
        let created = mgr.create(req("a1", Some(false))).unwrap();
        assert!(!mgr.write_input_for_session("a1", "old-session", "stale"));
        assert!(ctl.writes_utf8().is_empty());
        assert!(mgr.write_input_for_session("a1", &created.session_id, "current"));
        assert_eq!(ctl.writes_utf8(), "current");
        ctl.fire_exit(0);
        wait_for(|| events.states().len() == 3).await;
        assert!(!mgr.write_input_for_session("a1", &created.session_id, "late"));
        assert!(!mgr.write_input_for_session("missing", &created.session_id, "missing"));
        assert_eq!(ctl.writes_utf8(), "current");
        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn write_input_and_resize_apply_while_running() {
        let (mgr, _events, ctl, dir) = build();
        mgr.create(req("a1", Some(false))).unwrap();

        mgr.write_input("a1", "echo hi\n");
        mgr.resize("a1", 120, 40);

        assert_eq!(ctl.writes_utf8(), "echo hi\n");
        assert_eq!(ctl.resize_calls(), vec![(120, 40)]);

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn write_input_and_resize_are_noop_once_session_has_exited() {
        let (mgr, events, ctl, dir) = build();
        mgr.create(req("a1", Some(false))).unwrap();

        ctl.fire_exit(2);
        wait_for(|| events.states().len() == 3).await;

        mgr.write_input("a1", "should not appear");
        mgr.resize("a1", 10, 10);

        assert_eq!(ctl.writes_utf8(), "", "write after exit must be a no-op");
        assert!(
            ctl.resize_calls().is_empty(),
            "resize after exit must be a no-op"
        );

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn write_input_and_resize_on_unknown_agent_do_not_panic() {
        let (mgr, _events, ctl, dir) = build();
        mgr.write_input("ghost", "x");
        mgr.resize("ghost", 1, 1);
        cleanup(&ctl, &dir);
    }

    // ---- 패닉 격리: 세션 계층은 한 번의 패닉으로 벽돌이 되면 안 된다 ----

    /// create()가 observer 설정 파일을 쓴 뒤 어떤 이유로든(스폰 내부 패닉 포함)
    /// 완주하지 못하면 파일이 정리돼야 한다.
    #[tokio::test]
    async fn create_cleans_up_observer_plan_even_when_spawn_panics() {
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let dir = scratch_observer_dir();
        let observer = claude_observer(hub.clone(), dir.clone());
        let mgr = Arc::new(SessionManager::new(
            Arc::new(crate::session::pty_factory::fake::PanickingPtyFactory),
            observer,
            reg,
            events.clone() as Arc<dyn AppEvents>,
            hub,
            Arc::new(|| Some("http://127.0.0.1:12345/hook".into())),
        ));

        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            mgr.create(req("a1", Some(false)))
        }));
        assert!(
            result.is_err(),
            "spawn panic must propagate (converted at the command layer)"
        );

        let leftover = std::fs::read_dir(&dir).map(|d| d.count()).unwrap_or(0);
        assert_eq!(
            leftover, 0,
            "observer cleanup file must be removed on the panic/unwind path too"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 2026-07-11 실사용 "터미널 영구 고착" 재현(메커니즘 검증): 출력 채널
    /// 콜백이 패닉하면(웹뷰 측 전송 실패의 대역) 그 패닉이
    ///   pump(emit, channel 락 보유 중 패닉 → channel 뮤텍스 poison)
    ///   → detach_output(sinks 락 보유 중 channel.lock() unwrap 패닉 → sinks poison)
    ///   → 이후 모든 create()가 sink_for의 sinks.lock()에서 패닉
    /// 으로 전파되어, 훅 설정 파일만 쓰고(누적 잔존) 세션은 맵에 못 들어가며
    /// invoke는 영원히 미해결 — 앱 재시작 전까지 어떤 에이전트도 터미널을 못
    /// 띄우는 실사고 시그니처와 일치한다. 세션 계층은 채널 패닉 한 번에
    /// 오염되지 말아야 한다: 이후의 detach/create는 정상 동작해야 한다.
    #[tokio::test]
    async fn session_layer_survives_a_panicking_output_channel() {
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let dir = scratch_observer_dir();
        let observer = claude_observer(hub.clone(), dir.clone());
        let factory = Arc::new(MultiFakePtyFactory::new());
        let mgr = Arc::new(SessionManager::new(
            factory.clone(),
            observer,
            reg,
            events.clone() as Arc<dyn AppEvents>,
            hub,
            Arc::new(|| Some("http://127.0.0.1:12345/hook".into())),
        ));

        // 패닉하는 채널을 먼저 attach — 첫 emit(ch.send)에서 pump가 죽는다.
        let bad: Channel<OutputChunk> = Channel::new(|_| panic!("simulated channel-send failure"));
        mgr.attach_output("a1", bad);

        mgr.create(req("a1", Some(false)))
            .expect("first create succeeds");
        let ctl1 = factory.controls()[0].clone();
        ctl1.push_output(b"trigger-pump-panic");

        // pump가 emit 중 패닉할 시간을 준다(16ms flush 윈도 + 여유).
        tokio::time::sleep(Duration::from_millis(200)).await;

        // 실사고 경로 그대로: 프론트의 unsubscribe_output → detach_output.
        // (수정 전: channel 뮤텍스 poison → 여기서 sinks 락 보유 중 패닉)
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| mgr.detach_output("a1")));

        // 재시작 시나리오: dispose 후 재생성. 세션 계층이 오염됐다면 여기서
        // 패닉(= invoke 영구 미해결 = 터미널 영구 고착)한다.
        mgr.dispose("a1");
        let second = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            mgr.create(req("a1", Some(false)))
        }));
        assert!(
            second.is_ok(),
            "create() must survive a prior channel panic — a single panicking \
             channel callback must never brick session creation for the rest of the app run"
        );
        second
            .unwrap()
            .expect("recreate after channel panic should return Ok");

        // 멀쩡한 채널로 재구독하면 새 세션 출력도 정상 수신돼야 한다.
        let (good, captured) = recording_channel();
        let reattach = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            mgr.attach_output("a1", good)
        }));
        assert!(
            reattach.is_ok(),
            "attach_output must survive after the cascade"
        );
        let ctl2 = factory.controls()[1].clone();
        ctl2.push_output(b"recovered-output");
        wait_for(|| captured.lock().contains("recovered-output")).await;

        ctl1.close_output();
        ctl2.close_output();
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ---- agentId-keyed output sinks (pending attach + recreate reuse) ----

    /// A `tauri::ipc::Channel<OutputChunk>` that accumulates every emitted
    /// `data` string into a shared buffer (no Tauri runtime needed — `Channel`
    /// just wraps a callback).
    fn recording_channel() -> (Channel<OutputChunk>, Arc<Mutex<String>>) {
        let sink = Arc::new(Mutex::new(String::new()));
        let sink_for_cb = sink.clone();
        let channel = Channel::new(move |body| {
            if let InvokeResponseBody::Json(s) = body {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) {
                    if let Some(data) = v.get("data").and_then(|d| d.as_str()) {
                        sink_for_cb.lock().push_str(data);
                    }
                }
            }
            Ok(())
        });
        (channel, sink)
    }

    #[tokio::test]
    async fn attach_before_create_delivers_output_once_the_session_starts() {
        // A channel attached BEFORE any session exists (pending attach) must
        // be honored by the session create() later binds to that agentId.
        let (mgr, _events, ctl, dir) = build();
        let (channel, captured) = recording_channel();

        // No session yet for "a1" — attach creates a pending sink.
        assert_eq!(mgr.session_id_for("a1"), None);
        mgr.attach_output("a1", channel);

        mgr.create(req("a1", Some(false))).unwrap();
        ctl.push_output(b"hello-pending");

        wait_for(|| captured.lock().contains("hello-pending")).await;

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn recreating_a_session_for_the_same_agent_reuses_the_attached_channel() {
        // Multi-spawn fake: the same agentId spawns two PTYs over its life.
        // The channel is attached once; after the first session Exits and a
        // new one is created, output must still flow to that same channel with
        // NO re-subscribe from the renderer.
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let dir = scratch_observer_dir();
        let observer = claude_observer(hub.clone(), dir.clone());
        let factory = Arc::new(MultiFakePtyFactory::new());
        let mgr = Arc::new(SessionManager::new(
            factory.clone(),
            observer,
            reg,
            events.clone() as Arc<dyn AppEvents>,
            hub,
            Arc::new(|| Some("http://127.0.0.1:12345/hook".into())),
        ));

        let (channel, captured) = recording_channel();
        mgr.attach_output("a1", channel); // subscribe once, before anything

        // First session.
        mgr.create(req("a1", Some(false))).unwrap();
        let ctl1 = factory.controls()[0].clone();
        ctl1.push_output(b"from-first;");
        wait_for(|| captured.lock().contains("from-first;")).await;

        // Unexpected exit -> Exited (session kept for restart).
        ctl1.fire_exit(1);
        wait_for(|| events.states().contains(&SessionState::Exited)).await;
        ctl1.close_output(); // let the first pump wind down

        // Recreate for the same agentId (a genuine 2nd spawn).
        mgr.create(req("a1", Some(false))).unwrap();
        let ctl2 = factory.controls()[1].clone();
        ctl2.push_output(b"from-second");

        // Same channel receives the new session's output — no re-attach.
        wait_for(|| captured.lock().contains("from-second")).await;

        ctl2.close_output();
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ---- 재시작 레이스: dispose 직후 create (PowerShell 회귀) ----

    #[tokio::test]
    async fn reviewed_session_is_replaced_only_after_a_successful_spawn() {
        #[derive(Default)]
        struct Factory(MultiFakePtyFactory);
        impl PtyFactory for Factory {
            fn spawn(&self, opts: PtySpawnOptions) -> std::io::Result<SpawnedPty> {
                if opts.cwd == "/missing-root" {
                    return Err(std::io::Error::other("replacement spawn failed"));
                }
                self.0.spawn(opts)
            }
        }

        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone());
        let observer = Arc::new(ObserverRuntime::new(hub.clone(), vec![]));
        let factory = Arc::new(Factory::default());
        let mgr = Arc::new(SessionManager::new(
            factory.clone(), observer, reg.clone(), events.clone(), hub, Arc::new(|| None),
        ));
        let (channel, captured) = recording_channel();
        mgr.attach_output("a1", channel);
        let first = mgr.create(req("a1", Some(false))).unwrap();
        let old = factory.0.controls()[0].clone();
        let profile = AgentEventProfile { name: "a1".into(), role: None };

        let mut bad = req("a1", Some(false));
        bad.cwd = Some("/missing-root".into());
        let result = mgr.create_or_replace(bad, profile.clone(), Some(&first.session_id));
        assert_eq!(result.unwrap_err(), "replacement spawn failed");
        assert_eq!(mgr.session_id_for("a1"), Some(first.session_id.clone()));
        assert_eq!(old.kill_count(), 0);
        assert!(!events.states().contains(&SessionState::Disposed));
        old.push_output(b"original prompt");
        wait_for(|| captured.lock().contains("original prompt")).await;

        let stale = mgr.create_or_replace(req("a1", Some(false)), profile.clone(), Some("other"));
        assert_eq!(stale.unwrap_err(), "session-replacement-changed");
        let next = mgr.create_or_replace(req("a1", Some(false)), profile, Some(&first.session_id)).unwrap();
        assert_eq!(old.kill_count(), 1);
        assert_ne!(next.session_id, first.session_id);
        assert_eq!(next.state, SessionState::Running);
        assert_eq!(mgr.session_id_for("a1"), Some(next.session_id));
        assert_eq!(events.states(), vec![
            SessionState::Starting, SessionState::Running, SessionState::Disposed,
            SessionState::Starting, SessionState::Running,
        ]);

        let new = factory.0.controls()[1].clone();
        use crate::session::output_batcher::FlushSink;
        let output = mgr.sink_for("a1");
        output.emit(OutputChunk {
            session_id: first.session_id.clone(), agent_id: "a1".into(),
            data: "late output from old PTY".into(), frames: 1, seq: 1, bytes: 24,
        });
        old.close_output();
        new.push_output(b"replacement prompt");
        wait_for(|| captured.lock().contains("replacement prompt")).await;
        assert!(captured.lock().contains("\x18\x1bcreplacement prompt"));
        assert!(!captured.lock().contains("late output from old PTY"));
        old.fire_exit(0);
        wait_for(|| reg.resolve_agent(&first.session_id).is_none()).await;
        new.fire_exit(0);
        new.close_output();
    }

    /// Windows/PowerShell 재시작 회귀. 증상: 첫 재시작은 세션을 종료만 하고 새
    /// 세션을 못 띄워, 한 번 더 재시작해야 떴다. 원인: dispose가 kill을 요청해도
    /// 프로세스 reap(→ on_exit)이 느린 플랫폼에서는 create의 재사용 가드가 아직
    /// Running으로 남은 "죽어가는 세션"을 재사용해버렸다. dispose로 kill이 요청된
    /// 세션은 곧 사라질 예정이므로 재사용하지 말고 새 PTY를 띄워야 한다.
    #[tokio::test]
    async fn recreate_after_dispose_before_reap_spawns_fresh_session_not_reuse() {
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let dir = scratch_observer_dir();
        let observer = claude_observer(hub.clone(), dir.clone());
        let factory = Arc::new(MultiFakePtyFactory::new());
        let mgr = Arc::new(SessionManager::new(
            factory.clone(),
            observer,
            reg,
            events.clone() as Arc<dyn AppEvents>,
            hub,
            Arc::new(|| Some("http://127.0.0.1:12345/hook".into())),
        ));

        let first = mgr.create(req("a1", Some(false))).unwrap();

        // dispose: kill 요청(kill_requested=true) — 단, fire_exit는 하지 않는다.
        // 즉 프로세스가 아직 reap되지 않아 on_exit이 실행되기 전 상태(세션은
        // 맵에 Running으로 남아 있음)를 재현한다.
        mgr.dispose("a1");

        let second = mgr.create(req("a1", Some(false))).unwrap();

        assert_ne!(
            first.session_id, second.session_id,
            "kill이 요청된(죽어가는) 세션을 재사용하면 안 된다 — 새 세션을 만들어야 한다"
        );
        assert_eq!(
            factory.controls().len(),
            2,
            "재시작 시 새 PTY가 spawn돼야 한다"
        );
        assert_eq!(
            mgr.session_id_for("a1"),
            Some(second.session_id.clone()),
            "agentId는 새 세션으로 resolve돼야 한다"
        );

        // cleanup: 두 세션 다 reap + 리더 종료.
        for c in factory.controls() {
            c.fire_exit(0);
            c.close_output();
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 재시작 레이스의 반대 순서(macOS처럼 reap이 빠른 플랫폼): dispose 후
    /// on_exit(Disposed)이 다음 create보다 **먼저** 완주한 경우에도, agentId에
    /// 붙어 있던 출력 채널은 살아남아 새 세션의 출력을 받아야 한다.
    ///
    /// 2026-07-11 실사용 "터미널이 재시작해도 영구히 안 뜸" 근본 원인:
    /// on_exit(Disposed, is_current)가 맵 엔트리와 함께 **sink까지 제거**해
    /// 프론트가 attach해 둔 채널이 고아가 됐다. 이후 create는 채널 없는 새
    /// sink를 만들고, 프론트(사운드 매니저가 onData를 상시 구독해 재시작 중
    /// 재구독 IPC가 없음)는 끊긴 걸 모른 채 고아 sink에 붙어 있어 — 이후 몇
    /// 번을 재시작해도 터미널이 blank(앱 재시작 전까지). sink는 설계상
    /// "세션 수명과 독립"(agentId 키)이므로 세션 수명 이벤트인 on_exit이
    /// 지워서는 안 된다. (실 PTY 병렬 부하에서
    /// real_shell_restart_mash_never_wedges_and_never_leaks_hook_files로도 재현.)
    #[tokio::test]
    async fn restart_where_on_exit_wins_the_race_keeps_the_attached_channel() {
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let dir = scratch_observer_dir();
        let observer = claude_observer(hub.clone(), dir.clone());
        let factory = Arc::new(MultiFakePtyFactory::new());
        let mgr = Arc::new(SessionManager::new(
            factory.clone(),
            observer,
            reg,
            events.clone() as Arc<dyn AppEvents>,
            hub,
            Arc::new(|| Some("http://127.0.0.1:12345/hook".into())),
        ));

        let (channel, captured) = recording_channel();
        mgr.attach_output("a1", channel); // 프론트: 부팅 시 1회 구독, 이후 재구독 없음

        mgr.create(req("a1", Some(false))).unwrap();
        let ctl1 = factory.controls()[0].clone();

        // 재시작 ①: dispose → (macOS: reap이 빨라) on_exit(Disposed)이 다음
        // create보다 먼저 완주한다.
        mgr.dispose("a1");
        ctl1.fire_exit(0);
        wait_for(|| events.states().contains(&SessionState::Disposed)).await;
        ctl1.close_output();

        // 재시작 ④: 새 세션 생성 — 처음 attach한 채널이 그대로 출력을 받아야 한다.
        mgr.create(req("a1", Some(false))).unwrap();
        let ctl2 = factory.controls()[1].clone();
        ctl2.push_output(b"after-fast-reap-restart");

        wait_for(|| captured.lock().contains("after-fast-reap-restart")).await;

        ctl2.close_output();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 위 재시작 레이스의 후속: 뒤늦게 옛 세션이 reap돼 on_exit이 돌아도, 이미
    /// 슬롯을 차지한 새 세션의 맵 엔트리·sink·출력 채널을 오염(evict)시키면 안 된다.
    /// (on_exit은 자신이 여전히 해당 agentId의 현재 세션일 때만 맵/sink/이벤트를
    /// 건드리는 identity 가드를 가진다.)
    #[tokio::test]
    async fn stale_on_exit_after_recreate_does_not_evict_replacement() {
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let dir = scratch_observer_dir();
        let observer = claude_observer(hub.clone(), dir.clone());
        let factory = Arc::new(MultiFakePtyFactory::new());
        let mgr = Arc::new(SessionManager::new(
            factory.clone(),
            observer,
            reg,
            events.clone() as Arc<dyn AppEvents>,
            hub,
            Arc::new(|| Some("http://127.0.0.1:12345/hook".into())),
        ));

        let (channel, captured) = recording_channel();
        mgr.attach_output("a1", channel); // 세션 수명과 독립인 agentId 채널.

        let first = mgr.create(req("a1", Some(false))).unwrap();
        mgr.dispose("a1"); // kill 요청, 아직 미reap.
        let second = mgr.create(req("a1", Some(false))).unwrap();
        let ctl1 = factory.controls()[0].clone();
        let ctl2 = factory.controls()[1].clone();

        // 옛 세션 뒤늦게 reap → on_exit(옛)이 실행된다. Disposed 경로이므로
        // 레지스트리에서 옛 session_id가 제거되는 것을 on_exit 완료 신호로 쓴다.
        ctl1.fire_exit(0);
        wait_for(|| mgr.registry.resolve_agent(&first.session_id).is_none()).await;

        // on_exit(옛)이 새 세션을 evict하지 않았다.
        assert_eq!(
            mgr.session_id_for("a1"),
            Some(second.session_id.clone()),
            "교체된 옛 세션의 on_exit이 새 세션의 맵 엔트리를 지우면 안 된다"
        );
        // 그리고 새 세션의 출력이 여전히 같은 채널로 흐른다(sink가 제거되지 않았다).
        ctl2.push_output(b"after-restart");
        wait_for(|| captured.lock().contains("after-restart")).await;

        assert_ne!(first.session_id, second.session_id);

        ctl2.fire_exit(0);
        ctl1.close_output();
        ctl2.close_output();
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ---- create() Running transition is a compare-and-set ----

    /// AppEvents wrapper that deterministically simulates the resurrection
    /// race: the instant create() emits `Starting` (synchronously, on create's
    /// own thread, right before the post-spawn transition), it flips the
    /// session's state to `Exited` — exactly as if the wait thread's on_exit
    /// had already won. create()'s transition must then see "not Starting" and
    /// skip the Running write (CAS). Without the fix it unconditionally sets
    /// Running, resurrecting the dead session.
    struct ExitDuringStarting {
        inner: Arc<RecordingEvents>,
        mgr: std::sync::OnceLock<std::sync::Weak<SessionManager>>,
        fired: AtomicBool,
    }
    impl AppEvents for ExitDuringStarting {
        fn session_state(&self, ev: &SessionStateEvent) {
            self.inner.session_state(ev);
            if ev.state == SessionState::Starting && !self.fired.swap(true, Ordering::SeqCst) {
                if let Some(mgr) = self.mgr.get().and_then(|w| w.upgrade()) {
                    if let Some(s) = mgr.find(&ev.agent_id) {
                        *s.state.lock() = SessionState::Exited;
                    }
                }
            }
        }
        fn notification_new(&self, ev: &NotificationEvent) {
            self.inner.notification_new(ev);
        }
        fn notification_cleared(&self, agent_id: &str, ids: &[String]) {
            self.inner.notification_cleared(agent_id, ids);
        }
        fn activity_event(&self, ev: &ActivityEvent) {
            self.inner.activity_event(ev);
        }
    }

    #[tokio::test]
    async fn running_transition_does_not_overwrite_a_session_already_exited() {
        let inner = Arc::new(RecordingEvents::default());
        let events = Arc::new(ExitDuringStarting {
            inner: inner.clone(),
            mgr: std::sync::OnceLock::new(),
            fired: AtomicBool::new(false),
        });
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let dir = scratch_observer_dir();
        let observer = claude_observer(hub.clone(), dir.clone());
        let (fac, ctl) = FakePtyFactory::new();
        let mgr = Arc::new(SessionManager::new(
            Arc::new(fac),
            observer,
            reg,
            events.clone() as Arc<dyn AppEvents>,
            hub,
            Arc::new(|| Some("http://127.0.0.1:12345/hook".into())),
        ));
        events.mgr.set(Arc::downgrade(&mgr)).ok();

        // During the Starting emit, `events` flips the session to Exited; the
        // CAS transition must then skip Running.
        let created = mgr.create(req("a1", Some(false))).unwrap();

        assert_eq!(
            created.state,
            SessionState::Exited,
            "create() must not resurrect a session that exited during Starting"
        );
        assert_eq!(
            mgr.find("a1").map(|s| *s.state.lock()),
            Some(SessionState::Exited),
            "session state must stay Exited, never overwritten to Running"
        );
        // No Running was ever emitted (the transition was skipped).
        assert!(
            !inner.states().contains(&SessionState::Running),
            "Running must never be emitted after the session already Exited: {:?}",
            inner.states()
        );

        cleanup(&ctl, &dir);
    }

    // ---- settings-file cleanup on unexpected exit & spawn failure ----

    #[tokio::test]
    async fn unexpected_exit_cleans_up_the_settings_file() {
        let (mgr, events, ctl, dir) = build();
        let created = mgr.create(req("a1", Some(false))).unwrap();
        let settings = dir.join(format!("{}.settings.json", created.session_id));
        assert!(
            settings.exists(),
            "settings file should exist while running"
        );

        ctl.fire_exit(1); // unexpected -> Exited
        wait_for(|| events.states().contains(&SessionState::Exited)).await;
        wait_for(|| !settings.exists()).await;

        assert!(
            !settings.exists(),
            "unexpected exit must clean up the settings file"
        );
        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn spawn_failure_cleans_up_the_settings_file_it_pre_wrote() {
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let dir = scratch_observer_dir();
        let observer = claude_observer(hub.clone(), dir.clone());
        let mgr = Arc::new(SessionManager::new(
            Arc::new(AlwaysFailPtyFactory),
            observer,
            reg,
            events.clone() as Arc<dyn AppEvents>,
            hub,
            Arc::new(|| Some("http://127.0.0.1:12345/hook".into())),
        ));

        let result = mgr.create(req("a1", Some(false)));
        assert!(result.is_err(), "spawn must fail with AlwaysFailPtyFactory");
        assert!(
            events.session_starts().is_empty(),
            "a failed spawn must not emit session_started"
        );

        // The --settings file write() happens before spawn(); on spawn failure
        // it must be cleaned up, leaving no leftover in the hook dir.
        let leftovers = std::fs::read_dir(&dir).map(|rd| rd.count()).unwrap_or(0);
        assert_eq!(
            leftovers, 0,
            "spawn failure must not leak the pre-written settings file"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    // ---- shell selection: resolver receives selected id + wrapper specs, extra_env is spliced into spawn env ----

    /// What a recording resolver captured from its one call.
    struct RecordedResolverCall {
        selected: Option<String>,
        wrappers: Vec<String>,
        /// 래퍼 스펙 원본(가드/prefix까지 검사해야 하는 테스트용).
        specs: Vec<CommandWrapperSpec>,
    }

    /// Builds a `shell_resolver` that copies the selected id and wrapper names
    /// into `captured` (owned, so it outlives the borrowed inputs)
    /// and always resolves to a fixed, harmless `ResolvedShell` carrying
    /// `extra_env` so both concerns (request plumbing + env splicing) can be
    /// asserted from the same fixture.
    fn recording_resolver(
        captured: Arc<Mutex<Option<RecordedResolverCall>>>,
        extra_env: Vec<(String, String)>,
    ) -> Arc<dyn Fn(Option<&str>, &[CommandWrapperSpec]) -> shells::ResolvedShell + Send + Sync>
    {
        Arc::new(move |selected, wrappers| {
            *captured.lock() = Some(RecordedResolverCall {
                selected: selected.map(str::to_owned),
                wrappers: wrappers
                    .iter()
                    .map(|wrapper| wrapper.command.clone())
                    .collect(),
                specs: wrappers.to_vec(),
            });
            shells::ResolvedShell {
                program: "/bin/sh".to_string(),
                args: vec![],
                extra_env: extra_env.clone(),
            }
        })
    }

    /// Like `build_with_shell_resolver`, but lets the caller choose whether
    /// observation is enabled so wrapped/unwrapped variants share one fixture.
    fn build_with_shell_resolver_and_observation(
        resolver: Arc<
            dyn Fn(Option<&str>, &[CommandWrapperSpec]) -> shells::ResolvedShell + Send + Sync,
        >,
        enabled: bool,
    ) -> (
        Arc<SessionManager>,
        Arc<RecordingEvents>,
        Arc<FakeControl>,
        PathBuf,
    ) {
        let events = Arc::new(RecordingEvents::default());
        let reg = registry();
        let hub = hub_for(reg.clone(), events.clone() as Arc<dyn AppEvents>);
        let dir = scratch_observer_dir();
        let observer = claude_observer(hub.clone(), dir.clone());
        let (fac, ctl) = FakePtyFactory::new();
        let endpoint = enabled.then(|| "http://127.0.0.1:12345/hook".to_string());
        let mgr = Arc::new(
            SessionManager::new(
                Arc::new(fac),
                observer,
                reg,
                events.clone() as Arc<dyn AppEvents>,
                hub,
                Arc::new(move || endpoint.clone()),
            )
            .with_shell_resolver(resolver),
        );
        (mgr, events, ctl, dir)
    }

    #[tokio::test]
    async fn create_passes_selected_shell_and_observer_wrappers_to_resolver() {
        let captured = Arc::new(Mutex::new(None));
        let resolver = recording_resolver(captured.clone(), vec![]);
        let (mgr, _events, ctl, dir) = build_with_shell_resolver(resolver);

        mgr.create(req_with_shell("a1", Some("git-bash".to_string())))
            .unwrap();

        let rec = captured.lock();
        let rec = rec.as_ref().expect("resolver must have been called");
        assert_eq!(rec.selected.as_deref(), Some("git-bash"));
        assert_eq!(rec.wrappers, vec!["claude", "pi", "kilo", "kilocode", "agy"]);

        cleanup(&ctl, &dir);
    }

    /// `pi -e <없는 경로>`는 경고가 아니라 하드 실패다("Extension path does not
    /// exist" 후 즉시 종료, pi v0.84.2 실측). 확장 파일은 OS temp에 있어 장수
    /// 세션에서 청소될 수 있으므로, claude와 같은 파일-부재 강등 가드가 붙어
    /// 있어야 pi가 관찰만 포기하고 정상 실행된다.
    #[tokio::test]
    async fn pi_wrapper_degrades_to_unobserved_when_the_extension_file_is_missing() {
        let captured = Arc::new(Mutex::new(None));
        let resolver = recording_resolver(captured.clone(), vec![]);
        let (mgr, _events, ctl, dir) = build_with_shell_resolver(resolver);

        mgr.create(req("a1", None)).unwrap();

        let rec = captured.lock();
        let rec = rec.as_ref().expect("resolver must have been called");
        let pi = rec
            .specs
            .iter()
            .find(|spec| spec.command == "pi")
            .expect("pi wrapper must be planned when hooks are ON");
        assert_eq!(
            pi.skip_prefix_if_env_file_missing.as_deref(),
            Some("AGENT_OFFICE_PI_EXT"),
        );
        assert_eq!(
            pi.prefix_args,
            vec![
                WrapperArg::Literal("-e".into()),
                WrapperArg::Env("AGENT_OFFICE_PI_EXT".into()),
            ],
        );

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_passes_no_wrappers_to_resolver_when_observer_disabled() {
        let captured = Arc::new(Mutex::new(None));
        let resolver = recording_resolver(captured.clone(), vec![]);
        let (mgr, _events, ctl, dir) = build_with_shell_resolver_and_observation(resolver, false);

        mgr.create(req_with_shell("a1", Some("git-bash".to_string())))
            .unwrap();

        let rec = captured.lock();
        let rec = rec.as_ref().expect("resolver must have been called");
        assert_eq!(rec.selected.as_deref(), Some("git-bash"));
        assert!(rec.wrappers.is_empty());

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_pushes_pi_ext_env_when_hooks_on() {
        // hooks ON(기본 port Some) 세션은 AGENT_OFFICE_PI_EXT를 spawn env에 실어야
        // 한다 — `pi()` 셸 래퍼가 이 경로를 -e로 로드하는 신호.
        let captured = Arc::new(Mutex::new(None));
        let resolver = recording_resolver(captured, vec![]);
        let (mgr, _events, ctl, dir) = build_with_shell_resolver(resolver);

        mgr.create(req("a1", None)).unwrap();

        let env = ctl.spawned_env();
        let pair = env.iter().find(|(k, _)| k == "AGENT_OFFICE_PI_EXT");
        let (_, val) = pair.expect("AGENT_OFFICE_PI_EXT must be injected when hooks are ON");
        assert!(
            val.ends_with("agent-office-pi.ts"),
            "AGENT_OFFICE_PI_EXT must point at the extension file, got: {val}"
        );

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_does_not_push_pi_ext_env_when_hooks_off() {
        // observer OFF 세션은 AGENT_OFFICE_PI_EXT가 없어야 한다.
        let captured = Arc::new(Mutex::new(None));
        let resolver = recording_resolver(captured, vec![]);
        let (mgr, _events, ctl, dir) = build_with_shell_resolver_and_observation(resolver, false);

        mgr.create(req("a1", None)).unwrap();

        let env = ctl.spawned_env();
        assert!(
            !env.iter().any(|(k, _)| k == "AGENT_OFFICE_PI_EXT"),
            "AGENT_OFFICE_PI_EXT must NOT be injected when hooks are OFF: {env:?}"
        );

        cleanup(&ctl, &dir);
    }

    /// kilo/kilocode 둘 다 같은 배선(env 대입 + 두 강등 가드)을 받아야 한다.
    #[tokio::test]
    async fn kilo_wrappers_carry_set_env_from_env_and_both_degrade_guards() {
        let captured = Arc::new(Mutex::new(None));
        let resolver = recording_resolver(captured.clone(), vec![]);
        let (mgr, _events, ctl, dir) = build_with_shell_resolver(resolver);

        mgr.create(req("a1", None)).unwrap();

        let rec = captured.lock();
        let rec = rec.as_ref().expect("resolver must have been called");
        for command in ["kilo", "kilocode"] {
            let spec = rec
                .specs
                .iter()
                .find(|spec| spec.command == command)
                .unwrap_or_else(|| panic!("{command} wrapper must be planned when hooks are ON"));
            assert_eq!(
                spec.set_env_from_env,
                vec![("KILO_CONFIG".to_string(), "AGENT_OFFICE_KILO_CONFIG".to_string())],
            );
            assert_eq!(spec.skip_if_env_set.as_deref(), Some("KILO_CONFIG"));
            assert_eq!(
                spec.skip_prefix_if_env_file_missing.as_deref(),
                Some("AGENT_OFFICE_KILO_CONFIG"),
            );
            assert!(spec.prefix_args.is_empty());
        }

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_pushes_kilo_config_env_when_hooks_on() {
        // hooks ON 세션은 AGENT_OFFICE_KILO_CONFIG를 spawn env에 실어야 한다 —
        // kilo()/kilocode() 셸 래퍼가 이 경로를 KILO_CONFIG로 세팅하는 신호.
        let captured = Arc::new(Mutex::new(None));
        let resolver = recording_resolver(captured, vec![]);
        let (mgr, _events, ctl, dir) = build_with_shell_resolver(resolver);

        mgr.create(req("a1", None)).unwrap();

        let env = ctl.spawned_env();
        let pair = env.iter().find(|(k, _)| k == "AGENT_OFFICE_KILO_CONFIG");
        let (_, val) = pair.expect("AGENT_OFFICE_KILO_CONFIG must be injected when hooks are ON");
        assert!(
            val.ends_with("agent-office-kilo.json"),
            "AGENT_OFFICE_KILO_CONFIG must point at the config file, got: {val}"
        );

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_does_not_push_kilo_config_env_when_hooks_off() {
        // observer OFF 세션은 AGENT_OFFICE_KILO_CONFIG가 없어야 한다.
        let captured = Arc::new(Mutex::new(None));
        let resolver = recording_resolver(captured, vec![]);
        let (mgr, _events, ctl, dir) = build_with_shell_resolver_and_observation(resolver, false);

        mgr.create(req("a1", None)).unwrap();

        let env = ctl.spawned_env();
        assert!(
            !env.iter().any(|(k, _)| k == "AGENT_OFFICE_KILO_CONFIG"),
            "AGENT_OFFICE_KILO_CONFIG must NOT be injected when hooks are OFF: {env:?}"
        );

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn create_appends_resolved_extra_env_to_spawn_env() {
        let captured = Arc::new(Mutex::new(None));
        let marker = (
            "AGENT_OFFICE_TEST_MARKER".to_string(),
            "shell-extra-env".to_string(),
        );
        let resolver = recording_resolver(captured, vec![marker.clone()]);
        let (mgr, _events, ctl, dir) = build_with_shell_resolver(resolver);

        mgr.create(req("a1", None)).unwrap();

        let env = ctl.spawned_env();
        assert!(
            env.contains(&marker),
            "resolved.extra_env pair must be appended to the spawned env: {env:?}"
        );

        cleanup(&ctl, &dir);
    }

    #[tokio::test]
    async fn transition_shell_capability_excludes_automatic_startup_commands() {
        for startup in [None, Some("ssh remote"), Some("exec /bin/sh")] {
            let (mgr, _events, ctl, dir) = build_with_shell_resolver(Arc::new(|_, _| shells::ResolvedShell {
                program: "/bin/bash".into(), args: vec![], extra_env: vec![],
            }));
            let mut request = req("a1", Some(false));
            request.startup_command = startup.map(str::to_owned);
            mgr.create(request).unwrap();
            assert_eq!(mgr.shell_path_for("a1"), startup.is_none().then(|| "/bin/bash".to_string()));
            cleanup(&ctl, &dir);
        }
    }

    #[tokio::test]
    async fn dispose_matching_never_kills_a_replacement_session() {
        let (mgr, _events, ctl, dir) = build();
        let created = mgr.create(req("a1", Some(false))).unwrap();
        assert_eq!(mgr.dispose_matching("a1", Some("old-session")).unwrap_err(), "work-send-session-changed");
        assert_eq!(ctl.kill_count(), 0);
        assert_eq!(mgr.session_id_for("a1").as_deref(), Some(created.session_id.as_str()));
        mgr.dispose_matching("a1", Some(&created.session_id)).unwrap(); assert_eq!(ctl.kill_count(), 1);
        ctl.fire_exit(0); cleanup(&ctl, &dir);
    }

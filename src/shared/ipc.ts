// src/shared/ipc.ts
//
// Frozen command/event name constants for the Tauri IPC boundary. Both the
// Rust backend (#[tauri::command] names, event emit() names) and the
// renderer adapter (`src/renderer/ipc/tauriApi.ts`) must use these constants
// rather than re-typing the literal strings, so the two sides can't silently
// drift.

/** `invoke()` command names (all commands use `rename_all = "camelCase"` args). */
export const Commands = {
  getAgentClis: "get_agent_clis",
  inspectWorkSendTarget: "inspect_work_send_target",
  sendWorkItem: "send_work_item",
  sendWorkFollowUp: "send_work_follow_up",
  deliverQueueReport: "deliver_queue_report",
  openTaskChat: "open_task_chat",
  openOfficeAgent: "open_office_agent",
  openDiscussionSession: "open_discussion_session",
  sendDiscussionTurn: "send_discussion_turn",
  collectDiscussionUtterance: "collect_discussion_utterance",
  workLastReply: "work_last_reply",
  autoRunReport: "auto_run_report",
  autoRunControlReply: "autorun_control_reply",
  discussionControlReply: "discussion_control_reply",
  chatViewLog: "chat_view_log",
  chatViewTerminalScreen: "chat_view_terminal_screen",
  chatViewImage: "chat_view_image",
  chatViewDownload: "chat_view_download",
  chatViewAsks: "chat_view_asks",
  chatViewAnswer: "chat_view_answer",
  chatViewSend: "chat_view_send",
  chatViewStatus: "chat_view_status",
  chatViewCancelQueued: "chat_view_cancel_queued",
  chatViewRemoteOp: "chat_view_remote_op",
  webDashStatus: "web_dash_status",
  webDashConfigure: "web_dash_configure",
  webDashRotateToken: "web_dash_rotate_token",
  webDashPairApprove: "web_dash_pair_approve",
  webDashPairDeny: "web_dash_pair_deny",
  webDashDeviceLevel: "web_dash_device_level",
  webDashDeviceRename: "web_dash_device_rename",
  webDashDeviceRevoke: "web_dash_device_revoke",
  webDashDeviceRevokeAll: "web_dash_device_revoke_all",
  webDashAudit: "web_dash_audit",
  webDashPublishLabels: "web_dash_publish_labels",
  officeScenePublish: "office_scene_publish",
  webDashControlReply: "web_dash_control_reply",
  linkStatus: "link_status",
  linkConfigure: "link_configure",
  linkStartPairing: "link_start_pairing",
  linkCancelPairing: "link_cancel_pairing",
  linkRevokeDevice: "link_revoke_device",
  linkPair: "link_pair",
  linkForgetHost: "link_forget_host",
  linkRemote: "link_remote",
  linkWork: "link_work",
  linkTaskReport: "link_task_report",
  linkTaskStates: "link_task_states",
  linkBoardList: "link_board_list",
  linkBoardOp: "link_board_op",
  filesStatus: "files_status",
  filesConfigure: "files_configure",
  peerConfig: "peer_config",
  peerConfigure: "peer_configure",
  filesTargets: "files_targets",
  filesList: "files_list",
  filesSend: "files_send",
  filesCancel: "files_cancel",
  filesResume: "files_resume",
  filesForget: "files_forget",
  filesPick: "files_pick",
  filesReveal: "files_reveal",
  repoMemoOverview: "repo_memo_overview",
  repoMemoRepoOf: "repo_memo_repo_of",
  repoMemoRead: "repo_memo_read",
  repoMemoWrite: "repo_memo_write",
  repoList: "repo_list",
  repoAdd: "repo_add",
  repoRename: "repo_rename",
  repoSetWorktree: "repo_set_worktree",
  repoSetNote: "repo_set_note",
  repoSetDefaultCheckout: "repo_set_default_checkout",
  repoRemove: "repo_remove",
  repoReorder: "repo_reorder",
  repoMigrationNotice: "repo_migration_notice",
  repoPrepareWork: "repo_prepare_work",
  repoDetailExtra: "repo_detail_extra",
  repoWorktrees: "repo_worktrees",
  repoWorktreesClean: "repo_worktrees_clean",
  worktreeLeavingWork: "worktree_leaving_work",
  repoScriptsForAgent: "repo_scripts_for_agent",
  repoScriptsAdd: "repo_scripts_add",
  repoScriptsEdit: "repo_scripts_edit",
  repoScriptsDelete: "repo_scripts_delete",
  repoScriptsReorder: "repo_scripts_reorder",
  repoScriptsSetEnabled: "repo_scripts_set_enabled",
  repoScriptsRun: "repo_scripts_run",
  repoScriptsStop: "repo_scripts_stop",
  repoScriptsExplain: "repo_scripts_explain",
  repoScriptsHandoff: "repo_scripts_handoff",
  queueTriggersList: "queue_triggers_list",
  queueTriggerSet: "queue_trigger_set",
  queueTriggerDelete: "queue_trigger_delete",
  queueTriggerSetEnabled: "queue_trigger_set_enabled",
  queueTriggerTest: "queue_trigger_test",
  queueTriggerRunNow: "queue_trigger_run_now",
  queueTriggerStop: "queue_trigger_stop",
  queueTriggerResetSeen: "queue_trigger_reset_seen",
  queueTriggerRuns: "queue_trigger_runs",
  shellAssistGetConfig: "shell_assist_get_config",
  shellAssistSetConfig: "shell_assist_set_config",
  shellAssistListModels: "shell_assist_list_models",
  shellAssistSuggest: "shell_assist_suggest",
  scanDiscussionInbox: "scan_discussion_inbox",
  autoRunJudge: "auto_run_judge",
  scanWorkInbox: "scan_work_inbox",
  ackWorkInbox: "ack_work_inbox",
  rejectWorkInbox: "reject_work_inbox",
  warnWorkInbox: "warn_work_inbox",
  loadRoles: "load_roles",
  saveRoles: "save_roles",
  scanRoleInbox: "scan_role_inbox",
  loadDiscussions: "load_discussions",
  saveDiscussion: "save_discussion",
  deleteDiscussion: "delete_discussion",
  saveDiscussionMemo: "save_discussion_memo",
  loadDiscussionMemo: "load_discussion_memo",
  openDiscussionMemo: "open_discussion_memo",
  openDiscussionTranscript: "open_discussion_transcript",
  discussionImages: "discussion_images",
  discussionImage: "discussion_image",
  loadWorkItems: "load_work_items",
  saveWorkItems: "save_work_items",
  loadSessionSummaries: "load_session_summaries",
  appendSessionSummaries: "append_session_summaries",
  repositoryAuditList: "repository_audit_list",
  repositoryAuditPush: "repository_audit_push",
  createSession: "create_session",
  disposeSession: "dispose_session",
  writeInput: "write_input",
  resize: "resize_session",
  clearNotifications: "clear_notifications",
  listNotifications: "list_notifications",
  loadState: "load_state",
  saveState: "save_state",
  setBadgeCount: "set_badge_count",
  subscribeOutput: "subscribe_output",
  unsubscribeOutput: "unsubscribe_output",
  savePortrait: "save_portrait",
  loadPortrait: "load_portrait",
  deletePortrait: "delete_portrait",
  saveSprite: "save_sprite",
  loadSprite: "load_sprite",
  deleteSprite: "delete_sprite",
  // 서브에이전트 미니미 전용 픽셀아트(단일 N×N). 없으면 부모 스프라이트 축소판.
  saveMinimi: "save_minimi",
  loadMinimi: "load_minimi",
  deleteMinimi: "delete_minimi",
  summarizeText: "summarize_text",
  // 설정 화면의 서비스별 모델 목록(요약기·TTS 리라이트 공용, kbm #2fc).
  // provider마다 조회 경로가 다르고(공개 카탈로그·API 키·로컬 CLI) 라이브
  // 소스가 아예 없는 provider도 있다 — 그래서 실패도 "빈 목록"도 정상이며
  // 호출측이 정적 프리셋으로 조용히 폴백한다.
  listProviderModels: "list_provider_models",
  // 로컬 codex CLI 내장 이미지 생성(kbm #2fa) — 설치 탐지 + 프롬프트 1건 생성.
  codexImageStatus: "codex_image_status",
  generateCodexImage: "generate_codex_image",
  getAppSettings: "get_app_settings",
  // 앱 업데이트: 최신 릴리즈 확인, 사람이 누른 뒤 설치 파일 받기·열기.
  checkAppUpdate: "check_app_update",
  downloadAppUpdate: "download_app_update",
  setAppSettings: "set_app_settings",
  runRecipesRead: "run_recipes_read",
  runRecipesUserSave: "run_recipes_user_save",
  runRecipesAgentClear: "run_recipes_agent_clear",
  runRecipesProbeTarget: "run_recipes_probe_target",
  runRecipeStart: "run_recipe_start",
  runRecipeStatus: "run_recipe_status",
  runRecipeStop: "run_recipe_stop",
  // 작업 중 잠자기 방지(이슈 #68) — 렌더러가 "일하는 캐릭터 있음"을 통지.
  setKeepAwake: "set_keep_awake",
  // 데스크톱 마스코트(이슈 #72) — 창 표시 토글과,
  // 마스코트 클릭 시 main 포커스 + 터미널 열기 요청.
  setMascotVisible: "set_mascot_visible",
  mascotActivate: "mascot_activate",
  // 마스코트 신호등 — 창 크기·위치를
  // (물리 px) 한 번에 적용. mascot 창의 동적 리사이즈 전용.
  setMascotLayout: "set_mascot_layout",
  // 요약기용 API 키(Anthropic·OpenRouter) — 존재 여부만 렌더러로.
  apiKeyStatus: "api_key_status",
  setApiKeys: "set_api_keys",
  // CLI 제어(이슈 #55) — 2단계 승인 상태 조회/승인/취소.
  controlStatus: "control_status",
  controlApprove: "control_approve",
  controlRevoke: "control_revoke",
  // 업무 기본 에이전트 모델 칸의 추천 목록.
  workAgentModels: "work_agent_models",
  listAvailableShells: "list_available_shells",
  openInVscode: "open_in_vscode",
  openFolderInEditor: "open_folder_in_editor",
  openInTerminal: "open_in_terminal",
  openInFileManager: "open_in_file_manager",
  exportTerminalOutput: "export_terminal_output",
  pickDirectory: "pick_directory",
  // 캐릭터 내보내기/가져오기(이슈 #77) — 저장/열기 다이얼로그 경유 텍스트 파일 rw.
  exportCharacterFile: "export_character_file",
  importCharacterFile: "import_character_file",
  // 캐릭터 묶음 — 번들 여러 개를 zip 하나로 쓰고 읽는다.
  exportCharactersZip: "export_characters_zip",
  importCharactersZip: "import_characters_zip",
  // 캐릭터 일기 내보내기(이슈 #65) — 저장 다이얼로그 경유 md/json 쓰기.
  exportDiaryFile: "export_diary_file",
  // 업무 목록 내보내기/가져오기 — 저장/열기 다이얼로그 경유 JSON 텍스트 rw.
  exportWorkItemsFile: "export_work_items_file",
  importWorkItemsFile: "import_work_items_file",
  planMdResolve: "plan_md_resolve",
  planMdExport: "plan_md_export",
  planMdTemplate: "plan_md_template",
  savePlanMdFile: "save_plan_md_file",
  openPlanMdFile: "open_plan_md_file",
  appendSessionTurn: "append_session_turn",
  loadSessionTurns: "load_session_turns",
  // 캐릭터 일기(이슈 #56) — per-agent 일기 append/load.
  appendDiaryEntry: "append_diary_entry",
  loadDiary: "load_diary",
  // 이 달의 우수사원 — 시상 문서 로드, 한 달 확정(write-once), 소감 append,
  // 확정 시점 초상 스냅샷 로드.
  loadAwards: "load_awards",
  finalizeAward: "finalize_award",
  appendAwardSpeech: "append_award_speech",
  loadAwardPortrait: "load_award_portrait",
  // 캐릭터 일기(이슈 #60) — 작업 로그 스냅샷 save/load(영속 보존·부팅 복원).
  saveWorkLog: "save_work_log",
  loadWorkLogs: "load_work_logs",
  // 에이전트별 포스트잇 메모(이슈 #79) — 현재 장 로드/저장, 한 장 넘기기,
  // 아카이브 목록/열람, 캐릭터 삭제 시 폴더 정리.
  loadMemo: "load_memo",
  saveMemo: "save_memo",
  archiveMemoSheet: "archive_memo_sheet",
  listMemoArchive: "list_memo_archive",
  readMemoSheet: "read_memo_sheet",
  deleteMemos: "delete_memos",
  loadSessionEvents: "load_session_events",
  // 세션 로그 — 상시 기록된 터미널 전사 목록/열기와,
  // 그중 하나로 만드는 회고·학습자료(수동 트리거).
  listSessionLogs: "list_session_logs",
  openSessionLog: "open_session_log",
  generateStudyMaterial: "generate_study_material",
  // 세션 핸드오프 — unix 전용, 종료 시 PTY를
  // sessiond 데몬으로 넘기고 재시작 시 되찾는다.
  handoffSupported: "handoff_supported",
  handoffSessions: "handoff_sessions",
  adoptDetachedSessions: "adopt_detached_sessions",
  // 세션 브로커 v2 — 상시 브로커 모드 여부
  // 조회와, 브로커 모드에서 크래시 생존 화면 복원을 위한 주기 스냅샷 업로드.
  // Claude 세션 이어하기 — 캡처된
  // native 세션 ID를 agentId별로 돌려준다.
  listClaudeResumeSessions: "list_claude_resume_sessions",
  // 구독 사용량(rate limit) 스냅샷 — 홈 디렉터리의
  // Claude/Codex 로컬 캐시를 읽어 정규화한 원시 스냅샷.
  loadUsageSnapshot: "load_usage_snapshot",
  // 마크다운 문서 탐색·편집(이슈 #10) — 에이전트 cwd를 root로 하위 .md 목록/읽기/쓰기.
  // 쓰기는 낙관적 잠금(expectedVersion)이며 충돌 시 "CONFLICT"로 시작하는 메시지로 reject.
  markdownListFiles: "markdown_list_files",
  markdownReadFile: "markdown_read_file",
  markdownWriteFile: "markdown_write_file",
  markdownOpenLocalLink: "markdown_open_local_link",
  // 문서 뷰어: 저장된 파일을 HTML로 바꿔 기본 브라우저로 연다.
  docViewOpen: "doc_view_open",
  // 작업 폴더 보기(이슈 #11) — 에이전트 cwd를 root로 전체 파일 목록과, 파일별
  // git 상태(porcelain v2)를 돌려준다. git 조회의 1차 탈출구는 사용자 취소
  // (`opId` + workdirGitCancel)이고, 타임아웃(status 120s/조회 300s)은 매달린
  // 자식을 결국 정리하는 백스톱이다.
  workdirListFiles: "workdir_list_files",
  // 서버사이드 검색(이슈 #67) — 목록의 5000개 상한 밖 파일도 Everything
  // 백엔드가 켜져 있으면 검색어로 다시 찾아온다. Walker 백엔드/빈 쿼리/es.exe
  // 실패는 모두 usedIndex=false로 조용히 폴백(프런트가 클라이언트 필터로 전환).
  workdirSearchFiles: "workdir_search_files",
  workdirGitStatus: "workdir_git_status",
  // 라벨 표면의 "프로젝트 (브랜치)" 표시용 경량 조회. status와 달리 취소(opId)가
  // 없고 타임아웃도 2초 — 30초 주기 폴링이라 실패하면 브랜치를 생략할 뿐이다.
  workdirGitBranch: "workdir_git_branch",
  // 변경점(diff)·이력(history) 확인(이슈 #11 후속). 전부 읽기 전용이며
  // difftool만 외부 GUI 도구를 fire-and-forget으로 띄운다.
  workdirDiffFile: "workdir_diff_file",
  workdirFileHistory: "workdir_file_history",
  workdirDiffCommit: "workdir_diff_commit",
  // 이슈 #54: 한 커밋이 바꾼 파일 목록(인라인 확장·페이징)과, 파일 지목 없는
  // 저장소 전체 로그(검색·전체브랜치).
  workdirCommitFiles: "workdir_commit_files",
  workdirRepoLog: "workdir_repo_log",
  // 진행 중인 git 조회 취소 — 조회 커맨드에 넘긴 `opId`로 자식 git을 죽인다.
  // 이미 끝났거나 없는 opId는 조용한 no-op(fire-and-forget으로 부른다).
  workdirGitCancel: "workdir_git_cancel",
  workdirDifftool: "workdir_difftool",
  // 캐릭터 설정 변경·채용 제안(`office-character`).
  characterProposalsList: "character_proposals_list",
  characterProposalImage: "character_proposal_image",
  characterProposalResolve: "character_proposal_resolve",
} as const;

/**
 * `emit()`/`listen()` event names. PTY output (highest-traffic stream) uses a
 * `Channel` instead, for ordering guarantees and to avoid broadcast overhead;
 * these lower-frequency signals go through events because multiple listeners
 * (office scene, ticker, badge) need to hear them.
 */
export const Events = {
  sessionState: "session-state",
  /** 터미널에서 에이전트 CLI가 떴다·내려갔다(책상 앉기 기준). Rust `agent_cli`. */
  agentCli: "agent-cli",
  notificationNew: "notification-new",
  notificationCleared: "notification-cleared",
  activityEvent: "activity-event",
  // 마스코트 창(이슈 #72). mascotState는 main→mascot 브로드캐스트(진실의 원천은
  // main의 스토어), mascotReady는 mascot 부팅 핸드셰이크(main이 현재 상태 재방출),
  // mascotOpenTerminal은 Rust가 main에만 emit_to하는 클릭 결과다.
  mascotState: "mascot-state",
  mascotReady: "mascot-ready",
  mascotOpenTerminal: "mascot-open-terminal",
  // 로컬 표시 API의 "본체에서 보기" 요청. 세션을 열지 않고 프로필만 선택한다.
  displayFocusAgent: "display-focus-agent",
  // 백엔드가 설정을 저장할 때마다(GUI·CLI 공통) 새 설정 전체를 main에 알린다.
  // `ctl settings set`이 바꾼 값을 렌더러 사본에 반영한다(수정 F6).
  appSettingsChanged: "app-settings-changed",
  // 한 턴의 토큰 사용량. notificationNew와 분리된 채널이라, 백그라운드
  // 서브에이전트가 남아 완료 알림이 억제된 Stop에서도 이 이벤트만은 온다.
  turnUsage: "turn-usage",
  // CLI(`ctl autorun …`)의 자동 진행 쓰기 요청. 렌더러가 처리하고 autoRunControlReply로 답한다.
  autoRunControl: "autorun-control",
  // CLI(`ctl discuss start|answer`)의 토의 쓰기 요청. 렌더러가 처리하고 discussionControlReply로 답한다.
  discussionControl: "discussion-control",
  // 웹 상태판의 쓰기 요청(재시작·업무·토의). 렌더러가 처리하고 webDashControlReply로 답한다.
  webDashControl: "web-dash-control",
  // 웹 상태판 상태(접속 수·주소)가 바뀌었다.
  webDashStatus: "web-dash-status",
  // 웹에서 명령이 들어왔다(앱 화면 알림).
  webDashActivity: "web-dash-activity",
  // 머신 연동 상태(모드·기기·연결)가 바뀌었다.
  linkStatus: "link-status",
  linkRemote: "link-remote",
  // 호스트: 붙은 머신이 받은 업무의 진행 상태를 올렸다.
  linkTask: "link-task",
  linkDiscussionSession: "link-discussion-session",
  // 파일 보내기 기록이 바뀌었다 / 이 머신이 파일을 다 받았다.
  fileTransfers: "file-transfers",
  fileReceived: "file-received",
  // 캐릭터 설정 변경·채용 제안 목록이 바뀌었다.
  characterProposalsChanged: "character-proposals-changed",
  /** 저장소 등록부 파일이 바뀌었다(앱 밖 `office-task repos add|remove` 포함). 렌더러가 목록을 다시 읽는다. */
  repoRegistryChanged: "repo-registry-changed",
  /** 큐 트리거 정의·실행 상태가 바뀌었다(payload: 큐 루트 id). */
  queueTriggersChanged: "queue-triggers-changed",
  /** 큐 트리거 실패(payload: `QueueTriggerAlert`). 렌더러가 앱 알림으로 띄운다. */
  queueTriggerAlert: "queue-trigger-alert",
} as const;

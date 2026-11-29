# docs/

설계·명세 문서는 두지 않는다. 동작은 코드와 테스트가 정본이다. 여기에는 코드로 알 수 없는 것과 코드 찾아가기 길잡이만 둔다.

| 문서 | 내용 |
|---|---|
| [guide.md](guide.md) | 사용 안내와 개발자 절(작업 규칙·빌드·테스트) |
| [macos-signing.md](macos-signing.md) | macOS 서명 원리, 인증서 관리, DMG 배포 절차 |
| 이 파일 | 코드 지도 |

## 코드 지도

### 경계: 렌더러 ↔ Rust

| 무엇 | 어디 |
|---|---|
| 커맨드·이벤트 이름 | `src/shared/ipc.ts` |
| 렌더러가 보는 API 계약 | `src/shared/types/api.ts`의 `AgentOfficeApi`, 도메인 타입은 `src/shared/types/*.ts` |
| 계약 구현(Tauri invoke) | `src/renderer/ipc/tauriApi.ts` |
| Rust 커맨드 | `src-tauri/src/ipc/commands/*.rs`, 등록은 `src-tauri/src/lib.rs`의 `generate_handler!` |
| Rust 미러 타입 | `src-tauri/src/types.rs` |
| TS·Rust 직렬화 대조 | `src/shared/contract-fixtures/` ↔ `src-tauri/tests/contract_fixtures.rs`. 업무 목록 `work-items-file.json`은 TS `WorkItem` 키를 모두 담는지 `src/shared/__tests__/workItemsFixture.test.ts`가 함께 본다(Rust 미러에 빠진 필드는 저장 왕복에서 사라지므로) |

### Rust (`src-tauri/src/`)

| 영역 | 어디 |
|---|---|
| 앱 진입·서브커맨드 분기(`ctl`·`task`·`md`·`--sessiond`)·부팅 배선 | `lib.rs`, `main.rs` |
| 앱 상태 | `state.rs` |
| PTY 세션, 셸 래퍼, CLI별 훅 주입(pi·kilo·agy) | `session/` (`manager.rs`가 중심) |
| 앱 종료 후 세션 존속(fd 핸드오프) | `session/handoff_v1.rs`, `sessiond/` |
| CLI 훅 수신·작업 상태 판정 | `observer/` (`server.rs`, CLI별 `claude.rs`·`codex.rs`·`event.rs`) |
| 알림·턴 사용량 | `notification/hub.rs` |
| 세션 이벤트 시계열(분석 패널 원천) | `session_events/` |
| 터미널 전사 기록·학습자료 | `session_log/` |
| 구독 사용량(rate limit) | `usage/` |
| 라벨 요약·일기 생성(LLM 호출) | `summarizer/` |
| 영속화(설정·프로필·업무 등) | `persistence/` |
| 업무 보내기·자동 진행·태스크 대화 | `work_send.rs`, `work_send/`, `auto_run.rs`, `task_chat.rs` |
| 대화 입력·보낼 메시지 대기열(대화 보기·웹 상태판 공유, 턴이 끝나면 하나씩 넣음, 작업 중 Claude에 넣은 글이 입력창으로 되돌려졌는지 전사 `queue-operation`으로 지켜 다시 제출 `watch_steered`, 중단하고 바로 보내기 `send_now`)·지금 상태(턴 시작 `TurnObservation::since`, 마지막 PTY 출력 `SessionManager::last_output_ms`) | `chat_queue.rs`(펌프는 `lib.rs`에서 띄움) |
| Stop 훅 없이 끝난 Claude 턴(Esc로 끊음·권한 거절·API 오류) 정산 — 작업 중인데 출력이 잠잠하면 전사 끝의 `[Request interrupted by user…]`·`isApiErrorMessage`를 보고 `NotificationHub::turn_halted`(`ActivityKind::Idle`, 알림 없음)로 턴을 끝낸다. 턴 관측(`control/turns.rs`)과 `workMonitor.ts`도 `idle`을 턴 끝으로 받는다 | `turn_halt.rs`(펌프는 `lib.rs`에서 띄움) |
| 일반 에이전트(캐릭터 없는 `office-agent` 곁 세션, 웹 상태판에서 지시) | `office_agent.rs`(열기·마지막 실패), 세션 준비는 `session/manager.rs`의 `prepare_session_plan`, 웹 라우트 `webdash/routes.rs`(`/api/office-agent`), 렌더러 `officeAgent/officeAgentStore.ts` |
| 예약 명세 파싱(`office-task --at`·`--every`, 수신함 `schedule:`) | `persistence/work_inbox.rs`의 `normalize_schedule` |
| 업무 수신함 `office-task`, 공통 안내문 | `work_inbox_cli.rs`, `persistence/work_inbox.rs`, `office_instructions.rs`(`guide`: 켜진 기능만 담은 `# Agent Office` 하나), 실행 시 조회 `office_help.rs`(`office-help`) |
| 문서 뷰어 `office-md` | `doc_view.rs`, `doc_view_cli.rs` |
| 외부 CLI 제어 `ctl`, 플랜 위임(`autorun`·`ask`·턴 상태) | `control/` (`autorun.rs`·`turns.rs`), 렌더러 쪽 `workpanels/autoRunControl.ts` |
| 팀 토의(저장·탭 세션·CLI) | 아래 [팀 토의](#팀-토의) 절 |
| 작업 폴더·Git·파일 색인 | `workdir/`, `file_index/`, `file_manager.rs` |
| 실행 레시피 | `run_recipes/` |
| 셸 캐릭터(말 → 명령, 명령별 출력 블록, 결과 설명) | `shell_assist/` (`marks.rs` 비공개 OSC 6973 표식, `recorder.rs` 블록 기록기(출력은 `session_log/transcript.rs`의 `TranscriptFilter`), `scripts.rs` zsh·bash·PowerShell 훅과 세션 시작 때 stdin 주입(`session/manager.rs`), `llm.rs` OpenAI 호환 엔드포인트 → 클라우드 폴백(`summarizer::summarize`), `config.rs` `shell-assist.json`), PTY 바이트는 `session/output.rs` 출력 펌프가 `feed`로 넘김, 커맨드 `ipc/commands/shell_assist.rs`, 웹 라우트 `/api/shell/:agent`(`suggest`·`run`), 웹 화면 `src-tauri/web/shell.js`(가짜 API 스크린샷 `node scripts/dash-shell-shot.mjs`), 렌더러 설정 `settings/ShellAssistSection.tsx`·터미널 입력줄 `terminal/ShellAssistBar.tsx`, gui 확인 `scripts/gui-steps/shell-assist.mjs` |
| 머신 연동(호스트·클라이언트 링크) | `link/` (`mod.rs` 설정 `link.json`·모드·상태 이벤트 `link-status`·이 기계 id `link-machine-id`, `protocol.rs` 프로토콜 버전·WS 메시지·페어링 코드·HMAC 증명, `host.rs` 페어링·기기 목록 `link-devices.json`·웹 상태판 서버에 붙는 `/link/pair`·`/link/ws` 라우트(`webdash/routes.rs`가 merge, 서버를 내리면 `WebDashState::stop`이 연결을 끊음), `client.rs` 페어링 저장 `link-client.json`·연결 루프(백오프)·`client_tls.rs` LAN CA 고정 검증, `outbox.rs` 보낼 것 버퍼 `link-outbox.json`, `address.rs` 주소 읽기·검증 방식), 다음 단계가 거는 곳은 `LinkHost::set_event_handler`·`send`·`request`(답을 기다리는 물음), `LinkClient::enqueue`·`set_command_handler`·`set_request_handler`·`send_live`(쌓지 않는 스냅숏), 한눈에 보기: 클라이언트 `share.rs`(캐릭터 스냅숏 올리기·로그/초상/이미지/파일/권한/상태 물음에 답, 스냅숏은 `webdash/snapshot.rs`의 `local_view`와 같은 것), 호스트 `remote.rs`(머신별 캐릭터·끊긴 머신 명단 `link-remote.json`·원격 id `기기id:캐릭터id`, 웹 `/api/state`의 `machines`와 `/api/log`·`portrait`·`image`·`file` 전달은 `webdash/routes.rs`의 `remote_of`, 앱 대화 보기 전달은 `ipc/commands/chat_view.rs`), 오피스 머신별 층 `office/world/RemoteFloor.ts`(`OfficeScene.setRemoteFloor`)·렌더러 `link/remoteFloors.ts`(`link-remote` 이벤트)·층 단추 `link/RemoteFloorBar.tsx`·원격 대화 보기 `link/RemoteChatDialog.tsx`(`ChatView`의 `remote` 모드 — 붙은 머신이면 입력·권한 답·대기열 빼기·세션 단추, 끊기면 보기만), 원격 조작: 호스트가 같은 물음(`Request`)으로 `op`(웹 `/api/agents/:agent/:op`와 같은 일, `webdash::agent_op`)·`ask`(`webdash::answer_ask_local`)를 넘기고 클라이언트 `share.rs`가 이 머신 웹 조작 함수로 처리(제한 시간 `REMOTE_OP_TIMEOUT` 90초, 끊기면 `link-device-offline`), 웹 `/api/asks/:id`는 몸의 `agentId`나 `RemoteView::device_of_ask`로 그 머신을 찾음, 앱 세션 단추 커맨드 `chat_view_remote_op`, 업무 분배: `work.rs`(클라이언트는 클론 목록 `Live` `repos`·호스트 물음 `work-send`(저장소로 작업 폴더를 정해 렌더러 `link-work-receive`로)·`work-followup`·`work-reply`·`usage`에 답하고, 받은 업무 진행 상태 `task`·호스트 보드 수신함 `inbox`·`report`를 쌓아 올림, 호스트 보드 사본 `link-host-board/`와 받은 업무 세션 `link-received.json` — `office-task --host`·받은 업무 세션이 씀. 호스트는 `task`를 `link-task` 이벤트로, `inbox`·`report`를 수신함 파일로, 보드 사본 `board`를 머신마다 보냄)·`repos.rs`(원격 주소 정규화·클론 찾기·브랜치/워크트리 준비), 커맨드 `link_work`·`link_task_report`, 렌더러 호스트 `link/remoteWork.ts`(원격 담당 보내기·진행 상태 반영·후속 지시·응답·사용량, 원격 세션 id `기기id:세션id`)·클라이언트 `link/receivedWork.ts`, 자동 진행 단계별 담당·머신 대기(`link-offline`)는 `workpanels/autoRun.ts`, 팀 토의: 클라이언트 `discuss.rs`(호스트 물음 `discuss-open`·`discuss-turn`·`discuss-collect`·`discuss-state`·`discuss-close`, 그 머신 클론 폴더로 참가자 세션을 열고 렌더러에 `link-discussion-session`으로 탭을 알림, 턴 토큰은 `control/turns.rs`의 `discussion_usage_after`), 호스트 렌더러 `discussion/remoteDiscussion.ts`(원격 참가자 세션·상태 묻기)·`discussion/participants.ts`(참가자 이름 `이름 · 머신`), gui 시나리오 `meeting-machines`·`discussions-machines`(`scripts/gui-steps/discussion-machines.mjs`), gui 확인 시나리오 `machines`·`scripts/gui-steps/machines.mjs`, 커맨드 `ipc/commands/link.rs`, 렌더러 `link/linkStore.ts`·설정 `settings/LinkSection.tsx`·표시기 `webdash/WebDashIndicator.tsx`, gui 확인 `scripts/gui-steps/link.mjs` |
| 머신 간 파일 보내기 | `files/` (`mod.rs` 상태·설정 `files.json`·기록 `file-transfers.json`·대상 목록 `file-targets.json`·보내기·취소·이어 보내기·받는 쪽 처리, `model.rs` 전송·대상·대상 글 풀이·안전한 이름, `manifest.rs` 매니페스트(SHA-256)·원본 청크 읽기, `receive.rs` `.incoming/<id>/<n>.part`·해시 확인·이름 충돌·여유 공간, `engine.rs` 호스트가 도는 진행(원본 미리 읽기 → 받는 쪽 순서대로 쓰기, 로컬이거나 연동 물음), `cli.rs` `office-file`(요청 `file-requests/`)), 연동 배선 `link/files.rs`(Live `file-caps`·`send`·`resume`·`cancel`, Command `file-update`·`targets`, Request `file-offer`·`chunk`·`finish`·`abort`·`read`·`browse`·`prepare`·`saved`·`list`, 종단 시험), `ctl file` `control/files.rs`, 앱 커맨드 `ipc/commands/files.rs`, 웹 `webdash/files_routes.rs`·`src-tauri/web/files.js`(확인 `node scripts/dash-files-shot.mjs`), 세션 안내 `office_instructions::guide`, 렌더러 `files/`(`filesStore.ts`·`FilesDialog.tsx`·받은 알림 `FileArrivals`), 설정 `settings/LinkSection.tsx`의 `FilesReceiveSection`, gui 시나리오 `files`·`scripts/gui-steps/files.mjs` |
| 에이전트끼리 조회·대화 | `peer/` (`mod.rs` 설정 `peer.json`·대화 기록 `peer-threads.json`·상한(시간당·상대별·깊이·되묻기)·이 머신 일 `exec_local`(`roster`·`deliver`·`reply`·`exec`)·머신 길 `route`·연동 명단 `roster_all`·CLI 요청 처리, `cli.rs` `office-peer`(요청 `peer-requests/`, 답 기다리기 `peer-replies/`)), 연동 배선 `link/peer.rs`(Live `peer-req`·Command `peer-res`로 클라이언트 → 호스트, Request `peer`로 호스트 → 클라이언트, 보낸 이 덮어쓰기), 대상 풀이는 `files.targets()`, 조작은 `webdash::agent_op`(띄우기는 `start`: 터미널이 없으면 렌더러 `open-session`으로 열고 첫 프롬프트를 넣음, `ask`는 `message`+`open`), 세션 안내 `office_instructions::guide`, 앱 커맨드 `peer_config`·`peer_configure`, 설정 `settings/LinkSection.tsx`의 `PeerTalkSection` |
| 웹 상태판(tailnet·LAN HTTP 서버, 토큰, 전사 tail, 간접 명령, 작업보드) | `webdash/` (`mod.rs` 수명·설정 `web-dash.json`·토큰 `web-dash-token`, `net.rs` 바인드 주소, `tls.rs` tailnet HTTPS(`tailscale cert` 인증서, 평문 → HTTPS 넘김), `lan_tls.rs` LAN 자체 서명 HTTPS(앱 CA, `/ca.crt`), `routes.rs` API(`/api/log`의 `tail`은 목록 미리보기용 최근 항목만, `/api/image`·`/api/asks`·`/api/models/:cli`·`/api/tasks` CRUD·순서·보내기·완료·자동 진행·예약·직접 입력 `/api/agents/:id/message`·`queue-cancel`, `/api/state`의 `outputAt`·`now`는 지문 밖), `log.rs` 대화 로그 버퍼·이미지 상자, `markdown.rs` 에이전트 말 Markdown → 거른 HTML), 전사 이미지 파싱은 `session_log/agent_transcript/`(`ItemKind::Image`, pi는 `pi.rs`가 `~/.pi/agent/sessions/--<cwd>--/`의 최근 파일), pi 질문 도구·대화상자 중계는 `session/pi_extension.rs`(확장이 `/permission?agent=pi`로 장기 대기, 터미널 대화상자와 경주), 권한 요청·선택지 중계는 `observer/permission.rs`(Claude `PermissionRequest` 훅 → forwarder `forward_permission` → 옵저버 서버 `/permission` 장기 대기), 페이지 정적 파일 `src-tauri/web/`(`dash.html`·`dash.css`·`dash.js`·`tasks.js`, 가짜 API로 모바일·PC 스크린샷: `node scripts/dash-shot.mjs`, 데스크톱 알림·제목 대기 수(`dash.js`의 `watchAttention`) 확인: `node scripts/dash-notify-shot.mjs`), 커맨드 `ipc/commands/web_dash.rs` |

### 렌더러 (`src/renderer/`)

| 영역 | 어디 |
|---|---|
| 진입·부팅 | `main.tsx`, `bootstrap.ts`, `App.tsx` |
| 전역 상태 | `store/appStore.ts`, 파생값은 `store/selectors.ts` |
| 백엔드 이벤트 → 스토어 | `ipc/sessionBridge.ts` |
| 오피스 씬(PixiJS)·캐릭터 생성 | `office/` (`OfficeScene.ts`, 생성기 `office/gen/`, 맵 `office/map/`) |
| 터미널 탭·xterm | `terminal/` (`TerminalHost.tsx`, `TerminalRegistry.ts`, `AgentTabStrip.tsx`) |
| 터미널 탭 대화 보기(최신이 위인 전사 채팅·이미지·권한 카드·입력·대기열·상태 줄) | `chatView/` (`ChatView.tsx`, 순수 로직 `chatViewModel.ts`(생각 중·멈춤 판정 `liveState` 포함), 탭별 보기 `chatViewStore.ts`), Rust 커맨드 `ipc/commands/chat_view.rs`(수집기는 `WebDashState::app_logs`, 권한은 `observer/permission.rs`, 입력·대기열은 `chat_queue.rs`), gui 확인 `scripts/gui-steps/chat-view.mjs` |
| 업무 패널·자동 진행·태스크 대화 | `workpanels/` |
| 예약(규칙 계산·실행기·팝업 영역) | `workpanels/workSchedule.ts`, `scheduleRunner.ts`, `WorkScheduleSection.tsx` |
| 팀 토의 | `discussion/` — 아래 [팀 토의](#팀-토의) 절 |
| 마스코트 창·신호등·말풍선 | `mascot/`, `store/mascotLights.ts`, `store/mascotSpeech.ts`(말풍선 텍스트 선정), `ipc/mascotBridge.ts`(말풍선 표시 시간 포함) |
| 일반 에이전트 탭 | `officeAgent/officeAgentStore.ts`(탭·상태, 열기는 웹 상태판 요청 `office-agent-open`), gui 확인 `scripts/gui-steps/office-agent.mjs` |
| 웹 상태판 | `webdash/` — 쓰기 요청 처리 `webDashControl.ts`(`web-dash-control` 이벤트), 접속 표시·알림·라벨(세션 추정 사용량 포함) 넘기기 `webDashStore.ts`·`WebDashIndicator.tsx`, 설정 `settings/WebDashSection.tsx` |
| 그 밖의 기능 | 기능 이름의 폴더(`usage/`, `analytics/`, `sessionlog/`, `awards/`, `workdir/`, `markdown/`, `diary/`, `settings/` …) |
| 다국어 | 카탈로그 `src/shared/i18n/locales/`, 하드코딩 검사 `__tests__/noHardcodedHangul.test.ts` |

### 팀 토의

사용 안내는 [guide.md의 팀 토의](guide.md#팀-토의)에 있다.

| 무엇 | 어디 |
|---|---|
| 타입(역할·토의·진행 상태·탭 세션) | TS `src/shared/types/role.ts`·`discussion.ts`(상한 범위 `DISCUSSION_LIMIT_RANGES`, 검사 `discussionProblem`), Rust `src-tauri/src/types.rs`, 대조 fixture `src/shared/contract-fixtures/`의 `roles-file.json`·`discussions-file.json`·`discussion-run.forced-wrap.json`·`*-discussion-*.json` |
| Rust 커맨드 | 역할·토의 저장·메모·수신함 `ipc/commands/persistence.rs`(`load_roles`·`save_roles`·`load_discussions`·`save_discussion`·`delete_discussion`·`save_discussion_memo`·`load_discussion_memo`·`scan_discussion_inbox`·`scan_role_inbox`), 탭 세션·ctl 회신 `ipc/commands/work_panels.rs`(`open_discussion_session`·`send_discussion_turn`·`collect_discussion_utterance`·`discussion_control_reply`), 메모 열기·속기록 내보내기 `ipc/commands/doc_view.rs`(`open_discussion_memo`·`open_discussion_transcript`) |
| 역할 목록·프리셋·프로필 기본 역할 | 렌더러 `discussion/roleStore.ts`·`RolesDialog.tsx`, 저장 `persistence/role_store.rs`(`roles.json`), CLI `role_cli.rs`(`office-task --roles`·`--role-add`·`--role-edit`·`--role-delete`)와 수신함 `persistence/role_inbox.rs`·렌더러 `discussion/discussionInbox.ts`(`receiveRoleInbox`) |
| 토의 저장·카드·열기 대화상자 | `discussion/discussionStore.ts`·`discussionModel.ts`·`DiscussionSection.tsx`·`DiscussionEditor.tsx`, 저장 `persistence/discussion_store.rs`(`discussions.json`, 상한 기본값 `DiscussionLimits::default`) |
| 토의 탭 세션·첫 프롬프트(읽기 전용 규칙)·발언 수집 | Rust `discussion_session.rs`, 렌더러 `discussion/discussionSessionStore.ts`, 탭 표시 `terminal/AgentTabStrip.tsx` |
| 발언 제출 `office-discuss say` | `discussion_cli.rs`(`say`), Codex·Claude 마지막 응답은 Stop 훅 `last_assistant_message` → `observer/mod.rs`의 `StopReplySink`(Claude는 없으면 전사) |
| 사회자 주도 진행·상한·사용량 대기·마무리 | `discussion/discussionRun.ts`(부팅 배선 `bootstrap.ts`의 `installDiscussionRunner`) |
| 결정 메모 | 작성 `discussion/discussionMemo.ts`, 저장 `discussions/memos/<id>.md`(`persistence/discussion_store.rs`), 브라우저 열기 `ipc/commands/doc_view.rs`, 렌더링 `markdown/renderMarkdown.ts` |
| CLI에서 만들기 `office-task --discuss` | `discussion_cli.rs`(`create`) → 수신함 `persistence/discussion_inbox.rs` → 렌더러 `discussion/discussionInbox.ts`, 에이전트 안내 `office_instructions.rs` |
| `ctl discuss list·status·watch·memo·start·answer` | `control/discussion.rs`(참가자별 `speaking`·`last`), `control/client.rs`(`watch` 루프 `run_discuss_watch`), 쓰기 중계는 렌더러 `discussion/discussionControl.ts` |
| 오피스 회의실 연출 | 맵 `office/map/mapData.ts`의 `meetingRoom`(풍경마다 `meetingRoomAt`으로 둔다), 토의 → 씬 정보 `discussion/officeStage.ts`(`speakingSince`) → `officeBus.onDiscussionStageChanged`(`ipc/sessionBridge.ts`가 보냄) → `office/world/OfficeWorld.ts` → `office/entities/CharacterEntity.ts`·`behaviorFsm.ts`(`meeting` 상태), 분신 `office/entities/MeetingAvatar.ts`(`OfficeWorld.syncMeetingAvatars`), 말풍선·의사봉 `office/entities/DiscussionOverlay.ts`, 회의실 그림 `office/scenes/meetingTiles.ts`(색은 오피스 테마 팔레트, 다른 풍경은 저작 팔레트의 `meet*` 키) |
| 회의록 보드 | 행 파생 `discussion/meetingBoardModel.ts`, 화면 `discussion/MeetingBoard.tsx`(`App.tsx`에 마운트, 붙는 쪽 `boardLeft`), 회의실 화면 사각형 `OfficeScene.publishMeetingRoomRect` → `officeBus.onMeetingRoomRectChanged`, 행 클릭 → 속기록 탭(`openDialog`의 `tab`·`focus`) |
| 속기록 탭·내보내기 | 행·필터·접기·Markdown 엮기 `discussion/transcriptModel.ts`, 화면 `discussion/DiscussionTranscript.tsx`(보기 창 탭은 `DiscussionSection.tsx`의 `DiscussionDetail`, 대화상자는 업무 패널과 무관하게 `App.tsx`의 `DiscussionDialogs`), 임시 HTML은 Rust `open_discussion_transcript` → `doc-view/discussion-transcript-<id>.html` |
| gui 확인 | 시나리오 `discussions`·`meeting`, 스크립트 `scripts/gui-steps/discussion*.mjs` |

### 도구

| 무엇 | 어디 |
|---|---|
| 헤드리스 GUI 확인 `npm run gui:shot` | `scripts/gui-shot.mjs`, 가짜 백엔드·시나리오 `src/renderer/guiHarness/`, 스텝 스크립트 `scripts/gui-steps/` |
| 그 밖의 스크립트 | [scripts/README.md](../scripts/README.md) |

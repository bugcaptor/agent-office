// src/shared/types/api.ts
//
// Domain slice: the renderer-facing AgentOfficeApi surface itself.
// See src/shared/types.ts for the frozen-contract overview.

import type { InboxEntry, InboxRejection, InboxWarning, WorkItem, WorkRepo, SessionSummary, WorkSendTarget, WorkSendRequest, WorkSendResult, WorkFollowUpRequest, AutoRunJudgeRequest, AutoRunJudgeResult, TaskChatRequest, TaskChatResult, OfficeAgentRequest, PlanResolveResult } from './workPanels';
import type { AgentId } from './common';
import type { RolesFile } from './role';
import type { Discussion, DiscussionUtteranceImages, DiscussionSessionRequest, DiscussionSessionResult, DiscussionCollectRequest, CollectedUtterance } from './discussion';
import type {
  CreateSessionOptions,
  CreateSessionResult,
  SessionStateEvent,
  AgentCliEvent,
  SessionTurnRecord,
  SessionEventRecord,
  SessionEventKind,
  AdoptedSessionInfo,
  AvailableShell,
  ClaudeResumeEntry,
  SessionLogPage,
  StudyMaterialResult,
  TerminalScreenSnapshot,
} from './session';
import type { NotificationEvent, ActivityEvent, TurnUsageEvent } from './notification';
import type { PersistedState, CodexImageStatus, GeneratedCodexImage } from './profile';
import type {
  ModelCatalogProvider,
  SummaryProvider,
  SummaryPurpose,
  GetAppSettingsResult,
  AppSettings,
  FolderEditor,
  ControlStatus,
  WebDashAuditEntry,
  WebDashConfig,
  WebDashLabel,
  WebDashLevel,
  WebDashStatus,
} from './settings';
import type { ApiKeyStatus } from './apiKeys';
import type { CharacterZipRead, ZipTextEntry } from './characterBundle';
import type { UpdateInfo, UpdateDownloadProgress } from './appUpdate';
import type { ShellAssistConfig, ShellAssistEndpoint, ShellSuggestion } from './shellAssist';
import type { FileSendRequest, FilesConfig, FilesStatus, FileTarget, FileTransfer, PeerConfig } from './files';
import type { RepoMemo, RepoMemoOverview, RepoMemoWrite, RepoMemoWritten, RepoRef } from './repoMemo';
import type { RepoScript, RepoScriptEdit, RepoScriptRun, RepoScriptStarted, RepoScriptsView } from './repoScripts';
import type { RepoDetailExtra, RepoEntry, RepoMigrationSummary, RepoWorktree, RepoWorktreeCleanResult, WorktreeWork } from './repoRegistry';
import type { QueueTriggerChange, QueueTriggerRun, QueueTriggerTest, QueueTriggerView } from './queueTriggers';
import type { LinkConfig, LinkDiscussionSessionEvent, LinkStatus, LinkTaskEvent, LinkTaskReport, LinkWorkKind, RemoteBoard, RemoteBoardOp, RemoteOffice } from './link';
import type { AwardRecord, AwardSpeech, AwardsFile } from './awards';
import type { DiaryEntry, WorkLogItem } from './diary';
import type { MemoSheet, MemoSheetMeta } from './memo';
import type { UsageSnapshot } from './usage';
import type { ChatDownload, ChatLogPage, PendingAsk, AskAction, ChatLiveStatus, ChatSendOutcome, RemoteSessionOp } from './chatView';

/** Origin of bytes emitted by xterm's `onData` callback. */
export type TerminalInputSource = 'human' | 'terminalResponse';
import type {
  MarkdownListResult,
  MarkdownReadResult,
  MarkdownWriteResult,
} from './markdown';
import type {
  WorkdirListResult,
  WorkdirSearchResult,
  GitStatusResult,
  GitBranchResult,
  GitDiffResult,
  GitDiffMode,
  GitFileHistoryResult,
  GitCommitFilesResult,
} from './git';
import type {
  RunRecipeProbeTarget,
  RunRecipeProcess,
  RunRecipeStartInput,
  RunRecipesReadResult,
  RunRecipeUserInput,
} from './run';
import type { RepositoryAuditItem } from './repositoryAudit';
import type {
  CharacterImageKind,
  CharacterProposal,
  CharacterProposalFieldResult,
} from './characterProposal';

/**
 * Renderer-facing API surface (frozen). Implemented by
 * `src/renderer/ipc/tauriApi.ts` via Tauri commands (invoke) + events
 * (listen) + a dedicated output `Channel` (exact command/event names are
 * in `src/shared/ipc.ts`).
 *
 * Methods are keyed by agentId. Connection setup also returns an opaque
 * sessionId so later preparation can reject requests from an older connection.
 */
export interface AgentOfficeApi {
  /** 보내기 전 점검. `cwd`(업무를 보낼 폴더, `~`는 홈)를 주면 살아 있는 세션이 다른 폴더에서 시작했을 때 `cwdMismatch`·`restartRequired`. */
  inspectWorkSendTarget(agentId: string, cwd?: string): Promise<WorkSendTarget>;
  sendWorkItem(request: WorkSendRequest): Promise<WorkSendResult>;
  sendWorkFollowUp(request: WorkFollowUpRequest): Promise<WorkSendResult>;
  /**
   * 작업 큐 실패 보고를 의뢰한 캐릭터 세션에 넣는다(늦은 peer 답과 같은 대기열, 세션이 없으면 열어서).
   * 다른 머신 캐릭터(`기기id:캐릭터id`)는 연동으로 그 머신에 넘긴다. 실패하면 오류 코드로 거절한다.
   */
  deliverQueueReport(agentId: string, text: string): Promise<unknown>;
  /** 태스크 대화 세션(`task-chat-<taskId>`)을 만들고 맥락 묶음을 첫 프롬프트로 넣는다. 업무 상태는 바꾸지 않는다. */
  openTaskChat(request: TaskChatRequest): Promise<TaskChatResult>;
  /** 일반 에이전트 세션(`office-agent`)을 만들고 지시를 첫 프롬프트로 넣는다. `restart`면 살아 있는 세션을 버리고 연다. */
  openOfficeAgent(request: OfficeAgentRequest, restart?: boolean): Promise<TaskChatResult>;
  /** 토의 참가자 세션(`discuss-<토의 id>.<참가자>`)을 만들고 역할 카드·규칙·주제를 첫 프롬프트로 넣는다. */
  openDiscussionSession(request: DiscussionSessionRequest): Promise<DiscussionSessionResult>;
  /** 토의 세션에 차례 지시 하나를 넣는다. submittedAt이 발언 수집의 since다. */
  sendDiscussionTurn(request: WorkFollowUpRequest): Promise<WorkSendResult>;
  /** 한 차례의 발언(제출 → 마지막 응답 순). 아직 없으면 null. */
  collectDiscussionUtterance(request: DiscussionCollectRequest): Promise<CollectedUtterance | null>;
  /** 그 캐릭터 세션의 마지막 에이전트 응답(claude·codex·pi 전사). 못 찾으면 null. */
  workLastReply(agentId: string, cli: string, cwd: string): Promise<string | null>;
  /** 작업자가 `office-task report`로 남긴 그 태스크의 보고. `since`(epoch ms) 전에 쓰였거나 없으면 null. */
  autoRunReport(taskId: string, since: number): Promise<string | null>;
  autoRunJudge(request: AutoRunJudgeRequest): Promise<AutoRunJudgeResult>;
  /** CLI 자동 진행 요청(`autorun-control` 이벤트)에 답한다. `error`가 있으면 거절이다. */
  autoRunControlReply(requestId: string, error?: string): Promise<boolean>;
  /** CLI 토의 요청(`discussion-control` 이벤트)에 답한다. `error`가 있으면 거절이다. */
  discussionControlReply(requestId: string, error?: string): Promise<boolean>;
  /** 에이전트·CLI(`office-task discuss`)가 남긴 토의를 저장하고, 새로 저장한 것(준비 상태)만 돌려준다. */
  scanDiscussionInbox(): Promise<Discussion[]>;
  scanWorkInbox(): Promise<InboxEntry[]>;
  ackWorkInbox(fileNames: string[]): Promise<void>;
  rejectWorkInbox(rejections: InboxRejection[]): Promise<void>;
  warnWorkInbox(warnings: InboxWarning[]): Promise<void>;
  /** 토의 역할 목록. 파일이 없으면 null(이때만 프리셋을 시드한다). 손상 파일은 reject. */
  loadRoles(): Promise<RolesFile | null>;
  /** 목록 전체를 바꾼다. id 중복·빈 이름은 invalid-roles. */
  saveRoles(file: RolesFile): Promise<void>;
  /** 에이전트·CLI(`office-task role-add` 등)가 남긴 역할 변경을 적용한다. 바뀌었으면 새 목록, 아니면 null. */
  scanRoleInbox(): Promise<RolesFile | null>;
  /** 팀 토의 목록. 파일이 없으면 빈 목록. 손상·미래 버전 파일은 reject. */
  loadDiscussions(): Promise<Discussion[]>;
  /** 토의 하나를 id로 upsert한다. 구조가 틀리면 invalid-discussion. */
  saveDiscussion(discussion: Discussion): Promise<void>;
  /** 없는 id면 아무것도 하지 않는다. */
  deleteDiscussion(id: string): Promise<void>;
  /** 결정 메모를 `<app_data>/discussions/memos/<id>.md`에 쓰고 절대 경로를 돌려준다. 없는 토의면 discussion-memo-missing. */
  saveDiscussionMemo(id: string, markdown: string): Promise<string>;
  /** 결정 메모 본문. 아직 없으면 null. */
  loadDiscussionMemo(id: string): Promise<string | null>;
  /** 결정 메모를 문서 뷰어 HTML로 바꿔 기본 브라우저로 연다. */
  openDiscussionMemo(id: string): Promise<void>;
  /** 렌더러가 엮은 속기록 Markdown을 임시 HTML(`doc-view/discussion-transcript-<id>.html`)로 바꿔 기본 브라우저로 연다. */
  openDiscussionTranscript(id: string, markdown: string): Promise<void>;
  /** 속기록 발언에 적힌 작업 폴더 그림(그림이 있는 발언만). 이 머신에 없는 토의면 빈 목록. */
  discussionImages(id: string): Promise<DiscussionUtteranceImages[]>;
  /** 속기록 그림 하나(`data:` URL). 지워졌으면 null. `index`는 기록 위치, `n`은 `discussionImages`의 순번. */
  discussionImage(id: string, index: number, n: number): Promise<string | null>;
  loadWorkItems(): Promise<WorkItem[]>;
  /** expectedItems가 있으면 디스크가 그 스냅샷일 때만 저장한다. 충돌은 work-items-changed. */
  saveWorkItems(items: WorkItem[], expectedItems?: WorkItem[]): Promise<void>;
  loadSessionSummaries(): Promise<SessionSummary[]>;
  appendSessionSummaries(items: SessionSummary[]): Promise<void>;
  /** 작업 기록에서 발견한 저장소의 읽기 전용 git 점검 결과. */
  repositoryAuditList(): Promise<RepositoryAuditItem[]>;
  /** 점검 화면에서 사용자가 누른 `git push`. 성공하면 그 저장소를 다시 점검한 결과. */
  repositoryAuditPush(path: string): Promise<RepositoryAuditItem>;
  createSession(agentId: string, opts?: CreateSessionOptions): Promise<CreateSessionResult>;
  disposeSession(agentId: string, expected?: { sessionId: string; humanInputRevision: number }): Promise<void>;
  /** fire-and-forget. `terminalResponse` is an xterm protocol reply or focus/mouse report, not a user edit. */
  writeInput(agentId: string, data: string, source?: TerminalInputSource): void;
  resize(agentId: string, cols: number, rows: number): void;
  clearNotifications(agentId: string, ids?: string[]): void;
  listNotifications(agentId: string): Promise<NotificationEvent[]>;
  loadState(): Promise<PersistedState>;
  saveState(state: PersistedState): Promise<void>;
  setBadgeCount(n: number): void;
  /** 초상 PNG(base64, data: prefix 없음) 저장. */
  savePortrait(agentId: string, pngBase64: string): Promise<void>;
  /** 초상 base64를 반환, 파일 없으면 null. */
  loadPortrait(agentId: string): Promise<string | null>;
  /** 초상 파일 삭제(없어도 성공). */
  deletePortrait(agentId: string): Promise<void>;
  /** 커스텀 스프라이트 시트 PNG(base64, data: prefix 없음, 64×16) 저장. */
  saveSprite(agentId: string, pngBase64: string): Promise<void>;
  /** 스프라이트 시트 base64를 반환, 파일 없으면 null. */
  loadSprite(agentId: string): Promise<string | null>;
  /** 스프라이트 파일 삭제(없어도 성공). */
  deleteSprite(agentId: string): Promise<void>;
  /** 미니미 픽셀아트 PNG(base64, data: prefix 없음, 단일 N×N) 저장. */
  saveMinimi(agentId: string, pngBase64: string): Promise<void>;
  /** 미니미 PNG base64를 반환, 파일 없으면 null. */
  loadMinimi(agentId: string): Promise<string | null>;
  /** 미니미 파일 삭제(없어도 성공). */
  deleteMinimi(agentId: string): Promise<void>;
  /** 머리 위 라벨 요약: 캡처한 provider의 로컬 CLI를 호출한다. 호출마다 사용자 구독/크레딧을 소모할 수 있다.
   *  purpose로 백엔드 타임아웃을 고른다(#66) — 기본 "label"(20초), 일기는 "diary"(120초). */
  summarizeText(
    provider: SummaryProvider,
    instruction: string,
    text: string,
    purpose?: SummaryPurpose,
  ): Promise<string>;
  /** 설정 화면의 서비스별 모델 목록(kbm #2fc). provider마다 소스가 다르다 —
   *  OpenRouter는 키 없는 공개 카탈로그, Anthropic·claude는 저장된 키로 부르는
   *  `/v1/models`, opencode는 로컬 `opencode models` CLI, 나머지(codex·gemini·
   *  agy)는 라이브 소스가 없어 **빈 배열**이다. 빈 배열도 실패도 정상 흐름이며
   *  호출측이 정적 프리셋 폴백으로 조용히 강등한다. 기능을 켜기 전에도 부를 수
   *  있다(어떤 모델을 고를 수 있는지는 켜기 전에 보여야 한다). */
  listProviderModels(provider: ModelCatalogProvider): Promise<string[]>;
  /** 업무 기본 에이전트 모델 칸의 추천 목록 — 그 CLI가 현재 계정에서 읽어 온 값.
   * 실행 허용 목록이 아니다. */
  workAgentModels(cli: string): Promise<string[]>;
  /** 로컬 codex CLI 설치 여부. 미설치도 정상 응답(available:false)이다 —
   *  프로필 편집의 "Codex로 생성" 모드가 버튼 활성/설치 안내를 정하는 데 쓴다. */
  codexImageStatus(): Promise<CodexImageStatus>;
  /** codex CLI의 내장 이미지 생성으로 PNG 1장. 실측 1~3분이 걸리고 사용자의
   *  Codex 사용량을 차감한다. 실패 메시지는 앱 공통의 `"{code}: {상세}"` 형태로,
   *  미설치는 `"codex-not-found: …"`다(요약기와 같은 `-not-found` 관례). */
  generateCodexImage(prompt: string): Promise<GeneratedCodexImage>;
  /** GitHub 최신 릴리즈를 확인한다. 네트워크·GitHub 오류는 reject. */
  checkAppUpdate(): Promise<UpdateInfo>;
  /** 최신 릴리즈의 이 OS용 설치 파일을 받아 SHA-256을 대조하고 OS에 연다(macOS DMG 창,
   *  Windows setup.exe 실행). 연 버전을 돌려준다. 실패 코드: `already-downloading`,
   *  `not-newer`, `no-asset`, `checksum-mismatch`, `open-failed: …`, 그 밖은 네트워크 오류. */
  downloadAppUpdate(onProgress: (progress: UpdateDownloadProgress) => void): Promise<string>;
  /** 앱 전역 opt-in 설정 로드. 인자 없음. */
  getAppSettings(): Promise<GetAppSettingsResult>;
  /** 앱 전역 opt-in 설정 저장. 바꾼 키만 보내면 백엔드가 현재 값에 병합한다
   *  (렌더러 사본 전체로 CLI 변경을 덮지 않게, 수정 F6). */
  setAppSettings(patch: Partial<AppSettings>): Promise<void>;
  /** 프로젝트 cwd의 캐릭터 조사 결과와 손 등록 레시피를 함께 읽는다. */
  runRecipesRead(root: string): Promise<RunRecipesReadResult>;
  /** 앱 소유 user 파일을 전체 교체한다. */
  runRecipesUserSave(root: string, recipes: RunRecipeUserInput[]): Promise<void>;
  /** 캐릭터가 쓴 조사 결과 파일만 비운다. */
  runRecipesAgentClear(root: string): Promise<void>;
  /** 조사 파일 절대 경로를 계산하고 부모 폴더를 만든다. */
  runRecipesProbeTarget(root: string): Promise<RunRecipeProbeTarget>;
  /** 레시피를 캐릭터 PTY와 분리한 전용 프로세스로 시작한다. */
  runRecipeStart(input: RunRecipeStartInput): Promise<RunRecipeProcess>;
  /** 캐릭터에 속한 현재 실행 프로세스. 없거나 끝났으면 null이다. */
  runRecipeStatus(agentId: string): Promise<RunRecipeProcess | null>;
  /** 캐릭터에 속한 실행 프로세스와 그 자식 프로세스를 종료한다. */
  runRecipeStop(agentId: string): Promise<void>;
  /** 작업 중 잠자기 방지(#68) — "일하는 캐릭터 있음(true)/없음(false)" 통지.
   * true는 lease를 갱신하므로 주기적으로 재호출한다. 설정이 꺼져 있으면 백엔드가
   * 조용히 무시한다. */
  setKeepAwake(active: boolean): Promise<void>;
  /** 마스코트 창(#72) 표시/숨김. 창은 항상 존재하고 표시만 토글된다. */
  setMascotVisible(visible: boolean): Promise<void>;
  /** 마스코트 클릭(#72) — main 창과 해당 터미널을 연다. 마스코트 창에서만
   * 호출한다. */
  mascotActivate(agentId: string): Promise<void>;
  /** 마스코트 신호등 — 창 크기·위치를 한 번에
   * 적용한다. 인자 전부 **물리 px**(mascot 창이 dpr로 환산해 넘긴다). 창이
   * 없으면 조용히 no-op. */
  setMascotLayout(width: number, height: number, x: number, y: number): Promise<void>;
  /** 요약기용 API 키 상태(존재 여부 bool만 — 키 값은 절대 오지 않는다). */
  apiKeyStatus(): Promise<ApiKeyStatus>;
  /** API 키 저장. undefined 필드는 기존 값 유지, "" 는 삭제. */
  setApiKeys(anthropic?: string, openrouter?: string, opencode?: string): Promise<ApiKeyStatus>;
  /** CLI 제어(#55) 상태 조회 — 서버 기동·승인 여부·포트·app_data 경로. */
  controlStatus(): Promise<ControlStatus>;
  /** CLI 제어를 승인(토큰 발급). 2단계 옵트인의 2단계. */
  controlApprove(): Promise<void>;
  /** CLI 제어 승인 취소(토큰 폐기). 이후 모든 CLI 요청 401. */
  controlRevoke(): Promise<void>;
  /** 터미널 탭 대화 보기: 그 탭 세션의 CLI 전사 한 쪽(`after`·`epoch`는 이어 받기). */
  /** 다른 머신 캐릭터(`기기id:캐릭터id`)의 현재 터미널 화면 스냅샷(재시작 경고 미리보기). 없거나 미지원이면 null. */
  chatViewTerminalScreen(agentId: AgentId): Promise<TerminalScreenSnapshot | null>;
  chatViewLog(agentId: AgentId, after?: number, epoch?: number): Promise<ChatLogPage>;
  /** 대화 보기 로그의 이미지(`data:` URL). 오래되어 비웠으면 null. */
  chatViewImage(agentId: AgentId, imageId: string): Promise<string | null>;
  /** Saves a log attachment at the selected path, or returns false on cancellation. */
  chatViewDownload(agentId: AgentId, source: ChatDownload): Promise<boolean>;
  /** 그 탭 세션이 답을 기다리는 권한 요청·질문. */
  chatViewAsks(agentId: AgentId): Promise<PendingAsk[]>;
  /** 권한 요청·질문에 답한다(터미널에서 먼저 답했으면 `ask-gone`). `agentId`가 다른 머신 캐릭터면 그 머신에서 답한다. */
  chatViewAnswer(askId: string, action: AskAction, answers?: Record<string, string>, message?: string, agentId?: AgentId): Promise<void>;
  /** 대화 보기에서 쓴 지시를 같은 세션에 넣는다. 작업 중이면 대기열에 쌓아 턴이 끝날 때 넣는다. */
  /** `now`: 대기열을 건너뛰고 도는 턴을 끊어 바로 보낸다. */
  chatViewSend(agentId: AgentId, text: string, now?: boolean): Promise<ChatSendOutcome>;
  /** 지금 상태(생각 중·멈춤 판정 재료)와 보낼 메시지 대기열. */
  chatViewStatus(agentId: AgentId): Promise<ChatLiveStatus>;
  /** 대기열 메시지 하나를 뺀다(이미 넣었으면 `queue-gone`). */
  chatViewCancelQueued(agentId: AgentId, id: string): Promise<void>;
  /** 다른 머신 캐릭터(`기기id:캐릭터id`)의 세션 열기·이어하기·닫기·중단. 그 머신이 끊겼으면 `link-device-offline`. */
  chatViewRemoteOp(agentId: AgentId, op: RemoteSessionOp): Promise<void>;
  /** 웹 상태판 상태(설정·접속 주소·접속 수). */
  webDashStatus(): Promise<WebDashStatus>;
  /** 웹 상태판 설정을 저장하고 서버를 그에 맞춘다. */
  webDashConfigure(config: WebDashConfig): Promise<WebDashStatus>;
  /** 웹 상태판 초대 토큰을 새로 만든다(옛 초대 주소는 막히고 허용된 기기는 그대로). */
  webDashRotateToken(): Promise<WebDashStatus>;
  /** 기기 등록 요청을 고른 등급으로 허용한다(이미 사라졌으면 `pair-gone`). */
  webDashPairApprove(requestId: string, level: WebDashLevel): Promise<WebDashStatus>;
  /** 기기 등록 요청을 거절한다(이미 사라졌으면 `pair-gone`). */
  webDashPairDeny(requestId: string): Promise<WebDashStatus>;
  /** 허용된 기기의 등급을 바꾼다(없으면 `device-gone`). */
  webDashDeviceLevel(deviceId: string, level: WebDashLevel): Promise<WebDashStatus>;
  /** 허용된 기기의 이름을 바꾼다(없으면 `device-gone`). */
  webDashDeviceRename(deviceId: string, name: string): Promise<WebDashStatus>;
  /** 기기 하나를 해제한다(없으면 `device-gone`). */
  webDashDeviceRevoke(deviceId: string): Promise<WebDashStatus>;
  /** 모든 기기를 해제하고 초대도 새로 만든다. */
  webDashDeviceRevokeAll(): Promise<WebDashStatus>;
  /** 최근 접속 기록(새것이 앞, 기본 50줄). */
  webDashAudit(limit?: number): Promise<WebDashAuditEntry[]>;
  /** 렌더러에만 있는 캐릭터 라벨을 웹 상태판에 넘긴다(통째로 교체). */
  webDashPublishLabels(labels: Record<string, WebDashLabel>): Promise<void>;
  /** 이 머신 풍경(🎨)을 Rust 상태에 올린다 — 웹 상태판 `/api/state`의 `scene`, 연동 호스트에 올리는 저장소 보고의 `scene`. */
  officeScenePublish(scene: string): Promise<void>;
  /** 웹 명령(`web-dash-control` 이벤트)에 답한다. `error`가 있으면 거절이다. */
  webDashControlReply(requestId: string, error?: string, data?: unknown): Promise<boolean>;
  /** 머신 연동 상태. */
  linkStatus(): Promise<LinkStatus>;
  /** 모드·호스트 주소를 저장하고 건다. 주소가 잘못되면 이유 코드로 거절한다. */
  linkConfigure(config: LinkConfig): Promise<LinkStatus>;
  /** 호스트: 새 페어링 코드를 띄운다(5분). */
  linkStartPairing(): Promise<LinkStatus>;
  linkCancelPairing(): Promise<LinkStatus>;
  /** 호스트: 페어링된 기기 하나를 해제한다(붙어 있으면 끊긴다). */
  linkRevokeDevice(deviceId: string): Promise<LinkStatus>;
  /** 클라이언트: 호스트 주소와 호스트가 띄운 코드로 페어링한다. */
  linkPair(address: string, code: string): Promise<LinkStatus>;
  /** 클라이언트: 이 기기의 페어링을 지운다. */
  linkForgetHost(): Promise<LinkStatus>;
  /** 호스트: 붙은 머신들의 캐릭터(오피스 머신별 층). 호스트 모드가 아니면 빈 목록. */
  linkRemote(): Promise<RemoteOffice>;
  /** 호스트: 원격 캐릭터(`기기id:캐릭터id`)의 머신에 업무 일을 묻는다(보내기·후속 지시·마지막 응답·사용량). */
  linkWork(agentId: string, kind: LinkWorkKind, data: Record<string, unknown>): Promise<unknown>;
  /** 클라이언트: 받은 업무의 진행 상태를 호스트에 올린다. */
  linkTaskReport(report: LinkTaskReport): Promise<void>;
  /** 호스트: 붙은 머신들이 마지막으로 올린 받은 업무 진행 상태. */
  linkTaskStates(): Promise<LinkTaskEvent[]>;
  /** 호스트: 다른 머신 업무 보드. 끊긴 머신은 마지막 사본(`readOnly`). 오류는 `link-board-unsupported`·`link-unknown-device` 따위. */
  linkBoardList(deviceId: string, allDone?: boolean): Promise<RemoteBoard>;
  /** 호스트: 다른 머신 업무 보드 조작(그 머신에서 한다). 답은 그 머신 렌더러의 답. 끊겼으면 `link-board-offline`. */
  linkBoardOp(deviceId: string, op: RemoteBoardOp): Promise<unknown>;
  /** 파일 보내기 설정·받은 파일 폴더. */
  filesStatus(): Promise<FilesStatus>;
  filesConfigure(config: FilesConfig): Promise<FilesStatus>;
  /** 에이전트끼리 조회·대화(`office-peer`) 설정. */
  peerConfig(): Promise<PeerConfig>;
  peerConfigure(config: PeerConfig): Promise<PeerConfig>;
  /** 보낼 수 있는 머신·캐릭터(이 머신이 먼저). */
  filesTargets(): Promise<FileTarget[]>;
  /** 보낸·받은 기록(최근 200건). */
  filesList(): Promise<FileTransfer[]>;
  /** 보내기를 시작한다. 대상이 끊겼거나 받기를 껐으면 이유 코드로 거절한다. */
  filesSend(request: FileSendRequest): Promise<FileTransfer>;
  filesCancel(id: string): Promise<void>;
  /** 끊겨 멈춘 전송을 받은 데까지 이어 보낸다. */
  filesResume(id: string): Promise<void>;
  /** 끝난 기록 한 건을 지운다(받은 파일은 그대로). */
  filesForget(id: string): Promise<void>;
  /** 보낼 파일들(또는 폴더들)을 고른다. 취소하면 빈 목록. */
  filesPick(folders: boolean): Promise<string[]>;
  /** 받은 파일을 Finder·탐색기에서 보인다. 경로가 없으면 받은 파일 폴더를 연다. */
  filesReveal(path?: string): Promise<void>;
  /** 저장소 공유 메모: 상태와 저장소 목록(메모가 있는 것 + 캐릭터들이 쓰는 것). */
  repoMemoOverview(): Promise<RepoMemoOverview>;
  /** 폴더가 든 저장소(git이 아니면 kind `none`). */
  repoMemoRepoOf(dir: string): Promise<RepoRef>;
  /** 저장소 하나의 메모(쓴 적이 없으면 빈 메모). */
  repoMemoRead(repo: RepoRef): Promise<RepoMemo>;
  /** 쓰기 하나. 오류는 코드 문자열(`repo-memo-*`, 판이 다르면 `repo-memo-conflict`). */
  repoMemoWrite(request: RepoMemoWrite): Promise<RepoMemoWritten>;
  /** 저장소 등록부 전부, 층 순서(아래층부터). */
  repoList(): Promise<RepoEntry[]>;
  /** 폴더가 든 저장소를 맨 위 층으로 더한다. 오류: `repo-not-dir`·`repo-not-git`·`repo-exists`. */
  repoAdd(path: string): Promise<RepoEntry>;
  /** 이름 바꾸기. 오류: `repo-bad-name`·`repo-not-found`. */
  repoRename(id: string, name: string): Promise<RepoEntry>;
  /** 저장소의 워크트리 기본값. null이면 설정 기본값을 따른다. */
  repoSetWorktree(id: string, worktree: boolean | null): Promise<RepoEntry>;
  /** 폴더 메모(한 줄). 빈 글이면 지운다. 오류: `repo-bad-note`(너무 김)·`repo-not-found`. */
  repoSetNote(id: string, note: string): Promise<RepoEntry>;
  repoSetDefaultCheckout(id: string): Promise<RepoEntry[]>;
  /** 등록부에서만 뺀다(폴더·업무는 그대로). */
  repoRemove(id: string): Promise<RepoEntry[]>;
  /** 층 순서. `ids`는 아래층부터 모든 항목의 id(`repo-reorder-mismatch`). */
  repoReorder(ids: string[]): Promise<RepoEntry[]>;
  /**
   * 업무 작업 폴더를 준비하고 경로를 돌려준다(등록부 경로 + 브랜치·워크트리·하위 경로, `link::repos::prepare`).
   * repo가 없거나 `{none:true}`면 홈. 오류: `work-repo-missing`(등록부에 없음)·`link-*`(git 준비 실패).
   */
  /** `label`: 워크트리를 새로 만들 때 이름(`<슬러그>-<id>`)을 지을 글 — 주인 업무 제목, 업무 없이 시작이면 첫 지시. */
  repoPrepareWork(taskId: string, repo: WorkRepo | null, label?: string): Promise<string>;
  /** 저장소 상세의 메모 목차·스크립트 수·최근 세션·git(앱 타워 오른쪽 패널). */
  repoDetailExtra(id: string): Promise<RepoDetailExtra>;
  /** 저장소의 업무 워크트리와 상태. 오류: `repo-not-found`. */
  repoWorktrees(id: string): Promise<RepoWorktree[]>;
  /**
   * 워크트리 정리: 병합됐고 깨끗하고 쓰는 세션이 없는 것만 지운다(앱이 만든 `office/…` 브랜치도). `only`면 그 하나만,
   * `ids`면 그 목록만(정리 검토에서 사람이 고른 것 — 지우기 전에 다시 판정해 조건이 바뀐 것은 건너뛴다).
   * `byHand`면 업무가 안 끝났거나 막 만든 것도 지운다(저장소 탭 줄마다 지우기).
   */
  repoWorktreesClean(id: string, options?: { only?: string; ids?: string[]; byHand?: boolean }): Promise<RepoWorktreeCleanResult>;
  /** 세션이 떠나려는 워크트리의 남은 작업. `paths`는 세션 시작·지금 폴더, `target`은 새로 열 폴더(그 워크트리 안이면 뺀다). */
  worktreeLeavingWork(paths: string[], target?: string): Promise<WorktreeWork[]>;
  /** 이번 기동의 저장소 분리 이주 요약. 한 번만 돌려주고, 없으면 null. */
  repoMigrationNotice(): Promise<RepoMigrationSummary | null>;
  /** 저장소 스크립트: 캐릭터 작업 폴더 저장소의 스크립트와 이 클론의 실행들. */
  repoScriptsForAgent(agentId: string): Promise<RepoScriptsView>;
  /** 그 캐릭터 저장소에 새 스크립트(비활성으로 시작). */
  repoScriptsAdd(agentId: string, label: string, script: string, note: string, timeoutMin?: number): Promise<RepoScript>;
  /** 고친다(바뀌면 다시 비활성). */
  repoScriptsEdit(key: string, id: string, change: RepoScriptEdit): Promise<RepoScript>;
  repoScriptsDelete(key: string, id: string): Promise<void>;
  repoScriptsReorder(key: string, ids: string[]): Promise<void>;
  /** 사람이 켜고 끈다(지금 내용에 묶인다). 앱에만 있다. */
  repoScriptsSetEnabled(key: string, id: string, enabled: boolean): Promise<void>;
  /** 실행. 같은 클론에서 작업 중인 캐릭터가 있고 `force`가 아니면 시작하지 않고 `busy`를 돌려준다. */
  repoScriptsRun(agentId: string, scriptId: string, force: boolean): Promise<RepoScriptStarted>;
  repoScriptsStop(agentId: string, runId: string): Promise<void>;
  /** 실패를 LLM으로 설명받는다(`provider`가 비면 요약기 설정). 바로 `pending`인 실행을 돌려준다. */
  repoScriptsExplain(agentId: string, runId: string, provider?: string): Promise<RepoScriptRun>;
  /** 실패를 그 캐릭터에게 메시지로 맡긴다. */
  repoScriptsHandoff(agentId: string, runId: string): Promise<unknown>;
  /** 이 머신의 작업 큐 트리거 전부. */
  queueTriggersList(): Promise<QueueTriggerView[]>;
  /** 만들거나 고친다(언제나 꺼진 채로 저장). */
  queueTriggerSet(rootId: string, change: QueueTriggerChange): Promise<QueueTriggerView>;
  queueTriggerDelete(rootId: string): Promise<void>;
  /** 사람이 켜고 끈다(지금 내용·큐 담당에 묶인다). 앱에만 있다. */
  queueTriggerSetEnabled(rootId: string, enabled: boolean): Promise<QueueTriggerView>;
  /** 시험 실행: 끝날 때까지 기다린다. 요청을 만들지 않고 본 key도 그대로 둔다. 꺼져 있어도 된다. */
  queueTriggerTest(rootId: string): Promise<QueueTriggerTest>;
  /** 지금 한 번(켜져 있고 큐도 켜져 있어야 한다). 시작한 실행을 바로 돌려준다. */
  queueTriggerRunNow(rootId: string): Promise<QueueTriggerRun>;
  queueTriggerStop(rootId: string): Promise<void>;
  /** 본 key를 모두 잊는다. */
  queueTriggerResetSeen(rootId: string): Promise<QueueTriggerView>;
  /** 최근 실행(오래된 것부터, 도는 것이 맨 뒤). */
  queueTriggerRuns(rootId: string): Promise<QueueTriggerRun[]>;
  /** 셸 도우미(머신 셸) LLM 설정(`shell-assist.json`). */
  shellAssistGetConfig(): Promise<ShellAssistConfig>;
  /** 저장하고 다듬은 값을 돌려준다. */
  shellAssistSetConfig(config: ShellAssistConfig): Promise<ShellAssistConfig>;
  /** 연결 확인: 그 엔드포인트의 모델 목록(`/v1/models`). */
  shellAssistListModels(endpoint: ShellAssistEndpoint): Promise<string[]>;
  /** 머신 셸에 말로 시킨 것 → 명령 하나(실행하지 않는다). */
  shellAssistSuggest(text: string): Promise<ShellSuggestion>;
  /** 사용 가능한 셸 목록. Windows 외 플랫폼은 빈 배열. */
  listAvailableShells(): Promise<AvailableShell[]>;
  /** 디렉터리를 Visual Studio Code로 연다. VS Code 미설치/경로 부재 시 reject. */
  openInVscode(path: string): Promise<void>;
  openFolderInEditor(path: string, editor: FolderEditor): Promise<void>;
  /** 디렉터리를 OS 기본 터미널 앱으로 연다. 경로 부재/실행 실패 시 reject. */
  openInTerminal(path: string): Promise<void>;
  /** 디렉터리를 OS 파일 탐색기(macOS Finder / Windows 탐색기 / Linux 기본 파일
   * 관리자)로 연다. 경로 부재/실행 실패 시 reject. */
  openInFileManager(path: string): Promise<void>;
  /** 셸 출력(터미널 버퍼 plain text)을 임시 .txt로 쓰고 설정한 외부 에디터로
   * 연다. 쓴 파일의 절대 경로를 반환, 쓰기/실행 실패 시 reject. */
  exportTerminalOutput(agentName: string, content: string): Promise<string>;
  /** 네이티브 폴더 선택 다이얼로그. 선택한 절대 경로, 취소 시 null.
   * `initialDir`이 실존 디렉터리면 거기서 시작한다(`~` 확장 포함). */
  pickDirectory(initialDir?: string): Promise<string | null>;
  /** 캐릭터 번들(#77) 내보내기 — 저장 다이얼로그로 UTF-8 텍스트를 쓴다.
   * 저장한 절대 경로, 취소 시 null. `defaultName`은 초기 파일명. */
  exportCharacterFile(defaultName: string, content: string): Promise<string | null>;
  /** 캐릭터 번들(#77) 가져오기 — 열기 다이얼로그로 고른 파일 텍스트를 반환.
   * 취소 시 null. 파싱/검증은 호출부가 수행한다. */
  importCharacterFile(): Promise<string | null>;
  /** 캐릭터 묶음 내보내기 — 저장 다이얼로그(zip)로 고른 곳에 번들 텍스트들을 zip으로 쓴다.
   * `name`은 zip 안 파일 이름(같은 이름은 번호를 붙인다). 저장한 절대 경로, 취소 시 null. */
  exportCharactersZip(defaultName: string, filterName: string, entries: ZipTextEntry[]): Promise<string | null>;
  /** 캐릭터 묶음 가져오기 — 열기 다이얼로그(zip)로 고른 zip 안의 `.json`들을 텍스트로 읽는다.
   * 너무 크거나 UTF-8이 아닌 `.json`은 `skipped`에 zip 안 경로로. 취소 시 null. */
  importCharactersZip(filterName: string): Promise<CharacterZipRead | null>;
  /** 캐릭터 일기(#65) 내보내기 — 저장 다이얼로그로 위치를 고르게 하고, 고른
   * 확장자가 `.json`이면 `json`을, 아니면 `markdown`을 쓴다(둘 다 미리 만들어
   * 넘긴다). 저장한 절대 경로, 취소 시 null. */
  exportDiaryFile(defaultName: string, markdown: string, json: string): Promise<string | null>;
  /** 업무 목록 내보내기 — 저장 다이얼로그로 UTF-8 JSON을 쓴다. `filterName`은
   * 다이얼로그 형식 이름. 저장한 절대 경로, 취소 시 null. */
  exportWorkItemsFile(defaultName: string, filterName: string, content: string): Promise<string | null>;
  /** 업무 목록 가져오기 — 열기 다이얼로그로 고른 파일 텍스트. 취소 시 null. */
  importWorkItemsFile(filterName: string): Promise<string | null>;
  /** 플랜 마크다운을 주어진 보드와 맞춘다(쓰지 않는다). `repos`는 `repo:` 이름 풀기용 이 머신 등록부. */
  planMdResolve(request: { markdown: string; items: WorkItem[]; repos: RepoEntry[]; force: boolean; newIds?: string[] }): Promise<PlanResolveResult>;
  /** 플랜 하나를 마크다운으로(`repo:`는 등록부 이름, 겹치면 key). 실패하면 `PlanIssue`로 거절한다. */
  planMdExport(rootId: string, items: WorkItem[], repos: RepoEntry[]): Promise<string>;
  /** 채워 쓸 플랜 템플릿(설명은 `lang`). */
  planMdTemplate(lang: string): Promise<string>;
  /** 플랜 마크다운 저장(.md). 저장한 경로, 취소 시 null. */
  savePlanMdFile(defaultName: string, filterName: string, content: string): Promise<string | null>;
  /** 플랜 마크다운 열기. 텍스트, 취소 시 null. */
  openPlanMdFile(filterName: string): Promise<string | null>;
  /** Returns an unsubscribe function. `bytes` is the raw stream byte count of
   * this batch (#49); the renderer accumulates it on write to derive snapshot
   * offsets. Restore snapshots deliver `bytes === 0`. */
  onData(agentId: string, cb: (data: string, bytes: number) => void): () => void;
  onSessionState(cb: (e: SessionStateEvent) => void): () => void;
  /** 에이전트 CLI가 떴다·내려갔다(책상 앉기 기준). */
  onAgentCli(cb: (e: AgentCliEvent) => void): () => void;
  /** 지금 에이전트 CLI가 도는 캐릭터들(부팅 시 한 번). */
  getAgentClis(): Promise<AgentCliEvent[]>;
  onNotification(cb: (n: NotificationEvent) => void): () => void;
  onNotificationCleared(cb: (p: { agentId: string; ids: string[] }) => void): () => void;
  /** activity-event(prompt/tool) 구독. Returns an unsubscribe function. */
  onActivity(cb: (e: ActivityEvent) => void): () => void;
  /** turn-usage(한 턴의 토큰 사용량) 구독. notification-new와 독립된 채널이라
   * 서브에이전트로 억제된 Stop에서도 온다. Returns an unsubscribe function. */
  onTurnUsage(cb: (e: TurnUsageEvent) => void): () => void;
  /** 호스트: 붙은 머신이 받은 업무의 진행 상태를 올렸다. */
  onLinkTask(cb: (e: LinkTaskEvent) => void): () => void;
  /** 클라이언트: 호스트가 이 머신에 토의 참가자 세션을 열었다·닫았다. */
  onLinkDiscussionSession(cb: (e: LinkDiscussionSessionEvent) => void): () => void;
  onFileTransfers(cb: (list: FileTransfer[]) => void): () => void;
  onFileReceived(cb: (t: FileTransfer) => void): () => void;
  /** app-settings-changed(백엔드가 저장한 새 설정 전체) 구독. Returns an unsubscribe function. */
  onAppSettingsChanged(cb: (settings: AppSettings) => void): () => void;
  /** 완료된 턴 1건을 로컬 시계열 로그에 append (fire-and-forget). */
  appendSessionTurn(record: SessionTurnRecord): void;
  /** 누적된 세션 턴 기록 전체를 읽는다(통계용). 손상된 줄은 건너뛴다. */
  loadSessionTurns(): Promise<SessionTurnRecord[]>;
  /** 캐릭터 일기(#56) 한 편을 per-agent 로그에 append. 생성은 렌더러가
   * summarizeText로 이미 마친 상태 — 여기선 저장만 한다. */
  appendDiaryEntry(agentId: string, entry: DiaryEntry): Promise<void>;
  /** 한 캐릭터의 일기 전체(작성순)를 읽는다(열람 오버레이용). 손상된 줄은 건너뛴다. */
  loadDiary(agentId: string): Promise<DiaryEntry[]>;
  /** 캐릭터 일기(#60) 작업 로그 버퍼 전체를 스냅샷 저장한다. `items`가 비면
   * 스냅샷 파일을 삭제한다(일기화로 소진된 캐릭터). 렌더러가 디바운스로 호출. */
  saveWorkLog(agentId: string, items: WorkLogItem[]): Promise<void>;
  /** 전 캐릭터의 작업 로그 스냅샷을 읽는다(부팅 복원용). 손상/부재는 건너뛴다. */
  loadWorkLogs(): Promise<Record<string, WorkLogItem[]>>;
  /** 이 달의 우수사원 시상 파일 전체를 읽는다. 파일이 없으면 빈 문서(version 1).
   *  손상·미래 버전이면 reject하며, 그 경우에도 백엔드는 파일을 덮어쓰지 않는다. */
  loadAwards(): Promise<AwardsFile>;
  /** 한 달치 시상을 확정한다(write-once — 같은 달이 이미 있으면 아무것도 하지 않고
   *  현재 파일을 그대로 돌려준다). `portraitAgentId`를 주면 그 캐릭터의 현재 초상을
   *  확정 시점 스냅샷으로 복사한다. 복사에 실패하면(원본 부재 포함) 저장되는
   *  레코드의 `winner.hasPortrait`가 false로 낮춰진다. 반환은 갱신된 파일 전체. */
  finalizeAward(record: AwardRecord, portraitAgentId?: string): Promise<AwardsFile>;
  /** 해당 월 레코드에 수상 소감을 append한다(이전 소감 보존). 없는 달이면 reject. */
  appendAwardSpeech(month: string, speech: AwardSpeech): Promise<AwardsFile>;
  /** 확정 시점 초상 스냅샷을 base64(헤더 없는 표준 base64)로 읽는다. 없으면 null. */
  loadAwardPortrait(month: string): Promise<string | null>;
  /** 포스트잇 메모(#79) 현재 장을 읽는다. 없으면 백엔드가 새 빈 장을 만들어
   *  돌려주므로 "장이 없는 상태"는 렌더러에 존재하지 않는다. */
  loadMemo(agentId: AgentId): Promise<MemoSheet>;
  /** 지목한 장의 본문을 교체하고 `updated`를 갱신한다(디바운스 자동저장).
   *  `created`와 이미 붙은 `archived` 스탬프는 백엔드가 보존한다. */
  saveMemo(agentId: AgentId, sheetId: string, content: string): Promise<void>;
  /** 현재 장을 통째로 아카이브(삭제 아님)하고 새 빈 장을 돌려준다. */
  archiveMemoSheet(agentId: AgentId): Promise<MemoSheet>;
  /** 아카이브된 장들의 메타 목록(최신순, 본문 제외). */
  listMemoArchive(agentId: AgentId): Promise<MemoSheetMeta[]>;
  /** 특정 장 전체(본문 포함) — 아카이브 열람용. 없으면 reject. */
  readMemoSheet(agentId: AgentId, sheetId: string): Promise<MemoSheet>;
  /** 캐릭터 삭제 시 그 캐릭터의 메모 폴더를 통째로 정리한다. 부재는 무해 통과. */
  deleteMemos(agentId: AgentId): Promise<void>;
  /** 세션 이벤트 시계열에서 `fromAt..=toAt`(epoch ms) 범위를 읽는다(분석 패널용,
   * 터미널 요약 바 사용량 시드용). 없는 파일·손상 줄은 건너뛰며 항상 성공한다.
   * `(at, runId, seq)` 정렬. `kinds`를 넘기면 그 kind만 받는다(백엔드가 파싱
   * 직후 버림) — 생략하면(옵션) 현행
   * 그대로 전체를 받는다(분석 패널은 이 인자를 안 쓴다). */
  loadSessionEvents(
    fromAt: number,
    toAt: number,
    kinds?: SessionEventKind[],
  ): Promise<SessionEventRecord[]>;
  /** 한 캐릭터의 세션 로그 목록 한 페이지(최신순). 없는 캐릭터·읽기 실패는
   * 빈 페이지로 흡수돼 항상 성공한다. `limit`은 백엔드가 1..100으로 클램프한다. */
  listSessionLogs(agentId: AgentId, offset: number, limit: number): Promise<SessionLogPage>;
  /** 세션 로그 파일을 설정한 외부 에디터로 연다. 로그 폴더 밖 경로는 reject. */
  openSessionLog(path: string): Promise<void>;
  /** 세션 로그 하나로 회고·학습자료(.md)를 만든다(수동 트리거, 수십 초 걸린다).
   * 요약기 옵트인이 꺼져 있으면 `summarizer-disabled`로 reject. */
  generateStudyMaterial(agentId: AgentId, path: string): Promise<StudyMaterialResult>;
  /** 세션 핸드오프(unix 전용) 지원 여부. Windows 등 미지원 플랫폼은 false. */
  handoffSupported(): Promise<boolean>;
  /** 종료 시 살아있는 세션들을 `sessiond` 데몬으로 넘긴다. `snapshots`는
   * agentId -> 직렬화된 터미널 화면(스크롤백 포함, xterm SerializeAddon
   * 출력) -- 데몬이 핸드오프 이전 화면을 보관할 방법이 이것뿐이므로 실어
   * 보낸다. 넘긴 세션 수를 반환. */
  handoffSessions(snapshots: Record<string, string>): Promise<number>;
  /** 부팅 시 1회 — 데몬에 남아있던 세션을 되찾는다. 미지원/데몬 없음이면 빈 배열. */
  adoptDetachedSessions(): Promise<AdoptedSessionInfo[]>;
  /** Claude 세션 이어하기 후보 목록(agentId → 최신 1건). 메뉴를 열 때 조회한다.
   * 캡처된 적 없는 에이전트는 키가 없다(빈 객체 가능). */
  listClaudeResumeSessions(): Promise<Record<AgentId, ClaudeResumeEntry>>;
  /** 구독 사용량(rate limit) 스냅샷을 홈 디렉터리 로컬 캐시에서 읽는다.
   * 파싱 실패한 provider는 null이며 호출 자체는 항상 성공한다. OpenRouter·OpenCode
   * 키가 설정돼 있으면 그 키로 사용량도 싣는다(5분 스로틀, `forceApiKeys`면 즉시 조회). */
  loadUsageSnapshot(opts?: { forceApiKeys?: boolean }): Promise<UsageSnapshot>;
  /** `root` 하위의 마크다운(.md) 파일 목록(이슈 #10). 상한 초과 시 `truncated=true`. */
  markdownListFiles(root: string): Promise<MarkdownListResult>;
  /** `root` 기준 `relPath` 파일 내용과 버전을 읽는다. 부재/범위 밖이면 reject. */
  markdownReadFile(root: string, relPath: string): Promise<MarkdownReadResult>;
  /** `expectedVersion`이 현재 버전과 다르면 "CONFLICT"로 시작하는 메시지로 reject.
   * 성공 시 갱신된 버전을 돌려준다. */
  markdownWriteFile(
    root: string,
    relPath: string,
    content: string,
    expectedVersion: string,
  ): Promise<MarkdownWriteResult>;
  /** 작업 폴더 경계를 검증한 뒤 비-Markdown 상대 링크를 OS 기본 프로그램으로 연다. */
  markdownOpenLocalLink(root: string, relPath: string): Promise<void>;
  /** 작업 폴더 경계를 검증한 뒤 디스크의 Markdown 파일을 HTML로 바꿔 기본 브라우저로 연다
   * (문서 뷰어). 편집 중 버퍼가 아니라 저장된 내용을 쓴다. */
  docViewOpen(root: string, relPath: string): Promise<void>;
  /** `root` 하위의 전체 파일 목록(이슈 #11). `includeIgnored`가 false(기본)면
   * `.gitignore`를 존중하고 hidden을 스킵한다. true면 무시 규칙·hidden 스킵을
   * 모두 끄고 디스크에 있는 그대로를 담는다(`.git/` 내부만은 언제나 제외).
   * 상한(5000) 초과 시 `truncated=true`. */
  workdirListFiles(root: string, includeIgnored?: boolean): Promise<WorkdirListResult>;
  /** `root` 아래에서 `query`와 일치하는 파일을 서버사이드(Everything)로
   * 검색한다(이슈 #67) — `workdirListFiles`가 5000개 상한에 걸려 잘랐더라도,
   * 이 검색은 인덱스를 다시 훑어 상한 밖 파일도 찾아낼 수 있다. Walker
   * 백엔드/빈 쿼리/es.exe 실패는 모두 `usedIndex=false` + 빈 `files`로
   * 조용히 답한다(에러가 아니다) — 호출부는 이 신호로 기존 클라이언트 fuzzy
   * 필터로 되돌아가야 한다. */
  workdirSearchFiles(
    root: string,
    query: string,
    includeIgnored?: boolean,
  ): Promise<WorkdirSearchResult>;
  /** `root`의 git 상태(porcelain v2). 저장소 아님/타임아웃/취소는 reject가
   * 아니라 `isRepo=false`/`timedOut=true`/`canceled=true` 필드로 표현한다.
   * `opId`를 주면 조회 도중 `workdirGitCancel(opId)`로 끊을 수 있다(이하 조회
   * 커맨드 공통 — 거대 저장소 대비 타임아웃 개편). */
  workdirGitStatus(root: string, opId?: string): Promise<GitStatusResult>;
  /** `root`의 현재 브랜치명만 가볍게 조회한다(라벨의 "프로젝트 (브랜치)" 표시).
   * 폴더 부재·git 부재·비저장소·타임아웃(2초)은 전부 reject가 아니라
   * `isRepo=false`로 답한다 — 30초 주기 폴링이라 실패는 조용히 넘긴다.
   * `withUpstream`이면 추적 브랜치 대비 앞섬·뒤처짐(`upstream`)도 채운다. */
  workdirGitBranch(root: string, withUpstream?: boolean, withBase?: boolean): Promise<GitBranchResult>;
  /** `root` 기준 `relPath`의 diff를 `mode` 관점으로 조회(이슈 #11 후속).
   * 미추적 파일은 `mode="untracked"`. 타임아웃/취소는 `timedOut`/`canceled`로 표현. */
  workdirDiffFile(
    root: string,
    relPath: string,
    mode: GitDiffMode,
    opId?: string,
  ): Promise<GitDiffResult>;
  /** `root` 기준 `relPath`의 커밋 히스토리(`git log --follow`, 페이지네이션). */
  workdirFileHistory(
    root: string,
    relPath: string,
    limit: number,
    skip: number,
    opId?: string,
  ): Promise<GitFileHistoryResult>;
  /** 특정 커밋이 `relPath`에 만든 변경(diff). `commit`은 hex 7~40자. */
  workdirDiffCommit(
    root: string,
    commit: string,
    relPath: string,
    opId?: string,
  ): Promise<GitDiffResult>;
  /** 한 커밋이 바꾼 파일 목록(이슈 #54, 페이지네이션). 병합 커밋은 combined
   * diff라 목록이 빌 수 있다. */
  workdirCommitFiles(
    root: string,
    commit: string,
    limit: number,
    skip: number,
    opId?: string,
  ): Promise<GitCommitFilesResult>;
  /** 저장소 전체 커밋 로그(이슈 #54, 파일 지목 없음). `allBranches`면 모든
   * 참조를, `query`가 있으면 커밋 메시지를 대소문자 무시·부분일치로 필터한다. */
  workdirRepoLog(
    root: string,
    limit: number,
    skip: number,
    allBranches: boolean,
    query: string,
    opId?: string,
  ): Promise<GitFileHistoryResult>;
  /** 진행 중인 git 조회를 취소한다(fire-and-forget). 해당 `opId`의 조회가 이미
   * 끝났거나 없으면 조용한 no-op이라 항상 resolve된다. */
  workdirGitCancel(opId: string): Promise<void>;
  /** 외부 비교 도구(`git difftool`)를 fire-and-forget으로 띄운다. `commit`이
   * 지정되면 그 커밋의 변경을, 아니면 `mode`의 현재 변경을 연다. 미설정 도구는
   * 백그라운드에서 조용히 실패(인앱 diff가 폴백). */
  workdirDifftool(
    root: string,
    relPath: string,
    mode: GitDiffMode,
    commit?: string,
  ): Promise<void>;
  /** 캐릭터 설정 변경·채용 제안 목록(대기 중 먼저, 최근 갱신 순). */
  characterProposalsList(): Promise<CharacterProposal[]>;
  /** 제안에 첨부된 스테이징 이미지(`data:image/png;base64,...`). 없으면 null. */
  characterProposalImage(proposalId: string, kind: CharacterImageKind): Promise<string | null>;
  /** 제안 적용·거절 결과를 기록하고 갱신된 제안을 돌려준다(`office-character status` 조회용). */
  characterProposalResolve(
    id: string,
    status: 'applied' | 'rejected',
    fieldResults: Record<string, CharacterProposalFieldResult>,
    createdAgentId?: string,
  ): Promise<CharacterProposal>;
}

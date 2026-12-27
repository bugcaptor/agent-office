// src/shared/types/settings.ts
//
// Domain slice: app-wide opt-in settings, summarizer provider/purpose,
// and CLI control status. See src/shared/types.ts for the frozen-contract overview.
import type { WorkAgent, WorkRepo, WorkScheduleRule, WorkStatus } from "./workPanels";
import type { GitUpstream } from "./git";

/**
 * 요약(라벨·일기·학습자료)에 사용할 provider. Rust `SummaryProvider` 미러.
 * 앞의 다섯은 로컬 CLI를 부르고, `openrouter`만 HTTP 경로다(키는 TTS와 같은
 * 백엔드 키 스토어 또는 `OPENROUTER_API_KEY` 환경변수를 쓴다).
 */
export type SummaryProvider =
  | "claude"
  | "codex"
  | "agy"
  | "gemini"
  | "opencode"
  | "openrouter";

/**
 * 설정 화면의 "모델 고르기"가 목록을 물어볼 수 있는 서비스. 요약기 provider
 * 여섯에 TTS 리라이트 전용인 `anthropic`(Anthropic API 직결)을 더한 것이다.
 * Rust `list_provider_models` 커맨드가 받는 문자열과 같아야 한다.
 */
export type ModelCatalogProvider = SummaryProvider | "anthropic";

/**
 * 요약 호출의 목적. 목적별로 백엔드 타임아웃이 다르다(#66) — 라벨(인터랙티브)은
 * 20초, 일기(백그라운드 배치)는 120초. Rust `SummaryPurpose` 미러.
 */
export type SummaryPurpose = "label" | "diary";

/** "OS 터미널로 열기"가 사용할 외부 터미널 앱 — Rust `ExternalTerminal` 미러.
 * macOS에서만 의미가 있다(다른 OS는 무시). */
export type ExternalTerminalApp = "terminal" | "iterm";

/** 셸 출력 내보내기(.txt)를 열 외부 에디터 — Rust `ExternalEditor` 미러.
 * 기본은 OS 기본 연결(system). */
export type ExternalEditorApp = "system" | "vscode";

export type WorkdirViewer = "builtin" | "system";
export type FolderEditor = "vscode" | "sublime";

/** 파일 목록 스캔 백엔드 — Rust `FileIndexBackend` 미러. 기본 walker. */
export type FileIndexBackend = "walker" | "everything";

/** 마스코트 신호등 대상 선택 모드 —
 * Rust `MascotLightsMode` 미러. 기본 off. */
export type MascotLightsMode = "off" | "agents" | "projects";

/** 업무 워크트리 주기 정리 방식 — Rust WorktreeSweepMode 미러. ask: 검토해 알리고 확인받아 지움(기본), auto: 바로 지움, off: 주기 검토 안 함. */
export type WorktreeSweepMode = "ask" | "auto" | "off";

/** 신호등 칸 얼굴 원판에 무엇을 띄울지 — Rust MascotLightsFace 미러. 기본 sprite. */
export type MascotLightsFace = "sprite" | "portrait";

/** 신호등 칸에 표시할 텍스트 — Rust MascotLightsLabel 미러. 기본 auto(모드에
 * 맞춘 현행 동작: agents 모드=에이전트 이름, projects 모드=폴더 basename). 고른
 * 값이 그 칸에서 비어 있으면(cwd 없음 등) auto로 폴백한다. `projecttask`는
 * 칸을 두 줄로 그린다 — 첫 줄 프로젝트명, 둘째 줄 작업명(타일도 세로로 커진다). */
export type MascotLightsLabel = "auto" | "agent" | "project" | "task" | "projecttask";


/**
 * 요약기 provider 하나의 모델 오버라이드 — Rust `SummaryModelOverride` 미러.
 * **빈 문자열 = 오버라이드 없음**(백엔드의 목적별 기본 모델을 그대로 쓴다).
 */
export interface SummaryModelOverride {
  /** 라벨·일기(짧은 변환)에 쓸 모델 id. */
  light: string;
  /** 학습자료(긴 전사 구조화)에 쓸 모델 id. */
  heavy: string;
  /**
   * 이 provider의 CLI를 부를 실행 명령. 빈 문자열이면 기본 이름(`claude`,
   * `codex`, …). 프로그램 하나(PATH의 이름 또는 절대경로)이고 인자는 받지
   * 않는다 — 인자가 필요하면 래퍼 스크립트를 만든다. 별개 계정으로 붙는
   * `claude-t` 같은 래퍼를 쓰라고 있는 칸이다. OpenRouter는 HTTP라 무시된다.
   */
  command: string;
}

/** 요약기 provider별 모델 오버라이드 — Rust `SummaryModels` 미러. */
export interface SummaryModels {
  claude: SummaryModelOverride;
  codex: SummaryModelOverride;
  agy: SummaryModelOverride;
  gemini: SummaryModelOverride;
  /** opencode 모델 id(`provider/model` 표기 — `opencode models` 출력 형식). */
  opencode: SummaryModelOverride;
  /** OpenRouter 모델 id(`벤더/모델` 표기). */
  openrouter: SummaryModelOverride;
}

/** 앱 전역 opt-in 설정 — Rust `persistence::settings_store::AppSettings` 미러. */
export interface AppSettings {
  version: number;
  /**
   * UI 언어 — `"system"`(OS 로케일 따름, 기본) 또는 BCP47 언어 코드(`"ko"`, `"en"`).
   * 유니언이 아니라 **자유 문자열**인 게 의도다: 카탈로그 폴더만 추가하면 언어가
   * 늘어나는 구조(src/shared/i18n/catalog.ts)라, 언어를 추가할 때 이 타입 계약과
   * Rust 미러를 함께 고쳐야 하는 상황을 만들지 않는다. 카탈로그에 없는 값은
   * 런타임이 조용히 폴백한다. Rust `AppSettings::language` 미러.
   */
  language: string;
  /** 머리 위 라벨 요약용 로컬 CLI 호출 허용. */
  summarizerEnabled: boolean;
  /** 라벨 요약에 사용할 로컬 CLI provider. */
  summaryProvider: SummaryProvider;
  /** 요약기 provider별 모델 오버라이드. 빈 문자열이면 백엔드 기본 모델. */
  summaryModels: SummaryModels;
  /** 캐릭터 일기(#56) 자동 생성 허용. 요약기와 같은 provider·CLI를 쓰므로
   * 크레딧을 소모한다 → opt-in. 기본 false. */
  diaryEnabled: boolean;
  /** 세션 observer 주입 + 로컬 observer 서버 기동(알림·시간측정). */
  observerEnabled: boolean;
  /** 키보드 타건음(캐릭터가 출력을 뿜을 때). 기본 켜짐.
   * 레거시 `soundEnabled` 하나가 담당하던 것을 셋으로 쪼갠 결과 —
   * 새 키가 없는 설정 파일은 백엔드가 옛 값으로 초기화한다. */
  typingSoundEnabled: boolean;
  /** 알림 딩 + 세션 시작/종료 효과음. 기본 켜짐. */
  notifySoundEnabled: boolean;
  /** 마스터 볼륨 0.0~1.0. 기본 0.5. */
  soundVolume: number;
  /** "OS 터미널로 열기"가 사용할 터미널 앱. 기본 Terminal.app(macOS 전용). */
  externalTerminal: ExternalTerminalApp;
  /** 셸 출력 내보내기(.txt)를 열 에디터. 기본 OS 기본 연결. */
  externalEditor: ExternalEditorApp;
  workdirViewer: WorkdirViewer;
  folderEditor: FolderEditor;
  /** 질문(Hook) 알림을 방출 전 보류하는 시간(ms). 그 사이 세션이 계속
   * 일하면(오토모드 자동 승인 등) 알림을 조용히 폐기한다. 0이면 즉시 알림. 기본 5000. */
  attentionHoldMs: number;
  /** "작업 폴더 보기"(이슈 #11)에서 파일별 git 상태 뱃지를 조회할지. 거대
   * 저장소에서 무거울 수 있어 끌 수 있다. 기본 true. */
  gitStatusEnabled: boolean;
  /** "작업 폴더 보기"에서 `.gitignore`로 무시된 파일·숨김(dot) 파일까지 목록에
   * 담을지. 켜면 빌드 산출물이 통째로 들어와 5000개 상한을 금방 채울 수 있어
   * 기본 false. `.git/` 내부는 켜도 항상 제외한다. */
  workdirShowIgnored: boolean;
  /** 파일 목록 백엔드. everything은 es.exe(Windows) 필요, 문서(md) 팔레트에만
   * 적용, 실패 시 자동 폴백. 기본 walker. */
  fileIndexBackend: FileIndexBackend;
  /** 로컬 CLI 제어 서버(이슈 #55) 기동 여부. 켜도 앱에서 명시적 승인이 있어야
   * 명령이 실행된다(2단계 옵트인). 보안 표면이므로 기본 false. */
  cliEnabled: boolean;
  /** CLI가 자동 진행을 시작·재개·멈춤·끝내고 `ctl ask`로 입력할 수 있는지. CLI 제어 승인 위의
   * 한 겹 더 옵트인이며 CLI로는 바꿀 수 없다. 기본 false. */
  cliAutoRunEnabled: boolean;
  /** 캐릭터가 작업 중일 때 시스템 유휴 잠자기를 막을지(이슈 #68). 디스플레이
   * 잠자기는 막지 않는다(화면은 꺼져도 에이전트는 계속 돈다). 기본 false. */
  keepAwakeEnabled: boolean;
  /** 터미널 세션 로그를 파일로 상시 기록할지.
   * 나중에 회고하려면 그때 이미 켜져 있었어야 하므로 기본 true(opt-out).
   * 보존은 30일·2GB로 스스로 제한한다. */
  sessionLogEnabled: boolean;
  /** 프로젝트별 실행·테스트·빌드 명령을 캐릭터 탭에서 조사하고 실행하는
   * "실행…" 항목을 노출할지. 세션 stdin에 문자열을 넣으므로 기본 false. */
  runRecipesEnabled: boolean;
  /** 저장소 공유 메모(`office-memo`, 세션 안내문 목차). 같은 저장소의 메모를 호스트에 모아 함께 본다.
   * 머신별로 끌 수 있고 기본 true. */
  repoMemoEnabled: boolean;
  /** 캐릭터 설정 변경·채용 제안(`office-character`, 세션 안내문 한 줄). 끄면 안내문에서 빠지고 CLI가 거절한다. 기본 true. */
  characterProposalEnabled: boolean;
  /** 업무를 저장소에서 시작할 때 업무용 git 워크트리(`<저장소>/.worktrees/<업무>`)를 만들지의 기본값. 업무 저장소의
   * `worktree`가 비어 있으면(옛 업무 포함) 이 값을 따른다. false면 저장소 클론에서 바로 일한다. 기본 true. */
  workWorktreeDefault: boolean;
  /** 업무 워크트리 주기 정리 방식. 기본 "ask"(지워도 되는 것을 알리고 확인받아 지움). */
  worktreeSweepMode: WorktreeSweepMode;
  /** 워크트리 정리 검토 주기(분, 5~1440). 기본 30. */
  worktreeSweepMinutes: number;
  /** 앱 타워 그리기 쉬기: 사람 입력도, 일하는 캐릭터·토의도 없이 이만큼(분) 지나면 그리기를 멈추고 다시 그리기 단추를 띄운다.
   * 상태가 바뀌면 저절로 다시 그린다. 0이면 끔. 기본 5. */
  towerIdlePauseMinutes: number;
  /** 데스크톱 마스코트 창(이슈 #72) — 활동 중인 캐릭터 1명을 앱 창과 별개의
   * 투명·최상단 창으로 띄운다. 화면을 상시 점유하므로 기본 false. */
  mascotEnabled: boolean;
  /** 마스코트 신호등 대상 선택 모드. `mascotEnabled`가 상위 게이트이고, 이
   * 값이 `off`가 아니면 활동이 없어도 신호등 때문에 마스코트 창이 떠 있을 수
   * 있다. 기본 "off". */
  mascotLightsMode: MascotLightsMode;
  /** 신호등 칸을 세로로 배열할지. 기본 false(가로). */
  mascotLightsVertical: boolean;
  /** 신호등 프로젝트 모드에서 칸을 받을 저장소 폴더 목록(표시 순서 = 등록
   * 순서). `mascotLightsMode==="projects"`일 때만 쓰인다. 기본 빈 배열. */
  mascotLightsProjects: string[];
  /** 신호등 칸 얼굴 원판에 스프라이트 얼굴 대신 초상화를 띄울지. `portrait`을
   * 골라도 초상이 없는 에이전트(`portraitUpdatedAt` 없음)는 스프라이트 얼굴로
   * 폴백한다. 기본 "sprite". */
  mascotLightsFace: MascotLightsFace;
  /** 신호등 칸에 표시할 텍스트 선택. 고른 값이 비어 있는 칸(예: cwd 없는
   * 에이전트에 `project`)은 렌더러가 `auto`로 폴백한다. 기본 "auto". */
  mascotLightsLabel: MascotLightsLabel;
  /** 마스코트 머리 위 말풍선에 에이전트가 한 말(턴 중 내레이션, 턴 끝 최종
   * 응답)을 잘라 띄울지. 도구 호출은 싣지 않는다. `mascotEnabled`가 상위
   * 게이트. 기본 true. */
  mascotSpeechEnabled: boolean;
  /** 터미널 오버레이 filled 모드(이슈 #69)에서 패널 우측 아래에 반투명 LLM
   * 사용량 플로트(`UsageFloat`)를 띄울지. 꺼도
   * 하단바(BottomBar)의 사용량 뱃지는 그대로 보인다. 기존 동작 유지가
   * 기본이라 true(opt-out). */
  usageFloatEnabled: boolean;
  /** 터미널 위 요약 바 오른쪽에 현재 세션의 누적 토큰과 공개 API 요율로 환산한
   * 추정 비용을 띄울지. 이미 수집 중인 턴 토큰을 재사용할 뿐 추가 호출이
   * 없어 기본 true(opt-out). 표시되는 숫자는 추정치일 뿐 구독제 실제
   * 청구액이 아니다. */
  sessionCostEnabled: boolean;
  /** 에이전트별 터미널 바로 열기 단축키(에이전트 id → 단축키). 단축키는
   * `Ctrl+Alt+Shift+Meta+<KeyboardEvent.code>` 형식(`renderer/shortcuts/accelerator.ts`).
   * 앱 창 안에서만 동작한다. 기본 빈 객체 — 설정 화면의 추천값은 placeholder일 뿐이다. */
  agentShortcuts: Record<string, string>;
  /** 가장 오래된 알림의 에이전트로 가는 단축키. 빈 문자열이면 없음. */
  notifyJumpShortcut: string;
  /** ‘저장소로 시작’ 검색을 여는 단축키. 빈 문자열이면 없음. */
  repoStartShortcut: string;
  /** 앱을 시작할 때 GitHub 최신 릴리즈를 확인해 새 버전 배지를 띄울지. 기본 true.
   * 다운로드·설치 파일 실행은 사람이 누를 때만 한다. */
  updateCheckEnabled: boolean;
  /** "이 버전 건너뛰기"로 넘긴 버전(`0.8.1`). 시작 시 확인만 이 버전을 알리지 않는다.
   * 빈 문자열이면 없음. */
  skippedUpdateVersion: string;
}

/** `get_app_settings` 응답. firstRun = settings.json 부재(첫 실행). */
export interface GetAppSettingsResult {
  settings: AppSettings;
  firstRun: boolean;
}

/** 웹 상태판이 귀를 열 네트워크. Rust `webdash::WebDashBind` 미러. */
export type WebDashBind = "tailnet" | "lan" | "both";

/** 웹 상태판 설정(`web-dash.json`). Rust `webdash::WebDashConfig` 미러. */
export interface WebDashConfig {
  enabled: boolean;
  bind: WebDashBind;
  port: number;
  /** 대화 로그에 전사 속 이미지를 보이는가(기본 켜짐). */
  images: boolean;
  /** 웹에서 쓸 수 있는 기능(등급과 별개로 앱 전체에서 끈다). */
  features: WebDashFeatures;
  /** tailnet 주소로 온 접속은 이 앱과 같은 Tailscale 사용자의 노드만 받는다(기본 켜짐). */
  tailnetOwnerOnly: boolean;
}

/** 웹 상태판 기능 스위치. Rust `webdash::access::WebDashFeatures` 미러. */
export interface WebDashFeatures {
  /** 머신 셸(셸 도우미) 명령 제안·실행. */
  shell: boolean;
  /** 파일 훑어보기·올리기·보내기. */
  files: boolean;
  /** 권한 요청·질문에 답하기. */
  asks: boolean;
}

/**
 * 등록 기기의 권한 등급. Rust `webdash::access::Level` 미러.
 * view: 읽기만 · control: 중단·재시작·종료·이어하기, 업무 완료·삭제·순서 · full: 지시·업무 보내기·권한 응답·파일·셸까지.
 */
export type WebDashLevel = "view" | "control" | "full";

/** 허용된 웹 기기. 시각은 ms. */
export interface WebDashDevice {
  id: string;
  name: string;
  level: WebDashLevel;
  createdAt: number;
  lastSeenAt: number;
  lastIp?: string;
  /** tailnet으로 들어왔다면 그 노드의 Tailscale 사용자. */
  tailnetUser?: string;
}

/** 앱의 허용을 기다리는 기기 등록 요청(5분 뒤 사라진다). */
export interface WebDashPairRequest {
  id: string;
  name: string;
  ip: string;
  /** 브라우저에도 함께 보이는 4자리 확인 코드. */
  code: string;
  createdAt: number;
  tailnetUser?: string;
}

/** 웹 상태판 접속 기록 한 줄(`web_dash_audit`, 새것이 앞). */
export interface WebDashAuditEntry {
  at: number;
  /** invite-rotate·pair-request·pair-approve·pair-deny·pair-bad-invite·auth-fail·blocked·tailnet-forbidden·tailnet-unknown·new-ip·level·revoke·revoke-all·refused·op */
  kind: string;
  device?: string;
  ip?: string;
  detail?: string;
}

/** `web_dash_status` 응답·`web-dash-status` 이벤트. Rust `webdash::WebDashStatus` 미러. */
export interface WebDashStatus {
  config: WebDashConfig;
  running: boolean;
  /** 초대 주소(`#t=` 초대 토큰 포함). 브라우저가 열면 등록 요청을 보낸다. 루프백은 맨 뒤. */
  urls: string[];
  /** 주소를 못 찾았거나 포트를 못 열었을 때의 이유 코드. */
  error?: string;
  /** 최근 30초 안에 요청한 브라우저 수. */
  clients: number;
  /** tailnet 주소를 HTTPS로 열지 못하고 HTTP로 연 이유 코드. */
  httpsError?: string;
  /** LAN 주소를 자체 서명 HTTPS로 열었다면 그 CA 인증서의 SHA-256 지문. */
  lanFingerprint?: string;
  /** 허용된 기기(최근 접속 순). */
  devices: WebDashDevice[];
  /** 허용을 기다리는 등록 요청. */
  pending: WebDashPairRequest[];
}

/** 웹에서 들어온 명령(`web-dash-activity` 이벤트). 앱 화면 알림용. */
export interface WebDashActivity {
  op: string;
  agentId?: string | null;
  name?: string | null;
  detail?: string | null;
}

/** 웹에서 업무 하나를 고칠 때 넘기는 변경 필드. null은 값 비우기다. */
export interface WebDashWorkEditPatch {
  title?: string;
  body?: string;
  status?: WorkStatus;
  assigneeAgentId?: string | null;
  agent?: WorkAgent | null;
  dependsOn?: string[] | null;
  plan?: boolean;
  maxFollowUps?: number | null;
  permissionWaitMinutes?: number | null;
  /** 업무 저장소(서버가 등록부 key인지 확인했다). */
  repo?: WorkRepo;
}

/** 웹 명령(`web-dash-control` 이벤트). 렌더러가 처리하고 webDashControlReply로 답한다. */
export interface WebDashControlRequest {
  requestId: string;
  op:
    | "restart" | "terminate" | "resume" | "open-session"
    | "work-create" | "work-edit" | "work-delete" | "work-reorder" | "work-send" | "work-done" | "work-schedule"
    /** 플랜 마크다운 가져오기(`markdown`·`force`·`dryRun`). 결과는 `{ok, change}` 또는 `{ok: false, issues}`. */
    | "work-plan-import"
    | "autorun-start" | "autorun-pause" | "autorun-resume" | "autorun-end" | "autorun-usage-guard"
    | "discuss-start" | "discuss-answer" | "discuss-speak" | "discuss-pass"
    | "office-agent-open" | "office-agent-close"
    | "machine-shell-open" | "machine-shell-close"
    /** 머신 연동 클라이언트: 호스트가 보낸 업무를 받은 업무로 넣고 보낸다. */
    | "link-work-receive"
    /** 웹 상태판 캐릭터 설정 제안 적용·거절. */
    | "proposal-apply" | "proposal-reject"
    /** `office-task start`(네이티브 `task_control`): `itemId`를 `to`에게 시작하고 결과를 기다린다. 플랜 루트면 자동 진행. */
    | "work-start"
    /** 웹 시작 창: 후보·추천·같은 저장소 동시 작업(`itemId` 또는 `repoId`). 결과는 `WebDashStartOptions`. */
    | "start-options"
    /** 웹 저장소 탭 ‘저장소로 시작’(`repoId`·`agentId`·`text`·`keepAsTask`·`restartConfirmed`·`worktreeId`). */
    | "repo-start"
    /** 웹 타워 간판 끌기: 층 순서(`ids`, 아래층부터 모든 저장소 id). */
    | "repo-reorder"
    /** 웹 저장소 상세: 폴더 메모 고치기(`repoId`·`text`, 빈 글이면 지움). */
    | "repo-note"
    /** 재시작 경고 미리보기: 현재 xterm 화면 스냅샷(`agentId`). 결과는 `TerminalScreenSnapshot | null`. */
    | "terminal-screen";
  /** repo-reorder: 아래층부터 모든 저장소 id. */
  ids?: string[];
  /** start-options·repo-start의 등록부 항목 id. */
  repoId?: string;
  /** repo-start: 첫 지시를 진행 중 업무 카드로도 남긴다. */
  keepAsTask?: boolean;
  /** repo-start: 이번 시작에서 체크아웃할 Git 브랜치. */
  branch?: string;
  /** repo-start: 첫 지시가 있을 때 웹 시작 창에서 고른 시작 방식(true 워크트리, false 저장소에서 바로). 업무로 남기면 그 업무 보내기에도 쓴다. */
  worktree?: boolean | null;
  /** repo-start: 업무로 남기지 않는 워크트리 시작의 워크트리 이름(네이티브가 재시작 점검에 쓴 자리). */
  worktreeId?: string | null;
  /** work-create: 업무 저장소. */
  repo?: WorkRepo | null;
  /** work-start의 캐릭터(id·이름·`기기:캐릭터`). */
  to?: string;
  /** work-start를 부른 에이전트(있으면). */
  fromAgent?: string | null;
  /** 업무 시작(work-send·work-create send)·예약 켜기의 담당. 없으면 앱이 추천 규칙으로 고른다. */
  agentId?: string;
  /** autorun-start의 진행자. 없으면 앱이 추천 규칙으로 고른다. */
  runner?: string;
  itemId?: string;
  targetId?: string;
  after?: boolean;
  discussionId?: string;
  title?: string;
  body?: string;
  status?: WorkStatus;
  assigneeAgentId?: string | null;
  cli?: WorkAgent["cli"] | null;
  agent?: WorkAgent | null;
  dependsOn?: string[] | null;
  plan?: boolean;
  maxFollowUps?: number | null;
  permissionWaitMinutes?: number | null;
  patch?: WebDashWorkEditPatch;
  send?: boolean;
  /** 웹에서 "터미널을 재시작하면 이전 세션이 끊긴다"를 확인했다. 앱 확인창 없이 재시작해 보낸다. */
  restartConfirmed?: boolean;
  usageGuard?: boolean | null;
  action?: "set" | "enable" | "disable" | "remove";
  rule?: WorkScheduleRule | null;
  text?: string;
  /** office-agent-open: 첫 프롬프트와 작업 폴더. open-session: 이 폴더에서만 연다(에이전트끼리 대화가 지정한 저장소). */
  prompt?: string;
  cwd?: string | null;
  /** open-session: 셸 프롬프트만 있는 이 세션을 `cwd`의 새 세션으로 바꾼다. */
  replaceSessionId?: string;
  /** link-work-receive: 자동 진행이 보낸 것인가, 호스트 이름, 호스트가 붙인 보내기 번호. */
  auto?: boolean;
  hostName?: string;
  sendSeq?: number | null;
  /** work-plan-import: 문서, 이력 있는 단계도 고칠지, 맞춰 보기만 할지. */
  markdown?: string;
  force?: boolean;
  dryRun?: boolean;
  /** proposal-apply / proposal-reject: 대상 제안 id와 필드·이미지 선택/수정값. */
  proposalId?: string;
  fieldSelections?: Record<string, boolean>;
  editedValues?: Record<string, unknown>;
  imageSelections?: Record<string, boolean>;
}

/** 웹 시작 창 후보(`start-options` 답). 재시작 여부·이름은 서버가 붙인다. */
export interface WebDashStartOptions {
  recommended: { agentId: string; reason: "last" | "repo" | "idle" } | null;
  candidates: { agentId: string; idle: boolean; concurrent: string[] }[];
  repoKey: string | null;
}

/** 웹 상태판에 넘기는 캐릭터 라벨(렌더러에만 있는 값). */
export interface WebDashLabel {
  goal?: string;
  cwd?: string;
  branch?: string;
  /** 추적 브랜치(보통 `origin/<브랜치>`) 대비 앞섬·뒤처짐(마지막 fetch 기준). */
  upstream?: GitUpstream;
  /** 지금 세션의 사용량에서 마지막으로 관측한 모델. 비용 표시 설정과는 독립이다. */
  model?: { sessionId: string; name: string };
  /** 지금 세션의 토큰·추정 비용(설정 `sessionCostEnabled`가 켜져 있을 때만). 표기는 렌더러가 만든다. */
  usage?: WebDashUsage;
}

/** 웹 상태판 로그에 보일 세션 사용량 추정치. 공개 API 요율 환산이라 구독제 청구액이 아니다. */
export interface WebDashUsage {
  /** 이 누계를 낸 세션. 웹은 지금 세션과 같을 때만 보인다. */
  sessionId: string;
  /** 토큰 표기(`formatSessionTokens`, 예 `11.7K CH(1.7M)`). */
  tokens: string;
  /** 비용 표기(`formatSessionCost`, 예 `~$3.45`, 모르면 `—`). */
  cost: string;
  turns: number;
  /** 현재 컨텍스트 사용량/한도 표기(누적 tokens와 별도). */
  context?: string;
}

/** `control_status` 응답(이슈 #55) — CLI 제어의 2단계 승인 상태. */
export interface ControlStatus {
  /** 설정 cliEnabled(서버 기동 대상 여부). */
  enabled: boolean;
  /** control 서버가 실제로 떠 있는지. */
  running: boolean;
  /** 승인됨(토큰 발급됨) 여부. */
  approved: boolean;
  /** 현재 바인딩된 포트(서버가 떠 있을 때만). */
  port: number | null;
  /** 연결 안내에 쓰는 app_data 경로. */
  appDataDir: string;
}

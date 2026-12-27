// src/shared/types/session.ts
//
// Domain slice: session lifecycle, PTY output, session-turn/event timeseries,
// resume/handoff. See src/shared/types.ts for the frozen-contract overview.

import type { AgentId, SessionId } from './common';

/**
 * Session lifecycle state as tracked by the Rust backend.
 * Mirrors Rust `SessionState` (serde lowercase).
 */
export type SessionState = "starting" | "running" | "exited" | "disposed";

/**
 * Renderer-facing session status: `SessionState` plus `idle`, meaning no
 * session has been created yet for this agent.
 *
 * Note: there is no separate "needs_input" or "error" status here.
 * `needs_input` is derived from notification presence (not session state),
 * and `error` is absorbed into `exited` (see `SessionExitInfo.intentional`,
 * false = unexpected exit).
 */
export type SessionStatus = SessionState | "idle";

/**
 * Session exit reason. Accompanies transitions into `exited`/`disposed`.
 * Mirrors Rust `SessionExitInfo`.
 */
export interface SessionExitInfo {
  sessionId: SessionId;
  /** portable-pty ExitStatus.exit_code() as i32, if available. */
  exitCode?: number;
  /** portable-pty does not expose signals cross-platform -> always undefined. */
  signal?: number;
  /** true = app intentionally killed the process (dispose/quit), false = unexpected exit. */
  intentional: boolean;
}

/**
 * Session state transition broadcast. Event name: "session-state".
 * Mirrors Rust `SessionStateEvent`.
 */
export interface SessionStateEvent {
  sessionId: SessionId;
  agentId: AgentId;
  state: SessionState;
  exit?: SessionExitInfo;
  at: number;
  /** 이번 세션의 시작 폴더(PTY 세션만). */
  cwd?: string;
  /** 시작 폴더의 저장소 key(등록부 → git). 홈·저장소 아님이면 없다. */
  repoKey?: string;
  /** 시작 폴더가 홈이면 true. */
  home?: boolean;
  /** "터미널 유지하고 종료"를 골라도 앱과 함께 끝나는 세션이면 true(Windows 세션 호스트를 못 띄운 경우). */
  notKeptOnExit?: boolean;
}

/**
 * 터미널에서 에이전트 CLI가 도는지(책상 앉기 기준). Event name: "agent-cli".
 * `cli`는 CLI 이름(claude·codex·agy·pi·kilo …), 내려갔으면 null.
 */
export interface AgentCliEvent {
  agentId: AgentId;
  cli: string | null;
}

/**
 * Options accepted by `AgentOfficeApi.createSession`'s frozen `opts?` param.
 */
export interface CreateSessionOptions {
  cols?: number;
  rows?: number;
  cwd?: string;
  /** 셸 id(예: "pwsh", "git-bash", "wsl", "powershell"). 부재 = 자동/기본 셸. */
  shell?: string;
  /** 세션이 뜬 뒤 셸 stdin에 `{command}\n`으로 주입할 시작 명령어. 부재/공백 = 미주입.
   * 셸 문법(bat/sh/pwsh 등)은 선택한 셸에 맞게 사용자가 작성. */
  startupCommand?: string;
  /** Claude Code에 `--append-system-prompt`로 전달할 캐릭터 성격 프롬프트. */
  personalityPrompt?: string;
  /** Historical profile label copied into session_started analytics only. */
  agentName?: string;
  /** Historical profile role copied into session_started analytics only. */
  agentRole?: string;
  /** Spawn a new PTY before closing this exact session. */
  replaceSessionId?: SessionId;
  /** 태스크 대화 세션. agentId가 `task-chat-` 접두사여야 한다.
   * 관찰 훅·`AGENT_OFFICE_AGENT_ID`·persona·셸 작업중 감시를 빼고 대화용 권한 설정을 붙인다.
   * 부재 = false. */
  taskChat?: boolean;
}

/** 태스크 대화 세션의 agentId 접두사. Rust `TASK_CHAT_PREFIX`와 같다. */
export const TASK_CHAT_PREFIX = "task-chat-";
/** 태스크 대화 세션인가. 캐릭터 중심 스토어는 이런 세션의 이벤트를 무시한다. */
export function isTaskChatId(agentId: string): boolean { return agentId.startsWith(TASK_CHAT_PREFIX); }
/** 토의 참가자 세션의 agentId 접두사(`discuss-<토의 id>.<참가자>`). Rust `DISCUSSION_SESSION_PREFIX`와 같다. */
export const DISCUSSION_SESSION_PREFIX = "discuss-";
/** 토의 참가자 세션인가. */
export function isDiscussionSessionId(agentId: string): boolean { return agentId.startsWith(DISCUSSION_SESSION_PREFIX); }
/** 일반 에이전트(캐릭터 없는 사무실 세션 한 칸)의 agentId. Rust `OFFICE_AGENT_ID`와 같다. */
export const OFFICE_AGENT_ID = "office-agent";
/** 일반 에이전트 세션인가. */
export function isOfficeAgentId(agentId: string): boolean { return agentId === OFFICE_AGENT_ID; }
/** 머신 셸(셸 도우미, 캐릭터 없는 셸 세션 한 칸)의 agentId. Rust `MACHINE_SHELL_ID`와 같다. */
export const MACHINE_SHELL_ID = "office-shell";
/** 머신 셸 세션인가. */
export function isMachineShellId(agentId: string): boolean { return agentId === MACHINE_SHELL_ID; }
/** 저장소 터미널(캐릭터·에이전트 없이 저장소 폴더에서 여는 순수 셸)의 agentId 접두사. Rust `REPO_TERMINAL_PREFIX`와 같다. */
export const REPO_TERMINAL_PREFIX = "repo-term-";
/** 저장소 터미널 세션인가. */
export function isRepoTerminalId(agentId: string): boolean { return agentId.startsWith(REPO_TERMINAL_PREFIX); }
/** 캐릭터가 아닌 전용 탭 세션(태스크 대화·토의·일반 에이전트·머신 셸·저장소 터미널)인가. 캐릭터 중심 스토어는 이런 세션의 이벤트를 무시한다.
 * Rust `is_side_session_id`와 같다. */
export function isSideSessionId(agentId: string): boolean {
  return isTaskChatId(agentId) || isDiscussionSessionId(agentId) || isOfficeAgentId(agentId) || isMachineShellId(agentId) || isRepoTerminalId(agentId);
}

/**
 * Wire payload for the `create_session` command (camelCase args).
 * Mirrors Rust `CreateSessionRequest`.
 *
 * `agentName` and `agentRole` are consumed by the Tauri command for the
 * session-start analytics snapshot; they are not part of Rust's PTY
 * `CreateSessionRequest`.
 *
 * `autostartClaude` is a frozen backward-compat wire field. It is not part of
 * the frozen `AgentOfficeApi.createSession` options, so the renderer never sets
 * it and omission defaults to `false`. Renderer-created sessions therefore do
 * not auto-launch a provider; `startupCommand` decides which CLI starts.
 *
 * When observation is enabled, newly created supported terminals define both
 * direct `claude` and `codex` wrappers: Windows PowerShell/`pwsh` functions,
 * a Git Bash `--rcfile`, or the supported zsh ZDOTDIR shim. WSL does not support
 * the observer wrapper.
 */
export interface CreateSessionRequest extends CreateSessionOptions {
  agentId: AgentId;
  autostartClaude?: boolean;
}

/**
 * `createSession` response. Mirrors Rust `CreateSessionResult`.
 */
export interface CreateSessionResult {
  sessionId: SessionId;
  state: SessionState;
}

/**
 * PTY output batch. backend -> webview via `tauri::ipc::Channel<OutputChunk>`.
 * Mirrors Rust `OutputChunk`.
 */
export interface OutputChunk {
  sessionId: SessionId;
  /** Included so the renderer can filter/route by agent. */
  agentId: AgentId;
  data: string;
  /** Number of raw PTY read events folded into this batch (diagnostic). */
  frames: number;
  /** Monotonically increasing per-session sequence number. */
  seq: number;
  /**
   * Raw stream bytes this batch carried (#49 offset accounting). May differ
   * from `data.length`: the renderer accumulates this on write to derive the
   * snapshot offset. Adopt restore snapshots carry `bytes === 0` so they are
   * excluded from that accounting.
   */
  bytes: number;
}

/**
 * 완료된 턴 1건의 시계열 기록. 턴이 종료(settle)될 때마다 append-only 로그
 * (session-times.jsonl)에 추가된다. 나중에 통계용으로 읽는다.
 * Mirrors Rust `SessionTurnRecord`. 모든 시각은 백엔드 epoch ms.
 */
export interface SessionTurnRecord {
  agentId: AgentId;
  /** 이 턴이 시작된 백엔드 epoch ms. */
  startedAt: number;
  /** 이 턴이 종료(settle)된 백엔드 epoch ms. */
  endedAt: number;
  /** 턴 전체 시간(endedAt - startedAt). */
  totalMs: number;
  /** 실작업 시간. */
  workedMs: number;
  /** 대기 시간. */
  waitedMs: number;
}

/**
 * 세션 이벤트 시계열 레코드의 종류. Rust `SessionEventKind`(serde snake_case)
 * 미러.
 */
export type SessionEventKind =
  | "session_started"
  | "session_state"
  | "prompt"
  | "tool"
  | "notification"
  | "bell"
  | "stop"
  | "usage";

/**
 * 한 턴에서 소비한 토큰 사용량. 과거 파일은 `kind="stop"` 레코드에(그것도 추출에
 * 성공한 경우에만) 실렸고, 신규 파일은 `kind="usage"` 레코드에 실린다(`kind="stop"`엔
 * 더 이상 안 실린다) — 소비자는 **kind가 아니라 tokens 유무**로 합산해야 신구
 * 파일을 모두 커버한다. Rust `SessionModelTokens`(camelCase) 미러.
 *
 * 모든 필드가 옵션이다 — 제공자/버전마다 실어 주는 항목이 다르고, 추출에
 * 실패한 항목은 조용히 생략한다. 값이 하나도 없으면 `tokens` 자체를 싣지
 * 않는다. `input`은 **캐시를 제외한** 순수 입력 토큰이다(Claude
 * `input_tokens`, Codex `input_tokens - cached_input_tokens - cache_write_input_tokens`).
 */
export interface SessionModelTokens {
  /** 캐시 히트/기록을 제외한 입력 토큰. */
  input?: number;
  /** 출력 토큰(추론 토큰 포함). */
  output?: number;
  /** 캐시에서 읽은 입력 토큰(할인 단가). */
  cacheRead?: number;
  /** 캐시에 기록한 입력 토큰(할증 단가). */
  cacheWrite?: number;
  /** 그 턴의 대표 모델 ID(예: "claude-opus-5", "gpt-5.4"). 비용 환산 키. */
  model?: string;
}

/** 현재 컨텍스트 관측치(누계가 아니다). 압축 직후 등에는 사용 토큰을 모를 수 있다. */
export interface SessionContextUsage {
  tokens?: number;
  window: number;
}

export interface SessionEventTokens extends SessionModelTokens {
  /** 동일 구간의 모델별 사용량 전체. 있으면 비용은 이 구성으로만 계산한다. */
  byModel?: (SessionModelTokens & { estimatedCostNanoUsd?: number })[];
  context?: SessionContextUsage;
}

/**
 * 세션 원천 이벤트 1건. `<app-data>/session-events/v1/YYYY-MM-DD.jsonl`에
 * 한 줄씩 쌓인 레코드를 `loadSessionEvents`가 그대로 돌려준다(집계는 렌더러가
 * 한다). Rust `SessionEventRecord`(camelCase envelope + 옵션 필드 +
 * snake_case `kind`/`state`) 미러. 모든 시각은 백엔드 epoch ms.
 *
 * 옵션 필드는 `kind`에 따라만 존재한다: `agentName`/`agentRole`/`cwd`/`shell`은
 * `session_started`에서만, `state`는 `session_state`에서만. 나머지 종류는
 * envelope만 갖는다.
 */
export interface SessionEventRecord {
  /** 정수 스키마 버전. v1에서는 항상 1. */
  schemaVersion: number;
  /** 앱 프로세스 시작마다 생성하는 UUID. */
  runId: string;
  /** 해당 runId 안에서 1부터 증가하는 순번. */
  seq: number;
  /** 백엔드가 부여한 epoch ms. */
  at: number;
  agentId: AgentId;
  sessionId: SessionId;
  kind: SessionEventKind;
  /** kind="session_started"일 때 세션 시작 당시 프로필 이름 스냅샷. */
  agentName?: string;
  /** kind="session_started"일 때 세션 시작 당시 역할 스냅샷. */
  agentRole?: string;
  /** kind="session_started"일 때 실제 세션 작업 디렉터리. */
  cwd?: string;
  /** kind="session_started"일 때 자동 선택까지 끝난 실제 실행 셸. */
  shell?: string;
  /** kind="session_state"일 때 전이한 세션 상태. */
  state?: SessionState;
  /**
   * 그 턴이 쓴 토큰(추출 성공 시에만). 과거 파일은 kind="stop"에, 신규 파일은
   * kind="usage"에 실린다 — 집계는 kind가 아니라 tokens 유무로 판단해야
   * 신구 파일을 모두 커버한다. 추출 실패/부재는 undefined.
   */
  tokens?: SessionEventTokens;
  /**
   * kind="prompt"일 때 그 프롬프트의 출처. **앱이 기계로 주입한 프롬프트**
   * (업무 보내기·자동화·동료 대화 — 백엔드 `session/inject.rs`의 출처 표식)만
   * `"bot"` 표식이 붙고 사람이 친 프롬프트는 필드 자체가 없다. 값 이름 `"bot"`은
   * 처음 이 표식을 쓴 봇 모드(2026-10-14 제거)의 흔적이며, 저장된 기록과의
   * 호환 때문에 그대로 둔다. 주입은 이미 떠 있는 터미널에 들어가므로 세션·
   * agentId로는 구분할 수 없고, 구분선이 턴 단위에만 있다.
   *
   * 이 필드가 생기기 전의 과거 이벤트에는 당연히 없다 — 전부 사람 몫으로
   * 집계되는 것이 의도된 동작이다.
   */
  origin?: "bot";
  /**
   * kind="usage"일 때 이 사용량이 턴 중간 관측(true, PostToolUse)인지 턴이
   * 끝난 것(false, Stop)인지. 이 필드가 생기기 전의 과거 레코드는
   * 전부 Stop 유래였으므로 **없으면 `false`로 취급해야 한다** — 그렇지
   * 않으면 재부팅 집계에서 과거 파일의 턴 수가 유실되거나 부풀 수 있다.
   */
  partial?: boolean;
}

/**
 * Claude 세션 이어하기(resume) 엔트리 — 에이전트당 최신 1건. observer가 훅
 * body의 native `session_id`(그리고 `cwd`)를 캡처해 저장한 값으로,
 * `claude --resume <sessionId>` 재개에 쓴다.
 * Rust `ClaudeResumeEntry`(camelCase) 미러.
 */
export interface ClaudeResumeEntry {
  /** Claude Code native 세션 ID(agent-office 자체 UUID가 아님). */
  sessionId: SessionId;
  /** 캡처 시점의 작업 디렉터리(참고용 — resume은 같은 프로젝트에서만 찾는다). */
  cwd?: string;
  /**
   * 훅이 알려 준 전사(JSONL) 절대 경로. 세션 로그가 이 경로로 대화를 끌어온다
   * (`CLAUDE_CONFIG_DIR`을 옮긴 환경에서 경로 추측이 통하지 않으므로).
   * 옛 기록에는 없을 수 있다.
   */
  transcriptPath?: string;
  /** 마지막으로 갱신된 백엔드 epoch ms. */
  updatedAt: number;
}

/**
 * `list_available_shells` 응답 엔트리. Windows에서만 실제 목록을 반환하고,
 * 그 외 플랫폼은 빈 배열. Mirrors Rust `AvailableShell` (camelCase).
 */
export interface AvailableShell {
  id: string;
  label: string;
  path: string;
  /** false면 시간 추적(hook) 미지원 셸. */
  hooksSupported: boolean;
}

/**
 * `adopt_detached_sessions` 응답 엔트리 — 재시작 시 `sessiond` 데몬에서
 * 되찾은 세션 1건. Mirrors Rust `AdoptedSessionInfo` (camelCase).
 */
export interface AdoptedSessionInfo {
  agentId: AgentId;
  sessionId: SessionId;
  rows: number;
  cols: number;
  /** 되찾은 세션의 시작 폴더·저장소 key·홈 여부(`SessionStateEvent`와 같다). */
  cwd?: string;
  repoKey?: string;
  home?: boolean;
}

/**
 * 세션 로그 파일 하나의 요약 정보. Mirrors Rust `SessionLogItem` (camelCase).
 * 본문은 담지 않는다 — 파일이 수십 MB일 수
 * 있어 목록에는 메타데이터만 싣는다.
 */
export interface SessionLogItem {
  /** 로그 파일 절대 경로. 후속 동작(열기·학습자료)의 키다. */
  path: string;
  /** 헤더에 기록된 sessionId. 헤더가 없으면 빈 문자열. */
  sessionId: string;
  /** 세션 시작 시각(epoch ms). */
  startedAt: number;
  /** 마지막 기록 시각(epoch ms). startedAt과의 차이가 대략의 지속 시간이다. */
  modifiedAt: number;
  bytes: number;
  /** 세션의 시작 작업 폴더. 없으면 빈 문자열. */
  cwd: string;
}

/** `list_session_logs`의 한 페이지. `total`은 페이징 전 전체 개수. */
export interface SessionLogPage {
  total: number;
  items: SessionLogItem[];
}

/** A recent session candidate; presence does not guarantee a running IDE session. */
export interface IdeSessionCandidate {
  provider: 'codex' | 'claude' | 'kilo';
  sourceSessionId: string;
  cwd: string;
  file: string;
  updatedAt: number;
  source: 'vscode' | 'kilo-shared';
}

/** Confirmation identifies the exact existing session that may be replaced. */
export type IdeSessionConnectResult =
  | { sessionId: string }
  | { replacement: { sessionId: string; kind: 'pty' | 'external' } };

/** Persona setup data for a character connected to an observed IDE session. */
export interface IdePersonaStyle {
  name: string;
  path: string;
  content: string;
  /** Exact generated bytes exist at path; does not indicate IDE selection. */
  exists: boolean;
}

export interface IdePersonaContext {
  sessionId: string;
  provider: 'claude' | 'codex';
  sourceSessionId: string;
  cwd: string;
  personalityPrompt: string;
  style: IdePersonaStyle | null;
}

/**
 * `generate_study_material`의 결과. `dir`/`fileName`을 그대로 마크다운
 * 뷰어(`markdownReadFile`)에 넘기면 인앱 미리보기가 열린다.
 */
export interface StudyMaterialResult {
  path: string;
  dir: string;
  fileName: string;
}

/** 터미널 화면 미리보기의 스타일 구간 하나(같은 색·속성을 가진 연속 글자). */
export interface TerminalScreenSpan {
  /** 평문 텍스트(HTML 아님 — DOM에는 textContent로만 넣는다). */
  t: string;
  /** 전경색(CSS hex). 터미널 기본 전경색과 같으면 생략. */
  fg?: string;
  /** 배경색(CSS hex). 터미널 기본 배경색과 같으면 생략. */
  bg?: string;
  /** 굵게. */
  b?: true;
  /** 흐리게(dim). */
  d?: true;
  /** 기울임. */
  i?: true;
  /** 밑줄. */
  u?: true;
}

/** 재시작 경고 창에서 작게 보여 주는 현재 터미널 화면 스냅샷. */
export interface TerminalScreenSnapshot {
  /** 터미널 열 수. */
  cols: number;
  /** 캡처된 줄 수(앞뒤 빈 줄 정리 후). */
  rows: number;
  /** 원래 터미널 뷰포트 행 수. */
  totalRows: number;
  /** 터미널 기본 배경색(CSS hex). */
  bg: string;
  /** 터미널 기본 전경색(CSS hex). */
  fg: string;
  /** 대체 화면 버퍼(vim·htop·TUI) 여부. */
  altBuffer: boolean;
  /** 보이는 화면이 공백뿐인지. */
  empty: boolean;
  /** 각 줄의 스타일 구간 목록(빈 줄은 `[]`). */
  lines: TerminalScreenSpan[][];
}

// src/renderer/store/types.ts
//
// Store-local type contract. `AgentProfile`, `PersistedState`, `SessionStatus`,
// `NotificationEvent`/`NotificationType` and `notificationType()` already
// have a single frozen definition in `src/shared/types.ts` (owned by
// subsystem A). The original design separately re-declared narrower copies
// of all of these — that would let the store's notion of e.g. `AgentProfile`
// silently drift from the wire contract. This file imports the shared
// definitions instead of redefining them, and only adds the types that are
// genuinely store-local.
import type {
  AgentProfile,
  NotificationEvent,
  NotificationType,
  PersistedState,
  RepoRef,
  SessionStatus,
  TurnUsageEvent,
} from "@shared/types";
import { notificationType } from "@shared/types";

export type { AgentProfile, NotificationEvent, PersistedState, SessionStatus, TurnUsageEvent };
export { notificationType };

/**
 * Store-local per-agent session bookkeeping. Not part of the renderer<->
 * backend wire contract (`cols`/`rows`/`lastActivityAt` are UI/store-only
 * concerns) — deliberately NOT named `SessionState` to avoid colliding with
 * the shared `SessionState` union (the backend lifecycle state type used to
 * build `SessionStatus`).
 */
export interface SessionRuntime {
  agentId: string;
  status: SessionStatus;
  cols: number;
  rows: number;
  lastActivityAt: number;
  /** 이번(없으면 마지막) 세션의 시작 폴더. 캐릭터에는 작업 폴더가 없고, 세션을 띄운 쪽이 고른 저장소 폴더, 아니면 홈이다. */
  cwd?: string;
  /** 시작 폴더의 저장소 key(등록부 → git). 홈·저장소 아님이면 없다. */
  repoKey?: string;
  /** 시작 폴더가 홈이다(이름표·업무 패널에 프로젝트 이름을 보이지 않는다). */
  home?: boolean;
  /** 이 터미널은 "터미널 유지하고 종료"를 골라도 앱과 함께 끝난다(Windows 세션 호스트를 못 띄운 경우). */
  notKeptOnExit?: boolean;
}

/**
 * Store-facing notification: derived from a backend `NotificationEvent`
 * via `notificationType()`, with a display-ready truncated `excerpt`.
 */
export interface Notification {
  /** Backend-issued id — reused as-is, never regenerated. */
  id: string;
  agentId: string;
  type: NotificationType;
  /** Original, untruncated message. */
  message: string;
  /** Display-ready truncation (<=80 chars). */
  excerpt: string;
  createdAt: number;
}

export type ModalState =
  | { kind: "none" }
  | { kind: "profile-create" }
  | { kind: "profile-edit"; agentId: string }
  | { kind: "confirm-delete"; agentId: string }
  | { kind: "confirm-restart"; agentId: string }
  | { kind: "confirm-resume"; agentId: string; sessionId: string; cwd?: string }
  | { kind: "confirm-quit" }
  /** 태스크 대화 탭 닫기(CLI가 살아 있을 때). agentId는 `task-chat-…`. */
  | { kind: "confirm-close-task-chat"; agentId: string }
  /** 토의 참가자 탭 닫기(CLI가 살아 있을 때). agentId는 `discuss-…`. */
  | { kind: "confirm-close-discussion-session"; agentId: string }
  | { kind: "settings"; initialTab?: "system" | "repos" }
  | { kind: "analytics" }
  | { kind: "usage" }
  | { kind: "about" }
  /** 앱 업데이트 팝업(상태는 `update/updateStore.ts`). */
  | { kind: "update" }
  /** 워크트리 정리 검토(주기 검토가 찾은 지워도 되는 워크트리를 확인받아 지운다). */
  | { kind: "worktree-review" }
  | { kind: "worktree-leftover" }
  /** 캐릭터 묶음 내보내기·가져오기(zip). */
  | { kind: "character-batch" }
  | { kind: "awards" }
  /** 머신 간 파일 보내기(기록·보내기). `target`이 있으면 그 머신·캐릭터를 골라 둔다. */
  | { kind: "files"; target?: { machineId?: string; agentId?: string; remoteId?: string }; fromAgent?: string }
  /** 토의 역할 목록 편집. */
  | { kind: "roles" }
  /** 저장소 공유 메모. `repo`가 없으면 창에서 저장소를 고른다. */
  | { kind: "repo-memo"; repo?: RepoRef }
  /** 저장소 스크립트: 그 캐릭터 작업 폴더 저장소의 스크립트 편집·켜기·실행. */
  | { kind: "repo-scripts"; agentId: string };

/**
 * 머리 위 작업 라벨의 에이전트별 소스 상태. 비영속(런타임 전용).
 * `sessionId`가 이벤트와 다르면 세션 재시작으로 보고 전체 리셋한다.
 */
export interface AgentTaskLabel {
  sessionId: string;
  /** 세션 첫 프롬프트 원문 — 목표(goal) 생성 소스. */
  firstPromptText?: string;
  /** 최신 프롬프트 원문 — 현재 명령 요약 소스이자 폴백 표시. */
  latestPromptText?: string;
  latestPromptAt?: number;
  /** LLM 생성 목표(세션당 1회). */
  goal?: string;
  /** LLM 요약 부재 시 1줄 목표 폴백 — 최신 프롬프트의 요청 문장. 짧은 맞장구성
   * 지시(응/알겠 등)는 갱신을 스킵해 직전 목적을 유지한다(이슈 #44 작업 A). */
  goalFallback?: string;
  /** 세션 실제 작업 디렉터리 — 프롬프트마다 갱신. 훅 body top-level cwd에서 온다.
   * 부재 시 프로필 cwd로 폴백하는 것은 표시 쪽 몫(이슈 #44 작업 D). */
  cwd?: string;
  /** LLM 생성 현재 명령 요약. 새 프롬프트가 오면 무효화(undefined). */
  currentSummary?: string;
  /** 턴 중 최신 도구 요약("Bash: npm test"). stop/새 프롬프트에 리셋. */
  latestToolText?: string;
  /** 턴 중 assistant 내레이션(claude transcript 꼬리). stop/새 프롬프트에 리셋. */
  latestAssistantText?: string;
  /** 도구 요약 마지막 반영 시각(스로틀 기준, 백엔드 epoch ms). */
  latestToolAt?: number;
}

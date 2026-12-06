// src/renderer/workpanels/workStart.ts
//
// 시작 흐름(`workSendStore.startWork`)의 순수 규칙. 스토어·IPC를 부르지 않는다.
// - 업무 저장소: 자기 repo → 큐 루트 → 플랜 루트(`inheritedRepo`), 자동 진행 단계는 단계 repo ?? 루트 repo(`stepRepo`).
// - 저장 형식 검증(`normalizeWorkRepo`)과 이 머신에서 시작할 수 있는지(`localRepoIssue`).
// - 담당 추천(`recommendStartAgent`): 지난 담당 → 그 저장소에서 마지막으로 일한 쉬는 캐릭터 → 쉬는 캐릭터.
// - 같은 저장소 동시 작업 경고(`sameRepoWorkers`): 막지 않고 알린다.
// - 재시작 판정(`sessionStep`): 지금 세션에 보낼지, 새로 열지, 재시작할지, 사람에게 물을지.
import type { RepoEntry, WorkItem, WorkRepo, WorkSendTarget } from "@shared/types";
import { normalizeRepoUrl } from "../link/remoteWork";
import { workPlace } from "../repoRegistry/workPlace";
import { planMemberIds } from "./workSchedule";

/**
 * 업무가 일할 저장소: 자기 repo, 없으면 큐 요청은 큐 루트의 것, 플랜 단계는 그 단계를 품은 플랜 루트의 것(`root`를 주면
 * 그 루트). 어디에도 없으면 undefined(홈). Rust `repo_registry::inherited_repo`와 같은 규칙이다.
 */
export function inheritedRepo(item: WorkItem, items: readonly WorkItem[], root?: WorkItem): WorkRepo | undefined {
  if (item.repo) return item.repo;
  if (item.queueRoot) return items.find((other) => other.id === item.queueRoot)?.repo;
  if (root) return root.id === item.id ? undefined : root.repo;
  const byId = new Map(items.map((other) => [other.id, other]));
  return items.find((other) => other.plan && other.id !== item.id && other.repo && planMemberIds(other, byId).includes(item.id))?.repo;
}

/** 자동 진행 단계의 저장소: 단계가 정했으면 그것, 아니면 루트의 것(플랜은 루트 저장소 + 단계 덮어쓰기). */
export function stepRepo(step: Pick<WorkItem, "repo">, root: Pick<WorkItem, "repo">): WorkRepo | undefined {
  return step.repo ?? root.repo;
}

/**
 * 저장할 수 있는 업무 저장소로 다듬는다. 셋 중 하나로 가리켜야 한다: `{none:true}`(저장소 없음, 다른 필드는 버린다),
 * 등록부 `key`, 읽을 수 있는 원격 주소 `url`. 하위 경로·브랜치는 앞뒤 공백을 지우고 비면 버린다. 어느 것도 아니면 undefined.
 */
export function normalizeWorkRepo(raw: unknown): WorkRepo | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as Record<string, unknown>;
  if (value.none === true) return { none: true };
  const text = (key: string) => (typeof value[key] === "string" ? (value[key] as string).trim() : "");
  const key = text("key");
  const url = text("url");
  if (!key && !(url && normalizeRepoUrl(url))) return undefined;
  const subpath = text("subpath").replace(/^\/+|\/+$/gu, "");
  const branch = text("branch");
  return {
    ...key ? { key } : { url },
    ...subpath ? { subpath } : {},
    ...branch ? { branch } : {},
    ...typeof value.worktree === "boolean" ? { worktree: value.worktree } : {},
  };
}

/** 업무 저장소가 워크트리에서 일하는지: 저장소의 `worktree`, 없으면 기본값(설정 `workWorktreeDefault`). Rust `uses_worktree`. */
export function usesWorktree(repo: WorkRepo | undefined, defaultWorktree: boolean): boolean {
  return !!repo && !repo.none && (repo.worktree ?? defaultWorktree);
}

/**
 * 이번 시작에 쓸 저장소: 워크트리 여부를 덮어쓰기(시작 창) → 업무 값 → 기본값 순으로 정해 `worktree`에 박는다. 저장소 없음·
 * 저장소를 정하지 않은 업무는 그대로 둔다. 다른 머신에 넘길 때도 이 값을 보내 받는 쪽 기본값과 상관없이 같게 한다.
 */
export function resolveWorktree(repo: WorkRepo | undefined, override: boolean | undefined, defaultWorktree: boolean): WorkRepo | undefined {
  if (!repo || repo.none) return repo;
  return { ...repo, worktree: override ?? repo.worktree ?? defaultWorktree };
}

/**
 * 업무의 워크트리 이름: 큐 요청은 큐 루트, 반복 예약 회차는 템플릿, 플랜 단계는 그 플랜 루트, 아니면 자기 id. 한 흐름의 업무가
 * 워크트리 하나를 이어 쓴다(플랜 단계가 앞 단계 결과를 보고, 회차마다 워크트리가 쌓이지 않는다). Rust `worktree_owner`와 같다.
 */
export function worktreeOwner(item: WorkItem, items: readonly WorkItem[]): string {
  if (item.queueRoot) return item.queueRoot;
  if (item.scheduledFrom) return item.scheduledFrom;
  const byId = new Map(items.map((other) => [other.id, other]));
  return items.find((other) => other.plan && other.id !== item.id && planMemberIds(other, byId).includes(item.id))?.id ?? item.id;
}

/**
 * 이 머신 캐릭터로 시작할 수 없는 저장소면 이유 코드. 저장소 없음·저장소를 정하지 않은 옛 업무는 홈에서 열므로 막지 않는다.
 * 등록부에 없는 저장소(지운 항목, 다른 머신에만 있는 원격 주소)는 홈으로 바꿔 열지 않고 `work-repo-missing`으로 거절한다.
 */
export function localRepoIssue(repos: readonly RepoEntry[], repo: WorkRepo | undefined): string | undefined {
  if (!repo || repo.none) return undefined;
  return workPlace(repos, repo).kind === "dir" ? undefined : "work-repo-missing";
}

/** 저장소 key(등록부 항목 기준, 원격 주소는 정규형). 저장소 없음·읽을 수 없으면 undefined. */
export function repoKeyOf(repos: readonly RepoEntry[], repo: WorkRepo | undefined): string | undefined {
  if (!repo || repo.none) return undefined;
  const place = workPlace(repos, repo);
  if (place.kind === "dir") return place.repo.key;
  return repo.key || (repo.url ? normalizeRepoUrl(repo.url) ?? undefined : undefined);
}

/** 시작 창 후보 한 명. `idle`은 세션이 일하거나 답을 기다리지 않고 자동 진행·보내기에 붙잡혀 있지 않은 상태다. */
export interface StartCandidate { id: string; idle: boolean }
/** 그 캐릭터가 그 저장소에서 마지막으로 일한 시각(업무 기록·지금 세션에서 모은다). */
export interface RepoActivity { agentId: string; repoKey: string; at: number }
export type StartPick = { agentId: string; reason: "last" | "repo" | "idle" };

/**
 * 담당 추천: 이 업무의 지난 담당(후보에 있으면 쉬는지와 상관없이) → 이 저장소에서 마지막으로 일한 캐릭터 중 쉬는 캐릭터 →
 * 쉬는 캐릭터(후보 순서). 아무도 없으면 undefined.
 */
export function recommendStartAgent(input: { last?: string; repoKey?: string; candidates: readonly StartCandidate[]; history: readonly RepoActivity[] }): StartPick | undefined {
  const byId = new Map(input.candidates.map((c) => [c.id, c]));
  if (input.last && byId.has(input.last)) return { agentId: input.last, reason: "last" };
  if (input.repoKey) {
    const recent = input.history.filter((h) => h.repoKey === input.repoKey).sort((a, b) => b.at - a.at);
    const hit = recent.find((h) => byId.get(h.agentId)?.idle);
    if (hit) return { agentId: hit.agentId, reason: "repo" };
  }
  const idle = input.candidates.find((c) => c.idle);
  return idle ? { agentId: idle.id, reason: "idle" } : undefined;
}

/** 업무 기록에서 모은 저장소별 마지막 작업(담당·지난 담당 × 업무 저장소, 시각은 업무의 마지막 변경). */
export function repoActivityOf(items: readonly WorkItem[], repos: readonly RepoEntry[]): RepoActivity[] {
  const out: RepoActivity[] = [];
  for (const item of items) {
    const agentId = item.assigneeAgentId ?? item.lastAssigneeAgentId;
    if (!agentId || !item.sessionIds.length) continue;
    const repoKey = repoKeyOf(repos, inheritedRepo(item, items));
    if (repoKey) out.push({ agentId, repoKey, at: item.updatedAt });
  }
  return out;
}

/** 같은 저장소에서 지금 세션을 띄운 다른 캐릭터(시작을 막지 않고 경고한다). */
export function sameRepoWorkers(repoKey: string | undefined, agentId: string, sessions: readonly { agentId: string; repoKey?: string; active: boolean }[]): string[] {
  if (!repoKey) return [];
  return sessions.filter((s) => s.active && s.agentId !== agentId && s.repoKey === repoKey).map((s) => s.agentId);
}

/** 보내기 전 세션 처리. */
export type SessionStep =
  /** 지금 세션(셸 프롬프트, 같은 폴더)에 바로 보낸다. */
  | { kind: "send" }
  /** 세션이 없다. 그 폴더에서 새로 연다. */
  | { kind: "create" }
  /** 확인 없이 새 세션으로 바꾼다. */
  | { kind: "restart" }
  /** 사람에게 재시작을 묻는다. */
  | { kind: "confirm" }
  | { kind: "error"; code: string };

export interface SessionStepOptions {
  /** 자동 진행·예약·큐: 확인 없이 재시작한다. */
  auto?: boolean;
  /** 사람이 다른 곳(웹·CLI `--restart`)에서 이미 재시작을 허락했다. */
  restart?: boolean;
  /** 자동 진행: 사람이 쓰다 만 입력이 있어도 옛 세션과 함께 버린다. */
  overHumanInput?: boolean;
  /** 정한 폴더의 새 세션에서 연다(받은 업무). 세션이 있으면 재시작한다. */
  fresh?: boolean;
  /** 재시작이 필요할 때 확인창 대신 거절한다(`work-send-restart-required`). */
  noPrompt?: boolean;
}

/**
 * 재시작 판정(순수). 세션이 없으면 새로 열고, 재시작이 필요 없으면(셸 프롬프트·같은 폴더) 바로 보낸다. 재시작이 필요하면
 * (CLI가 떠 있음·쓰던 세션·사람 입력·폴더 다름) 자동·허락받은 시작은 바로 재시작하되 사람이 쓰다 만 입력은 지우지 않고
 * (자동 진행의 `overHumanInput`만 예외) 거절하며, 아니면 사람에게 묻거나(`noPrompt`면 거절) 한다.
 */
export function sessionStep(target: WorkSendTarget, options: SessionStepOptions): SessionStep {
  if (!target.sessionId) return { kind: "create" };
  if (!target.restartRequired && !options.fresh) return { kind: "send" };
  if (options.auto || options.restart) {
    if (target.hasUncommitted && !(options.auto && options.overHumanInput)) return { kind: "error", code: "work-send-human-input" };
    return { kind: "restart" };
  }
  if (options.noPrompt) return { kind: "error", code: target.hasUncommitted ? "work-send-human-input" : "work-send-restart-required" };
  return { kind: "confirm" };
}

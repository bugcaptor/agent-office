// 작업 큐의 순수 계산: 큐 루트 판정, 켜기·끄기, 밖에서 바뀐 루트 끄기, 수신함 요청 해석.
// 실행(감시·보내기·판정)은 여기 두지 않는다. 스토어를 import하지 않는다.
import type { InboxQueue, WorkItem, WorkQueue, WorkQueueRejection, WorkQueueTimeLimit, WorkQueueUsageLimits, WorkRequester } from "@shared/types";
import { DEFAULT_HANDOFF_MINUTES, QUEUE_TIME_LIMIT_MAX, QUEUE_TIME_LIMIT_MIN } from "./workQueueRun";
import { clampUsageLimit, USAGE_LIMIT_PERCENT } from "../usage/usageForecast";
import { sameWorkValue } from "./workItemSync";

/** 요청 하나의 시도 횟수 상한. Rust `MAX_QUEUE_ATTEMPTS`와 같다. 넘긴 재시도는 받지 않고 사람에게 알린다. */
export const MAX_QUEUE_ATTEMPTS = 3;
/** 루트에 남기는 거절 기록 수. */
export const MAX_QUEUE_REJECTIONS = 20;
/**
 * 밖(CLI·수신함·외부 편집·원격 보드·웹 상태판)에서 바뀌면 켜진 큐를 끄는 루트 필드.
 * 상시 지시(본문)와 일하는 쪽(CLI·저장소)이다. 제목·정렬·상태는 뺀다. 담당은 켤 때 정한 `queue.agentId`(렌더러 소유,
 * 밖에서 못 바꾼다)라 업무 담당(`assigneeAgentId`, 시작할 때 기록)은 넣지 않는다.
 */
export const QUEUE_GUARD_KEYS = ["body", "agent", "repo"] as const;

export function isQueueRoot(item: Pick<WorkItem, "queue"> | undefined): boolean { return !!item?.queue; }

/** 켠 큐. `agentId`는 켤 때 정한 담당(요청을 처리한다). */
export function enabledQueue(queue: WorkQueue | undefined, agentId?: string): WorkQueue {
  const { agentId: _agent, ...rest } = queue ?? { enabled: false };
  return { ...rest, enabled: true, ...agentId ? { agentId } : {} };
}
/** 끈 큐. 사용량 대기는 보낼 때만 뜻이 있으므로 함께 지운다(다시 켜면 보내기 전에 다시 판정한다). 켤 때 정한 담당도 지운다. */
export function disabledQueue(queue: WorkQueue): WorkQueue {
  const { agentId: _agent, ...rest } = queue;
  return withoutUsageWait({ ...rest, enabled: false });
}
/** 켜진 큐의 담당. 옛 큐(켤 때 담당이 없던 버전)는 루트 담당을 쓴다. */
export function queueAgentOf(root: Pick<WorkItem, "queue" | "assigneeAgentId">): string | undefined {
  return root.queue?.agentId ?? root.assigneeAgentId;
}
/** 사용량 대기를 지운 큐. 없으면 그대로. */
export function withoutUsageWait(queue: WorkQueue): WorkQueue {
  if (!queue.usageWait) return queue;
  const { usageWait: _wait, ...rest } = queue;
  return rest;
}
/** 사용량 대기 켜기·끄기를 바꾼 큐. 켜짐이 기본이라 켜면 필드를 지우고, 끄면 걸려 있던 대기도 푼다. */
export function withUsageGuard(queue: WorkQueue, on: boolean): WorkQueue {
  const { usageGuard: _guard, ...rest } = queue;
  return on ? rest : withoutUsageWait({ ...rest, usageGuard: false });
}

/**
 * 사용량 대기 한계선을 바꾼 큐. `patch`의 키만 바꾸고(`null`이면 기본으로), 범위 밖 값은 50–100으로 자른다.
 * 기본(95)과 같으면 필드를 지운다. 바뀌었으면 걸려 있던 대기를 풀어 다음 단계가 새 한계선으로 다시 판정한다.
 */
export function withUsageLimits(queue: WorkQueue, patch: { session?: number | null; weekly?: number | null }): WorkQueue {
  const limits: WorkQueueUsageLimits = { ...queue.usageLimits };
  for (const key of ["session", "weekly"] as const) {
    if (!(key in patch)) continue;
    const value = patch[key] == null ? undefined : clampUsageLimit(patch[key]!);
    if (value === undefined || value === USAGE_LIMIT_PERCENT) delete limits[key];
    else limits[key] = value;
  }
  const { usageLimits: before, ...rest } = queue;
  if (before?.session === limits.session && before?.weekly === limits.weekly) return queue;
  return withoutUsageWait(Object.keys(limits).length ? { ...rest, usageLimits: limits } : rest);
}

/**
 * 처리 시간 제한을 바꾼 큐. `minutes: null`이면 제한을 없앤다. 분은 5–1440으로, 인계 지시(마감 몇 분 전)는
 * 1–(제한−1)로 자르고 기본(10)이면 지운다. 인계 지시만 줬는데 제한이 없으면 그대로 둔다. 처리 중인 요청에도 바로 적용된다.
 */
export type QueueTimeLimitPatch = { minutes?: number | null; handoffMinutes?: number | null };
export function withTimeLimit(queue: WorkQueue, patch: QueueTimeLimitPatch): WorkQueue {
  const { timeLimit: before, ...rest } = queue;
  if (patch.minutes === null) return before ? rest : queue;
  const rawMinutes = patch.minutes ?? before?.minutes;
  if (rawMinutes === undefined || !Number.isFinite(rawMinutes)) return queue;
  const minutes = Math.min(QUEUE_TIME_LIMIT_MAX, Math.max(QUEUE_TIME_LIMIT_MIN, Math.round(rawMinutes)));
  const rawHandoff = "handoffMinutes" in patch ? patch.handoffMinutes : before?.handoffMinutes;
  const handoff = rawHandoff == null || !Number.isFinite(rawHandoff) ? undefined : Math.min(minutes - 1, Math.max(1, Math.round(rawHandoff)));
  const next: WorkQueueTimeLimit = { minutes, ...handoff !== undefined && handoff !== DEFAULT_HANDOFF_MINUTES ? { handoffMinutes: handoff } : {} };
  if (before?.minutes === next.minutes && before?.handoffMinutes === next.handoffMinutes) return queue;
  return { ...rest, timeLimit: next };
}

/** 켜진 큐 루트의 지킬 필드가 바뀌었으면 끈 루트를, 아니면 `next` 그대로. */
export function guardQueue(before: WorkItem | undefined, next: WorkItem): WorkItem {
  if (!before?.queue?.enabled || !next.queue?.enabled) return next;
  if (QUEUE_GUARD_KEYS.every((key) => sameWorkValue(before[key], next[key]))) return next;
  return { ...next, queue: disabledQueue(next.queue) };
}

/** 수신함 요청자(`requester` 보드 id, 없으면 사람, `requesterKind: trigger`면 큐 트리거)를 저장 형식으로. */
export function inboxRequester(queue: Pick<InboxQueue, "requester" | "requesterSession" | "requesterLabel" | "requesterKind">): WorkRequester {
  if (queue.requesterKind === "trigger") return { kind: "trigger", label: queue.requesterLabel?.trim() ?? "" };
  const agentId = queue.requester?.trim();
  if (!agentId) return { kind: "human" };
  return {
    kind: "agent", agentId,
    ...queue.requesterSession ? { sessionId: queue.requesterSession } : {},
    ...queue.requesterLabel ? { label: queue.requesterLabel } : {},
  };
}

/**
 * 요청의 시도 횟수. 앞 시도가 보드에 있으면 그 횟수 + 1(보드가 정본), 없으면 CLI가 센 값.
 * 다른 큐의 요청을 잇거나 큐 요청이 아닌 것을 이으면 undefined.
 */
export function queueAttempt(queue: Pick<InboxQueue, "root" | "retryOf" | "attempt">, items: readonly WorkItem[]): number | undefined {
  if (!queue.retryOf) return Math.max(1, queue.attempt);
  const prev = items.find((item) => item.id === queue.retryOf);
  if (!prev) return Math.max(1, queue.attempt);
  if (!prev.queueRoot && prev.attempt === undefined) return undefined;
  if (prev.queueRoot && prev.queueRoot !== queue.root) return undefined;
  return (prev.attempt ?? 1) + 1;
}

/** 루트에 거절 기록을 더한 큐. 오래된 것부터 버린다. */
export function withRejection(queue: WorkQueue, rejection: WorkQueueRejection): WorkQueue {
  return { ...queue, rejections: [...queue.rejections ?? [], rejection].slice(-MAX_QUEUE_REJECTIONS) };
}

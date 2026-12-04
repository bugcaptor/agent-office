// 작업 큐 화면의 순수 계산: 큐 루트의 표시 상태, 요청 하나의 결과, 큐로 만들 수 있는지, 확인 표시.
// 업무 패널(WorkItemsPanel·WorkQueueSection)이 쓴다. 스토어를 import하지 않는다.
import type { WorkItem, WorkQueue, WorkQueueFailure, WorkQueueRejection } from "@shared/types";
import { isDetachedRequest, queueMembers } from "./workQueueRun";

/**
 * 큐 루트의 표시 상태.
 * - off: 꺼짐(처리 중인 요청이 있으면 그것만 끝까지 판정한다).
 * - idle: 켜짐, 할 일 요청이 없어 다음 요청을 기다린다.
 * - waiting: 켜짐, 할 일 요청이 있는데 아직 보내지 못했다(막힘 이유는 `queueBlockedReason`).
 * - usage: 켜짐, 할 일 요청이 있지만 담당 구독 사용량이 모자라 리셋을 기다린다(`queue.usageWait`).
 * - running: 요청 하나를 처리 중이다.
 */
export type QueueDisplayState = "off" | "idle" | "waiting" | "usage" | "running";

export interface QueueSummary {
  state: QueueDisplayState;
  /** 큐에 붙은 요청(완료 제외, 들어온 순서). */
  members: WorkItem[];
  /** 할 일로 기다리는 요청 수. */
  pending: number;
  /** 실패해 검토 대기로 남은 요청 수. */
  failed: number;
  /** 완료돼 떨어져 나간 요청 수. */
  detached: number;
  /** 처리 중인 요청. */
  current?: WorkItem;
  /** 사람이 아직 확인하지 않은 재시도 한도 거절 수. */
  unseenRejections: number;
}

export function queueSummary(root: WorkItem, items: readonly WorkItem[]): QueueSummary {
  const queue = root.queue ?? { enabled: false };
  const members = queueMembers(root, items);
  const pending = members.filter((item) => item.status === "todo").length;
  const current = queue.current ? items.find((item) => item.id === queue.current!.taskId) : undefined;
  const state: QueueDisplayState = queue.current ? "running" : !queue.enabled ? "off" : !pending ? "idle" : queue.usageWait ? "usage" : "waiting";
  return {
    state, members, pending, current,
    failed: members.filter((item) => item.status === "review").length,
    detached: items.filter((item) => item.queueRoot === root.id && isDetachedRequest(item)).length,
    unseenRejections: (queue.rejections ?? []).filter((r) => !r.seen).length,
  };
}

/**
 * 요청 하나의 결과.
 * - queued: 할 일로 기다린다(`position`은 1부터 센 대기 순서).
 * - running: 처리 중이다.
 * - failed: 실패해 검토 대기로 남았다(`failure`는 루트에 남은 가장 최근 실패 보고, 오래돼 밀려났으면 없다).
 * - done: 완료돼 큐에서 떨어져 나갔다.
 * - stray: 큐 루트가 없어졌거나 큐가 아니다.
 */
export type QueueRequestResult =
  | { kind: "queued"; position: number }
  | { kind: "running" }
  | { kind: "failed"; failure?: WorkQueueFailure }
  | { kind: "done" }
  | { kind: "stray" };

export function queueRequestResult(item: WorkItem, items: readonly WorkItem[]): QueueRequestResult {
  const root = item.queueRoot ? items.find((i) => i.id === item.queueRoot) : undefined;
  if (item.status === "done") return { kind: "done" };
  if (!root?.queue) return { kind: "stray" };
  if (root.queue.current?.taskId === item.id) return { kind: "running" };
  if (item.status === "todo") {
    const waiting = queueMembers(root, items).filter((i) => i.status === "todo");
    return { kind: "queued", position: waiting.findIndex((i) => i.id === item.id) + 1 };
  }
  if (item.status === "review") return { kind: "failed", failure: latestFailure(root.queue, item.id) };
  // 사람이 진행 중으로 바꿨거나 처리 중 표시가 비었다: 다시 집지 않으므로 기다림으로 보이지 않는다.
  return { kind: "stray" };
}

/** 요청 하나의 가장 최근 실패 보고. */
export function latestFailure(queue: WorkQueue, taskId: string): WorkQueueFailure | undefined {
  const failures = queue.failures ?? [];
  for (let i = failures.length - 1; i >= 0; i--) if (failures[i].taskId === taskId) return failures[i];
  return undefined;
}

/**
 * 이 업무를 큐 루트로 만들 수 있는가. 플랜·예약·받은 업무·큐 요청·완료 업무는 안 된다.
 * 안 되면 그 이유 키(`queue.cannot.*`), 되면 undefined.
 */
export function queueCreateBlocked(item: WorkItem, items: readonly WorkItem[]): string | undefined {
  if (item.queue) return undefined;
  if (item.status === "done") return "done";
  if (item.queueRoot) return "request";
  if (item.received) return "received";
  if (item.schedule || item.scheduledFrom) return "schedule";
  if (item.plan || item.dependsOn?.length || items.some((i) => i.dependsOn?.includes(item.id))) return "plan";
  if (item.autoRun && item.autoRun.state !== "finished") return "plan";
  return undefined;
}

/** 거절 기록을 모두 확인한 큐. 바뀐 것이 없으면 그대로. */
export function withRejectionsSeen(queue: WorkQueue): WorkQueue {
  const rejections = queue.rejections ?? [];
  if (rejections.every((r) => r.seen)) return queue;
  return { ...queue, rejections: rejections.map((r): WorkQueueRejection => (r.seen ? r : { ...r, seen: true })) };
}

/** 큐 루트를 해제할 수 있는가. 꺼져 있고, 처리 중이거나 붙어 있는 요청이 없을 때만(요청이 주인 없이 남지 않게). */
export function canRemoveQueue(root: WorkItem, items: readonly WorkItem[]): boolean {
  return !!root.queue && !root.queue.enabled && !root.queue.current && queueMembers(root, items).length === 0;
}

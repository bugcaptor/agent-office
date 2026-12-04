// 작업 큐 실행의 순수 계산: 처리 순서, 한 단계의 할 일, 보고 판정, 실패 기록.
// 부작용(보내기·후속 지시·세션 끊기·저장)은 queueRunner.ts가 한다. 스토어를 import하지 않는다.
// 판단자와 검토 대기가 없다. 작업자가 `office-task report`에 남긴 done/failed로 판정하고,
// 실패해도 큐는 멈추지 않고 다음 요청으로 간다(needs_human 없음).
import type { WorkItem, WorkQueue, WorkQueueCompletion, WorkQueueFailReason, WorkQueueFailure, WorkQueueRun, WorkQueueTimeLimit } from "@shared/types";

/** 루트에 남기는 실패 보고 수. */
export const MAX_QUEUE_FAILURES = 20;
/** 루트에 남기는 완료 보고 수. */
export const MAX_QUEUE_COMPLETIONS = 20;
/** 완료·실패 보고에 싣는 작업자 보고 길이. 세션 입력 한도(32KiB) 안에 머리말과 함께 들어가야 한다. */
const MAX_WORKER_REPORT_CHARS = 6_000;
function clipReport(report: string | null | undefined): string {
  const text = report?.trim() ?? "";
  return text.length > MAX_WORKER_REPORT_CHARS ? `${text.slice(0, MAX_WORKER_REPORT_CHARS)}…` : text;
}

/** 들어온 순서: 만든 시각, 같으면 패널 순서, 그다음 id. */
function arrival(a: WorkItem, b: WorkItem): number {
  return a.createdAt - b.createdAt || a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * 큐에 붙어 있는 요청(들어온 순서). 완료된 요청은 큐에서 떨어져 나가 별도 완료 작업이 된다.
 * `queueRoot`·`attempt`는 재시도 횟수를 잇느라 남지만 큐의 일부로 보지 않는다.
 */
export function queueMembers(root: Pick<WorkItem, "id">, items: readonly WorkItem[]): WorkItem[] {
  return items.filter((item) => item.queueRoot === root.id && item.status !== "done").sort(arrival);
}
/** 완료돼 큐에서 떨어져 나간 요청인가. */
export function isDetachedRequest(item: Pick<WorkItem, "queueRoot" | "status">): boolean {
  return !!item.queueRoot && item.status === "done";
}
/** 다음에 처리할 요청: 할 일 상태인 가장 먼저 들어온 요청. 실패한 요청(검토 대기)은 다시 집지 않는다. */
export function nextQueueRequest(root: Pick<WorkItem, "id">, items: readonly WorkItem[]): WorkItem | undefined {
  return queueMembers(root, items).find((item) => item.status === "todo");
}

/** 큐 요청 판정에 쓰는 세션 관찰(`workMonitor`의 한 세션). */
export interface QueueObservation { phase: "working" | "waiting" | "review" | "ended"; at: number }

/**
 * 한 단계에서 할 일.
 * - idle: 할 일이 없다(꺼짐·빈 큐). 켜진 큐는 끝내지 않고 다음 요청을 기다린다.
 * - wait: 처리 중인 요청의 턴이 끝나기를 기다린다.
 * - send: 다음 요청을 새 세션으로 보낸다.
 * - rerun: 앱 재시작으로 끊긴 요청을 한 번 다시 보낸다.
 * - release: 꺼진 큐의 끊긴 요청을 할 일로 되돌린다(다시 켜면 처음부터 한다).
 * - judge: 턴이 끝났거나(`ended`면 세션이 끝났다) 보고를 읽어 판정한다(`queueVerdict`).
 * - fail: 실패로 처리하고 다음으로 간다. `kill`이면 세션을 먼저 끊는다.
 * - handoff: 처리 시간 마감이 다가왔다. 작업자 터미널에 인계 지시를 한 번 넣는다.
 * - timeout: 처리 시간 마감이 지났다. 세션을 끊고, 남긴 보고가 done이면 완료, 아니면 `time-limit` 실패다.
 * - clear: 처리 중이던 요청이 사라졌거나 사람이 완료·할 일로 바꿨다. 현재 요청만 비운다.
 */
export type QueueStep =
  | { kind: "idle" }
  | { kind: "wait" }
  | { kind: "send"; taskId: string }
  | { kind: "rerun"; taskId: string }
  | { kind: "release"; taskId: string }
  | { kind: "judge"; taskId: string; ended?: boolean }
  | { kind: "fail"; taskId: string; reason: WorkQueueFailReason; kill?: boolean }
  | { kind: "handoff"; taskId: string }
  | { kind: "timeout"; taskId: string }
  | { kind: "clear"; taskId: string };

/** 처리 시간 제한 범위(분)와 인계 지시 기본값. Rust `work_inbox`와 같다. */
export const QUEUE_TIME_LIMIT_MIN = 5;
export const QUEUE_TIME_LIMIT_MAX = 1440;
export const DEFAULT_HANDOFF_MINUTES = 10;
/** 인계 지시는 이만큼 남기기 전에는 넣지 않는다(마감 몇 분 전 값이 제한보다 크면 절반 지점에 넣는다). */
export function effectiveHandoffMinutes(limit: WorkQueueTimeLimit): number {
  const wanted = Number.isInteger(limit.handoffMinutes) && limit.handoffMinutes! >= 1 ? limit.handoffMinutes! : DEFAULT_HANDOFF_MINUTES;
  return Math.max(1, Math.min(wanted, Math.floor(limit.minutes / 2)));
}
/** 쓸 수 있는 제한인가(손으로 고친 파일 값은 무시한다). */
export function validTimeLimit(limit: WorkQueueTimeLimit | undefined): limit is WorkQueueTimeLimit {
  return !!limit && Number.isInteger(limit.minutes) && limit.minutes >= QUEUE_TIME_LIMIT_MIN && limit.minutes <= QUEUE_TIME_LIMIT_MAX;
}
/** 보낸 시각에서 인계 지시 시각과 마감 시각. 제한이 없으면 undefined. */
export function queueRunTimes(limit: WorkQueueTimeLimit | undefined, startedAt: number): { handoffAt: number; deadline: number } | undefined {
  if (!validTimeLimit(limit)) return undefined;
  const deadline = startedAt + limit.minutes * 60_000;
  return { handoffAt: deadline - effectiveHandoffMinutes(limit) * 60_000, deadline };
}

export interface QueueStepInput {
  root: WorkItem;
  items: readonly WorkItem[];
  /** 처리 중인 요청의 마지막 세션 관찰. */
  observed?: QueueObservation;
  now: number;
  /** 권한 대기 한도(ms). */
  permissionWaitMs: number;
  /** 지금 앱이 이 `current`를 보냈다(아니면 앱을 다시 켠 뒤 처음 본 것). */
  adopted: boolean;
}

/** 큐 루트 하나의 다음 할 일. 같은 입력이면 같은 결과다. */
export function queueStep({ root, items, observed, now, permissionWaitMs, adopted }: QueueStepInput): QueueStep {
  const queue = root.queue;
  if (!queue) return { kind: "idle" };
  const current = queue.current;
  if (current) {
    const task = items.find((item) => item.id === current.taskId);
    if (!task || task.status === "done") return { kind: "clear", taskId: current.taskId };
    // 앱을 다시 켰다. 켜진 큐는 하던 요청을 한 번 다시 실행하고, 그것도 끊겼으면 실패다.
    if (!adopted) {
      if (!queue.enabled) return { kind: "release", taskId: task.id };
      return current.rerun ? { kind: "fail", taskId: task.id, reason: "app-restarted" } : { kind: "rerun", taskId: task.id };
    }
    // 사람이 할 일로 되돌렸다. 다시 집는 것은 다음 단계가 한다.
    if (task.status === "todo") return { kind: "clear", taskId: task.id };
    // 세션이 끝났다. 끝나기 전에 보고를 남겼으면 그 보고로, 없으면 실패다.
    if (observed?.phase === "ended") return { kind: "judge", taskId: task.id, ended: true };
    // 처리 시간 제한: 마감이 지나면 끊고, 다가오면 일하는 중인 작업자에게 인계 지시를 한 번 넣는다.
    const times = queueRunTimes(queue.timeLimit, current.startedAt);
    if (times && now >= times.deadline) return { kind: "timeout", taskId: task.id };
    if (times && task.status === "in_progress" && current.handoffAt === undefined && now >= times.handoffAt) return { kind: "handoff", taskId: task.id };
    if (task.status === "in_progress") {
      if (observed?.phase === "waiting" && now - Math.max(observed.at, current.sentAt) >= permissionWaitMs) {
        return { kind: "fail", taskId: task.id, reason: "permission-timeout", kill: true };
      }
      return { kind: "wait" };
    }
    // 검토 대기: 턴이 끝났다. 마지막 프롬프트 전에 끝난 턴의 늦은 신호면 새 턴을 기다린다.
    if (observed && observed.at < current.sentAt) return { kind: "wait" };
    return { kind: "judge", taskId: task.id };
  }
  if (!queue.enabled) return { kind: "idle" };
  const next = nextQueueRequest(root, items);
  return next ? { kind: "send", taskId: next.id } : { kind: "idle" };
}

/** 작업자 보고에서 읽은 결과. `status:` 줄이 없으면 null(보고 없음과 같다). */
export interface QueueReport { result: "done" | "failed"; reason?: string }
const STATUS_LINE = /^\s*status\s*:\s*(.*)$/im;
const REASON_LINE = /^\s*reason\s*:\s*(.*)$/im;
const MAX_DETAIL_CHARS = 2_000;

export function parseQueueReport(text: string | null | undefined): QueueReport | null {
  const status = text?.match(STATUS_LINE)?.[1]?.trim().toLowerCase();
  if (!text || !status) return null;
  // 서식 그대로 "done | failed"를 남겼으면 정하지 않은 것이다.
  if (status.includes("|")) return null;
  if (/^done\b/.test(status)) return { result: "done" };
  // failed·blocked 등 done이 아닌 상태는 실패다. 이유가 없으면 보고 전문을 이유로 넘긴다.
  const reason = text.match(REASON_LINE)?.[1]?.trim() || text.trim();
  return { result: "failed", reason: clip(reason) };
}
function clip(text: string): string { return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS)}…` : text; }

/**
 * 끝난 턴의 판정: 완료, 실패, 또는 보고를 남기라는 후속 지시(요청마다 한 번).
 * 세션이 끝났으면(`ended`) 후속 지시를 보낼 곳이 없어 보고가 없으면 바로 실패다.
 */
export type QueueVerdict =
  | { kind: "done" }
  | { kind: "fail"; reason: "reported-failed" | "no-report" | "session-ended"; detail?: string; report?: string }
  | { kind: "nudge" };
export function queueVerdict(report: string | null, run: Pick<WorkQueueRun, "nudged">, ended = false): QueueVerdict {
  const parsed = parseQueueReport(report);
  if (parsed?.result === "done") return { kind: "done" };
  if (parsed) return { kind: "fail", reason: "reported-failed", detail: parsed.reason, report: report ?? undefined };
  if (ended) return { kind: "fail", reason: "session-ended" };
  return run.nudged ? { kind: "fail", reason: "no-report" } : { kind: "nudge" };
}

/** 실패 보고 하나. 의뢰한 쪽·시도 횟수는 요청에서 가져오고, 작업자가 실패로 보고했으면 그 보고 전문을 싣는다. */
export function queueFailure(task: WorkItem, reason: WorkQueueFailReason, at: number, detail?: string, report?: string | null): WorkQueueFailure {
  const text = clipReport(report);
  return {
    at, taskId: task.id, title: task.title, reason, ...detail ? { detail: clip(detail) } : {}, ...text ? { report: text } : {},
    requester: task.requester ?? { kind: "human" }, attempt: task.attempt ?? 1,
  };
}
/** 실패 보고를 더하고 현재 요청을 비운 큐. 오래된 보고부터 버린다. */
export function withFailure(queue: WorkQueue, failure: WorkQueueFailure): WorkQueue {
  const { current: _current, ...rest } = queue;
  return { ...rest, failures: [...queue.failures ?? [], failure].slice(-MAX_QUEUE_FAILURES) };
}
/** 완료 보고 하나. 의뢰한 쪽·시도 횟수는 요청에서 가져오고, 작업자 보고 전문을 싣는다. */
export function queueCompletion(task: WorkItem, at: number, report: string | null | undefined): WorkQueueCompletion {
  return {
    at, taskId: task.id, title: task.title, report: clipReport(report),
    requester: task.requester ?? { kind: "human" }, attempt: task.attempt ?? 1,
  };
}
/** 완료 보고를 더하고 현재 요청을 비운 큐. 오래된 보고부터 버린다. */
export function withCompletion(queue: WorkQueue, completion: WorkQueueCompletion): WorkQueue {
  const { current: _current, ...rest } = queue;
  return { ...rest, completions: [...queue.completions ?? [], completion].slice(-MAX_QUEUE_COMPLETIONS) };
}
/** 현재 요청을 비운 큐. */
export function withoutCurrent(queue: WorkQueue): WorkQueue {
  const { current: _current, ...rest } = queue;
  return rest;
}
/** 요청의 가장 최근 실패 보고. */
export function queueFailureOf(root: Pick<WorkItem, "queue"> | undefined, taskId: string): WorkQueueFailure | undefined {
  return [...root?.queue?.failures ?? []].reverse().find((failure) => failure.taskId === taskId);
}

import { describe, expect, it } from "vitest";
import type { WorkItem, WorkQueueRun } from "@shared/types";
import {
  isDetachedRequest, MAX_QUEUE_FAILURES, nextQueueRequest, parseQueueReport, queueFailure, queueFailureOf, queueMembers,
  queueStep, queueVerdict, withFailure, withoutCurrent, type QueueStepInput,
} from "../workQueueRun";

const work = (id: string, extra: Partial<WorkItem> = {}): WorkItem =>
  ({ id, title: id, body: "", status: "todo", order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, ...extra });
const root = (extra: Partial<WorkItem> = {}) => work("q", { body: "Keep docs current", assigneeAgentId: "w", queue: { enabled: true }, ...extra });
const req = (id: string, extra: Partial<WorkItem> = {}) => work(id, { queueRoot: "q", requester: { kind: "agent", agentId: "a", label: "Ada@pc" }, attempt: 1, ...extra });
const run = (extra: Partial<WorkQueueRun> = {}): WorkQueueRun => ({ taskId: "r1", agentId: "w", startedAt: 100, sentAt: 100, ...extra });
const MIN = 60_000;
function step(input: Partial<QueueStepInput> & Pick<QueueStepInput, "root" | "items">) {
  return queueStep({ now: 1_000, permissionWaitMs: 10 * MIN, adopted: true, ...input });
}

describe("큐 순서와 완료 분리", () => {
  it("들어온 순서(만든 시각 → 패널 순서 → id)로 할 일을 하나씩 집는다", () => {
    const items = [root(), req("r3", { createdAt: 30 }), req("r2", { createdAt: 20, order: 5 }), req("r1", { createdAt: 20, order: 1 }), work("x", { createdAt: 0 })];
    expect(queueMembers(root(), items).map((i) => i.id)).toEqual(["r1", "r2", "r3"]);
    expect(nextQueueRequest(root(), items)?.id).toBe("r1");
  });
  it("완료한 요청은 큐에서 떨어져 나가고, 실패(검토 대기)는 큐에 남되 다시 집지 않는다", () => {
    const items = [root(), req("r1", { status: "done", createdAt: 1 }), req("r2", { status: "review", createdAt: 2 }), req("r3", { createdAt: 3 })];
    expect(queueMembers(root(), items).map((i) => i.id)).toEqual(["r2", "r3"]);
    expect(isDetachedRequest(items[1])).toBe(true);
    expect(isDetachedRequest(items[2])).toBe(false);
    expect(nextQueueRequest(root(), items)?.id).toBe("r3");
  });
  it("다른 큐의 요청은 섞지 않는다", () => {
    expect(nextQueueRequest(root(), [req("r1", { queueRoot: "other" })])).toBeUndefined();
  });
});

describe("queueStep: 대기", () => {
  it("켜진 큐가 비면 끝내지 않고 idle로 기다리다가, 들어오면 보낸다", () => {
    expect(step({ root: root(), items: [root()] })).toEqual({ kind: "idle" });
    expect(step({ root: root(), items: [root(), req("r1")] })).toEqual({ kind: "send", taskId: "r1" });
  });
  it("꺼진 큐나 큐가 아닌 업무는 보내지 않는다", () => {
    const off = root({ queue: { enabled: false } });
    expect(step({ root: off, items: [off, req("r1")] })).toEqual({ kind: "idle" });
    expect(step({ root: work("q"), items: [req("r1")] })).toEqual({ kind: "idle" });
  });
  it("앞 요청이 끝나기 전에는 다음 요청을 보내지 않는다", () => {
    const q = root({ queue: { enabled: true, current: run() } });
    const items = [q, req("r1", { status: "in_progress", createdAt: 1 }), req("r2", { createdAt: 2 })];
    expect(step({ root: q, items, observed: { phase: "working", at: 200 } })).toEqual({ kind: "wait" });
  });
  it("꺼져도 처리 중인 요청은 끝까지 판정한다", () => {
    const q = root({ queue: { enabled: false, current: run() } });
    expect(step({ root: q, items: [q, req("r1", { status: "review" })], observed: { phase: "review", at: 200 } })).toEqual({ kind: "judge", taskId: "r1" });
  });
});

describe("queueStep: 판정 시점", () => {
  const q = root({ queue: { enabled: true, current: run({ sentAt: 500 }) } });
  it("턴이 끝나면 판정하고, 마지막 프롬프트 전의 늦은 신호면 기다린다", () => {
    const items = [q, req("r1", { status: "review", sessionIds: ["s"] })];
    expect(step({ root: q, items, observed: { phase: "review", at: 600 } })).toEqual({ kind: "judge", taskId: "r1" });
    expect(step({ root: q, items, observed: { phase: "review", at: 400 } })).toEqual({ kind: "wait" });
  });
  it("세션이 끝나면 그 전에 남긴 보고로 판정한다(ended)", () => {
    expect(step({ root: q, items: [q, req("r1", { status: "in_progress" })], observed: { phase: "ended", at: 600 } }))
      .toEqual({ kind: "judge", taskId: "r1", ended: true });
  });
  it("사람이 완료로 바꿨거나 요청이 사라졌으면 현재 요청만 비운다. 할 일로 되돌리면 비우고 다시 집는다", () => {
    expect(step({ root: q, items: [q, req("r1", { status: "done" })] })).toEqual({ kind: "clear", taskId: "r1" });
    expect(step({ root: q, items: [q] })).toEqual({ kind: "clear", taskId: "r1" });
    expect(step({ root: q, items: [q, req("r1")] })).toEqual({ kind: "clear", taskId: "r1" });
  });
});

describe("queueStep: 권한 대기 시간 초과", () => {
  const q = root({ queue: { enabled: true, current: run({ sentAt: 0 }) } });
  const items = [q, req("r1", { status: "in_progress" })];
  it("권한 대기가 한도를 넘기면 세션을 끊고 실패다", () => {
    expect(step({ root: q, items, observed: { phase: "waiting", at: 1_000 }, now: 1_000 + 10 * MIN })).toEqual({ kind: "fail", taskId: "r1", reason: "permission-timeout", kill: true });
  });
  it("한도 전이거나 일하는 중이면 기다린다", () => {
    expect(step({ root: q, items, observed: { phase: "waiting", at: 1_000 }, now: 1_000 + 10 * MIN - 1 })).toEqual({ kind: "wait" });
    expect(step({ root: q, items, observed: { phase: "working", at: 1_000 }, now: 1_000 + 60 * MIN })).toEqual({ kind: "wait" });
  });
  it("후속 지시를 넣은 뒤로는 그때부터 다시 잰다", () => {
    const nudged = root({ queue: { enabled: true, current: run({ sentAt: 5 * MIN, nudged: true }) } });
    expect(step({ root: nudged, items: [nudged, req("r1", { status: "in_progress" })], observed: { phase: "waiting", at: 0 }, now: 14 * MIN })).toEqual({ kind: "wait" });
  });
});

describe("queueStep: 앱 재시작", () => {
  it("켜진 큐는 하던 요청을 한 번 다시 실행한다", () => {
    const q = root({ queue: { enabled: true, current: run() } });
    expect(step({ root: q, items: [q, req("r1", { status: "in_progress" })], adopted: false })).toEqual({ kind: "rerun", taskId: "r1" });
  });
  it("다시 실행한 시도가 또 끊겼으면 실패다", () => {
    const q = root({ queue: { enabled: true, current: run({ rerun: true }) } });
    expect(step({ root: q, items: [q, req("r1", { status: "in_progress" })], adopted: false })).toEqual({ kind: "fail", taskId: "r1", reason: "app-restarted" });
  });
  it("꺼진 큐의 끊긴 요청은 할 일로 되돌린다", () => {
    const q = root({ queue: { enabled: false, current: run() } });
    expect(step({ root: q, items: [q, req("r1", { status: "review" })], adopted: false })).toEqual({ kind: "release", taskId: "r1" });
  });
  it("재시작 전에 끝난 요청이면 현재 요청만 비운다", () => {
    const q = root({ queue: { enabled: true, current: run() } });
    expect(step({ root: q, items: [q, req("r1", { status: "done" })], adopted: false })).toEqual({ kind: "clear", taskId: "r1" });
  });
});

describe("보고 판정", () => {
  it("status: done이면 완료, failed·blocked면 실패와 이유", () => {
    expect(parseQueueReport("status: done\nchanged: x")).toEqual({ result: "done" });
    expect(parseQueueReport("Status: Done.")).toEqual({ result: "done" });
    expect(parseQueueReport("status: failed\nreason: no access to repo")).toEqual({ result: "failed", reason: "no access to repo" });
    expect(parseQueueReport("status: blocked\nneeds_human: x")).toEqual({ result: "failed", reason: "status: blocked\nneeds_human: x" });
  });
  it("status 줄이 없거나 서식 그대로면 보고가 없는 것과 같다", () => {
    expect(parseQueueReport(null)).toBeNull();
    expect(parseQueueReport("changed: x")).toBeNull();
    expect(parseQueueReport("status: done | failed")).toBeNull();
  });
  it("보고가 없으면 후속 지시를 한 번만 보내고, 그다음은 실패다", () => {
    expect(queueVerdict(null, {})).toEqual({ kind: "nudge" });
    expect(queueVerdict(null, { nudged: true })).toEqual({ kind: "fail", reason: "no-report" });
    expect(queueVerdict("status: done", { nudged: true })).toEqual({ kind: "done" });
    expect(queueVerdict("status: failed\nreason: r", {})).toEqual({ kind: "fail", reason: "reported-failed", detail: "r", report: "status: failed\nreason: r" });
  });
  it("세션이 끝났으면 후속 지시 없이 보고로만 판정한다", () => {
    expect(queueVerdict(null, {}, true)).toEqual({ kind: "fail", reason: "session-ended" });
    expect(queueVerdict("status: done", {}, true)).toEqual({ kind: "done" });
  });
});

describe("실패 보고", () => {
  it("요청의 의뢰한 쪽·시도 횟수를 담고 현재 요청을 비운다", () => {
    const task = req("r1", { title: "Update docs", attempt: 2 });
    const failure = queueFailure(task, "no-report", 9);
    expect(failure).toEqual({ at: 9, taskId: "r1", title: "Update docs", reason: "no-report", requester: { kind: "agent", agentId: "a", label: "Ada@pc" }, attempt: 2 });
    const queue = withFailure({ enabled: true, current: run() }, failure);
    expect(queue).toEqual({ enabled: true, failures: [failure] });
    expect(queueFailureOf({ queue }, "r1")).toBe(failure);
    expect(queueFailure(work("h"), "send-failed", 1, "work-send-create-failed")).toMatchObject({ requester: { kind: "human" }, attempt: 1, detail: "work-send-create-failed" });
  });
  it("최근 것만 남긴다", () => {
    let queue = { enabled: true };
    for (let n = 0; n < MAX_QUEUE_FAILURES + 3; n++) queue = withFailure(queue, queueFailure(req(`r${n}`), "no-report", n));
    expect(withoutCurrent(queue).failures?.map((f) => f.taskId)[0]).toBe("r3");
  });
});

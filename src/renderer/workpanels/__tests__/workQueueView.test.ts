import { describe, expect, it } from "vitest";
import type { WorkItem, WorkQueueFailure } from "@shared/types";
import { canRemoveQueue, latestFailure, queueCreateBlocked, queueRequestResult, queueSummary, withRejectionsSeen } from "../workQueueView";

const work = (id: string, extra: Partial<WorkItem> = {}): WorkItem =>
  ({ id, title: id, body: "", status: "todo", order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, ...extra });
const root = (extra: Partial<WorkItem> = {}) => work("q", { assigneeAgentId: "w", queue: { enabled: true }, ...extra });
const req = (id: string, extra: Partial<WorkItem> = {}) => work(id, { queueRoot: "q", requester: { kind: "human" }, attempt: 1, ...extra });
const failure = (taskId: string, at: number, extra: Partial<WorkQueueFailure> = {}): WorkQueueFailure =>
  ({ at, taskId, title: taskId, reason: "no-report", requester: { kind: "human" }, attempt: 1, ...extra });

describe("큐 루트 표시 상태", () => {
  it("꺼짐·대기·보낼 차례·처리 중과 요청 수를 센다", () => {
    expect(queueSummary(root({ queue: { enabled: false } }), []).state).toBe("off");
    expect(queueSummary(root(), [root()]).state).toBe("idle");
    const items = [root(), req("r1", { createdAt: 1 }), req("r2", { status: "review", createdAt: 2 }), req("r3", { status: "done", createdAt: 3 })];
    const s = queueSummary(items[0], items);
    expect(s).toMatchObject({ state: "waiting", pending: 1, failed: 1, detached: 1 });
    expect(s.members.map((i) => i.id)).toEqual(["r1", "r2"]);
    const running = root({ queue: { enabled: false, current: { taskId: "r1", agentId: "w", startedAt: 1, sentAt: 1 } } });
    expect(queueSummary(running, [running, ...items.slice(1)])).toMatchObject({ state: "running", current: { id: "r1" } });
  });
  it("확인하지 않은 거절을 세고, 확인하면 모두 seen", () => {
    const queue = { enabled: true, rejections: [{ at: 1, title: "a", attempt: 4, requester: { kind: "human" as const } }, { at: 2, title: "b", attempt: 4, requester: { kind: "human" as const }, seen: true }] };
    expect(queueSummary(root({ queue }), []).unseenRejections).toBe(1);
    const seen = withRejectionsSeen(queue);
    expect(seen.rejections!.every((r) => r.seen)).toBe(true);
    expect(withRejectionsSeen(seen)).toBe(seen);
  });
});

describe("요청 하나의 결과", () => {
  it("대기 순서·처리 중·실패 이유·완료 분리·큐 없음", () => {
    const q = root({ queue: { enabled: true, current: { taskId: "r0", agentId: "w", startedAt: 1, sentAt: 1 }, failures: [failure("r2", 1), failure("r2", 5, { reason: "reported-failed" })] } });
    const items = [q, req("r0", { status: "in_progress" }), req("r1", { createdAt: 2 }), req("r4", { createdAt: 3 }), req("r2", { status: "review" }), req("r3", { status: "done" })];
    expect(queueRequestResult(items[1], items)).toEqual({ kind: "running" });
    expect(queueRequestResult(items[3], items)).toEqual({ kind: "queued", position: 2 });
    expect(queueRequestResult(items[4], items)).toMatchObject({ kind: "failed", failure: { at: 5, reason: "reported-failed" } });
    expect(queueRequestResult(items[5], items)).toEqual({ kind: "done" });
    expect(queueRequestResult(req("x", { queueRoot: "gone" }), items)).toEqual({ kind: "stray" });
    expect(latestFailure(q.queue!, "nope")).toBeUndefined();
  });
});

describe("큐 만들기·해제", () => {
  it("플랜·예약·받은 업무·요청·완료는 큐로 만들지 않는다", () => {
    const plain = work("t");
    expect(queueCreateBlocked(plain, [plain])).toBeUndefined();
    expect(queueCreateBlocked(work("t", { status: "done" }), [])).toBe("done");
    expect(queueCreateBlocked(req("t"), [])).toBe("request");
    expect(queueCreateBlocked(work("t", { schedule: { rule: { kind: "daily", time: "09:00" }, enabled: false } }), [])).toBe("schedule");
    expect(queueCreateBlocked(work("t", { dependsOn: ["x"] }), [])).toBe("plan");
    expect(queueCreateBlocked(plain, [plain, work("u", { dependsOn: ["t"] })])).toBe("plan");
    expect(queueCreateBlocked(work("t", { received: { hostName: "h", cwd: "/", receivedAt: 1 } }), [])).toBe("received");
  });
  it("꺼져 있고 붙은 요청이 없을 때만 해제한다", () => {
    const off = root({ queue: { enabled: false } });
    expect(canRemoveQueue(off, [off])).toBe(true);
    expect(canRemoveQueue(root(), [root()])).toBe(false);
    expect(canRemoveQueue(off, [off, req("r1")])).toBe(false);
    expect(canRemoveQueue(off, [off, req("r1", { status: "done" })])).toBe(true);
  });
});

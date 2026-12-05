// 작업 큐 통합 점검: 수신함(`office-task add --queue`가 쓰는 요청)으로 들어온 요청을 실행기가 처리하는 흐름을
// 한 번에 돌린다. 단위 동작은 workQueue·workQueueRun·queueRunner·queueDelivery 테스트가 따로 본다.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentProfile, InboxQueue, WorkItem, WorkSendTarget } from "@shared/types";
const { api, restart, create, reserve, flushProfile, terminate } = vi.hoisted(() => ({
  api: {
    loadWorkItems: vi.fn(), saveWorkItems: vi.fn(), inspectWorkSendTarget: vi.fn(), sendWorkItem: vi.fn(),
    sendWorkFollowUp: vi.fn(), autoRunReport: vi.fn(),
  },
  restart: vi.fn(), create: vi.fn(), reserve: vi.fn(), flushProfile: vi.fn(), terminate: vi.fn(),
}));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));
vi.mock("../../ipc/sessionBridge", () => ({ reserveSessionReplacement: reserve, runGuardedCreateSession: create }));
vi.mock("../../agent/restartAgentSession", () => ({ restartAgentSession: restart }));
vi.mock("../../agent/terminateSession", () => ({ terminateAgentSession: terminate }));
vi.mock("../../store/persist", () => ({ flushPersistence: flushProfile }));
vi.mock("../sessionSummaryStore", async (original) => ({ ...await original<object>(), linkWorkSession: vi.fn() }));
import { useAppStore } from "../../store/appStore";
import { useWorkItemStore, type InboxImport } from "../workItemStore";
import { settleWorkSends, useWorkSendStore } from "../workSendStore";
import { observeWorkSession, useWorkMonitorStore } from "../workMonitor";
import { forgetQueueRunsForTest, installQueueRunner, isQueueStepping, onQueueFailure, type QueueFailureEvent } from "../queueRunner";
import { enabledQueue } from "../workQueue";

const initialApp = useAppStore.getState(); const initialWork = useWorkItemStore.getState();
const writer: AgentProfile = { id: "w", name: "Wren", role: "docs", seed: "s", createdAt: 1, deskIndex: 0, cwd: "/docs" };
const noSession: WorkSendTarget = { sessionId: undefined, humanInputRevision: 0, restartRequired: false, hasUncommitted: false };
const root = (extra: Partial<WorkItem> = {}): WorkItem => ({
  id: "q", title: "Docs site", body: "Keep the docs site current.", assigneeAgentId: "w", queue: { enabled: true },
  status: "todo", order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, ...extra,
});
/** `office-task add --queue q [--retry-of <id>]`가 수신함에 남기는 요청. */
const request = (id: string, from: string, queue: Partial<InboxQueue> = {}): InboxImport =>
  ({ id, title: id, body: `${id} body`, queue: { root: "q", attempt: 1, requester: from, requesterSession: `s-${from}`, requesterLabel: `${from}@pc`, ...queue } });
const get = (id: string) => useWorkItemStore.getState().items.find((i) => i.id === id);
const importInbox = (...entries: InboxImport[]) => useWorkItemStore.getState().importInbox(entries);

let sessionNo = 0;
let reports: Record<string, string> = {};
let failures: QueueFailureEvent[] = [];
let off: () => void = () => {};
let offFail: () => void = () => {};

async function boot(items: WorkItem[]) {
  useWorkItemStore.setState({ ...initialWork }, true);
  api.loadWorkItems.mockResolvedValue(structuredClone(items));
  await useWorkItemStore.getState().load();
  off = installQueueRunner();
}
async function settled() { await vi.waitFor(() => expect(isQueueStepping("q")).toBe(false)); }
/** 보낸 요청(보낸 순서). 이 테스트의 요청 제목은 id와 같다. */
const sentOrder = () => api.sendWorkItem.mock.calls.map((call) => (call[0] as { title: string }).title);
function lastSessionOf(id: string): string { const ids = get(id)!.sessionIds; return ids[ids.length - 1]; }
async function sentTo(id: string): Promise<string> {
  await vi.waitFor(() => expect(get(id)?.status).toBe("in_progress"));
  const item = get(id)!;
  return item.sessionIds[item.sessionIds.length - 1];
}
/** 작업자가 보고를 남기고 턴을 끝냈다. */
function finish(id: string, session: string, report: string | null) {
  if (report === null) delete reports[id]; else reports[id] = report;
  observeWorkSession(session, "w", "review", Date.now() + 1, true);
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionNo = 0; reports = {}; failures = [];
  api.saveWorkItems.mockResolvedValue(undefined);
  api.inspectWorkSendTarget.mockResolvedValue(noSession);
  create.mockImplementation(async () => {
    const id = `s${++sessionNo}`;
    api.inspectWorkSendTarget.mockResolvedValueOnce({ ...noSession, sessionId: id });
    return { sessionId: id, state: "running" };
  });
  api.sendWorkItem.mockImplementation(async (req: { sessionId: string }) => ({ sessionId: req.sessionId, submittedAt: Date.now() }));
  api.autoRunReport.mockImplementation(async (taskId: string) => reports[taskId] ?? null);
  api.sendWorkFollowUp.mockImplementation(async () => ({ sessionId: "x", submittedAt: Date.now() }));
  reserve.mockReturnValue(vi.fn()); flushProfile.mockResolvedValue(undefined); terminate.mockResolvedValue(undefined);
  useAppStore.setState(initialApp, true);
  useAppStore.setState({ agents: { w: writer }, agentOrder: ["w"], appSettings: { ...initialApp.appSettings, observerEnabled: true } });
  useWorkSendStore.setState({ busy: {}, confirmation: null }); useWorkMonitorStore.setState({ sessions: {} });
  offFail = onQueueFailure((event) => failures.push(event));
  forgetQueueRunsForTest();
});
afterEach(async () => { off(); offFail(); await settled(); await settleWorkSends(); await useWorkItemStore.getState().flush(); });

describe("작업 큐 통합", () => {
  it("빈 큐는 기다리다가, 여러 캐릭터가 동시에·처리 중에 넣은 요청을 들어온 순서대로 하나씩 새 세션에서 처리한다", async () => {
    await boot([root()]);
    await settled();
    expect(api.sendWorkItem).not.toHaveBeenCalled();
    expect(get("q")?.queue).toEqual({ enabled: true, agentId: "w" });

    // 두 캐릭터가 같은 주기에 넣었다.
    expect(importInbox(request("t-a", "ada"), request("t-b", "bo"))).toEqual([{ kind: "added", dropped: [] }, { kind: "added", dropped: [] }]);
    const sa = await sentTo("t-a");
    expect(get("t-b")?.status).toBe("todo");
    // 처리 중에 하나 더 들어온다. 앞 요청이 끝나기 전에는 보내지 않는다.
    importInbox(request("t-c", "cy"));
    await settled();
    expect(sentOrder()).toEqual(["t-a"]);

    finish("t-a", sa, "status: done");
    const sb = await sentTo("t-b");
    finish("t-b", sb, "status: done");
    const sc = await sentTo("t-c");
    finish("t-c", sc, "status: done");
    await vi.waitFor(() => expect(get("t-c")?.status).toBe("done"));
    await settled();

    expect(sentOrder()).toEqual(["t-a", "t-b", "t-c"]);
    expect(new Set([sa, sb, sc]).size).toBe(3);
    // 완료한 요청은 큐에서 떨어져 나가 완료 작업이 되고, 큐는 켜진 채 다음 요청을 기다린다.
    expect(["t-a", "t-b", "t-c"].map((id) => get(id)?.status)).toEqual(["done", "done", "done"]);
    expect(get("t-a")).toMatchObject({ queueRoot: "q", requester: { kind: "agent", agentId: "ada", label: "ada@pc" } });
    expect(get("q")).toMatchObject({ status: "todo", queue: { enabled: true } });
    expect(get("q")?.queue?.current).toBeUndefined();
    expect(failures).toEqual([]);
  });

  it("실패마다 의뢰한 쪽에 알리고 다음으로 가며, --retry-of로 이어 센 4번째 시도는 받지 않고 큐는 계속 돈다", async () => {
    await boot([root()]);
    importInbox(request("t-1", "ada"), request("t-other", "bo"));
    // 1번째 시도: 작업자가 failed를 보고했다. 큐는 멈추지 않고 다음 요청으로 간다.
    finish("t-1", await sentTo("t-1"), "status: failed\nreason: page missing");
    const so = await sentTo("t-other");
    expect(failures.map((f) => [f.taskId, f.reason, f.attempt, f.detail])).toEqual([["t-1", "reported-failed", 1, "page missing"]]);
    expect(get("t-1")?.status).toBe("review");
    finish("t-other", so, "status: done");
    await vi.waitFor(() => expect(get("t-other")?.status).toBe("done"));

    // 2·3번째 시도: 의뢰한 쪽이 고쳐 다시 넣는다(CLI가 센 값과 관계없이 보드의 앞 시도를 잇는다).
    importInbox(request("t-2", "ada", { retryOf: "t-1" }));
    expect(get("t-2")?.attempt).toBe(2);
    finish("t-2", await sentTo("t-2"), null);
    // 보고 없이 끝나면 한 번 재촉하고, 그래도 없으면 실패다.
    await vi.waitFor(() => expect(get("q")?.queue?.current?.nudged).toBe(true));
    finish("t-2", lastSessionOf("t-2"), null);
    await vi.waitFor(() => expect(failures).toHaveLength(2));
    expect(failures[1]).toMatchObject({ taskId: "t-2", reason: "no-report", attempt: 2 });

    importInbox(request("t-3", "ada", { retryOf: "t-2", attempt: 1 }));
    expect(get("t-3")?.attempt).toBe(3);
    const s3 = await sentTo("t-3");
    // 세션이 죽었다(보고 없음).
    observeWorkSession(s3, "w", "ended", Date.now() + 1, true);
    await vi.waitFor(() => expect(failures).toHaveLength(3));
    expect(failures[2]).toMatchObject({ taskId: "t-3", reason: "session-ended", attempt: 3 });

    // 4번째는 받지 않고 루트에 거절로 남긴다(사람 알림은 queueDelivery가 한다). 큐는 켜진 채다.
    expect(importInbox(request("t-4", "ada", { retryOf: "t-3" }))).toEqual([{ kind: "rejected", reason: "retry-limit" }]);
    expect(get("t-4")).toBeUndefined();
    expect(get("q")?.queue).toMatchObject({ enabled: true, rejections: [{ title: "t-4", attempt: 4, retryOf: "t-3", requester: { kind: "agent", agentId: "ada" } }] });
    importInbox(request("t-next", "bo"));
    finish("t-next", await sentTo("t-next"), "status: done");
    await vi.waitFor(() => expect(get("t-next")?.status).toBe("done"));
    expect(sentOrder()).toEqual(["t-1", "t-other", "t-2", "t-3", "t-next"]);
    expect(get("q")?.queue?.failures?.map((f) => f.taskId)).toEqual(["t-1", "t-2", "t-3"]);
  });

  it("처리 중에 루트 본문이 밖에서 바뀌면 큐가 꺼지고, 처리 중인 요청은 끝까지 판정하되 다음은 사람이 다시 켤 때까지 보내지 않는다", async () => {
    await boot([root()]);
    importInbox(request("t-a", "ada"), request("t-b", "bo"));
    const sa = await sentTo("t-a");
    useWorkItemStore.getState().applyInbox([{ kind: "edit", id: "q", patch: { body: "Changed by an agent" } }]);
    expect(get("q")?.queue?.enabled).toBe(false);
    // CLI·수신함으로는 다시 켤 수 없다(Rust가 queue-app-only로 거절한다). 외부 파일 편집으로 켜도 무시된다.
    finish("t-a", sa, "status: done");
    await vi.waitFor(() => expect(get("t-a")?.status).toBe("done"));
    await settled();
    expect(sentOrder()).toEqual(["t-a"]);
    expect(get("t-b")?.status).toBe("todo");

    // 사람이 앱에서 다시 켠다.
    useWorkItemStore.getState().setQueue("q", enabledQueue(get("q")!.queue));
    finish("t-b", await sentTo("t-b"), "status: done");
    await vi.waitFor(() => expect(get("t-b")?.status).toBe("done"));
    expect(sentOrder()).toEqual(["t-a", "t-b"]);
  });

  it("밖에서 업무 담당을 바꿔도 켤 때 정한 담당이 처리한다", async () => {
    await boot([root()]);
    useWorkItemStore.getState().applyInbox([{ kind: "edit", id: "q", patch: { assigneeAgentId: "other" } }]);
    importInbox(request("t-a", "ada"));
    await settled();
    expect(get("q")?.queue).toMatchObject({ enabled: true, agentId: "w" });
    expect(await sentTo("t-a")).toBeTruthy();
    expect(api.sendWorkItem.mock.calls[0][0].agentId).toBe("w");
  });

  it("에이전트는 수신함으로 큐를 만들고(꺼진 채로) 사용량 대기를 정하고 끄고 해제하지만, 켜는 것은 사람만 한다", async () => {
    const plain = (id: string, extra: Partial<WorkItem> = {}): WorkItem => ({ id, title: id, body: `${id} body`, status: "todo", order: 1, sessionIds: [], createdAt: 1, updatedAt: 1, ...extra });
    await boot([plain("w1"), plain("w2", { dependsOn: ["w1"] }), plain("done", { status: "done" })]);
    // add --make-queue: 꺼진 큐 루트로 생긴다. 요청을 넣어도 사람이 켜기 전에는 보내지 않는다.
    expect(importInbox({ id: "q", title: "Docs site", body: "Keep it current", assigneeAgentId: "w", makeQueue: { usageGuard: false, usageLimits: { weekly: 70 } } })).toEqual([{ kind: "added", dropped: [] }]);
    expect(get("q")?.queue).toEqual({ enabled: false, usageGuard: false, usageLimits: { weekly: 70 } });
    importInbox(request("t-a", "ada"));
    await settled();
    expect(api.sendWorkItem).not.toHaveBeenCalled();
    // edit --make-queue: 앱과 같은 규칙으로 막는다(플랜·완료). 막히면 수정 전체를 버린다.
    const apply = (id: string, queue: { root?: boolean; off?: boolean; usageGuard?: boolean; usageLimits?: { session?: number; weekly?: number }; timeLimit?: { minutes?: number | null; handoffMinutes?: number | null } }, patch = {}) =>
      useWorkItemStore.getState().applyInbox([{ kind: "edit", id, patch, queue }])[0];
    expect(apply("w1", { root: true }, { title: "renamed" })).toMatchObject({ queueBlocked: "plan" });
    expect(get("w1")).toMatchObject({ title: "w1" });
    expect(get("w1")?.queue).toBeUndefined();
    expect(apply("done", { root: true }).queueBlocked).toBe("done");
    expect(apply("w2", { usageGuard: true }).queueBlocked).toBe("not-queue");
    expect(apply("q", { root: true }).queueBlocked).toBe("already-queue");
    expect(apply("w2", { usageLimits: { session: 80 } }).queueBlocked).toBe("not-queue");
    // 사용량 대기 켜기(기본이라 필드를 지운다). 한계선은 준 키만 바꾸고 95는 기본으로 되돌린다.
    expect(apply("q", { usageGuard: true, usageLimits: { session: 80, weekly: 95 } }).queueBlocked).toBeUndefined();
    expect(get("q")?.queue).toEqual({ enabled: false, usageLimits: { session: 80 } });
    expect(apply("q", { usageLimits: { session: 95 } }).queueBlocked).toBeUndefined();
    expect(get("q")?.queue).toEqual({ enabled: false });
    // 처리 시간 제한: 정하고, 인계 시점만 바꾸고, 없앤다.
    expect(apply("w2", { timeLimit: { minutes: 30 } }).queueBlocked).toBe("not-queue");
    expect(apply("q", { timeLimit: { minutes: 30 } }).queueBlocked).toBeUndefined();
    expect(apply("q", { timeLimit: { handoffMinutes: 5 } }).queueBlocked).toBeUndefined();
    expect(get("q")?.queue).toEqual({ enabled: false, timeLimit: { minutes: 30, handoffMinutes: 5 } });
    expect(apply("q", { timeLimit: { minutes: null } }).queueBlocked).toBeUndefined();
    expect(get("q")?.queue).toEqual({ enabled: false });
    // 사람이 켜면 돈다. 에이전트가 끄면 멈춘다.
    useWorkItemStore.getState().setQueue("q", enabledQueue(get("q")!.queue));
    finish("t-a", await sentTo("t-a"), "status: done");
    await vi.waitFor(() => expect(get("t-a")?.status).toBe("done"));
    expect(apply("q", { off: true }).queueBlocked).toBeUndefined();
    expect(get("q")?.queue?.enabled).toBe(false);
    // 붙은 요청이 남아 있으면 해제하지 못하고, 비면 일반 업무로 되돌린다.
    importInbox(request("t-b", "ada"));
    expect(apply("q", { root: false }).queueBlocked).toBe("queue-busy");
    useWorkItemStore.getState().applyInbox([{ kind: "delete", ids: ["t-b"] }]);
    expect(apply("q", { root: false }).queueBlocked).toBeUndefined();
    expect(get("q")?.queue).toBeUndefined();
    // 일반 업무를 큐로(꺼진 채로).
    useWorkItemStore.getState().applyInbox([{ kind: "edit", id: "w2", patch: { removeDependsOn: ["w1"] } }]);
    expect(apply("w2", { root: true, usageGuard: false }).queueBlocked).toBeUndefined();
    expect(get("w2")?.queue).toEqual({ enabled: false, usageGuard: false });
  });

  it("앱을 다시 켜면 켜진 큐가 하던 요청을 먼저 한 번 다시 실행하고, 이어서 기다리던 요청을 순서대로 처리한다", async () => {
    const started = Date.now() - 60_000;
    await boot([
      root({ queue: { enabled: true, current: { taskId: "t-a", agentId: "w", startedAt: started, sentAt: started } } }),
      { id: "t-a", title: "t-a", body: "", status: "in_progress", order: 0, sessionIds: ["old"], createdAt: 5, updatedAt: 5, queueRoot: "q", assigneeAgentId: "w", attempt: 1, requester: { kind: "human" } },
      { id: "t-b", title: "t-b", body: "", status: "todo", order: 1, sessionIds: [], createdAt: 6, updatedAt: 6, queueRoot: "q", attempt: 1, requester: { kind: "human" } },
    ]);
    const sa = await vi.waitFor(() => { expect(api.sendWorkItem).toHaveBeenCalledTimes(1); return lastSessionOf("t-a"); });
    expect(sa).not.toBe("old");
    expect(get("q")?.queue?.current).toMatchObject({ taskId: "t-a", rerun: true });
    finish("t-a", sa, "status: done");
    finish("t-b", await sentTo("t-b"), "status: done");
    await vi.waitFor(() => expect(get("t-b")?.status).toBe("done"));
    expect(sentOrder()).toEqual(["t-a", "t-b"]);
    expect(failures).toEqual([]);
  });
});

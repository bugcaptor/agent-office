import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentProfile, UsageSnapshot, WorkItem, WorkSendTarget } from "@shared/types";
const { api, restart, create, reserve, flushProfile, terminate } = vi.hoisted(() => ({
  api: {
    loadWorkItems: vi.fn(), saveWorkItems: vi.fn(), inspectWorkSendTarget: vi.fn(), sendWorkItem: vi.fn(),
    sendWorkFollowUp: vi.fn(), autoRunReport: vi.fn(), loadUsageSnapshot: vi.fn(),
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
import { useWorkItemStore } from "../workItemStore";
import { settleWorkSends, useWorkSendStore } from "../workSendStore";
import { observeWorkSession, useWorkMonitorStore } from "../workMonitor";
import { forgetQueueRunsForTest, installQueueRunner, isQueueStepping, stepQueue } from "../queueRunner";
import { disabledQueue, withUsageGuard, withUsageLimits } from "../workQueue";
import { queueSummary } from "../workQueueView";
import { emptyModel, windowKey, WAKE_GRACE_MS, type ForecastModel } from "../../usage/usageForecast";
import { resetUsageForecast, usageForecastModel } from "../../usage/usageForecastStore";

const HOUR = 60 * 60 * 1000;
const initialApp = useAppStore.getState(); const initialWork = useWorkItemStore.getState();
const writer: AgentProfile = { id: "w", name: "Wren", role: "docs", seed: "s", createdAt: 1, deskIndex: 0, cwd: "/docs" };
const noSession: WorkSendTarget = { sessionId: undefined, humanInputRevision: 0, restartRequired: false, hasUncommitted: false };
const work = (id: string, extra: Partial<WorkItem> = {}): WorkItem =>
  ({ id, title: id, body: `${id} body`, status: "todo", order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, ...extra });
const queueRoot = (extra: Partial<WorkItem> = {}) => work("q", { title: "Docs site", body: "Keep the docs site current.", assigneeAgentId: "w", queue: { enabled: true }, ...extra });
const request = (id: string, createdAt: number) => work(id, { queueRoot: "q", requester: { kind: "trigger", label: "Docs site" }, attempt: 1, createdAt });
const get = (id: string) => useWorkItemStore.getState().items.find((i) => i.id === id)!;
let sessionNo = 0;
let off: () => void = () => {};

/** Claude 5시간 창 하나뿐인 조회값. */
function usage(percent: number, resetsAtMs: number, fetchedAtMs = Date.now()): UsageSnapshot {
  const never = { outcome: "never_attempted", detail: null, lastAttemptMs: null, lastSuccessMs: null } as const;
  return {
    claude: { provider: "claude", fetchedAtMs, planLabel: null, windows: [{ kind: "session", label: null, usedPercent: percent, resetsAtMs, windowMinutes: 300, isActive: null }] },
    codex: null, opencode: null, openrouter: null,
    claudeLive: { ...never, tokenSource: null, via: null }, codexLive: never, opencodeLive: never, openrouterLive: never, antigravity: null, antigravityLive: never,
  };
}
/** 5시간 창에 주간 창(학습값 없음)을 더한 조회값. */
function withWeekly(snapshot: UsageSnapshot, percent: number, resetsAtMs: number): UsageSnapshot {
  const claude = snapshot.claude!;
  return { ...snapshot, claude: { ...claude, windows: [...claude.windows, { kind: "weekly", label: null, usedPercent: percent, resetsAtMs, windowMinutes: 7 * 24 * 60, isActive: null }] } };
}
/** 1달러 = 2%p, 최근 태스크 10달러(판단자 비용 5달러는 큐에 넣지 않는다). 다음 요청은 +20%p로 본다. */
function learned(): ForecastModel {
  const model = emptyModel();
  model.windows[windowKey("claude", { kind: "session", label: null })] = { sumPercent: 200, sumCost: 100, at: Date.now() };
  model.tasks = [1, 2, 3].map(() => ({ provider: "claude" as const, cost: 10, judgeCost: 5, durationMs: HOUR, at: Date.now() }));
  return model;
}

async function boot(items: WorkItem[]) {
  useWorkItemStore.setState({ ...initialWork }, true);
  api.loadWorkItems.mockResolvedValue(structuredClone(items));
  await useWorkItemStore.getState().load();
  off = installQueueRunner();
}
async function settled() { await vi.waitFor(() => expect(isQueueStepping("q")).toBe(false)); }
async function sentTo(id: string): Promise<string> {
  await vi.waitFor(() => expect(get(id).status).toBe("in_progress"));
  return get(id).sessionIds[get(id).sessionIds.length - 1];
}
async function waiting() {
  await vi.waitFor(() => expect(get("q").queue?.usageWait).toBeDefined());
  await settled();
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionNo = 0;
  api.saveWorkItems.mockResolvedValue(undefined);
  api.inspectWorkSendTarget.mockResolvedValue(noSession);
  create.mockImplementation(async () => {
    const id = `s${++sessionNo}`;
    api.inspectWorkSendTarget.mockResolvedValueOnce({ ...noSession, sessionId: id });
    return { sessionId: id, state: "running" };
  });
  api.sendWorkItem.mockImplementation(async (req: { sessionId: string }) => ({ sessionId: req.sessionId, submittedAt: Date.now() }));
  api.autoRunReport.mockResolvedValue(null);
  api.loadUsageSnapshot.mockResolvedValue(null);
  reserve.mockReturnValue(vi.fn()); flushProfile.mockResolvedValue(undefined); terminate.mockResolvedValue(undefined);
  useAppStore.setState(initialApp, true);
  useAppStore.setState({ agents: { w: writer }, agentOrder: ["w"], appSettings: { ...initialApp.appSettings, observerEnabled: true } });
  useWorkSendStore.setState({ busy: {}, confirmation: null }); useWorkMonitorStore.setState({ sessions: {} });
  resetUsageForecast(Date.now() - HOUR, learned());
  forgetQueueRunsForTest();
});
afterEach(async () => { off(); await settled(); await settleWorkSends(); await useWorkItemStore.getState().flush(); });

describe("작업 큐의 사용량 대기", () => {
  it("다음 요청이 한도를 넘길 것 같으면 보내지 않고 기다렸다가, 다시 볼 시각이 지나 사용량이 풀리면 스스로 보낸다", async () => {
    const reset = Date.now() + HOUR;
    useAppStore.setState({ usage: usage(80, reset) });
    await boot([queueRoot(), request("r1", 10)]);
    await waiting();
    expect(api.sendWorkItem).not.toHaveBeenCalled();
    expect(get("r1").status).toBe("todo");
    // 판단자가 없으니 판단자 비용은 더하지 않는다(10달러 × 2%p = 20%p).
    expect(get("q").queue?.usageWait).toMatchObject({ provider: "claude", kind: "session", limit: 95, until: reset + WAKE_GRACE_MS, resetsAtMs: reset, worker: "claude" });
    expect(get("q").queue!.usageWait!.addPercent).toBeCloseTo(20);
    expect(queueSummary(get("q"), useWorkItemStore.getState().items).state).toBe("usage");

    // 다시 볼 시각 전에는 같은 대기를 다시 쓰지 않는다.
    const before = get("q").queue;
    await stepQueue("q");
    expect(get("q").queue).toBe(before);
    expect(api.loadUsageSnapshot).not.toHaveBeenCalled();

    // 시각이 지나면 사용량을 새로 받아 다시 판정한다.
    api.loadUsageSnapshot.mockResolvedValue(usage(1, reset + 5 * HOUR, Date.now() + 1));
    await stepQueue("q", reset + WAKE_GRACE_MS + 1);
    await sentTo("r1");
    expect(api.loadUsageSnapshot).toHaveBeenCalled();
    expect(get("q").queue?.usageWait).toBeUndefined();
    expect(get("q").queue?.current?.taskId).toBe("r1");
  });

  it("다시 볼 시각 전이라도 새 조회값으로 보니 모자라지 않으면 일찍 보낸다", async () => {
    useAppStore.setState({ usage: usage(80, Date.now() + HOUR) });
    await boot([queueRoot(), request("r1", 10)]);
    await waiting();
    useAppStore.setState({ usage: usage(2, Date.now() + 5 * HOUR, Date.now() + 1) });
    await sentTo("r1");
    expect(get("q").queue?.usageWait).toBeUndefined();
  });

  it("학습값이 없으면 이미 한도에 닿았을 때만 기다린다", async () => {
    resetUsageForecast(Date.now() - HOUR, emptyModel());
    useAppStore.setState({ usage: usage(80, Date.now() + HOUR) });
    await boot([queueRoot(), request("r1", 10)]);
    await sentTo("r1");
    off(); await settled();

    resetUsageForecast(Date.now() - HOUR, emptyModel());
    useAppStore.setState({ usage: usage(96, Date.now() + HOUR) });
    await boot([queueRoot(), request("r2", 10)]);
    await waiting();
    expect(get("q").queue?.usageWait).toMatchObject({ addPercent: null });
  });

  it("사용량 대기를 끈 큐는 한도에 닿아도 보낸다", async () => {
    useAppStore.setState({ usage: usage(99, Date.now() + HOUR) });
    await boot([queueRoot({ queue: { enabled: true, usageGuard: false } }), request("r1", 10)]);
    await sentTo("r1");
    expect(get("q").queue?.usageWait).toBeUndefined();
  });

  it("기다리는 중에 사용량 대기를 끄면 대기를 풀고 바로 보낸다", async () => {
    useAppStore.setState({ usage: usage(99, Date.now() + HOUR) });
    await boot([queueRoot(), request("r1", 10)]);
    await waiting();
    useWorkItemStore.getState().setQueue("q", withUsageGuard(get("q").queue!, false));
    await sentTo("r1");
    expect(get("q").queue).toMatchObject({ usageGuard: false });
    expect(get("q").queue?.usageWait).toBeUndefined();
    // 다시 켜면 필드를 지운다(기본이 켜짐).
    expect(withUsageGuard(get("q").queue!, true).usageGuard).toBeUndefined();
  });

  it("5시간 한계선을 낮추면 그 선에서 기다리고, 한계선을 올리면 대기를 풀고 보낸다", async () => {
    // 60% + 다음 요청 20%p = 80%: 기본(95)이면 보내지만 한계선 70이면 기다린다.
    useAppStore.setState({ usage: usage(60, Date.now() + HOUR) });
    await boot([queueRoot({ queue: { enabled: true, usageLimits: { session: 70 } } }), request("r1", 10)]);
    await waiting();
    expect(get("q").queue?.usageWait).toMatchObject({ kind: "session", limit: 70 });
    expect(api.sendWorkItem).not.toHaveBeenCalled();
    useWorkItemStore.getState().setQueue("q", withUsageLimits(get("q").queue!, { session: 90 }));
    await sentTo("r1");
    expect(get("q").queue?.usageLimits).toEqual({ session: 90 });
    expect(get("q").queue?.usageWait).toBeUndefined();
  });

  it("주간 한계선은 주간 창에 적용하고 5시간 창에는 적용하지 않는다", async () => {
    const week = Date.now() + 3 * 24 * HOUR;
    useAppStore.setState({ usage: withWeekly(usage(10, Date.now() + HOUR), 75, week) });
    await boot([queueRoot({ queue: { enabled: true, usageLimits: { weekly: 70 } } }), request("r1", 10)]);
    await waiting();
    // 주간 창은 학습값이 없어 이미 한계선에 닿았는지만 본다.
    expect(get("q").queue?.usageWait).toMatchObject({ kind: "weekly", limit: 70, addPercent: null, resetsAtMs: week });
    off(); await settled();

    // 같은 사용량이라도 주간 한계선이 기본(95)이면 보낸다.
    useAppStore.setState({ usage: withWeekly(usage(10, Date.now() + HOUR), 75, week) });
    await boot([queueRoot({ queue: { enabled: true, usageLimits: { session: 50 } } }), request("r2", 10)]);
    await sentTo("r2");
  });

  it("한계선은 50–100 정수로 자르고, 95·비움은 기본이라 필드를 지운다", () => {
    const q = { enabled: true };
    expect(withUsageLimits(q, { session: 30, weekly: 120 }).usageLimits).toEqual({ session: 50, weekly: 100 });
    expect(withUsageLimits(q, { weekly: 69.6 }).usageLimits).toEqual({ weekly: 70 });
    expect(withUsageLimits({ ...q, usageLimits: { session: 80, weekly: 70 } }, { session: 95 }).usageLimits).toEqual({ weekly: 70 });
    expect(withUsageLimits({ ...q, usageLimits: { weekly: 70 } }, { weekly: null })).toEqual(q);
    const same = { ...q, usageLimits: { session: 80 } };
    expect(withUsageLimits(same, { session: 80 })).toBe(same);
  });

  it("큐를 끄거나 기다릴 요청이 없어지면 대기를 지운다", async () => {
    useAppStore.setState({ usage: usage(99, Date.now() + HOUR) });
    await boot([queueRoot(), request("r1", 10)]);
    await waiting();
    expect(disabledQueue(get("q").queue!).usageWait).toBeUndefined();
    useWorkItemStore.getState().edit("r1", { status: "review" });
    await vi.waitFor(() => expect(get("q").queue?.usageWait).toBeUndefined());
    expect(api.sendWorkItem).not.toHaveBeenCalled();
  });

  it("완료한 요청의 비용을 판단자 없는 태스크 표본으로 남긴다", async () => {
    await boot([queueRoot(), request("r1", 10)]);
    const session = await sentTo("r1");
    expect(get("q").queue?.current?.costMark).toMatchObject({ cost: 0 });
    api.autoRunReport.mockResolvedValue("status: done");
    observeWorkSession(session, "w", "review", Date.now() + 1, true);
    await vi.waitFor(() => expect(get("r1").status).toBe("done"));
    const tasks = usageForecastModel().tasks;
    expect(tasks).toHaveLength(4);
    expect(tasks[3]).toMatchObject({ provider: "claude", cost: 0, judgeCost: 0 });
  });
});

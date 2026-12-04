import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentProfile, AutoRun, WorkItem, WorkSendTarget } from "@shared/types";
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
import { useWorkItemStore } from "../workItemStore";
import { autoRunRunner, settleWorkSends, useWorkSendStore } from "../workSendStore";
import { observeWorkSession, useWorkMonitorStore } from "../workMonitor";
import { forgetQueueRunsForTest, installQueueRunner, isQueueStepping, onQueueFailure, queueBlockedReason, stepQueue, type QueueFailureEvent } from "../queueRunner";

const initialApp = useAppStore.getState(); const initialWork = useWorkItemStore.getState();
const writer: AgentProfile = { id: "w", name: "Wren", role: "docs", seed: "s", createdAt: 1, deskIndex: 0, cwd: "/docs" };
const noSession: WorkSendTarget = { sessionId: undefined, humanInputRevision: 0, restartRequired: false, hasUncommitted: false };
const work = (id: string, extra: Partial<WorkItem> = {}): WorkItem =>
  ({ id, title: id, body: `${id} body`, status: "todo", order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, ...extra });
const queueRoot = (extra: Partial<WorkItem> = {}) => work("q", { title: "Docs site", body: "Keep the docs site current.", assigneeAgentId: "w", queue: { enabled: true }, ...extra });
const request = (id: string, createdAt: number, extra: Partial<WorkItem> = {}) =>
  work(id, { queueRoot: "q", requester: { kind: "agent", agentId: "a", sessionId: "sa", label: "Ada@pc" }, attempt: 1, createdAt, ...extra });
const get = (id: string) => useWorkItemStore.getState().items.find((i) => i.id === id)!;
let sessionNo = 0;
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
/** 요청이 새 세션으로 보내졌다(그 세션 id). */
async function sentTo(id: string): Promise<string> {
  await vi.waitFor(() => expect(get(id).status).toBe("in_progress"));
  return get(id).sessionIds[get(id).sessionIds.length - 1];
}
/** 훅이 턴 종료를 알린 것과 같다(모니터가 검토 대기로 옮긴다). */
function turnEnded(session: string, at = Date.now() + 1) { observeWorkSession(session, "w", "review", at, true); }

beforeEach(() => {
  vi.clearAllMocks();
  sessionNo = 0; failures = [];
  api.saveWorkItems.mockResolvedValue(undefined);
  // 요청마다 세션이 없어 새로 만든다(보낸 세션은 다시 쓰지 않는다). 만든 직후 확인 한 번만 그 세션을 돌려준다.
  api.inspectWorkSendTarget.mockResolvedValue(noSession);
  create.mockImplementation(async () => {
    const id = `s${++sessionNo}`;
    api.inspectWorkSendTarget.mockResolvedValueOnce({ ...noSession, sessionId: id });
    return { sessionId: id, state: "running" };
  });
  api.sendWorkItem.mockImplementation(async (req: { sessionId: string }) => ({ sessionId: req.sessionId, submittedAt: Date.now() }));
  api.autoRunReport.mockResolvedValue(null);
  api.sendWorkFollowUp.mockImplementation(async () => ({ sessionId: "x", submittedAt: Date.now() }));
  reserve.mockReturnValue(vi.fn()); flushProfile.mockResolvedValue(undefined); terminate.mockResolvedValue(undefined);
  useAppStore.setState(initialApp, true);
  useAppStore.setState({ agents: { w: writer }, agentOrder: ["w"], appSettings: { ...initialApp.appSettings, observerEnabled: true } });
  useWorkSendStore.setState({ busy: {}, confirmation: null }); useWorkMonitorStore.setState({ sessions: {} });
  offFail = onQueueFailure((event) => failures.push(event));
  forgetQueueRunsForTest();
});
afterEach(async () => { off(); offFail(); await settled(); await settleWorkSends(); await useWorkItemStore.getState().flush(); });

describe("작업 큐 실행기", () => {
  it("들어온 순서대로 하나씩 새 세션으로 보내고, done 보고면 완료로 떼어 내고 다음으로 간다", async () => {
    await boot([queueRoot(), request("r2", 20), request("r1", 10)]);
    const s1 = await sentTo("r1");
    expect(get("r2").status).toBe("todo");
    expect(get("q").queue?.current).toMatchObject({ taskId: "r1", agentId: "w" });
    expect(get("r1").assigneeAgentId).toBe("w");
    const body = api.sendWorkItem.mock.calls[0][0].body as string;
    expect(body).toContain("r1 body");
    expect(body).toContain("Keep the docs site current.");
    expect(body).toContain("office-task report r1");
    expect(body).toContain("Ada@pc");
    // 지켜보는 사람이 없으니 승인 묻기 없이 띄운다.
    expect(api.sendWorkItem.mock.calls[0][0].unattended).toBe(true);
    expect(autoRunRunner("w")?.id).toBe("q");

    api.autoRunReport.mockResolvedValue("status: done\nchanged: page");
    turnEnded(s1);
    const s2 = await sentTo("r2");
    expect(s2).not.toBe(s1);
    expect(get("r1").status).toBe("done");
    expect(get("r1").queueRoot).toBe("q");
    expect(api.autoRunReport).toHaveBeenCalledWith("r1", expect.any(Number));

    turnEnded(s2);
    await vi.waitFor(() => expect(get("r2").status).toBe("done"));
    await settled();
    // 큐가 비어도 끝내지 않는다. 켜진 채 다음 요청을 기다린다. 완료한 요청마다 작업자 보고를 완료 보고로 남긴다.
    const { completions, ...rest } = get("q").queue!;
    expect(rest).toEqual({ enabled: true });
    expect(completions?.map((c) => [c.taskId, c.report, c.delivered])).toEqual([["r1", "status: done\nchanged: page", undefined], ["r2", "status: done\nchanged: page", undefined]]);
    expect(get("q").status).toBe("todo");
    useWorkItemStore.setState((s) => ({ items: [...s.items, request("r3", 30)] }));
    await sentTo("r3");
    expect(failures).toEqual([]);
  });

  it("보고 없이 턴이 끝나면 보고를 남기라고 한 번 보내고, 그래도 없으면 실패를 알리고 다음으로 간다", async () => {
    await boot([queueRoot(), request("r1", 10), request("r2", 20)]);
    const s1 = await sentTo("r1");
    turnEnded(s1);
    await vi.waitFor(() => expect(api.sendWorkFollowUp).toHaveBeenCalledTimes(1));
    expect(api.sendWorkFollowUp.mock.calls[0][0]).toMatchObject({ agentId: "w", sessionId: s1 });
    expect(api.sendWorkFollowUp.mock.calls[0][0].text).toContain("office-task report r1");
    await vi.waitFor(() => expect(get("q").queue?.current?.nudged).toBe(true));
    expect(get("r1").status).toBe("in_progress");

    turnEnded(s1, Date.now() + 10);
    await vi.waitFor(() => expect(get("r2").status).toBe("in_progress"));
    expect(api.sendWorkFollowUp).toHaveBeenCalledTimes(1);
    expect(get("r1").status).toBe("review");
    expect(failures).toEqual([expect.objectContaining({ rootId: "q", taskId: "r1", reason: "no-report", attempt: 1, requester: { kind: "agent", agentId: "a", sessionId: "sa", label: "Ada@pc" } })]);
    expect(get("q").queue?.failures).toEqual([expect.objectContaining({ taskId: "r1", reason: "no-report" })]);
  });

  it("failed 보고는 이유와 함께 실패로 알린다", async () => {
    await boot([queueRoot(), request("r1", 10)]);
    const s1 = await sentTo("r1");
    api.autoRunReport.mockResolvedValue("status: failed\nreason: the page named in the request does not exist");
    turnEnded(s1);
    await vi.waitFor(() => expect(failures).toHaveLength(1));
    expect(failures[0]).toMatchObject({ taskId: "r1", reason: "reported-failed", detail: "the page named in the request does not exist", report: "status: failed\nreason: the page named in the request does not exist" });
    expect(api.sendWorkFollowUp).not.toHaveBeenCalled();
    expect(get("q").queue?.current).toBeUndefined();
  });

  it("세션이 죽으면 실패다", async () => {
    await boot([queueRoot(), request("r1", 10)]);
    const s1 = await sentTo("r1");
    observeWorkSession(s1, "w", "ended", Date.now() + 1, false);
    await vi.waitFor(() => expect(failures).toHaveLength(1));
    expect(failures[0]).toMatchObject({ taskId: "r1", reason: "session-ended" });
    expect(get("r1").status).toBe("review");
  });

  it("권한 대기가 한도를 넘기면 세션을 끊고 실패다", async () => {
    await boot([queueRoot({ permissionWaitMinutes: 1 }), request("r1", 10)]);
    const s1 = await sentTo("r1");
    observeWorkSession(s1, "w", "waiting", Date.now(), false);
    await settled();
    await stepQueue("q", Date.now() + 59_000);
    expect(failures).toEqual([]);
    await stepQueue("q", Date.now() + 61_000);
    await vi.waitFor(() => expect(failures).toHaveLength(1));
    expect(terminate).toHaveBeenCalledWith("w");
    expect(failures[0]).toMatchObject({ taskId: "r1", reason: "permission-timeout" });
  });

  it("처리 시간 제한: 마감 몇 분 전에 인계 지시를 한 번 넣고, 마감이 지나면 세션을 끊고 인계 보고를 실어 실패로 처리한다", async () => {
    await boot([queueRoot({ queue: { enabled: true, timeLimit: { minutes: 30 } } }), request("r1", 10), request("r2", 20)]);
    const s1 = await sentTo("r1");
    const body = api.sendWorkItem.mock.calls[0][0].body as string;
    expect(body).toMatch(/30분|30 minutes/);
    const started = get("q").queue!.current!.startedAt;
    await settled();
    // 마감 10분 전(기본) 전에는 아무것도 넣지 않는다.
    await stepQueue("q", started + 19 * 60_000);
    expect(api.sendWorkFollowUp).not.toHaveBeenCalled();
    await stepQueue("q", started + 20 * 60_000);
    expect(api.sendWorkFollowUp).toHaveBeenCalledTimes(1);
    expect(api.sendWorkFollowUp.mock.calls[0][0]).toMatchObject({ agentId: "w", sessionId: s1 });
    expect(api.sendWorkFollowUp.mock.calls[0][0].text).toContain("office-task report r1");
    expect(api.sendWorkFollowUp.mock.calls[0][0].text).toMatch(/handoff:/);
    expect(get("q").queue?.current?.handoffAt).toEqual(expect.any(Number));
    // 한 번만 넣는다.
    await stepQueue("q", started + 25 * 60_000);
    expect(api.sendWorkFollowUp).toHaveBeenCalledTimes(1);
    expect(terminate).not.toHaveBeenCalled();

    api.autoRunReport.mockResolvedValue("status: failed\nreason: handed off at the time limit\nhandoff: step 2 of 3 left");
    await stepQueue("q", started + 30 * 60_000);
    await vi.waitFor(() => expect(failures).toHaveLength(1));
    expect(terminate).toHaveBeenCalledWith("w");
    expect(failures[0]).toMatchObject({ taskId: "r1", reason: "time-limit", detail: "handed off at the time limit", report: expect.stringContaining("step 2 of 3 left") });
    expect(get("r1").status).toBe("review");
    await sentTo("r2");
  });

  it("처리 시간 마감 때 done 보고가 있으면 세션을 끊고 완료로 처리한다", async () => {
    await boot([queueRoot({ queue: { enabled: true, timeLimit: { minutes: 10, handoffMinutes: 3 } } }), request("r1", 10)]);
    await sentTo("r1");
    const started = get("q").queue!.current!.startedAt;
    await settled();
    // 제한 10분이면 인계 지시는 절반(5분 전)을 넘지 않는다: 3분 전 → 7분에 넣는다.
    await stepQueue("q", started + 6 * 60_000);
    expect(api.sendWorkFollowUp).not.toHaveBeenCalled();
    await stepQueue("q", started + 7 * 60_000);
    expect(api.sendWorkFollowUp).toHaveBeenCalledTimes(1);
    api.autoRunReport.mockResolvedValue("status: done\nchanged: page");
    await stepQueue("q", started + 10 * 60_000 + 1);
    await vi.waitFor(() => expect(get("r1").status).toBe("done"));
    expect(terminate).toHaveBeenCalledWith("w");
    expect(failures).toEqual([]);
  });

  it("다시 넣은 요청(--retry-of)에는 앞 시도의 보고(인계 메모)를 맥락으로 붙인다", async () => {
    const previous = { at: 1, taskId: "r1", title: "r1", reason: "time-limit" as const, detail: "handed off", report: "status: failed\nhandoff: step 2 of 3 left", requester: { kind: "human" as const }, attempt: 1 };
    await boot([queueRoot({ queue: { enabled: true, failures: [previous] } }), request("r1", 10, { status: "review" }), request("r1b", 20, { retryOf: "r1", attempt: 2 })]);
    await sentTo("r1b");
    const body = api.sendWorkItem.mock.calls[0][0].body as string;
    expect(body).toContain("step 2 of 3 left");
  });

  it("보내지 못하면 실패로 알리고 큐는 멈추지 않는다", async () => {
    create.mockResolvedValueOnce(null);
    await boot([queueRoot(), request("r1", 10), request("r2", 20)]);
    await vi.waitFor(() => expect(failures).toHaveLength(1));
    expect(failures[0]).toMatchObject({ taskId: "r1", reason: "send-failed", detail: "work-send-create-failed" });
    await sentTo("r2");
  });

  it("담당이 퇴근했으면 요청을 소모하지 않고 기다린다", async () => {
    useAppStore.setState({ agents: { w: { ...writer, clockedOut: true } } });
    await boot([queueRoot(), request("r1", 10)]);
    await settled();
    expect(queueBlockedReason(get("q"))).toBe("work-send-clocked-out");
    expect(get("r1").status).toBe("todo");
    expect(api.sendWorkItem).not.toHaveBeenCalled();
    useAppStore.setState({ agents: { w: writer } });
    await sentTo("r1");
  });

  it("담당이 끝나지 않은 플랜(일시정지 포함)의 진행자면 그 세션을 덮지 않게 플랜이 끝날 때까지 기다린다", async () => {
    const paused: AutoRun = { state: "paused", pauseReason: "app-restarted", judgeSessionId: "j", judgeStarted: true, followUps: 0, costUsd: 0, log: [], startedAt: 1 };
    await boot([queueRoot(), request("r1", 10), work("plan", { assigneeAgentId: "w", plan: true, autoRun: { ...paused } })]);
    await settled();
    expect(queueBlockedReason(get("q"))).toBe("queue-runner-busy");
    expect(api.sendWorkItem).not.toHaveBeenCalled();
    useWorkItemStore.getState().setAutoRun("plan", { ...paused, state: "finished", pauseReason: undefined });
    await sentTo("r1");
  });

  it("앱을 다시 켜면 켜진 큐가 하던 요청을 한 번 다시 실행한다", async () => {
    const run = { taskId: "r1", agentId: "w", startedAt: 5, sentAt: 5 };
    await boot([queueRoot({ queue: { enabled: true, current: run } }), request("r1", 10, { status: "in_progress", sessionIds: ["old"] }), request("r2", 20)]);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled();
    expect(api.sendWorkItem.mock.calls[0][0].body).toContain("office-task report r1");
    expect(get("q").queue?.current).toMatchObject({ taskId: "r1", rerun: true });
    expect(get("r1").sessionIds[get("r1").sessionIds.length - 1]).not.toBe("old");
    expect(get("r2").status).toBe("todo");
  });

  it("다시 실행한 요청이 또 재시작으로 끊기면 실패로 알리고 다음으로 간다", async () => {
    const run = { taskId: "r1", agentId: "w", startedAt: 5, sentAt: 5, rerun: true };
    await boot([queueRoot({ queue: { enabled: true, current: run } }), request("r1", 10, { status: "in_progress" }), request("r2", 20)]);
    await vi.waitFor(() => expect(failures).toHaveLength(1));
    expect(failures[0]).toMatchObject({ taskId: "r1", reason: "app-restarted" });
    await sentTo("r2");
  });

  it("재시작 전에 done 보고를 남겼으면 다시 실행하지 않고 완료한다", async () => {
    api.autoRunReport.mockResolvedValue("status: done");
    const run = { taskId: "r1", agentId: "w", startedAt: 5, sentAt: 5 };
    await boot([queueRoot({ queue: { enabled: true, current: run } }), request("r1", 10, { status: "review" })]);
    await vi.waitFor(() => expect(get("r1").status).toBe("done"));
    expect(api.autoRunReport).toHaveBeenCalledWith("r1", 5);
    expect(api.sendWorkItem).not.toHaveBeenCalled();
    expect(get("q").queue?.completions).toMatchObject([{ taskId: "r1", report: "status: done" }]);
    expect(get("q").queue?.current).toBeUndefined();
  });

  it("꺼진 큐는 보내지 않고, 재시작으로 끊긴 요청은 할 일로 되돌린다", async () => {
    const run = { taskId: "r1", agentId: "w", startedAt: 5, sentAt: 5 };
    await boot([queueRoot({ queue: { enabled: false, current: run } }), request("r1", 10, { status: "in_progress" })]);
    await vi.waitFor(() => expect(get("r1").status).toBe("todo"));
    await settled();
    expect(get("q").queue).toEqual({ enabled: false });
    expect(api.sendWorkItem).not.toHaveBeenCalled();
  });
});

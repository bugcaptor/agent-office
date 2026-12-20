import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentProfile, AutoRunJudgeResult, WorkItem, WorkSendTarget } from "@shared/types";
const { api, restart, create, reserve, flushProfile } = vi.hoisted(() => ({
  api: {
    loadWorkItems: vi.fn(), saveWorkItems: vi.fn(), inspectWorkSendTarget: vi.fn(), sendWorkItem: vi.fn(),
    sendWorkFollowUp: vi.fn(), workLastReply: vi.fn(), autoRunReport: vi.fn(), autoRunJudge: vi.fn(),
  },
  restart: vi.fn(), create: vi.fn(), reserve: vi.fn(), flushProfile: vi.fn(),
}));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));
vi.mock("../../ipc/sessionBridge", () => ({ reserveSessionReplacement: reserve, runGuardedCreateSession: create }));
vi.mock("../../agent/restartAgentSession", () => ({ restartAgentSession: restart }));
vi.mock("../../store/persist", () => ({ flushPersistence: flushProfile }));
vi.mock("../sessionSummaryStore", async (original) => ({ ...await original<object>(), linkWorkSession: vi.fn() }));
import { useAppStore } from "../../store/appStore";
import { useWorkItemStore } from "../workItemStore";
import { startWork, settleWorkSends, useWorkSendStore } from "../workSendStore";
import { observeWorkSession, useWorkMonitorStore } from "../workMonitor";
import { busyRunRoot, checkJobWaits, checkPermissionWaits, jobWaitMinutes, escalateAutoRun, installAutoRun, isAutoRunStepping, judgePrompt, pauseAutoRun, planItems, resumeAutoRun, runSteps, startAutoRun, startBlockedReason } from "../autoRun";

const initialApp = useAppStore.getState(); const initialWork = useWorkItemStore.getState();
const profile: AgentProfile = { id: "a", name: "Ada", role: "dev", seed: "s", createdAt: 1, deskIndex: 0 };
const other: AgentProfile = { ...profile, id: "b", name: "Bea", deskIndex: 1 };
const shell: WorkSendTarget = { sessionId: "s", humanInputRevision: 0, restartRequired: false, hasUncommitted: false };
const judged = (decision: AutoRunJudgeResult["decision"], message = "", note = ""): AutoRunJudgeResult => ({ decision, message, note, costUsd: 0.01 });
const waitFor = (minutes: number, message = "Check the CI run"): AutoRunJudgeResult => ({ ...judged("wait", message), waitMinutes: minutes });
let off: () => void = () => {};

function task(title: string, patch: Partial<WorkItem> = {}): string {
  const id = useWorkItemStore.getState().add({ title, body: `${title} body`, status: "todo" })!;
  useWorkItemStore.getState().edit(id, patch);
  return id;
}
function get(id: string): WorkItem { return useWorkItemStore.getState().items.find((i) => i.id === id)!; }
/** 루트 R ← B ← A. 진행자는 a. 기본은 플랜 루트(메모 전용)다. */
function plan(planRoot = true) {
  const a = task("Schema"); const b = task("API", { dependsOn: [a] });
  const root = task("Ship feature", { assigneeAgentId: "a", dependsOn: [b], plan: planRoot });
  useWorkItemStore.getState().edit(root, { body: "Use Postgres." });
  return { a, b, root };
}
async function settled(root: string) { await vi.waitFor(() => expect(isAutoRunStepping(root)).toBe(false)); }
/** 모니터가 Stop을 받아 검토 대기로 옮긴 것과 같다. */
function turnEnded(id: string) { useWorkItemStore.getState().edit(id, { status: "review" }); }

beforeEach(() => {
  vi.clearAllMocks();
  api.loadWorkItems.mockResolvedValue([]); api.saveWorkItems.mockResolvedValue(undefined);
  api.inspectWorkSendTarget.mockResolvedValue(shell); api.sendWorkItem.mockResolvedValue({ sessionId: "s", submittedAt: 100 });
  api.workLastReply.mockResolvedValue("Done. Tests pass.");
  api.autoRunReport.mockResolvedValue(null);
  api.sendWorkFollowUp.mockResolvedValue({ sessionId: "s", submittedAt: Date.now() });
  restart.mockResolvedValue({ sessionId: "s", state: "running" }); reserve.mockReturnValue(vi.fn()); flushProfile.mockResolvedValue(undefined);
  useAppStore.setState(initialApp, true);
  // 캐릭터에는 작업 폴더가 없다: 진행자 세션의 시작 폴더는 세션 상태가 들고 있다.
  useAppStore.setState({ agents: { a: profile, b: other }, agentOrder: ["a", "b"], sessions: { a: { agentId: "a", status: "idle", cols: 80, rows: 24, lastActivityAt: 0, cwd: "/work" } }, appSettings: { ...initialApp.appSettings, observerEnabled: true } });
  useWorkItemStore.setState({ ...initialWork, loaded: true }, true);
  useWorkSendStore.setState({ busy: {}, confirmation: null }); useWorkMonitorStore.setState({ sessions: {} });
  off = installAutoRun();
});
afterEach(async () => { vi.useRealTimers(); off(); await settleWorkSends(); await useWorkItemStore.getState().flush(); });
/** 사람 입력 재시도 타이머만 가짜로 돌린다. */
const fakeRetryTimer = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

describe("자동 진행 계획", () => {
  it("루트가 간접으로 기다리는 업무까지 선행 작업 순서로 모은다", () => {
    const { a, b, root } = plan();
    const c = task("Docs"); useWorkItemStore.getState().edit(root, { dependsOn: [b, c] });
    task("Unrelated");
    const ids = planItems(get(root), useWorkItemStore.getState().items).map((i) => i.id);
    expect(ids).toHaveLength(3);
    expect(ids.indexOf(a)).toBeLessThan(ids.indexOf(b));
    expect(ids).toContain(c);
  });
  it("단계 담당을 못 쓰거나 관찰 꺼짐·남은 작업 없음이면 시작을 막는다", () => {
    const { a, b, root } = plan();
    const items = () => useWorkItemStore.getState().items;
    const agents = useAppStore.getState().agents;
    expect(startBlockedReason(get(root), items(), agents, true)).toBeUndefined();
    expect(startBlockedReason(get(root), items(), agents, false)).toBe("auto-run-observer-off");
    const other = task("Other plan", { assigneeAgentId: "a", dependsOn: [a] });
    useWorkItemStore.getState().setAutoRun(other, { state: "paused", judgeSessionId: "x", judgeStarted: false, followUps: 0, costUsd: 0, log: [], startedAt: 1 });
    expect(startBlockedReason(get(root), items(), agents, true)).toBe("auto-run-runner-busy");
    expect(busyRunRoot(get(root), items())?.id).toBe(other);
    useWorkItemStore.getState().setAutoRun(other, undefined);
    // 플랜은 진행자 한 명이 모든 단계를 맡는다. 단계 담당은 보지 않고, 고른 진행자를 못 쓰면 막는다.
    useWorkItemStore.getState().edit(a, { assigneeAgentId: "b" });
    expect(startBlockedReason(get(root), items(), { a: profile }, true)).toBeUndefined();
    expect(startBlockedReason(get(root), items(), { a: profile }, true, "b")).toBe("auto-run-no-assignee");
    useWorkItemStore.getState().edit(a, { status: "done" }); useWorkItemStore.getState().edit(b, { status: "done" });
    expect(startBlockedReason(get(root), items(), agents, true)).toBe("auto-run-no-plan");
    // 플랜 루트가 아니면 루트 자신이 남은 단계다. 진행 중·검토 대기면 보낼 수 없다.
    useWorkItemStore.getState().edit(root, { plan: false });
    expect(startBlockedReason(get(root), items(), agents, true)).toBeUndefined();
    useWorkItemStore.getState().edit(root, { status: "review" });
    expect(startBlockedReason(get(root), items(), agents, true)).toBe("auto-run-root-busy");
  });
  it("플랜 루트는 단계만, 아닌 루트는 단계 뒤에 루트 자신까지 진행 순서에 넣는다", () => {
    const { a, b, root } = plan();
    const items = () => useWorkItemStore.getState().items;
    expect(runSteps(get(root), items()).map((i) => i.id)).toEqual([a, b]);
    useWorkItemStore.getState().edit(root, { plan: false });
    expect(get(root).plan).toBeUndefined();
    expect(runSteps(get(root), items()).map((i) => i.id)).toEqual([a, b, root]);
    // 기다리는 업무가 없으면 플랜이 아니다.
    expect(runSteps(get(a), items())).toEqual([]);
  });
  it("판단자 첫 호출에만 규칙과 플랜을 넣고, 메모가 바뀌면 새 메모를 덧붙인다", () => {
    const { a, root } = plan();
    const base = { root: get(root), plan: planItems(get(root), useWorkItemStore.getState().items), task: get(a), followUps: 0, reply: "ok", report: null };
    const first = judgePrompt({ ...base, first: true, memoChanged: true });
    expect(first).toContain("Use Postgres."); expect(first).toContain("1. Schema"); expect(first).toContain("Schema body");
    const later = judgePrompt({ ...base, followUps: 1, first: false, memoChanged: false });
    expect(later).not.toContain("Use Postgres."); expect(later).not.toContain("Schema body"); expect(later).toContain("ok");
    expect(judgePrompt({ ...base, first: false, memoChanged: true })).toContain("Use Postgres.");
    expect(later).toContain("Worker's report: (none written this turn)");
    expect(judgePrompt({ ...base, report: "status: done\nverified: npm test", first: false, memoChanged: false })).toContain("Worker's report:\n<<<\nstatus: done\nverified: npm test\n>>>");
  });
});

describe("자동 진행 루프", () => {
  it("플랜 한도를 상속하고 태스크의 0회 설정과 재개 전 한도 수정을 따른다", async () => {
    const { root, a } = plan();
    const { edit } = useWorkItemStore.getState();
    edit(root, { maxFollowUps: 5 });
    edit(a, { maxFollowUps: 0 });
    api.autoRunJudge.mockResolvedValue(judged("followup", "Run tests"));
    startAutoRun(root);
    await settled(root);
    turnEnded(a);
    await settled(root);
    expect(get(root).autoRun).toMatchObject({ state: "paused", pauseReason: "followup-limit", followUps: 0 });
    expect(api.sendWorkFollowUp).not.toHaveBeenCalled();
    expect(api.autoRunJudge.mock.calls[0][0].prompt).toContain("0/0");
    edit(a, { maxFollowUps: undefined });
    resumeAutoRun(root);
    await settled(root);
    expect(api.autoRunJudge.mock.calls[1][0].prompt).toContain("0/5");
    expect(api.sendWorkFollowUp).toHaveBeenCalledTimes(1);
    expect(get(root).autoRun?.followUps).toBe(1);
  });
  it("태스크를 차례로 보내고 판단에 따라 완료·후속 지시·정지·마침을 적용한다", async () => {
    const { a, b, root } = plan();
    api.autoRunJudge
      .mockResolvedValueOnce(judged("next", "", "Tables live in db/schema.sql"))
      .mockResolvedValueOnce(judged("followup", "Add the missing test"))
      .mockResolvedValueOnce(judged("stop", "Needs a product decision"))
      .mockResolvedValueOnce(judged("next"));
    expect(startAutoRun(root)).toBeUndefined();
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled(root);
    // 첫 태스크는 진행자에게 배정되고 플랜 메모가 붙어 나간다.
    expect(get(a)).toMatchObject({ status: "in_progress", assigneeAgentId: "a" });
    expect(api.sendWorkItem.mock.calls[0][0].body).toContain("Use Postgres.");

    turnEnded(a);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(2));
    await settled(root);
    expect(api.autoRunJudge.mock.calls[0][0]).toMatchObject({ resume: false });
    expect(api.workLastReply).toHaveBeenCalledWith("a", "claude", "/work");
    // 보고는 이번 턴을 보낸 뒤에 쓰인 것만 읽고, 작업자 프롬프트는 그 태스크 id로 보고를 요청한다.
    expect(api.autoRunReport).toHaveBeenCalledWith(a, expect.any(Number));
    expect(api.sendWorkItem.mock.calls[0][0].body).toContain(`office-task report ${a}`);
    expect(get(a).status).toBe("done");
    // 다음 태스크는 앞 태스크의 인계 메모를 받는다.
    expect(api.sendWorkItem.mock.calls[1][0].body).toContain("Tables live in db/schema.sql");
    expect(get(root).autoRun).toMatchObject({ currentId: b, judgeStarted: true });

    turnEnded(b);
    await vi.waitFor(() => expect(api.sendWorkFollowUp).toHaveBeenCalledTimes(1));
    await settled(root);
    expect(api.sendWorkFollowUp).toHaveBeenCalledWith({ agentId: "a", sessionId: "s", text: "Add the missing test" });
    expect(api.autoRunJudge.mock.calls[1][0]).toMatchObject({ resume: true, sessionId: get(root).autoRun!.judgeSessionId });
    expect(get(b).status).toBe("in_progress");
    expect(get(root).autoRun!.followUps).toBe(1);

    turnEnded(b);
    await vi.waitFor(() => expect(get(root).autoRun?.state).toBe("paused"));
    expect(get(root).autoRun).toMatchObject({ pauseReason: "judge-stop", pauseDetail: "Needs a product decision" });

    resumeAutoRun(root);
    await vi.waitFor(() => expect(get(root).autoRun?.state).toBe("finished"));
    expect(get(b).status).toBe("done");
    expect(get(root).status).toBe("review");
    expect(get(root).autoRun!.costUsd).toBeCloseTo(0.04);
    expect(get(root).autoRun!.log.map((e) => e.kind)).toEqual(["start", "send", "next", "send", "followup", "pause", "resume", "next", "finish"]);
    // 플랜 루트 자체는 보내지 않는다.
    expect(api.sendWorkItem).toHaveBeenCalledTimes(2);
  });

  it("플랜 루트가 아니면 단계를 마친 뒤 루트도 마지막 단계로 보내고, 받아들이면 검토 대기로 두고 마친다", async () => {
    const { a, b, root } = plan(false);
    api.autoRunJudge.mockResolvedValue(judged("next", "", "ok"));
    startAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled(root);
    turnEnded(a);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(2));
    await settled(root);
    turnEnded(b);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(3));
    await settled(root);
    expect(get(root)).toMatchObject({ status: "in_progress" });
    expect(get(root).autoRun).toMatchObject({ state: "running", currentId: root });
    const body = api.sendWorkItem.mock.calls[2][0].body as string;
    expect(body).toContain("3/3");
    expect(body).toContain(`office-task report ${root}`);
    // 루트 본문은 곧 태스크 본문이라 플랜 메모로 다시 붙이지 않는다.
    expect(body.split("Use Postgres.").length).toBe(2);
    turnEnded(root);
    await vi.waitFor(() => expect(get(root).autoRun?.state).toBe("finished"));
    expect(get(root).status).toBe("review");
    expect(get(root).autoRun!.log.map((e) => e.kind)).toEqual(["start", "send", "next", "send", "next", "send", "next", "finish"]);
    expect(api.autoRunJudge.mock.calls[2][0].prompt).toContain("Task 3/3");
  });

  it("CLI가 돌고 있으면 확인 없이 재시작하고, 옛 세션에 쓰다 만 입력이 있어도 멈추지 않는다", async () => {
    const { a, root } = plan();
    api.inspectWorkSendTarget.mockResolvedValueOnce({ ...shell, restartRequired: true, hasUncommitted: true })
      .mockResolvedValueOnce({ ...shell, restartRequired: true, hasUncommitted: true }).mockResolvedValue(shell);
    startAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    expect(restart).toHaveBeenCalledTimes(1); expect(useWorkSendStore.getState().confirmation).toBeNull();
    expect(get(root).autoRun?.state).toBe("running");
    expect(get(a).status).toBe("in_progress");
  });

  it("사람 입력과 겹쳐 보내지 못해도 멈추지 않고 다시 보낸다", async () => {
    const { a, root } = plan();
    fakeRetryTimer();
    api.sendWorkItem.mockRejectedValueOnce(new Error("work-send-human-input"));
    startAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled(root);
    expect(get(root).autoRun).toMatchObject({ state: "running", currentId: undefined });
    expect(get(a).status).toBe("todo");
    // 타이머 전의 깨움은 다시 보내지 않는다(헛돌지 않게).
    useWorkItemStore.getState().edit(root, { body: "Use Postgres 16." });
    await settled(root);
    expect(api.sendWorkItem).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(2));
    expect(get(root).autoRun?.state).toBe("running");
  });

  it.each(["codex", "pi"] as const)("%s 단계는 같은 판단자를 쓰고 독립 호출마다 맥락을 복원한다", async (cli) => {
    const { a, b, root } = plan();
    for (const id of [root, a, b]) useWorkItemStore.getState().edit(id, { agent: { cli, model: "same-model" } });
    api.autoRunJudge.mockResolvedValueOnce(judged("next", "", "Use table users"))
      .mockResolvedValueOnce(judged("followup", "Test users")).mockResolvedValueOnce(judged("next"));
    startAutoRun(root);
    await settled(root);
    for (const id of [a, b, b]) { turnEnded(id); await settled(root); }
    expect(get(root).autoRun).toMatchObject({ state: "finished", judgeCli: cli, costUsd: 0 });
    expect(api.workLastReply).toHaveBeenCalledWith("a", cli, "/work");
    expect(api.autoRunJudge).toHaveBeenCalledTimes(3);
    for (const [req] of api.autoRunJudge.mock.calls) expect(req).toMatchObject({ cli, model: "same-model", resume: false });
    const prompt = api.autoRunJudge.mock.calls[2][0].prompt;
    for (const part of ["Use Postgres.", "Use table users", "Test users", "API body"]) expect(prompt).toContain(part);
  });

  it("Claude 인증 만료 시 같은 보고로 Codex, Pi 순서로 판단하고 유효한 중단 결정을 지킨다", async () => {
    const { a, root } = plan();
    useWorkItemStore.getState().edit(root, { agent: { cli: "claude", model: "sonnet" } });
    api.autoRunReport.mockResolvedValue("status: done");
    api.autoRunJudge.mockResolvedValueOnce(judged("followup", "Check migration"))
      .mockRejectedValueOnce(new Error("auto-run-judge-error:Failed to authenticate"))
      .mockRejectedValueOnce(new Error("codex-not-found"))
      .mockResolvedValueOnce(judged("stop", "Approve migration?"));
    startAutoRun(root);
    await settled(root);
    turnEnded(a);
    await settled(root);
    turnEnded(a);
    await settled(root);
    expect(api.autoRunJudge.mock.calls.map(([r]) => r.cli)).toEqual(["claude", "claude", "codex", "pi"]);
    expect(api.autoRunJudge.mock.calls[1][0].resume).toBe(true);
    for (const [req] of api.autoRunJudge.mock.calls.slice(2)) {
      expect(req.resume).toBe(false);
      expect(req.model).toBeUndefined();
      expect(req.prompt).toContain("status: done");
      expect(req.prompt).toContain("Check migration");
      expect(req.prompt).toContain("Schema body");
    }
    expect(get(root).autoRun).toMatchObject({ pauseReason: "judge-stop", judgeCli: "pi", costUsd: 0.01 });
    expect(api.sendWorkItem).toHaveBeenCalledTimes(1);
  });

  it("판단 중 사람이 멈추면 다른 CLI로 넘기지 않는다", async () => {
    const { a, root } = plan();
    api.autoRunJudge.mockImplementationOnce(async () => { pauseAutoRun(root); throw new Error("expired"); });
    startAutoRun(root);
    await settled(root);
    turnEnded(a);
    await settled(root);
    expect(api.autoRunJudge).toHaveBeenCalledTimes(1);
    expect(get(root).autoRun?.pauseReason).toBe("user");
  });

  it("모든 판단자 호출이 실패하면 새 세션 id로 바꿔 멈추고, 사람이 쓰는 중이면 후속 지시를 남겨 두고 다시 넣는다", async () => {
    const { a, root } = plan();
    api.autoRunJudge.mockRejectedValueOnce(new Error("claude-not-found"))
      .mockRejectedValueOnce(new Error("codex-not-found")).mockRejectedValueOnce(new Error("pi-not-found"))
      .mockResolvedValueOnce(judged("followup", "Fix lint"));
    startAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled(root);
    const firstId = get(root).autoRun!.judgeSessionId;
    turnEnded(a);
    await vi.waitFor(() => expect(get(root).autoRun?.state).toBe("paused"));
    expect(get(root).autoRun).toMatchObject({ pauseReason: "judge-failed", pauseDetail: "claude: claude-not-found\ncodex: codex-not-found\npi: pi-not-found", judgeStarted: false });
    expect(get(root).autoRun!.judgeSessionId).not.toBe(firstId);

    fakeRetryTimer();
    api.sendWorkFollowUp.mockRejectedValueOnce(new Error("work-send-human-input"));
    resumeAutoRun(root);
    await vi.waitFor(() => expect(get(root).autoRun?.pendingFollowUp).toBe("Fix lint"));
    await settled(root);
    expect(get(root).autoRun?.state).toBe("running");
    expect(api.autoRunJudge.mock.calls[3][0]).toMatchObject({ resume: false });
    expect(get(a).status).toBe("review");
    expect(get(root).autoRun!.followUps).toBe(0);

    // 잠시 뒤 판단자를 다시 부르지 않고 남긴 지시를 넣는다.
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(() => expect(api.sendWorkFollowUp).toHaveBeenCalledTimes(2));
    expect(api.autoRunJudge).toHaveBeenCalledTimes(4);
    expect(api.sendWorkFollowUp.mock.calls[1][0]).toMatchObject({ text: "Fix lint" });
    await vi.waitFor(() => expect(get(root).autoRun).toMatchObject({ followUps: 1, pendingFollowUp: undefined }));
  });

  it("미뤄 둔 후속 지시가 있는데 사람이 새 턴을 시작하면 지시를 버리고 그 턴 뒤에 다시 판단한다", async () => {
    const { a, root } = plan();
    fakeRetryTimer();
    api.autoRunJudge.mockResolvedValueOnce(judged("followup", "Fix lint")).mockResolvedValue(judged("next"));
    api.sendWorkFollowUp.mockRejectedValueOnce(new Error("work-send-human-input"));
    startAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled(root);
    turnEnded(a);
    await vi.waitFor(() => expect(get(root).autoRun?.pendingFollowUp).toBe("Fix lint"));
    await settled(root);
    // 사람이 Enter로 직접 지시해 새 턴이 돈다.
    useWorkItemStore.getState().edit(a, { status: "in_progress" });
    await vi.waitFor(() => expect(get(root).autoRun?.pendingFollowUp).toBeUndefined());
    await vi.advanceTimersByTimeAsync(5_000);
    turnEnded(a);
    await vi.waitFor(() => expect(get(a).status).toBe("done"));
    expect(api.autoRunJudge).toHaveBeenCalledTimes(2);
    expect(api.sendWorkFollowUp).toHaveBeenCalledTimes(1);
  });

  it("진행 중에는 사람이 진행자에게 다른 업무를 보낼 수 없고, 일시정지하면 다시 보낼 수 있다", async () => {
    const { root } = plan();
    const side = task("Side job", { assigneeAgentId: "a" });
    startAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled(root);
    await startWork(side, { agentId: "a" });
    expect(get(side).lastError).toBe("work-send-auto-run");
    pauseAutoRun(root);
    await startWork(side, { agentId: "a" });
    expect(api.sendWorkItem).toHaveBeenCalledTimes(2);
  });

  it("사람이 현재 태스크를 완료로 바꾸면 판단 없이 다음으로 넘어가고, 할 일로 되돌리면 멈춘다", async () => {
    const { a, b, root } = plan();
    startAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled(root);
    useWorkItemStore.getState().edit(a, { status: "done" });
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(2));
    await settled(root);
    expect(api.autoRunJudge).not.toHaveBeenCalled();
    useWorkItemStore.getState().edit(b, { status: "todo" });
    await vi.waitFor(() => expect(get(root).autoRun?.pauseReason).toBe("task-changed"));
  });

  it("판단자가 멈춘 뒤 사람이 진행자 터미널에서 이야기하는 동안은 기다리고, 진행자가 답을 받았다고 보고하면 다시 판단한다", async () => {
    const { a, root } = plan();
    api.autoRunJudge.mockResolvedValueOnce(judged("stop", "Drop the column?")).mockResolvedValue(judged("next"));
    startAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled(root);
    const sentAt = get(root).autoRun!.sentAt!;
    observeWorkSession("s", "a", "working", sentAt + 1, true);
    observeWorkSession("s", "a", "review", sentAt + 2, true);
    await vi.waitFor(() => expect(get(root).autoRun?.pauseReason).toBe("judge-stop"));
    await settled(root);
    const log = get(root).autoRun!.log; const pausedAt = log[log.length - 1].at;
    // 멈추게 한 턴의 늦은 신호로는 보고를 읽지 않는다.
    observeWorkSession("s", "a", "review", pausedAt + 1, true);
    await settled(root);
    expect(api.autoRunReport).toHaveBeenCalledTimes(1);
    // 사람과 묻고 답하는 턴: 진행자가 보고를 다시 쓰지 않았으면 그대로 기다린다.
    api.autoRunReport.mockResolvedValueOnce(null);
    observeWorkSession("s", "a", "working", pausedAt + 10, true);
    observeWorkSession("s", "a", "review", pausedAt + 11, true);
    await vi.waitFor(() => expect(api.autoRunReport).toHaveBeenCalledTimes(2));
    expect(api.autoRunReport).toHaveBeenLastCalledWith(a, pausedAt);
    await settled(root);
    expect(get(root).autoRun?.state).toBe("paused");
    // 답을 다 받은 턴: 보고에 answered를 적었으면 이어 가 같은 태스크를 다시 판단한다.
    api.autoRunReport.mockResolvedValueOnce("status: done\nanswered: drop it, nothing reads it").mockResolvedValue("status: done\nanswered: drop it, nothing reads it");
    observeWorkSession("s", "a", "working", pausedAt + 20, true);
    observeWorkSession("s", "a", "review", pausedAt + 21, true);
    await vi.waitFor(() => expect(get(a).status).toBe("done"));
    expect(api.autoRunJudge.mock.calls[1][0].prompt).toContain("the worker reported that it has the answer");
    expect(api.autoRunJudge.mock.calls[1][0].prompt).toContain('Task 1/2: "Schema"');
    expect(get(root).autoRun?.humanAnswer).toBeUndefined();
    expect(get(root).autoRun!.log.find((e) => e.kind === "resume")).toMatchObject({ text: "terminal" });
  });

  it("사람이 직접 멈춘 실행은 진행자가 답을 받았다고 보고해도 이어 가지 않고, CLI가 넘긴 실행은 이어 간다", async () => {
    const { root } = plan();
    api.autoRunJudge.mockResolvedValue(judged("followup", "Fix lint"));
    api.autoRunReport.mockResolvedValue("answered: go on");
    startAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled(root);
    pauseAutoRun(root);
    const at = Date.now() + 10;
    observeWorkSession("s", "a", "working", at, true);
    observeWorkSession("s", "a", "review", at + 1, true);
    await settled(root);
    expect(get(root).autoRun).toMatchObject({ state: "paused", pauseReason: "user" });
    escalateAutoRun(root, "Needs a person");
    observeWorkSession("s", "a", "working", Date.now() + 20, true);
    observeWorkSession("s", "a", "review", Date.now() + 21, true);
    await vi.waitFor(() => expect(api.sendWorkFollowUp).toHaveBeenCalledTimes(1));
  });

  it("권한 대기로 멈춘 뒤 터미널에서 승인하면 바로 이어 가 턴이 끝나기를 기다린다", async () => {
    const { a, root } = plan();
    api.autoRunJudge.mockResolvedValue(judged("next"));
    startAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled(root);
    observeWorkSession("s", "a", "waiting", Date.now(), false);
    checkPermissionWaits(Date.now() + 60 * 60_000);
    expect(get(root).autoRun?.pauseReason).toBe("permission-timeout");
    observeWorkSession("s", "a", "working", Date.now() + 10, false);
    await vi.waitFor(() => expect(get(root).autoRun?.state).toBe("running"));
    expect(api.autoRunJudge).not.toHaveBeenCalled();
    observeWorkSession("s", "a", "review", Date.now() + 20, true);
    await vi.waitFor(() => expect(get(a).status).toBe("done"));
    expect(api.autoRunJudge.mock.calls[0][0].prompt).not.toContain("stopped for the human");
  });

  it("세션이 끝나면 멈춘다", async () => {
    const { root } = plan();
    startAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled(root);
    useWorkMonitorStore.setState({ sessions: { s: { phase: "ended", at: Date.now(), agentId: "a", transition: false } } });
    await vi.waitFor(() => expect(get(root).autoRun?.pauseReason).toBe("session-ended"));
  });
});

describe("작업 대기", () => {
  /** 첫 태스크를 보내고 턴을 끝내 판단자가 기다리기로 하게 한다. */
  async function waiting() {
    const ids = plan();
    startAutoRun(ids.root);
    await settled(ids.root);
    turnEnded(ids.a);
    await vi.waitFor(() => expect(get(ids.root).autoRun?.pauseReason).toBe("job-wait"));
    await settled(ids.root);
    return ids;
  }
  beforeEach(() => { api.autoRunJudge.mockResolvedValueOnce(waitFor(15)); });

  it("판단자가 기다리기로 하면 확인 지시와 시각을 남기고 멈춘다", async () => {
    const { root } = await waiting();
    const run = get(root).autoRun!;
    expect(run).toMatchObject({ state: "paused", pauseDetail: "Check the CI run", waitedMinutes: 15, followUps: 0 });
    expect(run.jobWait).toMatchObject({ minutes: 15, message: "Check the CI run" });
    expect(run.jobWait!.until - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(api.sendWorkFollowUp).not.toHaveBeenCalled();
    expect(api.autoRunJudge.mock.calls[0][0].prompt).toContain('"wait"');
  });

  it("진행자가 먼저 깨어나면 그 턴이 끝난 뒤 다시 판단하고, 판단자에게 그 사실을 알린다", async () => {
    const { a, root } = await waiting();
    api.autoRunJudge.mockResolvedValueOnce(judged("next", "", "CI green"));
    // 백그라운드 명령이 끝나 깨운 턴: 도구 신호만 온다.
    observeWorkSession("s", "a", "working", Date.now() + 1_000, false);
    await vi.waitFor(() => expect(get(root).autoRun?.state).toBe("running"));
    expect(get(a).status).toBe("in_progress");
    expect(api.autoRunJudge).toHaveBeenCalledTimes(1);
    turnEnded(a);
    await vi.waitFor(() => expect(get(a).status).toBe("done"));
    await settled(root);
    expect(api.autoRunJudge.mock.calls[1][0].prompt).toContain("While you waited");
    expect(api.autoRunJudge.mock.calls[1][0].prompt).toContain("15/240");
    expect(api.sendWorkFollowUp).not.toHaveBeenCalled();
    expect(get(root).autoRun!.log.some((e) => e.kind === "resume" && e.text === "wake")).toBe(true);
    // 다음 태스크로 넘어가면 기다린 시간을 지운다.
    expect(get(root).autoRun?.waitedMinutes).toBeUndefined();
  });

  it("판단한 턴의 늦은 끝 신호는 깨어남으로 보지 않는다", async () => {
    const { root } = await waiting();
    observeWorkSession("s", "a", "review", Date.now() + 1_000, true);
    checkJobWaits();
    expect(get(root).autoRun?.pauseReason).toBe("job-wait");
  });

  it("시각이 되도록 조용하면 확인 지시를 넣고 후속 지시 횟수에 세지 않는다", async () => {
    const { a, root } = await waiting();
    api.autoRunJudge.mockResolvedValueOnce(judged("next"));
    checkJobWaits(Date.now() + 16 * 60_000);
    await vi.waitFor(() => expect(api.sendWorkFollowUp).toHaveBeenCalledWith({ agentId: "a", sessionId: "s", text: "Check the CI run" }));
    await settled(root);
    expect(get(root).autoRun).toMatchObject({ state: "running", followUps: 0 });
    expect(get(a).status).toBe("in_progress");
    turnEnded(a);
    await vi.waitFor(() => expect(get(a).status).toBe("done"));
    expect(api.autoRunJudge.mock.calls[1][0].prompt).toContain("Your wait ran out");
  });

  it("사람이 계속을 누르면 바로 확인 지시를 넣고, 일시정지하면 스스로 깨지 않는다", async () => {
    const { root } = await waiting();
    pauseAutoRun(root);
    expect(get(root).autoRun?.pauseReason).toBe("user");
    checkJobWaits(Date.now() + 16 * 60_000);
    expect(get(root).autoRun?.state).toBe("paused");
    expect(api.sendWorkFollowUp).not.toHaveBeenCalled();
  });

  it("계속은 지금 확인 지시를 넣는다", async () => {
    const { root } = await waiting();
    resumeAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkFollowUp).toHaveBeenCalledWith(expect.objectContaining({ text: "Check the CI run" })));
    expect(get(root).autoRun!.log.some((e) => e.kind === "resume" && e.text === "wait-check")).toBe(true);
  });

  it("한 태스크에서 기다린 시간이 한도를 넘으면 사람에게 넘긴다", async () => {
    const { a, root } = await waiting();
    api.autoRunJudge.mockResolvedValueOnce(waitFor(60, "Still waiting on CI"));
    resumeAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkFollowUp).toHaveBeenCalledTimes(1));
    await settled(root);
    // 15 + 60·3 = 195분까지는 기다리고, 네 번째 60분은 240분을 넘는다.
    for (let n = 0; n < 4; n++) {
      api.autoRunJudge.mockResolvedValueOnce(waitFor(60, "Still waiting on CI"));
      turnEnded(a);
      await vi.waitFor(() => expect(get(root).autoRun?.state).toBe("paused"));
      await settled(root);
      if (n < 3) { expect(get(root).autoRun?.pauseReason).toBe("job-wait"); resumeAutoRun(root); await settled(root); }
    }
    expect(get(root).autoRun).toMatchObject({ pauseReason: "wait-limit", pauseDetail: "Still waiting on CI", waitedMinutes: 195 });
  });

  it("판단자가 준 분을 범위 안으로 맞춘다", () => {
    expect(jobWaitMinutes(undefined)).toBe(10);
    expect(jobWaitMinutes(0)).toBe(10);
    expect(jobWaitMinutes(0.4)).toBe(1);
    expect(jobWaitMinutes(500)).toBe(60);
    expect(jobWaitMinutes(7.6)).toBe(8);
  });
});

describe("루트 완료", () => {
  const paused = { state: "paused" as const, judgeSessionId: "x", judgeStarted: true, followUps: 0, pauseReason: "user" as const, costUsd: 0, log: [], startedAt: 1 };
  it("멈춘 실행의 루트를 완료로 바꾸면 실행도 끝나 같은 진행자의 다른 플랜을 막지 않는다", () => {
    const { a, root } = plan();
    const other = task("Other plan", { assigneeAgentId: "a", dependsOn: [a] });
    useWorkItemStore.getState().setAutoRun(root, paused);
    const items = () => useWorkItemStore.getState().items;
    const agents = useAppStore.getState().agents;
    expect(startBlockedReason(get(other), items(), agents, true)).toBe("auto-run-runner-busy");
    useWorkItemStore.getState().edit(root, { status: "done" });
    expect(get(root).autoRun).toMatchObject({ state: "finished", pauseReason: undefined });
    expect(get(root).autoRun?.log.slice(-1)[0]?.kind).toBe("root-done");
    expect(startBlockedReason(get(other), items(), agents, true)).toBeUndefined();
  });
  it("수신함 완료·수정 요청으로 루트가 완료돼도 실행을 끝낸다", () => {
    const { root } = plan();
    useWorkItemStore.getState().setAutoRun(root, paused);
    useWorkItemStore.getState().applyInbox([{ kind: "done", ids: [root] }]);
    expect(get(root).autoRun?.state).toBe("finished");
    const { root: second } = plan();
    useWorkItemStore.getState().setAutoRun(second, paused);
    useWorkItemStore.getState().applyInbox([{ kind: "edit", id: second, patch: { status: "done" } }]);
    expect(get(second).autoRun?.state).toBe("finished");
  });
  it("실행 중에 루트를 완료로 바꾸면 다음 태스크를 보내지 않는다", async () => {
    const { a, root } = plan();
    api.autoRunJudge.mockResolvedValue(judged("next", "", "ok"));
    startAutoRun(root);
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    await settled(root);
    useWorkItemStore.getState().edit(root, { status: "done" });
    turnEnded(a);
    await settled(root);
    expect(api.autoRunJudge).not.toHaveBeenCalled();
    expect(api.sendWorkItem).toHaveBeenCalledTimes(1);
    expect(get(root).autoRun?.state).toBe("finished");
  });
});

describe("자동 진행 복원", () => {
  it("앱을 다시 켜면 돌던 자동 진행은 일시정지로 불러온다", async () => {
    const run = { state: "running" as const, judgeSessionId: "x", judgeStarted: true, followUps: 0, costUsd: 0, log: [], startedAt: 1 };
    api.loadWorkItems.mockResolvedValue([{ id: "r", title: "Root", body: "", status: "todo", order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, autoRun: run }]);
    useWorkItemStore.setState({ ...initialWork }, true);
    await useWorkItemStore.getState().load();
    expect(get("r").autoRun).toMatchObject({ state: "paused", pauseReason: "app-restarted" });
    expect(useWorkItemStore.getState().dirty).toBe(true);
  });
  it("루트가 이미 완료인데 끝나지 않은 실행은 불러올 때 끝낸다", async () => {
    const run = { state: "running" as const, judgeSessionId: "x", judgeStarted: true, followUps: 0, costUsd: 0, log: [], startedAt: 1 };
    api.loadWorkItems.mockResolvedValue([{ id: "r", title: "Root", body: "", status: "done", order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, autoRun: run }]);
    useWorkItemStore.setState({ ...initialWork }, true);
    await useWorkItemStore.getState().load();
    expect(get("r").autoRun).toMatchObject({ state: "finished" });
    expect(get("r").autoRun?.log.slice(-1)[0]?.kind).toBe("root-done");
    expect(useWorkItemStore.getState().dirty).toBe(true);
  });
});

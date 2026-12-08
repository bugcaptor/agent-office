import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentProfile, WorkSendTarget } from "@shared/types";
const { api, restart, create, reserve, flushProfile, link } = vi.hoisted(() => ({
  api: { loadWorkItems: vi.fn(), saveWorkItems: vi.fn(), inspectWorkSendTarget: vi.fn(), sendWorkItem: vi.fn() },
  restart: vi.fn(), create: vi.fn(), reserve: vi.fn(), flushProfile: vi.fn(), link: vi.fn(),
}));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));
vi.mock("../../ipc/sessionBridge", () => ({ reserveSessionReplacement: reserve, runGuardedCreateSession: create }));
vi.mock("../../agent/restartAgentSession", () => ({ restartAgentSession: restart }));
vi.mock("../../store/persist", () => ({ flushPersistence: flushProfile }));
vi.mock("../sessionSummaryStore", () => ({ linkWorkSession: link }));
import { useAppStore } from "../../store/appStore";
import { useWorkItemStore } from "../workItemStore";
import { useWorkSendStore, defaultStartAgent, startWork, startRepoSession, decideWorkSend, settleWorkSends, hasPendingWorkSends } from "../workSendStore";
import { useWorkMonitorStore } from "../workMonitor";
import { useRepoRegistry } from "../../repoRegistry/repoRegistryStore";
import { setRemoteOffice } from "../../link/remoteFloors";
const initialApp = useAppStore.getState(); const initialWork = useWorkItemStore.getState();
const profile: AgentProfile = { id: "a", name: "Ada", role: "dev", seed: "s", createdAt: 1, deskIndex: 0, defaultAgent: { cli: "codex", model: "custom", effort: "high" } };
const shell: WorkSendTarget = { sessionId: "s", humanInputRevision: 0, restartRequired: false, hasUncommitted: false };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; }
function item(title = "Task") { const id = useWorkItemStore.getState().add(title)!; useWorkItemStore.getState().edit(id, { assigneeAgentId: "a", body: "First\nSecond" }); return id; }
async function confirming() { await vi.waitFor(() => expect(useWorkSendStore.getState().confirmation).not.toBeNull()); }
beforeEach(() => {
  vi.clearAllMocks();
  api.loadWorkItems.mockResolvedValue([]); api.saveWorkItems.mockResolvedValue(undefined);
  api.inspectWorkSendTarget.mockResolvedValue(shell); api.sendWorkItem.mockResolvedValue({ sessionId: "s", submittedAt: 100 });
  restart.mockResolvedValue({ sessionId: "new", state: "running" }); create.mockResolvedValue({ sessionId: "new", state: "running" });
  reserve.mockReturnValue(vi.fn()); flushProfile.mockResolvedValue(undefined);
  useAppStore.setState(initialApp, true); useAppStore.setState({ agents: { a: profile }, agentOrder: ["a"] }); useRepoRegistry.setState({ repos: [] });
  // 저장소에서 바로 여는 경우를 기본으로 본다. 워크트리 기본값은 따로 확인한다.
  useAppStore.setState((s) => ({ appSettings: { ...s.appSettings, workWorktreeDefault: false } }));
  useWorkItemStore.setState({ ...initialWork, loaded: true }, true);
  useWorkSendStore.setState({ busy: {}, confirmation: null }); useWorkMonitorStore.setState({ sessions: {} });
});
afterEach(async () => { setRemoteOffice({ machines: [] }); await settleWorkSends(); await useWorkItemStore.getState().flush(); });
it("로컬에서 저장소를 열 수 없으면 그 저장소를 가진 쉬는 원격 지난 담당을 추천한다", () => {
  const key = "github.com/acme/app";
  setRemoteOffice({ machines: [{ deviceId: "dev", name: "Remote", online: true, repos: [key],
    characters: [{ id: "dev:b", agentId: "b", name: "Bea", role: "dev", appearance: null, needsHuman: false,
      cwd: "/remote/app", sessionState: "running", liveCli: null }] }] });
  const id = item();
  const store = useWorkItemStore.getState();
  store.edit(id, { assigneeAgentId: "dev:b", repo: { url: `https://${key}` } });
  const task = useWorkItemStore.getState().items[0];
  expect(defaultStartAgent(task)).toBe("dev:b");
  useRepoRegistry.setState({ repos: [{ id: "r", key, name: "app", path: "/repo/app", kind: "remote", order: 0 }] });
  expect(defaultStartAgent(task)).toBe("a");
});
it("터미널을 다시 열면 같은 상태의 더 오래 안 쓴 캐릭터를 추천한다", () => {
  useAppStore.getState().addAgent({ ...profile, id: "b", name: "Bea", deskIndex: 1 }, { startSession: false });
  useAppStore.getState().addAgent({ ...profile, id: "c", name: "Cora", deskIndex: 2 }, { startSession: false });
  useAppStore.getState().removeAgent("a");
  const id = item();
  const task = useWorkItemStore.getState().items.find((i) => i.id === id)!;
  expect(defaultStartAgent(task)).toBe("b");
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 100);
  try {
    useAppStore.getState().openTerminal("b");
    useAppStore.getState().closeTerminal();
    expect(defaultStartAgent(task)).toBe("c");
  } finally {
    clock.mockRestore();
  }
});
describe("업무 보내기", () => {
  it("작업 큐 루트는 보내지 않고, 큐 요청은 큐 실행기(auto)만 보낸다", async () => {
    const root = item("Queue"); const req = item("Request");
    useWorkItemStore.getState().setQueue(root, { enabled: true });
    useWorkItemStore.setState({ items: useWorkItemStore.getState().items.map((i) => i.id === req ? { ...i, queueRoot: root, requester: { kind: "human" }, attempt: 1 } : i) });
    await startWork(root);
    await startWork(req);
    expect(api.inspectWorkSendTarget).not.toHaveBeenCalled();
    const get = (id: string) => useWorkItemStore.getState().items.find((i) => i.id === id)!;
    expect(get(root).lastError).toBe("work-send-queue-root");
    expect(get(req).lastError).toBe("work-send-queue-request");
    await startWork(req, { auto: true, overHumanInput: true });
    expect(api.sendWorkItem).toHaveBeenCalledTimes(1);
  });
  it("선행 작업이 끝나지 않으면 점검·입력 없이 오류만 남기고 완료되면 보낸다", async () => {
    const first = item("First"); const second = item("Second");
    useWorkItemStore.getState().edit(second, { dependsOn: [first] });
    await startWork(second);
    expect(api.inspectWorkSendTarget).not.toHaveBeenCalled();
    expect(useWorkItemStore.getState().items.find((i) => i.id === second)).toMatchObject({ status: "todo", lastError: "work-send-blocked" });
    useWorkItemStore.getState().edit(first, { status: "done" });
    await startWork(second);
    expect(api.sendWorkItem).toHaveBeenCalledTimes(1);
  });
  it("기본 에이전트/모델을 사용하고 제출 성공 후에만 업무와 세션을 연결한다", async () => {
    const id = item(); const result = deferred<{ sessionId: string; submittedAt: number }>(); api.sendWorkItem.mockReturnValueOnce(result.promise);
    const job = startWork(id); await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    expect(useWorkItemStore.getState().items[0].status).toBe("todo"); expect(hasPendingWorkSends()).toBe(true);
    expect(api.sendWorkItem).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "s", freshSession: false, agent: profile.defaultAgent, title: "Task", body: "First\nSecond" }));
    result.resolve({ sessionId: "s", submittedAt: 100 }); await job;
    expect(useWorkItemStore.getState().items[0]).toMatchObject({ status: "in_progress", sessionIds: ["s"], lastError: undefined });
    expect(link).toHaveBeenCalledWith(id, "a", "s", 100); expect(hasPendingWorkSends()).toBe(false);
    expect(flushProfile).toHaveBeenCalledTimes(1); expect(restart).not.toHaveBeenCalled();
  });
  it("업무 오버라이드는 CLI 전체를 대체하고 같은 캐릭터에 중복 제출하지 않는다", async () => {
    const a = item(); const b = item("Second"); useWorkItemStore.getState().edit(a, { agent: { cli: "pi", model: "  custom/model  " } });
    const pending = deferred<{ sessionId: string; submittedAt: number }>(); api.sendWorkItem.mockReturnValueOnce(pending.promise);
    const first = startWork(a); const duplicate = startWork(a); const sameAgent = startWork(b, { agentId: "a" });
    await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    pending.resolve({ sessionId: "s", submittedAt: 100 }); await first;
    expect(duplicate).toBe(first); expect(sameAgent).toBe(first);
    expect(api.sendWorkItem.mock.calls[0][0].agent).toEqual({ cli: "pi", model: "custom/model" });
    expect(useWorkItemStore.getState().items.find((i) => i.id === b)?.sessionIds).toEqual([]);
  });
  it("취소하면 재시작/입력/업무 변경을 하지 않는다", async () => {
    const id = item(); api.inspectWorkSendTarget.mockResolvedValue({ ...shell, restartRequired: true, hasUncommitted: true });
    const job = startWork(id); await confirming(); decideWorkSend(false); await job;
    expect(restart).not.toHaveBeenCalled(); expect(api.sendWorkItem).not.toHaveBeenCalled(); expect(useWorkItemStore.getState().items[0].lastError).toBeUndefined();
    expect(useWorkItemStore.getState().items[0].status).toBe("todo");
  });
  it("재시작 확인의 세션/revision을 넘기고 생성 결과와 같은 새 세션에만 보낸다", async () => {
    useRepoRegistry.setState({ repos: [{ id: "r-1", key: "github.com/acme/app", name: "app", path: "/repo/app", kind: "remote", order: 0 }] });
    const id = item(); useWorkItemStore.getState().edit(id, { repo: { key: "github.com/acme/app" } });
    const old = { ...shell, humanInputRevision: 5, restartRequired: true };
    api.inspectWorkSendTarget.mockResolvedValueOnce(old).mockResolvedValueOnce(old).mockResolvedValueOnce({ ...shell, sessionId: "new" });
    api.sendWorkItem.mockResolvedValueOnce({ sessionId: "new", submittedAt: 100 });
    const job = startWork(id); await confirming(); decideWorkSend(true); await job;
    expect(restart).toHaveBeenCalledWith("a", { cwd: "/repo/app", strictCwd: true, expected: { sessionId: "s", humanInputRevision: 5 } });
    expect(api.sendWorkItem.mock.calls[0][0]).toMatchObject({ sessionId: "new", freshSession: true });
  });
  it("새 세션 위치: 업무 저장소의 등록부 경로(+하위 경로), 저장소 없음은 홈, 모르는 저장소는 거절. 사람·자동 진행이 같다", async () => {
    useRepoRegistry.setState({ repos: [{ id: "r-1", key: "github.com/acme/app", name: "app", path: "/repo/app", kind: "remote", order: 0 }] });
    const old = { ...shell, restartRequired: true };
    const send = async (repo: import("@shared/types").WorkRepo | undefined, auto: boolean) => {
      restart.mockClear(); api.inspectWorkSendTarget.mockReset();
      const id = item();
      if (repo) useWorkItemStore.getState().edit(id, { repo });
      api.inspectWorkSendTarget.mockResolvedValueOnce(old).mockResolvedValueOnce(old).mockResolvedValueOnce({ ...shell, sessionId: "new" });
      api.sendWorkItem.mockResolvedValueOnce({ sessionId: "new", submittedAt: 100 });
      // 캐릭터가 어디에 cd 해 있든 상관없다.
      useAppStore.setState({ taskLabels: { a: { sessionId: "s", cwd: "/elsewhere" } } });
      await startWork(id, auto ? { auto: true } : { restart: true });
      return restart.mock.calls[0]?.[1]?.cwd;
    };
    expect(await send({ url: "git@github.com:acme/app.git", subpath: "web" }, false)).toBe("/repo/app/web");
    expect(await send({ key: "github.com/acme/app" }, true)).toBe("/repo/app");
    expect(await send({ none: true }, false)).toBeUndefined();
    expect(await send(undefined, true)).toBeUndefined();
    // 등록부에 없는 저장소는 홈으로 바꿔 열지 않는다.
    expect(await send({ key: "github.com/acme/other" }, false)).toBeUndefined();
    const all = useWorkItemStore.getState().items;
    expect(all[all.length - 1]).toMatchObject({ status: "todo", lastError: "work-repo-missing" });
    expect(api.inspectWorkSendTarget).not.toHaveBeenCalled();
    api.inspectWorkSendTarget.mockReset(); api.inspectWorkSendTarget.mockResolvedValue(shell);
    api.sendWorkItem.mockReset(); api.sendWorkItem.mockResolvedValue({ sessionId: "s", submittedAt: 100 });
  });
  it("워크트리: 업무에 없으면 설정 기본값, 시작 창 덮어쓰기가 이기고, 플랜 단계는 루트 워크트리를 쓴다", async () => {
    useRepoRegistry.setState({ repos: [{ id: "r-1", key: "github.com/acme/app", name: "app", path: "/repo/app", kind: "remote", order: 0 }] });
    useAppStore.setState((s) => ({ appSettings: { ...s.appSettings, workWorktreeDefault: true } }));
    const prepare = vi.fn(async (id: string, _repo?: unknown, _label?: string) => `/repo/app/.worktrees/${id}`);
    (api as Record<string, unknown>).repoPrepareWork = prepare;
    const old = { ...shell, restartRequired: true };
    const send = async (id: string, options: { worktree?: boolean } = {}) => {
      restart.mockClear(); prepare.mockClear(); api.inspectWorkSendTarget.mockReset();
      api.inspectWorkSendTarget.mockResolvedValueOnce(old).mockResolvedValueOnce(old).mockResolvedValueOnce({ ...shell, sessionId: "new" });
      api.sendWorkItem.mockResolvedValueOnce({ sessionId: "new", submittedAt: 100 });
      await startWork(id, { auto: true, ...options });
      return { planned: api.inspectWorkSendTarget.mock.calls[0]?.[1], prepared: prepare.mock.calls[0], cwd: restart.mock.calls[0]?.[1]?.cwd };
    };
    const lone = item();
    useWorkItemStore.getState().edit(lone, { repo: { key: "github.com/acme/app" } });
    expect(await send(lone)).toEqual({ planned: `/repo/app/.worktrees/${lone}`, prepared: [lone, { key: "github.com/acme/app", repoId: "r-1", worktree: true }, "Task"], cwd: `/repo/app/.worktrees/${lone}` });
    // 이번 시작만 저장소에서 바로: 업무 값은 그대로다.
    expect(await send(lone, { worktree: false })).toEqual({ planned: "/repo/app", prepared: undefined, cwd: "/repo/app" });
    expect(useWorkItemStore.getState().items.find((i) => i.id === lone)?.repo).toEqual({ key: "github.com/acme/app" });
    // 업무가 저장소에서 바로로 정했으면 기본값을 따르지 않는다.
    useWorkItemStore.getState().edit(lone, { repo: { key: "github.com/acme/app", worktree: false } });
    expect((await send(lone)).cwd).toBe("/repo/app");
    // 저장소 기본값이 설정 기본값보다 먼저, 업무 값이 그보다 먼저다.
    useWorkItemStore.getState().edit(lone, { repo: { key: "github.com/acme/app" } });
    useRepoRegistry.setState((s) => ({ repos: s.repos.map((r) => ({ ...r, worktree: false })) }));
    expect(await send(lone)).toEqual({ planned: "/repo/app", prepared: undefined, cwd: "/repo/app" });
    useWorkItemStore.getState().edit(lone, { repo: { key: "github.com/acme/app", worktree: true } });
    expect((await send(lone)).cwd).toBe(`/repo/app/.worktrees/${lone}`);
    useRepoRegistry.setState((s) => ({ repos: s.repos.map(({ worktree: _w, ...r }) => r) }));
    // 플랜 단계: 루트 id의 워크트리를 이어 쓴다.
    const step = item();
    const root = useWorkItemStore.getState().add({ title: "plan", body: "", status: "todo", plan: true, dependsOn: [step], repo: { key: "github.com/acme/app" } })!;
    // 새 워크트리 이름은 워크트리 주인(플랜 루트)의 제목으로 짓는다.
    const stepPrepared = (await send(step)).prepared;
    expect([stepPrepared?.[0], stepPrepared?.[2]]).toEqual([root, "plan"]);
    delete (api as Record<string, unknown>).repoPrepareWork;
    api.inspectWorkSendTarget.mockReset(); api.inspectWorkSendTarget.mockResolvedValue(shell);
    api.sendWorkItem.mockReset(); api.sendWorkItem.mockResolvedValue({ sessionId: "s", submittedAt: 100 });
  });
  it("저장소로 시작: 첫 지시가 있으면 워크트리 설정(덮어쓰기 → 기본값)을 따르고, 지시 없는 열기는 저장소 폴더 그대로", async () => {
    useRepoRegistry.setState({ repos: [{ id: "r-1", key: "github.com/acme/app", name: "app", path: "/repo/app", kind: "remote", order: 0 }] });
    useAppStore.setState((s) => ({ appSettings: { ...s.appSettings, workWorktreeDefault: true } }));
    const prepare = vi.fn(async (id: string, _repo?: unknown, _label?: string) => `/repo/app/.worktrees/${id}`);
    (api as Record<string, unknown>).repoPrepareWork = prepare;
    const old = { ...shell, restartRequired: true, cwdMismatch: true };
    const start = async (options: Parameters<typeof startRepoSession>[1]) => {
      restart.mockClear(); prepare.mockClear(); api.inspectWorkSendTarget.mockReset();
      api.inspectWorkSendTarget.mockResolvedValueOnce(old).mockResolvedValueOnce(old).mockResolvedValueOnce({ ...shell, sessionId: "new" });
      api.sendWorkItem.mockResolvedValueOnce({ sessionId: "new", submittedAt: 100 });
      const result = await startRepoSession("r-1", { agentId: "a", restart: true, ...options });
      return { error: result.error, planned: api.inspectWorkSendTarget.mock.calls[0]?.[1], prepared: prepare.mock.calls[0], cwd: restart.mock.calls[0]?.[1]?.cwd };
    };
    // 업무 없이 지시: 시작 창이 정한 이름의 새 워크트리.
    expect(await start({ text: "go", worktreeId: "r-abc" })).toEqual({ error: undefined, planned: "/repo/app/.worktrees/r-abc", prepared: ["r-abc", { key: "github.com/acme/app", repoId: "r-1", worktree: true }, "go"], cwd: "/repo/app/.worktrees/r-abc" });
    // 이름이 없으면 새로 만든다.
    expect((await start({ text: "go" })).prepared?.[0]).toMatch(/^r-[A-Za-z0-9]{10}$/u);
    // 이번만 저장소에서 바로.
    expect(await start({ text: "go", worktree: false })).toEqual({ error: undefined, planned: "/repo/app", prepared: undefined, cwd: "/repo/app" });
    // 기본값이 저장소에서 바로면 따른다.
    useAppStore.setState((s) => ({ appSettings: { ...s.appSettings, workWorktreeDefault: false } }));
    expect((await start({ text: "go", worktreeId: "r-abc" })).cwd).toBe("/repo/app");
    // 저장소 기본값이 워크트리면 설정 기본값(저장소에서 바로)보다 먼저다.
    useRepoRegistry.setState((s) => ({ repos: s.repos.map((r) => ({ ...r, worktree: true })) }));
    expect((await start({ text: "go", worktreeId: "r-abc" })).cwd).toBe("/repo/app/.worktrees/r-abc");
    useRepoRegistry.setState((s) => ({ repos: s.repos.map(({ worktree: _w, ...r }) => r) }));
    useAppStore.setState((s) => ({ appSettings: { ...s.appSettings, workWorktreeDefault: true } }));
    // 업무로 남기기: 그 업무 id의 워크트리(업무 저장소 값은 그대로).
    const kept = await start({ text: "go", keepAsTask: true, worktreeId: "r-abc" });
    const task = useWorkItemStore.getState().items[useWorkItemStore.getState().items.length - 1];
    expect(kept.prepared).toEqual([task.id, { key: "github.com/acme/app", repoId: "r-1", worktree: true }, "go"]);
    expect(task.repo).toEqual({ key: "github.com/acme/app", repoId: "r-1" });
    // 지시 없는 열기: 저장소 폴더.
    expect((await start({})).planned).toBe("/repo/app");
    expect(prepare).not.toHaveBeenCalled();
    delete (api as Record<string, unknown>).repoPrepareWork;
    api.inspectWorkSendTarget.mockReset(); api.inspectWorkSendTarget.mockResolvedValue(shell);
    api.sendWorkItem.mockReset(); api.sendWorkItem.mockResolvedValue({ sessionId: "s", submittedAt: 100 });
  });
  it("저장소로 시작: 카드 없이 보내다 실패하면 첫 지시를 ‘할 일’ 카드로 돌려놓고, 재시작 확인 응답은 남기지 않는다", async () => {
    useRepoRegistry.setState({ repos: [{ id: "r-1", key: "github.com/acme/app", name: "app", path: "/repo/app", kind: "remote", order: 0 }] });
    const old = { ...shell, restartRequired: true, cwdMismatch: true };
    api.inspectWorkSendTarget.mockReset(); api.inspectWorkSendTarget.mockResolvedValueOnce(old).mockResolvedValueOnce(old).mockResolvedValueOnce({ ...shell, sessionId: "new" });
    (api as Record<string, unknown>).repoPrepareWork = vi.fn(async () => "/repo/app");
    api.sendWorkItem.mockRejectedValueOnce(new Error("work-send-failed"));
    const failed = await startRepoSession("r-1", { agentId: "a", restart: true, text: "고쳐 줘", branch: "fix", worktree: false, agent: { cli: "codex" } });
    expect(failed).toMatchObject({ error: "work-send-failed", recovered: true });
    const card = useWorkItemStore.getState().items.find((i) => i.id === failed.itemId);
    expect(card).toMatchObject({ body: "고쳐 줘", status: "todo", lastError: "work-send-failed", agent: { cli: "codex" }, repo: { key: "github.com/acme/app", repoId: "r-1", branch: "fix", worktree: false } });
    // 캐릭터가 없어 시작 전에 막혀도 돌려놓는다.
    const missing = await startRepoSession("r-1", { agentId: "nobody", text: "다시" });
    expect(missing.recovered).toBe(true);
    // 웹 noPrompt의 재시작 확인 요청은 실패가 아니다: 카드 없음, 업무로 남긴 카드도 지운다.
    const count = useWorkItemStore.getState().items.length;
    api.inspectWorkSendTarget.mockReset(); api.inspectWorkSendTarget.mockResolvedValue(old);
    expect((await startRepoSession("r-1", { agentId: "a", text: "x", noPrompt: true })).recovered).toBeUndefined();
    expect((await startRepoSession("r-1", { agentId: "a", text: "x", noPrompt: true, keepAsTask: true })).error).toBe("work-send-restart-required");
    expect(useWorkItemStore.getState().items.length).toBe(count);
    delete (api as Record<string, unknown>).repoPrepareWork;
    api.inspectWorkSendTarget.mockReset(); api.inspectWorkSendTarget.mockResolvedValue(shell);
    api.sendWorkItem.mockReset(); api.sendWorkItem.mockResolvedValue({ sessionId: "s", submittedAt: 100 });
  });
  it("저장소 터미널: 정한 폴더(워크트리)에서 지시 없이 캐릭터 세션만 연다", async () => {
    useRepoRegistry.setState({ repos: [{ id: "r-1", key: "github.com/acme/app", name: "app", path: "/repo/app", kind: "remote", order: 0 }] });
    const old = { ...shell, restartRequired: true, cwdMismatch: true };
    api.inspectWorkSendTarget.mockReset(); api.inspectWorkSendTarget.mockResolvedValueOnce(old).mockResolvedValueOnce(old).mockResolvedValueOnce({ ...shell, sessionId: "new" });
    restart.mockClear(); api.sendWorkItem.mockClear();
    const result = await startRepoSession("r-1", { agentId: "a", restart: true, cwd: "/repo/app/.worktrees/t-1" });
    expect(result.error).toBeUndefined();
    expect(api.inspectWorkSendTarget.mock.calls[0][1]).toBe("/repo/app/.worktrees/t-1");
    expect(restart.mock.calls[0][1]).toMatchObject({ cwd: "/repo/app/.worktrees/t-1" });
    expect(api.sendWorkItem).not.toHaveBeenCalled();
    api.inspectWorkSendTarget.mockReset(); api.inspectWorkSendTarget.mockResolvedValue(shell);
  });
  it("시작 폴더가 없으면 홈으로 가지 않고 그 이유를 남긴다", async () => {
    const id = item(); const old = { ...shell, restartRequired: true };
    api.inspectWorkSendTarget.mockResolvedValue(old);
    restart.mockRejectedValueOnce(new Error("work-send-cwd-missing:/work"));
    await startWork(id, { auto: true });
    expect(api.sendWorkItem).not.toHaveBeenCalled();
    expect(useWorkItemStore.getState().items[0]).toMatchObject({ status: "todo", lastError: "work-send-cwd-missing:/work" });
  });
  it("웹에서 재시작을 확인했으면 앱 확인창 없이 재시작해 보내고, 쓰다 만 입력이 있으면 재시작하지 않는다", async () => {
    const id = item(); const old = { ...shell, restartRequired: true };
    api.inspectWorkSendTarget.mockResolvedValueOnce(old).mockResolvedValueOnce(old).mockResolvedValueOnce({ ...shell, sessionId: "new" });
    api.sendWorkItem.mockResolvedValueOnce({ sessionId: "new", submittedAt: 100 });
    await startWork(id, { restart: true });
    expect(useWorkSendStore.getState().confirmation).toBeNull();
    expect(restart).toHaveBeenCalledTimes(1);
    expect(api.sendWorkItem.mock.calls[0][0]).toMatchObject({ sessionId: "new", freshSession: true });

    const typed = item("Typed"); api.inspectWorkSendTarget.mockResolvedValueOnce({ ...old, hasUncommitted: true });
    await startWork(typed, { restart: true });
    expect(restart).toHaveBeenCalledTimes(1);
    expect(useWorkItemStore.getState().items.find((i) => i.id === typed)?.lastError).toBe("work-send-human-input");
  });
  it("확인 후 입력이 바뀌면 폐기하지 않고 상태를 유지한다", async () => {
    const id = item(); useWorkItemStore.getState().edit(id, { status: "review" });
    api.inspectWorkSendTarget.mockResolvedValueOnce({ ...shell, restartRequired: true }).mockResolvedValueOnce({ ...shell, humanInputRevision: 1 });
    const job = startWork(id); await confirming(); decideWorkSend(true); await job;
    expect(restart).not.toHaveBeenCalled(); expect(api.sendWorkItem).not.toHaveBeenCalled();
    expect(useWorkItemStore.getState().items[0]).toMatchObject({ status: "review", lastError: "work-send-human-input" });
  });
  it("세션이 없으면 생성하고 생성 중 교체됐으면 교체된 세션에 입력하지 않는다", async () => {
    const id = item(); api.inspectWorkSendTarget.mockResolvedValueOnce({ ...shell, sessionId: undefined }).mockResolvedValueOnce({ ...shell, sessionId: "replacement" });
    await startWork(id);
    expect(create).toHaveBeenCalledWith("a", undefined, { strictCwd: true }); expect(reserve).toHaveBeenCalledWith("a"); expect(api.sendWorkItem).not.toHaveBeenCalled();
    expect(useWorkItemStore.getState().items[0].lastError).toBe("work-send-session-changed");
  });
  it("프로필이나 저장이 바뀌면 입력 전에 중단하고 시작 명령은 차단한다", async () => {
    const id = item(); api.saveWorkItems.mockRejectedValueOnce(new Error("disk")); await startWork(id);
    expect(api.inspectWorkSendTarget).not.toHaveBeenCalled(); expect(api.sendWorkItem).not.toHaveBeenCalled();
    for (const patch of [{ startupCommand: "claude" }]) {
      useAppStore.setState({ agents: { a: { ...profile, ...patch } } }); await startWork(id);
    }
    expect(api.sendWorkItem).not.toHaveBeenCalled();
  });
  it("보내기 실패 시 상태/이력을 보존하고 도중 삭제한 업무를 복구하지 않는다", async () => {
    const id = item(); useWorkItemStore.getState().recordSend(id, { sessionId: "old" }); useWorkItemStore.getState().edit(id, { status: "todo" });
    api.sendWorkItem.mockRejectedValueOnce("work-send-cli-returned"); await startWork(id);
    expect(useWorkItemStore.getState().items[0]).toMatchObject({ status: "todo", sessionIds: ["old"], lastError: "work-send-cli-returned" });
    const pending = deferred<{ sessionId: string; submittedAt: number }>(); api.sendWorkItem.mockReturnValueOnce(pending.promise);
    const job = startWork(id); await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(2)); useWorkItemStore.getState().remove(id);
    pending.resolve({ sessionId: "s", submittedAt: 100 }); await job; expect(useWorkItemStore.getState().items).toEqual([]);
  });
  it("종료 대기는 확인창을 취소하고 진행 중인 보내기의 성공 기록을 기다린다", async () => {
    const id = item(); api.inspectWorkSendTarget.mockResolvedValueOnce({ ...shell, restartRequired: true });
    const job = startWork(id); await confirming(); await settleWorkSends(); await job; expect(restart).not.toHaveBeenCalled();
    const pending = deferred<{ sessionId: string; submittedAt: number }>(); api.sendWorkItem.mockReturnValueOnce(pending.promise);
    const send = startWork(id); await vi.waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
    let settled = false; const closing = settleWorkSends().then(() => { settled = true; }); await Promise.resolve(); expect(settled).toBe(false);
    pending.resolve({ sessionId: "s", submittedAt: 100 }); await Promise.all([send, closing]); expect(settled).toBe(true);
    expect(useWorkItemStore.getState().items[0].sessionIds).toEqual(["s"]);
  });
});


it("제목 없는 업무의 확인창은 본문 제목을 표시하고 전송은 빈 제목과 본문 전체를 유지한다", async () => {
  const id = item(); useWorkItemStore.getState().edit(id, { title: "" });
  api.inspectWorkSendTarget.mockResolvedValueOnce({ ...shell, restartRequired: true }).mockResolvedValueOnce(shell).mockResolvedValueOnce({ ...shell, sessionId: "new" });
  api.sendWorkItem.mockResolvedValueOnce({ sessionId: "new", submittedAt: 100 });
  const job = startWork(id); await confirming();
  expect(useWorkSendStore.getState().confirmation?.title).toBe("First Second");
  decideWorkSend(true); await job;
  expect(api.sendWorkItem).toHaveBeenCalledWith(expect.objectContaining({ title: "", body: "First\nSecond" }));
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  repoWorktreesClean: vi.fn(),
  repoWorktrees: vi.fn(),
  loadWorkItems: vi.fn(),
  saveWorkItems: vi.fn(),
}));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));

import { useRepoRegistry } from "../repoRegistryStore";
import { useWorkItemStore } from "../../workpanels/workItemStore";
import { useAppStore } from "../../store/appStore";
import { cleanRepoWorktrees, cleanReviewed, installWorktreeSweep, newlyDone, sweepAllWorktrees, sweepIntervalMs, useWorktreeCleanup } from "../worktreeSweep";
import { hasUnseen, useWorktreeReviewStore } from "../worktreeReviewStore";
import type { RepoWorktree } from "@shared/types";
import { outsideWorktree } from "../workPlace";

const initialWork = useWorkItemStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  api.repoWorktreesClean.mockResolvedValue({ removed: [], failed: [], remaining: [] });
  api.repoWorktrees.mockResolvedValue([]);
  useWorktreeReviewStore.getState().clear();
  useWorktreeCleanup.setState({ byRepo: {} });
  setMode("auto");
  api.saveWorkItems.mockResolvedValue(undefined);
  useRepoRegistry.setState({ repos: [
    { id: "r-1", key: "github.com/acme/app", name: "app", path: "/repo/app", kind: "remote", order: 0 },
    { id: "r-2", key: "folder:/notes", name: "notes", path: "/notes", kind: "folder", order: 1 },
  ] });
  useWorkItemStore.setState({ ...initialWork, loaded: true }, true);
});
afterEach(() => { vi.useRealTimers(); });

function setMode(mode: "ask" | "auto" | "off", minutes = 30) {
  useAppStore.setState((s) => ({ appSettings: { ...s.appSettings, worktreeSweepMode: mode, worktreeSweepMinutes: minutes } }));
}

const wt = (id: string, state: RepoWorktree["state"]): RepoWorktree => ({ id, path: `/repo/app/.worktrees/${id}`, state, ahead: 0, dirty: false, removableByHand: true });

describe("워크트리 정리 검토(확인받고 정리)", () => {
  beforeEach(() => setMode("ask"));

  it("주기는 5분~하루로 묶는다", () => {
    expect(sweepIntervalMs(30)).toBe(30 * 60 * 1000);
    expect(sweepIntervalMs(1)).toBe(5 * 60 * 1000);
    expect(sweepIntervalMs(99999)).toBe(24 * 60 * 60 * 1000);
    expect(sweepIntervalMs(Number.NaN)).toBe(30 * 60 * 1000);
  });

  it("검토는 지우지 않고 후보만 모으며, 다음 검토가 결과를 통째로 바꾼다", async () => {
    api.repoWorktrees.mockResolvedValueOnce([wt("a", "removable"), wt("b", "dirty"), wt("c", "missing")]);
    await sweepAllWorktrees();
    expect(api.repoWorktreesClean).not.toHaveBeenCalled();
    expect(useWorktreeReviewStore.getState().repos).toEqual([{ repoId: "r-1", name: "app", candidates: [wt("a", "removable"), wt("c", "missing")] }]);
    // 못 보고 지나간 결과는 다음 검토 때 지금 상태로 바뀐다.
    api.repoWorktrees.mockResolvedValueOnce([wt("a", "in-use"), wt("d", "removable")]);
    await sweepAllWorktrees();
    expect(useWorktreeReviewStore.getState().repos[0].candidates.map((w) => w.id)).toEqual(["d"]);
  });

  it("나중에는 지금 후보만 넘기고, 새 후보가 생기면 다시 알린다", async () => {
    api.repoWorktrees.mockResolvedValue([wt("a", "removable")]);
    await sweepAllWorktrees();
    const store = useWorktreeReviewStore.getState;
    expect(hasUnseen(store().repos, store().dismissed)).toBe(true);
    store().dismiss();
    await sweepAllWorktrees();
    expect(hasUnseen(store().repos, store().dismissed)).toBe(false);
    api.repoWorktrees.mockResolvedValue([wt("a", "removable"), wt("b", "removable")]);
    await sweepAllWorktrees();
    expect(hasUnseen(store().repos, store().dismissed)).toBe(true);
  });

  it("확인 창에서 고른 것만 지우고, 그사이 상태가 바뀐 것은 건너뜀으로 알린다", async () => {
    api.repoWorktrees.mockResolvedValueOnce([wt("a", "removable"), wt("b", "removable")]);
    await sweepAllWorktrees();
    api.repoWorktreesClean.mockResolvedValueOnce({ removed: ["a"], failed: [], remaining: [wt("b", "dirty")] });
    const picked = [{ repoId: "r-1", ids: ["a", "b"] }];
    const result = await cleanReviewed(picked);
    expect(api.repoWorktreesClean).toHaveBeenCalledWith("r-1", { ids: ["a", "b"] });
    expect(result).toEqual({ removed: 1, skipped: ["b"], failed: [] });
    await cleanReviewed(picked);
    expect(api.repoWorktreesClean).toHaveBeenCalledTimes(1);
  });

  it("같은 저장소의 개별 삭제와 검토 정리가 겹치지 않고, 늦은 검토가 후보를 되살리지 않는다", async () => {
    const stale = [wt("a", "removable")];
    api.repoWorktrees.mockResolvedValueOnce(stale);
    await sweepAllWorktrees();

    let finishReview!: (list: RepoWorktree[]) => void;
    api.repoWorktrees.mockReturnValueOnce(new Promise<RepoWorktree[]>((resolve) => { finishReview = resolve; }));
    const review = sweepAllWorktrees();
    api.repoWorktreesClean.mockResolvedValueOnce({ removed: ["a"], failed: [], remaining: [] });
    const clean = cleanRepoWorktrees("r-1", { only: "a", byHand: true });
    const duplicate = cleanReviewed([{ repoId: "r-1", ids: ["a"] }]);
    expect(cleanRepoWorktrees("r-1")).toBeUndefined();
    await clean;
    expect(await duplicate).toEqual({ removed: 0, skipped: ["a"], failed: [] });
    expect(api.repoWorktreesClean.mock.calls).toEqual([["r-1", { only: "a", byHand: true }]]);

    finishReview(stale);
    await review;
    expect(useWorktreeReviewStore.getState().repos).toEqual([]);
  });

  it("끔이면 검토도 정리도 하지 않는다", async () => {
    setMode("off");
    await sweepAllWorktrees();
    expect(api.repoWorktrees).not.toHaveBeenCalled();
    expect(api.repoWorktreesClean).not.toHaveBeenCalled();
  });

  it("설정한 주기로 검토한다", async () => {
    vi.useFakeTimers();
    setMode("ask", 10);
    const off = installWorktreeSweep();
    // 정리 검토 한 번 + 남은 작업 워크트리 검토 한 번(같은 시각·주기).
    await vi.advanceTimersByTimeAsync(60 * 1000);
    expect(api.repoWorktrees).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(api.repoWorktrees).toHaveBeenCalledTimes(4);
    expect(api.repoWorktreesClean).not.toHaveBeenCalled();
    off();
  });
});

describe("워크트리 자동 정리(바로 정리)", () => {
  it("완료로 바뀐 업무만 고른다(새로 생긴 업무·이미 완료는 빼고)", () => {
    expect(newlyDone(
      [{ id: "a", status: "review" }, { id: "b", status: "done" }, { id: "c", status: "todo" }],
      [{ id: "a", status: "done" }, { id: "b", status: "done" }, { id: "c", status: "todo" }, { id: "d", status: "done" }],
    )).toEqual(["a"]);
  });

  it("훑기는 git 저장소만 자동 규칙으로 부른다", async () => {
    await sweepAllWorktrees();
    expect(api.repoWorktreesClean).toHaveBeenCalledTimes(1);
    expect(api.repoWorktreesClean).toHaveBeenCalledWith("r-1", undefined);
  });

  it("업무가 완료되면 그 업무 워크트리를, 플랜 단계면 플랜 루트 워크트리를 본다. 시작 1분 뒤와 30분마다 훑는다", async () => {
    vi.useFakeTimers();
    const off = installWorktreeSweep();
    const store = useWorkItemStore.getState();
    const lone = store.add({ title: "lone", body: "", status: "review", repo: { key: "github.com/acme/app" } })!;
    const step = store.add({ title: "step", body: "", status: "in_progress" })!;
    const root = store.add({ title: "plan", body: "", status: "todo", plan: true, dependsOn: [step], repo: { key: "github.com/acme/app" } })!;
    useWorkItemStore.getState().edit(lone, { status: "done" });
    useWorkItemStore.getState().edit(step, { status: "done" });
    await vi.waitFor(() => expect(api.repoWorktreesClean).toHaveBeenCalledTimes(2));
    expect(api.repoWorktreesClean.mock.calls).toEqual([["r-1", { only: lone }], ["r-1", { only: root }]]);
    api.repoWorktreesClean.mockClear();
    await vi.advanceTimersByTimeAsync(60 * 1000);
    expect(api.repoWorktreesClean).toHaveBeenCalledWith("r-1", undefined);
    api.repoWorktreesClean.mockClear();
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    expect(api.repoWorktreesClean).toHaveBeenCalledTimes(1);
    off();
  });

  it("검토 배너 재시작 자리: 워크트리 안이면 저장소 폴더의 같은 하위 경로", () => {
    expect(outsideWorktree("/repo/app/.worktrees/t-1")).toBe("/repo/app");
    expect(outsideWorktree("/repo/app/.worktrees/t-1/web")).toBe("/repo/app/web");
    expect(outsideWorktree("C:\\dev\\app\\.worktrees\\t-1")).toBe("C:\\dev\\app");
    expect(outsideWorktree("/repo/app/web")).toBeUndefined();
  });
});

describe("남은 작업 워크트리 검토 주기", () => {
  it("정리를 꺼도 시작 1분 뒤와 주기마다 남은 작업을 찾는다", async () => {
    vi.useFakeTimers();
    setMode("off", 10);
    const off = installWorktreeSweep();
    await vi.advanceTimersByTimeAsync(60 * 1000);
    expect(api.repoWorktrees).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(api.repoWorktrees).toHaveBeenCalledTimes(2);
    expect(api.repoWorktreesClean).not.toHaveBeenCalled();
    off();
  });
});

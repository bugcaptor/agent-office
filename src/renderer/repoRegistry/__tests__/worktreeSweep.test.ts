import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  repoWorktreesClean: vi.fn(),
  loadWorkItems: vi.fn(),
  saveWorkItems: vi.fn(),
}));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));

import { useRepoRegistry } from "../repoRegistryStore";
import { useWorkItemStore } from "../../workpanels/workItemStore";
import { installWorktreeSweep, newlyDone, sweepAllWorktrees } from "../worktreeSweep";
import { outsideWorktree } from "../workPlace";

const initialWork = useWorkItemStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  api.repoWorktreesClean.mockResolvedValue({ removed: [], failed: [], remaining: [] });
  api.saveWorkItems.mockResolvedValue(undefined);
  useRepoRegistry.setState({ repos: [
    { id: "r-1", key: "github.com/acme/app", name: "app", path: "/repo/app", kind: "remote", order: 0 },
    { id: "r-2", key: "folder:/notes", name: "notes", path: "/notes", kind: "folder", order: 1 },
  ] });
  useWorkItemStore.setState({ ...initialWork, loaded: true }, true);
});
afterEach(() => { vi.useRealTimers(); });

describe("워크트리 자동 정리", () => {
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

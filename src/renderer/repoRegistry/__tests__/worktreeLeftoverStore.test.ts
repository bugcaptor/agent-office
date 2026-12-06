import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  worktreeLeavingWork: vi.fn(),
  repoWorktrees: vi.fn(),
}));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));

import { useAppStore } from "../../store/appStore";
import { useRepoRegistry } from "../repoRegistryStore";
import {
  confirmLeavingWorktree,
  decideLeave,
  hasUnseenLeftover,
  isLeftover,
  scanLeftoverWorktrees,
  sessionPaths,
  useWorktreeLeaveStore,
  useWorktreeLeftoverStore,
} from "../worktreeLeftoverStore";
import type { RepoWorktree, WorktreeWork } from "@shared/types";

const wt = (id: string, extra: Partial<RepoWorktree> = {}): RepoWorktree =>
  ({ id, path: `/repo/app/.worktrees/${id}`, state: "unmerged", ahead: 0, dirty: false, removableByHand: false, ...extra });
const work: WorktreeWork = { root: "/repo/app", path: "/repo/app/.worktrees/tab-t-1", id: "tab-t-1", branch: "office/tab-t-1", ahead: 2, dirty: true };

beforeEach(() => {
  vi.clearAllMocks();
  useWorktreeLeaveStore.setState({ pending: null });
  useWorktreeLeftoverStore.setState({ repos: [], checkedAt: null, dismissed: [] });
  useAppStore.setState((s) => ({
    sessions: { ...s.sessions, a: { ...s.sessions.a, status: "running", cwd: "/repo/app/.worktrees/tab-t-1" } as never },
    taskLabels: {},
  }));
});

describe("sessionPaths", () => {
  it("시작 폴더(홈 제외)와 지금 폴더를 중복 없이", () => {
    expect(sessionPaths({ cwd: "/r/.worktrees/x" }, "/r/.worktrees/x")).toEqual(["/r/.worktrees/x"]);
    expect(sessionPaths({ cwd: "/home/me", home: true }, "/r/.claude/worktrees/y")).toEqual(["/r/.claude/worktrees/y"]);
    expect(sessionPaths(undefined, undefined)).toEqual([]);
  });
});

describe("confirmLeavingWorktree", () => {
  it("남은 작업이 없으면 묻지 않고 진행", async () => {
    api.worktreeLeavingWork.mockResolvedValue([]);
    await expect(confirmLeavingWorktree("a", "/repo/app")).resolves.toBe(true);
    expect(api.worktreeLeavingWork).toHaveBeenCalledWith(["/repo/app/.worktrees/tab-t-1"], "/repo/app");
    expect(useWorktreeLeaveStore.getState().pending).toBeNull();
  });
  it("남은 작업이 있으면 확인 창 답을 따른다", async () => {
    api.worktreeLeavingWork.mockResolvedValue([work]);
    const asked = confirmLeavingWorktree("a", "/repo/app");
    await vi.waitFor(() => expect(useWorktreeLeaveStore.getState().pending?.works).toEqual([work]));
    decideLeave(false);
    await expect(asked).resolves.toBe(false);
    const again = confirmLeavingWorktree("a", undefined);
    await vi.waitFor(() => expect(useWorktreeLeaveStore.getState().pending).not.toBeNull());
    decideLeave(true);
    await expect(again).resolves.toBe(true);
  });
  it("워크트리 밖 세션은 네이티브를 부르지 않는다", async () => {
    useAppStore.setState((s) => ({ sessions: { ...s.sessions, a: { ...s.sessions.a, cwd: "/repo/app" } as never } }));
    await expect(confirmLeavingWorktree("a", undefined)).resolves.toBe(true);
    expect(api.worktreeLeavingWork).not.toHaveBeenCalled();
  });
  it("조회가 실패하면 막지 않는다", async () => {
    api.worktreeLeavingWork.mockRejectedValue(new Error("boom"));
    await expect(confirmLeavingWorktree("a", undefined)).resolves.toBe(true);
  });
});

describe("남은 작업 검토", () => {
  it("쓰는 세션이 없고 병합 안 된 커밋이나 변경이 있는 것만", () => {
    expect(isLeftover(wt("a", { ahead: 2 }))).toBe(true);
    expect(isLeftover(wt("b", { state: "dirty", dirty: true }))).toBe(true);
    expect(isLeftover(wt("c", { state: "in-use", ahead: 3, dirty: true }))).toBe(false);
    expect(isLeftover(wt("d", { state: "missing", ahead: 1 }))).toBe(false);
    expect(isLeftover(wt("e", { state: "removable" }))).toBe(false);
  });
  it("git 저장소만 보고, 나중에는 새로 생긴 것만 다시 알린다", async () => {
    useRepoRegistry.setState({ repos: [
      { id: "r-1", key: "github.com/acme/app", name: "app", path: "/repo/app", kind: "remote", order: 0 },
      { id: "r-2", key: "folder:/notes", name: "notes", path: "/notes", kind: "folder", order: 1 },
    ] });
    api.repoWorktrees.mockResolvedValue([wt("x", { ahead: 1 }), wt("y", { state: "in-use", ahead: 1 })]);
    await scanLeftoverWorktrees();
    expect(api.repoWorktrees).toHaveBeenCalledTimes(1);
    const s = useWorktreeLeftoverStore.getState();
    expect(s.repos.map((r) => r.worktrees.map((w) => w.id))).toEqual([["x"]]);
    expect(hasUnseenLeftover(s.repos, s.dismissed)).toBe(true);
    s.dismiss();
    await scanLeftoverWorktrees();
    let t = useWorktreeLeftoverStore.getState();
    expect(hasUnseenLeftover(t.repos, t.dismissed)).toBe(false);
    api.repoWorktrees.mockResolvedValue([wt("x", { ahead: 1 }), wt("z", { dirty: true, state: "dirty" })]);
    await scanLeftoverWorktrees();
    t = useWorktreeLeftoverStore.getState();
    expect(hasUnseenLeftover(t.repos, t.dismissed)).toBe(true);
  });
});

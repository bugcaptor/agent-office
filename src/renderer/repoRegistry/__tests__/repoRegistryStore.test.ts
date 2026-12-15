import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RepoEntry } from "@shared/types";

const api = vi.hoisted(() => ({
  repoList: vi.fn(),
  repoAdd: vi.fn(),
  repoRename: vi.fn(),
  repoSetWorktree: vi.fn(),
  repoSetNote: vi.fn(),
  repoRemove: vi.fn(),
  repoReorder: vi.fn(),
  repoMigrationNotice: vi.fn(),
}));
const notify = vi.hoisted(() => vi.fn());
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));
vi.mock("../../ipc/osNotify", () => ({ maybeSendOsNotification: notify }));

import { installRepoMigrationNotice, repoByKey, repoMigrationNotice, useRepoRegistry } from "../repoRegistryStore";

const entry = (id: string, order: number, key = `k-${id}`): RepoEntry => ({ id, key, name: id, path: `/w/${id}`, kind: "local", order });

beforeEach(() => {
  vi.clearAllMocks();
  useRepoRegistry.setState({ repos: [], loaded: false, error: null });
});

describe("repoRegistryStore", () => {
  it("loads in floor order and keeps it through add, rename, reorder and remove", async () => {
    api.repoList.mockResolvedValue([entry("b", 1), entry("a", 0)]);
    await useRepoRegistry.getState().load();
    expect(useRepoRegistry.getState().repos.map((r) => r.id)).toEqual(["a", "b"]);
    expect(useRepoRegistry.getState().loaded).toBe(true);

    api.repoAdd.mockResolvedValue(entry("c", 2));
    expect((await useRepoRegistry.getState().add("/w/c"))?.id).toBe("c");
    api.repoRename.mockResolvedValue({ ...entry("a", 0), name: "앱" });
    expect(await useRepoRegistry.getState().rename("a", "앱")).toBe(true);
    expect(useRepoRegistry.getState().repos[0].name).toBe("앱");
    api.repoSetWorktree.mockResolvedValue({ ...entry("a", 0), name: "앱", worktree: false });
    expect(await useRepoRegistry.getState().setWorktree("a", false)).toBe(true);
    expect(api.repoSetWorktree).toHaveBeenCalledWith("a", false);
    expect(useRepoRegistry.getState().repos[0].worktree).toBe(false);

    api.repoSetNote.mockResolvedValue({ ...entry("a", 0), name: "앱", note: "🕷️ 크롤링 전용" });
    expect(await useRepoRegistry.getState().setNote("a", "🕷️ 크롤링 전용")).toBe(true);
    expect(api.repoSetNote).toHaveBeenCalledWith("a", "🕷️ 크롤링 전용");
    expect(useRepoRegistry.getState().repos.map((r) => r.note)).toEqual(["🕷️ 크롤링 전용", undefined, undefined]);

    api.repoReorder.mockResolvedValue([entry("c", 0), entry("a", 1), entry("b", 2)]);
    expect(await useRepoRegistry.getState().reorder(["c", "a", "b"])).toBe(true);
    expect(useRepoRegistry.getState().repos.map((r) => r.id)).toEqual(["c", "a", "b"]);

    api.repoRemove.mockResolvedValue([entry("c", 0), entry("b", 2)]);
    expect(await useRepoRegistry.getState().remove("a")).toBe(true);
    expect(useRepoRegistry.getState().repos.map((r) => r.id)).toEqual(["c", "b"]);
    expect(repoByKey(useRepoRegistry.getState().repos, "k-b")?.id).toBe("b");
    expect(repoByKey(useRepoRegistry.getState().repos, undefined)).toBeUndefined();
  });

  it("keeps the list and records the error code when a change fails", async () => {
    useRepoRegistry.setState({ repos: [entry("a", 0)], loaded: true });
    api.repoAdd.mockRejectedValue("repo-exists");
    expect(await useRepoRegistry.getState().add("/w/a")).toBeUndefined();
    expect(useRepoRegistry.getState().error).toBe("repo-exists");
    expect(useRepoRegistry.getState().repos).toHaveLength(1);
  });

  it("notifies the migration summary once and stays quiet without one", async () => {
    const summary = { reposAdded: 2, characters: 3, missingFolders: 0, itemsRepoFilled: 5, itemsUnassigned: 4, assigneesKept: 1 };
    expect(repoMigrationNotice(summary).body).toContain("5");
    api.repoMigrationNotice.mockResolvedValueOnce(summary).mockResolvedValueOnce(null);
    await installRepoMigrationNotice();
    await installRepoMigrationNotice();
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

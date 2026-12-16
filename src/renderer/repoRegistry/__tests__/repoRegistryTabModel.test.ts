import { describe, expect, it } from "vitest";
import type { RepoEntry, WorkItem } from "@shared/types";
import { reorderedIds, repoUsage } from "../repoRegistryTabModel";
import { rankRepos } from "../repoSearch";

const entry = (id: string, name: string, order: number, extra: Partial<RepoEntry> = {}): RepoEntry => ({ id, key: `local:m:/${name}`, name, path: `/dev/${name}`, kind: "local", order, ...extra });

describe("reorderedIds", () => {
  it("대상 앞·뒤로 옮기고 그대로면 undefined", () => {
    expect(reorderedIds(["a", "b", "c"], "c", "a", false)).toEqual(["c", "a", "b"]);
    expect(reorderedIds(["a", "b", "c"], "a", "c", true)).toEqual(["b", "c", "a"]);
    expect(reorderedIds(["a", "b", "c"], "a", "b", false)).toBeUndefined();
    expect(reorderedIds(["a", "b"], "a", "a", true)).toBeUndefined();
    expect(reorderedIds(["a", "b"], "z", "a", true)).toBeUndefined();
  });
});

describe("repoUsage", () => {
  it("자기 저장소로 든 업무만, 끝나지 않은 것과 전부", () => {
    const repos = [entry("r1", "app", 0), entry("r2", "web", 1)];
    const w = (id: string, status: WorkItem["status"], repo?: WorkItem["repo"]): WorkItem => ({ id, title: id, body: "", status, order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, repo });
    const items = [w("1", "todo", { key: "local:m:/app" }), w("2", "done", { key: "local:m:/app" }), w("3", "todo", { key: "local:m:/web" }), w("4", "todo", { none: true }), w("5", "todo")];
    expect(repoUsage(repos[0], repos, items)).toEqual({ open: 1, all: 2 });
  });
});

describe("rankRepos", () => {
  const repos = [entry("r1", "agent-office", 0, { lastUsedAt: 5 }), entry("r2", "note-zeta", 1, { lastUsedAt: 9 }), entry("r3", "docs", 2, { path: "/dev/office-docs" })];
  it("빈 검색어는 최근 사용 순, 검색어는 이름 매치가 경로 매치보다 위", () => {
    expect(rankRepos(repos, "").map((r) => r.id)).toEqual(["r2", "r1", "r3"]);
    expect(rankRepos(repos, "office").map((r) => r.id)).toEqual(["r1", "r3"]);
    expect(rankRepos(repos, "zzz")).toEqual([]);
  });
  it("폴더가 없는 저장소는 최근에 썼거나 더 잘 맞아도 맨 뒤", () => {
    const gone = repos.map((r) => (r.id === "r2" || r.id === "r1" ? { ...r, folderMissing: true } : r));
    expect(rankRepos(gone, "").map((r) => r.id)).toEqual(["r3", "r2", "r1"]);
    expect(rankRepos(gone, "office").map((r) => r.id)).toEqual(["r3", "r1"]);
  });
});

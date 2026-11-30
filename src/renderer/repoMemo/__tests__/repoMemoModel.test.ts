import { describe, expect, it } from "vitest";
import type { RepoMemo } from "@shared/types";
import { blankDraft, checkDraft, draftFromContext, draftFromEntry, errorCode, saveRequest, staleOf } from "../repoMemoModel";

const repo = { key: "github.com/acme/app", name: "acme/app", kind: "remote" as const };
const memo: RepoMemo = {
  ...repo, enabled: true, client: false, online: true, rev: "r",
  context: { text: "now", updatedAt: "", updatedBy: "", rev: "c1" },
  entries: [{ id: "m-1", title: "t", summary: "s", body: "b", updatedAt: "", updatedBy: "", rev: "e1" }],
};

describe("repoMemoModel", () => {
  it("detects edits and deletions made elsewhere", () => {
    const d = draftFromEntry(memo, "m-1")!;
    expect(staleOf(memo, "e:m-1", d)).toBeNull();
    expect(staleOf({ ...memo, entries: [{ ...memo.entries[0], rev: "e2" }] }, "e:m-1", d)).toBe("edited");
    expect(staleOf({ ...memo, entries: [] }, "e:m-1", d)).toBe("deleted");
    const ctx = draftFromContext(memo);
    expect(staleOf(memo, "ctx", ctx)).toBeNull();
    expect(staleOf({ ...memo, context: null }, "ctx", ctx)).toBe("edited");
    expect(staleOf(memo, "new", blankDraft())).toBeNull();
  });

  it("builds write requests with the seen version", () => {
    const d = draftFromEntry(memo, "m-1")!;
    expect(saveRequest(repo, "e:m-1", { ...d, title: " t2 " }, null)).toEqual({ ...repo, op: "edit", id: "m-1", title: "t2", summary: "s", body: "b", base: "e1", force: false });
    expect(saveRequest(repo, "e:m-1", d, "edited")).toMatchObject({ op: "edit", force: true });
    expect(saveRequest(repo, "e:m-1", d, "deleted")).toEqual({ ...repo, op: "add", id: "m-1", title: "t", summary: "s", body: "b" });
    expect(saveRequest(repo, "new", { ...blankDraft(), title: "a", summary: "b" }, null)).toMatchObject({ op: "add", id: "", base: "" });
    expect(saveRequest(repo, "ctx", { ...draftFromContext(memo), text: "x" }, null)).toEqual({ ...repo, op: "context-set", text: "x", base: "c1", force: false });
  });

  it("checks title and summary", () => {
    expect(checkDraft({ ...blankDraft(), title: "a" })).toEqual({ key: "needTitle" });
    expect(checkDraft({ ...blankDraft(), title: "a".repeat(121), summary: "s" })).toEqual({ key: "titleTooLong", max: 120 });
    expect(checkDraft({ ...blankDraft(), title: "a", summary: "s" })).toBeNull();
    expect(errorCode(new Error("repo-memo-conflict: x"))).toBe("repo-memo-conflict");
  });
});

// src/renderer/labels/__tests__/worktreeTitle.test.ts
import { describe, expect, it } from "vitest";
import { worktreeNameMatches, worktreeTitleResolver } from "../worktreeTitle";

describe("worktreeNameMatches", () => {
  it("옛 이름(<id>)과 <슬러그>-<id>를 맞춘다 (Rust worktree_name_matches와 같다)", () => {
    expect(worktreeNameMatches("t-1", "t-1")).toBe(true);
    expect(worktreeNameMatches("taep-pyosi-t-1", "t-1")).toBe(true);
    expect(worktreeNameMatches("-t-1", "t-1")).toBe(false);
    expect(worktreeNameMatches("xt-1", "t-1")).toBe(false);
    expect(worktreeNameMatches("t-12", "t-1")).toBe(false);
    expect(worktreeNameMatches("t-1", "")).toBe(false);
  });
});

describe("worktreeTitleResolver", () => {
  const resolve = worktreeTitleResolver([
    { id: "t-1", title: "탭 표시", body: "" },
    { id: "a/b", title: "", body: "본문으로 만든 제목" },
  ]);
  it("업무 제목(없으면 본문 자동 제목)을 돌려준다", () => {
    expect(resolve("t-1")).toBe("탭 표시");
    expect(resolve("tab-label-t-1")).toBe("탭 표시");
    expect(resolve("x-a-b")).toBe("본문으로 만든 제목");
    expect(resolve("r-XCzOevGMOb")).toBeUndefined();
  });
});

// src/renderer/ipc/__tests__/sessionOpts.test.ts
//
// `sessionOptsFor`: 프로필(셸·시작 명령·성격) + 이번 생성의 시작 폴더 → createSession opts.
// 캐릭터에는 작업 폴더가 없다: 시작 폴더는 override로만 들어온다(없으면 백엔드가 홈에서 연다).
import { describe, expect, it } from "vitest";
import { sessionOptsFor } from "../sessionOpts";

describe("sessionOptsFor", () => {
  it("returns undefined when given no agent", () => {
    expect(sessionOptsFor(undefined)).toBeUndefined();
  });

  it("keeps a one-time cwd override even without a profile snapshot", () => {
    expect(sessionOptsFor(undefined, { cwd: "/observed/work" })).toEqual({
      cwd: "/observed/work",
    });
  });

  it("returns undefined when the agent has nothing to pass", () => {
    expect(sessionOptsFor({})).toBeUndefined();
  });

  it("ignores a legacy profile cwd (characters have no working folder)", () => {
    const legacy = { shell: "pwsh", cwd: "/old/profile" } as Parameters<typeof sessionOptsFor>[0];
    expect(sessionOptsFor(legacy)).toEqual({ shell: "pwsh" });
  });

  it("includes only shell when only shell is set", () => {
    expect(sessionOptsFor({ shell: "pwsh" })).toEqual({ shell: "pwsh" });
  });

  it("combines the start folder override with the profile shell", () => {
    expect(sessionOptsFor({ shell: "wsl" }, { cwd: "/a/b" })).toEqual({ cwd: "/a/b", shell: "wsl" });
  });

  it("includes only startupCommand when only startupCommand is set", () => {
    expect(sessionOptsFor({ startupCommand: "source ./init.sh" })).toEqual({
      startupCommand: "source ./init.sh",
    });
  });

  it("preserves a multiline personalityPrompt", () => {
    expect(sessionOptsFor({ personalityPrompt: "차분하게 답한다.\n항상 근거를 든다." })).toEqual({
      personalityPrompt: "차분하게 답한다.\n항상 근거를 든다.",
    });
  });

  it("omits empty-string shell/startupCommand and an empty cwd override (falsy)", () => {
    expect(sessionOptsFor({ shell: "", startupCommand: "" }, { cwd: "" })).toBeUndefined();
  });

  describe("startupCommand override (Claude 이어하기)", () => {
    it("override가 프로필 startupCommand를 대체하고 나머지 필드는 유지한다", () => {
      expect(
        sessionOptsFor(
          {
            name: "Compiler",
            role: "Platform",
            shell: "zsh",
            startupCommand: "source ./init.sh",
            personalityPrompt: "차분히",
          },
          { startupCommand: "claude --resume abc-123", cwd: "/work" },
        ),
      ).toEqual({
        agentName: "Compiler",
        agentRole: "Platform",
        cwd: "/work",
        shell: "zsh",
        startupCommand: "claude --resume abc-123",
        personalityPrompt: "차분히",
      });
    });

    it("프로필에 startupCommand가 없어도 override를 주입한다", () => {
      expect(sessionOptsFor({}, { startupCommand: "claude --resume x" })).toEqual({
        startupCommand: "claude --resume x",
      });
    });

    it("빈 override는 프로필 startupCommand로 폴백한다", () => {
      expect(
        sessionOptsFor({ startupCommand: "source ./init.sh" }, { startupCommand: "" }),
      ).toEqual({ startupCommand: "source ./init.sh" });
    });

    it("override가 undefined면 인자 하나짜리 호출과 동일하게 동작한다", () => {
      expect(sessionOptsFor({ shell: "zsh" }, undefined)).toEqual({ shell: "zsh" });
    });
  });

  it("includes the profile snapshot used by session event analysis", () => {
    expect(sessionOptsFor({ name: "Compiler", role: "Platform" })).toEqual({
      agentName: "Compiler",
      agentRole: "Platform",
    });
  });
});

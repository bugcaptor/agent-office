import { describe, expect, it } from "vitest";
import { fitText } from "../fitText";

describe("fitText", () => {
  it("맞으면 그대로, 넘으면 …를 붙여 줄인다", () => {
    expect(fitText("app", (t) => t.length <= 5)).toBe("app");
    expect(fitText("agent-office", (t) => t.length <= 6)).toBe("agent…");
  });

  it("여러 코드로 된 이모지를 반으로 자르지 않는다", () => {
    expect(fitText("👩‍💻🕷️🤖", (t) => t.length <= 9)).toBe("👩‍💻🕷️…");
    expect(fitText("👩‍💻🕷️🤖", (t) => t.length <= 8)).toBe("👩‍💻…");
  });

  it("한 글자도 안 맞으면 한 글자까지만 줄인다", () => {
    expect(fitText("abc", () => false)).toBe("a…");
  });
});

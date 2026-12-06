// src/renderer/store/__tests__/selectors.agentNotice.test.ts
import { describe, expect, it } from "vitest";
import { agentNotice } from "../selectors";

describe("agentNotice", () => {
  const n = (agentId: string, type: string) => ({ agentId, type });
  it("질문 알림·턴 답 대기는 응답 대기, 완료 알림만 있으면 완료, 알림(벨 제외)이 없으면 없음", () => {
    expect(agentNotice("a", [n("a", "done"), n("a", "question")], "idle")).toBe("waiting");
    expect(agentNotice("a", [n("a", "done")], "waiting")).toBe("waiting");
    expect(agentNotice("a", [n("a", "done"), n("b", "question")], "working")).toBe("done");
    expect(agentNotice("a", [n("a", "info"), n("b", "done")], "idle")).toBeUndefined();
  });
});

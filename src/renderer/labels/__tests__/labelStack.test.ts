// src/renderer/labels/__tests__/labelStack.test.ts
import { describe, expect, it } from "vitest";
import { stackLabels } from "../labelStack";

describe("stackLabels", () => {
  it("겹치지 않으면 그대로 둔다", () => {
    const y = stackLabels([{ id: "a", x: 0, y: 100, w: 50, h: 16 }, { id: "b", x: 60, y: 100, w: 50, h: 16 }]);
    expect([y.get("a"), y.get("b")]).toEqual([100, 100]);
  });

  it("옆 사람과 가로로 겹치면 오른쪽 것을 한 칸 위로 올린다", () => {
    const y = stackLabels([{ id: "b", x: 40, y: 100, w: 80, h: 16 }, { id: "a", x: 0, y: 100, w: 80, h: 16 }]);
    expect(y.get("a")).toBe(100);
    expect(y.get("b")).toBe(100 - 1 - 16);
  });

  it("셋이 겹치면 계단처럼 쌓고, 올린 자리에서도 겹치면 더 올린다", () => {
    const boxes = [0, 30, 60].map((x, i) => ({ id: `c${i}`, x, y: 200, w: 80, h: 14 }));
    const y = stackLabels(boxes);
    expect(y.get("c0")).toBe(200);
    expect(y.get("c1")).toBe(185);
    expect(y.get("c2")).toBe(170);
  });

  it("아래(앞) 층 이름표가 먼저 자리를 잡는다", () => {
    const y = stackLabels([{ id: "up", x: 0, y: 90, w: 80, h: 16 }, { id: "down", x: 10, y: 100, w: 80, h: 16 }]);
    expect(y.get("down")).toBe(100);
    expect(y.get("up")).toBe(100 - 1 - 16);
  });

  it("최대 칸 수를 넘으면 더 올리지 않는다", () => {
    const boxes = [0, 1, 2, 3, 4].map((i) => ({ id: `d${i}`, x: i, y: 100, w: 80, h: 10 }));
    const y = stackLabels(boxes, 0, 2);
    expect(Math.min(...y.values())).toBeGreaterThanOrEqual(80);
  });
});

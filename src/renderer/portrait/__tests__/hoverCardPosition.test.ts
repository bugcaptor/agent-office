// src/renderer/portrait/__tests__/hoverCardPosition.test.ts
import { describe, expect, it } from "vitest";
import { clampCardPosition, placeCardPosition } from "../AgentHoverCard";

// 뷰포트: 800x600 (앱 창 크기). 카드: 대략 200x172.
const VW = 800;
const VH = 600;
const MARGIN = 8;

describe("clampCardPosition", () => {
  it("fits as-is when there is room (no clamp)", () => {
    const p = clampCardPosition(100, 100, 200, 172, VW, VH, MARGIN);
    expect(p).toEqual({ x: 100, y: 100 });
  });

  it("clamps at the right edge", () => {
    // rawX + cardW(200) > VW(800) - margin(8) => 792 한계
    const p = clampCardPosition(750, 100, 200, 172, VW, VH, MARGIN);
    expect(p.x).toBeCloseTo(VW - 200 - MARGIN, 6); // 592
    expect(p.y).toBeCloseTo(100, 6);
  });

  it("clamps at the bottom edge", () => {
    const p = clampCardPosition(100, 550, 200, 172, VW, VH, MARGIN);
    expect(p.x).toBeCloseTo(100, 6);
    expect(p.y).toBeCloseTo(VH - 172 - MARGIN, 6); // 420
  });

  it("clamps both edges when hovering bottom-right", () => {
    const p = clampCardPosition(780, 570, 200, 172, VW, VH, MARGIN);
    expect(p.x).toBeCloseTo(VW - 200 - MARGIN, 6);
    expect(p.y).toBeCloseTo(VH - 172 - MARGIN, 6);
  });

  it("floors at margin when the card is larger than the viewport", () => {
    // 카드(900)가 뷰포트(800)보다 커서, 우측 한계가 margin보다 왼쪽에 위치 -> margin으로 바닥.
    const p = clampCardPosition(50, 50, 900, 700, VW, VH, MARGIN);
    expect(p.x).toBeCloseTo(MARGIN, 6);
    expect(p.y).toBeCloseTo(MARGIN, 6);
  });
});

describe("placeCardPosition", () => {
  it("기본(right)은 포인터 오른쪽 아래(+12, +12)에 놓인다", () => {
    const p = placeCardPosition(100, 100, 200, 172, VW, VH);
    expect(p).toEqual({ x: 112, y: 112 });
  });

  it("left는 기준점 왼쪽에 여백(12px)을 두고 세로 중앙을 맞춘다", () => {
    // 목록 왼쪽 경계 x=660, 항목 세로 중앙 y=400, 카드 200x172
    // 카드 left = 660 - 200 - 12 = 448 (카드 right = 648 -> 목록 왼쪽과 12px 간격)
    // 카드 top = 400 - 86 = 314
    const p = placeCardPosition(660, 400, 200, 172, VW, VH, "left");
    expect(p).toEqual({ x: 448, y: 314 });
    expect(p.x + 200).toBe(660 - 12);
  });

  it("left에서 하단/좌측 경계를 넘치면 뷰포트 안으로 clamp한다", () => {
    // 맨 아래 항목(y=560)이면 카드가 바닥(600 - 172 - 8 = 420)에 걸린다.
    const bottom = placeCardPosition(660, 560, 200, 172, VW, VH, "left");
    expect(bottom).toEqual({ x: 448, y: 420 });

    // 화면이 좁아 기준점 왼쪽에 자리가 모자라면 좌측 margin(8)에 걸린다.
    const narrow = placeCardPosition(150, 300, 200, 172, VW, VH, "left");
    expect(narrow.x).toBe(MARGIN);
  });
});

// src/renderer/office/gen/__tests__/spriteResample.test.ts
//
// S-적응 프리필터(이슈 #47)의 순수 코어 검증. detailCellSize의 D=min(N,16·S)
// 산식과, areaDownscalePremul의 area 평균·premultiplied alpha(프린지 방지)를
// 픽셀 단위로 못 박는다. DOM/Pixi 비의존이라 node 환경에서 결정적으로 돈다.
import { describe, expect, it } from "vitest";

import {
  detailCellSize,
  minimiDetailCellSize,
  MINIMI_CELL,
  areaDownscalePremul,
  type Rgba, fixedDetailCellSize, alphaThreshold } from "../spriteResample";

const rgba = (w: number, h: number, px: number[][]): Rgba => ({
  data: Uint8ClampedArray.from(px.flat()),
  width: w,
  height: h,
});

describe("detailCellSize", () => {
  it("D = min(N, 16·S)", () => {
    expect(detailCellSize(256, 3)).toBe(48); // 고해상 시트, 중간 창
    expect(detailCellSize(256, 1)).toBe(16); // 작은 창 → 강한 축소
    expect(detailCellSize(100, 2)).toBe(32);
    expect(detailCellSize(32, 4)).toBe(32); // 16·4=64 > N → 원본 유지(축소 안 함)
    expect(detailCellSize(16, 5)).toBe(16); // 절차 생성급 저해상은 항상 N
  });

  it("S는 정수로 반올림하고 최소 1로 클램프", () => {
    expect(detailCellSize(256, 2.4)).toBe(32); // round(2.4)=2 → 32
    expect(detailCellSize(256, 2.6)).toBe(48); // round(2.6)=3 → 48
    expect(detailCellSize(256, 0)).toBe(16); // max(1,·) → 16
  });

  it("apparentPx를 주면 그 겉보기 크기 기준으로 계산한다", () => {
    expect(detailCellSize(256, 3, MINIMI_CELL)).toBe(24); // 8·3
    expect(detailCellSize(16, 3, MINIMI_CELL)).toBe(16); // 8·3=24 > N → 원본 유지
  });
});

describe("minimiDetailCellSize", () => {
  it("D = min(N, 8·S) — 미니미 겉보기는 캐릭터의 절반", () => {
    expect(MINIMI_CELL).toBe(8);
    expect(minimiDetailCellSize(256, 3)).toBe(24);
    expect(minimiDetailCellSize(256, 1)).toBe(8);
    expect(minimiDetailCellSize(32, 8)).toBe(32); // 8·8=64 > N → 원본 유지
    expect(minimiDetailCellSize(16, 1)).toBe(8);
  });

  it("같은 N/S에서 캐릭터보다 항상 작거나 같은 해상도를 고른다", () => {
    for (const n of [16, 32, 64, 128, 256]) {
      for (const s of [1, 2, 3, 5]) {
        expect(minimiDetailCellSize(n, s)).toBeLessThanOrEqual(detailCellSize(n, s));
      }
    }
  });

  it("S는 정수로 반올림하고 최소 1로 클램프", () => {
    expect(minimiDetailCellSize(256, 2.4)).toBe(16); // round(2.4)=2 → 16
    expect(minimiDetailCellSize(256, 0)).toBe(8); // max(1,·) → 8
  });
});

describe("areaDownscalePremul", () => {
  it("단색 불투명 블록은 그대로 보존한다", () => {
    const src = rgba(2, 2, [
      [40, 80, 120, 255], [40, 80, 120, 255],
      [40, 80, 120, 255], [40, 80, 120, 255],
    ]);
    const out = areaDownscalePremul(src, 1, 1);
    expect([...out.data]).toEqual([40, 80, 120, 255]);
  });

  it("불투명 4픽셀의 area 평균을 낸다", () => {
    const src = rgba(2, 2, [
      [0, 0, 0, 255], [255, 255, 255, 255],
      [255, 255, 255, 255], [255, 255, 255, 255],
    ]);
    const out = areaDownscalePremul(src, 1, 1);
    // (0+255+255+255)/4 = 191.25 → ClampedArray 반올림 191
    expect([...out.data.slice(0, 3)]).toEqual([191, 191, 191]);
    expect(out.data[3]).toBe(255);
  });

  it("premultiplied alpha: 투명 텍셀의 RGB가 색 평균을 오염시키지 않는다", () => {
    // 불투명 빨강 + 완전 투명(검정). 나이브 평균이면 R=127로 프린지가 생기지만
    // premult면 색은 순수 빨강, 알파만 절반이어야 한다.
    const src = rgba(2, 1, [
      [255, 0, 0, 255], [0, 0, 0, 0],
    ]);
    const out = areaDownscalePremul(src, 1, 1);
    expect([...out.data.slice(0, 3)]).toEqual([255, 0, 0]); // 프린지 없음
    expect(out.data[3]).toBeGreaterThanOrEqual(127); // 알파 ≈ 50%
    expect(out.data[3]).toBeLessThanOrEqual(128);
  });

  it("부분 겹침(비정수 비율)도 가중 평균한다", () => {
    // 3→1 다운스케일: 세 텍셀을 동일 가중(각 1.0)으로 평균.
    const src = rgba(3, 1, [
      [0, 0, 0, 255], [90, 90, 90, 255], [180, 180, 180, 255],
    ]);
    const out = areaDownscalePremul(src, 1, 1);
    expect([...out.data.slice(0, 3)]).toEqual([90, 90, 90]); // (0+90+180)/3
    expect(out.data[3]).toBe(255);
  });

  it("완전 투명 영역은 색 0·알파 0으로 남긴다", () => {
    const src = rgba(2, 1, [
      [10, 20, 30, 0], [40, 50, 60, 0],
    ]);
    const out = areaDownscalePremul(src, 1, 1);
    expect([...out.data]).toEqual([0, 0, 0, 0]);
  });
});

describe("고정 밀도 프리필터(타워)", () => {
  it("목표 칸에 가장 가까운 정수 비율로 줄인다", () => {
    expect(fixedDetailCellSize(256, 64)).toBe(64);
    expect(fixedDetailCellSize(128, 64)).toBe(64);
    expect(fixedDetailCellSize(64, 64)).toBe(64);
    expect(fixedDetailCellSize(16, 64)).toBe(16);
    expect(fixedDetailCellSize(200, 64)).toBe(67);
  });

  it("반투명 문턱: 128 이상 불투명, 미만 투명", () => {
    const d = new Uint8ClampedArray([1, 2, 3, 127, 4, 5, 6, 128]);
    alphaThreshold(d);
    expect([d[3], d[7]]).toEqual([0, 255]);
  });
});

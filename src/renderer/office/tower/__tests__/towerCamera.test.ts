import { describe, expect, it } from "vitest";
import { ROOF_PX, towerCamera } from "../towerCamera";

describe("towerCamera", () => {
  it("다 들어가면 정수 배율로 가운데", () => {
    const c = towerCamera(1000, 1000, 320, 400, 0);
    expect(c.scale).toBe(2);
    expect(c.maxScroll).toBe(0);
    expect(c.x).toBe(180);
    expect(c.y).toBe(Math.floor((1000 - (400 + ROOF_PX) * 2) / 2) + ROOF_PX * 2);
  });

  it("높으면 배율 2로 그리고 맨 아래(로비)를 붙여 보인다", () => {
    const c = towerCamera(700, 600, 320, 900, 0);
    expect(c.scale).toBe(2);
    expect(c.y + 900 * 2).toBe(600);
    expect(c.maxScroll).toBe((900 + ROOF_PX) * 2 - 600);
  });

  it("굴림은 범위 안으로 자른다", () => {
    const c = towerCamera(700, 600, 320, 900, 99999);
    expect(c.scroll).toBe(c.maxScroll);
    expect(c.y).toBe(ROOF_PX * 2);
    expect(towerCamera(700, 600, 320, 900, -50).scroll).toBe(0);
  });

  it("폭이 좁으면 배율 1", () => {
    expect(towerCamera(400, 300, 320, 900, 0).scale).toBe(1);
  });
});

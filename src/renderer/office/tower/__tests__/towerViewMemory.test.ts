import { describe, expect, it } from "vitest";
import { TowerViewMemory, type ViewStorage } from "../towerViewMemory";

function fakeStorage(): ViewStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe("TowerViewMemory", () => {
  it("건물마다 따로 기억한다", () => {
    const m = new TowerViewMemory(fakeStorage());
    m.save("@here", { zoom: 3, fromBottom: 100 });
    m.save("d-1", { zoom: 0.5, fromBottom: 40 });
    expect(m.load("@here")).toEqual({ zoom: 3, fromBottom: 100 });
    expect(m.load("d-1")).toEqual({ zoom: 0.5, fromBottom: 40 });
    expect(m.load("d-2")).toBeNull();
  });

  it("망가진 값·저장소 오류·저장소 없음이면 기억 없이 동작한다", () => {
    const s = fakeStorage();
    s.data.set("agent-office.tower.view.@here", "{oops");
    expect(new TowerViewMemory(s).load("@here")).toBeNull();
    const broken: ViewStorage = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("full"); } };
    const m = new TowerViewMemory(broken);
    expect(() => m.save("@here", { zoom: 2, fromBottom: 0 })).not.toThrow();
    expect(m.load("@here")).toBeNull();
    expect(new TowerViewMemory(null).load("@here")).toBeNull();
  });
});

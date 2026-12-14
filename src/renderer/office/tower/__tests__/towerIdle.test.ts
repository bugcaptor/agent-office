import { describe, expect, it } from "vitest";
import { TowerIdleGate, buildingBusy, idleActivityKey, type IdleBuilding } from "../towerIdle";
import type { TowerCharacter, TowerRepo } from "../towerTypes";
import type { AgentProfile } from "../../types";

const repo = (id: string, state: TowerRepo["state"] = "idle", workers = 0): TowerRepo => ({ id, key: id, name: id, order: 0, state, workers, unread: 0 });
const char = (id: string, extra: Partial<TowerCharacter> = {}): TowerCharacter => ({
  id, profile: { id, name: id } as unknown as AgentProfile, atWork: false, waiting: false, ...extra,
});
const building = (repos: TowerRepo[], characters: TowerCharacter[]): IdleBuilding => ({ id: "@here", online: true, repos, characters });

function clock() {
  let t = 0;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

describe("buildingBusy", () => {
  it("턴이 도는 캐릭터나 작업 중 층이 있으면 바쁘다", () => {
    expect(buildingBusy(building([repo("a")], [char("p", { atWork: true })]))).toBe(false);
    expect(buildingBusy(building([repo("a")], [char("p", { atWork: true, working: true })]))).toBe(true);
    // 연동 머신 건물은 캐릭터에 working이 없어 층 상태로 본다.
    expect(buildingBusy(building([repo("a", "working", 1)], [char("p", { atWork: true })]))).toBe(true);
    // 답 대기만으로는 바쁘지 않다.
    expect(buildingBusy(building([repo("a", "human", 1)], [char("p", { waiting: true })]))).toBe(false);
  });
});

describe("idleActivityKey", () => {
  it("상태가 바뀌면 달라지고 이름·외형은 보지 않는다", () => {
    const a = building([repo("a")], [char("p")]);
    const renamed = building([{ ...repo("a"), name: "새 이름" }], [{ ...char("p"), profile: { id: "p", name: "q" } as unknown as AgentProfile }]);
    expect(idleActivityKey(renamed)).toBe(idleActivityKey(a));
    expect(idleActivityKey(building([repo("a")], [char("p", { atWork: true })]))).not.toBe(idleActivityKey(a));
    expect(idleActivityKey(building([repo("a")], [char("p", { repoKey: "a" })]))).not.toBe(idleActivityKey(a));
    expect(idleActivityKey(building([repo("a", "unread")], [char("p")]))).not.toBe(idleActivityKey(a));
  });
});

describe("TowerIdleGate", () => {
  it("꺼져 있으면 쉬지 않는다", () => {
    const c = clock();
    const g = new TowerIdleGate(c.now);
    c.advance(10 ** 9);
    expect(g.check(false)).toBe(false);
    expect(g.paused).toBe(false);
  });

  it("입력도 일도 없이 시간이 지나야 쉰다", () => {
    const c = clock();
    const g = new TowerIdleGate(c.now);
    g.setLimit(60_000);
    c.advance(59_999);
    expect(g.check(false)).toBe(false);
    g.touch();
    c.advance(59_999);
    expect(g.check(false)).toBe(false);
    c.advance(1);
    expect(g.check(false)).toBe(true);
    expect(g.paused).toBe(true);
    // 이미 쉬는 중이면 다시 알리지 않는다.
    expect(g.check(false)).toBe(false);
  });

  it("일하는 동안은 시계가 미뤄지고 일이 끝난 뒤부터 다시 센다", () => {
    const c = clock();
    const g = new TowerIdleGate(c.now);
    g.setLimit(60_000);
    c.advance(120_000);
    expect(g.check(true)).toBe(false);
    c.advance(30_000);
    expect(g.check(false)).toBe(false);
    c.advance(30_000);
    expect(g.check(false)).toBe(true);
  });

  it("입력만으로는 깨지 않고, 상태가 바뀌거나 단추를 누르면 깬다", () => {
    const c = clock();
    const g = new TowerIdleGate(c.now);
    g.observe("k1");
    g.setLimit(1000);
    c.advance(1000);
    expect(g.check(false)).toBe(true);
    g.touch();
    expect(g.paused).toBe(true);
    expect(g.observe("k1")).toBe(false);
    expect(g.paused).toBe(true);
    expect(g.observe("k2")).toBe(true);
    expect(g.paused).toBe(false);
    c.advance(1000);
    expect(g.check(false)).toBe(true);
    expect(g.wake()).toBe(true);
    expect(g.wake()).toBe(false);
  });

  it("처음 본 상태로는 깨지 않고, 끄면 쉬던 것도 깬다", () => {
    const c = clock();
    const g = new TowerIdleGate(c.now);
    g.setLimit(1000);
    c.advance(1000);
    expect(g.check(false)).toBe(true);
    expect(g.observe("first")).toBe(false);
    expect(g.paused).toBe(true);
    expect(g.setLimit(0)).toBe(true);
    expect(g.paused).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import {
  EMPTY_LOCAL_FLOORS,
  assignFloors,
  floorShape,
  localFloorKey,
  parseLocalFloor,
  parseRemoteFloor,
  remoteFloorKey,
  stepLocalFloors,
  type FloorCandidate,
  type LocalFloorInput,
} from "../floorAssignment";
import { OFFICE_MAP } from "../mapData";
import { SCENES } from "../../scenes/scenes";
import type { DeskTier } from "../deskAssignment";

// 8석 씬, 탕비실 8칸 → 정원 16.
const SHAPE = { desks: 8, capacity: 16 };

const people = (n: number, active = 0, prefix = "a"): FloorCandidate[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${String(i).padStart(2, "0")}`, tier: (i < active ? "active" : "idle") as DeskTier }));

/** 층마다 활성 ≤ 책상, 사람 ≤ 정원이고 모두 어느 층에 있다. */
function expectValid(plan: ReturnType<typeof assignFloors>, list: readonly FloorCandidate[], shape = SHAPE) {
  expect(plan.floorOf.size).toBe(list.length);
  for (let f = 1; f <= plan.count; f++) {
    const here = list.filter((c) => plan.floorOf.get(c.id) === f);
    expect(here.length).toBeLessThanOrEqual(shape.capacity);
    expect(here.filter((c) => c.tier === "active").length).toBeLessThanOrEqual(shape.desks);
  }
  for (const f of plan.floorOf.values()) expect(f).toBeGreaterThanOrEqual(1);
}

describe("floorShape", () => {
  it("정원 = 책상 수 + 탕비실의 걸을 수 있는 칸", () => {
    expect(floorShape(OFFICE_MAP)).toEqual({ desks: 8, capacity: 18 });
    expect(floorShape(SCENES.factory.map).desks).toBe(10);
    expect(floorShape(SCENES.zombie.map)).toEqual({ desks: 8, capacity: 16 });
  });
});

describe("assignFloors: 층 수", () => {
  it.each([
    [9, 0, 1],
    [16, 0, 1],
    [17, 0, 2],
    [25, 0, 2],
    [33, 0, 3],
    [10, 10, 2], // 활성 10명 > 책상 8
    [12, 8, 1],
    [16, 9, 2],
    [25, 17, 3],
  ])("%i명(활성 %i) → %i층", (n, active, floors) => {
    const list = people(n, active);
    const plan = assignFloors(SHAPE, list);
    expect(plan.count).toBe(floors);
    expectValid(plan, list);
  });

  it("빈 사무실도 1층", () => {
    expect(assignFloors(SHAPE, [])).toEqual({ count: 1, floorOf: new Map() });
  });

  it("1층부터 활성 캐릭터 우선으로 채운다", () => {
    const list = people(17, 10);
    const plan = assignFloors(SHAPE, list);
    const ground = list.filter((c) => plan.floorOf.get(c.id) === 1);
    expect(ground.filter((c) => c.tier === "active")).toHaveLength(8);
    expect(ground).toHaveLength(15); // 쉬는 7명도 모두 1층, 남는 활성 2명만 2층
  });

  it("입력 순서와 무관하다", () => {
    const list = people(20, 11);
    const a = assignFloors(SHAPE, list);
    const b = assignFloors(SHAPE, [...list].reverse());
    expect([...b.floorOf].sort()).toEqual([...a.floorOf].sort());
  });
});

describe("assignFloors: 직전 배정 유지", () => {
  it("직전 층을 지킨다 — 1층에 자리가 나도 위층 캐릭터가 내려오지 않는다", () => {
    const list = people(10, 10);
    const first = assignFloors(SHAPE, list);
    const up = list.filter((c) => first.floorOf.get(c.id) === 2).map((c) => c.id);
    expect(up).toHaveLength(2);
    // 1층의 하나가 쉬어도 층 수(활성 9 > 8)는 그대로고, 위층 캐릭터는 그대로 위층에 있다.
    const rested = list.map((c) => (c.id === "a00" ? { ...c, tier: "idle" as DeskTier } : c));
    const next = assignFloors(SHAPE, rested, first.floorOf);
    for (const id of up) expect(next.floorOf.get(id)).toBe(2);
    expect(next.floorOf.get("a00")).toBe(1);
  });

  it("책상이 넘쳐 올라가야 하면 가장 늦게 일을 시작한 활성 캐릭터가 올라간다", () => {
    const list = people(9, 8).map((c, i) => ({ ...c, since: i }));
    const before = assignFloors(SHAPE, list);
    expect(before.count).toBe(1);
    // 9번째(a08)가 일을 시작한다 — 시각이 가장 크다.
    const after = assignFloors(SHAPE, list.map((c) => (c.id === "a08" ? { ...c, tier: "active" as DeskTier, since: 100 } : c)), before.floorOf);
    expect(after.count).toBe(2);
    expect(after.floorOf.get("a08")).toBe(2);
    expect([...after.floorOf.values()].filter((f) => f === 2)).toHaveLength(1);
  });

  it("정원이 넘쳐 올라가야 하면 가장 오래 쉰 캐릭터가 올라간다", () => {
    const list = people(16, 0).map((c, i) => ({ ...c, since: 100 - i })); // a15가 가장 오래 쉬었다
    const before = assignFloors(SHAPE, list);
    const after = assignFloors(SHAPE, [...list, { id: "new", tier: "idle" as DeskTier, since: 200 }], before.floorOf);
    expect(after.count).toBe(2);
    // 새로 온 캐릭터는 직전 층이 없어 빈 층으로, 1층은 직전 그대로 꽉 차 있다.
    expect(after.floorOf.get("new")).toBe(2);
    // 활성 캐릭터가 들어와 1층에 자리가 필요하면 가장 오래 쉰 a15가 올라간다.
    const busy = assignFloors(SHAPE, [...list, { id: "boss", tier: "active" as DeskTier, since: 300 }], before.floorOf);
    expect(busy.floorOf.get("boss")).toBe(1);
    expect(busy.floorOf.get("a15")).toBe(2);
  });

  it("층이 줄면 없어진 층의 캐릭터가 아래층으로 내려온다", () => {
    const list = people(20, 0);
    const before = assignFloors(SHAPE, list);
    expect(before.count).toBe(2);
    const fewer = list.slice(0, 12);
    const after = assignFloors(SHAPE, fewer, before.floorOf);
    expect(after.count).toBe(1);
    for (const c of fewer) expect(after.floorOf.get(c.id)).toBe(1);
  });
});

describe("assignFloors: 지정석", () => {
  it("지정석 주인은 쉬어도 1층이고 1층 책상 하나를 쓴다", () => {
    const list: FloorCandidate[] = [
      ...people(8, 8),
      { id: "zz-owner", tier: "idle", assignedDeskIndex: 2 },
    ];
    const plan = assignFloors(SHAPE, list);
    expect(plan.floorOf.get("zz-owner")).toBe(1);
    expect(plan.count).toBe(2); // 활성 8명은 남은 책상 7개에 다 들어가지 않는다
    expect(list.filter((c) => c.tier === "active" && plan.floorOf.get(c.id) === 1)).toHaveLength(7);
  });

  it("같은 책상을 둘이 지정하면 id 순 선착 한 명만 1층에 고정된다", () => {
    const list: FloorCandidate[] = [
      { id: "b", tier: "idle", assignedDeskIndex: 1 },
      { id: "a", tier: "idle", assignedDeskIndex: 1 },
      ...people(16, 0, "x"),
    ];
    const plan = assignFloors(SHAPE, list);
    expect(plan.floorOf.get("a")).toBe(1);
    // b는 자동 쪽이라 정원(1층 15칸 남음)을 두고 다른 쉬는 캐릭터와 겨룬다.
    expectValid(plan, list);
  });
});

describe("층 키", () => {
  it("1층은 null, 2층부터 local:N", () => {
    expect(localFloorKey(1)).toBeNull();
    expect(localFloorKey(2)).toBe("local:2");
    expect(parseLocalFloor("local:3")).toBe(3);
    expect(parseLocalFloor(null)).toBeNull();
    expect(parseLocalFloor("local:1")).toBeNull();
    expect(parseLocalFloor("d-c0ffee00")).toBeNull();
    expect(parseLocalFloor("local:x")).toBeNull();
  });

  it("다른 머신은 1층이 기기 id, 2층부터 기기id#N", () => {
    expect(remoteFloorKey("d-c0ffee00", 1)).toBe("d-c0ffee00");
    expect(remoteFloorKey("d-c0ffee00", 3)).toBe("d-c0ffee00#3");
    expect(parseRemoteFloor("d-c0ffee00")).toEqual({ deviceId: "d-c0ffee00", n: 1 });
    expect(parseRemoteFloor("d-c0ffee00#3")).toEqual({ deviceId: "d-c0ffee00", n: 3 });
    expect(parseRemoteFloor("d-c0ffee00#1")).toEqual({ deviceId: "d-c0ffee00#1", n: 1 });
    expect(parseRemoteFloor(null)).toBeNull();
    expect(parseRemoteFloor("local:2")).toBeNull();
  });
});

describe("stepLocalFloors", () => {
  const input = (n: number, active: number): LocalFloorInput[] =>
    Array.from({ length: n }, (_, i) => ({ id: `c${String(i).padStart(2, "0")}`, tier: i < active ? "active" : "idle" }));

  it("하나씩 일을 시작하면 책상이 넘칠 때 마지막에 시작한 캐릭터만 2층으로 간다", () => {
    let state = stepLocalFloors(EMPTY_LOCAL_FLOORS, SHAPE, input(10, 0));
    expect(state.count).toBe(1);
    // c09부터 거꾸로 하나씩 일을 시작한다 — 아홉 번째로 시작한 c01이 2층으로.
    const tiers = new Map(input(10, 0).map((a) => [a.id, a.tier]));
    for (let i = 9; i >= 1; i--) {
      tiers.set(`c${String(i).padStart(2, "0")}`, "active");
      state = stepLocalFloors(state, SHAPE, [...tiers].map(([id, tier]) => ({ id, tier })));
    }
    expect(state.count).toBe(2);
    expect(state.floorOf.get("c01")).toBe(2);
    expect([...state.floorOf.values()].filter((f) => f === 2)).toHaveLength(1);
  });

  it("배정이 그대로면 floorOf 참조를 그대로 둔다", () => {
    const a = stepLocalFloors(EMPTY_LOCAL_FLOORS, SHAPE, input(5, 2));
    const b = stepLocalFloors(a, SHAPE, input(5, 2));
    expect(b.floorOf).toBe(a.floorOf);
    expect(b.clock).toBe(a.clock + 1);
  });
});

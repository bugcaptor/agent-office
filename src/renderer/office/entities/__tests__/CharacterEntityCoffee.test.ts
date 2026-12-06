// 저장소 타워 로비의 커피: 쉬는 캐릭터가 머신 앞에서 커피를 내리고(한 사람씩), 잔을 들고 돌아와 마신다. 일하러 가면 잔을 놓는다.
import { describe, expect, it } from "vitest";
import { CharacterEntity } from "../CharacterEntity";
import { makeTestCharacterAssets } from "./helpers";
import { TILE_SIZE } from "../../map/mapData";
import { buildTower } from "../../tower/towerLayout";
import { BREW_MS } from "../behaviorFsm";

const tower = buildTower({ repos: [{ id: "a", key: "k/a", name: "a", order: 0 }] });
const map = tower.map;
const spot = map.coffeeSpot!;
/** 산책 구간(16ms에 약 0.001)은 넘고 커피 구간 안인 난수 — 쉬면 곧장 커피를 내리러 간다. */
const COFFEE_RAND = () => 0.0012;

function run(e: CharacterEntity, until: () => boolean, maxMs = 120_000): void {
  for (let t = 0; t < maxMs && !until(); t += 16) e.update(16);
}

describe("CharacterEntity 커피", () => {
  it("타워 로비는 카운터 왼쪽에 머신 자리가 있다", () => {
    expect(spot.ty).toBe(map.breakRoom!.y);
    expect(spot.facing).toBe("right");
  });

  it("머신 앞에서 내리고 → 잔을 들고 탕비실로 → 몇 모금 마시면 잔이 없어진다", () => {
    const res = new Set<string>();
    const e = new CharacterEntity("ada", makeTestCharacterAssets(), null, map, COFFEE_RAND, res);
    run(e, () => e.behaviorState === "coffee");
    expect(e.behaviorState).toBe("coffee");
    expect(e.brewing).toBe(true);
    expect(Math.floor(e.root.x / TILE_SIZE)).toBe(spot.tx);
    expect(e.holdingCup).toBe(false);
    run(e, () => e.behaviorState !== "coffee", BREW_MS + 100);
    expect(e.holdingCup).toBe(true);
    run(e, () => e.behaviorState === "breakIdle");
    const room = map.breakRoom!;
    const tx = Math.floor(e.root.x / TILE_SIZE);
    expect(tx).toBeGreaterThanOrEqual(room.x);
    expect(tx).toBeLessThan(room.x + room.w);
    run(e, () => !e.holdingCup, 60_000);
    expect(e.holdingCup).toBe(false);
  });

  it("머신 자리는 한 사람씩", () => {
    const res = new Set<string>();
    const a = new CharacterEntity("a", makeTestCharacterAssets(), null, map, COFFEE_RAND, res);
    const b = new CharacterEntity("b", makeTestCharacterAssets(), null, map, COFFEE_RAND, res);
    for (let t = 0; t < 20_000; t += 16) {
      a.update(16);
      b.update(16);
      expect(a.brewing && b.brewing).toBe(false);
    }
  });

  it("일하러 가면 잔을 자리에 놓는다", () => {
    const res = new Set<string>();
    const e = new CharacterEntity("ada", makeTestCharacterAssets(), null, map, COFFEE_RAND, res);
    run(e, () => e.holdingCup);
    expect(e.holdingCup).toBe(true);
    e.setSeat(tower.floors.find((f) => f.id === "a")!.desks[0].seat);
    e.setSessionActive(true);
    run(e, () => e.behaviorState === "sitting");
    expect(e.behaviorState).toBe("sitting");
    expect(e.holdingCup).toBe(false);
  });
});

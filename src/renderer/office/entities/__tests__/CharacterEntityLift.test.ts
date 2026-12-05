// 층을 쌓은 맵(저장소 타워)에서 다른 층 책상으로 가는 길: 문 앞까지 걷고 → 기다리기 → 타기 → 내리기 → 자리. 엘리베이터가
// 없으면(동작 줄이기) 순간이동한다.
import { describe, expect, it } from "vitest";
import { CharacterEntity } from "../CharacterEntity";
import { makeTestCharacterAssets } from "./helpers";
import { TILE_SIZE } from "../../map/mapData";
import { Elevator } from "../../world/elevator";
import { bandAtPx, buildTower, LOBBY_ID } from "../../tower/towerLayout";
import type { BehaviorState } from "../behaviorFsm";

const tower = buildTower({ repos: [{ id: "a", key: "k/a", name: "a", order: 0 }, { id: "b", key: "k/b", name: "b", order: 1 }] });
const map = tower.map;
const seatOn = (floorId: string) => tower.floors.find((f) => f.id === floorId)!.desks[0].seat;
const makeLift = () => new Elevator({ stopY: map.elevator!.doorRows.map((r) => (r + 1) * TILE_SIZE), home: map.elevator!.home, maxTripMs: 1500 });
const bandOf = (floorId: string) => tower.floors.findIndex((f) => f.id === floorId);

function makeEntity(id = "ada"): CharacterEntity {
  // 책상 없이 로비 탕비실에서 시작.
  const e = new CharacterEntity(id, makeTestCharacterAssets(), null, map, () => 0.999);
  e.setSessionActive(true);
  return e;
}

describe("CharacterEntity 엘리베이터", () => {
  it("로비 → 저장소 층 책상: 기다리기 → 타기 → 내리기 → 앉기", () => {
    const lift = makeLift();
    const e = makeEntity();
    e.setLift(lift);
    expect(bandAtPx(map, e.root.y, TILE_SIZE)).toBe(bandOf(LOBBY_ID));
    e.setSeat(seatOn("b"));
    const seen: BehaviorState[] = [];
    for (let t = 0; t < 60_000 && e.behaviorState !== "sitting"; t += 16) {
      lift.update(16);
      e.update(16);
      if (seen[seen.length - 1] !== e.behaviorState) seen.push(e.behaviorState);
    }
    expect(seen).toEqual(["walking", "liftWait", "liftRide", "liftExit", "walking", "sitting"]);
    expect(bandAtPx(map, e.root.y, TILE_SIZE)).toBe(bandOf("b"));
    expect(lift.statusOf("ada")).toBeNull();
  });

  it("칸 안에서 목적지가 바뀌면 새 층에서 내린다", () => {
    const lift = makeLift();
    const e = makeEntity();
    e.setLift(lift);
    e.setSeat(seatOn("b"));
    let t = 0;
    for (; t < 60_000 && e.behaviorState !== "liftRide"; t += 16) {
      lift.update(16);
      e.update(16);
    }
    e.setSeat(seatOn("a"));
    for (; t < 120_000 && e.behaviorState !== "sitting"; t += 16) {
      lift.update(16);
      e.update(16);
    }
    expect(bandAtPx(map, e.root.y, TILE_SIZE)).toBe(bandOf("a"));
  });

  it("엘리베이터가 없으면 다른 층으로 순간이동", () => {
    const e = makeEntity();
    e.setSeat(seatOn("b"));
    e.update(16);
    expect(bandAtPx(map, e.root.y, TILE_SIZE)).toBe(bandOf("b"));
  });

  it("타는 중에 엘리베이터를 끄면 목적 층으로 옮긴다", () => {
    const lift = makeLift();
    const e = makeEntity();
    e.setLift(lift);
    e.setSeat(seatOn("b"));
    for (let t = 0; t < 60_000 && e.behaviorState !== "liftRide"; t += 16) {
      lift.update(16);
      e.update(16);
    }
    e.setLift(null);
    expect(e.behaviorState).toBe("walking");
    e.update(16);
    expect(bandAtPx(map, e.root.y, TILE_SIZE)).toBe(bandOf("b"));
    expect(lift.statusOf("ada")).toBeNull();
  });
});

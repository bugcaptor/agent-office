// src/renderer/office/world/__tests__/pathing.test.ts
//
// Tests for grid <-> pixel conversion,
// walkability checks and wander-target selection.
//
// `pickWanderTarget` takes an injected `rand: () => number` — tests supply
// deterministic sequences instead of Math.random, so both the "found a
// walkable tile" and "gave up after 12 tries, fell back to `near`" paths
// are exercised deterministically.

import { describe, expect, it } from "vitest";
import {
  isWalkable,
  overflowTiles,
  pickBreakTarget,
  pickOverflowTarget,
  pickWanderTarget,
  queueMarkerTile,
  tileCenterPx,
  tileKey,
} from "../pathing";
import { SCENES } from "../../scenes/scenes";
import { BOSS_DESK_RECT, BREAK_ROOM_RECT, OFFICE_MAP, QUEUE_SLOTS, Tile, TILE_SIZE, type OfficeMap } from "../../map/mapData";

const makeMap = (rows: string[]): OfficeMap => {
  const tiles = rows.map((row) =>
    [...row].map((ch) => (ch === "F" ? Tile.Floor : Tile.Wall)),
  );
  return { width: tiles[0].length, height: tiles.length, tiles, desks: [] };
};

describe("tileCenterPx", () => {
  it("converts a grid position to the pixel center of that tile", () => {
    expect(tileCenterPx({ tx: 0, ty: 0 })).toEqual({ x: TILE_SIZE / 2, y: TILE_SIZE / 2 });
    expect(tileCenterPx({ tx: 3, ty: 2 })).toEqual({
      x: 3 * TILE_SIZE + TILE_SIZE / 2,
      y: 2 * TILE_SIZE + TILE_SIZE / 2,
    });
  });
});

describe("isWalkable", () => {
  const m = makeMap(["WWW", "WFW", "WWW"]);

  it("is true only for Floor tiles inside bounds", () => {
    expect(isWalkable(m, 1, 1)).toBe(true);
  });

  it("is false for non-floor tiles (e.g. walls)", () => {
    expect(isWalkable(m, 0, 0)).toBe(false);
  });

  it("is false outside the map bounds in every direction", () => {
    expect(isWalkable(m, -1, 1)).toBe(false);
    expect(isWalkable(m, 1, -1)).toBe(false);
    expect(isWalkable(m, 3, 1)).toBe(false);
    expect(isWalkable(m, 1, 3)).toBe(false);
  });

  it("is true for Rug tiles too (a floor covering, not an obstacle)", () => {
    const withRug: OfficeMap = {
      width: 3,
      height: 3,
      tiles: [
        [Tile.Wall, Tile.Wall, Tile.Wall],
        [Tile.Wall, Tile.Rug, Tile.Wall],
        [Tile.Wall, Tile.Wall, Tile.Wall],
      ],
      desks: [],
    };
    expect(isWalkable(withRug, 1, 1)).toBe(true);
  });
});

describe("pickWanderTarget", () => {
  it("returns a walkable tile near the given position when one exists within the retry budget", () => {
    const m = makeMap(["WWWWW", "WFFFW", "WFFFW", "WFFFW", "WWWWW"]);
    // rand() * 2 - 1 == 0 -> offset 0 each axis -> stays at `near`, which is walkable.
    const rand = () => 0.5;
    const target = pickWanderTarget(m, { tx: 2, ty: 2 }, rand, 1);
    expect(isWalkable(m, target.tx, target.ty)).toBe(true);
  });

  it("falls back to the original position after exhausting the retry budget with no walkable candidate", () => {
    const m = makeMap(["WWW", "WFW", "WWW"]);
    // rand() * 2 - 1 == 1 -> offset == +radius each axis -> always lands out of
    // bounds / on a wall for this tiny map, every one of the 12 attempts.
    const rand = () => 1;
    const near = { tx: 1, ty: 1 };
    const target = pickWanderTarget(m, near, rand, 3);
    expect(target).toEqual(near);
  });

  it("stays within the requested radius of `near` when it succeeds", () => {
    const m = makeMap([
      "WWWWWWWWW",
      "WFFFFFFFW",
      "WFFFFFFFW",
      "WFFFFFFFW",
      "WFFFFFFFW",
      "WFFFFFFFW",
      "WFFFFFFFW",
      "WFFFFFFFW",
      "WWWWWWWWW",
    ]);
    const rand = () => 0.9; // offset -> round((0.9*2-1)*3) = round(2.4) = 2
    const near = { tx: 4, ty: 4 };
    const target = pickWanderTarget(m, near, rand, 3);
    expect(Math.abs(target.tx - near.tx)).toBeLessThanOrEqual(3);
    expect(Math.abs(target.ty - near.ty)).toBeLessThanOrEqual(3);
  });
});

describe("pickBreakTarget", () => {
  it("returns a pixel point whose tile lies inside BREAK_ROOM_RECT on the real office map", () => {
    const rand = () => 0.4; // deterministic mid-range pick
    const target = pickBreakTarget(OFFICE_MAP, rand);
    expect(target).not.toBeNull();
    const tx = Math.floor(target!.x / TILE_SIZE);
    const ty = Math.floor(target!.y / TILE_SIZE);
    expect(tx).toBeGreaterThanOrEqual(BREAK_ROOM_RECT.x);
    expect(tx).toBeLessThan(BREAK_ROOM_RECT.x + BREAK_ROOM_RECT.w);
    expect(ty).toBeGreaterThanOrEqual(BREAK_ROOM_RECT.y);
    expect(ty).toBeLessThan(BREAK_ROOM_RECT.y + BREAK_ROOM_RECT.h);
    expect(isWalkable(OFFICE_MAP, tx, ty)).toBe(true);
  });

  it("returns points covering the rect's tiles for a spread of rand() values", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const r = i / 20;
      const target = pickBreakTarget(OFFICE_MAP, () => r);
      expect(target).not.toBeNull();
      seen.add(`${Math.floor(target!.x / TILE_SIZE)},${Math.floor(target!.y / TILE_SIZE)}`);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it("skips tiles present in the occupied set and lands on a free one", () => {
    // First attempt draws (0, 0) -> (11, 10), which is occupied; second
    // attempt draws (0.2, 0) -> (12, 10), free -> returned.
    const occupied = new Set([tileKey(11, 10)]);
    const q = [0, 0, 0.2, 0];
    const rand = () => (q.length ? q.shift()! : 0.999);
    const target = pickBreakTarget(OFFICE_MAP, rand, occupied);
    expect(target).not.toBeNull();
    expect(Math.floor(target!.x / TILE_SIZE)).toBe(12);
    expect(Math.floor(target!.y / TILE_SIZE)).toBe(10);
  });

  it("returns null when every break-room tile is occupied", () => {
    const occupied = new Set<string>();
    for (let ty = BREAK_ROOM_RECT.y; ty < BREAK_ROOM_RECT.y + BREAK_ROOM_RECT.h; ty++) {
      for (let tx = BREAK_ROOM_RECT.x; tx < BREAK_ROOM_RECT.x + BREAK_ROOM_RECT.w; tx++) {
        occupied.add(tileKey(tx, ty));
      }
    }
    let i = 0;
    const rand = () => ((i += 7) % 20) / 20; // spread of values, all attempts hit occupied tiles
    expect(pickBreakTarget(OFFICE_MAP, rand, occupied)).toBeNull();
  });

  it("falls back to null when the rect has no walkable tile within the retry budget", () => {
    const allWalls: OfficeMap = {
      width: 5,
      height: 5,
      tiles: Array.from({ length: 5 }, () => Array(5).fill(Tile.Wall)),
      desks: [],
    };
    const rand = () => 0.5;
    expect(pickBreakTarget(allWalls, rand)).toBeNull();
  });
});

describe("pickBreakTarget: 거의 찬 탕비실", () => {
  it("무작위 시도가 다 빗나가도 남은 한 칸을 고른다", () => {
    const occupied = new Set<string>();
    for (let ty = BREAK_ROOM_RECT.y; ty < BREAK_ROOM_RECT.y + BREAK_ROOM_RECT.h; ty++) {
      for (let tx = BREAK_ROOM_RECT.x; tx < BREAK_ROOM_RECT.x + BREAK_ROOM_RECT.w; tx++) occupied.add(tileKey(tx, ty));
    }
    occupied.delete(tileKey(15, 11));
    const target = pickBreakTarget(OFFICE_MAP, () => 0, occupied); // 매번 (11, 10)을 뽑는다
    expect(target).toEqual(tileCenterPx({ tx: 15, ty: 11 }));
  });
});

describe("overflowTiles / pickOverflowTarget (탕비실 넘침)", () => {
  const rect = BREAK_ROOM_RECT;
  const inRect = (t: { tx: number; ty: number }) => t.tx >= rect.x && t.tx < rect.x + rect.w && t.ty >= rect.y && t.ty < rect.y + rect.h;

  it("탕비실 밖의 바닥·러그만 내고, 책상 의자·줄 슬롯·줄 끝 표지 칸·책상에 붙은 칸·회의실은 뺀다", () => {
    const tiles = overflowTiles(OFFICE_MAP);
    expect(tiles.length).toBeGreaterThan(10);
    const seats = new Set(OFFICE_MAP.desks.map((d) => tileKey(d.seat.tx, d.seat.ty)));
    const queue = new Set(QUEUE_SLOTS.map((q) => tileKey(q.tx, q.ty)));
    const marker = queueMarkerTile(QUEUE_SLOTS)!;
    const furniture = (tx: number, ty: number) => {
      const t = OFFICE_MAP.tiles[ty]?.[tx];
      return t === Tile.DeskTop || t === Tile.BossDesk;
    };
    for (const t of tiles) {
      const tile = OFFICE_MAP.tiles[t.ty][t.tx];
      expect([Tile.Floor, Tile.Rug]).toContain(tile);
      expect(inRect(t)).toBe(false);
      expect(seats.has(tileKey(t.tx, t.ty))).toBe(false);
      expect(queue.has(tileKey(t.tx, t.ty))).toBe(false);
      expect(t).not.toEqual(marker);
      expect([furniture(t.tx - 1, t.ty), furniture(t.tx + 1, t.ty), furniture(t.tx, t.ty - 1), furniture(t.tx, t.ty + 1)]).not.toContain(true);
    }
  });

  it("탕비실에서 가까운 순이다(첫 칸들은 탕비실에 붙어 있다)", () => {
    const tiles = overflowTiles(OFFICE_MAP);
    const dist = (t: { tx: number; ty: number }) =>
      Math.max(
        t.tx < rect.x ? rect.x - t.tx : Math.max(0, t.tx - (rect.x + rect.w - 1)),
        t.ty < rect.y ? rect.y - t.ty : Math.max(0, t.ty - (rect.y + rect.h - 1)),
      );
    const d = tiles.map(dist);
    expect(d).toEqual([...d].sort((a, b) => a - b));
    expect(d[0]).toBe(1);
  });

  it("모든 풍경에 넘침 칸이 탕비실 칸보다 많다(출근 인원이 책상 + 탕비실을 넘어도 설 곳이 있다)", () => {
    for (const scene of Object.values(SCENES)) {
      const m = scene.map;
      const r = m.breakRoom!;
      expect(overflowTiles(m).length, scene.id).toBeGreaterThan(r.w * r.h);
    }
  });

  it("예약된 칸은 건너뛰고, 가까운 빈 칸 몇 개 중에서 고른다", () => {
    const tiles = overflowTiles(OFFICE_MAP);
    const occupied = new Set([tileKey(tiles[0].tx, tiles[0].ty)]);
    expect(pickOverflowTarget(OFFICE_MAP, () => 0, occupied)).toEqual(tileCenterPx(tiles[1]));
    const far = pickOverflowTarget(OFFICE_MAP, () => 0.999, occupied)!;
    const idx = tiles.findIndex((t) => tileCenterPx(t).x === far.x && tileCenterPx(t).y === far.y);
    expect(idx).toBeGreaterThan(1);
    expect(idx).toBeLessThanOrEqual(6);
  });

  it("넘침 칸이 모두 예약되면 null", () => {
    const occupied = new Set(overflowTiles(OFFICE_MAP).map((t) => tileKey(t.tx, t.ty)));
    expect(pickOverflowTarget(OFFICE_MAP, () => 0.5, occupied)).toBeNull();
  });
});

describe("queueMarkerTile", () => {
  it("마지막 슬롯 다음 칸(줄이 뻗는 방향)", () => {
    expect(queueMarkerTile([{ tx: 16, ty: 8 }, { tx: 15, ty: 8 }])).toEqual({ tx: 14, ty: 8 });
    expect(queueMarkerTile([{ tx: 3, ty: 9 }, { tx: 4, ty: 9 }])).toEqual({ tx: 5, ty: 9 });
    expect(queueMarkerTile([])).toBeNull();
  });
});

describe("boss desk map data", () => {
  it("boss desk tiles are BossDesk and not walkable", () => {
    expect(BOSS_DESK_RECT).toEqual({ x: 17, y: 7, w: 1, h: 2 });
    for (let dy = 0; dy < BOSS_DESK_RECT.h; dy++) {
      for (let dx = 0; dx < BOSS_DESK_RECT.w; dx++) {
        const tx = BOSS_DESK_RECT.x + dx;
        const ty = BOSS_DESK_RECT.y + dy;
        expect(OFFICE_MAP.tiles[ty][tx]).toBe(Tile.BossDesk);
        expect(isWalkable(OFFICE_MAP, tx, ty)).toBe(false);
      }
    }
  });

  it("queue slots are exactly the spec coordinates, all walkable", () => {
    expect(QUEUE_SLOTS).toEqual([
      { tx: 16, ty: 8 }, { tx: 15, ty: 8 }, { tx: 14, ty: 8 }, { tx: 13, ty: 8 },
      { tx: 12, ty: 8 }, { tx: 11, ty: 8 }, { tx: 10, ty: 8 }, { tx: 9, ty: 8 },
    ]);
    for (const s of QUEUE_SLOTS) expect(isWalkable(OFFICE_MAP, s.tx, s.ty)).toBe(true);
  });

  it("break room rect no longer overlaps queue lane (tx16)", () => {
    expect(BREAK_ROOM_RECT).toEqual({ x: 11, y: 10, w: 5, h: 2 });
  });

  it("boss desk does not create an employee desk slot", () => {
    expect(OFFICE_MAP.desks).toHaveLength(8);
  });
});

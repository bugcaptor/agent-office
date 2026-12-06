// src/renderer/office/entities/__tests__/CharacterEntity.test.ts
//
// TDD for CharacterEntity: wires the FSM + pathing + character assets into a
// Pixi display object — seated placement, movement execution toward a
// target, sprite flip, manual frame-swap animation, click hit test, the
// exclamation overlay toggle, and (Phase B office redesign) session-active
// gating of the sit/break-room behavior plus the "..." thinking bubble.
//
// Only `rand: () => number` and `dt` (ms) drive time/randomness — no
// `Math.random`, no real timers.
//
// Two map fixtures are used:
// - `makeMap()`: a tiny 5x5 Wall/Floor map with no break-room tiles in
//   range of `BREAK_ROOM_RECT` (a module-level constant, independent of the
//   map passed in) — used for tests that don't need an actual walk to
//   resolve (construction, click, pending-pin, idle animation, clamp) and
//   for the defensive "no reachable break tile" fallback test.
// - `OFFICE_MAP` (the real map, from `map/mapData.ts`): used for tests that
//   exercise an actual sitting <-> break-room round trip, since
//   `pickBreakTarget` targets the real `BREAK_ROOM_RECT` coordinates, which
//   only exist on the real map.
//
// Real `Container`/`Sprite`/`Graphics` are used — they construct and mutate
// fine without a live Pixi `Application`/renderer. Textures come from
// `./helpers.ts`'s `BufferImageSource`-backed stand-ins.

import { describe, expect, it, vi } from "vitest";
import { Rectangle, type Sprite } from "pixi.js";

import { CharacterEntity, SEAT_SINK_PX } from "../CharacterEntity";
import { makeTestCharacterAssets } from "./helpers";
import { OFFICE_MAP, QUEUE_SLOTS, Tile, TILE_SIZE, type OfficeMap } from "../../map/mapData";
import { overflowTiles, tileCenterPx } from "../../world/pathing";

/** 5x5 map: Wall border, Floor interior (tx/ty in [1,3]). No break-room tiles reachable. */
const makeMap = (): OfficeMap => {
  const row = (chars: string) => [...chars].map((c) => (c === "W" ? Tile.Wall : Tile.Floor));
  const tiles = [row("WWWWW"), row("WFFFW"), row("WFFFW"), row("WFFFW"), row("WWWWW")];
  return { width: 5, height: 5, tiles, desks: [] };
};

const SEAT = { tx: 2, ty: 2 };

// A real desk seat on OFFICE_MAP (ty=2 row's first DeskTop pair -> seat above at ty=1).
const OFFICE_SEAT = { tx: 2, ty: 1 };

/** Pops values off a fixed queue; returns `fallback` once exhausted. */
const queueRand = (values: number[], fallback = 0.999): (() => number) => {
  const q = [...values];
  return () => (q.length ? q.shift()! : fallback);
};

const spriteOf = (e: CharacterEntity): Sprite => e.root.children[0] as Sprite;
const overlayRootOf = (e: CharacterEntity) => e.root.children[1];
const thinkOverlayRootOf = (e: CharacterEntity) => e.root.children[2];

/** `pointertap` is typed as requiring a `FederatedPointerEvent` payload; the
 * handler under test ignores it, so tests fire it as a plain untyped emitter
 * call instead of constructing a real federated event. */
const tap = (sprite: Sprite): boolean =>
  (sprite as unknown as { emit(event: string, ...args: unknown[]): boolean }).emit("pointertap");

describe("CharacterEntity: construction / seated placement", () => {
  it("places root at the seat's pixel center, feet sunk SEAT_SINK_PX below the seat tile so the desk (south) overlaps the legs, with zIndex = y", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0.5);
    const seatCenter = tileCenterPx(SEAT);
    expect(e.root.x).toBe(seatCenter.x);
    expect(e.root.y).toBe(seatCenter.y + TILE_SIZE / 2 + SEAT_SINK_PX);
    expect(e.root.zIndex).toBe(e.root.y);
  });

  it("anchors the sprite at feet-center (0.5, 1) and starts on the first idle frame", () => {
    const assets = makeTestCharacterAssets();
    const e = new CharacterEntity("agent-1", assets, SEAT, makeMap(), () => 0.5);
    const sprite = spriteOf(e);
    expect(sprite.anchor.x).toBe(0.5);
    expect(sprite.anchor.y).toBe(1);
    expect(sprite.texture).toBe(assets.idle[0]);
  });

  it("starts with the exclamation overlay and the thinking bubble hidden", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0.5);
    expect(overlayRootOf(e).visible).toBe(false);
    expect(thinkOverlayRootOf(e).visible).toBe(false);
  });

  it("makes the sprite interactive with a pointer cursor and an explicit hit area", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0.5);
    const sprite = spriteOf(e);
    expect(sprite.eventMode).toBe("static");
    expect(sprite.cursor).toBe("pointer");
    expect(sprite.hitArea).not.toBeNull();
  });

  it("sizes the hit area to cellSize=16 for procedural assets (legacy default, unchanged)", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0.5);
    const hitArea = spriteOf(e).hitArea as Rectangle;
    expect(hitArea).toEqual(new Rectangle(-8, -16, 16, 16));
  });

  it("sizes the hit area to the full local-space sprite (cellSize, not the apparent 16px) for a high-res custom sheet — Pixi hitArea is evaluated in local (pre-scale) coordinates, so sizing it to the apparent 16px would shrink the on-screen click/hover target to ~1x1px once `sprite.scale` = 16/cellSize is applied", () => {
    const assets = { ...makeTestCharacterAssets(), cellSize: 64 };
    const e = new CharacterEntity("agent-1", assets, SEAT, makeMap(), () => 0.5);
    const hitArea = spriteOf(e).hitArea as Rectangle;
    expect(hitArea).toEqual(new Rectangle(-32, -64, 64, 64));
  });

  it("스프라이트를 16/cellSize로 스케일해 겉보기 크기를 16px로 유지한다", () => {
    const assets = { ...makeTestCharacterAssets(), cellSize: 64 };
    const e = new CharacterEntity("agent-1", assets, SEAT, makeMap(), () => 0.5);
    const sprite = spriteOf(e);
    expect(sprite.scale.x).toBeCloseTo(16 / 64);
    expect(sprite.scale.y).toBeCloseTo(16 / 64);
  });
});

describe("CharacterEntity: click hit test", () => {
  it("invokes the onClicked callback with this entity's agentId on a pointertap", () => {
    const e = new CharacterEntity("agent-42", makeTestCharacterAssets(), SEAT, makeMap(), () => 0.5);
    const cb = vi.fn();
    e.onClicked(cb);
    tap(spriteOf(e));
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith("agent-42");
  });
});

describe("CharacterEntity: setPending / exclamation overlay", () => {
  it("shows the overlay on setPending(true) and hides it on setPending(false)", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0.5);
    e.setPending(true);
    expect(overlayRootOf(e).visible).toBe(true);
    e.setPending(false);
    expect(overlayRootOf(e).visible).toBe(false);
  });

  it("keeps the character sitting at its seat forever while a notification is pending, regardless of dt/rand", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0);
    const seatX = e.root.x;
    const seatY = e.root.y;
    e.setPending(true);
    e.update(20_000); // way past the linger time, and would otherwise leave for the break room
    e.update(20_000);
    expect(e.root.x).toBe(seatX);
    expect(e.root.y).toBe(seatY);
  });
});

describe("CharacterEntity: setSessionActive", () => {
  it("keeps the character sitting at its seat forever while the session is active, regardless of dt/rand", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0);
    const seatX = e.root.x;
    const seatY = e.root.y;
    e.setSessionActive(true);
    e.update(20_000); // way past the linger time
    e.update(20_000);
    expect(e.root.x).toBe(seatX);
    expect(e.root.y).toBe(seatY);
  });

  it("does not transition out of sitting before the linger time elapses, even once inactive", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0);
    const seatX = e.root.x;
    const seatY = e.root.y;
    e.update(100); // well under the linger time (2000ms)
    expect(e.root.x).toBe(seatX);
    expect(e.root.y).toBe(seatY);
  });

  it("restarts the linger from the moment the session deactivates — a long-seated character does not bolt instantly", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, OFFICE_MAP, () => 0.5);
    const seatX = e.root.x;
    const seatY = e.root.y;
    e.setSessionActive(true);
    e.update(60_000); // long focused session — stateTimer accrues way past the linger
    e.setSessionActive(false);
    e.update(100); // linger must restart from deactivation, not carry the accrued timer
    expect(e.root.x).toBe(seatX);
    expect(e.root.y).toBe(seatY);
    e.update(2001); // now past a fresh linger window -> heads to the break room
    e.update(1000);
    expect(e.root.x !== seatX || e.root.y !== seatY).toBe(true);
  });

  it("restarts the linger when a pending notification clears while seated and inactive", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, OFFICE_MAP, () => 0.5);
    const seatX = e.root.x;
    const seatY = e.root.y;
    e.setPending(true);
    e.update(60_000); // pinned by the pending notification
    e.setPending(false);
    e.update(100);
    expect(e.root.x).toBe(seatX);
    expect(e.root.y).toBe(seatY);
  });

  it("stays put if no break-room tile is reachable on this map (defensive fallback when pickBreakTarget fails)", () => {
    // makeMap()'s 5x5 grid has no tiles at BREAK_ROOM_RECT's real coordinates
    // -> pickBreakTarget always returns null on it.
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0.5);
    const seatX = e.root.x;
    const seatY = e.root.y;
    e.update(2001); // crosses the linger threshold -> requests a break target, but none is reachable
    expect(e.root.x).toBe(seatX);
    expect(e.root.y).toBe(seatY);
  });
});

describe("CharacterEntity: FSM + movement wiring (break-room round trip, OFFICE_MAP)", () => {
  it("walks to the break room once inactive past the linger, then returns to the seat once the session activates", () => {
    // rand sequence, solved by hand against stepBehavior/pickBreakTarget:
    //   [0.5] tick1 FSM ctx draw (unused: sitting's transition is deterministic).
    //   [0]   pickBreakTarget tx: floor(0*7) = 0 -> tx = rect.x + 0 = 11.
    //   [0]   pickBreakTarget ty: floor(0*2) = 0 -> ty = rect.y + 0 = 10.
    // (11,10) is Rug (walkable) -> first attempt succeeds, target = {tx:11, ty:10}.
    const rand = queueRand([0.5, 0, 0]);
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, rand);

    const seatPx = tileCenterPx(OFFICE_SEAT);
    const seatFeet = { x: seatPx.x, y: seatPx.y + TILE_SIZE / 2 + SEAT_SINK_PX };
    const breakPx = tileCenterPx({ tx: 11, ty: 10 });
    const breakFeet = { x: breakPx.x, y: breakPx.y + TILE_SIZE / 2 };

    // Tick 1: dt=8000ms both clears the 2000ms linger *and* covers the whole
    // seat->break-room hop distance in one step (28px/s * 8s >> the hop), so
    // the break leg both starts and arrives within this single update().
    e.update(8000);
    expect(e.root.x).toBe(breakFeet.x);
    expect(e.root.y).toBe(breakFeet.y);

    // Tick 2: activating the session while breakIdle requests an immediate,
    // deterministic return to the seat (no timeout/rand involved) — again
    // covered in one step by a large dt.
    e.setSessionActive(true);
    e.update(8000);
    expect(e.root.x).toBe(seatFeet.x);
    expect(e.root.y).toBe(seatFeet.y);
  });

  it("stays in the break room indefinitely while still inactive (no auto-return-by-timeout)", () => {
    const rand = queueRand([0.5, 0, 0], 0.999999); // arrive at break, then always-unfavorable stroll rand
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, rand);
    e.update(8000); // arrives at the break room, becomes breakIdle
    const breakX = e.root.x;
    const breakY = e.root.y;

    // NOTE: dt must stay modest here — the per-tick stroll probability
    // approaches 1 as dtMs grows (it's `1 - (1 - chance)^(dtMs/1000)`), so an
    // arbitrarily large dt would trigger the stroll no matter how close to 1
    // `rand` is. A few seconds keeps the probability comfortably below the
    // fallback rand (0.999999).
    e.update(3000); // several seconds idle, still inactive, unfavorable stroll rand
    expect(e.root.x).toBe(breakX);
    expect(e.root.y).toBe(breakY);
  });

  it("retargets to the seat if the session activates mid-stroll toward the break room, instead of finishing the stroll", () => {
    const rand = queueRand([0.5, 0, 0]); // tick1 ctx (unused) + pickBreakTarget tx=11, ty=10
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, rand);

    e.update(2001); // crosses the linger threshold with a *small* dt -> partial step toward the break target
    const seatFeetPx = tileCenterPx(OFFICE_SEAT);
    const seatFeet = { x: seatFeetPx.x, y: seatFeetPx.y + TILE_SIZE / 2 + SEAT_SINK_PX };
    expect(e.root.x).not.toBe(seatFeet.x); // moved away from the seat already

    e.setSessionActive(true);
    e.update(20_000); // large dt: whatever the (retargeted) target is, arrive at it this tick
    expect(e.root.x).toBe(seatFeet.x);
    expect(e.root.y).toBe(seatFeet.y);
  });

  it("sets scale.x to +1 (unflipped) while walking rightward toward the break room", () => {
    const rand = queueRand([0.5, 0, 0]); // pickBreakTarget -> (tx:11, ty:10), to the right of OFFICE_SEAT (tx:2)
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, rand);
    e.update(2001); // small dt: partial step, doesn't arrive
    expect(spriteOf(e).scale.x).toBe(1);
  });

  it("sets scale.x to -1 (flipped) while walking leftward back toward the seat", () => {
    const rand = queueRand([0.5, 0, 0]); // arrive at break in one large-dt tick
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, rand);
    e.update(8000); // arrives at the break room

    e.setSessionActive(true);
    e.update(16); // small dt: retarget to seat (to the left) + partial step
    expect(spriteOf(e).scale.x).toBe(-1);
  });

  it("고해상도(cellSize=64) 시트는 좌향 이동 시 x부호만 반전하고 배율은 유지한다", () => {
    const rand = queueRand([0.5, 0, 0]);
    const assets = { ...makeTestCharacterAssets(), cellSize: 64 };
    const e = new CharacterEntity("agent-1", assets, OFFICE_SEAT, OFFICE_MAP, rand);
    e.update(8000); // arrives at the break room
    e.setSessionActive(true);
    e.update(16); // 좌측(자리)으로 소폭 이동(도착 전)
    expect(spriteOf(e).scale.x).toBeCloseTo(-(16 / 64));
    expect(spriteOf(e).scale.y).toBeCloseTo(16 / 64);
  });
});

describe("CharacterEntity: break-room tile reservations (no overlap while resting)", () => {
  const feetOf = (t: { tx: number; ty: number }) => {
    const c = tileCenterPx(t);
    return { x: c.x, y: c.y + TILE_SIZE / 2 };
  };

  it("two characters sharing a reservation set never rest on the same tile, even with colliding rand streams", () => {
    const reservations = new Set<string>();
    // Both rand streams would pick (11, 10) first (pickBreakTarget draws 0, 0).
    const a = new CharacterEntity(
      "agent-a",
      makeTestCharacterAssets(),
      OFFICE_SEAT,
      OFFICE_MAP,
      queueRand([0.5, 0, 0]),
      reservations,
    );
    // b's first attempt (0, 0) -> (11, 10) is reserved by a; the retry draws
    // (0.2, 0) -> tx = 11 + floor(0.2 * 7) = 12 -> rests at (12, 10).
    const b = new CharacterEntity(
      "agent-b",
      makeTestCharacterAssets(),
      { tx: 3, ty: 3 },
      OFFICE_MAP,
      queueRand([0.5, 0, 0, 0.2, 0]),
      reservations,
    );
    a.update(8000); // linger + full walk in one large-dt tick -> rests at (11, 10)
    b.update(8000);
    expect({ x: a.root.x, y: a.root.y }).toEqual(feetOf({ tx: 11, ty: 10 }));
    expect({ x: b.root.x, y: b.root.y }).toEqual(feetOf({ tx: 12, ty: 10 }));
    expect(reservations).toEqual(new Set(["11,10", "12,10"]));
  });

  it("reserves the target tile as soon as it is picked (before arrival), so a walker also blocks it", () => {
    const reservations = new Set<string>();
    const e = new CharacterEntity(
      "agent-a",
      makeTestCharacterAssets(),
      OFFICE_SEAT,
      OFFICE_MAP,
      queueRand([0.5, 0, 0]),
      reservations,
    );
    e.update(2001); // crosses the linger with a small dt -> picked (11, 10), still walking
    expect(reservations.has("11,10")).toBe(true);
  });

  it("moves its reservation when strolling to another break-room tile", () => {
    const reservations = new Set<string>();
    // Tick 1: [0.5] ctx + [0, 0] pick -> rests at (11, 10).
    // Tick 2: [0] ctx draw < stroll probability for dt=8000 (~0.39) -> stroll;
    //         [0.2, 0] pick -> (12, 10) (own tile (11, 10) is excluded as reserved).
    const e = new CharacterEntity(
      "agent-a",
      makeTestCharacterAssets(),
      OFFICE_SEAT,
      OFFICE_MAP,
      queueRand([0.5, 0, 0, 0, 0.2, 0]),
      reservations,
    );
    e.update(8000);
    expect(reservations).toEqual(new Set(["11,10"]));
    e.update(8000);
    expect(reservations).toEqual(new Set(["12,10"]));
  });

  it("releases its break tile when heading back to the desk", () => {
    const reservations = new Set<string>();
    const e = new CharacterEntity(
      "agent-a",
      makeTestCharacterAssets(),
      OFFICE_SEAT,
      OFFICE_MAP,
      queueRand([0.5, 0, 0]),
      reservations,
    );
    e.update(8000); // rests at (11, 10)
    e.setSessionActive(true);
    e.update(8000); // returns to the seat
    expect(reservations.size).toBe(0);
  });

  it("releases its break tile on destroy", () => {
    const reservations = new Set<string>();
    const e = new CharacterEntity(
      "agent-a",
      makeTestCharacterAssets(),
      OFFICE_SEAT,
      OFFICE_MAP,
      queueRand([0.5, 0, 0]),
      reservations,
    );
    e.update(8000);
    expect(reservations.size).toBe(1);
    e.destroy();
    expect(reservations.size).toBe(0);
  });

  it("heads to an overflow floor tile next to the break room when every break-room tile is reserved", () => {
    const reservations = new Set<string>();
    for (let ty = 10; ty < 12; ty++) for (let tx = 11; tx < 16; tx++) reservations.add(`${tx},${ty}`);
    const e = new CharacterEntity(
      "agent-a",
      makeTestCharacterAssets(),
      OFFICE_SEAT,
      OFFICE_MAP,
      () => 0.4,
      reservations,
    );
    e.update(2001); // linger 끝 -> 넘침 칸을 골라 예약하고 걸어간다
    const mine = [...reservations].filter((k) => !/^1[1-5],1[01]$/.test(k));
    expect(mine).toHaveLength(1);
    const [tx, ty] = mine[0].split(",").map(Number);
    expect(overflowTiles(OFFICE_MAP)).toContainEqual({ tx, ty });
    e.update(20000);
    expect({ x: e.root.x, y: e.root.y }).toEqual(feetOf({ tx, ty }));
    expect(e.behaviorState).toBe("breakIdle");
  });

  it("stays seated (and retries later) when the break room and every overflow tile are reserved", () => {
    const reservations = new Set<string>();
    for (let ty = 10; ty < 12; ty++) for (let tx = 11; tx < 16; tx++) reservations.add(`${tx},${ty}`);
    for (const t of overflowTiles(OFFICE_MAP)) reservations.add(`${t.tx},${t.ty}`);
    const e = new CharacterEntity(
      "agent-a",
      makeTestCharacterAssets(),
      OFFICE_SEAT,
      OFFICE_MAP,
      () => 0.4,
      reservations,
    );
    const seatX = e.root.x;
    const seatY = e.root.y;
    e.update(8000); // wants a break, but there is nowhere free -> stays at its own (unique) seat
    expect(e.root.x).toBe(seatX);
    expect(e.root.y).toBe(seatY);
  });
});

describe("CharacterEntity: setSeat (책상 지정 변경)", () => {
  const feetOfSeat = (t: { tx: number; ty: number }) => {
    const c = tileCenterPx(t);
    return { x: c.x, y: c.y + TILE_SIZE / 2 + SEAT_SINK_PX };
  };

  it("walks to the new seat when reassigned while sitting", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, () => 0.999);
    e.setSessionActive(true); // 착석 고정
    const next = { tx: 6, ty: 1 }; // 두 번째 데스크 쌍의 좌석
    e.setSeat(next);
    e.update(8000); // 큰 dt: 한 틱에 도착
    expect({ x: e.root.x, y: e.root.y }).toEqual(feetOfSeat(next));
  });

  it("is a no-op when reassigned to the same tile", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, () => 0.999);
    e.setSessionActive(true);
    const before = { x: e.root.x, y: e.root.y };
    e.setSeat({ ...OFFICE_SEAT });
    e.update(16);
    expect({ x: e.root.x, y: e.root.y }).toEqual(before);
  });

  it("keeps resting in the break room on reassignment, then returns to the NEW seat when the session activates", () => {
    const rand = queueRand([0.5, 0, 0], 0.999999); // 탕비실 (11,10) 도착 후 산책 없음
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, rand);
    e.update(8000); // 탕비실 도착(breakIdle)
    const restPos = { x: e.root.x, y: e.root.y };

    const next = { tx: 6, ty: 1 };
    e.setSeat(next);
    e.update(1000); // 여전히 휴식 중 — 움직이지 않는다
    expect({ x: e.root.x, y: e.root.y }).toEqual(restPos);

    e.setSessionActive(true);
    e.update(20_000); // 복귀는 새 좌석으로
    expect({ x: e.root.x, y: e.root.y }).toEqual(feetOfSeat(next));
  });

  it("retargets mid-walk when reassigned while returning to the seat", () => {
    const rand = queueRand([0.5, 0, 0]);
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, rand);
    e.update(8000); // 탕비실 도착
    e.setSessionActive(true);
    e.update(16); // 원래 좌석으로 복귀 시작(도착 전)
    const next = { tx: 6, ty: 1 };
    e.setSeat(next);
    e.update(20_000);
    expect({ x: e.root.x, y: e.root.y }).toEqual(feetOfSeat(next));
  });
});

describe("CharacterEntity: boss desk queueing (setQueueSlot)", () => {
  const feetOfQueue = (t: { tx: number; ty: number }) => {
    const c = tileCenterPx(t);
    return { x: c.x, y: c.y + TILE_SIZE / 2 };
  };
  const feetOfSeat = (t: { tx: number; ty: number }) => {
    const c = tileCenterPx(t);
    return { x: c.x, y: c.y + TILE_SIZE / 2 + SEAT_SINK_PX };
  };

  it("setQueueSlot(0): walks to queue slot 0 and arrives queueing", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, () => 0.5);
    e.setPending(true);
    e.setQueueSlot(0);
    e.update(20_000); // large dt: covers the whole hop in one tick
    const t = feetOfQueue(QUEUE_SLOTS[0]);
    expect(e.root.x).toBe(t.x);
    expect(e.root.y).toBe(t.y);
  });

  it("queue pull: while queueing at slot 1, setQueueSlot(0) walks to the new (closer) slot", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, () => 0.5);
    e.setPending(true);
    e.setQueueSlot(1);
    e.update(20_000);
    e.setQueueSlot(0);
    e.update(20_000);
    const t = feetOfQueue(QUEUE_SLOTS[0]);
    expect(e.root.x).toBe(t.x);
    expect(e.root.y).toBe(t.y);
  });

  it("setQueueSlot(null): returns to its own seat and sits", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, () => 0.5);
    e.setPending(true);
    e.setQueueSlot(0);
    e.update(20_000);
    e.setPending(false);
    e.setQueueSlot(null);
    e.update(20_000);
    const p = feetOfSeat(OFFICE_SEAT);
    expect(e.root.x).toBe(p.x);
    expect(e.root.y).toBe(p.y);
  });

  it("mid-walk toward the queue slot: clearing the slot retargets immediately to the seat instead of finishing the walk", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, () => 0.5);
    e.setPending(true);
    e.setQueueSlot(0);
    e.update(16); // one small step, not arrived yet
    e.setPending(false);
    e.setQueueSlot(null);
    e.update(20_000);
    const p = feetOfSeat(OFFICE_SEAT);
    expect(e.root.x).toBe(p.x);
    expect(e.root.y).toBe(p.y);
  });

  it("setQueueSlot with the same slot is a no-op (does not reset an in-progress walk)", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, () => 0.5);
    e.setPending(true);
    e.setQueueSlot(0);
    e.update(16); // partial step toward the slot
    const midX = e.root.x;
    const midY = e.root.y;
    e.setQueueSlot(0);
    expect(e.root.x).toBe(midX);
    expect(e.root.y).toBe(midY);
  });
});

describe("CharacterEntity: idle animation", () => {
  it("swaps between the two idle frames over time while stationary", () => {
    const assets = makeTestCharacterAssets();
    const e = new CharacterEntity("agent-1", assets, SEAT, makeMap(), () => 0.999);
    expect(spriteOf(e).texture).toBe(assets.idle[0]);
    e.update(500); // > ANIM_IDLE_MS (480ms), well under the linger time -> keeps sitting
    expect(spriteOf(e).texture).toBe(assets.idle[1]);
    e.update(500);
    expect(spriteOf(e).texture).toBe(assets.idle[0]);
  });
});

describe("CharacterEntity: '...' thinking bubble", () => {
  it("stays hidden while sitting but the session is inactive", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0.5);
    e.update(100);
    expect(thinkOverlayRootOf(e).visible).toBe(false);
  });

  it("stays hidden while a notification is pending, even if the session is active", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0);
    e.setSessionActive(true);
    e.setPending(true);
    e.update(10_000);
    expect(thinkOverlayRootOf(e).visible).toBe(false);
  });

  // "…" 차례에 가끔 일하는 기분 이모지가 대신 뜬다 — 주기는 같으니 둘 중 하나가 떠 있는지를 본다.
  const headMarkOf = (e: CharacterEntity): boolean => thinkOverlayRootOf(e).visible || e.emote !== null;

  it("sometimes shows a working mood emoji instead of the dots (same slot, same cadence, never both)", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0);
    e.setSessionActive(true);
    let dots = 0;
    let emojis = 0;
    for (let i = 0; i < 40; i++) {
      e.update(4000); // hidden -> visible
      if (thinkOverlayRootOf(e).visible) dots++;
      if (e.emote !== null) emojis++;
      expect(thinkOverlayRootOf(e).visible && e.emote !== null).toBe(false);
      e.update(2000); // visible -> hidden
    }
    expect(dots).toBeGreaterThan(0);
    expect(emojis).toBeGreaterThan(0);
  });

  it("cycles hidden -> visible -> hidden on a dt-accumulator cadence while sitting+active+idle", () => {
    // rand = 0 always -> every duration roll resolves to its MIN
    // (THINK_HIDDEN_MIN_MS=4000, THINK_VISIBLE_MIN_MS=2000).
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0);
    e.setSessionActive(true);

    e.update(1000); // hidden phase timer: 1000 < 4000
    expect(headMarkOf(e)).toBe(false);

    e.update(3000); // hidden phase timer: 4000 >= 4000 -> flips to visible, rolls a 2000ms visible duration
    expect(headMarkOf(e)).toBe(true);

    e.update(1999); // visible phase timer: 1999 < 2000
    expect(headMarkOf(e)).toBe(true);

    e.update(1); // visible phase timer: 2000 >= 2000 -> flips back to hidden
    expect(headMarkOf(e)).toBe(false);
  });

  it("hides immediately (mid-visible-phase) once a notification becomes pending", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0);
    e.setSessionActive(true);
    e.update(1000);
    e.update(3000); // now visible
    expect(headMarkOf(e)).toBe(true);

    e.setPending(true);
    expect(headMarkOf(e)).toBe(false); // instant, even before the next update()
    e.update(1);
    expect(headMarkOf(e)).toBe(false);
  });
});

describe("CharacterEntity: defensive out-of-bounds clamp", () => {
  it("clamps the root position back into [0, mapPx] on the next update() if something pushed it out of bounds", () => {
    const map = makeMap(); // 5x5 tiles @ TILE_SIZE -> map is 80x80px
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, map, () => 0.999);
    const mapPxW = map.width * TILE_SIZE;

    // Simulate whatever camera/movement bug shoved the character way outside
    // the map rect, then let a (possibly zero-dt) update run.
    e.root.position.set(mapPxW + 500, -500);
    e.update(0);

    expect(e.root.x).toBe(mapPxW);
    expect(e.root.y).toBe(0);
  });

  it("leaves an in-bounds position untouched", () => {
    const map = makeMap();
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, map, () => 0.999);
    const seatX = e.root.x;
    const seatY = e.root.y;
    e.update(0);
    expect(e.root.x).toBe(seatX);
    expect(e.root.y).toBe(seatY);
  });
});

describe("CharacterEntity: setSubagentCount / mini overlay", () => {
  // 미니 오버레이 루트는 생성 순서상 마지막 자식(children[3]); 그 안의 보이는 Sprite 수를 센다.
  const miniVisible = (e: CharacterEntity): number => {
    const mini = e.root.children[3] as unknown as { children: { visible: boolean }[] };
    return mini.children.filter((s) => s.visible).length;
  };

  it("setSubagentCount가 미니 표시 수를 바꾸고(0~3 캡) update/destroy가 안전하다", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0.5);
    expect(miniVisible(e)).toBe(0); // 초기 0
    e.setSubagentCount(2);
    expect(miniVisible(e)).toBe(2);
    e.setSubagentCount(9);
    expect(miniVisible(e)).toBe(3); // 3 캡
    e.update(16); // 예외 없이 bob 갱신
    e.setSubagentCount(0);
    expect(miniVisible(e)).toBe(0);
    e.destroy(); // 미니까지 정리, 예외 없음
  });

  it("showDeskDoll은 일하러 와서 책상에 앉아 있고 서브에이전트가 0일 때만 true다", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0.5);
    // 세션 비활성이면 앉아 있더라도 인형을 올리지 않는다
    expect(e.showDeskDoll).toBe(false);

    e.setSessionActive(true);
    expect(e.showDeskDoll).toBe(true);

    // 서브에이전트가 생기면 인형을 숨기고, 다시 0이 되면 올린다
    e.setSubagentCount(1);
    expect(e.showDeskDoll).toBe(false);
    e.setSubagentCount(0);
    expect(e.showDeskDoll).toBe(true);

    // 책상을 잃고 떠나면 인형을 숨긴다
    e.setSeat(null);
    expect(e.showDeskDoll).toBe(false);
    e.destroy();
  });
});

describe("CharacterEntity: 커스텀 미니미", () => {
  /** 미니 오버레이의 첫 스프라이트(모든 미니가 같은 텍스처/배율을 공유한다). */
  const firstMini = (e: CharacterEntity): Sprite => {
    const mini = e.root.children[3] as unknown as { children: Sprite[] };
    return mini.children[0];
  };

  /** 미니미 전용 가짜 에셋. 텍스처는 매번 새로 만들어 부모 idle0과 구분된다. */
  const makeMinimi = () => ({
    texture: makeTestCharacterAssets().frames.walk1,
    scale: 0.25,
    cellSize: 32,
    dispose: vi.fn(),
  });

  it("미주입이면 현행대로 부모 idle0 축소판을 쓴다", () => {
    const assets = makeTestCharacterAssets();
    const e = new CharacterEntity("agent-1", assets, SEAT, makeMap(), () => 0.5);
    expect(firstMini(e).texture).toBe(assets.idle[0]);
    expect(e.minimiCellSize).toBeNull();
  });

  it("주입하면 미니미 전용 텍스처/배율을 쓴다(부모 배율과 무관)", () => {
    const minimi = makeMinimi();
    const e = new CharacterEntity(
      "agent-1",
      makeTestCharacterAssets(),
      SEAT,
      makeMap(),
      () => 0.5,
      undefined,
      minimi,
    );
    expect(firstMini(e).texture).toBe(minimi.texture);
    expect(firstMini(e).scale.x).toBeCloseTo(0.25);
    expect(e.minimiCellSize).toBe(32);
  });

  it("replaceAssets(부모 시트 교체)가 커스텀 미니미를 덮어쓰지 않는다", () => {
    const minimi = makeMinimi();
    const e = new CharacterEntity(
      "agent-1",
      makeTestCharacterAssets(),
      SEAT,
      makeMap(),
      () => 0.5,
      undefined,
      minimi,
    );
    e.replaceAssets(makeTestCharacterAssets());
    expect(firstMini(e).texture).toBe(minimi.texture);
    expect(firstMini(e).scale.x).toBeCloseTo(0.25);
  });

  it("replaceMinimi는 이전 에셋을 해제하고 새 텍스처로 바꾼다", () => {
    const first = makeMinimi();
    const e = new CharacterEntity(
      "agent-1",
      makeTestCharacterAssets(),
      SEAT,
      makeMap(),
      () => 0.5,
      undefined,
      first,
    );
    const second = makeMinimi();
    e.replaceMinimi(second);
    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(firstMini(e).texture).toBe(second.texture);
    expect(e.minimiCellSize).toBe(32);
  });

  it("replaceMinimi(null)은 부모 idle0 축소판으로 되돌린다", () => {
    const minimi = makeMinimi();
    const assets = makeTestCharacterAssets();
    const e = new CharacterEntity(
      "agent-1",
      assets,
      SEAT,
      makeMap(),
      () => 0.5,
      undefined,
      minimi,
    );
    e.replaceMinimi(null);
    expect(minimi.dispose).toHaveBeenCalledTimes(1);
    expect(firstMini(e).texture).toBe(assets.idle[0]);
    expect(e.minimiCellSize).toBeNull();
    // 되돌린 뒤에는 부모 시트 교체가 다시 미니에도 반영돼야 한다.
    const next = makeTestCharacterAssets();
    e.replaceAssets(next);
    expect(firstMini(e).texture).toBe(next.idle[0]);
  });

  it("destroy가 커스텀 미니미도 해제한다(누수 방지)", () => {
    const minimi = makeMinimi();
    const e = new CharacterEntity(
      "agent-1",
      makeTestCharacterAssets(),
      SEAT,
      makeMap(),
      () => 0.5,
      undefined,
      minimi,
    );
    e.destroy();
    expect(minimi.dispose).toHaveBeenCalledTimes(1);
  });
});

describe("CharacterEntity: destroy", () => {
  it("destroys the overlays and the root container (and its children)", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), SEAT, makeMap(), () => 0.5);
    const sprite = spriteOf(e);
    e.destroy();
    expect(e.root.destroyed).toBe(true);
    expect(sprite.destroyed).toBe(true);
  });
});

describe("CharacterEntity: 토의 연출", () => {
  const room = OFFICE_MAP.meetingRoom!;
  const speechRootOf = (e: CharacterEntity) => e.root.children[4];
  const moderatorRootOf = (e: CharacterEntity) => e.root.children[5];
  const meetingPx = (i: number) => {
    const seat = room.seats[i];
    const p = tileCenterPx(seat);
    return { x: Math.round(p.x), y: Math.round(p.y + TILE_SIZE / 2 + (seat.facing === "down" ? SEAT_SINK_PX : 0)) };
  };
  const settle = (e: CharacterEntity) => {
    for (let i = 0; i < 1500; i++) e.update(16);
  };

  it("본업이 쉬면 회의실 의자로 가서 테이블 쪽을 보고 앉는다", () => {
    const e = new CharacterEntity("a", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, () => 0.999);
    e.setDiscussionRole({ seat: room.seats[4], moderator: false, speaking: false });
    settle(e);
    expect({ x: e.root.x, y: e.root.y }).toEqual(meetingPx(4));
    expect(spriteOf(e).scale.x).toBeLessThan(0); // 동쪽 끝 자리 = 왼쪽(테이블)을 본다
  });

  it("일하는 중이면 자리를 지키고(말풍선·의사봉은 분신 몫), 본업이 쉬면 회의실로, 다시 돌면 자리로 돌아온다", () => {
    const e = new CharacterEntity("a", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, () => 0.999);
    const seatPx = { x: e.root.x, y: e.root.y };
    e.setSessionActive(true);
    e.setDiscussionRole({ seat: room.seats[1], moderator: true, speaking: true });
    settle(e);
    expect({ x: e.root.x, y: e.root.y }).toEqual(seatPx);
    expect([e.seatedInMeeting, speechRootOf(e).visible, moderatorRootOf(e).visible]).toEqual([false, false, false]);
    e.setSessionActive(false);
    settle(e);
    expect({ x: e.root.x, y: e.root.y }).toEqual(meetingPx(1));
    expect([e.seatedInMeeting, speechRootOf(e).visible, moderatorRootOf(e).visible]).toEqual([true, true, true]);
    e.setSessionActive(true);
    e.update(16); // 일어나는 순간 표시를 분신에게 넘긴다
    expect([e.seatedInMeeting, speechRootOf(e).visible]).toEqual([false, false]);
    settle(e);
    expect({ x: e.root.x, y: e.root.y }).toEqual(seatPx);
  });

  it("토의가 끝나면(역할 해제) 회의실을 떠나 탕비실로 간다", () => {
    const e = new CharacterEntity("a", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, () => 0.5);
    e.setDiscussionRole({ seat: room.seats[0], moderator: true, speaking: false });
    settle(e);
    expect({ x: e.root.x, y: e.root.y }).toEqual(meetingPx(0));
    e.setDiscussionRole(null);
    settle(e);
    const br = OFFICE_MAP.breakRoom!;
    const tx = Math.floor(e.root.x / TILE_SIZE);
    const ty = Math.floor((e.root.y - 1) / TILE_SIZE);
    expect(tx >= br.x && tx < br.x + br.w && ty >= br.y && ty < br.y + br.h).toBe(true);
    expect(moderatorRootOf(e).visible).toBe(false);
  });

  it("탕비실에서 쉬던 캐릭터는 의자가 생기면 곧장 회의실로 간다", () => {
    const e = new CharacterEntity("a", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, () => 0.5);
    settle(e); // 탕비실 도착
    e.setDiscussionRole({ seat: room.seats[2], moderator: false, speaking: false });
    settle(e);
    expect({ x: e.root.x, y: e.root.y }).toEqual(meetingPx(2));
  });

  it("말풍선: 발언 중에만 보이고, 알림 '!'가 이기며, 발언 중엔 생각 말풍선이 쉰다", () => {
    const e = new CharacterEntity("a", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, () => 0.999);
    e.setSessionActive(true);
    e.setDiscussionRole({ seat: null, moderator: true, speaking: true });
    expect(speechRootOf(e).visible).toBe(true);
    expect(moderatorRootOf(e).visible).toBe(true);
    for (let i = 0; i < 1000; i++) e.update(16); // 생각 말풍선 주기를 여러 번 지나도
    expect(thinkOverlayRootOf(e).visible).toBe(false);
    e.setPending(true);
    expect(speechRootOf(e).visible).toBe(false);
    e.setPending(false);
    expect(speechRootOf(e).visible).toBe(true);
    e.setDiscussionRole({ seat: null, moderator: true, speaking: false });
    expect(speechRootOf(e).visible).toBe(false);
  });

  it("회의실이 없는 맵(의자 없음)에서는 움직이지 않고 표시만 한다", () => {
    const e = new CharacterEntity("a", makeTestCharacterAssets(), SEAT, makeMap(), () => 0.999);
    e.setSessionActive(true);
    const start = { x: e.root.x, y: e.root.y };
    e.setDiscussionRole({ seat: null, moderator: false, speaking: true });
    for (let i = 0; i < 500; i++) e.update(16);
    expect({ x: e.root.x, y: e.root.y }).toEqual(start);
    expect(speechRootOf(e).visible).toBe(true);
  });
});

describe("CharacterEntity: 책상 없음(핫데스킹)", () => {
  const rect = OFFICE_MAP.breakRoom!;
  const inBreak = (e: CharacterEntity) => {
    const tx = Math.floor(e.root.x / TILE_SIZE);
    const ty = Math.floor((e.root.y - 1) / TILE_SIZE);
    return tx >= rect.x && tx < rect.x + rect.w && ty >= rect.y && ty < rect.y + rect.h;
  };
  let seed = 1;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const tick = (e: CharacterEntity, n = 1000) => {
    for (let i = 0; i < n; i++) e.update(16);
  };

  it("책상 없이 만들면 탕비실에 서서 시작하고, 활성이 돼도 남는다", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), null, OFFICE_MAP, rand, new Set());
    expect(e.deskless).toBe(true);
    expect(e.behaviorState).toBe("breakIdle");
    expect(inBreak(e)).toBe(true);
    e.setSessionActive(true);
    tick(e);
    expect(inBreak(e)).toBe(true);
    expect(e.behaviorState).not.toBe("sitting");
  });

  it("책상을 받으면 활성일 때 그 자리로 걸어가 앉는다", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), null, OFFICE_MAP, rand, new Set());
    e.setSessionActive(true);
    e.setSeat(OFFICE_SEAT);
    tick(e);
    const p = tileCenterPx(OFFICE_SEAT);
    expect(e.behaviorState).toBe("sitting");
    expect(e.root.x).toBe(p.x);
    expect(e.root.y).toBe(p.y + TILE_SIZE / 2 + SEAT_SINK_PX);
  });

  it("앉아 있다가 책상을 잃으면 활성이어도 곧장 탕비실로 비켜 준다", () => {
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), OFFICE_SEAT, OFFICE_MAP, rand, new Set());
    e.setSessionActive(true);
    tick(e, 10);
    expect(e.behaviorState).toBe("sitting");
    e.setSeat(null);
    expect(e.behaviorState).toBe("walking");
    tick(e);
    expect(inBreak(e)).toBe(true);
    expect(e.deskless).toBe(true);
  });

  it("탕비실이 꽉 차면 책상 없는 캐릭터는 곁의 넘침 칸에 서서 시작한다", () => {
    const full = new Set<string>();
    for (let ty = rect.y; ty < rect.y + rect.h; ty++) for (let tx = rect.x; tx < rect.x + rect.w; tx++) full.add(`${tx},${ty}`);
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), null, OFFICE_MAP, rand, full);
    expect(inBreak(e)).toBe(false);
    const tile = { tx: Math.floor(e.root.x / TILE_SIZE), ty: Math.floor((e.root.y - 1) / TILE_SIZE) };
    expect(overflowTiles(OFFICE_MAP)).toContainEqual(tile);
    expect(full.has(`${tile.tx},${tile.ty}`)).toBe(true); // 넘침 칸도 예약한다
    e.destroy();
    expect(full.size).toBe(rect.w * rect.h); // 자기 예약만 지운다
  });

  it("탕비실과 넘침 칸이 모두 차도 책상 없는 캐릭터는 겹쳐서라도 탕비실에 선다", () => {
    const full = new Set<string>();
    for (let ty = rect.y; ty < rect.y + rect.h; ty++) for (let tx = rect.x; tx < rect.x + rect.w; tx++) full.add(`${tx},${ty}`);
    for (const t of overflowTiles(OFFICE_MAP)) full.add(`${t.tx},${t.ty}`);
    const size = full.size;
    const e = new CharacterEntity("agent-1", makeTestCharacterAssets(), null, OFFICE_MAP, rand, full);
    expect(inBreak(e)).toBe(true);
    e.destroy();
    expect(full.size).toBe(size); // 남의 예약을 지우지 않는다
  });
});

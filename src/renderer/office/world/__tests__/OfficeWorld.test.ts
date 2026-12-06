// src/renderer/office/world/__tests__/OfficeWorld.test.ts
//
// Tests for OfficeWorld: wires the A/C event
// bus to per-agent entities, diff-syncs entities against the profile list,
// and relays entity clicks back out through the bus.
//
// `createCharacterAssets` (gen/characterFactory.ts) needs `Texture.from()` on
// a real `<canvas>`, unavailable in this vitest environment (same reasoning
// as 3G's `entities/__tests__/helpers.ts`) — so the whole module is mocked
// to hand back `CharacterEntity`-compatible fake assets built from
// `BufferImageSource` (real Pixi `Texture`s, no canvas/WebGL). `bus.ts`'s
// `createMockOfficeBus` (already committed, dependency-free) drives the A->B
// direction and records the B->A direction. `Container`/`Sprite` are real
// per 3E/3G precedent — only the canvas-touching factory is mocked.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BufferImageSource, Container, Texture } from "pixi.js";

import type { CharacterAssets } from "../../gen/characterFactory";
import { setSpriteOverride, resetSpriteOverrides } from "../../gen/spriteOverrides";
import { setMinimiOverride, resetMinimiOverrides } from "../../gen/minimiOverrides";
import { MINIMI_CELL } from "../../gen/spriteResample";
import { OFFICE_MAP, QUEUE_SLOTS, Tile, TILE_SIZE, type OfficeMap } from "../../map/mapData";
import { tileCenterPx } from "../pathing";
import { createMockOfficeBus } from "../../bus";
import { t } from "../../../i18n";
import type { AgentProfile } from "../../types";
import { CharacterEntity } from "../../entities/CharacterEntity";
import { MEETING_AVATAR_ALPHA } from "../../entities/MeetingAvatar";

const hoisted = vi.hoisted(() => ({
  createCharacterAssetsSpy: vi.fn(),
  createMinimiAssetsSpy: vi.fn(),
  createDollAssetsSpy: vi.fn(),
}));

vi.mock("../../gen/characterFactory", () => ({
  createCharacterAssets: hoisted.createCharacterAssetsSpy,
}));

// 미니미 팩토리도 같은 이유로 목킹한다(Texture.from은 실제 캔버스가 필요).
// 기본은 null = "커스텀 미니미 없음"(현행 부모 idle0 축소판 경로).
vi.mock("../../gen/minimiFactory", () => ({
  createMinimiAssets: hoisted.createMinimiAssetsSpy,
}));

vi.mock("../../gen/dollFactory", () => ({
  createDollAssets: hoisted.createDollAssetsSpy,
}));

const { OfficeWorld, appearanceKey, LABEL_ANCHOR_OFFSET_Y, LABEL_BADGE_CLEARANCE } = await import("../OfficeWorld");

const solidTexture = (label: string): Texture =>
  new Texture({
    source: new BufferImageSource({ resource: new Uint8Array([255, 255, 255, 255]), width: 1, height: 1, label }),
    label,
  });

function makeFakeAssets(): CharacterAssets {
  const idle0 = solidTexture("idle0");
  const idle1 = solidTexture("idle1");
  const walk0 = solidTexture("walk0");
  const walk1 = solidTexture("walk1");
  return {
    base: idle0,
    frames: { idle0, idle1, walk0, walk1 },
    idle: [idle0, idle1],
    walk: [walk0, walk1],
    cellSize: 16,
    descriptor: { archetype: "test", hair: "test", clothes: "test", accessory: "test" },
  };
}

/** 5x5 floor map with two desks, mirroring 3G's fixture + desk slots for assignDesks. */
function makeMap(deskCount = 2): OfficeMap {
  const row = (chars: string) => [...chars].map((c) => (c === "W" ? Tile.Wall : Tile.Floor));
  const tiles = [row("WWWWW"), row("WFFFW"), row("WFFFW"), row("WFFFW"), row("WWWWW")];
  const desks = Array.from({ length: deskCount }, (_, i) => ({
    index: i,
    seat: { tx: 1 + i, ty: 2 },
    facing: "up" as const,
  }));
  return { width: 5, height: 5, tiles, desks };
}

const profile = (id: string): AgentProfile => ({ id, name: id, role: "eng", seed: id });

/** `profile()` fixes seed = id; this variant lets appearance-key tests vary seed/spriteUpdatedAt/archetype independently. */
const mkProfile = (overrides: {
  id: string;
  seed: string;
  spriteUpdatedAt?: number;
  archetype?: string;
}): AgentProfile => ({
  id: overrides.id,
  name: overrides.id,
  role: "eng",
  seed: overrides.seed,
  ...(overrides.spriteUpdatedAt !== undefined ? { spriteUpdatedAt: overrides.spriteUpdatedAt } : {}),
  ...(overrides.archetype !== undefined ? { archetype: overrides.archetype } : {}),
});

/** `pointertap` needs a `FederatedPointerEvent`; the handler ignores it. */
const tap = (sprite: { emit(event: string, ...args: unknown[]): boolean }): boolean => sprite.emit("pointertap");

/** 호스트가 넣는 "+N" 문구(앱은 i18n, 웹은 상태판 문구). */
const queueMore = (count: number): string => t("office:queue.more", { count });

function makeWorld(map: OfficeMap = makeMap(), characterScale?: number, artDensity?: number) {
  const bus = createMockOfficeBus();
  const characterLayer = new Container();
  const overlayLayer = new Container();
  const world = new OfficeWorld({ bus, characterLayer, overlayLayer, map, queueMoreText: queueMore, characterScale, artDensity });
  return { bus, characterLayer, overlayLayer, world };
}

/** id -> current world position (feet, `positionOf`). */
function posOf(world: InstanceType<typeof OfficeWorld>, id: string): { x: number; y: number } {
  const a = world.positionOf(id);
  if (!a) throw new Error(`posOf: no live entity for id "${id}"`);
  return { x: Math.round(a.x), y: Math.round(a.y) };
}

/** Runs enough 16ms ticks for any in-map walk (even boss-queue-slot length) to finish.
 * 가장 긴 맵 횡단도 수백 tick이면 끝난다 — 1000이면 넉넉한 여유. */
function settle(world: InstanceType<typeof OfficeWorld>): void {
  for (let i = 0; i < 1000; i++) world.update(16);
}

const queuePos = (slot: number) => {
  const t = tileCenterPx(QUEUE_SLOTS[slot]);
  return { x: Math.round(t.x), y: Math.round(t.y + TILE_SIZE / 2) };
};

beforeEach(() => {
  hoisted.createCharacterAssetsSpy.mockReset();
  hoisted.createCharacterAssetsSpy.mockImplementation(() => makeFakeAssets());
  hoisted.createMinimiAssetsSpy.mockReset();
  hoisted.createMinimiAssetsSpy.mockImplementation(() => null);
  hoisted.createDollAssetsSpy.mockReset();
  hoisted.createDollAssetsSpy.mockImplementation(() => null);
});

afterEach(() => {
  vi.clearAllMocks();
  resetSpriteOverrides();
  resetMinimiOverrides();
});

describe("OfficeWorld.syncAgents: add", () => {
  it("creates one entity per profile and adds its root to the character layer", () => {
    const { characterLayer, world } = makeWorld();
    world.syncAgents([profile("a"), profile("b")]);
    expect(characterLayer.children.length).toBe(2);
  });

  it("책상보다 많아도 모두 엔티티를 만든다(자리 없는 쪽은 책상 없이)", () => {
    const { characterLayer, world } = makeWorld(makeMap(1)); // only 1 desk
    world.syncAgents([profile("a"), profile("b")]);
    expect(characterLayer.children.length).toBe(2);
    expect([world.deskOf("a"), world.deskOf("b")].filter(Boolean)).toHaveLength(1);
  });

  it("자리가 모자라면 에이전트 CLI가 떠 있는 캐릭터가 책상을 먼저 받는다", () => {
    const { bus, characterLayer, world } = makeWorld(makeMap(1));
    bus.triggerAgentCliChanged("b", "claude");
    world.syncAgents([profile("a"), profile("b")]);
    expect(characterLayer.children.length).toBe(2);
    expect(world.deskOf("b")).not.toBeNull();
    expect(world.deskOf("a")).toBeNull();
  });
});

describe("OfficeWorld.syncAgents: keep", () => {
  it("does not recreate or re-add an entity that is still present in the next sync", () => {
    const { characterLayer, world } = makeWorld();
    world.syncAgents([profile("a"), profile("b")]);
    const before = [...characterLayer.children];
    hoisted.createCharacterAssetsSpy.mockClear();

    world.syncAgents([profile("a"), profile("b")]);

    expect(hoisted.createCharacterAssetsSpy).not.toHaveBeenCalled();
    expect(characterLayer.children).toEqual(before);
    expect(characterLayer.children[0]).toBe(before[0]);
    expect(characterLayer.children[1]).toBe(before[1]);
  });
});

describe("OfficeWorld.syncAgents: remove", () => {
  it("destroys and drops entities whose profile disappeared", () => {
    const { characterLayer, world } = makeWorld();
    world.syncAgents([profile("a"), profile("b")]);
    const removed = characterLayer.children[1];

    world.syncAgents([profile("a")]);

    expect(characterLayer.children.length).toBe(1);
    expect(removed.destroyed).toBe(true);
  });

  it("removes every entity when synced with an empty profile list", () => {
    const { characterLayer, world } = makeWorld();
    world.syncAgents([profile("a"), profile("b")]);
    world.syncAgents([]);
    expect(characterLayer.children.length).toBe(0);
  });
});

describe("OfficeWorld: bus -> entity (setPending)", () => {
  it("relays onNotificationChanged to the matching entity's exclamation overlay", () => {
    const { bus, characterLayer, world } = makeWorld();
    world.syncAgents([profile("a")]);
    const overlayRoot = characterLayer.children[0].children[1];
    expect(overlayRoot.visible).toBe(false);

    bus.triggerNotificationChanged("a", true);
    expect(overlayRoot.visible).toBe(true);

    bus.triggerNotificationChanged("a", false);
    expect(overlayRoot.visible).toBe(false);
  });

  it("! 배지가 떠 있으면 이름표 앵커가 배지 위로 비켜 선다", () => {
    const { bus, world } = makeWorld();
    world.syncAgents([profile("a")]);
    const anchorY = () => { const m = new Map<string, { x: number; y: number }>(); world.collectLabelAnchors(m); return m.get("a")!.y; };
    const feet = world.positionOf("a")!.y;
    expect(anchorY()).toBe(feet - LABEL_ANCHOR_OFFSET_Y);
    bus.triggerNotificationChanged("a", true);
    expect(anchorY()).toBe(feet - LABEL_ANCHOR_OFFSET_Y - LABEL_BADGE_CLEARANCE);
  });

  it("ignores notifications for unknown/not-yet-synced agent ids", () => {
    const { bus, world } = makeWorld();
    world.syncAgents([profile("a")]);
    expect(() => bus.triggerNotificationChanged("ghost", true)).not.toThrow();
  });
});

describe("OfficeWorld: bus -> entity (setSessionActive)", () => {
  it("relays onAgentCliChanged to the matching entity's setSessionActive: CLI up -> true, gone -> false", () => {
    const { bus, world } = makeWorld();
    world.syncAgents([profile("a")]);
    const spy = vi.spyOn(CharacterEntity.prototype, "setSessionActive");
    spy.mockClear();

    bus.triggerAgentCliChanged("a", "claude");
    expect(spy).toHaveBeenLastCalledWith(true);

    bus.triggerAgentCliChanged("a", "claude");
    expect(spy).toHaveBeenLastCalledWith(true);

    bus.triggerAgentCliChanged("a", null);
    expect(spy).toHaveBeenLastCalledWith(false);

    bus.triggerAgentCliChanged("a", null);
    expect(spy).toHaveBeenLastCalledWith(false);

    spy.mockRestore();
  });

  it("ignores session-state events for unknown/not-yet-synced agent ids", () => {
    const { bus, world } = makeWorld();
    world.syncAgents([profile("a")]);
    expect(() => bus.triggerAgentCliChanged("ghost", "claude")).not.toThrow();
  });

  it("applies a cached session-active state (received before the entity existed) to a newly created entity", () => {
    const { bus, world } = makeWorld();
    const spy = vi.spyOn(CharacterEntity.prototype, "setSessionActive");
    spy.mockClear();

    bus.triggerAgentCliChanged("a", "claude"); // arrives before "a" has a synced entity
    world.syncAgents([profile("a")]);

    expect(spy).toHaveBeenCalledWith(true);
    spy.mockRestore();
  });

  it("defaults a newly created entity to inactive when no session-state event was ever seen for it", () => {
    const { world } = makeWorld();
    const spy = vi.spyOn(CharacterEntity.prototype, "setSessionActive");
    spy.mockClear();

    world.syncAgents([profile("a")]);

    expect(spy).toHaveBeenCalledWith(false);
    spy.mockRestore();
  });

  it("cleans the cached session-active state when an agent is removed, so a later re-add starts fresh (inactive)", () => {
    const { bus, world } = makeWorld();
    bus.triggerAgentCliChanged("a", "claude");
    world.syncAgents([profile("a")]);
    world.syncAgents([]); // remove "a" -> cache entry should be dropped

    const spy = vi.spyOn(CharacterEntity.prototype, "setSessionActive");
    spy.mockClear();
    world.syncAgents([profile("a")]); // re-add the same id with no fresh session-state event

    expect(spy).toHaveBeenCalledWith(false);
    spy.mockRestore();
  });
});

describe("OfficeWorld: 외형 재생성 시 pending 복원 (Finding 2)", () => {
  it("pending 중 외형 키가 바뀌어도 재생성된 엔티티에 pending(! 오버레이)이 복원된다", () => {
    const { bus, characterLayer, world } = makeWorld();
    const p = mkProfile({ id: "a1", seed: "s1" });
    world.syncAgents([p]);
    bus.triggerNotificationChanged("a1", true);
    const overlayBefore = characterLayer.children[0].children[1];
    expect(overlayBefore.visible).toBe(true);

    world.syncAgents([{ ...p, seed: "s2" }]); // 외형 키 변경 -> 파괴 후 재생성

    const overlayAfter = characterLayer.children[0].children[1];
    expect(overlayAfter.visible).toBe(true);
  });
});

describe("OfficeWorld: 책상 없이 대기 중이던 에이전트의 pendingIds 정리 (Finding 3)", () => {
  it("엔티티 없이 대기 중이던 에이전트가 프로필에서 사라지면 pendingIds에서도 제거된다", () => {
    const { bus, characterLayer, world } = makeWorld(makeMap(1)); // 책상 1개
    world.syncAgents([profile("a"), profile("extra")]); // "extra"는 책상 없음 → 엔티티 없음
    bus.triggerNotificationChanged("extra", true);

    world.syncAgents([profile("a")]); // extra 완전 퇴장
    world.syncAgents([profile("extra")]); // 재등장 — 이번엔 책상을 받아 엔티티 생성

    // sweep이 안 됐다면 stale pendingIds로 "!"가 잘못 복원된다.
    const overlay = characterLayer.children[0].children[1] as { visible: boolean };
    expect(overlay.visible).toBe(false);
  });
});

describe("OfficeWorld: bus -> entity (setSubagentCount)", () => {
  it("버스의 subagent count 변화를 해당 엔티티 미니 표시에 반영한다", () => {
    const bus = createMockOfficeBus();
    const characterLayer = new Container();
    const world = new OfficeWorld({ bus, characterLayer, overlayLayer: new Container(), map: makeMap() });
    world.syncAgents([profile("p1")]);

    bus.triggerSubagentCountChanged("p1", 2);

    // 엔티티 root = characterLayer의 첫 자식; 미니 루트 = 그 root의 children[3].
    const entityRoot = characterLayer.children[0] as unknown as { children: { children: { visible: boolean }[] }[] };
    const miniRoot = entityRoot.children[3];
    expect(miniRoot.children.filter((s) => s.visible).length).toBe(2);

    world.destroy();
  });

  it("카운트가 온 뒤 외형 변경으로 엔티티가 재생성돼도 카운트가 재적용된다", () => {
    const bus = createMockOfficeBus();
    const characterLayer = new Container();
    const world = new OfficeWorld({ bus, characterLayer, overlayLayer: new Container(), map: makeMap() });
    const p = profile("p1");
    world.syncAgents([p]);
    bus.triggerSubagentCountChanged("p1", 2);

    // seed 변경 → appearanceKey 변경 → 엔티티 재생성.
    world.syncAgents([{ ...p, seed: p.seed + "x" }]);

    const entityRoot = characterLayer.children[0] as unknown as { children: { children: { visible: boolean }[] }[] };
    expect(entityRoot.children[3].children.filter((s) => s.visible).length).toBe(2);

    world.destroy();
  });
});

describe("OfficeWorld: entity -> bus (emitAgentClicked)", () => {
  it("relays a clicked entity's agentId out through bus.emitAgentClicked", () => {
    const { bus, characterLayer, world } = makeWorld();
    world.syncAgents([profile("agent-42")]);
    const sprite = characterLayer.children[0].children[0] as unknown as {
      emit(event: string, ...args: unknown[]): boolean;
    };

    tap(sprite);

    expect(bus.clickedAgentIds).toEqual(["agent-42"]);
  });

  it("wires onClicked exactly once per entity across repeated syncs (no duplicate emits)", () => {
    const { bus, characterLayer, world } = makeWorld();
    world.syncAgents([profile("agent-1")]);
    world.syncAgents([profile("agent-1")]); // unchanged -> must not re-wire
    const sprite = characterLayer.children[0].children[0] as unknown as {
      emit(event: string, ...args: unknown[]): boolean;
    };

    tap(sprite);

    expect(bus.clickedAgentIds).toEqual(["agent-1"]);
  });
});

describe("OfficeWorld.update", () => {
  it("forwards dt to every live entity", () => {
    const { characterLayer, world } = makeWorld();
    world.syncAgents([profile("a")]);
    const zBefore = characterLayer.children[0].zIndex;

    // Large dt with default entity rand (Math-free, seeded from agentId) may
    // or may not move the entity, but zIndex is always refreshed from y on
    // every update() call, so re-asserting equality after a no-op tick still
    // proves update() ran without throwing across the whole entity set.
    expect(() => world.update(16)).not.toThrow();
    expect(characterLayer.children[0].zIndex).toBe(characterLayer.children[0].y);
    expect(typeof zBefore).toBe("number");
  });
});

describe("외형 키 변경 시 엔티티 재생성", () => {
  it("seed가 바뀐 기존 에이전트는 파괴 후 재생성한다", () => {
    const { world } = makeWorld();
    const p = mkProfile({ id: "a1", seed: "s1" });
    world.syncAgents([p]);
    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledTimes(1);

    world.syncAgents([{ ...p, seed: "s2" }]);
    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledTimes(2);
  });

  it("spriteUpdatedAt 변경도 재생성을 유발한다", () => {
    const { world } = makeWorld();
    const p = mkProfile({ id: "a1", seed: "s1" });
    world.syncAgents([p]);
    world.syncAgents([{ ...p, spriteUpdatedAt: 123 }]);
    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledTimes(2);
  });

  it("오버라이드 등록 자체(프로필 불변)도 키에 반영되어 재생성한다", () => {
    const { world } = makeWorld();
    const p = mkProfile({ id: "a1", seed: "s1", spriteUpdatedAt: 123 });
    world.syncAgents([p]);
    setSpriteOverride("a1", {} as CanvasImageSource);
    world.syncAgents([p]); // 프로필은 동일하지만 override 유무가 바뀜
    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledTimes(2);
  });

  it("archetype이 바뀐 기존 에이전트는 파괴 후 재생성한다", () => {
    const { world } = makeWorld();
    const p = mkProfile({ id: "a1", seed: "s1", archetype: "human" });
    world.syncAgents([p]);
    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledTimes(1);

    world.syncAgents([{ ...p, archetype: "orc" }]);
    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledTimes(2);
  });
});

describe("OfficeWorld.setRenderScale (이슈 #47)", () => {
  it("커스텀 시트 엔티티만 S 변경 시 재프리필터한다(절차 생성은 불변)", () => {
    const { world } = makeWorld();
    setSpriteOverride("a", { height: 256 } as unknown as CanvasImageSource);
    world.syncAgents([profile("a"), profile("b")]); // a=커스텀, b=절차 생성
    hoisted.createCharacterAssetsSpy.mockClear();

    world.setRenderScale(5); // 기본 3 → 5

    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledTimes(1); // a만
    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a" }),
      5,
    );
  });

  it("정수 S가 그대로면 no-op", () => {
    const { world } = makeWorld();
    setSpriteOverride("a", { height: 256 } as unknown as CanvasImageSource);
    world.syncAgents([profile("a")]);
    hoisted.createCharacterAssetsSpy.mockClear();

    world.setRenderScale(3.2); // round(3.2)=3 == 기본 3

    expect(hoisted.createCharacterAssetsSpy).not.toHaveBeenCalled();
  });

  it("목표 해상도 D가 불변이면 재생성하지 않는다", () => {
    const { world } = makeWorld();
    setSpriteOverride("a", { height: 256 } as unknown as CanvasImageSource);
    world.syncAgents([profile("a")]); // fake assets cellSize=16
    hoisted.createCharacterAssetsSpy.mockClear();

    world.setRenderScale(1); // detailCellSize(256,1)=16 == entity.cellSize(16)

    expect(hoisted.createCharacterAssetsSpy).not.toHaveBeenCalled();
  });

  it("몸 배율과 기기 픽셀 비율까지 곱한 배율로 프리필터한다(크게·레티나로 그려도 흐리지 않게)", () => {
    const { world } = makeWorld(makeMap(), 2);
    setSpriteOverride("a", { height: 256 } as unknown as CanvasImageSource);
    world.syncAgents([profile("a")]);
    // 처음 만들 때: 기본 S=3 × 몸 배율 2.
    expect(hoisted.createCharacterAssetsSpy).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }), 6);
    hoisted.createCharacterAssetsSpy.mockClear();

    world.setRenderScale(3, 2); // S=3 × 몸 2 × dpr 2

    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), 12);
  });

  it("그림 밀도(타워)여도 화면 크기에 맞춰 원본에서 다시 줄인다", () => {
    const { world } = makeWorld(makeMap(), 2, 2);
    setSpriteOverride("a", { height: 256 } as unknown as CanvasImageSource);
    world.syncAgents([profile("a")]);
    hoisted.createCharacterAssetsSpy.mockClear();

    world.setRenderScale(4, 2); // S=4 × 몸 2 × dpr 2 = 16 → 칸 256(원본)

    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), 16);
  });
});

describe("OfficeWorld.setRenderScale: 커스텀 미니미", () => {
  /** cellSize를 지정한 가짜 미니미 에셋(실제 Texture 하나만 씀). */
  const fakeMinimi = (cellSize: number) => ({
    texture: solidTexture("minimi"),
    scale: MINIMI_CELL / cellSize,
    cellSize,
    dispose: vi.fn(),
  });

  it("부모가 절차 생성(비커스텀)이어도 미니미가 커스텀이면 S 변경에 반응한다", () => {
    const { world } = makeWorld();
    setMinimiOverride("a", { height: 256 } as unknown as CanvasImageSource);
    // 기본 S=3 → minimiDetailCellSize(256,3)=24
    hoisted.createMinimiAssetsSpy.mockImplementation(() => fakeMinimi(24));
    world.syncAgents([profile("a")]);
    hoisted.createMinimiAssetsSpy.mockClear();
    hoisted.createCharacterAssetsSpy.mockClear();

    world.setRenderScale(5); // minimiDetailCellSize(256,5)=40 ≠ 24 → 재생성

    expect(hoisted.createMinimiAssetsSpy).toHaveBeenCalledWith("a", 5);
    // 부모 스프라이트는 커스텀이 아니므로 건드리지 않는다.
    expect(hoisted.createCharacterAssetsSpy).not.toHaveBeenCalled();
  });

  it("미니미 목표 해상도 D가 불변이면 미니미를 재생성하지 않는다", () => {
    const { world } = makeWorld();
    setMinimiOverride("a", { height: 16 } as unknown as CanvasImageSource);
    // N=16이라 S가 2 이상이면 D=16으로 고정(8·S >= 16).
    hoisted.createMinimiAssetsSpy.mockImplementation(() => fakeMinimi(16));
    world.syncAgents([profile("a")]);
    hoisted.createMinimiAssetsSpy.mockClear();

    world.setRenderScale(5);

    expect(hoisted.createMinimiAssetsSpy).not.toHaveBeenCalled();
  });

  it("미니미 오버라이드가 없으면 S 변경에 반응하지 않는다", () => {
    const { world } = makeWorld();
    world.syncAgents([profile("a")]);
    hoisted.createMinimiAssetsSpy.mockClear();

    world.setRenderScale(5);

    expect(hoisted.createMinimiAssetsSpy).not.toHaveBeenCalled();
  });

  it("엔티티 생성 시 현재 S로 미니미 에셋을 만든다", () => {
    const { world } = makeWorld();
    setMinimiOverride("a", { height: 64 } as unknown as CanvasImageSource);
    hoisted.createMinimiAssetsSpy.mockImplementation(() => fakeMinimi(24));
    world.syncAgents([profile("a")]);
    expect(hoisted.createMinimiAssetsSpy).toHaveBeenCalledWith("a", 3); // DEFAULT_RENDER_SCALE
  });
});

describe("appearanceKey: archetype 포함", () => {
  const base = mkProfile({ id: "a1", seed: "s1", archetype: "human" });

  it("archetype이 바뀌면 다른 키를 반환한다 (엔티티 재생성 강제)", () => {
    const human = appearanceKey(base);
    const orc = appearanceKey({ ...base, archetype: "orc" });
    expect(human).not.toBe(orc);
  });

  it("archetype 미지정은 'human'과 동일한 키를 반환한다", () => {
    const { archetype: _omit, ...withoutArchetype } = base;
    const missing = appearanceKey(withoutArchetype as AgentProfile);
    expect(missing).toBe(appearanceKey(base));
  });

  it("seed / spriteUpdatedAt 변화에도 여전히 반응한다", () => {
    expect(appearanceKey(base)).not.toBe(appearanceKey({ ...base, seed: "s2" }));
    expect(appearanceKey(base)).not.toBe(appearanceKey({ ...base, spriteUpdatedAt: 5 }));
  });

  // 색만 바꿔도 스프라이트를 다시 만들어야 한다(kbm #2fj) — 시드가 그대로라
  // 색 오버라이드가 키에 실리지 않으면 오피스뷰가 옛 색으로 남는다.
  it("색 오버라이드가 바뀌면 다른 키를 반환한다", () => {
    const plain = appearanceKey(base);
    expect(appearanceKey({ ...base, colors: { hair: "#0f9d58" } })).not.toBe(plain);
    expect(appearanceKey({ ...base, colors: { hair: "#0f9d58" } })).not.toBe(
      appearanceKey({ ...base, colors: { hair: "#0f9d59" } }),
    );
    // 슬롯이 다르면 같은 색이라도 다른 키.
    expect(appearanceKey({ ...base, colors: { hair: "#0f9d58" } })).not.toBe(
      appearanceKey({ ...base, colors: { shirt: "#0f9d58" } }),
    );
  });

  it("색 오버라이드가 없거나 비면 기존 키와 같다", () => {
    const plain = appearanceKey(base);
    expect(appearanceKey({ ...base, colors: {} })).toBe(plain);
    expect(appearanceKey({ ...base, colors: undefined })).toBe(plain);
  });

  it("커스텀 스프라이트 오버라이드 등록 여부도 키에 반영된다", () => {
    const before = appearanceKey(base);
    setSpriteOverride(base.id, {} as CanvasImageSource);
    const after = appearanceKey(base);
    expect(before).not.toBe(after);
  });

  it("minimiUpdatedAt 변화가 키에 반영된다", () => {
    expect(appearanceKey(base)).not.toBe(
      appearanceKey({ ...base, minimiUpdatedAt: 7 } as AgentProfile),
    );
  });

  it("미니미 오버라이드 등록 여부도 키에 반영된다(프로필 불변)", () => {
    const before = appearanceKey(base);
    setMinimiOverride(base.id, {} as CanvasImageSource);
    expect(appearanceKey(base)).not.toBe(before);
  });

  it("미니미 커스텀 지정/해제는 엔티티 재생성을 유발한다", () => {
    const { world } = makeWorld();
    const p = mkProfile({ id: "a1", seed: "s1" });
    world.syncAgents([p]);
    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledTimes(1);

    setMinimiOverride("a1", {} as CanvasImageSource);
    world.syncAgents([{ ...p, minimiUpdatedAt: 1 } as AgentProfile]);
    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledTimes(2);

    resetMinimiOverrides();
    world.syncAgents([p]); // 해제 → 다시 재생성
    expect(hoisted.createCharacterAssetsSpy).toHaveBeenCalledTimes(3);
  });
});

describe("OfficeWorld.destroy", () => {
  it("destroys all live entities and empties the character layer", () => {
    const { characterLayer, world } = makeWorld();
    world.syncAgents([profile("a"), profile("b")]);
    const entities = [...characterLayer.children];

    world.destroy();

    expect(characterLayer.children.length).toBe(0);
    for (const e of entities) expect(e.destroyed).toBe(true);
  });

  it("unsubscribes from the bus so later notifications are inert", () => {
    const { bus, characterLayer, world } = makeWorld();
    world.syncAgents([profile("a")]);
    world.destroy();
    expect(() => bus.triggerNotificationChanged("a", true)).not.toThrow();
    expect(characterLayer.children.length).toBe(0);
  });

  it("is safe to call twice", () => {
    const { world } = makeWorld();
    world.syncAgents([profile("a")]);
    world.destroy();
    expect(() => world.destroy()).not.toThrow();
  });
});

// 실제 OFFICE_MAP 사용 — 픽스처 맵에서는 QUEUE_SLOTS 좌표가 map-rect 클램프에 걸린다.
describe("boss desk queue orchestration", () => {
  it("queue: false(타워)면 답 대기 캐릭터는 줄을 서지 않고 배정받은 자리에서 기다린다", () => {
    const bus = createMockOfficeBus();
    // 타워처럼: 답 대기 캐릭터도 책상을 받는다.
    const pending = new Set<string>();
    const world = new OfficeWorld({
      bus,
      characterLayer: new Container(),
      overlayLayer: new Container(),
      map: OFFICE_MAP,
      queueMoreText: queueMore,
      queue: false,
      assignDesks: (cands) => new Map(cands.filter((c) => pending.has(c.id)).map((c, i) => [c.id, OFFICE_MAP.desks[i]])),
    });
    const ids = Array.from({ length: Math.min(OFFICE_MAP.desks.length, QUEUE_SLOTS.length + 1) }, (_, i) => `w${i}`);
    world.syncAgents(ids.map(profile));
    for (const id of ids) {
      pending.add(id);
      bus.triggerNotificationChanged(id, true);
    }
    settle(world);
    expect(world.queueOverflowText).toBe("");
    ids.forEach((id, i) => {
      expect(posOf(world, id)).not.toEqual(queuePos(Math.min(i, QUEUE_SLOTS.length - 1)));
      expect(world.deskOf(id)).toBe(OFFICE_MAP.desks[i]);
      expect(world.behaviorOf(id)).toBe("sitting");
    });
  });

  it("알림 대기 → 도착 순서대로 줄 슬롯 0,1 배정", () => {
    const { world, bus } = makeWorld(OFFICE_MAP);
    world.syncAgents([profile("a"), profile("b")]);
    bus.triggerNotificationChanged("a", true);
    bus.triggerNotificationChanged("b", true);
    settle(world);
    expect(posOf(world, "a")).toEqual(queuePos(0));
    expect(posOf(world, "b")).toEqual(queuePos(1));
  });

  it("알림 해제 → 줄에서 빠지고 뒷사람이 슬롯 0으로 당겨진다", () => {
    const { world, bus } = makeWorld(OFFICE_MAP);
    world.syncAgents([profile("a"), profile("b")]);
    bus.triggerNotificationChanged("a", true);
    bus.triggerNotificationChanged("b", true);
    settle(world);
    bus.triggerNotificationChanged("a", false);
    settle(world);
    expect(posOf(world, "b")).toEqual(queuePos(0));
    expect(posOf(world, "a")).not.toEqual(queuePos(0)); // a는 자리로 복귀
  });

  it("휴가 모드 on → 전원 줄 이탈, off → 대기 중 에이전트 재배정", () => {
    const { world, bus } = makeWorld(OFFICE_MAP);
    world.syncAgents([profile("a")]);
    bus.triggerNotificationChanged("a", true);
    settle(world);
    bus.triggerVacationModeChanged(true);
    settle(world);
    expect(posOf(world, "a")).not.toEqual(queuePos(0));
    bus.triggerVacationModeChanged(false);
    settle(world);
    expect(posOf(world, "a")).toEqual(queuePos(0));
  });

  it("syncAgents로 제거된 에이전트는 큐에서도 빠진다", () => {
    const { world, bus } = makeWorld(OFFICE_MAP);
    world.syncAgents([profile("a"), profile("b")]);
    bus.triggerNotificationChanged("a", true);
    bus.triggerNotificationChanged("b", true);
    settle(world);
    world.syncAgents([profile("b")]); // a 퇴장
    settle(world);
    expect(posOf(world, "b")).toEqual(queuePos(0));
  });

  it("외형 키 변경으로 재생성된 엔티티는 큐 멤버십을 유지한다", () => {
    const { world, bus } = makeWorld(OFFICE_MAP);
    const p = mkProfile({ id: "a", seed: "s1" });
    world.syncAgents([p]);
    bus.triggerNotificationChanged("a", true);
    settle(world);
    expect(posOf(world, "a")).toEqual(queuePos(0));

    world.syncAgents([{ ...p, seed: "s2" }]); // 외형 키 변경 -> 파괴 후 재생성
    settle(world);

    expect(posOf(world, "a")).toEqual(queuePos(0));
  });

  it("줄이 슬롯 수를 넘으면 맨 뒤에 \"+N\" 표지를 띄우고, 줄어들면·휴가·다른 층에서는 숨긴다", () => {
    const { world, bus } = makeWorld(OFFICE_MAP);
    const ids = Array.from({ length: QUEUE_SLOTS.length + 2 }, (_, i) => `q${String(i).padStart(2, "0")}`);
    world.syncAgents(ids.map(profile));
    for (const id of ids.slice(0, QUEUE_SLOTS.length)) bus.triggerNotificationChanged(id, true);
    expect(world.queueOverflowText).toBe(""); // 딱 맞으면 표지 없음
    for (const id of ids.slice(QUEUE_SLOTS.length)) bus.triggerNotificationChanged(id, true);
    expect(world.queueOverflowText).toBe("+2명");
    settle(world);
    // 줄 슬롯은 먼저 온 순서대로 다 찼고, 넘친 둘은 줄 밖에 있다.
    QUEUE_SLOTS.forEach((_, i) => expect(posOf(world, ids[i])).toEqual(queuePos(i)));
    bus.triggerNotificationChanged(ids[0], false);
    expect(world.queueOverflowText).toBe("+1명");
    world.setHidden(true);
    expect(world.queueOverflowText).toBe("");
    world.setHidden(false);
    expect(world.queueOverflowText).toBe("+1명");
    bus.triggerVacationModeChanged(true);
    expect(world.queueOverflowText).toBe("");
  });

  it("\"+N\" 표지 문구는 호스트가 넣고, 언어가 바뀌면 다시 넣은 문구를 따른다", async () => {
    const { initI18nForTest } = await import("../../../i18n");
    const { world, bus } = makeWorld(OFFICE_MAP);
    const ids = Array.from({ length: QUEUE_SLOTS.length + 1 }, (_, i) => `q${String(i).padStart(2, "0")}`);
    world.syncAgents(ids.map(profile));
    for (const id of ids) bus.triggerNotificationChanged(id, true);
    expect(world.queueOverflowText).toBe("+1명");
    try {
      await initI18nForTest("ja");
      world.setQueueMoreText((count) => t("office:queue.more", { count }));
      expect(world.queueOverflowText).toBe("+1人");
    } finally {
      await initI18nForTest();
      world.destroy();
    }
  });

  it("책상이 없는 에이전트도 대기 중이면 도착 순서대로 줄을 선다", () => {
    const { world, bus } = makeWorld(OFFICE_MAP);
    // 책상 8개를 CLI가 떠 있는 캐릭터로 채워 extra는 자리를 못 받게 한다.
    const desked = Array.from({ length: 8 }, (_, i) => profile(`d${i}`));
    for (const d of desked) bus.triggerAgentCliChanged(d.id, "claude");
    const extra = profile("extra");
    world.syncAgents([...desked, extra]);
    expect(world.deskOf("extra")).toBeNull();

    bus.triggerNotificationChanged("extra", true);
    bus.triggerNotificationChanged("d0", true);
    settle(world);

    expect(posOf(world, "extra")).toEqual(queuePos(0));
    expect(posOf(world, "d0")).toEqual(queuePos(1));

    // 답을 받으면 책상이 없으니 탕비실로 돌아간다.
    bus.triggerNotificationChanged("extra", false);
    settle(world);
    const rect = OFFICE_MAP.breakRoom!;
    const p = posOf(world, "extra");
    expect(Math.floor(p.x / TILE_SIZE)).toBeGreaterThanOrEqual(rect.x);
    expect(Math.floor(p.x / TILE_SIZE)).toBeLessThan(rect.x + rect.w);
    expect(posOf(world, "d0")).toEqual(queuePos(0));
  });

  it("책상 없이 줄 서 있다가 책상을 얻어도 줄에 그대로 있다", () => {
    const { world, bus } = makeWorld(OFFICE_MAP);
    const d = Array.from({ length: 8 }, (_, i) => profile(`d${i}`));
    for (const p of d) bus.triggerAgentCliChanged(p.id, "claude");
    const a = profile("a");
    world.syncAgents([a, ...d]);
    expect(world.deskOf("a")).toBeNull();

    bus.triggerNotificationChanged("a", true);
    settle(world);
    expect(posOf(world, "a")).toEqual(queuePos(0)); // 책상이 없어도 줄은 선다

    // 한 명이 빠지면 대기 중인 a가 책상을 얻는다.
    world.syncAgents([a, ...d.slice(1)]);
    settle(world);
    expect(world.deskOf("a")).not.toBeNull();
    expect(posOf(world, "a")).toEqual(queuePos(0));
  });
});


describe("OfficeWorld: 토의 연출(onDiscussionStageChanged)", () => {
  const room = OFFICE_MAP.meetingRoom!;
  const seatPos = (i: number) => {
    const seat = room.seats[i];
    const p = tileCenterPx(seat);
    return { x: Math.round(p.x), y: Math.round(p.y + TILE_SIZE / 2 + (seat.facing === "down" ? 6 : 0)) };
  };
  const stage = (ids: string[]) => ({
    discussionId: "d1",
    members: ids.map((agentId, i) => ({ agentId, moderator: i === 0, speaking: false })),
  });

  it("참가자를 members 순서대로 회의실 의자에 앉힌다(0번 = 사회자)", () => {
    const { bus, world } = makeWorld(OFFICE_MAP);
    world.syncAgents([profile("m"), profile("a"), profile("b")]);
    bus.triggerDiscussionStageChanged(stage(["m", "a"]));
    settle(world);
    expect(posOf(world, "m")).toEqual(seatPos(0));
    expect(posOf(world, "a")).toEqual(seatPos(1));
    // 참가하지 않은 b는 회의실에 오지 않는다.
    const b = posOf(world, "b");
    expect([seatPos(0), seatPos(1), seatPos(2), seatPos(3), seatPos(4)]).not.toContainEqual(b);
  });

  it("본업이 일하는 참가자는 제자리에 있다가, 쉬면 회의실로 온다", () => {
    const { bus, world } = makeWorld(OFFICE_MAP);
    world.syncAgents([profile("m"), profile("a")]);
    bus.triggerAgentCliChanged("a", "claude");
    bus.triggerDiscussionStageChanged(stage(["m", "a"]));
    settle(world);
    expect(posOf(world, "a")).not.toEqual(seatPos(1));
    bus.triggerAgentCliChanged("a", null);
    settle(world);
    expect(posOf(world, "a")).toEqual(seatPos(1));
  });

  it("토의가 끝나면(null) 회의실을 비운다", () => {
    const { bus, world } = makeWorld(OFFICE_MAP);
    world.syncAgents([profile("m")]);
    bus.triggerDiscussionStageChanged(stage(["m"]));
    settle(world);
    expect(posOf(world, "m")).toEqual(seatPos(0));
    bus.triggerDiscussionStageChanged(null);
    settle(world);
    expect(posOf(world, "m")).not.toEqual(seatPos(0));
  });

  // 분신 = 의자에 고정된 반투명 캐릭터. 본체 스프라이트는 불투명이라 투명도로 가른다.
  const clones = (layer: Container) =>
    layer.children.filter((c) => (c.children[0] as { alpha?: number } | undefined)?.alpha === MEETING_AVATAR_ALPHA);
  const shownClones = (layer: Container) => clones(layer).filter((c) => c.visible).map((c) => ({ x: c.x, y: c.y }));

  it("분신: 본업 중인 참가자의 의자를 채우고, 본체가 앉으면 숨고, 본체가 일어나면 바로 다시 나온다", () => {
    const { bus, world, characterLayer } = makeWorld(OFFICE_MAP);
    world.syncAgents([profile("m"), profile("a")]);
    bus.triggerAgentCliChanged("a", "claude");
    bus.triggerDiscussionStageChanged({ discussionId: "d1", members: [
      { agentId: "m", moderator: true, speaking: false },
      { agentId: "a", moderator: false, speaking: true },
    ] });
    settle(world);
    expect(posOf(world, "a")).not.toEqual(seatPos(1));
    expect(shownClones(characterLayer)).toEqual([seatPos(1)]); // 쉬던 사회자는 본체가 앉아 분신이 없다
    const clone = clones(characterLayer).find((c) => c.visible)!;
    expect(clone.children[1].visible).toBe(true); // 발언 말풍선은 분신에
    tap(clone.children[0]);
    expect(bus.clickedAgentIds).toEqual(["a"]);

    bus.triggerAgentCliChanged("a", null);
    settle(world);
    expect(posOf(world, "a")).toEqual(seatPos(1));
    expect(shownClones(characterLayer)).toEqual([]);
    bus.triggerAgentCliChanged("a", "claude");
    world.update(16);
    expect(shownClones(characterLayer)).toEqual([seatPos(1)]);
  });

  it("책상이 없는 참가자도 본체가 회의실에 앉는다(활성이어도)", () => {
    const { bus, world, characterLayer } = makeWorld({ ...OFFICE_MAP, desks: OFFICE_MAP.desks.slice(0, 1) });
    world.syncAgents([profile("m"), profile("a")]);
    bus.triggerAgentCliChanged("m", "claude");
    bus.triggerAgentCliChanged("a", "claude");
    bus.triggerDiscussionStageChanged(stage(["m", "a"]));
    settle(world);
    const deskless = ["m", "a"].findIndex((id) => world.deskOf(id) === null);
    expect(deskless).not.toBe(-1);
    expect(posOf(world, ["m", "a"][deskless])).toEqual(seatPos(deskless));
    // 책상에서 일하는 쪽의 의자만 분신이 채운다.
    expect(shownClones(characterLayer)).toEqual([seatPos(1 - deskless)]);
  });

  it("분신: 토의가 끝나거나 회의실 없는 풍경이면 없다", () => {
    const { bus, world, characterLayer } = makeWorld(OFFICE_MAP);
    world.syncAgents([profile("m"), profile("a")]);
    bus.triggerAgentCliChanged("a", "claude");
    bus.triggerDiscussionStageChanged(stage(["m", "a"]));
    expect(clones(characterLayer)).toHaveLength(2);
    world.setMap(makeMap(2));
    expect(clones(characterLayer)).toHaveLength(0);
    world.setMap({ ...OFFICE_MAP });
    expect(clones(characterLayer)).toHaveLength(2);
    bus.triggerDiscussionStageChanged(null);
    expect(clones(characterLayer)).toHaveLength(0);
  });

  it("풍경 교체로 엔티티를 다시 만들어도 토의 자리가 되살아난다", () => {
    const { bus, world } = makeWorld(OFFICE_MAP);
    world.syncAgents([profile("m")]);
    bus.triggerDiscussionStageChanged(stage(["m"]));
    settle(world);
    world.setMap(makeMap(2)); // 회의실 없는 맵 — 의자 없음
    settle(world);
    world.setMap({ ...OFFICE_MAP });
    settle(world);
    expect(posOf(world, "m")).toEqual(seatPos(0));
  });
});


describe("OfficeWorld: 핫데스킹", () => {
  const breakRect = OFFICE_MAP.breakRoom!;
  const inBreakRoom = (p: { x: number; y: number }) => {
    const tx = Math.floor(p.x / TILE_SIZE);
    const ty = Math.floor((p.y - 1) / TILE_SIZE);
    return tx >= breakRect.x && tx < breakRect.x + breakRect.w && ty >= breakRect.y && ty < breakRect.y + breakRect.h;
  };
  const seatedAt = (world: InstanceType<typeof OfficeWorld>, id: string) => {
    const desk = world.deskOf(id);
    if (!desk) return false;
    const t = tileCenterPx(desk.seat);
    const p = posOf(world, id);
    return p.x === Math.round(t.x) && p.y === Math.round(t.y + TILE_SIZE / 2 + 6);
  };
  const crowd = (n: number) => Array.from({ length: n }, (_, i) => profile(`c${String(i).padStart(2, "0")}`));

  it("12명이면 8명은 책상, 나머지는 책상 없이 탕비실에 서고 클릭된다", () => {
    const { world, bus, characterLayer } = makeWorld(OFFICE_MAP);
    const people = crowd(12);
    world.syncAgents(people);
    expect(characterLayer.children.length).toBe(12);
    const deskless = people.filter((p) => world.deskOf(p.id) === null);
    expect(deskless).toHaveLength(4);
    settle(world);
    for (const p of deskless) expect(inBreakRoom(posOf(world, p.id))).toBe(true);

    for (const c of characterLayer.children) tap((c as Container).children[0] as unknown as { emit(e: string): boolean });
    for (const p of deskless) expect(bus.clickedAgentIds).toContain(p.id);
  });

  it("세션이 활성이 되면 가장 오래 쉰 캐릭터의 책상을 받아 걸어가고, 그 캐릭터는 탕비실로 비켜 준다", () => {
    const { world, bus } = makeWorld(OFFICE_MAP);
    const people = crowd(9);
    world.syncAgents(people);
    // 앉은 8명이 차례로 일했다가 쉰다: 가장 먼저 쉰 쪽이 가장 오래 쉰 캐릭터다.
    const seated = people.filter((p) => world.deskOf(p.id) !== null).map((p) => p.id);
    const newcomer = people.find((p) => world.deskOf(p.id) === null)!.id;
    for (const id of seated) bus.triggerAgentCliChanged(id, "claude");
    for (const id of seated) bus.triggerAgentCliChanged(id, null);
    expect(world.deskOf(newcomer)).toBeNull();
    settle(world);

    const yielder = seated[0];
    const desk = world.deskOf(yielder);
    bus.triggerAgentCliChanged(newcomer, "claude");
    expect(world.deskOf(newcomer)).toBe(desk);
    expect(world.deskOf(yielder)).toBeNull();
    settle(world);
    expect(seatedAt(world, newcomer)).toBe(true);
    expect(inBreakRoom(posOf(world, yielder))).toBe(true);
    // 나머지는 자리를 옮기지 않았다.
    for (const id of seated.slice(1)) expect(world.deskOf(id)).not.toBeNull();
  });

  it("활성 캐릭터가 책상 수보다 많으면 남는 활성 캐릭터는 탕비실에 남고, 누가 쉬면 그 책상으로 걸어간다", () => {
    const { world, bus } = makeWorld(OFFICE_MAP);
    const people = crowd(9);
    world.syncAgents(people);
    for (const p of people) bus.triggerAgentCliChanged(p.id, "claude");
    settle(world);
    const waiting = people.find((p) => world.deskOf(p.id) === null)!.id;
    expect(inBreakRoom(posOf(world, waiting))).toBe(true);

    const leaver = people.find((p) => p.id !== waiting)!.id;
    const desk = world.deskOf(leaver);
    bus.triggerAgentCliChanged(leaver, null);
    expect(world.deskOf(waiting)).toBe(desk);
    expect(world.deskOf(leaver)).toBeNull();
    settle(world);
    expect(seatedAt(world, waiting)).toBe(true);
    expect(inBreakRoom(posOf(world, leaver))).toBe(true);
  });

  it("답 대기도 활성 등급이다(책상을 받는다)", () => {
    const { world, bus } = makeWorld(OFFICE_MAP);
    const people = crowd(9);
    world.syncAgents(people);
    const newcomer = people.find((p) => world.deskOf(p.id) === null)!.id;
    bus.triggerVacationModeChanged(true); // 줄 없이 자리에서 기다리게
    bus.triggerNotificationChanged(newcomer, true);
    expect(world.deskOf(newcomer)).not.toBeNull();
  });

  it("셸 캐릭터의 세션은 쉬는 쪽이라 활성 캐릭터에게 양보한다", () => {
    const { world, bus } = makeWorld(OFFICE_MAP);
    const shells = crowd(8).map((p) => ({ ...p, shellAssist: true }));
    const worker = profile("worker");
    world.syncAgents([...shells, worker]);
    for (const p of shells) bus.triggerAgentCliChanged(p.id, "claude");
    // 셸 캐릭터는 CLI가 떠 있어도 쉬는 쪽이다 — worker도 쉬는 동안은 앉은 셸이 자리를 지킨다.
    expect(world.deskOf("worker")).toBeNull();
    bus.triggerAgentCliChanged("worker", "claude");
    expect(world.deskOf("worker")).not.toBeNull();
    expect(shells.filter((p) => world.deskOf(p.id) === null)).toHaveLength(1);
  });

  it("배정이 바뀌면 onDesksChanged를 부른다", () => {
    const bus = createMockOfficeBus();
    const onDesksChanged = vi.fn();
    const world = new OfficeWorld({ bus, characterLayer: new Container(), overlayLayer: new Container(), map: OFFICE_MAP, onDesksChanged });
    world.syncAgents(crowd(9));
    expect(onDesksChanged).toHaveBeenCalledTimes(1);
    world.syncAgents(crowd(9));
    expect(onDesksChanged).toHaveBeenCalledTimes(1); // 같은 배정이면 조용하다
    const newcomer = crowd(9).find((p) => world.deskOf(p.id) === null)!.id;
    bus.triggerAgentCliChanged(newcomer, "claude");
    expect(onDesksChanged).toHaveBeenCalledTimes(2);
  });
});

describe("OfficeWorld: 층 나누기(onFloor·upperFloor)", () => {
  const people = (n: number) => Array.from({ length: n }, (_, i) => profile(`f${i}`));
  const ids = (world: InstanceType<typeof OfficeWorld>) => {
    const out = new Map<string, { x: number; y: number }>();
    world.collectLabelAnchors(out);
    return [...out.keys()].sort();
  };

  it("onFloor로 고른 캐릭터만 세우고, 고르지 않은 캐릭터의 세션·알림은 남겨 층을 옮겨 와도 이어진다", () => {
    const { bus, world } = makeWorld(OFFICE_MAP);
    const all = people(3);
    world.syncAgents(all, (id) => id !== "f2");
    expect(ids(world)).toEqual(["f0", "f1"]);
    bus.triggerNotificationChanged("f2", true); // 다른 층에서 답을 기다리기 시작
    world.syncAgents(all); // 이 층으로 옮겨 왔다
    settle(world);
    expect(posOf(world, "f2")).toEqual(queuePos(0));
  });

  it("위층은 토의 회의실 연출을 하지 않고, 1층 회의실에는 다른 층 참가자의 분신이 앉는다", () => {
    const bus = createMockOfficeBus();
    const upperLayer = new Container();
    const groundLayer = new Container();
    const upper = new OfficeWorld({ bus, characterLayer: upperLayer, overlayLayer: new Container(), map: OFFICE_MAP, upperFloor: true });
    const ground = new OfficeWorld({ bus, characterLayer: groundLayer, overlayLayer: new Container(), map: OFFICE_MAP });
    const all = [profile("m"), profile("up")];
    ground.syncAgents(all, (id) => id === "m");
    upper.syncAgents(all, (id) => id === "up");
    bus.triggerDiscussionStageChanged({ discussionId: "d1", members: [
      { agentId: "m", moderator: true, speaking: false },
      { agentId: "up", moderator: false, speaking: false },
    ] });
    settle(ground);
    settle(upper);
    const room = OFFICE_MAP.meetingRoom!.rect;
    const inRoom = (p: { x: number; y: number }) =>
      p.x >= room.x * TILE_SIZE && p.x < (room.x + room.w) * TILE_SIZE && p.y >= room.y * TILE_SIZE && p.y < (room.y + room.h + 1) * TILE_SIZE;
    expect(inRoom(posOf(upper, "up"))).toBe(false); // 위층 본체는 회의실로 가지 않는다
    const avatars = (layer: Container) =>
      layer.children.filter((c) => (c.children[0] as { alpha?: number } | undefined)?.alpha === MEETING_AVATAR_ALPHA && c.visible);
    expect(avatars(upperLayer)).toHaveLength(0);
    expect(avatars(groundLayer)).toHaveLength(1); // 1층 회의실의 "up" 분신(사회자 m은 본체가 앉았다)
  });
});

describe("OfficeWorld: 책상 위 미니미 인형(placeDeskDoll)", () => {
  it("일하러 와서 책상에 앉고 서브에이전트가 0이면 인형을 올리고, 서브에이전트가 생기면 숨긴다", () => {
    const disposeSpy = vi.fn();
    hoisted.createDollAssetsSpy.mockImplementation(() => ({
      texture: solidTexture("doll"),
      size: 24,
      dispose: disposeSpy,
    }));
    const bus = createMockOfficeBus();
    const characterLayer = new Container();
    const world = new OfficeWorld({
      bus,
      characterLayer,
      overlayLayer: new Container(),
      map: makeMap(2),
      placeDeskDoll: (desk) => ({
        x: desk.seat.tx * TILE_SIZE + 4,
        y: (desk.seat.ty + 1) * TILE_SIZE,
        zIndex: (desk.seat.ty + 1) * TILE_SIZE + 1,
        size: 12,
      }),
    });

    world.syncAgents([profile("p1")]);
    // 쉬는 상태(세션 비활성): 아직 인형을 생성·표시하지 않는다
    expect(world.hasVisibleDeskDoll("p1")).toBe(false);
    expect(hoisted.createDollAssetsSpy).not.toHaveBeenCalled();

    // 일하러 감(CLI 활성): 책상에 앉아 있으므로 인형을 생성해 책상에 올린다
    bus.triggerAgentCliChanged("p1", "claude");
    expect(world.hasVisibleDeskDoll("p1")).toBe(true);
    expect(hoisted.createDollAssetsSpy).toHaveBeenCalledTimes(1);

    // 서브에이전트가 생기면 책상 인형을 숨기고, 다시 0이 되면 재사용해 다시 보인다
    bus.triggerSubagentCountChanged("p1", 2);
    expect(world.hasVisibleDeskDoll("p1")).toBe(false);
    bus.triggerSubagentCountChanged("p1", 0);
    expect(world.hasVisibleDeskDoll("p1")).toBe(true);
    expect(hoisted.createDollAssetsSpy).toHaveBeenCalledTimes(1);

    // 숨김(다른 층 전환) 시 인형도 함께 숨기고 복구한다
    world.setHidden(true);
    expect(world.hasVisibleDeskDoll("p1")).toBe(false);
    world.setHidden(false);
    expect(world.hasVisibleDeskDoll("p1")).toBe(true);

    // 외형(미니미 업데이트)이 바뀌면 이전 인형을 해제하고 새 미니미로 다시 만든다
    world.syncAgents([{ ...profile("p1"), minimiUpdatedAt: 100 }]);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(hoisted.createDollAssetsSpy).toHaveBeenCalledTimes(2);
    expect(world.hasVisibleDeskDoll("p1")).toBe(true);

    // 월드 파기 시 인형 텍스처도 해제한다
    world.destroy();
    expect(disposeSpy).toHaveBeenCalledTimes(2);
  });

  it("placeDeskDoll이 null을 돌려주면(선 자리 등 책상 없음) 인형을 올리지 않는다", () => {
    hoisted.createDollAssetsSpy.mockImplementation(() => ({
      texture: solidTexture("doll"),
      size: 24,
      dispose: vi.fn(),
    }));
    const bus = createMockOfficeBus();
    const world = new OfficeWorld({
      bus,
      characterLayer: new Container(),
      overlayLayer: new Container(),
      map: makeMap(1),
      placeDeskDoll: () => null,
    });
    world.syncAgents([profile("p1")]);
    bus.triggerAgentCliChanged("p1", "claude");
    expect(world.hasVisibleDeskDoll("p1")).toBe(false);
    expect(hoisted.createDollAssetsSpy).not.toHaveBeenCalled();
    world.destroy();
  });
});

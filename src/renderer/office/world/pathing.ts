// src/renderer/office/world/pathing.ts
//
// Grid <-> pixel conversion and wander-target selection. Pure — no
// Pixi/DOM dependency. `pickWanderTarget` takes an injected `rand`
// function; determinism is not required at runtime, but tests inject a
// fixed sequence for reproducibility.

import { BREAK_ROOM_RECT, OfficeMap, QUEUE_SLOTS, Tile, TILE_SIZE } from "../map/mapData";

export interface GridPos {
  tx: number;
  ty: number;
}

export const tileCenterPx = (p: GridPos) => ({
  x: p.tx * TILE_SIZE + TILE_SIZE / 2,
  y: p.ty * TILE_SIZE + TILE_SIZE / 2,
});

/** 타일 점유 집합(Set<string>)에서 쓰는 키. */
export const tileKey = (tx: number, ty: number): string => `${tx},${ty}`;

// Floor와 Rug(러그 = 바닥 마감재), 회의실 바닥은 걸을 수 있고, 그 외(벽/데스크/화분/
// 카운터/테이블)는 통행 불가.
export const isWalkable = (m: OfficeMap, tx: number, ty: number): boolean =>
  ty >= 0 &&
  ty < m.height &&
  tx >= 0 &&
  tx < m.width &&
  (m.tiles[ty][tx] === Tile.Floor || m.tiles[ty][tx] === Tile.Rug || m.tiles[ty][tx] === Tile.MeetingFloor);

/** seat 주변 걷기 가능한 임의 타일(배회 목적지) 선택. 결정성 불필요(런타임). */
export function pickWanderTarget(m: OfficeMap, near: GridPos, rand: () => number, radius = 3): GridPos {
  for (let i = 0; i < 12; i++) {
    const tx = near.tx + Math.round((rand() * 2 - 1) * radius);
    const ty = near.ty + Math.round((rand() * 2 - 1) * radius);
    if (isWalkable(m, tx, ty)) return { tx, ty };
  }
  return near; // 실패 시 제자리
}

/**
 * 탕비실(휴게 공간) 사각형(`m.breakRoom`, 없으면 오피스 기본값) 내부에서 걸을 수 있는 임의
 * 타일을 골라 그 픽셀 중심을 반환한다. 사각형 내부 전체가 걸을 수 있는
 * 타일이라는 계약이 있으므로 보통 첫 시도에 성공하지만, 계약이 깨진
 * 경우를 대비해 pickWanderTarget과 같은 재시도(rejection sampling) 방식을
 * 쓰고 실패 시 null을 반환한다.
 *
 * `occupied`(tileKey 집합)에 든 타일은 다른 캐릭터가 예약한 자리이므로
 * 후보에서 제외한다 — 쉬는 캐릭터끼리 같은 타일에 겹쳐 서지 않게 하는
 * 유일한 방어선. 무작위 시도가 다 빗나가면 빈 타일을 훑어 그중 하나를 고른다(거의 찬 탕비실에서 남은
 * 한 칸을 놓치지 않게). 전부 점유라 실패하면 null — 호출자는 `pickOverflowTarget`으로 넘어간다.
 */
export function pickBreakTarget(
  m: OfficeMap,
  rand: () => number,
  occupied?: ReadonlySet<string>,
): { x: number; y: number } | null {
  // 휴게 공간은 씬마다 위치가 다르므로 맵이 들고 다닌다(폴백은 오피스 값).
  const rect = m.breakRoom ?? BREAK_ROOM_RECT;
  for (let i = 0; i < 12; i++) {
    const tx = rect.x + Math.floor(rand() * rect.w);
    const ty = rect.y + Math.floor(rand() * rect.h);
    if (isWalkable(m, tx, ty) && !occupied?.has(tileKey(tx, ty))) return tileCenterPx({ tx, ty });
  }
  const free: GridPos[] = [];
  for (let ty = rect.y; ty < rect.y + rect.h; ty++) {
    for (let tx = rect.x; tx < rect.x + rect.w; tx++) {
      if (isWalkable(m, tx, ty) && !occupied?.has(tileKey(tx, ty))) free.push({ tx, ty });
    }
  }
  return free.length ? tileCenterPx(free[Math.min(free.length - 1, Math.floor(rand() * free.length))]) : null;
}

/** 넘침 바닥 후보에서 고를 때 가까운 쪽 몇 칸 안에서 고르는지(조금씩 흩어지되 탕비실 곁에 모이게). */
const OVERFLOW_PICK_WINDOW = 6;

const overflowCache = new WeakMap<OfficeMap, readonly GridPos[]>();

/**
 * 탕비실이 꽉 찼을 때 쉬는 캐릭터가 설 바닥 타일 — 탕비실 사각형에서 가까운 순(같으면 위·왼쪽 먼저).
 * 바닥·러그만 쓰고 회의실 바닥·탕비실 안·책상 의자·책상과 보스 책상에 붙은 칸·줄 슬롯과 그 끝 표지 칸은 뺀다
 * (일하는 자리와 줄을 가리지 않게). 맵마다 한 번 계산해 둔다.
 */
export function overflowTiles(m: OfficeMap): readonly GridPos[] {
  const cached = overflowCache.get(m);
  if (cached) return cached;
  const rect = m.breakRoom ?? BREAK_ROOM_RECT;
  const blocked = new Set<string>();
  for (const d of m.desks) blocked.add(tileKey(d.seat.tx, d.seat.ty));
  const slots = m.queueSlots ?? QUEUE_SLOTS;
  for (const s of slots) blocked.add(tileKey(s.tx, s.ty));
  const marker = queueMarkerTile(slots);
  if (marker) blocked.add(tileKey(marker.tx, marker.ty));
  const furniture = (tx: number, ty: number): boolean => {
    const t = m.tiles[ty]?.[tx];
    return t === Tile.DeskTop || t === Tile.BossDesk;
  };
  const out: { p: GridPos; d: number }[] = [];
  // 층을 쌓은 맵이면 탕비실과 같은 층 띠에서만 고른다(다른 층 바닥에 흩어지지 않게).
  const band = m.floorBands?.find((b) => rect.y >= b.y && rect.y < b.y + b.h);
  for (let ty = band ? band.y : 0; ty < (band ? band.y + band.h : m.height); ty++) {
    for (let tx = 0; tx < m.width; tx++) {
      const t = m.tiles[ty][tx];
      if (t !== Tile.Floor && t !== Tile.Rug) continue;
      if (tx >= rect.x && tx < rect.x + rect.w && ty >= rect.y && ty < rect.y + rect.h) continue;
      if (blocked.has(tileKey(tx, ty))) continue;
      if (furniture(tx - 1, ty) || furniture(tx + 1, ty) || furniture(tx, ty - 1) || furniture(tx, ty + 1)) continue;
      const dx = tx < rect.x ? rect.x - tx : Math.max(0, tx - (rect.x + rect.w - 1));
      const dy = ty < rect.y ? rect.y - ty : Math.max(0, ty - (rect.y + rect.h - 1));
      out.push({ p: { tx, ty }, d: Math.max(dx, dy) });
    }
  }
  out.sort((a, b) => a.d - b.d || a.p.ty - b.p.ty || a.p.tx - b.p.tx);
  const tiles = out.map((o) => o.p);
  overflowCache.set(m, tiles);
  return tiles;
}

/**
 * 탕비실이 꽉 찼을 때의 넘침 자리: `overflowTiles`에서 예약되지 않은 가까운 칸 몇 개 중 하나의 픽셀 중심.
 * 남은 칸이 없으면 null.
 */
export function pickOverflowTarget(
  m: OfficeMap,
  rand: () => number,
  occupied?: ReadonlySet<string>,
): { x: number; y: number } | null {
  const free: GridPos[] = [];
  for (const p of overflowTiles(m)) {
    if (occupied?.has(tileKey(p.tx, p.ty))) continue;
    free.push(p);
    if (free.length >= OVERFLOW_PICK_WINDOW) break;
  }
  if (!free.length) return null;
  return tileCenterPx(free[Math.min(free.length - 1, Math.floor(rand() * free.length))]);
}

/** 줄이 슬롯 수를 넘을 때 "+N" 표지를 둘 칸 — 마지막 슬롯 다음 칸(줄이 뻗는 방향). 슬롯이 없으면 null. */
export function queueMarkerTile(slots: readonly GridPos[]): GridPos | null {
  const last = slots[slots.length - 1];
  if (!last) return null;
  const prev = slots[slots.length - 2];
  const dx = prev ? Math.sign(last.tx - prev.tx) : -1;
  const dy = prev ? Math.sign(last.ty - prev.ty) : 0;
  return { tx: last.tx + dx, ty: last.ty + dy };
}

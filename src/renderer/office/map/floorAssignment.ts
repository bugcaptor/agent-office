// src/renderer/office/map/floorAssignment.ts
//
// 층 나누기: 이 머신 캐릭터가 씬 하나에 다 들어가지 않을 때 "1층·2층…"으로 나눈다. 순수 함수 — 시계·난수 없이
// 입력만으로 정해진다(논리 시각은 호출하는 쪽이 넣는다).
//
// 층 정원 = 책상 수 + 탕비실 정원(탕비실 사각형 안의 걸을 수 있는 칸 수). 출근한 캐릭터가 정원을 넘거나 활성
// 캐릭터(작업 중·답 대기)가 책상 수를 넘으면 층을 늘린다. 지정석 주인은 늘 1층이다(지정석은 1층 책상이다) —
// 그 책상은 등급과 무관하게 주인 몫이라 1층의 책상·정원을 먼저 쓴다.
//
// 배정: 직전 층을 지킨다(층을 오가지 않게). 직전 층이 없거나 넘치면 1층부터 빈 층을 채운다. 활성 → 열림 → 그 밖
// 순서로 앉히므로 활성 캐릭터가 먼저 자리를 받는다. 한 층이 넘쳐 누군가 올라가야 하면, 활성 캐릭터는 가장 늦게
// 일을 시작한 쪽이, 쉬는 캐릭터는 가장 오래 쉰 쪽이 올라간다.
//
// 층 키: 1층 = null(이 머신 층), 2층부터 `local:2`, `local:3`… — `remoteFloors.ts`의 `floor` 값에 다른 머신의
// 기기 id와 함께 들어간다. 다른 머신도 같은 규칙으로 나눈다: 그 머신 1층은 기기 id, 2층부터 `기기id#2`…

import { BREAK_ROOM_RECT, type OfficeMap } from "./mapData";
import { isWalkable } from "../world/pathing";
import type { DeskTier } from "./deskAssignment";

export interface FloorCandidate {
  id: string;
  tier: DeskTier;
  /** 수동 지정 책상 인덱스. 범위 안이고 그 책상의 주인(id 순 선착)이면 1층에 고정된다. */
  assignedDeskIndex?: number;
  /**
   * 층을 지킬 우선순위에 쓰는 논리 시각. 활성 캐릭터는 활성이 된 시각(작을수록 오래 일함 → 남는다),
   * 그 밖은 마지막으로 활성이던 시각(클수록 최근 → 남는다). 없으면 0.
   */
  since?: number;
}

export interface FloorShape {
  /** 층 하나의 책상 수. */
  desks: number;
  /** 층 하나의 정원(책상 수 + 탕비실 정원). */
  capacity: number;
}

/** 씬 맵의 층 모양: 책상 수와 정원(책상 + 탕비실의 걸을 수 있는 칸). */
export function floorShape(map: OfficeMap): FloorShape {
  const rect = map.breakRoom ?? BREAK_ROOM_RECT;
  let lounge = 0;
  for (let ty = rect.y; ty < rect.y + rect.h; ty++) {
    for (let tx = rect.x; tx < rect.x + rect.w; tx++) if (isWalkable(map, tx, ty)) lounge += 1;
  }
  return { desks: map.desks.length, capacity: map.desks.length + lounge };
}

export interface FloorPlan {
  /** 층 수(1 이상). */
  count: number;
  /** agentId → 층 번호(1부터). */
  floorOf: Map<string, number>;
}

const TIER_ORDER: readonly DeskTier[] = ["active", "open", "idle"];

/**
 * 캐릭터를 층에 나눈다. 입력 순서 무관, 결정적. `prev`(agentId → 층 번호)는 직전 배정이다.
 * 퇴근 캐릭터는 호출하는 쪽이 입력에서 뺀다.
 */
export function assignFloors(shape: FloorShape, candidates: readonly FloorCandidate[], prev?: ReadonlyMap<string, number>): FloorPlan {
  const desks = Math.max(0, shape.desks);
  const capacity = Math.max(1, shape.capacity, desks);
  const byId = new Map<string, FloorCandidate>();
  for (const c of [...candidates].sort((a, b) => cmp(a.id, b.id))) if (!byId.has(c.id)) byId.set(c.id, c);
  const all = [...byId.values()];

  // 지정석 주인(assignDesks의 1차와 같은 규칙: id 순 선착 1명).
  const pinned = new Set<string>();
  const taken = new Set<number>();
  for (const c of all) {
    const i = c.assignedDeskIndex;
    if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= desks || taken.has(i)) continue;
    taken.add(i);
    pinned.add(c.id);
  }
  const pins = pinned.size;
  const rest = all.filter((c) => !pinned.has(c.id));
  const active = rest.filter((c) => c.tier === "active").length;

  // 층 수: 활성은 책상에, 모두는 정원에 들어가야 한다. 1층은 지정석 주인이 책상·정원을 먼저 쓴다.
  let count = 1;
  const fits = (f: number) =>
    (desks === 0 || active <= desks - pins + (f - 1) * desks) && rest.length <= capacity - pins + (f - 1) * capacity;
  while (!fits(count)) count += 1;

  const deskLeft = Array.from({ length: count + 1 }, (_, f) => (f === 1 ? desks - pins : desks));
  const capLeft = Array.from({ length: count + 1 }, (_, f) => (f === 1 ? capacity - pins : capacity));
  const floorOf = new Map<string, number>();
  for (const id of pinned) floorOf.set(id, 1);

  const room = (c: FloorCandidate, f: number) => capLeft[f] > 0 && (c.tier !== "active" || desks === 0 || deskLeft[f] > 0);
  const place = (c: FloorCandidate, f: number) => {
    floorOf.set(c.id, f);
    capLeft[f] -= 1;
    if (c.tier === "active") deskLeft[f] -= 1;
  };

  for (const tier of TIER_ORDER) {
    const group = rest
      .filter((c) => c.tier === tier)
      .sort((a, b) => (tier === "active" ? (a.since ?? 0) - (b.since ?? 0) : (b.since ?? 0) - (a.since ?? 0)) || cmp(a.id, b.id));
    const later: FloorCandidate[] = [];
    // 직전 층을 지킨다(그 층이 아직 있고 자리가 있으면).
    for (const c of group) {
      const p = prev?.get(c.id);
      if (typeof p === "number" && p >= 1 && p <= count && room(c, p)) place(c, p);
      else later.push(c);
    }
    // 나머지는 1층부터 빈 층으로.
    for (const c of later) {
      let f = 1;
      while (f < count && !room(c, f)) f += 1;
      place(c, f);
    }
  }
  return { count, floorOf };
}

/** 이 머신 층 키: 1층은 null, 2층부터 `local:N`. */
export function localFloorKey(n: number): string | null {
  return n <= 1 ? null : `local:${n}`;
}

/** `local:N` 키의 층 번호. 이 머신 층 키가 아니면 null(1층은 null 키라 여기서 1을 돌려주지 않는다). */
export function parseLocalFloor(key: string | null): number | null {
  if (!key || !key.startsWith("local:")) return null;
  const n = Number(key.slice("local:".length));
  return Number.isInteger(n) && n >= 2 ? n : null;
}

/** 다른 머신 층 키: 1층은 기기 id, 2층부터 `기기id#N`. */
export function remoteFloorKey(deviceId: string, n: number): string {
  return n <= 1 ? deviceId : `${deviceId}#${n}`;
}

/** 다른 머신 층 키의 기기 id와 층 번호. 이 머신 층 키(null·`local:N`)면 null. */
export function parseRemoteFloor(key: string | null): { deviceId: string; n: number } | null {
  if (!key || parseLocalFloor(key) !== null) return null;
  const at = key.lastIndexOf("#");
  if (at > 0) {
    const n = Number(key.slice(at + 1));
    if (Number.isInteger(n) && n >= 2) return { deviceId: key.slice(0, at), n };
  }
  return { deviceId: key, n: 1 };
}

/** 층 나누기의 이어지는 상태: 직전 배정과 등급별 논리 시각. */
export interface LocalFloorsState {
  count: number;
  floorOf: ReadonlyMap<string, number>;
  /** 논리 시계 — 입력이 바뀔 때마다 1씩 오른다. */
  clock: number;
  /** 활성이 된 시각(활성인 동안만). */
  activeSince: ReadonlyMap<string, number>;
  /** 마지막으로 활성이던 시각. */
  lastActiveAt: ReadonlyMap<string, number>;
}

export const EMPTY_LOCAL_FLOORS: LocalFloorsState = {
  count: 1,
  floorOf: new Map(),
  clock: 0,
  activeSince: new Map(),
  lastActiveAt: new Map(),
};

export interface LocalFloorInput {
  id: string;
  tier: DeskTier;
  assignedDeskIndex?: number;
}

/**
 * 출근한 캐릭터 목록이 바뀔 때 다음 층 상태. 활성이 된 시각·마지막 활성 시각을 이어 적고 직전 배정을 넣어 다시
 * 나눈다. 같은 결과면 `floorOf` 참조를 그대로 둔다(씬이 헛되이 다시 맞추지 않게).
 */
export function stepLocalFloors(prev: LocalFloorsState, shape: FloorShape, agents: readonly LocalFloorInput[]): LocalFloorsState {
  const clock = prev.clock + 1;
  const activeSince = new Map<string, number>();
  const lastActiveAt = new Map<string, number>();
  for (const a of agents) {
    if (a.tier === "active") {
      activeSince.set(a.id, prev.activeSince.get(a.id) ?? clock);
      lastActiveAt.set(a.id, clock);
    } else {
      const last = prev.lastActiveAt.get(a.id);
      if (last !== undefined) lastActiveAt.set(a.id, last);
    }
  }
  const plan = assignFloors(
    shape,
    agents.map((a) => ({
      id: a.id,
      tier: a.tier,
      assignedDeskIndex: a.assignedDeskIndex,
      since: a.tier === "active" ? activeSince.get(a.id) : lastActiveAt.get(a.id),
    })),
    prev.floorOf,
  );
  const same = plan.floorOf.size === prev.floorOf.size && [...plan.floorOf].every(([id, f]) => prev.floorOf.get(id) === f);
  return { count: plan.count, floorOf: same ? prev.floorOf : plan.floorOf, clock, activeSince, lastActiveAt };
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

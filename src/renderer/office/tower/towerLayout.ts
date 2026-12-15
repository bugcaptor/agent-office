// src/renderer/office/tower/towerLayout.ts
//
// 저장소 타워의 순수 배치. 등록부(층 순서)·층별 책상 수요 → 층 목록과 맵 하나(`OfficeMap`), 그리고 저장소 단위 책상 배정.
// Pixi·DOM·스토어 없이 입력만으로 정해진다(앱과 웹이 같은 결과를 그린다).
//
// 층은 위에서부터 저장소 층(등록부 order가 큰 것 = 위층) → 회의실 → 로비 → 지하 서버실, 맨 아래에 기초 한 줄이다.
// 사이드뷰: 층 띠는 폭 20 타일이고 맨 아래 줄 하나만 걷는 바닥이다(그 위 줄들은 뒷벽 — 그림만 그린다). 양 끝(tx0·tx19)은
// 외벽, 오른쪽 tx18은 엘리베이터 문이다. 저장소·회의실·서버실 층은 높이 3(48px), 로비는 4(64px).
// 책상은 바닥 줄의 좌석이다(캐릭터가 책상 뒤에 앉아 정면이 보이고 책상 그림이 다리를 가린다). 저장소 층 책상은 4개이고, 그 층에서
// 일하는 캐릭터가 더 많으면 그 층만 8개로 촘촘해진다. 그보다 많으면 남는 사람은 그 층 빈 바닥(선 자리 `stands`)에 선다.
// 그림은 `TowerScene`(아틀라스 `art/`)이 그린다 — 의미 타일은 걷기·좌석 계약만 정한다.
import { L, type DeskSlot, type MeetingRoom, type OfficeMap, type TileRect } from "../map/mapData";
import { hashStringToSeed } from "../gen/prng";

export const TOWER_WIDTH = 20;
/** 저장소 층 기본 책상 수와 촘촘하게 둘 때의 상한. */
export const REPO_DESKS = 4;
export const REPO_DESKS_MAX = 8;
/** 로비 공용 책상 수(저장소 없음·모르는 저장소에서 일하는 캐릭터)와 상한. */
export const LOBBY_DESKS = 3;
export const LOBBY_DESKS_MAX = 4;
/** 엘리베이터 문 칸(층마다 바닥 줄). */
export const ELEVATOR_TX = 18;
/** 사이드뷰 착석: 발을 바닥선보다 이만큼 올린다(의자 위). 앞의 책상·탁자(높이 13)가 허리 아래를 가린다. */
export const SEAT_LIFT_PX = 9;
/**
 * 캐릭터 몸 겉보기 배율(16px 캐릭터 → 16 × 이 값). 가구·층에 비해 캐릭터가 작아 키운다. 머리 위 `!`·말풍선·이름표 자리·누르는 영역은
 * 모두 이 값을 따른다(`OfficeWorld` 옵션 `characterScale`). 정수로 둔다 — 1.75 같은 값은 nearest로 그릴 때 원본 픽셀 폭이 고르지 않다.
 */
export const CHARACTER_SCALE = 2;
/** 층 높이(타일). */
export const FLOOR_H = 3;
export const LOBBY_H = 4;

export const LOBBY_ID = "@lobby";
export const MEETING_ID = "@meeting";
export const SERVER_ID = "@server";

export type TowerFloorKind = "repo" | "meeting" | "lobby" | "server";

/** 등록부 항목 중 타워가 쓰는 것. `order`가 클수록 위층. */
export interface TowerRepoInput {
  id: string;
  key: string;
  name: string;
  note?: string;
  order: number;
}

export interface TowerFloor {
  /** 저장소 층은 등록부 id, 고정 층은 `@lobby`·`@meeting`·`@server`. */
  id: string;
  kind: TowerFloorKind;
  repo?: TowerRepoInput;
  /** 층 띠 첫 줄(벽)의 타일 y. */
  y: number;
  /** 층 띠 높이(타일, 벽 줄 포함). */
  h: number;
  /** 책상 수(저장소 층·로비). 회의실·서버실은 0. */
  deskCount: number;
  /** 이 층 책상(맵 `desks`의 일부, 인덱스는 맵 전체 기준). */
  desks: DeskSlot[];
  /**
   * 책상이 다 찼을 때 남는 사람이 서는 바닥 자리(좌석 칸이 아닌 바닥 줄 칸, 발은 바닥선). 맵 `desks`에 없고 인덱스는 음수라
   * 빈 책상 누르기·노트북·수상 트로피와 섞이지 않는다. 층 모양이 같으면 같은 객체다(배정이 바뀐 줄 알지 않게).
   */
  stands: DeskSlot[];
}

export interface TowerLayout {
  /** 위층부터. */
  floors: TowerFloor[];
  map: OfficeMap;
  /** 층 모양(층 순서·높이)이 같으면 같은 문자열 — 맵을 다시 만들지 판단한다. */
  shapeKey: string;
  /** 지하 서버실 랙 자리(타일 x, 바닥 줄 y). 첫 랙이 저장소 점검을 연다. */
  racks: { tx: number; ty: number }[];
}

export interface TowerShapeInput {
  repos: readonly TowerRepoInput[];
  /** 층 id → 그 층 책상에 앉을 캐릭터 수(없으면 0). 로비는 `LOBBY_ID`. */
  demand?: ReadonlyMap<string, number>;
}

/** 위층부터의 저장소 순서(order 큰 것 먼저, 같으면 id). */
export function towerRepoOrder(repos: readonly TowerRepoInput[]): TowerRepoInput[] {
  return [...repos].sort((a, b) => b.order - a.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const WALL_ROW = "W".repeat(TOWER_WIDTH);
/** 로비 줄 칸(안내 데스크 왼쪽으로). 더 길면 끝에 "+N" 표지 — 바닥 한 줄이라 쉬는 자리를 남긴다. */
const QUEUE_SLOTS = 4;

/** 바닥 줄: 외벽 · 안쪽 17칸 · 엘리베이터 문 · 외벽. `marks`는 안쪽 칸(tx) → 의미 글자. */
function floorRow(marks: Readonly<Record<number, string>> = {}): string {
  let inner = "";
  for (let tx = 1; tx <= 17; tx++) inner += marks[tx] ?? "F";
  return `W${inner}FW`;
}

/** 높이 h 띠: 뒷벽 h-1줄 + 바닥 줄. */
function band(h: number, floor: string): string[] {
  return [...Array.from({ length: h - 1 }, () => WALL_ROW), floor];
}

/** 저장소 층 좌석 x(책상 가운데). 4개는 넉넉하게, 그 이상은 촘촘하게 8개. */
export function repoSeatXs(demand: number): number[] {
  return demand <= REPO_DESKS ? [5, 8, 11, 14] : [2, 4, 6, 8, 10, 12, 14, 16];
}

/** 선 자리 x: 바닥 줄 안쪽 칸(1~17) 중 좌석이 아닌 칸. 로비는 라운지를 비운다. */
export function standXs(kind: TowerFloorKind, seats: readonly number[]): number[] {
  const from = kind === "lobby" ? LOUNGE.x + LOUNGE.w : 1;
  const out: number[] = [];
  for (let tx = from; tx <= 17; tx++) if (!seats.includes(tx)) out.push(tx);
  return out;
}

/** 로비 공용 책상 좌석 x. */
export function lobbySeatXs(demand: number): number[] {
  return demand <= LOBBY_DESKS ? [8, 10, 12] : [7, 9, 11, 13];
}

/** 로비 라운지(쉬는 캐릭터) 칸 범위. */
export const LOUNGE = { x: 1, w: 6 } as const;
/** 로비 안내 데스크(보스) 칸. 바닥 줄 바로 위 뒷벽에 두어 걷기를 막지 않는다. */
export const RECEPTION = { x: 15, w: 2 } as const;
/** 커피 머신 앞 칸(카운터 바로 왼쪽). */
export const COFFEE_TX = RECEPTION.x - 1;
/** 회의실 의자 칸(0번 = 사회자). */
export const MEETING_SEATS_X = [6, 7, 8, 9, 10] as const;
/** 서버 랙 칸. */
export const RACKS_X = [4, 7, 10, 13] as const;

/** 타워 맵과 층 목록을 만든다. 같은 입력이면 같은 결과(등록부 순서와 무관). */
export function buildTower(input: TowerShapeInput): TowerLayout {
  const demand = input.demand ?? new Map<string, number>();
  const rows: string[] = [];
  const floors: TowerFloor[] = [];
  const desks: DeskSlot[] = [];
  let standIndex = -1;
  const push = (id: string, kind: TowerFloorKind, lines: string[], seats: readonly number[], repo?: TowerRepoInput) => {
    const y = rows.length;
    const walk = y + lines.length - 1;
    const mine: DeskSlot[] = seats.map((tx, i) => ({ index: desks.length + i, seat: { tx, ty: walk, sinkPx: -SEAT_LIFT_PX }, facing: "down" }));
    desks.push(...mine);
    const stands: DeskSlot[] = seats.length
      ? standXs(kind, seats).map((tx) => ({ index: standIndex--, seat: { tx, ty: walk, sinkPx: 0 }, facing: "down" }))
      : [];
    floors.push({ id, kind, repo, y, h: lines.length, deskCount: seats.length, desks: mine, stands });
    rows.push(...lines);
  };
  for (const repo of towerRepoOrder(input.repos)) {
    push(repo.id, "repo", band(FLOOR_H, floorRow()), repoSeatXs(demand.get(repo.id) ?? 0), repo);
  }
  const meetingWalk = rows.length + FLOOR_H - 1;
  push(MEETING_ID, "meeting", band(FLOOR_H, floorRow(Object.fromEntries(MEETING_SEATS_X.map((x) => [x, "M"])))), []);
  const lobbyWalk = rows.length + LOBBY_H - 1;
  push(LOBBY_ID, "lobby", band(LOBBY_H, floorRow()), lobbySeatXs(demand.get(LOBBY_ID) ?? 0));
  const serverWalk = rows.length + FLOOR_H - 1;
  push(SERVER_ID, "server", band(FLOOR_H, floorRow()), []);
  rows.push(WALL_ROW); // 기초

  const tiles = rows.map(L);
  const bossDesk: TileRect = { x: RECEPTION.x, y: lobbyWalk - 1, w: RECEPTION.w, h: 2 };
  const queueSlots = Array.from({ length: QUEUE_SLOTS }, (_, i) => ({ tx: RECEPTION.x - 1 - i, ty: lobbyWalk }));
  const breakRoom: TileRect = { x: LOUNGE.x, y: lobbyWalk, w: LOUNGE.w, h: 1 };
  const meetingRoom: MeetingRoom = {
    rect: { x: MEETING_SEATS_X[0], y: meetingWalk, w: MEETING_SEATS_X.length, h: 1 },
    seats: MEETING_SEATS_X.map((tx, i) => ({
      tx,
      ty: meetingWalk,
      facing: i === 0 ? ("right" as const) : i === MEETING_SEATS_X.length - 1 ? ("left" as const) : ("down" as const),
      sinkPx: -SEAT_LIFT_PX,
    })),
  };
  const map: OfficeMap = {
    width: TOWER_WIDTH,
    height: tiles.length,
    tiles,
    desks,
    breakRoom,
    bossDesk,
    queueSlots,
    // 카운터(안내 데스크) 왼쪽 끝 앞 — 상판 위 에스프레소 머신을 보고 선다. 타워는 줄을 세우지 않아 줄 칸과 겹치지 않는다.
    coffeeSpot: { tx: COFFEE_TX, ty: lobbyWalk, facing: "right" },
    meetingRoom,
    floorBands: floors.map((f) => ({ y: f.y, h: f.h })),
    elevator: { tx: ELEVATOR_TX, doorRows: floors.map((f) => f.y + f.h - 1), home: floors.findIndex((f) => f.id === LOBBY_ID) },
  };
  const racks = RACKS_X.map((tx) => ({ tx, ty: serverWalk }));
  return { floors, map, shapeKey: floors.map((f) => `${f.id}:${f.h}:${f.deskCount}`).join("|"), racks };
}

/** 타일 줄 → 그 줄이 속한 층(기초·맵 밖이면 null). */
export function floorAtRow(layout: TowerLayout, ty: number): TowerFloor | null {
  for (const f of layout.floors) if (ty >= f.y && ty < f.y + f.h) return f;
  return null;
}

/** 세션 저장소 key → 그 저장소 층 id. 홈(없음)·등록부에 없는 저장소는 로비(공용 책상). */
export function floorIdOfRepoKey(repos: readonly TowerRepoInput[], repoKey: string | undefined | null): string {
  if (!repoKey) return LOBBY_ID;
  return repos.find((r) => r.key === repoKey)?.id ?? LOBBY_ID;
}

/** 책상에 앉을 캐릭터: 에이전트 CLI가 떠 있거나 답을 기다리는 캐릭터와 그 세션 저장소 층. */
export interface TowerWorker {
  id: string;
  floorId: string;
}

export interface TowerSeat {
  floorId: string;
  /** 층 안 책상 순번(0부터). 층이 커지거나 줄어도 같은 층이면 이 값으로 자리를 지킨다. 책상 수 이상이면 선 자리(`stands`). */
  slot: number;
  desk: DeskSlot;
}

/** 층별 책상 수요(층 id → 일하는 캐릭터 수). `buildTower`의 `demand`로 넘긴다. */
export function towerDemand(workers: readonly TowerWorker[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const w of workers) out.set(w.floorId, (out.get(w.floorId) ?? 0) + 1);
  return out;
}

/**
 * 저장소 단위 책상 배정. 캐릭터는 자기 층 책상에만 앉는다(층이 없는 저장소 id는 로비 공용 책상). 같은 층 안에서는 직전
 * 자리(`prev`)를 지키고, 새로 앉는 캐릭터는 id 순으로 해시 선호 책상부터 빈 곳을 찾는다. 책상보다 사람이 많으면 남는 사람은
 * 그 층 선 자리(`stands`, 왼쪽부터)에 선다 — 로비로 내려가지 않는다. 선 자리마저 모자라면 결과에 없다. 입력 순서와 무관하다.
 */
export function assignTowerDesks(
  layout: TowerLayout,
  workers: readonly TowerWorker[],
  prev?: ReadonlyMap<string, { floorId: string; slot: number }>,
): Map<string, TowerSeat> {
  const floors = new Map(layout.floors.map((f) => [f.id, f]));
  const byFloor = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const w of [...workers].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    const f = floors.get(w.floorId);
    const id = f && f.desks.length ? f.id : LOBBY_ID;
    byFloor.set(id, [...(byFloor.get(id) ?? []), w.id]);
  }
  const out = new Map<string, TowerSeat>();
  for (const [floorId, ids] of byFloor) {
    const floor = floors.get(floorId);
    if (!floor) continue;
    const n = floor.desks.length;
    const total = n + floor.stands.length;
    const taken = new Array<string | null>(total).fill(null);
    const fresh: string[] = [];
    for (const id of ids) {
      const p = prev?.get(id);
      if (p && p.floorId === floorId && p.slot >= 0 && p.slot < n && taken[p.slot] === null) taken[p.slot] = id;
      else fresh.push(id);
    }
    const left: string[] = [];
    for (const id of fresh) {
      const start = hashStringToSeed(id) % Math.max(1, n);
      let placed = false;
      for (let k = 0; k < n; k++) {
        const s = (start + k) % n;
        if (taken[s] === null) {
          taken[s] = id;
          placed = true;
          break;
        }
      }
      if (!placed) left.push(id);
    }
    // 책상을 못 받은 사람: 직전 선 자리를 지키고, 나머지는 왼쪽 빈 선 자리부터.
    const rest: string[] = [];
    for (const id of left) {
      const p = prev?.get(id);
      if (p && p.floorId === floorId && p.slot >= n && p.slot < total && taken[p.slot] === null) taken[p.slot] = id;
      else rest.push(id);
    }
    for (const id of rest) {
      const s = taken.indexOf(null, n);
      if (s === -1) break;
      taken[s] = id;
    }
    taken.forEach((id, slot) => {
      if (id) out.set(id, { floorId, slot, desk: slot < n ? floor.desks[slot] : floor.stands[slot - n] });
    });
  }
  return out;
}

/** 층 상태(답 대기 → 작업 중 → 안 읽음 → 쉼). 웹 저장소 목록(`repo_routes::summarize`)과 같은 순서다. */
export type TowerFloorState = "human" | "working" | "unread" | "idle";
/** 창문 불빛: 깜박임(답 대기)·켜짐(작업 중)·안 읽은 완료·흐림(세션만 있음)·꺼짐(빈 층). */
export type TowerLight = "alert" | "lit" | "unread" | "dim" | "dark";

export function towerLight(state: TowerFloorState, workers: number): TowerLight {
  if (state === "human") return "alert";
  if (state === "working") return "lit";
  if (state === "unread") return "unread";
  return workers > 0 ? "dim" : "dark";
}

/**
 * 간판을 끌어 놓은 타일 줄 → 저장소 층 자리(아래층부터 인덱스). 저장소 층 위(지붕 위)는 맨 위, 저장소 층 아래(회의실·로비 쪽)는
 * 맨 아래다. 저장소가 없으면 0.
 */
export function repoDropIndex(layout: TowerLayout, ty: number): number {
  const repos = layout.floors.filter((f) => f.kind === "repo");
  if (!repos.length) return 0;
  const n = repos.length;
  if (ty < repos[0].y) return n - 1;
  for (let i = 0; i < n; i++) {
    const f = repos[i];
    if (ty >= f.y && ty < f.y + f.h) return n - 1 - i;
  }
  return 0;
}

/** 아래층부터의 id 목록에서 `dragged`를 `index` 자리로 옮긴다. 모르는 id면 그대로. */
export function reorderFloors(idsBottomUp: readonly string[], dragged: string, index: number): string[] {
  const from = idsBottomUp.indexOf(dragged);
  if (from === -1) return [...idsBottomUp];
  const rest = idsBottomUp.filter((id) => id !== dragged);
  const at = Math.max(0, Math.min(rest.length, index));
  return [...rest.slice(0, at), dragged, ...rest.slice(at)];
}

/** 층 띠 번호(맵 `floorBands` 기준). 띠 밖이면 -1. 타일 y는 픽셀 y에서 구한다(발 위치는 타일 아래 끝이므로 1px 올려 본다). */
export function bandAtPx(map: OfficeMap, py: number, tile: number): number {
  const bands = map.floorBands;
  if (!bands) return -1;
  const ty = Math.floor((py - 1) / tile);
  for (let i = 0; i < bands.length; i++) if (ty >= bands[i].y && ty < bands[i].y + bands[i].h) return i;
  return -1;
}


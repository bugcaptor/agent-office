// src/renderer/office/tower/towerLayout.ts
//
// 저장소 타워의 순수 배치. 등록부(층 순서)·층별 책상 수요 → 층 목록과 맵 하나(`OfficeMap`), 그리고 저장소 단위 책상 배정.
// Pixi·DOM·스토어 없이 입력만으로 정해진다(앱과 웹이 같은 결과를 그린다).
//
// 층은 위에서부터 저장소 층(등록부 order가 큰 것 = 위층) → 회의실 → 로비 → 지하 서버실, 맨 아래에 기초 한 줄이다.
// 층 띠는 폭 20 타일이고 첫 줄은 벽(층 슬래브, 간판·창문 불빛 자리), 오른쪽 끝(tx18)은 엘리베이터 칸이라 맨 아래 줄만
// 걸을 수 있다. 저장소 층은 높이 4(책상 4개 + 복도)이고, 그 층에서 일하는 캐릭터가 책상보다 많으면 그 층만 책상 줄을 더한다.
// 의미 타일 계약(`mapData.Tile`)은 사무실 맵과 같다 — 기존 타일 그리기·경로·탕비실·줄·회의실 코드가 그대로 돈다.
import { L, deriveDesks, meetingRoomAt, type DeskSlot, type MeetingRoom, type OfficeMap, type TileRect } from "../map/mapData";
import { hashStringToSeed } from "../gen/prng";

export const TOWER_WIDTH = 20;
/** 저장소 층 책상 줄 하나의 책상 수. */
export const REPO_DESKS_PER_ROW = 4;
/** 로비 공용 책상 줄 하나의 책상 수(저장소 없음·모르는 저장소에서 일하는 캐릭터). */
export const LOBBY_DESKS_PER_ROW = 3;
/** 엘리베이터 칸(층마다 맨 아래 줄만 걸을 수 있다). */
export const ELEVATOR_TX = 18;

export const LOBBY_ID = "@lobby";
export const MEETING_ID = "@meeting";
export const SERVER_ID = "@server";

export type TowerFloorKind = "repo" | "meeting" | "lobby" | "server";

/** 등록부 항목 중 타워가 쓰는 것. `order`가 클수록 위층. */
export interface TowerRepoInput {
  id: string;
  key: string;
  name: string;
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
  /** 책상 줄 수(저장소 층·로비). 회의실·서버실은 0. */
  deskRows: number;
  /** 이 층 책상(맵 `desks`의 일부, 인덱스는 맵 전체 기준). */
  desks: DeskSlot[];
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
// 안쪽(tx1..17) 17칸 줄 모양.
const OPEN = "F".repeat(17);
const REPO_DESK_ROW = "FDDFFDDFFDDFFDDFF";
const LOBBY_DESK_ROW = "FDDFFDDFFDDFFFFFF";
const LOBBY_DESK_ROW_BOSS = "FDDFFDDFFDDFFFFBF"; // tx16 = 보스 책상 위
const LOBBY_QUEUE_ROW = "FFFFFFFFFFFFFFFBF"; // tx16 = 보스 책상 아래, 줄은 tx15부터 서쪽
const LOBBY_LOUNGE_1 = "FRRRRRRRRRRFFFFFF";
const LOBBY_LOUNGE_2 = "FRRRRRRRRRRFTTFFF";
const LOBBY_COUNTER = "PFCCCCCCFFFFFFFFF";
const MEETING_1 = "FFMMMMMFFFFFFFFPF";
const MEETING_2 = "FFMTTTMFFFFFFFFFF";
const MEETING_3 = "FFMMMMMFFFFFFFFFF";
const QUEUE_SLOTS = 8;

/** 안쪽 줄들 → 층 띠(벽 줄 + 줄마다 왼쪽 벽·엘리베이터 칸·오른쪽 벽). 엘리베이터 칸은 맨 아래 줄만 열린다. */
function strip(inner: readonly string[]): string[] {
  return [WALL_ROW, ...inner.map((row, i) => `W${row}${i === inner.length - 1 ? "F" : "W"}W`)];
}

function deskRowsFor(demand: number, perRow: number): number {
  return Math.max(1, Math.ceil(demand / perRow));
}

function repoStrip(rows: number): string[] {
  const inner: string[] = [];
  for (let r = 0; r < rows; r++) inner.push(OPEN, REPO_DESK_ROW);
  inner.push(OPEN);
  return strip(inner);
}

function lobbyStrip(rows: number): string[] {
  const inner: string[] = [];
  for (let r = 0; r < rows; r++) inner.push(OPEN, r === rows - 1 ? LOBBY_DESK_ROW_BOSS : LOBBY_DESK_ROW);
  inner.push(LOBBY_QUEUE_ROW, LOBBY_LOUNGE_1, LOBBY_LOUNGE_2, LOBBY_COUNTER);
  return strip(inner);
}

/** 타워 맵과 층 목록을 만든다. 같은 입력이면 같은 결과(등록부 순서와 무관). */
export function buildTower(input: TowerShapeInput): TowerLayout {
  const demand = input.demand ?? new Map<string, number>();
  const rows: string[] = [];
  const floors: Omit<TowerFloor, "desks">[] = [];
  const push = (id: string, kind: TowerFloorKind, lines: string[], deskRows: number, repo?: TowerRepoInput) => {
    floors.push({ id, kind, repo, y: rows.length, h: lines.length, deskRows });
    rows.push(...lines);
  };
  for (const repo of towerRepoOrder(input.repos)) {
    const r = deskRowsFor(demand.get(repo.id) ?? 0, REPO_DESKS_PER_ROW);
    push(repo.id, "repo", repoStrip(r), r, repo);
  }
  const meetingY = rows.length;
  push(MEETING_ID, "meeting", strip([MEETING_1, MEETING_2, MEETING_3]), 0);
  const lobbyRows = deskRowsFor(demand.get(LOBBY_ID) ?? 0, LOBBY_DESKS_PER_ROW);
  const lobbyY = rows.length;
  push(LOBBY_ID, "lobby", lobbyStrip(lobbyRows), lobbyRows);
  const serverY = rows.length;
  push(SERVER_ID, "server", strip([OPEN, OPEN, OPEN]), 0);
  rows.push(WALL_ROW); // 기초

  const tiles = rows.map(L);
  const desks = deriveDesks(tiles);
  const bossTop = lobbyY + 2 * lobbyRows; // 마지막 공용 책상 줄
  const bossDesk: TileRect = { x: 16, y: bossTop, w: 1, h: 2 };
  const queueY = bossTop + 1;
  const queueSlots = Array.from({ length: QUEUE_SLOTS }, (_, i) => ({ tx: 15 - i, ty: queueY }));
  const breakRoom: TileRect = { x: 2, y: queueY + 1, w: 10, h: 2 };
  const meetingRoom: MeetingRoom = meetingRoomAt(3, meetingY + 1);
  const withDesks: TowerFloor[] = floors.map((f) => ({ ...f, desks: desks.filter((d) => d.seat.ty > f.y && d.seat.ty < f.y + f.h) }));
  const map: OfficeMap = {
    width: TOWER_WIDTH,
    height: tiles.length,
    tiles,
    desks,
    breakRoom,
    bossDesk,
    queueSlots,
    meetingRoom,
    floorBands: floors.map((f) => ({ y: f.y, h: f.h })),
    elevator: { tx: ELEVATOR_TX, doorRows: floors.map((f) => f.y + f.h - 1), home: floors.findIndex((f) => f.id === LOBBY_ID) },
  };
  const racks = [2, 4, 6, 8].map((tx) => ({ tx, ty: serverY + 3 }));
  return { floors: withDesks, map, shapeKey: floors.map((f) => `${f.id}:${f.h}`).join("|"), racks };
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

/** 책상에 앉을 캐릭터: 에이전트 CLI가 떠 있고(셸 캐릭터 아님) 그 세션 저장소 층. */
export interface TowerWorker {
  id: string;
  floorId: string;
}

export interface TowerSeat {
  floorId: string;
  /** 층 안 책상 순번(0부터). 층이 커지거나 줄어도 같은 층이면 이 값으로 자리를 지킨다. */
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
 * 결과에 없다(로비에서 쉰다). 입력 순서와 무관하다.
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
    const taken = new Array<string | null>(n).fill(null);
    const fresh: string[] = [];
    for (const id of ids) {
      const p = prev?.get(id);
      if (p && p.floorId === floorId && p.slot >= 0 && p.slot < n && taken[p.slot] === null) taken[p.slot] = id;
      else fresh.push(id);
    }
    for (const id of fresh) {
      const start = hashStringToSeed(id) % Math.max(1, n);
      for (let k = 0; k < n; k++) {
        const s = (start + k) % n;
        if (taken[s] === null) {
          taken[s] = id;
          break;
        }
      }
    }
    taken.forEach((id, slot) => {
      if (id) out.set(id, { floorId, slot, desk: floor.desks[slot] });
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


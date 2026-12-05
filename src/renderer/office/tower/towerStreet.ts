// src/renderer/office/tower/towerStreet.ts
//
// 타워 옆 건물(순수). 머신 연동 호스트에서는 이 머신 타워 오른쪽에 연동 머신마다 건물이 하나씩 선다. 지금 보는 건물(주인공)은
// 타워 씬이 크게 그리고, 나머지는 멀리 보기 배율의 작은 건물(층마다 얇은 띠 · 상태 등 · 사람 점)로 그 양옆에 선다 — 주인공보다
// 앞(왼쪽)에 있는 건물은 왼쪽에, 뒤는 오른쪽에. 작은 건물을 누르면 그 건물이 주인공이 된다(카메라가 그 건물로).
// 끊긴 머신 건물은 어둡게(불 꺼짐·사람 점 없음) 그린다.
//
// 여기는 순서·자리·띠 높이만 정한다. 그리기는 `TowerScene`(`drawStreet`)이 한다.
import { LOBBY_ID, MEETING_ID, SERVER_ID, floorIdOfRepoKey, towerLight, towerRepoOrder, type TowerFloorKind, type TowerLight } from "./towerLayout";
import { HERE_BUILDING, type TowerCharacter, type TowerRepo, type TowerSnapshot } from "./towerTypes";

/** 작은 건물 폭(화면 px). */
export const MINI_W = 84;
/** 건물 사이 틈(화면 px). */
export const MINI_GAP = 14;
/** 화면 폭이 이보다 좁으면 옆 건물을 그리지 않는다(건물 고르기 탭으로만 옮긴다). */
export const MINI_MIN_VIEW = 520;
/** 옆 건물이 차지할 수 있는 화면 폭 비율(한쪽). */
const MINI_MAX_SHARE = 0.36;
/** 층 종류별 띠 높이(화면 px). 저장소 층은 건물이 너무 높으면 줄어든다. */
export const MINI_BAND_H: Record<TowerFloorKind, number> = { repo: 8, meeting: 6, lobby: 10, server: 6 };
/** 저장소 층 띠 최소 높이. */
const MINI_REPO_MIN = 2;
/** 지붕 높이와 이름표 자리(지붕 위). */
export const MINI_ROOF = 4;
export const MINI_LABEL = 16;

/** 거리에 선 건물 하나(이 머신 또는 연동 머신). */
export interface StreetBuilding {
  id: string;
  name: string;
  online: boolean;
  /** 이 머신 건물. */
  here: boolean;
  repos: readonly TowerRepo[];
  characters: readonly TowerCharacter[];
}

/** 거리 순서: 이 머신 건물이 맨 왼쪽, 그다음 연동 머신(호스트가 준 순서). */
export function streetOrder(snap: Pick<TowerSnapshot, "repos" | "characters" | "buildings" | "text">): StreetBuilding[] {
  return [
    { id: HERE_BUILDING, name: snap.text.here ?? "", online: true, here: true, repos: snap.repos, characters: snap.characters },
    ...(snap.buildings ?? []).map((b) => ({ id: b.id, name: b.name, online: b.online, here: false, repos: b.repos, characters: b.characters })),
  ];
}

/** 지금 보는 건물 id: 호스트가 고른 건물이 거리에 있으면 그것, 아니면 이 머신. */
export function subjectOf(snap: Pick<TowerSnapshot, "building" | "buildings">): string {
  const want = snap.building;
  return want && want !== HERE_BUILDING && snap.buildings?.some((b) => b.id === want) ? want : HERE_BUILDING;
}

/** 주인공과 그 왼쪽(가까운 것이 끝)·오른쪽(가까운 것이 앞) 건물. */
export function streetSplit(all: readonly StreetBuilding[], subject: string): { subject: StreetBuilding; left: StreetBuilding[]; right: StreetBuilding[] } {
  const i = Math.max(0, all.findIndex((b) => b.id === subject));
  return { subject: all[i], left: all.slice(0, i), right: all.slice(i + 1) };
}

/** 한쪽 옆 건물 `count`채가 차지할 화면 폭(px). 화면이 좁거나 건물이 없으면 0. */
export function sideReserve(count: number, viewW: number): number {
  if (count <= 0 || viewW < MINI_MIN_VIEW) return 0;
  const want = count * (MINI_W + MINI_GAP) + MINI_GAP;
  const cap = Math.floor(viewW * MINI_MAX_SHARE);
  // 하나도 못 들어가면 자리를 두지 않는다.
  return cap < MINI_W + 2 * MINI_GAP ? 0 : Math.min(want, cap);
}

/** 자리(`reserve` px)에 들어가는 작은 건물 수. */
export function sideSlots(reserve: number): number {
  return reserve <= 0 ? 0 : Math.max(0, Math.floor((reserve - MINI_GAP) / (MINI_W + MINI_GAP)));
}

/** 작은 건물의 층 띠 하나. y는 땅(로비 바닥)에서 위로 잰 띠 위쪽(음수 = 땅 위), 서버실은 땅 아래(양수). */
export interface MiniBand {
  id: string;
  kind: TowerFloorKind;
  name: string;
  y: number;
  h: number;
  light: TowerLight;
  /** 방 불이 켜졌다(끊긴 머신이면 늘 꺼짐). */
  lit: boolean;
  /** 이 층에 선 캐릭터: 답 대기·일함·쉼. */
  people: ReadonlyArray<"waiting" | "working" | "idle">;
  /** 저장소 key(저장소 층만). */
  repoKey?: string;
}

export interface MiniTower {
  bands: MiniBand[];
  /** 땅 위 높이(지붕 빼고, px). */
  above: number;
  /** 땅 아래 깊이(px). */
  below: number;
}

/** 캐릭터가 선 층: CLI가 떠 있으면 그 세션 저장소 층(모르면 로비), 아니면 로비. */
function floorOfCharacter(repos: readonly TowerRepo[], c: TowerCharacter): string {
  return c.atWork ? floorIdOfRepoKey(repos, c.repoKey) : LOBBY_ID;
}

/**
 * 작은 건물의 띠들(위층부터). 땅 위 높이가 `maxAbove`를 넘으면 저장소 층 띠를 줄인다(최소 2px). 끊긴 건물은 불·사람이 없다.
 */
export function miniTower(b: StreetBuilding, maxAbove: number): MiniTower {
  const repos = towerRepoOrder(b.repos) as TowerRepo[];
  const fixedAbove = MINI_BAND_H.lobby + MINI_BAND_H.meeting;
  const room = Math.max(0, maxAbove - fixedAbove);
  const repoH = repos.length ? Math.max(MINI_REPO_MIN, Math.min(MINI_BAND_H.repo, Math.floor(room / repos.length))) : MINI_BAND_H.repo;
  const people = new Map<string, Array<"waiting" | "working" | "idle">>();
  if (b.online) {
    for (const c of b.characters) {
      const f = floorOfCharacter(b.repos, c);
      const list = people.get(f) ?? [];
      list.push(c.waiting ? "waiting" : c.atWork ? "working" : "idle");
      people.set(f, list);
    }
  }
  const bands: MiniBand[] = [];
  let y = -(fixedAbove + repoH * repos.length);
  for (const r of repos) {
    const light = b.online ? towerLight(r.state, r.workers) : "dark";
    bands.push({ id: r.id, kind: "repo", name: r.name, y, h: repoH, light, lit: light !== "dark", people: people.get(r.id) ?? [], repoKey: r.key });
    y += repoH;
  }
  const fixed = (id: string, kind: TowerFloorKind, light: TowerLight): MiniBand => {
    const band: MiniBand = { id, kind, name: "", y, h: MINI_BAND_H[kind], light: b.online ? light : "dark", lit: b.online && light !== "dim", people: people.get(id) ?? [] };
    y += band.h;
    return band;
  };
  bands.push(fixed(MEETING_ID, "meeting", "lit"));
  bands.push(fixed(LOBBY_ID, "lobby", "lit"));
  bands.push(fixed(SERVER_ID, "server", "dim"));
  return { bands, above: fixedAbove + repoH * repos.length, below: MINI_BAND_H.server };
}

/** 작은 건물의 일하는 수·답 대기 수(건물 고르기 탭 배지와 같은 기준). */
export function buildingSummary(b: Pick<StreetBuilding, "characters" | "online">): { working: number; waiting: number } {
  if (!b.online) return { working: 0, waiting: 0 };
  let working = 0;
  let waiting = 0;
  for (const c of b.characters) {
    if (c.waiting) waiting += 1;
    else if (c.atWork) working += 1;
  }
  return { working, waiting };
}

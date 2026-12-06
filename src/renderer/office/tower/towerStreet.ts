// src/renderer/office/tower/towerStreet.ts
//
// 타워 거리(순수): 이 머신 건물과 연동 머신 건물의 순서, 지금 크게 보는 건물(주인공) 고르기. 건물 바꾸기는 호스트의 건물 고르기
// 탭으로 하고, 타워 옆에 작은 건물을 늘 세우지는 않는다. 순서는 다른 건물로 옮겨 갈 때 미끄러지는 방향에 쓴다.
import { type TowerCharacter, type TowerRepo, type TowerSnapshot, HERE_BUILDING } from "./towerTypes";

/** 거리에 선 건물 하나(이 머신 또는 연동 머신). */
export interface StreetBuilding {
  id: string;
  name: string;
  online: boolean;
  /** 이 머신 건물. */
  here: boolean;
  repos: readonly TowerRepo[];
  characters: readonly TowerCharacter[];
  /** 그 머신 풍경(옆 건물). 이 머신 건물은 없다 — 타워가 `setScene`으로 받는다. */
  scene?: string;
}

/** 거리 순서: 이 머신 건물이 맨 왼쪽, 그다음 연동 머신(호스트가 준 순서). */
export function streetOrder(snap: Pick<TowerSnapshot, "repos" | "characters" | "buildings" | "text">): StreetBuilding[] {
  return [
    { id: HERE_BUILDING, name: snap.text.here ?? "", online: true, here: true, repos: snap.repos, characters: snap.characters },
    ...(snap.buildings ?? []).map((b) => ({ id: b.id, name: b.name, online: b.online, here: false, repos: b.repos, characters: b.characters, scene: b.scene })),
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

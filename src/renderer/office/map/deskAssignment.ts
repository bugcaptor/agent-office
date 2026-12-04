// src/renderer/office/map/deskAssignment.ts
//
// agentId -> deskSlot 배정(핫데스킹). 순수 함수 — 시계·난수 없이 입력만으로 정해진다.
//
// 우선순위: 활성(에이전트 CLI 실행 중·답 대기) > 그 밖. 셸 캐릭터는 늘 쉬는 쪽이다.
// - 자동 배정: 해시 책상(`hashStringToSeed(id) % n`)이 "선호 책상"이고 충돌은 선형 탐사로 푼다.
//   직전 배정(`prev`)을 받아 그 책상을 그대로 지킨다 — 자리가 자주 바뀌지 않게.
// - 양보: 책상보다 사람이 많을 때만 일어난다. 높은 등급이 낮은 등급의 책상을 가져가고, 같은 등급끼리는
//   지금 앉은 쪽이 지킨다. 양보는 가장 오래 쉰(lastActiveAt이 작은) 캐릭터부터.
//
// 책상을 받아도 쉬는 캐릭터는 탕비실에 있다(behaviorFsm) — 책상은 일하러 갈 때 앉을 자리다.
// 모두 자리가 있고(`prev` 없음) 등급이 섞여도 결과는 해시 배정과 같다 — 8명 이하 오피스는 그대로다.

import { hashStringToSeed } from '../gen/prng';
import type { OfficeMap, DeskSlot } from './mapData';

/** 책상 등급. active = 에이전트 CLI 실행 중이거나 답 대기, idle = 그 밖(셸 캐릭터 포함). */
export type DeskTier = 'active' | 'idle';

export interface DeskCandidate {
  id: string;
  tier: DeskTier;
  /** 마지막으로 활성이던 시각(논리 시각이어도 된다, 클수록 최근). 양보 순서에만 쓴다. 없으면 0. */
  lastActiveAt?: number;
}

/** 책상 등급 판정: 답 대기·에이전트 CLI 실행 중은 active, 셸 캐릭터와 그 밖은 idle. */
export function deskTierOf(shellAssist: boolean, cliRunning: boolean, pending: boolean): DeskTier {
  if (pending) return 'active';
  return cliRunning && !shellAssist ? 'active' : 'idle';
}

const TIER_RANK: Record<DeskTier, number> = { active: 0, idle: 1 };

/**
 * agentId → deskSlot. 입력 순서 무관, 결정적, 충돌 없음. 자리를 못 받은 캐릭터는 결과에 없다(책상 없음).
 *
 * `prev`(agentId → 책상 인덱스)는 직전 배정이다. 캐릭터가 직전 책상을 계속 쓸 수 있으면 그대로 둔다.
 */
export function assignDesks(
  map: OfficeMap,
  candidates: readonly DeskCandidate[],
  prev?: ReadonlyMap<string, number>,
): Map<string, DeskSlot> {
  const n = map.desks.length;
  const result = new Map<string, DeskSlot>();
  if (n === 0) return result;
  // id 정렬로 순서 독립성 확보(같은 id가 둘이면 앞의 것만).
  const byId = new Map<string, DeskCandidate>();
  for (const c of [...candidates].sort((a, b) => cmp(a.id, b.id))) if (!byId.has(c.id)) byId.set(c.id, c);
  const all = [...byId.values()];
  const taken = new Array<string | null>(n).fill(null);
  const valid = (i: number | undefined): i is number => typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < n;

  // 1차: 앉을 사람을 고른다. 직전 책상이 있으면 "앉아 있는 쪽"이다.
  const prevDesk = new Map<string, number>();
  const claimed = new Set<number>();
  for (const c of all) {
    const p = prev?.get(c.id);
    if (!valid(p) || claimed.has(p)) continue; // 직전 배정이 겹치면 id 순 선착
    prevDesk.set(c.id, p);
    claimed.add(p);
  }
  let winners = all;
  if (all.length > n) {
    const ranked = [...all].sort(
      (a, b) =>
        TIER_RANK[a.tier] - TIER_RANK[b.tier] ||
        Number(prevDesk.has(b.id)) - Number(prevDesk.has(a.id)) ||
        (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0) ||
        cmp(a.id, b.id),
    );
    const keep = new Set(ranked.slice(0, n).map((c) => c.id));
    winners = all.filter((c) => keep.has(c.id));
  }

  // 2차: 앉아 있던 쪽은 제자리, 새로 앉는 쪽은 id 순으로 선호 책상부터 탐사.
  for (const c of winners) {
    const p = prevDesk.get(c.id);
    if (p === undefined) continue;
    taken[p] = c.id;
    result.set(c.id, map.desks[p]);
  }
  for (const c of winners) {
    if (result.has(c.id)) continue;
    const start = hashStringToSeed(c.id) % n;
    for (let k = 0; k < n; k++) {
      const s = (start + k) % n;
      if (taken[s] === null) {
        taken[s] = c.id;
        result.set(c.id, map.desks[s]);
        break;
      }
    }
  }
  return result;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

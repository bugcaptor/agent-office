// src/renderer/office/map/deskAssignment.ts
//
// agentId -> deskSlot 배정(핫데스킹). 순수 함수 — 시계·난수 없이 입력만으로 정해진다.
//
// 우선순위: 지정석 > 활성(작업 중·답 대기) > 열림(셸만 켜짐 등, 쉬는 쪽이지만 세션은 있음) > 그 밖.
// - 지정석: AgentProfile.assignedDeskIndex(src/shared/types)가 원천. 그 책상은 등급과 무관하게 주인 몫이고,
//   지정된 책상은 자동 배정 풀에서 빠진다. 중복 지정은 id 정렬 순 선착 1명만 인정하고 나머지는 자동으로 간다.
// - 자동 배정: 해시 책상(`hashStringToSeed(id) % n`)이 "선호 책상"이고 충돌은 선형 탐사로 푼다.
//   직전 배정(`prev`)을 받아 그 책상을 그대로 지킨다 — 자리가 자주 바뀌지 않게.
// - 양보: 자동 풀보다 사람이 많을 때만 일어난다. 높은 등급이 낮은 등급의 책상을 가져가고, 같은 등급끼리는
//   지금 앉은 쪽이 지킨다. 양보는 가장 오래 쉰(lastActiveAt이 작은) 캐릭터부터.
// - 퇴근 캐릭터는 호출하는 쪽이 입력에서 뺀다(지정석 기록은 프로필에 남는다).
//
// 모두 자리가 있고(`prev` 없음) 등급이 섞여도 결과는 예전 해시 배정과 같다 — 8명 이하 오피스는 그대로다.

import { hashStringToSeed } from '../gen/prng';
import type { OfficeMap, DeskSlot } from './mapData';

/** 책상 등급. active = 세션 활성(작업 중)이거나 답 대기, open = 세션은 있지만 쉬는 쪽(셸만 켜짐), idle = 그 밖. */
export type DeskTier = 'active' | 'open' | 'idle';

export interface DeskCandidate {
  id: string;
  tier: DeskTier;
  /** 수동 지정 책상 인덱스. 없거나 범위 밖이면 자동. */
  assignedDeskIndex?: number;
  /** 마지막으로 활성이던 시각(논리 시각이어도 된다, 클수록 최근). 양보 순서에만 쓴다. 없으면 0. */
  lastActiveAt?: number;
}

/** 책상 등급 판정: 답 대기·세션 활성은 active, 셸 캐릭터(에이전트 CLI 없음)의 세션은 open(쉬는 쪽), 그 밖은 idle. */
export function deskTierOf(shellAssist: boolean, sessionActive: boolean, pending: boolean): DeskTier {
  if (pending) return 'active';
  if (!sessionActive) return 'idle';
  return shellAssist ? 'open' : 'active';
}

const TIER_RANK: Record<DeskTier, number> = { active: 0, open: 1, idle: 2 };

/**
 * agentId → deskSlot. 입력 순서 무관, 결정적, 충돌 없음. 자리를 못 받은 캐릭터는 결과에 없다(책상 없음).
 *
 * `prev`(agentId → 책상 인덱스)는 직전 배정이다. 자동 배정 캐릭터가 직전 책상을 계속 쓸 수 있으면 그대로 둔다.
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

  // 1차: 지정석. 지정된 책상 전부(승자 유무 무관)는 자동 풀에서 빠진다.
  const reserved = new Set<number>();
  for (const c of all) if (valid(c.assignedDeskIndex)) reserved.add(c.assignedDeskIndex);
  const auto: DeskCandidate[] = [];
  for (const c of all) {
    const idx = c.assignedDeskIndex;
    if (valid(idx) && taken[idx] === null) {
      taken[idx] = c.id;
      result.set(c.id, map.desks[idx]);
    } else {
      auto.push(c); // 지정 없음·범위 밖·중복 지정에서 진 쪽
    }
  }

  // 2차: 자동 풀에 앉을 사람을 고른다. 직전 책상이 아직 풀에 있으면 "앉아 있는 쪽"이다.
  const pool = n - reserved.size;
  const prevDesk = new Map<string, number>();
  const claimed = new Set<number>();
  for (const c of auto) {
    const p = prev?.get(c.id);
    if (!valid(p) || reserved.has(p) || claimed.has(p)) continue; // 직전 배정이 겹치면 id 순 선착
    prevDesk.set(c.id, p);
    claimed.add(p);
  }
  let winners = auto;
  if (auto.length > pool) {
    const ranked = [...auto].sort(
      (a, b) =>
        TIER_RANK[a.tier] - TIER_RANK[b.tier] ||
        Number(prevDesk.has(b.id)) - Number(prevDesk.has(a.id)) ||
        (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0) ||
        cmp(a.id, b.id),
    );
    const keep = new Set(ranked.slice(0, Math.max(0, pool)).map((c) => c.id));
    winners = auto.filter((c) => keep.has(c.id));
  }

  // 3차: 앉아 있던 쪽은 제자리, 새로 앉는 쪽은 id 순으로 선호 책상부터 탐사.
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
      if (taken[s] === null && !reserved.has(s)) {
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

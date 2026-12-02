// src/renderer/office/map/__tests__/deskAssignment.test.ts
//
// assignDesks(핫데스킹): 순서 무관·충돌 없음·결정적. 지정석 > 활성 > 열림 > 그 밖, 직전 배정 유지,
// 자리가 모자랄 때만 가장 오래 쉰 캐릭터부터 양보. 모두 자리가 있으면 예전 해시 배정과 같다.

import { describe, it, expect } from 'vitest';
import { assignDesks, type DeskCandidate, type DeskTier } from '../deskAssignment';
import { OFFICE_MAP, type OfficeMap } from '../mapData';
import { FACTORY_MAP } from '../../scenes/factoryScene';
import { hashStringToSeed } from '../../gen/prng';

/** 예전(핫데스킹 전) 배정 그대로 — 8명 이하 동등성 기준. */
function legacyAssign(map: OfficeMap, agentIds: readonly string[], manual?: ReadonlyMap<string, number>): Map<string, number> {
  const n = map.desks.length;
  const taken = new Array<string | null>(n).fill(null);
  const result = new Map<string, number>();
  const ids = [...agentIds].sort();
  const reserved = new Set<number>();
  if (manual) {
    for (const [, idx] of manual) if (Number.isInteger(idx) && idx >= 0 && idx < n) reserved.add(idx);
    for (const id of ids) {
      const idx = manual.get(id);
      if (idx === undefined || !reserved.has(idx) || taken[idx] !== null) continue;
      taken[idx] = id;
      result.set(id, idx);
    }
  }
  for (const id of ids) {
    if (result.has(id)) continue;
    const start = hashStringToSeed(id) % n;
    for (let k = 0; k < n; k++) {
      const s = (start + k) % n;
      if (taken[s] === null && !reserved.has(s)) {
        taken[s] = id;
        result.set(id, s);
        break;
      }
    }
  }
  return result;
}

const cand = (id: string, tier: DeskTier = 'idle', extra: Partial<DeskCandidate> = {}): DeskCandidate => ({ id, tier, ...extra });
const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i}`);
const indexMap = (m: Map<string, { index: number }>) => new Map([...m].map(([id, d]) => [id, d.index]));

function expectNoCollision(m: Map<string, { index: number }>): void {
  const seats = [...m.values()].map((d) => d.index);
  expect(new Set(seats).size).toBe(seats.length);
}

describe('assignDesks: 기본 성질', () => {
  it('is order-independent and stable', () => {
    const list = ['x', 'y', 'z', 'p', 'q'].map((id) => cand(id));
    const a = assignDesks(OFFICE_MAP, list);
    const b = assignDesks(OFFICE_MAP, [...list].reverse());
    expect(indexMap(a)).toEqual(indexMap(b));
  });

  it('is stable across shuffles even with tiers, recency and prev mixed', () => {
    const list = ids('agent-', 14).map((id, i) =>
      cand(id, (['active', 'open', 'idle'] as const)[i % 3], { lastActiveAt: (i * 7) % 5 }),
    );
    const prev = new Map([['agent-4', 2], ['agent-9', 5]]);
    const baseline = indexMap(assignDesks(OFFICE_MAP, list, prev));
    for (let trial = 0; trial < 5; trial++) {
      const shuffled = [...list].sort(() => Math.random() - 0.5);
      expect(indexMap(assignDesks(OFFICE_MAP, shuffled, prev))).toEqual(baseline);
    }
  });

  it('is deterministic across repeated calls (no hidden randomness)', () => {
    const list = ids('d', 12).map((id, i) => cand(id, i < 9 ? 'active' : 'idle'));
    expect(indexMap(assignDesks(OFFICE_MAP, list))).toEqual(indexMap(assignDesks(OFFICE_MAP, list)));
  });

  it('returns an empty map for an empty list or a deskless map', () => {
    expect(assignDesks(OFFICE_MAP, []).size).toBe(0);
    expect(assignDesks({ ...OFFICE_MAP, desks: [] }, [cand('a', 'active')]).size).toBe(0);
  });
});

describe('assignDesks: 8명 이하는 예전 배정과 같다', () => {
  for (const count of [1, 3, 5, 8]) {
    it(`${count}명, 등급이 섞여도 같다`, () => {
      const list = ids('agent-', count).map((id, i) => cand(id, (['active', 'open', 'idle'] as const)[i % 3]));
      expect(indexMap(assignDesks(OFFICE_MAP, list))).toEqual(legacyAssign(OFFICE_MAP, list.map((c) => c.id)));
    });
  }

  it('지정석이 섞여도 같다', () => {
    const manual = new Map([['agent-1', 0], ['agent-4', 6]]);
    const list = ids('agent-', 7).map((id) => cand(id, 'idle', { assignedDeskIndex: manual.get(id) }));
    expect(indexMap(assignDesks(OFFICE_MAP, list))).toEqual(legacyAssign(OFFICE_MAP, list.map((c) => c.id), manual));
  });

  it('공장(10석)에서도 10명까지 같다', () => {
    const list = ids('f', 10).map((id) => cand(id, 'active'));
    expect(FACTORY_MAP.desks.length).toBe(10);
    expect(indexMap(assignDesks(FACTORY_MAP, list))).toEqual(legacyAssign(FACTORY_MAP, list.map((c) => c.id)));
  });

  it('직전 배정을 그대로 넣으면 같은 결과가 나온다(되먹임이 고정점)', () => {
    const list = ids('agent-', 8).map((id) => cand(id));
    const first = assignDesks(OFFICE_MAP, list);
    expect(indexMap(assignDesks(OFFICE_MAP, list, indexMap(first)))).toEqual(indexMap(first));
  });
});

describe('assignDesks: 직전 배정 유지', () => {
  it('누가 나가도 남은 캐릭터는 자리를 옮기지 않는다', () => {
    const list = ids('agent-', 8).map((id) => cand(id));
    const first = indexMap(assignDesks(OFFICE_MAP, list));
    const next = indexMap(assignDesks(OFFICE_MAP, list.slice(1), first));
    for (const [id, desk] of next) expect(desk).toBe(first.get(id));
  });

  it('범위 밖·지정석이 된 직전 책상은 버리고 새로 앉는다', () => {
    const prev = new Map([['a', 99], ['b', 3]]);
    const m = assignDesks(OFFICE_MAP, [cand('a'), cand('b'), cand('c', 'idle', { assignedDeskIndex: 3 })], prev);
    expect(m.get('c')!.index).toBe(3);
    expect(m.get('b')!.index).not.toBe(3);
    expect(m.get('a')).toBeDefined();
    expectNoCollision(m);
  });

  it('직전 배정이 겹치면 id 순 선착만 지킨다', () => {
    const m = assignDesks(OFFICE_MAP, [cand('a'), cand('b')], new Map([['a', 2], ['b', 2]]));
    expect(m.get('a')!.index).toBe(2);
    expect(m.get('b')!.index).not.toBe(2);
  });
});

describe('assignDesks: 9~20명', () => {
  for (const count of [9, 12, 16, 20]) {
    it(`${count}명: 책상 수만큼만 앉고 활성이 먼저 앉는다`, () => {
      const activeCount = Math.min(5, count);
      const list = ids('agent-', count).map((id, i) => cand(id, i < activeCount ? 'active' : 'idle'));
      const m = assignDesks(OFFICE_MAP, list);
      expect(m.size).toBe(OFFICE_MAP.desks.length);
      expectNoCollision(m);
      for (const c of list.slice(0, activeCount)) expect(m.has(c.id)).toBe(true);
    });
  }

  it('활성 > 책상 수: 활성만 앉고, 이미 앉은 활성은 자리를 지킨다', () => {
    const list = ids('agent-', 12).map((id) => cand(id, 'active'));
    const prev = indexMap(assignDesks(OFFICE_MAP, list.slice(0, 8)));
    const m = assignDesks(OFFICE_MAP, list, prev);
    expect(m.size).toBe(8);
    for (const [id, desk] of prev) expect(m.get(id)!.index).toBe(desk);
  });

  it('활성 > 책상 수, 처음이면 id 순으로 자른다(결정적)', () => {
    const list = ids('agent-', 10).map((id) => cand(id, 'active'));
    const seated = [...assignDesks(OFFICE_MAP, list).keys()].sort();
    expect(seated).toEqual([...list.map((c) => c.id)].sort().slice(0, 8));
  });

  it('등급 순서: 활성 > 열림 > 그 밖', () => {
    const list = [
      ...ids('i', 4).map((id) => cand(id, 'idle')),
      ...ids('o', 4).map((id) => cand(id, 'open')),
      ...ids('a', 3).map((id) => cand(id, 'active')),
    ];
    const m = assignDesks(OFFICE_MAP, list);
    for (const id of ['a0', 'a1', 'a2', 'o0', 'o1', 'o2', 'o3']) expect(m.has(id)).toBe(true);
    expect(ids('i', 4).filter((id) => m.has(id))).toHaveLength(1);
  });
});

describe('assignDesks: 양보 순서', () => {
  const seatedIdle = () => ids('rest-', 8).map((id, i) => cand(id, 'idle', { lastActiveAt: 10 + i }));

  it('쉬는 캐릭터는 자리가 남지 않으면 그대로 앉아 있다(같은 등급은 앉은 쪽이 지킨다)', () => {
    const rest = seatedIdle();
    const prev = indexMap(assignDesks(OFFICE_MAP, rest));
    // 더 최근에 쉰 새 캐릭터가 와도 앉은 쪽을 밀어내지 않는다.
    const m = assignDesks(OFFICE_MAP, [...rest, cand('late', 'idle', { lastActiveAt: 999 })], prev);
    expect(m.has('late')).toBe(false);
    for (const [id, desk] of prev) expect(m.get(id)!.index).toBe(desk);
  });

  it('활성 캐릭터가 생기면 가장 오래 쉰 캐릭터부터 양보한다', () => {
    const rest = seatedIdle();
    const prev = indexMap(assignDesks(OFFICE_MAP, rest));
    const m1 = assignDesks(OFFICE_MAP, [...rest, cand('w1', 'active')], prev);
    expect(m1.has('w1')).toBe(true);
    expect(m1.has('rest-0')).toBe(false); // lastActiveAt 10 = 가장 오래 쉼
    expect(m1.get('w1')!.index).toBe(prev.get('rest-0')); // 빈 책상은 그것 하나뿐
    const m2 = assignDesks(OFFICE_MAP, [...rest, cand('w1', 'active'), cand('w2', 'active')], indexMap(m1));
    expect(m2.get('w1')!.index).toBe(m1.get('w1')!.index);
    expect(m2.has('rest-1')).toBe(false);
    for (const id of ['rest-2', 'rest-3', 'rest-7']) expect(m2.get(id)!.index).toBe(prev.get(id));
  });

  it('열림(셸만 켜짐)은 활성에게 양보하고, 그 밖보다는 먼저 앉는다', () => {
    const list = [
      ...ids('open-', 7).map((id, i) => cand(id, 'open', { lastActiveAt: i })),
      cand('idle-x', 'idle', { lastActiveAt: 100 }),
    ];
    const prev = indexMap(assignDesks(OFFICE_MAP, list));
    const m = assignDesks(OFFICE_MAP, [...list, cand('w', 'active')], prev);
    expect(m.has('w')).toBe(true);
    expect(m.has('idle-x')).toBe(false); // 그 밖이 열림보다 먼저 비킨다(최근에 쉬었어도)
    for (const c of list.slice(0, 7)) expect(m.get(c.id)!.index).toBe(prev.get(c.id));
  });

  it('활성이 끝나 쉬어도 자리를 바로 내주지 않는다', () => {
    const list = ids('a', 8).map((id) => cand(id, 'active'));
    const prev = indexMap(assignDesks(OFFICE_MAP, list));
    const after = list.map((c, i) => (i === 3 ? cand(c.id, 'idle', { lastActiveAt: 5 }) : c));
    expect(indexMap(assignDesks(OFFICE_MAP, after, prev))).toEqual(prev);
  });
});

describe('assignDesks: 지정석', () => {
  it('seats a manually designated agent at exactly that desk', () => {
    const m = assignDesks(OFFICE_MAP, [cand('a'), cand('b', 'idle', { assignedDeskIndex: 3 }), cand('c')]);
    expect(m.get('b')!.index).toBe(3);
  });

  it('지정석은 쉬어도 활성에게 양보하지 않고, 자동 풀에서 빠진다', () => {
    const list = [
      cand('owner', 'idle', { assignedDeskIndex: 5, lastActiveAt: 0 }),
      ...ids('w', 10).map((id) => cand(id, 'active')),
    ];
    const m = assignDesks(OFFICE_MAP, list);
    expect(m.get('owner')!.index).toBe(5);
    for (const [id, slot] of m) if (slot.index === 5) expect(id).toBe('owner');
    expect(m.size).toBe(8);
  });

  it('지정석 충돌: id 순 선착이 차지하고 진 쪽은 자동으로 가며, 그 책상은 비워 둔다', () => {
    const m = assignDesks(OFFICE_MAP, [
      cand('a', 'idle', { assignedDeskIndex: 4 }),
      cand('b', 'active', { assignedDeskIndex: 4 }),
    ]);
    expect(m.get('a')!.index).toBe(4);
    expect(m.get('b')!.index).not.toBe(4);
    expectNoCollision(m);
  });

  it('지정석 충돌에서 진 쪽도 자리가 모자라면 등급대로 경쟁한다', () => {
    const list = [
      cand('a', 'idle', { assignedDeskIndex: 4 }),
      cand('b', 'idle', { assignedDeskIndex: 4 }),
      ...ids('w', 7).map((id) => cand(id, 'active')),
    ];
    const m = assignDesks(OFFICE_MAP, list);
    expect(m.get('a')!.index).toBe(4);
    expect(m.has('b')).toBe(false); // 자동 풀 7석은 활성 7명 몫
    expect(m.size).toBe(8);
  });

  it('treats an out-of-range manual index as unassigned (auto fallback)', () => {
    const m = assignDesks(OFFICE_MAP, [cand('a', 'idle', { assignedDeskIndex: 99 })]);
    expect(m.get('a')!.index).toBeLessThan(OFFICE_MAP.desks.length);
  });

  it('입력에 없는(퇴근한) 주인의 지정석은 다른 캐릭터가 쓸 수 있다', () => {
    // 퇴근 캐릭터는 호출하는 쪽이 뺀다 — 지정 기록이 입력에 없으면 그 책상은 자동 풀이다.
    const list = ids('w', 8).map((id) => cand(id, 'active'));
    expect(assignDesks(OFFICE_MAP, list).size).toBe(8);
  });
});

describe('office map data', () => {
  it('has the documented dimensions (20x14) and 8 desk slots', () => {
    expect(OFFICE_MAP.width).toBe(20);
    expect(OFFICE_MAP.height).toBe(14);
    expect(OFFICE_MAP.desks.length).toBe(8);
  });

  it('tiles array shape matches width/height ([ty][tx])', () => {
    expect(OFFICE_MAP.tiles.length).toBe(OFFICE_MAP.height);
    for (const row of OFFICE_MAP.tiles) expect(row.length).toBe(OFFICE_MAP.width);
  });

  it('every desk seat sits on a walkable tile directly ABOVE a DeskTop pair, facing down', () => {
    for (const desk of OFFICE_MAP.desks) {
      const { tx, ty } = desk.seat;
      expect(tx).toBeGreaterThanOrEqual(0);
      expect(ty).toBeGreaterThanOrEqual(0);
      expect(ty).toBeLessThan(OFFICE_MAP.height);
      // 캐릭터 정면이 보이도록 좌석은 책상 위쪽(북쪽) 타일, 시선은 아래(남쪽).
      expect(OFFICE_MAP.tiles[ty + 1][tx]).toBe(2 /* Tile.DeskTop */);
      expect(OFFICE_MAP.tiles[ty][tx]).toBe(0 /* Tile.Floor */);
      expect(desk.facing).toBe('down');
    }
  });

  it('desk indices are 0..N-1 with no gaps or duplicates', () => {
    const indices = OFFICE_MAP.desks.map((d) => d.index).sort((a, b) => a - b);
    expect(indices).toEqual(Array.from({ length: OFFICE_MAP.desks.length }, (_, i) => i));
  });
});

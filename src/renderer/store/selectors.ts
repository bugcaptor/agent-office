// src/renderer/store/selectors.ts
//
// Derived selector hooks. Selectors that build a fresh
// array/object each call are typically wrapped in `useShallow` to avoid
// infinite re-render loops from zustand's reference-equality check; selectors
// that build fresh *nested* objects (each element itself a fresh object, so
// `useShallow`'s one-level shallow-equal still fails per element) instead
// subscribe to raw slices and memoize with `useMemo` — see
// `useSessionTimeRows` below.
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "./appStore";
import { initialTurnState } from "../timeline/turnReducer";
import type { TurnPhase } from "../timeline/turnReducer";

/** 에이전트 목록, 생성 순서. 오피스 캔버스가 소비한다. */
export const useAgentList = () =>
  useAppStore(useShallow((s) => s.agentOrder.map((id) => s.agents[id]).filter(Boolean)));

export const useAgentCount = () => useAppStore((s) => s.agentOrder.length);

/** 에이전트 CLI가 떠 있는(책상에서 일하는) 캐릭터 수. */
export const useRunningCount = () =>
  useAppStore((s) => s.agentOrder.filter((id) => s.agentClis[id] && !s.agents[id]?.shellAssist).length);

/** 알림 대기 중인 agentId 집합 — "pending" 정의의 단일 소스(배지·오피스 릴레이·replay 공용). */
export const pendingAgentIds = (notifications: ReadonlyArray<{ agentId: string }>): Set<string> =>
  new Set(notifications.map((n) => n.agentId));

export const usePendingCount = () => useAppStore((s) => pendingAgentIds(s.notifications).size);

/** 마스코트 창(이슈 #72)이 보여줄 캐릭터 1명. agentId가 null이면 활동 없음. */
export interface MascotPick {
  agentId: string | null;
  hasPending: boolean;
  working: boolean;
}

const NO_MASCOT_PICK: MascotPick = { agentId: null, hasPending: false, working: false };

/**
 * "지금 활동 중인 캐릭터" 1명 선정 — 순수 함수.
 *
 * 활동 = 알림 대기(pending) ∪ 턴 진행(working). waiting(사용자 질문 대기)은
 * 제외한다 — 질문은 이미 pending으로 표면화되고, 알림을 지운 waiting은 사용자가
 * 인지한 상태다(keepAwake의 computeAnyWorking과 같은 판단).
 *
 * 우선순위:
 *  1. pending 최신(`notifications`는 newest-first) — 알릴 것이 있으면 즉시 인터럽트.
 *  2. sticky: 직전에 보여주던 캐릭터가 여전히 working이면 그대로 유지한다
 *     (working끼리 서로 뺏으며 깜빡이지 않게).
 *  3. working 중 `turnStartedAt`이 가장 최근인 캐릭터.
 *  4. 없음.
 *
 * 프로필이 사라진 에이전트는 모든 단계에서 제외된다.
 */
export function pickMascotTarget(input: {
  notifications: ReadonlyArray<{ agentId: string }>;
  timeTracking: Record<string, { phase: TurnPhase; turnStartedAt: number | null }>;
  agents: Record<string, unknown>;
  prevAgentId: string | null;
}): MascotPick {
  const { notifications, timeTracking, agents, prevAgentId } = input;
  const eligible = (id: string) => agents[id] != null;
  const isWorking = (id: string) => timeTracking[id]?.phase === "working";

  for (const n of notifications) {
    if (eligible(n.agentId)) {
      return { agentId: n.agentId, hasPending: true, working: isWorking(n.agentId) };
    }
  }

  if (prevAgentId && eligible(prevAgentId) && isWorking(prevAgentId)) {
    return { agentId: prevAgentId, hasPending: false, working: true };
  }

  let best: string | null = null;
  let bestAt = -Infinity;
  for (const [id, t] of Object.entries(timeTracking)) {
    if (t.phase !== "working" || !eligible(id)) continue;
    const at = t.turnStartedAt ?? 0;
    if (at > bestAt) {
      bestAt = at;
      best = id;
    }
  }
  return best === null ? NO_MASCOT_PICK : { agentId: best, hasPending: false, working: true };
}

export interface SessionTimeRow {
  agentId: string;
  name: string;
  phase: TurnPhase;
  /** 열린 턴 시작 백엔드 ms(없으면 null). 라이브 경과는 컴포넌트가 계산. */
  turnStartedAt: number | null;
  totalMs: number;
  workedMs: number;
  waitedMs: number;
  turns: number;
}

/**
 * 에이전트 생성 순서대로 시간 추적 행 목록(집계 없으면 idle 기본값).
 * 매 호출 새 행 객체를 만들기 때문에 useShallow로는 안정 참조를 얻을 수
 * 없다(원소별 Object.is 비교 실패). 대신 원시 슬라이스 3개를 구독하고
 * useMemo로 감싸 agentOrder/agents/timeTracking 참조가 바뀔 때만 재계산한다.
 */
export const useSessionTimeRows = (): SessionTimeRow[] => {
  const agentOrder = useAppStore((s) => s.agentOrder);
  const agents = useAppStore((s) => s.agents);
  const timeTracking = useAppStore((s) => s.timeTracking);
  return useMemo(
    () =>
      agentOrder.map((id) => {
        const t = timeTracking[id] ?? initialTurnState();
        return {
          agentId: id,
          name: agents[id]?.name ?? id,
          phase: t.phase,
          turnStartedAt: t.turnStartedAt,
          totalMs: t.totalMs,
          workedMs: t.workedMs,
          waitedMs: t.waitedMs,
          turns: t.turns,
        };
      }),
    [agentOrder, agents, timeTracking]
  );
};

/**
 * "오늘 일한 시간" 헤드라인. `todayWorkedBaseMs + (Σ메모리 workedMs -
 * memoryWorkedBaselineMs)` — 부팅/자정 리셋 베이스라인 위에 이번 실행에서
 * 새로 정산된 workedMs 델타만 더한다(이중 집계 없음).
 */
export const useTodayWorkedMs = (): number => {
  const base = useAppStore((s) => s.todayWorkedBaseMs);
  const baseline = useAppStore((s) => s.memoryWorkedBaselineMs);
  const timeTracking = useAppStore((s) => s.timeTracking);
  return useMemo(
    () =>
      base +
      Object.values(timeTracking).reduce((a, t) => a + t.workedMs, 0) -
      baseline,
    [base, baseline, timeTracking]
  );
};

/**
 * 캐릭터가 사용자에게 알릴 것(순수): 질문 알림이 남았거나 턴이 답을 기다리면 "waiting"(응답 대기),
 * 턴을 끝낸 알림(stop)이 남았으면 "done"(완료), 없으면 undefined. 알림은 그 캐릭터 터미널을 열면 지워진다.
 * 터미널 탭 빨간 점·‘지금 일하는 중’ 띠가 같은 기준을 쓴다.
 */
export function agentNotice(
  agentId: string,
  notifications: ReadonlyArray<{ agentId: string; type: string }>,
  phase: string | undefined,
): "waiting" | "done" | undefined {
  let done = false;
  for (const n of notifications) {
    if (n.agentId !== agentId) continue;
    if (n.type === "question") return "waiting";
    if (n.type === "done") done = true;
  }
  if (phase === "waiting") return "waiting";
  return done ? "done" : undefined;
}

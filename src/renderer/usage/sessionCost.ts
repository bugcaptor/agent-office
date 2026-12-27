// src/renderer/usage/sessionCost.ts
//
// 터미널 요약 바에 그릴 "현재 세션" 토큰·비용 누계 — 순수 집계 상태와 함수.
// 단가표/환산은 `renderer/analytics/pricing.ts`를 재사용한다(분석 패널과 같은
// 규칙으로 같은 숫자가 나오게 — 단가표를 여기 다시 만들지 않는다).
//
// 왜 누계를 두 갈래(실시간 + 시드)로 만드는가: 앱을 켠 순간부터의 알림만
// 누적하면 방금 재시작한 세션의 누계가 0으로 보인다(실제로는 계속 진행
// 중이었는데도). 그래서 부팅 직후 `useSessionUsageSeed`가 과거 세션 이벤트
// 기록에서 `aggregateSeed`로 세션별 누계를 한 번 씨딩하고, 스토어가 그 뒤로는
// `addTurn`으로 들어오는 실시간 알림만 더한다. 이 파일은 그 셋(누계 상태·
// 실시간 누적·과거 시딩)의 순수 함수만 갖고, 세션 경계 판정·이중 계산 방지
// (`at > seedAt`)는 스토어(`appStore.ts`) 몫이다.
import type { SessionContextUsage, SessionEventRecord, SessionEventTokens, SessionId } from "@shared/types";
import { estimateCostBreakdown, formatTokenPair, formatTokens, formatUsd } from "../analytics/pricing";

/** 세션 하나의 토큰·비용 누계. 전부 불변값 — 갱신은 항상 새 객체를 만든다. */
export interface SessionUsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** 단가를 아는 턴만 누적한 추정 비용(USD). */
  costUsd: number;
  /** 미지 단가가 포함된 사용량 이벤트 수(레거시 필드명). 양수면 `~`를 붙인다. */
  costUnknownTurns: number;
  /** 토큰이 실린 턴 수. */
  turns: number;
  /** 가장 최근 턴의 대표 모델(툴팁용). */
  model?: string;
  /** 마지막 컨텍스트 스냅샷. 토큰 누계에 더하지 않는다. */
  context?: SessionContextUsage;
}

/** 빈 누계(세션이 새로 열렸을 때의 초기값). */
export function emptyTotals(): SessionUsageTotals {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    costUsd: 0,
    costUnknownTurns: 0,
    turns: 0,
  };
}

/**
 * 증분 토큰을 더한다. byModel이 있으면 각 모델 단가를 적용하며 알려진 몫은
 * 보존하고 미지 단가가 있는 사용량 이벤트를 별도로 센다. partial은 턴 수만
 * 올리지 않는다. 중간 갱신의 미지 모델도 즉시 표시해야 최종 Stop에서 모델이
 * 바뀌거나 잔여 토큰이 0이어도 비용 누락 표시가 사라지지 않는다.
 */
export function addTurn(
  totals: SessionUsageTotals,
  tokens: SessionEventTokens,
  partial = false,
  at = Date.now(),
): SessionUsageTotals {
  const cost = estimateCostBreakdown(tokens, at);
  const context = tokens.context ?? totals.context;
  return {
    input: totals.input + (tokens.input ?? 0),
    output: totals.output + (tokens.output ?? 0),
    cacheRead: totals.cacheRead + (tokens.cacheRead ?? 0),
    cacheWrite: totals.cacheWrite + (tokens.cacheWrite ?? 0),
    costUsd: totals.costUsd + (cost?.costUsd ?? 0),
    costUnknownTurns: totals.costUnknownTurns + (cost === null || cost.hasUnknown ? 1 : 0),
    turns: totals.turns + (partial ? 0 : 1),
    model: tokens.model ?? totals.model,
    ...(context ? { context } : {}),
  };
}

/**
 * 두 누계를 더한 **새 객체**(시드 + 실시간 누계 합산용). `model`은 `b`(대개
 * 더 최근 쪽)가 있으면 그것을 우선한다.
 */
export function mergeTotals(a: SessionUsageTotals, b: SessionUsageTotals): SessionUsageTotals {
  const context = b.context ?? a.context;
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    costUsd: a.costUsd + b.costUsd,
    costUnknownTurns: a.costUnknownTurns + b.costUnknownTurns,
    turns: a.turns + b.turns,
    model: b.model ?? a.model,
    ...(context ? { context } : {}),
  };
}

/**
 * 과거 세션 이벤트 기록에서 세션별 누계를 시딩한다. `tokens`가 있고
 * `at <= maxAt`인 레코드만 `sessionId`별로 합산한다 — **kind는 안 본다**.
 * 과거 파일은 `kind="stop"`에, 신규 파일은 `kind="usage"`에 토큰이 실리므로
 * kind로 걸러내면 한쪽 세대의 파일이 통째로 빠진다. `tokens` 유무·`at<=maxAt`
 * 두 조건이 실시간 누적과의 이중 계산을 막는 경계선이고, 스토어의
 * `applyTurnUsage`가 세우는 `e.at > sessionUsageSeed.at` 판정과 짝을 이룬다
 * (이 함수가 `maxAt`으로 자른 시점 이후 사용량만 실시간이 더한다). 신규
 * stop 레코드는 애초에 tokens가 없으므로, 전환기에도 같은 턴이 usage와
 * stop 양쪽에 실려 두 번 잡히는 일은 구조적으로 없다.
 *
 * `r.partial`도 `addTurn`에 그대로 넘긴다 — 이 필드가 생기기 전의
 * 과거 레코드는 `undefined`이고, 전부 Stop 유래(=턴이 끝난 것)이므로
 * `?? false`로 강등한다. 그렇지 않고 partial 유무를 무시하면 재부팅 시드가
 * PostToolUse 중간 갱신 레코드까지 턴으로 세어 `turns`가 실제보다 부푼다.
 */
export function aggregateSeed(
  records: SessionEventRecord[],
  maxAt: number,
): Record<SessionId, SessionUsageTotals> {
  const out: Record<SessionId, SessionUsageTotals> = {};
  for (const r of records) {
    if (!r.tokens || r.at > maxAt) continue;
    const prev = out[r.sessionId] ?? emptyTotals();
    out[r.sessionId] = addTurn(prev, r.tokens, r.partial ?? false, r.at);
  }
  return out;
}

/** 비용 표기. 미지 단가만 있으면 —, 알려진 비용과 섞였으면 ~로 부분 집계를 표시한다. */
export function formatSessionCost(totals: SessionUsageTotals): string {
  if (totals.costUnknownTurns > 0 && totals.costUsd === 0) return "—";
  return `${totals.costUnknownTurns > 0 ? "~" : ""}${formatUsd(totals.costUsd)}`;
}

export function formatSessionContext(context: SessionContextUsage | undefined): string | undefined {
  if (!context || context.window <= 0) return undefined;
  const limit = formatTokens(context.window);
  if (context.tokens === undefined) return `—/${limit}`;
  return `${formatTokens(context.tokens)}/${limit} (${(context.tokens / context.window * 100).toFixed(1)}%)`;
}

/** 캐시 읽기·쓰기까지 포함한 전체 토큰(= 비용이 실제로 환산하는 대상). */
export function grossTokens(totals: SessionUsageTotals): number {
  return totals.input + totals.output + totals.cacheRead + totals.cacheWrite;
}

/** 캐시를 뺀 순수 입출력 토큰. */
export function netTokens(totals: SessionUsageTotals): number {
  return totals.input + totals.output;
}

/** 토큰 표기(`formatTokenPair`, 분석 패널과 같은 규칙). 터미널 요약 바와 웹 상태판이 같이 쓴다. */
export function formatSessionTokens(totals: SessionUsageTotals): string {
  return formatTokenPair(netTokens(totals), grossTokens(totals));
}

/**
 * 캐릭터의 지금 세션 누계: 실시간(`sessionUsage`) + 같은 세션의 과거 시드.
 * 실시간 항목이 없으면 undefined.
 */
export function currentSessionTotals(
  sessionUsage: Record<string, { sessionId: string; totals: SessionUsageTotals }>,
  seed: { bySession: Record<string, SessionUsageTotals> } | null,
  agentId: string,
): { sessionId: string; totals: SessionUsageTotals } | undefined {
  const entry = sessionUsage[agentId];
  if (!entry) return undefined;
  const seeded = seed?.bySession[entry.sessionId];
  return { sessionId: entry.sessionId, totals: seeded ? mergeTotals(seeded, entry.totals) : entry.totals };
}

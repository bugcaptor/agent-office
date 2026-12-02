// src/renderer/office/awardee.ts
//
// "이 달의 우수사원" 오피스 씬 연출을
// 뒷받침하는 순수 로직. Pixi/DOM 의존 없음 — gen/ 디렉터리 관례를 따라 씬
// 코드에서 분리해 node 환경에서 바로 테스트한다.
//
// - `latestAwardee`: `AwardRecord[]`에서 "확정 수상자가 있는 가장 최근 달"을
//   고른다(진행 중인 이번 달의 잠정 1위는 대상이 아니다 — awardsStore.awards는
//   확정 레코드만 담는다). 배열이 month 오름차순이라는 계약이 깨져도 안전하도록
//   "YYYY-MM" 문자열 비교로 최댓값을 직접 찾는다(사전식 비교 = 날짜 비교).
// - `resolveAwardeeSeat`: 수상자 agentId → 오피스 좌석(그리드 좌표). 책상은 `OfficeWorld`가 핫데스킹으로
//   정한 지금 배정(`deskOf`)을 그대로 따른다 — 배정은 세션 상태·직전 배정에 따라 바뀌므로 여기서 다시 계산하지
//   않는다. 수상자가 지금 책상이 없으면(프로필 삭제·퇴근·핫데스킹으로 자리를 내줌) null — 트로피를 숨긴다.
import type { AwardRecord } from "@shared/types";
import type { OfficeAwardee } from "./bus";
import type { DeskSlot } from "./map/mapData";
import type { GridPos } from "./world/pathing";

/** `AwardRecord[]`(순서 무관) 중 `winner`가 있는 가장 최근 달의 수상자. 없으면 null. */
export function latestAwardee(awards: readonly AwardRecord[]): OfficeAwardee | null {
  let best: AwardRecord | undefined;
  for (const rec of awards) {
    if (!rec.winner) continue;
    if (!best || rec.month > best.month) best = rec;
  }
  if (!best?.winner) return null;
  return {
    agentId: best.winner.agentId,
    name: best.winner.name,
    month: best.month,
    hasPortrait: best.winner.hasPortrait,
  };
}

/** 값 동등성(참조가 달라도 내용이 같으면 true) — 재발화 억제에 쓴다. */
export function awardeeEquals(a: OfficeAwardee | null, b: OfficeAwardee | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.agentId === b.agentId && a.name === b.name && a.month === b.month && a.hasPortrait === b.hasPortrait;
}

/**
 * 수상자의 현재 오피스 좌석. `deskOf`는 월드의 지금 배정(`OfficeWorld.deskOf`)이다. 책상이 없으면 null —
 * 트로피를 숨기고, 수상자가 다시 책상을 받으면(월드가 배정 변경을 알리면) 그 책상에 다시 놓는다.
 */
export function resolveAwardeeSeat(
  awardeeAgentId: string | null,
  deskOf: (agentId: string) => DeskSlot | null,
): GridPos | null {
  if (!awardeeAgentId) return null;
  return deskOf(awardeeAgentId)?.seat ?? null;
}

/** 액자(벽 액자 내부 콘텐츠) 표시 여부 — 확정 수상자가 있으면 true. */
export function shouldShowAwardFrame(awardee: OfficeAwardee | null): boolean {
  return awardee !== null;
}

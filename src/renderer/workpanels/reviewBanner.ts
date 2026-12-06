// 터미널 위 ‘검토 대기’ 배너가 보일 업무 고르기(순수).
//
// 업무를 받은 세션이 턴을 끝내면 업무는 검토 대기(review)로 옮겨지고 세션은 그대로 살아 있다. 그 세션을
// 내리려면 터미널 재시작밖에 없어, 터미널 위에 ‘완료하고 터미널 재시작’ 배너를 띄운다. 질문 답 대기와는
// 다르다 — 답 대기는 업무 상태를 바꾸지 않아(in_progress 그대로) 여기 걸리지 않는다.
import type { SessionSummary, WorkItem } from "@shared/types";

/** 자동 진행·작업 큐가 지금 다루는 업무. 검토 대기여도 그쪽이 판단·완료하므로 배너를 띄우지 않는다. */
function drivenIds(items: readonly WorkItem[]): Set<string> {
  const ids = new Set<string>();
  for (const item of items) {
    if (item.autoRun?.state === "running" && item.autoRun.currentId) ids.add(item.autoRun.currentId);
    if (item.queue?.current) ids.add(item.queue.current.taskId);
  }
  return ids;
}

/**
 * 이 캐릭터의 살아 있는 세션을 마지막 세션으로 둔 검토 대기 업무. 없으면 undefined.
 * 세션 주인은 세션 요약 → 작업 관측 순으로 본다(WorkItemsPanel `cardState`와 같다).
 */
export function reviewTaskOf(
  agentId: string,
  items: readonly WorkItem[],
  liveIds: readonly string[],
  summaries: Readonly<Record<string, Pick<SessionSummary, "agentId">>>,
  monitored: Readonly<Record<string, { agentId: string }>>,
): { item: WorkItem; sessionId: string } | undefined {
  const driven = drivenIds(items);
  for (const item of items) {
    if (item.status !== "review" || driven.has(item.id)) continue;
    const sessionId = item.sessionIds[item.sessionIds.length - 1];
    if (!sessionId || !liveIds.includes(sessionId)) continue;
    if ((summaries[sessionId]?.agentId ?? monitored[sessionId]?.agentId) !== agentId) continue;
    return { item, sessionId };
  }
  return undefined;
}

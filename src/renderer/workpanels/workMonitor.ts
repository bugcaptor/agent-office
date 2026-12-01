import { create } from "zustand";
import { isSideSessionId, notificationType, turnUsageEndsTurn } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useWorkItemStore } from "./workItemStore";
export type WorkPhase = "working" | "waiting" | "review" | "ended";
interface Observation {
  phase: WorkPhase; at: number; agentId: string; transition: boolean;
  /** 마지막 prompt(새 턴 시작) 시각과 원문(최대 2,000자, 다른 머신 세션은 없음). 턴이 끝나도 남는다. */
  promptAt?: number; prompt?: string;
}
export const useWorkMonitorStore = create<{ sessions: Record<string, Observation> }>(() => ({ sessions: {} }));
function applyStatus(sessionId: string, phase: WorkPhase) {
  // 최신 연결 세션만 따라간다. 사람이 todo/done으로 바꾼 업무는 자동으로 덮지 않는다.
  for (const item of useWorkItemStore.getState().items) {
    if (item.sessionIds[item.sessionIds.length - 1] !== sessionId) continue;
    if (phase === "review" && item.status === "in_progress") useWorkItemStore.getState().edit(item.id, { status: "review" });
    if (phase === "working" && item.status === "review") useWorkItemStore.getState().edit(item.id, { status: "in_progress" });
  }
}
/** CR 직후 훅이 IPC 응답보다 먼저 도착해도 연결 확정 후 반영한다. */
export function reconcileWorkMonitor(sessionId: string, submittedAt: number): void {
  const event = useWorkMonitorStore.getState().sessions[sessionId];
  if (event?.transition && event.at >= submittedAt) applyStatus(sessionId, event.phase);
}
/**
 * 세션 하나의 신호를 기록하고, 턴 전이면 그 세션에 연결된 업무 상태를 바꾼다. 다른 머신 세션(`기기id:세션id`)은
 * 그 머신이 올린 진행 상태로 같은 곳을 거친다(`link/remoteWork.ts`).
 */
export function observeWorkSession(sessionId: string, agentId: string, phase: WorkPhase, at: number, transition: boolean, prompt?: string): void {
  // 태스크 대화 세션은 업무에 연결되지 않는다. 상태 전이에 섞이지 않게 처음부터 버린다.
  if (isSideSessionId(agentId)) return;
  const old = useWorkMonitorStore.getState().sessions[sessionId];
  if (old && old.at > at) return;
  // 턴 종료 뒤의 질문 신호는 Claude idle_prompt(입력 대기 리마인더)다. 다음 prompt 전까지 턴 종료를 유지한다.
  if (phase === "waiting" && (old?.phase === "review" || old?.phase === "ended")) return;
  const started = phase === "working" && transition;
  const promptAt = started ? at : old?.promptAt;
  const promptText = started ? prompt : old?.prompt;
  useWorkMonitorStore.setState((s) => ({ sessions: { ...s.sessions, [sessionId]: { phase, at, agentId, transition, promptAt, prompt: promptText } } }));
  if (transition) applyStatus(sessionId, phase);
}
export function installWorkMonitor(): () => void {
  const observe = observeWorkSession;
  const offActivity = tauriApi.onActivity((e) => {
    if (e.kind === "prompt") observe(e.sessionId, e.agentId, "working", e.at, true, e.text);
    else if (e.kind === "tool" || e.kind === "resume") observe(e.sessionId, e.agentId, "working", e.at, false);
    // 알림 없는 턴 정산(셸 명령 끝, Stop 훅 없이 끊긴 Claude 턴). 업무 상태는 사람이 보고 옮기게 둔다.
    else if (e.kind === "idle") observe(e.sessionId, e.agentId, "review", e.at, false);
  });
  const offNotification = tauriApi.onNotification((e) => {
    const type = notificationType(e.source);
    if (type === "question") observe(e.sessionId, e.agentId, "waiting", e.at, false);
    else if (type === "done") observe(e.sessionId, e.agentId, "review", e.at, true);
  });
  const offUsage = tauriApi.onTurnUsage((e) => {
    if (turnUsageEndsTurn(e)) observe(e.sessionId, e.agentId, "review", e.at, true);
  });
  const offSession = tauriApi.onSessionState((e) => {
    if (e.state === "exited" || e.state === "disposed") observe(e.sessionId, e.agentId, "ended", e.at, false);
  });
  return () => { offActivity(); offNotification(); offUsage(); offSession(); };
}

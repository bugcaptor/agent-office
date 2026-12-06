// src/renderer/workpanels/workingRows.ts
//
// ‘지금 일하는 중’ 띠의 줄(순수). 세션이 살아 있고(running·starting) 턴이 돌거나(working) 답을 기다리는(waiting) 캐릭터,
// 진행 중 업무를 맡은 채 세션이 살아 있는 캐릭터, 그리고 사용자가 아직 보지 않은 알림이 남은 캐릭터(응답 대기·완료 —
// 세션이 끝났어도 보인다, 터미널을 열면 알림과 함께 빠진다). 맡은 업무는 그 캐릭터가 담당인 진행 중 업무(가장 최근에 바뀐 것).
// 우선순위: 세션 여는 중 → 응답 대기 → 일하는 중 → 완료 → 업무 진행 중.
import type { WorkItem } from "@shared/types";

export interface WorkingAgentInput {
  id: string;
  status?: string;
  phase?: string;
  /** 남은 알림(`agentNotice`): 응답 대기·완료. */
  notice?: "waiting" | "done";
  repoKey?: string;
  home?: boolean;
  cwd?: string;
}

export interface WorkingRow extends WorkingAgentInput {
  phase: "working" | "waiting" | "starting" | "done" | "assigned";
  task?: WorkItem;
}

export function workingRows(input: { agents: readonly WorkingAgentInput[]; items: readonly WorkItem[] }): WorkingRow[] {
  const out: WorkingRow[] = [];
  for (const agent of input.agents) {
    const live = agent.status === "running" || agent.status === "starting";
    if (!live && !agent.notice) continue;
    const task = input.items.filter((item) => item.status === "in_progress" && item.assigneeAgentId === agent.id).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const phase = agent.status === "starting" ? "starting"
      : agent.notice === "waiting" || (live && agent.phase === "waiting") ? "waiting"
      : live && agent.phase === "working" ? "working"
      : agent.notice === "done" ? "done"
      : task ? "assigned" : undefined;
    if (phase) out.push({ ...agent, phase, task });
  }
  return out;
}

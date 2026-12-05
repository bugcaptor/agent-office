// src/renderer/workpanels/workingRows.ts
//
// ‘지금 일하는 중’ 띠의 줄(순수). 세션이 살아 있고(running·starting) 턴이 돌거나(working) 답을 기다리는(waiting) 캐릭터,
// 또는 진행 중 업무를 맡은 채 세션이 살아 있는 캐릭터. 맡은 업무는 그 캐릭터가 담당인 진행 중 업무(가장 최근에 바뀐 것).
import type { WorkItem } from "@shared/types";

export interface WorkingAgentInput {
  id: string;
  status?: string;
  phase?: string;
  repoKey?: string;
  home?: boolean;
  cwd?: string;
}

export interface WorkingRow extends WorkingAgentInput {
  phase: "working" | "waiting" | "starting" | "assigned";
  task?: WorkItem;
}

export function workingRows(input: { agents: readonly WorkingAgentInput[]; items: readonly WorkItem[] }): WorkingRow[] {
  const out: WorkingRow[] = [];
  for (const agent of input.agents) {
    const live = agent.status === "running" || agent.status === "starting";
    if (!live) continue;
    const task = input.items.filter((item) => item.status === "in_progress" && item.assigneeAgentId === agent.id).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const phase = agent.status === "starting" ? "starting" : agent.phase === "waiting" ? "waiting" : agent.phase === "working" ? "working" : task ? "assigned" : undefined;
    if (phase) out.push({ ...agent, phase, task });
  }
  return out;
}

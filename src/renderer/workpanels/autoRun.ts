// 자동 진행 루프. 루트 업무가 기다리는 선행 작업을 진행자 한 명이
// 차례로 진행한다. 플랜 루트(`plan`)는 플랜 메모라 실행하지 않고, 아닌 루트는 마지막 단계로 진행한다.
// 태스크마다 새 세션으로 보내고, 턴이 끝나면 판단자(Claude·Codex·Pi)에게
// next·followup·wait·stop 중 하나를 받아 적용한다. 루프와 상태는 여기만 쥔다.
// wait은 작업자가 별도 작업(백그라운드 명령·CI·다른 에이전트 답·큐 요청)을 기다리는 경우다. 작업자가 먼저
// 새 턴을 시작하면(끝난 작업이 깨웠다) 그 턴을 판단하고, 정한 시각까지 조용하면 확인 지시를 넣는다.
// 태스크·후속 지시·판단자를 보내기 전마다 구독 사용량을 예측해(usage/usageForecast.ts),
// 모자랄 것 같으면 한도 창 리셋까지 기다렸다가 스스로 이어 간다.
// 사람이 진행자 터미널에 입력해도 멈추지 않는다. 멈출 뜻이면 사람이 실행을 멈춘다.
// 쓰다 만 입력과 겹치면 잠시 뒤 다시 보낸다. 사람에게 물으며 멈춘 사이 사람이 진행자 터미널에서
// 답하고 진행자가 답을 받았다고 보고(`answered:`)하면 스스로 이어 가 다시 판단한다. 권한 대기는 승인하면 이어 간다.
import type { AgentProfile, AutoRun, AutoRunJobWait, AutoRunJudgeResult, AutoRunLogEntry, AutoRunPauseReason, AutoRunUsageWait, JudgeCli, WorkItem } from "@shared/types";
import { t } from "../i18n";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { normalizeWorkAgent } from "../profile/generate";
import { useWorkItemStore } from "./workItemStore";
import { useWorkMonitorStore } from "./workMonitor";
import { useSessionSummaryStore } from "./sessionSummaryStore";
import { pendingPrerequisites } from "./workDependencies";
import { maybeSendOsNotification } from "../ipc/osNotify";
import { workItemTitle } from "./workItemDraft";
import { defaultStartAgent, runnerOf, startWork, workSendDisabledReason } from "./workSendStore";
import { stepRepo } from "./workStart";
import type { ForecastProvider, UsageBlock } from "../usage/usageForecast";
import {
  assessFollowup, assessJudge, assessRemote, assessTask, costMark, costSinceMark, recordFollowupSample, recordJudgeCost,
  recordTaskSample, refreshUsage, workerProvider,
} from "../usage/usageForecastStore";
import { isRemoteAgentId, remoteAssignee, remoteFollowUp, remoteLastReply, remoteSendBlocked, remoteUsage, repoIssue } from "../link/remoteWork";
import { useRemoteFloors } from "../link/remoteFloors";
import { effectiveLimit } from "./autoRunLimits";
import { scheduleTemplateOf } from "./workSchedule";

/** 같은 단계에서 CLI(`ctl autorun resume`)가 재개할 수 있는 횟수. 넘으면 사람에게 넘겨야 한다. Rust `MAX_CTL_RESUMES`와 같다. */
export const MAX_CTL_RESUMES = 2;
/** CLI가 한 조작은 진행 기록에 이 표시를 남긴다. */
const VIA_CTL = "ctl";
/** 사람이 진행자 터미널에서 답해 스스로 이어 간 재개의 표시. */
const VIA_TERMINAL = "terminal";
const MAX_LOG = 200;
const MAX_NOTES = 20;
const MAX_MEMO_CHARS = 16_000;
/** 사람 입력과 겹쳐 보내지 못했을 때 다시 보내 보는 간격. */
const HUMAN_INPUT_RETRY_MS = 5_000;
/** 진행자가 먼저 깨어나 이어 간 재개, 시각이 되어 확인 지시를 넣은 재개의 표시. */
const VIA_WAKE = "wake";
const VIA_WAIT_CHECK = "wait-check";
/** 판단자의 작업 대기 한 번(분). 판단자가 분을 주지 않으면 기본값, 범위 밖이면 자른다. */
export const JOB_WAIT_MINUTES = { min: 1, max: 60, defaultValue: 10 } as const;
/** 한 태스크에서 기다릴 수 있는 분의 합. 넘으면 사람에게 넘긴다. */
export const MAX_TASK_WAIT_MINUTES = 240;

/** 루트가 직접·간접으로 기다리는 업무 전부(선행 작업의 전이 폐포), 진행 순서대로. */
export function planItems(root: WorkItem, items: WorkItem[]): WorkItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const members = new Map<string, WorkItem>();
  const stack = [...root.dependsOn ?? []];
  while (stack.length) {
    const id = stack.pop()!;
    const item = byId.get(id);
    if (!item || id === root.id || members.has(id)) continue;
    members.set(id, item);
    stack.push(...item.dependsOn ?? []);
  }
  // 선행 작업이 먼저 오고, 같이 준비되는 것끼리는 패널 순서를 따른다(완료된 것이 앞).
  const rank = (item: WorkItem) => (item.status === "done" ? 0 : 1) * 1e9 + item.order;
  const placed = new Set<string>();
  const ordered: WorkItem[] = [];
  let rest = [...members.values()];
  while (rest.length) {
    const ready = rest.filter((item) => (item.dependsOn ?? []).every((id) => !members.has(id) || placed.has(id)));
    // 순환은 저장 단계에서 막지만, 남으면 순서만 포기하고 나머지를 붙인다.
    const batch = (ready.length ? ready : rest).sort((a, b) => rank(a) - rank(b)).slice(0, 1);
    for (const item of batch) { placed.add(item.id); ordered.push(item); }
    rest = rest.filter((item) => !placed.has(item.id));
  }
  return ordered;
}

/**
 * 자동 진행이 차례로 보낼 태스크. 플랜 루트(메모 전용)는 선행 작업만, 아닌 루트는 선행 작업 뒤에
 * 루트 자신까지 넣는다. 루트에 적힌 작업이 실행되지 않은 채 검토 대기로 남지 않게 한다.
 */
export function runSteps(root: WorkItem, items: WorkItem[]): WorkItem[] {
  const plan = planItems(root, items);
  return root.plan || !plan.length ? plan : [...plan, root];
}

/**
 * 단계를 맡는 캐릭터: 플랜 진행자 한 명(`autoRun.runner`, 옛 실행은 루트 담당). 플랜에는 단계별 담당이 없다
 * (다른 머신 캐릭터도 진행자가 될 수 있다).
 */
export function stepRunner(root: Pick<WorkItem, "autoRun" | "assigneeAgentId">): string | undefined {
  return runnerOf(root);
}
/** 이 실행이 쓰는 캐릭터: 진행자 한 명. */
export function runRunners(root: Pick<WorkItem, "autoRun" | "assigneeAgentId">): Set<string> {
  const runner = runnerOf(root);
  return new Set(runner ? [runner] : []);
}
/** 진행자를 붙잡고 있는 다른 루트(끝나지 않은 자동 진행). 시작 차단 문구에서 이름과 열기로 보여 준다. */
export function busyRunRoot(root: WorkItem, items: WorkItem[], runner = runnerOf(root)): WorkItem | undefined {
  if (!runner) return undefined;
  return items.find((item) => item.id !== root.id && item.autoRun && item.autoRun.state !== "finished" && runRunners(item).has(runner));
}

/** 진행자와 상관없이 플랜을 시작할 수 없는 이유(플랜 ▶ 버튼). 진행자마다 다른 막힘은 시작 창이 후보별로 본다. */
export function planStartBlockedReason(root: WorkItem, items: WorkItem[]): string | undefined {
  if (root.status === "done") return "auto-run-root-done";
  const open = runSteps(root, items).filter((item) => item.status !== "done");
  if (!open.length) return "auto-run-no-plan";
  if (open.length === 1 && open[0].id === root.id && root.status !== "todo") return "auto-run-root-busy";
  if (open.some((item) => scheduleTemplateOf(item, items)) || scheduleTemplateOf(root, items)) return "auto-run-schedule-template";
  return undefined;
}

/**
 * 시작을 막는 이유. 없으면 undefined. 코드는 `sendErrorText`·`autoRun.blocked.*`로 표시한다.
 * `runner`는 시작할 때 고른 진행자(없으면 지금 실행의 진행자·루트 담당).
 */
export function startBlockedReason(root: WorkItem, items: WorkItem[], agents: Readonly<Record<string, AgentProfile>>, observerEnabled: boolean, runner = runnerOf(root)): string | undefined {
  if (root.status === "done") return "auto-run-root-done";
  if (!runner || !(agents[runner] || isRemoteAgentId(runner))) return "auto-run-no-assignee";
  const open = runSteps(root, items).filter((item) => item.status !== "done");
  if (!open.length) return "auto-run-no-plan";
  // 루트만 남았는데 진행 중·검토 대기면 보낼 수 없다. 다시 진행하려면 할 일로 되돌린다.
  if (open.length === 1 && open[0].id === root.id && root.status !== "todo") return "auto-run-root-busy";
  // 반복 예약 템플릿(과 그 단계)은 회차마다 복제해 실행한다. 원본을 쓰지 않는다.
  if (open.some((item) => scheduleTemplateOf(item, items)) || scheduleTemplateOf(root, items)) return "auto-run-schedule-template";
  // 진행자 한 명은 끝나지 않은 실행을 하나만 가진다. 멈춘 실행의 현재 태스크와 섞이지 않게 한다.
  if (busyRunRoot(root, items, runner)) return "auto-run-runner-busy";
  // 다른 머신 진행자는 단계마다 저장소(단계 repo ?? 루트 repo)가 그 머신에 있는지 본다(끊긴 것은 막지 않고
  // 그 단계 차례에 다시 붙기를 기다린다).
  const remote = remoteAssignee(runner);
  if (remote) {
    for (const step of open) {
      const issue = repoIssue(stepRepo(step, root), remote.machine);
      if (issue) return issue;
    }
    return undefined;
  }
  const profile = workSendDisabledReason(agents[runner]);
  if (profile) return profile;
  if (!observerEnabled) return "auto-run-observer-off";
  return undefined;
}

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let n = 0; n < text.length; n++) { h ^= text.charCodeAt(n); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}
function clip(text: string, max: number): string {
  return text.length > max ? `…${text.slice(text.length - max)}` : text;
}

/** 다음 태스크 프롬프트 뒤에 붙이는 맥락. 새 세션이 앞 태스크를 모르므로 인계 메모를 넘긴다. */
export function workerContext(root: WorkItem, plan: WorkItem[], task: WorkItem, log: AutoRunLogEntry[]): string {
  const titles = new Map(plan.map((item) => [item.id, workItemTitle(item)]));
  const notes = log.filter((entry) => entry.kind === "next" && entry.text?.trim()).slice(-MAX_NOTES)
    .map((entry) => `- ${titles.get(entry.taskId ?? "") ?? "?"}: ${entry.text!.trim()}`);
  const parts = [
    "---",
    t("workpanels:autoRun.worker.intro", { plan: workItemTitle(root), index: plan.findIndex((item) => item.id === task.id) + 1, total: plan.length }),
  ];
  // 루트를 진행할 때는 루트 본문이 곧 태스크 본문이라 메모로 다시 붙이지 않는다.
  if (task.id === root.id) parts.push(t("workpanels:autoRun.worker.rootLast"));
  else if (root.body.trim()) parts.push(`${t("workpanels:autoRun.worker.memo")}\n${clip(root.body.trim(), MAX_MEMO_CHARS)}`);
  if (notes.length) parts.push(`${t("workpanels:autoRun.worker.notes")}\n${notes.join("\n")}`);
  parts.push(t("workpanels:autoRun.worker.report", { id: task.id }));
  return parts.join("\n\n");
}

const JUDGE_RULES = `You supervise an automatic task run in Agent Office. A coding agent (the worker) runs the tasks of a plan one at a time in a terminal. Nobody watches the worker: between tasks you stand in for the human. Every task starts in a fresh worker session. After each worker turn you get the worker's report, if it wrote one this turn (made with office-task report; fields status (done, blocked or waiting), changed, verified, decisions, needs_human, waiting_for, and answered when a human answered it in its terminal), and its final reply. You have no tools: judge only from what you are given.

Decisions:
- "next": the current task is done well enough. Accept it when the report or the reply says what changed and how it was verified (commands run and their results). For work with nothing to run (docs, notes, design), a clear account of what changed is enough. It is marked done and the next task starts in a fresh session. Put in "note" what later tasks must know (decisions, names of files or APIs, caveats); it is handed to them. Leave "message" empty.
- "followup": the worker should keep going in the same session. Put the exact instruction for the worker in "message". Use it for unfinished work, missing or failed verification, a missing report (ask for it), a question that the plan notes, the task description or the hand-off notes answer, and a reversible choice the worker left open: pick the option that fits the plan best and tell the worker to go ahead and record it under decisions. Each turn includes the follow-up limit for its task.
- "wait": the worker is waiting for something it already started that will finish without a human: a background command, a build or test run, CI, another agent's reply, a work queue request. Use it when the report (status "waiting", waiting_for) or the reply says so, instead of a "followup" that only asks it to check again. Set "waitMinutes" to when it is worth checking (1-60). Put in "message" the instruction to send if the worker is still quiet then (what to check and what to do with the result). If the job finishes first and wakes the worker, you judge that turn instead. Do not wait for work the worker has not started, for something it could do now, or for anything only a human can give.
- "stop": only when a human really must act: the next step is irreversible or leaves the machine (push, deploy, publish, delete data, spend money, use credentials) and neither the plan notes nor the task allows it; the requirements contradict each other and the plan notes do not settle it; the same failure repeats after follow-ups; or the worker needs something only a human has (access, secrets, an outside decision). In "message", ask the human one concrete question, with the options if there are any, and say briefly where the task stands.
Not reasons to stop: offers of optional extra work ("If you want, I can…"; ignore them), asking whether to continue, asking to confirm a reversible choice, or doubts the worker can check by itself. A report with status "blocked" is the worker's claim: stop only if its needs_human meets the rules above, and otherwise answer it with "followup". Prefer "followup" over "stop" when the worker can fix it alone. Do not accept a task when neither the report nor the reply shows that it was done. Set "waitMinutes" to 0 unless the decision is "wait". Write "message" and "note" in the language the tasks are written in.`;

export interface JudgeTurn {
  root: WorkItem;
  plan: WorkItem[];
  task: WorkItem;
  followUps: number;
  reply: string | null;
  /** 이번 턴에 작업자가 `office-task report`로 남긴 보고. */
  report: string | null;
  /** 판단자 세션의 첫 호출인가. */
  first: boolean;
  /** 루트 본문이 지난 판단 뒤 바뀌었는가(첫 호출이면 무시). */
  memoChanged: boolean;
  /** 사람에게 물으며 멈춘 사이 사람이 진행자 터미널에서 답했고, 진행자가 답을 받았다고 보고했다. */
  humanAnswer?: boolean;
  /** 이 태스크에서 기다리기로 한 분의 합. */
  waitedMinutes?: number;
  /** 작업 대기가 어떻게 끝났는가. */
  waitEnded?: "early" | "timeout";
}
/** 판단자에게 보낼 메시지. 첫 호출에만 규칙·플랜을 넣고, 이후로는 이번 턴의 사건만 덧붙인다. */
export function judgePrompt(turn: JudgeTurn): string {
  const { root, plan, task } = turn;
  const parts: string[] = [];
  const memo = clip(root.body.trim(), MAX_MEMO_CHARS);
  if (turn.first) {
    parts.push(JUDGE_RULES);
    parts.push(`Plan: ${workItemTitle(root)}`);
    if (memo) parts.push(`Plan notes from the human (they may update them later):\n<<<\n${memo}\n>>>`);
    parts.push(`Tasks in order:\n${plan.map((item, n) => `${n + 1}. ${workItemTitle(item)}${item.status === "done" ? " (already done)" : ""}`).join("\n")}`);
    // 새 판단자는 기존 Claude 대화가 없다. 인계 메모와 현재 태스크의 지시 이력을 복원한다.
    const history = root.autoRun?.log.filter((e) => e.text?.trim()
      && (e.kind === "next" || (e.kind === "followup" && e.taskId === task.id))).slice(-MAX_NOTES)
      .map((e) => `${e.kind} (${plan.find((item) => item.id === e.taskId)?.title ?? "?"}): ${e.text}`).join("\n");
    if (history) parts.push(`Previous handoffs and instructions:\n<<<\n${clip(history, MAX_MEMO_CHARS)}\n>>>`);
  } else if (turn.memoChanged) {
    parts.push(`The human updated the plan notes:\n<<<\n${memo || "(empty)"}\n>>>`);
  }
  const index = plan.findIndex((item) => item.id === task.id) + 1;
  parts.push(`Task ${index}/${plan.length}: "${workItemTitle(task)}" — the worker's turn ended. Follow-ups sent for this task so far: ${turn.followUps}/${effectiveLimit("maxFollowUps", root, task)}.`
    + (turn.waitedMinutes ? ` Minutes waited for outside work on this task so far: ${turn.waitedMinutes}/${MAX_TASK_WAIT_MINUTES}.` : ""));
  if ((turn.first || turn.followUps === 0) && task.body.trim()) parts.push(`Task description:\n<<<\n${task.body.trim()}\n>>>`);
  if (turn.humanAnswer) {
    parts.push("The run had stopped for the human. The human then talked with the worker in its terminal, and the worker reported that it has the answer it needed (\"answered\" in its report). Take that as the human's answer to why the run stopped. Do not stop again for the same question unless the answer leaves it open or asks you to wait.");
  }
  if (turn.waitEnded === "early") {
    parts.push("While you waited, the worker started a new turn on its own (the job it waited for finished or a message reached it, or a human typed in its terminal). This is that turn.");
  } else if (turn.waitEnded === "timeout") {
    parts.push("Your wait ran out with the worker still quiet, so your check instruction was sent. This is the worker's answer to it.");
  }
  parts.push(turn.report?.trim() ? `Worker's report:\n<<<\n${turn.report.trim()}\n>>>` : "Worker's report: (none written this turn)");
  parts.push(`Worker's final reply:\n<<<\n${turn.reply?.trim() || "(the reply could not be read)"}\n>>>`);
  parts.push("Decide.");
  return parts.join("\n\n");
}

// ── 상태 쓰기 ──────────────────────────────────────────────────────────

function items(): WorkItem[] { return useWorkItemStore.getState().items; }
function find(id: string | undefined): WorkItem | undefined { return id ? items().find((item) => item.id === id) : undefined; }
function withLog(run: AutoRun, entry: Omit<AutoRunLogEntry, "at">): AutoRun {
  return { ...run, log: [...run.log, { at: Date.now(), ...entry }].slice(-MAX_LOG) };
}
/** 최신 상태를 읽어 고친다. 실행이 사라졌으면 아무것도 하지 않는다. */
function update(rootId: string, change: (run: AutoRun) => AutoRun): void {
  const run = find(rootId)?.autoRun;
  if (run) useWorkItemStore.getState().setAutoRun(rootId, change(run));
}
function pause(rootId: string, reason: AutoRunPauseReason, detail?: string, followUpLimit?: number): void {
  update(rootId, (run) => withLog({ ...run, state: "paused", pauseReason: reason, pauseDetail: detail }, { kind: "pause", text: reason, followUpLimit }));
}
function running(rootId: string): AutoRun | undefined {
  const run = find(rootId)?.autoRun;
  return run?.state === "running" ? run : undefined;
}
const retrying = new Set<string>();
/** 사람 입력과 겹쳐 보내지 못했다. 멈추지 않고 잠시 뒤 같은 단계를 다시 돈다. 그 전의 깨움은 보내지 않는다. */
function retryAfterHumanInput(rootId: string): void {
  if (retrying.has(rootId)) return;
  retrying.add(rootId);
  setTimeout(() => { retrying.delete(rootId); if (running(rootId)) kick(rootId); }, HUMAN_INPUT_RETRY_MS);
}

/** 태스크를 맡을 CLI. 보내기(workSendStore)와 같은 규칙이다. */
function taskCli(item: WorkItem, profile: AgentProfile | undefined) {
  return normalizeWorkAgent(item.agent ?? profile?.defaultAgent ?? { cli: "claude" }).cli;
}

/** 다음에 보낼 태스크의 작업자 구독(화면의 사용량 예측용). 남은 단계가 없으면 루트 기준. */
export function nextTaskWorker(root: WorkItem, all: WorkItem[], agents: Readonly<Record<string, AgentProfile>>): ForecastProvider | null {
  const run = root.autoRun;
  const next = (run?.currentId ? all.find((item) => item.id === run.currentId) : undefined)
    ?? runSteps(root, all).find((item) => item.status !== "done" && !pendingPrerequisites(item, all).length) ?? root;
  const runner = stepRunner(root) ?? (root.autoRun ? undefined : defaultStartAgent(root));
  return workerProvider({ cli: taskCli(next, runner ? agents[runner] : undefined) });
}

/** 다른 머신 단계: 그 머신이 끊겼으면 그 머신에 다시 붙기를 기다리며 멈춘다(true). */
function waitForLink(rootId: string, runner: string, patch: Partial<AutoRun> = {}): boolean {
  const remote = remoteAssignee(runner);
  if (!remote || remote.machine.online) return false;
  update(rootId, (latest) => withLog({ ...latest, ...patch, state: "paused", pauseReason: "link-offline", pauseDetail: remote.machine.name, usageWait: undefined }, { kind: "pause", text: "link-offline" }));
  return true;
}

/** 다른 머신 작업자의 사용량으로 판단한다. 모자라면 다시 볼 시각까지 기다린다. */
async function waitForRemoteUsage(rootId: string, stage: "task" | "followup", runner: string, worker: ForecastProvider | null, patch: Partial<AutoRun> = {}): Promise<boolean> {
  const run = running(rootId);
  if (!run || run.usageGuard === false || !worker) return false;
  if (run.usageOverride) { update(rootId, (latest) => ({ ...latest, usageOverride: undefined })); return false; }
  const snapshot = await remoteUsage(runner);
  const block = assessRemote(stage, worker, snapshot);
  if (!block || !running(rootId)) return false;
  const device = runner.slice(0, runner.indexOf(":"));
  const usageWait: AutoRunUsageWait = { ...block, stage, worker, remote: device };
  update(rootId, (latest) => withLog({ ...latest, ...patch, state: "paused", pauseReason: "usage-wait", pauseDetail: undefined, usageWait }, { kind: "pause", text: "usage-wait" }));
  return true;
}

/**
 * 사용량이 모자랄 것 같으면 사용량 대기로 멈추고 true. 사람이 대기를 건너뛰었으면 한 번
 * 통과시킨다. `patch`는 멈출 때 함께 남길 것(보내지 못한 후속 지시).
 */
function waitForUsage(rootId: string, stage: AutoRunUsageWait["stage"], worker: ForecastProvider | null, assess: () => UsageBlock | null, patch: Partial<AutoRun> = {}): boolean {
  const run = running(rootId);
  if (!run || run.usageGuard === false) return false;
  if (run.usageOverride) { update(rootId, (latest) => ({ ...latest, usageOverride: undefined })); return false; }
  const block = assess();
  if (!block) return false;
  const usageWait: AutoRunUsageWait = { ...block, stage, worker };
  update(rootId, (latest) => withLog({ ...latest, ...patch, state: "paused", pauseReason: "usage-wait", pauseDetail: undefined, usageWait }, { kind: "pause", text: "usage-wait" }));
  return true;
}

// ── 사람 조작 ──────────────────────────────────────────────────────────

/** 자동 진행 시작. `runner`는 진행자 한 명(없으면 시작 창과 같은 추천을 쓴다). */
export function startAutoRun(rootId: string, options: { usageGuard?: boolean; viaCtl?: boolean; runner?: string } = {}): string | undefined {
  const root = find(rootId);
  if (!root) return "auto-run-no-plan";
  const state = useAppStore.getState();
  const runner = options.runner ?? defaultStartAgent(root);
  const blocked = startBlockedReason(root, items(), state.agents, state.appSettings.observerEnabled, runner);
  if (blocked || !runner) return blocked ?? "auto-run-no-assignee";
  const run: AutoRun = { state: "running", runner, judgeSessionId: crypto.randomUUID(), judgeStarted: false, followUps: 0, costUsd: 0, log: [], startedAt: Date.now(), usageGuard: options.usageGuard ?? true };
  useWorkItemStore.getState().setAutoRun(rootId, withLog(run, options.viaCtl ? { kind: "start", text: VIA_CTL } : { kind: "start" }));
  kick(rootId);
  return undefined;
}
export function pauseAutoRun(rootId: string, options: { viaCtl?: boolean } = {}): void {
  // 사용량 대기·작업 대기도 사람이 멈추면 스스로 이어 가지 않는다.
  const reason = find(rootId)?.autoRun?.pauseReason;
  if (running(rootId) || reason === "usage-wait" || reason === "job-wait") pause(rootId, options.viaCtl ? "ctl-pause" : "user");
}
/** 현재 단계를 보낸 뒤 CLI가 재개한 횟수. Rust `ctl_resumes_since_send`와 같은 방식으로 센다. */
export function ctlResumesSinceSend(run: AutoRun): number {
  let count = 0;
  for (let i = run.log.length - 1; i >= 0; i--) {
    const entry = run.log[i];
    if (entry.kind === "send" || entry.kind === "next") break;
    if (entry.kind === "resume" && entry.text === VIA_CTL) count++;
  }
  return count;
}
/**
 * CLI의 재개. 사람이 멈췄거나 사람에게 넘긴 실행은 사람만 이어 가고, 같은 단계에서 CLI 재개는
 * `MAX_CTL_RESUMES`번까지다. 막히면 그 이유 코드를 돌려준다.
 */
export function resumeAutoRunFromCtl(rootId: string): string | undefined {
  const run = find(rootId)?.autoRun;
  if (!run) return "auto-run-no-run";
  if (run.state !== "paused") return "auto-run-not-paused";
  if (run.pauseReason === "user" || run.pauseReason === "escalated" || run.pauseReason === "human-input") return "auto-run-paused-by-human";
  if (run.pauseReason !== "usage-wait" && run.pauseReason !== "link-offline" && ctlResumesSinceSend(run) >= MAX_CTL_RESUMES) return "auto-run-recovery-limit";
  resumeAutoRun(rootId, { viaCtl: true });
  return undefined;
}
/** 멈추고 사람에게 넘긴다. 카드와 OS 알림으로 알린다. */
export function escalateAutoRun(rootId: string, message: string): string | undefined {
  const root = find(rootId);
  const run = root?.autoRun;
  if (!root || !run) return "auto-run-no-run";
  if (run.state === "finished") return "auto-run-finished";
  update(rootId, (latest) => withLog({ ...latest, state: "paused", pauseReason: "escalated", pauseDetail: message, usageWait: undefined }, { kind: "pause", text: "escalated" }));
  void maybeSendOsNotification(t("workpanels:autoRun.escalatedTitle", { title: workItemTitle(root) }), message);
  return undefined;
}
/**
 * 멈춘 실행을 이어 간다. 사람이 사용량 대기를 이어 가면 다음 사용량 검사 한 번을 건너뛴다.
 * `auto`는 대기가 끝나 스스로 이어 가는 경우다(다시 검사한다).
 */
export function resumeAutoRun(rootId: string, options: { auto?: boolean; viaCtl?: boolean; viaTerminal?: boolean; woke?: boolean } = {}): void {
  const root = find(rootId);
  const run = root?.autoRun;
  if (!root || !run || run.state !== "paused") return;
  if (options.auto && run.pauseReason !== "usage-wait" && run.pauseReason !== "link-offline" && run.pauseReason !== "job-wait") return;
  // 작업 대기에서 이어 간다. 진행자가 먼저 깨어났으면 그 턴을 판단하고, 아니면(시각이 됐거나 사람·CLI가
  // 계속을 눌렀으면) 판단자가 남긴 확인 지시를 다시 판단하지 않고 넣는다. 후속 지시 횟수에는 세지 않는다.
  const jobWait = run.pauseReason === "job-wait" ? run.jobWait : undefined;
  const waitPatch: Partial<AutoRun> = !jobWait ? { jobWait: undefined }
    : options.woke ? { jobWait: undefined, waitEnded: "early" }
    : { jobWait: undefined, waitEnded: "timeout", pendingFollowUp: jobWait.message, pendingWaitCheck: true };
  // 판단 직후 멈췄다면 같은 턴을 다시 판단한다. 후속 지시 한도에 걸렸다면 한 번 더 기회를 준다.
  const limit = effectiveLimit("maxFollowUps", root, find(run.currentId));
  const followUps = run.pauseReason === "followup-limit" ? Math.min(run.followUps, Math.max(0, limit - 1)) : run.followUps;
  const usageOverride = run.pauseReason === "usage-wait" && !options.auto ? true : undefined;
  const text = options.viaCtl ? VIA_CTL : options.viaTerminal ? VIA_TERMINAL : jobWait ? (options.woke ? VIA_WAKE : VIA_WAIT_CHECK) : undefined;
  useWorkItemStore.getState().setAutoRun(rootId, withLog({ ...run, ...waitPatch, state: "running", followUps, pauseReason: undefined, pauseDetail: undefined, usageWait: undefined, usageOverride }, text ? { kind: "resume", text } : { kind: "resume" }));
  kick(rootId);
}
/** 사용량 대기를 켜고 끈다. 기다리는 중에 끄면 바로 이어 간다. */
export function setAutoRunUsageGuard(rootId: string, on: boolean): void {
  update(rootId, (run) => ({ ...run, usageGuard: on }));
  if (!on) resumeAutoRun(rootId, { auto: true });
}
/** 실행 상태와 기록을 지운다. 업무 상태는 그대로 둔다. */
export function endAutoRun(rootId: string): void {
  useWorkItemStore.getState().setAutoRun(rootId, undefined);
}

// ── 루프 ──────────────────────────────────────────────────────────────

const inFlight = new Map<string, { again: boolean }>();
/** 루트 하나의 단계를 직렬로 돌린다. 도는 중에 다시 불리면 끝난 뒤 한 번 더 돈다. */
function kick(rootId: string): void {
  const flight = inFlight.get(rootId);
  if (flight) { flight.again = true; return; }
  const state = { again: false };
  inFlight.set(rootId, state);
  void (async () => {
    try {
      do { state.again = false; await stepAutoRun(rootId); } while (state.again && running(rootId));
    } catch (error) {
      console.warn("auto-run: step failed", error);
      pause(rootId, "send-failed", error instanceof Error ? error.message : String(error));
    } finally { inFlight.delete(rootId); }
  })();
}
export function isAutoRunStepping(rootId: string): boolean { return inFlight.has(rootId); }

/** 태스크가 바뀔 때 지우는 태스크별 진행 상태. */
const TASK_RESET = {
  followUps: 0, pendingFollowUp: undefined, pendingWaitCheck: undefined, jobWait: undefined, waitedMinutes: undefined, waitEnded: undefined,
} satisfies Partial<AutoRun>;

function lastSession(item: WorkItem): string | undefined { return item.sessionIds[item.sessionIds.length - 1]; }

/** 한 단계. 테스트가 직접 부른다. */
export async function stepAutoRun(rootId: string): Promise<void> {
  const run = running(rootId);
  const root = find(rootId);
  if (!run || !root) return;
  if (!runnerOf(root)) return pause(rootId, "task-changed");
  if (run.currentId) {
    const current = find(run.currentId);
    if (!current || current.status === "todo") return pause(rootId, "task-changed", current ? workItemTitle(current) : undefined);
    if (current.status === "in_progress") {
      const session = lastSession(current);
      if (session && useWorkMonitorStore.getState().sessions[session]?.phase === "ended") return pause(rootId, "session-ended", workItemTitle(current));
      // 미뤄 둔 후속 지시가 있는데 사람이 새 턴을 시작했다. 그 턴이 끝나면 다시 판단한다.
      if (run.pendingFollowUp) update(rootId, (latest) => ({ ...latest, pendingFollowUp: undefined, pendingWaitCheck: undefined }));
      return; // 턴이 끝나기를 기다린다.
    }
    if (current.status === "review") {
      // 후속 지시 전에 끝난 턴의 늦은 신호면 새 턴을 기다린다.
      const observed = useWorkMonitorStore.getState().sessions[lastSession(current) ?? ""];
      if (observed && run.sentAt && observed.at < run.sentAt) return;
      // 판단은 끝났고 사용량 때문에 후속 지시만 미뤄 뒀다. 다시 판단하지 않고 보낸다.
      if (run.pendingFollowUp) return retrying.has(rootId) ? undefined : sendFollowUp(rootId, current, run.pendingFollowUp, !!run.pendingWaitCheck);
      return judge(rootId, current);
    }
    // 사람이 완료로 바꿨다. 다음으로 넘어간다.
    update(rootId, (latest) => withLog({ ...latest, ...TASK_RESET, currentId: undefined, sentAt: undefined, taskMark: undefined, turnMark: undefined }, { kind: "human-done", taskId: current.id }));
  }
  if (retrying.has(rootId)) return;
  return pickAndSend(rootId);
}

async function pickAndSend(rootId: string): Promise<void> {
  const root = find(rootId)!;
  const all = items();
  const plan = runSteps(root, all);
  const open = plan.filter((item) => item.status !== "done");
  // 플랜 루트가 아니면 이번 실행에서 루트까지 받아들여야 끝난다.
  const rootRan = !root.plan && find(rootId)!.autoRun!.log.some((entry) => entry.kind === "next" && entry.taskId === rootId);
  if (!open.length || rootRan) {
    update(rootId, (run) => withLog({ ...run, ...TASK_RESET, state: "finished", currentId: undefined, sentAt: undefined }, { kind: "finish" }));
    if (root.status !== "done" && root.status !== "review") useWorkItemStore.getState().edit(rootId, { status: "review" });
    return;
  }
  const ready = open.filter((item) => !pendingPrerequisites(item, all).length);
  const busy = ready.find((item) => item.status !== "todo");
  if (busy) return pause(rootId, "task-busy", workItemTitle(busy));
  const next = ready[0];
  if (!next) return pause(rootId, "task-changed");
  const runner = stepRunner(root)!;
  const remote = isRemoteAgentId(runner);
  // 단계 저장소: 단계가 정했으면 그것, 아니면 루트 저장소. 단계가 바뀌어 폴더가 달라지면 그 폴더의 새 세션으로 연다.
  const repo = stepRepo(next, root);
  if (!remote && !useAppStore.getState().agents[runner]) return pause(rootId, "task-changed", workItemTitle(next));
  if (remote && waitForLink(rootId, runner)) return;
  if (remote) {
    // 저장소가 빠졌거나 캐릭터가 사라졌으면 보내기 전에 멈춘다(그 머신이 거절할 일이다).
    const blocked = remoteSendBlocked({ assigneeAgentId: runner, repo });
    if (blocked) return pause(rootId, "send-failed", blocked);
  }
  const worker = workerProvider({ cli: taskCli(next, useAppStore.getState().agents[runner]) });
  if (remote ? await waitForRemoteUsage(rootId, "task", runner, worker) : waitForUsage(rootId, "task", worker, () => assessTask(worker))) return;
  if (!running(rootId)) return;
  const run = running(rootId)!;
  // 다른 머신 작업자의 비용은 이 머신 장부에 없다. 사용량 표본을 남기지 않는다.
  const mark = remote ? undefined : { ...costMark(runner), judgeCost: run.costUsd };
  update(rootId, (latest) => withLog({ ...latest, ...TASK_RESET, currentId: next.id, sentAt: Date.now(), humanAnswer: undefined, taskMark: mark, turnMark: mark }, { kind: "send", taskId: next.id }));
  const before = next.sessionIds.length;
  await startWork(next.id, { agentId: runner, repo, auto: true, overHumanInput: true, appendBody: workerContext(root, plan, next, run.log) });
  const sent = find(next.id);
  if (!sent || sent.lastError || sent.sessionIds.length <= before) {
    // 사람이 그 사이 멈췄으면 사유를 덮지 않는다.
    if (!running(rootId)) return;
    const error = sent?.lastError;
    // 보내지 못했으면 태스크는 할 일로 남으므로 현재 태스크에서 뺀다. 계속을 누르면 다시 보낸다.
    update(rootId, (latest) => ({ ...latest, currentId: undefined }));
    if (error === "work-send-human-input") return retryAfterHumanInput(rootId);
    return pause(rootId, "send-failed", error);
  }
}

/** 같은 CLI를 먼저 쓴다. 호출이 실패해도 유효한 판단을 한 번 받으면 더 묻지 않는다. */
function judgeOrder(cli: string): JudgeCli[] {
  if (cli === "codex") return ["codex", "pi", "claude"];
  if (cli === "pi") return ["pi", "codex", "claude"];
  return ["claude", "codex", "pi"];
}

async function judge(rootId: string, current: WorkItem): Promise<void> {
  const root = find(rootId)!;
  const runner = stepRunner(root)!;
  const remote = isRemoteAgentId(runner);
  const state = useAppStore.getState();
  const profile = state.agents[runner];
  const session = lastSession(current);
  const cli = taskCli(current, profile);
  const worker = workerProvider({ cli });
  // 다른 머신이 끊겼으면 응답을 읽을 수 없다. 다시 붙으면 같은 턴을 판단한다.
  if (remote && waitForLink(rootId, runner)) return;
  const run = running(rootId)!;
  recordTurnSample(rootId, runner, worker);
  const readReply = remote
    ? remoteLastReply(runner, cli, current.id)
    : tauriApi.workLastReply(runner, cli, (session ? useSessionSummaryStore.getState().summaries[session]?.cwd : undefined) ?? state.taskLabels[runner]?.cwd ?? state.sessions[runner]?.cwd ?? "")
      .then((reply) => ({ reply, cli }));
  const { reply, cli: workerCli } = await readReply.catch((error: unknown) => {
    console.warn("auto-run: reply read failed", error);
    return { reply: null, cli };
  });
  // 이번 턴을 보낸 뒤에 쓰인 보고만 읽는다. 지난 턴의 보고가 새 턴의 증거로 쓰이지 않게 한다.
  const report = await tauriApi.autoRunReport(current.id, run.sentAt ?? 0).catch((error: unknown) => { console.warn("auto-run: report read failed", error); return null; });
  const plan = runSteps(root, items());
  const memoHash = hash(root.body.trim());
  // 판단하는 턴이 끝난 시각. 작업 대기는 이보다 뒤의 신호만 작업자가 깨어난 것으로 본다.
  const turnEndedAt = (session ? useWorkMonitorStore.getState().sessions[session]?.at : undefined) ?? Date.now();
  const sameRun = () => {
    const latest = find(rootId)?.autoRun;
    return latest?.startedAt === run.startedAt && latest.currentId === current.id && find(current.id)?.status === "review";
  };
  if (!sameRun() || !running(rootId)) return;
  if (run.usageOverride) update(rootId, (r) => ({ ...r, usageOverride: undefined }));
  const errors: string[] = [];
  let blocked: UsageBlock | null = null;
  let accepted: { cli: JudgeCli; result: AutoRunJudgeResult } | undefined;
  for (const candidate of judgeOrder(workerCli)) {
    if (!sameRun() || !running(rootId)) return;
    if (candidate !== "pi" && run.usageGuard !== false && !run.usageOverride) {
      const block = assessJudge(candidate);
      if (block) {
        if (!blocked || block.until < blocked.until) blocked = block;
        continue;
      }
    }
    const resume = candidate === "claude" && run.judgeStarted && (run.judgeCli ?? "claude") === "claude";
    const prompt = judgePrompt({
      root, plan, task: current, followUps: run.followUps, reply, report, first: !resume, memoChanged: run.judgedBodyHash !== memoHash,
      humanAnswer: !!run.humanAnswer, waitedMinutes: run.waitedMinutes, waitEnded: run.waitEnded,
    });
    const model = root.agent?.cli === candidate ? root.agent.model : undefined;
    try {
      const result = await tauriApi.autoRunJudge({ cli: candidate, sessionId: run.judgeSessionId, resume, prompt, model });
      accepted = { cli: candidate, result };
      break;
    } catch (error) {
      errors.push(`${candidate}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!sameRun()) return;
  if (!accepted) {
    if (!running(rootId)) return;
    // 실패한 Claude 세션의 생성 여부는 알 수 없다. 재개 시 전체 맥락으로 새로 시작한다.
    update(rootId, (latest) => ({ ...latest, judgeStarted: false, judgeSessionId: crypto.randomUUID() }));
    if (blocked && waitForUsage(rootId, "judge", worker, () => blocked)) return;
    pause(rootId, "judge-failed", errors.join("\n"));
    return;
  }
  const { cli: judgeCli, result } = accepted;
  // 비용을 보고하는 Claude만 장부에 더한다. 다른 CLI를 거친 뒤에는 이전 Claude 대화를 재개하지 않는다.
  const cost = judgeCli === "claude" ? result.costUsd ?? 0 : 0;
  recordJudgeCost(cost);
  update(rootId, (latest) => ({
    ...latest, judgeCli, judgeStarted: true, judgeSessionId: judgeCli === "claude" ? run.judgeSessionId : crypto.randomUUID(),
    judgedBodyHash: memoHash, humanAnswer: undefined, waitEnded: undefined, costUsd: latest.costUsd + cost,
  }));
  const latest = running(rootId);
  if (!latest || latest.currentId !== current.id) return;
  if (result.decision === "next") {
    if (!remote) recordTaskUsage(latest, runner, worker);
    update(rootId, (r) => withLog({ ...r, ...TASK_RESET, currentId: undefined, sentAt: undefined, taskMark: undefined, turnMark: undefined }, { kind: "next", taskId: current.id, text: result.note }));
    // 루트 자신은 완료로 바꾸지 않는다(완료면 실행이 루트 완료로 끝난다). 검토 대기로 두고 실행을 마친다.
    if (current.id === rootId) return pickAndSend(rootId);
    useWorkItemStore.getState().edit(current.id, { status: "done" });
    return pickAndSend(rootId);
  }
  if (result.decision === "stop") {
    pause(rootId, "judge-stop", result.message);
    void maybeSendOsNotification(t("workpanels:autoRun.escalatedTitle", { title: workItemTitle(root) }), `${result.message.trim()}\n${t("workpanels:autoRun.terminalHint")}`.trim());
    return;
  }
  if (!session || !result.message.trim()) return pause(rootId, "judge-failed", "auto-run-judge-output");
  if (result.decision === "wait") return startJobWait(rootId, root, result, turnEndedAt);
  return sendFollowUp(rootId, current, result.message);
}

/** 판단자가 준 분을 범위 안으로. 숫자가 아니거나 0 이하면 기본값. */
export function jobWaitMinutes(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return JOB_WAIT_MINUTES.defaultValue;
  return Math.min(JOB_WAIT_MINUTES.max, Math.max(JOB_WAIT_MINUTES.min, Math.round(value)));
}

/** 작업 대기로 멈춘다. 한 태스크에서 기다린 시간이 한도를 넘으면 대신 사람에게 넘긴다. */
function startJobWait(rootId: string, root: WorkItem, result: AutoRunJudgeResult, since: number): void {
  const run = running(rootId);
  if (!run) return;
  const minutes = jobWaitMinutes(result.waitMinutes);
  const waited = run.waitedMinutes ?? 0;
  if (waited + minutes > MAX_TASK_WAIT_MINUTES) {
    pause(rootId, "wait-limit", result.message);
    void maybeSendOsNotification(t("workpanels:autoRun.escalatedTitle", { title: workItemTitle(root) }), `${result.message.trim()}\n${t("workpanels:autoRun.terminalHint")}`.trim());
    return;
  }
  const now = Date.now();
  const jobWait: AutoRunJobWait = { until: now + minutes * 60_000, minutes, message: result.message.trim(), since: Math.min(since, now) };
  update(rootId, (latest) => withLog(
    { ...latest, state: "paused", pauseReason: "job-wait", pauseDetail: jobWait.message, jobWait, waitedMinutes: waited + minutes },
    { kind: "pause", text: "job-wait" },
  ));
}

/** 판단자의 후속 지시를 같은 세션에 넣는다. 사용량이 모자라면 지시를 남겨 두고 기다린다. */
async function sendFollowUp(rootId: string, current: WorkItem, message: string, waitCheck = false): Promise<void> {
  const root = find(rootId)!;
  const limit = effectiveLimit("maxFollowUps", root, find(current.id));
  // 작업 대기의 확인 지시는 후속 지시 한도에 걸지 않는다(기다림의 한도는 따로 있다).
  if (!waitCheck && root.autoRun!.followUps >= limit) return pause(rootId, "followup-limit", message, limit);
  const pending: Partial<AutoRun> = { pendingFollowUp: message, pendingWaitCheck: waitCheck || undefined };
  const runner = stepRunner(root)!;
  const remote = isRemoteAgentId(runner);
  const session = lastSession(current);
  const worker = workerProvider({ cli: taskCli(current, useAppStore.getState().agents[runner]) });
  // 다른 머신이 끊겼으면 지시를 남겨 두고 기다린다. 다시 붙으면 다시 판단하지 않고 보낸다.
  if (remote && waitForLink(rootId, runner, pending)) return;
  if (remote
    ? await waitForRemoteUsage(rootId, "followup", runner, worker, pending)
    : waitForUsage(rootId, "followup", worker, () => assessFollowup(worker), pending)) return;
  if (!running(rootId)) return;
  if (!session) return pause(rootId, "session-ended", workItemTitle(current));
  const mark = remote ? undefined : { ...costMark(runner), judgeCost: running(rootId)?.costUsd ?? 0 };
  let submittedAt: number;
  try {
    ({ submittedAt } = remote
      ? await remoteFollowUp(runner, session, message)
      : await tauriApi.sendWorkFollowUp({ agentId: runner, sessionId: session, text: message }));
  } catch (error) {
    const code = error instanceof Error ? error.message : String(error);
    if (!running(rootId)) return;
    // 사람이 쓰는 중이면 지시를 남겨 두고 다시 보낸다. 다시 판단하지 않는다.
    if (code === "work-send-human-input") {
      update(rootId, (r) => ({ ...r, ...pending }));
      return retryAfterHumanInput(rootId);
    }
    // 계속을 누르면 같은 턴을 다시 판단한다.
    update(rootId, (r) => ({ ...r, pendingFollowUp: undefined, pendingWaitCheck: undefined }));
    pause(rootId, "send-failed", code);
    return;
  }
  update(rootId, (r) => withLog(
    { ...r, followUps: waitCheck ? r.followUps : r.followUps + 1, sentAt: submittedAt, pendingFollowUp: undefined, pendingWaitCheck: undefined, turnMark: mark },
    { kind: "followup", taskId: current.id, text: message },
  ));
  // 새 턴의 prompt 신호보다 먼저 판단이 다시 돌지 않게 바로 진행 중으로 돌린다.
  if (find(current.id)?.status === "review") useWorkItemStore.getState().edit(current.id, { status: "in_progress" });
}

// ── 사용량 표본 ────────────────────────────────────────────────────────

/** 판단할 턴이 후속 지시였으면 그 한 턴의 비용을 남긴다. 같은 턴을 다시 판단해도 한 번만 센다. */
function recordTurnSample(rootId: string, runner: string, worker: ForecastProvider | null): void {
  const run = running(rootId);
  const mark = run?.turnMark;
  if (!run || !mark || run.followUps === 0) return;
  const cost = costSinceMark(runner, mark);
  if (cost !== null) recordFollowupSample({ provider: worker, cost, durationMs: Date.now() - mark.at, at: Date.now() });
  update(rootId, (latest) => ({ ...latest, turnMark: undefined }));
}

/** 받아들인 태스크 하나의 작업자·판단자 비용과 소요 시간을 남긴다. */
function recordTaskUsage(run: AutoRun, runner: string, worker: ForecastProvider | null): void {
  const mark = run.taskMark;
  const cost = costSinceMark(runner, mark);
  if (!mark || cost === null) return;
  recordTaskSample({ provider: worker, cost, judgeCost: Math.max(0, run.costUsd - mark.judgeCost), durationMs: Date.now() - mark.at, at: Date.now() });
}

// ── 사용량 대기 ────────────────────────────────────────────────────────

const USAGE_CHECK_MS = 30_000;
const waking = new Set<string>();

function stillShort(wait: AutoRunUsageWait): boolean {
  // 다른 머신 사용량은 그 머신에 다시 물어야 한다. 다시 볼 시각까지 기다렸다가 이어 간 단계가 다시 묻는다.
  if (wait.remote) return true;
  const worker = wait.worker ?? null;
  return !!(wait.stage === "task" ? assessTask(worker) : wait.stage === "followup" ? assessFollowup(worker) : assessJudge(wait.provider));
}

/**
 * 사용량 대기 중인 실행을 살핀다. 다시 볼 시각이 지났으면 사용량을 새로 받아 이어 가고(이어 간 단계가
 * 다시 검사한다), 그 전이라도 새 조회값으로 보니 모자라지 않으면 일찍 이어 간다.
 */
export async function checkUsageWaits(now = Date.now()): Promise<void> {
  for (const item of items()) {
    const run = item.autoRun;
    const wait = run?.state === "paused" && run.pauseReason === "usage-wait" ? run.usageWait : undefined;
    if (!wait || waking.has(item.id)) continue;
    if (now < wait.until && stillShort(wait)) continue;
    waking.add(item.id);
    try {
      if (now >= wait.until) await refreshUsage();
      // 그 사이 사람이 멈췄거나 끝냈으면 그대로 둔다.
      const latest = find(item.id)?.autoRun;
      if (latest?.state === "paused" && latest.pauseReason === "usage-wait") resumeAutoRun(item.id, { auto: true });
    } finally { waking.delete(item.id); }
  }
}

// ── 사람 대기 ──────────────────────────────────────────────────────────

/**
 * 진행 중인 단계가 권한 승인·질문을 설정한 시간만큼 기다리면 멈춘다. 계속을 누른
 * 뒤로는 그때부터 다시 잰다(사람이 화면을 보러 간 사이 바로 다시 멈추지 않게).
 */
export function checkPermissionWaits(now = Date.now()): void {
  const sessions = useWorkMonitorStore.getState().sessions;
  for (const item of items()) {
    const run = item.autoRun;
    if (run?.state !== "running" || !run.currentId) continue;
    const current = find(run.currentId);
    const observed = current ? sessions[lastSession(current) ?? ""] : undefined;
    if (!current || observed?.phase !== "waiting") continue;
    const lastResume = [...run.log].reverse().find((entry) => entry.kind === "resume")?.at ?? 0;
    if (now - Math.max(observed.at, lastResume) < effectiveLimit("permissionWaitMinutes", item, current) * 60_000) continue;
    pause(item.id, "permission-timeout", workItemTitle(current));
  }
}

// ── 작업 대기 ──────────────────────────────────────────────────────────

/**
 * 작업 대기 중인 실행을 살핀다. 판단한 턴 뒤로 진행자 세션이 다시 움직였으면(기다리던 작업이 끝나 깨웠거나,
 * 다른 에이전트 답·큐 결과가 들어왔거나, 사람이 입력했다) 이어 가 그 턴을 판단한다. 세션이 끝났으면 멈춘다.
 * 그런 일 없이 다시 볼 시각이 되면 이어 가며 판단자의 확인 지시를 넣는다.
 */
export function checkJobWaits(now = Date.now()): void {
  const sessions = useWorkMonitorStore.getState().sessions;
  for (const item of items()) {
    const run = item.autoRun;
    const wait = run?.state === "paused" && run.pauseReason === "job-wait" ? run.jobWait : undefined;
    if (!run || !wait) continue;
    const current = find(run.currentId);
    if (!current) { pause(item.id, "task-changed"); continue; }
    const observed = sessions[lastSession(current) ?? ""];
    if (observed?.phase === "ended") { pause(item.id, "session-ended", workItemTitle(current)); continue; }
    // 판단한 턴의 늦은 끝 신호는 깨어남이 아니다. 끝난 턴이면 그 뒤에 새 prompt가 있어야 한다.
    const woke = !!observed && observed.at > wait.since
      && (observed.phase !== "review" || (observed.promptAt !== undefined && observed.promptAt > wait.since));
    if (woke) {
      // 도구 신호만으로 시작한 턴(백그라운드 명령이 깨운 턴)은 업무 상태를 바꾸지 않는다. 끝나기를 기다리게 진행 중으로 돌린다.
      if (observed.phase !== "review" && current.status === "review") useWorkItemStore.getState().edit(current.id, { status: "in_progress" });
      resumeAutoRun(item.id, { auto: true, woke: true });
      continue;
    }
    if (now >= wait.until) resumeAutoRun(item.id, { auto: true });
  }
}

// ── 터미널 답 ──────────────────────────────────────────────────────────

/** 사람에게 물으며 멈춘 이유. 사람이 진행자 터미널에서 답하면 스스로 이어 간다. */
const TERMINAL_ANSWERABLE: ReadonlySet<AutoRunPauseReason> = new Set(["judge-stop", "followup-limit", "permission-timeout", "escalated", "wait-limit"]);
/** 진행자가 사람의 답을 받았다는 보고 줄. 내용이 있어야 한다. */
const ANSWERED_LINE = /^\s*answered\s*:\s*\S/im;
/** 루트별로 마지막으로 보고를 읽어 본 턴 종료 시각. 같은 턴을 다시 읽지 않는다. */
const answerChecked = new Map<string, number>();

/**
 * 사람에게 물으며 멈춘 실행 가운데 사람이 진행자 터미널에서 답한 것을 이어 간다. 멈춘 뒤 현재 단계 세션에서
 * 사람이 시작한 턴이 끝날 때마다 보고를 읽어, 진행자가 멈춘 뒤 보고를 다시 쓰며 `answered:`를 적었으면
 * 이어 가 다시 판단한다. 아직 묻고 답하는 중이면(보고를 다시 쓰지 않았으면) 그대로 기다린다. 권한 대기로
 * 멈췄으면 승인·답으로 대기를 벗어나는 대로 이어 간다. 사람이 직접 멈춘 실행은 건드리지 않는다.
 */
export async function checkTerminalAnswers(): Promise<void> {
  const sessions = useWorkMonitorStore.getState().sessions;
  for (const item of items()) {
    const run = item.autoRun;
    if (run?.state !== "paused" || !run.pauseReason || !TERMINAL_ANSWERABLE.has(run.pauseReason)) continue;
    const current = find(run.currentId);
    const observed = current ? sessions[lastSession(current) ?? ""] : undefined;
    const pausedAt = [...run.log].reverse().find((entry) => entry.kind === "pause")?.at;
    if (!current || !observed || pausedAt === undefined || observed.at <= pausedAt || observed.phase === "ended") continue;
    if (run.pauseReason === "permission-timeout") {
      if (observed.phase !== "waiting") resumeAutoRun(item.id, { viaTerminal: true });
      continue;
    }
    // 멈춘 뒤 사람이 시작한 턴이 끝났을 때만 본다. 멈추게 한 턴의 늦은 신호는 그 전 prompt를 가리킨다.
    if (observed.phase !== "review" || observed.promptAt === undefined || observed.promptAt <= pausedAt) continue;
    if ((answerChecked.get(item.id) ?? 0) >= observed.at) continue;
    answerChecked.set(item.id, observed.at);
    const report = await tauriApi.autoRunReport(current.id, pausedAt).catch((error: unknown) => { console.warn("auto-run: report read failed", error); return null; });
    if (!report || !ANSWERED_LINE.test(report)) continue;
    // 읽는 사이 사람이 계속을 눌렀거나 끝냈으면 그대로 둔다.
    const latest = find(item.id)?.autoRun;
    if (latest?.state !== "paused" || latest.pauseReason !== run.pauseReason) continue;
    update(item.id, (r) => ({ ...r, humanAnswer: true }));
    resumeAutoRun(item.id, { viaTerminal: true });
  }
}

// ── 머신 끊김 ──────────────────────────────────────────────────────────

/** 다음에 할 단계(지금 단계, 없으면 준비된 첫 단계)를 맡은 캐릭터. */
function pendingRunner(root: WorkItem, all: WorkItem[]): string | undefined {
  const run = root.autoRun;
  const step = (run?.currentId ? all.find((item) => item.id === run.currentId) : undefined)
    ?? runSteps(root, all).find((item) => item.status !== "done" && !pendingPrerequisites(item, all).length);
  return step ? stepRunner(root) : undefined;
}

/** 머신이 끊겨 멈춘 실행 가운데 그 머신이 다시 붙은 것을 이어 간다. */
export function checkLinkWaits(): void {
  const all = items();
  for (const item of all) {
    const run = item.autoRun;
    if (run?.state !== "paused" || run.pauseReason !== "link-offline") continue;
    const runner = pendingRunner(item, all);
    const remote = remoteAssignee(runner);
    // 단계가 바뀌어 이 머신 캐릭터가 맡게 됐어도 이어 간다(그 단계가 다시 본다).
    if (!remote || remote.machine.online) resumeAutoRun(item.id, { auto: true });
  }
}

/** 업무·모니터 변화마다 돌고 있는 실행을 깨운다. 단계가 스스로 할 일이 없으면 바로 끝난다. */
export function installAutoRun(): () => void {
  const wake = () => { for (const item of items()) if (item.autoRun?.state === "running") kick(item.id); };
  const offItems = useWorkItemStore.subscribe((state, previous) => { if (state.items !== previous.items) wake(); });
  const offMonitor = useWorkMonitorStore.subscribe(() => { void checkTerminalAnswers(); checkJobWaits(); wake(); });
  const offRemote = useRemoteFloors.subscribe((state, previous) => { if (state.office !== previous.office) checkLinkWaits(); });
  const check = () => { void checkUsageWaits(); checkPermissionWaits(); checkJobWaits(); };
  const offUsage = useAppStore.subscribe((state, previous) => { if (state.usage !== previous.usage) check(); });
  const timer = setInterval(check, USAGE_CHECK_MS);
  return () => { offItems(); offMonitor(); offRemote(); offUsage(); clearInterval(timer); };
}

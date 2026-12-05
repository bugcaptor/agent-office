// 작업 큐 실행기. 메인 창에서만 돌며(bootstrap) 켜진 큐 루트를 계속 감시한다.
// 큐가 비어도 끝내지 않고 기다리다가, 요청이 들어오면 들어온 순서대로 하나씩 담당 캐릭터의 새 세션으로 보낸다.
// 판단자·검토 대기가 없다. 턴이 끝나면 작업자의 `office-task report`(done/failed)로 판정하고, 보고가 없으면
// "보고를 남겨라"를 한 번 보낸 뒤에도 없으면 실패다. 권한 대기가 한도를 넘기면 세션을 끊고 실패, 세션이 죽어도 실패다.
// 실패해도 큐는 멈추지 않는다(needs_human 없음). 실패마다 루트 `queue.failures`에 남기고 `onQueueFailure`로 알린다.
// 완료한 요청은 완료 상태가 돼 큐에서 떨어져 나간다. 앱을 다시 켜면 하던 요청을 한 번 다시 실행한다.
// 보내기 전마다 담당 CLI 구독의 사용량을 자동 진행과 같은 계산(usage/usageForecast.ts)으로 본다. 다음 요청이
// 한도를 넘길 것 같으면 보내지 않고 루트에 `queue.usageWait`를 남겨 기다리다가, 리셋되면 스스로 이어 간다.
// 루트 `queue.timeLimit`이 있으면 보낸 시각부터 처리 시간을 잰다. 마감 몇 분 전에 작업자 터미널로 인계 지시를 한 번 넣고
// (인계 메모를 보고에 남기고 failed로 끝내라), 마감이 지나면 세션을 끊고 `time-limit` 실패로 처리한다(그사이 done 보고면 완료).
// `--retry-of`로 다시 넣은 요청에는 앞 시도의 보고(인계 메모)를 맥락에 붙인다.
// 한계선은 루트 `queue.usageLimits`(5시간·주간, 없으면 95%)다. 루트 `queue.usageGuard: false`면 보지 않는다. 트리거는 요청을 계속 만들고, 기다리는 것은 소비뿐이다.
// 결정은 workQueueRun.ts(순수)가 하고 여기는 부작용만 한다.
import type { AgentProfile, WorkItem, WorkQueueFailReason, WorkQueueFailure, WorkQueueRun, WorkRequester } from "@shared/types";
import { t } from "../i18n";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { isRemoteAgentId } from "../link/remoteWork";
import { terminateAgentSession } from "../agent/terminateSession";
import { useWorkItemStore } from "./workItemStore";
import { useWorkMonitorStore } from "./workMonitor";
import { autoSendDisabledReason, planRunRunner, startWork, useWorkSendStore } from "./workSendStore";
import { workItemTitle } from "./workItemDraft";
import { effectiveLimit } from "./autoRunLimits";
import { runRunners } from "./autoRun";
import { normalizeWorkAgent } from "../profile/generate";
import type { ForecastProvider } from "../usage/usageForecast";
import { assessQueueTask, costMark, costSinceMark, recordTaskSample, refreshUsage, workerProvider } from "../usage/usageForecastStore";
import { queueAgentOf, withoutUsageWait } from "./workQueue";
import { effectiveHandoffMinutes, parseQueueReport, queueCompletion, queueFailure, queueFailureOf, queueRunTimes, queueStep, queueVerdict, validTimeLimit, withCompletion, withFailure, withoutCurrent } from "./workQueueRun";

/** 실패 보고 이벤트. 같은 내용이 루트 `queue.failures`에 먼저 남고, `queueDelivery.ts`가 그것을 의뢰한 쪽 세션(사람이면 앱 알림)에 전한다. */
export interface QueueFailureEvent extends WorkQueueFailure { rootId: string }

/** 잠시 보낼 수 없을 때(다른 보내기와 겹침·사람 입력) 다시 보는 간격. */
const RETRY_MS = 5_000;
/** 권한 대기 한도를 재는 주기. */
const CHECK_MS = 15_000;
const MAX_MEMO_CHARS = 16_000;
/** 재시도 맥락에 붙이는 앞 시도 보고 길이. */
const MAX_PREVIOUS_CHARS = 6_000;
/** 곧 풀리는 보내기 오류. 요청을 실패로 돌리지 않고 잠시 뒤 다시 보낸다. */
const RETRYABLE_SEND = new Set(["work-send-busy", "work-send-human-input", "work-send-save-failed", "work-send-session-changed"]);

const listeners = new Set<(event: QueueFailureEvent) => void>();
/** 실패 보고를 받는다. 돌려준 함수로 그만 받는다. */
export function onQueueFailure(listener: (event: QueueFailureEvent) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 이 앱 실행이 보낸 요청(`루트\n요청\n보낸 시각`). 여기 없는 `current`는 앱을 다시 켜기 전에 보낸 것이다. */
const adopted = new Set<string>();
const runKey = (rootId: string, run: Pick<WorkQueueRun, "taskId" | "startedAt">) => `${rootId}\n${run.taskId}\n${run.startedAt}`;
/** 이 앱 실행에서 사용량 조회값을 처음 받아 봤다. */
let usageTried = false;
/** 잠시 뒤 다시 보낼 루트와 그 시각. */
const cooling = new Map<string, number>();

const items = () => useWorkItemStore.getState().items;
const find = (id: string | undefined): WorkItem | undefined => (id ? items().find((item) => item.id === id) : undefined);
const lastSession = (item: WorkItem): string | undefined => item.sessionIds[item.sessionIds.length - 1];
function sameRun(rootId: string, run: WorkQueueRun): boolean {
  const current = find(rootId)?.queue?.current;
  return !!current && current.taskId === run.taskId && current.startedAt === run.startedAt && current.sentAt === run.sentAt;
}

/**
 * 큐가 요청을 보낼 수 없는 이유(기다린다. 요청을 실패로 돌리지 않는다). 없으면 undefined.
 * 큐 담당은 이 머신 캐릭터여야 하고, 다른 자동 진행(일시정지한 플랜 포함)이 그 캐릭터를 쓰는 중이면 끝나기를 기다린다.
 */
export function queueBlockedReason(root: WorkItem): string | undefined {
  const agentId = queueAgentOf(root);
  if (!agentId) return "queue-no-assignee";
  if (isRemoteAgentId(agentId)) return "queue-remote-assignee";
  const state = useAppStore.getState();
  const profile = autoSendDisabledReason(state.agents[agentId]);
  if (profile) return profile;
  if (planRunRunner(agentId)) return "queue-runner-busy";
  // 끝나지 않은 플랜(사람 답 대기·재시작 등으로 일시정지 포함)의 진행자도 쓰지 않는다. 새 세션으로 보내면
  // 멈춘 플랜의 세션을 덮는다. 플랜 시작의 `busyRunRoot`와 같은 규칙(한 캐릭터는 끝나지 않은 실행 하나)이다.
  const all = items();
  if (all.some((item) => item.autoRun && item.autoRun.state !== "finished" && runRunners(item).has(agentId))) return "queue-runner-busy";
  if (all.some((item) => item.id !== root.id && item.queue?.current?.agentId === agentId)) return "queue-runner-busy";
  if (Object.values(useWorkSendStore.getState().busy).includes(agentId)) return "work-send-busy";
  if (!state.appSettings.observerEnabled) return "auto-run-observer-off";
  return undefined;
}

/** 요청을 맡을 CLI의 구독(사용량 창이 없는 CLI면 null). 보내기(`send`·workSendStore)와 같은 규칙이다. */
export function queueWorker(root: WorkItem, task: WorkItem | undefined, profile: AgentProfile | undefined): ForecastProvider | null {
  return workerProvider({ cli: normalizeWorkAgent(task?.agent ?? root.agent ?? profile?.defaultAgent ?? { cli: "claude" }).cli });
}

/**
 * 보내기 전 사용량 판정. 보내면 안 되면 true다(루트에 `usageWait`를 남기거나 그대로 둔다).
 * 기다리는 중이면 다시 볼 시각 전에는 새 조회값으로 풀렸는지만 보고, 시각이 지났으면 사용량을 새로 받아 다시 판정한다.
 * 같은 대기를 계속 다시 쓰지 않는다(쓰면 업무 변화로 다시 깨어난다). `rerun`이면 앱 재시작으로 끊긴 그 요청을 다시 보내려는 것이다.
 */
async function usageHolds(rootId: string, taskId: string, now: number, rerun?: WorkQueueRun): Promise<boolean> {
  const root = find(rootId);
  if (!root?.queue) return true;
  const wait = root.queue.usageWait;
  if (root.queue.usageGuard === false) {
    if (wait) useWorkItemStore.getState().setQueue(rootId, withoutUsageWait(root.queue));
    return false;
  }
  // 앱을 켠 직후엔 사용량 조회값이 아직 없다. 처음 한 번은 받아 보고 판정한다(그래도 없으면 막지 않는다).
  if (!useAppStore.getState().usage && !usageTried) { usageTried = true; await refreshUsage(); }
  const worker = queueWorker(root, find(taskId), useAppStore.getState().agents[queueAgentOf(root) ?? ""]);
  const fresh = !wait || now >= wait.until || wait.worker !== worker;
  if (!fresh && assessQueueTask(worker, now, root.queue.usageLimits)) return true;
  if (wait && now >= wait.until) await refreshUsage();
  const latest = find(rootId);
  // 새로 받는 사이 꺼졌거나 다른 요청이 나갔으면 이번엔 보내지 않는다(다음 단계가 다시 본다).
  if (!latest?.queue?.enabled || (rerun ? !sameRun(rootId, rerun) : latest.queue.current)) return true;
  const block = assessQueueTask(worker, now, latest.queue.usageLimits);
  if (!block) {
    if (latest.queue.usageWait) useWorkItemStore.getState().setQueue(rootId, withoutUsageWait(latest.queue));
    return false;
  }
  if (fresh) {
    const { provider, kind, label, nowPercent, addPercent, limit, until, resetsAtMs } = block;
    useWorkItemStore.getState().setQueue(rootId, { ...latest.queue, usageWait: { provider, kind, label, nowPercent, addPercent, limit, until, resetsAtMs, worker } });
  }
  return true;
}

function requesterText(requester: WorkRequester | undefined): string {
  if (requester?.kind === "agent") return requester.label ?? requester.agentId;
  if (requester?.kind === "trigger") return t("workpanels:queue.requesterTrigger", { name: requester.label });
  return t("workpanels:queue.requesterHuman");
}
/** 요청 프롬프트 뒤에 붙이는 맥락: 큐 이름·의뢰한 쪽·상시 지시(루트 본문)·보고 방법. */
export function queueWorkerContext(root: WorkItem, task: WorkItem): string {
  const parts = [
    "---",
    t("workpanels:queue.worker.intro", { queue: workItemTitle(root), requester: requesterText(task.requester), attempt: task.attempt ?? 1 }),
  ];
  const memo = root.body.trim();
  if (memo) parts.push(`${t("workpanels:queue.worker.memo")}\n${memo.length > MAX_MEMO_CHARS ? `${memo.slice(0, MAX_MEMO_CHARS)}…` : memo}`);
  // 다시 넣은 요청이면 앞 시도가 남긴 보고(시간 제한이면 인계 메모)나 실패 이유를 이어 받는다.
  const previous = task.retryOf ? queueFailureOf(root, task.retryOf) : undefined;
  const carried = previous?.report?.trim() || previous?.detail?.trim();
  if (previous && carried) {
    const text = carried.length > MAX_PREVIOUS_CHARS ? `${carried.slice(0, MAX_PREVIOUS_CHARS)}…` : carried;
    parts.push(`${t("workpanels:queue.worker.previous", { attempt: previous.attempt, reason: t(`workpanels:queue.failReason.${previous.reason}`) })}\n${text}`);
  }
  const limit = root.queue?.timeLimit;
  if (validTimeLimit(limit)) parts.push(t("workpanels:queue.worker.timeLimit", { minutes: limit.minutes, handoff: effectiveHandoffMinutes(limit) }));
  parts.push(t("workpanels:queue.worker.report", { id: task.id }));
  return parts.join("\n\n");
}

// ── 루프 ──────────────────────────────────────────────────────────────

const inFlight = new Map<string, { again: boolean }>();
/** 큐 하나의 단계를 직렬로 돌린다. 도는 중에 다시 불리면 끝난 뒤 한 번 더 돈다. */
function kick(rootId: string): void {
  const flight = inFlight.get(rootId);
  if (flight) { flight.again = true; return; }
  const state = { again: false };
  inFlight.set(rootId, state);
  void (async () => {
    try {
      do { state.again = false; await stepQueue(rootId); } while (state.again);
    } catch (error) {
      console.warn("work-queue: step failed", error);
    } finally { inFlight.delete(rootId); }
  })();
}
export function isQueueStepping(rootId: string): boolean { return inFlight.has(rootId); }

function coolDown(rootId: string): void {
  cooling.set(rootId, Date.now() + RETRY_MS);
  setTimeout(() => { cooling.delete(rootId); if (find(rootId)?.queue) kick(rootId); }, RETRY_MS);
}

/** 한 단계. 테스트가 직접 부른다. */
export async function stepQueue(rootId: string, now = Date.now()): Promise<void> {
  const store = useWorkItemStore.getState();
  const root = find(rootId);
  if (!store.loaded || store.error || !root?.queue) return;
  const current = root.queue.current;
  const task = current ? find(current.taskId) : undefined;
  const session = task ? lastSession(task) : undefined;
  const observed = session ? useWorkMonitorStore.getState().sessions[session] : undefined;
  const step = queueStep({
    root, items: items(), now, observed,
    permissionWaitMs: effectiveLimit("permissionWaitMinutes", root, task) * 60_000,
    adopted: !!current && adopted.has(runKey(rootId, current)),
  });
  switch (step.kind) {
    case "idle":
      // 기다릴 요청이 없어졌으면 사용량 대기도 푼다.
      if (root.queue.usageWait && !current) store.setQueue(rootId, withoutUsageWait(root.queue));
      return;
    case "wait": return;
    case "clear": store.setQueue(rootId, withoutCurrent(root.queue)); return;
    case "release":
      store.setQueue(rootId, withoutCurrent(root.queue));
      store.edit(step.taskId, { status: "todo" });
      return;
    case "fail":
      if (step.kill && current) await terminateAgentSession(current.agentId);
      if (current && !sameRun(rootId, current)) return;
      return fail(rootId, step.taskId, step.reason);
    case "judge": return judge(rootId, current!, !!step.ended);
    case "handoff": return handoff(rootId, current!);
    case "timeout": return timeout(rootId, current!);
    case "rerun": return rerun(rootId, current!);
    case "send":
      if ((cooling.get(rootId) ?? 0) > Date.now() || queueBlockedReason(root)) return;
      if (await usageHolds(rootId, step.taskId, now)) return;
      return send(rootId, step.taskId, false);
  }
}

/**
 * 앱을 다시 켜기 전에 보낸 요청. 끊기기 전에 보고를 남겼으면 그 보고로 판정하고, 없으면 한 번 다시 실행한다.
 * 다시 실행할 수 없는 동안(담당 퇴근·관찰 꺼짐 등)은 보고도 읽지 않고 기다린다.
 */
async function rerun(rootId: string, run: WorkQueueRun): Promise<void> {
  const root = find(rootId);
  if (!root || (cooling.get(rootId) ?? 0) > Date.now() || queueBlockedReason(root)) return;
  const report = await tauriApi.autoRunReport(run.taskId, run.startedAt).catch(() => null);
  const latest = find(rootId);
  if (!latest || !sameRun(rootId, run)) return;
  const parsed = parseQueueReport(report);
  if (parsed?.result === "done") return complete(rootId, run.taskId, report);
  if (parsed) return fail(rootId, run.taskId, "reported-failed", parsed.reason, report);
  if (await usageHolds(rootId, run.taskId, Date.now(), run)) return;
  return send(rootId, run.taskId, true);
}

async function send(rootId: string, taskId: string, rerun: boolean): Promise<void> {
  const store = useWorkItemStore.getState();
  const root = find(rootId)!;
  const task = find(taskId)!;
  const agentId = queueAgentOf(root)!;
  const before = root.queue!;
  const startedAt = Date.now();
  const mark = costMark(agentId, startedAt);
  const run: WorkQueueRun = { taskId, agentId, startedAt, sentAt: startedAt, costMark: { epoch: mark.epoch, cost: mark.cost, at: mark.at }, ...rerun ? { rerun: true } : {} };
  // 요청은 담당 없이 들어온다. 켤 때 정한 담당이 루트의 CLI 설정(없으면 그 캐릭터 평소 설정)으로 처리하고,
  // 저장소는 큐 루트의 것을 쓴다(`inheritedRepo`). 담당은 `startWork`가 시작할 때 기록한다.
  if (root.agent && !task.agent) store.edit(taskId, { agent: root.agent });
  store.setQueue(rootId, { ...withoutUsageWait(before), current: run });
  adopted.add(runKey(rootId, run));
  const sessions = find(taskId)?.sessionIds.length ?? 0;
  await startWork(taskId, { agentId, auto: true, overHumanInput: true, unattended: true, appendBody: queueWorkerContext(root, find(taskId)!) });
  const sent = find(taskId);
  if (sent && !sent.lastError && sent.sessionIds.length > sessions) return;
  if (!sameRun(rootId, run)) return;
  const error = sent?.lastError;
  if (!sent) { useWorkItemStore.getState().setQueue(rootId, withoutCurrent(find(rootId)!.queue!)); return; }
  // 곧 풀리는 막힘이면 보내기 전 상태로 되돌리고 잠시 뒤 다시 본다(재실행이면 다시 재실행한다).
  if (!error || RETRYABLE_SEND.has(error)) {
    adopted.delete(runKey(rootId, run));
    const latest = find(rootId)!.queue!;
    useWorkItemStore.getState().setQueue(rootId, before.current ? { ...latest, current: before.current } : withoutCurrent(latest));
    return coolDown(rootId);
  }
  return fail(rootId, taskId, "send-failed", error);
}

async function judge(rootId: string, run: WorkQueueRun, ended: boolean): Promise<void> {
  const report = await tauriApi.autoRunReport(run.taskId, run.startedAt).catch((error: unknown) => {
    console.warn("work-queue: report read failed", error);
    return null;
  });
  if (!sameRun(rootId, run)) return;
  const verdict = queueVerdict(report, run, ended);
  if (verdict.kind === "fail") return fail(rootId, run.taskId, verdict.reason, verdict.detail, verdict.report);
  if (verdict.kind === "done") return complete(rootId, run.taskId, report);
  return nudge(rootId, run);
}

/**
 * 완료: 작업자 보고를 완료 보고로 남기고(`queueDelivery.ts`가 의뢰한 쪽에 전한다) 요청을 완료로 둔다.
 * 완료한 요청은 큐에서 떨어져 나가 별도 완료 작업이 된다(`queueMembers`가 완료를 빼고, 완료 숨김을 풀면 보인다).
 */
function complete(rootId: string, taskId: string, report: string | null): void {
  const store = useWorkItemStore.getState();
  const root = find(rootId);
  const task = find(taskId);
  if (!root?.queue) return;
  recordQueueTaskUsage(root, task);
  store.setQueue(rootId, task ? withCompletion(root.queue, queueCompletion(task, Date.now(), report)) : withoutCurrent(root.queue));
  if (task) store.edit(taskId, { status: "done" });
}

/** 완료한 요청 하나의 작업자 비용과 소요 시간을 사용량 예측 표본으로 남긴다(판단자 없음). 재시작을 건넜으면 모른다. */
function recordQueueTaskUsage(root: WorkItem, task: WorkItem | undefined): void {
  const run = root.queue?.current;
  if (!run?.costMark || !task) return;
  const cost = costSinceMark(run.agentId, run.costMark);
  if (cost === null) return;
  const now = Date.now();
  recordTaskSample({ provider: queueWorker(root, task, useAppStore.getState().agents[run.agentId]), cost, judgeCost: 0, durationMs: now - run.costMark.at, at: now });
}

/** "보고를 남겨라" 후속 지시를 같은 세션에 한 번 넣는다. */
async function nudge(rootId: string, run: WorkQueueRun): Promise<void> {
  const task = find(run.taskId)!;
  const session = lastSession(task);
  if (!session) return fail(rootId, run.taskId, "no-report");
  let submittedAt: number;
  try {
    ({ submittedAt } = await tauriApi.sendWorkFollowUp({ agentId: run.agentId, sessionId: session, text: t("workpanels:queue.nudge", { id: task.id }) }));
  } catch (error) {
    const code = error instanceof Error ? error.message : String(error);
    if (!sameRun(rootId, run)) return;
    // 사람이 그 터미널에 쓰는 중이다. 잠시 뒤 같은 턴을 다시 판정한다.
    if (code === "work-send-human-input") return coolDown(rootId);
    return fail(rootId, run.taskId, "no-report", code);
  }
  if (!sameRun(rootId, run)) return;
  const store = useWorkItemStore.getState();
  store.setQueue(rootId, { ...find(rootId)!.queue!, current: { ...run, nudged: true, sentAt: submittedAt } });
  adopted.add(runKey(rootId, run));
  // 새 턴의 prompt 신호보다 먼저 다시 판정하지 않게 바로 진행 중으로 돌린다.
  if (find(run.taskId)?.status === "review") store.edit(run.taskId, { status: "in_progress" });
}

/**
 * 처리 시간 마감이 다가왔다. 일하는 중인 작업자 터미널에 인계 지시를 한 번 넣는다(턴 도중이면 CLI가 받아 둔다).
 * 사람이 그 터미널에 쓰는 중이면 잠시 뒤 다시 넣고, 그 밖의 이유로 못 넣으면 다시 넣지 않는다(마감은 그대로 지킨다).
 */
async function handoff(rootId: string, run: WorkQueueRun): Promise<void> {
  const root = find(rootId)!;
  const task = find(run.taskId)!;
  const times = queueRunTimes(root.queue?.timeLimit, run.startedAt)!;
  const session = lastSession(task);
  let sent: { submittedAt: number } | undefined;
  if (session) {
    const text = t("workpanels:queue.handoff", {
      id: task.id, minutes: root.queue!.timeLimit!.minutes, left: Math.max(1, Math.round((times.deadline - Date.now()) / 60_000)),
      deadline: new Date(times.deadline).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    });
    try {
      sent = await tauriApi.sendWorkFollowUp({ agentId: run.agentId, sessionId: session, text });
    } catch (error) {
      const code = error instanceof Error ? error.message : String(error);
      if (code === "work-send-human-input" || code === "work-send-busy") { if (sameRun(rootId, run)) coolDown(rootId); return; }
      console.warn("work-queue: handoff not sent", code);
    }
  }
  if (!sameRun(rootId, run)) return;
  const at = sent?.submittedAt ?? Date.now();
  useWorkItemStore.getState().setQueue(rootId, { ...find(rootId)!.queue!, current: { ...run, handoffAt: at, ...sent ? { sentAt: at } : {} } });
  adopted.add(runKey(rootId, run));
}

/**
 * 처리 시간 마감이 지났다. 세션을 끊고, 그때까지 남긴 보고가 done이면 완료, 아니면 `time-limit` 실패로 처리한다
 * (인계 지시에 따라 남긴 보고가 있으면 실패 보고에 실어 의뢰한 쪽이 `--retry-of`로 이어 가게 한다).
 */
async function timeout(rootId: string, run: WorkQueueRun): Promise<void> {
  await terminateAgentSession(run.agentId);
  if (!sameRun(rootId, run)) return;
  const report = await tauriApi.autoRunReport(run.taskId, run.startedAt).catch(() => null);
  if (!sameRun(rootId, run)) return;
  const parsed = parseQueueReport(report);
  if (parsed?.result === "done") return complete(rootId, run.taskId, report);
  return fail(rootId, run.taskId, "time-limit", parsed?.reason, report);
}

/**
 * 요청을 실패로 처리하고 다음으로 간다. 요청은 검토 대기로 남아 큐에 보이되 다시 집지 않는다
 * (의뢰한 쪽이 고쳐 `--retry-of`로 다시 넣는다). 실패 보고를 루트에 남기고 알린다.
 */
function fail(rootId: string, taskId: string, reason: WorkQueueFailReason, detail?: string, report?: string | null): void {
  const store = useWorkItemStore.getState();
  const root = find(rootId);
  const task = find(taskId);
  if (!root?.queue) return;
  if (!task) { store.setQueue(rootId, withoutCurrent(root.queue)); return; }
  const failure = queueFailure(task, reason, Date.now(), detail, report);
  store.setQueue(rootId, withFailure(root.queue, failure));
  if (task.status !== "done" && task.status !== "review") store.edit(taskId, { status: "review" });
  const event: QueueFailureEvent = { rootId, ...failure };
  for (const listener of listeners) {
    try { listener(event); } catch (error) { console.warn("work-queue: failure listener failed", error); }
  }
}

/** 업무·모니터·캐릭터 변화마다, 그리고 주기마다 큐를 깨운다. 할 일이 없으면 바로 끝난다. */
export function installQueueRunner(): () => void {
  const wake = () => { for (const item of items()) if (item.queue?.enabled || item.queue?.current) kick(item.id); };
  const offItems = useWorkItemStore.subscribe((state, previous) => { if (state.items !== previous.items || state.loaded !== previous.loaded) wake(); });
  const offMonitor = useWorkMonitorStore.subscribe(wake);
  const offApp = useAppStore.subscribe((state, previous) => {
    if (state.agents !== previous.agents || state.appSettings !== previous.appSettings || state.usage !== previous.usage) wake();
  });
  const offSend = useWorkSendStore.subscribe((state, previous) => { if (state.busy !== previous.busy) wake(); });
  const timer = setInterval(wake, CHECK_MS);
  wake();
  return () => { offItems(); offMonitor(); offApp(); offSend(); clearInterval(timer); };
}

/** 테스트용: 이 앱 실행이 보낸 기록을 지운다(앱을 다시 켠 것과 같다). */
export function forgetQueueRunsForTest(): void { adopted.clear(); cooling.clear(); usageTried = false; }

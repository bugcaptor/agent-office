import type { InboxEntry, InboxQueueTimeLimit, InboxRejection, InboxWarning, WorkRepo } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useWorkItemStore, type InboxRequest } from "./workItemStore";
import { parseScheduleSpec } from "./workSchedule";
import type { QueueTimeLimitPatch } from "./workQueue";
import { receiveDiscussionInbox, receiveRoleInbox } from "../discussion/discussionInbox";
import { resolvePlanMarkdown } from "./planMarkdown";

/**
 * 수신함 `repo:` 값을 업무 저장소로. 체크아웃 참조와 기존 key 형식을 둘 다 읽는다.
 */
export function inboxRepo(raw: string | undefined): WorkRepo | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const checkout = /^checkout:([\w-]+):(.+)$/u.exec(value);
  if (checkout) return { repoId: checkout[1], key: checkout[2] };
  return value.toLowerCase() === "none" ? { none: true } : { key: value };
}

/** 예전 `assignee:` 키는 받지 않는다(담당은 시작할 때 정한다). 값이 있으면 경고를 남긴다. */
function assigneeWarning(fileName: string, taskId: string, raw: string | undefined): InboxWarning | undefined {
  return raw?.trim() ? { fileName, taskId, code: "assignee-ignored", detail: raw.trim() } : undefined;
}

const DROPPED_CODE = { self: "self-prerequisite", unknown: "unknown-prerequisite", cycle: "cyclic-prerequisite" } as const;

/** `office-task`가 정해 출력한 id를 그대로 쓴다. 그래야 `--after`로 이을 수 있다. */
export function inboxItemId(entry: Pick<InboxEntry, "id" | "key">): string { return entry.id ?? `inbox-${entry.key}`; }

/** 수신함 변경 요청 파일을 저장소 요청으로. 담당(`assignee`)은 바꾸지 않는다(경고). */
function toRequest(entry: InboxEntry): InboxRequest {
  if (entry.done?.length) return { kind: "done", ids: entry.done };
  if (entry.delete?.length) return { kind: "delete", ids: entry.delete };
  const edit = entry.edit!;
  return { kind: "edit", id: edit.id, patch: {
    title: edit.title, body: edit.body, status: edit.status, ...edit.repo !== undefined ? { repo: inboxRepo(edit.repo) } : {},
    dependsOn: edit.after, addDependsOn: edit.addAfter, removeDependsOn: edit.removeAfter, plan: edit.plan,
    maxFollowUps: edit.maxFollowUps, permissionWaitMinutes: edit.permissionWaitMinutes,
    scheduleRule: edit.schedule === undefined ? undefined : parseScheduleSpec(edit.schedule) ?? (edit.schedule.trim() === "none" ? null : undefined),
  }, ...edit.queueRoot !== undefined || edit.queueOff || edit.queueUsageGuard !== undefined || edit.queueUsageLimits || edit.queueTimeLimit
    ? { queue: { root: edit.queueRoot, off: edit.queueOff || undefined, usageGuard: edit.queueUsageGuard, usageLimits: edit.queueUsageLimits, timeLimit: timeLimitPatch(edit.queueTimeLimit) } } : {} };
}

/** 수신함 처리 시간 제한을 `withTimeLimit` 패치로(`minutes: 0`은 없앰). */
function timeLimitPatch(limit: InboxQueueTimeLimit | undefined): QueueTimeLimitPatch | undefined {
  if (!limit) return undefined;
  return { ...limit.minutes !== undefined ? { minutes: limit.minutes === 0 ? null : limit.minutes } : {}, ...limit.handoffMinutes !== undefined ? { handoffMinutes: limit.handoffMinutes } : {} };
}

let timer: ReturnType<typeof setInterval> | undefined;
let inFlight: Promise<void> | undefined;
let generation = 0;
export function hasPendingWorkInbox(): boolean { return timer !== undefined || inFlight !== undefined; }
async function receive(epoch: number): Promise<void> {
  // 에이전트가 만든 역할 변경과 토의(준비 상태)도 같은 주기에 받는다. 업무 저장소 상태와 무관하다.
  // 역할을 먼저 받아 같은 주기에 만든 역할을 쓰는 토의가 이름을 보이게 한다.
  await receiveRoleInbox();
  await receiveDiscussionInbox();
  if (epoch !== generation || !timer) return;
  if (!useWorkItemStore.getState().loaded || useWorkItemStore.getState().error === "load") return;
  try {
    // office-task 수신함뿐 아니라 에이전트가 직접 고친 업무 스냅샷도 반영한다.
    if (!await useWorkItemStore.getState().refresh() || epoch !== generation || !timer) return;
    const entries = await tauriApi.scanWorkInbox();
    // 패널을 끄거나 종료한 뒤 도착한 scan 응답은 그대로 수신함에 둔다.
    if (epoch !== generation || !timer) return;
    // 지난 저장 실패가 남아 있으면 먼저 재시도해 오류를 풀고 같은 주기에 가져온다.
    if (useWorkItemStore.getState().error === "save") await useWorkItemStore.getState().flush();
    // 완료·삭제·수정 요청은 같은 주기의 추가를 먼저 반영한 뒤 파일 이름(시각) 순으로 적용해
    // 방금 남긴 업무도 대상으로 삼을 수 있다.
    const isRequest = (entry: InboxEntry) => !!(entry.done?.length || entry.delete?.length || entry.edit);
    const plans = entries.filter((entry) => entry.planImport);
    // 재시도 한도로 CLI가 받지 않은 작업 큐 요청. 업무를 만들지 않고 큐 루트에 기록해 사람에게 알린다.
    const queueRejects = entries.filter((entry) => !entry.planImport && entry.queue?.rejected);
    const requests = entries.filter((entry) => !entry.planImport && !entry.queue?.rejected && isRequest(entry));
    const additions = entries.filter((entry) => !entry.planImport && !entry.queue?.rejected && !isRequest(entry));
    const imported = useWorkItemStore.getState().importInbox(additions.map((entry) => ({
      id: inboxItemId(entry), title: entry.title, body: entry.body,
      ...entry.queue ? {} : { repo: inboxRepo(entry.repo) }, dependsOn: entry.after, plan: entry.plan || undefined,
      maxFollowUps: entry.maxFollowUps ?? undefined, permissionWaitMinutes: entry.permissionWaitMinutes ?? undefined,
      scheduleRule: entry.schedule ? parseScheduleSpec(entry.schedule) ?? undefined : undefined,
      queue: entry.queue,
      ...entry.makeQueue ? { makeQueue: { usageGuard: entry.queueUsageGuard, usageLimits: entry.queueUsageLimits, timeLimit: timeLimitPatch(entry.queueTimeLimit) } } : {},
    })));
    const noted = queueRejects.length
      ? useWorkItemStore.getState().noteQueueRejections(queueRejects.map((entry) => ({ root: entry.queue!.root, title: entry.title, queue: entry.queue! })))
      : [];
    const applied = requests.length ? useWorkItemStore.getState().applyInbox(requests.map((entry) => toRequest(entry))) : [];
    // 플랜 가져오기는 지금 보드와 다시 맞춰 한 번에 적용한다. CLI가 검사한 뒤 보드가 바뀌어 맞지 않으면 거부한다.
    const planResults: (string | null)[] = [];
    for (const entry of plans) {
      const plan = entry.planImport!;
      const result = await resolvePlanMarkdown(plan.markdown, { force: plan.force, newIds: plan.newIds });
      if (epoch !== generation || !timer) return;
      if (!result.ok) { planResults.push(result.issues.map((i) => (i.line ? `line ${i.line}: ` : "") + i.message).join("; ")); continue; }
      planResults.push(useWorkItemStore.getState().applyPlanChange(result.change) ? null : "the board is not loaded");
    }
    await useWorkItemStore.getState().flush();
    const state = useWorkItemStore.getState();
    if (!state.loaded || state.dirty || state.error) return;
    // 의미 오류는 버리지 않는다: 반영할 수 없는 파일은 rejected/로, 고쳐 받은 업무는 경고 기록으로.
    const ack: string[] = [];
    const rejections: InboxRejection[] = [];
    const warnings: InboxWarning[] = [];
    additions.forEach((entry, n) => {
      const result = imported[n];
      const taskId = inboxItemId(entry);
      if (!result || result.kind === "skipped") return;
      if (result.kind === "duplicate") { rejections.push({ fileName: entry.fileName, reason: "duplicate-id", detail: taskId }); return; }
      if (result.kind === "rejected") { rejections.push({ fileName: entry.fileName, reason: result.reason, detail: entry.queue?.root }); return; }
      ack.push(entry.fileName);
      if (result.kind !== "added") return;
      const ignored = assigneeWarning(entry.fileName, taskId, entry.assignee);
      if (ignored) warnings.push(ignored);
      for (const dropped of result.dropped) warnings.push({ fileName: entry.fileName, taskId, code: DROPPED_CODE[dropped.reason], detail: dropped.id });
    });
    requests.forEach((entry, n) => {
      const result = applied[n];
      if (!result) return;
      if (result.unknown.length) { rejections.push({ fileName: entry.fileName, reason: "unknown-task", detail: result.unknown.join(", ") }); return; }
      if (result.empty) { rejections.push({ fileName: entry.fileName, reason: "empty-task", detail: entry.edit!.id }); return; }
      if (result.queueBlocked) { rejections.push({ fileName: entry.fileName, reason: "queue-blocked", detail: `${entry.edit!.id}: ${result.queueBlocked}` }); return; }
      ack.push(entry.fileName);
      const edit = entry.edit;
      if (!edit) return;
      const ignored = assigneeWarning(entry.fileName, edit.id, edit.assignee);
      if (ignored) warnings.push(ignored);
      for (const dropped of result.dropped) warnings.push({ fileName: entry.fileName, taskId: edit.id, code: DROPPED_CODE[dropped.reason], detail: dropped.id });
    });
    queueRejects.forEach((entry, n) => {
      if (noted[n] === undefined) return;
      if (noted[n]) ack.push(entry.fileName);
      else rejections.push({ fileName: entry.fileName, reason: "not-queue-root", detail: entry.queue!.root });
    });
    plans.forEach((entry, n) => {
      const problem = planResults[n];
      if (problem === undefined) return;
      if (problem) rejections.push({ fileName: entry.fileName, reason: "plan-invalid", detail: problem });
      else ack.push(entry.fileName);
    });
    // 경고 기록 실패로 업무를 다시 받지는 않는다(다시 받으면 replayed라 경고도 사라진다).
    if (warnings.length) await tauriApi.warnWorkInbox(warnings).catch((error) => console.warn("work-inbox: warning log failed", error));
    if (ack.length) await tauriApi.ackWorkInbox(ack);
    if (rejections.length) await tauriApi.rejectWorkInbox(rejections);
  } catch (error) { console.warn("work-inbox: receive failed", error); }
}
export function startWorkInbox(): void {
  if (timer) return;
  const epoch = ++generation;
  timer = setInterval(() => {
    if (inFlight) return;
    inFlight = receive(epoch).finally(() => { inFlight = undefined; });
  }, 3000);
}
/** 이미 import한 주기는 flush/ack까지 마친 뒤 반환한다. */
export async function stopWorkInbox(): Promise<void> {
  clearInterval(timer); timer = undefined; generation++;
  await inFlight;
}

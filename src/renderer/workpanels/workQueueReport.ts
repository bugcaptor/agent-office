// 작업 큐 실패·완료 보고와 거절 알림의 순수 계산: 보낼 글 만들기, 아직 보내지 않은 것 고르기, 보냄 표시.
// 전달(세션에 넣기·앱 알림)은 queueDelivery.ts가 한다. 스토어를 import하지 않는다.
// 의뢰한 캐릭터에게 가는 글도 화면 문구처럼 i18n 카탈로그(`workpanels:queue.report.*`)에서 만든다.
import type { WorkItem, WorkQueue, WorkQueueCompletion, WorkQueueFailure, WorkQueueRejection, WorkRequester } from "@shared/types";
import { t } from "../i18n";
import { MAX_QUEUE_ATTEMPTS } from "./workQueue";
import { workItemTitle } from "./workItemDraft";

const MAX_TITLE_CHARS = 200;
/** 앱 알림 본문에 싣는 이유 길이. 전문은 `office-task show`·업무 패널에 있다. */
const MAX_NOTICE_DETAIL_CHARS = 300;

/** 세션 입력이 거절하는 제어 문자(줄바꿈·탭 말고)를 공백으로. */
function clean(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, " ");
}
function clip(text: string, chars: number): string { return text.length > chars ? `${text.slice(0, chars)}…` : text; }
const wt = (key: string, options?: Record<string, unknown>) => t(`workpanels:queue.${key}`, options);

/** 실패 보고 하나의 키(같은 요청이 여러 번 실패해도 시각으로 가른다). */
export function failureKey(rootId: string, failure: Pick<WorkQueueFailure, "taskId" | "at">): string {
  return `${rootId}\n${failure.taskId}\n${failure.at}`;
}
/** 완료 보고 하나의 키. 실패 보고 키와 겹치지 않게 앞에 표시를 붙인다. */
export function completionKey(rootId: string, completion: Pick<WorkQueueCompletion, "taskId" | "at">): string {
  return `done\n${rootId}\n${completion.taskId}\n${completion.at}`;
}
export function rejectionKey(rootId: string, rejection: Pick<WorkQueueRejection, "at" | "title" | "attempt" | "retryOf">): string {
  return `${rootId}\n${rejection.at}\n${rejection.attempt}\n${rejection.retryOf ?? ""}\n${rejection.title}`;
}

/** 의뢰한 쪽 표시: 캐릭터면 `캐릭터@머신`(없으면 보드 id), 사람이면 "사람". */
export function requesterName(requester: WorkRequester | undefined): string {
  if (requester?.kind === "agent") return requester.label ?? requester.agentId;
  if (requester?.kind === "trigger") return wt("requesterTrigger", { name: requester.label });
  return wt("requesterHuman");
}

/** 실패 이유 한 줄(판정 이유). */
export function failReasonText(failure: Pick<WorkQueueFailure, "reason">): string {
  return wt(`failReason.${failure.reason}`);
}

/**
 * 의뢰한 캐릭터 세션에 넣을 실패 보고: 이유, 작업자 보고 전문(있으면), `office-task show <id>`, 다시 넣는 법(`--queue`·`--retry-of`).
 * 시도를 다 썼으면 다시 넣지 말라고 한다(넣으면 큐가 받지 않고 사람에게 알린다).
 */
export function queueFailureReport(root: Pick<WorkItem, "id" | "title" | "body">, failure: WorkQueueFailure): string {
  const id = failure.taskId;
  const lines = [
    wt("report.header", {
      queue: clip(workItemTitle(root), MAX_TITLE_CHARS), id, title: clip(failure.title, MAX_TITLE_CHARS),
      attempt: failure.attempt, max: MAX_QUEUE_ATTEMPTS,
    }),
    wt("report.reason", { reason: failReasonText(failure) }),
  ];
  const detail = failure.detail?.trim();
  const report = failure.report?.trim();
  // 작업자가 실패로 보고했으면 보고 전문(이유·바꾼 것·notes)을 싣는다. 아니면 작업자가 쓴 이유와 보내기·후속 지시 오류 코드를 구분해 보인다.
  if (report) lines.push(wt("report.workerReport", { report }));
  else if (detail) lines.push(wt(failure.reason === "reported-failed" ? "report.detail" : "report.error", { detail }));
  lines.push(wt("report.show", { id }));
  const left = MAX_QUEUE_ATTEMPTS - failure.attempt;
  lines.push(left > 0 ? wt("report.retry", { root: root.id, id, left }) : wt("report.lastTry", { max: MAX_QUEUE_ATTEMPTS }));
  return clean(lines.join("\n"));
}

/** 의뢰한 캐릭터 세션에 넣을 완료 보고: 작업자 보고 전문과 `office-task show <id>`. */
export function queueCompletionReport(root: Pick<WorkItem, "id" | "title" | "body">, completion: WorkQueueCompletion): string {
  const id = completion.taskId;
  const report = completion.report.trim();
  const lines = [
    wt("report.doneHeader", {
      queue: clip(workItemTitle(root), MAX_TITLE_CHARS), id, title: clip(completion.title, MAX_TITLE_CHARS),
      attempt: completion.attempt, max: MAX_QUEUE_ATTEMPTS,
    }),
    ...report ? [wt("report.workerReport", { report })] : [],
    wt("report.show", { id }),
    wt("report.doneNext"),
  ];
  return clean(lines.join("\n"));
}

/**
 * 사람에게 보내는 완료 알림. 사람이 넣은 요청이거나, `note`의 까닭으로 의뢰한 캐릭터에게 전하지 않았을 때.
 */
export function queueCompletionNotice(root: Pick<WorkItem, "title" | "body">, completion: WorkQueueCompletion, note?: "undelivered" | "self"): { title: string; body: string } {
  const report = completion.report.trim();
  const body = [
    wt("notify.doneBody", { title: clip(completion.title, MAX_TITLE_CHARS), id: completion.taskId }),
    ...report ? [clip(report, MAX_NOTICE_DETAIL_CHARS)] : [],
    ...note ? [wt(note === "self" ? "notify.selfRequest" : "notify.doneUndelivered", { requester: requesterName(completion.requester) })] : [],
  ];
  return { title: wt("notify.doneTitle", { queue: clip(workItemTitle(root), MAX_TITLE_CHARS) }), body: clean(body.join("\n")) };
}

/**
 * 사람에게 보내는 실패 알림. `note`는 캐릭터에게 전하지 않고 사람에게 돌린 까닭이다
 * (`undelivered`: 넣지 못함, `self`: 의뢰한 쪽이 이 큐의 담당이라 다음 요청 세션에 끼어들지 않게 함).
 */
export function queueFailureNotice(root: Pick<WorkItem, "title" | "body">, failure: WorkQueueFailure, note?: "undelivered" | "self"): { title: string; body: string } {
  const detail = failure.detail?.trim();
  const body = [
    wt("notify.failedBody", { title: clip(failure.title, MAX_TITLE_CHARS), id: failure.taskId, reason: failReasonText(failure), attempt: failure.attempt, max: MAX_QUEUE_ATTEMPTS }),
    ...detail ? [clip(detail, MAX_NOTICE_DETAIL_CHARS)] : [],
    ...note ? [wt(note === "self" ? "notify.selfRequest" : "notify.undelivered", { requester: requesterName(failure.requester) })] : [],
  ];
  return { title: wt("notify.failedTitle", { queue: clip(workItemTitle(root), MAX_TITLE_CHARS) }), body: clean(body.join("\n")) };
}

/** 재시도 한도를 넘겨 받지 않은 요청의 앱 알림. 큐는 계속 돈다. */
export function queueRejectionNotice(root: Pick<WorkItem, "title" | "body">, rejection: WorkQueueRejection): { title: string; body: string } {
  return {
    title: wt("notify.rejectedTitle", { queue: clip(workItemTitle(root), MAX_TITLE_CHARS) }),
    body: clean(wt("notify.rejectedBody", {
      title: clip(rejection.title, MAX_TITLE_CHARS), requester: requesterName(rejection.requester),
      attempt: rejection.attempt, max: MAX_QUEUE_ATTEMPTS, retryOf: rejection.retryOf ?? "-",
    })),
  };
}

/** 아직 의뢰한 쪽에 전하지 않은 실패 보고(오래된 것부터). */
export function undeliveredFailures(items: readonly WorkItem[]): { root: WorkItem; failure: WorkQueueFailure }[] {
  return items.flatMap((root) => (root.queue?.failures ?? []).filter((failure) => !failure.delivered).map((failure) => ({ root, failure })))
    .sort((a, b) => a.failure.at - b.failure.at);
}
/** 아직 의뢰한 쪽에 전하지 않은 완료 보고(오래된 것부터). */
export function undeliveredCompletions(items: readonly WorkItem[]): { root: WorkItem; completion: WorkQueueCompletion }[] {
  return items.flatMap((root) => (root.queue?.completions ?? []).filter((completion) => !completion.delivered).map((completion) => ({ root, completion })))
    .sort((a, b) => a.completion.at - b.completion.at);
}
/** 아직 사람에게 알리지 않은 거절. */
export function unnotifiedRejections(items: readonly WorkItem[]): { root: WorkItem; rejection: WorkQueueRejection }[] {
  return items.flatMap((root) => (root.queue?.rejections ?? []).filter((rejection) => !rejection.notified).map((rejection) => ({ root, rejection })));
}

/** 그 실패 보고에 전했다고 표시한 큐. 없으면(밀려났으면) 그대로. */
export function withDelivered(queue: WorkQueue, rootId: string, key: string): WorkQueue {
  if (!queue.failures?.some((failure) => !failure.delivered && failureKey(rootId, failure) === key)) return queue;
  return { ...queue, failures: queue.failures.map((failure) => failureKey(rootId, failure) === key ? { ...failure, delivered: true } : failure) };
}
/** 그 완료 보고에 전했다고 표시한 큐. 없으면(밀려났으면) 그대로. */
export function withCompletionDelivered(queue: WorkQueue, rootId: string, key: string): WorkQueue {
  if (!queue.completions?.some((completion) => !completion.delivered && completionKey(rootId, completion) === key)) return queue;
  return { ...queue, completions: queue.completions.map((completion) => completionKey(rootId, completion) === key ? { ...completion, delivered: true } : completion) };
}
/** 그 거절들을 알렸다고 표시한 큐. */
export function withNotified(queue: WorkQueue, rootId: string, keys: ReadonlySet<string>): WorkQueue {
  if (!queue.rejections?.some((rejection) => !rejection.notified && keys.has(rejectionKey(rootId, rejection)))) return queue;
  return { ...queue, rejections: queue.rejections.map((rejection) => keys.has(rejectionKey(rootId, rejection)) ? { ...rejection, notified: true } : rejection) };
}

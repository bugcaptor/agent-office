// 작업 큐 보고 전달과 재시도 한도 거절 알림. 메인 창에서만 돈다(bootstrap).
// - 실패 보고(루트 `queue.failures`)와 완료 보고(루트 `queue.completions`, 둘 다 `queueRunner.ts`가 남긴다)는 의뢰한
//   캐릭터 세션에 넣는다. 성공이든 실패든 의뢰한 쪽은 항상 답을 받는다. 늦은 peer 답과 같은 대기열로 넣고, 세션이 꺼져
//   있으면 열어서 넣는다(Rust `peer::deliver_queue_report`). 다른 머신 캐릭터는 연동으로 그 머신에 넘긴다. 사람이 넣은
//   요청이거나 큐 담당이 자기 큐에 넣은 요청이면 앱 알림을 보낸다. 보냈으면 `delivered`로 표시해 다시 켜도 또 보내지 않는다.
// - 넣지 못하면 잠시 뒤 다시 넣고, 받을 캐릭터가 없거나 여러 번 실패하면 사람에게 앱 알림으로 돌린다.
// - 재시도 한도를 넘겨 받지 않은 요청(루트 `queue.rejections`)은 사람에게 앱 알림을 보내고 `notified`로 표시한다.
// 큐는 이 전달을 기다리지 않는다(실패해도 바로 다음 요청으로 간다).
import type { WorkItem, WorkRequester } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { maybeSendOsNotification } from "../ipc/osNotify";
import { useWorkItemStore } from "./workItemStore";
import { queueAgentOf } from "./workQueue";
import {
  completionKey, failureKey, queueCompletionNotice, queueCompletionReport, queueFailureNotice, queueFailureReport,
  queueRejectionNotice, rejectionKey, undeliveredCompletions, undeliveredFailures, unnotifiedRejections,
  withCompletionDelivered, withDelivered, withNotified,
} from "./workQueueReport";

/** 넣지 못한 보고를 다시 넣는 간격과 횟수. 다 쓰면 사람에게 알린다. */
export const QUEUE_REPORT_RETRY_MS = 60_000;
export const QUEUE_REPORT_MAX_TRIES = 5;
/** 다시 넣어도 소용없는 오류: 캐릭터가 없거나 퇴근했거나, 그 머신이 이 일을 모르거나, 글이 거절됐다. */
const PERMANENT = new Set(["unknown-agent", "clocked-out", "peer-unknown-op", "bad-request", "empty", "too-large", "control-char"]);

/** 보고마다 넣기를 시도한 횟수와 다음에 시도할 시각(이 앱 실행 동안만). */
const tries = new Map<string, { count: number; nextAt: number }>();
const inFlight = new Set<string>();

const find = (id: string): WorkItem | undefined => useWorkItemStore.getState().items.find((item) => item.id === id);
const codeOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** 전할 보고 하나(실패든 완료든): 받을 쪽, 넣을 글, 사람에게 돌릴 알림, 전했다는 표시. */
interface Outgoing {
  root: WorkItem;
  key: string;
  at: number;
  requester: WorkRequester;
  label: string;
  text(): string;
  notice(note?: "undelivered" | "self"): { title: string; body: string };
  mark(): void;
}

function outgoing(items: readonly WorkItem[]): Outgoing[] {
  const store = () => useWorkItemStore.getState();
  const failures = undeliveredFailures(items).map(({ root, failure }): Outgoing => {
    const key = failureKey(root.id, failure);
    return {
      root, key, at: failure.at, requester: failure.requester, label: "failure",
      text: () => queueFailureReport(root, failure),
      notice: (note) => queueFailureNotice(find(root.id) ?? root, failure, note),
      mark: () => { const queue = find(root.id)?.queue; if (queue) { const next = withDelivered(queue, root.id, key); if (next !== queue) store().setQueue(root.id, next); } },
    };
  });
  const completions = undeliveredCompletions(items).map(({ root, completion }): Outgoing => {
    const key = completionKey(root.id, completion);
    return {
      root, key, at: completion.at, requester: completion.requester, label: "completion",
      text: () => queueCompletionReport(root, completion),
      notice: (note) => queueCompletionNotice(find(root.id) ?? root, completion, note),
      mark: () => { const queue = find(root.id)?.queue; if (queue) { const next = withCompletionDelivered(queue, root.id, key); if (next !== queue) store().setQueue(root.id, next); } },
    };
  });
  return [...failures, ...completions].sort((a, b) => a.at - b.at);
}

function notifyHuman(entry: Outgoing, note?: "undelivered" | "self"): void {
  const { title, body } = entry.notice(note);
  void maybeSendOsNotification(title, body);
}

/**
 * 보고 하나를 전한다. 끝냈으면(넣었거나 사람에게 돌렸으면) true, 넣지 못해 다음 시각을 정했거나
 * 아직 다시 넣을 때가 아니면 false다. false면 같은 캐릭터에게 갈 뒤 보고도 기다린다(순서를 지킨다).
 */
async function deliverOne(entry: Outgoing, now: number): Promise<boolean> {
  const { key, root, requester } = entry;
  const state = tries.get(key);
  if (inFlight.has(key) || (state && state.nextAt > now)) return false;
  if (requester.kind !== "agent") {
    notifyHuman(entry);
    entry.mark();
    return true;
  }
  // 큐 담당이 자기 큐에 넣은 요청: 그 캐릭터 세션은 다음 요청을 처리하는 중일 수 있어 보고가 끼어든다. 사람에게 알린다.
  if (requester.agentId === queueAgentOf(root)) {
    notifyHuman(entry, "self");
    entry.mark();
    return true;
  }
  inFlight.add(key);
  try {
    await tauriApi.deliverQueueReport(requester.agentId, entry.text());
    tries.delete(key);
    entry.mark();
    return true;
  } catch (error) {
    const code = codeOf(error);
    const count = (state?.count ?? 0) + 1;
    if (PERMANENT.has(code) || count >= QUEUE_REPORT_MAX_TRIES) {
      console.warn(`work-queue: ${entry.label} report not delivered`, requester.agentId, code);
      tries.delete(key);
      notifyHuman(entry, "undelivered");
      entry.mark();
      return true;
    }
    tries.set(key, { count, nextAt: Date.now() + QUEUE_REPORT_RETRY_MS });
    return false;
  } finally {
    inFlight.delete(key);
  }
}

/** 거절을 사람에게 알리고 표시한다. */
function notifyRejections(items: readonly WorkItem[]): void {
  const keys = new Map<string, Set<string>>();
  for (const { root, rejection } of unnotifiedRejections(items)) {
    const { title, body } = queueRejectionNotice(root, rejection);
    void maybeSendOsNotification(title, body);
    const set = keys.get(root.id) ?? new Set<string>();
    set.add(rejectionKey(root.id, rejection));
    keys.set(root.id, set);
  }
  for (const [rootId, set] of keys) {
    const queue = find(rootId)?.queue;
    if (queue) useWorkItemStore.getState().setQueue(rootId, withNotified(queue, rootId, set));
  }
}

/**
 * 아직 전하지 않은 실패·완료 보고와 거절을 모두 처리한다. 같은 캐릭터에게 가는 보고는 일어난 순서대로 하나씩(세션을 두 번
 * 열지 않게, 앞 보고가 다시 넣기를 기다리면 뒤 보고도 기다린다),
 * 다른 캐릭터끼리는 함께 넣는다. 테스트가 직접 부른다.
 */
export async function deliverQueueReports(now = Date.now()): Promise<void> {
  const store = useWorkItemStore.getState();
  if (!store.loaded || store.error) return;
  notifyRejections(store.items);
  const lanes = new Map<string, Outgoing[]>();
  for (const entry of outgoing(useWorkItemStore.getState().items)) {
    const lane = entry.requester.kind === "agent" ? entry.requester.agentId : "";
    lanes.set(lane, [...lanes.get(lane) ?? [], entry]);
  }
  await Promise.all([...lanes.values()].map(async (lane) => {
    // 앞 보고가 다시 넣기를 기다리면 뒤 보고도 기다린다. 사람 알림 줄("")은 순서가 상관없어 모두 처리한다.
    for (const entry of lane) {
      if (!await deliverOne(entry, now) && entry.requester.kind === "agent") break;
    }
  }));
}

let running: Promise<void> | undefined;
let again = false;
function kick(): void {
  if (running) { again = true; return; }
  running = (async () => {
    try {
      do { again = false; await deliverQueueReports(); } while (again);
    } catch (error) {
      console.warn("work-queue: report delivery failed", error);
    } finally { running = undefined; }
  })();
}

/** 업무가 바뀔 때마다(보고·거절이 쌓이면), 그리고 다시 넣을 때가 되면 전한다. 앱을 다시 켜면 못 전한 것부터 전한다. */
export function installQueueDelivery(): () => void {
  const off = useWorkItemStore.subscribe((state, previous) => { if (state.items !== previous.items || state.loaded !== previous.loaded) kick(); });
  const timer = setInterval(kick, QUEUE_REPORT_RETRY_MS);
  kick();
  return () => { off(); clearInterval(timer); };
}

/** 테스트용: 이 앱 실행의 시도 기록을 지운다. */
export async function resetQueueDeliveryForTest(): Promise<void> {
  await running;
  tries.clear(); inFlight.clear(); again = false;
}

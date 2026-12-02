// 작업 큐 실패 보고 전달과 재시도 한도 거절 알림. 메인 창에서만 돈다(bootstrap).
// - 실패 보고(루트 `queue.failures`, `queueRunner.ts`가 남긴다)는 의뢰한 캐릭터 세션에 넣는다. 늦은 peer 답과 같은
//   대기열로 넣고, 세션이 꺼져 있으면 열어서 넣는다(Rust `peer::deliver_queue_report`). 다른 머신 캐릭터는 연동으로
//   그 머신에 넘긴다. 사람이 넣은 요청이거나 큐 담당이 자기 큐에 넣은 요청이면 앱 알림을 보낸다. 보냈으면 `delivered`로 표시해 다시 켜도 또 보내지 않는다.
// - 넣지 못하면 잠시 뒤 다시 넣고, 받을 캐릭터가 없거나 여러 번 실패하면 사람에게 앱 알림으로 돌린다.
// - 재시도 한도를 넘겨 받지 않은 요청(루트 `queue.rejections`)은 사람에게 앱 알림을 보내고 `notified`로 표시한다.
// 큐는 이 전달을 기다리지 않는다(실패해도 바로 다음 요청으로 간다).
import type { WorkItem, WorkQueueFailure } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { maybeSendOsNotification } from "../ipc/osNotify";
import { useWorkItemStore } from "./workItemStore";
import {
  failureKey, queueFailureNotice, queueFailureReport, queueRejectionNotice, rejectionKey,
  undeliveredFailures, unnotifiedRejections, withDelivered, withNotified,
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

function markDelivered(rootId: string, key: string): void {
  const queue = find(rootId)?.queue;
  if (!queue) return;
  const next = withDelivered(queue, rootId, key);
  if (next !== queue) useWorkItemStore.getState().setQueue(rootId, next);
}

function notifyHuman(root: WorkItem, failure: WorkQueueFailure, note?: "undelivered" | "self"): void {
  const { title, body } = queueFailureNotice(root, failure, note);
  void maybeSendOsNotification(title, body);
}

/** 실패 보고 하나를 전한다. 넣지 못하면 다음 시각을 정하고 끝난다. */
async function deliverOne(root: WorkItem, failure: WorkQueueFailure, now: number): Promise<void> {
  const key = failureKey(root.id, failure);
  const state = tries.get(key);
  if (inFlight.has(key) || (state && state.nextAt > now)) return;
  const requester = failure.requester;
  if (requester.kind !== "agent") {
    notifyHuman(root, failure);
    markDelivered(root.id, key);
    return;
  }
  // 큐 담당이 자기 큐에 넣은 요청: 그 캐릭터 세션은 다음 요청을 처리하는 중일 수 있어 보고가 끼어든다. 사람에게 알린다.
  if (requester.agentId === root.assigneeAgentId) {
    notifyHuman(root, failure, "self");
    markDelivered(root.id, key);
    return;
  }
  inFlight.add(key);
  try {
    await tauriApi.deliverQueueReport(requester.agentId, queueFailureReport(root, failure));
    tries.delete(key);
    markDelivered(root.id, key);
  } catch (error) {
    const code = codeOf(error);
    const count = (state?.count ?? 0) + 1;
    if (PERMANENT.has(code) || count >= QUEUE_REPORT_MAX_TRIES) {
      console.warn("work-queue: failure report not delivered", requester.agentId, code);
      tries.delete(key);
      notifyHuman(find(root.id) ?? root, failure, "undelivered");
      markDelivered(root.id, key);
    } else {
      tries.set(key, { count, nextAt: Date.now() + QUEUE_REPORT_RETRY_MS });
    }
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
 * 아직 전하지 않은 실패 보고와 거절을 모두 처리한다. 같은 캐릭터에게 가는 보고는 차례로(세션을 두 번 열지 않게),
 * 다른 캐릭터끼리는 함께 넣는다. 테스트가 직접 부른다.
 */
export async function deliverQueueReports(now = Date.now()): Promise<void> {
  const store = useWorkItemStore.getState();
  if (!store.loaded || store.error) return;
  notifyRejections(store.items);
  const lanes = new Map<string, { root: WorkItem; failure: WorkQueueFailure }[]>();
  for (const entry of undeliveredFailures(useWorkItemStore.getState().items)) {
    const lane = entry.failure.requester.kind === "agent" ? entry.failure.requester.agentId : "";
    lanes.set(lane, [...lanes.get(lane) ?? [], entry]);
  }
  await Promise.all([...lanes.values()].map(async (lane) => {
    for (const { root, failure } of lane) await deliverOne(root, failure, now);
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

/** 업무가 바뀔 때마다(실패·거절이 쌓이면), 그리고 다시 넣을 때가 되면 전한다. 앱을 다시 켜면 못 전한 것부터 전한다. */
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

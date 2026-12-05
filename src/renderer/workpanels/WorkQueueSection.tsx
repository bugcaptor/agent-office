import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { WorkItem, WorkQueue, WorkQueueUsageWait } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { formatLocalMinute } from "../shared/localDateTime";
import { useWorkItemStore } from "./workItemStore";
import { useWorkSendStore } from "./workSendStore";
import { pickEnableAgent } from "./startActions";
import { workItemTitle } from "./workItemDraft";
import { codeText } from "./sendErrorText";
import { WorkCardMonitor } from "./WorkCardMonitor";
import { QueueTriggerSection } from "./QueueTriggerSection";
import { disabledQueue, enabledQueue, MAX_QUEUE_ATTEMPTS, withTimeLimit, withUsageGuard, withUsageLimits } from "./workQueue";
import { DEFAULT_HANDOFF_MINUTES, effectiveHandoffMinutes, QUEUE_TIME_LIMIT_MAX, QUEUE_TIME_LIMIT_MIN, queueRunTimes } from "./workQueueRun";
import { usageBlockText, useNow } from "./AutoRunUsage";
import { USAGE_LIMIT_MAX, USAGE_LIMIT_MIN, USAGE_LIMIT_PERCENT } from "../usage/usageForecast";
import { failReasonText, requesterName } from "./workQueueReport";
import { queueBlockedReason } from "./queueRunner";
import { canRemoveQueue, queueCreateBlocked, queueRequestResult, queueSummary, withRejectionsSeen } from "./workQueueView";

type TFn = (key: string, options?: Record<string, unknown>) => string;

/** 큐가 요청을 보내지 못하는 이유 문구. 큐 전용 코드는 `queue.blocked.*`, 나머지는 보내기·자동 진행 문구. */
export function queueBlockedText(t: TFn, code: string): string {
  return code.startsWith("queue-") ? t(`queue.blocked.${code}`) : codeText(t, code);
}

/** 사용량 대기 문장(자동 진행 대기와 같은 문장, 단계는 "다음 요청"). `t`는 workpanels, `tActivity`는 activity. */
export function queueUsageWaitText(t: TFn, tActivity: TFn, wait: WorkQueueUsageWait, now: number): string {
  return usageBlockText(t, tActivity, wait, t("queue.usage.stage"), now);
}

/** 큐의 사용량 대기가 끝나 이어 갈 시각(시:분). */
export function queueUsageUntil(wait: WorkQueueUsageWait): string {
  return new Date(wait.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/**
 * 숫자 칸 하나. 입력 중에는 저장하지 않고, 칸을 벗어나거나 Enter를 누르면 저장한다(범위 자르기는 `onCommit` 쪽이 한다).
 * 비우면 `null`(기본이나 없음)이다.
 */
function CommitNumberInput({ label, value, min, max, unit, placeholder, disabled, onCommit }: {
  label: string; value: number | undefined; min: number; max: number; unit: string; placeholder?: string; disabled: boolean; onCommit: (value: number | null) => void;
}) {
  const shown = value === undefined ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const commit = () => {
    const text = draft.trim();
    if (text === shown) return;
    onCommit(text === "" ? null : Number(text));
    setDraft(shown);
  };
  return <label>
    {label}
    <input type="number" min={min} max={max} step={1} value={draft} placeholder={placeholder} disabled={disabled} aria-label={label}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />{unit}
  </label>;
}

/** 루트 큐의 최신 값(입력 칸이 오래된 값을 덮지 않게). */
function latestQueue(rootId: string, fallback: WorkQueue): WorkQueue {
  return useWorkItemStore.getState().items.find((i) => i.id === rootId)?.queue ?? fallback;
}

/** 처리 시간 제한(분)과 인계 지시 시점(마감 몇 분 전), 처리 중인 요청의 마감·인계 지시 시각. */
function QueueTimeLimit({ root, queue }: { root: WorkItem; queue: WorkQueue }) {
  const { t } = useTranslation("workpanels");
  const limit = queue.timeLimit;
  const times = queue.current ? queueRunTimes(limit, queue.current.startedAt) : undefined;
  const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const set = (patch: { minutes?: number | null; handoffMinutes?: number | null }) => persist(root.id, withTimeLimit(latestQueue(root.id, queue), patch));
  return <div className="work-queue-time">
    <div className="work-queue-usage-limits work-queue-time-limit" title={t("queue.time.hint", { min: QUEUE_TIME_LIMIT_MIN, max: QUEUE_TIME_LIMIT_MAX, handoff: DEFAULT_HANDOFF_MINUTES })}>
      <CommitNumberInput label={t("queue.time.limit")} value={limit?.minutes} min={QUEUE_TIME_LIMIT_MIN} max={QUEUE_TIME_LIMIT_MAX} unit={t("queue.time.unit")}
        placeholder={t("queue.time.none")} disabled={false} onCommit={(minutes) => set({ minutes })} />
      <CommitNumberInput label={t("queue.time.handoff")} value={limit ? limit.handoffMinutes ?? DEFAULT_HANDOFF_MINUTES : undefined} min={1} max={limit ? limit.minutes - 1 : 1}
        unit={t("queue.time.handoffUnit")} disabled={!limit} onCommit={(handoffMinutes) => set({ handoffMinutes })} />
    </div>
    {limit && effectiveHandoffMinutes(limit) !== (limit.handoffMinutes ?? DEFAULT_HANDOFF_MINUTES) && <p className="work-muted">{t("queue.time.halfway", { minutes: effectiveHandoffMinutes(limit) })}</p>}
    {times && <p className="work-muted" role="status">{queue.current?.handoffAt !== undefined
      ? t("queue.time.handoffSent", { time: clock(queue.current.handoffAt), deadline: clock(times.deadline) })
      : t("queue.time.running", { handoff: clock(times.handoffAt), deadline: clock(times.deadline) })}</p>}
  </div>;
}

/** 사용량 대기 켜기·끄기, 5시간·주간 한계선과 걸려 있는 대기의 이유. 남은 시간이 흐르게 다시 그린다. */
function QueueUsage({ root, queue }: { root: WorkItem; queue: WorkQueue }) {
  const { t } = useTranslation("workpanels");
  const { t: tActivity } = useTranslation("activity");
  const now = useNow(30_000);
  const wait = queue.enabled && !queue.current ? queue.usageWait : undefined;
  const guard = queue.usageGuard !== false;
  const limits = queue.usageLimits;
  const setLimit = (key: "session" | "weekly") => (value: number | null) => persist(root.id, withUsageLimits(latestQueue(root.id, queue), { [key]: value }));
  return <div className="work-queue-usage">
    <label title={t("queue.usage.guardHint")}>
      <input type="checkbox" checked={guard} onChange={(e) => persist(root.id, withUsageGuard(queue, e.target.checked))} />
      {t("autoRun.usage.guard")}
    </label>
    <div className="work-queue-usage-limits" title={t("queue.usage.limitsHint", { min: USAGE_LIMIT_MIN, max: USAGE_LIMIT_MAX, base: USAGE_LIMIT_PERCENT })}>
      <span>{t("queue.usage.limits")}</span>
      <CommitNumberInput label={t("queue.usage.session")} value={limits?.session ?? USAGE_LIMIT_PERCENT} min={USAGE_LIMIT_MIN} max={USAGE_LIMIT_MAX} unit="%" disabled={!guard} onCommit={setLimit("session")} />
      <CommitNumberInput label={t("queue.usage.weekly")} value={limits?.weekly ?? USAGE_LIMIT_PERCENT} min={USAGE_LIMIT_MIN} max={USAGE_LIMIT_MAX} unit="%" disabled={!guard} onCommit={setLimit("weekly")} />
    </div>
    {wait && <p className="work-send-hint" role="status">{queueUsageWaitText(t, tActivity, wait, now)}</p>}
  </div>;
}

/**
 * 업무 상세 팝업의 작업 큐 영역.
 * - 큐 루트: 켜짐·대기·처리 중 상태, 보내지 못하는 이유, 사용량 대기(켜기·끄기와 이유), 대기 요청·최근 실패·재시도 한도 거절, 켜기·끄기·해제,
 *   트리거(`QueueTriggerSection`: 스크립트·주기·켜기·시험 실행·최근 실행).
 * - 큐 요청: 어느 큐·요청한 쪽·시도 횟수·결과(실패 이유, 작업자 보고).
 * - 그 밖: 큐로 만들 수 있는 업무면 만들기 단추.
 * 켜기·끄기는 바로 저장한다(편집기 초안과 따로). 켜기는 앱에서만 한다(CLI·수신함·웹 상태판은 못 켠다).
 */
export function WorkQueueSection({ item }: { item: WorkItem }) {
  if (item.queueRoot) return <QueueRequestInfo item={item} />;
  if (item.queue) return <QueueRootControls root={item} queue={item.queue} />;
  return <QueueCreate item={item} />;
}

function persist(id: string, queue: WorkQueue | undefined): void {
  useWorkItemStore.getState().setQueue(id, queue);
  void useWorkItemStore.getState().flush();
}

function QueueCreate({ item }: { item: WorkItem }) {
  const { t } = useTranslation("workpanels");
  const items = useWorkItemStore((s) => s.items);
  if (queueCreateBlocked(item, items)) return null;
  return <section className="work-queue" aria-labelledby={`queue-${item.id}`}>
    <h3 id={`queue-${item.id}`}>{t("queue.title")}</h3>
    <p className="work-muted">{t("queue.none")}</p>
    <div className="work-dialog-actions">
      <span className="work-dialog-spacer" />
      <button type="button" className="pixel-btn" onClick={() => persist(item.id, { enabled: false })}>{t("queue.make")}</button>
    </div>
  </section>;
}

function QueueRootControls({ root, queue }: { root: WorkItem; queue: WorkQueue }) {
  const { t } = useTranslation("workpanels");
  const items = useWorkItemStore((s) => s.items);
  const select = useWorkItemStore((s) => s.select);
  // 보내지 못하는 이유는 캐릭터·관찰 설정·보내기 상태에서 나온다. 바뀌면 다시 그린다.
  useAppStore((s) => s.agents);
  useAppStore((s) => s.appSettings.observerEnabled);
  useWorkSendStore((s) => s.busy);
  const summary = queueSummary(root, items);
  const blocked = summary.state === "waiting" || summary.state === "usage" || (queue.enabled && summary.state === "idle") ? queueBlockedReason(root) : undefined;
  // 보낼 요청이 있는데 막혔으면 "막힘"으로 보인다(이유는 아래 줄).
  const state = (summary.state === "waiting" || summary.state === "usage") && blocked ? "blocked" : summary.state;
  const session = summary.current?.sessionIds[summary.current.sessionIds.length - 1];
  const failures = [...queue.failures ?? []].reverse();
  const rejections = [...queue.rejections ?? []].reverse();
  const titleOf = (id: string) => { const found = items.find((i) => i.id === id); return found ? workItemTitle(found) : t("missingWork"); };
  const open = (id: string) => { if (items.some((i) => i.id === id)) select(id); };
  return <section className="work-queue" aria-labelledby={`queue-${root.id}`}>
    <h3 id={`queue-${root.id}`}>{t("queue.title")} <small className={`work-queue-chip ${state}`}>{t(`queue.state.${state}`)}</small></h3>
    <p role="status">{state === "running"
      ? t("queue.text.running", { title: summary.current ? workItemTitle(summary.current) : t("missingWork") })
      : t(`queue.text.${state}`)}
      {!queue.enabled && queue.current && <> {t("queue.text.offRunning")}</>}</p>
    {session && summary.current && <WorkCardMonitor sessionId={session} assignee={queue.current?.agentId} status={summary.current.status} />}
    {blocked && <p className="work-send-hint" role="alert">{t("queue.blockedBy", { reason: queueBlockedText(t, blocked) })}</p>}
    <QueueUsage root={root} queue={queue} />
    <QueueTimeLimit root={root} queue={queue} />
    <p className="work-muted">{t("queue.counts", { pending: summary.pending, failed: summary.failed, detached: summary.detached })}</p>
    {summary.detached > 0 && <p className="work-muted">{t("queue.detachedHint")}</p>}
    {summary.members.length > 0 && <details className="work-queue-list" open>
      <summary>{t("queue.membersTitle", { n: summary.members.length })}</summary>
      <ol>{summary.members.map((member) => <li key={member.id}>
        <button type="button" className="work-link" onClick={() => open(member.id)}>{workItemTitle(member)}</button>
        <small> · {requesterName(member.requester)} · {t("queue.attempt", { attempt: member.attempt ?? 1, max: MAX_QUEUE_ATTEMPTS })} · {requestResultText(t, member, items)}</small>
      </li>)}</ol>
    </details>}
    {failures.length > 0 && <details className="work-queue-list">
      <summary>{t("queue.failuresTitle", { n: failures.length })}</summary>
      <ol>{failures.map((failure) => <li key={`${failure.taskId}-${failure.at}`}>
        <time>{formatLocalMinute(failure.at)}</time>{" "}
        <button type="button" className="work-link" onClick={() => open(failure.taskId)}>{failure.title || titleOf(failure.taskId)}</button>
        <small> · {requesterName(failure.requester)} · {t("queue.attempt", { attempt: failure.attempt, max: MAX_QUEUE_ATTEMPTS })} · {failure.delivered ? t("queue.delivered") : t("queue.undelivered")}</small>
        <div className="work-auto-run-text">{failReasonText(failure)}{failure.detail ? ` — ${failure.detail}` : ""}</div>
      </li>)}</ol>
    </details>}
    {rejections.length > 0 && <details className="work-queue-list" open={summary.unseenRejections > 0}>
      <summary>{t("queue.rejectionsTitle", { n: rejections.length })}{summary.unseenRejections > 0 && <> <small className="work-blocked">{t("queue.unseen", { n: summary.unseenRejections })}</small></>}</summary>
      <p className="work-muted">{t("queue.rejectionsHint", { max: MAX_QUEUE_ATTEMPTS })}</p>
      <ol>{rejections.map((r) => <li key={`${r.at}-${r.attempt}-${r.title}`} className={r.seen ? undefined : "unseen"}>
        <time>{formatLocalMinute(r.at)}</time> <strong>{r.title}</strong>
        <small> · {requesterName(r.requester)} · {t("queue.attemptOver", { attempt: r.attempt, max: MAX_QUEUE_ATTEMPTS })}{r.retryOf ? <> · {t("queue.request.retryOf", { id: r.retryOf })}</> : null}</small>
      </li>)}</ol>
      {summary.unseenRejections > 0 && <div className="work-dialog-actions"><span className="work-dialog-spacer" />
        <button type="button" className="pixel-btn" onClick={() => persist(root.id, withRejectionsSeen(queue))}>{t("queue.markSeen")}</button></div>}
    </details>}
    <QueueTriggerSection root={root} />
    <p className="work-muted">{t("queue.howTo", { id: root.id })}</p>
    <p className="work-muted">{t(queue.enabled ? "queue.onHint" : "queue.offHint")}</p>
    <div className="work-dialog-actions">
      {canRemoveQueue(root, items) && <button type="button" className="pixel-btn" onClick={() => persist(root.id, undefined)}>{t("queue.remove")}</button>}
      <span className="work-dialog-spacer" />
      {queue.enabled && <button type="button" className="pixel-btn" onClick={() => persist(root.id, disabledQueue(queue))}>{t("queue.turnOff")}</button>}
      {!queue.enabled && root.status !== "done" && <button type="button" className="pixel-btn primary" onClick={() => void pickEnableAgent("queue", root.id).then((agentId) => { if (agentId) persist(root.id, enabledQueue(queue, agentId)); })}>{t("queue.turnOn")}</button>}
    </div>
    {!queue.enabled && !canRemoveQueue(root, items) && <p className="work-muted">{t("queue.removeHint")}</p>}
  </section>;
}

/** 요청 하나의 결과 한 줄. */
export function requestResultText(t: TFn, item: WorkItem, items: readonly WorkItem[]): string {
  const result = queueRequestResult(item, items);
  switch (result.kind) {
    case "queued": return t("queue.result.queued", { position: result.position });
    case "failed": return result.failure ? t("queue.result.failedWhy", { reason: failReasonText(result.failure) }) : t("queue.result.failed");
    default: return t(`queue.result.${result.kind}`);
  }
}

function QueueRequestInfo({ item }: { item: WorkItem }) {
  const { t } = useTranslation("workpanels");
  const items = useWorkItemStore((s) => s.items);
  const select = useWorkItemStore((s) => s.select);
  const root = items.find((i) => i.id === item.queueRoot);
  const result = queueRequestResult(item, items);
  const [report, setReport] = useState<string | null | undefined>(undefined);
  // 작업자가 남긴 보고(`office-task report`). 할 일로 기다리는 동안은 아직 없다.
  const reportKey = `${item.id}\n${item.status}\n${item.updatedAt}`;
  useEffect(() => {
    if (item.status === "todo") { setReport(undefined); return; }
    let live = true;
    tauriApi.autoRunReport(item.id, 0).then((text) => { if (live) setReport(text); }, () => { if (live) setReport(null); });
    return () => { live = false; };
  }, [reportKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const failure = result.kind === "failed" ? result.failure : undefined;
  return <section className="work-queue" aria-labelledby={`queue-${item.id}`}>
    <h3 id={`queue-${item.id}`}>{t("queue.request.title")} <small className={`work-queue-chip ${result.kind}`}>{requestResultText(t, item, items)}</small></h3>
    <p>{t("queue.request.queue")}{" "}
      {root ? <button type="button" className="work-link" onClick={() => select(root.id)}>{workItemTitle(root)}</button> : <span className="work-blocked">{t("missingWork")}</span>}
      {root?.queue && !root.queue.enabled && <small className="work-blocked"> · {t("queue.state.off")}</small>}</p>
    <p className="work-muted">{t("queue.request.requester", { name: requesterName(item.requester) })} · {t("queue.attempt", { attempt: item.attempt ?? 1, max: MAX_QUEUE_ATTEMPTS })}
      {item.retryOf && <> · <button type="button" className="work-link" disabled={!items.some((i) => i.id === item.retryOf)} onClick={() => select(item.retryOf!)}>{t("queue.request.retryOf", { id: item.retryOf })}</button></>}</p>
    {failure && <div role="status" className="work-auto-run-paused">
      <p>{failReasonText(failure)} <small>({formatLocalMinute(failure.at)}, {failure.delivered ? t("queue.delivered") : t("queue.undelivered")})</small></p>
      {failure.detail && <p className="work-auto-run-text">{failure.detail}</p>}
    </div>}
    {result.kind === "failed" && <p className="work-muted">{t("queue.request.failedHint", { root: item.queueRoot, id: item.id })}</p>}
    {report !== undefined && <details className="work-queue-report">
      <summary>{t("queue.request.report")}</summary>
      {report ? <pre>{report}</pre> : <p className="work-muted">{t("queue.request.noReport")}</p>}
    </details>}
    {item.status !== "done" && <p className="work-muted">{t("queue.request.hint")}</p>}
  </section>;
}

import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { AutoRun, AutoRunLogEntry, WorkItem } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { formatUsd } from "../analytics/pricing";
import { useWorkItemStore } from "./workItemStore";
import { workItemTitle } from "./workItemDraft";
import { codeText } from "./sendErrorText";
import { TaskChatButton, useTaskChatButton } from "./TaskChatButton";
import { AutoRunUsage, UsageWaitDetail } from "./AutoRunUsage";
import { AUTO_RUN_LIMITS, effectiveLimit } from "./autoRunLimits";
import { remoteName } from "../link/remoteWork";
import { PlanMarkdownActions } from "./PlanMarkdownDialog";
import { runnerOf } from "./workSendStore";
import { MAX_TASK_WAIT_MINUTES, busyRunRoot, endAutoRun, pauseAutoRun, planItems, planStartBlockedReason, resumeAutoRun, runSteps } from "./autoRun";
import { startPlanWithPicker } from "./startActions";


export function pauseText(t: (key: string, options?: Record<string, unknown>) => string, run: AutoRun): { reason: string; detail?: string } {
  const reason = t(`autoRun.reasons.${run.pauseReason ?? "user"}`, { max: run.log[run.log.length - 1]?.followUpLimit ?? AUTO_RUN_LIMITS.maxFollowUps.defaultValue });
  if (!run.pauseDetail) return { reason };
  // 판단자 메시지는 그대로, 오류 코드는 문장으로 보여 준다.
  const message = run.pauseReason === "judge-stop" || run.pauseReason === "followup-limit" || run.pauseReason === "task-busy" || run.pauseReason === "task-changed"
    || run.pauseReason === "session-ended" || run.pauseReason === "escalated" || run.pauseReason === "permission-timeout" || run.pauseReason === "link-offline"
    || run.pauseReason === "job-wait" || run.pauseReason === "wait-limit";
  return { reason, detail: message ? run.pauseDetail : codeText(t, run.pauseDetail) };
}

function LogLine({ entry, titles }: { entry: AutoRunLogEntry; titles: Map<string, string> }) {
  const { t } = useTranslation("workpanels");
  const time = new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const title = titles.get(entry.taskId ?? "") ?? t("missingWork");
  const head = t(`autoRun.logKinds.${entry.kind}`, { title });
  // 멈춤 기록의 text는 사유 코드다.
  // CLI가 한 조작은 text에 "ctl", 터미널 답으로 이어 간 재개는 "terminal" 표시만 남는다.
  const text = entry.kind === "pause" ? t(`autoRun.reasons.${entry.text ?? "user"}`, { max: entry.followUpLimit ?? AUTO_RUN_LIMITS.maxFollowUps.defaultValue })
    : entry.text === "ctl" ? t("autoRun.viaCtl")
    : entry.kind === "resume" && entry.text === "terminal" ? t("autoRun.viaTerminal")
    : entry.kind === "resume" && entry.text === "wake" ? t("autoRun.viaWake")
    : entry.kind === "resume" && entry.text === "wait-check" ? t("autoRun.viaWaitCheck") : entry.text?.trim();
  return <li><time>{time}</time> <strong>{head}</strong>{text && <span className="work-auto-run-text">{text}</span>}</li>;
}

/** 시작 차단 문구. 진행자가 다른 실행에 붙잡혀 있으면 그 플랜 이름을 넣는다. */
export function blockedText(t: (key: string, options?: Record<string, unknown>) => string, code: string, root: WorkItem, items: WorkItem[], runner?: string): string {
  const busy = code === "auto-run-runner-busy" ? busyRunRoot(root, items, runner ?? runnerOf(root)) : undefined;
  return codeText(t, code, { title: busy ? workItemTitle(busy) : "" });
}

type AutoRunControlsProps = {
  run?: AutoRun;
  disabled?: boolean;
  startBlocked?: boolean;
  startHintId?: string;
  onStart(): void;
  onPause(): void;
  onResume(): void;
  onEnd(): void;
};

/** 로컬·원격 상세에서 실행 상태를 바꾸는 버튼만 모은다. */
export function AutoRunControls({ run, disabled, startBlocked, startHintId, onStart, onPause, onResume, onEnd }: AutoRunControlsProps) {
  const { t } = useTranslation("workpanels");
  const usageWaiting = run?.state === "paused" && run.pauseReason === "usage-wait";
  const jobWaiting = run?.state === "paused" && run.pauseReason === "job-wait";
  const finished = run?.state === "finished";
  return <fieldset className="work-auto-run-controls" aria-label={t("autoRun.title")} disabled={disabled}>
    {(!run || finished) && <button type="button" className="pixel-btn primary" disabled={startBlocked} aria-describedby={startHintId} onClick={onStart}>
      <span aria-hidden="true">▶️</span> {t("autoRun.start")}
    </button>}
    {run?.state === "paused" && <button type="button" className="pixel-btn primary" onClick={onResume}>
      <span aria-hidden="true">{usageWaiting ? "⏩" : jobWaiting ? "🔎" : "▶️"}</span> {t(usageWaiting ? "autoRun.usage.skip" : jobWaiting ? "autoRun.checkNow" : "autoRun.resume")}
    </button>}
    {(run?.state === "running" || usageWaiting || jobWaiting) && <button type="button" className="pixel-btn" onClick={onPause}>
      <span aria-hidden="true">⏸️</span> {t("autoRun.pause")}
    </button>}
    {run && run.state !== "running" && <button type="button" className={`pixel-btn${finished ? "" : " danger"}`} onClick={onEnd}>
      <span aria-hidden="true">{finished ? "🧹" : "⏹️"}</span> {t(finished ? "autoRun.clear" : "autoRun.end")}
    </button>}
  </fieldset>;
}

/** 루트 업무 상세 팝업의 자동 진행 영역. 선행 작업이 있거나 실행 기록이 있을 때만 보인다. */
export function AutoRunSection({ root }: { root: WorkItem }) {
  const { t } = useTranslation("workpanels");
  const items = useWorkItemStore((s) => s.items);
  const select = useWorkItemStore((s) => s.select);
  const agents = useAppStore((s) => s.agents);
  const costEnabled = useAppStore((s) => s.appSettings.sessionCostEnabled);
  const run = root.autoRun;
  // 시작 전의 사용량 대기 선택. 시작하면 실행이 이 값을 쥔다.
  const [usageGuard, setUsageGuard] = useState(true);
  // 시작 창에서 고른 뒤 시작이 막힌 이유(고르는 사이 상태가 바뀐 경우).
  const [startError, setStartError] = useState<string | undefined>();
  // 일시정지 사유를 읽고 바로 묻는 흐름. 대화가 열리면 루트 팝업을 닫는다.
  const chat = useTaskChatButton(run?.currentId, () => { if (useWorkItemStore.getState().selectedId === root.id) select(null); });
  if (!run && !planItems(root, items).length) return null;
  const plan = runSteps(root, items);
  const titles = new Map(items.map((item) => [item.id, workItemTitle(item)]));
  const done = plan.filter((item) => item.status === "done").length;
  // 진행자: 도는 실행은 시작할 때 고른 한 명. 시작 전이면 시작 창에서 고른다(여기서는 누가 맡든 막히는 이유만 본다).
  const live = run && run.state !== "finished";
  const runnerId = live ? runnerOf(root) : undefined;
  const runner = runnerId ? agents[runnerId]?.name ?? remoteName(runnerId) : undefined;
  const blocked = live ? undefined : planStartBlockedReason(root, items);

  const current = run?.currentId ? items.find((item) => item.id === run.currentId) : undefined;
  const paused = run?.state === "paused" ? pauseText(t, run) : undefined;
  const jobWaiting = run?.state === "paused" && run.pauseReason === "job-wait";
  return <section className="work-auto-run" aria-labelledby={`auto-run-${root.id}`}>
    <h3 id={`auto-run-${root.id}`}>{t("autoRun.title")}</h3>
    {!run && <p className="work-muted">{t("autoRun.idlePick", { count: plan.length - done })}</p>}
    {live && runner && <p className="work-muted">{t("autoRun.runner", { name: runner })}</p>}
    {run?.state === "running" && <p>{current
      ? <>{t("autoRun.running", { title: workItemTitle(current) })} <small>{t("autoRun.followUps", { count: run.followUps, max: effectiveLimit("maxFollowUps", root, current) })}</small></>
      : t("autoRun.preparing")}</p>}
    {paused && <div role="status" className="work-auto-run-paused"><p>{paused.reason}</p>{paused.detail && <p className="work-auto-run-text">{paused.detail}</p>}
      {run?.pauseReason === "usage-wait" && run.usageWait && <UsageWaitDetail wait={run.usageWait} />}
      {jobWaiting && run.jobWait && <p className="work-muted">{t("autoRun.jobWaitUntil", {
        time: new Date(run.jobWait.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        waited: run.waitedMinutes ?? run.jobWait.minutes, max: MAX_TASK_WAIT_MINUTES,
      })}</p>}</div>}
    {run?.state === "finished" && <p>{t(run.log[run.log.length - 1]?.kind === "root-done" ? "autoRun.finishedByRoot" : root.plan ? "autoRun.finished" : "autoRun.finishedWithRoot")}</p>}
    <p className="work-muted">{t("autoRun.progress", { done, total: plan.length })}
      {run?.judgeCli && <> · {t("autoRun.lastJudge", { cli: run.judgeCli })}</>}
      {run && costEnabled && run.costUsd > 0 && <> · {t("autoRun.cost", { cost: formatUsd(run.costUsd) })}</>}</p>
    <AutoRunControls run={run} startBlocked={!!blocked} startHintId={blocked ? `auto-run-hint-${root.id}` : undefined}
      onStart={() => void startPlanWithPicker(root.id, { usageGuard }).then(setStartError)}
      onPause={() => pauseAutoRun(root.id)} onResume={() => resumeAutoRun(root.id)} onEnd={() => endAutoRun(root.id)} />
    {!blocked && startError && !live && <p className="work-send-hint" role="alert">{blockedText(t, startError, root, items)}</p>}
    {blocked && <p id={`auto-run-hint-${root.id}`} className="work-send-hint">{blockedText(t, blocked, root, items)}</p>}
    {run && run.state !== "running" && <p className="work-muted">{t("autoRun.endHint")}</p>}
    <AutoRunUsage root={root} guard={usageGuard} onGuard={setUsageGuard} />
    {current && <>
      <div className="work-dialog-actions">
        <TaskChatButton chat={chat} label={t("taskChat.openCurrent")} hintId={`auto-run-chat-hint-${root.id}`} />
      </div>
      {chat.hint && <p id={`auto-run-chat-hint-${root.id}`} className="work-send-hint">{chat.hint}</p>}
    </>}
    {root.plan && <PlanMarkdownActions rootId={root.id} title={workItemTitle(root)} />}
    {run && run.log.length > 0 && <details className="work-auto-run-log">
      <summary>{t("autoRun.log", { count: run.log.length })}</summary>
      <ol>{run.log.map((entry, n) => <LogLine key={`${entry.at}-${n}`} entry={entry} titles={titles} />)}</ol>
    </details>}
  </section>;
}

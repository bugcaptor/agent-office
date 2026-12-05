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
import { defaultStartAgent, runnerOf } from "./workSendStore";
import { MAX_TASK_WAIT_MINUTES, busyRunRoot, endAutoRun, pauseAutoRun, planItems, resumeAutoRun, runSteps, startAutoRun, startBlockedReason } from "./autoRun";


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
export function blockedText(t: (key: string, options?: Record<string, unknown>) => string, code: string, root: WorkItem, items: WorkItem[]): string {
  const busy = code === "auto-run-runner-busy" ? busyRunRoot(root, items, runnerOf(root) ?? defaultStartAgent(root)) : undefined;
  return codeText(t, code, { title: busy ? workItemTitle(busy) : "" });
}

/** 루트 업무 상세 팝업의 자동 진행 영역. 선행 작업이 있거나 실행 기록이 있을 때만 보인다. */
export function AutoRunSection({ root }: { root: WorkItem }) {
  const { t } = useTranslation("workpanels");
  const items = useWorkItemStore((s) => s.items);
  const select = useWorkItemStore((s) => s.select);
  const agents = useAppStore((s) => s.agents);
  const observerEnabled = useAppStore((s) => s.appSettings.observerEnabled);
  const costEnabled = useAppStore((s) => s.appSettings.sessionCostEnabled);
  const run = root.autoRun;
  // 시작 전의 사용량 대기 선택. 시작하면 실행이 이 값을 쥔다.
  const [usageGuard, setUsageGuard] = useState(true);
  // 일시정지 사유를 읽고 바로 묻는 흐름. 대화가 열리면 루트 팝업을 닫는다.
  const chat = useTaskChatButton(run?.currentId, () => { if (useWorkItemStore.getState().selectedId === root.id) select(null); });
  if (!run && !planItems(root, items).length) return null;
  const plan = runSteps(root, items);
  const titles = new Map(items.map((item) => [item.id, workItemTitle(item)]));
  const done = plan.filter((item) => item.status === "done").length;
  // 진행자: 도는 실행은 시작할 때 고른 한 명, 시작 전이면 추천 1순위(시작 창은 앱 업무 화면 단계에서 붙는다).
  const runnerId = run && run.state !== "finished" ? runnerOf(root) : defaultStartAgent(root);
  const runner = runnerId ? agents[runnerId]?.name ?? remoteName(runnerId) : undefined;
  const blocked = run && run.state !== "finished" ? undefined : startBlockedReason(root, items, agents, observerEnabled, runnerId);
  const current = run?.currentId ? items.find((item) => item.id === run.currentId) : undefined;
  const paused = run?.state === "paused" ? pauseText(t, run) : undefined;
  const usageWaiting = run?.state === "paused" && run.pauseReason === "usage-wait";
  const jobWaiting = run?.state === "paused" && run.pauseReason === "job-wait";
  const busyRoot = blocked === "auto-run-runner-busy" ? busyRunRoot(root, items, runnerId) : undefined;
  return <section className="work-auto-run" aria-labelledby={`auto-run-${root.id}`}>
    <h3 id={`auto-run-${root.id}`}>{t("autoRun.title")}</h3>
    {!run && <p className="work-muted">{t("autoRun.idle", { count: plan.length - done, name: runner ?? t("unassigned") })}</p>}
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
      {run && costEnabled && run.costUsd > 0 && <> · {t("autoRun.cost", { cost: formatUsd(run.costUsd) })}</>}</p>
    <AutoRunUsage root={root} guard={usageGuard} onGuard={setUsageGuard} />
    <div className="work-dialog-actions">
      {run && run.state !== "running" && <button className="pixel-btn" onClick={() => endAutoRun(root.id)}>{t(run.state === "finished" ? "autoRun.clear" : "autoRun.end")}</button>}
      <span className="work-dialog-spacer" />
      {current && <TaskChatButton chat={chat} label={t("taskChat.openCurrent")} hintId={`auto-run-chat-hint-${root.id}`} />}
      {(run?.state === "running" || usageWaiting || jobWaiting) && <button className="pixel-btn" onClick={() => pauseAutoRun(root.id)}>{t("autoRun.pause")}</button>}
      {run?.state === "paused" && <button className="pixel-btn primary" onClick={() => resumeAutoRun(root.id)}>{t(usageWaiting ? "autoRun.usage.skip" : jobWaiting ? "autoRun.checkNow" : "autoRun.resume")}</button>}
      {(!run || run.state === "finished") && <button className="pixel-btn primary" disabled={!!blocked} aria-describedby={blocked ? `auto-run-hint-${root.id}` : undefined}
        onClick={() => { if (run) endAutoRun(root.id); startAutoRun(root.id, { usageGuard, runner: runnerId }); }}>{t("autoRun.start")}</button>}
    </div>
    {current && chat.hint && <p id={`auto-run-chat-hint-${root.id}`} className="work-send-hint">{chat.hint}</p>}
    {blocked && <p id={`auto-run-hint-${root.id}`} className="work-send-hint">{blockedText(t, blocked, root, items)}
      {busyRoot && <> <button type="button" className="pixel-btn" onClick={() => select(busyRoot.id)}>{t("autoRun.openBusy")}</button></>}</p>}
    {run && run.state !== "running" && <p className="work-muted">{t("autoRun.endHint")}</p>}
    {root.plan && <PlanMarkdownActions rootId={root.id} title={workItemTitle(root)} />}
    {run && run.log.length > 0 && <details className="work-auto-run-log">
      <summary>{t("autoRun.log", { count: run.log.length })}</summary>
      <ol>{run.log.map((entry, n) => <LogLine key={`${entry.at}-${n}`} entry={entry} titles={titles} />)}</ol>
    </details>}
  </section>;
}

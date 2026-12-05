// 큐 루트 상세의 트리거 영역. 트리거는 큐 루트에 붙인 셸 스크립트로, 앱이 주기마다 담당 캐릭터 저장소 최상위에서 돌려
// stdout JSON Lines로 큐 요청을 만든다(Rust `queue_trigger`). 여기서 본문·주기·제한 시간을 고치고, 내용을 읽고 **켠다**
// — 켜기는 이 화면에만 있다(웹·`office-task trigger`에는 없다). 저장하면 언제나 꺼진다.
// 시험 실행(요청 없이 만들어질 것만), 지금 실행, 멈추기, 본 key 초기화, 최근 실행(로그 꼬리)도 여기서 한다.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { QueueTriggerRun, QueueTriggerTest, QueueTriggerView, WorkItem } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { formatLocalMinute } from "../shared/localDateTime";
import { ruleText } from "./WorkScheduleSection";
import { useQueueTriggerStore } from "./queueTriggerStore";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { repoLabel } from "./WorkEditor";
import { queueTriggerChipClass, queueTriggerState, shortSchedule, triggerErrorParts, triggerRule } from "./queueTriggerView";

type TFn = (key: string, options?: Record<string, unknown>) => string;
const POLL_MS = 2000;
const DEFAULT_TIMEOUT_MIN = 10;

type Draft = { script: string; schedule: string; timeoutMin: string };

/** 두 번 눌러야 실행되는 단추(3초 안). */
function ConfirmButton({ label, again, onConfirm, disabled }: { label: string; again: string; onConfirm: () => void; disabled?: boolean }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(id);
  }, [armed]);
  return <button type="button" className={`pixel-btn${armed ? " work-trigger-armed" : ""}`} disabled={disabled}
    onClick={() => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); }}>{armed ? again : label}</button>;
}

export function triggerScheduleText(t: TFn, spec: string): string {
  const rule = triggerRule(spec);
  return rule ? ruleText(t, rule) : spec;
}

function runStatusText(t: TFn, run: QueueTriggerRun): string {
  const status = t(`queue.trigger.status.${run.status}`);
  return run.exit !== undefined && run.status !== "ok" ? `${status} (${t("queue.trigger.notify.exit", { code: run.exit })})` : status;
}

/** 실행 하나의 건수 한 줄. 출력을 버린 실행은 건수가 없다. */
function runCounts(t: TFn, run: QueueTriggerRun): string {
  if (run.status === "running") return "";
  const parts = run.status === "ok"
    ? [t("queue.trigger.counts.created", { n: run.created.length }), t("queue.trigger.counts.seen", { n: run.seenSkipped })]
    : [];
  if (run.carried) parts.push(t("queue.trigger.counts.carried", { n: run.carried }));
  if (run.invalidCount) parts.push(t("queue.trigger.counts.invalid", { n: run.invalidCount }));
  return parts.join(" · ");
}

function RunLog({ run, open }: { run: QueueTriggerRun; open?: boolean }) {
  const { t } = useTranslation("workpanels");
  const invalid = run.invalid ?? [];
  if (!run.log && !invalid.length && !run.error) return null;
  return <details className="work-queue-report" open={open}>
    <summary>{t("queue.trigger.log")}{run.logDropped ? ` · ${t("queue.trigger.logDropped", { n: run.logDropped })}` : ""}</summary>
    {run.error && <p className="work-send-hint">{run.error}</p>}
    {invalid.length > 0 && <ul className="work-trigger-invalid">{invalid.map((line) => <li key={line.line}>
      {t("queue.trigger.invalidLine", { line: line.line, reason: line.reason })} <code>{line.text}</code></li>)}</ul>}
    {run.log && <pre>{run.log}</pre>}
  </details>;
}

function TestReport({ report, onClose }: { report: QueueTriggerTest; onClose: () => void }) {
  const { t } = useTranslation("workpanels");
  const { run } = report;
  return <div className="work-trigger-test" role="status">
    <p><strong>{t("queue.trigger.test.title")}</strong> <small className={`work-queue-chip ${run.status === "ok" ? "running" : "failed"}`}>{runStatusText(t, run)}</small></p>
    {run.status === "ok"
      ? <p className="work-muted">{t("queue.trigger.test.summary", { create: report.wouldCreate.length, seen: report.seen.length, carried: report.carried.length, invalid: run.invalidCount })}</p>
      : <p className="work-send-hint">{t("queue.trigger.test.discarded")}</p>}
    {report.wouldCreate.length > 0 && <details className="work-queue-list" open>
      <summary>{t("queue.trigger.test.wouldCreate", { n: report.wouldCreate.length })}</summary>
      <ol>{report.wouldCreate.map((c) => <li key={c.key}><strong>{c.title}</strong> <small className="work-muted">{c.key}</small>
        {c.body && <div className="work-auto-run-text">{c.body}</div>}</li>)}</ol>
    </details>}
    {report.carried.length > 0 && <details className="work-queue-list">
      <summary>{t("queue.trigger.test.carried", { n: report.carried.length })}</summary>
      <ol>{report.carried.map((c) => <li key={c.key}>{c.title} <small className="work-muted">{c.key}</small></li>)}</ol>
    </details>}
    {report.seen.length > 0 && <details className="work-queue-list">
      <summary>{t("queue.trigger.test.seen", { n: report.seen.length })}</summary>
      <ol>{report.seen.map((key) => <li key={key}><small>{key}</small></li>)}</ol>
    </details>}
    <RunLog run={run} open={run.status !== "ok"} />
    <div className="work-dialog-actions"><span className="work-dialog-spacer" />
      <button type="button" className="pixel-btn" onClick={onClose}>{t("queue.trigger.test.close")}</button></div>
  </div>;
}

export function QueueTriggerSection({ root }: { root: WorkItem }) {
  const { t } = useTranslation("workpanels");
  const view = useQueueTriggerStore((s) => s.byRoot[root.id]);
  const loaded = useQueueTriggerStore((s) => s.loaded);
  const agents = useAppStore((s) => s.agents);
  const registry = useRepoRegistry((s) => s.repos);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [confirmOn, setConfirmOn] = useState(false);
  const [testing, setTesting] = useState(false);
  const [report, setReport] = useState<QueueTriggerTest | null>(null);
  const [runs, setRuns] = useState<QueueTriggerRun[]>([]);
  const running = view?.running;

  // 최근 실행: 열 때·상태가 바뀔 때 받고, 도는 동안은 출력 꼬리를 위해 2초마다.
  const runsKey = `${view?.lastRun?.id ?? ""}\n${running?.id ?? ""}\n${view?.updatedAt ?? ""}`;
  useEffect(() => {
    if (!view) { setRuns([]); return; }
    let live = true;
    const load = () => tauriApi.queueTriggerRuns(root.id).then((list) => { if (live) setRuns(list); }, () => {});
    void load();
    const id = running ? setInterval(() => { void load(); void useQueueTriggerStore.getState().refresh(); }, POLL_MS) : undefined;
    return () => { live = false; if (id) clearInterval(id); };
  }, [root.id, runsKey, !!view, !!running]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setDraft(null); setNotice(null); setConfirmOn(false); setReport(null); }, [root.id]);

  const errorText = (err: unknown) => {
    const { code, detail } = triggerErrorParts(err);
    const known = t(`queue.trigger.err.${code}`, { defaultValue: "" });
    return known ? (detail ? `${known} (${detail})` : known) : (detail ? `${code}: ${detail}` : code);
  };
  const act = async (fn: () => Promise<QueueTriggerView | unknown>, ok?: string): Promise<boolean> => {
    setBusy(true);
    try {
      const result = await fn();
      if (result && typeof result === "object" && "root" in result && "enabled" in result) useQueueTriggerStore.getState().put(result as QueueTriggerView);
      setNotice(ok ? { text: ok, error: false } : null);
      await useQueueTriggerStore.getState().refresh();
      return true;
    } catch (err) {
      setNotice({ text: errorText(err), error: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!draft) return;
    const minutes = Number(draft.timeoutMin) || 0;
    const done = await act(() => tauriApi.queueTriggerSet(root.id, { script: draft.script, schedule: draft.schedule, timeoutMin: minutes }), t("queue.trigger.savedOff"));
    if (done) { setDraft(null); setConfirmOn(false); }
  };
  const test = async () => {
    setTesting(true);
    setReport(null);
    setNotice(null);
    try {
      setReport(await tauriApi.queueTriggerTest(root.id));
    } catch (err) {
      setNotice({ text: errorText(err), error: true });
    } finally {
      setTesting(false);
      void useQueueTriggerStore.getState().refresh();
    }
  };

  const editor = (d: Draft) => <div className="work-trigger-editor">
    <label className="work-trigger-field">{t("queue.trigger.scriptLabel")}
      <textarea aria-label={t("queue.trigger.scriptLabel")} spellCheck={false} placeholder={t("queue.trigger.scriptPh")} value={d.script}
        onChange={(e) => setDraft({ ...d, script: e.target.value })} /></label>
    <div className="work-trigger-row">
      <label className="work-trigger-field">{t("queue.trigger.scheduleLabel")}
        <input aria-label={t("queue.trigger.scheduleLabel")} placeholder="30m · 2h · daily@09:00 · mon,wed@09:00" value={d.schedule}
          onChange={(e) => setDraft({ ...d, schedule: e.target.value })} /></label>
      <label className="work-trigger-field">{t("queue.trigger.timeoutLabel")}
        <input type="number" min={1} max={60} aria-label={t("queue.trigger.timeoutLabel")} placeholder={String(DEFAULT_TIMEOUT_MIN)} value={d.timeoutMin}
          onChange={(e) => setDraft({ ...d, timeoutMin: e.target.value })} /></label>
    </div>
    <p className="work-muted">{t("queue.trigger.editorHint")}</p>
    <div className="work-dialog-actions">
      <button type="button" className="pixel-btn" onClick={() => setDraft(null)}>{t("queue.trigger.cancel")}</button>
      <span className="work-dialog-spacer" />
      <button type="button" className="pixel-btn primary" disabled={busy || !d.script.trim() || !d.schedule.trim()} onClick={() => void save()}>{t("queue.trigger.saveOff")}</button>
    </div>
  </div>;

  const noticeLine = notice && <p className={notice.error ? "work-send-hint" : "work-muted"} role={notice.error ? "alert" : "status"}>{notice.text}</p>;

  if (!view) {
    return <div className="work-queue-trigger" aria-label={t("queue.trigger.title")}>
      <h4>{t("queue.trigger.title")}</h4>
      {!draft && <>
        <p className="work-muted">{loaded ? t("queue.trigger.none") : t("queue.trigger.loading")}</p>
        <div className="work-dialog-actions"><span className="work-dialog-spacer" />
          <button type="button" className="pixel-btn" disabled={!loaded || root.status === "done"} onClick={() => setDraft({ script: "", schedule: "1h", timeoutMin: "" })}>{t("queue.trigger.make")}</button></div>
      </>}
      {draft && editor(draft)}
      {noticeLine}
      <p className="work-muted">{t("queue.trigger.cliHint", { id: root.id })}</p>
    </div>;
  }

  const state = queueTriggerState(view, !!root.queue?.enabled);
  const canRunNow = view.enabled && state !== "paused" && !running;
  const shown = [...runs].reverse();
  const by = view.by === "human" ? t("queue.trigger.byHuman") : agents[view.by]?.name ?? view.by;
  return <div className="work-queue-trigger" aria-label={t("queue.trigger.title")}>
    <h4>{t("queue.trigger.title")} <small className={`work-queue-chip ${queueTriggerChipClass(state)}`}>{t(`queue.trigger.state.${state}`)}</small></h4>
    <p role="status">{state === "on" || state === "failing"
      ? t("queue.trigger.text.on", { when: view.nextAt ? formatLocalMinute(view.nextAt) : "—" })
      : state === "running" ? t("queue.trigger.text.running", { since: formatLocalMinute(running!.startedAt) })
        : state === "offFailures" ? t("queue.trigger.text.offFailures", { n: view.maxFailures })
          : t(`queue.trigger.text.${state}`)}</p>
    <p className="work-muted">{[
      triggerScheduleText(t, view.schedule),
      t("queue.trigger.timeoutShort", { n: Math.round(view.timeoutSec / 60) }),
      t("queue.trigger.by", { by, at: formatLocalMinute(view.updatedAt) }),
    ].join(" · ")}</p>
    <p className="work-muted">{[
      view.failures > 0 ? t("queue.trigger.failures", { n: view.failures, max: view.maxFailures }) : "",
      t("queue.trigger.seenCount", { n: view.seenCount }),
      view.overlaps > 0 ? t("queue.trigger.overlaps", { n: view.overlaps }) : "",
      t("queue.trigger.maxPerRun", { n: view.maxPerRun }),
    ].filter(Boolean).join(" · ")}</p>
    {draft ? editor(draft) : <details className="work-queue-report" open={!view.enabled}>
      <summary>{t("queue.trigger.scriptLabel")}</summary>
      <pre className="work-trigger-script">{view.script}</pre>
    </details>}
    {confirmOn && !view.enabled && <div className="work-trigger-confirm" role="alert">
      <p>{root.repo ? t("queue.trigger.confirm.where", { repo: repoLabel(t, registry, root.repo) }) : t("queue.trigger.confirm.whereMissing")}</p>
      <p>{t("queue.trigger.confirm.what", { max: view.maxPerRun })}</p>
      <p>{t("queue.trigger.confirm.off")}</p>
      <div className="work-dialog-actions">
        <button type="button" className="pixel-btn" onClick={() => setConfirmOn(false)}>{t("queue.trigger.cancel")}</button>
        <span className="work-dialog-spacer" />
        <button type="button" className="pixel-btn primary" disabled={busy}
          onClick={() => void act(() => tauriApi.queueTriggerSetEnabled(root.id, true), t("queue.trigger.turnedOn")).then(() => setConfirmOn(false))}>{t("queue.trigger.confirm.turnOn")}</button>
      </div>
    </div>}
    {noticeLine}
    {!draft && <div className="work-dialog-actions work-trigger-actions">
      <button type="button" className="pixel-btn" disabled={busy || testing || !!running} onClick={() => void test()}>{testing ? t("queue.trigger.testing") : t("queue.trigger.test.run")}</button>
      <button type="button" className="pixel-btn" disabled={busy || !canRunNow} title={canRunNow ? undefined : t("queue.trigger.runNowHint")}
        onClick={() => void act(() => tauriApi.queueTriggerRunNow(root.id))}>{t("queue.trigger.runNow")}</button>
      {running && <button type="button" className="pixel-btn" disabled={busy} onClick={() => void act(() => tauriApi.queueTriggerStop(root.id))}>{t("queue.trigger.stop")}</button>}
      <button type="button" className="pixel-btn" disabled={busy}
        onClick={() => { setConfirmOn(false); setDraft({ script: view.script, schedule: shortSchedule(view.schedule), timeoutMin: view.timeoutMin ? String(view.timeoutMin) : "" }); }}>{t("queue.trigger.edit")}</button>
      <ConfirmButton label={t("queue.trigger.resetSeen")} again={t("queue.trigger.resetSeenAgain")} disabled={busy || view.seenCount === 0}
        onConfirm={() => void act(() => tauriApi.queueTriggerResetSeen(root.id), t("queue.trigger.resetDone"))} />
      <ConfirmButton label={t("queue.trigger.delete")} again={t("queue.trigger.deleteAgain")} disabled={busy || !!running}
        onConfirm={() => void act(() => tauriApi.queueTriggerDelete(root.id)).then((ok) => { if (ok) useQueueTriggerStore.getState().drop(root.id); })} />
      <span className="work-dialog-spacer" />
      {view.enabled
        ? <button type="button" className="pixel-btn" disabled={busy} onClick={() => void act(() => tauriApi.queueTriggerSetEnabled(root.id, false), t("queue.trigger.turnedOff"))}>{t("queue.trigger.turnOff")}</button>
        : <button type="button" className="pixel-btn primary" disabled={busy || confirmOn || root.status === "done"} onClick={() => setConfirmOn(true)}>{t("queue.trigger.turnOn")}</button>}
    </div>}
    {report && <TestReport report={report} onClose={() => setReport(null)} />}
    {running && <div className="work-trigger-running">
      <p className="work-muted">{t("queue.trigger.runningNow", { origin: t(`queue.trigger.origin.${running.origin}`), since: formatLocalMinute(running.startedAt) })}</p>
      {running.log && <pre className="work-trigger-tail">{running.log}</pre>}
    </div>}
    <details className="work-queue-list">
      <summary>{t("queue.trigger.runsTitle", { n: shown.filter((r) => r.status !== "running").length })}</summary>
      {shown.length === 0 ? <p className="work-muted">{t("queue.trigger.noRuns")}</p>
        : <ol>{shown.filter((r) => r.status !== "running").map((run) => <li key={run.id}>
          <time>{formatLocalMinute(run.endedAt ?? run.startedAt)}</time>{" "}
          <small className={`work-queue-chip ${run.status === "ok" ? "running" : "failed"}`}>{runStatusText(t, run)}</small>
          <small> · {t(`queue.trigger.origin.${run.origin}`)}{runCounts(t, run) ? ` · ${runCounts(t, run)}` : ""}</small>
          {run.created.length > 0 && <div className="work-auto-run-text">{run.created.map((c) => c.title).join(", ")}</div>}
          <RunLog run={run} />
        </li>)}</ol>}
    </details>
    <p className="work-muted">{t("queue.trigger.cliHint", { id: root.id })}</p>
  </div>;
}

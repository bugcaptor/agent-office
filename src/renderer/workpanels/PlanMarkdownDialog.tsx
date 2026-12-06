import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { PlanChange, PlanIssue } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { currentLocale } from "../i18n";
import { useWorkItemStore } from "./workItemStore";
import { WorkDialog, WorkDialogCloseButton } from "./WorkDialog";
import { exportPlanMarkdown, importPlanMarkdown, isNoop, planFileName, planIssueText } from "./planMarkdown";

type Checked = { text: string; force: boolean; change: PlanChange } | { text: string; force: boolean; issues: PlanIssue[] };

/** 바뀔 것 요약. */
export function PlanChangeSummary({ change }: { change: PlanChange }) {
  const { t } = useTranslation("workpanels");
  const field = (name: string) => t(`planMd.fields.${name}`, { defaultValue: name });
  return <div className="work-plan-md-summary" role="status">
    <p><strong>{t(change.createdPlan ? "planMd.newPlan" : "planMd.updatePlan", { title: change.rootTitle })}</strong>
      {" "}{t("planMd.counts", { created: change.creates.length, updated: change.updates.length, deleted: change.deletes.length, unchanged: change.unchanged })}</p>
    {isNoop(change) ? <p className="work-muted">{t("planMd.noop")}</p> : <ul>
      {change.creates.map((c) => <li key={`c-${c.id}`} className="work-plan-md-add">+ {c.title}{c.plan && <small> · {t("planMd.root")}</small>}</li>)}
      {change.updates.map((u) => <li key={`u-${u.id}`} className="work-plan-md-edit">~ {u.title} <small>({u.fields.map(field).join(", ")})</small></li>)}
      {change.deletes.map((d) => <li key={`d-${d.id}`} className="work-plan-md-del">− {d.title}</li>)}
    </ul>}
    {change.warnings.map((w, n) => <p key={n} className="work-send-hint">{planIssueText(w)}</p>)}
  </div>;
}

/**
 * 플랜 마크다운 가져오기·고치기 팝업. 검사(미리보기)를 거쳐야 적용할 수 있고, 검사 뒤 글을 고치면 다시 검사한다.
 * `initial`이 있으면(내보낸 문서) 그 플랜을 고치는 흐름이다.
 */
export function PlanMarkdownDialog({ initial, onClose }: { initial?: string; onClose(): void }) {
  const { t } = useTranslation("workpanels");
  const select = useWorkItemStore((s) => s.select);
  const [text, setText] = useState(initial ?? "");
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const fresh = checked && checked.text === text && checked.force === force ? checked : null;
  const run = async (task: () => Promise<void>) => {
    setBusy(true); setNote(null);
    try { await task(); } catch (err) {
      console.warn("plan markdown failed", err);
      setNote({ text: t("planMd.failed"), error: true });
    } finally { setBusy(false); }
  };
  const onTemplate = () => run(async () => { setText(await tauriApi.planMdTemplate(currentLocale())); setChecked(null); });
  const onOpen = () => run(async () => {
    const source = await tauriApi.openPlanMdFile(t("planMd.fileFilter"));
    if (source != null) { setText(source); setChecked(null); }
  });
  const onCheck = () => run(async () => {
    const outcome = await importPlanMarkdown(text, { force, dryRun: true });
    if ("error" in outcome) { setNote({ text: t("transfer.importBlocked"), error: true }); return; }
    setChecked(outcome.ok ? { text, force, change: outcome.change } : { text, force, issues: outcome.issues });
  });
  const onApply = () => run(async () => {
    const outcome = await importPlanMarkdown(text, { force });
    if ("error" in outcome) { setNote({ text: t("transfer.importBlocked"), error: true }); return; }
    if (!outcome.ok) { setChecked({ text, force, issues: outcome.issues }); return; }
    setChecked(null);
    setNote({ text: t(outcome.change.createdPlan ? "planMd.created" : "planMd.updated", { title: outcome.change.rootTitle }) });
    onClose();
    select(outcome.change.rootId);
  });
  const ready = fresh && "change" in fresh && !isNoop(fresh.change);
  return <WorkDialog title={t(initial ? "planMd.editTitle" : "planMd.title")} className="work-plan-md-dialog" onClose={onClose} dirty={text !== (initial ?? "")}>
    <p className="work-muted">{t("planMd.hint")}</p>
    <div className="work-dialog-actions">
      <button type="button" className="pixel-btn" disabled={busy} onClick={() => void onTemplate()}>{t("planMd.template")}</button>
      <button type="button" className="pixel-btn" disabled={busy} onClick={() => void onOpen()}>{t("planMd.open")}</button>
    </div>
    <textarea className="work-plan-md-text" value={text} spellCheck={false} aria-label={t("planMd.textLabel")} placeholder={t("planMd.placeholder")}
      onChange={(e) => setText(e.target.value)} />
    <label className="work-plan-md-force"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> {t("planMd.force")}</label>
    {fresh && "issues" in fresh && <div className="work-plan-md-issues" role="alert">
      <p><strong>{t("planMd.rejected", { count: fresh.issues.length })}</strong></p>
      <ul>{fresh.issues.map((issue, n) => <li key={n}>{planIssueText(issue)}</li>)}</ul>
    </div>}
    {fresh && "change" in fresh && <PlanChangeSummary change={fresh.change} />}
    {note && <p role="status" className={note.error ? "work-send-hint" : "work-muted"}>{note.text}</p>}
    <div className="work-dialog-actions">
      <WorkDialogCloseButton>{t("planMd.close")}</WorkDialogCloseButton>
      <span className="work-dialog-spacer" />
      <button type="button" className="pixel-btn" disabled={busy || !text.trim()} onClick={() => void onCheck()}>{t("planMd.check")}</button>
      <button type="button" className="pixel-btn primary" disabled={busy || !ready} onClick={() => void onApply()}>{t("planMd.apply")}</button>
    </div>
  </WorkDialog>;
}

/** 플랜 루트 상세의 마크다운 버튼: 마크다운으로 고치기, 파일로 저장. */
export function PlanMarkdownActions({ rootId, title }: { rootId: string; title: string }) {
  const { t } = useTranslation("workpanels");
  const [editing, setEditing] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const exportText = async (): Promise<string | null> => {
    try { return await exportPlanMarkdown(rootId); } catch (err) {
      const issue = err as PlanIssue;
      setNote({ text: issue?.code ? planIssueText(issue) : t("planMd.failed"), error: true });
      return null;
    }
  };
  const onEdit = async () => { setNote(null); const text = await exportText(); if (text != null) setEditing(text); };
  const onSave = async () => {
    setNote(null);
    const text = await exportText();
    if (text == null) return;
    try {
      const saved = await tauriApi.savePlanMdFile(planFileName(title), t("planMd.fileFilter"), text);
      if (saved) setNote({ text: t("planMd.saved", { path: saved }) });
    } catch (err) {
      console.warn("plan markdown save failed", err);
      setNote({ text: t("planMd.failed"), error: true });
    }
  };
  return <>
    <div className="work-dialog-actions work-plan-md-actions">
      <span className="work-muted">{t("planMd.label")}</span>
      <span className="work-dialog-spacer" />
      <button type="button" className="pixel-btn" onClick={() => void onEdit()}>{t("planMd.edit")}</button>
      <button type="button" className="pixel-btn" onClick={() => void onSave()}>{t("planMd.save")}</button>
    </div>
    {note && <p role="status" className={note.error ? "work-send-hint" : "work-muted"}>{note.text}</p>}
    {editing != null && <PlanMarkdownDialog initial={editing} onClose={() => setEditing(null)} />}
  </>;
}

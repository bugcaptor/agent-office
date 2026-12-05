import { useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { WorkStatus } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { useWorkItemStore, WORK_STATUS_ORDER } from "./workItemStore";
import { dependencyCandidates } from "./workDependencies";
import { WorkAgentFields } from "./WorkAgentFields";
import { AUTO_RUN_LIMITS, validWorkLimits } from "./autoRunLimits";
import { hasWorkContent, workItemTitle, type WorkItemDraft } from "./workItemDraft";
import { findRemote, useRemoteFloors } from "../link/remoteFloors";
import { repoIssue } from "../link/remoteWork";
import type { WorkRepo } from "@shared/types";
import { renderMarkdown } from "../markdown/renderMarkdown";
import { openMarkdownLink } from "../discussion/DiscussionTranscript";
import { workAgentLabel } from "../profile/generate";

/** 다른 머신 보드를 고칠 때: 선행 후보는 그 보드 업무, 담당 후보는 그 머신 캐릭터(그 머신 id). 원격 배정 저장소 칸은 없다. */
export interface WorkEditorBoard {
  items: import("@shared/types").WorkItem[];
  agents: { id: string; name: string }[];
  /** 끊긴 머신(사본) — 입력과 저장을 막는다. */
  readOnly: boolean;
}

export function WorkEditor({ itemId, value, busy = false, creating = false, dirty, onChange, onSave, onDiscard, board, viewing = false, onEdit }: {
  /** 편집 중인 업무. 새 업무면 없다. 선행 작업 후보에서 자신과 순환을 뺄 때 쓴다. */
  itemId?: string;
  value: WorkItemDraft;
  busy?: boolean;
  creating?: boolean;
  /** 저장·되돌릴 변경이 있는지. 없으면 저장을 막고 되돌리기를 감춘다. */
  dirty: boolean;
  onChange(patch: Partial<WorkItemDraft>): void;
  onSave(): void;
  /** 초안을 버린다. 닫기는 팝업(헤더 ×·Esc)이 맡는다. */
  onDiscard(): void;
  board?: WorkEditorBoard;
  /** 기존 업무를 읽기 전용으로 보여 준다. 수정 버튼(`onEdit`)을 눌러야 입력 칸이 열린다. */
  viewing?: boolean;
  onEdit?(): void;
}) {
  const { t } = useTranslation("workpanels");
  const localAgents = useAppStore((s) => s.agents);
  const localItems = useWorkItemStore((s) => s.items);
  const localOffice = useRemoteFloors((s) => s.office);
  const items = board?.items ?? localItems;
  const office = board ? { machines: [] } : localOffice;
  const agents: Record<string, { id: string; name: string; defaultAgent?: import("@shared/types").WorkAgent }> = board ? Object.fromEntries(board.agents.map((a) => [a.id, a])) : localAgents;
  const remote = value.assigneeAgentId ? findRemote(office, value.assigneeAgentId) : null;
  busy = busy || !!board?.readOnly;
  const dependsOn = value.dependsOn ?? [];
  const candidates = dependencyCandidates(itemId, dependsOn, items);
  const setDependsOn = (next: string[]) => onChange({ dependsOn: next.length ? next : undefined });
  const canSave = !busy && dirty && hasWorkContent(value) && validWorkLimits(value);
  if (viewing && !creating) {
    const assignee = value.assigneeAgentId;
    const assigneeName = !assignee ? t("unassigned") : agents[assignee]?.name ?? (remote ? `${remote.character.name} · ${remote.machine.name}` : t("missingAgent"));
    return <WorkView value={value} items={items} assigneeName={assigneeName} disabled={busy} onEdit={onEdit} />;
  }
  return <form className="work-editor" onSubmit={(e) => { e.preventDefault(); if (canSave) onSave(); }}>
    <fieldset disabled={busy}>
      <label>{t("title")}<input value={value.title} maxLength={500} placeholder={workItemTitle({ title: "", body: value.body }) || t("titlePlaceholder")} onChange={(e) => onChange({ title: e.target.value })} /></label>
      <p className="work-muted">{t("titleHint")}</p>
      <label>{t("body")}<textarea value={value.body} rows={4} onChange={(e) => onChange({ body: e.target.value })} /></label>
      <label>{t("assignee")}<select value={value.assigneeAgentId ?? ""} onChange={(e) => onChange({ assigneeAgentId: e.target.value || undefined })}>
        <option value="">{t("unassigned")}</option>
        {value.assigneeAgentId && !agents[value.assigneeAgentId] && !remote && <option value={value.assigneeAgentId}>{t("missingAgent")}</option>}
        {Object.values(agents).map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
        {/* 머신 연동 호스트: 붙은(또는 끊긴) 머신의 캐릭터에게도 맡긴다. */}
        {office.machines.filter((m) => m.characters.length).map((m) => <optgroup key={m.deviceId} label={t("remoteGroup", { machine: m.name })}>
          {m.characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </optgroup>)}
      </select></label>
      {remote && <RepoFields value={value.repo} machine={remote.machine} onChange={(repo) => onChange({ repo })} />}
      <WorkAgentFields value={value.agent} inherited={value.assigneeAgentId ? agents[value.assigneeAgentId]?.defaultAgent : undefined} hideEffective={!!board} onChange={(agent) => onChange({ agent })} />
      <label>{t("statusLabel")}<select value={value.status} onChange={(e) => onChange({ status: e.target.value as WorkStatus })}>
        {WORK_STATUS_ORDER.map((status) => <option key={status} value={status}>{t(`status.${status}`)}</option>)}
      </select></label>
      <div className="work-dependencies" role="group" aria-label={t("dependsOn")}>
        <span>{t("dependsOn")}</span>
        {dependsOn.length ? <ul>{dependsOn.map((id) => {
          const other = items.find((item) => item.id === id);
          const title = other ? workItemTitle(other) : t("missingWork");
          return <li key={id}>
            <span className={other?.status === "done" ? "work-muted" : undefined}>{title}{other && <small>{t(`status.${other.status}`)}</small>}</span>
            <button type="button" className="pixel-btn" aria-label={t("removeDependency", { title })} onClick={() => setDependsOn(dependsOn.filter((d) => d !== id))}>×</button>
          </li>;
        })}</ul> : <p className="work-muted">{t("noDependencies")}</p>}
        <select value="" aria-label={t("addDependency")} disabled={!candidates.length} onChange={(e) => { if (e.target.value) setDependsOn([...dependsOn, e.target.value]); }}>
          <option value="">{t(candidates.length ? "addDependency" : "noDependencyCandidates")}</option>
          {candidates.map((item) => <option key={item.id} value={item.id}>{workItemTitle(item)}</option>)}
        </select>
      </div>
      {/* 플랜 루트 표시는 기다리는 태스크가 있을 때만 뜻이 있다. 켜져 있으면 끌 수 있게 계속 보인다. */}
      {(dependsOn.length > 0 || value.plan) && <label className="work-plan-root-toggle">
        <input type="checkbox" checked={!!value.plan} onChange={(e) => onChange({ plan: e.target.checked || undefined })} />
        {t("planRoot")}
      </label>}
      {(dependsOn.length > 0 || value.plan) && <p className="work-muted">{t(value.plan ? "planRootOn" : "planRootOff")}</p>}
      <details className="work-run-limits">
        <summary>{t("autoRun.limits.title")}</summary>
        <p className="work-muted">{t("autoRun.limits.hint", { countDefault: AUTO_RUN_LIMITS.maxFollowUps.defaultValue, minutes: AUTO_RUN_LIMITS.permissionWaitMinutes.defaultValue })}</p>
        {(["maxFollowUps", "permissionWaitMinutes"] as const).map((key) => {
          const { min, max } = AUTO_RUN_LIMITS[key];
          return <label key={key}>{t(`autoRun.limits.${key}`, { min, max })}
            <input type="number" min={min} max={max} step={1} value={value[key] ?? ""} placeholder={t("autoRun.limits.inherit")}
              onChange={(e) => onChange({ [key]: e.target.value === "" ? undefined : e.target.valueAsNumber })} />
          </label>;
        })}
      </details>
    </fieldset>
    {/* 되돌리기는 저장과 떨어진 왼쪽 끝에 두고, 변경이 없을 때도 자리를 지켜 저장 버튼이 움직이지 않게 한다.
        기존 업무의 편집 취소는 초안을 버리고 읽기 보기로 돌아가므로 늘 보인다. */}
    <div className="work-dialog-actions">
      <button type="button" className="pixel-btn" style={dirty || (!creating && onEdit) ? undefined : { visibility: "hidden" }} disabled={busy} onClick={onDiscard}>{t(creating ? "discardDraft" : onEdit ? "cancelEdit" : "revertChanges")}</button>
      <span className="work-dialog-spacer" />
      <button type="submit" className="pixel-btn primary" disabled={!canSave}>{t(creating ? "add" : "save")}</button>
    </div>
  </form>;
}

/** 기존 업무의 읽기 전용 보기: 상태·담당·실행 설정을 한 줄씩, 본문은 Markdown으로 그린다. */
function WorkView({ value, items, assigneeName, disabled, onEdit }: {
  value: WorkItemDraft; items: import("@shared/types").WorkItem[]; assigneeName: string; disabled: boolean; onEdit?(): void;
}) {
  const { t } = useTranslation("workpanels");
  const body = value.body.trim();
  const html = useMemo(() => body ? renderMarkdown(body) : "", [body]);
  const dependsOn = value.dependsOn ?? [];
  const repo = value.repo;
  const limits = [
    value.maxFollowUps !== undefined && t("view.maxFollowUps", { n: value.maxFollowUps }),
    value.permissionWaitMinutes !== undefined && t("view.permissionWait", { minutes: value.permissionWaitMinutes }),
  ].filter(Boolean).join(" · ");
  return <div className="work-view">
    <dl className="work-view-meta">
      <dt>{t("statusLabel")}</dt><dd className={`status-${value.status}`}><span className="work-status-chip">{t(`status.${value.status}`)}</span>{value.plan && <span className="work-status-chip work-plan-chip">{t("plan.chip")}</span>}</dd>
      <dt>{t("assignee")}</dt><dd>{assigneeName}</dd>
      {value.agent && <><dt>{t("view.agent")}</dt><dd>{workAgentLabel(value.agent)}</dd></>}
      {repo?.url && <><dt>{t("repo.title")}</dt><dd className="work-view-mono">{[repo.url, repo.subpath, repo.branch && `⎇ ${repo.branch}`, repo.worktree && t("view.worktree")].filter(Boolean).join(" · ")}</dd></>}
      {limits && <><dt>{t("autoRun.limits.title")}</dt><dd>{limits}</dd></>}
    </dl>
    {html ? <div className="work-view-body md-editor-preview" onClick={openMarkdownLink} dangerouslySetInnerHTML={{ __html: html }} />
      : <p className="work-muted work-view-empty">{t("view.noBody")}</p>}
    {dependsOn.length > 0 && <div className="work-view-deps">
      <span className="work-view-label">{t("dependsOn")}</span>
      <ul>{dependsOn.map((id) => {
        const other = items.find((item) => item.id === id);
        return <li key={id} className={other ? `status-${other.status}` : undefined}>
          {other && <span className="work-status-chip">{t(`status.${other.status}`)}</span>}
          <span className={other?.status === "done" ? "work-muted" : undefined}>{other ? workItemTitle(other) : t("missingWork")}</span>
        </li>;
      })}</ul>
      {value.plan && <p className="work-muted">{t("planRootOn")}</p>}
    </div>}
    {onEdit && <div className="work-dialog-actions">
      <span className="work-dialog-spacer" />
      <button type="button" className="pixel-btn work-edit-btn" disabled={disabled} onClick={onEdit}>{t("view.edit")}</button>
    </div>}
  </div>;
}

/** 다른 머신 캐릭터에게 맡길 때의 저장소. 그 머신이 알린 클론 목록에서 고르거나 주소를 넣는다. */
function RepoFields({ value, machine, onChange }: { value?: WorkRepo; machine: import("@shared/types").RemoteMachine; onChange(repo: WorkRepo | undefined): void }) {
  const { t } = useTranslation("workpanels");
  const id = useId();
  const repo = value ?? { url: "" };
  const set = (patch: Partial<WorkRepo>) => {
    const next: WorkRepo = { ...repo, ...patch };
    // 빈 값은 저장하지 않는다. 주소가 비면 저장소 없음(그 캐릭터의 시작 폴더)이다. 주소를 넣으면 등록부 key·저장소 없음 표시는 뗀다.
    for (const key of ["subpath", "branch"] as const) if (!next[key]?.trim()) delete next[key];
    if (!next.worktree) delete next.worktree;
    if (next.url?.trim()) { delete next.key; delete next.none; }
    onChange(next.url?.trim() || next.subpath || next.branch || next.worktree ? next : undefined);
  };
  const issue = repoIssue(value, machine);
  return <fieldset className="work-repo-fields">
    <legend>{t("repo.title")}</legend>
    <label>{t("repo.url")}<input list={id} value={repo.url ?? ""} placeholder={t("repo.urlPlaceholder")} spellCheck={false} onChange={(e) => set({ url: e.target.value })} /></label>
    <datalist id={id} aria-label={t("repo.known", { machine: machine.name })}>{machine.repos.map((url) => <option key={url} value={url} />)}</datalist>
    <label>{t("repo.subpath")}<input value={repo.subpath ?? ""} spellCheck={false} onChange={(e) => set({ subpath: e.target.value })} /></label>
    <label>{t("repo.branch")}<input value={repo.branch ?? ""} spellCheck={false} onChange={(e) => set({ branch: e.target.value })} /></label>
    <label className="work-plan-root-toggle"><input type="checkbox" checked={!!repo.worktree} onChange={(e) => set({ worktree: e.target.checked })} />{t("repo.worktree")}</label>
    <p className="work-muted">{t("repo.hint")}</p>
    {!machine.online && <p className="work-send-hint">{t("repo.offline", { machine: machine.name })}</p>}
    {issue === "link-repo-missing" && <p className="work-send-hint" role="alert">{t("repo.missing", { machine: machine.name })}</p>}
    {issue === "link-repo-invalid" && <p className="work-send-hint" role="alert">{t("sendErrors.repoInvalid")}</p>}
  </fieldset>;
}

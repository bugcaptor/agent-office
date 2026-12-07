import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { WorkStatus } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { useWorkItemStore, WORK_STATUS_ORDER } from "./workItemStore";
import { dependencyCandidates } from "./workDependencies";
import { WorkAgentFields } from "./WorkAgentFields";
import { AUTO_RUN_LIMITS, validWorkLimits } from "./autoRunLimits";
import { hasWorkContent, workItemTitle, type WorkItemDraft } from "./workItemDraft";
import { findRemote, useRemoteFloors } from "../link/remoteFloors";
import type { RepoEntry, WorkItem, WorkRepo } from "@shared/types";
import { renderMarkdown } from "../markdown/renderMarkdown";
import { openMarkdownLink } from "../discussion/DiscussionTranscript";
import { workAgentLabel } from "../profile/generate";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { defaultRepoEntry, repoOptionLabel, repoWorktreeDefault, workPlace, workRepoRef } from "../repoRegistry/workPlace";
import { inheritedRepo, normalizeWorkRepo } from "./workStart";

/** 다른 머신 보드를 고칠 때: 선행 후보는 그 보드 업무, 담당 후보는 그 머신 캐릭터(그 머신 id). 원격 배정 저장소 칸은 없다. */
export interface WorkEditorBoard {
  items: import("@shared/types").WorkItem[];
  agents: { id: string; name: string }[];
  /** 끊긴 머신(사본) — 입력과 저장을 막는다. */
  readOnly: boolean;
  /** 그 머신 앱이 시작할 때 담당을 받는다(`start` 조작) — 편집기에 담당 칸을 두지 않는다. 옛 앱이면 담당 칸을 둔다. */
  pickAtStart?: boolean;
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
  busy = busy || !!board?.readOnly;
  const dependsOn = value.dependsOn ?? [];
  const candidates = dependencyCandidates(itemId, dependsOn, items);
  const setDependsOn = (next: string[]) => onChange({ dependsOn: next.length ? next : undefined });
  // 새 업무는 저장소가 필수다(저장소 없음도 명시). 플랜 단계·큐 요청은 루트 저장소를 물려받으면 비워 둘 수 있다.
  // 저장소를 정하지 않은 옛 업무는 그대로 저장할 수 있다(홈에서 열린다). 한 번 정한 저장소는 비울 수 없다.
  const registry = useRepoRegistry((s) => s.repos);
  const inherited = board ? undefined : inheritedRepo({ ...value, id: itemId ?? "", repo: undefined } as WorkItem, items);
  const legacyUnset = !creating && !value.repo && !items.find((i) => i.id === itemId)?.repo;
  const repoOk = !!board || (value.repo ? !!normalizeWorkRepo(value.repo) : !!inherited || legacyUnset);
  const canSave = !busy && dirty && hasWorkContent(value) && validWorkLimits(value) && repoOk;
  const nameOf = (id: string | undefined) => !id ? undefined : agents[id]?.name ?? (findRemote(office, id) ? `${findRemote(office, id)!.character.name} · ${findRemote(office, id)!.machine.name}` : t("missingAgent"));
  if (viewing && !creating) {
    // 담당은 시작할 때 정한다: 진행 중이면 맡은 캐릭터, 아니면 지난 담당.
    const assignee = value.status === "in_progress" || board ? value.assigneeAgentId : undefined;
    const last = (value as Partial<WorkItem>).lastAssigneeAgentId ?? (value.status !== "in_progress" ? value.assigneeAgentId : undefined);
    const people = board ? { label: t("assignee"), name: nameOf(value.assigneeAgentId) ?? t("unassigned") }
      : assignee ? { label: t("assignee"), name: nameOf(assignee)! } : last ? { label: t("lastAssignee"), name: nameOf(last)! } : undefined;
    return <WorkView value={value} items={items} people={people} repoLine={board ? undefined : repoLabel(t, registry, value.repo, inherited)} disabled={busy} onEdit={onEdit} />;
  }
  return <form className="work-editor" onSubmit={(e) => { e.preventDefault(); if (canSave) onSave(); }}>
    <fieldset disabled={busy}>
      <label>{t("title")}<input value={value.title} maxLength={500} placeholder={workItemTitle({ title: "", body: value.body }) || t("titlePlaceholder")} onChange={(e) => onChange({ title: e.target.value })} /></label>
      <p className="work-muted">{t("titleHint")}</p>
      <label>{t("body")}<textarea value={value.body} rows={4} onChange={(e) => onChange({ body: e.target.value })} /></label>
      {/* 이 머신 업무는 저장소를 고르고 담당은 시작할 때 정한다. 다른 머신 보드도 그 머신 앱이 `start`를 받으면 시작할 때
          고른다(보드 화면의 시작 고르기). 옛 앱이면 담당 칸을 두고 그 담당으로 보낸다. */}
      {board ? !board.pickAtStart && <label>{t("assignee")}<select value={value.assigneeAgentId ?? ""} onChange={(e) => onChange({ assigneeAgentId: e.target.value || undefined })}>
        <option value="">{t("unassigned")}</option>
        {value.assigneeAgentId && !agents[value.assigneeAgentId] && <option value={value.assigneeAgentId}>{t("missingAgent")}</option>}
        {Object.values(agents).map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
      </select></label>
        : <WorkRepoSelect value={value.repo} inherited={inherited} legacy={legacyUnset} registry={registry} onChange={(repo) => onChange({ repo })} />}
      <WorkAgentFields value={value.agent} inherited={value.assigneeAgentId ? agents[value.assigneeAgentId]?.defaultAgent : undefined} hideEffective={!!board || !value.assigneeAgentId} onChange={(agent) => onChange({ agent })} />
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
function WorkView({ value, items, people, repoLine, disabled, onEdit }: {
  value: WorkItemDraft; items: import("@shared/types").WorkItem[];
  /** 담당(진행 중)·지난 담당 줄. 둘 다 없으면 줄을 감춘다. */
  people?: { label: string; name: string };
  /** 이 머신 업무의 저장소 줄(등록부 이름·저장소 없음·루트를 따름). 다른 머신 보드면 없다. */
  repoLine?: string;
  disabled: boolean; onEdit?(): void;
}) {
  const { t } = useTranslation("workpanels");
  const body = value.body.trim();
  const html = useMemo(() => body ? renderMarkdown(body) : "", [body]);
  const dependsOn = value.dependsOn ?? [];
  const repo = value.repo;
  const worktreeDefault = repoWorktreeDefault(useRepoRegistry((s) => s.repos), repo, useAppStore((s) => s.appSettings.workWorktreeDefault));
  // 워크트리 여부: 정했으면 그 값, 아니면 기본값(저장소 기본값 → 설정)임을 밝힌다(저장소 없음·저장소를 정하지 않은 업무는 표시하지 않는다).
  const worktreeText = repo && !repo.none
    ? repo.worktree === undefined ? t("view.worktreeDefault", { mode: t(worktreeDefault ? "view.worktree" : "view.direct") }) : t(repo.worktree ? "view.worktree" : "view.direct")
    : undefined;
  const limits = [
    value.maxFollowUps !== undefined && t("view.maxFollowUps", { n: value.maxFollowUps }),
    value.permissionWaitMinutes !== undefined && t("view.permissionWait", { minutes: value.permissionWaitMinutes }),
  ].filter(Boolean).join(" · ");
  return <div className="work-view">
    <dl className="work-view-meta">
      <dt>{t("statusLabel")}</dt><dd className={`status-${value.status}`}><span className="work-status-chip">{t(`status.${value.status}`)}</span>{value.plan && <span className="work-status-chip work-plan-chip">{t("plan.chip")}</span>}</dd>
      {repoLine !== undefined ? <><dt>{t("repo.title")}</dt><dd className="work-view-repo">{[repoLine, repo?.subpath, repo?.branch && `⎇ ${repo.branch}`, worktreeText].filter(Boolean).join(" · ")}</dd></>
        : repo?.url && <><dt>{t("repo.title")}</dt><dd className="work-view-mono">{[repo.url, repo.subpath, repo.branch && `⎇ ${repo.branch}`, worktreeText].filter(Boolean).join(" · ")}</dd></>}
      {people && <><dt>{people.label}</dt><dd>{people.name}</dd></>}
      {value.agent && <><dt>{t("view.agent")}</dt><dd>{workAgentLabel(value.agent)}</dd></>}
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

type TFn = (key: string, options?: Record<string, unknown>) => string;

/** 저장소 이름 줄: 등록부 이름, 저장소 없음, 이 머신 등록부에 없는 저장소(주소·key), 비었으면 물려받은 저장소. */
export function repoLabel(t: TFn, registry: readonly RepoEntry[], repo: WorkRepo | undefined, inherited?: WorkRepo): string {
  if (!repo) return inherited ? t("repo.inherits", { name: repoLabel(t, registry, inherited) }) : t("repo.unset");
  if (repo.none) return t("group.noRepo");
  const place = workPlace(registry, repo);
  if (place.kind === "dir") return repoOptionLabel(registry, place.repo);
  return t("repo.notRegistered", { name: repo.url || repo.key || "?" });
}

/** 등록된 체크아웃의 id, 저장소 없음, 또는 편집 중인 기존 값. */
const NONE_VALUE = "@none";
const KEEP_VALUE = "@keep";
const defaultValue = (key: string) => `@default:${key}`;

/**
 * 업무 저장소 칸: 등록부(위층부터) + 저장소 없음. 저장소를 고르면 하위 경로·브랜치·워크트리를 함께 정한다.
 * 플랜 단계·큐 요청은 비워 두면 루트 저장소를 따른다.
 */
function WorkRepoSelect({ value, inherited, legacy, registry, onChange }: {
  value?: WorkRepo; inherited?: WorkRepo;
  /** 저장소를 정하지 않은 채 저장된 옛 업무: 빈 값("정하지 않음, 홈")을 그대로 둘 수 있다. */
  legacy?: boolean;
  registry: readonly RepoEntry[]; onChange(repo: WorkRepo | undefined): void;
}) {
  const { t } = useTranslation("workpanels");
  const globalWorktree = useAppStore((s) => s.appSettings.workWorktreeDefault);
  const entries = [...registry].sort((a, b) => b.order - a.order);
  const defaults = entries.filter((r) => entries.some((other) => other.id !== r.id && other.key === r.key)
    && defaultRepoEntry(registry, r.key)?.id === r.id);
  const place = value && !value.none ? workPlace(registry, value) : undefined;
  const entry = place?.kind === "dir" ? place.repo : undefined;
  const followsDefault = entry && !value?.repoId && defaults.some((r) => r.id === entry.id);
  const selected = !value ? "" : value.none ? NONE_VALUE : !entry ? KEEP_VALUE : followsDefault ? defaultValue(entry.key) : entry.id;
  const pick = (next: string) => {
    if (next === "") onChange(undefined);
    else if (next === NONE_VALUE) onChange({ none: true });
    else {
      const picked = entries.find((r) => r.id === next);
      const preferred = defaults.find((r) => defaultValue(r.key) === next);
      const { subpath, branch, worktree } = value && !value.none ? value : {};
      if (picked) onChange({ ...workRepoRef(picked), subpath, branch, worktree });
      else if (preferred) onChange({ key: preferred.key, subpath, branch, worktree });
    }
  };
  const set = (patch: Partial<WorkRepo>) => {
    if (!value || value.none) return;
    const next: WorkRepo = { ...value, ...patch };
    if (!next.subpath) delete next.subpath;
    if (!next.branch) delete next.branch;
    if (next.worktree === undefined) delete next.worktree;
    onChange(next);
  };
  const missing = !value && !inherited && !legacy;
  return <fieldset className="work-repo-fields work-repo-select work-plain-fieldset">
    <label><span className="form-label-text">{t("repo.pick")}</span><select value={selected} aria-label={t("repo.pick")} aria-invalid={missing || undefined} onChange={(e) => pick(e.target.value)}>
      {(missing || inherited || legacy) && <option value="">{inherited ? t("repo.inherits", { name: repoLabel(t, registry, inherited) }) : legacy ? t("repo.unset") : t("repo.choose")}</option>}
      {defaults.map((r) => <option key={defaultValue(r.key)} value={defaultValue(r.key)}>{t("repo.defaultCheckout", { name: repoOptionLabel(registry, r) })}</option>)}
      {entries.map((r) => <option key={r.id} value={r.id}>{repoOptionLabel(registry, r)}</option>)}
      <option value={NONE_VALUE}>{t("group.noRepo")}</option>
      {selected === KEEP_VALUE && <option value={KEEP_VALUE}>{repoLabel(t, registry, value)}</option>}
    </select></label>
    {missing && <p className="work-send-hint" role="alert">{t(entries.length ? "repo.required" : "repo.requiredEmpty")}</p>}
    {value?.none && <p className="work-muted">{t("repo.noneHint")}</p>}
    {selected === KEEP_VALUE && !entry && <p className="work-send-hint">{t("repo.notRegisteredHint")}</p>}
    {value && !value.none && <>
      <label>{t("repo.subpath")}<input value={value.subpath ?? ""} spellCheck={false} onChange={(e) => set({ subpath: e.target.value })} /></label>
      <label>{t("repo.branch")}<input value={value.branch ?? ""} spellCheck={false} onChange={(e) => set({ branch: e.target.value })} /></label>
      <label>{t("repo.worktreeMode")}<select value={value.worktree === undefined ? "" : value.worktree ? "on" : "off"}
        onChange={(e) => set({ worktree: e.target.value === "" ? undefined : e.target.value === "on" })}>
        <option value="">{t("repo.worktreeFollow", { mode: t(repoWorktreeDefault(registry, value, globalWorktree) ? "repo.worktreeOn" : "repo.worktreeOff") })}</option>
        <option value="on">{t("repo.worktreeOn")}</option>
        <option value="off">{t("repo.worktreeOff")}</option>
      </select></label>
    </>}
  </fieldset>;
}

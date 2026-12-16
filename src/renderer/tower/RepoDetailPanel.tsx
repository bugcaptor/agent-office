import { checkoutForSession, repoOptionLabel, workRepoRef } from "../repoRegistry/workPlace";
// src/renderer/tower/RepoDetailPanel.tsx
//
// 오른쪽 패널 저장소 탭: 타워 층 간판을 누르면 그 저장소 상세를 보인다. 웹 저장소 탭 상세와 같은 구역이다 — 머리(이름·
// 폴더 메모·경로·브랜치, 저장소로 시작·새 업무·메모), 일하는 중, 업무(할 일·진행 중·검토·최근 완료), 메모·기록·변경·워크트리 탭.
// 메모 탭은 메모 창과 같은 편집판(`RepoMemoBoard`)이라 여기서 바로 컨텍스트·항목을 더하고 고치고 지운다.
// 고른 저장소가 없으면 등록된 저장소 목록과 "＋ 저장소 추가"를 보인다(저장소를 더하고 빼는 곳을 찾기 쉽게). 상세 머리의
// "등록부에서 빼기"는 설정 → 저장소의 빼기와 같다(끝나지 않은 업무가 쓰면 경고, 폴더는 그대로).
// 업무·일하는 캐릭터는 렌더러 스토어로, 메모 목차·스크립트 수·최근 세션·git은 IPC `repo_detail_extra`로 받는다.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { RepoDetailExtra, RepoRef, WorkItem, WorkStatus } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { officeBus } from "../ipc/sessionBridge";
import { useAppStore } from "../store/appStore";
import { pendingAgentIds } from "../store/selectors";
import { pickAndAddRepo, useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { RepoFolderMissing, RepoNoteInput } from "../repoRegistry/RepoNote";
import { repoUsage } from "../repoRegistry/repoRegistryTabModel";
import { compareWorkOrder, useWorkItemStore } from "../workpanels/workItemStore";
import { usePanelLayoutStore } from "../workpanels/panelLayoutStore";
import { openRepoTerminalWithPicker, startRepoWithPicker } from "../workpanels/startActions";
import { requestNewWork } from "../workpanels/newWorkRequest";
import { workItemTitle } from "../workpanels/workItemDraft";
import { AgentFace } from "../workpanels/AgentFace";
import { useSessionLogStore } from "../sessionlog/sessionLogStore";
import { HOME_REPO, openRepoDetail, useRightPanel } from "./rightPanelStore";
import { itemRepoKey } from "./towerSnapshot";
import { RepoWorktreesTab } from "./RepoWorktreesTab";
import { RepoMemoBoard } from "../repoMemo/RepoMemoBoard";
import { clearRepoTerminalError, useRepoTerminalStore } from "../repoTerminal/repoTerminalStore";

const OPEN_STATUSES: WorkStatus[] = ["in_progress", "todo", "review"];
const DONE_RECENT = 5;
/** 메모 탭이 보이는 동안 새로 받는 간격(창보다 느슨하게). */
const MEMO_POLL_MS = 5000;

type SubTab = "memo" | "history" | "changes" | "worktrees";

/** 업무 패널에서 그 업무를 고르고 보이게 한다(묶음을 펴고 스크롤). */
function revealWorkItem(id: string): void {
  usePanelLayoutStore.getState().update("left", { collapsed: false });
  useWorkItemStore.getState().select(id);
  requestAnimationFrame(() => {
    const card = document.getElementById(`work-item-${id}`);
    for (let group = card?.closest("details"); group; group = group.parentElement?.closest("details")) group.open = true;
    card?.scrollIntoView({ block: "nearest" });
  });
}

/** 고른 저장소가 없을 때: 등록된 저장소(위층부터)와 더하기·관리. */
function RepoListView({ hint }: { hint: string }) {
  const { t } = useTranslation("workpanels");
  const registry = useRepoRegistry((s) => s.repos);
  const top = [...registry].sort((a, b) => b.order - a.order);
  return <section className="repo-detail repo-detail-index">
    <p className="work-muted repo-detail-hint">{hint}</p>
    <div className="repo-detail-actions">
      <button type="button" className="pixel-btn repo-add-btn" onClick={() => void pickAndAddRepo().then((e) => { if (e) openRepoDetail(e.id); })}>＋ {t("repoDetail.add")}</button>
      <button type="button" className="pixel-btn" onClick={() => useAppStore.getState().openModal({ kind: "settings", initialTab: "repos" })}>{t("repoDetail.manage")}</button>
    </div>
    <RegistryError />
    <h3 className="repo-detail-h">{t("repoDetail.listTitle")}</h3>
    {!top.length && <p className="work-muted">{t("repoDetail.emptyRegistry")}</p>}
    {top.length > 0 && <ul className="repo-detail-tasks">{top.map((r) => <li key={r.id} className="repo-detail-index-row">
      <button type="button" className="repo-detail-task" title={r.path} onClick={() => openRepoDetail(r.id)}>{repoOptionLabel(registry, r)}</button>
      <button type="button" className="pixel-btn repo-detail-index-term" disabled={r.folderMissing} aria-label={t("group.terminal", { name: r.name })} title={t("group.terminal", { name: r.name })}
        onClick={() => void openRepoTerminalWithPicker(r.id)}>›_</button>
    </li>)}</ul>}
  </section>;
}

/** 등록부를 바꾸다 실패한 이유(설정 → 저장소와 같은 문구). */
function RegistryError() {
  const { t } = useTranslation("settings");
  const error = useRepoRegistry((s) => s.error);
  if (!error) return null;
  return <p className="settings-error" role="alert">{t(`repos.errors.${error}`, { defaultValue: t("repos.errors.other", { error }) })}</p>;
}

export function RepoDetailPanel({ repoId }: { repoId: string | null }) {
  const { t } = useTranslation("workpanels");
  const registry = useRepoRegistry((s) => s.repos);
  const items = useWorkItemStore((s) => s.items);
  const agentOrder = useAppStore((s) => s.agentOrder);
  const agents = useAppStore((s) => s.agents);
  const sessions = useAppStore((s) => s.sessions);
  const timeTracking = useAppStore((s) => s.timeTracking);
  const notifications = useAppStore((s) => s.notifications);
  const [sub, setSub] = useState<SubTab>("memo");
  const [extra, setExtra] = useState<{ id: string; data: RepoDetailExtra | null; error: boolean } | null>(null);
  const [reload, setReload] = useState(0);
  const [removing, setRemoving] = useState(false);
  const terminalError = useRepoTerminalStore((s) => s.error);
  const home = repoId === HOME_REPO;
  const entry = repoId && !home ? registry.find((r) => r.id === repoId) : undefined;

  useEffect(() => {
    if (!entry) return;
    let cancelled = false;
    setExtra((cur) => (cur?.id === entry.id ? cur : { id: entry.id, data: null, error: false }));
    tauriApi.repoDetailExtra(entry.id)
      .then((data) => { if (!cancelled) setExtra({ id: entry.id, data, error: false }); })
      .catch((err) => {
        console.warn("repo-detail: load failed", err);
        if (!cancelled) setExtra({ id: entry.id, data: null, error: true });
      });
    return () => { cancelled = true; };
  }, [entry?.id, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!repoId) return <RepoListView hint={t("repoDetail.pickHint")} />;
  if (!home && !entry) return <RepoListView hint={t("repoDetail.missing")} />;

  const key = entry ? entry.id : "";
  const pending = pendingAgentIds(notifications);
  const workers = agentOrder.filter((id) => {
    const s = sessions[id];
    if (!agents[id] || !s || (s.status !== "running" && s.status !== "starting")) return false;
    return home ? s.home === true || !s.repoKey : !s.home && checkoutForSession(registry, s)?.id === entry?.id;
  });
  const mine = items.filter((item) => itemRepoKey(item, items, registry) === key);
  const byStatus = (status: WorkStatus) => mine.filter((i) => i.status === status && !i.scheduledFrom).sort(compareWorkOrder);
  const done = mine.filter((i) => i.status === "done").sort((a, b) => b.updatedAt - a.updatedAt).slice(0, DONE_RECENT);
  const name = entry?.name ?? t("group.noRepo");
  const data = extra?.id === entry?.id ? extra?.data : null;
  const git = data?.git;

  const taskList = (list: WorkItem[]) => <ul className="repo-detail-tasks">{list.map((item) => <li key={item.id}>
    <button type="button" className="repo-detail-task" onClick={() => revealWorkItem(item.id)}>{workItemTitle(item)}</button>
  </li>)}</ul>;

  const memoRepo: RepoRef | null = entry && entry.kind !== "folder" ? { key: entry.key, name: entry.name, kind: entry.kind === "remote" ? "remote" : "local" } : null;
  const usage = entry ? repoUsage(entry, registry, items) : null;
  const remove = async () => {
    if (!entry) return;
    setRemoving(false);
    if (await useRepoRegistry.getState().remove(entry.id)) useRightPanel.setState({ repoId: null });
  };

  return <section className="repo-detail" aria-label={name}>
    <button type="button" className="pixel-btn repo-detail-back" onClick={() => useRightPanel.setState({ repoId: null })}>← {t("repoDetail.back")}</button>
    <header className="repo-detail-head">
      <strong title={entry?.path}>{name}</strong>
      {entry && <RepoNoteInput key={entry.id} repo={entry} />}
      {entry?.remoteUrl && <small className="work-muted">{entry.remoteUrl}</small>}
      {entry && <small className="work-muted" title={entry.path}>{entry.path}</small>}
      {entry && <RepoFolderMissing repo={entry} />}
      {git && <small className="repo-detail-branch">⎇ {git.branch ?? "?"}{git.ahead ? ` ↑${git.ahead}` : ""}{git.behind ? ` ↓${git.behind}` : ""}{git.changeCount ? ` · ±${git.changeCount}` : ""}</small>}
      {home && <small className="work-muted">{t("repoDetail.home")}</small>}
      <div className="repo-detail-actions">
        {entry && <button type="button" className="pixel-btn" disabled={entry.folderMissing} onClick={() => void startRepoWithPicker(entry.id)}>▶ {t("repoDetail.start")}</button>}
        {entry && <button type="button" className="pixel-btn repo-terminal-btn" disabled={entry.folderMissing} title={t("repoDetail.terminalTitle")}
          onClick={() => void openRepoTerminalWithPicker(entry.id)}>›_ {t("repoDetail.terminal")}</button>}
        <button type="button" className="pixel-btn" onClick={() => requestNewWork(entry ? workRepoRef(entry) : { none: true })}>＋ {t("repoDetail.newWork")}</button>
        {memoRepo && <button type="button" className="pixel-btn" aria-label={t("repoDetail.memo")} title={t("repoDetail.memo")}
          onClick={() => useAppStore.getState().openModal({ kind: "repo-memo", repo: memoRepo })}>📝</button>}
        {entry && <button type="button" className="pixel-btn" aria-label={t("repoDetail.refresh")} title={t("repoDetail.refresh")} onClick={() => setReload((n) => n + 1)}>↻</button>}
        {entry && <button type="button" className="pixel-btn danger repo-remove-btn" aria-expanded={removing} onClick={() => setRemoving(!removing)}>{t("repoDetail.remove")}</button>}
      </div>
      {entry && removing && <div className="repo-registry-confirm" role="alertdialog" aria-label={t("repoDetail.remove")}>
        <p>{t("repoDetail.removeBody", { name: entry.name })}</p>
        {usage && usage.open > 0 && <p className="settings-error">{t("settings:repos.removeInUse", { count: usage.open })}</p>}
        <div className="dialog-actions">
          <button type="button" className="pixel-btn" autoFocus onClick={() => setRemoving(false)}>{t("settings:repos.cancel")}</button>
          <button type="button" className="pixel-btn danger" onClick={() => void remove()}>{t("settings:repos.removeConfirm")}</button>
        </div>
      </div>}
      <RegistryError />
      {terminalError && <p className="settings-error repo-terminal-error" role="alert">
        <span>{t("repoDetail.terminalError", { error: terminalError })}</span>
        <button type="button" className="pixel-btn" aria-label={t("collapseWork")} onClick={clearRepoTerminalError}>×</button>
      </p>}
      {data && data.scripts.total > 0 && <small className="work-muted">{t("repoDetail.scripts", { enabled: data.scripts.enabled, total: data.scripts.total })}</small>}
    </header>

    <h3 className="repo-detail-h">{t("repoDetail.working")}</h3>
    {!workers.length && <p className="work-muted">{t("repoDetail.nobody")}</p>}
    {workers.length > 0 && <ul className="repo-detail-workers">{workers.map((id) => {
      const phase = pending.has(id) || timeTracking[id]?.phase === "waiting" ? "waiting" : timeTracking[id]?.phase === "working" ? "working" : sessions[id]?.status === "starting" ? "starting" : null;
      const agentName = agents[id]?.name ?? id;
      return <li key={id}><button type="button" className={`work-working-row ${phase ?? "idle"}`} title={t("openTerminalOf", { name: agentName })} onClick={() => officeBus.emitAgentClicked(id)}>
        <span className="work-group-face"><AgentFace agentId={id} /></span>
        <span className="work-working-text"><strong>{agentName}</strong><small>{phase ? t(`working.phase.${phase}`) : t("repoDetail.idle")}</small></span>
      </button></li>;
    })}</ul>}

    <h3 className="repo-detail-h">{t("repoDetail.tasks")}</h3>
    {!mine.length && <p className="work-muted">{t("repoDetail.noTasks")}</p>}
    {OPEN_STATUSES.map((status) => {
      const list = byStatus(status);
      if (!list.length) return null;
      return <div key={status} className={`repo-detail-column ${status}`}><small>{t(`status.${status}`)} {list.length}</small>{taskList(list)}</div>;
    })}
    {done.length > 0 && <div className="repo-detail-column done"><small>{t("repoDetail.doneRecent")}</small>{taskList(done)}</div>}

    {entry && <>
      <div className="right-panel-tabs repo-detail-tabs" role="tablist">
        {(["memo", "history", "changes", "worktrees"] as const).map((tab) => <button key={tab} type="button" role="tab" aria-selected={sub === tab} className={`pixel-btn${sub === tab ? " active" : ""}`} onClick={() => setSub(tab)}>
          {t(tab === "memo" ? "repoDetail.tabMemo" : tab === "history" ? "repoDetail.tabHistory" : tab === "changes" ? "repoDetail.tabChanges" : "repoDetail.tabWorktrees")}</button>)}
      </div>
      {sub === "worktrees" && <RepoWorktreesTab key={`${entry.id}:${reload}`} repoId={entry.id} onReveal={revealWorkItem} />}
      {sub === "memo" && (memoRepo ? <RepoMemoBoard key={memoRepo.key} repo={memoRepo} pollMs={MEMO_POLL_MS} compact />
        : <p className="work-muted">{t("repoDetail.memoNone")}</p>)}
      {sub !== "worktrees" && sub !== "memo" && extra?.error && <p role="alert">{t("repoDetail.loadError")}</p>}
      {sub !== "worktrees" && sub !== "memo" && !data && !extra?.error && <p className="work-muted">{t("repoDetail.loading")}</p>}
      {data && sub === "history" && (!data.sessions.length ? <p className="work-muted">{t("repoDetail.noSessions")}</p>
        : <ul className="repo-detail-list">{data.sessions.map((s) => <li key={`${s.agentId}-${s.sessionId}`}>
          <button type="button" className="repo-detail-task" onClick={() => useSessionLogStore.getState().open(s.agentId, s.name)}>
            <strong>{s.name}</strong> <small>{new Date(s.modifiedAt).toLocaleString()}</small></button></li>)}</ul>)}
      {data && sub === "changes" && (!git ? <p className="work-muted">{t("repoDetail.noGit")}</p> : <>
        {!git.changeCount ? <p className="work-muted">{t("repoDetail.clean")}</p> : <>
          <small>{t("repoDetail.changes", { count: git.changeCount })}</small>
          <ul className="repo-detail-list repo-detail-changes">{git.changes.map((c) => <li key={c.path}><code>{(c.xy ?? c.status).trim() || "?"}</code> {c.path}</li>)}</ul>
        </>}
        {git.commits.length > 0 && <><small>{t("repoDetail.commits")}</small>
          <ul className="repo-detail-list">{git.commits.map((c) => <li key={c.hash}><code>{c.hash}</code> {c.subject}</li>)}</ul></>}
      </>)}
    </>}
  </section>;
}

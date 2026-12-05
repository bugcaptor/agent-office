// src/renderer/tower/RepoDetailPanel.tsx
//
// 오른쪽 패널 저장소 탭: 타워 층 간판을 누르면 그 저장소 상세를 보인다. 웹 저장소 탭 상세와 같은 구역이다 — 머리(이름·
// 경로·브랜치, 저장소로 시작·새 업무·메모), 일하는 중, 업무(할 일·진행 중·검토·최근 완료), 메모·기록·변경 탭.
// 업무·일하는 캐릭터는 렌더러 스토어로, 메모 목차·스크립트 수·최근 세션·git은 IPC `repo_detail_extra`로 받는다.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { RepoDetailExtra, WorkItem, WorkStatus } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { officeBus } from "../ipc/sessionBridge";
import { useAppStore } from "../store/appStore";
import { pendingAgentIds } from "../store/selectors";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { useWorkItemStore } from "../workpanels/workItemStore";
import { usePanelLayoutStore } from "../workpanels/panelLayoutStore";
import { startRepoWithPicker } from "../workpanels/startActions";
import { requestNewWork } from "../workpanels/newWorkRequest";
import { workItemTitle } from "../workpanels/workItemDraft";
import { AgentFace } from "../workpanels/AgentFace";
import { useSessionLogStore } from "../sessionlog/sessionLogStore";
import { HOME_REPO } from "./rightPanelStore";
import { itemRepoKey } from "./towerSnapshot";

const OPEN_STATUSES: WorkStatus[] = ["in_progress", "todo", "review"];
const DONE_RECENT = 5;

type SubTab = "memo" | "history" | "changes";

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

  if (!repoId) return <p className="work-muted repo-detail-hint">{t("repoDetail.pickHint")}</p>;
  if (!home && !entry) return <p className="work-muted repo-detail-hint">{t("repoDetail.missing")}</p>;

  const key = entry?.key ?? "";
  const pending = pendingAgentIds(notifications);
  const workers = agentOrder.filter((id) => {
    const s = sessions[id];
    if (!agents[id] || !s || (s.status !== "running" && s.status !== "starting")) return false;
    return home ? s.home === true || !s.repoKey : !s.home && s.repoKey === key;
  });
  const mine = items.filter((item) => itemRepoKey(item, items, registry) === key);
  const byStatus = (status: WorkStatus) => mine.filter((i) => i.status === status && !i.scheduledFrom).sort((a, b) => a.order - b.order);
  const done = mine.filter((i) => i.status === "done").sort((a, b) => b.updatedAt - a.updatedAt).slice(0, DONE_RECENT);
  const name = entry?.name ?? t("group.noRepo");
  const data = extra?.id === entry?.id ? extra?.data : null;
  const git = data?.git;

  const taskList = (list: WorkItem[]) => <ul className="repo-detail-tasks">{list.map((item) => <li key={item.id}>
    <button type="button" className="repo-detail-task" onClick={() => revealWorkItem(item.id)}>{workItemTitle(item)}</button>
  </li>)}</ul>;

  return <section className="repo-detail" aria-label={name}>
    <header className="repo-detail-head">
      <strong title={entry?.path}>{name}</strong>
      {entry?.remoteUrl && <small className="work-muted">{entry.remoteUrl}</small>}
      {entry && <small className="work-muted" title={entry.path}>{entry.path}</small>}
      {git && <small className="repo-detail-branch">⎇ {git.branch ?? "?"}{git.ahead ? ` ↑${git.ahead}` : ""}{git.behind ? ` ↓${git.behind}` : ""}{git.changeCount ? ` · ±${git.changeCount}` : ""}</small>}
      {home && <small className="work-muted">{t("repoDetail.home")}</small>}
      <div className="repo-detail-actions">
        {entry && <button type="button" className="pixel-btn" onClick={() => void startRepoWithPicker(entry.id)}>▶ {t("repoDetail.start")}</button>}
        <button type="button" className="pixel-btn" onClick={() => requestNewWork(entry ? { key: entry.key } : { none: true })}>＋ {t("repoDetail.newWork")}</button>
        {entry && entry.kind !== "folder" && <button type="button" className="pixel-btn" aria-label={t("repoDetail.memo")} title={t("repoDetail.memo")}
          onClick={() => useAppStore.getState().openModal({ kind: "repo-memo", repo: { key: entry.key, name: entry.name, kind: entry.kind === "remote" ? "remote" : "local" } })}>📝</button>}
        {entry && <button type="button" className="pixel-btn" aria-label={t("repoDetail.refresh")} title={t("repoDetail.refresh")} onClick={() => setReload((n) => n + 1)}>↻</button>}
      </div>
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
        {(["memo", "history", "changes"] as const).map((tab) => <button key={tab} type="button" role="tab" aria-selected={sub === tab} className={`pixel-btn${sub === tab ? " active" : ""}`} onClick={() => setSub(tab)}>
          {t(tab === "memo" ? "repoDetail.tabMemo" : tab === "history" ? "repoDetail.tabHistory" : "repoDetail.tabChanges")}</button>)}
      </div>
      {extra?.error && <p role="alert">{t("repoDetail.loadError")}</p>}
      {!data && !extra?.error && <p className="work-muted">{t("repoDetail.loading")}</p>}
      {data && sub === "memo" && (!data.memo.enabled ? <p className="work-muted">{t("repoDetail.memoOff")}</p>
        : !data.memo.available ? <p className="work-muted">{t("repoDetail.memoNone")}</p>
          : !data.memo.entries.length ? <p className="work-muted">{t("repoDetail.memoEmpty")}</p>
            : <ul className="repo-detail-list">{data.memo.entries.map((m) => <li key={m.id}><strong>{m.title}</strong>{m.summary && <small>{m.summary}</small>}</li>)}</ul>)}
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

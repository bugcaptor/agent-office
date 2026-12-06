// 업무 패널: 다른 머신의 업무 보드(머신 연동 호스트). 이 머신 보드와 따로 노는 `link/remoteBoard.ts` 스토어를 쓰고,
// 조작은 모두 `link_board_op`로 그 머신에 보낸다 — 보내기·자동 진행·예약도 그 머신 렌더러가 돈다. 끊긴 머신은
// 마지막 사본을 읽기 전용 띠와 함께 보이고 편집을 막는다. 옛 앱이면 업데이트 안내만 보인다.
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { RemoteBoard, RemoteBoardOp, RepoRef, WorkItem, WorkStatus } from "@shared/types";
import { REMOTE_BOARD_ERRORS } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { formatRelativeTime } from "../shared/relativeTime";
import { formatLocalMinute } from "../shared/localDateTime";
import { useRemoteFloors } from "../link/remoteFloors";
import { BOARD_POLL_MS, boardItems, defaultRemotePick, editPatch, refreshRemoteBoard, remoteBoardOp, remotePickState, setAllDone, useRemoteBoard } from "../link/remoteBoard";
import { WORK_STATUS_ORDER } from "./workItemStore";
import { WorkDialog } from "./WorkDialog";
import { WorkEditor, type WorkEditorBoard } from "./WorkEditor";
import { EMPTY_WORK_DRAFT, hasWorkContent, hasWorkDraftChanges, workItemTitle, type WorkItemDraft } from "./workItemDraft";
import { validWorkLimits } from "./autoRunLimits";
import { dependentCount, pendingPrerequisites } from "./workDependencies";
import { planLayout, planMemberRuns } from "./workPlans";
import { runSteps, planItems } from "./autoRun";
import { pauseText } from "./AutoRunSection";
import { WorkScheduleSection } from "./WorkScheduleSection";
import { isRecurring, scheduleTemplateOf } from "./workSchedule";
import { codeText } from "./sendErrorText";
import { useWorkGroupStore } from "./panelLayoutStore";
import { groupByRepo, NO_REPO, REPO_FOLD } from "./repoGroups";

type TFn = (key: string, options?: Record<string, unknown>) => string;

/** 원격 보드 조작 오류 → 문장. 그 머신의 검증 코드(work-send-*·auto-run-* 등)는 이 머신 문구를 그대로 쓴다. */
export function boardErrorText(t: TFn, code: string, machine: string): string {
  const head = code.split(":")[0].trim();
  switch (head) {
    case REMOTE_BOARD_ERRORS.offline: return t("board.errors.offline", { machine });
    case REMOTE_BOARD_ERRORS.unsupported: return t("board.oldApp", { machine });
    case REMOTE_BOARD_ERRORS.unknownDevice: return t("board.errors.unknownDevice");
    case "link-device-offline": return t("board.errors.lost", { machine });
    case "human-input-pending": return t("board.errors.humanInput");
    case "task-not-found": return t("board.errors.notFound");
    case "unknown-agent": return t("board.errors.unknownAgent");
    case "empty": return t("board.errors.empty");
  }
  const text = codeText(t, head);
  return text === head ? t("board.errors.generic", { error: code }) : text;
}

/** 다른 머신 보드 폴링: 고른 동안 바로 한 번, 그다음 `BOARD_POLL_MS`마다, 그 머신이 붙고 끊길 때도 읽는다. */
function useBoardPolling(deviceId: string, online: boolean | undefined) {
  useEffect(() => {
    void refreshRemoteBoard(deviceId);
    const timer = setInterval(() => { if (document.visibilityState !== "hidden") void refreshRemoteBoard(deviceId); }, BOARD_POLL_MS);
    return () => clearInterval(timer);
  }, [deviceId, online]);
}

export function RemoteBoardView({ deviceId }: { deviceId: string }) {
  const { t } = useTranslation("workpanels");
  const machine = useRemoteFloors((s) => s.office.machines.find((m) => m.deviceId === deviceId));
  const entry = useRemoteBoard((s) => s.boards[deviceId]);
  const busy = useRemoteBoard((s) => s.busy);
  const allDone = useRemoteBoard((s) => s.allDone);
  const collapsed = useWorkGroupStore((s) => s.collapsed);
  const setCollapsed = useWorkGroupStore((s) => s.setCollapsed);
  const openModal = useAppStore((s) => s.openModal);
  useBoardPolling(deviceId, machine?.online);
  // 옛 앱이면 들고 있던 사본도 보이지 않는다(업데이트 안내만).
  const board: RemoteBoard | undefined = entry?.error === REMOTE_BOARD_ERRORS.unsupported ? undefined : entry?.board;
  const name = board?.machine.name || machine?.name || deviceId;
  const items = useMemo(() => boardItems(board), [board]);
  // 읽기에 실패했으면 들고 있던 사본도 읽기 전용이다(웹 업무 탭과 같다).
  const readOnly = !board || board.readOnly || !!entry?.error;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState<WorkItemDraft | null>(null);
  const [edits, setEdits] = useState<Record<string, Partial<WorkItemDraft>>>({});
  const [deleting, setDeleting] = useState<WorkItem | null>(null);
  const [restart, setRestart] = useState<{ item: WorkItem; agentId?: string } | null>(null);
  // 시작할 때 고른 그 머신 캐릭터(업무별). 그 머신 앱이 `start`를 받을 때만 쓴다.
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [opError, setOpError] = useState<{ id: string; text: string } | null>(null);
  const [guard, setGuard] = useState(true);
  const [openDoneRuns, setOpenDoneRuns] = useState<Record<string, boolean>>({});
  // 보드를 바꾸면 열린 팝업·초안을 닫는다(다른 머신 업무다).
  useEffect(() => { setSelectedId(null); setCreating(null); setEdits({}); setOpError(null); setPicks({}); setOpenDoneRuns({}); }, [deviceId]);
  const clearEdit = (id: string) => setEdits((current) => { const next = { ...current }; delete next[id]; return next; });
  // 기존 업무는 읽기 전용으로 열고, 수정을 누른 업무만 편집기로 연다(다시 열면 읽기 보기). 저장 안 한 초안이 있으면 바로 편집기다.
  const [editingId, setEditingId] = useState<string | null>(null);
  useEffect(() => setEditingId(null), [selectedId]);
  const agents = board?.agents ?? [];
  const agentName = (id: string) => agents.find((a) => a.id === id)?.name;
  // 새 앱은 시작할 때 담당을 받는다(`start`). 옛 앱은 편집기 담당 칸 + `send`.
  const canStart = !!board?.ops?.includes("start");
  const editorBoard: WorkEditorBoard = { items, agents: agents.map((a) => ({ id: a.id, name: a.name })), readOnly, pickAtStart: canStart };
  const chars = machine?.characters ?? [];
  const pickOf = (item: WorkItem) => (picks[item.id] && chars.some((c) => c.agentId === picks[item.id]) ? picks[item.id] : defaultRemotePick(item, chars));
  // 그 머신 캐릭터의 저장소(명단 `repo`). 업무에 정한 저장소(repoRef)가 먼저다.
  const charRepo = (agentId?: string): RepoRef | undefined => agentId ? machine?.characters.find((c) => c.agentId === agentId)?.repo ?? undefined : undefined;
  const taskRow = (id: string) => board ? [...board.open, ...board.done].find((r) => r.id === id) : undefined;
  const repoOf = (item: WorkItem): RepoRef | undefined => taskRow(item.id)?.repoRef ?? charRepo(item.assigneeAgentId);

  const run = async (op: RemoteBoardOp, after?: () => void): Promise<boolean> => {
    setOpError(null);
    const r = await remoteBoardOp(deviceId, op);
    if (r.ok) { after?.(); return true; }
    if ((op.op === "send" || op.op === "start") && !op.restart && (r.error.startsWith("restart-required") || r.error.startsWith("work-send-restart-required"))) {
      const item = items.find((i) => i.id === op.id);
      if (item) setRestart({ item, agentId: op.op === "start" ? op.agentId : undefined });
      return false;
    }
    setOpError({ id: op.op === "create" ? "create" : op.id, text: boardErrorText(t, r.error, name) });
    return false;
  };

  const band = () => {
    if (!entry) return <p className="work-muted">{t("board.loading")}</p>;
    if (entry.error === REMOTE_BOARD_ERRORS.unsupported) return <div className="work-board-band old" role="status">{t("board.oldApp", { machine: name })}</div>;
    if (entry.error) return <div className="work-board-band bad" role="status">{t("board.failed", { machine: name, error: boardErrorText(t, entry.error, name) })}</div>;
    if (board?.readOnly) {
      const when = board.syncedAt ? t("board.copyAgo", { time: formatRelativeTime(board.syncedAt) }) : t("board.noCopy");
      return <div className="work-board-band ro" role="status"><strong>{t("board.roBand", { machine: name, when })}</strong> <span>{t("board.roHint")}</span></div>;
    }
    return <p className="work-muted work-board-note">{t("board.runsThere", { machine: name })}</p>;
  };

  const card = (item: WorkItem, role?: { plan?: { done: number; total: number; expanded: boolean; toggle?: () => void }; member?: boolean }) => {
    const waitingOn = item.status === "done" ? [] : pendingPrerequisites(item, items);
    const dependents = dependentCount(item.id, items);
    const plan = role?.plan;
    const ar = item.autoRun;
    const dirty = hasWorkDraftChanges(item, edits[item.id] ?? {});
    const startable = plan && (!ar || ar.state === "finished");
    const heading = <button className="work-card-heading" draggable={!readOnly} onDragStart={(e) => e.dataTransfer.setData("application/x-agent-office-remote-work", item.id)}
      aria-haspopup="dialog" aria-expanded={selectedId === item.id} onClick={() => { setSelectedId(item.id); setCreating(null); }}>
      <span>{plan && <span className="work-status-chip work-plan-chip">{t("plan.chip")}</span>}
        {(!plan || item.status !== "todo") && <span className="work-status-chip">{t(`status.${item.status}`)}</span>}
        <strong className={!item.title.trim() ? "work-title-derived" : undefined}>{workItemTitle(item)}</strong>{dirty && <small>{t("unsavedChanges")}</small>}
        {ar && <small className={`work-auto-chip ${ar.state}`}>{t(ar.state === "paused" && ar.pauseReason === "usage-wait" ? "autoRun.chip.usageWait"
          : ar.state === "paused" && ar.pauseReason === "link-offline" ? "autoRun.chip.linkWait"
          : ar.state === "paused" && ar.pauseReason === "job-wait" ? "autoRun.chip.jobWait" : `autoRun.chip.${ar.state}`)}</small>}
        {item.schedule && <small className={`work-schedule-chip${item.schedule.enabled ? "" : " off"}`}>{item.schedule.enabled && item.schedule.nextAt !== undefined
          ? t(isRecurring(item) ? "schedule.chip.recurring" : "schedule.chip.once", { when: formatLocalMinute(item.schedule.nextAt) })
          : t("schedule.chip.off")}</small>}
        {item.scheduledFrom && <small className="work-schedule-chip run">{t("schedule.chip.run")}</small>}
        {plan && <small className="work-plan-progress">{t("autoRun.progress", { done: plan.done, total: plan.total })}</small>}
        {item.assigneeAgentId && <small>{agentName(item.assigneeAgentId) ?? t("missingAgent")}</small>}
        {!plan && waitingOn.length > 0 && <small className="work-blocked">{t("blockedBy", { titles: waitingOn.map(workItemTitle).join(", ") })}</small>}
        {!plan && !role?.member && dependents > 0 && item.status !== "done" && <small>{t("dependents", { count: dependents })}</small>}</span>
    </button>;
    return <article className={`work-card status-${item.status}${plan ? " work-plan-root" : ""}${selectedId === item.id ? " selected" : ""}`} key={item.id} id={`remote-work-${item.id}`}
      onDragOver={(e) => { if (!readOnly) e.preventDefault(); }}
      onDrop={(e) => {
        e.preventDefault();
        const from = e.dataTransfer.getData("application/x-agent-office-remote-work");
        if (readOnly || !from || from === item.id) return;
        const rect = e.currentTarget.getBoundingClientRect();
        void run({ op: "reorder", id: from, targetId: item.id, after: e.clientY > rect.top + rect.height / 2 });
      }}>
      {plan ? <div className="work-plan-head">
        <button type="button" className="work-plan-toggle" disabled={!plan.toggle} aria-expanded={plan.expanded} aria-label={t("plan.toggle")} title={t("plan.toggle")} onClick={plan.toggle}>{plan.expanded ? "▾" : "▸"}</button>
        {heading}
        {startable && <button type="button" className="pixel-btn work-plan-start" disabled={readOnly || !!busy[item.id]} aria-label={t("autoRun.start")} title={t("autoRun.start")}
          onClick={() => void (async () => { if (ar) await run({ op: "autorun", id: item.id, action: "end" }); await run({ op: "autorun", id: item.id, action: "start", usageGuard: true }); })()}>▶</button>}
      </div> : heading}
    </article>;
  };

  // 업무는 저장소별로 묶고 플랜 단계는 모두 루트 묶음에 둔다(키 없이 배치).
  const plans = planLayout(items, () => "");
  const planBlock = (root: WorkItem) => {
    const members = plans.members.get(root.id) ?? [];
    const all = runSteps(root, items);
    const key = `plan:${deviceId}:${root.id}`;
    const expanded = !collapsed.includes(key) || members.some((item) => item.id === selectedId);
    const runs = planMemberRuns(members);
    return <div className="work-plan" key={root.id}>
      {card(root, { plan: { done: all.filter((i) => i.status === "done").length, total: all.length, expanded, toggle: members.length ? () => setCollapsed(key, expanded) : undefined } })}
      {expanded && members.length > 0 && <div className="work-plan-members">
        {runs.map((run) => {
          if (run.kind === "item") return card(run.item, { member: true });
          const runKey = `${deviceId}:${root.id}:${run.items[0].id}`;
          const forceOpen = run.items.some((item) => item.id === selectedId || (item.autoRun && item.autoRun.state !== "finished"));
          const isOpen = !!openDoneRuns[runKey] || forceOpen;
          return <details className="work-plan-done-group" key={runKey} open={isOpen}
            onToggle={(e) => {
              const open = e.currentTarget.open;
              if (open && forceOpen) return;
              setOpenDoneRuns((current) => (!!current[runKey] === open ? current : { ...current, [runKey]: open }));
            }}>
            <summary>{t("status.done")} ({run.items.length})</summary>
            {run.items.map((item) => card(item, { member: true }))}
          </details>;
        })}
      </div>}
    </div>;
  };
  const visible = items.filter((item) => !plans.claimed.has(item.id));
  type Group = { key: string; fold: string; name: string; items: WorkItem[]; repo?: RepoRef };
  const groups: Group[] = groupByRepo(visible, repoOf).map((g) => ({ key: g.key, fold: `${REPO_FOLD}${g.key}`, name: g.key === NO_REPO ? t("group.noRepo") : g.name, items: g.items, repo: g.repo }));
  const startNew = () => { setCreating((current) => current ?? EMPTY_WORK_DRAFT); setSelectedId(null); };

  const detail = () => {
    const item = selectedId ? items.find((i) => i.id === selectedId) : undefined;
    if (!item) return null;
    const patch = edits[item.id] ?? {};
    const value = { ...item, ...patch };
    const dirty = hasWorkDraftChanges(item, patch);
    const working = !!busy[item.id];
    const waitingOn = value.status === "done" ? [] : pendingPrerequisites(value, items);
    const template = !!scheduleTemplateOf(item, items);
    const pick = pickOf(item);
    const blocked = readOnly ? REMOTE_BOARD_ERRORS.offline : !(canStart ? pick : value.assigneeAgentId) ? "work-send-agent-missing" : template ? "work-send-schedule-template"
      : value.plan ? "work-send-plan-root" : waitingOn.length ? "work-send-blocked" : undefined;
    // 시작 고르기: 보내기·플랜 진행자 모두 시작할 때 그 머신 캐릭터를 고른다.
    const picking = canStart && !readOnly && item.status !== "done" && !template && chars.length > 0;
    const save = () => run({ op: "edit", id: item.id, patch: editPatch(patch) }, () => { clearEdit(item.id); setEditingId(null); });
    const row = taskRow(item.id);
    const error = opError?.id === item.id ? opError.text : undefined;
    return <WorkDialog key={item.id} title={workItemTitle(item)} id={item.id} onClose={() => setSelectedId(null)} dirty={dirty} onDiscard={() => { clearEdit(item.id); setEditingId(null); }}>
      <p className="work-muted work-board-where">{t("board.where", { machine: name })}</p>
      <WorkEditor itemId={item.id} value={value} busy={working} dirty={dirty} board={editorBoard} viewing={editingId !== item.id && !dirty} onEdit={() => setEditingId(item.id)}
        onChange={(change) => setEdits((current) => ({ ...current, [item.id]: { ...current[item.id], ...change } }))}
        onSave={() => void save()} onDiscard={() => { clearEdit(item.id); setEditingId(null); }} />
      {row?.repo?.url && <p className="work-muted">{t("board.repoLine", { repo: row.repoRef?.name ?? row.repo.url })}</p>}
      {item.lastError && <p role="alert">{codeText(t, item.lastError)}</p>}
      {picking && <label className="work-start-pick">{t("start.candidates")}
        <select value={pick ?? ""} disabled={working} onChange={(e) => setPicks((current) => ({ ...current, [item.id]: e.target.value }))}>
          {chars.map((c) => <option key={c.agentId} value={c.agentId}>{`${c.name} · ${t(`start.state.${remotePickState(c, !!machine?.online)}`)}`}</option>)}
        </select></label>}
      <RemoteAutoRun root={item} items={items} disabled={readOnly || working} guard={guard} onGuard={setGuard} run={run} runner={canStart ? pick : undefined} />
      <WorkScheduleSection key={`schedule-${item.id}`} item={item} remote={{ items, disabled: readOnly || working, run: (action, rule) => void run({ op: "schedule", id: item.id, action, rule }) }} />
      <fieldset className="work-dialog-actions work-dialog-run work-plain-fieldset" disabled={readOnly || working}>
        <button className="pixel-btn danger" onClick={() => setDeleting(item)}>{t("delete")}</button>
        <span className="work-dialog-spacer" />
        {item.status !== "done" && <button className="pixel-btn" onClick={() => void run({ op: "done", id: item.id }, () => setSelectedId(null))}>{t("markDone")}</button>}
        <button className="pixel-btn primary work-send-btn" disabled={!!blocked || !hasWorkContent(value) || !validWorkLimits(value)} aria-describedby={blocked ? "remote-send-hint" : undefined}
          onClick={() => void (async () => {
            if (dirty && !(await save())) return;
            await run(canStart ? { op: "start", id: item.id, agentId: pick } : { op: "send", id: item.id }, () => setSelectedId(null));
          })()}>{t(working ? "sending" : dirty ? "saveAndSend" : "send")}</button>
      </fieldset>
      {error && <p role="alert" className="work-send-hint">{error}</p>}
      {blocked && <p id="remote-send-hint" className="work-send-hint">{blocked === REMOTE_BOARD_ERRORS.offline ? boardErrorText(t, blocked, name) : codeText(t, blocked)}</p>}
    </WorkDialog>;
  };

  const doneTotal = board?.doneTotal ?? 0;
  const shownDone = board?.done.length ?? 0;
  return <>
    {band()}
    {board && <div className="work-panel-actions">
      <button className="pixel-btn work-new-btn" disabled={readOnly} aria-expanded={!!creating} onClick={() => startNew()}>{t("newWork")}</button>
    </div>}
    {board && !items.length && <p className="work-muted">{t("board.empty")}</p>}
    {board && groups.map((g) => {
      const open = WORK_STATUS_ORDER.filter((s: WorkStatus) => s !== "done").flatMap((s) => g.items.filter((i) => i.status === s).sort((a, b) => a.order - b.order));
      const done = g.items.filter((i) => i.status === "done").sort((a, b) => b.updatedAt - a.updatedAt);
      const remaining = open.length + open.reduce((sum, i) => sum + (plans.members.get(i.id)?.filter((m) => m.status !== "done").length ?? 0), 0);
      return <details className={`work-group work-agent-group work-remote-group${g.items.length ? "" : " empty"}`} key={g.fold} open={!collapsed.includes(g.fold)} onToggle={(e) => setCollapsed(g.fold, !e.currentTarget.open)}>
        <summary>
          <span className="work-group-name"><strong>{g.name}</strong></span>
          <span className={`work-group-count${remaining ? "" : " zero"}`} aria-label={t("workCount", { count: remaining })}>{remaining}</span>
          {g.repo?.kind === "remote" && <button type="button" className="pixel-btn work-group-memo" aria-label={t("group.memo", { name: g.name })} title={t("group.memo", { name: g.name })}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); openModal({ kind: "repo-memo", repo: g.repo }); }}>📝</button>}
        </summary>
        {open.map((item) => plans.members.has(item.id) ? planBlock(item) : card(item))}
        {done.length > 0 && <details className="work-done-group" open={done.some((i) => i.id === selectedId)}>
          <summary>{t("status.done")} ({done.length})</summary>
          {done.map((item) => card(item))}
        </details>}
      </details>;
    })}
    {board && doneTotal > shownDone && <button type="button" className="pixel-btn work-board-more" onClick={() => setAllDone(deviceId, true)}>{t("board.showAllDone", { shown: shownDone, total: doneTotal })}</button>}
    {board && allDone && <button type="button" className="pixel-btn work-board-more" onClick={() => setAllDone(deviceId, false)}>{t("board.showRecentDone")}</button>}
    {creating && <WorkDialog title={t("board.newTitle", { machine: name })} onClose={() => setCreating(null)} dirty={hasWorkDraftChanges(EMPTY_WORK_DRAFT, creating)}>
      <WorkEditor creating value={creating} busy={!!busy.create} board={editorBoard} dirty={hasWorkDraftChanges(EMPTY_WORK_DRAFT, creating)} onChange={(p) => setCreating({ ...creating, ...p })}
        onSave={() => void run({
          op: "create", title: creating.title, body: creating.body, assigneeAgentId: creating.assigneeAgentId ?? null, status: creating.status,
          ...(creating.agent ? { agent: creating.agent } : {}), ...(creating.dependsOn?.length ? { dependsOn: creating.dependsOn } : {}), ...(creating.plan ? { plan: true } : {}),
          ...(creating.maxFollowUps !== undefined ? { maxFollowUps: creating.maxFollowUps } : {}), ...(creating.permissionWaitMinutes !== undefined ? { permissionWaitMinutes: creating.permissionWaitMinutes } : {}),
        }, () => setCreating(null))}
        onDiscard={() => setCreating(null)} />
      {opError?.id === "create" && <p role="alert" className="work-send-hint">{opError.text}</p>}
    </WorkDialog>}
    {!deleting && !restart && detail()}
    {deleting && createPortal(<div className="modal-backdrop" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setDeleting(null); } }}>
      <section className="pixel-panel work-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="remote-delete-title" aria-describedby="remote-delete-body">
        <h2 id="remote-delete-title">{t("deleteTitle")}</h2>
        <p id="remote-delete-body">{t("board.deleteBody", { title: workItemTitle(deleting), machine: name })}</p>
        <div className="dialog-actions">
          <button className="pixel-btn" autoFocus onClick={() => setDeleting(null)}>{t("cancel")}</button>
          <span className="work-dialog-spacer" />
          <button className="pixel-btn danger" onClick={() => { const id = deleting.id; setDeleting(null); void run({ op: "delete", id }, () => { clearEdit(id); setSelectedId(null); }); }}>{t("delete")}</button>
        </div>
      </section>
    </div>, document.body)}
    {restart && createPortal(<div className="modal-backdrop" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setRestart(null); } }}>
      <section className="pixel-panel work-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="remote-restart-title" aria-describedby="remote-restart-body">
        <h2 id="remote-restart-title">{t("restartSendTitle")}</h2>
        <p id="remote-restart-body">{t("board.restartBody", { title: workItemTitle(restart.item), machine: name, name: agentName(restart.agentId ?? restart.item.assigneeAgentId ?? "") ?? "" })}</p>
        <p>{t("restartSendWarning")}</p>
        <div className="dialog-actions">
          <button className="pixel-btn" autoFocus onClick={() => setRestart(null)}>{t("cancel")}</button>
          <span className="work-dialog-spacer" />
          <button className="pixel-btn danger" onClick={() => {
            const { item: { id }, agentId } = restart;
            setRestart(null);
            void run(canStart ? { op: "start", id, agentId, restart: true } : { op: "send", id, restart: true }, () => setSelectedId(null));
          }}>{t("restartSendConfirm")}</button>
        </div>
      </section>
    </div>, document.body)}
  </>;
}

/** 원격 보드 루트 업무의 자동 진행. 상태는 그 머신이 쥐고, 단추는 그 머신에 조작을 보낸다. */
function RemoteAutoRun({ root, items, disabled, guard, onGuard, run, runner }: {
  root: WorkItem; items: WorkItem[]; disabled: boolean; guard: boolean; onGuard(v: boolean): void; run(op: RemoteBoardOp): Promise<boolean>;
  /** 시작 고르기에서 고른 진행자(그 머신 id). 없으면 그 머신 앱의 추천. */
  runner?: string;
}) {
  const { t } = useTranslation("workpanels");
  const ar = root.autoRun;
  if (!ar && !planItems(root, items).length) return null;
  const steps = runSteps(root, items);
  const done = steps.filter((i) => i.status === "done").length;
  const current = ar?.currentId ? items.find((i) => i.id === ar.currentId) : undefined;
  const paused = ar?.state === "paused" ? pauseText(t, ar) : undefined;
  const usageWaiting = ar?.state === "paused" && ar.pauseReason === "usage-wait";
  const jobWaiting = ar?.state === "paused" && ar.pauseReason === "job-wait";
  const act = (action: "start" | "pause" | "resume" | "end") => run({ op: "autorun", id: root.id, action, ...(action === "start" ? { usageGuard: guard, ...(runner ? { runner } : {}) } : {}) });
  // 끝난 실행을 지우고 다시 시작한다 — 차례를 지키게 앞 조작이 끝난 뒤 보낸다.
  const restartRun = async () => { if (ar && !(await act("end"))) return; await act("start"); };
  return <section className="work-auto-run" aria-labelledby={`remote-auto-run-${root.id}`}>
    <h3 id={`remote-auto-run-${root.id}`}>{t("autoRun.title")}</h3>
    {!ar && <p className="work-muted">{t("autoRun.idle", { count: steps.length - done, name: t("board.runner") })}</p>}
    {ar?.state === "running" && <p>{current ? t("autoRun.running", { title: workItemTitle(current) }) : t("autoRun.preparing")}</p>}
    {paused && <div role="status" className="work-auto-run-paused"><p>{paused.reason}</p>{paused.detail && <p className="work-auto-run-text">{paused.detail}</p>}</div>}
    {ar?.state === "finished" && <p>{t(ar.log[ar.log.length - 1]?.kind === "root-done" ? "autoRun.finishedByRoot" : root.plan ? "autoRun.finished" : "autoRun.finishedWithRoot")}</p>}
    <p className="work-muted">{t("autoRun.progress", { done, total: steps.length })}</p>
    {(!ar || ar.state === "finished") && <label className="work-plan-root-toggle"><input type="checkbox" checked={guard} disabled={disabled} onChange={(e) => onGuard(e.target.checked)} />{t("board.usageGuard")}</label>}
    <fieldset className="work-dialog-actions work-plain-fieldset" disabled={disabled}>
      {ar && ar.state !== "running" && <button className="pixel-btn" onClick={() => void act("end")}>{t(ar.state === "finished" ? "autoRun.clear" : "autoRun.end")}</button>}
      <span className="work-dialog-spacer" />
      {(ar?.state === "running" || usageWaiting || jobWaiting) && <button className="pixel-btn" onClick={() => void act("pause")}>{t("autoRun.pause")}</button>}
      {ar?.state === "paused" && <button className="pixel-btn primary" onClick={() => void act("resume")}>{t(usageWaiting ? "autoRun.usage.skip" : jobWaiting ? "autoRun.checkNow" : "autoRun.resume")}</button>}
      {(!ar || ar.state === "finished") && <button className="pixel-btn primary" onClick={() => void restartRun()}>{t("autoRun.start")}</button>}
    </fieldset>
  </section>;
}

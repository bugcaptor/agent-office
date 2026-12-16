import { workRepoRef } from "../repoRegistry/workPlace";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { WorkItem } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { useNewWorkRequest } from "./newWorkRequest";
import { compareWorkOrder, useWorkItemStore, WORK_STATUS_ORDER } from "./workItemStore";
import { WorkPanelFrame } from "./WorkPanelFrame";
import { validWorkLimits } from "./autoRunLimits";
import { WorkEditor } from "./WorkEditor";
import { EMPTY_WORK_DRAFT, hasWorkContent, hasWorkDraftChanges, workItemTitle, type WorkItemDraft } from "./workItemDraft";
import { WorkCardMonitor } from "./WorkCardMonitor";
import { useWorkMonitorStore } from "./workMonitor";
import { useSessionSummaryStore } from "./sessionSummaryStore";
import { decideWorkSend, useWorkSendStore } from "./workSendStore";
import { TerminalScreenPreview } from "../terminal/TerminalScreenPreview";
import { inheritedRepo } from "./workStart";
import { openRepoTerminalWithPicker, sendWorkWithPicker, startPlanWithPicker, startRepoWithPicker } from "./startActions";
import { useStartDialog } from "./startDialogStore";
import { sendErrorText } from "./sendErrorText";
import { showAgentFloor } from "../link/localFloors";
import { dependentCount, pendingPrerequisites } from "./workDependencies";
import { WorkDialog } from "./WorkDialog";
import { TaskChatButton, useTaskChatButton } from "./TaskChatButton";
import { TaskLogDialog } from "./TaskLogDialog";
import { WorkTransferDialog } from "./WorkTransferDialog";
import { PlanMarkdownDialog } from "./PlanMarkdownDialog";
import { AutoRunSection, blockedText } from "./AutoRunSection";
import { planStartBlockedReason, runSteps } from "./autoRun";
import { planLayout, planMemberRuns } from "./workPlans";
import { useWorkGroupStore } from "./panelLayoutStore";
import { WorkScheduleSection } from "./WorkScheduleSection";
import { queueUsageUntil, queueUsageWaitText, requestResultText, WorkQueueSection } from "./WorkQueueSection";
import { queueRequestResult, queueSummary } from "./workQueueView";
import { MAX_QUEUE_ATTEMPTS } from "./workQueue";
import { failReasonText, requesterName } from "./workQueueReport";
import { queueBlockedReason } from "./queueRunner";
import { useQueueTriggerStore } from "./queueTriggerStore";
import { queueTriggerChipClass, queueTriggerState } from "./queueTriggerView";
import { isRecurring, scheduleTemplateOf } from "./workSchedule";
import { formatLocalMinute } from "../shared/localDateTime";
import { DiscussionSection } from "../discussion/DiscussionSection";
import { pickAndAddRepo, useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { RepoNote } from "../repoRegistry/RepoNote";
import { useRemoteFloors } from "../link/remoteFloors";
import { useDiscussionStore } from "../discussion/discussionStore";
import { selectBoard, useRemoteBoard } from "../link/remoteBoard";
import { WorkBoardBar } from "./WorkBoardBar";
import { RemoteBoardView } from "./RemoteBoardView";
import { NO_REPO, REPO_FOLD, repoGroupsOf, repoRefOfWork } from "./repoGroups";
import type { RepoEntry, RepoRef, WorkRepo } from "@shared/types";
import { codeText } from "./sendErrorText";
import { WorkingStrip } from "./WorkingStrip";

export function WorkItemsPanel() {
  const { t } = useTranslation("workpanels");
  const { t: tActivity } = useTranslation("activity");
  const { items, loaded, error, selectedId, add, edit, remove, select, reorder, load } = useWorkItemStore();
  const agents = useAppStore((s) => s.agents);
  const openTerminal = useAppStore((s) => s.openTerminal);
  const busy = useWorkSendStore((s) => s.busy);
  const confirmation = useWorkSendStore((s) => s.confirmation);
  const summaries = useSessionSummaryStore((s) => s.summaries);
  const monitored = useWorkMonitorStore((s) => s.sessions);
  const liveIds = useSessionSummaryStore((s) => s.liveIds);
  // 진행 세션 카드·터미널 단추: 팝업을 닫고 그 층을 보인 뒤 터미널을 연다(초안은 edits에 남는다).
  const openTerminalOf = (agentId: string) => { select(null); showAgentFloor(agentId); openTerminal(agentId); };
  const collapsedGroups = useWorkGroupStore((s) => s.collapsed);
  // 큐 트리거는 이 머신에만 있다.
  const triggers = useQueueTriggerStore((s) => s.byRoot);
  // 머신 연동 호스트: 다른 머신 캐릭터도 담당이 될 수 있다(`기기id:캐릭터id`).
  const remoteOffice = useRemoteFloors((s) => s.office);
  const remoteNames: Record<string, string> = {};
  for (const machine of remoteOffice.machines) for (const c of machine.characters) remoteNames[c.id] = `${c.name} · ${machine.name}`;
  const setGroupCollapsed = useWorkGroupStore((s) => s.setCollapsed);
  const startError = useStartDialog((s) => s.error);
  // 업무 패널이 보는 보드: 이 머신(null) 또는 연동된 다른 머신(그 머신이 명단에 있을 때만).
  const boardSel = useRemoteBoard((s) => s.selected);
  const remoteBoard = boardSel && remoteOffice.machines.some((m) => m.deviceId === boardSel) ? boardSel : null;
  const [draft, setDraft] = useState<WorkItemDraft | null>(null);
  const [creating, setCreating] = useState(false);
  // 닫기/다른 카드 선택은 초안을 보존한다. 저장과 취소에서만 지운다.
  const [edits, setEdits] = useState<Record<string, Partial<WorkItemDraft>>>({});
  const clearEdit = (id: string) => setEdits((current) => { const next = { ...current }; delete next[id]; return next; });
  // 기존 업무는 읽기 전용으로 열고, 수정을 누른 업무만 편집기로 연다. 저장 안 한 초안이 있으면 바로 편집기다.
  const [editingId, setEditingId] = useState<string | null>(null);
  useEffect(() => setEditingId(null), [selectedId]);
  const [deleting, setDeleting] = useState<WorkItem | null>(null);
  const [transferring, setTransferring] = useState(false);
  const [planImporting, setPlanImporting] = useState(false);
  const [openDoneRuns, setOpenDoneRuns] = useState<Record<string, boolean>>({});
  // 업무 팝업 위에 띄운 진행 대화 로그(업무 id). 다른 업무를 고르면 닫는다.
  const [logOf, setLogOf] = useState<string | null>(null);
  useEffect(() => setLogOf(null), [selectedId]);
  // 대화가 열리면 그 태스크 팝업을 닫는다(초안은 edits에 남는다).
  const closeIfOpen = (id: string) => { if (useWorkItemStore.getState().selectedId === id) select(null); };
  const chat = useTaskChatButton(selectedId ?? undefined, closeIfOpen);
  useEffect(() => { if (!loaded && !error) void load(); }, [loaded, error, load]);
  // 배지·알림이 이 머신 업무를 열면 이 머신 보드로 돌아온다(다른 머신 보드를 보고 있었어도).
  useEffect(() => { if (selectedId && useRemoteBoard.getState().selected) selectBoard(null); }, [selectedId]);
  useEffect(() => () => { decideWorkSend(false); void useWorkItemStore.getState().flush(); }, []);
  const cardState = (item: WorkItem) => {
    const sessionId = item.sessionIds[item.sessionIds.length - 1];
    return {
      sessionId,
      dirty: hasWorkDraftChanges(item, edits[item.id] ?? {}),
      terminalAgent: (sessionId ? summaries[sessionId]?.agentId ?? monitored[sessionId]?.agentId : undefined) ?? item.assigneeAgentId,
      waitingOn: item.status === "done" ? [] : pendingPrerequisites(item, items),
    };
  };
  const selected = selectedId ? items.find((item) => item.id === selectedId) : undefined;
  const detail = () => {
    if (!selected) return null;
    const item = selected;
    const patch = edits[item.id] ?? {};
    const value = { ...item, ...patch };
    const { sessionId, dirty, terminalAgent } = cardState(item);
    // 세션이 살아 있으면 위 진행 세션 카드가 터미널을 연다. 끝난 세션은 아래 ‘터미널’ 단추로.
    const sessionLive = !!sessionId && liveIds.includes(sessionId);
    // 보내기는 저장 후 초안 기준으로 판정한다. 담당은 시작 창에서 고르므로 캐릭터마다 다른 막힘은 그 창이 보여 준다.
    const waitingOn = value.status === "done" ? [] : pendingPrerequisites(value, items);
    const sending = !!busy[item.id];
    // 플랜 루트는 플랜 메모라 보내지 않는다. 자동 진행이 선행 태스크만 진행한다.
    const blockedReason = !hasWorkContent(value) ? undefined : item.queue ? "work-send-queue-root" : item.queueRoot && item.status !== "done" ? "work-send-queue-request"
      : scheduleTemplateOf(item, items) ? "work-send-schedule-template" : value.plan ? "work-send-plan-root" : waitingOn.length ? "work-send-blocked" : undefined;
    const save = () => { edit(item.id, patch); clearEdit(item.id); setEditingId(null); void useWorkItemStore.getState().flush(); };
    // 보내기: 저장한 뒤 시작 창에서 캐릭터를 고른다. 성공하면 팝업을 닫아 열린 터미널을 보여준다. 실패·취소는 열어 둔다.
    const send = async () => {
      if (dirty) save();
      const before = item.sessionIds.length;
      const result = await sendWorkWithPicker(item.id);
      if (!result) return;
      const { items: after, selectedId: open } = useWorkItemStore.getState();
      const sent = after.find((i) => i.id === item.id);
      if (open === item.id && sent && !sent.lastError && sent.sessionIds.length > before) select(null);
    };
    const markDone = () => {
      edit(item.id, { status: "done" });
      // 완료 표시는 상태만 바꾼다. 나머지 초안은 그대로 둔다.
      setEdits((current) => { const { status: _status, ...rest } = current[item.id] ?? {}; return { ...current, [item.id]: rest }; });
      void useWorkItemStore.getState().flush(); select(null);
    };
    return <WorkDialog key={item.id} title={workItemTitle(item)} id={item.id} onClose={() => select(null)} dirty={dirty} onDiscard={() => { clearEdit(item.id); setEditingId(null); }}>
      {sessionId && <WorkCardMonitor sessionId={sessionId} assignee={item.assigneeAgentId} status={item.status} onOpen={openTerminalOf} />}
      <WorkEditor itemId={item.id} value={value} busy={sending} dirty={dirty} viewing={editingId !== item.id && !dirty} onEdit={() => setEditingId(item.id)}
        onChange={(change) => setEdits((current) => ({ ...current, [item.id]: { ...current[item.id], ...change } }))}
        onSave={save} onDiscard={() => { clearEdit(item.id); setEditingId(null); }} />
      {item.received && <p className="work-muted work-received-note">{t("received.hint")} {t("received.cwd", { cwd: item.received.cwd })}</p>}
      {item.lastError && <p role="alert">{sendErrorText(item.lastError)}</p>}
      <AutoRunSection root={item} />
      <WorkQueueSection item={item} />
      <WorkScheduleSection key={`schedule-${item.id}`} item={item} />
      {/* 실행 줄: 위험한 삭제는 왼쪽 끝에 떼어 두고 주 동작인 보내기를 오른쪽 끝에 둔다. */}
      <div className="work-dialog-actions work-dialog-run">
        <button className="pixel-btn danger" disabled={sending} onClick={() => setDeleting(item)}>{t("delete")}</button>
        <span className="work-dialog-spacer" />
        {item.status !== "done" && <button className="pixel-btn" disabled={sending} onClick={markDone}>{t("markDone")}</button>}
        {/* 대화는 저장된 태스크로 맥락을 만든다. 터미널은 팝업 뒤에 열리므로 둘 다 초안을 둔 채 팝업을 닫는다. */}
        <TaskChatButton chat={chat} label={t("taskChat.open")} title={dirty ? t("taskChat.savedOnly") : undefined} hintId="work-chat-hint" />
        {terminalAgent && agents[terminalAgent] && !sessionLive && <button className="pixel-btn" onClick={() => openTerminalOf(terminalAgent)}>{t("terminal")}</button>}
        {item.sessionIds.length > 0 && <button className="pixel-btn" title={t("taskLog.openTooltip")} onClick={() => setLogOf(item.id)}>{t("taskLog.open")}</button>}
        <button className="pixel-btn primary work-send-btn" disabled={sending || !!blockedReason || !hasWorkContent(value) || !validWorkLimits(value)} aria-describedby={blockedReason ? "work-send-hint" : undefined}
          onClick={() => void send()}>{t(sending ? "sending" : dirty ? "saveAndSend" : "send")}</button>
      </div>
      {chat.hint && <p id="work-chat-hint" className="work-send-hint">{chat.hint}</p>}
      {blockedReason && <p id="work-send-hint" className="work-send-hint">{sendErrorText(blockedReason)}</p>}
      {logOf === item.id && <TaskLogDialog taskId={item.id} title={workItemTitle(item)} thumbAgentId={terminalAgent} onClose={() => setLogOf(null)} />}
    </WorkDialog>;
  };
  // plan: 플랜 루트 카드(대기 줄 대신 진행도·접기·시작). member: 플랜 아래에 들인 카드(순서는 들여쓰기가 보여 주므로 후속 수는 뺀다).
  const card = (item: WorkItem, role?: { plan?: { done: number; total: number; expanded: boolean; toggle?: () => void }; member?: boolean; queue?: { expanded: boolean; toggle?: () => void } }) => {
    const { sessionId, dirty, waitingOn } = cardState(item);
    const dependents = dependentCount(item.id, items);
    const plan = role?.plan;
    const queueHead = role?.queue;
    const run = item.autoRun;
    const startable = plan && (!run || run.state === "finished");
    // 진행자는 시작 창에서 고른다. 여기서는 누가 맡든 막히는 이유만 본다.
    const blocked = startable ? planStartBlockedReason(item, items) : undefined;
    const heading = <button className="work-card-heading" draggable onDragStart={(e) => e.dataTransfer.setData("application/x-agent-office-work", item.id)} aria-haspopup="dialog" aria-expanded={selectedId === item.id} onClick={() => { select(item.id); setCreating(false); setTransferring(false); }}>
      <span>{plan && <span className="work-status-chip work-plan-chip">{t("plan.chip")}</span>}
        {(!plan || item.status !== "todo") && <span className="work-status-chip">{t(`status.${item.status}`)}</span>}
        <strong className={!item.title.trim() ? "work-title-derived" : undefined}>{workItemTitle(item)}</strong>{dirty && <small>{t("unsavedChanges")}</small>}
        {run && <small className={`work-auto-chip ${run.state}`}>{t(run.state === "paused" && run.pauseReason === "usage-wait" ? "autoRun.chip.usageWait"
          : run.state === "paused" && run.pauseReason === "link-offline" ? "autoRun.chip.linkWait"
          : run.state === "paused" && run.pauseReason === "job-wait" ? "autoRun.chip.jobWait" : `autoRun.chip.${run.state}`)}</small>}
        {item.schedule && <small className={`work-schedule-chip${item.schedule.enabled ? "" : " off"}`}>{item.schedule.enabled && item.schedule.nextAt !== undefined
          ? t(isRecurring(item) ? "schedule.chip.recurring" : "schedule.chip.once", { when: formatLocalMinute(item.schedule.nextAt) })
          : t("schedule.chip.off")}</small>}
        {item.scheduledFrom && <small className="work-schedule-chip run">{t("schedule.chip.run")}</small>}
        {item.queue && queueChips(item)}
        {item.queueRoot && requestChips(item)}
        {plan && !item.plan && <small title={t("plan.rootRunsHint")}>{t("plan.rootRuns")}</small>}
        {plan && <small className="work-plan-progress">{t("autoRun.progress", { done: plan.done, total: plan.total })}</small>}
        {item.assigneeAgentId && item.status === "in_progress" && !item.received && <small className="work-card-assignee">{agents[item.assigneeAgentId]?.name ?? remoteNames[item.assigneeAgentId] ?? t("missingAgent")}</small>}
        {item.received && <small className="work-received-chip" title={item.received.cwd}>{t("received.chip", { host: item.received.hostName || "?" })}{item.assigneeAgentId && agents[item.assigneeAgentId] ? ` · ${agents[item.assigneeAgentId].name}` : ""}</small>}
        {!plan && waitingOn.length > 0 && <small className="work-blocked">{t("blockedBy", { titles: waitingOn.map(workItemTitle).join(", ") })}</small>}
        {!plan && !role?.member && dependents > 0 && item.status !== "done" && <small>{t("dependents", { count: dependents })}</small>}</span>
    </button>;
    return <article className={`work-card status-${item.status}${plan ? " work-plan-root" : ""}${item.queue ? " work-queue-root" : ""}${sessionId && item.status !== "done" && monitored[sessionId]?.phase === "waiting" ? " waiting" : ""}${selectedId === item.id ? " selected" : ""}`} key={item.id} id={`work-item-${item.id}`}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        reorder(e.dataTransfer.getData("application/x-agent-office-work"), item.id, e.clientY > rect.top + rect.height / 2);
      }}>
      {plan ? <div className="work-plan-head">
        <button type="button" className="work-plan-toggle" disabled={!plan.toggle} aria-expanded={plan.expanded} aria-label={t("plan.toggle")} title={t("plan.toggle")} onClick={plan.toggle}>{plan.expanded ? "▾" : "▸"}</button>
        {heading}
        {startable && <button type="button" className="pixel-btn work-plan-start" disabled={!!blocked} aria-label={t("autoRun.start")} title={blocked ? blockedText(t, blocked, item, items) : t("autoRun.start")}
          onClick={() => void startPlanWithPicker(item.id)}>▶</button>}
      </div> : queueHead ? <div className="work-plan-head">
        <button type="button" className="work-plan-toggle" disabled={!queueHead.toggle} aria-expanded={queueHead.expanded} aria-label={t("queue.toggle")} title={t("queue.toggle")} onClick={queueHead.toggle}>{queueHead.expanded ? "▾" : "▸"}</button>
        {heading}
      </div> : heading}
      {sessionId && <WorkCardMonitor sessionId={sessionId} assignee={item.assigneeAgentId} status={item.status} />}
    </article>;
  };
  // 작업 큐: 요청(완료돼 떨어져 나간 것 포함)은 루트의 묶음에 둔다. 끝나지 않은 요청은 루트 아래로 들인다.
  const queueRoots = new Map(items.filter((item) => item.queue).map((item) => [item.id, item]));
  const queueRootOf = (item: WorkItem) => (item.queueRoot ? queueRoots.get(item.queueRoot) : undefined);
  const queueClaimed = new Set(items.filter((item) => item.status !== "done" && queueRootOf(item) && queueRootOf(item)!.status !== "done").map((item) => item.id));
  // 업무 저장소(자기 것 → 큐 루트 → 플랜 루트)를 등록부·다른 머신이 알린 저장소로 푼다. 저장소를 정하지 않은 옛 업무는 홈에서 열리므로 "저장소 없음".
  const registry = useRepoRegistry((s) => s.repos);
  const reposLoaded = useRepoRegistry((s) => s.loaded);
  const repoCount = registry.length;
  const knownRepos = remoteOffice.machines.flatMap((m) => m.characters.flatMap((c) => c.repo ? [c.repo] : []));
  const repoOfItem = (item: WorkItem): RepoRef | undefined => repoRefOfWork(inheritedRepo(queueRootOf(item) ?? item, items), registry, knownRepos) ?? undefined;
  // 플랜 단계는 모두 루트 묶음에 둔다.
  const plans = planLayout(items, () => "");
  // 큐 루트 칩: 큐 표시·상태·붙은 요청 수·확인하지 않은 재시도 한도 거절.
  const queueChips = (root: WorkItem) => {
    const summary = queueSummary(root, items);
    const state = (summary.state === "waiting" || summary.state === "usage") && queueBlockedReason(root) ? "blocked" : summary.state;
    const usageWait = state === "usage" ? root.queue?.usageWait : undefined;
    const triggerView = triggers[root.id];
    const trigger = triggerView ? queueTriggerState(triggerView, !!root.queue?.enabled) : undefined;
    return <>
      <small className={`work-queue-chip ${state}`} title={usageWait ? queueUsageWaitText(t, tActivity, usageWait, Date.now()) : undefined}>{t("queue.chip")} · {t(`queue.state.${state}`)}</small>
      {usageWait && <small className="work-queue-chip usage">{t("queue.usage.until", { time: queueUsageUntil(usageWait) })}</small>}
      {summary.members.length > 0 && <small>{t("queue.cardCount", { n: summary.members.length })}</small>}
      {summary.unseenRejections > 0 && <small className="work-queue-chip unseen">{t("queue.unseen", { n: summary.unseenRejections })}</small>}
      {trigger && <small className={`work-queue-chip ${queueTriggerChipClass(trigger)}`}>{t("queue.trigger.chip", { state: t(`queue.trigger.state.${trigger}`) })}</small>}
    </>;
  };
  // 큐 요청 칩: 요청한 쪽·시도 횟수·결과. 완료돼 떨어져 나간 요청은 어느 큐에서 왔는지 단다.
  const requestChips = (item: WorkItem) => {
    const result = queueRequestResult(item, items);
    const root = items.find((i) => i.id === item.queueRoot);
    return <>
      <small className="work-queue-chip">{t("queue.chips.from", { name: requesterName(item.requester) })}</small>
      <small>{t("queue.attempt", { attempt: item.attempt ?? 1, max: MAX_QUEUE_ATTEMPTS })}</small>
      {result.kind === "done" && <small className="work-queue-chip detached">{t("queue.chips.detached", { queue: root ? workItemTitle(root) : t("missingWork") })}</small>}
      {(result.kind === "failed" || result.kind === "queued" || result.kind === "stray") && <small className={`work-queue-chip ${result.kind}`}
        title={result.kind === "failed" && result.failure ? `${failReasonText(result.failure)}${result.failure.detail ? `\n${result.failure.detail}` : ""}` : undefined}>{result.kind === "failed" ? t("queue.result.failed") : requestResultText(t, item, items)}</small>}
    </>;
  };
  // 큐 루트와 그 아래 붙은 요청(들어온 순서). 완료된 요청은 떨어져 나가 묶음의 완료 목록에 있다.
  const queueBlock = (root: WorkItem) => {
    const members = queueSummary(root, items).members.filter((item) => queueClaimed.has(item.id));
    const key = `queue:${root.id}`;
    const expanded = !collapsedGroups.includes(key) || members.some((item) => item.id === selectedId);
    return <div className="work-plan" key={root.id}>
      {card(root, { queue: { expanded, toggle: members.length ? () => setGroupCollapsed(key, expanded) : undefined } })}
      {expanded && members.length > 0 && <div className="work-plan-members">{members.map((item) => card(item))}</div>}
    </div>;
  };
  // 플랜 루트와 그 아래 들인 업무. 접힘은 저장소 묶음과 같은 곳에 `plan:<id>`로 둔다.
  // 하위 작업 중 연속된 완료 작업들은 순서대로 따로 접어 두고, 눌러서 펼쳐 볼 수 있다.
  const planBlock = (root: WorkItem) => {
    const members = plans.members.get(root.id) ?? [];
    const all = runSteps(root, items);
    const key = `plan:${root.id}`;
    const expanded = !collapsedGroups.includes(key) || members.some((item) => item.id === selectedId);
    const runs = planMemberRuns(members);
    return <div className="work-plan" key={root.id}>
      {card(root, { plan: { done: all.filter((item) => item.status === "done").length, total: all.length, expanded, toggle: members.length ? () => setGroupCollapsed(key, expanded) : undefined } })}
      {expanded && members.length > 0 && <div className="work-plan-members">
        {runs.map((run) => {
          if (run.kind === "item") return card(run.item, { member: true });
          const runKey = `${root.id}:${run.items[0].id}`;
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
  // 저장소 묶음: 등록부(위층부터, 업무가 없어도 보인다) → 등록부에 없는 저장소(이름 순) → 저장소 없음(업무가 있을 때만).
  const groups = repoGroupsOf(items.filter((item) => !plans.claimed.has(item.id) && !queueClaimed.has(item.id)), repoOfItem, registry)
    .map((g) => ({ ...g, fold: `${REPO_FOLD}${g.key}`, name: g.key === NO_REPO ? t("group.noRepo") : g.name }));
  // 묶음 머리의 이름. 등록부 저장소면 경로를 툴팁으로, 원격 주소를 작게.
  const groupName = (name: string, entry: RepoEntry | undefined) => <span className="work-group-name" title={entry?.path}><strong>{name}</strong>
    <RepoNote note={entry?.note} />
    {entry?.remoteUrl && <small className="work-group-project work-group-repo">{entry.remoteUrl}</small>}</span>;
  // 새 업무: 쓰던 초안은 살린 채 저장소만 그 묶음의 것으로 바꾼다.
  const startNew = (repo?: WorkRepo) => {
    setDraft((current) => ({ ...(current ?? EMPTY_WORK_DRAFT), ...repo ? { repo } : {} }));
    setCreating(true); setTransferring(false); select(null);
  };
  // 타워 저장소 상세의 "새 업무": 그 저장소로 새 업무 창을 연다.
  const newWorkSeq = useNewWorkRequest((s) => s.seq);
  useEffect(() => {
    if (!newWorkSeq) return;
    startNew(useNewWorkRequest.getState().repo ?? undefined);
  }, [newWorkSeq]); // eslint-disable-line react-hooks/exhaustive-deps
  return <><WorkPanelFrame side="left" title={t("workTitle")}>
    <WorkBoardBar />
    {remoteBoard ? <RemoteBoardView deviceId={remoteBoard} /> : <>
    <div className="work-panel-actions">
      <button className="pixel-btn work-new-btn" disabled={!loaded} aria-expanded={creating} onClick={() => { setDraft((current) => current ?? { ...EMPTY_WORK_DRAFT }); setCreating(!creating); setTransferring(false); select(null); }}>{t(draft && !creating ? "resumeNewWork" : "newWork")}</button>
      <span className="work-panel-tools">
        <button className="pixel-btn" disabled={!loaded} aria-haspopup="dialog" aria-expanded={transferring} aria-label={t("transfer.open")} title={t("transfer.open")} onClick={() => { setTransferring(true); setCreating(false); select(null); }}>⇅</button>
        <button className="pixel-btn" disabled={!loaded} aria-haspopup="dialog" aria-expanded={planImporting} aria-label={t("planMd.button")} title={t("planMd.button")} onClick={() => { setPlanImporting(true); setCreating(false); select(null); }}>M↓</button>
        <button className="pixel-btn work-roles-btn" aria-haspopup="dialog" aria-label={t("discussion:roles.open")} title={t("discussion:roles.open")} onClick={() => useAppStore.getState().openModal({ kind: "roles" })}>🎭</button>
        <button className="pixel-btn work-discussion-btn" aria-haspopup="dialog" aria-label={t("discussion:board.open")} title={t("discussion:board.open")} onClick={() => { setCreating(false); setTransferring(false); select(null); useDiscussionStore.getState().openDialog({ kind: "new" }); }}>🗣</button>
      </span>
    </div>
    {error && <div role="alert">{t(error === "load" ? "loadError" : "saveError")} <button className="pixel-btn" onClick={() => void (error === "load" ? load() : useWorkItemStore.getState().flush())}>{t("retry")}</button></div>}
    {startError && <div role="alert" className="work-start-error">{t(startError.itemId ? "start.recovered" : "start.failed", { name: startError.name, error: codeText(t, startError.code) })}
      {startError.itemId && <button type="button" className="pixel-btn" onClick={() => { useWorkItemStore.getState().select(startError.itemId!); useStartDialog.setState({ error: null }); }}>{t("start.openCard")}</button>}
      <button type="button" className="pixel-btn" aria-label={t("collapseWork")} onClick={() => useStartDialog.setState({ error: null })}>×</button></div>}
    <WorkingStrip />
    <DiscussionSection />
    {!items.length && loaded && <p className="work-muted">{t("emptyWork")}</p>}
    {loaded && reposLoaded && !repoCount && <div className="work-no-repos">
      <p className="work-muted">{t("noRepos")}</p>
      <button type="button" className="pixel-btn" onClick={() => void pickAndAddRepo()}>＋ {t("repoDetail.add")}</button>
    </div>}
    {groups.map(({ key, fold, name, items: owned, repo, entry }) => {
      // 상태는 소제목 대신 카드의 칩·색 띠로 보여 주고, 완료만 맨 아래에 접어 둔다.
      const open = WORK_STATUS_ORDER.filter((status) => status !== "done").flatMap((status) => owned.filter((i) => i.status === status).sort(compareWorkOrder));
      const done = owned.filter((i) => i.status === "done").sort(compareWorkOrder);
      const remaining = open.length + open.reduce((sum, item) => sum + (plans.members.get(item.id)?.filter((member) => member.status !== "done").length ?? 0)
        + (item.queue ? items.filter((member) => member.queueRoot === item.id && queueClaimed.has(member.id)).length : 0), 0);
      return <details className={`work-group work-agent-group work-repo-group${owned.length ? "" : " empty"}`} key={fold} open={!collapsedGroups.includes(fold)}
        onToggle={(e) => setGroupCollapsed(fold, !e.currentTarget.open)}>
        <summary>{groupName(name, entry)}
          {/* 완료는 아래 접힌 묶음에 따로 세므로 머리에는 남은 업무만 센다. */}
          <span className={`work-group-count${remaining ? "" : " zero"}`} aria-label={t("workCount", { count: remaining })}>{remaining}</span>
          {/* summary 안의 버튼이라 기본 동작(묶음 접기·펴기)을 막는다. */}
          {entry && <button type="button" className="pixel-btn work-group-start" disabled={entry.folderMissing} aria-label={t("group.start", { name })} title={entry.folderMissing ? t("sendErrors.workRepoFolderMissing") : t("group.start", { name })}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); void startRepoWithPicker(entry.id); }}>▶</button>}
          {entry && <button type="button" className="pixel-btn work-group-terminal" disabled={entry.folderMissing} aria-label={t("group.terminal", { name })} title={entry.folderMissing ? t("sendErrors.workRepoFolderMissing") : t("group.terminal", { name })}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); void openRepoTerminalWithPicker(entry.id); }}>›_</button>}
          {(entry || key === NO_REPO) && <button type="button" className="pixel-btn work-group-add" disabled={!loaded} aria-label={t("group.add", { name })} title={t("group.add", { name })}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); startNew(entry ? workRepoRef(entry) : { none: true }); }}>＋</button>}
          {repo && repo.kind !== "none" && <button type="button" className="pixel-btn work-group-memo" aria-label={t("group.memo", { name })} title={t("group.memo", { name })}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); useAppStore.getState().openModal({ kind: "repo-memo", repo }); }}>📝</button>}</summary>
        {open.map((item) => plans.members.has(item.id) ? planBlock(item) : item.queue ? queueBlock(item) : card(item))}
        {/* 끝나지 않은 자동 진행을 쥔 완료 업무가 있으면 접어 두지 않는다. 진행자를 붙잡고 있어서다. */}
        {done.length > 0 && <details className="work-done-group" open={done.some((item) => item.id === selectedId || (item.autoRun && item.autoRun.state !== "finished"))}>
          <summary>{t("status.done")} ({done.length})</summary>
          {done.map((item) => card(item))}
        </details>}
      </details>;
    })}
    </>}
  </WorkPanelFrame>
    {!remoteBoard && <>
    {/* ＋가 채운 저장소만으로는 묻지 않는다. */}
    {creating && draft && <WorkDialog title={t("newWorkTitle")} onClose={() => setCreating(false)} dirty={hasWorkDraftChanges(EMPTY_WORK_DRAFT, { ...draft, repo: undefined })} onDiscard={() => setDraft(null)}>
      <WorkEditor creating value={draft} dirty={hasWorkDraftChanges(EMPTY_WORK_DRAFT, draft)} onChange={(patch) => setDraft({ ...draft, ...patch })}
        onSave={() => { if (add(draft)) { setDraft(null); setCreating(false); select(null); void useWorkItemStore.getState().flush(); } }}
        onDiscard={() => { setDraft(null); setCreating(false); }} />
    </WorkDialog>}
    {transferring && <WorkTransferDialog onClose={() => setTransferring(false)} />}
    {planImporting && <PlanMarkdownDialog onClose={() => setPlanImporting(false)} />}
    {!deleting && !confirmation && detail()}
    </>}
    {/* 보내기 재시작 확인은 다른 머신 보드를 보고 있어도 띄운다(이 머신 보내기가 기다린다). */}
    {confirmation && createPortal(<div className="modal-backdrop" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); decideWorkSend(false); } }}>
      <section className="pixel-panel work-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="work-send-title" aria-describedby="work-send-body">
        <h2 id="work-send-title">{t("restartSendTitle")}</h2>
        <p id="work-send-body">{t("restartSendBody", { name: confirmation.agentName, title: confirmation.title })}</p>
        <p>{t("restartSendWarning")}</p>
        {confirmation.place && <p>{t("restartSendMove", { place: confirmation.place })}</p>}
        {confirmation.target.hasUncommitted && <p>{t("restartSendUncommitted")}</p>}
        <TerminalScreenPreview agentId={confirmation.agentId} />
        <div className="dialog-actions">
          <button className="pixel-btn" autoFocus onClick={() => decideWorkSend(false)}>{t("cancel")}</button>
          <span className="work-dialog-spacer" />
          <button className="pixel-btn danger" onClick={() => decideWorkSend(true)}>{t("restartSendConfirm")}</button>
        </div>
      </section>
    </div>, document.body)}
    {!remoteBoard && deleting && createPortal(<div className="modal-backdrop" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setDeleting(null); } }}>
      <section className="pixel-panel work-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="work-delete-title" aria-describedby="work-delete-body">
        <h2 id="work-delete-title">{t("deleteTitle")}</h2>
        <p id="work-delete-body">{t("deleteBody", { title: workItemTitle(deleting) })}</p>
        <div className="dialog-actions">
          <button className="pixel-btn" autoFocus onClick={() => setDeleting(null)}>{t("cancel")}</button>
          <span className="work-dialog-spacer" />
          <button className="pixel-btn danger" onClick={() => { remove(deleting.id); clearEdit(deleting.id); setDeleting(null); }}>{t("delete")}</button>
        </div>
      </section>
    </div>, document.body)}
  </>;
}

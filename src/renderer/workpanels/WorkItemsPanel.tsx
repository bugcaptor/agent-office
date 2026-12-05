import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { WorkItem } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { useWorkItemStore, WORK_STATUS_ORDER } from "./workItemStore";
import { WorkPanelFrame } from "./WorkPanelFrame";
import { validWorkLimits } from "./autoRunLimits";
import { WorkEditor } from "./WorkEditor";
import { EMPTY_WORK_DRAFT, hasWorkContent, hasWorkDraftChanges, workItemTitle, type WorkItemDraft } from "./workItemDraft";
import { WorkCardMonitor } from "./WorkCardMonitor";
import { useWorkMonitorStore } from "./workMonitor";
import { useSessionSummaryStore } from "./sessionSummaryStore";
import { defaultStartAgent, startWork, decideWorkSend, useWorkSendStore, workSendDisabledReason } from "./workSendStore";
import { inheritedRepo } from "./workStart";
import { sendErrorText } from "./sendErrorText";
import { AgentFace } from "./AgentFace";
import { showAgentFloor } from "../link/localFloors";
import { officeBus } from "../ipc/sessionBridge";
import { dependentCount, pendingPrerequisites } from "./workDependencies";
import { WorkDialog } from "./WorkDialog";
import { TaskChatButton, useTaskChatButton } from "./TaskChatButton";
import { WorkTransferDialog } from "./WorkTransferDialog";
import { PlanMarkdownDialog } from "./PlanMarkdownDialog";
import { AutoRunSection, blockedText } from "./AutoRunSection";
import { endAutoRun, runSteps, startAutoRun, startBlockedReason } from "./autoRun";
import { planLayout } from "./workPlans";
import { assigneeKey, MISSING_ASSIGNEE } from "./workItemFile";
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
import { projectCwd, projectNameFromCwd } from "../labels/labelText";
import { DiscussionSection } from "../discussion/DiscussionSection";
import { useRemoteFloors } from "../link/remoteFloors";
import { remoteSendBlocked } from "../link/remoteWork";
import { useDiscussionStore } from "../discussion/discussionStore";
import { findRemote } from "../link/remoteFloors";
import { selectBoard, useRemoteBoard } from "../link/remoteBoard";
import { WorkBoardBar } from "./WorkBoardBar";
import { RemoteBoardView } from "./RemoteBoardView";
import { useWorkGroupByStore } from "./panelLayoutStore";
import { groupByRepo, NO_REPO, REPO_FOLD, repoRefOfWork, useDirRepos } from "./repoGroups";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import type { RepoRef } from "@shared/types";

/** 호스트에서 받은 업무 묶음의 키(캐릭터 id와 겹치지 않는다). */
const RECEIVED_GROUP = "@received";

export function WorkItemsPanel() {
  const { t } = useTranslation("workpanels");
  const { t: tActivity } = useTranslation("activity");
  const { items, loaded, error, selectedId, add, edit, remove, select, reorder, load } = useWorkItemStore();
  const agents = useAppStore((s) => s.agents);
  const sessions = useAppStore((s) => s.sessions);
  const agentOrder = useAppStore((s) => s.agentOrder);
  const openTerminal = useAppStore((s) => s.openTerminal);
  const taskLabels = useAppStore((s) => s.taskLabels);
  const observerEnabled = useAppStore((s) => s.appSettings.observerEnabled);
  const busy = useWorkSendStore((s) => s.busy);
  const confirmation = useWorkSendStore((s) => s.confirmation);
  const summaries = useSessionSummaryStore((s) => s.summaries);
  const monitored = useWorkMonitorStore((s) => s.sessions);
  const collapsedGroups = useWorkGroupStore((s) => s.collapsed);
  // 큐 트리거는 이 머신에만 있다.
  const triggers = useQueueTriggerStore((s) => s.byRoot);
  // 머신 연동 호스트: 다른 머신 캐릭터도 담당이 될 수 있다(`기기id:캐릭터id`).
  const remoteOffice = useRemoteFloors((s) => s.office);
  const remoteNames: Record<string, string> = {};
  for (const machine of remoteOffice.machines) for (const c of machine.characters) remoteNames[c.id] = `${c.name} · ${machine.name}`;
  const known: Record<string, unknown> = { ...remoteNames, ...agents };
  const setGroupCollapsed = useWorkGroupStore((s) => s.setCollapsed);
  const groupBy = useWorkGroupByStore((s) => s.groupBy);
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
    // 보내기는 저장 후 초안 기준으로 판정한다. 담당은 시작할 때 정한다: 초안에 고른 캐릭터, 없으면 추천 1순위.
    const assignee = value.assigneeAgentId ?? defaultStartAgent(item);
    const waitingOn = value.status === "done" ? [] : pendingPrerequisites(value, items);
    const sending = !!busy[item.id];
    const agentBusy = !!assignee && Object.values(busy).includes(assignee);
    // 플랜 루트는 플랜 메모라 보내지 않는다. 자동 진행이 선행 태스크만 진행한다.
    const blockedReason = !hasWorkContent(value) ? undefined : item.queue ? "work-send-queue-root" : item.queueRoot && item.status !== "done" ? "work-send-queue-request"
      : scheduleTemplateOf(item, items) ? "work-send-schedule-template" : value.plan ? "work-send-plan-root" : waitingOn.length ? "work-send-blocked"
      : (assignee && remoteNames[assignee] ? remoteSendBlocked({ assigneeAgentId: assignee, repo: inheritedRepo(value, items) }) : workSendDisabledReason(assignee ? agents[assignee] : undefined)) ?? (agentBusy && !sending ? "work-send-busy" : undefined);
    const save = () => { edit(item.id, patch); clearEdit(item.id); setEditingId(null); void useWorkItemStore.getState().flush(); };
    // 보내기에 성공하면 팝업을 닫아 열린 터미널을 보여준다. 실패·확인 취소는 오류를 볼 수 있게 열어 둔다.
    const send = async () => {
      if (dirty) save();
      const before = item.sessionIds.length;
      await startWork(item.id, { agentId: assignee });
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
    return <WorkDialog key={item.id} title={workItemTitle(item)} id={item.id} onClose={() => select(null)}>
      {sessionId && <WorkCardMonitor sessionId={sessionId} assignee={item.assigneeAgentId} status={item.status} />}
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
        {terminalAgent && agents[terminalAgent] && <button className="pixel-btn" onClick={() => { select(null); showAgentFloor(terminalAgent); openTerminal(terminalAgent); }}>{t("terminal")}</button>}
        <button className="pixel-btn primary work-send-btn" disabled={sending || !!blockedReason || !hasWorkContent(value) || !validWorkLimits(value)} aria-describedby={blockedReason ? "work-send-hint" : undefined}
          onClick={() => void send()}>{t(sending ? "sending" : dirty ? "saveAndSend" : "send")}</button>
      </div>
      {chat.hint && <p id="work-chat-hint" className="work-send-hint">{chat.hint}</p>}
      {blockedReason && <p id="work-send-hint" className="work-send-hint">{sendErrorText(blockedReason)}</p>}
    </WorkDialog>;
  };
  // plan: 플랜 루트 카드(대기 줄 대신 진행도·접기·시작). member: 플랜 아래에 들인 카드(순서는 들여쓰기가 보여 주므로 후속 수는 뺀다).
  const card = (item: WorkItem, role?: { plan?: { done: number; total: number; expanded: boolean; toggle?: () => void }; member?: { unassigned: boolean }; queue?: { expanded: boolean; toggle?: () => void } }) => {
    const { sessionId, dirty, waitingOn } = cardState(item);
    const dependents = dependentCount(item.id, items);
    const plan = role?.plan;
    const queueHead = role?.queue;
    const run = item.autoRun;
    const startable = plan && (!run || run.state === "finished");
    const runner = startable ? defaultStartAgent(item) : undefined;
    const blocked = startable ? startBlockedReason(item, items, agents, observerEnabled, runner) : undefined;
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
        {role?.member?.unassigned && !byRepo && <small>{t("unassigned")}</small>}
        {byRepo && item.assigneeAgentId && !item.received && <small className="work-card-assignee">{agents[item.assigneeAgentId]?.name ?? remoteNames[item.assigneeAgentId] ?? t("missingAgent")}</small>}
        {item.received && <small className="work-received-chip" title={item.received.cwd}>{t("received.chip", { host: item.received.hostName || "?" })}{item.assigneeAgentId && agents[item.assigneeAgentId] ? ` · ${agents[item.assigneeAgentId].name}` : ""}</small>}
        {!plan && waitingOn.length > 0 && <small className="work-blocked">{t("blockedBy", { titles: waitingOn.map(workItemTitle).join(", ") })}</small>}
        {!plan && !role?.member && dependents > 0 && item.status !== "done" && <small>{t("dependents", { count: dependents })}</small>}</span>
    </button>;
    // 담당은 캐릭터 묶음 머리에 있으므로 카드에는 얼굴·이름을 다시 쓰지 않는다.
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
          onClick={() => { if (run) endAutoRun(item.id); startAutoRun(item.id, { runner }); }}>▶</button>}
      </div> : queueHead ? <div className="work-plan-head">
        <button type="button" className="work-plan-toggle" disabled={!queueHead.toggle} aria-expanded={queueHead.expanded} aria-label={t("queue.toggle")} title={t("queue.toggle")} onClick={queueHead.toggle}>{queueHead.expanded ? "▾" : "▸"}</button>
        {heading}
      </div> : heading}
      {sessionId && <WorkCardMonitor sessionId={sessionId} assignee={item.assigneeAgentId} status={item.status} />}
    </article>;
  };
  // 프로젝트는 머리 위 라벨과 같은 규칙: 지금 세션의 시작 폴더 기준, hook cwd가 그 밖으로 나갔을 때만 그쪽 폴더 이름.
  // 세션이 없거나 홈에서 떴으면 없다(캐릭터에는 작업 폴더가 없다).
  const projectOf = (agentId: string) => {
    const sess = sessions[agentId];
    const live = sess?.status === "starting" || sess?.status === "running";
    const cwd = live ? projectCwd(taskLabels[agentId], sess) : undefined;
    return cwd ? { cwd, name: projectNameFromCwd(cwd) } : undefined;
  };
  // 작업 큐: 요청(완료돼 떨어져 나간 것 포함)은 담당이 비어 있어도 루트의 묶음에 둔다. 끝나지 않은 요청은 루트 아래로 들인다.
  const queueRoots = new Map(items.filter((item) => item.queue).map((item) => [item.id, item]));
  const queueRootOf = (item: WorkItem) => (item.queueRoot ? queueRoots.get(item.queueRoot) : undefined);
  const queueClaimed = new Set(items.filter((item) => item.status !== "done" && queueRootOf(item) && queueRootOf(item)!.status !== "done").map((item) => item.id));
  const groupOf = (item: WorkItem): string => { const root = queueRootOf(item); const owner = root ?? item; return owner.received ? RECEIVED_GROUP : assigneeKey(owner, known); };
  // 저장소별 묶기: 업무에 정한 저장소(원격 배정 주소가 아는 저장소일 때) → 담당 캐릭터 저장소 → 저장소 없음.
  const byRepo = groupBy === "repo";
  const dirRepos = useDirRepos(Object.keys(agents).flatMap((id) => projectOf(id)?.cwd ?? []), byRepo && !remoteBoard);
  const repoOfAgent = (id?: string): RepoRef | undefined => {
    if (!id) return undefined;
    if (agents[id]) { const cwd = projectOf(id)?.cwd; return cwd ? dirRepos[cwd] : undefined; }
    return findRemote(remoteOffice, id)?.character.repo ?? undefined;
  };
  const knownRepos = [...Object.values(dirRepos), ...remoteOffice.machines.flatMap((m) => m.characters.flatMap((c) => c.repo ? [c.repo] : []))];
  const registry = useRepoRegistry((s) => s.repos);
  // 업무 저장소(자기 것 → 큐 루트 → 플랜 루트)를 등록부·아는 저장소로 푼다. 저장소를 정하지 않은 옛 업무만 담당 저장소로 대신한다.
  const repoOfItem = (item: WorkItem): RepoRef | undefined => {
    const owner = queueRootOf(item) ?? item;
    const ref = repoRefOfWork(inheritedRepo(owner, items), registry, knownRepos);
    return ref === undefined ? repoOfAgent(owner.assigneeAgentId) : ref ?? undefined;
  };
  // 저장소별이면 플랜 단계는 모두 루트 묶음에 둔다.
  const plans = planLayout(items, byRepo ? () => "" : groupOf);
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
  // 플랜 루트와 그 아래 들인 업무. 접힘은 캐릭터 묶음과 같은 저장소에 `plan:<id>`로 둔다.
  const planBlock = (root: WorkItem, groupKey: string) => {
    const members = plans.members.get(root.id) ?? [];
    const all = runSteps(root, items);
    const key = `plan:${root.id}`;
    const expanded = !collapsedGroups.includes(key) || members.some((item) => item.id === selectedId);
    return <div className="work-plan" key={root.id}>
      {card(root, { plan: { done: all.filter((item) => item.status === "done").length, total: all.length, expanded, toggle: members.length ? () => setGroupCollapsed(key, expanded) : undefined } })}
      {expanded && members.length > 0 && <div className="work-plan-members">
        {members.map((item) => card(item, { member: { unassigned: groupOf(item) !== groupKey } }))}
      </div>}
    </div>;
  };
  // 캐릭터(오피스 순서) → 미배정 → 삭제된 캐릭터 순. 캐릭터 묶음은 업무가 없어도 '＋'로 바로 만들 수 있게 보이고,
  // 미배정·삭제된 캐릭터 묶음은 업무가 있을 때만 보인다. agentOrder에 없는 캐릭터도 업무가 사라지지 않게 뒤에 붙인다.
  // 호스트에서 받은 업무는 맨 위 한 묶음, 다른 머신 캐릭터 묶음은 이 머신 캐릭터 뒤(업무가 있을 때만).
  const remoteKeys = Object.keys(remoteNames).filter((id) => items.some((item) => item.assigneeAgentId === id));
  type Group = { key: string; fold: string; name: string; items: WorkItem[]; agentId?: string; repo?: RepoRef };
  const groups: Group[] = byRepo
    ? groupByRepo(items.filter((item) => !plans.claimed.has(item.id) && !queueClaimed.has(item.id)), repoOfItem).map((g) => ({ key: g.key, fold: `${REPO_FOLD}${g.key}`, name: g.key === NO_REPO ? t("group.noRepo") : g.name, items: g.items, repo: g.repo }))
    : [RECEIVED_GROUP, ...new Set([...agentOrder.filter((id) => agents[id]), ...Object.keys(agents)]), ...remoteKeys, "", MISSING_ASSIGNEE].map((key) => ({
      key, fold: key, agentId: agents[key] ? key : undefined,
      name: key === RECEIVED_GROUP ? t("received.group") : key === "" ? t("unassigned") : key === MISSING_ASSIGNEE ? t("missingAgent") : agents[key]?.name ?? remoteNames[key],
      // 플랜 루트 아래로 옮긴 업무는 제 묶음에서 뺀다.
      items: items.filter((item) => groupOf(item) === key && !plans.claimed.has(item.id) && !queueClaimed.has(item.id)),
    })).filter((group) => group.items.length > 0 || agents[group.key]);
  // 묶음 머리의 이름과 작업 폴더(저장소별이면 저장소).
  const groupName = (name: string, project: { cwd?: string; name?: string } | undefined) => <span className="work-group-name"><strong>{name}</strong>
    {project && <small className={`work-group-project${project.name ? "" : " none"}`} title={project.cwd}>{project.name ?? t("homeFolder")}</small>}</span>;
  // 캐릭터를 지정하면 쓰던 초안은 살린 채 담당만 그 캐릭터로 바꾼다.
  const startNew = (assigneeAgentId: string) => {
    setDraft((current) => ({ ...(current ?? EMPTY_WORK_DRAFT), assigneeAgentId }));
    setCreating(true); setTransferring(false); select(null);
  };
  return <><WorkPanelFrame side="left" title={t("workTitle")}>
    <WorkBoardBar />
    {remoteBoard ? <RemoteBoardView deviceId={remoteBoard} /> : <>
    <div className="work-panel-actions">
      <button className="pixel-btn work-new-btn" disabled={!loaded} aria-expanded={creating} onClick={() => { setDraft((current) => current ?? { ...EMPTY_WORK_DRAFT }); setCreating(!creating); setTransferring(false); select(null); }}>{t(draft && !creating ? "resumeNewWork" : "newWork")}</button>
      <button className="pixel-btn" disabled={!loaded} aria-haspopup="dialog" aria-expanded={transferring} aria-label={t("transfer.open")} title={t("transfer.open")} onClick={() => { setTransferring(true); setCreating(false); select(null); }}>⇅</button>
      <button className="pixel-btn" disabled={!loaded} aria-haspopup="dialog" aria-expanded={planImporting} aria-label={t("planMd.button")} title={t("planMd.button")} onClick={() => { setPlanImporting(true); setCreating(false); select(null); }}>M↓</button>
      <button className="pixel-btn work-roles-btn" aria-haspopup="dialog" aria-label={t("discussion:roles.open")} title={t("discussion:roles.open")} onClick={() => useAppStore.getState().openModal({ kind: "roles" })}>🎭</button>
      <button className="pixel-btn work-discussion-btn" aria-haspopup="dialog" aria-label={t("discussion:board.open")} title={t("discussion:board.open")} onClick={() => { setCreating(false); setTransferring(false); select(null); useDiscussionStore.getState().openDialog({ kind: "new" }); }}>🗣</button>
    </div>
    {error && <div role="alert">{t(error === "load" ? "loadError" : "saveError")} <button className="pixel-btn" onClick={() => void (error === "load" ? load() : useWorkItemStore.getState().flush())}>{t("retry")}</button></div>}
    <DiscussionSection />
    {!items.length && loaded && <p className="work-muted">{t("emptyWork")}</p>}
    {groups.map(({ key, fold, name, items: owned, agentId, repo }) => {
      const project = agentId ? projectOf(agentId) : undefined;
      // 상태는 소제목 대신 카드의 칩·색 띠로 보여 주고, 완료만 맨 아래에 접어 둔다.
      const open = WORK_STATUS_ORDER.filter((status) => status !== "done").flatMap((status) => owned.filter((i) => i.status === status).sort((a, b) => a.order - b.order));
      const done = owned.filter((i) => i.status === "done").sort((a, b) => a.order - b.order);
      const remaining = open.length + open.reduce((sum, item) => sum + (plans.members.get(item.id)?.filter((member) => member.status !== "done").length ?? 0)
        + (item.queue ? items.filter((member) => member.queueRoot === item.id && queueClaimed.has(member.id)).length : 0), 0);
      return <details className={`work-group work-agent-group${byRepo ? " work-repo-group" : ""}${owned.length ? "" : " empty"}`} key={fold} open={!collapsedGroups.includes(fold)}
        onToggle={(e) => setGroupCollapsed(fold, !e.currentTarget.open)}>
        {/* 캐릭터 묶음은 얼굴·이름을 누르면 그 캐릭터 터미널이 열린다(오피스도 그 층으로). 접기·펴기는 ▸와 나머지 머리. */}
        <summary>{agentId ? <button type="button" className="work-group-open" aria-label={t("openTerminalOf", { name })} title={t("openTerminalOf", { name })}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); showAgentFloor(agentId); officeBus.emitAgentClicked(agentId); }}>
          <span className="work-group-face"><AgentFace agentId={agentId} /></span>{groupName(name, project)}</button> : groupName(name, project)}
          {/* 완료는 아래 접힌 묶음에 따로 세므로 머리에는 남은 업무만 센다. */}
          <span className={`work-group-count${remaining ? "" : " zero"}`} aria-label={t("workCount", { count: remaining })}>{remaining}</span>
          {/* summary 안의 버튼이라 기본 동작(묶음 접기·펴기)을 막는다. */}
          {repo && repo.kind !== "none" && <button type="button" className="pixel-btn work-group-memo" aria-label={t("group.memo", { name })} title={t("group.memo", { name })}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); useAppStore.getState().openModal({ kind: "repo-memo", repo }); }}>📝</button>}
          {agentId && <button type="button" className="pixel-btn work-group-add" disabled={!loaded} aria-label={t("newWorkFor", { name })} title={t("newWorkFor", { name })}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); startNew(agentId); }}>＋</button>}</summary>
        {open.map((item) => plans.members.has(item.id) ? planBlock(item, key) : item.queue ? queueBlock(item) : card(item))}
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
    {creating && draft && <WorkDialog title={t("newWorkTitle")} onClose={() => setCreating(false)}>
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

// src/renderer/workpanels/StartDialog.tsx
//
// 시작 창: 누구에게 맡길지 고른다. 보내기·플랜 ▶(진행자 1명)·예약/큐 켜기(켤 때 담당)·저장소로 시작이 모두 이 창을 쓴다
// (`pickStart`). 후보(얼굴·쉼/일하는 중·머신)에서 추천을 골라 두고, 같은 저장소 동시 작업을 경고하고, 고른 캐릭터의
// 세션을 새로 여는지·재시작하는지 보여 준다. 업무 보내기와 저장소로 시작은 CLI를 덮어쓸 수 있고, 저장소로 시작은 첫 지시와
// ‘업무로 남기기’를 받는다. 저장소 터미널(›_)은 같은 창에서 캐릭터를 골라 그 캐릭터의 터미널을 저장소(워크트리) 폴더에서 연다
// (맡길 캐릭터가 없을 때만 캐릭터 없는 저장소 터미널을 연다). 앱에 한 번 마운트한다(UIChrome).
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { AgentProfile, WorkAgent, WorkItem, WorkRepo } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { tauriApi } from "../ipc/tauriApi";
import { useRemoteFloors } from "../link/remoteFloors";
import { machineHasRepo, remoteSendBlocked } from "../link/remoteWork";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { checkoutForSession, plannedWorkDir, repoOptionLabel, repoWorktreeDefault, workRepoRef } from "../repoRegistry/workPlace";
import { AgentFace } from "./AgentFace";
import { WorkAgentFields } from "./WorkAgentFields";
import { useWorkItemStore } from "./workItemStore";
import { workItemTitle } from "./workItemDraft";
import { autoRunRunner, autoSendDisabledReason, newRepoWorktreeId, plannedCwd, recommendForStart, useWorkSendStore, workSendDisabledReason } from "./workSendStore";
import { inheritedRepo, localRepoIssue, repoKeyOf, resolveWorktree, worktreeOwner } from "./workStart";
import { startBlockedReason } from "./autoRun";
import { blockedText } from "./AutoRunSection";
import { codeText } from "./sendErrorText";
import { concurrentNames, initialPick, sessionNote, startRows, type SessionNote, type StartRow, type StartRowInput } from "./startDialogModel";
import { closeStartDialog, useStartDialog, type StartRequest } from "./startDialogStore";
import { TerminalScreenPreview } from "../terminal/TerminalScreenPreview";
import { openRepoTerminal } from "../repoTerminal/repoTerminalStore";

export function StartDialog() {
  const request = useStartDialog((s) => s.request);
  // 요청마다 새로 마운트해 고른 값·첫 지시가 이전 창에서 넘어오지 않게 한다.
  return request ? <StartDialogBody key={`${request.mode}:${request.itemId ?? request.repoId}:${request.cwd ?? ""}`} request={request} /> : null;
}

/** 시작할 곳: 업무(플랜·큐 루트)의 저장소나 등록부 항목. `worktreeId`는 업무의 워크트리 이름(`worktreeOwner`). */
interface Target { item?: WorkItem; repo?: WorkRepo; repoKey?: string; title: string; place: string; planned?: string; missing?: string; worktreeId?: string }

function StartDialogBody({ request }: { request: StartRequest }) {
  const { t } = useTranslation("workpanels");
  const { mode } = request;
  const titleId = useId();
  const items = useWorkItemStore((s) => s.items);
  const registry = useRepoRegistry((s) => s.repos);
  const agents = useAppStore((s) => s.agents);
  const agentOrder = useAppStore((s) => s.agentOrder);
  const sessions = useAppStore((s) => s.sessions);
  // CLI가 켜지거나 꺼져도 셸 세션 자체는 계속 running이다. 추천은 CLI 상태도 다시 본다.
  useAppStore((s) => s.agentClis);
  const timeTracking = useAppStore((s) => s.timeTracking);
  const observerEnabled = useAppStore((s) => s.appSettings.observerEnabled);
  const sendBusy = useWorkSendStore((s) => s.busy);
  const machines = useRemoteFloors((s) => s.office.machines);
  const worktreeDefault = useAppStore((s) => s.appSettings.workWorktreeDefault);

  const target = useMemo((): Target | undefined => {
    if (mode === "repo" || mode === "terminal") {
      const entry = registry.find((r) => r.id === request.repoId);
      if (!entry) return undefined;
      const place = repoOptionLabel(registry, entry) + (mode === "terminal" && request.worktreeLabel ? ` ⎇ ${request.worktreeLabel}` : "");
      return { repo: workRepoRef(entry), repoKey: entry.id, title: entry.name, place, planned: (mode === "terminal" && request.cwd) || entry.path,
        ...entry.folderMissing ? { missing: "work-repo-folder-missing" } : {} };
    }
    const item = items.find((i) => i.id === request.itemId);
    if (!item) return undefined;
    const repo = inheritedRepo(item, items);
    const place = plannedWorkDir(registry, repo, "", false);
    const worktreeId = worktreeOwner(item, items);
    return {
      item, repo, repoKey: place.kind === "dir" ? place.repo.id : repoKeyOf(registry, repo), title: workItemTitle(item),
      place: place.kind === "dir" ? repoOptionLabel(registry, place.repo) : !repo || repo.none ? t("group.noRepo") : t("start.unknownRepo"),
      planned: plannedCwd(registry, repo, worktreeId),
      missing: localRepoIssue(registry, repo),
      worktreeId,
    };
  }, [mode, request.repoId, request.itemId, request.cwd, request.worktreeLabel, items, registry, t]);

  // 저장소로 여는 창은 그 폴더가 아직 있는지 다시 확인한다(목록을 읽은 뒤 지웠거나, 뗀 디스크를 다시 붙였을 수 있다).
  useEffect(() => { if (mode === "repo" || mode === "terminal") void useRepoRegistry.getState().load(); }, [mode]);

  const candidates = useMemo((): StartRowInput[] => {
    if (!target) return [];
    const busyAgents = new Set(Object.values(sendBusy));
    const local: StartRowInput[] = agentOrder.flatMap((id) => {
      const agent: AgentProfile | undefined = agents[id];
      if (!agent || agent.startupCommand?.trim()) return [];
      const session = sessions[id];
      const live = session?.status === "running" || session?.status === "starting";
      const phase = timeTracking[id]?.phase;
      const state = session?.status === "starting" ? "starting" : busyAgents.has(id) || autoRunRunner(id) ? "busy" : phase === "waiting" ? "waiting" : phase === "working" ? "working" : "idle";
      const blocked = mode === "plan" ? startBlockedReason(target.item!, items, agents, observerEnabled, id)
        : mode === "queue" || mode === "schedule" ? target.missing ?? autoSendDisabledReason(agent)
        : target.missing ?? workSendDisabledReason(agent);
      const checkout = live && !session.home ? checkoutForSession(registry, session) : undefined;
      return [{ id, name: agent.name, state, sessionRepoKey: live ? checkout?.id ?? session.repoKey ?? (session.home ? "~" : undefined) : undefined, blocked }];
    });
    // 다른 머신 캐릭터: 업무 보내기·플랜 진행자·예약 담당만(큐와 저장소로 시작은 이 머신에서 돈다). 그 저장소가 등록된
    // 머신의 캐릭터만 세운다(저장소 없음이면 모든 머신).
    const remoteMachines = mode === "work" || mode === "plan" || mode === "schedule" ? machines.filter((m) => machineHasRepo(target.repo, m)) : [];
    const remote: StartRowInput[] = remoteMachines.flatMap((m) => m.characters.map((c): StartRowInput => ({
      id: c.id, name: c.name, machine: m.name,
      state: !m.online ? "offline" : c.needsHuman ? "waiting" : c.liveCli ? "working" : "idle",
      sessionRepoKey: c.repo?.key,
      blocked: mode === "plan" ? startBlockedReason(target.item!, items, agents, observerEnabled, c.id) : remoteSendBlocked({ assigneeAgentId: c.id, repo: target.repo }),
    })));
    return [...local, ...remote];
  }, [target, agentOrder, agents, sessions, timeTracking, sendBusy, machines, mode, items, observerEnabled, registry]);
  const recommended = target ? recommendForStart({
    item: target.item,
    eligible: (id) => candidates.some((row) => row.id === id && !row.blocked),
  })?.agentId : undefined;
  const rows = useMemo((): StartRow[] => startRows(candidates, { recommended, repoKey: target?.repoKey }),
    [candidates, recommended, target?.repoKey]);

  const [picked, setPicked] = useState<string | undefined>(() => initialPick(rows, request.agentId));
  // 고른 캐릭터가 막히면(세션 상태가 바뀌면) 다른 후보로 옮긴다.
  useEffect(() => { setPicked((current) => initialPick(rows, current)); }, [rows]);
  const pickedRow = rows.find((row) => row.id === picked);
  const remotePick = !!pickedRow?.machine;

  // CLI 덮어쓰기: 업무 보내기는 업무에 저장된 지정이 처음 값, 저장소로 시작은 캐릭터 기본값.
  const withAgent = mode === "work" || mode === "repo";
  const initial = mode === "repo" ? request.initial : undefined;
  const [agent, setAgent] = useState<WorkAgent | undefined>(() => initial?.agent ?? target?.item?.agent);
  const [text, setText] = useState(initial?.text ?? "");
  const [branch, setBranch] = useState(initial?.branch ?? "");
  const [openingTerminal, setOpeningTerminal] = useState(false);
  const [terminalError, setTerminalError] = useState<string>();
  // 저장소로 시작의 첫 지시는 기본으로 업무 카드로 남긴다(끄면 카드 없이 보낸다).
  const [keepAsTask, setKeepAsTask] = useState(initial?.keepAsTask ?? true);
  // 워크트리/저장소에서 바로: 저장소를 정한 업무 보내기와, 첫 지시가 있는 저장소로 시작. 처음 값은 업무 설정, 없으면 설정
  // 기본값. 이번 시작에만 쓴다. 업무 없는 저장소로 시작은 새 워크트리 이름을 창에서 정해 미리 보고 그대로 쓴다.
  const withWorktree = mode === "work" ? !!target?.repo && !target.repo.none : mode === "repo" && !!text.trim();
  const repoDefault = repoWorktreeDefault(registry, target?.repo, worktreeDefault);
  const [worktree, setWorktree] = useState<boolean>(() => initial?.worktree ?? target?.repo?.worktree ?? repoDefault);
  const [repoWorktreeId] = useState(newRepoWorktreeId);
  const worktreeId = mode === "repo" ? repoWorktreeId : target?.worktreeId;
  const planned = withWorktree && worktreeId ? plannedCwd(registry, resolveWorktree(target?.repo, worktree, repoDefault), worktreeId) : target?.planned;

  // 고른 캐릭터의 지금 세션: 새로 여는지·그대로 보내는지·재시작하는지. 지금 보내는 시작(업무·저장소)만 본다.
  const [note, setNote] = useState<{ agentId: string; note: SessionNote; uncommitted: boolean } | undefined>();
  const keepRunning = mode === "terminal" || (mode === "repo" && !text.trim() && !branch.trim());
  useEffect(() => {
    setNote(undefined);
    if (!picked || remotePick || !planned || (mode !== "work" && mode !== "repo" && mode !== "terminal")) return;
    let alive = true;
    void tauriApi.inspectWorkSendTarget(picked, planned).then((found) => {
      if (alive) setNote({ agentId: picked, note: sessionNote(found, { keepRunning }), uncommitted: found.hasUncommitted });
    }, () => { /* 모르면 표시하지 않는다(시작할 때 다시 판정한다) */ });
    return () => { alive = false; };
  }, [picked, remotePick, planned, mode, keepRunning]);

  if (!target) {
    return <Shell titleId={titleId} title={t("start.missing")} onCancel={() => closeStartDialog(undefined)}>
      <p className="work-send-hint">{t(mode === "repo" || mode === "terminal" ? "start.repoGone" : "start.itemGone")}</p>
    </Shell>;
  }

  const repoEntry = mode === "repo" || mode === "terminal" ? registry.find((r) => r.id === request.repoId) : undefined;
  const others = concurrentNames(rows, picked);
  const canStart = !!pickedRow && !pickedRow.blocked && !openingTerminal;
  const confirm = () => {
    if (!picked || !canStart) return;
    const changed = withAgent && JSON.stringify(agent ?? null) !== JSON.stringify(target.item?.agent ?? null);
    closeStartDialog({
      agentId: picked,
      ...withAgent ? { agent, agentChanged: mode === "work" ? changed : undefined } : {},
      ...mode === "repo" && text.trim() ? { text, keepAsTask } : {},
      ...mode === "repo" && branch.trim() ? { branch: branch.trim() } : {},
      ...withWorktree ? { worktree } : {},
      ...withWorktree && mode === "repo" && worktree && !keepAsTask ? { worktreeId: repoWorktreeId } : {},
    });
  };
  const blockText = (code: string, agentId?: string) => (mode === "plan" ? blockedText(t, code, target.item!, items, agentId) : codeTextOf(t, code));
  // 터미널만 열기: 고른 캐릭터의 터미널을 저장소 폴더(브랜치 칸 반영)에서 연다(첫 지시·CLI 없이).
  const terminalOnly = () => {
    if (!picked || !canStart) return;
    closeStartDialog({ agentId: picked, terminalOnly: true, ...branch.trim() ? { branch: branch.trim() } : {} });
  };
  // 맡길 캐릭터가 하나도 없을 때만: 캐릭터 없는 저장소 터미널.
  const openPlainTerminal = async () => {
    if (!repoEntry || openingTerminal) return;
    setOpeningTerminal(true);
    setTerminalError(undefined);
    try {
      const wanted = mode === "repo" ? branch.trim() : "";
      const cwd = mode === "terminal" && request.cwd ? request.cwd
        : wanted ? await tauriApi.repoPrepareWork("", { ...workRepoRef(repoEntry), branch: wanted, worktree: false }) : repoEntry.path;
      const error = await openRepoTerminal({ cwd, label: repoEntry.name, repoId: repoEntry.id, ...mode === "terminal" && request.worktreeLabel ? { worktreeLabel: request.worktreeLabel } : {} });
      if (error) setTerminalError(error);
      else if (useStartDialog.getState().request === request) closeStartDialog(undefined);
    } catch (error) {
      setTerminalError(error instanceof Error ? error.message : String(error));
    } finally {
      setOpeningTerminal(false);
    }
  };

  const worktreeField = withWorktree && <fieldset className="start-worktree work-plain-fieldset" role="radiogroup" aria-label={t("start.worktree.label")}>
    <legend className="form-label-text">{t("start.worktree.label")}</legend>
    <label className="work-plan-root-toggle"><input type="radio" name={`${titleId}-worktree`} checked={worktree} onChange={() => setWorktree(true)} />{t("start.worktree.on")}</label>
    <label className="work-plan-root-toggle"><input type="radio" name={`${titleId}-worktree`} checked={!worktree} onChange={() => setWorktree(false)} />{target.repo?.branch ? t("start.worktree.branch", { branch: target.repo.branch }) : t("start.worktree.off")}</label>
  </fieldset>;

  return <Shell titleId={titleId} title={t(`start.title.${mode}`, { title: target.title })} onCancel={() => closeStartDialog(undefined)}
    onSubmit={confirm}>
    <p className="start-where"><span className="work-view-label">{t("start.where")}</span> <strong>{target.place}</strong></p>
    <p className="work-muted">{t(`start.hint.${mode}`)}</p>
    {target.missing && <p className="work-send-hint" role="alert">{codeTextOf(t, target.missing)}</p>}
    <div className="start-candidates" role="radiogroup" aria-label={t("start.candidates")}>
      {rows.length === 0 && <p className="work-muted">{t("start.noCandidates")}</p>}
      {rows.map((row) => <label key={row.id} className={`start-candidate state-${row.state}${row.id === picked ? " picked" : ""}${row.blocked ? " blocked" : ""}`}
        title={row.blocked ? blockText(row.blocked, row.id) : undefined}>
        <input type="radio" name={titleId} value={row.id} checked={row.id === picked} disabled={!!row.blocked} onChange={() => setPicked(row.id)} />
        <span className="start-face"><AgentFace agentId={row.id} /></span>
        <span className="start-name"><strong>{row.name}</strong>
          <small>{t(`start.state.${row.state}`)}{row.machine ? ` · ${row.machine}` : ""}{row.sessionRepoKey && row.sessionRepoKey !== "~" ? ` · ${registry.find((r) => r.id === row.sessionRepoKey)?.name ?? row.sessionRepoKey.split(/[/:]/u).pop()}` : ""}</small></span>
        {row.recommended && <span className="start-chip recommended">{t("start.recommended")}</span>}
        {row.sameRepo && <span className="start-chip same-repo">{t("start.sameRepo")}</span>}
      </label>)}
    </div>
    {pickedRow?.blocked && <p className="work-send-hint" role="alert">{blockText(pickedRow.blocked, pickedRow.id)}</p>}
    {!pickedRow && !target.missing && rows.length > 0 && rows.every((row) => row.blocked) && <p className="work-send-hint" role="alert">{blockText(rows[0].blocked!, rows[0].id)}</p>}
    {others.length > 0 && <p className="work-send-hint start-concurrent" role="status">{t("start.concurrent", { names: others.join(", "), place: target.place })}</p>}
    {note && note.agentId === picked && <p className={`start-session-note note-${note.note}`} role="status">
      {t(`start.session.${note.note}`, { place: target.place })}{note.uncommitted && (note.note === "restart" || note.note === "restart-move") ? ` ${t("start.session.uncommitted")}` : ""}</p>}
    {note && note.agentId === picked && (note.note === "restart" || note.note === "restart-move") && <TerminalScreenPreview agentId={picked} />}
    {mode === "work" && worktreeField}
    {withAgent && <WorkAgentFields value={agent} inherited={picked ? agents[picked]?.defaultAgent : undefined} hideEffective={remotePick} onChange={setAgent} />}
    {mode === "repo" && <>
      {repoEntry?.kind !== "folder" && <label className="start-text">{t("repo.branch")}<input value={branch} spellCheck={false} onChange={(e) => setBranch(e.target.value)} /></label>}
      <label className="start-text">{t("start.firstPrompt")}<textarea rows={3} value={text} placeholder={t("start.firstPromptPlaceholder")} onChange={(e) => setText(e.target.value)} /></label>
      <label className="work-plan-root-toggle"><input type="checkbox" checked={keepAsTask} disabled={!text.trim()} onChange={(e) => setKeepAsTask(e.target.checked)} />{t("start.keepAsTask")}</label>
      {/* 첫 지시를 쓰면 나타난다(지시 없는 열기는 저장소 폴더 그대로). */}
      {worktreeField}
    </>}
    {terminalError && <p className="work-send-hint" role="alert">{codeTextOf(t, terminalError)}</p>}
    <div className="work-dialog-actions">
      <button type="button" className="pixel-btn" onClick={() => closeStartDialog(undefined)}>{t("cancel")}</button>
      <span className="work-dialog-spacer" />
      {repoEntry && rows.length === 0 && <button type="button" className="pixel-btn start-terminal-plain" disabled={openingTerminal || !!target.missing} onClick={() => void openPlainTerminal()}>›_ {t("start.terminalPlain")}</button>}
      {mode === "repo" && rows.length > 0 && <button type="button" className="pixel-btn start-terminal-only" disabled={!canStart} onClick={terminalOnly}>›_ {t("start.terminalOnly")}</button>}
      <button type="submit" className="pixel-btn primary start-confirm" disabled={!canStart}>{t(`start.confirm.${mode}`)}</button>
    </div>
  </Shell>;
}

/** 막힘 코드 → 문구(보내기 오류·저장소 없음·머신 연동). */
function codeTextOf(t: (key: string, options?: Record<string, unknown>) => string, code: string): string {
  return codeText(t, code);
}

/** 창 틀: 배경·Esc·배경 클릭은 취소. */
function Shell({ titleId, title, onCancel, onSubmit, children }: { titleId: string; title: string; onCancel(): void; onSubmit?(): void; children: ReactNode }) {
  const { t } = useTranslation("workpanels");
  const ref = useRef<HTMLFormElement>(null);
  // 열 때 골라 둔 후보(없으면 첫 입력)에 포커스를 둔다.
  useEffect(() => { ref.current?.querySelector<HTMLElement>("input:checked, input:not(:disabled), button")?.focus(); }, []);
  return createPortal(<div className="modal-backdrop start-dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}
    onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
    <form className="pixel-panel work-detail-dialog start-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}
      ref={ref} onSubmit={(e) => { e.preventDefault(); onSubmit?.(); }}>
      <header className="work-dialog-header">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="pixel-btn work-dialog-close" aria-label={t("collapseWork")} title={t("collapseWork")} onClick={onCancel}>×</button>
      </header>
      {children}
    </form>
  </div>, document.body);
}

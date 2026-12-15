import { create } from "zustand";
import { nanoid } from "nanoid";
import type { AgentProfile, RepoEntry, WorkAgent, WorkItem, WorkRepo, WorkSendTarget } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { tauriApi } from "../ipc/tauriApi";
import { flushPersistence } from "../store/persist";
import { reserveSessionReplacement, runGuardedCreateSession } from "../ipc/sessionBridge";
import { normalizeWorkAgent } from "../profile/generate";
import { useWorkItemStore } from "./workItemStore";
import { workItemTitle } from "./workItemDraft";
import { reconcileWorkMonitor } from "./workMonitor";
import { linkWorkSession } from "./sessionSummaryStore";
import { pendingPrerequisites } from "./workDependencies";
import { scheduleTemplateOf } from "./workSchedule";
import { checkoutForSession, plannedWorkDir, repoOptionLabel, repoWorktreeDefault, workPlace, workRepoRef } from "../repoRegistry/workPlace";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { remoteAtWork } from "../link/remoteFloors";
import { isRemoteAgentId, remoteAssignee, repoIssue, sendRemoteWork } from "../link/remoteWork";
import { inheritedRepo, localRepoIssue, recommendStartAgent, resolveWorktree, worktreeOwner, sameRepoWorkers, sessionStep, type StartCandidate, type StartPick } from "./workStart";

/** 재시작 확인창. `place`는 폴더가 달라 옮겨 여는 곳(저장소 이름, 홈이면 `~`). */
interface Confirmation { itemId: string; title: string; agentId: string; agentName: string; target: WorkSendTarget; place?: string }
export const useWorkSendStore = create<{ busy: Record<string, string>; confirmation: Confirmation | null }>(() => ({ busy: {}, confirmation: null }));
const active = new Map<string, { itemId: string; promise: Promise<StartWorkResult> }>();
let decide: ((accepted: boolean) => void) | undefined;
export function decideWorkSend(accepted: boolean): void { const resolve = decide; decide = undefined; useWorkSendStore.setState({ confirmation: null }); resolve?.(accepted); }
export function hasPendingWorkSends(): boolean { return active.size > 0; }
/** 종료 시 확인 대기는 취소하고 이미 시작한 보내기는 결과/저장을 기다린다. */
export async function settleWorkSends(): Promise<void> {
  decideWorkSend(false);
  await Promise.all([...active.values()].map((job) => job.promise));
}
function snapshot(item: WorkItem, agent: AgentProfile): string {
  return JSON.stringify([item.title, item.body, item.assigneeAgentId, item.agent, item.repo, agent.id, agent.shell, agent.defaultAgent, agent.startupCommand, agent.personalityPrompt]);
}
/** 자동 진행의 진행자. 시작할 때 고른 한 명(`autoRun.runner`), 옛 실행은 루트 담당. */
export function runnerOf(root: Pick<WorkItem, "autoRun" | "assigneeAgentId">): string | undefined {
  return root.autoRun?.runner ?? root.assigneeAgentId;
}
/** 플랜 자동 진행이 이 캐릭터를 진행자로 쓰는 중인가. */
export function planRunRunner(agentId: string): WorkItem | undefined {
  return useWorkItemStore.getState().items.find((i) => i.autoRun?.state === "running" && runnerOf(i) === agentId);
}
/** 자동 진행(플랜, 또는 요청을 처리 중인 작업 큐)이 이 캐릭터를 쓰는 중인가. 사람이 보내면 그 일을 끊는다. */
export function autoRunRunner(agentId: string): WorkItem | undefined {
  return planRunRunner(agentId) ?? useWorkItemStore.getState().items.find((i) => i.queue?.current?.agentId === agentId);
}
function profileError(agent: AgentProfile | undefined, auto = false): string | undefined {
  if (!agent) return "work-send-agent-missing";
  if (!auto && autoRunRunner(agent.id)) return "work-send-auto-run";
  if (useAppStore.getState().sessions[agent.id]?.status === "starting") return "work-send-busy";
  if (agent.startupCommand?.trim()) return "work-send-profile-unsupported";
  return undefined;
}
export function workSendDisabledReason(agent: AgentProfile | undefined): string | undefined { return profileError(agent); }
/** 자동 보내기(작업 큐)가 보기 전에 알 수 있는 막힘. 자동 진행 중인지는 부르는 쪽이 따로 본다. */
export function autoSendDisabledReason(agent: AgentProfile | undefined): string | undefined { return profileError(agent, true); }

// ── 담당 후보와 추천 ───────────────────────────────────────────────────

/** 이 머신의 담당 후보(시작 명령 캐릭터 제외)와 턴·CLI 상태. */
export function startCandidates(): StartCandidate[] {
  const app = useAppStore.getState();
  const busy = new Set(Object.values(useWorkSendStore.getState().busy));
  return app.agentOrder.flatMap((id) => {
    const agent = app.agents[id];
    if (!agent || agent.startupCommand?.trim()) return [];
    const session = app.sessions[id];
    const phase = app.timeTracking[id]?.phase;
    const idle = phase !== "working" && phase !== "waiting" && session?.status !== "starting" && !busy.has(id) && !autoRunRunner(id);
    const terminal = app.agentClis[id] ? "agent" : session?.status === "running" ? "shell" : "none";
    return [{ id, idle, terminal, lastTouchedAt: session?.lastActivityAt ?? agent.createdAt }];
  });
}
/** 지금 세션을 띄운 캐릭터들의 저장소(같은 저장소 동시 작업 경고용). */
function liveSessions(): { agentId: string; repoKey?: string; active: boolean }[] {
  const sessions = useAppStore.getState().sessions;
  const registry = useRepoRegistry.getState().repos;
  return Object.values(sessions).map((s) => ({
    agentId: s.agentId, repoKey: checkoutForSession(registry, s)?.id ?? s.repoKey, active: s.status === "running" || s.status === "starting",
  }));
}
/** 시작 담당 추천. 원격은 기존처럼 지난 담당만 후보에 넣되, 턴 상태를 알 수 없는 CLI 세션은 추천하지 않는다. */
export function recommendForStart({ item, eligible }: { item?: WorkItem; eligible?: (id: string) => boolean } = {}): StartPick | undefined {
  const items = useWorkItemStore.getState().items;
  const repos = useRepoRegistry.getState().repos;
  const repo = item ? inheritedRepo(item, items) : undefined;
  const last = item?.assigneeAgentId ?? item?.lastAssigneeAgentId;
  const remote = remoteAssignee(last);
  const candidates = localRepoIssue(repos, repo) ? [] : startCandidates();
  if (remote?.machine.online && !repoIssue(repo, remote.machine)) {
    const { character } = remote;
    const cli = remoteAtWork(character);
    candidates.push({ id: character.id, idle: !cli && !character.needsHuman && character.sessionState !== "starting",
      terminal: cli ? "agent" : character.sessionState === "running" ? "shell" : "none" });
  }
  return recommendStartAgent(eligible ? candidates.filter((c) => eligible(c.id)) : candidates);
}
/** 고르는 창 없이 시작할 때(웹·예약 켜기·옛 버튼)의 담당: 추천 1순위. */
export function defaultStartAgent(item: WorkItem): string | undefined {
  return recommendForStart({ item })?.agentId;
}
/** 같은 저장소에서 지금 세션을 띄운 다른 캐릭터(시작 창·CLI가 경고로 보여 준다). */
export function concurrentWorkers(repoKey: string | undefined, agentId: string): string[] {
  return sameRepoWorkers(repoKey, agentId, liveSessions());
}

// ── 시작 ──────────────────────────────────────────────────────────────

/** 시작 옵션. 자동 진행·예약·큐·웹 상태판·받은 업무가 함께 쓴다. */
export interface StartWorkOptions {
  /** 맡길 캐릭터. 없으면 추천 규칙(`recommendForStart`)으로 고른다. 시작할 때 업무 담당으로 기록한다. */
  agentId?: string;
  /** 사람이 다른 곳(웹 상태판·CLI `--restart`)에서 이미 재시작을 허락했다. 확인창 없이 재시작하되 미제출 입력이 있으면 실패한다. */
  restart?: boolean;
  /** 재시작이 필요할 때 확인창을 띄우지 않고 `work-send-restart-required`로 거절한다(CLI). */
  noPrompt?: boolean;
  /** 재시작이 필요하면 확인창 없이 재시작한다. 미제출 사람 입력이 있으면 재시작하지 않고 실패한다. 터미널을 열지 않는다. */
  auto?: boolean;
  /** 자동 진행: 새 세션으로 바꿀 때 옛 세션에 쓰다 만 사람 입력이 있어도 함께 버린다. */
  overHumanInput?: boolean;
  /** 사람이 지켜보지 않는 보내기(작업 큐): CLI를 승인 묻기 없이 띄운다(codex 승인·샌드박스 생략). */
  unattended?: boolean;
  /** 프롬프트 본문 뒤에 붙일 자동 진행 맥락. 업무에는 저장하지 않는다. */
  appendBody?: string;
  /** 업무 저장소 대신 이 저장소에서 연다(자동 진행 단계: 단계 repo ?? 루트 repo). */
  repo?: WorkRepo;
  /** 호스트에서 받은 업무: 이 폴더에서 새 세션을 열어 보낸다(세션이 있으면 재시작한다). */
  cwd?: string;
  /** 이번 시작에만 워크트리 여부를 덮어쓴다(시작 창). 업무에는 저장하지 않는다. 없으면 업무 값 → 설정 기본값. */
  worktree?: boolean;
}
/** 시작 결과. `sessionId`가 있으면 보냈고, `error`는 업무 `lastError`와 같은 코드다. */
export interface StartWorkResult {
  agentId?: string; sessionId?: string; error?: string; cancelled?: boolean;
  /** 저장소로 시작: 첫 지시를 담은 업무 카드(업무로 남긴 카드, 또는 카드 없이 시작하다 실패해 남긴 ‘할 일’ 카드). */
  itemId?: string;
  /** 카드 없이 시작하다 실패해 첫 지시를 ‘할 일’ 카드(`itemId`)로 돌려놓았다. */
  recovered?: boolean;
}

/**
 * 업무를 보낼 폴더(검사용, 부수 효과 없음). 홈은 `~`, 이 머신에 없는 저장소면 undefined. 시작 창의 재시작 표시도 쓴다.
 * `worktreeId`는 워크트리 이름(`worktreeOwner`), 저장소에 `worktree`가 없으면 설정 기본값을 따른다.
 */
/** 업무 저장소 값의 워크트리 기본값(등록부 저장소 기본값 → 설정 `workWorktreeDefault`). */
export function worktreeDefaultFor(repo: WorkRepo | undefined): boolean {
  return repoWorktreeDefault(useRepoRegistry.getState().repos, repo, useAppStore.getState().appSettings.workWorktreeDefault);
}

export function plannedCwd(repos: readonly RepoEntry[], repo: WorkRepo | undefined, worktreeId: string): string | undefined {
  const place = plannedWorkDir(repos, repo, worktreeId, useAppStore.getState().appSettings.workWorktreeDefault);
  return place.kind === "dir" ? place.path : place.kind === "home" ? "~" : undefined;
}
/** 확인창에 적을 옮겨 갈 곳. */
function placeName(repos: readonly RepoEntry[], repo: WorkRepo | undefined, cwd: string | undefined): string {
  const place = plannedWorkDir(repos, repo, "", false);
  if (place.kind === "dir") return repoOptionLabel(repos, place.repo);
  return cwd && cwd !== "~" ? cwd : "~";
}
/**
 * 새 세션을 열 폴더를 준비한다. 브랜치·워크트리가 있으면 네이티브가 git으로 맞추고, 아니면 등록부 경로(+하위 경로). 홈이면
 * undefined. `repo.worktree`는 `resolveWorktree`로 정해 둔 값이다.
 */
async function preparedCwd(repo: WorkRepo | undefined, worktreeId: string, planned: string, label: string): Promise<string | undefined> {
  if (repo && !repo.none && (repo.branch?.trim() || repo.worktree)) return tauriApi.repoPrepareWork(worktreeId, repo, label);
  return planned === "~" ? undefined : planned;
}

/** 세션을 정한 폴더에 맞추고(필요하면 열거나 재시작) 보낼 세션을 돌려준다. 취소면 undefined. */
async function sessionFor(agent: AgentProfile, job: {
  itemId: string; title: string; planned: string; place: string; prepare(): Promise<string | undefined>;
  options: StartWorkOptions & { fresh?: boolean; keepRunning?: boolean; branch?: string }; unchanged(): void;
}): Promise<{ target: WorkSendTarget; freshSession: boolean } | undefined> {
  const { options, unchanged } = job;
  let target = await tauriApi.inspectWorkSendTarget(agent.id, job.planned);
  unchanged();
  // 지시 없이 저장소만 여는 시작: 같은 폴더의 세션이면 CLI가 떠 있어도 그대로 둔다.
  if (options.keepRunning && target.sessionId && !target.cwdMismatch) return { target, freshSession: false };
  const step = sessionStep(target, { auto: options.auto, restart: options.restart, overHumanInput: options.overHumanInput, fresh: options.fresh, noPrompt: options.noPrompt });
  if (step.kind === "error") throw new Error(step.code);
  if (step.kind === "send") {
    if (options.branch) {
      await job.prepare();
      unchanged();
    }
    return { target, freshSession: false };
  }
  if (step.kind === "confirm") {
    // 다른 캐릭터의 확인창도 하나씩만 연다. 사용자가 다시 눌러 진행할 수 있다.
    if (decide) throw new Error("work-send-busy");
    const accepted = await new Promise<boolean>((resolve) => {
      decide = resolve;
      useWorkSendStore.setState({ confirmation: { itemId: job.itemId, title: job.title, agentId: agent.id, agentName: agent.name, target, ...target.cwdMismatch ? { place: job.place } : {} } });
    });
    if (!accepted) return undefined;
  }
  unchanged();
  if (step.kind === "create") {
    const cwd = await job.prepare();
    const release = reserveSessionReplacement(agent.id);
    if (!release) throw new Error("work-send-busy");
    let result;
    try {
      useAppStore.getState().setSessionState({ agentId: agent.id, status: "starting" });
      result = await runGuardedCreateSession(agent.id, cwd ? { cwd } : undefined, { strictCwd: true });
    } finally { release(); }
    if (!result || result.state !== "running") throw new Error("work-send-create-failed");
    target = await tauriApi.inspectWorkSendTarget(agent.id);
    if (target.sessionId !== result.sessionId) throw new Error("work-send-session-changed");
    return { target, freshSession: true };
  }
  // 사람이 누른 시작이면, 세션이 일하던 워크트리에 병합 안 된 작업을 두고 다른 폴더로 옮기기 전에 한 번 더 묻는다.
  if (!options.auto) {
    const { confirmLeavingWorktree } = await import("../repoRegistry/worktreeLeftoverStore");
    if (!(await confirmLeavingWorktree(agent.id, job.planned === "~" ? undefined : job.planned))) return undefined;
  }
  const confirmed = target;
  const current = await tauriApi.inspectWorkSendTarget(agent.id);
  unchanged();
  if (current.sessionId !== confirmed.sessionId || current.humanInputRevision !== confirmed.humanInputRevision) throw new Error("work-send-human-input");
  const cwd = await job.prepare();
  const { restartAgentSession } = await import("../agent/restartAgentSession");
  unchanged();
  const result = await restartAgentSession(agent.id, { cwd, strictCwd: true, expected: { sessionId: confirmed.sessionId!, humanInputRevision: confirmed.humanInputRevision } });
  if (!result || result.state !== "running") throw new Error("work-send-create-failed");
  target = await tauriApi.inspectWorkSendTarget(agent.id);
  if (target.sessionId !== result.sessionId) throw new Error("work-send-session-changed");
  return { target, freshSession: true };
}

function runJob(agentId: string, itemId: string, work: () => Promise<StartWorkResult>): Promise<StartWorkResult> {
  const job = { itemId, promise: Promise.resolve<StartWorkResult>({}) };
  active.set(agentId, job);
  useWorkSendStore.setState((s) => ({ busy: { ...s.busy, [itemId]: agentId } }));
  job.promise = (async () => {
    try { return await work(); } finally {
      if (useWorkSendStore.getState().confirmation?.itemId === itemId) decideWorkSend(false);
      active.delete(agentId);
      useWorkSendStore.setState((s) => { const busy = { ...s.busy }; delete busy[itemId]; return { busy }; });
    }
  })();
  return job.promise;
}

/**
 * 업무 시작: 모든 진입점(보내기·웹 send·플랜 단계·예약/큐 회차·받은 업무·CLI start)이 여기로 모인다. 저장소를 이 머신 폴더로
 * 풀고(등록부 경로, 브랜치·워크트리는 네이티브 준비), 담당을 기록한 뒤 그 폴더의 세션(필요하면 새로 열거나 재시작)에 보낸다.
 * 명시적 클릭만 입력을 발생시킨다. 확인/10초 대기 중 같은 캐릭터는 한 건만 보낸다(같은 약속을 돌려준다).
 */
export function startWork(itemId: string, options: StartWorkOptions = {}): Promise<StartWorkResult> {
  const store = useWorkItemStore.getState();
  const item = store.items.find((i) => i.id === itemId);
  if (!item) return Promise.resolve({ error: "work-send-item-missing" });
  const all = store.items;
  const fail = (error: string): Promise<StartWorkResult> => { useWorkItemStore.getState().recordSend(itemId, { error }); return Promise.resolve({ error }); };
  // 작업 큐: 루트는 보내지 않고(상시 지시), 요청은 큐 실행기(auto)만 보낸다.
  const blocked = item.queue ? "work-send-queue-root" : item.queueRoot && item.status !== "done" && !options.auto ? "work-send-queue-request"
    : scheduleTemplateOf(item, all) ? "work-send-schedule-template" : pendingPrerequisites(item, all).length ? "work-send-blocked" : undefined;
  if (blocked) return fail(blocked);
  // 추천에서 보내기 중인 캐릭터를 빼더라도 같은 업무의 중복 요청은 새 담당에게 보내지 않는다.
  const pending = [...active.values()].find((job) => job.itemId === itemId);
  if (pending) return pending.promise;
  const agentId = options.agentId ?? recommendForStart({ item })?.agentId;
  if (!agentId) return fail(localRepoIssue(useRepoRegistry.getState().repos, inheritedRepo(item, all)) ?? "work-send-agent-missing");
  // 워크트리 여부는 여기서 정해 저장소 값에 박는다(시작 창 덮어쓰기 → 업무 값 → 저장소 기본값 → 설정 기본값). 받는 머신도 이 값을 따른다.
  const baseRepo = options.repo ?? inheritedRepo(item, all);
  const checkout = workPlace(useRepoRegistry.getState().repos, baseRepo);
  const boundRepo = baseRepo && checkout.kind === "dir" ? { ...baseRepo, repoId: checkout.repo.id } : baseRepo;
  const repo = resolveWorktree(boundRepo, options.worktree, worktreeDefaultFor(boundRepo));
  const worktreeId = worktreeOwner(item, all);
  // 새 워크트리 이름(`<슬러그>-<id>`)을 지을 글: 워크트리 주인(플랜·큐 루트, 반복 템플릿) 업무의 제목.
  const worktreeLabel = workItemTitle(all.find((i) => i.id === worktreeId) ?? item);
  // 다른 머신 캐릭터에게는 그 머신에 넘긴다(작업 폴더는 그 머신이 등록부·클론에서 정한다).
  if (isRemoteAgentId(agentId)) {
    store.assignForStart(itemId, agentId);
    return sendRemoteWork(useWorkItemStore.getState().items.find((i) => i.id === itemId)!, { agentId, repo, worktreeId, worktreeLabel, auto: options.auto, appendBody: options.appendBody })
      .then(() => { const sent = useWorkItemStore.getState().items.find((i) => i.id === itemId); return { agentId, sessionId: sent?.lastError ? undefined : sent?.sessionIds[sent.sessionIds.length - 1], error: sent?.lastError }; });
  }
  const agent = useAppStore.getState().agents[agentId];
  const error = profileError(agent, options.auto) ?? (options.cwd ? undefined : localRepoIssue(useRepoRegistry.getState().repos, repo));
  if (error || !agent) return fail(error ?? "work-send-agent-missing");
  if (active.has(agent.id)) return active.get(agent.id)!.promise;
  store.assignForStart(itemId, agent.id);
  const assigned = useWorkItemStore.getState().items.find((i) => i.id === itemId)!;
  const captured = snapshot(assigned, agent);
  const unchanged = () => {
    const current = useWorkItemStore.getState().items.find((i) => i.id === itemId);
    const profile = useAppStore.getState().agents[agent.id];
    if (!current || !profile || snapshot(current, profile) !== captured) throw new Error("work-send-session-changed");
  };
  return runJob(agent.id, itemId, async () => {
    try {
      // native reads the saved profile. Flush older snapshots before inspection.
      await useWorkItemStore.getState().flush();
      if (useWorkItemStore.getState().dirty) throw new Error("work-send-save-failed");
      try { await flushPersistence(); } catch { throw new Error("work-send-save-failed"); }
      unchanged();
      const repos = useRepoRegistry.getState().repos;
      const planned = options.cwd ?? plannedCwd(repos, repo, worktreeId);
      if (!planned) throw new Error("work-repo-missing");
      const session = await sessionFor(agent, {
        itemId, title: workItemTitle(assigned), planned, place: placeName(repos, repo, planned), unchanged,
        prepare: () => options.cwd ? Promise.resolve(options.cwd) : preparedCwd(repo, worktreeId, planned, worktreeLabel),
        options: { ...options, fresh: !!options.cwd, branch: repo?.branch },
      });
      if (!session) return { agentId: agent.id, cancelled: true };
      const { target, freshSession } = session;
      unchanged();
      if (!target.sessionId) throw new Error("work-send-session-changed");
      if (!options.auto) useAppStore.getState().openTerminal(agent.id);
      const body = options.appendBody ? (item.body.trim() ? `${item.body}\n\n${options.appendBody}` : options.appendBody) : item.body;
      const result = await tauriApi.sendWorkItem({ agentId: agent.id, sessionId: target.sessionId, humanInputRevision: target.humanInputRevision, freshSession, agent: normalizeWorkAgent(item.agent ?? agent.defaultAgent ?? { cli: "claude" }), title: item.title, body, ...options.unattended ? { unattended: true } : {} });
      if (result.sessionId !== target.sessionId) throw new Error("work-send-session-changed");
      useWorkItemStore.getState().recordSend(itemId, { sessionId: result.sessionId });
      linkWorkSession(itemId, agent.id, result.sessionId, result.submittedAt);
      reconcileWorkMonitor(result.sessionId, result.submittedAt);
      await useWorkItemStore.getState().flush();
      return { agentId: agent.id, sessionId: result.sessionId };
    } catch (error) {
      const code = error instanceof Error ? error.message : String(error);
      useWorkItemStore.getState().recordSend(itemId, { error: code });
      return { agentId: agent.id, error: code };
    }
  });
}

/** 저장소로 시작(업무 없이) 옵션. */
export interface RepoSessionOptions {
  /** 맡길 캐릭터. 없으면 그 저장소 기준 추천. */
  agentId?: string;
  /** 첫 지시. 있으면 그 폴더의 세션에서 CLI를 띄워 보낸다. */
  text?: string;
  /** 이번 시작에서 체크아웃할 Git 브랜치. 업무로 남길 때 함께 저장한다. */
  branch?: string;
  /** 첫 지시를 진행 중 업무 카드로도 남긴다(그 저장소의 업무로 만들어 `startWork`로 보낸다). */
  keepAsTask?: boolean;
  /** 첫 지시를 보낼 CLI(시작 창의 CLI 덮어쓰기). 없으면 캐릭터 기본값. */
  agent?: WorkAgent;
  /** 첫 지시가 있을 때 이번 시작의 워크트리 여부(true 워크트리, false 저장소에서 바로). 없으면 설정 기본값. */
  worktree?: boolean;
  /** 업무 카드 없이 워크트리에서 시작할 때 쓸 워크트리 이름(시작 창이 미리 본 자리). 없으면 새로 만든다. */
  worktreeId?: string;
  /** 지시 없이 캐릭터 터미널만 열 폴더(저장소의 워크트리 등). 없으면 저장소 폴더. 첫 지시가 있으면 무시한다. */
  cwd?: string;
  restart?: boolean;
  noPrompt?: boolean;
}

/** 업무 카드 없는 ‘저장소로 시작’의 새 워크트리 이름(`<저장소>/.worktrees/r-…`, 브랜치 `office/r-…`). */
export function newRepoWorktreeId(): string {
  return `r-${nanoid(10).replace(/[^A-Za-z0-9]/gu, "x")}`;
}

/**
 * 저장소로 시작: 그 저장소 폴더에서 세션을 연다(세션이 다른 폴더에 있으면 재시작, 메모 목차는 세션 시작 때 붙는다).
 * 첫 지시가 있으면 업무 보내기처럼 워크트리 설정(`worktree` 덮어쓰기 → 설정 기본값)을 따라 새 워크트리나 저장소 폴더에서 보내고,
 * `keepAsTask`면 진행 중 업무 카드를 만든다(워크트리 이름은 그 업무 id). 지시가 없으면 저장소 폴더(`cwd`가 있으면 그 폴더)에서 열고,
 * 같은 폴더의 세션은 그대로 두고 터미널만 연다.
 * 카드 없이 지시를 보내다 실패하면 지시가 사라지지 않게 같은 저장소·브랜치·시작 방식·CLI의 ‘할 일’ 카드로 남긴다(`recovered`).
 * 재시작 확인이 필요하다는 응답(웹 `noPrompt`)은 실패가 아니라 남기지 않고, 업무로 남긴 카드도 아직 보내지 않았으면 지운다(다시
 * 보낼 때 카드가 겹치지 않게).
 */
export function startRepoSession(repoId: string, options: RepoSessionOptions = {}): Promise<StartWorkResult> {
  const entry = useRepoRegistry.getState().repos.find((r) => r.id === repoId);
  if (!entry) return Promise.resolve({ error: "work-repo-missing" });
  const text = options.text?.trim() ? options.text : undefined;
  const branch = options.branch?.trim() || undefined;
  const selectedRepo = { ...workRepoRef(entry), ...(branch ? { branch } : {}) };
  // 업무 카드에 남길 값: 이번 시작의 워크트리 선택은 카드에 저장해 다시 보낼 때도 같게 한다.
  const cardDraft = (body: string) => ({ title: "", body, status: "todo" as const, repo: { ...selectedRepo, ...options.worktree !== undefined ? { worktree: options.worktree } : {} }, ...options.agent ? { agent: options.agent } : {} });
  if (text && options.keepAsTask) {
    const id = useWorkItemStore.getState().add({ ...cardDraft(text), repo: selectedRepo });
    if (!id) return Promise.resolve({ error: "work-send-save-failed" });
    // 만들기가 고른 카드를 열지 않게 한다(터미널이 열린다).
    useWorkItemStore.getState().select(null);
    return startWork(id, { agentId: options.agentId, restart: options.restart, noPrompt: options.noPrompt, worktree: options.worktree }).then((result) => {
      const card = useWorkItemStore.getState().items.find((i) => i.id === id);
      if (result.error === "work-send-restart-required" && card && !card.sessionIds.length) {
        useWorkItemStore.getState().remove(id);
        return result;
      }
      return { ...result, itemId: id };
    });
  }
  /** 카드 없는 시작이 실패하면 첫 지시를 ‘할 일’ 카드로 돌려놓는다. */
  const recover = (result: StartWorkResult): StartWorkResult => {
    if (!text || !result.error || result.error === "work-send-restart-required") return result;
    const id = useWorkItemStore.getState().add(cardDraft(text));
    if (!id) return result;
    useWorkItemStore.getState().select(null);
    useWorkItemStore.getState().recordSend(id, { error: result.error });
    return { ...result, itemId: id, recovered: true };
  };
  const agentId = options.agentId ?? recommendForStart()?.agentId;
  const agent = agentId ? useAppStore.getState().agents[agentId] : undefined;
  const error = profileError(agent);
  if (error || !agent) return Promise.resolve(recover({ agentId, error: error ?? "work-send-agent-missing" }));
  if (active.has(agent.id)) return Promise.resolve(recover({ agentId, error: "work-send-busy" }));
  const key = `repo:${repoId}`;
  // 첫 지시가 있으면 워크트리 설정을 따른다(지시 없는 열기는 저장소 폴더 그대로).
  const repo = resolveWorktree(selectedRepo, text ? options.worktree : false, entry.worktree ?? useAppStore.getState().appSettings.workWorktreeDefault);
  const worktreeId = text && repo?.worktree ? options.worktreeId?.trim() || newRepoWorktreeId() : "";
  // 지시 없이 정한 폴더(워크트리 등)에서 터미널만 열 때는 그 폴더를 그대로 쓴다(브랜치를 바꾸지 않는다).
  const fixedCwd = !text && options.cwd?.trim() ? options.cwd.trim() : undefined;
  const planned = fixedCwd ?? (worktreeId ? plannedCwd(useRepoRegistry.getState().repos, repo, worktreeId) ?? entry.path : entry.path);
  const unchanged = () => { if (!useAppStore.getState().agents[agent.id] || !useRepoRegistry.getState().repos.some((r) => r.id === repoId)) throw new Error("work-send-session-changed"); };
  return runJob(agent.id, key, async () => {
    try {
      try { await flushPersistence(); } catch { throw new Error("work-send-save-failed"); }
      const session = await sessionFor(agent, {
        itemId: key, title: entry.name, planned, place: repoOptionLabel(useRepoRegistry.getState().repos, entry), unchanged,
        prepare: () => fixedCwd ? Promise.resolve(fixedCwd) : preparedCwd(repo, worktreeId, planned, text ?? ""),
        options: { restart: options.restart, noPrompt: options.noPrompt, keepRunning: !text && (!branch || !!fixedCwd), branch: fixedCwd ? undefined : branch },
      });
      if (!session) return { agentId: agent.id, cancelled: true };
      useAppStore.getState().openTerminal(agent.id);
      const { target, freshSession } = session;
      if (!text) return { agentId: agent.id, sessionId: target.sessionId };
      if (!target.sessionId) throw new Error("work-send-session-changed");
      const result = await tauriApi.sendWorkItem({ agentId: agent.id, sessionId: target.sessionId, humanInputRevision: target.humanInputRevision, freshSession, agent: normalizeWorkAgent(options.agent ?? agent.defaultAgent ?? { cli: "claude" }), title: "", body: text });
      reconcileWorkMonitor(result.sessionId, result.submittedAt);
      return { agentId: agent.id, sessionId: result.sessionId };
    } catch (error) {
      return { agentId: agent.id, error: error instanceof Error ? error.message : String(error) };
    }
  }).then(recover);
}

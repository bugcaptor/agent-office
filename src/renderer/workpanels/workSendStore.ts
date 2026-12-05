import { create } from "zustand";
import type { AgentProfile, WorkItem, WorkSendTarget } from "@shared/types";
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
import { workPlace } from "../repoRegistry/workPlace";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { isRemoteAgentId, sendRemoteWork } from "../link/remoteWork";

interface Confirmation { itemId: string; title: string; agentName: string; target: WorkSendTarget }
export const useWorkSendStore = create<{ busy: Record<string, string>; confirmation: Confirmation | null }>(() => ({ busy: {}, confirmation: null }));
const active = new Map<string, { itemId: string; promise: Promise<void> }>();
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
/** 플랜 자동 진행이 이 캐릭터를 진행자로 쓰는 중인가. */
export function planRunRunner(agentId: string): WorkItem | undefined {
  const items = useWorkItemStore.getState().items;
  // 루트 담당과 지금 단계의 담당(단계마다 다른 캐릭터·머신이 맡을 수 있다).
  return items.find((i) => i.autoRun?.state === "running"
    && (i.assigneeAgentId === agentId || items.find((step) => step.id === i.autoRun!.currentId)?.assigneeAgentId === agentId));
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
/** 업무로 새 세션을 열 위치: 업무 저장소(큐 요청은 큐 루트의 저장소)의 등록부 경로(+하위 경로).
 * 저장소 없음·이 머신 등록부에 없는 저장소면 undefined(홈). 캐릭터에는 작업 폴더가 없다.
 * TODO(startWork 단계): 브랜치·워크트리 준비와 지금 세션 폴더가 다를 때의 재시작 판정. */
function itemCwd(item: WorkItem): string | undefined {
  const all = useWorkItemStore.getState().items;
  const owner = item.queueRoot ? all.find((i) => i.id === item.queueRoot) ?? item : item;
  const place = workPlace(useRepoRegistry.getState().repos, item.repo ?? owner.repo);
  return place.kind === "dir" ? place.path : undefined;
}
export function workSendDisabledReason(agent: AgentProfile | undefined): string | undefined { return profileError(agent); }
/** 자동 보내기(작업 큐)가 보기 전에 알 수 있는 막힘. 자동 진행 중인지는 부르는 쪽이 따로 본다. */
export function autoSendDisabledReason(agent: AgentProfile | undefined): string | undefined { return profileError(agent, true); }
/** 자동 진행·웹 상태판이 쓰는 보내기 옵션. */
export interface WorkSendOptions {
  /** 재시작이 필요하면 확인창 없이 재시작한다. 미제출 사람 입력이 있으면 재시작하지 않고 실패한다. 터미널을 열지 않는다. */
  auto?: boolean;
  /** 사람이 다른 곳(웹 상태판)에서 이미 재시작 경고를 보고 확인했다. 확인창 없이 재시작하되 미제출 입력이 있으면 실패한다. */
  restartConfirmed?: boolean;
  /** 자동 진행: 새 세션으로 바꿀 때 옛 세션에 쓰다 만 사람 입력이 있어도 함께 버린다. */
  overHumanInput?: boolean;
  /** 사람이 지켜보지 않는 보내기(작업 큐): CLI를 승인 묻기 없이 띄운다(codex 승인·샌드박스 생략). */
  unattended?: boolean;
  /** 프롬프트 본문 뒤에 붙일 자동 진행 맥락. 업무에는 저장하지 않는다. */
  appendBody?: string;
  /** 호스트에서 받은 업무: 이 폴더에서 새 세션을 열어 보낸다(세션이 있으면 재시작한다). */
  cwd?: string;
}
/** 명시적 클릭만 입력을 발생시킨다. 확인/10초 대기 중 같은 캐릭터는 한 건만 보낸다. */
export function requestWorkSend(itemId: string, options: WorkSendOptions = {}): Promise<void> {
  const item = useWorkItemStore.getState().items.find((i) => i.id === itemId);
  if (!item) return Promise.resolve();
  // 다른 머신 캐릭터에게 맡긴 업무는 그 머신에 넘긴다(작업 폴더는 그 머신이 저장소로 정한다).
  if (isRemoteAgentId(item.assigneeAgentId)) return sendRemoteWork(item, options);
  const agent = item.assigneeAgentId ? useAppStore.getState().agents[item.assigneeAgentId] : undefined;
  const all = useWorkItemStore.getState().items;
  // 작업 큐: 루트는 보내지 않고(상시 지시), 요청은 큐 실행기(auto)만 보낸다.
  const error = item.queue ? "work-send-queue-root" : item.queueRoot && item.status !== "done" && !options.auto ? "work-send-queue-request"
    : scheduleTemplateOf(item, all) ? "work-send-schedule-template" : pendingPrerequisites(item, all).length ? "work-send-blocked" : profileError(agent, options.auto);
  if (error || !agent) { useWorkItemStore.getState().recordSend(itemId, { error }); return Promise.resolve(); }
  if (active.has(agent.id)) return active.get(agent.id)!.promise;
  const captured = snapshot(item, agent);
  const unchanged = () => {
    const current = useWorkItemStore.getState().items.find((i) => i.id === itemId);
    const profile = useAppStore.getState().agents[agent.id];
    if (!current || !profile || snapshot(current, profile) !== captured) throw new Error("work-send-session-changed");
  };
  const job = { itemId, promise: Promise.resolve() };
  active.set(agent.id, job);
  useWorkSendStore.setState((s) => ({ busy: { ...s.busy, [itemId]: agent.id } }));
  job.promise = (async () => {
    try {
      // native reads the saved profile. Flush older snapshots before inspection.
      await useWorkItemStore.getState().flush();
      if (useWorkItemStore.getState().dirty) throw new Error("work-send-save-failed");
      try { await flushPersistence(); } catch { throw new Error("work-send-save-failed"); }
      unchanged();
      let target = await tauriApi.inspectWorkSendTarget(agent.id);
      unchanged();
      let freshSession = false;
      // 받은 업무는 정한 폴더의 새 세션에서 연다.
      if (options.cwd && target.sessionId) target = { ...target, restartRequired: true };
      if (target.restartRequired) {
        if (options.auto || options.restartConfirmed) {
          // 자동 진행·웹에서 확인한 보내기는 확인창 없이 새 세션으로 바꾸되, 사람이 쓰다 만 입력은 지우지 않는다.
          // 단 플랜 자동 진행은 플랜이 우선이라 그 입력을 옛 세션과 함께 버린다.
          if (target.hasUncommitted && !(options.auto && options.overHumanInput)) throw new Error("work-send-human-input");
        } else {
          // 다른 캐릭터의 확인창도 하나씩만 연다. 사용자가 다시 눌러 진행할 수 있다.
          if (decide) throw new Error("work-send-busy");
          const accepted = await new Promise<boolean>((resolve) => {
            decide = resolve;
            useWorkSendStore.setState({ confirmation: { itemId, title: workItemTitle(item), agentName: agent.name, target } });
          });
          if (!accepted) return;
        }
        unchanged();
        const confirmed = target;
        const current = await tauriApi.inspectWorkSendTarget(agent.id);
        unchanged();
        if (current.sessionId !== confirmed.sessionId || current.humanInputRevision !== confirmed.humanInputRevision) throw new Error("work-send-human-input");
        const { restartAgentSession } = await import("../agent/restartAgentSession");
        unchanged();
        const result = await restartAgentSession(agent.id, { cwd: options.cwd ?? itemCwd(item), strictCwd: true, expected: { sessionId: confirmed.sessionId!, humanInputRevision: confirmed.humanInputRevision } });
        if (!result || result.state !== "running") throw new Error("work-send-create-failed");
        target = await tauriApi.inspectWorkSendTarget(agent.id);
        if (target.sessionId !== result.sessionId) throw new Error("work-send-session-changed");
        freshSession = true;
      } else if (!target.sessionId) {
        const release = reserveSessionReplacement(agent.id);
        if (!release) throw new Error("work-send-busy");
        let result;
        try {
          useAppStore.getState().setSessionState({ agentId: agent.id, status: "starting" });
          const cwd = options.cwd ?? itemCwd(item);
          result = await runGuardedCreateSession(agent.id, cwd ? { cwd } : undefined, { strictCwd: true });
        } finally { release(); }
        if (!result || result.state !== "running") throw new Error("work-send-create-failed");
        target = await tauriApi.inspectWorkSendTarget(agent.id);
        if (target.sessionId !== result.sessionId) throw new Error("work-send-session-changed");
        freshSession = true;
      }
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
    } catch (error) {
      useWorkItemStore.getState().recordSend(itemId, { error: error instanceof Error ? error.message : String(error) });
    } finally {
      if (useWorkSendStore.getState().confirmation?.itemId === itemId) decideWorkSend(false);
      active.delete(agent.id);
      useWorkSendStore.setState((s) => { const busy = { ...s.busy }; delete busy[itemId]; return { busy }; });
    }
  })();
  return job.promise;
}

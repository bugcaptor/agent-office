// src/renderer/workpanels/workStartControl.ts
//
// `office-task start <id> --to <캐릭터|기기:캐릭터> [--restart]`의 앱 쪽(네이티브 `task_control` → 웹 상태판 다리의
// `work-start`). 결과를 기다려 CLI에 돌려준다: 시작한 캐릭터·폴더·저장소, 같은 저장소의 다른 캐릭터(경고), 또는 거절 코드.
// 거절은 다리가 data를 버리지 않게 `data.error`로 싣는다(`work-send-restart-required: <폴더>`처럼 뒤에 설명을 붙인다).
import type { RemoteMachine, WebDashControlRequest } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { useWorkItemStore } from "./workItemStore";
import { concurrentWorkers, startWork, workSendDisabledReason } from "./workSendStore";
import { inheritedRepo, repoKeyOf, sessionStep, worktreeOwner } from "./workStart";
import { endAutoRun, startAutoRun } from "./autoRun";
import { pendingPrerequisites } from "./workDependencies";
import { scheduleTemplateOf } from "./workSchedule";
import { plannedWorkDir, repoOptionLabel, workPlace } from "../repoRegistry/workPlace";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { isRemoteAgentId, remoteName, remoteSendBlocked } from "../link/remoteWork";
import { useRemoteFloors } from "../link/remoteFloors";

/** CLI에 돌려줄 답. */
export interface WorkStartAnswer {
  error?: string;
  agentName?: string;
  /** 세션 폴더(이 머신 캐릭터). */
  cwd?: string;
  /** 저장소 이름(등록부). 저장소 없음이면 없음. */
  repo?: string;
  /** 플랜 루트: 자동 진행을 시작했다. */
  plan?: boolean;
  /** 같은 저장소에서 세션을 띄운 다른 캐릭터 이름. */
  concurrent?: string[];
}

/**
 * `--to`를 캐릭터 id로 푼다(순수). 이 머신 캐릭터 id·이름(같은 이름 하나, 대소문자 무시는 하나일 때만), 또는
 * 다른 머신 캐릭터 `기기:캐릭터`(기기 id나 이름, 캐릭터 id나 이름) — 그 머신 캐릭터는 `기기id:캐릭터id`.
 */
export function resolveStartAgent(to: string, local: readonly { id: string; name: string }[], machines: readonly RemoteMachine[]): { id: string } | { error: string } {
  const want = to.trim();
  if (!want) return { error: "start-unknown-agent" };
  const byName = <T extends { name: string }>(list: readonly T[], name: string): T[] => {
    const exact = list.filter((x) => x.name === name);
    if (exact.length) return exact;
    const lower = name.toLowerCase();
    return list.filter((x) => x.name.toLowerCase() === lower);
  };
  const own = local.find((a) => a.id === want);
  if (own) return { id: own.id };
  for (const m of machines) {
    const c = m.characters.find((x) => x.id === want);
    if (c) return { id: c.id };
  }
  const named = byName(local, want);
  if (named.length === 1) return { id: named[0].id };
  if (named.length > 1) return { error: "start-ambiguous-agent" };
  const cut = want.indexOf(":");
  if (cut > 0) {
    const [device, who] = [want.slice(0, cut).trim(), want.slice(cut + 1).trim()];
    const lower = device.toLowerCase();
    const found = machines.filter((m) => m.deviceId === device || m.name.toLowerCase() === lower);
    const hits = found.flatMap((m) => {
      const byId = m.characters.filter((c) => c.agentId === who);
      return byId.length ? byId : byName(m.characters, who);
    });
    if (hits.length === 1) return { id: hits[0].id };
    if (hits.length > 1) return { error: "start-ambiguous-agent" };
  }
  return { error: "start-unknown-agent" };
}

/** 재시작이 필요하면 지금 세션 폴더를 붙인다(CLI가 `code: 설명`으로 나눠 보인다). */
function withCwd(code: string, agentId: string): string {
  const cwd = useAppStore.getState().sessions[agentId]?.cwd;
  return code === "work-send-restart-required" && cwd ? `${code}: ${cwd}` : code;
}

function agentName(id: string): string {
  return useAppStore.getState().agents[id]?.name ?? remoteName(id) ?? id;
}

/** `work-start` 요청 하나. 끝까지(세션을 열고 보낼 때까지) 기다린다. */
export async function handleWorkStart(request: WebDashControlRequest): Promise<WorkStartAnswer> {
  const all = useWorkItemStore.getState().items;
  const item = all.find((i) => i.id === request.itemId);
  if (!item) return { error: "task-not-found" };
  const app = useAppStore.getState();
  const local = app.agentOrder.map((id) => app.agents[id]).filter(Boolean).map((a) => ({ id: a.id, name: a.name }));
  const who = resolveStartAgent(request.to ?? "", local, useRemoteFloors.getState().office.machines);
  if ("error" in who) return { error: who.error };
  const agentId = who.id;
  // 큐·예약은 사람이 앱에서 켠다(켤 때 담당을 고른다).
  if (item.queue) return { error: "work-send-queue-root" };
  if (item.queueRoot && item.status !== "done") return { error: "work-send-queue-request" };
  if (scheduleTemplateOf(item, all)) return { error: "work-send-schedule-template" };
  if (item.status === "done") return { error: "start-done" };
  const repos = useRepoRegistry.getState().repos;
  const repo = inheritedRepo(item, all);
  const checkout = workPlace(repos, repo);
  const repoKey = checkout.kind === "dir" ? checkout.repo.id : repoKeyOf(repos, repo);
  const repoName = checkout.kind === "dir" ? repoOptionLabel(repos, checkout.repo) : undefined;
  const restart = request.restartConfirmed === true;
  const concurrent = () => {
    const names = isRemoteAgentId(agentId) ? [] : concurrentWorkers(repoKey, agentId).map(agentName);
    return names.length ? { concurrent: names } : {};
  };
  if (item.plan) {
    if (!app.appSettings.cliAutoRunEnabled) return { error: "cli-auto-run-disabled" };
    if (item.autoRun && item.autoRun.state !== "finished") return { error: "auto-run-already-running" };
    // 진행자 터미널에 CLI가 떠 있거나 사람 입력이 남았으면 보내기와 같은 규칙으로 막는다(자동 진행은 묻지 않고 재시작한다).
    if (!isRemoteAgentId(agentId)) {
      const blocked = workSendDisabledReason(app.agents[agentId]);
      if (blocked) return { error: blocked };
      const place = plannedWorkDir(repos, repo, worktreeOwner(item, all), app.appSettings.workWorktreeDefault);
      const planned = place.kind === "dir" ? place.path : place.kind === "home" ? "~" : undefined;
      if (!planned) return { error: "work-repo-missing" };
      const target = await tauriApi.inspectWorkSendTarget(agentId, planned);
      const step = sessionStep(target, { restart, noPrompt: true });
      if (step.kind === "error") return { error: withCwd(step.code, agentId) };
    }
    if (item.autoRun) endAutoRun(item.id);
    const error = startAutoRun(item.id, { usageGuard: true, runner: agentId, viaCtl: true });
    if (error) return { error };
    await useWorkItemStore.getState().flush();
    return { plan: true, agentName: agentName(agentId), ...repoName ? { repo: repoName } : {}, ...concurrent() };
  }
  if (pendingPrerequisites(item, all).length) return { error: "work-send-blocked" };
  if (isRemoteAgentId(agentId)) {
    const blocked = remoteSendBlocked({ assigneeAgentId: agentId, repo });
    if (blocked) return { error: blocked };
  }
  const result = await startWork(item.id, { agentId, restart, noPrompt: true });
  if (result.cancelled) return { error: "work-send-cancelled" };
  if (result.error) {
    return { error: isRemoteAgentId(agentId) ? result.error : withCwd(result.error, agentId) };
  }
  const cwd = useAppStore.getState().sessions[agentId]?.cwd;
  return { agentName: agentName(agentId), ...cwd ? { cwd } : {}, ...repoName ? { repo: repoName } : {}, ...concurrent() };
}

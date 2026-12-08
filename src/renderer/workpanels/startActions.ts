// src/renderer/workpanels/startActions.ts
//
// 사람이 누르는 시작 진입점: 시작 창(`pickStart`)으로 캐릭터를 고른 뒤 각자의 시작을 부른다.
// 자동 경로(예약 회차·큐 실행기·자동 진행 단계·CLI·웹)는 창 없이 `startWork`·`startAutoRun`을 직접 쓴다.
import { useWorkItemStore } from "./workItemStore";
import { pickStart, useStartDialog, type StartRequest } from "./startDialogStore";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { startRepoSession, startWork, type StartWorkResult } from "./workSendStore";
import { endAutoRun, startAutoRun } from "./autoRun";

/** 업무 보내기: 고른 캐릭터에게 보낸다. CLI를 바꿨으면 업무의 CLI 지정에 저장한다. 취소면 undefined. */
export async function sendWorkWithPicker(itemId: string): Promise<StartWorkResult | undefined> {
  const pick = await pickStart({ mode: "work", itemId });
  if (!pick) return undefined;
  if (pick.agentChanged) useWorkItemStore.getState().edit(itemId, { agent: pick.agent });
  return startWork(itemId, { agentId: pick.agentId, worktree: pick.worktree });
}

/** 플랜 ▶: 진행자 한 명을 골라 자동 진행을 시작한다(끝난 실행이 남아 있으면 지우고). 막힘 코드나 undefined. */
export async function startPlanWithPicker(rootId: string, options: { usageGuard?: boolean } = {}): Promise<string | undefined> {
  const pick = await pickStart({ mode: "plan", itemId: rootId });
  if (!pick) return undefined;
  const root = useWorkItemStore.getState().items.find((i) => i.id === rootId);
  if (root?.autoRun) endAutoRun(rootId);
  return startAutoRun(rootId, { ...options, runner: pick.agentId });
}

/** 예약·큐를 켤 때 담당을 고른다. 취소면 undefined. */
export async function pickEnableAgent(mode: "schedule" | "queue", itemId: string): Promise<string | undefined> {
  return (await pickStart({ mode, itemId }))?.agentId;
}

/**
 * 저장소로 시작: 고른 캐릭터로 그 저장소 폴더에서 세션을 연다(첫 지시·업무로 남기기, 또는 ‘터미널만 열기’).
 * 카드 없이 보내다 실패하면 첫 지시는 ‘할 일’ 카드로 돌아가고(`startRepoSession`) 패널 위 알림에서 그 카드를 연다. 재시작 확인을
 * 취소했으면 쓴 지시가 사라지지 않게 같은 값으로 창을 다시 연다.
 */
export async function startRepoWithPicker(repoId: string, agentId?: string, initial?: StartRequest["initial"]): Promise<StartWorkResult | undefined> {
  const pick = await pickStart({ mode: "repo", repoId, agentId, ...initial ? { initial } : {} });
  if (!pick) return undefined;
  const name = useRepoRegistry.getState().repos.find((r) => r.id === repoId)?.name ?? repoId;
  useStartDialog.setState({ error: null });
  if (pick.terminalOnly) {
    const result = await startRepoSession(repoId, { agentId: pick.agentId, branch: pick.branch });
    if (result.error) useStartDialog.setState({ error: { name, code: result.error } });
    return result;
  }
  const result = await startRepoSession(repoId, { agentId: pick.agentId, text: pick.text, branch: pick.branch, keepAsTask: pick.keepAsTask, agent: pick.agent, worktree: pick.worktree, worktreeId: pick.worktreeId });
  const kept = !!(pick.keepAsTask && pick.text);
  if (result.cancelled && pick.text && !kept) {
    return startRepoWithPicker(repoId, pick.agentId, { text: pick.text, branch: pick.branch, keepAsTask: false, worktree: pick.worktree, agent: pick.agent });
  }
  // 업무로 남긴 시작은 실패가 카드에 남는다. 카드 없는 시작만 패널 위에 알린다(지시를 돌려놓은 카드가 있으면 함께).
  if (result.error && !kept) useStartDialog.setState({ error: { name, code: result.error, ...result.recovered && result.itemId ? { itemId: result.itemId } : {} } });
  return result;
}

/** 저장소 터미널(›_): 캐릭터를 골라 그 캐릭터의 터미널을 저장소 폴더(`cwd`가 있으면 그 워크트리)에서 연다. 취소면 undefined. */
export async function openRepoTerminalWithPicker(repoId: string, place: { cwd?: string; worktreeLabel?: string; agentId?: string } = {}): Promise<StartWorkResult | undefined> {
  const pick = await pickStart({ mode: "terminal", repoId, ...place });
  if (!pick) return undefined;
  const name = useRepoRegistry.getState().repos.find((r) => r.id === repoId)?.name ?? repoId;
  useStartDialog.setState({ error: null });
  const result = await startRepoSession(repoId, { agentId: pick.agentId, ...place.cwd ? { cwd: place.cwd } : {} });
  if (result.error) useStartDialog.setState({ error: { name, code: result.error } });
  return result;
}

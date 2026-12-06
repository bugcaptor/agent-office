// src/renderer/repoRegistry/worktreeLeftoverStore.ts
//
// 워크트리에 남은 작업(기본 브랜치에 병합 안 된 커밋·커밋 안 한 변경)을 잊지 않게 한다.
// - 떠나기 확인(`confirmLeavingWorktree`): 사람이 누른 터미널 재시작·이어하기·다른 폴더로 보내기 직전에, 세션이 일하던
//   워크트리(시작 폴더·지금 폴더)에 남은 작업이 있고 새로 열 폴더가 그 워크트리 밖이면 확인 창(`WorktreeLeaveDialog`)을
//   띄운다. 같은 워크트리에서 다시 열면 묻지 않는다(요약 줄의 `⑂ main 미병합 N`이 늘 보인다). 자동 진행은 묻지 않는다.
// - 남은 작업 검토(`scanLeftoverWorktrees`): 앱 시작 1분 뒤와 정리 검토 주기마다 등록부 저장소의 워크트리 중 쓰는 세션이
//   없는데 남은 작업이 있는 것을 모아 알림 열 카드(`WorktreeLeftoverTicker`)와 목록 창(`WorktreeLeftoverDialog`)에 보인다.
//   앱이 갑자기 꺼졌다 켜져도 여기서 다시 찾는다. ‘나중에’는 지금 보이는 것을 넘기고, 새로 생긴 것만 다시 알린다.
import { create } from "zustand";
import type { RepoWorktree, WorktreeWork } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { useRepoRegistry } from "./repoRegistryStore";

// ── 떠나기 확인 ──

interface LeavePending {
  agentId: string;
  works: WorktreeWork[];
  resolve: (go: boolean) => void;
}

interface LeaveState {
  pending: LeavePending | null;
}

export const useWorktreeLeaveStore = create<LeaveState>(() => ({ pending: null }));

/** 세션이 일하던 폴더들(시작 폴더·hook이 본 지금 폴더). 홈 세션의 시작 폴더는 뺀다. 순수. */
export function sessionPaths(start: { cwd?: string; home?: boolean } | undefined, current: string | undefined): string[] {
  const out: string[] = [];
  if (start?.cwd && !start.home) out.push(start.cwd);
  if (current && !out.includes(current)) out.push(current);
  return out;
}

/** 이 캐릭터의 세션이 `target`(새로 열 폴더, 없으면 홈)으로 옮기면 떠나게 되는 워크트리의 남은 작업. 읽지 못하면 빈 목록. */
export async function leavingWork(agentId: string, target: string | undefined): Promise<WorktreeWork[]> {
  const s = useAppStore.getState();
  const paths = sessionPaths(s.sessions[agentId], s.taskLabels[agentId]?.cwd);
  if (!paths.some((p) => /[/\\]\.(?:worktrees|claude[/\\]worktrees)[/\\]/u.test(p))) return [];
  try {
    return await tauriApi.worktreeLeavingWork(paths, target);
  } catch (err) {
    console.warn("worktree-leftover: leaving check failed", err);
    return [];
  }
}

/** 떠나기 전에 남은 작업이 있으면 확인 창으로 묻는다. 진행이면 true(남은 작업이 없으면 묻지 않고 true). 앞의 창은 취소된다. */
export async function confirmLeavingWorktree(agentId: string, target: string | undefined): Promise<boolean> {
  const works = await leavingWork(agentId, target);
  if (!works.length) return true;
  useWorktreeLeaveStore.getState().pending?.resolve(false);
  return new Promise<boolean>((resolve) => useWorktreeLeaveStore.setState({ pending: { agentId, works, resolve } }));
}

/** 확인 창의 답. */
export function decideLeave(go: boolean): void {
  const { pending } = useWorktreeLeaveStore.getState();
  useWorktreeLeaveStore.setState({ pending: null });
  pending?.resolve(go);
  // 떠난 워크트리는 남은 작업 목록에 곧 보이게 한 번 다시 본다.
  if (go) setTimeout(() => void scanLeftoverWorktrees(), 5_000);
}

// ── 남은 작업 검토 ──

export interface LeftoverRepo {
  repoId: string;
  name: string;
  worktrees: RepoWorktree[];
}

/** 쓰는 세션이 없는데 남은 작업(병합 안 된 커밋·커밋 안 한 변경)이 있는 워크트리인가. 순수. */
export function isLeftover(w: RepoWorktree): boolean {
  return w.state !== "missing" && w.state !== "in-use" && (w.ahead > 0 || w.dirty);
}

export const leftoverKey = (repoId: string, id: string) => `${repoId}/${id}`;

function leftoverKeys(repos: readonly LeftoverRepo[]): string[] {
  return repos.flatMap((r) => r.worktrees.map((w) => leftoverKey(r.repoId, w.id)));
}

/** 넘기지 않은 것이 있는지(카드를 띄울지). 순수. */
export function hasUnseenLeftover(repos: readonly LeftoverRepo[], dismissed: readonly string[]): boolean {
  return leftoverKeys(repos).some((k) => !dismissed.includes(k));
}

interface LeftoverState {
  repos: LeftoverRepo[];
  checkedAt: number | null;
  dismissed: string[];
  replace(repos: LeftoverRepo[], at: number): void;
  dismiss(): void;
}

export const useWorktreeLeftoverStore = create<LeftoverState>()((set) => ({
  repos: [],
  checkedAt: null,
  dismissed: [],
  replace: (found, at) => set((s) => {
    const repos = found.filter((r) => r.worktrees.length);
    const live = new Set(leftoverKeys(repos));
    return { repos, checkedAt: at, dismissed: s.dismissed.filter((k) => live.has(k)) };
  }),
  dismiss: () => set((s) => ({ dismissed: leftoverKeys(s.repos) })),
}));

let scanning = false;

/** 등록부의 git 저장소를 하나씩 보고 남은 작업이 있는 워크트리를 모은다. 정리 방식 설정과 상관없이 돈다. */
export async function scanLeftoverWorktrees(): Promise<void> {
  if (scanning) return;
  scanning = true;
  try {
    const found: LeftoverRepo[] = [];
    for (const entry of useRepoRegistry.getState().repos.filter((r) => r.kind !== "folder")) {
      try {
        const list = await tauriApi.repoWorktrees(entry.id);
        found.push({ repoId: entry.id, name: entry.name, worktrees: list.filter(isLeftover) });
      } catch (err) {
        console.warn("worktree-leftover: scan failed", entry.id, err);
      }
    }
    useWorktreeLeftoverStore.getState().replace(found, Date.now());
  } finally {
    scanning = false;
  }
}

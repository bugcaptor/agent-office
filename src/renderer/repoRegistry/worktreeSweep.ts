// src/renderer/repoRegistry/worktreeSweep.ts
//
// 업무 워크트리 자동 정리. 지우는 판정은 네이티브(`repo_registry::worktrees`)가 한다 — 기본 브랜치에 병합됐고, 커밋하지
// 않은 변경이 없고, 그 폴더에서 연 세션이 없고, 주인 업무가 끝났고(없거나 완료), 만든 지 10분이 지난 것만.
// - 앱 시작 1분 뒤(세션 되찾기가 끝난 뒤)와 30분마다 등록부의 모든 저장소를 훑는다.
// - 업무가 완료로 바뀌면 그 업무의 워크트리(`worktreeOwner`)를 바로 본다. 세션이 아직 그 폴더에 있으면 남고 다음 훑기에서 지운다.
// 저장소 탭의 워크트리 목록(`RepoWorktreesTab`)에서 사람이 지우는 것은 `byHand`로 따로 부른다.
import type { RepoWorktreeCleanResult } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useRepoRegistry } from "./repoRegistryStore";
import { useWorkItemStore } from "../workpanels/workItemStore";
import { inheritedRepo, repoKeyOf, worktreeOwner } from "../workpanels/workStart";

const START_DELAY_MS = 60 * 1000;
const SWEEP_INTERVAL_MS = 30 * 60 * 1000;

/** 저장소 하나 자동 정리(`only`면 그 워크트리만). 실패는 기록만 한다. */
export async function sweepRepoWorktrees(repoId: string, only?: string): Promise<RepoWorktreeCleanResult | undefined> {
  try {
    const result = await tauriApi.repoWorktreesClean(repoId, only ? { only } : undefined);
    if (result.removed.length) console.info("worktree-sweep: removed", repoId, result.removed);
    if (result.failed.length) console.warn("worktree-sweep: failed", repoId, result.failed);
    return result;
  } catch (err) {
    console.warn("worktree-sweep: clean failed", repoId, err);
    return undefined;
  }
}

/** 등록부의 git 저장소를 모두 훑는다(하나씩 — git을 한꺼번에 많이 띄우지 않는다). */
export async function sweepAllWorktrees(): Promise<void> {
  for (const entry of useRepoRegistry.getState().repos) {
    if (entry.kind === "folder") continue;
    await sweepRepoWorktrees(entry.id);
  }
}

/** 끝난 업무의 워크트리를 본다(플랜 단계·큐 요청·예약 회차는 주인 업무의 워크트리라 주인이 끝나야 지워진다). */
export async function sweepWorktreeOf(itemId: string): Promise<void> {
  // 네이티브는 저장된 업무 목록으로 업무가 끝났는지 본다.
  await useWorkItemStore.getState().flush();
  const items = useWorkItemStore.getState().items;
  const item = items.find((i) => i.id === itemId);
  if (!item) return;
  const repos = useRepoRegistry.getState().repos;
  const key = repoKeyOf(repos, inheritedRepo(item, items));
  const entry = key ? repos.find((r) => r.key === key) : undefined;
  if (entry) await sweepRepoWorktrees(entry.id, worktreeOwner(item, items));
}

/** 완료로 바뀐 업무 id(읽어 들이기 전·새로 생긴 업무는 빼고). 순수. */
export function newlyDone(before: readonly { id: string; status: string }[], after: readonly { id: string; status: string }[]): string[] {
  const prev = new Map(before.map((i) => [i.id, i.status]));
  return after.filter((i) => i.status === "done" && prev.has(i.id) && prev.get(i.id) !== "done").map((i) => i.id);
}

/** 메인 창 bootstrap에서 건다. */
export function installWorktreeSweep(): () => void {
  const first = setTimeout(() => void sweepAllWorktrees(), START_DELAY_MS);
  const every = setInterval(() => void sweepAllWorktrees(), SWEEP_INTERVAL_MS);
  const off = useWorkItemStore.subscribe((state, before) => {
    if (!state.loaded || !before.loaded || state.items === before.items) return;
    for (const id of newlyDone(before.items, state.items)) void sweepWorktreeOf(id);
  });
  return () => { clearTimeout(first); clearInterval(every); off(); };
}

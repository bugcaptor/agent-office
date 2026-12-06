// src/renderer/repoRegistry/worktreeReviewStore.ts
//
// 워크트리 정리 검토 결과(설정 `worktreeSweepMode`가 "ask"일 때). 주기 검토가 저장소마다 지워도 되는 워크트리(정리 가능·
// 폴더 없음)를 모아 두고, 알림 열 카드(`WorktreeReviewTicker`)와 확인 창(`WorktreeReviewDialog`)이 보인다.
// - 검토할 때마다 결과를 통째로 바꾼다(전체 검토는 모든 저장소, 업무 완료 검토는 그 저장소만). 사람이 못 보고 지나간 옛
//   결과는 남기지 않고 지금 상태로 다시 쓴다.
// - ‘나중에’는 지금 보이는 후보를 넘긴 것으로 두고, 다음 검토에 새 후보가 생겨야 카드가 다시 뜬다.
// 메모리에만 둔다(앱을 다시 켜면 첫 검토에서 다시 찾는다).
import { create } from "zustand";
import type { RepoWorktree } from "@shared/types";

export interface WorktreeReviewRepo {
  repoId: string;
  name: string;
  candidates: RepoWorktree[];
}

interface WorktreeReviewState {
  repos: WorktreeReviewRepo[];
  /** 마지막 검토 시각(ms). 검토 전이면 null. */
  reviewedAt: number | null;
  /** ‘나중에’로 넘긴 후보 키(`저장소 id/워크트리 id`). */
  dismissed: string[];
  /** 전체 검토 결과로 통째로 바꾼다. */
  replaceAll(repos: WorktreeReviewRepo[], at: number): void;
  /** 저장소 하나의 검토 결과로 그 저장소만 바꾼다. */
  replaceRepo(repo: WorktreeReviewRepo, at: number): void;
  /** 지금 후보를 모두 넘긴다(카드를 내린다). */
  dismiss(): void;
  clear(): void;
}

export const reviewKey = (repoId: string, id: string) => `${repoId}/${id}`;

export function candidateKeys(repos: readonly WorktreeReviewRepo[]): string[] {
  return repos.flatMap((r) => r.candidates.map((w) => reviewKey(r.repoId, w.id)));
}

/** 넘기지 않은 후보가 있는지(카드를 띄울지). 순수. */
export function hasUnseen(repos: readonly WorktreeReviewRepo[], dismissed: readonly string[]): boolean {
  return candidateKeys(repos).some((k) => !dismissed.includes(k));
}

/** 넘긴 키 중 아직 후보인 것만 남긴다(사라졌다 다시 생긴 후보는 새로 알린다). */
function keepDismissed(repos: readonly WorktreeReviewRepo[], dismissed: readonly string[]): string[] {
  const live = new Set(candidateKeys(repos));
  return dismissed.filter((k) => live.has(k));
}

export const useWorktreeReviewStore = create<WorktreeReviewState>()((set) => ({
  repos: [],
  reviewedAt: null,
  dismissed: [],
  replaceAll: (found, at) => set((s) => {
    const repos = found.filter((r) => r.candidates.length);
    return { repos, reviewedAt: at, dismissed: keepDismissed(repos, s.dismissed) };
  }),
  replaceRepo: (one, at) => set((s) => {
    const rest = s.repos.filter((r) => r.repoId !== one.repoId);
    const repos = one.candidates.length ? [...rest, one] : rest;
    return { repos, reviewedAt: at, dismissed: keepDismissed(repos, s.dismissed) };
  }),
  dismiss: () => set((s) => ({ dismissed: candidateKeys(s.repos) })),
  clear: () => set({ repos: [], reviewedAt: null, dismissed: [] }),
}));

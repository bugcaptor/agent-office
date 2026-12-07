import { workPlace } from "./workPlace";
// src/renderer/repoRegistry/worktreeSweep.ts
//
// 업무 워크트리 주기 정리. 설정 → 저장소의 `worktreeSweepMode`·`worktreeSweepMinutes`를 따른다.
// - ask(기본): 지우지 않고 검토만 한다 — 지워도 되는 것(정리 가능·폴더 없음)을 `worktreeReviewStore`에 두면 알림 열 카드가
//   뜨고, 사람이 확인 창에서 고른 것만 지운다(지우기 직전 네이티브가 다시 판정한다).
// - auto: 검토 없이 바로 지운다.
// - off: 주기 검토를 하지 않는다(저장소 탭에서 손으로만 정리).
// 판정은 네이티브(`repo_registry::worktrees`)가 한다 — 기본 브랜치에 병합됐고, 커밋하지 않은 변경이 없고, 그 폴더에서 연
// 세션이 없고, 주인 업무가 끝났고(없거나 완료), 만든 지 10분이 지난 것.
// 앱 시작 1분 뒤(세션 되찾기가 끝난 뒤)와 설정한 주기마다 등록부의 모든 저장소를 보고, 업무가 완료로 바뀌면 그 저장소를
// 바로 본다. 저장소 탭의 워크트리 목록(`RepoWorktreesTab`)에서 사람이 줄마다 지우는 것은 `byHand`로 따로 부른다.
import { create } from "zustand";
import type { RepoWorktree, RepoWorktreeCleanResult, WorktreeSweepMode } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { useRepoRegistry } from "./repoRegistryStore";
import { useWorktreeReviewStore, type WorktreeReviewRepo } from "./worktreeReviewStore";
import { useWorkItemStore } from "../workpanels/workItemStore";
import { inheritedRepo, worktreeOwner } from "../workpanels/workStart";
import { scanLeftoverWorktrees } from "./worktreeLeftoverStore";

const START_DELAY_MS = 60 * 1000;
export const SWEEP_MIN_MINUTES = 5;
export const SWEEP_MAX_MINUTES = 24 * 60;
const SWEEP_DEFAULT_MINUTES = 30;

/** 설정 분 → 주기(ms). 5분~하루로 묶고, 숫자가 아니면 30분. 순수. */
export function sweepIntervalMs(minutes: number | undefined): number {
  const m = typeof minutes === "number" && Number.isFinite(minutes) ? Math.round(minutes) : SWEEP_DEFAULT_MINUTES;
  return Math.min(SWEEP_MAX_MINUTES, Math.max(SWEEP_MIN_MINUTES, m)) * 60 * 1000;
}

function sweepMode(): WorktreeSweepMode {
  return useAppStore.getState().appSettings.worktreeSweepMode ?? "ask";
}

/** 자동 정리 대상(지워도 되는 것). 순수. */
export function isCandidate(w: RepoWorktree): boolean {
  return w.state === "removable" || w.state === "missing";
}

// 객체를 시작·완료 때마다 바꿔, 그 전에 읽은 목록을 새 목록으로 착각하지 않게 한다.
type Cleanup = { pending?: Promise<RepoWorktreeCleanResult> };
export const useWorktreeCleanup = create<{ byRepo: Record<string, Cleanup> }>(() => ({ byRepo: {} }));

function setCleanup(repoId: string, cleanup: Cleanup) {
  useWorktreeCleanup.setState((s) => ({ byRepo: { ...s.byRepo, [repoId]: cleanup } }));
}

/** 탭을 옮기거나 다시 열어도 같은 저장소의 정리는 한 번에 하나만 시작한다. */
export function cleanRepoWorktrees(repoId: string, options?: { only?: string; ids?: string[]; byHand?: boolean }): Promise<RepoWorktreeCleanResult> | undefined {
  if (useWorktreeCleanup.getState().byRepo[repoId]?.pending) return undefined;
  const updateReview = (list: RepoWorktree[]) => {
    const entry = useRepoRegistry.getState().repos.find((r) => r.id === repoId);
    if (entry && sweepMode() === "ask") {
      useWorktreeReviewStore.getState().replaceRepo({ repoId, name: entry.name, candidates: list.filter(isCandidate) }, Date.now());
    }
  };
  const pending = Promise.resolve().then(async () => {
    try {
      const result = await tauriApi.repoWorktreesClean(repoId, options);
      updateReview(result.remaining);
      return result;
    } catch (err) {
      // 반영 여부를 모르는 후보는 다시 검토하기 전까지 제출할 수 없게 한다.
      updateReview([]);
      throw err;
    } finally {
      setCleanup(repoId, {});
    }
  });
  setCleanup(repoId, { pending });
  return pending;
}

/** 저장소 하나 바로 정리(`only`면 그 워크트리만). 실패는 기록만 한다. */
async function sweepRepoWorktrees(repoId: string, only?: string): Promise<RepoWorktreeCleanResult | undefined> {
  try {
    // 백그라운드 정리는 업무 완료 이벤트를 잃지 않도록 진행 중인 정리 뒤에 실행한다.
    const options = only ? { only } : undefined;
    let run = cleanRepoWorktrees(repoId, options);
    while (!run) {
      await useWorktreeCleanup.getState().byRepo[repoId]?.pending?.catch(() => {});
      run = cleanRepoWorktrees(repoId, options);
    }
    const result = await run;
    if (result.removed.length) console.info("worktree-sweep: removed", repoId, result.removed);
    if (result.failed.length) console.warn("worktree-sweep: failed", repoId, result.failed);
    return result;
  } catch (err) {
    console.warn("worktree-sweep: clean failed", repoId, err);
    return undefined;
  }
}

/** 저장소 하나 검토(지우지 않는다). 읽지 못하면 undefined. */
async function reviewRepoWorktrees(repoId: string): Promise<WorktreeReviewRepo | undefined> {
  const entry = useRepoRegistry.getState().repos.find((r) => r.id === repoId);
  if (!entry || useWorktreeCleanup.getState().byRepo[repoId]?.pending) return undefined;
  try {
    const list = await tauriApi.repoWorktrees(repoId);
    return { repoId, name: entry.name, candidates: list.filter(isCandidate) };
  } catch (err) {
    console.warn("worktree-sweep: review failed", repoId, err);
    return undefined;
  }
}

function gitRepos() {
  return useRepoRegistry.getState().repos.filter((r) => r.kind !== "folder");
}

/** 등록부의 git 저장소를 모두 본다(하나씩 — git을 한꺼번에 많이 띄우지 않는다). 방식은 설정을 따른다. */
export async function sweepAllWorktrees(): Promise<void> {
  const mode = sweepMode();
  if (mode === "off") return;
  if (mode === "auto") {
    for (const entry of gitRepos()) await sweepRepoWorktrees(entry.id);
    return;
  }
  const found: WorktreeReviewRepo[] = [];
  const before = useWorktreeCleanup.getState().byRepo;
  const entries = gitRepos();
  for (const entry of entries) {
    const one = await reviewRepoWorktrees(entry.id);
    if (one) found.push(one);
  }
  if (sweepMode() !== "ask") return;
  // 검토 중에 정리를 시작한 저장소에는 정리 결과가 검토 스냅샷보다 우선한다.
  const after = useWorktreeCleanup.getState().byRepo;
  const changed = new Set(entries.filter(({ id }) => before[id] !== after[id] || after[id]?.pending).map(({ id }) => id));
  const review = useWorktreeReviewStore.getState();
  review.replaceAll([...found.filter((r) => !changed.has(r.repoId)), ...review.repos.filter((r) => changed.has(r.repoId))], Date.now());
}

/** 끝난 업무의 저장소를 본다(플랜 단계·큐 요청·예약 회차는 주인 업무의 워크트리라 주인이 끝나야 대상이 된다). */
export async function sweepWorktreeOf(itemId: string): Promise<void> {
  const mode = sweepMode();
  if (mode === "off") return;
  // 네이티브는 저장된 업무 목록으로 업무가 끝났는지 본다.
  await useWorkItemStore.getState().flush();
  const items = useWorkItemStore.getState().items;
  const item = items.find((i) => i.id === itemId);
  if (!item) return;
  const repos = useRepoRegistry.getState().repos;
  const place = workPlace(repos, inheritedRepo(item, items));
  const entry = place.kind === "dir" ? place.repo : undefined;
  if (!entry || entry.kind === "folder") return;
  if (mode === "auto") {
    await sweepRepoWorktrees(entry.id, worktreeOwner(item, items));
    return;
  }
  const cleanup = useWorktreeCleanup.getState().byRepo[entry.id];
  const one = await reviewRepoWorktrees(entry.id);
  if (one && sweepMode() === "ask" && cleanup === useWorktreeCleanup.getState().byRepo[entry.id]) {
    useWorktreeReviewStore.getState().replaceRepo(one, Date.now());
  }
}

/** 확인 창에서 고른 워크트리를 지운다(저장소별로, 네이티브가 지우기 직전 다시 판정). */
export async function cleanReviewed(picked: { repoId: string; ids: string[] }[]): Promise<{ removed: number; skipped: string[]; failed: string[] }> {
  let removed = 0;
  const skipped: string[] = [];
  const failed: string[] = [];
  for (const { repoId, ids } of picked) {
    const candidates = useWorktreeReviewStore.getState().repos.find((r) => r.repoId === repoId)?.candidates ?? [];
    const current = ids.filter((id) => candidates.some((w) => w.id === id));
    skipped.push(...ids.filter((id) => !current.includes(id)));
    if (!current.length) continue;
    const pending = cleanRepoWorktrees(repoId, { ids: current });
    if (!pending) {
      skipped.push(...current);
      continue;
    }
    try {
      const result = await pending;
      removed += result.removed.length;
      failed.push(...result.failed.map((f) => f.id));
      skipped.push(...current.filter((id) => !result.removed.includes(id) && !result.failed.some((f) => f.id === id)));
      if (result.removed.length) console.info("worktree-sweep: removed after review", repoId, result.removed);
    } catch (err) {
      console.warn("worktree-sweep: reviewed clean failed", repoId, err);
      failed.push(...current);
    }
  }
  return { removed, skipped, failed };
}

/** 완료로 바뀐 업무 id(읽어 들이기 전·새로 생긴 업무는 빼고). 순수. */
export function newlyDone(before: readonly { id: string; status: string }[], after: readonly { id: string; status: string }[]): string[] {
  const prev = new Map(before.map((i) => [i.id, i.status]));
  return after.filter((i) => i.status === "done" && prev.has(i.id) && prev.get(i.id) !== "done").map((i) => i.id);
}

/** 메인 창 bootstrap에서 건다. 방식·주기를 바꾸면 주기 타이머를 다시 건다(끄면 검토 결과도 비운다). */
export function installWorktreeSweep(): () => void {
  // 남은 작업 워크트리 검토는 정리 방식(끔 포함)과 상관없이 같은 시각·주기에 돈다(앱이 갑자기 꺼졌다 켜져도 다시 찾는다).
  const first = setTimeout(() => { void sweepAllWorktrees().finally(() => void scanLeftoverWorktrees()); }, START_DELAY_MS);
  let every: ReturnType<typeof setInterval> | undefined;
  let leftoverEvery: ReturnType<typeof setInterval> | undefined;
  let leftoverMs = 0;
  let armed = "";
  const arm = () => {
    const { worktreeSweepMode: mode, worktreeSweepMinutes: minutes } = useAppStore.getState().appSettings;
    const ms = sweepIntervalMs(minutes);
    if (ms !== leftoverMs) {
      leftoverMs = ms;
      if (leftoverEvery) clearInterval(leftoverEvery);
      leftoverEvery = setInterval(() => void scanLeftoverWorktrees(), ms);
    }
    const next = `${mode}:${ms}`;
    if (next === armed) return;
    const modeChanged = armed !== "" && armed.split(":")[0] !== mode;
    armed = next;
    if (every) clearInterval(every);
    every = mode === "off" ? undefined : setInterval(() => void sweepAllWorktrees(), ms);
    if (mode !== "ask") useWorktreeReviewStore.getState().clear();
    // 확인받기로 바꾸면 바로 한 번 검토해 보인다.
    if (modeChanged && mode === "ask") void sweepAllWorktrees();
  };
  arm();
  const offSettings = useAppStore.subscribe((state, before) => {
    if (state.appSettings !== before.appSettings) arm();
  });
  const off = useWorkItemStore.subscribe((state, before) => {
    if (!state.loaded || !before.loaded || state.items === before.items) return;
    for (const id of newlyDone(before.items, state.items)) void sweepWorktreeOf(id);
  });
  return () => { clearTimeout(first); if (every) clearInterval(every); if (leftoverEvery) clearInterval(leftoverEvery); offSettings(); off(); };
}

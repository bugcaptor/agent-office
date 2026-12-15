// src/renderer/repoRegistry/repoRegistryStore.ts
//
// 저장소 등록부(Rust `repo_registry`, `<app_data>/repos.json`) 렌더러 스토어. 목록은 층 순서(아래층부터)이고,
// 바꾸는 동작은 IPC 결과로 목록을 다시 맞춘다. 오류는 Rust 코드 문자열(`repo-exists` 등)을 그대로 `error`에 둔다.
// 화면은 이후 단계(저장소 탭·타워)가 붙인다. 기동 때 이주 요약 알림도 여기서 띄운다(`installRepoMigrationNotice`).
import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import { Events } from "@shared/ipc";

import { t } from "@renderer/i18n";
import type { RepoEntry, RepoMigrationSummary } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { defaultRepoEntry } from "./workPlace";
import { maybeSendOsNotification } from "../ipc/osNotify";

export interface RepoRegistryState {
  repos: RepoEntry[];
  loaded: boolean;
  /** 마지막 실패의 코드. 성공하면 지운다. */
  error: string | null;
  load(): Promise<void>;
  /** 폴더가 든 저장소를 맨 위 층으로 더한다. 실패하면 undefined. */
  add(path: string): Promise<RepoEntry | undefined>;
  rename(id: string, name: string): Promise<boolean>;
  /** 저장소의 워크트리 기본값(true 워크트리·false 저장소에서 바로·null 설정 기본값 따름). */
  setWorktree(id: string, worktree: boolean | null): Promise<boolean>;
  /** 폴더 메모(빈 글이면 지움). */
  setNote(id: string, note: string): Promise<boolean>;
  setDefaultCheckout(id: string): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  /** `ids`: 아래층부터 모든 항목의 id. */
  reorder(ids: string[]): Promise<boolean>;
}

const errorCode = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** 층 순서(아래층부터). */
export function sortRepos(repos: readonly RepoEntry[]): RepoEntry[] {
  return [...repos].sort((a, b) => a.order - b.order);
}

/** 등록부에서 key로 찾는다. */
export function repoByKey(repos: readonly RepoEntry[], key: string | undefined): RepoEntry | undefined {
  return key ? defaultRepoEntry(repos, key) : undefined;
}

export const useRepoRegistry = create<RepoRegistryState>()((set, get) => {
  /** 실패를 `error`에 남기고 false. */
  const attempt = async <T>(run: () => Promise<T>, apply: (value: T) => RepoEntry[]): Promise<T | undefined> => {
    try {
      const value = await run();
      set({ repos: sortRepos(apply(value)), error: null });
      return value;
    } catch (e) {
      set({ error: errorCode(e) });
      return undefined;
    }
  };
  return {
    repos: [],
    loaded: false,
    error: null,
    async load() {
      try {
        set({ repos: sortRepos(await tauriApi.repoList()), loaded: true, error: null });
      } catch (e) {
        set({ loaded: true, error: errorCode(e) });
      }
    },
    add: (path) => attempt(() => tauriApi.repoAdd(path), (entry) => [...get().repos, entry]),
    async rename(id, name) {
      const out = await attempt(() => tauriApi.repoRename(id, name), (entry) => get().repos.map((r) => (r.id === id ? entry : r)));
      return out !== undefined;
    },
    async setWorktree(id, worktree) {
      const out = await attempt(() => tauriApi.repoSetWorktree(id, worktree), (entry) => get().repos.map((r) => (r.id === id ? entry : r)));
      return out !== undefined;
    },
    async setNote(id, note) {
      const out = await attempt(() => tauriApi.repoSetNote(id, note), (entry) => get().repos.map((r) => (r.id === id ? entry : r)));
      return out !== undefined;
    },
    async setDefaultCheckout(id) {
      return (await attempt(() => tauriApi.repoSetDefaultCheckout(id), (repos) => repos)) !== undefined;
    },
    async remove(id) {
      const out = await attempt(() => tauriApi.repoRemove(id), (repos) => repos);
      return out !== undefined;
    },
    async reorder(ids) {
      const out = await attempt(() => tauriApi.repoReorder(ids), (repos) => repos);
      return out !== undefined;
    },
  };
});

/** 등록부를 읽고, 파일이 바뀌면(설정·`office-task repos add|remove`) 다시 읽는다. 메인 창 bootstrap에서 건다. */
export function installRepoRegistry(): () => void {
  let disposed = false;
  let unlisten: (() => void) | null = null;
  void listen(Events.repoRegistryChanged, () => { if (!disposed) void useRepoRegistry.getState().load(); })
    .then((off) => { if (disposed) off(); else unlisten = off; })
    .catch(() => { /* 앱 밖 */ });
  void useRepoRegistry.getState().load();
  return () => { disposed = true; unlisten?.(); };
}

/** 폴더를 골라 등록부 맨 위층으로 더한다. 고르지 않았거나 실패하면 undefined(실패 코드는 `error`). */
export async function pickAndAddRepo(): Promise<RepoEntry | undefined> {
  const path = await tauriApi.pickDirectory().catch(() => null);
  return path ? useRepoRegistry.getState().add(path) : undefined;
}

/** 이주 요약 알림 문구. */
export function repoMigrationNotice(s: RepoMigrationSummary): { title: string; body: string } {
  return {
    title: t("workpanels:repoMigration.title"),
    body: t("workpanels:repoMigration.body", { repos: s.reposAdded, filled: s.itemsRepoFilled, unassigned: s.itemsUnassigned, kept: s.assigneesKept }),
  };
}

/** 기동 때 한 번: 이번 기동에 저장소 분리 이주가 돌았으면 앱 알림으로 요약한다. 메인 창에서만 건다(bootstrap). */
export async function installRepoMigrationNotice(): Promise<void> {
  try {
    const summary = await tauriApi.repoMigrationNotice();
    if (!summary) return;
    const { title, body } = repoMigrationNotice(summary);
    await maybeSendOsNotification(title, body);
  } catch {
    /* 앱 밖(테스트·gui 하네스)이나 옛 백엔드에서는 조용히 넘긴다. */
  }
}

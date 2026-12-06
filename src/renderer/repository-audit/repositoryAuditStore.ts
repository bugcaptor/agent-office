import { create } from "zustand";
import type { RepositoryAuditItem } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { canPush } from "./repositoryAuditStatus";

interface RepositoryAuditState {
  open: boolean;
  items: RepositoryAuditItem[];
  loading: boolean;
  error: boolean;
  /** push가 진행 중인 저장소 경로. 저장소마다 따로 누를 수 있다. */
  pushing: Record<string, true>;
  /** 마지막 push가 실패한 저장소와 git이 남긴 거부 사유(없으면 빈 문자열). */
  pushErrors: Record<string, string>;
  openingTerminal: Record<string, true>;
  terminalErrors: Record<string, true>;
  openOverlay(): void;
  close(): void;
  refresh(): Promise<void>;
  push(path: string): Promise<void>;
  openTerminal(path: string): Promise<void>;
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _, ...rest } = record;
  return rest;
}

export function auditActionPending(state: RepositoryAuditState): boolean {
  return Object.keys(state.pushing).length > 0 || Object.keys(state.openingTerminal).length > 0;
}

function canActOnRow(state: RepositoryAuditState, path: string): boolean {
  return state.open && !state.loading && !state.error && !state.pushing[path] && !state.openingTerminal[path];
}

export const useRepositoryAuditStore = create<RepositoryAuditState>((set, get) => ({
  open: false,
  items: [],
  loading: false,
  error: false,
  pushing: {},
  pushErrors: {},
  openingTerminal: {},
  terminalErrors: {},
  openOverlay: () => {
    set({ open: true });
    void get().refresh();
  },
  close: () => set({ open: false }),
  refresh: async () => {
    // 점검 결과가 진행 중인 push의 결과를 오래된 상태로 덮어쓰지 않게 한다.
    if (get().loading || auditActionPending(get())) return;
    set({ loading: true, error: false });
    try {
      const items = await tauriApi.repositoryAuditList();
      set({ items, pushErrors: {}, terminalErrors: {}, loading: false });
    } catch (error) {
      console.warn("repository audit: load failed", error);
      set({ error: true, loading: false });
    }
  },
  push: async (path) => {
    const state = get();
    const item = state.items.find((i) => i.path === path);
    // 실패(시간 초과 등) 시 실제 반영 여부를 모르므로 새 점검 전에는 다시 보내지 않는다.
    if (!canActOnRow(state, path) || path in state.pushErrors || !item || !canPush(item)) return;
    set((s) => ({ pushing: { ...s.pushing, [path]: true } }));
    try {
      const fresh = await tauriApi.repositoryAuditPush(path);
      // 행 순서는 다음 새로고침까지 그대로 둔다. 누른 행이 목록에서 튀지 않게
      // 상태만 바꾸고, 최근 작업 시각은 push 결과에 없으므로 기존 값을 유지한다.
      set((s) => ({
        items: s.items.map((item) => (item.path === path ? { ...fresh, lastWorkedAt: item.lastWorkedAt } : item)),
      }));
    } catch (error) {
      console.warn("repository audit: push failed", error);
      set((s) => ({ pushErrors: { ...s.pushErrors, [path]: typeof error === "string" ? error : "" } }));
    } finally {
      set((s) => ({ pushing: without(s.pushing, path) }));
    }
  },
  openTerminal: async (path) => {
    const state = get();
    if (!canActOnRow(state, path) || !state.items.some((i) => i.path === path)) return;
    set((s) => ({ openingTerminal: { ...s.openingTerminal, [path]: true }, terminalErrors: without(s.terminalErrors, path) }));
    try {
      await tauriApi.openInTerminal(path);
    } catch {
      set((s) => ({ terminalErrors: { ...s.terminalErrors, [path]: true } }));
    } finally {
      set((s) => ({ openingTerminal: without(s.openingTerminal, path) }));
    }
  },
}));

// src/renderer/characterProposal/proposalStore.ts
//
// 캐릭터 설정 변경·채용 제안(`office-character`) 렌더러 스토어.
// 백엔드 파일 감시 이벤트(`character-proposals-changed`)와 초기 로드
// (`characterProposalsList`)를 받아 대기 제안을 실시간 반영하고,
// 현재 열어 둔 승인 카드(`activeProposalId`) 상태를 관리한다.

import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import { Events } from "@shared/ipc";
import type { CharacterProposal } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";

interface CharacterProposalUiState {
  proposals: CharacterProposal[];
  /** 현재 승인 카드로 열어 보고 있는 제안 id. null이면 닫힘. */
  activeProposalId: string | null;
  openProposal(id: string): void;
  closeProposal(): void;
  setProposals(proposals: CharacterProposal[]): void;
  refresh(): Promise<void>;
}

export const useCharacterProposalStore = create<CharacterProposalUiState>((set) => ({
  proposals: [],
  activeProposalId: null,
  openProposal: (id) => set({ activeProposalId: id }),
  closeProposal: () => set({ activeProposalId: null }),
  setProposals: (proposals) =>
    set((s) => {
      const keepActive =
        s.activeProposalId &&
        proposals.some((p) => p.id === s.activeProposalId && p.status === "pending")
          ? s.activeProposalId
          : null;
      return { proposals, activeProposalId: keepActive };
    }),
  refresh: async () => {
    try {
      const list = await tauriApi.characterProposalsList();
      if (Array.isArray(list)) {
        useCharacterProposalStore.getState().setProposals(list);
      }
    } catch {
      // 앱이 아직 뜨는 중이거나 테스트 더블에 미구현일 수 있다.
    }
  },
}));

/** 부팅 배선(`bootstrap.ts`). 이벤트 구독과 초기 목록 로드를 설치한다. */
export function installCharacterProposals(): () => void {
  let disposed = false;
  let unlisten: (() => void) | null = null;
  void listen<CharacterProposal[]>(Events.characterProposalsChanged, (e) => {
    if (!disposed && Array.isArray(e.payload)) {
      useCharacterProposalStore.getState().setProposals(e.payload);
    }
  })
    .then((off) => {
      if (disposed) off();
      else unlisten = off;
    })
    .catch(() => {});

  void Promise.resolve()
    .then(() => tauriApi.characterProposalsList())
    .then((list) => {
      if (!disposed && Array.isArray(list)) {
        useCharacterProposalStore.getState().setProposals(list);
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    unlisten?.();
    unlisten = null;
  };
}

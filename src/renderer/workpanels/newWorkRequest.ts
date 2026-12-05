// src/renderer/workpanels/newWorkRequest.ts
//
// 업무 패널 밖(타워 저장소 상세)에서 "새 업무"를 눌렀을 때 업무 패널에 그 저장소로 새 업무 창을 열라고 알린다.
import { create } from "zustand";
import type { WorkRepo } from "@shared/types";
import { usePanelLayoutStore } from "./panelLayoutStore";

export const useNewWorkRequest = create<{ seq: number; repo: WorkRepo | null }>(() => ({ seq: 0, repo: null }));

export function requestNewWork(repo: WorkRepo): void {
  useNewWorkRequest.setState((s) => ({ seq: s.seq + 1, repo }));
  usePanelLayoutStore.getState().update("left", { collapsed: false });
}

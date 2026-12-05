// src/renderer/tower/rightPanelStore.ts
//
// 오른쪽 패널의 탭(저장소 상세 · 세션 기록)과 보고 있는 저장소. 타워 층 간판을 누르면 저장소 탭으로 그 저장소를 연다.
import { create } from "zustand";
import { usePanelLayoutStore } from "../workpanels/panelLayoutStore";

/** 저장소 없음(홈) 상세의 id — 웹 `/api/repos/home`과 같다. */
export const HOME_REPO = "home";

export type RightTab = "repo" | "history";

export const useRightPanel = create<{ tab: RightTab; repoId: string | null }>(() => ({ tab: "history", repoId: null }));

export function setRightTab(tab: RightTab): void {
  useRightPanel.setState({ tab });
}

/** 저장소 상세를 연다(접혀 있으면 편다). */
export function openRepoDetail(repoId: string): void {
  useRightPanel.setState({ tab: "repo", repoId });
  usePanelLayoutStore.getState().update("right", { collapsed: false });
}

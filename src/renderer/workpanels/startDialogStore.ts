// src/renderer/workpanels/startDialogStore.ts
//
// 시작 창 열기와 고른 결과. 진입점(보내기·플랜 ▶·예약/큐 켜기·저장소로 시작·저장소 터미널 ›_)은 `pickStart`로 창을 띄워 고른 캐릭터를
// 받은 뒤 각자 하던 일(startWork·startAutoRun·켤 때 담당·startRepoSession)을 한다. 창은 한 번에 하나이고, 새로 열면
// 앞의 창은 취소(undefined)로 끝난다. 화면은 `StartDialog.tsx`, 규칙은 `startDialogModel.ts`.
import { create } from "zustand";
import type { WorkAgent } from "@shared/types";
import type { StartMode } from "./startDialogModel";

export interface StartRequest {
  mode: StartMode;
  /** work·plan·schedule·queue: 대상 업무(플랜 루트·큐 루트). */
  itemId?: string;
  /** repo: 등록부 항목 id. */
  repoId?: string;
  /** 처음부터 골라 둘 캐릭터(타워에서 캐릭터를 끌어 놓았을 때 등). 막혀 있으면 추천으로 바뀐다. */
  agentId?: string;
  /** terminal: 터미널을 열 폴더(워크트리 등). 없으면 저장소 폴더. */
  cwd?: string;
  /** terminal: 폴더가 워크트리일 때 표시할 브랜치·이름. */
  worktreeLabel?: string;
  /** repo: 창을 다시 열 때 채워 둘 값(재시작을 취소한 시작 등). */
  initial?: Pick<StartChoice, "text" | "branch" | "keepAsTask" | "worktree" | "agent">;
}

export interface StartChoice {
  agentId: string;
  /** work·repo: 이번 시작의 CLI 덮어쓰기. undefined면 캐릭터 기본값. */
  agent?: WorkAgent;
  /** work: 고른 CLI가 업무에 저장된 값과 다르다(업무의 CLI 지정을 바꿔 저장한다). */
  agentChanged?: boolean;
  /** repo: 첫 지시. */
  text?: string;
  /** repo: 이번 시작에서 체크아웃할 Git 브랜치. */
  branch?: string;
  /** repo: 첫 지시를 진행 중 업무 카드로도 남긴다. */
  keepAsTask?: boolean;
  /** work·repo(첫 지시가 있을 때): 이번 시작의 워크트리 여부(true 워크트리, false 저장소에서 바로). 업무에는 저장하지 않는다. */
  worktree?: boolean;
  /** repo: 업무로 남기지 않는 워크트리 시작의 워크트리 이름(창이 미리 본 자리). */
  worktreeId?: string;
  /** repo: ‘터미널만 열기’ — 첫 지시 없이 고른 캐릭터의 터미널을 저장소 폴더(브랜치 칸 반영)에서 연다. */
  terminalOnly?: boolean;
}

interface StartDialogState {
  request: StartRequest | null;
  resolve: ((choice: StartChoice | undefined) => void) | null;
  /** 업무 카드가 없는 시작(저장소로 시작·터미널 열기)의 마지막 실패. 업무 패널 위에 띄우고 닫으면 지운다. `itemId`는 첫 지시를 돌려놓은 ‘할 일’ 카드. */
  error: { name: string; code: string; itemId?: string } | null;
}

export const useStartDialog = create<StartDialogState>(() => ({ request: null, resolve: null, error: null }));

/** 시작 창을 띄우고 고른 결과를 기다린다. 취소·닫기는 undefined. */
export function pickStart(request: StartRequest): Promise<StartChoice | undefined> {
  closeStartDialog(undefined);
  return new Promise((resolve) => useStartDialog.setState({ request, resolve }));
}

/** 창을 닫고 기다리는 쪽에 결과를 넘긴다. */
export function closeStartDialog(choice: StartChoice | undefined): void {
  const { resolve } = useStartDialog.getState();
  useStartDialog.setState({ request: null, resolve: null });
  resolve?.(choice);
}

// src/renderer/labels/worktreeTitle.ts
//
// 워크트리 이름(`.worktrees/<이름>`) → 그 워크트리의 주인 업무 제목. 업무 워크트리 이름은 업무 id(플랜 루트·큐 루트·반복
// 템플릿 포함, workStart.worktreeOwner)라 이름표에 id 대신 제목을 보이려고 쓴다. 업무 없이 시작한 `r-…`는 찾지 못해 undefined.
import type { WorkItem } from "@shared/types";
import { worktreeDirName } from "../repoRegistry/workPlace";
import { workItemTitle } from "../workpanels/workItemDraft";
import { truncateChars } from "./labelText";

/** 이름표·탭에서 워크트리 자리에 보일 업무 제목의 최대 글자 수. */
export const WORKTREE_TITLE_MAX = 32;

export function worktreeTitleResolver(
  items: readonly Pick<WorkItem, "id" | "title" | "body">[],
  max = WORKTREE_TITLE_MAX,
): (name: string) => string | undefined {
  return (name) => {
    const item = items.find((i) => i.id === name) ?? items.find((i) => worktreeDirName(i.id) === name);
    const title = item ? workItemTitle(item).trim() : "";
    return title ? truncateChars(title, max) : undefined;
  };
}

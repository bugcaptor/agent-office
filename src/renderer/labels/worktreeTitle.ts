// src/renderer/labels/worktreeTitle.ts
//
// 워크트리 이름(`.worktrees/<이름>`) → 그 워크트리의 주인 업무 제목. 업무 워크트리 폴더는 `<슬러그>-<업무 id>`(옛 것은
// `<업무 id>`, 업무 id는 플랜 루트·큐 루트·반복 템플릿 포함, workStart.worktreeOwner)라 이름표에 폴더 이름 대신 제목을 보이려고
// 쓴다. 업무 없이 시작한 `…r-…`는 찾지 못해 undefined. 이름 맞추기는 Rust `link::repos::worktree_name_matches`와 같다.
import type { WorkItem } from "@shared/types";
import { worktreeDirName } from "../repoRegistry/workPlace";
import { workItemTitle } from "../workpanels/workItemDraft";
import { truncateChars } from "./labelText";

/** 이름표·탭에서 워크트리 자리에 보일 업무 제목의 최대 글자 수. */
export const WORKTREE_TITLE_MAX = 32;

/** 워크트리 폴더 이름이 그 업무 id의 것인가: `<id>` 그대로(옛 이름)이거나 `<슬러그>-<id>`. */
export function worktreeNameMatches(name: string, id: string): boolean {
  const safe = worktreeDirName(id);
  if (!safe) return false;
  if (name === safe) return true;
  const head = name.slice(0, name.length - safe.length);
  return name.endsWith(safe) && head.length > 1 && head.endsWith("-");
}

export function worktreeTitleResolver(
  items: readonly Pick<WorkItem, "id" | "title" | "body">[],
  max = WORKTREE_TITLE_MAX,
): (name: string) => string | undefined {
  return (name) => {
    const item = items.find((i) => i.id === name) ?? items.find((i) => worktreeNameMatches(name, i.id));
    const title = item ? workItemTitle(item).trim() : "";
    return title ? truncateChars(title, max) : undefined;
  };
}

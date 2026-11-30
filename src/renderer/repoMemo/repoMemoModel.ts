// src/renderer/repoMemo/repoMemoModel.ts
//
// 저장소 메모 창의 순수 로직: 초안(편집 중인 글)·판 비교(다른 곳에서 고쳤는지)·쓰기 요청 만들기·입력 검사.
// 웹 상태판(`src-tauri/web/memo.js`)과 같은 규칙이다.
import { create } from "zustand";
import type { RepoMemo, RepoMemoWrite, RepoRef } from "@shared/types";

export const MAX_TITLE = 120;
export const MAX_SUMMARY = 240;

/** 편집 중인 것: `new`(새 항목), `ctx`(컨텍스트), `e:<id>`(항목). */
export type DraftId = "new" | "ctx" | `e:${string}`;

export interface Draft {
  title: string;
  summary: string;
  body: string;
  /** 컨텍스트 글. */
  text: string;
  /** 편집을 열 때 본 판(`rev`). 새 항목·없던 컨텍스트는 "". */
  base: string;
  /** 있던 항목을 고치는 중(지워졌는지 알아보려고). */
  exists: boolean;
}

export type Stale = "edited" | "deleted" | null;

/** 저장소 key → 초안들. 창을 닫았다 열어도, 새로 받아도 남는다. */
interface DraftState {
  drafts: Record<string, Partial<Record<DraftId, Draft>>>;
  set(repo: string, id: DraftId, draft: Draft | null): void;
}

export const useRepoMemoDrafts = create<DraftState>((set) => ({
  drafts: {},
  set: (repo, id, draft) =>
    set((s) => {
      const mine = { ...(s.drafts[repo] ?? {}) };
      if (draft) mine[id] = draft;
      else delete mine[id];
      const drafts = { ...s.drafts };
      if (Object.keys(mine).length) drafts[repo] = mine;
      else delete drafts[repo];
      return { drafts };
    }),
}));

export function blankDraft(): Draft {
  return { title: "", summary: "", body: "", text: "", base: "", exists: false };
}

export function draftFromEntry(memo: RepoMemo, id: string): Draft | null {
  const e = memo.entries.find((x) => x.id === id);
  return e ? { title: e.title, summary: e.summary, body: e.body, text: "", base: e.rev, exists: true } : null;
}

export function draftFromContext(memo: RepoMemo): Draft {
  const c = memo.context;
  return { ...blankDraft(), text: c?.text ?? "", base: c?.rev ?? "" };
}

/** 편집을 연 뒤 다른 곳에서 고쳤거나 지웠는지. */
export function staleOf(memo: RepoMemo | null, id: DraftId, draft: Draft): Stale {
  if (!memo || id === "new") return null;
  if (id === "ctx") return (memo.context?.rev ?? "") === draft.base ? null : "edited";
  const e = memo.entries.find((x) => x.id === id.slice(2));
  if (!e) return draft.exists ? "deleted" : null;
  return e.rev === draft.base ? null : "edited";
}

/** 제목·요약 검사. 문제가 없으면 null, 있으면 번역 키와 값. */
export function checkDraft(d: Draft): { key: string; max?: number } | null {
  const title = d.title.trim();
  const summary = d.summary.trim();
  if (!title || !summary) return { key: "needTitle" };
  if ([...title].length > MAX_TITLE) return { key: "titleTooLong", max: MAX_TITLE };
  if ([...summary].length > MAX_SUMMARY) return { key: "summaryTooLong", max: MAX_SUMMARY };
  return null;
}

/** 저장 요청. 알림을 본 뒤(판이 다름) 저장하면 덮어쓴다. 지워진 항목은 같은 id로 다시 만든다. */
export function saveRequest(repo: RepoRef, id: DraftId, d: Draft, stale: Stale): RepoMemoWrite {
  const where = { key: repo.key, name: repo.name, kind: repo.kind };
  if (id === "ctx") return { ...where, op: "context-set", text: d.text, base: d.base, force: stale === "edited" };
  const fields = { title: d.title.trim(), summary: d.summary.trim(), body: d.body };
  if (id === "new") return { ...where, op: "add", id: "", ...fields, base: "" };
  if (stale === "deleted") return { ...where, op: "add", id: id.slice(2), ...fields };
  return { ...where, op: "edit", id: id.slice(2), ...fields, base: d.base, force: stale === "edited" };
}

/** 오류 문자열(`repo-memo-conflict: …`)의 코드. */
export function errorCode(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.split(":")[0].trim();
}

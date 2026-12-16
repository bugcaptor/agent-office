// src/renderer/repoRegistry/RepoNote.tsx
//
// 저장소 폴더 메모(등록부 `RepoEntry.note`): 같은 원격의 클론이라도 폴더마다 따로 적는 짧은 한 줄(`🕷️ 크롤링 전용`).
// `RepoNote`는 저장소 이름 옆에 보이고(없으면 아무것도 그리지 않는다), `RepoNoteInput`은 설정 → 저장소와 저장소 상세 머리에서
// 고친다(Enter나 칸을 벗어나면 저장, Esc면 되돌림, 비우면 지움).
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { REPO_NOTE_MAX, type RepoEntry } from "@shared/types";
import { useRepoRegistry } from "./repoRegistryStore";

/** `note`를 바로 주거나 등록부 `repoId`로 찾는다. */
export function RepoNote({ note, repoId }: { note?: string; repoId?: string }) {
  const found = useRepoRegistry((s) => (repoId ? s.repos.find((r) => r.id === repoId)?.note : undefined));
  const text = note ?? found;
  return text ? <small className="repo-note" title={text}>{text}</small> : null;
}

/** 등록한 폴더가 이 머신에 없다는 표시(폴더가 있으면 아무것도 그리지 않는다). 이런 저장소로는 시작할 수 없다. */
export function RepoFolderMissing({ repo }: { repo: RepoEntry }) {
  const { t } = useTranslation("workpanels");
  return repo.folderMissing ? <small className="repo-folder-missing" title={t("sendErrors.workRepoFolderMissing")}>{t("repoStart.folderMissing")}</small> : null;
}

export function RepoNoteInput({ repo, onFocusChange }: { repo: RepoEntry; onFocusChange?(focused: boolean): void }) {
  const { t } = useTranslation("settings");
  const saved = repo.note ?? "";
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);
  const commit = () => {
    const next = draft.trim();
    if (next !== saved) void useRepoRegistry.getState().setNote(repo.id, next);
    else if (draft !== saved) setDraft(saved);
  };
  return <input className="repo-note-input" value={draft} maxLength={REPO_NOTE_MAX} placeholder={t("repos.note.placeholder")}
    aria-label={t("repos.note.aria", { name: repo.name })} title={t("repos.note.help")}
    onChange={(e) => setDraft(e.target.value)}
    onFocus={() => onFocusChange?.(true)}
    onBlur={() => { onFocusChange?.(false); commit(); }}
    onKeyDown={(e) => {
      if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); commit(); }
      // 고치던 글이 있으면 되돌리기만 하고, 없으면 창 닫기 같은 바깥 Esc에 넘긴다.
      if (e.key === "Escape" && draft !== saved) { e.stopPropagation(); setDraft(saved); }
    }} />;
}

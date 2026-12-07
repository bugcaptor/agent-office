// src/renderer/repoRegistry/RepoStartPalette.tsx
//
// 앱 상단 ‘저장소로 시작’ 검색: 등록부 저장소를 퍼지로 찾아 고르면 시작 창(저장소로 시작)을 연다. 상단 바 버튼과
// 설정의 단축키(`repoStartShortcut`)로 연다. ↑↓로 고르고 Enter로 시작, Esc로 닫는다. 등록부가 비면 설정 → 저장소로 안내한다.
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { useAppStore } from "../store/appStore";
import { startRepoWithPicker } from "../workpanels/startActions";
import { openRepoTerminal } from "../repoTerminal/repoTerminalStore";
import { useRepoRegistry } from "./repoRegistryStore";
import { rankRepos } from "./repoSearch";
import type { RepoEntry } from "@shared/types";

export const useRepoStartPalette = create<{ open: boolean }>(() => ({ open: false }));
export function openRepoStartPalette(): void { useRepoStartPalette.setState({ open: true }); }
function close(): void { useRepoStartPalette.setState({ open: false }); }

export function RepoStartPalette() {
  const open = useRepoStartPalette((s) => s.open);
  return open ? <PaletteBody /> : null;
}

function PaletteBody() {
  const { t } = useTranslation("workpanels");
  const repos = useRepoRegistry((s) => s.repos);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const ranked = useMemo(() => rankRepos(repos, query), [repos, query]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { setCursor(0); }, [query]);
  const pick = (id: string | undefined) => {
    if (!id) return;
    close();
    void startRepoWithPicker(id);
  };
  const openTerm = (repo: RepoEntry | undefined) => {
    if (!repo) return;
    close();
    void openRepoTerminal({ cwd: repo.path, label: repo.name, repoId: repo.id });
  };
  return createPortal(<div className="modal-backdrop repo-start-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
    <section className="pixel-panel repo-start-palette" role="dialog" aria-modal="true" aria-label={t("repoStart.title")}
      onKeyDown={(e) => {
        // 터미널·전역 단축키로 새지 않게 한다.
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); close(); }
        else if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(c + 1, ranked.length - 1)); }
        else if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
        else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          if (e.shiftKey) openTerm(ranked[cursor]);
          else pick(ranked[cursor]?.id);
        }
      }}>
      <input ref={input} className="repo-start-input" value={query} placeholder={t("repoStart.placeholder")} aria-label={t("repoStart.title")}
        role="combobox" aria-expanded="true" aria-controls="repo-start-list" aria-activedescendant={ranked[cursor] ? `repo-start-${ranked[cursor].id}` : undefined}
        onChange={(e) => setQuery(e.target.value)} />
      {repos.length === 0 ? <div className="repo-start-empty">
        <p className="work-muted">{t("repoStart.empty")}</p>
        <button type="button" className="pixel-btn" onClick={() => { close(); useAppStore.getState().openModal({ kind: "settings", initialTab: "repos" }); }}>{t("repoStart.openSettings")}</button>
      </div> : <>
        <ul id="repo-start-list" className="repo-start-list" role="listbox">
          {ranked.length === 0 && <li className="work-muted">{t("repoStart.noMatch")}</li>}
          {ranked.map((repo, i) => <li key={repo.id} id={`repo-start-${repo.id}`} role="option" aria-selected={i === cursor} className={i === cursor ? "active" : undefined}
            onMouseEnter={() => setCursor(i)} onMouseDown={(e) => { e.preventDefault(); pick(repo.id); }}>
            <span className="repo-start-item-main">
              <strong>{repo.name}</strong>
              <small title={repo.path}>{repo.path}</small>
            </span>
            <button type="button" className="pixel-btn repo-start-term-btn" aria-label={t("group.terminal", { name: repo.name })} title={t("group.terminal", { name: repo.name })}
              onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); openTerm(repo); }}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>›_</button>
          </li>)}
        </ul>
        <p className="work-muted repo-start-hint">{t("repoStart.hint")}</p>
      </>}
    </section>
  </div>, document.body);
}

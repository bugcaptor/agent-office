// src/renderer/repoRegistry/RepoStartPalette.tsx
//
// 앱 상단 ‘저장소로 시작’ 검색: 등록부 저장소를 퍼지로 찾아 고르면 시작 창(저장소로 시작)을 연다. 상단 바 버튼과
// 설정의 단축키(`repoStartShortcut`), 타워 오른쪽 아래 캐릭터 목록의 쉬는 캐릭터(그 캐릭터를 골라 둔 채)로 연다. ↑↓로 고르고
// Enter로 시작, Esc로 닫는다. ‘＋ 저장소 추가’로 폴더를 골라 등록부에 넣고 바로 그 저장소로 시작한다(설정을 몰라도 되게).
// 열 때 등록부를 다시 읽어, 폴더가 이 머신에 없는 저장소는 맨 아래에 흐리게 두고 고르지 못하게 한다.
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { useAppStore } from "../store/appStore";
import { tauriApi } from "../ipc/tauriApi";
import { officeBus } from "../ipc/sessionBridge";
import { openRepoTerminalWithPicker, startRepoWithPicker } from "../workpanels/startActions";
import { useRepoRegistry } from "./repoRegistryStore";
import { rankRepos } from "./repoSearch";
import { RepoFolderMissing, RepoNote } from "./RepoNote";
import type { RepoEntry } from "@shared/types";

/** `agentId`: 이 캐릭터를 골라 둔 채 시작 창을 연다(타워 캐릭터 목록에서 쉬는 캐릭터를 눌렀을 때). */
export const useRepoStartPalette = create<{ open: boolean; agentId?: string }>(() => ({ open: false }));
export function openRepoStartPalette(agentId?: string): void {
  useRepoStartPalette.setState({ open: true, agentId: typeof agentId === "string" ? agentId : undefined });
}
function close(): void { useRepoStartPalette.setState({ open: false, agentId: undefined }); }

export function RepoStartPalette() {
  const open = useRepoStartPalette((s) => s.open);
  return open ? <PaletteBody /> : null;
}

function PaletteBody() {
  const { t } = useTranslation("workpanels");
  const { t: ts } = useTranslation("settings");
  const repos = useRepoRegistry((s) => s.repos);
  const agentId = useRepoStartPalette((s) => s.agentId);
  const agentName = useAppStore((s) => (agentId ? s.agents[agentId]?.name : undefined));
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string>();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const ranked = useMemo(() => rankRepos(repos, query), [repos, query]);
  // 고를 수 있는 것은 앞쪽뿐이다(`rankRepos`가 폴더 없는 저장소를 뒤로 보낸다).
  const usable = ranked.filter((r) => !r.folderMissing).length;
  useEffect(() => { input.current?.focus(); void useRepoRegistry.getState().load(); }, []);
  useEffect(() => { setCursor(0); }, [query]);
  useEffect(() => { setCursor((c) => Math.max(0, Math.min(c, usable - 1))); }, [usable]);
  const pick = (repo: RepoEntry | undefined) => {
    if (!repo || repo.folderMissing) return;
    close();
    void startRepoWithPicker(repo.id, agentId);
  };
  const openTerm = (repo: RepoEntry | undefined) => {
    if (!repo || repo.folderMissing) return;
    close();
    void openRepoTerminalWithPicker(repo.id, agentId ? { agentId } : {});
  };
  // 새 저장소: 폴더를 골라 등록부에 넣고 그 저장소로 시작한다. 폴더 고르기를 취소하면 그대로 둔다.
  const addRepo = async () => {
    if (adding) return;
    setAdding(true);
    setAddError(undefined);
    try {
      const path = await tauriApi.pickDirectory().catch(() => null);
      if (!path) return;
      const entry = await useRepoRegistry.getState().add(path);
      if (entry) pick(entry);
      else setAddError(useRepoRegistry.getState().error ?? "other");
    } finally {
      setAdding(false);
    }
  };
  const addErrorText = addError ? ts(`repos.errors.${addError}`, { defaultValue: ts("repos.errors.other", { error: addError }) }) : undefined;
  const addButton = <button type="button" className="pixel-btn repo-start-add" disabled={adding} onClick={() => void addRepo()}>＋ {t("repoStart.add")}</button>;
  const agentTerminal = () => { if (!agentId) return; close(); officeBus.emitAgentClicked(agentId); };
  return createPortal(<div className="modal-backdrop repo-start-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
    <section className="pixel-panel repo-start-palette" role="dialog" aria-modal="true" aria-label={t("repoStart.title")}
      onKeyDown={(e) => {
        // 터미널·전역 단축키로 새지 않게 한다.
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); close(); }
        else if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.max(0, Math.min(c + 1, usable - 1))); }
        else if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
        else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          if (e.shiftKey) openTerm(ranked[cursor]);
          else pick(ranked[cursor]);
        }
      }}>
      {agentId && <div className="repo-start-agent">
        <span>{t("repoStart.forAgent", { name: agentName ?? agentId })}</span>
        <button type="button" className="pixel-btn repo-start-agent-term" onClick={agentTerminal}>›_ {t("repoStart.agentTerminal")}</button>
      </div>}
      <input ref={input} className="repo-start-input" value={query} placeholder={t("repoStart.placeholder")} aria-label={t("repoStart.title")}
        role="combobox" aria-expanded="true" aria-controls="repo-start-list" aria-activedescendant={cursor < usable ? `repo-start-${ranked[cursor].id}` : undefined}
        onChange={(e) => setQuery(e.target.value)} />
      {repos.length === 0 ? <div className="repo-start-empty">
        <p className="work-muted">{t("repoStart.empty")}</p>
        {addButton}
        <button type="button" className="pixel-btn" onClick={() => { close(); useAppStore.getState().openModal({ kind: "settings", initialTab: "repos" }); }}>{t("repoStart.openSettings")}</button>
      </div> : <>
        <ul id="repo-start-list" className="repo-start-list" role="listbox">
          {ranked.length === 0 && <li className="work-muted">{t("repoStart.noMatch")}</li>}
          {ranked.map((repo, i) => <li key={repo.id} id={`repo-start-${repo.id}`} role="option" aria-selected={i === cursor && !repo.folderMissing} aria-disabled={repo.folderMissing || undefined}
            className={repo.folderMissing ? "missing" : i === cursor ? "active" : undefined}
            onMouseEnter={() => { if (!repo.folderMissing) setCursor(i); }} onMouseDown={(e) => { e.preventDefault(); pick(repo); }}>
            <span className="repo-start-item-main">
              <span className="repo-start-item-name"><strong>{repo.name}</strong><RepoNote note={repo.note} /><RepoFolderMissing repo={repo} /></span>
              <small title={repo.path}>{repo.path}</small>
            </span>
            <button type="button" className="pixel-btn repo-start-term-btn" disabled={repo.folderMissing} aria-label={t("group.terminal", { name: repo.name })} title={t("group.terminal", { name: repo.name })}
              onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); openTerm(repo); }}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>›_</button>
          </li>)}
        </ul>
        <div className="repo-start-foot">
          <p className="work-muted repo-start-hint">{t("repoStart.hint")}</p>
          {addButton}
        </div>
      </>}
      {addErrorText && <p className="work-send-hint" role="alert">{t("repoStart.addFailed", { error: addErrorText })}</p>}
    </section>
  </div>, document.body);
}

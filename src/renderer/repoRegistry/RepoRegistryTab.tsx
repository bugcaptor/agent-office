// src/renderer/repoRegistry/RepoRegistryTab.tsx
//
// 설정 → 저장소 탭: 이 머신 저장소 등록부. 위층부터 보이고(타워 층 순서), 폴더를 골라 맨 위층으로 더하고, 이름을 바꾸고,
// 폴더 메모(이 폴더에만 붙는 한 줄)를 적고, 빼고(업무가 쓰면 경고), 끌거나 ▲▼로 층 순서를 바꾼다. 원격 주소와 경로를 함께 보인다. 등록부에서 빼도 폴더는 지우지 않는다.
// 맨 위에서 업무 시작 방식의 기본값(설정 `workWorktreeDefault`: 업무용 워크트리 / 저장소에서 바로)과 워크트리 주기 정리
// (설정 `worktreeSweepMode`: 확인받고 정리 / 바로 정리 / 끔, `worktreeSweepMinutes`: 검토 주기 분)를 정한다. 줄마다 그 저장소의
// 시작 방식(등록부 `worktree`: 기본값 따름 / 업무용 워크트리 / 저장소에서 바로)을 따로 정할 수 있다.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { RepoEntry } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { useWorkItemStore } from "../workpanels/workItemStore";
import { repoUsage, reorderedIds } from "./repoRegistryTabModel";
import { useRepoRegistry } from "./repoRegistryStore";
import { defaultRepoEntry } from "./workPlace";
import { RepoFolderMissing, RepoNoteInput } from "./RepoNote";
import { SWEEP_MAX_MINUTES, SWEEP_MIN_MINUTES, sweepIntervalMs } from "./worktreeSweep";

const DRAG_TYPE = "application/x-agent-office-repo";

export function RepoRegistryTab() {
  const { t } = useTranslation("settings");
  const repos = useRepoRegistry((s) => s.repos);
  const error = useRepoRegistry((s) => s.error);
  const items = useWorkItemStore((s) => s.items);
  const worktreeDefault = useAppStore((s) => s.appSettings.workWorktreeDefault);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [missingOnly, setMissingOnly] = useState(false);
  // 메모 칸에서 글을 끌어 고르는 동안 줄이 끌리지 않게 한다.
  const [noting, setNoting] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  // 위층(order가 큰 것)부터 보인다. 저장(reorder)은 아래층부터 모든 id다.
  const top = [...repos].sort((a, b) => b.order - a.order);
  const missing = top.filter((repo) => repo.folderMissing);
  const shown = missingOnly ? missing : top;
  const store = useRepoRegistry.getState;

  // 폴더가 사라지거나 돌아와도 등록부 파일은 바뀌지 않는다.
  useEffect(() => { void store().load(); }, [store]);

  const add = async () => {
    const path = await tauriApi.pickDirectory().catch(() => null);
    if (path) await store().add(path);
  };
  const saveName = async () => {
    if (!renaming) return;
    const current = repos.find((r) => r.id === renaming.id);
    if (current && renaming.name.trim() && renaming.name.trim() !== current.name) {
      if (!(await store().rename(renaming.id, renaming.name.trim()))) return;
    }
    setRenaming(null);
  };
  const move = (id: string, target: string, after: boolean) => {
    const ids = reorderedIds(top.map((r) => r.id), id, target, after);
    if (ids) void store().reorder([...ids].reverse());
  };

  return <div className="settings-form repo-registry">
    <p className="settings-note">{t("repos.help")}</p>
    <WorktreeDefaultSetting />
    <WorktreeSweepSetting />
    <div className="repo-registry-actions">
      <button type="button" className="pixel-btn" onClick={() => void add()}>{t("repos.add")}</button>
      <label className="settings-item">
        <input type="checkbox" checked={missingOnly} onChange={(e) => { setMissingOnly(e.target.checked); setRemoving(null); setDragOver(null); }} />
        {t("repos.missingOnly", { total: missing.length })}
      </label>
    </div>
    {error && <p className="settings-error" role="alert">{t(`repos.errors.${error}`, { defaultValue: t("repos.errors.other", { error }) })}</p>}
    {shown.length === 0 && <p className="settings-note">{t(missingOnly ? "repos.missingEmpty" : "repos.empty")}</p>}
    <ol className="repo-registry-list">
      {shown.map((repo, index) => {
        const usage = repoUsage(repo, repos, items);
        const hasAlternates = repos.some((other) => other.id !== repo.id && other.key === repo.key);
        const isDefault = hasAlternates && defaultRepoEntry(repos, repo.key)?.id === repo.id;
        return <li key={repo.id} className={`repo-registry-row${dragOver === repo.id ? " drag-over" : ""}`} draggable={!missingOnly && renaming?.id !== repo.id && noting !== repo.id}
          onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, repo.id); e.dataTransfer.effectAllowed = "move"; }}
          onDragOver={(e) => { if (!missingOnly && e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); setDragOver(repo.id); } }}
          onDragLeave={() => setDragOver((cur) => (cur === repo.id ? null : cur))}
          onDrop={(e) => {
            if (missingOnly) return;
            e.preventDefault(); setDragOver(null);
            const from = e.dataTransfer.getData(DRAG_TYPE);
            const rect = e.currentTarget.getBoundingClientRect();
            // 위층이 위에 보이므로 아래쪽 반에 놓으면 그 층 아래로 간다.
            if (from && from !== repo.id) move(from, repo.id, e.clientY > rect.top + rect.height / 2);
          }}>
          {!missingOnly && <span className="repo-registry-handle" aria-hidden="true">⋮⋮</span>}
          <span className="repo-registry-main">
            {renaming?.id === repo.id
              ? <input className="repo-registry-name-input" value={renaming.name} autoFocus aria-label={t("repos.name")} maxLength={80}
                  onChange={(e) => setRenaming({ id: repo.id, name: e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void saveName(); } if (e.key === "Escape") { e.stopPropagation(); setRenaming(null); } }}
                  onBlur={() => void saveName()} />
              : <strong className="repo-registry-name">{repo.name}</strong>}
            <RepoNoteInput key={repo.id} repo={repo} onFocusChange={(on) => setNoting(on ? repo.id : null)} />
            <small className="repo-registry-meta">{kindText(t, repo)}</small>
            <small className="repo-registry-path" title={repo.path}>{repo.path}</small>
            <RepoFolderMissing repo={repo} />
            {isDefault && <small className="repo-registry-meta">{t("repos.defaultCheckout.current")}</small>}
            {(usage.open > 0 || usage.all > 0) && <small className="repo-registry-usage">{t("repos.usage", { open: usage.open, all: usage.all })}</small>}
            <label className="repo-registry-worktree">
              <small>{t("repos.worktree.label")}</small>
              <select value={repo.worktree === undefined ? "" : repo.worktree ? "worktree" : "direct"} aria-label={t("repos.worktree.aria", { name: repo.name })}
                onChange={(e) => void store().setWorktree(repo.id, e.target.value === "" ? null : e.target.value === "worktree")}>
                <option value="">{t("repos.worktree.follow", { mode: t(worktreeDefault ? "repos.worktreeDefault.worktree" : "repos.worktreeDefault.direct") })}</option>
                <option value="worktree">{t("repos.worktreeDefault.worktree")}</option>
                <option value="direct">{t("repos.worktreeDefault.direct")}</option>
              </select>
            </label>
          </span>
          <span className="repo-registry-buttons">
            {hasAlternates && !isDefault && <button type="button" className="pixel-btn" title={repo.path}
              onClick={() => void store().setDefaultCheckout(repo.id)}>{t("repos.defaultCheckout.set")}</button>}
            {!missingOnly && <>
              <button type="button" className="pixel-btn" disabled={index === 0} aria-label={t("repos.up", { name: repo.name })} title={t("repos.up", { name: repo.name })}
                onClick={() => move(repo.id, top[index - 1].id, false)}>▲</button>
              <button type="button" className="pixel-btn" disabled={index === top.length - 1} aria-label={t("repos.down", { name: repo.name })} title={t("repos.down", { name: repo.name })}
                onClick={() => move(repo.id, top[index + 1].id, true)}>▼</button>
            </>}
            <button type="button" className="pixel-btn" onClick={() => setRenaming({ id: repo.id, name: repo.name })}>{t("repos.rename")}</button>
            <button type="button" className="pixel-btn danger" onClick={() => setRemoving(repo.id)}>{t("repos.remove")}</button>
          </span>
          {removing === repo.id && <div className="repo-registry-confirm" role="alertdialog" aria-label={t("repos.removeTitle", { name: repo.name })}>
            <p>{t("repos.removeBody", { name: repo.name })}</p>
            {usage.open > 0 && <p className="settings-error">{t("repos.removeInUse", { count: usage.open })}</p>}
            <div className="dialog-actions">
              <button type="button" className="pixel-btn" autoFocus onClick={() => setRemoving(null)}>{t("repos.cancel")}</button>
              <button type="button" className="pixel-btn danger" onClick={() => { setRemoving(null); void store().remove(repo.id); }}>{t("repos.removeConfirm")}</button>
            </div>
          </div>}
        </li>;
      })}
    </ol>
  </div>;
}

/** 업무 시작 방식 기본값. 업무의 워크트리 칸이 ‘기본값 따름’이고(옛 업무 포함) 저장소에도 정하지 않았으면 이 값을 쓴다. */
function WorktreeDefaultSetting() {
  const { t } = useTranslation("settings");
  const value = useAppStore((s) => s.appSettings.workWorktreeDefault);
  const updateAppSettings = useAppStore((s) => s.updateAppSettings);
  return <label className="settings-item">
    <span>
      <strong>{t("repos.worktreeDefault.title")}</strong>
      <small>{t("repos.worktreeDefault.help")}</small>
    </span>
    <select value={value ? "worktree" : "direct"} onChange={(e) => updateAppSettings({ workWorktreeDefault: e.target.value === "worktree" })}>
      <option value="worktree">{t("repos.worktreeDefault.worktree")}</option>
      <option value="direct">{t("repos.worktreeDefault.direct")}</option>
    </select>
  </label>;
}

/** 워크트리 주기 정리 방식과 검토 주기(분). 끄면 주기는 고를 수 없다. */
function WorktreeSweepSetting() {
  const { t } = useTranslation("settings");
  const mode = useAppStore((s) => s.appSettings.worktreeSweepMode);
  const minutes = useAppStore((s) => s.appSettings.worktreeSweepMinutes);
  const updateAppSettings = useAppStore((s) => s.updateAppSettings);
  const [draft, setDraft] = useState(String(minutes));
  useEffect(() => setDraft(String(minutes)), [minutes]);
  const commit = () => {
    const next = sweepIntervalMs(Number(draft)) / 60000;
    setDraft(String(next));
    if (next !== minutes) updateAppSettings({ worktreeSweepMinutes: next });
  };
  return <>
    <label className="settings-item">
      <span>
        <strong>{t("repos.worktreeSweep.title")}</strong>
        <small>{t("repos.worktreeSweep.help")}</small>
      </span>
      <select value={mode} onChange={(e) => updateAppSettings({ worktreeSweepMode: e.target.value as typeof mode })}>
        <option value="ask">{t("repos.worktreeSweep.ask")}</option>
        <option value="auto">{t("repos.worktreeSweep.auto")}</option>
        <option value="off">{t("repos.worktreeSweep.off")}</option>
      </select>
    </label>
    <label className="settings-item">
      <span>
        <strong>{t("repos.worktreeSweep.minutes")}</strong>
        <small>{t("repos.worktreeSweep.minutesHelp", { min: SWEEP_MIN_MINUTES, max: SWEEP_MAX_MINUTES })}</small>
      </span>
      <input type="number" min={SWEEP_MIN_MINUTES} max={SWEEP_MAX_MINUTES} step={5} value={draft} disabled={mode === "off"}
        onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
    </label>
  </>;
}

function kindText(t: (key: string, options?: Record<string, unknown>) => string, repo: RepoEntry): string {
  if (repo.kind === "remote") return repo.remoteUrl ?? repo.key;
  return t(`repos.kind.${repo.kind}`);
}

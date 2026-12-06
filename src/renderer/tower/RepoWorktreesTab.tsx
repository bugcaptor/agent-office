// src/renderer/tower/RepoWorktreesTab.tsx
//
// 저장소 상세의 워크트리 탭: 업무 워크트리(`<저장소>/.worktrees/<id>`)마다 브랜치·주인 업무·상태(정리 가능 / 쓰는 중 /
// 변경 있음 / 병합 안 됨 / 업무 진행 중 / 막 만듦 / 폴더 없음)를 보인다. ‘지우기’는 사람 정리(`byHand`)라 업무가 안 끝났거나
// 막 만든 것도 지우고, 위의 ‘정리’는 자동 정리와 같은 규칙으로 지금 한 번 돈다. 쓰는 중·변경 있음·병합 안 됨은 지우지 않는다.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { RepoWorktree } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { cleanRepoWorktrees, isCandidate, useWorktreeCleanup } from "../repoRegistry/worktreeSweep";
import { openRepoTerminal } from "../repoTerminal/repoTerminalStore";

export function RepoWorktreesTab({ repoId, repoName, onReveal }: { repoId: string; repoName: string; onReveal(itemId: string): void }) {
  const { t } = useTranslation("workpanels");
  const cleanup = useWorktreeCleanup((s) => s.byRepo[repoId]);
  const [snapshot, setSnapshot] = useState<{ repoId: string; cleanup: typeof cleanup; list: RepoWorktree[] | null }>();
  const [note, setNote] = useState<string | null>(null);
  const sameRepo = snapshot?.repoId === repoId;
  const fresh = sameRepo && snapshot.cleanup === cleanup && !cleanup?.pending;
  const list = sameRepo ? snapshot.list : null;

  useEffect(() => {
    if (cleanup?.pending) return;
    let cancelled = false;
    tauriApi.repoWorktrees(repoId)
      .then((found) => { if (!cancelled) setSnapshot({ repoId, cleanup, list: found }); })
      .catch((err) => { console.warn("repo-worktrees: load failed", err); if (!cancelled) setSnapshot({ repoId, cleanup, list: null }); });
    return () => { cancelled = true; };
  }, [repoId, cleanup]);

  const canClean = (only?: string) => !!list?.some((w) => (only === undefined ? isCandidate(w) : w.id === only && w.removableByHand));
  const clean = async (only?: string) => {
    if (!fresh || cleanup !== useWorktreeCleanup.getState().byRepo[repoId] || !canClean(only)) return;
    const pending = cleanRepoWorktrees(repoId, only ? { only, byHand: true } : undefined);
    if (!pending) return;
    setNote(null);
    try {
      const result = await pending;
      setNote(result.failed.length ? t("repoDetail.worktrees.failed", { ids: result.failed.map((f) => f.id).join(", ") })
        : t("repoDetail.worktrees.removed", { count: result.removed.length }));
    } catch (err) {
      console.warn("repo-worktrees: clean failed", err);
      setNote(t("repoDetail.worktrees.failed", { ids: only ?? "" }));
    }
  };

  if (fresh && !list) return <p role="alert">{t("repoDetail.loadError")}</p>;
  if (!list) return <p className="work-muted">{t("repoDetail.loading")}</p>;
  return <div className="repo-worktrees">
    <p className="work-muted">{t("repoDetail.worktrees.hint")}</p>
    <div className="repo-detail-actions">
      <button type="button" className="pixel-btn" disabled={!fresh || !canClean()} onClick={() => void clean()}>{t("repoDetail.worktrees.sweep")}</button>
    </div>
    {note && <p className="work-muted" role="status">{note}</p>}
    {!list.length ? <p className="work-muted">{t("repoDetail.worktrees.empty")}</p>
      : <ul className="repo-detail-list repo-worktree-list">{list.map((w) => <li key={w.id} className={`repo-worktree state-${w.state}`}>
        <span className="repo-worktree-head">
          <code title={w.path}>{w.id}</code>
          {w.branch && <small> ⎇ {w.branch}</small>}
        </span>
        {w.task && <button type="button" className="repo-detail-task" onClick={() => onReveal(w.task!.id)}>{w.task.title || w.task.id}</button>}
        <small className="repo-worktree-state">{t(`repoDetail.worktrees.state.${w.state}`, { count: w.ahead })}</small>
        <div className="repo-worktree-actions">
          {w.state !== "missing" && <button type="button" className="pixel-btn repo-worktree-term-btn" title={t("repoDetail.worktrees.openTerminal")}
            onClick={() => void openRepoTerminal({ cwd: w.path, label: repoName, repoId, worktreeLabel: w.branch ?? w.id })}>›_ {t("repoDetail.terminal")}</button>}
          {w.removableByHand && <button type="button" className="pixel-btn" disabled={!fresh} onClick={() => void clean(w.id)}>{t("repoDetail.worktrees.remove")}</button>}
        </div>
      </li>)}</ul>}
  </div>;
}

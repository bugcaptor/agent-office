// src/renderer/repoRegistry/WorktreeReview.tsx
//
// 워크트리 정리 검토(설정 `worktreeSweepMode` = "ask"). 주기 검토가 찾은 지워도 되는 워크트리를
// - 알림 열 카드(`WorktreeReviewTicker`): 넘기지 않은 후보가 있을 때 뜬다. ‘검토’는 확인 창, ‘나중에’는 지금 후보를 넘긴다.
// - 확인 창(`WorktreeReviewDialog`, 모달 `worktree-review`): 저장소별 후보를 체크로 골라 지운다. 지우기 직전 네이티브가
//   다시 판정하므로 그사이 변경·세션·커밋이 생긴 것은 건너뛴다. 결과는 마지막 검토 시각 기준이고 다음 검토가 덮어쓴다.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RepoNote } from "./RepoNote";
import { useAppStore } from "../store/appStore";
import { hasUnseen, reviewKey, useWorktreeReviewStore } from "./worktreeReviewStore";
import { cleanReviewed, sweepAllWorktrees, useWorktreeCleanup } from "./worktreeSweep";
import "./worktreeReview.css";

function timeText(at: number | null): string {
  return at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
}

export function WorktreeReviewTicker() {
  const { t } = useTranslation("workpanels");
  const mode = useAppStore((s) => s.appSettings.worktreeSweepMode);
  const openModal = useAppStore((s) => s.openModal);
  const repos = useWorktreeReviewStore((s) => s.repos);
  const dismissed = useWorktreeReviewStore((s) => s.dismissed);
  const reviewedAt = useWorktreeReviewStore((s) => s.reviewedAt);
  if (mode !== "ask" || !hasUnseen(repos, dismissed)) return null;
  const count = repos.reduce((n, r) => n + r.candidates.length, 0);
  return <div className="wt-review-card pixel-panel" role="status" aria-live="polite">
    <div className="wt-review-card-title">🧹 {t("worktreeReview.cardTitle")}</div>
    <div className="wt-review-card-summary">{t("worktreeReview.cardSummary", { count, repos: repos.length, time: timeText(reviewedAt) })}</div>
    <div className="wt-review-card-actions">
      <button type="button" className="pixel-btn primary wt-review-mini" onClick={() => openModal({ kind: "worktree-review" })}>{t("worktreeReview.review")}</button>
      <button type="button" className="pixel-btn wt-review-mini" onClick={() => useWorktreeReviewStore.getState().dismiss()}>{t("worktreeReview.later")}</button>
    </div>
  </div>;
}

export function WorktreeReviewDialog() {
  const { t } = useTranslation("workpanels");
  const modal = useAppStore((s) => s.modal);
  const closeModal = useAppStore((s) => s.closeModal);
  const repos = useWorktreeReviewStore((s) => s.repos);
  const reviewedAt = useWorktreeReviewStore((s) => s.reviewedAt);
  const open = modal.kind === "worktree-review";
  const byRepo = useWorktreeCleanup((s) => s.byRepo);
  // 꺼 둔 것만 기억한다 — 새로 들어온 후보는 체크된 채로 보인다.
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { if (open) { setUnchecked(new Set()); setNote(null); } }, [open]);
  if (!open) return null;

  const toggle = (key: string) => setUnchecked((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const picked = repos.map((r) => ({ repoId: r.repoId, ids: r.candidates.filter((w) => !unchecked.has(reviewKey(r.repoId, w.id))).map((w) => w.id) }));
  const pickedCount = picked.reduce((n, p) => n + p.ids.length, 0);

  const cannotClean = (state: typeof byRepo) => !pickedCount || picked.some(({ repoId, ids }) => ids.length && state[repoId]?.pending);
  const cannotRecheck = (state: typeof byRepo) => Object.values(state).some((cleanup) => cleanup.pending);
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setNote(null);
    try { await action(); } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const clean = () => {
    if (cannotClean(useWorktreeCleanup.getState().byRepo)) return;
    void run(async () => {
      const result = await cleanReviewed(picked);
      const parts = [t("repoDetail.worktrees.removed", { count: result.removed })];
      if (result.skipped.length) parts.push(t("worktreeReview.skipped", { ids: result.skipped.join(", ") }));
      if (result.failed.length) parts.push(t("repoDetail.worktrees.failed", { ids: result.failed.join(", ") }));
      setNote(parts.join(" "));
    });
  };
  const recheck = () => {
    if (!cannotRecheck(useWorktreeCleanup.getState().byRepo)) void run(sweepAllWorktrees);
  };

  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.button === 0 && e.target === e.currentTarget && !busy) closeModal(); }}>
    <div className="pixel-panel wt-review-dialog" role="dialog" aria-label={t("worktreeReview.title")}>
      <h2 className="pixel-title">{t("worktreeReview.title")}</h2>
      <p className="work-muted">{t("worktreeReview.help", { time: timeText(reviewedAt) })}</p>
      {!repos.length ? <p className="work-muted">{t("worktreeReview.none")}</p>
        : repos.map((r) => <section key={r.repoId} className="wt-review-repo">
          <h3>{r.name}<RepoNote repoId={r.repoId} /></h3>
          <ul>{r.candidates.map((w) => {
            const key = reviewKey(r.repoId, w.id);
            return <li key={w.id}>
              <label>
                <input type="checkbox" checked={!unchecked.has(key)} disabled={busy} onChange={() => toggle(key)} />
                <code title={w.path}>{w.id}</code>
                {w.branch && <small> ⎇ {w.branch}</small>}
                {w.task && <span className="wt-review-task"> · {w.task.title || w.task.id}</span>}
                <small className="wt-review-state"> — {t(`repoDetail.worktrees.state.${w.state}`, { count: w.ahead })}</small>
              </label>
            </li>;
          })}</ul>
        </section>)}
      {note && <p className="work-muted" role="status">{note}</p>}
      <div className="dialog-actions">
        <button type="button" className="pixel-btn primary" disabled={busy || cannotClean(byRepo)} onClick={clean}>{t("worktreeReview.clean", { count: pickedCount })}</button>
        <button type="button" className="pixel-btn" disabled={busy || cannotRecheck(byRepo)} onClick={recheck}>{t("worktreeReview.recheck")}</button>
        <button type="button" className="pixel-btn" disabled={busy} onClick={closeModal}>{t("worktreeReview.close")}</button>
      </div>
    </div>
  </div>;
}

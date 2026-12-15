// src/renderer/repoRegistry/WorktreeLeftover.tsx
//
// 워크트리에 남은 작업(기본 브랜치에 병합 안 된 커밋·커밋 안 한 변경) 화면. 규칙은 `worktreeLeftoverStore.ts`.
// - 떠나기 확인 창(`WorktreeLeaveDialog`): 재시작·이어하기·다른 폴더로 보내기 직전. 취소 / 그래도 진행.
// - 알림 열 카드(`WorktreeLeftoverTicker`): 쓰는 세션이 없는데 남은 작업이 있는 워크트리. 보기 / 나중에.
// - 목록 창(`WorktreeLeftoverDialog`, 모달 `worktree-leftover`): 저장소별 워크트리와 남은 작업, 폴더 열기, 캐릭터를 골라
//   그 워크트리에서 터미널 열기.
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { RepoNote } from "./RepoNote";
import type { RepoWorktree, WorktreeWork } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { tauriApi } from "../ipc/tauriApi";
import { useWorkItemStore } from "../workpanels/workItemStore";
import { projectLabel } from "../labels/labelText";
import { worktreeTitleResolver } from "../labels/worktreeTitle";
import { restartAgentSession } from "../agent/restartAgentSession";
import { TerminalScreenPreview } from "../terminal/TerminalScreenPreview";
import {
  confirmLeavingWorktree,
  decideLeave,
  hasUnseenLeftover,
  scanLeftoverWorktrees,
  useWorktreeLeaveStore,
  useWorktreeLeftoverStore,
} from "./worktreeLeftoverStore";
import "./worktreeReview.css";

type Translate = ReturnType<typeof useTranslation>["t"];

function timeText(at: number | null): string {
  return at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
}

/** 남은 작업 설명: `병합 안 된 커밋 N개 · 커밋 안 한 변경 있음`. */
function workText(w: Pick<WorktreeWork, "ahead" | "dirty">, t: Translate): string {
  return [w.ahead > 0 ? t("worktreeLeftover.unmerged", { count: w.ahead }) : "", w.dirty ? t("worktreeLeftover.dirty") : ""]
    .filter(Boolean)
    .join(" · ");
}

/** 앱이 만든 기본 브랜치(`office/<워크트리 이름>`)가 아니면 그 브랜치 — 기본 브랜치는 이름과 겹쳐 따로 적지 않는다. */
function shownBranch(w: { id: string; branch?: string | null }): string | undefined {
  return w.branch && w.branch !== `office/${w.id}` ? w.branch : undefined;
}

/** `저장소 ⎇ 업무 제목` 꼴 이름(워크트리를 알아볼 수 있게). */
function useWorktreeName(): (path: string, branch?: string | null) => string {
  const items = useWorkItemStore((s) => s.items);
  return useMemo(() => {
    const worktreeTitle = worktreeTitleResolver(items);
    return (path, branch) => projectLabel(path, { branch: branch ?? undefined, worktreeTitle }) ?? path;
  }, [items]);
}

export function WorktreeLeaveDialog() {
  const { t } = useTranslation("workpanels");
  const pending = useWorktreeLeaveStore((s) => s.pending);
  const agents = useAppStore((s) => s.agents);
  const nameOf = useWorktreeName();
  if (!pending) return null;
  const name = agents[pending.agentId]?.name ?? pending.agentId;
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.button === 0 && e.target === e.currentTarget) decideLeave(false); }}
    onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); decideLeave(false); } }}>
    <div className="pixel-panel wt-review-dialog wt-leave-dialog" role="alertdialog" aria-label={t("worktreeLeftover.leaveTitle")}>
      <h2 className="pixel-title">⚠ {t("worktreeLeftover.leaveTitle")}</h2>
      <p>{t("worktreeLeftover.leaveBody", { name })}</p>
      <ul className="wt-leave-list">{pending.works.map((w) => <li key={w.path}>
        <strong title={w.path}>{nameOf(w.path, w.branch)}</strong>
        {shownBranch(w) && <small> ⎇ {shownBranch(w)}</small>}
        <div className="wt-leave-state">{workText(w, t)}</div>
      </li>)}</ul>
      <TerminalScreenPreview agentId={pending.agentId} />
      <div className="dialog-actions">
        <button type="button" className="pixel-btn primary" autoFocus onClick={() => decideLeave(false)}>{t("worktreeLeftover.cancel")}</button>
        <button type="button" className="pixel-btn" onClick={() => decideLeave(true)}>{t("worktreeLeftover.proceed")}</button>
      </div>
    </div>
  </div>;
}

export function WorktreeLeftoverTicker() {
  const { t } = useTranslation("workpanels");
  const openModal = useAppStore((s) => s.openModal);
  const repos = useWorktreeLeftoverStore((s) => s.repos);
  const dismissed = useWorktreeLeftoverStore((s) => s.dismissed);
  if (!hasUnseenLeftover(repos, dismissed)) return null;
  const count = repos.reduce((n, r) => n + r.worktrees.length, 0);
  return <div className="wt-review-card pixel-panel" role="status" aria-live="polite">
    <div className="wt-review-card-title">📦 {t("worktreeLeftover.cardTitle")}</div>
    <div className="wt-review-card-summary">{t("worktreeLeftover.cardSummary", { count, repos: repos.length })}</div>
    <div className="wt-review-card-actions">
      <button type="button" className="pixel-btn primary wt-review-mini" onClick={() => openModal({ kind: "worktree-leftover" })}>{t("worktreeLeftover.view")}</button>
      <button type="button" className="pixel-btn wt-review-mini" onClick={() => useWorktreeLeftoverStore.getState().dismiss()}>{t("worktreeLeftover.later")}</button>
    </div>
  </div>;
}

/** 한 줄: 이름·남은 작업·폴더 열기·캐릭터 골라 여기서 열기. */
function LeftoverRow({ w, nameOf, onOpened }: { w: RepoWorktree; nameOf: (path: string, branch?: string | null) => string; onOpened(): void }) {
  const { t } = useTranslation("workpanels");
  const agents = useAppStore((s) => s.agents);
  const agentClis = useAppStore((s) => s.agentClis);
  const openTerminal = useAppStore((s) => s.openTerminal);
  const ids = Object.keys(agents);
  // CLI가 떠 있는 캐릭터는 고를 수 없다(재시작하면 하던 일이 끊긴다).
  const firstIdle = ids.find((id) => !agentClis[id]) ?? "";
  const [agentId, setAgentId] = useState(firstIdle);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!agentId || agentClis[agentId]) setAgentId(firstIdle); }, [agentId, agentClis, firstIdle]);
  const open = async () => {
    if (!agentId) return;
    setBusy(true);
    try {
      if (!(await confirmLeavingWorktree(agentId, w.path))) return;
      await restartAgentSession(agentId, { cwd: w.path });
      openTerminal(agentId);
      onOpened();
    } finally {
      setBusy(false);
    }
  };
  return <li className="wt-leftover-row">
    <div>
      <strong title={w.path}>{nameOf(w.path, w.branch)}</strong>
      {shownBranch(w) && <small> ⎇ {shownBranch(w)}</small>}
      <small className="wt-review-state"> — {workText(w, t)}</small>
    </div>
    <div className="wt-leftover-actions">
      <button type="button" className="pixel-btn wt-review-mini" onClick={() => void tauriApi.openInFileManager(w.path).catch((err) => console.warn("worktree-leftover: open folder failed", err))}>
        {t("worktreeLeftover.openFolder")}
      </button>
      <select aria-label={t("worktreeLeftover.pickAgent")} value={agentId} disabled={busy} onChange={(e) => setAgentId(e.target.value)}>
        {ids.map((id) => <option key={id} value={id} disabled={!!agentClis[id]}>
          {agentClis[id] ? t("worktreeLeftover.busyAgent", { name: agents[id].name }) : agents[id].name}
        </option>)}
      </select>
      <button type="button" className="pixel-btn primary wt-review-mini" disabled={busy || !agentId || !!agentClis[agentId]} onClick={() => void open()}>
        {t("worktreeLeftover.openHere")}
      </button>
    </div>
  </li>;
}

export function WorktreeLeftoverDialog() {
  const { t } = useTranslation("workpanels");
  const modal = useAppStore((s) => s.modal);
  const closeModal = useAppStore((s) => s.closeModal);
  const repos = useWorktreeLeftoverStore((s) => s.repos);
  const checkedAt = useWorktreeLeftoverStore((s) => s.checkedAt);
  const nameOf = useWorktreeName();
  const [busy, setBusy] = useState(false);
  if (modal.kind !== "worktree-leftover") return null;
  const recheck = async () => {
    setBusy(true);
    try { await scanLeftoverWorktrees(); } finally { setBusy(false); }
  };
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.button === 0 && e.target === e.currentTarget && !busy) closeModal(); }}>
    <div className="pixel-panel wt-review-dialog" role="dialog" aria-label={t("worktreeLeftover.title")}>
      <h2 className="pixel-title">{t("worktreeLeftover.title")}</h2>
      <p className="work-muted">{t("worktreeLeftover.help", { time: timeText(checkedAt) })}</p>
      {!repos.length ? <p className="work-muted">{t("worktreeLeftover.none")}</p>
        : repos.map((r) => <section key={r.repoId} className="wt-review-repo">
          <h3>{r.name}<RepoNote repoId={r.repoId} /></h3>
          <ul>{r.worktrees.map((w) => <LeftoverRow key={w.id} w={w} nameOf={nameOf} onOpened={closeModal} />)}</ul>
        </section>)}
      <div className="dialog-actions">
        <button type="button" className="pixel-btn" disabled={busy} onClick={() => void recheck()}>{t("worktreeLeftover.recheck")}</button>
        <button type="button" className="pixel-btn" disabled={busy} onClick={closeModal}>{t("worktreeLeftover.close")}</button>
      </div>
    </div>
  </div>;
}

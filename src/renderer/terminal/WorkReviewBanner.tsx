// src/renderer/terminal/WorkReviewBanner.tsx
//
// 업무를 끝내고 검토 대기 중인 세션의 터미널 위 배너. ‘완료하고 터미널 재시작’을 누르면 한 번 더 확인을
// 받고, 확인하면 업무를 완료로 표시한 뒤 터미널을 이번 세션의 시작 폴더에서 다시 연다.
//
// 질문 답 대기(주황)와 헷갈리지 않게 초록 체크로 그리고, 캐릭터가 질문에 답을 기다리는 동안은 띄우지 않는다.
// 터미널 보기에서는 xterm 위에 겹쳐(행 수가 바뀌면 pi가 스크롤백을 지운다 — TerminalSummaryBar 주석),
// 대화 보기에서는 상단 바 아래에 끼운다(ChatView `banner`).
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../store/appStore";
import { useWorkItemStore } from "../workpanels/workItemStore";
import { useSessionSummaryStore } from "../workpanels/sessionSummaryStore";
import { useWorkMonitorStore } from "../workpanels/workMonitor";
import { workItemTitle } from "../workpanels/workItemDraft";
import { reviewTaskOf } from "../workpanels/reviewBanner";
import { restartAgentSession, sessionStartCwd } from "../agent/restartAgentSession";
import { outsideWorktree } from "../repoRegistry/workPlace";
import { sweepWorktreeOf } from "../repoRegistry/worktreeSweep";
import { confirmLeavingWorktree } from "../repoRegistry/worktreeLeftoverStore";

/** 사람이 ✕로 숨긴 배너(업무·세션 쌍). 같은 세션이 다시 검토 대기가 돼도 숨긴 채로 둔다. */
const hidden = new Set<string>();

export function WorkReviewBanner({ agentId }: { agentId: string }) {
  const { t } = useTranslation("terminal");
  const items = useWorkItemStore((s) => s.items);
  const liveIds = useSessionSummaryStore((s) => s.liveIds);
  const summaries = useSessionSummaryStore((s) => s.summaries);
  const monitored = useWorkMonitorStore((s) => s.sessions);
  const asking = useAppStore((s) => s.timeTracking[agentId]?.phase === "waiting");
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [, setHiddenTick] = useState(0);

  const found = reviewTaskOf(agentId, items, liveIds, summaries, monitored);
  const key = found ? `${found.item.id}\n${found.sessionId}` : "";
  // 다른 업무·세션으로 바뀌면 확인 단계를 푼다.
  useEffect(() => setArmed(false), [key]);

  if (!found || asking || hidden.has(key)) return null;
  const { item } = found;
  const title = workItemTitle(item);

  const confirm = async () => {
    setBusy(true);
    try {
      // 업무 워크트리에서 일했으면 저장소 폴더(하위 경로 유지)에서 다시 열어 워크트리를 비우고 정리 방식대로 그 저장소를 본다.
      const cwd = sessionStartCwd(agentId);
      const outside = cwd ? outsideWorktree(cwd) : undefined;
      const at = outside ?? cwd;
      // 워크트리에 병합 안 된 작업을 두고 떠나면 먼저 묻는다(취소하면 업무도 그대로 둔다).
      if (!(await confirmLeavingWorktree(agentId, at))) return;
      const store = useWorkItemStore.getState();
      // 그 사이 사람이 다른 상태로 옮겼으면 덮지 않는다.
      if (store.items.find((i) => i.id === item.id)?.status !== "review") return;
      store.edit(item.id, { status: "done" });
      await store.flush();
      await restartAgentSession(agentId, at ? { cwd: at } : undefined);
      if (outside) void sweepWorktreeOf(item.id);
    } catch (err) {
      console.warn("WorkReviewBanner: done+restart failed", err);
    } finally {
      setBusy(false);
      setArmed(false);
    }
  };

  return (
    <div className={`work-review-banner${armed ? " armed" : ""}`} role="status" data-work-id={item.id}>
      <span className="work-review-icon" aria-hidden="true">{armed ? "⚠" : "✔"}</span>
      <span className="work-review-text">
        {armed ? (
          <strong>{t("review.confirmBody")}</strong>
        ) : (
          <>
            <strong>{t("review.title")}</strong>
            <span className="work-review-task" title={title}>{title}</span>
          </>
        )}
      </span>
      <span className="work-review-actions">
        {armed ? (
          <>
            <button type="button" className="pixel-btn primary work-review-btn" disabled={busy} onClick={() => void confirm()}>
              {t("review.confirm")}
            </button>
            <button type="button" className="pixel-btn work-review-btn" disabled={busy} onClick={() => setArmed(false)}>
              {t("review.cancel")}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="pixel-btn work-review-btn" onClick={() => setArmed(true)}>
              {t("review.doneRestart")}
            </button>
            <button
              type="button"
              className="pixel-btn work-review-btn work-review-hide"
              title={t("review.hide")}
              aria-label={t("review.hide")}
              onClick={() => { hidden.add(key); setHiddenTick((n) => n + 1); }}
            >
              ✕
            </button>
          </>
        )}
      </span>
    </div>
  );
}

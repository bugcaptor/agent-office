// src/renderer/layout/TopBar.tsx
//
// Top bar: app title on the left, agent-count badge +
// running/pending counts on the right. The whole bar doubles as a "reopen
// terminal" button — a large, stationary click target, because clicking a
// wandering character sprite on the canvas is fiddly. A click routes through
// `officeBus.emitAgentClicked` (the same path as ticker cards and canvas
// sprites: session 재생성 + openTerminal + 백엔드 알림 클리어), targeting the
// most recently used terminal tab, falling back to the first created agent
// when nothing was ever opened.
import { useTranslation } from "react-i18next";
import { isSideSessionId } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { useAgentCount, usePendingCount, useRunningCount } from "../store/selectors";
import { officeBus } from "../ipc/sessionBridge";
import { showAgentFloor } from "../link/localFloors";
import { openRepoStartPalette } from "../repoRegistry/RepoStartPalette";
import { useRepoTerminalStore } from "../repoTerminal/repoTerminalState";
import { useMachineShellStore } from "../machineShell/machineShellStore";
import { formatAccelerator } from "../shortcuts/accelerator";
import { IS_MAC } from "../shared/platform";

/** 상단 줄: 터미널 다시 열기 바와 그 오른쪽의 ‘저장소로 시작’ 검색 버튼. */
export function TopBar() {
  const { t } = useTranslation("workpanels");
  const shortcut = useAppStore((s) => s.appSettings.repoStartShortcut);
  const title = shortcut ? `${t("repoStart.title")} (${formatAccelerator(shortcut, IS_MAC)})` : t("repoStart.title");
  return (
    <div className="top-bar-row">
      <TerminalBar />
      <button type="button" className="pixel-panel top-repo-start" title={title} aria-label={title} onClick={() => openRepoStartPalette()}>
        <span aria-hidden="true">⌕</span> {t("repoStart.button")}
      </button>
    </div>
  );
}

function TerminalBar() {
  const { t } = useTranslation("common");
  const agentCount = useAgentCount();
  const runningCount = useRunningCount();
  const pendingCount = usePendingCount();
  const repoTermId = useRepoTerminalStore((s) => s.order[0] ?? null);
  const machineShellId = useMachineShellStore((s) => s.order[0] ?? null);
  const targetAgentId = useAppStore((s) => s.recentAgentIds[0] ?? s.agentOrder[0] ?? null) ?? repoTermId ?? machineShellId;

  return (
    <button
      type="button"
      className="top-bar pixel-panel"
      disabled={targetAgentId === null}
      title={t("topBar.openTerminal")}
      onClick={() => {
        if (!targetAgentId) return;
        if (isSideSessionId(targetAgentId)) {
          useAppStore.getState().openTerminal(targetAgentId);
          return;
        }
        showAgentFloor(targetAgentId);
        officeBus.emitAgentClicked(targetAgentId);
      }}
    >
      <span className="top-bar-title">Agent Office</span>
      <span className="top-bar-stats">
        <span className="top-bar-badge">{t("topBar.agents", { count: agentCount })}</span>
        <span className="top-bar-counts">
          {t("topBar.counts", { running: runningCount, pending: pendingCount })}
        </span>
      </span>
    </button>
  );
}

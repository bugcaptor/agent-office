import "./layout/layout.css";

import { useEffect, type CSSProperties } from "react";

import { usePanelLayoutStore, panelExtent } from "./workpanels/panelLayoutStore";
import { officeBus } from "./ipc/sessionBridge";
import { AgentHoverCard } from "./portrait/AgentHoverCard";
import { ProfileDialog } from "./profile/ProfileDialog";
import { CharacterBatchDialog } from "./profile/CharacterBatchDialog";
import {
  ConfirmDeleteDialog,
  ConfirmRestartDialog,
  ConfirmResumeDialog,
} from "./agent/confirmDialogs";
import { ConfirmQuitDialog } from "./agent/ConfirmQuitDialog";
import { ConfirmCloseSideTabDialog } from "./terminal/ConfirmCloseSideTabDialog";
import { SettingsDialog } from "./settings/SettingsDialog";
import { FirstRunDialog } from "./settings/FirstRunDialog";
import { AnalyticsDialog } from "./analytics/AnalyticsDialog";
import { UsageDialog } from "./usage/UsageDialog";
import { AboutDialog } from "./about/AboutDialog";
import { UpdateDialog } from "./update/UpdateDialog";
import { AwardsDialog } from "./awards/AwardsDialog";
import { FileArrivals, FilesDialog } from "./files/FilesDialog";
import { RepoMemoDialog } from "./repoMemo/RepoMemoDialog";
import { RepoScriptsDialog } from "./repoScripts/RepoScriptsDialog";
import { CharacterProposalCard } from "./characterProposal/CharacterProposalCard";
import { WorktreeReviewDialog } from "./repoRegistry/WorktreeReview";
import { WorktreeLeaveDialog, WorktreeLeftoverDialog } from "./repoRegistry/WorktreeLeftover";
import { RolesDialog } from "./discussion/RolesDialog";
import { useAppStore } from "./store/appStore";
import { THEMES } from "./theme/themes";
import { applyTerminalBg } from "./theme/applyTheme";
import { resolveXtermTheme } from "./terminal/theme";
import { terminalRegistry } from "./terminal/TerminalRegistry";
import { TaskLabelLayer } from "./labels/TaskLabelLayer";
import { MeetingBoard } from "./discussion/MeetingBoard";
import { RemoteFloorBar, RemoteHoverCard } from "./link/RemoteFloorBar";
import { RemoteChatDialog } from "./link/RemoteChatDialog";
import { TowerCanvas } from "./tower/TowerCanvas";
import { DiscussionDialogs } from "./discussion/DiscussionSection";
import { TerminalOverlay } from "./terminal/TerminalOverlay";
import { MarkdownPalette } from "./markdown/MarkdownPalette";
import { MarkdownEditorOverlay } from "./markdown/MarkdownEditorOverlay";
import { WorkdirPalette } from "./workdir/WorkdirPalette";
import { RunPalette } from "./run/RunPalette";
import { DiaryDialog } from "./diary/DiaryDialog";
import { SessionLogDialog } from "./sessionlog/SessionLogDialog";
import { MemoArchiveDialog } from "./memo/MemoArchiveDialog";
import { UIChrome } from "./layout/UIChrome";
import { RepositoryAuditOverlay } from "./repository-audit/RepositoryAuditOverlay";

// Root component: the 4-layer z-stack.
//
//   Layer 0 (z:0)  TowerCanvas     -- 저장소 타워(subsystem B, `office/tower`), 앱 어댑터
//                                     `tower/appTowerHost`가 스토어·`officeBus`로 잇는다.
//   Layer 0.5 (z:5) TaskLabelLayer   -- 머리 위 작업 라벨(DOM, pointer-events:none)
//   Layer 0.6 (z:6) MeetingBoard     -- 토의 중 회의실 옆 회의록 보드(DOM, 보드만 클릭 받음)
//   Layer 1 (z:10) UIChrome        -- TopBar/SessionTimePanel/NotificationTicker/
//                                     BottomBar, pointer-events:none container.
//                                     SessionTimePanel is mounted inside
//                                     UIChrome's `.ticker-column`, above the
//                                     ticker (final-review fix; see
//                                     UIChrome.tsx).
//   Layer 2 (z:20) TerminalOverlay -- always mounted (keep-alive); closed =
//                                     display:none, never unmounted.
//   Layer 3 (z:30) ModalRoot       -- ProfileDialog/ConfirmDeleteDialog/
//                                     ConfirmRestartDialog/
//                                     ConfirmQuitDialog/SettingsDialog/
//                                     FirstRunDialog/AnalyticsDialog/
//                                     UsageDialog/AboutDialog/AwardsDialog,
//                                     all always mounted, each self-gated
//                                     (`null` render) on `modal.kind` except
//                                     FirstRunDialog which gates on
//                                     `settingsFirstRun`.
function App() {
  const panelLayout = usePanelLayoutStore((s) => s.panels);
  // 테마 -> Pixi 씬. `THEMES[..]`는 모듈 상수라 참조가 안정적 — 테마가 실제로
  // 바뀔 때만 B의 setTheme 효과가 발화한다. DOM 쪽 토큰은
  // `applyTheme`(store.setTheme / main.tsx 부트)이 이미 처리한다.
  const themeId = useAppStore((s) => s.theme);
  const theme = THEMES[themeId];
  const scene = useAppStore((s) => s.scene);
  // 테마 -> 터미널(xterm) 팔레트. Pixi 배선과 같은 모양이되, 소비처가 React
  // 트리 밖(keep-alive 레지스트리)이라 효과로 밀어 넣는다. `xtermTheme`이
  // "auto"가 아니면 앱 테마와 무관하게 그 테마로 고정된다.
  const xtermOverride = useAppStore((s) => s.xtermTheme);
  useEffect(() => {
    terminalRegistry.setTheme(resolveXtermTheme(themeId, xtermOverride));
    applyTerminalBg(themeId, xtermOverride);
  }, [themeId, xtermOverride]);
  return (
    <div className="app-root work-panels-enabled" style={{ "--work-left": `${panelExtent(panelLayout.left)}px`, "--work-right": `${panelExtent(panelLayout.right)}px` } as CSSProperties}>
      <div className="office-viewport">
        {/* 저장소 타워. 머신 연동 호스트면 연동 머신이 옆 건물로 서고, 건물 고르기(RemoteFloorBar)로 크게 볼 건물을 바꾼다. */}
        <TowerCanvas theme={theme} scene={scene} />
        <TaskLabelLayer bus={officeBus} />
        <MeetingBoard bus={officeBus} />
      </div>
      <UIChrome />
      {/* 머신 연동 호스트의 층 단추. 상단 바 아래에 뜨므로 UIChrome 뒤에 둔다. */}
      <RemoteFloorBar />
      {/* 토의 열기·보기 대화상자(포털). 업무 패널을 접거나 꺼도 회의록 보드에서 열 수 있게 여기에 둔다. */}
      <DiscussionDialogs />
      <AgentHoverCard />
      <RemoteHoverCard />
      <RemoteChatDialog />
      {/* 방금 받은 파일 알림(화면 아래 왼쪽). */}
      <FileArrivals />
      <TerminalOverlay />
      {/* 마크다운 문서 탐색·편집(이슈 #10). 항상 마운트, 각자 store 상태로
          self-gate(null 렌더). z-index로 터미널 오버레이 위에 뜬다(markdown.css).
          터미널 keep-alive와 무관 — 터미널 DOM은 건드리지 않는다. */}
      <MarkdownPalette />
      <MarkdownEditorOverlay />
      {/* 작업 폴더 보기(이슈 #11). markdown 오버레이와 같은 층위·관례로 상시 마운트. */}
      <WorkdirPalette />
      <RunPalette />
      <RepositoryAuditOverlay />
      {/* 캐릭터 일기(이슈 #56). 같은 층위·관례로 상시 마운트, store로 self-gate. */}
      <DiaryDialog />
      {/* 세션 로그 보기. 같은 층위·관례로 상시 마운트. */}
      <SessionLogDialog />
      {/* 포스트잇 메모 아카이브(이슈 #79). 위젯 자체는 터미널 오버레이 패널 안에
          있고, 아카이브 열람만 이 층에 뜬다(터미널을 덮어야 하므로). */}
      <MemoArchiveDialog />
      {/* pipboy 전용 CRT 연출(스캔라인 + 옅은 비네트). 순수 CSS 1장, 클릭
          통과, 최상단. 다른 테마에서는 아예 마운트되지 않는다. */}
      {themeId === "pipboy" && <div className="crt-overlay" aria-hidden="true" />}
      <div className="modal-root">
        <ProfileDialog />
        <ConfirmDeleteDialog />
        <ConfirmRestartDialog />
        <ConfirmResumeDialog />
        <ConfirmCloseSideTabDialog />
        <ConfirmQuitDialog />
        <SettingsDialog />
        <FirstRunDialog />
        <AnalyticsDialog />
        <UsageDialog />
        <AboutDialog />
        <UpdateDialog />
        {/* 이 달의 우수사원. 하단바
            트로피 버튼에서 열리고, modal.kind로 self-gate한다. */}
        <AwardsDialog />
        <RolesDialog />
        {/* 머신 간 파일 보내기(하단 바 📁·탭 메뉴·원격 대화 창). */}
        <FilesDialog />
        <RepoMemoDialog />
        <RepoScriptsDialog />
        <CharacterProposalCard />
        <WorktreeReviewDialog />
        <WorktreeLeftoverDialog />
        <WorktreeLeaveDialog />
        <CharacterBatchDialog />
      </div>
    </div>
  );
}

export default App;

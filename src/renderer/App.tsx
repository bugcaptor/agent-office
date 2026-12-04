import "./layout/layout.css";

import { useEffect, useMemo, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import { usePanelLayoutStore, panelExtent } from "./workpanels/panelLayoutStore";
import { officeBus } from "./ipc/sessionBridge";
import { OfficeCanvas } from "./office/OfficeCanvas";
import type { AgentProfile as OfficeAgentProfile } from "./office/types";
import { AgentHoverCard } from "./portrait/AgentHoverCard";
import { DeskAssignMenu } from "./desk/DeskAssignMenu";
import { ProfileDialog } from "./profile/ProfileDialog";
import {
  ConfirmDeleteDialog,
  ConfirmRestartDialog,
  ConfirmResumeDialog,
  ConfirmTerminateDialog,
  ConfirmClockOutDialog,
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
import { RolesDialog } from "./discussion/RolesDialog";
import { useAppStore } from "./store/appStore";
import { useAgentList, useLightsOff } from "./store/selectors";
import { THEMES } from "./theme/themes";
import { SCENES } from "./office/scenes/scenes";
import { applyTerminalBg } from "./theme/applyTheme";
import { resolveXtermTheme } from "./terminal/theme";
import { terminalRegistry } from "./terminal/TerminalRegistry";
import { TaskLabelLayer } from "./labels/TaskLabelLayer";
import { MeetingBoard } from "./discussion/MeetingBoard";
import { RemoteFloorBar, RemoteHoverCard } from "./link/RemoteFloorBar";
import { RemoteChatDialog } from "./link/RemoteChatDialog";
import { openRemoteChat, remoteFloorView, setRemoteHover, useRemoteFloors } from "./link/remoteFloors";
import { useLocalFloors } from "./link/localFloors";
import { parseLocalFloor, parseRemoteFloor } from "./office/map/floorAssignment";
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
//   Layer 0 (z:0)  OfficeCanvas    -- subsystem B, wired to the store-backed
//                                     `officeBus` and the agent list
//                                     (`useAgentList`, a `useShallow`
//                                     selector -- a stable reference across
//                                     renders so B's `syncAgents` effect
//                                     doesn't loop).
//   Layer 0.4 (z:3) .office-lights-off -- 전원 퇴근 시(에이전트가 하나 이상
//                                     있고 전부 clockedOut) 켜지는 소등
//                                     오버레이(`useLightsOff`). 캔버스 위,
//                                     라벨/UI 아래이며 클릭은 통과시킨다.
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
//                                     ConfirmRestartDialog/ConfirmClockOutDialog/
//                                     ConfirmQuitDialog/SettingsDialog/
//                                     FirstRunDialog/AnalyticsDialog/
//                                     UsageDialog/AboutDialog/AwardsDialog,
//                                     all always mounted, each self-gated
//                                     (`null` render) on `modal.kind` except
//                                     FirstRunDialog which gates on
//                                     `settingsFirstRun`.
function App() {
  const { t } = useTranslation("app");
  const agents = useAgentList();
  const workPanelsEnabled = useAppStore((s) => s.appSettings.workPanelsEnabled);
  const panelLayout = usePanelLayoutStore((s) => s.panels);
  // The store's `AgentProfile` (src/shared/types.ts) is structurally
  // richer than office/types.ts's `AgentProfile` (id/name/role/seed + an
  // index signature -- a deliberately-decoupled contract) but lacks
  // that index signature itself, so TS's index-signature check needs an
  // explicit assertion at this boundary -- every field the office contract
  // reads is present.
  const officeProfiles = agents as unknown as readonly OfficeAgentProfile[];
  // Custom-sprite decode completion doesn't change any `AgentProfile` field,
  // so `syncAgents`'s profile-identity diff alone would miss it -- this
  // selector re-triggers B's resync effect whenever a sprite preview is
  // added/updated/removed (see `useOfficeScene`'s `resyncSignal` param).
  const spritePreviews = useAppStore((s) => s.spritePreviews);
  // 미니미 커스텀 픽셀아트도 같은 이유로 재동기화 신호에 포함한다. 두 맵을
  // useMemo로 한 객체에 묶어, 둘 중 하나가 실제로 바뀔 때만 새 참조가 되게 한다
  // (매 렌더 새 객체 리터럴을 넘기면 매번 diff-sync가 돈다).
  const minimiPreviews = useAppStore((s) => s.minimiPreviews);
  const appearanceSignal = useMemo(
    () => ({ spritePreviews, minimiPreviews }),
    [spritePreviews, minimiPreviews],
  );
  // 테마 -> Pixi 씬. `THEMES[..]`는 모듈 상수라 참조가 안정적 — 테마가 실제로
  // 바뀔 때만 B의 setTheme 효과가 발화한다. DOM 쪽 토큰은
  // `applyTheme`(store.setTheme / main.tsx 부트)이 이미 처리한다.
  const themeId = useAppStore((s) => s.theme);
  const theme = THEMES[themeId];
  // 풍경(scene)은 테마와 직교한 축이다 — 같은 이유로 레지스트리 상수를 그대로
  // 넘겨 참조 동일성이 바뀔 때만 B의 setScene 효과가 발화하게 한다.
  const sceneId = useAppStore((s) => s.scene);
  const scene = SCENES[sceneId];
  // 테마 -> 터미널(xterm) 팔레트. Pixi 배선과 같은 모양이되, 소비처가 React
  // 트리 밖(keep-alive 레지스트리)이라 효과로 밀어 넣는다. `xtermTheme`이
  // "auto"가 아니면 앱 테마와 무관하게 그 테마로 고정된다.
  const xtermOverride = useAppStore((s) => s.xtermTheme);
  useEffect(() => {
    terminalRegistry.setTheme(resolveXtermTheme(themeId, xtermOverride));
    applyTerminalBg(themeId, xtermOverride);
  }, [themeId, xtermOverride]);
  // 에이전트가 하나 이상 있으나 전원 퇴근했을 때만 true(빈 새 사무실은 제외).
  const lightsOff = useLightsOff();
  // 머신 연동 호스트: 지금 보는 다른 머신 층(없으면 이 머신). 스냅숏이 바뀔 때만 새 참조가 된다.
  const remoteOffice = useRemoteFloors((s) => s.office);
  const floor = useRemoteFloors((s) => s.floor);
  // 원격 커스텀 시트·미니미가 도착하면 같은 스냅숏이라도 층을 다시 맞춰 외형을 바꾼다.
  const remoteImagesRev = useRemoteFloors((s) => s.imagesRev);
  // 그 머신도 층을 나눈다(`localFloors.ts`의 remote) — 보는 층의 캐릭터만 세운다.
  const remoteDevice = parseRemoteFloor(floor)?.deviceId;
  const remoteFloorOf = useLocalFloors((s) => (remoteDevice ? s.remote[remoteDevice]?.floorOf : undefined));
  const remoteFloor = useMemo(
    () => ({ view: remoteFloorView(remoteOffice, floor, remoteFloorOf), onClick: openRemoteChat, onHover: setRemoteHover }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- imagesRev는 새 view 참조를 만들기 위한 신호다.
    [remoteOffice, floor, remoteFloorOf, remoteImagesRev],
  );
  // 이 머신 층 나누기: 캐릭터별 층과 보고 있는 이 머신 층(`local:N`, 아니면 1층).
  const floorOf = useLocalFloors((s) => s.floorOf);
  const localView = parseLocalFloor(floor) ?? 1;
  const localFloor = useMemo(() => ({ floorOf, view: localView }), [floorOf, localView]);

  return (
    <div className={`app-root${workPanelsEnabled ? " work-panels-enabled" : ""}`} style={{ "--work-left": `${panelExtent(panelLayout.left)}px`, "--work-right": `${panelExtent(panelLayout.right)}px` } as CSSProperties}>
      <div className="office-viewport">
        <OfficeCanvas
          bus={officeBus}
          profiles={officeProfiles}
          resyncSignal={appearanceSignal}
          theme={theme}
          scene={scene}
          remoteFloor={remoteFloor}
          localFloor={localFloor}
        />
        {lightsOff && !remoteFloor.view && (
          <div className="office-lights-off" aria-hidden="true">
            <span className="office-lights-off-label">{t("shell.lightsOff")}</span>
          </div>
        )}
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
      <DeskAssignMenu />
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
        <ConfirmTerminateDialog />
        <ConfirmCloseSideTabDialog />
        <ConfirmClockOutDialog />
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
      </div>
    </div>
  );
}

export default App;

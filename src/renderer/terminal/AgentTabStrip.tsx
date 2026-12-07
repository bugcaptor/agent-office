// src/renderer/terminal/AgentTabStrip.tsx
//
// Terminal overlay header: tab strip over `recentAgentIds` — the store's own
// tab-strip-order field (LRU, most-recent-first).
// Clicking a tab keeps the overlay mounted and only switches
// `activeTerminalAgentId` (no remount, handled by TerminalHost).
//
// 태스크 대화 탭은 캐릭터 탭 뒤에 따로 묶는다(taskChatStore.order).
// 말풍선 아이콘·태스크 표시 제목·닫기(×)가 있고, 캐릭터 전용 메뉴는 없다.
//
// Keyboard routing, active only while a terminal is open:
// - Cmd/Ctrl+1..9      -> jump to that tab index.
// - Cmd/Ctrl+W         -> close the overlay (`closeTerminal`).
// - Cmd/Ctrl+Shift+E   -> 셸 출력을 에디터로 내보내기(이슈 #42, activeId 대상).
// - Escape         -> deliberately NOT handled here. Claiming Escape would
//   break TUI apps (vim etc.) that need a real Escape keystroke delivered to
//   the shell; overlay close is header-X-button/Cmd+W only.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../store/appStore";
import { agentNotice } from "../store/selectors";
import { agentThumb } from "../portrait/agentThumb";
import { ContextMenu } from "../ui/ContextMenu";
import { deriveTaskLabelLines, effectiveCwd } from "../labels/labelText";
import { worktreeTitleResolver } from "../labels/worktreeTitle";
import { baseTooltip } from "./TerminalSummaryBar";
import { tauriApi } from "../ipc/tauriApi";
import { useMarkdownStore } from "../markdown/markdownStore";
import { useWorkdirStore } from "../workdir/workdirStore";
import { useDiaryStore } from "../diary/diaryStore";
import { useSessionLogStore } from "../sessionlog/sessionLogStore";
import { useChatViewStore } from "../chatView/chatViewStore";
import { useMemoStore } from "../memo/memoStore";
import { useRunStore } from "../run/runStore";
import { IS_MAC } from "../shared/platform";
import { terminalRegistry } from "./TerminalRegistry";
import { requestCloseTaskChat, taskChatTitle, useTaskChatStore } from "../workpanels/taskChatStore";
import {
  discussionSessionTitle,
  discussionSessionTooltip,
  requestCloseDiscussionSession,
  useDiscussionSessionStore,
} from "../discussion/discussionSessionStore";
import { useDiscussionStore } from "../discussion/discussionStore";
import { officeAgentTitle, requestCloseOfficeAgent, useOfficeAgentStore } from "../officeAgent/officeAgentStore";
import { closeMachineShell, machineShellTitle, useMachineShellStore } from "../machineShell/machineShellStore";
import {
  closeRepoTerminal,
  openRepoTerminal,
  relaunchRepoTerminal,
  repoTerminalTitle,
  useRepoTerminalStore,
} from "../repoTerminal/repoTerminalStore";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { useRoleStore } from "../discussion/roleStore";
import { useWorkItemStore } from "../workpanels/workItemStore";
import { showAgentFloor } from "../link/localFloors";
import {
  canStartConfigureChat,
  startConfigureWithCharacter,
} from "../characterProposal/startConfigureChat";
import type { TerminalViewMode } from "./terminalViewMode";
import type { ClaudeResumeEntry } from "@shared/types";

// 뷰 모드 토글 버튼(이슈 #69)의 아이콘/툴팁. title은 "누르면 가는 다음 모드"를
// 안내한다(windowed↔filled). aria-label도 동일.
// 모듈 최상위라 `t()`를 부를 수 없어 라벨이 아니라 **키**를 담는다 —
// 언어를 바꾸면 렌더 시점에 다시 번역된다.
const VIEW_MODE_BUTTON: Record<
  TerminalViewMode,
  { icon: string; labelKey: string }
> = {
  windowed: { icon: "⤢", labelKey: "tab.viewModeFill" },
  filled: { icon: "❐", labelKey: "tab.viewModeWindowed" },
};

/** 곁 탭 종류별 닫기 문구 키. */
const SIDE_TAB_CLOSE = {
  chat: "tab.chatClose",
  discussion: "tab.discussionClose",
  office: "tab.officeAgentClose",
  shell: "tab.machineShellClose",
  repoTerminal: "tab.repoTerminalClose",
} as const;

export function AgentTabStrip() {
  const { t } = useTranslation("terminal");
  const isOpen = useAppStore((s) => s.activeTerminalAgentId !== null);
  const activeId = useAppStore((s) => s.activeTerminalAgentId);
  // `recentAgentIds` (string[]) is used directly rather than mapped to
  // `{id, name}` objects here: mapping to fresh object literals inside the
  // selector would make every snapshot referentially new even when nothing
  // changed, defeating useShallow's equality check and causing an infinite
  // render loop. `agents` is looked up separately — its reference is stable
  // across renders unless a profile actually changes.
  const tabIds = useAppStore(useShallow((s) => s.recentAgentIds));
  const agents = useAppStore((s) => s.agents);
  const sessions = useAppStore((s) => s.sessions);
  // 탭 툴팁(이슈 #44 T2)용 라벨 소스. 원본 참조 그대로 구독하고 파생은
  // 렌더(useMemo)에서 — 셀렉터에서 새 객체를 만들면 useShallow가 무력화된다.
  const taskLabels = useAppStore((s) => s.taskLabels);
  // 툴팁 line1의 "프로젝트 (브랜치)"용 cwd→브랜치 맵(gitBranchWatcher가 채운다).
  const gitBranches = useAppStore((s) => s.gitBranches);
  const gitBases = useAppStore((s) => s.gitBases);
  const portraits = useAppStore((s) => s.portraits);
  const spritePreviews = useAppStore((s) => s.spritePreviews);
  // 업무 목록: 워크트리 이름 → 업무 제목(툴팁 line1의 `저장소 ⎇ 업무 제목`), 아래 대화 탭 제목.
  const workItems = useWorkItemStore((s) => s.items);
  const notifications = useAppStore((s) => s.notifications);
  const timeTracking = useAppStore((s) => s.timeTracking);
  const tabs = useMemo(
    () => {
      const worktreeTitle = worktreeTitleResolver(workItems);
      return tabIds.map((id) => {
        const agent = agents[id];
        const thumb = agentThumb(agent, portraits[id], spritePreviews[id]);
        // 탭 툴팁(이슈 #44 T2): 머리 위 라벨과 같은 파생 규칙으로 2줄을 만들어
        // native title로 붙인다(폭 넉넉히). 세션이 starting/running이 아니면
        // 실황(line2)은 stale이므로 line1만. 라벨이 없으면 title 생략.
        // 세션 시작 폴더 기준(캐릭터에는 작업 폴더가 없다).
        const dir = sessions[id];
        const cwd = effectiveCwd(taskLabels[id], dir?.cwd);
        const { line1, line2 } = deriveTaskLabelLines(
          taskLabels[id],
          dir,
          {
            goalMax: 80,
            currentMax: 120,
            branch: cwd && !dir?.home ? gitBranches[cwd] : undefined,
            worktreeTitle,
          },
        );
        const status = sessions[id]?.status;
        const live = status === "starting" || status === "running";
        // 기본 브랜치(main)에 병합 안 된 커밋이 있으면 툴팁에도 적는다.
        const base = cwd && !dir?.home ? gitBases[cwd] : undefined;
        const baseLine = base && base.ahead > 0 ? baseTooltip(base, gitBranches[cwd!], t) : undefined;
        const titleLines = [line1, live ? line2 : undefined, baseLine].filter(Boolean);
        // 응답 대기·완료(아직 확인 안 한 알림)면 이름 옆에 빨간 점. 보고 있는 탭에는 띄우지 않는다.
        const notice = id === activeId ? undefined : agentNotice(id, notifications, timeTracking[id]?.phase);
        const noticeText = notice ? t(`tab.notice.${notice}`) : undefined;
        // 세션 호스트 없이 앱 안에서 연 터미널: "터미널 유지하고 종료"로도 남지 않는다.
        const notKeptText = live && sessions[id]?.notKeptOnExit ? t("tab.notKeptOnExit") : undefined;
        const title = [...titleLines, noticeText, notKeptText].filter(Boolean).join("\n") || undefined;
        return { id, name: agent?.name ?? id, thumb, title, notice, noticeText, notKeptText };
      });
    },
    [
      workItems,
      tabIds,
      agents,
      sessions,
      taskLabels,
      gitBranches,
      gitBases,
      portraits,
      spritePreviews,
      notifications,
      timeTracking,
      activeId,
      t,
    ],
  );
  // 태스크 대화 탭. 제목은 태스크의 지금 표시 제목을 따라가므로 업무 목록도 구독한다.
  const chatIds = useTaskChatStore(useShallow((s) => s.order));
  const chats = useTaskChatStore((s) => s.chats);
  const chatTabs = useMemo(
    () =>
      chatIds
        .map((id) => chats[id])
        .filter(Boolean)
        .map((chat) => ({
          id: chat.agentId,
          name: taskChatTitle(chat),
          title: t("tab.chatTooltip", {
            id: chat.taskId,
            cwd: chat.cwd ?? t("tab.chatHome"),
          }),
        })),
    // workItems: taskChatTitle이 읽는 업무 목록이 바뀌면 다시 계산한다.
    [chatIds, chats, workItems, t],
  );
  // 토의 참가자 탭. 대화 탭 뒤에 붙는다. 이름은 캐릭터 이름 · 역할 이름.
  const discussionIds = useDiscussionSessionStore(useShallow((s) => s.order));
  const discussionSessions = useDiscussionSessionStore((s) => s.sessions);
  const discussions = useDiscussionStore((s) => s.discussions);
  const roles = useRoleStore((s) => s.roles);
  // 일반 에이전트 탭(캐릭터 없는 사무실 세션). 대화 탭 앞에 둔다.
  const officeIds = useOfficeAgentStore(useShallow((s) => s.order));
  const officeSessions = useOfficeAgentStore((s) => s.sessions);
  // 머신 셸(셸 도우미) 탭. 일반 에이전트 탭 앞에 둔다.
  const shellIds = useMachineShellStore(useShallow((s) => s.order));
  const shellSessions = useMachineShellStore((s) => s.sessions);
  // 저장소 터미널(캐릭터·에이전트 없는 순수 셸) 탭. 머신 셸 바로 뒤에 둔다.
  const repoTermIds = useRepoTerminalStore(useShallow((s) => s.order));
  const repoTerminals = useRepoTerminalStore((s) => s.sessions);
  const repos = useRepoRegistry((s) => s.repos);
  const sideTabs = useMemo(
    () => [
      ...shellIds
        .filter((id) => shellSessions[id])
        .map((id) => ({
          id,
          name: machineShellTitle(),
          title: t("tab.machineShellTooltip"),
          kind: "shell" as const,
        })),
      ...repoTermIds
        .map((id) => repoTerminals[id])
        .filter(Boolean)
        .map((session) => {
          const name = repoTerminalTitle(session, repoTermIds, repoTerminals, repos);
          const branch = gitBranches[session.cwd];
          const base = gitBases[session.cwd];
          const baseLine = base && base.ahead > 0 ? baseTooltip(base, branch, t) : undefined;
          const head = branch ? `${name} (${branch})` : name;
          return {
            id: session.agentId,
            name,
            title: [t("tab.repoTerminalTooltip", { head, cwd: session.cwd }), baseLine].filter(Boolean).join("\n"),
            kind: "repoTerminal" as const,
          };
        }),
      ...officeIds
        .map((id) => officeSessions[id])
        .filter(Boolean)
        .map((session) => ({
          id: session.agentId,
          name: officeAgentTitle(),
          title: t("tab.officeAgentTooltip", { cwd: session.cwd ?? t("tab.chatHome") }),
          kind: "office" as const,
        })),
      ...chatTabs.map((tab) => ({ ...tab, kind: "chat" as const })),
      ...discussionIds
        .map((id) => discussionSessions[id])
        .filter(Boolean)
        .map((session) => ({
          id: session.agentId,
          name: discussionSessionTitle(session),
          title: discussionSessionTooltip(session),
          kind: "discussion" as const,
        })),
    ],
    // agents·discussions·roles·repos: 제목이 읽는 이름·역할이 바뀌면 다시 계산한다.
    [shellIds, shellSessions, repoTermIds, repoTerminals, repos, gitBranches, gitBases, officeIds, officeSessions, chatTabs, discussionIds, discussionSessions, agents, discussions, roles, t],
  );
  const closeSideTab = (id: string) =>
    shellSessions[id]
      ? void closeMachineShell(id)
      : repoTerminals[id]
      ? void closeRepoTerminal(id)
      : officeSessions[id]
      ? requestCloseOfficeAgent(id)
      : discussionSessions[id] ? requestCloseDiscussionSession(id) : requestCloseTaskChat(id);
  // 일반 에이전트·머신 셸·저장소 터미널 탭은 대화 탭처럼 다룬다(캐릭터 전용 버튼·메뉴가 없다).
  const activeChat = activeId ? (chats[activeId] ?? officeSessions[activeId] ?? shellSessions[activeId] ?? repoTerminals[activeId]) : undefined;
  const activeDiscussion = activeId ? discussionSessions[activeId] : undefined;
  const activeDiscussionCwd = activeDiscussion
    ? discussions.find((d) => d.id === activeDiscussion.discussionId)?.cwd
    : undefined;
  const openTerminal = useAppStore((s) => s.openTerminal);
  const closeTerminal = useAppStore((s) => s.closeTerminal);
  const openModal = useAppStore((s) => s.openModal);
  // 뷰 모드(이슈 #69): 토글 버튼 + 꽉 채우기 단축키용.
  const viewMode = useAppStore((s) => s.terminalViewMode);
  const cycleTerminalViewMode = useAppStore((s) => s.cycleTerminalViewMode);
  const chatViewOn = useChatViewStore((s) => (activeId ? !!s.on[activeId] : false));
  const toggleChatView = useChatViewStore((s) => s.toggle);
  // 이슈 #10: 활성 에이전트 cwd를 root로 마크다운 문서 팔레트를 연다.
  const openMarkdownPalette = useMarkdownStore((s) => s.openPalette);
  // 이슈 #11: 작업 폴더 보기(파일 목록 + git 상태) 오버레이를 연다.
  const openWorkdirPalette = useWorkdirStore((s) => s.openPalette);
  const openRunPalette = useRunStore((s) => s.openPalette);
  const runRecipesEnabled = useAppStore((s) => s.appSettings.runRecipesEnabled);
  const characterProposalEnabled = useAppStore(
    (s) => s.appSettings.characterProposalEnabled,
  );
  // 이슈 #56: 캐릭터 일기 열람/생성 오버레이를 연다.
  const openDiary = useDiaryStore((s) => s.openDiary);
  const openSessionLogs = useSessionLogStore((s) => s.open);
  // 이슈 #79: 포스트잇 메모 위젯 토글 + 아카이브 열람.
  const memoVisible = useMemoStore((s) => s.visible);
  const setMemoVisible = useMemoStore((s) => s.setVisible);
  const toggleMemo = useMemoStore((s) => s.toggleVisible);
  const openMemoArchive = useMemoStore((s) => s.openArchive);
  // 활성 에이전트의 세션 시작 폴더(문서 버튼 활성 조건). 없으면 버튼 비활성. 대화 탭은 대화의 작업 폴더.
  const activeCwd = activeChat
    ? activeChat.cwd
    : activeDiscussion
      ? activeDiscussionCwd
      : activeId
      ? sessions[activeId]?.cwd
      : undefined;
  // 이름 없는 프로필로 오버레이(일기·메모·세션 로그)를 열 때 쓸 표시명 폴백.
  const characterFallback = t("menu.characterFallback");
  const [menu, setMenu] = useState<{
    agentId: string;
    x: number;
    y: number;
  } | null>(null);
  const workdirViewer = useAppStore((s) => s.appSettings.workdirViewer);
  const folderEditor = useAppStore((s) => s.appSettings.folderEditor);
  // 세션 시작 폴더(세션이 없으면 마지막 세션 것). 캐릭터에는 작업 폴더가 없다.
  const menuWorkdir = menu ? sessions[menu.agentId]?.cwd : undefined;
  const menuEditorDir = menu ? effectiveCwd(taskLabels[menu.agentId], menuWorkdir) : undefined;
  const editorName = folderEditor === "sublime" ? "Sublime Text" : "VS Code";
  const [folderError, setFolderError] = useState("");
  const reportOpenFailure = (app: string, path: string, error: unknown) => {
    console.warn("AgentTabStrip: failed to open folder", error);
    setFolderError(t("menu.folderOpenFailed", { app, path }));
  };
  // 대화 탭의 우클릭 메뉴(출력 내보내기·대화 끝내기만).
  const [chatMenu, setChatMenu] = useState<{
    agentId: string;
    x: number;
    y: number;
  } | null>(null);
  const tabViewportRef = useRef<HTMLDivElement>(null);
  const [tabScroll, setTabScroll] = useState({
    canScrollLeft: false,
    canScrollRight: false,
  });
  // 메뉴를 열 때 조회한 Claude 이어하기 후보(agentId → 최신 1건). 엔트리가
  // 있는 에이전트만 "이전 세션 이어하기"가 활성화된다. 열 때마다 비우고
  // 응답 도착까지는 비활성 — 이전 조회의 낡은 ID(/clear 후 등)가 잠깐이라도
  // 활성으로 노출되면 엉뚱한 대화를 이어버린다(Codex 리뷰 지적).
  const [resumeEntries, setResumeEntries] = useState<
    Record<string, ClaudeResumeEntry>
  >({});
  // 조회 세대 — 메뉴를 연달아 열 때 늦게 도착한 옛 응답이 최신 상태를
  // 덮지 않게 최신 세대의 응답만 반영한다.
  const resumeFetchSeq = useRef(0);

  // 캐릭터 탭만 별도 viewport에서 스크롤한다. 문서/포스트잇/확대/닫기는
  // 이 viewport 밖의 고정 액션 그룹에 두어 탭이 많아져도 밀려나지 않는다.
  const updateTabScroll = useCallback(() => {
    const viewport = tabViewportRef.current;
    if (!viewport) return;
    const overflow = viewport.scrollWidth - viewport.clientWidth > 1;
    const next = {
      canScrollLeft: overflow && viewport.scrollLeft > 1,
      canScrollRight:
        overflow &&
        viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1,
    };
    setTabScroll((current) =>
      current.canScrollLeft === next.canScrollLeft &&
      current.canScrollRight === next.canScrollRight
        ? current
        : next,
    );
  }, []);

  useEffect(() => {
    const viewport = tabViewportRef.current;
    if (!viewport) return;

    updateTabScroll();
    window.addEventListener("resize", updateTabScroll);
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(updateTabScroll);
    observer?.observe(viewport);
    Array.from(viewport.children).forEach((tab) => observer?.observe(tab));
    return () => {
      window.removeEventListener("resize", updateTabScroll);
      observer?.disconnect();
    };
  }, [tabIds, shellIds, repoTermIds, officeIds, chatIds, discussionIds, updateTabScroll]);

  // 탭 선택 시 LRU 순서상 활성 탭이 맨 앞으로 이동한다. 이전 스크롤 위치를
  // 그대로 두면 새 활성 탭이 왼쪽 바깥에 남으므로 시작점도 함께 복구한다.
  useEffect(() => {
    const viewport = tabViewportRef.current;
    if (!viewport || activeId === null) return;
    viewport.scrollLeft = 0;
    updateTabScroll();
  }, [activeId, updateTabScroll]);

  const scrollTabs = useCallback((direction: -1 | 1) => {
    const viewport = tabViewportRef.current;
    if (!viewport) return;
    viewport.scrollBy({
      left: direction * Math.max(120, viewport.clientWidth * 0.75),
      behavior: "smooth",
    });
  }, []);

  // 이슈 #42: 해당 에이전트 터미널의 현재 버퍼를 뽑아 외부 에디터로 내보낸다.
  // 미생성 터미널(getPlainText === undefined)은 무시. 파일명은 프로필 이름 폴백.
  const exportShellOutput = useCallback(
    (agentId: string) => {
      const text = terminalRegistry.getPlainText(agentId);
      if (text === undefined) return;
      const chat = chats[agentId];
      const discussion = discussionSessions[agentId];
      const repoTerm = repoTerminals[agentId];
      void tauriApi
        .exportTerminalOutput(
          shellSessions[agentId]
            ? machineShellTitle()
            : repoTerm
            ? repoTerminalTitle(repoTerm, repoTermIds, repoTerminals, repos)
            : officeSessions[agentId]
            ? officeAgentTitle()
            : chat
            ? taskChatTitle(chat)
            : discussion
              ? discussionSessionTitle(discussion)
              : (agents[agentId]?.name ?? agentId),
          text,
        )
        .catch((err) =>
          console.warn("AgentTabStrip: shell output export failed", err),
        );
    },
    [agents, chats, discussionSessions, officeSessions, shellSessions, repoTermIds, repoTerminals, repos],
  );

  useEffect(() => {
    if (!isOpen) return;

    function onKeyDown(e: KeyboardEvent) {
      // 꽉 채우기 토글(OS "확대" 관례): mac = Ctrl+Cmd+F, 그 외 = F11. windowed ↔ filled.
      // mod 게이트보다 먼저 — F11은 수식키가 없다.
      const fillShortcut = IS_MAC
        ? e.ctrlKey && e.metaKey && e.key.toLowerCase() === "f"
        : e.key === "F11";
      if (fillShortcut) {
        e.preventDefault();
        cycleTerminalViewMode();
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      if (e.key.toLowerCase() === "w") {
        e.preventDefault();
        closeTerminal();
        return;
      }

      // Cmd/Ctrl+Shift+E: 현재 활성 터미널의 셸 출력을 에디터로 내보내기.
      if (e.shiftKey && e.key.toLowerCase() === "e") {
        if (activeId === null) return;
        e.preventDefault();
        exportShellOutput(activeId);
        return;
      }

      if (/^[1-9]$/.test(e.key)) {
        // 번호는 캐릭터 탭 다음에 대화·토의 탭으로 이어진다.
        const tab = [...tabs, ...sideTabs][Number(e.key) - 1];
        if (tab) {
          e.preventDefault();
          showAgentFloor(tab.id);
          openTerminal(tab.id);
        }
      }
      // No `default:`/Escape case on purpose — see file header.
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isOpen,
    tabs,
    sideTabs,
    activeId,
    openTerminal,
    closeTerminal,
    exportShellOutput,
    cycleTerminalViewMode,
  ]);

  return (
    <div className="agent-tab-strip">
      <div className="agent-tab-scroll-shell">
        {tabScroll.canScrollLeft && (
          <button
            type="button"
            className="agent-tab-scroll-button agent-tab-scroll-prev"
            aria-label={t("tab.scrollPrev")}
            title={t("tab.scrollPrev")}
            onClick={() => scrollTabs(-1)}
          >
            &lt;
          </button>
        )}
        <div
          ref={tabViewportRef}
          className="agent-tab-scroll-viewport"
          role="tablist"
          onScroll={updateTabScroll}
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={tab.id === activeId}
              className={
                tab.id === activeId ? "agent-tab agent-tab-active" : "agent-tab"
              }
              title={tab.title}
              onClick={() => { showAgentFloor(tab.id); openTerminal(tab.id); }}
              onContextMenu={(e) => {
                e.preventDefault();
                setFolderError("");
                setMenu({ agentId: tab.id, x: e.clientX, y: e.clientY });
                // 메뉴가 열리는 동안 이어하기 후보를 조회한다. 응답이 오면
                // 리렌더되어 해당 항목의 활성 여부가 갱신된다(약간의 지연 허용).
                // 조회 전엔 항상 비운다 — 실패하면 비활성인 채로 남는다.
                setResumeEntries({});
                const seq = ++resumeFetchSeq.current;
                void tauriApi
                  .listClaudeResumeSessions()
                  .then((entries) => {
                    if (resumeFetchSeq.current === seq)
                      setResumeEntries(entries);
                  })
                  .catch((err) =>
                    console.warn(
                      "AgentTabStrip: resume candidate lookup failed",
                      err,
                    ),
                  );
              }}
            >
              {tab.thumb && (
                <img
                  className="agent-tab-thumb"
                  src={tab.thumb}
                  alt=""
                  aria-hidden="true"
                />
              )}
              {tab.name}
              {tab.notice && (
                <span
                  className={`agent-tab-notice agent-tab-notice-${tab.notice}`}
                  role="img"
                  aria-label={tab.noticeText}
                />
              )}
              {tab.notKeptText && (
                <span className="agent-tab-not-kept" role="img" aria-label={tab.notKeptText} />
              )}
            </button>
          ))}
          {sideTabs.map((tab) => (
            <div
              key={tab.id}
              className={
                tab.id === activeId
                  ? "agent-tab agent-tab-chat agent-tab-active"
                  : "agent-tab agent-tab-chat"
              }
              title={tab.title}
              onContextMenu={(e) => {
                e.preventDefault();
                setChatMenu({ agentId: tab.id, x: e.clientX, y: e.clientY });
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === activeId}
                className="agent-tab-chat-open"
                onClick={() => openTerminal(tab.id)}
              >
                <span className="agent-tab-chat-icon" aria-hidden="true">
                  {tab.kind === "shell" || tab.kind === "repoTerminal" ? "›_" : tab.kind === "office" ? "🤖" : tab.kind === "discussion" ? "🗣" : "💬"}
                </span>
                <span className="agent-tab-chat-name">{tab.name}</span>
              </button>
              <button
                type="button"
                className="agent-tab-chat-close"
                aria-label={t(SIDE_TAB_CLOSE[tab.kind])}
                title={t(SIDE_TAB_CLOSE[tab.kind])}
                onClick={() => closeSideTab(tab.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        {tabScroll.canScrollRight && (
          <button
            type="button"
            className="agent-tab-scroll-button agent-tab-scroll-next"
            aria-label={t("tab.scrollNext")}
            title={t("tab.scrollNext")}
            onClick={() => scrollTabs(1)}
          >
            &gt;
          </button>
        )}
      </div>
      <div
        className="agent-tab-strip-actions"
        role="group"
        aria-label={t("tab.toolsAria")}
      >
        <button
          type="button"
          className="agent-tab-strip-docs"
          // 활성 에이전트 cwd를 root로 마크다운 문서 팔레트 오픈. cwd 없으면 비활성.
          title={t("tab.docsTitle")}
          disabled={!activeCwd}
          onClick={() => {
            if (activeId && activeCwd) openMarkdownPalette(activeCwd, activeId);
          }}
        >
          {t("tab.docs")}
        </button>
        {/* 포스트잇은 캐릭터의 메모라 대화·토의 탭에서는 숨긴다. */}
        {!activeChat && !activeDiscussion && (
        <button
          type="button"
          className={
            memoVisible
              ? "agent-tab-strip-memo agent-tab-strip-memo-on"
              : "agent-tab-strip-memo"
          }
          // 포스트잇 토글(이슈 #79). 위젯은 늘 활성 탭의 장을 보여주므로 이
          // 버튼도 전역 토글이다 — 켜진 상태는 악센트색으로 구분.
          title={memoVisible ? t("tab.memoClose") : t("tab.memoOpen")}
          aria-label={memoVisible ? t("tab.memoClose") : t("tab.memoOpen")}
          aria-pressed={memoVisible}
          onClick={toggleMemo}
        >
          🗒
        </button>
        )}
        {/* 터미널 보기 ↔ 대화 보기(CLI 전사를 채팅처럼, 이미지·권한 카드 포함). 활성 탭에만 걸린다. 머신 셸·저장소 터미널은 CLI가 없어 뺀다. */}
        {!(activeId && (shellSessions[activeId] || repoTerminals[activeId])) && (
        <button
          type="button"
          className={chatViewOn ? "agent-tab-strip-chatview agent-tab-strip-chatview-on" : "agent-tab-strip-chatview"}
          title={chatViewOn ? t("chatView.toTerminal") : t("chatView.toChat")}
          aria-label={chatViewOn ? t("chatView.toTerminal") : t("chatView.toChat")}
          aria-pressed={chatViewOn}
          disabled={!activeId}
          onClick={() => { if (activeId) toggleChatView(activeId); }}
        >
          {chatViewOn ? "⌨" : "💬"}
        </button>
        )}
        <button
          type="button"
          className={`agent-tab-strip-viewmode mode-${viewMode}`}
          // 토글: windowed↔filled. 아이콘은 현재 모드, title은 누르면 갈 다음 모드를 안내한다.
          title={t(VIEW_MODE_BUTTON[viewMode].labelKey)}
          aria-label={t(VIEW_MODE_BUTTON[viewMode].labelKey)}
          onClick={cycleTerminalViewMode}
        >
          {VIEW_MODE_BUTTON[viewMode].icon}
        </button>
        <button
          type="button"
          className="agent-tab-strip-close"
          aria-label="Close terminal overlay"
          onClick={closeTerminal}
        >
          ×
        </button>
      </div>
      {folderError && (
        <div className="folder-open-error" role="alert">
          {folderError}
          <button type="button" className="pixel-btn" onClick={() => setFolderError("")}>
            {t("settings:dialog.close")}
          </button>
        </div>
      )}
      {chatMenu && (() => {
        const rt = repoTerminals[chatMenu.agentId];
        return (
          <ContextMenu
            x={chatMenu.x}
            y={chatMenu.y}
            onClose={() => setChatMenu(null)}
            items={rt ? [
              {
                label: t("menu.newRepoTerminal"),
                icon: "›_",
                onSelect: () => {
                  void openRepoTerminal({
                    cwd: rt.cwd,
                    label: rt.label,
                    repoId: rt.repoId,
                    worktreeLabel: rt.worktreeLabel,
                    forceNew: true,
                  });
                },
              },
              {
                label: t("menu.restart"),
                icon: "🔄",
                onSelect: () => {
                  void relaunchRepoTerminal(rt.agentId, { focus: true });
                },
              },
              { separator: true as const },
              {
                label: t("menu.workdir"),
                icon: "📁",
                onSelect: () => {
                  if (workdirViewer === "system") {
                    void tauriApi.openInFileManager(rt.cwd).catch((err) =>
                      reportOpenFailure(t("settings:system.systemViewer"), rt.cwd, err));
                  } else {
                    openWorkdirPalette(rt.cwd, rt.agentId);
                  }
                },
              },
              {
                label: t("menu.openInEditor", { editor: editorName }),
                icon: "💻",
                onSelect: () => {
                  void tauriApi.openFolderInEditor(rt.cwd, folderEditor).catch((err) =>
                    reportOpenFailure(editorName, rt.cwd, err));
                },
              },
              {
                label: t("menu.osTerminal"),
                icon: "⌨️",
                onSelect: () => {
                  void tauriApi.openInTerminal(rt.cwd).catch((err) =>
                    console.warn("AgentTabStrip: open in OS terminal failed", err));
                },
              },
              {
                label: t("menu.exportShell"),
                icon: "📄",
                disabled: !terminalRegistry.has(rt.agentId),
                onSelect: () => exportShellOutput(rt.agentId),
              },
              { separator: true as const },
              {
                label: t("tab.repoTerminalClose"),
                icon: "⏹️",
                onSelect: () => closeSideTab(rt.agentId),
              },
            ] : [
              {
                label: t("menu.exportShell"),
                icon: "📄",
                disabled: !terminalRegistry.has(chatMenu.agentId),
                onSelect: () => exportShellOutput(chatMenu.agentId),
              },
              { separator: true as const },
              {
                label: t(
                  shellSessions[chatMenu.agentId]
                    ? "tab.machineShellClose"
                    : officeSessions[chatMenu.agentId]
                    ? "tab.officeAgentClose"
                    : discussionSessions[chatMenu.agentId] ? "tab.discussionClose" : "tab.chatClose",
                ),
                icon: "⏹️",
                onSelect: () => closeSideTab(chatMenu.agentId),
              },
            ]}
          />
        );
      })()}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            // ── 세션 제어: 인앱 PTY 생명주기 ──
            {
              label: t("menu.restart"),
              icon: "🔄",
              onSelect: () =>
                openModal({ kind: "confirm-restart", agentId: menu.agentId }),
            },
            {
              label: t("menu.resume"),
              icon: "⏮️",
              // 캡처된 Claude native 세션이 있을 때만 활성 — 없으면 비활성.
              disabled: !resumeEntries[menu.agentId],
              onSelect: () => {
                const entry = resumeEntries[menu.agentId];
                if (!entry) return;
                openModal({
                  kind: "confirm-resume",
                  agentId: menu.agentId,
                  sessionId: entry.sessionId,
                  ...(entry.cwd ? { cwd: entry.cwd } : {}),
                });
              },
            },
            { separator: true as const },
            // ── 열기/보기: 작업 폴더·외부 도구·출력 ──
            {
              label: t("menu.workdir"),
              icon: "📁",
              // 작업 폴더(cwd) 미설정 프로필은 비활성화 — 홈 디렉터리 폴백 없음.
              disabled: !menuWorkdir,
              onSelect: () => {
                if (!menuWorkdir) return;
                if (workdirViewer === "system") {
                  void tauriApi.openInFileManager(menuWorkdir).catch((err) =>
                    reportOpenFailure(t("settings:system.systemViewer"), menuWorkdir, err));
                } else {
                  openWorkdirPalette(menuWorkdir, menu.agentId);
                }
              },
            },
            {
              label: t("menu.openInEditor", { editor: editorName }),
              icon: "💻",
              disabled: !menuEditorDir,
              onSelect: () => {
                if (!menuEditorDir) return;
                void tauriApi.openFolderInEditor(menuEditorDir, folderEditor).catch((err) =>
                  reportOpenFailure(editorName, menuEditorDir, err));
              },
            },
            {
              label: t("menu.folderSettings"),
              icon: "⚙",
              onSelect: () => openModal({ kind: "settings", initialTab: "system" }),
            },
            {
              // 머신 간 파일 보내기: 이 캐릭터에게(받은 파일 폴더 아래 캐릭터 폴더로, 세션에 알림).
              label: t("files:menuSend"),
              icon: "📤",
              onSelect: () => openModal({ kind: "files", target: { agentId: menu.agentId } }),
            },
            {
              // 저장소 공유 메모: 이 캐릭터 작업 폴더의 저장소(git이 아니면 창에서 고른다).
              label: t("repoMemo:menuOpen"),
              icon: "📝",
              onSelect: () => {
                const dir = menuEditorDir;
                if (!dir) {
                  openModal({ kind: "repo-memo" });
                  return;
                }
                void tauriApi
                  .repoMemoRepoOf(dir)
                  .then((repo) => openModal({ kind: "repo-memo", repo: repo.kind === "none" ? undefined : repo }))
                  .catch(() => openModal({ kind: "repo-memo" }));
              },
            },
            {
              // 저장소 스크립트: 이 캐릭터 작업 폴더 저장소의 미리 정한 셸 스크립트(편집·켜기·실행).
              label: t("repoScripts:menuOpen"),
              icon: "🔧",
              onSelect: () => openModal({ kind: "repo-scripts", agentId: menu.agentId }),
            },
            {
              // 인앱 PTY(터미널 재시작/종료)와 구분되는 외부 OS 터미널 앱.
              label: t("menu.osTerminal"),
              icon: "⌨️",
              disabled: !menuWorkdir,
              onSelect: () => {
                const cwd = menuWorkdir;
                if (!cwd) return;
                void tauriApi
                  .openInTerminal(cwd)
                  .catch((err) =>
                    console.warn(
                      "AgentTabStrip: open in OS terminal failed",
                      err,
                    ),
                  );
              },
            },
            ...(runRecipesEnabled
              ? [
                  {
                    label: t("menu.run"),
                    icon: "▶",
                    disabled: !menuWorkdir,
                    onSelect: () => {
                      const cwd = menuWorkdir;
                      if (cwd) openRunPalette(cwd, menu.agentId);
                    },
                  },
                ]
              : []),
            {
              // 이슈 #42: 현재 터미널 버퍼(스크롤백 포함)를 .txt로 내보내 에디터로 연다.
              label: t("menu.exportShell"),
              icon: "📄",
              // 터미널이 아직 만들어지지 않았으면(has === false) 뽑을 버퍼가 없다.
              disabled: !terminalRegistry.has(menu.agentId),
              onSelect: () => exportShellOutput(menu.agentId),
            },
            {
              // 이슈 #56: 캐릭터 일기 열람/생성. 오버레이 안에서 "일기 쓰기"로
              // 지금까지의 작업 로그를 성격 문체의 일기 한 편으로 남긴다.
              label: t("menu.diary"),
              icon: "📔",
              onSelect: () =>
                openDiary(
                  menu.agentId,
                  agents[menu.agentId]?.name ?? characterFallback,
                ),
            },
            {
              // 이슈 #79: 포스트잇 메모 위젯 토글. 위젯은 늘 활성 탭의 장을
              // 보여주므로, 활성이 아닌 탭에서 열면 그 탭으로 함께 전환한다
              // (사용자가 지목한 캐릭터의 메모가 보이도록).
              label: memoVisible ? t("tab.memoClose") : t("tab.memoOpen"),
              icon: "🗒",
              onSelect: () => {
                if (memoVisible && menu.agentId === activeId) {
                  setMemoVisible(false);
                  return;
                }
                if (menu.agentId !== activeId) openTerminal(menu.agentId);
                setMemoVisible(true);
              },
            },
            {
              // 이슈 #79: 넘긴 지난 장들. 위젯 열림 여부와 무관하게 볼 수 있다.
              label: t("menu.memoArchive"),
              icon: "🗂",
              onSelect: () =>
                void openMemoArchive(
                  menu.agentId,
                  agents[menu.agentId]?.name ?? characterFallback,
                ),
            },
            {
              // 세션 로그: 상시 기록된 터미널 전사 목록.
              // 하나를 고르면 편집기로 열거나 학습자료로 정리할 수 있다.
              label: t("menu.sessionLogs"),
              icon: "📜",
              onSelect: () =>
                openSessionLogs(
                  menu.agentId,
                  agents[menu.agentId]?.name ?? characterFallback,
                ),
            },
            { separator: true as const },
            // ── 프로필/생명주기 ──
            {
              label: t("menu.profileEdit"),
              icon: "✏️",
              onSelect: () =>
                openModal({ kind: "profile-edit", agentId: menu.agentId }),
            },
            ...(characterProposalEnabled
              ? [
                  {
                    label: t("characterProposal:starter.button"),
                    icon: "💬",
                    disabled: !canStartConfigureChat(
                      agents[menu.agentId],
                      sessions[menu.agentId],
                    ),
                    onSelect: () => {
                      const targetId = menu.agentId;
                      const targetName =
                        agents[targetId]?.name ?? characterFallback;
                      void startConfigureWithCharacter(targetId, targetName).then(
                        (res) => {
                          if (res.ok) {
                            showAgentFloor(targetId);
                            openTerminal(targetId);
                          } else {
                            setFolderError(
                              t(`chatView.err.${res.code}`, {
                                defaultValue: res.code,
                              }),
                            );
                          }
                        },
                      );
                    },
                  },
                ]
              : []),
            { separator: true as const },
            // 파괴적(되돌릴 수 없음) — 경고색으로 강조하고 구분선으로 격리.
            {
              label: t("menu.deleteAgent"),
              icon: "🗑️",
              danger: true,
              onSelect: () =>
                openModal({ kind: "confirm-delete", agentId: menu.agentId }),
            },
          ]}
        />
      )}
    </div>
  );
}

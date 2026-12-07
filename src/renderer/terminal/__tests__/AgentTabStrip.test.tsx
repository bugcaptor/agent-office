// @vitest-environment jsdom
//
// src/renderer/terminal/__tests__/AgentTabStrip.test.tsx
//
// Tests for `AgentTabStrip`.
//
// Coverage:
// - Renders one tab per `recentAgentIds` entry (LRU, most-recent-first —
//   the store's own tab-strip-order field), marking the active one.
// - Clicking a tab switches the active terminal (store.openTerminal), the
//   overlay/host stay keep-alive (that's TerminalOverlay's job, not tested
//   here).
// - Keyboard routing: Cmd/Ctrl+1..9 jumps to that tab index, Cmd/Ctrl+W
//   closes the overlay (both `preventDefault`ed so the browser/OS doesn't
//   also act on them), and Escape is deliberately left alone — no handler
//   claims it, so it can reach the shell/xterm underneath (vim etc. needs
//   real Escape).
// - Shortcuts are inert while the overlay is closed (no active terminal).
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/appStore";
import type { AgentProfile } from "../../store/types";

// `../../office/gen/characterFactory` is mocked because `generateSpritePreview`
// composes a real sprite sheet on a `document.createElement("canvas")` context
// that jsdom does not implement (same rationale as ProfileDialog's tests).
// Arg-recording spy: 폴백 프리뷰가 프로필 archetype으로 생성되는지 검증한다.
const generateSpritePreview = vi.fn(
  (..._args: unknown[]) => "data:image/png;base64,stub"
);
vi.mock("../../office/gen/characterFactory", () => ({
  generateSpritePreview: (...args: unknown[]) => generateSpritePreview(...args),
}));

// `tauriApi`는 실제 @tauri-apps/api invoke를 부르므로 jsdom에서는 mock
// (ProfileDialog 테스트와 동일한 관례). "VS Code로 열기" 경로 전달 검증용.
const openInFileManager = vi.fn().mockResolvedValue(undefined);
const openFolderInEditor = vi.fn().mockResolvedValue(undefined);
const exportTerminalOutput = vi.fn().mockResolvedValue("/tmp/out.txt");
// 컨텍스트 메뉴를 열면 이어하기 후보를 조회한다 — 기본은 빈 목록(항목 비활성).
const listClaudeResumeSessions = vi.fn().mockResolvedValue({});
// 포스트잇(이슈 #79) 헤더 버튼/메뉴 항목이 memoStore를 건드리므로 그 커맨드도 스텁.
const loadMemo = vi.fn().mockResolvedValue({
  sheetId: "s1",
  created: "2026-07-30T09:00:00+09:00",
  updated: "2026-07-30T09:00:00+09:00",
  content: "",
});
const saveMemo = vi.fn().mockResolvedValue(undefined);
const listMemoArchive = vi.fn().mockResolvedValue([]);
const runRecipesRead = vi.fn().mockResolvedValue({
  root: "/Users/me/proj",
  agentFilePath: "/data/proj.agent.json",
  agentState: "missing",
  agentRecipes: [],
  userRecipes: [],
});
vi.mock("../../ipc/tauriApi", () => ({
  tauriApi: {
    openInFileManager: (...args: unknown[]) => openInFileManager(...args),
    openFolderInEditor: (...args: unknown[]) => openFolderInEditor(...args),
    exportTerminalOutput: (...args: unknown[]) => exportTerminalOutput(...args),
    listClaudeResumeSessions: (...args: unknown[]) => listClaudeResumeSessions(...args),
    loadMemo: (...args: unknown[]) => loadMemo(...args),
    saveMemo: (...args: unknown[]) => saveMemo(...args),
    listMemoArchive: (...args: unknown[]) => listMemoArchive(...args),
    runRecipesRead: (...args: unknown[]) => runRecipesRead(...args),
  },
}));

// TerminalRegistry는 실제 xterm 모듈을 로드하므로 jsdom에서는 mock한다 —
// 셸 출력 내보내기(이슈 #42)의 has()/getPlainText()만 스텁으로 제어한다.
const terminalRegistryHas = vi.fn().mockReturnValue(false);
const terminalRegistryGetPlainText = vi.fn().mockReturnValue(undefined);
vi.mock("../TerminalRegistry", () => ({
  terminalRegistry: {
    has: (...args: unknown[]) => terminalRegistryHas(...args),
    getPlainText: (...args: unknown[]) => terminalRegistryGetPlainText(...args),
    destroy: vi.fn(),
  },
}));

const { AgentTabStrip } = await import("../AgentTabStrip");
const { useMemoStore } = await import("../../memo/memoStore");
const { useRunStore } = await import("../../run/runStore");
const { useTaskChatStore } = await import("../../workpanels/taskChatStore");
const { useWorkItemStore } = await import("../../workpanels/workItemStore");

function mkProfile(id: string): AgentProfile {
  return {
    id,
    name: `Agent ${id}`,
    role: "eng",
    seed: id,
    createdAt: Date.now(),
    deskIndex: 0,
  };
}

const initialState = useAppStore.getState();
const initialMemoState = useMemoStore.getState();
const initialRunState = useRunStore.getState();

beforeEach(() => {
  useAppStore.setState(initialState, true);
  useMemoStore.setState(initialMemoState, true);
  useRunStore.setState(initialRunState, true);
  useTaskChatStore.setState({ chats: {}, order: [], opening: {} });
  useWorkItemStore.setState({ items: [] });
  loadMemo.mockClear();
  saveMemo.mockClear();
  listMemoArchive.mockClear().mockResolvedValue([]);
  runRecipesRead.mockClear();
  generateSpritePreview.mockClear();
  openInFileManager.mockClear();
  openFolderInEditor.mockClear();
  exportTerminalOutput.mockClear();
  exportTerminalOutput.mockResolvedValue("/tmp/out.txt");
  terminalRegistryHas.mockClear().mockReturnValue(false);
  terminalRegistryGetPlainText.mockClear().mockReturnValue(undefined);
  listClaudeResumeSessions.mockClear();
  listClaudeResumeSessions.mockResolvedValue({});
});

afterEach(() => cleanup());

/** Seeds 3 agents and opens them in an order that makes recentAgentIds = [a1, a2, a3]. */
function seedThreeTabs() {
  const s = useAppStore.getState();
  s.addAgent(mkProfile("a1"));
  s.addAgent(mkProfile("a2"));
  s.addAgent(mkProfile("a3"));
  s.openTerminal("a3");
  s.openTerminal("a2");
  s.openTerminal("a1"); // most-recent-first -> [a1, a2, a3]; active = a1
}

describe("tab rendering", () => {
  it("renders one tab per recentAgentIds entry, in LRU order, marking the active tab", () => {
    seedThreeTabs();
    const { getAllByRole } = render(<AgentTabStrip />);

    const tabs = getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Agent a1", "Agent a2", "Agent a3"]);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(tabs[1].getAttribute("aria-selected")).toBe("false");
  });

  it("renders no tabs when nothing has ever been opened", () => {
    useAppStore.getState().addAgent(mkProfile("a1"));
    const { queryAllByRole } = render(<AgentTabStrip />);
    expect(queryAllByRole("tab")).toHaveLength(0);
  });

  it("캐릭터 탭 스크롤 영역과 고정 도구 영역을 분리한다", () => {
    seedThreeTabs();
    const { container, getAllByRole, getByRole } = render(<AgentTabStrip />);
    const viewport = container.querySelector(".agent-tab-scroll-viewport") as HTMLElement;
    const actions = container.querySelector(".agent-tab-strip-actions") as HTMLElement;

    expect(getAllByRole("tab").every((tab) => viewport.contains(tab))).toBe(true);
    expect(actions.contains(getByRole("button", { name: "문서" }))).toBe(true);
    expect(actions.contains(getByRole("button", { name: /포스트잇/ }))).toBe(true);
    expect(actions.contains(getByRole("button", { name: "앱에 꽉 채우기" }))).toBe(true);
    expect(actions.contains(getByRole("button", { name: /close/i }))).toBe(true);
    expect(viewport.contains(actions)).toBe(false);
  });

  it("응답 대기·완료 알림이 남은 캐릭터 탭에 빨간 점, 보고 있는 탭과 알림 없는 탭에는 없다", () => {
    seedThreeTabs(); // active = a1
    const s = useAppStore.getState();
    s.setWindowFocused(true);
    s.pushNotification({ id: "n1", sessionId: "x", agentId: "a2", source: "stop", message: "끝", dedupKey: "d1", at: 1 });
    s.pushNotification({ id: "n2", sessionId: "x", agentId: "a1", source: "hook", message: "?", dedupKey: "d2", at: 2 });
    const { getAllByRole } = render(<AgentTabStrip />);
    const tabs = getAllByRole("tab");
    expect(tabs[0].querySelector(".agent-tab-notice")).toBeNull();
    expect(tabs[1].querySelector(".agent-tab-notice-done")).not.toBeNull();
    expect(tabs[2].querySelector(".agent-tab-notice")).toBeNull();
    act(() => useAppStore.getState().openTerminal("a2"));
    expect(getAllByRole("tab").some((tab) => tab.querySelector(".agent-tab-notice"))).toBe(false);
  });

  it("종료 때 유지되지 않는 실행 중 터미널 탭에만 표시와 툴팁을 단다", () => {
    seedThreeTabs();
    const s = useAppStore.getState();
    s.setSessionState({ agentId: "a1", status: "running", notKeptOnExit: true });
    s.setSessionState({ agentId: "a2", status: "running", notKeptOnExit: false });
    s.setSessionState({ agentId: "a3", status: "exited", notKeptOnExit: true });
    const { getAllByRole } = render(<AgentTabStrip />);
    const tabs = getAllByRole("tab");
    expect(tabs[0].querySelector(".agent-tab-not-kept")).not.toBeNull();
    expect(tabs[0].getAttribute("title")).toContain("종료하면 유지되지 않음");
    expect(tabs[1].querySelector(".agent-tab-not-kept")).toBeNull();
    expect(tabs[2].querySelector(".agent-tab-not-kept")).toBeNull();
  });
});

describe("캐릭터 탭 overflow 스크롤", () => {
  it("탭이 넘칠 때만 > 버튼을 보이고 클릭하면 오른쪽으로 스크롤한다", () => {
    seedThreeTabs();
    const { container, getByRole, queryByRole } = render(<AgentTabStrip />);
    const viewport = container.querySelector(".agent-tab-scroll-viewport") as HTMLElement;
    const scrollBy = vi.fn();
    Object.defineProperties(viewport, {
      clientWidth: { configurable: true, value: 200 },
      scrollWidth: { configurable: true, value: 500 },
      scrollLeft: { configurable: true, value: 0, writable: true },
      scrollBy: { configurable: true, value: scrollBy },
    });

    expect(queryByRole("button", { name: "다음 캐릭터 탭 보기" })).toBeNull();
    fireEvent.scroll(viewport);

    fireEvent.click(getByRole("button", { name: "다음 캐릭터 탭 보기" }));
    expect(scrollBy).toHaveBeenCalledWith({ left: 150, behavior: "smooth" });
  });

  it("스크롤 위치에 맞춰 이전/다음 버튼을 갱신한다", () => {
    seedThreeTabs();
    const { container, getByRole, queryByRole } = render(<AgentTabStrip />);
    const viewport = container.querySelector(".agent-tab-scroll-viewport") as HTMLElement;
    const scrollBy = vi.fn();
    Object.defineProperties(viewport, {
      clientWidth: { configurable: true, value: 200 },
      scrollWidth: { configurable: true, value: 500 },
      scrollLeft: { configurable: true, value: 100, writable: true },
      scrollBy: { configurable: true, value: scrollBy },
    });

    fireEvent.scroll(viewport);
    fireEvent.click(getByRole("button", { name: "이전 캐릭터 탭 보기" }));
    expect(scrollBy).toHaveBeenCalledWith({ left: -150, behavior: "smooth" });
    expect(getByRole("button", { name: "다음 캐릭터 탭 보기" })).toBeTruthy();

    viewport.scrollLeft = 300;
    fireEvent.scroll(viewport);
    expect(getByRole("button", { name: "이전 캐릭터 탭 보기" })).toBeTruthy();
    expect(queryByRole("button", { name: "다음 캐릭터 탭 보기" })).toBeNull();
  });

  it("창이 넓어져 overflow가 해소되면 스크롤 버튼을 제거한다", () => {
    seedThreeTabs();
    const { container, getByRole, queryByRole } = render(<AgentTabStrip />);
    const viewport = container.querySelector(".agent-tab-scroll-viewport") as HTMLElement;
    let scrollWidth = 500;
    Object.defineProperties(viewport, {
      clientWidth: { configurable: true, value: 200 },
      scrollWidth: { configurable: true, get: () => scrollWidth },
      scrollLeft: { configurable: true, value: 0, writable: true },
    });

    fireEvent(window, new Event("resize"));
    expect(getByRole("button", { name: "다음 캐릭터 탭 보기" })).toBeTruthy();

    scrollWidth = 200;
    fireEvent(window, new Event("resize"));
    expect(queryByRole("button", { name: "이전 캐릭터 탭 보기" })).toBeNull();
    expect(queryByRole("button", { name: "다음 캐릭터 탭 보기" })).toBeNull();
  });

  it("후반 탭 선택으로 LRU 순서가 바뀌면 새 활성 탭이 보이도록 왼쪽으로 돌아간다", () => {
    seedThreeTabs();
    const { container, getAllByRole } = render(<AgentTabStrip />);
    const viewport = container.querySelector(".agent-tab-scroll-viewport") as HTMLElement;
    Object.defineProperty(viewport, "scrollLeft", {
      configurable: true,
      value: 180,
      writable: true,
    });

    fireEvent.click(getAllByRole("tab")[2]);

    expect(useAppStore.getState().activeTerminalAgentId).toBe("a3");
    expect(viewport.scrollLeft).toBe(0);
  });
});

describe("썸네일 폴백의 archetype 반영", () => {
  it("non-human archetype 프로필의 폴백 프리뷰는 해당 archetype으로 생성된다", () => {
    const s = useAppStore.getState();
    s.addAgent({ ...mkProfile("a1"), archetype: "orc" });
    s.openTerminal("a1");

    render(<AgentTabStrip />);

    // 월드(characterFactory.createCharacterAssets)와 동일하게
    // resolveArchetype(profile.archetype, seed) 결과가 전달되어야 한다.
    expect(generateSpritePreview).toHaveBeenCalledWith(
      "a1",
      6,
      undefined,
      undefined,
      "orc",
      undefined, // colors(오버라이드 없음)
    );
  });

  it("archetype 미지정 프로필은 human으로 폴백된다", () => {
    const s = useAppStore.getState();
    s.addAgent(mkProfile("a1"));
    s.openTerminal("a1");

    render(<AgentTabStrip />);

    expect(generateSpritePreview).toHaveBeenCalledWith(
      "a1",
      6,
      undefined,
      undefined,
      "human",
      undefined, // colors(오버라이드 없음)
    );
  });
});

describe("click switching", () => {
  it("clicking a tab makes it active without touching the others", () => {
    seedThreeTabs();
    const { getAllByRole } = render(<AgentTabStrip />);

    fireEvent.click(getAllByRole("tab")[2]); // "Agent a3"

    expect(useAppStore.getState().activeTerminalAgentId).toBe("a3");
  });

  it("the close (X) button closes the overlay", () => {
    seedThreeTabs();
    const { getByRole } = render(<AgentTabStrip />);

    fireEvent.click(getByRole("button", { name: /close/i }));

    expect(useAppStore.getState().activeTerminalAgentId).toBeNull();
  });
});

describe("keyboard routing while the overlay is open", () => {
  it("Cmd+2 / Ctrl+2 switches to the 2nd tab", () => {
    seedThreeTabs();
    render(<AgentTabStrip />);

    fireEvent.keyDown(window, { key: "2", metaKey: true });
    expect(useAppStore.getState().activeTerminalAgentId).toBe("a2");

    act(() => useAppStore.getState().openTerminal("a1")); // reset
    fireEvent.keyDown(window, { key: "2", ctrlKey: true });
    expect(useAppStore.getState().activeTerminalAgentId).toBe("a2");
  });

  it("a digit beyond the tab count is a no-op (no crash, no state change)", () => {
    seedThreeTabs();
    render(<AgentTabStrip />);

    fireEvent.keyDown(window, { key: "9", metaKey: true });
    expect(useAppStore.getState().activeTerminalAgentId).toBe("a1");
  });

  it("Cmd+W / Ctrl+W closes the overlay and prevents the default browser action", () => {
    seedThreeTabs();
    render(<AgentTabStrip />);

    const event = new KeyboardEvent("keydown", { key: "w", metaKey: true, cancelable: true });
    act(() => {
      window.dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(true);
    expect(useAppStore.getState().activeTerminalAgentId).toBeNull();
  });

  it("digit shortcuts also preventDefault (so the OS/browser doesn't switch its own tabs)", () => {
    seedThreeTabs();
    render(<AgentTabStrip />);

    const event = new KeyboardEvent("keydown", { key: "2", metaKey: true, cancelable: true });
    act(() => {
      window.dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(true);
  });

  it("Escape is left untouched: no preventDefault, and it does not close the overlay", () => {
    seedThreeTabs();
    render(<AgentTabStrip />);

    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    act(() => {
      window.dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(false);
    expect(useAppStore.getState().activeTerminalAgentId).toBe("a1"); // unchanged, overlay still open
  });

  it("a bare digit (no Cmd/Ctrl) does nothing — it's plain terminal input", () => {
    seedThreeTabs();
    render(<AgentTabStrip />);

    fireEvent.keyDown(window, { key: "2" });
    expect(useAppStore.getState().activeTerminalAgentId).toBe("a1");
  });
});

describe("뷰 모드 토글 버튼/단축키(이슈 #69)", () => {
  it("토글 버튼 클릭은 windowed↔filled 로 돈다", () => {
    seedThreeTabs();
    const { container } = render(<AgentTabStrip />);
    const btn = container.querySelector(".agent-tab-strip-viewmode") as HTMLElement;
    expect(useAppStore.getState().terminalViewMode).toBe("windowed");

    fireEvent.click(btn);
    expect(useAppStore.getState().terminalViewMode).toBe("filled");

    fireEvent.click(btn);
    expect(useAppStore.getState().terminalViewMode).toBe("windowed");
  });

  it("버튼 클래스가 현재 모드를 반영한다(시각 구분)", () => {
    seedThreeTabs();
    const { container } = render(<AgentTabStrip />);
    const btn = container.querySelector(".agent-tab-strip-viewmode") as HTMLElement;
    expect(btn.className).toContain("mode-windowed");

    act(() => useAppStore.getState().setTerminalViewMode("filled"));
    expect(btn.className).toContain("mode-filled");
  });

  it("꽉 채우기 단축키(OS 관례)가 windowed ↔ filled 를 토글하고 preventDefault 한다", () => {
    seedThreeTabs();
    render(<AgentTabStrip />);
    // 컴포넌트와 동일한 관례로 현재 환경의 단축키를 만든다: mac=Ctrl+Cmd+F, 그 외=F11.
    const isMac = /mac/i.test(navigator.platform || navigator.userAgent || "");
    const opts = isMac
      ? { key: "f", ctrlKey: true, metaKey: true, cancelable: true }
      : { key: "F11", cancelable: true };

    const e1 = new KeyboardEvent("keydown", opts);
    act(() => void window.dispatchEvent(e1));
    expect(e1.defaultPrevented).toBe(true);
    expect(useAppStore.getState().terminalViewMode).toBe("filled");

    const e2 = new KeyboardEvent("keydown", opts);
    act(() => void window.dispatchEvent(e2));
    expect(useAppStore.getState().terminalViewMode).toBe("windowed");
  });
});

describe("포스트잇 토글 버튼(이슈 #79)", () => {
  it("헤더 버튼 클릭이 위젯 열림 상태를 토글한다", () => {
    seedThreeTabs();
    const { container } = render(<AgentTabStrip />);
    const btn = container.querySelector(".agent-tab-strip-memo") as HTMLElement;
    expect(useMemoStore.getState().visible).toBe(false);

    fireEvent.click(btn);
    expect(useMemoStore.getState().visible).toBe(true);

    fireEvent.click(btn);
    expect(useMemoStore.getState().visible).toBe(false);
  });

  it("켜진 상태가 클래스/aria-pressed로 드러난다", () => {
    seedThreeTabs();
    const { container } = render(<AgentTabStrip />);
    const btn = container.querySelector(".agent-tab-strip-memo") as HTMLElement;
    expect(btn.className).not.toContain("agent-tab-strip-memo-on");
    expect(btn.getAttribute("aria-pressed")).toBe("false");

    act(() => useMemoStore.getState().setVisible(true));

    expect(btn.className).toContain("agent-tab-strip-memo-on");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("keyboard routing while the overlay is closed", () => {
  it("shortcuts are inert when there is no active terminal", () => {
    seedThreeTabs();
    useAppStore.getState().closeTerminal();
    render(<AgentTabStrip />);

    fireEvent.keyDown(window, { key: "2", metaKey: true });
    fireEvent.keyDown(window, { key: "w", metaKey: true });

    expect(useAppStore.getState().activeTerminalAgentId).toBeNull();
  });
});

describe("cleanup", () => {
  it("removes its keydown listener on unmount (no leaks across mounts)", () => {
    seedThreeTabs();
    const { unmount } = render(<AgentTabStrip />);
    unmount();

    // After unmount, shortcuts must not fire (would throw/act-warn on state
    // updates outside React if the listener leaked, and more importantly
    // must not flip state).
    fireEvent.keyDown(window, { key: "w", metaKey: true });
    expect(useAppStore.getState().activeTerminalAgentId).toBe("a1");
  });
});

describe("탭 툴팁(이슈 #44 T2)", () => {
  it("라벨이 있고 세션이 live면 title에 '목표\\n실황' 두 줄을 붙인다", () => {
    seedThreeTabs(); // addAgent가 세션을 starting으로 시드 → live
    useAppStore.setState({
      taskLabels: {
        a1: { sessionId: "s1", goal: "버그 수정", latestAssistantText: "원인 좁히는 중" },
      },
    });
    const { getAllByRole } = render(<AgentTabStrip />);
    expect(getAllByRole("tab")[0].getAttribute("title")).toBe("버그 수정\n원인 좁히는 중");
  });

  it("세션이 live가 아니면 실황을 빼고 title은 목표(line1)만", () => {
    seedThreeTabs();
    useAppStore.getState().setSessionState({ agentId: "a1", status: "exited" });
    useAppStore.setState({
      taskLabels: {
        a1: { sessionId: "s1", goal: "버그 수정", latestAssistantText: "원인 좁히는 중" },
      },
    });
    const { getAllByRole } = render(<AgentTabStrip />);
    expect(getAllByRole("tab")[0].getAttribute("title")).toBe("버그 수정");
  });

  it("라벨이 없는 탭은 title 속성이 없다", () => {
    seedThreeTabs(); // mkProfile은 cwd·라벨 미설정
    const { getAllByRole } = render(<AgentTabStrip />);
    expect(getAllByRole("tab")[0].getAttribute("title")).toBeNull();
  });
});

/** 세션 시작 폴더를 심는다(캐릭터에는 작업 폴더가 없다). */
function withSessionDir(agentId: string, cwd: string) {
  useAppStore.setState((st) => ({
    sessions: {
      ...st.sessions,
      [agentId]: { ...(st.sessions[agentId] ?? { agentId, status: "running", cols: 80, rows: 24, lastActivityAt: 0 }), cwd },
    },
  }));
}

describe("탭 우클릭 컨텍스트 메뉴", () => {
  it("실행 레시피가 꺼져 있으면 '실행…' 항목 자체가 없다", () => {
    const s = useAppStore.getState();
    s.addAgent(mkProfile("a1"));
    s.openTerminal("a1");
    withSessionDir("a1", "/Users/me/proj");
    const { getAllByRole, queryByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]);
    expect(queryByRole("menuitem", { name: "실행…" })).toBeNull();
  });

  it("실행 레시피가 켜져 있으면 세션 시작 폴더의 팔레트를 연다", () => {
    const s = useAppStore.getState();
    s.addAgent(mkProfile("a1"));
    s.openTerminal("a1");
    withSessionDir("a1", "/Users/me/proj");
    useAppStore.setState({
      appSettings: { ...useAppStore.getState().appSettings, runRecipesEnabled: true },
    });
    const { getAllByRole, getByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]);
    fireEvent.click(getByRole("menuitem", { name: "실행…" }));

    expect(useRunStore.getState().palette).toEqual({ root: "/Users/me/proj", agentId: "a1" });
  });

  it("탭을 우클릭하면 메뉴가 뜨고 '프로필 편집' 선택 시 편집 모달을 열고 메뉴는 닫힌다", () => {
    seedThreeTabs();
    const { getAllByRole, getByRole, queryByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]); // "Agent a1"
    fireEvent.click(getByRole("menuitem", { name: "프로필 편집" }));

    expect(useAppStore.getState().modal).toEqual({
      kind: "profile-edit",
      agentId: "a1",
    });
    // 선택 후 메뉴는 닫힌다.
    expect(queryByRole("menu")).toBeNull();
  });

  it("메뉴 밖 mousedown으로 메뉴가 닫힌다", () => {
    seedThreeTabs();
    const { getAllByRole, getByRole, queryByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]);
    expect(getByRole("menu")).toBeTruthy();

    fireEvent.mouseDown(document.body);
    expect(queryByRole("menu")).toBeNull();
  });

  it("'캐릭터 삭제' 선택 시 confirm-delete 모달을 열고 메뉴는 닫힌다", () => {
    seedThreeTabs();
    const { getAllByRole, getByRole, queryByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]); // "Agent a1"
    fireEvent.click(getByRole("menuitem", { name: "캐릭터 삭제" }));

    expect(useAppStore.getState().modal).toEqual({
      kind: "confirm-delete",
      agentId: "a1",
    });
    expect(queryByRole("menu")).toBeNull();
  });

  it("'터미널 재시작'이 첫 항목으로 보이고 선택 시 confirm-restart 모달을 열고 메뉴는 닫힌다", () => {
    seedThreeTabs();
    const { getAllByRole, getByRole, queryByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]); // "Agent a1"
    const items = getAllByRole("menuitem");
    expect(items[0].textContent).toContain("터미널 재시작");

    fireEvent.click(getByRole("menuitem", { name: "터미널 재시작" }));

    expect(useAppStore.getState().modal).toEqual({
      kind: "confirm-restart",
      agentId: "a1",
    });
    expect(queryByRole("menu")).toBeNull();
  });

  it("시작 폴더가 있는 세션: 'VS Code로 열기' 선택 시 해당 경로로 openFolderInEditor를 호출하고 메뉴는 닫힌다", () => {
    const s = useAppStore.getState();
    s.addAgent(mkProfile("a1"));
    s.openTerminal("a1");
    withSessionDir("a1", "/Users/me/proj");
    const { getAllByRole, getByRole, queryByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]);
    fireEvent.click(getByRole("menuitem", { name: "VS Code로 열기" }));

    expect(openFolderInEditor).toHaveBeenCalledWith("/Users/me/proj", "vscode");
    expect(queryByRole("menu")).toBeNull();
  });

  it("현재 세션 cwd가 세션 시작 폴더와 다르면 'VS Code로 열기'는 현재 폴더를 연다", () => {
    const s = useAppStore.getState();
    s.addAgent(mkProfile("a1"));
    s.openTerminal("a1");
    withSessionDir("a1", "/Users/me/start");
    useAppStore.setState({ taskLabels: { a1: { sessionId: "s1", cwd: "/Users/me/current" } } });
    const { getAllByRole, getByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]);
    fireEvent.click(getByRole("menuitem", { name: "VS Code로 열기" }));

    expect(openFolderInEditor).toHaveBeenCalledWith("/Users/me/current", "vscode");
  });

  it("시스템 탐색기는 세션 시작 폴더를, Sublime Text는 현재 세션 폴더를 연다", () => {
    const s = useAppStore.getState();
    s.addAgent(mkProfile("a1"));
    s.openTerminal("a1");
    withSessionDir("a1", "/start");
    useAppStore.setState({
      appSettings: { ...s.appSettings, workdirViewer: "system", folderEditor: "sublime" },
      taskLabels: { a1: { sessionId: "s1", cwd: "/current" } },
    });
    const { getByRole } = render(<AgentTabStrip />);
    fireEvent.contextMenu(getByRole("tab"));
    fireEvent.click(getByRole("menuitem", { name: "작업 폴더 보기" }));
    expect(openInFileManager).toHaveBeenCalledWith("/start");
    fireEvent.contextMenu(getByRole("tab"));
    fireEvent.click(getByRole("menuitem", { name: "Sublime Text로 열기" }));
    expect(openFolderInEditor).toHaveBeenCalledWith("/current", "sublime");
  });

  it("시작 폴더가 없어도 현재 세션 cwd가 있으면 'VS Code로 열기'가 활성화된다", () => {
    const s = useAppStore.getState();
    s.addAgent(mkProfile("a1"));
    s.openTerminal("a1");
    useAppStore.setState({ taskLabels: { a1: { sessionId: "s1", cwd: "/Users/me/current" } } });
    const { getAllByRole, getByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]);
    const item = getByRole("menuitem", { name: "VS Code로 열기" });
    expect(item).toHaveProperty("disabled", false);
    fireEvent.click(item);
    expect(openFolderInEditor).toHaveBeenCalledWith("/Users/me/current", "vscode");
  });

  it("시작 폴더도 라벨 cwd도 없으면 'VS Code로 열기'가 비활성화되고 클릭해도 호출되지 않는다", () => {
    seedThreeTabs(); // mkProfile은 cwd 미설정
    const { getAllByRole, getByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]);
    const item = getByRole("menuitem", { name: "VS Code로 열기" });
    expect(item).toHaveProperty("disabled", true);

    fireEvent.click(item);
    expect(openFolderInEditor).not.toHaveBeenCalled();
  });

  it("터미널이 있으면 '셸 출력을 에디터로 보기' 선택 시 이름+버퍼로 exportTerminalOutput을 호출한다", () => {
    terminalRegistryHas.mockReturnValue(true);
    terminalRegistryGetPlainText.mockReturnValue("buffer text\n");
    seedThreeTabs();
    const { getAllByRole, getByRole, queryByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]); // "Agent a1"
    fireEvent.click(getByRole("menuitem", { name: "셸 출력을 에디터로 보기" }));

    expect(terminalRegistryGetPlainText).toHaveBeenCalledWith("a1");
    expect(exportTerminalOutput).toHaveBeenCalledWith("Agent a1", "buffer text\n");
    expect(queryByRole("menu")).toBeNull();
  });

  it("터미널이 없으면 '셸 출력을 에디터로 보기'가 비활성화되고 클릭해도 호출되지 않는다", () => {
    terminalRegistryHas.mockReturnValue(false);
    seedThreeTabs();
    const { getAllByRole, getByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]);
    const item = getByRole("menuitem", { name: "셸 출력을 에디터로 보기" });
    expect(item).toHaveProperty("disabled", true);

    fireEvent.click(item);
    expect(exportTerminalOutput).not.toHaveBeenCalled();
  });

  it("메뉴에 '터미널 종료'·'퇴근' 항목은 없다(세션은 재시작만 한다)", () => {
    seedThreeTabs();
    const { getAllByRole, queryByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]);
    const items = getAllByRole("menuitem");
    expect(items[0].textContent).toContain("터미널 재시작");
    expect(items[1].textContent).toContain("이전 세션 이어하기");
    expect(queryByRole("menuitem", { name: "터미널 종료" })).toBeNull();
    expect(queryByRole("menuitem", { name: "퇴근" })).toBeNull();
  });

  it("이어하기 후보가 없으면 '이전 세션 이어하기'가 비활성화된다", async () => {
    seedThreeTabs(); // 기본 mock: 빈 목록
    const { getAllByRole, findByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]);
    // 조회 프라미스가 해소된 뒤에도 후보가 없으므로 계속 비활성.
    const item = await findByRole("menuitem", { name: "이전 세션 이어하기" });
    expect(item).toHaveProperty("disabled", true);
  });

  it("이어하기 후보가 있으면 항목이 활성화되고 선택 시 confirm-resume 모달을 sessionId와 함께 연다", async () => {
    seedThreeTabs();
    listClaudeResumeSessions.mockResolvedValue({
      a1: { sessionId: "2f8c1a20-abcd", cwd: "/work/a1", updatedAt: 1 },
    });
    const { getAllByRole, findByRole, queryByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]); // "Agent a1"
    // 조회 결과 반영을 기다렸다가(리렌더) 활성화된 항목을 클릭.
    const item = await findByRole("menuitem", { name: "이전 세션 이어하기" });
    expect(item).toHaveProperty("disabled", false);

    fireEvent.click(item);

    expect(useAppStore.getState().modal).toEqual({
      kind: "confirm-resume",
      agentId: "a1",
      sessionId: "2f8c1a20-abcd",
      cwd: "/work/a1",
    });
    expect(queryByRole("menu")).toBeNull();
  });

  it("메뉴를 다시 열면 이전 조회 결과가 비워지고, 조회 실패 시 비활성으로 남는다", async () => {
    seedThreeTabs();
    listClaudeResumeSessions.mockResolvedValueOnce({
      a1: { sessionId: "2f8c1a20-abcd", cwd: "/work/a1", updatedAt: 1 },
    });
    const { getAllByRole, findByRole, getByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]);
    const enabled = await findByRole("menuitem", { name: "이전 세션 이어하기" });
    expect(enabled).toHaveProperty("disabled", false);

    // 두 번째 열기: 조회가 거부되면 낡은 엔트리(2f8c1a20-abcd)가 남아
    // 활성화되면 안 된다 — 열 때 비워지고 실패 후에도 비활성 유지.
    listClaudeResumeSessions.mockRejectedValueOnce(new Error("ipc down"));
    fireEvent.contextMenu(getAllByRole("tab")[0]);
    const item = getByRole("menuitem", { name: "이전 세션 이어하기" });
    expect(item).toHaveProperty("disabled", true);
    await Promise.resolve(); // 거부 settle
    await Promise.resolve();
    expect(
      getByRole("menuitem", { name: "이전 세션 이어하기" })
    ).toHaveProperty("disabled", true);
  });

  it("메뉴를 연달아 열면 늦게 도착한 이전 조회 응답은 무시된다", async () => {
    seedThreeTabs();
    let resolveFirst!: (v: Record<string, unknown>) => void;
    const first = new Promise<Record<string, unknown>>((r) => {
      resolveFirst = r;
    });
    listClaudeResumeSessions
      .mockReturnValueOnce(first) // 첫 열기: 응답 지연
      .mockResolvedValueOnce({}); // 두 번째 열기: 빈 목록(최신)
    const { getAllByRole, findByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]); // 조회 1 (pending)
    fireEvent.contextMenu(getAllByRole("tab")[0]); // 조회 2 → 빈 목록
    const item = await findByRole("menuitem", { name: "이전 세션 이어하기" });
    expect(item).toHaveProperty("disabled", true);

    // 뒤늦게 도착한 조회 1 응답(낡은 ID)은 세대 가드에 걸려 무시돼야 한다.
    resolveFirst({
      a1: { sessionId: "0ld5e551-0000", cwd: "/work/a1", updatedAt: 1 },
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(
      (await findByRole("menuitem", { name: "이전 세션 이어하기" }))
    ).toHaveProperty("disabled", true);
  });

  it("'포스트잇 열기'는 위젯을 켠다(활성 탭이면 탭 전환 없음)", () => {
    seedThreeTabs(); // active = a1
    const { getAllByRole, getByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]); // "Agent a1" = 활성
    fireEvent.click(getByRole("menuitem", { name: "포스트잇 열기" }));

    expect(useMemoStore.getState().visible).toBe(true);
    expect(useAppStore.getState().activeTerminalAgentId).toBe("a1");
  });

  it("비활성 탭에서 '포스트잇 열기'는 그 탭으로 전환한 뒤 위젯을 켠다", () => {
    seedThreeTabs(); // active = a1
    const { getAllByRole, getByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[1]); // "Agent a2" = 비활성
    fireEvent.click(getByRole("menuitem", { name: "포스트잇 열기" }));

    expect(useAppStore.getState().activeTerminalAgentId).toBe("a2");
    expect(useMemoStore.getState().visible).toBe(true);
  });

  it("이미 켜진 상태에서 활성 탭의 항목은 '포스트잇 닫기'로 바뀌고 끈다", () => {
    seedThreeTabs();
    act(() => useMemoStore.getState().setVisible(true));
    const { getAllByRole, getByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[0]);
    fireEvent.click(getByRole("menuitem", { name: "포스트잇 닫기" }));

    expect(useMemoStore.getState().visible).toBe(false);
  });

  it("'메모 아카이브' 선택 시 그 캐릭터의 아카이브를 연다", async () => {
    seedThreeTabs();
    const { getAllByRole, getByRole } = render(<AgentTabStrip />);

    fireEvent.contextMenu(getAllByRole("tab")[1]); // "Agent a2"
    fireEvent.click(getByRole("menuitem", { name: "메모 아카이브" }));

    await vi.waitFor(() =>
      expect(useMemoStore.getState().archive).toEqual({
        agentId: "a2",
        agentName: "Agent a2",
      })
    );
    expect(listMemoArchive).toHaveBeenCalledWith("a2");
  });
});

describe("태스크 대화 탭", () => {
  function seedChat(status: "running" | "exited" = "running") {
    seedThreeTabs();
    useWorkItemStore.setState({
      items: [{ id: "t1", title: "Fix parser", body: "", status: "in_progress", order: 0, sessionIds: [], createdAt: 0, updatedAt: 0 }],
    });
    useTaskChatStore.setState({
      chats: { "task-chat-t1": { agentId: "task-chat-t1", taskId: "t1", title: "Old title", cwd: "/repo", sessionId: "c1", status, openedAt: 0, viewedAt: 0 } },
      order: ["task-chat-t1"],
    });
  }

  it("캐릭터 탭 뒤에 말풍선·태스크 표시 제목으로 그리고, 툴팁에 ID와 폴더를 보인다", () => {
    seedChat();
    const { getAllByRole, container } = render(<AgentTabStrip />);
    expect(getAllByRole("tab").map((t) => t.textContent)).toEqual(["Agent a1", "Agent a2", "Agent a3", "💬Fix parser"]);
    const tab = container.querySelector(".agent-tab-chat")!;
    expect(tab.getAttribute("title")).toContain("t1");
    expect(tab.getAttribute("title")).toContain("/repo");
    // 캐릭터 탭 순서(TopBar 대상 등)에는 들어가지 않는다.
    fireEvent.click(getAllByRole("tab")[3]);
    expect(useAppStore.getState().activeTerminalAgentId).toBe("task-chat-t1");
    expect(useAppStore.getState().recentAgentIds).toEqual(["a1", "a2", "a3"]);
  });

  it("대화 탭이 활성이면 포스트잇 버튼을 숨기고 문서 버튼은 대화 폴더로 연다", () => {
    seedChat();
    useAppStore.getState().openTerminal("task-chat-t1");
    const { container, getByText } = render(<AgentTabStrip />);
    expect(container.querySelector(".agent-tab-strip-memo")).toBeNull();
    expect((getByText("문서") as HTMLButtonElement).disabled).toBe(false);
  });

  it("CLI가 살아 있으면 ×가 확인창을 띄우고, 우클릭 메뉴에는 캐릭터 전용 항목이 없다", () => {
    seedChat();
    const { getByLabelText, container, queryByText } = render(<AgentTabStrip />);
    fireEvent.click(getByLabelText("대화 끝내기"));
    expect(useAppStore.getState().modal).toEqual({ kind: "confirm-close-task-chat", agentId: "task-chat-t1" });
    fireEvent.contextMenu(container.querySelector(".agent-tab-chat")!);
    expect(queryByText("퇴근")).toBeNull();
    expect(queryByText("일기 보기")).toBeNull();
    expect(queryByText("셸 출력을 에디터로 보기")).not.toBeNull();
  });

  it("끝난 대화는 확인 없이 닫는다", () => {
    seedChat("exited");
    const { getByLabelText } = render(<AgentTabStrip />);
    fireEvent.click(getByLabelText("대화 끝내기"));
    expect(useAppStore.getState().modal).toEqual({ kind: "none" });
    expect(useTaskChatStore.getState().order).toEqual([]);
  });

  it("Cmd+숫자는 캐릭터 탭 다음 번호로 대화 탭에 간다", () => {
    seedChat();
    render(<AgentTabStrip />);
    fireEvent.keyDown(window, { key: "4", metaKey: true });
    expect(useAppStore.getState().activeTerminalAgentId).toBe("task-chat-t1");
  });
});

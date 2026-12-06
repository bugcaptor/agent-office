// @vitest-environment jsdom
//
// src/renderer/layout/__tests__/TopBar.test.tsx
//
// TopBar는 카운트 표시 + "터미널 다시 열기" 진입점이다. 클릭 라우팅은
// NotificationTicker와 동일하게 `officeBus.emitAgentClicked`를 통과해야
// 하므로(세션 재생성 + openTerminal + 백엔드 알림 클리어 묶음 —
// sessionBridge.test.ts에서 검증됨) 브리지를 모킹해 라우팅만 확인한다.
//
// Coverage:
// - 카운트 표시(agents / running / pending).
// - 클릭 → emitAgentClicked(최근 탭 recentAgentIds[0]).
// - 최근 탭이 없으면 agentOrder[0]으로 폴백.
// - 에이전트가 없으면 비활성(disabled) + 클릭 no-op.
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/appStore";
import { useRepoTerminalStore } from "../../repoTerminal/repoTerminalStore";
import { useMachineShellStore } from "../../machineShell/machineShellStore";
import type { AgentProfile } from "../../store/types";

const emitAgentClicked = vi.fn();

vi.mock("../../ipc/sessionBridge", () => ({
  officeBus: {
    emitAgentClicked: (...args: unknown[]) => emitAgentClicked(...args),
  },
}));

const { TopBar } = await import("../TopBar");

function mkProfile(id: string, name?: string): AgentProfile {
  return {
    id,
    name: name ?? `Agent ${id}`,
    role: "eng",
    seed: id,
    createdAt: Date.now(),
    deskIndex: 0,
  };
}

const initialState = useAppStore.getState();

beforeEach(() => {
  useAppStore.setState(initialState, true);
  useRepoTerminalStore.setState({ sessions: {}, order: [], openingCwds: [], relaunching: [], error: null }, true);
  useMachineShellStore.setState({ sessions: {}, order: [], opening: false }, true);
  emitAgentClicked.mockClear();
});

afterEach(() => cleanup());

/** 터미널 다시 열기 바(옆의 ‘저장소로 시작’ 버튼과 구별). */
const bar0 = (root: HTMLElement) => root.querySelector(".top-bar") as HTMLButtonElement;

describe("repo start button", () => {
  it("opens the repository search", async () => {
    const { useRepoStartPalette } = await import("../../repoRegistry/RepoStartPalette");
    const { container } = render(<TopBar />);
    fireEvent.click(container.querySelector(".top-repo-start")!);
    expect(useRepoStartPalette.getState().open).toBe(true);
    useRepoStartPalette.setState({ open: false });
  });
});

describe("rendering", () => {
  it("shows agent/running/pending counts", () => {
    useAppStore.getState().addAgent(mkProfile("a1"));
    useAppStore.getState().addAgent(mkProfile("a2"));
    useAppStore.getState().setSessionState({ agentId: "a1", status: "running" });
    useAppStore.getState().setSessionState({ agentId: "a2", status: "running" });
    useAppStore.getState().setAgentCli("a1", "claude"); // a2는 셸 프롬프트만 — 세지 않는다

    const { container } = render(<TopBar />);
    const bar = bar0(container);

    expect(bar.textContent).toContain("2 agents");
    expect(bar.textContent).toContain("1 running");
    expect(bar.textContent).toContain("0 pending");
  });
});

describe("click routing", () => {
  it("clicking the bar reopens the most recent terminal via officeBus", () => {
    useAppStore.getState().addAgent(mkProfile("a1"));
    useAppStore.getState().addAgent(mkProfile("a2"));
    useAppStore.getState().openTerminal("a2"); // a2가 최근 탭
    useAppStore.getState().closeTerminal();

    const { container } = render(<TopBar />);
    fireEvent.click(bar0(container));

    expect(emitAgentClicked).toHaveBeenCalledTimes(1);
    expect(emitAgentClicked).toHaveBeenCalledWith("a2");
  });

  it("falls back to the first created agent when no terminal was ever opened", () => {
    useAppStore.getState().addAgent(mkProfile("a1"));
    useAppStore.getState().addAgent(mkProfile("a2"));

    const { container } = render(<TopBar />);
    fireEvent.click(bar0(container));

    expect(emitAgentClicked).toHaveBeenCalledWith("a1");
  });

  it("is disabled and a no-op when there are no agents", () => {
    const { container } = render(<TopBar />);
    const bar = bar0(container);

    expect(bar.disabled).toBe(true);
    fireEvent.click(bar);
    expect(emitAgentClicked).not.toHaveBeenCalled();
  });

  it("reopens an open repo terminal when there are no agents", () => {
    useRepoTerminalStore.setState({
      order: ["repo-term-1"],
      sessions: {
        "repo-term-1": { agentId: "repo-term-1", sessionId: "s1", status: "running", cwd: "/dev/r", label: "r", openedAt: 1, epoch: 0 },
      },
      openingCwds: [],
      relaunching: [],
      error: null,
    });
    const { container } = render(<TopBar />);
    const bar = bar0(container);

    expect(bar.disabled).toBe(false);
    fireEvent.click(bar);
    expect(emitAgentClicked).not.toHaveBeenCalled();
    expect(useAppStore.getState().activeTerminalAgentId).toBe("repo-term-1");
  });
});

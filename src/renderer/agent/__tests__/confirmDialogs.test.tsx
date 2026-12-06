// @vitest-environment jsdom
//
// src/renderer/agent/__tests__/confirmDialogs.test.tsx
//
// 확인(confirm-*) 모달 TDD. 예전엔 파일 6개가 거의 같은 테스트를 복붙하고
// 있었다 — 공통 껍데기(self-gate / 이름 표시 / 확인·취소 / backdrop 클릭 /
// 경고 문단 마크업)는 표 기반으로 한 번에 돌리고, 종류별로 진짜 다른 동작
// (resume의 sessionId, 봇 모드 시작의 상시 경고)만 따로 검증한다.
//
// 오케스트레이터(deleteAgent/restartAgentSession/...)는 모듈 목으로 대체해
// 다이얼로그의 배선만 본다(실제 PTY/스토어/xterm 정리는 각 오케스트레이터
// 테스트가 담당).
import type { ReactElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/appStore";
import type { AgentProfile, ModalState } from "../../store/types";

const deleteAgent = vi.fn().mockResolvedValue(undefined);
const restartAgentSession = vi.fn().mockResolvedValue(undefined);
const resumeAgentSession = vi.fn().mockResolvedValue(undefined);

vi.mock("../deleteAgent", () => ({
  deleteAgent: (...args: unknown[]) => deleteAgent(...args),
}));
// 워크트리 남은 작업 확인은 이 테스트의 관심 밖이다 — 늘 진행으로 둔다.
vi.mock("../../repoRegistry/worktreeLeftoverStore", () => ({ confirmLeavingWorktree: vi.fn(async () => true) }));
vi.mock("../restartAgentSession", () => ({
  restartAgentSession: (...args: unknown[]) => restartAgentSession(...args),
}));
vi.mock("../resumeAgentSession", () => ({
  resumeAgentSession: (...args: unknown[]) => resumeAgentSession(...args),
}));
const {
  ConfirmDeleteDialog,
  ConfirmRestartDialog,
  ConfirmResumeDialog,
} = await import("../confirmDialogs");

function mkProfile(id: string, name: string): AgentProfile {
  return {
    id,
    name,
    role: "eng",
    seed: id,
    createdAt: Date.now(),
    deskIndex: 0,
  };
}

const initialState = useAppStore.getState();
const allActions = [
  deleteAgent,
  restartAgentSession,
  resumeAgentSession,
];

beforeEach(() => {
  useAppStore.setState(initialState, true);
  allActions.forEach((fn) => fn.mockClear());
});

afterEach(() => cleanup());

interface Spec {
  /** 컴포넌트 이름(테스트 라벨). */
  label: string;
  Comp: () => ReactElement | null;
  /** `confirm-<slug>-dialog` / `-warning` 클래스 어근. */
  slug: string;
  /** 이 다이얼로그를 여는 모달 상태. */
  modal: ModalState;
  /** 이 다이얼로그가 반응하면 안 되는 다른 종류의 모달 상태. */
  otherModal: ModalState;
  confirmLabel: string;
  /** 확인 시 호출돼야 하는 목. */
  action: ReturnType<typeof vi.fn>;
  /** 확인 시 넘어가야 하는 인자. */
  args: unknown[];
  /** 경고 문단 문구. */
  warning: RegExp;
  /** true면 세션이 안 돌아도 경고를 항상 띄운다(전체 퇴근 / 봇 모드 시작). */
  alwaysWarns: boolean;
  /** 대상 캐릭터 이름을 본문에 표시하는가(전체 퇴근은 아님). */
  showsName: boolean;
}

const specs: Spec[] = [
  {
    label: "ConfirmDeleteDialog",
    Comp: ConfirmDeleteDialog,
    slug: "delete",
    modal: { kind: "confirm-delete", agentId: "a1" },
    otherModal: { kind: "confirm-restart", agentId: "a1" },
    confirmLabel: "삭제",
    action: deleteAgent,
    args: ["a1"],
    warning: /실행 중인 세션이 종료됩니다/,
    alwaysWarns: false,
    showsName: true,
  },
  {
    label: "ConfirmRestartDialog",
    Comp: ConfirmRestartDialog,
    slug: "restart",
    modal: { kind: "confirm-restart", agentId: "a1" },
    otherModal: { kind: "confirm-delete", agentId: "a1" },
    confirmLabel: "재시작",
    action: restartAgentSession,
    // 세션이 없으면 시작 폴더도 없어 홈에서 연다.
    args: ["a1", undefined],
    warning: /실행 중인 세션이 종료되고 스크롤백이 지워집니다/,
    alwaysWarns: false,
    showsName: true,
  },
  {
    label: "ConfirmResumeDialog",
    Comp: ConfirmResumeDialog,
    slug: "resume",
    modal: { kind: "confirm-resume", agentId: "a1", sessionId: "abc-123" },
    otherModal: { kind: "confirm-restart", agentId: "a1" },
    confirmLabel: "이어하기",
    action: resumeAgentSession,
    args: ["a1", "abc-123", undefined],
    warning: /실행 중인 세션이 종료되고 스크롤백이 지워집니다/,
    alwaysWarns: false,
    showsName: true,
  },
];

describe.each(specs)("$label", (spec: Spec) => {
  const { Comp } = spec;

  function open(status?: "running" | "exited") {
    const s = useAppStore.getState();
    s.addAgent(mkProfile("a1", "코난")); // addAgent 직후 세션 status: starting
    if (status) s.setSessionState({ agentId: "a1", status });
    s.openModal(spec.modal);
  }

  it("해당 modal kind가 아니면 아무것도 렌더하지 않는다", () => {
    const { container } = render(<Comp />);
    expect(container.firstChild).toBeNull();
  });

  it("다른 종류의 모달이 열려 있어도 렌더하지 않는다", () => {
    const s = useAppStore.getState();
    s.addAgent(mkProfile("a1", "코난"));
    s.openModal(spec.otherModal);

    const { container } = render(<Comp />);
    expect(container.firstChild).toBeNull();
  });

  it("본문이 확인 대상을 알려준다", () => {
    open();
    render(<Comp />);
    // 개별 대상이 있는 다이얼로그는 이름을, 전체 퇴근은 근무 중 인원 수를 쓴다.
    if (spec.showsName) expect(screen.getByText("코난")).toBeTruthy();
    else expect(screen.getByText(/근무 중인 캐릭터 1명/)).toBeTruthy();
  });

  it("세션이 실행 중이면 경고를 표시한다 (running)", () => {
    open("running");
    render(<Comp />);
    expect(screen.getByText(spec.warning)).toBeTruthy();
  });

  it(
    spec.alwaysWarns
      ? "세션이 종료(exited) 상태여도 경고를 표시한다"
      : "세션이 종료(exited) 상태면 경고를 표시하지 않는다",
    () => {
      open("exited");
      render(<Comp />);
      if (spec.alwaysWarns) expect(screen.getByText(spec.warning)).toBeTruthy();
      else expect(screen.queryByText(spec.warning)).toBeNull();
    }
  );

  it("경고 문단은 종류별 클래스와 --accent-warn 토큰을 쓴다", () => {
    open("running");
    const { container } = render(<Comp />);

    const warn = container.querySelector(`.confirm-${spec.slug}-warning`);
    expect(warn).not.toBeNull();
    // 하드코딩 색(#e0574a)이 아니라 테마 토큰이어야 한다.
    expect((warn as HTMLElement).getAttribute("style")).toContain("var(--accent-warn)");
  });

  it("패널은 종류별 클래스를 단다", () => {
    open();
    const { container } = render(<Comp />);
    expect(container.querySelector(`.pixel-panel.confirm-${spec.slug}-dialog`)).not.toBeNull();
  });

  it("확인 시 액션을 호출하고 모달을 닫는다", async () => {
    open();
    render(<Comp />);
    fireEvent.click(screen.getByRole("button", { name: spec.confirmLabel }));

    await vi.waitFor(() => expect(spec.action).toHaveBeenCalledWith(...spec.args));
    expect(useAppStore.getState().modal).toEqual({ kind: "none" });
  });

  it("취소 시 액션을 호출하지 않고 모달만 닫는다", () => {
    open();
    render(<Comp />);
    fireEvent.click(screen.getByRole("button", { name: "취소" }));

    expect(spec.action).not.toHaveBeenCalled();
    expect(useAppStore.getState().modal).toEqual({ kind: "none" });
  });

  it("backdrop 왼쪽 클릭으로 닫히고 액션은 실행되지 않는다", () => {
    open();
    const { container } = render(<Comp />);
    const backdrop = container.querySelector(".modal-backdrop")!;

    fireEvent.mouseDown(backdrop, { button: 0 });

    expect(spec.action).not.toHaveBeenCalled();
    expect(useAppStore.getState().modal).toEqual({ kind: "none" });
  });

  it("패널 위 mousedown은 모달을 닫지 않는다", () => {
    open();
    const { container } = render(<Comp />);
    const panel = container.querySelector(".pixel-panel")!;

    fireEvent.mouseDown(panel, { button: 0 });

    expect(useAppStore.getState().modal).toEqual(spec.modal);
  });

  it("backdrop 오른쪽 버튼 mousedown은 모달을 닫지 않는다", () => {
    open();
    const { container } = render(<Comp />);
    const backdrop = container.querySelector(".modal-backdrop")!;

    fireEvent.mouseDown(backdrop, { button: 2 });

    expect(useAppStore.getState().modal).toEqual(spec.modal);
  });
});

// ---- 종류별로 진짜 다른 동작 ----

describe("ConfirmRestartDialog cwd 선택", () => {
  // 캐릭터에는 작업 폴더가 없다: 비교 대상은 이번 세션의 시작 폴더다.
  function openDifferentCwds(startCwd = "/session/start", currentCwd = "/work/current") {
    const s = useAppStore.getState();
    s.addAgent(mkProfile("a1", "코난"));
    useAppStore.setState({
      sessions: { a1: { agentId: "a1", status: "running", cols: 80, rows: 24, lastActivityAt: 0, cwd: startCwd } },
      taskLabels: { a1: { sessionId: "s1", cwd: currentCwd } },
    });
    s.openModal({ kind: "confirm-restart", agentId: "a1" });
  }

  it("다른 현재 cwd면 두 재시작 선택지와 취소를 보여준다(시작 폴더로 저장은 없다)", () => {
    openDifferentCwds();
    const { container } = render(<ConfirmRestartDialog />);

    expect(screen.getByText("현재 폴더: /work/current")).toBeTruthy();
    expect(screen.getByText("세션 시작 폴더: /session/start")).toBeTruthy();
    expect(screen.getByRole("button", { name: "세션 시작 폴더에서 재시작" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "현재 폴더에서 재시작" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "현재 폴더를 시작 폴더로 설정" })).toBeNull();
    expect(container.querySelector(".confirm-restart-cwd-choice")).not.toBeNull();
    expect(container.querySelector(".confirm-restart-cwd-actions")).not.toBeNull();
    expect(container.querySelectorAll(".confirm-restart-cwd-path")).toHaveLength(2);
  });

  it("현재 폴더를 고르면 프로필을 건드리지 않고 그 cwd로 재시작한다", async () => {
    openDifferentCwds();
    render(<ConfirmRestartDialog />);

    fireEvent.click(screen.getByRole("button", { name: "현재 폴더에서 재시작" }));

    expect(useAppStore.getState().agents.a1.cwd).toBeUndefined();
    await vi.waitFor(() => expect(restartAgentSession).toHaveBeenCalledWith("a1", { cwd: "/work/current" }));
    expect(useAppStore.getState().modal).toEqual({ kind: "none" });
  });

  it("세션 시작 폴더를 고르면 그 폴더로 재시작한다", async () => {
    openDifferentCwds();
    render(<ConfirmRestartDialog />);

    fireEvent.click(screen.getByRole("button", { name: "세션 시작 폴더에서 재시작" }));

    await vi.waitFor(() => expect(restartAgentSession).toHaveBeenCalledWith("a1", { cwd: "/session/start" }));
  });

  it("같은 경로의 끝 슬래시 차이는 무시하고 기존 확인만 보인다(시작 폴더에서 재시작)", async () => {
    openDifferentCwds("/Users/codex/dev/proj/", "/Users/codex/dev/proj");
    render(<ConfirmRestartDialog />);

    expect(screen.queryByRole("button", { name: "현재 폴더에서 재시작" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "재시작" }));
    await vi.waitFor(() => expect(restartAgentSession).toHaveBeenCalledWith("a1", { cwd: "/Users/codex/dev/proj/" }));
  });

  it("현재 폴더가 시작 폴더의 하위면 선택지 없이 기존 확인만 보인다", () => {
    openDifferentCwds("/Users/codex/dev/proj", "/Users/codex/dev/proj/packages/app");
    render(<ConfirmRestartDialog />);

    expect(screen.queryByRole("button", { name: "현재 폴더에서 재시작" })).toBeNull();
    expect(screen.getByRole("button", { name: "재시작" })).toBeTruthy();
  });

  it("이름만 겹치는 형제 폴더는 하위로 보지 않고 선택지를 보인다", () => {
    openDifferentCwds("/Users/codex/dev/proj", "/Users/codex/dev/proj2");
    render(<ConfirmRestartDialog />);

    expect(screen.getByRole("button", { name: "현재 폴더에서 재시작" })).toBeTruthy();
  });
});

describe("ConfirmResumeDialog", () => {
  it("확인 시 캡처된 native sessionId와 그 세션의 폴더를 함께 넘긴다", async () => {
    const s = useAppStore.getState();
    s.addAgent(mkProfile("a1", "코난"));
    s.openModal({ kind: "confirm-resume", agentId: "a1", sessionId: "abc-123", cwd: "/work/a1" });

    render(<ConfirmResumeDialog />);
    fireEvent.click(screen.getByRole("button", { name: "이어하기" }));

    await vi.waitFor(() => expect(resumeAgentSession).toHaveBeenCalledWith("a1", "abc-123", "/work/a1"));
  });
});

describe("재시작·이어하기 확인창 터미널 미리보기", () => {
  it("터미널 스냅샷이 있으면 재시작·폴더 선택·이어하기 확인창 모두에 작은 화면을 보여 준다", async () => {
    const { terminalRegistry } = await import("../../terminal/TerminalRegistry");
    const spy = vi.spyOn(terminalRegistry, "captureScreen").mockReturnValue({
      cols: 90,
      rows: 1,
      totalRows: 24,
      bg: "#1a1b26",
      fg: "#c0caf5",
      altBuffer: false,
      empty: false,
      lines: [[{ t: "$ cargo test" }]],
    });
    try {
      const s = useAppStore.getState();
      s.addAgent(mkProfile("a1", "코난"));
      s.setSessionState({ agentId: "a1", status: "running", dir: { cwd: "/start" } });
      s.openModal({ kind: "confirm-restart", agentId: "a1" });
      const r1 = render(<ConfirmRestartDialog />);
      expect(r1.getByText("$ cargo test")).toBeTruthy();
      r1.unmount();

      useAppStore.setState({ taskLabels: { a1: { sessionId: "s1", cwd: "/other" } } });
      const r2 = render(<ConfirmRestartDialog />);
      expect(r2.getByText("$ cargo test")).toBeTruthy();
      r2.unmount();

      s.openModal({ kind: "confirm-resume", agentId: "a1", sessionId: "s-prev" });
      const r3 = render(<ConfirmResumeDialog />);
      expect(r3.getByText("$ cargo test")).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });
});

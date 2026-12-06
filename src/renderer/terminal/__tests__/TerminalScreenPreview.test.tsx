// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalScreenSnapshot } from "@shared/types";

const { captureScreen, chatViewTerminalScreen } = vi.hoisted(() => ({
  captureScreen: vi.fn<(agentId: string) => TerminalScreenSnapshot | null>(),
  chatViewTerminalScreen: vi.fn<(agentId: string) => Promise<TerminalScreenSnapshot | null>>(),
}));

vi.mock("../TerminalRegistry", () => ({
  terminalRegistry: { captureScreen },
}));
vi.mock("../../ipc/tauriApi", () => ({
  tauriApi: { chatViewTerminalScreen },
}));

const { TerminalScreenPreview } = await import("../TerminalScreenPreview");

const sampleSnap: TerminalScreenSnapshot = {
  cols: 100,
  rows: 2,
  totalRows: 30,
  bg: "#1a1b26",
  fg: "#c0caf5",
  altBuffer: false,
  empty: false,
  lines: [
    [{ t: "$ ", fg: "#9ece6a", b: true }, { t: "git status" }],
    [{ t: "modified: src/app.ts", fg: "#f7768e" }],
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  captureScreen.mockReturnValue(null);
  chatViewTerminalScreen.mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("TerminalScreenPreview", () => {
  it("터미널 인스턴스가 없으면 아무것도 렌더하지 않는다", () => {
    const { container } = render(<TerminalScreenPreview agentId="a1" />);
    expect(container.firstChild).toBeNull();
  });

  it("로컬 터미널의 현재 화면과 색상을 표시한다", () => {
    captureScreen.mockReturnValue(sampleSnap);
    const { container } = render(<TerminalScreenPreview agentId="a1" />);

    expect(screen.getByText("현재 터미널 화면")).toBeTruthy();
    expect(screen.getByText("100×30")).toBeTruthy();
    expect(screen.getByText(/git status/)).toBeTruthy();
    expect(screen.getByText("modified: src/app.ts")).toBeTruthy();
    const pre = container.querySelector(".term-preview-body") as HTMLElement;
    expect(pre.style.backgroundColor).toBe("rgb(26, 27, 38)");
  });

  it("화면이 비어 있으면 빈 화면 안내를 표시한다", () => {
    captureScreen.mockReturnValue({ ...sampleSnap, rows: 0, empty: true, lines: [] });
    render(<TerminalScreenPreview agentId="a1" />);
    expect(screen.getByText("(터미널 화면이 비어 있습니다)")).toBeTruthy();
  });

  it("열려 있는 동안 주기적으로 최신 화면을 반영한다", () => {
    vi.useFakeTimers();
    captureScreen.mockReturnValue(sampleSnap);
    render(<TerminalScreenPreview agentId="a1" />);
    expect(screen.getByText(/git status/)).toBeTruthy();

    captureScreen.mockReturnValue({
      ...sampleSnap,
      lines: [[{ t: "done!" }]],
    });
    act(() => { vi.advanceTimersByTime(1100); });
    expect(screen.getByText("done!")).toBeTruthy();
  });

  it("원격 캐릭터는 chatViewTerminalScreen으로 불러오고 실패 시 숨긴다", async () => {
    chatViewTerminalScreen.mockResolvedValueOnce(sampleSnap);
    render(<TerminalScreenPreview agentId="d1:a1" remote />);
    expect(screen.getByText("터미널 화면을 불러오는 중…")).toBeTruthy();
    expect(await screen.findByText(/git status/)).toBeTruthy();
    expect(chatViewTerminalScreen).toHaveBeenCalledWith("d1:a1");

    cleanup();
    chatViewTerminalScreen.mockRejectedValueOnce(new Error("link-unsupported"));
    const { container } = render(<TerminalScreenPreview agentId="d1:a2" remote />);
    await vi.waitFor(() => expect(container.firstChild).toBeNull());
  });
});

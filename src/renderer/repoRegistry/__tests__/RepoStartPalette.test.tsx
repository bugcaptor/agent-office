// @vitest-environment jsdom
//
// 저장소로 시작 검색: 고른 캐릭터를 시작 창에 넘기고, ‘저장소 추가’로 등록부에 넣은 저장소로 바로 시작한다.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RepoEntry } from "@shared/types";

const { startRepo, openTerminal, emitAgentClicked, pickDirectory, repoAdd } = vi.hoisted(() => ({
  startRepo: vi.fn(), openTerminal: vi.fn(), emitAgentClicked: vi.fn(), pickDirectory: vi.fn(), repoAdd: vi.fn(),
}));
vi.mock("../../workpanels/startActions", () => ({ startRepoWithPicker: startRepo, openRepoTerminalWithPicker: openTerminal }));
vi.mock("../../ipc/sessionBridge", () => ({ officeBus: { emitAgentClicked } }));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: { pickDirectory, repoAdd } }));

const { RepoStartPalette, openRepoStartPalette, useRepoStartPalette } = await import("../RepoStartPalette");
const { useRepoRegistry } = await import("../repoRegistryStore");
const { useAppStore } = await import("../../store/appStore");

const app: RepoEntry = { id: "r-app", key: "github.com/acme/app", name: "app", path: "/w/app", kind: "remote", order: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  useRepoRegistry.setState({ repos: [app], loaded: true, error: null });
  useAppStore.setState({ agents: { a: { id: "a", name: "에이다", role: "dev", seed: "a", createdAt: 0, deskIndex: 0 } } });
});
afterEach(() => { cleanup(); useRepoStartPalette.setState({ open: false, agentId: undefined }); });

describe("RepoStartPalette", () => {
  it("캐릭터를 골라 둔 채 열면 그 캐릭터로 시작하고, 터미널만 열기는 그 캐릭터 터미널", () => {
    openRepoStartPalette("a");
    render(<RepoStartPalette />);
    screen.getByText("에이다에게 맡길 저장소를 고르세요");
    fireEvent.mouseDown(screen.getByRole("option"));
    expect(startRepo).toHaveBeenCalledWith("r-app", "a");
    expect(useRepoStartPalette.getState().open).toBe(false);
    cleanup();

    openRepoStartPalette("a");
    render(<RepoStartPalette />);
    fireEvent.click(screen.getByRole("button", { name: /터미널만 열기/ }));
    expect(emitAgentClicked).toHaveBeenCalledWith("a");
  });

  it("상단 버튼처럼 이벤트를 넘겨 열어도 캐릭터를 고르지 않는다", () => {
    (openRepoStartPalette as (x?: unknown) => void)({ type: "click" });
    expect(useRepoStartPalette.getState()).toMatchObject({ open: true, agentId: undefined });
  });

  it("저장소 추가: 폴더를 골라 등록부에 넣고 그 저장소로 시작한다. 취소하면 그대로, 실패하면 이유를 보인다", async () => {
    const added: RepoEntry = { id: "r-new", key: "local:/w/new", name: "new", path: "/w/new", kind: "local", order: 1 };
    openRepoStartPalette("a");
    render(<RepoStartPalette />);
    pickDirectory.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole("button", { name: /저장소 추가/ }));
    await waitFor(() => expect(pickDirectory).toHaveBeenCalled());
    expect(repoAdd).not.toHaveBeenCalled();
    expect(useRepoStartPalette.getState().open).toBe(true);

    pickDirectory.mockResolvedValueOnce("/w/bad");
    repoAdd.mockRejectedValueOnce(new Error("repo-not-git"));
    fireEvent.click(screen.getByRole("button", { name: /저장소 추가/ }));
    await screen.findByRole("alert");

    pickDirectory.mockResolvedValueOnce("/w/new");
    repoAdd.mockResolvedValueOnce(added);
    fireEvent.click(screen.getByRole("button", { name: /저장소 추가/ }));
    await waitFor(() => expect(startRepo).toHaveBeenCalledWith("r-new", "a"));
    expect(repoAdd).toHaveBeenLastCalledWith("/w/new");
  });

  it("등록부가 비어도 저장소 추가가 보인다", () => {
    useRepoRegistry.setState({ repos: [] });
    openRepoStartPalette();
    render(<RepoStartPalette />);
    screen.getByRole("button", { name: /저장소 추가/ });
  });
});

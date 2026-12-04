// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentProfile, CharacterProposal, PersistedState } from "@shared/types";
import { useAppStore } from "../../store/appStore";
import { resetRoleStoreForTest } from "../../discussion/roleStore";
import { useCharacterProposalStore } from "../proposalStore";

const resolveMock = vi.fn();
const listMock = vi.fn();
const imageMock = vi.fn();
const saveStateMock = vi.fn().mockResolvedValue(undefined);
const listAvailableShellsMock = vi.fn().mockResolvedValue([]);
const loadRolesMock = vi.fn().mockResolvedValue({ version: 1, roles: [] });
const savePortraitMock = vi.fn().mockResolvedValue(undefined);
const chatViewSendMock = vi.fn().mockResolvedValue("sent");

vi.mock("../../office/gen/characterFactory", () => ({
  generateSpritePreview: (seed: string) => `data:image/png;base64,PREVIEW-${seed}`,
}));

vi.mock("../../ipc/tauriApi", () => ({
  tauriApi: {
    characterProposalResolve: (...args: unknown[]) => resolveMock(...args),
    characterProposalsList: () => listMock(),
    characterProposalImage: (...args: unknown[]) => imageMock(...args),
    saveState: (...args: unknown[]) => saveStateMock(...args),
    listAvailableShells: () => listAvailableShellsMock(),
    loadRoles: () => loadRolesMock(),
    saveRoles: vi.fn().mockResolvedValue(undefined),
    savePortrait: (...args: unknown[]) => savePortraitMock(...args),
    saveSprite: vi.fn().mockResolvedValue(undefined),
    saveMinimi: vi.fn().mockResolvedValue(undefined),
    saveMinimiPreview: vi.fn(),
    pickDirectory: vi.fn().mockResolvedValue(null),
    workAgentModels: vi.fn().mockResolvedValue([]),
    chatViewSend: (...args: unknown[]) => chatViewSendMock(...args),
  },
}));

vi.mock("../../portrait/PortraitEditor", () => ({
  PortraitEditor: ({
    onApply,
    onClose,
  }: {
    onApply?: (r: { base64: string; previewUrl: string }) => void;
    onClose: () => void;
  }) => (
    <div data-testid="mock-portrait-editor">
      <button
        type="button"
        onClick={() => {
          onApply?.({ base64: "QUJD", previewUrl: "data:image/png;base64,QUJD" });
          onClose();
        }}
      >
        mock-crop-save
      </button>
    </div>
  ),
}));

vi.mock("../../sprite/SpriteEditor", () => ({
  SpriteEditor: () => null,
}));

const { CharacterProposalCard } = await import("../CharacterProposalCard");
const { CharacterProposalTicker } = await import("../CharacterProposalTicker");

function mkAgent(overrides: Partial<AgentProfile> = {}): AgentProfile {
  return {
    id: "p1",
    name: "Ada",
    role: "engineer",
    seed: "seed-ada",
    createdAt: 1000,
    deskIndex: 0,
    archetype: "human",
    cwd: "/old/cwd",
    startupCommand: "echo old",
    ...overrides,
  };
}

const initialAppState = useAppStore.getState();

beforeEach(() => {
  useAppStore.setState(initialAppState, true);
  useCharacterProposalStore.setState({ proposals: [], activeProposalId: null });
  resetRoleStoreForTest();
  resolveMock.mockReset();
  listMock.mockReset();
  imageMock.mockReset();
  saveStateMock.mockClear();
  savePortraitMock.mockClear();
  chatViewSendMock.mockClear();
  listMock.mockResolvedValue([]);
  imageMock.mockResolvedValue("data:image/png;base64,AAAA");
  resolveMock.mockImplementation(async (id: string, status: string, fieldResults: unknown, createdAgentId?: string) => ({
    id,
    kind: "self",
    fields: {},
    images: [],
    status,
    fieldResults,
    createdAgentId,
    createdAt: 1000,
    updatedAt: 2000,
    resolvedAt: 2000,
  }));
});

afterEach(() => cleanup());

describe("CharacterProposalCard & Ticker", () => {
  it("selects fields, edits a field inline, crops an image, applies to profile, and resolves with fieldResults", async () => {
    const agent = mkAgent();
    useAppStore.setState({
      agents: { p1: agent },
      agentOrder: ["p1"],
    });
    const proposal: CharacterProposal = {
      id: "cp-self-1",
      proposerAgentId: "p1",
      proposerName: "Ada",
      kind: "self",
      fields: {
        role: "Rust architect",
        startupCommand: null,
        cwd: "/new/cwd",
      },
      images: [
        {
          kind: "portrait",
          source: "codex",
          state: "ready",
          fileName: "cp-self-1-portrait.png",
          updatedAt: 1000,
        },
        {
          kind: "sprite",
          source: "codex",
          state: "generating",
          updatedAt: 1000,
        },
      ],
      note: "Updated role and portrait",
      status: "pending",
      createdAt: 1000,
      updatedAt: 1000,
    };
    useCharacterProposalStore.setState({
      proposals: [proposal],
      activeProposalId: "cp-self-1",
    });

    render(<CharacterProposalCard />);

    // Diff shows current -> proposed.
    const roleRow = document.querySelector('[data-field-key="role"]') as HTMLElement;
    expect(roleRow.textContent).toContain("engineer");
    expect(roleRow.textContent).toContain("Rust architect");

    // Edit `role` inline.
    fireEvent.click(within(roleRow).getByRole("button", { name: "고치기" }));
    const roleInput = within(roleRow).getByRole("textbox");
    fireEvent.change(roleInput, { target: { value: "Staff Rust Engineer" } });
    expect(roleRow.textContent).toContain("수정됨");

    // Uncheck `cwd` so it gets rejected.
    const cwdRow = document.querySelector('[data-field-key="cwd"]') as HTMLElement;
    fireEvent.click(within(cwdRow).getByRole("checkbox"));

    // Wait for portrait preview load and crop via PortraitEditor.
    const portraitRow = document.querySelector('[data-image-kind="portrait"]') as HTMLElement;
    const cropBtn = within(portraitRow).getByRole("button", { name: "크롭·투명화 편집" });
    await waitFor(() => expect((cropBtn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(cropBtn);
    fireEvent.click(screen.getByRole("button", { name: "mock-crop-save" }));

    // Sprite is still generating -> checkbox disabled.
    const spriteRow = document.querySelector('[data-image-kind="sprite"]') as HTMLElement;
    expect((within(spriteRow).getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);

    // Click apply.
    fireEvent.click(screen.getByRole("button", { name: "선택 적용" }));

    await waitFor(() => expect(resolveMock).toHaveBeenCalledTimes(1));

    // Profile updated via existing store path; `cwd` untouched, `startupCommand` cleared.
    const updated = useAppStore.getState().agents.p1;
    expect(updated.role).toBe("Staff Rust Engineer");
    expect(updated.cwd).toBe("/old/cwd");
    expect(updated.startupCommand).toBeUndefined();
    expect(savePortraitMock).toHaveBeenCalledWith("p1", "QUJD");
    expect(saveStateMock).toHaveBeenCalled();

    // Resolve recorded exact field decisions for `office-character status`.
    expect(resolveMock).toHaveBeenCalledWith(
      "cp-self-1",
      "applied",
      {
        role: { decision: "edited", appliedValue: "Staff Rust Engineer" },
        startupCommand: { decision: "applied" },
        cwd: { decision: "rejected" },
        portrait: { decision: "edited", appliedValue: "cropped" },
        sprite: { decision: "rejected" },
      },
      undefined,
    );
  });

  it("saves the new clocked-out character before storing its portrait", async () => {
    const proposal: CharacterProposal = {
      id: "cp-new-1",
      proposerAgentId: "p1",
      proposerName: "Ada",
      kind: "new",
      fields: {
        name: "Luna",
        role: "Designer",
        startupCommand: "npm run dev",
      },
      images: [{ kind: "portrait", source: "file", state: "ready", updatedAt: 1000 }],
      status: "pending",
      createdAt: 1000,
      updatedAt: 1000,
    };
    useCharacterProposalStore.setState({
      proposals: [proposal],
      activeProposalId: "cp-new-1",
    });
    savePortraitMock.mockImplementationOnce(async (id: string) => {
      const saved = saveStateMock.mock.lastCall?.[0] as PersistedState | undefined;
      if (!saved?.agents.some((agent) => agent.id === id)) throw new Error("unknown agentId");
    });

    render(<CharacterProposalCard />);
    const crop = screen.getByRole<HTMLButtonElement>("button", { name: "크롭·투명화 편집" });
    await waitFor(() => expect(crop.disabled).toBe(false));
    fireEvent.click(crop);
    fireEvent.click(screen.getByRole("button", { name: "mock-crop-save" }));
    fireEvent.click(screen.getByRole("button", { name: "선택 적용" }));

    await waitFor(() => expect(resolveMock).toHaveBeenCalledTimes(1));

    const createdId = resolveMock.mock.calls[0][3] as string;
    expect(createdId).toBeTruthy();
    expect(savePortraitMock).toHaveBeenCalledWith(createdId, "QUJD");
    const saved = saveStateMock.mock.lastCall?.[0] as PersistedState;
    expect(saved.agents.find((agent) => agent.id === createdId)?.portraitUpdatedAt).toEqual(expect.any(Number));
    const created = useAppStore.getState().agents[createdId];
    expect(created.name).toBe("Luna");
    expect(created.role).toBe("Designer");
    expect(created.clockedOut).toBe(true);
    expect(useAppStore.getState().sessions[createdId].status).toBe("idle");
  });

  it("opens approval card from CharacterProposalTicker and hides ticker when setting is off", () => {
    const proposal: CharacterProposal = {
      id: "cp-tick-1",
      proposerAgentId: "p1",
      proposerName: "Ada",
      kind: "self",
      fields: { role: "Reviewer" },
      images: [],
      status: "pending",
      createdAt: 1000,
      updatedAt: 1000,
    };
    useAppStore.setState({
      agents: { p1: mkAgent() },
      agentOrder: ["p1"],
    });
    useCharacterProposalStore.setState({ proposals: [proposal], activeProposalId: null });

    const { rerender } = render(<CharacterProposalTicker />);
    fireEvent.click(screen.getByRole("button", { name: "검토·적용" }));
    expect(useCharacterProposalStore.getState().activeProposalId).toBe("cp-tick-1");

    useAppStore.setState({
      appSettings: { ...useAppStore.getState().appSettings, characterProposalEnabled: false },
    });
    rerender(<CharacterProposalTicker />);
    expect(screen.queryByRole("button", { name: "검토·적용" })).toBeNull();
  });
});

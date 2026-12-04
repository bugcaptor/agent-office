// src/renderer/characterProposal/__tests__/webDashProposalControl.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentProfile, CharacterProposal } from "@shared/types";
import { useAppStore } from "../../store/appStore";
import { useCharacterProposalStore } from "../proposalStore";
import { handleProposalControl } from "../webDashProposalControl";

const mockResolve = vi.fn();
const mockList = vi.fn();
const mockImage = vi.fn();
const mockFlush = vi.fn();
const mockSavePortrait = vi.fn();

vi.mock("../../ipc/tauriApi", () => ({
  tauriApi: {
    characterProposalResolve: (...args: unknown[]) => mockResolve(...args),
    characterProposalsList: (...args: unknown[]) => mockList(...args),
    characterProposalImage: (...args: unknown[]) => mockImage(...args),
    savePortrait: (...args: unknown[]) => mockSavePortrait(...args),
  },
}));

vi.mock("../../store/persist", () => ({
  flushPersistence: () => mockFlush(),
}));

vi.mock("../proposalImages", async (importOriginal) => ({
  ...await importOriginal<typeof import("../proposalImages")>(),
  autoNormalizeProposalImage: async () => ({ base64: "QUJD", previewUrl: "data:image/png;base64,QUJD" }),
}));

function makeAgent(id: string): AgentProfile {
  return {
    id,
    name: "에이다",
    role: "개발",
    seed: "seed-1",
    createdAt: 100,
    deskIndex: 0,
    cwd: "/old",
  };
}

function makeProposal(overrides: Partial<CharacterProposal> = {}): CharacterProposal {
  return {
    id: "cp-1",
    proposerAgentId: "a1",
    proposerName: "에이다",
    kind: "self",
    fields: { role: "아키텍트", cwd: "/new" },
    images: [],
    status: "pending",
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe("handleProposalControl", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFlush.mockResolvedValue(undefined);
    mockList.mockResolvedValue([]);
    mockImage.mockResolvedValue("data:image/png;base64,QUJD");
    mockSavePortrait.mockResolvedValue(undefined);
    mockResolve.mockImplementation(async (id, status, fieldResults, createdAgentId) => ({
      ...useCharacterProposalStore.getState().proposals.find((p) => p.id === id),
      status,
      fieldResults,
      createdAgentId,
    }));
    const agent = makeAgent("a1");
    useAppStore.setState({
      agents: { a1: agent },
      agentOrder: ["a1"],
    });
    useCharacterProposalStore.setState({
      proposals: [],
      activeProposalId: null,
    });
  });

  it("applies selected and edited fields for self proposal and records fieldResults", async () => {
    const prop = makeProposal();
    useCharacterProposalStore.setState({ proposals: [prop] });

    const res = await handleProposalControl({
      requestId: "r1",
      op: "proposal-apply",
      proposalId: "cp-1",
      fieldSelections: { role: true, cwd: false },
      editedValues: { role: "수석 개발자" },
      imageSelections: {},
    });

    expect(res.error).toBeUndefined();
    expect(useAppStore.getState().agents.a1.role).toBe("수석 개발자");
    expect(useAppStore.getState().agents.a1.cwd).toBe("/old");
    expect(mockFlush).toHaveBeenCalledTimes(1);
    expect(mockResolve).toHaveBeenCalledWith(
      "cp-1",
      "applied",
      {
        role: { decision: "edited", appliedValue: "수석 개발자" },
        cwd: { decision: "rejected" },
      },
      undefined,
    );
  });

  it("creates new character clocked out when applying new proposal", async () => {
    const prop = makeProposal({
      id: "cp-2",
      kind: "new",
      fields: { name: "루나", role: "디자이너" },
    });
    useCharacterProposalStore.setState({ proposals: [prop] });

    const res = await handleProposalControl({
      requestId: "r2",
      op: "proposal-apply",
      proposalId: "cp-2",
      fieldSelections: { name: true, role: true },
      editedValues: { name: "루나", role: "디자이너" },
      imageSelections: {},
    });

    expect(res.error).toBeUndefined();
    const data = res.data as { createdAgentId?: string };
    expect(data.createdAgentId).toBeTruthy();
    const created = useAppStore.getState().agents[data.createdAgentId!];
    expect(created.name).toBe("루나");
    expect(created.clockedOut).toBe(true);
    expect(mockResolve).toHaveBeenCalledWith(
      "cp-2",
      "applied",
      {
        name: { decision: "applied" },
        role: { decision: "applied" },
      },
      data.createdAgentId,
    );
  });

  it("rejects proposal and records all fields as rejected", async () => {
    const prop = makeProposal();
    useCharacterProposalStore.setState({ proposals: [prop] });

    const res = await handleProposalControl({
      requestId: "r3",
      op: "proposal-reject",
      proposalId: "cp-1",
    });

    expect(res.error).toBeUndefined();
    expect(mockResolve).toHaveBeenCalledWith("cp-1", "rejected", {
      role: { decision: "rejected" },
      cwd: { decision: "rejected" },
    });
  });

  it("rolls back a new character after an image write fails and creates only one on concurrent retries", async () => {
    const proposal = makeProposal({
      kind: "new",
      fields: { name: "루나" },
      images: [{ kind: "portrait", source: "file", state: "ready", updatedAt: 1000 }],
    });
    useCharacterProposalStore.setState({ proposals: [proposal] });
    let savedIds: string[] = [];
    mockFlush.mockImplementation(async () => {
      savedIds = [...useAppStore.getState().agentOrder];
    });
    mockSavePortrait.mockRejectedValueOnce(new Error("image write failed"));
    mockSavePortrait.mockImplementation(async (id: string) => {
      if (!savedIds.includes(id)) throw new Error("unknown agentId");
    });
    const request = {
      requestId: "r4",
      op: "proposal-apply" as const,
      proposalId: proposal.id,
      fieldSelections: { name: true },
      imageSelections: { portrait: true },
    };

    await expect(handleProposalControl(request)).rejects.toThrow("image write failed");
    expect(useAppStore.getState().agentOrder).toEqual(["a1"]);
    expect(savedIds).toEqual(["a1"]);
    expect(mockResolve).not.toHaveBeenCalled();
    expect(useCharacterProposalStore.getState().proposals[0].status).toBe("pending");

    const retried = handleProposalControl(request);
    await expect(handleProposalControl({ ...request, requestId: "r5" })).rejects.toThrow("character-not-pending");
    const result = await retried;
    expect(result.error).toBeUndefined();
    const { createdAgentId } = result.data as { createdAgentId: string };
    expect(savedIds).toEqual(["a1", createdAgentId]);
    expect(mockSavePortrait).toHaveBeenLastCalledWith(createdAgentId, "QUJD");
    expect(useCharacterProposalStore.getState().proposals[0].status).toBe("applied");
  });
});

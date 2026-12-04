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

vi.mock("../../ipc/tauriApi", () => ({
  tauriApi: {
    characterProposalResolve: (...args: unknown[]) => mockResolve(...args),
    characterProposalsList: (...args: unknown[]) => mockList(...args),
    characterProposalImage: (...args: unknown[]) => mockImage(...args),
  },
}));

vi.mock("../../store/persist", () => ({
  flushPersistence: () => mockFlush(),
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
    mockResolve.mockResolvedValue({});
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
});

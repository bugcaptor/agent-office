import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CharacterProposal } from "@shared/types";

let eventHandler: ((e: { payload: CharacterProposal[] }) => void) | null = null;
const unlistenMock = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((_event: string, cb: (e: { payload: CharacterProposal[] }) => void) => {
    eventHandler = cb;
    return Promise.resolve(unlistenMock);
  }),
}));

const listMock = vi.fn<() => Promise<CharacterProposal[]>>().mockResolvedValue([]);
vi.mock("../../ipc/tauriApi", () => ({
  tauriApi: {
    characterProposalsList: () => listMock(),
  },
}));

const { installCharacterProposals, useCharacterProposalStore } = await import("../proposalStore");

function mkProposal(id: string, status: CharacterProposal["status"] = "pending"): CharacterProposal {
  return {
    id,
    proposerAgentId: "a1",
    proposerName: "Ada",
    kind: "self",
    fields: { role: "architect" },
    images: [],
    status,
    createdAt: 1000,
    updatedAt: 1000,
  };
}

beforeEach(() => {
  eventHandler = null;
  unlistenMock.mockClear();
  listMock.mockReset();
  listMock.mockResolvedValue([]);
  useCharacterProposalStore.setState({ proposals: [], activeProposalId: null });
});

describe("proposalStore", () => {
  it("loads initial proposals and reacts to character-proposals-changed events", async () => {
    const initial = [mkProposal("cp-1")];
    listMock.mockResolvedValueOnce(initial);

    const dispose = installCharacterProposals();
    await new Promise((r) => setTimeout(r, 0));

    expect(useCharacterProposalStore.getState().proposals).toEqual(initial);

    useCharacterProposalStore.getState().openProposal("cp-1");
    expect(useCharacterProposalStore.getState().activeProposalId).toBe("cp-1");

    // 제안이 applied로 바뀌면 열려 있던 카드도 자동으로 닫힌다.
    eventHandler?.({ payload: [mkProposal("cp-1", "applied")] });
    expect(useCharacterProposalStore.getState().activeProposalId).toBeNull();
    expect(useCharacterProposalStore.getState().proposals[0].status).toBe("applied");

    dispose();
    expect(unlistenMock).toHaveBeenCalled();
  });
});

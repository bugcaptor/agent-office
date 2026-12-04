import type { CharacterImageKind, CharacterProposal } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { flushPersistence } from "../store/persist";
import { savePreparedProposalImage, type PreparedProposalImage } from "./proposalImages";
import { buildFieldResults, buildNewAgentProfile, buildProfilePatch, type ProposalFieldKey } from "./proposalModel";
import { useCharacterProposalStore } from "./proposalStore";

interface ProposalApplication {
  fieldSelections: Partial<Record<ProposalFieldKey, boolean>>;
  editedValues: Partial<Record<ProposalFieldKey, unknown>>;
  imageSelections: Partial<Record<CharacterImageKind, boolean>>;
  imageEdited?: Partial<Record<CharacterImageKind, boolean>>;
  imagesToSave: { kind: CharacterImageKind; prepared: PreparedProposalImage }[];
}

const applying = new Set<string>();

export async function applyPreparedProposal(
  proposal: CharacterProposal,
  { fieldSelections, editedValues, imageSelections, imageEdited = {}, imagesToSave }: ProposalApplication,
): Promise<string | undefined> {
  const current = useCharacterProposalStore.getState().proposals.find((p) => p.id === proposal.id);
  if (current?.status !== "pending" || applying.has(proposal.id)) {
    throw new Error("character-not-pending");
  }

  applying.add(proposal.id);
  const app = useAppStore.getState();
  let createdAgentId: string | undefined;
  let resolved: CharacterProposal;
  try {
    let targetAgentId: string;
    if (proposal.kind === "new") {
      const created = buildNewAgentProfile(proposal, fieldSelections, editedValues, app.agentOrder.length);
      targetAgentId = createdAgentId = created.id;
      app.addAgent(created, { startSession: false });
      if (imagesToSave.length > 0) {
        // 이미지 IPC는 디스크의 프로필 목록에 등록된 ID만 받는다.
        await flushPersistence();
      }
    } else {
      const target = proposal.proposerAgentId ? app.agents[proposal.proposerAgentId] : undefined;
      if (!target) throw new Error("unknown-agent");
      targetAgentId = target.id;
      const patch = buildProfilePatch(target, proposal, fieldSelections, editedValues);
      if (Object.keys(patch).length > 0) app.updateAgent(target.id, patch);
    }

    for (const { kind, prepared } of imagesToSave) {
      await savePreparedProposalImage(targetAgentId, kind, prepared);
    }

    // 이미지 저장 과정에서 갱신된 프로필의 타임스탬프도 기록한다.
    await flushPersistence();
    const results = buildFieldResults(proposal, fieldSelections, editedValues, imageSelections, imageEdited);
    resolved = await tauriApi.characterProposalResolve(proposal.id, "applied", results, createdAgentId);
  } catch (error) {
    if (createdAgentId) {
      // 기존 캐시 구독이 이 프로필에 이미 저장한 이미지도 정리한다.
      app.removeAgent(createdAgentId);
      await flushPersistence().catch((rollbackError) => console.warn("proposal profile rollback failed", rollbackError));
    }
    throw error;
  } finally {
    applying.delete(proposal.id);
  }

  const store = useCharacterProposalStore.getState();
  store.setProposals(store.proposals.map((p) => p.id === proposal.id ? resolved : p));
  return createdAgentId;
}

// src/renderer/characterProposal/webDashProposalControl.ts
//
// 웹 상태판(`web-dash-control`)에서 온 캐릭터 설정 제안 적용·거절 요청을
// 앱의 기존 프로필 저장·이미지 규격화·제안 결과 기록 경로로 실행한다.

import type {
  CharacterImageKind,
  CharacterProposal,
  WebDashControlRequest,
} from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { flushPersistence } from "../store/persist";
import { useCharacterProposalStore } from "./proposalStore";
import {
  buildFieldResults,
  buildNewAgentProfile,
  buildProfilePatch,
  buildRejectAllResults,
  proposedFieldKeys,
  type ProposalFieldKey,
} from "./proposalModel";
import {
  autoNormalizeProposalImage,
  savePreparedProposalImage,
  type PreparedProposalImage,
} from "./proposalImages";

async function findPendingProposal(
  proposalId: string,
): Promise<{ proposal?: CharacterProposal; error?: string }> {
  const store = useCharacterProposalStore.getState();
  let found = store.proposals.find((p) => p.id === proposalId);
  if (!found || found.status !== "pending") {
    await store.refresh();
    found = useCharacterProposalStore
      .getState()
      .proposals.find((p) => p.id === proposalId);
  }
  if (!found) return { error: "character-not-found" };
  if (found.status !== "pending") return { error: "character-not-pending" };
  return { proposal: found };
}

export async function handleProposalControl(
  request: WebDashControlRequest,
): Promise<{ error?: string; data?: unknown }> {
  const proposalId = request.proposalId ?? "";
  if (!proposalId) return { error: "bad-request" };

  const { proposal, error } = await findPendingProposal(proposalId);
  if (error || !proposal) return { error: error ?? "character-not-found" };

  if (request.op === "proposal-reject") {
    await tauriApi.characterProposalResolve(
      proposal.id,
      "rejected",
      buildRejectAllResults(proposal),
    );
    await useCharacterProposalStore.getState().refresh();
    return { data: { id: proposal.id, status: "rejected" } };
  }

  const app = useAppStore.getState();
  const targetAgent =
    proposal.kind === "self" && proposal.proposerAgentId
      ? app.agents[proposal.proposerAgentId]
      : undefined;
  if (proposal.kind === "self" && !targetAgent) {
    return { error: "unknown-agent" };
  }

  const rawFieldSel = request.fieldSelections ?? {};
  const fieldSelections: Partial<Record<ProposalFieldKey, boolean>> = {};
  for (const key of proposedFieldKeys(proposal)) {
    fieldSelections[key] = rawFieldSel[key] === true;
  }
  const rawEdited = request.editedValues ?? {};
  const editedValues: Partial<Record<ProposalFieldKey, unknown>> = {};
  for (const key of proposedFieldKeys(proposal)) {
    if (Object.prototype.hasOwnProperty.call(rawEdited, key)) {
      editedValues[key] = rawEdited[key];
    }
  }
  const rawImageSel = request.imageSelections ?? {};
  const readyImages = proposal.images.filter((img) => img.state === "ready");
  const imageSelections: Partial<Record<CharacterImageKind, boolean>> = {};
  for (const img of readyImages) {
    imageSelections[img.kind] = rawImageSel[img.kind] === true;
  }

  const selectedFieldCount = proposedFieldKeys(proposal).filter(
    (k) => fieldSelections[k],
  ).length;
  const selectedImageCount = readyImages.filter(
    (img) => imageSelections[img.kind],
  ).length;
  if (selectedFieldCount + selectedImageCount === 0) {
    return { error: "bad-request" };
  }

  if (proposal.kind === "new") {
    const rawName =
      "name" in editedValues ? editedValues.name : proposal.fields.name;
    if (!fieldSelections.name || !String(rawName ?? "").trim()) {
      return { error: "character-name-required" };
    }
  }

  // 1) 선택된 스테이징 이미지를 규격화 준비(실패 시 프로필·제안을 건드리지 않음).
  const imagesToSave: {
    kind: CharacterImageKind;
    prepared: PreparedProposalImage;
  }[] = [];
  for (const img of readyImages) {
    if (!imageSelections[img.kind]) continue;
    const raw = await tauriApi.characterProposalImage(proposal.id, img.kind);
    if (!raw) return { error: "character-image-missing" };
    const normalized = await autoNormalizeProposalImage(img.kind, raw);
    imagesToSave.push({ kind: img.kind, prepared: normalized });
  }

  // 2) 기존 프로필 저장 경로로 반영.
  let targetAgentId: string;
  let createdAgentId: string | undefined;
  if (proposal.kind === "self" && targetAgent) {
    targetAgentId = targetAgent.id;
    const patch = buildProfilePatch(
      targetAgent,
      proposal,
      fieldSelections,
      editedValues,
    );
    if (Object.keys(patch).length > 0) {
      app.updateAgent(targetAgent.id, patch);
    }
  } else {
    const created = buildNewAgentProfile(
      proposal,
      fieldSelections,
      editedValues,
      app.agentOrder.length,
    );
    targetAgentId = created.id;
    createdAgentId = created.id;
    // 새 캐릭터는 퇴근 상태(`clockedOut: true`)로 생성하며 세션을 시작하지 않는다.
    app.addAgent(created, { startSession: false });
  }

  // 3) 선택된 이미지를 기존 업로드 저장 IPC로 기록.
  for (const { kind, prepared } of imagesToSave) {
    await savePreparedProposalImage(targetAgentId, kind, prepared);
  }

  // 4) 디스크 `profiles.json`에 즉시 반영.
  await flushPersistence();

  // 5) 제안 저장소에 필드별 결과 기록.
  const fieldResults = buildFieldResults(
    proposal,
    fieldSelections,
    editedValues,
    imageSelections,
    {},
  );
  await tauriApi.characterProposalResolve(
    proposal.id,
    "applied",
    fieldResults,
    createdAgentId,
  );
  await useCharacterProposalStore.getState().refresh();
  return {
    data: {
      id: proposal.id,
      status: "applied",
      ...(createdAgentId ? { createdAgentId } : {}),
    },
  };
}

// src/renderer/characterProposal/proposalModel.ts
//
// 순수 도메인 모델: 캐릭터 제안(`CharacterProposal`)의 필드별 diff 추출,
// 선택/수정 상태 비교, `fieldResults` 조립, 기존 프로필 patch 생성,
// 새 캐릭터(퇴근 상태) `AgentProfile` 생성을 담당한다.

import { nanoid } from "nanoid";
import type {
  AgentProfile,
  CharacterImageKind,
  CharacterProposal,
  CharacterProposalFieldResult,
  CharacterProposalFields,
  ColorOverrides,
  WorkAgent,
} from "@shared/types";
import { pickArchetype } from "../office/gen/archetypes";
import {
  draftToProfile,
  normalizeColors,
  normalizeWorkAgent,
  type DraftProfile,
} from "../profile/generate";

export type ProposalFieldKey = keyof CharacterProposalFields;
export type ProposalSectionId = "identity" | "appearance" | "imagePrompts" | "workSettings";

export interface ProposalFieldSpec {
  key: ProposalFieldKey;
  section: ProposalSectionId;
  nullable: boolean;
}

export const PROPOSAL_FIELD_SPECS: readonly ProposalFieldSpec[] = [
  { key: "name", section: "identity", nullable: false },
  { key: "role", section: "identity", nullable: false },
  { key: "personalityPrompt", section: "identity", nullable: true },
  { key: "archetype", section: "appearance", nullable: true },
  { key: "colors", section: "appearance", nullable: true },
  { key: "seed", section: "appearance", nullable: false },
  { key: "keyboardSound", section: "appearance", nullable: true },
  { key: "portraitRequest", section: "imagePrompts", nullable: true },
  { key: "spriteRequest", section: "imagePrompts", nullable: true },
  { key: "minimiRequest", section: "imagePrompts", nullable: true },
  { key: "cwd", section: "workSettings", nullable: true },
  { key: "startupCommand", section: "workSettings", nullable: true },
  { key: "shell", section: "workSettings", nullable: true },
  { key: "defaultAgent", section: "workSettings", nullable: true },
  { key: "defaultRoleId", section: "workSettings", nullable: true },
  { key: "shellAssist", section: "workSettings", nullable: false },
] as const;

export const PROPOSAL_SECTIONS: readonly ProposalSectionId[] = [
  "identity",
  "appearance",
  "imagePrompts",
  "workSettings",
] as const;

/** 제안에 실제로 포함된 필드 키만 정해진 섹션 순서로 돌려준다(`null` 비우기도 포함). */
export function proposedFieldKeys(proposal: CharacterProposal): ProposalFieldKey[] {
  const fields = proposal.fields;
  return PROPOSAL_FIELD_SPECS.filter(
    (spec) => Object.prototype.hasOwnProperty.call(fields, spec.key) && fields[spec.key] !== undefined,
  ).map((spec) => spec.key);
}

/** 현재 `AgentProfile`에서 해당 필드의 값을 꺼낸다. */
export function currentFieldValue(
  agent: AgentProfile | undefined,
  key: ProposalFieldKey,
): unknown {
  if (!agent) return undefined;
  if (key === "shellAssist") return agent.shellAssist === true;
  return agent[key];
}

function normalizeColorsOrNull(raw: unknown): ColorOverrides | null {
  if (!raw || typeof raw !== "object") return null;
  const norm = normalizeColors(raw as ColorOverrides);
  if (!norm) return null;
  const out: ColorOverrides = {};
  for (const slot of ["skin", "hair", "shirt"] as const) {
    if (norm[slot]) out[slot] = norm[slot].toLowerCase();
  }
  return Object.keys(out).length > 0 ? out : null;
}

function normalizeWorkAgentOrNull(raw: unknown): WorkAgent | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as WorkAgent;
  if (!a.cli) return null;
  return normalizeWorkAgent(a);
}

/** 필드 종류에 맞게 값을 정규화한다(비교·저장·`fieldResults.appliedValue` 공용). */
export function normalizeProposalFieldValue(key: ProposalFieldKey, raw: unknown): unknown {
  if (key === "shellAssist") return Boolean(raw);
  if (key === "colors") return normalizeColorsOrNull(raw);
  if (key === "defaultAgent") return normalizeWorkAgentOrNull(raw);
  if (key === "name" || key === "role" || key === "seed") {
    return typeof raw === "string" ? raw.trim() : "";
  }
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** 두 필드 값이 정규화 기준으로 같은지 비교한다. */
export function proposalValuesEqual(
  key: ProposalFieldKey,
  a: unknown,
  b: unknown,
): boolean {
  const na = normalizeProposalFieldValue(key, a);
  const nb = normalizeProposalFieldValue(key, b);
  if (key === "colors") {
    const ca = na as ColorOverrides | null;
    const cb = nb as ColorOverrides | null;
    if (!ca && !cb) return true;
    if (!ca || !cb) return false;
    return (
      (ca.skin ?? null) === (cb.skin ?? null) &&
      (ca.hair ?? null) === (cb.hair ?? null) &&
      (ca.shirt ?? null) === (cb.shirt ?? null)
    );
  }
  if (key === "defaultAgent") {
    const wa = na as WorkAgent | null;
    const wb = nb as WorkAgent | null;
    if (!wa && !wb) return true;
    if (!wa || !wb) return false;
    return (
      wa.cli === wb.cli &&
      (wa.model ?? null) === (wb.model ?? null) &&
      (wa.effort ?? null) === (wb.effort ?? null)
    );
  }
  return na === nb;
}

/** 제안에 들어 있는 각 필드의 초기 편집값 맵을 만든다. */
export function initialEditedValues(
  proposal: CharacterProposal,
): Partial<Record<ProposalFieldKey, unknown>> {
  const out: Partial<Record<ProposalFieldKey, unknown>> = {};
  for (const key of proposedFieldKeys(proposal)) {
    const raw = proposal.fields[key];
    out[key] =
      raw && typeof raw === "object" ? structuredClone(raw) : raw;
  }
  return out;
}

/** 제안의 초기 체크 상태: 제안된 필드는 전부 체크, 준비된(`ready`) 이미지만 체크. */
export function initialSelections(proposal: CharacterProposal): {
  fields: Partial<Record<ProposalFieldKey, boolean>>;
  images: Partial<Record<CharacterImageKind, boolean>>;
} {
  const fields: Partial<Record<ProposalFieldKey, boolean>> = {};
  for (const key of proposedFieldKeys(proposal)) {
    fields[key] = true;
  }
  const images: Partial<Record<CharacterImageKind, boolean>> = {};
  for (const img of proposal.images) {
    images[img.kind] = img.state === "ready";
  }
  return { fields, images };
}

/** 적용 시 백엔드 `resolve`에 넘길 필드별 결과를 만든다. */
export function buildFieldResults(
  proposal: CharacterProposal,
  fieldSelections: Partial<Record<ProposalFieldKey, boolean>>,
  editedValues: Partial<Record<ProposalFieldKey, unknown>>,
  imageSelections: Partial<Record<CharacterImageKind, boolean>>,
  imageEdited: Partial<Record<CharacterImageKind, boolean>>,
): Record<string, CharacterProposalFieldResult> {
  const results: Record<string, CharacterProposalFieldResult> = {};
  for (const key of proposedFieldKeys(proposal)) {
    if (!fieldSelections[key]) {
      results[key] = { decision: "rejected" };
      continue;
    }
    const proposed = proposal.fields[key];
    const current = key in editedValues ? editedValues[key] : proposed;
    if (proposalValuesEqual(key, proposed, current)) {
      results[key] = { decision: "applied" };
    } else {
      results[key] = {
        decision: "edited",
        appliedValue: normalizeProposalFieldValue(key, current),
      };
    }
  }
  for (const img of proposal.images) {
    if (img.state !== "ready" || !imageSelections[img.kind]) {
      results[img.kind] = { decision: "rejected" };
    } else if (imageEdited[img.kind]) {
      results[img.kind] = { decision: "edited", appliedValue: "cropped" };
    } else {
      results[img.kind] = { decision: "applied" };
    }
  }
  return results;
}

/** 전체 거절 시 모든 제안 필드·이미지를 `rejected`로 기록한다. */
export function buildRejectAllResults(
  proposal: CharacterProposal,
): Record<string, CharacterProposalFieldResult> {
  const results: Record<string, CharacterProposalFieldResult> = {};
  for (const key of proposedFieldKeys(proposal)) {
    results[key] = { decision: "rejected" };
  }
  for (const img of proposal.images) {
    results[img.kind] = { decision: "rejected" };
  }
  return results;
}

/** `self` 제안의 선택된 필드를 기존 `AgentProfile` patch로 변환한다. */
export function buildProfilePatch(
  current: AgentProfile,
  proposal: CharacterProposal,
  fieldSelections: Partial<Record<ProposalFieldKey, boolean>>,
  editedValues: Partial<Record<ProposalFieldKey, unknown>>,
): Partial<AgentProfile> {
  const patch: Partial<AgentProfile> = {};
  const keys = proposedFieldKeys(proposal).filter((k) => fieldSelections[k]);

  const valOf = (key: ProposalFieldKey): unknown =>
    normalizeProposalFieldValue(
      key,
      key in editedValues ? editedValues[key] : proposal.fields[key],
    );

  // seed를 먼저 계산해야 archetype === "auto" / null 해석에 최신 시드를 쓸 수 있다.
  const nextSeed = keys.includes("seed")
    ? ((valOf("seed") as string) || current.seed)
    : current.seed;

  for (const key of keys) {
    const v = valOf(key);
    switch (key) {
      case "name": {
        const s = v as string;
        if (s) patch.name = s;
        break;
      }
      case "role":
        patch.role = v as string;
        break;
      case "seed":
        if (v as string) patch.seed = v as string;
        break;
      case "archetype": {
        const s = v as string | null;
        patch.archetype = s && s !== "auto" ? s : pickArchetype(nextSeed);
        break;
      }
      case "colors":
        patch.colors = (v as ColorOverrides | null) ?? undefined;
        break;
      case "defaultAgent":
        patch.defaultAgent = (v as WorkAgent | null) ?? undefined;
        break;
      case "shellAssist":
        patch.shellAssist = v ? true : undefined;
        break;
      case "personalityPrompt":
      case "keyboardSound":
      case "portraitRequest":
      case "spriteRequest":
      case "minimiRequest":
      case "cwd":
      case "startupCommand":
      case "shell":
      case "defaultRoleId":
        patch[key] = (v as string | null) ?? undefined;
        break;
    }
  }
  return patch;
}

/**
 * `new` 캐릭터 제안의 선택된 필드로 새 `AgentProfile`을 만든다.
 * 결정(2026-12-04): 새 캐릭터는 승인 시 **퇴근 상태(`clockedOut: true`)**로 생성하며,
 * 출근시킬 때까지 세션·시작 명령이 돌지 않는다.
 */
export function buildNewAgentProfile(
  proposal: CharacterProposal,
  fieldSelections: Partial<Record<ProposalFieldKey, boolean>>,
  editedValues: Partial<Record<ProposalFieldKey, unknown>>,
  deskIndex: number,
): AgentProfile {
  const valOf = (key: ProposalFieldKey): unknown => {
    if (!fieldSelections[key]) return undefined;
    return normalizeProposalFieldValue(
      key,
      key in editedValues ? editedValues[key] : proposal.fields[key],
    );
  };

  const name = (valOf("name") as string | undefined) || (proposal.fields.name ?? "").trim();
  const role = (valOf("role") as string | undefined) ?? "";
  const seed = (valOf("seed") as string | undefined) || nanoid(8);

  const draft: DraftProfile = {
    name,
    role,
    seed,
    archetype: (valOf("archetype") as string | null | undefined) ?? "auto",
    colors: (valOf("colors") as ColorOverrides | null | undefined) ?? undefined,
    keyboardSound: (valOf("keyboardSound") as string | null | undefined) ?? "",
    personalityPrompt: (valOf("personalityPrompt") as string | null | undefined) ?? "",
    portraitRequest: (valOf("portraitRequest") as string | null | undefined) ?? "",
    spriteRequest: (valOf("spriteRequest") as string | null | undefined) ?? "",
    minimiRequest: (valOf("minimiRequest") as string | null | undefined) ?? "",
    cwd: (valOf("cwd") as string | null | undefined) ?? "",
    startupCommand: (valOf("startupCommand") as string | null | undefined) ?? "",
    shell: (valOf("shell") as string | null | undefined) ?? "",
    defaultAgent: (valOf("defaultAgent") as WorkAgent | null | undefined) ?? undefined,
    defaultRoleId: (valOf("defaultRoleId") as string | null | undefined) ?? "",
    shellAssist: (valOf("shellAssist") as boolean | undefined) ?? false,
  };

  const profile = draftToProfile(draft, deskIndex);
  return { ...profile, clockedOut: true };
}

/** 대기 중인 제안만 추린다. */
export function pendingProposals(proposals: readonly CharacterProposal[]): CharacterProposal[] {
  return proposals.filter((p) => p.status === "pending");
}

/** 특정 탭(`agentId`)의 캐릭터 곁에 표시할 대기 제안을 고른다(다른 머신에서 온 제안은 제외). */
export function pendingProposalsForTab(
  proposals: readonly CharacterProposal[],
  agentId: string | null,
): CharacterProposal[] {
  if (!agentId) return [];
  const pending = pendingProposals(proposals).filter((p) => !p.sourceMachine);
  if (agentId === "office-agent") {
    return pending.filter((p) => !p.proposerAgentId && p.kind === "new");
  }
  return pending.filter((p) => p.proposerAgentId === agentId);
}

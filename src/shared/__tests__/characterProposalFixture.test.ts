// `character-proposals-file.json` 픽스처가 TS `CharacterProposal*`의 모든 키를 담는지 본다.
// Rust `CharacterProposalsFile`과의 직렬화 왕복은 src-tauri/tests/contract_fixtures.rs가 본다.
import { describe, expect, it } from "vitest";
import fixture from "@shared/contract-fixtures/character-proposals-file.json";
import type {
  CharacterProposal,
  CharacterProposalFieldResult,
  CharacterProposalFields,
  CharacterProposalImage,
} from "../types/characterProposal";

const PROPOSAL_KEYS: Record<keyof CharacterProposal, true> = {
  id: true,
  proposerAgentId: true,
  proposerName: true,
  sourceMachine: true,
  kind: true,
  fields: true,
  images: true,
  note: true,
  status: true,
  fieldResults: true,
  createdAgentId: true,
  createdAt: true,
  updatedAt: true,
  resolvedAt: true,
};

const FIELDS_KEYS: Record<keyof CharacterProposalFields, true> = {
  name: true,
  role: true,
  personalityPrompt: true,
  archetype: true,
  colors: true,
  seed: true,
  keyboardSound: true,
  portraitRequest: true,
  spriteRequest: true,
  minimiRequest: true,
  startupCommand: true,
  shell: true,
  defaultAgent: true,
  defaultRoleId: true,
  shellAssist: true,
};

const IMAGE_KEYS: Record<keyof CharacterProposalImage, true> = {
  kind: true,
  source: true,
  state: true,
  fileName: true,
  sourceName: true,
  prompt: true,
  error: true,
  updatedAt: true,
};

const FIELD_RESULT_KEYS: Record<keyof CharacterProposalFieldResult, true> = {
  decision: true,
  appliedValue: true,
};

describe("character-proposals-file.json contract fixture", () => {
  it("fills every CharacterProposal, Fields, Image, and FieldResult key in the full entry", () => {
    const full = fixture.proposals[0];
    expect(Object.keys(full).sort()).toEqual(Object.keys(PROPOSAL_KEYS).sort());
    // `cwd`는 예전 제안 파일에만 있는 키다(캐릭터에는 작업 폴더가 없다). Rust는 읽기만 하고 TS는 무시한다.
    expect(Object.keys(full.fields).filter((k) => k !== "cwd").sort()).toEqual(Object.keys(FIELDS_KEYS).sort());
    expect(Object.keys(full.images[0]).sort()).toEqual(Object.keys(IMAGE_KEYS).sort());
    expect(full.fieldResults).toBeDefined();
    expect(Object.keys(full.fieldResults!.name).sort()).toEqual(Object.keys(FIELD_RESULT_KEYS).sort());
  });
});

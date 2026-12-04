import { describe, expect, it } from "vitest";
import type { AgentProfile, CharacterProposal } from "@shared/types";
import {
  buildFieldResults,
  buildNewAgentProfile,
  buildProfilePatch,
  buildRejectAllResults,
  initialEditedValues,
  initialSelections,
  pendingProposalsForTab,
  proposedFieldKeys,
  proposalValuesEqual,
} from "../proposalModel";
import { canStartConfigureChat } from "../startConfigureChat";

function mkAgent(overrides: Partial<AgentProfile> = {}): AgentProfile {
  return {
    id: "a1",
    name: "Ada",
    role: "engineer",
    seed: "seed-1",
    createdAt: 1000,
    deskIndex: 0,
    archetype: "human",
    cwd: "/old/path",
    startupCommand: "echo hi",
    ...overrides,
  };
}

function mkProposal(overrides: Partial<CharacterProposal> = {}): CharacterProposal {
  return {
    id: "cp-1",
    proposerAgentId: "a1",
    proposerName: "Ada",
    kind: "self",
    fields: {
      name: "Ada Prime",
      role: "architect",
      startupCommand: null,
      colors: { hair: "#3366AA" },
    },
    images: [
      {
        kind: "portrait",
        source: "file",
        state: "ready",
        fileName: "cp-1-portrait.png",
        sourceName: "face.png",
        updatedAt: 2000,
      },
      {
        kind: "sprite",
        source: "codex",
        state: "generating",
        updatedAt: 2100,
      },
    ],
    status: "pending",
    createdAt: 1500,
    updatedAt: 2100,
    ...overrides,
  };
}

describe("proposalModel", () => {
  it("extracts proposed field keys including null clears and omits undefined", () => {
    const p = mkProposal();
    expect(proposedFieldKeys(p)).toEqual(["name", "role", "colors", "startupCommand"]);
  });

  it("initializes selections with ready images checked and generating images unchecked", () => {
    const p = mkProposal();
    const sel = initialSelections(p);
    expect(sel.fields).toEqual({
      name: true,
      role: true,
      colors: true,
      startupCommand: true,
    });
    expect(sel.images).toEqual({ portrait: true, sprite: false });
  });

  it("compares normalized values accurately including colors, workAgent, and null clears", () => {
    expect(proposalValuesEqual("colors", { hair: "#3366AA" }, { hair: "#3366aa" })).toBe(true);
    expect(proposalValuesEqual("colors", {}, null)).toBe(true);
    expect(proposalValuesEqual("startupCommand", "", null)).toBe(true);
    expect(
      proposalValuesEqual(
        "defaultAgent",
        { cli: "codex", model: "gpt-5.4 " },
        { cli: "codex", model: "gpt-5.4" },
      ),
    ).toBe(true);
  });

  it("builds fieldResults distinguishing applied, edited (including null clear), and rejected", () => {
    const p = mkProposal();
    const edited = {
      ...initialEditedValues(p),
      name: "Ada Edited",
      colors: null,
    };
    const results = buildFieldResults(
      p,
      { name: true, role: false, colors: true, startupCommand: true },
      edited,
      { portrait: true, sprite: false },
      { portrait: true },
    );

    expect(results).toEqual({
      name: { decision: "edited", appliedValue: "Ada Edited" },
      role: { decision: "rejected" },
      colors: { decision: "edited", appliedValue: null },
      startupCommand: { decision: "applied" },
      portrait: { decision: "edited", appliedValue: "cropped" },
      sprite: { decision: "rejected" },
    });
  });

  it("builds reject-all results covering every proposed field and image", () => {
    const p = mkProposal();
    expect(buildRejectAllResults(p)).toEqual({
      name: { decision: "rejected" },
      role: { decision: "rejected" },
      colors: { decision: "rejected" },
      startupCommand: { decision: "rejected" },
      portrait: { decision: "rejected" },
      sprite: { decision: "rejected" },
    });
  });

  it("builds profile patch for self edit applying checked fields and clearing nulls", () => {
    const current = mkAgent();
    const p = mkProposal();
    const patch = buildProfilePatch(
      current,
      p,
      { name: true, role: false, colors: true, startupCommand: true },
      { ...initialEditedValues(p), name: "Ada v2" },
    );

    expect(patch).toEqual({
      name: "Ada v2",
      colors: { hair: "#3366aa" },
      startupCommand: undefined,
    });
    expect("role" in patch).toBe(false);
  });

  it("creates new character profile in clockedOut state with selected fields", () => {
    const p = mkProposal({
      id: "cp-new",
      kind: "new",
      fields: {
        name: "Luna",
        role: "designer",
        cwd: "/work/design",
        startupCommand: "npm run dev",
        shellAssist: true,
      },
      images: [],
    });
    const profile = buildNewAgentProfile(
      p,
      { name: true, role: true, cwd: true, startupCommand: false, shellAssist: true },
      { ...initialEditedValues(p), role: "lead designer" },
      3,
    );

    expect(profile.name).toBe("Luna");
    expect(profile.role).toBe("lead designer");
    expect(profile.cwd).toBe("/work/design");
    expect(profile.startupCommand).toBeUndefined();
    expect(profile.shellAssist).toBe(true);
    expect(profile.clockedOut).toBe(true);
    expect(profile.deskIndex).toBe(3);
  });

  it("matches pending proposals to character tabs and office-agent tab", () => {
    const selfP = mkProposal({ id: "cp-self", proposerAgentId: "a1", kind: "self" });
    const newFromAgent = mkProposal({ id: "cp-new-1", proposerAgentId: "a1", kind: "new" });
    const newFromOffice = mkProposal({ id: "cp-new-2", proposerAgentId: undefined, kind: "new" });
    const remoteImport = mkProposal({
      id: "cp-remote",
      proposerAgentId: "remote:m-pc:a1",
      sourceMachine: "studio-pc",
      kind: "new",
    });
    const remoteNoAgent = mkProposal({
      id: "cp-remote-anon",
      proposerAgentId: undefined,
      sourceMachine: "studio-pc",
      kind: "new",
    });
    const appliedP = mkProposal({ id: "cp-done", proposerAgentId: "a1", status: "applied" });
    const all = [selfP, newFromAgent, newFromOffice, remoteImport, remoteNoAgent, appliedP];

    expect(pendingProposalsForTab(all, "a1").map((p) => p.id)).toEqual(["cp-self", "cp-new-1"]);
    expect(pendingProposalsForTab(all, "office-agent").map((p) => p.id)).toEqual(["cp-new-2"]);
    expect(pendingProposalsForTab(all, "other")).toEqual([]);
  });

  it("guards startConfigureChat on live non-clocked-out sessions", () => {
    const agent = mkAgent();
    expect(canStartConfigureChat(agent, { agentId: "a1", status: "running", cols: 80, rows: 24, lastActivityAt: 0 })).toBe(true);
    expect(canStartConfigureChat(agent, { agentId: "a1", status: "starting", cols: 80, rows: 24, lastActivityAt: 0 })).toBe(true);
    expect(canStartConfigureChat(agent, { agentId: "a1", status: "exited", cols: 80, rows: 24, lastActivityAt: 0 })).toBe(false);
    expect(canStartConfigureChat(agent, undefined)).toBe(false);
    expect(canStartConfigureChat(mkAgent({ clockedOut: true }), { agentId: "a1", status: "running", cols: 80, rows: 24, lastActivityAt: 0 })).toBe(false);
  });
});

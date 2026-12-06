// @vitest-environment jsdom
//
// src/renderer/profile/__tests__/useCharacterIo.test.ts
//
// 한 개짜리 가져오기: 같은 이름이 없으면 편집 중인 캐릭터의 draft에 싣고, 같은 이름이 있으면
// 덮어쓰기·새로 추가를 묻는다. 덮어쓰기 대상이 다른 캐릭터면 그 캐릭터를 바로 갱신하고,
// 추가면 새 캐릭터를 만든다 — 두 경우 모두 편집 중인 draft는 그대로다.
import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/appStore";
import type { AgentProfile } from "../../store/types";
import { serializeBundle } from "../characterIo";
import type { DraftProfile } from "../generate";

const api = vi.hoisted(() => ({
  importCharacterFile: vi.fn(),
  savePortrait: vi.fn(async () => undefined),
  saveSprite: vi.fn(async () => undefined),
  saveMinimi: vi.fn(async () => undefined),
  deletePortrait: vi.fn(async () => undefined),
  deleteSprite: vi.fn(async () => undefined),
  deleteMinimi: vi.fn(async () => undefined),
}));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));
vi.mock("../../store/persist", () => ({ flushPersistence: vi.fn(async () => undefined) }));
vi.mock("../../sprite/spriteCache", () => ({ loadSpritesFor: vi.fn(async () => undefined) }));
vi.mock("../../sprite/minimiCache", () => ({ loadMinimisFor: vi.fn(async () => undefined) }));

const { useCharacterIo } = await import("../useCharacterIo");

const profile = (id: string, name: string, over: Partial<AgentProfile> = {}): AgentProfile => ({
  id, name, role: "코더", seed: `s-${id}`, createdAt: 1, deskIndex: 0, archetype: "human", ...over,
});
const draftOf = (p: AgentProfile): DraftProfile => ({
  name: p.name, role: p.role, seed: p.seed, shell: "pwsh", startupCommand: "", personalityPrompt: "",
  portraitRequest: "", spriteRequest: "", minimiRequest: "", archetype: p.archetype ?? "auto", colors: {}, keyboardSound: "",
});

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.setState({
    agents: { a1: profile("a1", "Nova"), a2: profile("a2", "Bo", { shell: "bash" }) },
    agentOrder: ["a1", "a2"],
  });
});

/** a1(Nova)을 편집 중인 상태로 훅을 띄운다. */
function setup() {
  return renderHook(() => {
    const [draft, setDraft] = useState(() => draftOf(useAppStore.getState().agents.a1));
    const editingAgent = useAppStore((s) => s.agents.a1);
    return { draft, io: useCharacterIo({ draft, setDraft, editingAgent, editingAgentId: "a1" }) };
  });
}

const bundleText = (name: string) => serializeBundle({ name, role: "디자이너", seed: `seed-${name}` }, "UE5H");

it("같은 이름이 없으면 묻지 않고 편집 중인 캐릭터의 draft에 싣는다", async () => {
  api.importCharacterFile.mockResolvedValue(bundleText("Mina"));
  const { result } = setup();
  await act(() => result.current.io.onImportCharacter());
  expect(result.current.io.ioDuplicate).toBeNull();
  expect(result.current.draft).toMatchObject({ name: "Mina", role: "디자이너", seed: "seed-Mina", shell: "pwsh" });
  expect(api.savePortrait).toHaveBeenCalledWith("a1", "UE5H");
  expect(result.current.io.ioNote).toBe("가져왔습니다. ‘저장’을 눌러 반영하세요.");
});

it("편집 중인 캐릭터와 같은 이름이면 묻고, 덮어쓰기는 지금처럼 draft에 싣는다", async () => {
  api.importCharacterFile.mockResolvedValue(bundleText("nova"));
  const { result } = setup();
  await act(() => result.current.io.onImportCharacter());
  expect(result.current.io.ioDuplicate).toEqual({ name: "Nova", self: true });
  expect(api.savePortrait).not.toHaveBeenCalled();
  await act(() => result.current.io.onResolveDuplicate("overwrite"));
  expect(result.current.io.ioDuplicate).toBeNull();
  expect(result.current.draft.seed).toBe("seed-nova");
  expect(useAppStore.getState().agentOrder).toEqual(["a1", "a2"]);
});

it("다른 캐릭터와 같은 이름이면 덮어쓰기는 그 캐릭터를 갱신하고 draft는 그대로 둔다", async () => {
  api.importCharacterFile.mockResolvedValue(bundleText("BO"));
  const { result } = setup();
  await act(() => result.current.io.onImportCharacter());
  expect(result.current.io.ioDuplicate).toEqual({ name: "Bo", self: false });
  await act(() => result.current.io.onResolveDuplicate("overwrite"));
  const { agents, agentOrder } = useAppStore.getState();
  expect(agentOrder).toEqual(["a1", "a2"]);
  expect(agents.a2).toMatchObject({ name: "BO", role: "디자이너", seed: "seed-BO", shell: "bash" });
  expect(api.savePortrait).toHaveBeenCalledWith("a2", "UE5H");
  expect(result.current.draft.name).toBe("Nova");
  expect(result.current.io.ioNote).toBe("BO 캐릭터에 덮어썼습니다.");
});

it("새로 추가는 같은 이름으로 새 캐릭터를 만들고, 취소는 아무것도 하지 않는다", async () => {
  api.importCharacterFile.mockResolvedValue(bundleText("Bo"));
  const { result } = setup();
  await act(() => result.current.io.onImportCharacter());
  await act(() => result.current.io.onResolveDuplicate("add"));
  let { agents, agentOrder } = useAppStore.getState();
  expect(agentOrder).toHaveLength(3);
  expect(agents[agentOrder[2]]).toMatchObject({ name: "Bo", seed: "seed-Bo" });
  expect(agents.a2.seed).toBe("s-a2");
  expect(result.current.draft.name).toBe("Nova");
  expect(result.current.io.ioNote).toBe("새 캐릭터로 추가했습니다: Bo");

  await act(() => result.current.io.onImportCharacter());
  await act(() => result.current.io.onResolveDuplicate(null));
  ({ agents, agentOrder } = useAppStore.getState());
  expect(agentOrder).toHaveLength(3);
  expect(result.current.io.ioDuplicate).toBeNull();
});

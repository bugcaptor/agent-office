// @vitest-environment jsdom
//
// src/renderer/profile/__tests__/CharacterBatchDialog.test.tsx
//
// 캐릭터 묶음 창: 고른 캐릭터만 번들로 만들어 zip 쓰기에 넘기고, zip에서 읽은 번들은
// 같은 이름·잘못된 파일을 표시한 뒤 고른 것만 새 캐릭터로 만들고 그림을 저장한다. 같은 이름은
// 고른 대로 기존 캐릭터를 덮어쓰거나(로컬 환경은 유지, 그림은 번들 것으로 교체) 하나 더 만든다.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/appStore";
import type { AgentProfile } from "../../store/types";
import { parseCharacterBundle, type ZipTextEntry } from "@shared/types";
import { serializeBundle } from "../characterIo";

const api = vi.hoisted(() => ({
  loadPortrait: vi.fn(async (id: string) => (id === "a1" ? "UE5H" : null)),
  loadSprite: vi.fn(async () => null),
  loadMinimi: vi.fn(async () => null),
  exportCharactersZip: vi.fn(async () => "/tmp/out.zip"),
  importCharactersZip: vi.fn(),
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
vi.mock("../../workpanels/AgentFace", () => ({ AgentFace: () => null }));

const { CharacterBatchDialog } = await import("../CharacterBatchDialog");

const profile = (id: string, name: string): AgentProfile => ({ id, name, role: "코더", seed: `s-${id}`, createdAt: 1, deskIndex: 0, archetype: "human" });

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.setState({
    agents: { a1: profile("a1", "Nova"), a2: profile("a2", "Bo") },
    agentOrder: ["a1", "a2"],
    modal: { kind: "character-batch" },
  });
});
afterEach(cleanup);

it("내보내기는 고른 캐릭터만 번들로 만들어 zip 쓰기에 넘긴다", async () => {
  render(<CharacterBatchDialog />);
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /Bo/ }));
  fireEvent.click(within(dialog).getByRole("button", { name: "zip으로 내보내기 (1명)" }));
  await within(dialog).findByText("캐릭터 1명을 내보냈습니다: /tmp/out.zip");
  const [defaultName, , entries] = api.exportCharactersZip.mock.calls[0] as unknown as [string, string, ZipTextEntry[]];
  expect(defaultName).toMatch(/^agent-office-characters-\d{8}\.zip$/);
  expect(entries.map((e) => e.name)).toEqual(["Nova.aoc.json"]);
  const parsed = parseCharacterBundle(entries[0].content);
  expect(parsed.ok && parsed.bundle.portraitPngBase64).toBe("UE5H");
});

it("가져오기는 판정을 보이고 고른 번들만 새 캐릭터로 만든다", async () => {
  const bundle = (name: string, portrait?: string) =>
    serializeBundle({ name, role: "디자이너", seed: `seed-${name}` }, portrait);
  api.importCharactersZip.mockResolvedValue({
    entries: [
      { name: "Nova.aoc.json", content: bundle("Nova") },
      { name: "chars/Mina.aoc.json", content: bundle("Mina", "UE5H") },
      { name: "broken.json", content: "{" },
    ],
    skipped: [],
  });
  render(<CharacterBatchDialog />);
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "zip 고르기…" }));
  await within(dialog).findByText("같은 이름이 이미 있음");
  within(dialog).getByText("파일을 JSON으로 읽을 수 없습니다.");
  // 같은 이름(Nova)과 잘못된 파일은 처음에 꺼져 있다.
  fireEvent.click(within(dialog).getByRole("button", { name: "1명 가져오기" }));
  await within(dialog).findByText("캐릭터 1명을 가져왔습니다.");
  const { agents, agentOrder } = useAppStore.getState();
  expect(agentOrder).toHaveLength(3);
  const mina = agents[agentOrder[2]];
  expect(mina).toMatchObject({ name: "Mina", role: "디자이너", seed: "seed-Mina" });
  expect(mina.portraitUpdatedAt).toBeTypeOf("number");
  expect(api.savePortrait).toHaveBeenCalledWith(mina.id, "UE5H");
  expect(useAppStore.getState().sessions[mina.id]?.status).toBe("idle");
  await waitFor(() => expect(within(dialog).queryByRole("button", { name: /가져오기$/ })).toBeNull());
});

const zipOf = (...bundles: [string, string | undefined][]) => ({
  entries: bundles.map(([name, portrait]) => ({
    name: `${name}.aoc.json`,
    content: serializeBundle({ name, role: "디자이너", seed: `seed-${name}` }, portrait),
  })),
  skipped: [],
});

it("같은 이름을 켜면 기본은 덮어쓰기 — 기존 캐릭터를 갱신하고 로컬 환경은 남긴다", async () => {
  useAppStore.getState().updateAgent("a1", { shell: "pwsh", startupCommand: "npm i", portraitUpdatedAt: 3 });
  api.importCharactersZip.mockResolvedValue(zipOf(["nova", undefined]));
  render(<CharacterBatchDialog />);
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "zip 고르기…" }));
  const choice = await within(dialog).findByRole("combobox", { name: "nova: 같은 이름이 있을 때" });
  expect((choice as HTMLSelectElement).value).toBe("overwrite");
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /nova.aoc.json/ }));
  fireEvent.click(within(dialog).getByRole("button", { name: "1명 가져오기" }));
  await within(dialog).findByText("캐릭터 1명을 가져왔습니다. 그중 1명은 같은 이름의 캐릭터를 덮어썼습니다.");
  const { agents, agentOrder } = useAppStore.getState();
  expect(agentOrder).toEqual(["a1", "a2"]);
  expect(agents.a1).toMatchObject({ id: "a1", name: "nova", role: "디자이너", seed: "seed-nova", shell: "pwsh", startupCommand: "npm i" });
  expect(agents.a1.portraitUpdatedAt).toBeUndefined();
  expect(api.deletePortrait).toHaveBeenCalledWith("a1");
});

it("같은 이름에서 새로 추가를 고르면 같은 이름으로 하나 더 만든다", async () => {
  api.importCharactersZip.mockResolvedValue(zipOf(["Bo", "UE5H"]));
  render(<CharacterBatchDialog />);
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "zip 고르기…" }));
  const choice = await within(dialog).findByRole("combobox", { name: "Bo: 같은 이름이 있을 때" });
  fireEvent.change(choice, { target: { value: "add" } });
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /Bo\.aoc\.json/ }));
  fireEvent.click(within(dialog).getByRole("button", { name: "1명 가져오기" }));
  await within(dialog).findByText("캐릭터 1명을 가져왔습니다.");
  const { agents, agentOrder } = useAppStore.getState();
  expect(agentOrder).toHaveLength(3);
  expect(agents.a2.seed).toBe("s-a2");
  expect(agents[agentOrder[2]]).toMatchObject({ name: "Bo", seed: "seed-Bo" });
  expect(api.deletePortrait).not.toHaveBeenCalled();
});

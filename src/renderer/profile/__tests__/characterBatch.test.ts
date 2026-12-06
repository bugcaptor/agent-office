// src/renderer/profile/__tests__/characterBatch.test.ts
//
// 캐릭터 묶음 내보내기·가져오기 순수 계층: 저장된 프로필 → 번들 → 새 캐릭터 라운드트립,
// zip 파일 판정(같은 이름·잘못된 파일·읽지 못한 파일), 처음 선택, 파일명.
import { describe, expect, it } from "vitest";
import type { AgentProfile } from "@shared/types";
import {
  batchZipFileName,
  initialImportSelection,
  judgeZipEntries,
  portableFromProfile,
  profileFromBundle,
} from "../characterBatch";
import { serializeBundle } from "../characterIo";

const agent = (over: Partial<AgentProfile> = {}): AgentProfile => ({
  id: "a1",
  name: " Nova ",
  role: "코더",
  seed: "seed123",
  createdAt: 1,
  deskIndex: 0,
  archetype: "cat",
  colors: { hair: "#112233", skin: "" },
  shell: "pwsh",
  startupCommand: "source ./init.sh",
  personalityPrompt: " 성격 ",
  portraitRequest: "안경",
  portraitUpdatedAt: 5,
  shellAssist: true,
  ...over,
});

describe("portableFromProfile", () => {
  it("이식 필드만 담고 로컬 환경·id·그림 시각은 뺀다", () => {
    expect(portableFromProfile(agent())).toEqual({
      name: "Nova",
      role: "코더",
      seed: "seed123",
      archetype: "cat",
      colors: { hair: "#112233" },
      portraitRequest: "안경",
      spriteRequest: undefined,
      minimiRequest: undefined,
      personalityPrompt: "성격",
      keyboardSound: undefined,
    });
  });
});

describe("judgeZipEntries / profileFromBundle", () => {
  const nova = serializeBundle(portableFromProfile(agent()), "AAAA");
  const bo = serializeBundle(portableFromProfile(agent({ name: "Bo", archetype: undefined })));

  it("파일마다 판정하고 같은 이름은 표시한다", () => {
    const items = judgeZipEntries(
      { entries: [{ name: "x/Nova.aoc.json", content: nova }, { name: "Bo.aoc.json", content: bo }, { name: "bad.json", content: "{" }], skipped: ["huge.json"] },
      ["  nova"],
    );
    expect(items.map((i) => [i.file, i.ok, i.ok ? i.duplicate : i.error])).toEqual([
      ["x/Nova.aoc.json", true, true],
      ["Bo.aoc.json", true, false],
      ["bad.json", false, "bundle-not-json"],
      ["huge.json", false, "unreadable"],
    ]);
    expect(initialImportSelection(items)).toEqual([false, true, false, false]);
  });

  it("번들에서 새 id의 캐릭터를 만들고 로컬 환경은 비운다", () => {
    const [item] = judgeZipEntries({ entries: [{ name: "n.json", content: nova }], skipped: [] }, []);
    if (!item.ok) throw new Error("parse");
    const p = profileFromBundle(item.bundle, 7);
    expect(p.id).not.toBe("a1");
    expect(p).toMatchObject({ name: "Nova", role: "코더", seed: "seed123", archetype: "cat", deskIndex: 7, colors: { hair: "#112233" }, personalityPrompt: "성격", portraitRequest: "안경" });
    expect(p.shell).toBeUndefined();
    expect(p.startupCommand).toBeUndefined();
    expect(p.shellAssist).toBeUndefined();
    expect(p.portraitUpdatedAt).toBeUndefined();
  });

  it("아키타입이 없는 번들은 시드로 정한다", () => {
    const [item] = judgeZipEntries({ entries: [{ name: "b.json", content: bo }], skipped: [] }, []);
    if (!item.ok) throw new Error("parse");
    expect(profileFromBundle(item.bundle, 0).archetype).toBeTruthy();
  });
});

it("zip 기본 파일명에 날짜를 넣는다", () => {
  expect(batchZipFileName(new Date(2026, 11, 6))).toBe("agent-office-characters-20261206.zip");
});

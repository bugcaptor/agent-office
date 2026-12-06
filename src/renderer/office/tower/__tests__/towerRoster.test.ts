import { describe, expect, it } from "vitest";
import { rosterEntries, rosterState } from "../towerRoster";
import type { TowerCharacter } from "../towerTypes";

const ch = (id: string, atWork: boolean, waiting: boolean, name = id): TowerCharacter =>
  ({ id, profile: { id, name } as TowerCharacter["profile"], atWork, waiting });

describe("rosterState", () => {
  it("답 대기가 일하는 중보다 앞선다", () => {
    expect(rosterState({ waiting: true, atWork: true })).toBe("waiting");
    expect(rosterState({ waiting: false, atWork: true })).toBe("working");
    expect(rosterState({ waiting: false, atWork: false })).toBe("idle");
  });
});

describe("rosterEntries", () => {
  it("답 대기 → 일하는 중 → 쉬는 중, 묶음 안은 스냅샷 순서", () => {
    const list = rosterEntries([ch("a", false, false), ch("b", true, false), ch("c", true, true), ch("d", false, false), ch("e", true, false)]);
    expect(list.map((e) => `${e.id}:${e.state}`)).toEqual(["c:waiting", "b:working", "e:working", "a:idle", "d:idle"]);
  });

  it("이름이 비면 id", () => {
    expect(rosterEntries([ch("x", false, false, "")])[0].name).toBe("x");
  });
});

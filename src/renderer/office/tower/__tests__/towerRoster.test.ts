// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { rosterEntries, rosterState, TowerRoster } from "../towerRoster";
import type { TowerScene } from "../TowerScene";
import type { TowerCharacter, TowerHost } from "../towerTypes";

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

describe("TowerRoster hover", () => {
  it("항목에 마우스를 올리면 목록 왼쪽 경계(l.left)와 side='left'로 호버 이벤트를 보낸다", () => {
    const emitAgentHoverChanged = vi.fn();
    const raiseAgent = vi.fn();
    const host = {
      bus: { emitAgentHoverChanged },
      snapshot: () => ({ text: {} }),
    } as unknown as TowerHost;
    const scene = {
      characters: () => [ch("a1", true, false, "에이다")],
      drawFace: vi.fn(),
      raiseAgent,
      isHere: true,
    } as unknown as TowerScene;

    const el = document.createElement("div");
    const roster = new TowerRoster(el, scene, host);
    el.append(roster.root);
    roster.render();

    const list = roster.root.querySelector(".tower-roster-list") as HTMLElement;
    const item = roster.root.querySelector(".tower-roster-item") as HTMLElement;
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue({
      x: 860, y: 300, left: 860, top: 300, right: 992, bottom: 520, width: 132, height: 220, toJSON: () => ({}),
    });
    vi.spyOn(item, "getBoundingClientRect").mockReturnValue({
      x: 864, y: 310, left: 864, top: 310, right: 988, bottom: 338, width: 124, height: 28, toJSON: () => ({}),
    });

    item.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    expect(emitAgentHoverChanged).toHaveBeenCalledWith("a1", 860, 324, "left");
    expect(raiseAgent).toHaveBeenCalledWith("a1");

    roster.destroy();
  });
});

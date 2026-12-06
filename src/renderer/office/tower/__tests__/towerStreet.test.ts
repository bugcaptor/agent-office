import { describe, expect, it } from "vitest";
import { streetOrder, streetSplit, subjectOf } from "../towerStreet";
import { HERE_BUILDING, type TowerCharacter, type TowerRepo, type TowerSnapshot } from "../towerTypes";

const repo = (id: string, order: number, extra: Partial<TowerRepo> = {}): TowerRepo => ({ id, key: `k/${id}`, name: id, order, state: "idle", workers: 0, unread: 0, ...extra });
const char = (id: string, extra: Partial<TowerCharacter> = {}): TowerCharacter => ({ id, profile: { id, name: id, role: "", seed: id }, atWork: false, waiting: false, ...extra });
const text = { lobby: "L", meeting: "M", server: "S", vacation: "V", dropStart: () => "", zoomIn: "+", zoomOut: "-", zoomFit: "o", here: "이 머신" };

const snap = (extra: Partial<TowerSnapshot> = {}): TowerSnapshot => ({
  repos: [repo("a", 0)],
  characters: [char("p1")],
  text,
  buildings: [
    { id: "d-1", name: "studio", online: true, repos: [repo("x", 0)], characters: [], scene: "castle" },
    { id: "d-2", name: "laptop", online: false, repos: [], characters: [] },
  ],
  ...extra,
});

describe("거리 순서와 크게 볼 건물", () => {
  it("이 머신이 맨 왼쪽, 연동 머신은 호스트 순서", () => {
    expect(streetOrder(snap()).map((b) => [b.id, b.name, b.here])).toEqual([[HERE_BUILDING, "이 머신", true], ["d-1", "studio", false], ["d-2", "laptop", false]]);
  });

  it("옆 건물은 그 머신 풍경을 들고 온다(이 머신 건물은 setScene으로)", () => {
    expect(streetOrder(snap()).map((b) => b.scene)).toEqual([undefined, "castle", undefined]);
  });

  it("모르는 건물·없는 건물이면 이 머신", () => {
    expect(subjectOf(snap())).toBe(HERE_BUILDING);
    expect(subjectOf(snap({ building: "d-2" }))).toBe("d-2");
    expect(subjectOf(snap({ building: "d-9" }))).toBe(HERE_BUILDING);
    expect(subjectOf({ building: "d-1" })).toBe(HERE_BUILDING);
  });

  it("크게 보는 건물 앞은 왼쪽, 뒤는 오른쪽", () => {
    const all = streetOrder(snap());
    const here = streetSplit(all, HERE_BUILDING);
    expect([here.left.map((b) => b.id), here.right.map((b) => b.id)]).toEqual([[], ["d-1", "d-2"]]);
    const mid = streetSplit(all, "d-1");
    expect([mid.subject.id, mid.left.map((b) => b.id), mid.right.map((b) => b.id)]).toEqual(["d-1", [HERE_BUILDING], ["d-2"]]);
  });
});

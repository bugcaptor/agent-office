import { describe, expect, it } from "vitest";
import { MINI_BAND_H, MINI_GAP, MINI_MIN_VIEW, MINI_W, buildingSummary, miniTower, sideReserve, sideSlots, streetOrder, streetSplit, subjectOf, type StreetBuilding } from "../towerStreet";
import { HERE_BUILDING, type TowerCharacter, type TowerRepo, type TowerSnapshot } from "../towerTypes";
import { LOBBY_ID } from "../towerLayout";

const repo = (id: string, order: number, extra: Partial<TowerRepo> = {}): TowerRepo => ({ id, key: `k/${id}`, name: id, order, state: "idle", workers: 0, unread: 0, ...extra });
const char = (id: string, extra: Partial<TowerCharacter> = {}): TowerCharacter => ({ id, profile: { id, name: id, role: "", seed: id }, atWork: false, waiting: false, ...extra });
const text = { lobby: "L", meeting: "M", server: "S", vacation: "V", dropStart: () => "", zoomIn: "+", zoomOut: "-", zoomFit: "o", here: "이 머신" };

const snap = (extra: Partial<TowerSnapshot> = {}): TowerSnapshot => ({
  repos: [repo("a", 0)],
  characters: [char("p1")],
  text,
  buildings: [
    { id: "d-1", name: "studio", online: true, repos: [repo("x", 0)], characters: [] },
    { id: "d-2", name: "laptop", online: false, repos: [], characters: [] },
  ],
  ...extra,
});

describe("거리 순서와 크게 볼 건물", () => {
  it("이 머신이 맨 왼쪽, 연동 머신은 호스트 순서", () => {
    expect(streetOrder(snap()).map((b) => [b.id, b.name, b.here])).toEqual([[HERE_BUILDING, "이 머신", true], ["d-1", "studio", false], ["d-2", "laptop", false]]);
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

describe("옆 건물 자리", () => {
  it("건물이 없거나 화면이 좁으면 자리를 두지 않는다", () => {
    expect(sideReserve(0, 1400)).toBe(0);
    expect(sideReserve(2, MINI_MIN_VIEW - 1)).toBe(0);
  });

  it("건물 수만큼, 화면의 일부까지만", () => {
    expect(sideReserve(1, 1400)).toBe(MINI_W + 2 * MINI_GAP);
    expect(sideSlots(sideReserve(1, 1400))).toBe(1);
    const many = sideReserve(20, 1000);
    expect(many).toBeLessThan(1000 * 0.4);
    expect(sideSlots(many)).toBe(Math.floor((many - MINI_GAP) / (MINI_W + MINI_GAP)));
  });
});

describe("작은 건물 띠", () => {
  const b: StreetBuilding = {
    id: "d-1", name: "studio", online: true, here: false,
    repos: [repo("low", 0, { state: "working", workers: 1 }), repo("top", 1, { state: "human", workers: 1 })],
    characters: [char("w1", { atWork: true, repoKey: "k/low" }), char("w2", { atWork: true, waiting: true, repoKey: "k/top" }), char("rest"), char("lost", { atWork: true, repoKey: "k/none" })],
  };

  it("위층부터 저장소 → 회의실 → 로비 → 서버실, 땅 위는 음수", () => {
    const t = miniTower(b, 400);
    expect(t.bands.map((x) => x.id)).toEqual(["top", "low", "@meeting", LOBBY_ID, "@server"]);
    expect(t.bands[0].y).toBe(-t.above);
    expect(t.bands.find((x) => x.id === "@server")!.y).toBe(0);
    expect(t.above).toBe(2 * MINI_BAND_H.repo + MINI_BAND_H.meeting + MINI_BAND_H.lobby);
  });

  it("상태 등과 사람 점: 일하는 캐릭터는 그 저장소 층, 모르는 저장소·쉬는 캐릭터는 로비", () => {
    const t = miniTower(b, 400);
    const at = (id: string) => t.bands.find((x) => x.id === id)!;
    expect(at("top").light).toBe("alert");
    expect(at("top").people).toEqual(["waiting"]);
    expect(at("low").light).toBe("lit");
    expect(at(LOBBY_ID).people).toEqual(["idle", "working"]);
    expect(buildingSummary(b)).toEqual({ working: 2, waiting: 1 });
  });

  it("높으면 저장소 띠를 줄이고(최소 2px), 끊긴 건물은 불·사람이 없다", () => {
    const tall: StreetBuilding = { ...b, repos: Array.from({ length: 60 }, (_, i) => repo(`r${i}`, i)) };
    const t = miniTower(tall, 120);
    expect(t.bands[0].h).toBe(2);
    const off = miniTower({ ...b, online: false }, 400);
    expect(off.bands.every((x) => x.light === "dark" && !x.lit && x.people.length === 0)).toBe(true);
    expect(buildingSummary({ ...b, online: false })).toEqual({ working: 0, waiting: 0 });
  });
});

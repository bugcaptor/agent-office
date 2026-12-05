// src/renderer/office/tower/__tests__/towerLayout.test.ts
//
// 타워 순수 배치(사이드뷰): 층 순서(위층부터 저장소 → 회의실 → 로비 → 지하 서버실), 층 띠 모양(폭 20 × 높이 3, 로비 4,
// 맨 아래 줄만 걷는 바닥, 책상이 모자라면 그 층만 촘촘하게 8개), 고정 층의 회의실·안내 데스크·줄·라운지 위치, 저장소 단위
// 책상 배정.
import { describe, expect, it } from "vitest";
import { Tile, TILE_SIZE } from "../../map/mapData";
import { isWalkable } from "../../world/pathing";
import {
  LOBBY_ID,
  LOUNGE,
  MEETING_ID,
  SERVER_ID,
  TOWER_WIDTH,
  assignTowerDesks,
  buildTower,
  floorAtRow,
  floorIdOfRepoKey,
  reorderFloors,
  repoDropIndex,
  towerDemand,
  towerLight,
  type TowerRepoInput,
} from "../towerLayout";

const repo = (id: string, order: number): TowerRepoInput => ({ id, key: `github.com/x/${id}`, name: id, order });
const REPOS = [repo("a", 0), repo("b", 1), repo("c", 2)];

describe("buildTower", () => {
  it("층은 위에서부터 저장소(order 큰 것 먼저) → 회의실 → 로비 → 지하 서버실", () => {
    const t = buildTower({ repos: REPOS });
    expect(t.floors.map((f) => f.id)).toEqual(["c", "b", "a", MEETING_ID, LOBBY_ID, SERVER_ID]);
    expect(t.floors.map((f) => f.kind)).toEqual(["repo", "repo", "repo", "meeting", "lobby", "server"]);
  });

  it("층 띠는 이어 붙고 맵은 폭 20, 맨 아래 기초 한 줄", () => {
    const t = buildTower({ repos: REPOS });
    expect(t.map.width).toBe(TOWER_WIDTH);
    let y = 0;
    for (const f of t.floors) {
      expect(f.y).toBe(y);
      y += f.h;
    }
    expect(t.map.height).toBe(y + 1);
    expect(t.map.tiles).toHaveLength(t.map.height);
    for (const row of t.map.tiles) expect(row).toHaveLength(TOWER_WIDTH);
    expect(t.map.tiles[t.map.height - 1].every((c) => c === Tile.Wall)).toBe(true);
  });

  it("저장소 층은 높이 3, 바닥 줄 하나만 걷고 책상 4개는 그 줄의 좌석", () => {
    const t = buildTower({ repos: [repo("a", 0)] });
    const f = t.floors[0];
    expect(f.h).toBe(3);
    expect(f.deskCount).toBe(4);
    expect(f.desks).toHaveLength(4);
    const walk = f.y + f.h - 1;
    for (let ty = f.y; ty < walk; ty++) for (let tx = 0; tx < TOWER_WIDTH; tx++) expect(isWalkable(t.map, tx, ty)).toBe(false);
    for (let tx = 1; tx <= 18; tx++) expect(isWalkable(t.map, tx, walk)).toBe(true);
    expect(isWalkable(t.map, 0, walk)).toBe(false);
    expect(isWalkable(t.map, 19, walk)).toBe(false);
    for (const d of f.desks) {
      expect(d.seat.ty).toBe(walk);
      expect(d.seat.sinkPx).toBeLessThan(0); // 의자 위로 앉는다
    }
  });

  it("책상이 모자란 층만 촘촘하게 8개(높이는 그대로)", () => {
    const t = buildTower({ repos: REPOS, demand: new Map([["b", 5]]) });
    const byId = new Map(t.floors.map((f) => [f.id, f]));
    expect(byId.get("b")!.h).toBe(3);
    expect(byId.get("b")!.desks).toHaveLength(8);
    expect(byId.get("a")!.desks).toHaveLength(4);
    const xs = byId.get("b")!.desks.map((d) => d.seat.tx);
    expect(new Set(xs).size).toBe(8);
    for (const x of xs) expect(x >= 1 && x <= 17).toBe(true);
  });

  it("엘리베이터 문(tx18)은 층마다 바닥 줄, 문 왼쪽 칸도 걸을 수 있다", () => {
    const t = buildTower({ repos: REPOS });
    expect(t.map.elevator!.tx).toBe(18);
    expect(t.map.elevator!.doorRows).toEqual(t.floors.map((f) => f.y + f.h - 1));
    expect(t.floors[t.map.elevator!.home].id).toBe(LOBBY_ID);
    for (const ty of t.map.elevator!.doorRows) {
      expect(isWalkable(t.map, 18, ty)).toBe(true);
      expect(isWalkable(t.map, 17, ty)).toBe(true);
    }
  });

  it("로비(높이 4)에 안내 데스크·줄·라운지·공용 책상, 회의실 층에 회의실이 있다 — 모두 바닥 줄", () => {
    const t = buildTower({ repos: REPOS });
    const lobby = t.floors.find((f) => f.id === LOBBY_ID)!;
    const meeting = t.floors.find((f) => f.id === MEETING_ID)!;
    expect(lobby.h).toBe(4);
    const lobbyWalk = lobby.y + lobby.h - 1;
    const boss = t.map.bossDesk!;
    expect(boss.y + boss.h - 1).toBe(lobbyWalk);
    for (const s of t.map.queueSlots!) {
      expect(s.ty).toBe(lobbyWalk);
      expect(isWalkable(t.map, s.tx, s.ty)).toBe(true);
    }
    const br = t.map.breakRoom!;
    expect(br.y).toBe(lobbyWalk);
    expect(br.h).toBe(1);
    expect(lobby.desks.length).toBe(3);
    for (const d of lobby.desks) expect(d.seat.ty).toBe(lobbyWalk);
    const room = t.map.meetingRoom!;
    expect(room.rect.y).toBe(meeting.y + meeting.h - 1);
    for (const s of room.seats) expect(t.map.tiles[s.ty][s.tx]).toBe(Tile.MeetingFloor);
    expect(room.seats[0].facing).toBe("right");
    expect(room.seats[room.seats.length - 1].facing).toBe("left");
  });

  it("공용 책상도 모자라면 로비에서 촘촘하게 4개", () => {
    const t = buildTower({ repos: [], demand: new Map([[LOBBY_ID, 4]]) });
    const lobby = t.floors.find((f) => f.id === LOBBY_ID)!;
    expect(lobby.desks.length).toBe(4);
    expect(t.map.desks).toHaveLength(4);
  });

  it("맵의 책상은 층 책상을 모은 것이고 인덱스가 순서대로다", () => {
    const t = buildTower({ repos: REPOS });
    const all = t.floors.flatMap((f) => f.desks);
    expect(all).toEqual([...t.map.desks]);
    t.map.desks.forEach((d, i) => expect(d.index).toBe(i));
  });

  it("층 띠(floorBands)가 맵에 실린다", () => {
    const t = buildTower({ repos: REPOS });
    expect(t.map.floorBands).toEqual(t.floors.map((f) => ({ y: f.y, h: f.h })));
  });

  it("같은 입력이면 같은 맵 객체 모양(결정적)", () => {
    const a = buildTower({ repos: REPOS, demand: new Map([["a", 2]]) });
    const b = buildTower({ repos: [...REPOS].reverse(), demand: new Map([["a", 2]]) });
    expect(a.map.tiles).toEqual(b.map.tiles);
    expect(a.shapeKey).toBe(b.shapeKey);
  });
});

describe("floorAtRow · floorIdOfRepoKey", () => {
  it("타일 줄 → 그 줄이 속한 층", () => {
    const t = buildTower({ repos: REPOS });
    for (const f of t.floors) {
      expect(floorAtRow(t, f.y)?.id).toBe(f.id);
      expect(floorAtRow(t, f.y + f.h - 1)?.id).toBe(f.id);
    }
    expect(floorAtRow(t, -1)).toBeNull();
    expect(floorAtRow(t, t.map.height - 1)).toBeNull(); // 기초
  });

  it("세션 저장소 key → 층 id, 홈·모르는 저장소는 로비", () => {
    expect(floorIdOfRepoKey(REPOS, "github.com/x/b")).toBe("b");
    expect(floorIdOfRepoKey(REPOS, undefined)).toBe(LOBBY_ID);
    expect(floorIdOfRepoKey(REPOS, "github.com/x/zzz")).toBe(LOBBY_ID);
  });
});

describe("assignTowerDesks", () => {
  const t = buildTower({ repos: REPOS });
  const deskFloor = (index: number) => t.floors.find((f) => f.desks.some((d) => d.index === index))!.id;

  it("일하는 캐릭터는 자기 저장소 층 책상에 앉는다", () => {
    const out = assignTowerDesks(t, [{ id: "p1", floorId: "b" }, { id: "p2", floorId: "c" }, { id: "p3", floorId: LOBBY_ID }]);
    expect(deskFloor(out.get("p1")!.desk.index)).toBe("b");
    expect(deskFloor(out.get("p2")!.desk.index)).toBe("c");
    expect(deskFloor(out.get("p3")!.desk.index)).toBe(LOBBY_ID);
  });

  it("같은 층 안에서는 직전 자리를 지킨다", () => {
    const first = assignTowerDesks(t, [{ id: "p1", floorId: "a" }]);
    const prev = new Map([["p1", { floorId: "a", slot: 3 }]]);
    const kept = assignTowerDesks(t, [{ id: "p1", floorId: "a" }, { id: "p2", floorId: "a" }, { id: "p3", floorId: "a" }], prev);
    expect(kept.get("p1")!.slot).toBe(3);
    expect(first.get("p1")!.floorId).toBe("a");
  });

  it("다른 층으로 옮기면 직전 자리를 버리고 새 층에서 정한다", () => {
    const prev = new Map([["p1", { floorId: "a", slot: 3 }]]);
    const out = assignTowerDesks(t, [{ id: "p1", floorId: "b" }], prev);
    expect(out.get("p1")!.floorId).toBe("b");
    expect(deskFloor(out.get("p1")!.desk.index)).toBe("b");
  });

  it("충돌 없이, 입력 순서와 무관하게", () => {
    const ws = ["p1", "p2", "p3", "p4"].map((id) => ({ id, floorId: "a" }));
    const x = assignTowerDesks(t, ws);
    const y = assignTowerDesks(t, [...ws].reverse());
    expect([...x].map(([id, d]) => [id, d.slot]).sort()).toEqual([...y].map(([id, d]) => [id, d.slot]).sort());
    expect(new Set([...x.values()].map((d) => d.slot)).size).toBe(4);
  });

  it("책상보다 사람이 많으면 남는 사람은 로비가 아니라 그 층 선 자리에 선다", () => {
    const ws = ["p1", "p2", "p3", "p4", "p5"].map((id) => ({ id, floorId: "a" }));
    const out = assignTowerDesks(t, ws);
    expect(out.size).toBe(5);
    const a = t.floors.find((f) => f.id === "a")!;
    const standing = [...out.values()].filter((s) => s.slot >= a.desks.length);
    expect(standing).toHaveLength(1);
    expect(standing[0].floorId).toBe("a");
    expect(a.stands).toContain(standing[0].desk);
    // 선 자리는 좌석 칸이 아닌 그 층 바닥 줄, 발은 바닥선, 인덱스는 맵 책상과 겹치지 않는다.
    expect(standing[0].desk.index).toBeLessThan(0);
    expect(standing[0].desk.seat.sinkPx).toBe(0);
    expect(a.desks.map((d) => d.seat.tx)).not.toContain(standing[0].desk.seat.tx);
    expect(standing[0].desk.seat.ty).toBe(a.desks[0].seat.ty);
  });

  it("선 자리도 같은 층이면 직전 자리를 지키고, 층 모양이 같으면 같은 객체다", () => {
    const ws = ["p1", "p2", "p3", "p4", "p5", "p6"].map((id) => ({ id, floorId: "a" }));
    const first = assignTowerDesks(t, ws);
    const prev = new Map([...first].map(([id, s]) => [id, { floorId: s.floorId, slot: s.slot }]));
    const again = assignTowerDesks(t, [...ws].reverse(), prev);
    for (const [id, s] of first) expect(again.get(id)!.desk).toBe(s.desk);
    expect(buildTower({ repos: REPOS }).floors.find((f) => f.id === "a")!.stands.map((d) => d.seat.tx)).toEqual(
      t.floors.find((f) => f.id === "a")!.stands.map((d) => d.seat.tx),
    );
  });

  it("로비 선 자리는 라운지를 비운다", () => {
    const lobby = t.floors.find((f) => f.id === LOBBY_ID)!;
    expect(lobby.stands.length).toBeGreaterThan(0);
    expect(Math.min(...lobby.stands.map((d) => d.seat.tx))).toBeGreaterThanOrEqual(LOUNGE.x + LOUNGE.w);
  });

  it("층이 없는 저장소 id면 로비 공용 책상으로", () => {
    const out = assignTowerDesks(t, [{ id: "p1", floorId: "gone" }]);
    expect(out.get("p1")!.floorId).toBe(LOBBY_ID);
  });
});

describe("towerDemand", () => {
  it("층별 일하는 캐릭터 수", () => {
    const d = towerDemand([{ id: "1", floorId: "a" }, { id: "2", floorId: "a" }, { id: "3", floorId: LOBBY_ID }]);
    expect(d.get("a")).toBe(2);
    expect(d.get(LOBBY_ID)).toBe(1);
  });
});

describe("towerLight", () => {
  it("답 대기 > 작업 중 > 안 읽음 > 사람만 있음 > 빈 층", () => {
    expect(towerLight("human", 1)).toBe("alert");
    expect(towerLight("working", 1)).toBe("lit");
    expect(towerLight("unread", 0)).toBe("unread");
    expect(towerLight("idle", 1)).toBe("dim");
    expect(towerLight("idle", 0)).toBe("dark");
  });
});

describe("간판 끌어 층 순서 바꾸기", () => {
  it("드롭한 줄의 저장소 층 자리(아래층부터 인덱스)", () => {
    const t = buildTower({ repos: REPOS });
    const c = t.floors.find((f) => f.id === "c")!;
    const a = t.floors.find((f) => f.id === "a")!;
    expect(repoDropIndex(t, c.y + 1)).toBe(2);
    expect(repoDropIndex(t, a.y + 2)).toBe(0);
    // 저장소 층 위(지붕 위)는 맨 위, 아래(회의실·로비)는 맨 아래.
    expect(repoDropIndex(t, -3)).toBe(2);
    expect(repoDropIndex(t, t.map.height - 2)).toBe(0);
  });

  it("끈 층을 그 자리로 옮긴 아래층부터 id 목록", () => {
    expect(reorderFloors(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
    expect(reorderFloors(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(reorderFloors(["a", "b", "c"], "b", 1)).toEqual(["a", "b", "c"]);
    expect(reorderFloors(["a", "b"], "zz", 0)).toEqual(["a", "b"]);
  });
});

describe("좌표", () => {
  it("TILE_SIZE 기준 층 픽셀 범위", () => {
    const t = buildTower({ repos: REPOS });
    expect(t.map.height * TILE_SIZE).toBeGreaterThan(0);
  });
});

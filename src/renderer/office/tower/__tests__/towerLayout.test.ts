// src/renderer/office/tower/__tests__/towerLayout.test.ts
//
// 타워 순수 배치: 층 순서(위층부터 저장소 → 회의실 → 로비 → 지하 서버실), 층 띠 모양(폭 20 × 높이 4, 책상이
// 모자라면 그 층만 책상 줄 하나 더), 고정 층의 회의실·보스 책상·줄·탕비실 위치, 저장소 단위 책상 배정.
import { describe, expect, it } from "vitest";
import { Tile, TILE_SIZE } from "../../map/mapData";
import { isWalkable } from "../../world/pathing";
import {
  LOBBY_ID,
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

  it("저장소 층은 높이 4에 책상 4개, 첫 줄은 벽(층 슬래브)", () => {
    const t = buildTower({ repos: [repo("a", 0)] });
    const f = t.floors[0];
    expect(f.h).toBe(4);
    expect(f.deskRows).toBe(1);
    expect(f.desks).toHaveLength(4);
    expect(t.map.tiles[f.y].every((c) => c === Tile.Wall)).toBe(true);
    for (const d of f.desks) {
      expect(d.seat.ty).toBe(f.y + 1);
      expect(t.map.tiles[d.seat.ty + 1][d.seat.tx]).toBe(Tile.DeskTop);
    }
  });

  it("책상이 모자란 층만 책상 줄을 하나 더 둔다(높이 6, 책상 8)", () => {
    const t = buildTower({ repos: REPOS, demand: new Map([["b", 5]]) });
    const byId = new Map(t.floors.map((f) => [f.id, f]));
    expect(byId.get("b")!.h).toBe(6);
    expect(byId.get("b")!.desks).toHaveLength(8);
    expect(byId.get("a")!.h).toBe(4);
    expect(byId.get("c")!.h).toBe(4);
  });

  it("엘리베이터 칸: 각 층 오른쪽 끝(tx18)은 맨 아래 줄만 걸을 수 있다", () => {
    const t = buildTower({ repos: REPOS });
    for (const f of t.floors) {
      for (let ty = f.y + 1; ty < f.y + f.h; ty++) {
        const last = ty === f.y + f.h - 1;
        expect(isWalkable(t.map, 18, ty)).toBe(last);
      }
    }
  });

  it("로비에 보스 책상·줄·탕비실·공용 책상, 회의실 층에 회의실이 있다", () => {
    const t = buildTower({ repos: REPOS });
    const lobby = t.floors.find((f) => f.id === LOBBY_ID)!;
    const meeting = t.floors.find((f) => f.id === MEETING_ID)!;
    const inBand = (ty: number, f: { y: number; h: number }) => ty > f.y && ty < f.y + f.h;
    const boss = t.map.bossDesk!;
    expect(inBand(boss.y, lobby) && inBand(boss.y + boss.h - 1, lobby)).toBe(true);
    for (const s of t.map.queueSlots!) {
      expect(inBand(s.ty, lobby)).toBe(true);
      expect(isWalkable(t.map, s.tx, s.ty)).toBe(true);
    }
    const br = t.map.breakRoom!;
    expect(inBand(br.y, lobby) && inBand(br.y + br.h - 1, lobby)).toBe(true);
    expect(lobby.desks.length).toBe(3);
    for (const d of lobby.desks) expect(inBand(d.seat.ty, lobby)).toBe(true);
    const room = t.map.meetingRoom!;
    expect(inBand(room.rect.y, meeting) && inBand(room.rect.y + room.rect.h - 1, meeting)).toBe(true);
    for (const s of room.seats) expect(t.map.tiles[s.ty][s.tx]).toBe(Tile.MeetingFloor);
  });

  it("공용 책상도 모자라면 로비에 줄을 더한다", () => {
    const t = buildTower({ repos: [], demand: new Map([[LOBBY_ID, 4]]) });
    const lobby = t.floors.find((f) => f.id === LOBBY_ID)!;
    expect(lobby.desks.length).toBe(6);
    expect(t.map.desks).toHaveLength(6);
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

  it("책상보다 사람이 많으면 남는 사람은 책상이 없다", () => {
    const ws = ["p1", "p2", "p3", "p4", "p5"].map((id) => ({ id, floorId: "a" }));
    expect(assignTowerDesks(t, ws).size).toBe(4);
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

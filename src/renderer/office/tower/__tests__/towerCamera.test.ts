import { describe, expect, it } from "vitest";
import {
  FAR_BAND_H,
  FAR_ZOOM,
  ROOF_PX,
  buildFarBands,
  centerFloorView,
  farBandAt,
  farYOfWorld,
  fitView,
  focusFloorView,
  isFar,
  maxZoom,
  parseSavedView,
  scrollView,
  snapZoom,
  stepZoom,
  towerCamera,
  zoomUnit,
  visibleRows,
  worldYOfFar,
  zoomViewAt,
  type FarFloorInput,
  type TowerFrame,
} from "../towerCamera";

const S = 16;
// 위층부터: 저장소 3층(높이 4) → 회의실(4) → 로비(9) → 서버실(4) → 기초 1줄 = 34줄.
const FLOORS: FarFloorInput[] = [
  { id: "c", kind: "repo", y: 0, h: 4 },
  { id: "b", kind: "repo", y: 4, h: 4 },
  { id: "a", kind: "repo", y: 8, h: 4 },
  { id: "@meeting", kind: "meeting", y: 12, h: 4 },
  { id: "@lobby", kind: "lobby", y: 16, h: 9 },
  { id: "@server", kind: "server", y: 25, h: 4 },
];
const MAP_H = 30 * S;
const frame = (viewW: number, viewH: number, floors = FLOORS, mapPxH = MAP_H): TowerFrame => ({
  viewW, viewH, mapPxW: 320, mapPxH, far: buildFarBands(floors, S),
});

describe("towerCamera 가까이 보기", () => {
  it("다 들어가면 가운데, 굴리지 않는다", () => {
    const c = towerCamera(frame(1000, 2000), { zoom: 2, fromBottom: 0 });
    expect(c.far).toBe(false);
    expect(c.scale).toBe(2);
    expect(c.scrollable).toBe(false);
    expect(c.x).toBe(180);
    expect(c.y).toBe(Math.floor((2000 - (MAP_H + ROOF_PX) * 2) / 2) + ROOF_PX * 2);
  });

  it("높으면 fromBottom을 범위 안으로 잘라 바닥(로비)부터 지붕까지만 굴린다", () => {
    const f = frame(700, 600);
    const low = towerCamera(f, { zoom: 2, fromBottom: -999 });
    expect(low.y + MAP_H * 2).toBe(600); // 바닥이 화면 아래에 붙는다
    const high = towerCamera(f, { zoom: 2, fromBottom: 99999 });
    expect(high.y).toBe(ROOF_PX * 2); // 지붕이 화면 위에 붙는다
    expect(high.view.fromBottom).toBeGreaterThan(low.view.fromBottom);
  });

  it("배율은 폭을 넘지 않는다", () => {
    expect(maxZoom(700, 320)).toBe(2);
    expect(maxZoom(300, 320)).toBe(1);
    expect(towerCamera(frame(700, 600), { zoom: 5, fromBottom: 0 }).scale).toBe(2);
  });

  it("보이는 줄 범위", () => {
    const c = towerCamera(frame(700, 320), { zoom: 2, fromBottom: 0 });
    const rows = visibleRows(c, 320, S)!;
    expect(rows.bottom).toBeGreaterThanOrEqual(30);
    expect(rows.bottom - rows.top).toBeLessThanOrEqual(12);
  });
});

describe("배율 단계", () => {
  it("멀리 보기 ↔ 1 ↔ … ↔ 최대", () => {
    expect(stepZoom(1, -1, 3)).toBe(FAR_ZOOM);
    expect(stepZoom(FAR_ZOOM, -1, 3)).toBe(FAR_ZOOM);
    expect(stepZoom(FAR_ZOOM, 1, 3)).toBe(1);
    expect(stepZoom(2, 1, 3)).toBe(3);
    expect(stepZoom(3, 1, 3)).toBe(3);
    expect(isFar(FAR_ZOOM)).toBe(true);
    expect(isFar(1)).toBe(false);
  });

  it("커서 아래 월드 점을 지킨다", () => {
    const f = frame(1000, 400);
    const c = towerCamera(f, { zoom: 2, fromBottom: 200 });
    const sy = 100;
    const wy = (sy - c.y) / c.scale;
    const c3 = towerCamera(f, zoomViewAt(f, c, 3, sy));
    expect((sy - c3.y) / c3.scale).toBeCloseTo(wy, 0);
  });

  it("굴리기: 양수는 아래층 쪽", () => {
    const f = frame(700, 300);
    const c = towerCamera(f, { zoom: 2, fromBottom: 200 });
    expect(scrollView(f, c, 40).fromBottom).toBe(c.view.fromBottom - 20);
  });
});

describe("멀리 보기 띠", () => {
  it("층마다 종류별 높이로 이어 붙는다", () => {
    const far = buildFarBands(FLOORS, S);
    expect(far.bands.map((b) => b.h)).toEqual([FAR_BAND_H.repo, FAR_BAND_H.repo, FAR_BAND_H.repo, FAR_BAND_H.meeting, FAR_BAND_H.lobby, FAR_BAND_H.server]);
    expect(far.height).toBe(far.bands.reduce((n, b) => n + b.h, 0));
    expect(farBandAt(far, far.bands[4].y + 1)?.id).toBe("@lobby");
    expect(farBandAt(far, -1)).toBeNull();
  });

  it("월드 y ↔ 띠 y는 서로 역이다", () => {
    const far = buildFarBands(FLOORS, S);
    for (const wy of [-20, 0, 33, 64, 200, 300, 470, 600]) expect(worldYOfFar(far, farYOfWorld(far, wy))).toBeCloseTo(wy, 6);
    // 층 가운데는 띠 가운데로.
    expect(farYOfWorld(far, (16 + 4.5) * S)).toBeCloseTo(far.bands[4].y + far.bands[4].h / 2, 6);
  });

  it("저장소 30개도 한 화면(720px)에 다 들어간다", () => {
    const many: FarFloorInput[] = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, kind: "repo" as const, y: i * 4, h: 4 }));
    many.push({ id: "@meeting", kind: "meeting", y: 120, h: 4 }, { id: "@lobby", kind: "lobby", y: 124, h: 9 }, { id: "@server", kind: "server", y: 133, h: 4 });
    const f = frame(800, 720, many, 138 * S);
    const c = towerCamera(f, { zoom: FAR_ZOOM, fromBottom: 0 });
    expect(c.far).toBe(true);
    expect(c.scrollable).toBe(false);
    expect(c.width).toBeLessThanOrEqual(800);
  });

  it("멀리 보기에서도 넘치면 굴리고, 보던 층이 가운데 남는다", () => {
    const f = frame(400, 60);
    const near = towerCamera(f, { zoom: 2, fromBottom: MAP_H - (16 + 4.5) * S }); // 로비 가운데
    const farCam = towerCamera(f, zoomViewAt(f, near, FAR_ZOOM, 30));
    expect(farCam.far).toBe(true);
    expect(farCam.scrollable).toBe(true);
    const band = farBandAt(f.far, 30 - farCam.y);
    expect(band?.id).toBe("@lobby");
  });
});

describe("맞춤과 초점", () => {
  it("로비와 일하는 층이 다 보이는 가장 큰 배율", () => {
    const f = frame(1000, 700);
    const v = fitView(f, FLOORS, new Set(["@lobby", "a"]), S);
    // a(8..12) ~ 로비(16..25) = 17줄 = 272px → 배율 2(544 ≤ 700), 3은 816 > 700.
    expect(v.zoom).toBe(2);
    expect(v.fromBottom).toBe(MAP_H - ((8 + 25) / 2) * S);
  });

  it("다 안 들어가면 멀리 보기", () => {
    const f = frame(1000, 200);
    expect(isFar(fitView(f, FLOORS, new Set(["@lobby", "c"]), S).zoom)).toBe(true);
  });

  it("층 초점: 멀리 보기면 가까이로 들어가고, 아니면 배율을 지킨다", () => {
    const f = frame(1000, 700);
    const lobby = FLOORS[4];
    const v = focusFloorView(f, { zoom: FAR_ZOOM, fromBottom: 0 }, lobby, S);
    expect(v.zoom).toBe(3);
    expect(v.fromBottom).toBe(MAP_H - (16 + 4.5) * S);
    expect(focusFloorView(f, { zoom: 2, fromBottom: 0 }, lobby, S).zoom).toBe(2);
  });
});

describe("희망 보기와 잘린 보기", () => {
  it("화면이 좁아 잘린 배율은 희망 보기를 바꾸지 않아, 화면이 넓어지면 고른 배율로 돌아온다", () => {
    const want = { zoom: 3, fromBottom: 200 };
    const narrow = towerCamera(frame(700, 600), want);
    expect(narrow.scale).toBe(2); // 업무 패널을 펼쳐 좁아졌다
    expect(want).toEqual({ zoom: 3, fromBottom: 200 });
    expect(towerCamera(frame(1000, 600), want).scale).toBe(3);
  });

  it("배율 단계는 지금 보이는 배율에서 센다(희망 배율이 커도 한 번에 줄어든다)", () => {
    const shown = towerCamera(frame(700, 600), { zoom: 5, fromBottom: 0 }).view.zoom;
    expect(stepZoom(shown, -1, maxZoom(700, 320))).toBe(1);
  });

  it("층 가운데로 옮기기는 배율을 바꾸지 않는다(멀리 보기도 그대로)", () => {
    const lobby = FLOORS[4];
    expect(centerFloorView({ mapPxH: MAP_H }, { zoom: 2, fromBottom: 0 }, lobby, S)).toEqual({ zoom: 2, fromBottom: MAP_H - (16 + 4.5) * S });
    expect(centerFloorView({ mapPxH: MAP_H }, { zoom: FAR_ZOOM, fromBottom: 0 }, lobby, S).zoom).toBe(FAR_ZOOM);
  });

  it("저장해 둔 보기는 모양이 맞을 때만 쓴다", () => {
    expect(parseSavedView({ zoom: 3, fromBottom: 120.5 })).toEqual({ zoom: 3, fromBottom: 120.5 });
    expect(parseSavedView({ zoom: 0.3, fromBottom: 0 })).toEqual({ zoom: FAR_ZOOM, fromBottom: 0 });
    expect(parseSavedView({ zoom: 99, fromBottom: 0 })).toBeNull();
    expect(parseSavedView({ zoom: "2", fromBottom: 0 })).toBeNull();
    expect(parseSavedView({ zoom: 2, fromBottom: Number.NaN })).toBeNull();
    expect(parseSavedView(null)).toBeNull();
  });
});

describe("그림 밀도 배율 단위(기기 px / 그림 px가 정수)", () => {
  it("배율 단위: 레티나 2 → 1, 보통 화면 1·3 → 2", () => {
    expect(zoomUnit(2)).toBe(1);
    expect(zoomUnit(1)).toBe(2);
    expect(zoomUnit(3)).toBe(2);
    expect(zoomUnit()).toBe(1);
  });

  it("dpr 1이면 짝수 배율만 쓴다(멀리 ↔ 2 ↔ 4), 단위도 안 들어가면 1", () => {
    expect(maxZoom(1000, 320, 2)).toBe(2);
    expect(maxZoom(1300, 320, 2)).toBe(4);
    expect(maxZoom(500, 320, 2)).toBe(1);
    expect(snapZoom(3, 4, 2)).toBe(2);
    expect(stepZoom(FAR_ZOOM, 1, 4, 2)).toBe(2);
    expect(stepZoom(2, 1, 4, 2)).toBe(4);
    expect(stepZoom(2, -1, 4, 2)).toBe(FAR_ZOOM);
    const f = { ...frame(1300, 2000), pixelRatio: 1 };
    expect(towerCamera(f, { zoom: 3, fromBottom: 0 }).scale).toBe(2);
    expect(towerCamera(f, { zoom: 6, fromBottom: 0 }).scale).toBe(4);
  });

  it("dpr 2면 모든 정수 배율", () => {
    const f = { ...frame(1000, 2000), pixelRatio: 2 };
    expect(towerCamera(f, { zoom: 3, fromBottom: 0 }).scale).toBe(3);
  });
});

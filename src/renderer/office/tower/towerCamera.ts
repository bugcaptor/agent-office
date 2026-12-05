// src/renderer/office/tower/towerCamera.ts
//
// 타워 카메라(순수). 보기 상태는 배율(`zoom`)과 화면 가운데가 맵 바닥에서 얼마나 위인가(`fromBottom`, 월드 px)다. 바닥 기준이라
// 위층이 늘어도 로비·지하가 제자리에 보인다.
//
// - 가까이 보기(zoom ≥ 1): 정수 배율로 타일을 그린다. 폭이 넘치지 않는 데까지만 키운다.
// - 멀리 보기(zoom < FAR_THRESHOLD): 타일 대신 층마다 얇은 띠(간판 이름·불빛·사람 점)를 화면 px로 그린다. 띠 좌표는 층 단위로
//   월드 y와 이어진다(`farYOfWorld`/`worldYOfFar`) — 배율을 바꿔도 보던 층이 가운데에 남는다.
// - 맞춤(`fitView`): 로비와 일하는 층이 다 보이는 가장 큰 배율, 다 안 들어가면 멀리 보기. 저절로 부르지 않는다 — 건물을 처음 볼 때
//   한 번(기억한 보기가 없을 때)과 ◎ 단추에서만.
// - 보기 상태는 사람이 고른 값(희망 보기)이다. 화면이 좁아 배율이 잘려도(`towerCamera`가 돌려주는 `view`) 희망 보기를 덮어쓰지
//   않는다 — 화면이 다시 넓어지면 고른 배율로 돌아온다. 조작(굴리기·배율 단계)은 지금 보이는(잘린) 보기에서 계산해 희망 보기로 쓴다.
// 그림(띠 높이·색)은 다음 단계(타워 그림 제로베이스)에서 바뀔 수 있어 띠 높이는 상수 하나로 둔다.

/** 그림 밀도: 그림 1px = 월드 1/ART_DENSITY px(캐릭터 칸 64 그림 px = 월드 32px). */
export const ART_DENSITY = 2;

/**
 * 배율 단위: 기기 px / 그림 px = 배율 × 기기 픽셀 비율 / ART_DENSITY 가 정수가 되는 가장 작은 정수 배율. 가까이 보기 배율은
 * 이 단위의 배수만 쓴다(레티나 2 → 1, 보통 화면 1·3 → 2). 기기 픽셀 비율을 모르면 2로 본다.
 */
export function zoomUnit(pixelRatio = ART_DENSITY): number {
  const r = Math.max(1, Math.round(pixelRatio));
  for (let u = 1; u < ART_DENSITY; u++) if ((u * r) % ART_DENSITY === 0) return u;
  return ART_DENSITY;
}

/** 가장 작은 가까이 보기 배율. 화면이 좁아 단위 배율도 안 들어가면 1(그림 px이 고르지 않아도 보이게). */
function lowZoom(max: number, unit: number): number {
  return max >= unit ? unit : 1;
}

/** 배율을 단위 배수로 내려 [가장 작은 배율, max] 안으로. */
export function snapZoom(zoom: number, max: number, unit = 1): number {
  const lo = lowZoom(max, unit);
  return Math.max(lo, Math.min(max, Math.floor(Math.round(zoom) / unit) * unit));
}

/** 지붕 장식이 맵 위로 나오는 높이(월드 px). */
export const ROOF_PX = 40;
/** 이 배율보다 작으면 멀리 보기. */
export const FAR_THRESHOLD = 1;
/** 멀리 보기 배율 표식. */
export const FAR_ZOOM = 0.5;
/** 가까이 보기 최대 배율. */
export const MAX_ZOOM = 6;
/** 층으로 초점을 옮길 때(멀리 보기에서 들어갈 때) 쓰는 배율 상한. */
const FOCUS_ZOOM = 3;

export interface TowerView {
  zoom: number;
  /** 화면 가운데의 월드 y를 맵 바닥에서 잰 값(px). */
  fromBottom: number;
}

export interface TowerCamera {
  far: boolean;
  /** 월드 → 화면 배율(멀리 보기는 1: 띠를 화면 px로 그린다). */
  scale: number;
  /** 월드(멀리 보기는 띠 내용) 원점의 화면 좌표. */
  x: number;
  y: number;
  /** 멀리 보기 띠 폭(화면 px). 가까이 보기는 맵 폭 × 배율. */
  width: number;
  /** 굴릴 수 있는가(내용이 화면보다 높다). */
  scrollable: boolean;
  /** 범위 안으로 자른 보기 상태. */
  view: TowerView;
}

export function isFar(zoom: number): boolean {
  return zoom < FAR_THRESHOLD;
}

/** 이 화면 폭에서 쓸 수 있는 가장 큰 가까이 보기 배율(단위 `unit`의 배수, 그것도 안 되면 1). */
export function maxZoom(viewW: number, mapPxW: number, unit = 1): number {
  const m = Math.max(1, Math.min(MAX_ZOOM, Math.floor(viewW / Math.max(1, mapPxW))));
  const snapped = Math.floor(m / unit) * unit;
  return snapped >= unit ? snapped : 1;
}

/** 한 단계 키우기(+1)·줄이기(-1): 멀리 보기 ↔ 단위 ↔ 단위×2 … ↔ 최대. */
export function stepZoom(zoom: number, dir: 1 | -1, max: number, unit = 1): number {
  const lo = lowZoom(max, unit);
  if (isFar(zoom)) return dir > 0 ? lo : FAR_ZOOM;
  const z = snapZoom(zoom, max, unit);
  if (dir < 0) return z <= lo ? FAR_ZOOM : z - unit;
  return Math.min(max, z + unit);
}

// ── 멀리 보기 띠 ────────────────────────────────────────────────

export type FarBandKind = "repo" | "meeting" | "lobby" | "server";

/** 층 종류별 띠 높이(화면 px). */
export const FAR_BAND_H: Record<FarBandKind, number> = { repo: 18, meeting: 12, lobby: 22, server: 12 };
/** 띠 위 지붕(화면 px). */
export const FAR_ROOF = 6;
/** 띠 폭 상한(화면 px). */
export const FAR_MAX_W = 380;

export interface FarFloorInput {
  id: string;
  kind: FarBandKind;
  /** 층 띠의 타일 y·높이. */
  y: number;
  h: number;
}

export interface FarBand {
  id: string;
  kind: FarBandKind;
  /** 띠 내용 위에서부터의 y(화면 px, 지붕 아래). */
  y: number;
  h: number;
  /** 이 띠가 맡는 월드 y 범위(px). */
  wy: number;
  wh: number;
}

export interface FarLayout {
  bands: FarBand[];
  /** 지붕을 뺀 띠 높이 합. */
  height: number;
}

/** 위층부터의 층 목록 → 멀리 보기 띠. */
export function buildFarBands(floors: readonly FarFloorInput[], tile: number): FarLayout {
  let y = 0;
  const bands = floors.map((f) => {
    const h = FAR_BAND_H[f.kind];
    const band: FarBand = { id: f.id, kind: f.kind, y, h, wy: f.y * tile, wh: f.h * tile };
    y += h;
    return band;
  });
  return { bands, height: y };
}

/** 월드 y(px) → 띠 y. 띠 사이는 층 안 비율로 잇고, 맵 밖은 끝 띠에서 그대로 늘린다. */
export function farYOfWorld(far: FarLayout, wy: number): number {
  const b = far.bands;
  if (!b.length) return 0;
  if (wy <= b[0].wy) return (wy - b[0].wy) * (b[0].h / b[0].wh);
  for (const band of b) if (wy < band.wy + band.wh) return band.y + ((wy - band.wy) / band.wh) * band.h;
  const last = b[b.length - 1];
  return last.y + last.h + (wy - last.wy - last.wh) * (last.h / last.wh);
}

/** 띠 y → 월드 y(px). `farYOfWorld`의 역. */
export function worldYOfFar(far: FarLayout, fy: number): number {
  const b = far.bands;
  if (!b.length) return 0;
  if (fy <= 0) return b[0].wy + fy * (b[0].wh / b[0].h);
  for (const band of b) if (fy < band.y + band.h) return band.wy + ((fy - band.y) / band.h) * band.wh;
  const last = b[b.length - 1];
  return last.wy + last.wh + (fy - last.y - last.h) * (last.wh / last.h);
}

/** 띠 y → 그 띠(밖이면 null). */
export function farBandAt(far: FarLayout, fy: number): FarBand | null {
  for (const band of far.bands) if (fy >= band.y && fy < band.y + band.h) return band;
  return null;
}

// ── 카메라 ──────────────────────────────────────────────────────

export interface TowerFrame {
  viewW: number;
  viewH: number;
  mapPxW: number;
  mapPxH: number;
  far: FarLayout;
  /** 렌더러 기기 픽셀 비율(정수). 배율 단위(`zoomUnit`)를 정한다. 없으면 2. */
  pixelRatio?: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
}

/** 보기 상태 → 카메라. 보기 상태는 범위 안으로 잘라 돌려준다. */
export function towerCamera(f: TowerFrame, view: TowerView): TowerCamera {
  const { viewW, viewH, mapPxW, mapPxH } = f;
  if (isFar(view.zoom)) {
    const width = Math.max(120, Math.min(FAR_MAX_W, viewW - 16));
    const x = Math.floor((viewW - width) / 2);
    const contentH = f.far.height + FAR_ROOF;
    if (contentH <= viewH) {
      const y = Math.floor((viewH - contentH) / 2) + FAR_ROOF;
      const fromBottom = mapPxH - worldYOfFar(f.far, viewH / 2 - y);
      return { far: true, scale: 1, x, y, width, scrollable: false, view: { zoom: FAR_ZOOM, fromBottom } };
    }
    const half = viewH / 2;
    const center = clamp(farYOfWorld(f.far, mapPxH - view.fromBottom), half - FAR_ROOF, f.far.height - half);
    const y = Math.round(half - center);
    return { far: true, scale: 1, x, y, width, scrollable: true, view: { zoom: FAR_ZOOM, fromBottom: mapPxH - worldYOfFar(f.far, center) } };
  }
  const unit = zoomUnit(f.pixelRatio);
  const scale = snapZoom(view.zoom, maxZoom(viewW, mapPxW, unit), unit);
  const x = Math.floor((viewW - mapPxW * scale) / 2);
  const contentH = mapPxH + ROOF_PX;
  if (contentH * scale <= viewH) {
    const y = Math.floor((viewH - contentH * scale) / 2) + ROOF_PX * scale;
    return { far: false, scale, x, y, width: mapPxW * scale, scrollable: false, view: { zoom: scale, fromBottom: mapPxH - (viewH / 2 - y) / scale } };
  }
  const half = viewH / 2 / scale;
  const fromBottom = clamp(view.fromBottom, half, contentH - half);
  const y = Math.round(viewH / 2 - (mapPxH - fromBottom) * scale);
  return { far: false, scale, x, y, width: mapPxW * scale, scrollable: true, view: { zoom: scale, fromBottom } };
}

/** 화면 y만큼 굴린다(양수 = 아래층 쪽). 멀리 보기는 띠 px, 가까이 보기는 화면 px ÷ 배율. */
export function scrollView(f: TowerFrame, cam: TowerCamera, dy: number): TowerView {
  if (cam.far) {
    const center = farYOfWorld(f.far, f.mapPxH - cam.view.fromBottom) + dy;
    return { zoom: cam.view.zoom, fromBottom: f.mapPxH - worldYOfFar(f.far, center) };
  }
  return { zoom: cam.view.zoom, fromBottom: cam.view.fromBottom - dy / cam.scale };
}

/** 배율을 바꾸되 화면 y `sy`에 있던 월드 점을 그 자리에 둔다(가까이 ↔ 가까이). 멀리 보기를 오가면 가운데를 지킨다. */
export function zoomViewAt(f: TowerFrame, cam: TowerCamera, zoom: number, sy: number): TowerView {
  if (cam.far || isFar(zoom)) return { zoom, fromBottom: cam.view.fromBottom };
  const wy = (sy - cam.y) / cam.scale;
  const yNew = sy - wy * zoom;
  return { zoom, fromBottom: f.mapPxH - (f.viewH / 2 - yNew) / zoom };
}

/** 화면에 보이는 타일 줄 범위(가까이 보기). 멀리 보기면 null. */
export function visibleRows(cam: TowerCamera, viewH: number, tile: number): { top: number; bottom: number } | null {
  if (cam.far) return null;
  const px = tile * cam.scale;
  return { top: Math.floor(-cam.y / px), bottom: Math.ceil((viewH - cam.y) / px) };
}

export interface FitFloor {
  id: string;
  /** 타일 y·높이. */
  y: number;
  h: number;
}

/**
 * 맞춤: `focus` 층(로비 + 일하는 층)이 다 보이는 가장 큰 가까이 보기 배율로, 그 범위 가운데를 본다. 가장 위층이 들어가면 지붕도
 * 넣는다. 배율 1로도 안 들어가면 멀리 보기.
 */
export function fitView(f: TowerFrame, floors: readonly FitFloor[], focus: ReadonlySet<string>, tile: number): TowerView {
  const picked = floors.filter((x) => focus.has(x.id));
  const range = picked.length ? picked : floors;
  if (!range.length) return { zoom: 1, fromBottom: 0 };
  const top = Math.min(...range.map((x) => x.y)) * tile;
  const bottom = Math.max(...range.map((x) => x.y + x.h)) * tile;
  const topPx = top <= 0 ? -ROOF_PX : top;
  const h = bottom - topPx;
  const fromBottom = f.mapPxH - (topPx + bottom) / 2;
  const unit = zoomUnit(f.pixelRatio);
  const max = maxZoom(f.viewW, f.mapPxW, unit);
  for (let z = max; z >= lowZoom(max, unit); z -= unit) if (h * z <= f.viewH) return { zoom: z, fromBottom };
  return { zoom: FAR_ZOOM, fromBottom };
}

/** 층 하나를 가운데로 옮긴다. 배율은 그대로(멀리 보기면 멀리 보기 그대로 그 층 띠를 가운데로). */
export function centerFloorView(f: Pick<TowerFrame, "mapPxH">, view: TowerView, floor: FitFloor, tile: number): TowerView {
  return { zoom: view.zoom, fromBottom: f.mapPxH - (floor.y + floor.h / 2) * tile };
}

/** 저장해 둔 보기(JSON에서 읽은 값)를 믿을 수 있을 때만 보기 상태로. */
export function parseSavedView(raw: unknown): TowerView | null {
  if (!raw || typeof raw !== "object") return null;
  const { zoom, fromBottom } = raw as Record<string, unknown>;
  if (typeof zoom !== "number" || typeof fromBottom !== "number" || !Number.isFinite(zoom) || !Number.isFinite(fromBottom)) return null;
  if (zoom <= 0 || zoom > MAX_ZOOM) return null;
  return { zoom: isFar(zoom) ? FAR_ZOOM : Math.round(zoom), fromBottom };
}

/** 층 하나를 가운데로. 멀리 보기였으면 가까이 보기로 들어간다(그 층이 들어가는 배율, 상한 FOCUS_ZOOM). */
export function focusFloorView(f: TowerFrame, view: TowerView, floor: FitFloor, tile: number): TowerView {
  const fromBottom = f.mapPxH - (floor.y + floor.h / 2) * tile;
  if (!isFar(view.zoom)) return { zoom: view.zoom, fromBottom };
  const unit = zoomUnit(f.pixelRatio);
  const full = maxZoom(f.viewW, f.mapPxW, unit);
  const lo = lowZoom(full, unit);
  const max = Math.max(lo, Math.floor(Math.min(FOCUS_ZOOM, full) / unit) * unit);
  let zoom = lo;
  for (let z = max; z >= lo; z -= unit) {
    if (floor.h * tile * z <= f.viewH) {
      zoom = z;
      break;
    }
  }
  return { zoom, fromBottom };
}

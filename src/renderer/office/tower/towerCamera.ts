// src/renderer/office/tower/towerCamera.ts
//
// 타워 카메라(순수). 정수 배율로 폭을 맞추고, 타워가 화면보다 높으면 세로로 굴린다. 굴림은 "아래에서 올린 만큼"으로 두어
// 위층이 늘어도 로비·지하가 제자리에 보인다.

/** 지붕 장식이 맵 위로 나오는 높이(월드 px). */
export const ROOF_PX = 10;
/** 읽을 만한 최소 배율 — 폭이 되면 타워가 길어도 이 배율로 그리고 굴린다. */
const MIN_READABLE_SCALE = 2;

export interface TowerCamera {
  scale: number;
  x: number;
  y: number;
  /** 굴릴 수 있는 최대값(px, 0이면 다 보인다). */
  maxScroll: number;
  /** 실제로 쓴 굴림값(범위 안으로 자른 것). */
  scroll: number;
}

export function towerCamera(viewW: number, viewH: number, mapPxW: number, mapPxH: number, scrollUp: number): TowerCamera {
  const contentH = mapPxH + ROOF_PX;
  let scale = Math.max(1, Math.floor(Math.min(viewW / mapPxW, viewH / contentH)));
  if (scale < MIN_READABLE_SCALE) scale = Math.max(1, Math.min(MIN_READABLE_SCALE, Math.floor(viewW / mapPxW)));
  const x = Math.floor((viewW - mapPxW * scale) / 2);
  const total = contentH * scale;
  if (total <= viewH) return { scale, x, y: Math.floor((viewH - total) / 2) + ROOF_PX * scale, maxScroll: 0, scroll: 0 };
  const maxScroll = total - viewH;
  const scroll = Math.max(0, Math.min(maxScroll, Math.round(scrollUp)));
  return { scale, x, y: viewH - mapPxH * scale + scroll, maxScroll, scroll };
}

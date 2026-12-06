// src/renderer/portrait/hoverCardPosition.ts
//
// 호버 카드 위치 계산(순수 함수, DOM 비의존). AgentHoverCard와 RemoteHoverCard가 공유한다.
import type { HoverSide } from "../office/bus";

export const CARD_MARGIN = 8;
export const CARD_OFFSET = 12;

/**
 * 카드 위치를 뷰포트 안으로 clamp한다(순수 함수, DOM 비의존).
 * 우/하단으로 넘치면 카드가 뷰포트 안에 들어오도록 당기고, 그래도(카드가
 * 뷰포트보다 큰 경우) margin 아래로는 내려가지 않도록 바닥을 둔다.
 */
export function clampCardPosition(
  rawX: number,
  rawY: number,
  cardW: number,
  cardH: number,
  viewportW: number,
  viewportH: number,
  margin: number
): { x: number; y: number } {
  const maxX = viewportW - cardW - margin;
  const maxY = viewportH - cardH - margin;
  const x = Math.max(margin, Math.min(rawX, maxX));
  const y = Math.max(margin, Math.min(rawY, maxY));
  return { x, y };
}

/**
 * 기준점(anchorX, anchorY)과 배치 방향(side)으로 카드의 최종 좌상단 좌표를 계산한다.
 * - "right"(기본): 포인터 오른쪽 아래(+offset, +offset).
 * - "left": 기준점 왼쪽(-cardW - offset)에 세로 중앙(-cardH / 2)을 맞춰 우하단 목록 등을 가리지 않게 둔다.
 */
export function placeCardPosition(
  anchorX: number,
  anchorY: number,
  cardW: number,
  cardH: number,
  viewportW: number,
  viewportH: number,
  side: HoverSide = "right",
  offset: number = CARD_OFFSET,
  margin: number = CARD_MARGIN
): { x: number; y: number } {
  const rawX = side === "left" ? anchorX - cardW - offset : anchorX + offset;
  const rawY = side === "left" ? anchorY - cardH / 2 : anchorY + offset;
  return clampCardPosition(rawX, rawY, cardW, cardH, viewportW, viewportH, margin);
}

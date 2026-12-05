// src/renderer/office/sceneUtil.ts
//
// 오피스 씬과 저장소 타워가 함께 쓰는 Pixi 보조 함수(스토어·IPC 없음).

/**
 * Pixi v8 EventSystem은 pointermove를 캔버스가 아닌 document(캡처)에 등록하므로,
 * 캔버스를 덮은 DOM(터미널 오버레이·다이얼로그 등) 위에서 마우스를 움직여도
 * 씬 히트테스트가 계속 돌아 뒤의 캐릭터에 pointerover가 발화한다. 포인터가
 * 실제로 캔버스 위에 있을 때만 `features.move`를 켜서 이를 차단한다.
 * EventsTicker의 합성 pointermove(정지 커서 밑으로 캐릭터가 걸어올 때)도 같은
 * `features.move` 게이트를 지나므로 함께 정리된다. 캔버스 pointerleave 처리는
 * `features.click` 게이트라 계속 살아 있어, 커서가 오버레이로 넘어가는 순간
 * 기존 hover 상태는 정상 해제된다. 초기값은 false — 첫 pointerenter 전에는
 * 포인터 위치를 모르니 안전하게 차단해 두면, 캔버스 위에서의 첫 이동이 바로
 * enter를 발화해 스스로 풀린다.
 */
export function bindHoverGate(features: { move: boolean }, canvas: HTMLElement): () => void {
  const enter = () => {
    features.move = true;
  };
  const leave = () => {
    features.move = false;
  };
  features.move = false;
  canvas.addEventListener("pointerenter", enter);
  canvas.addEventListener("pointerleave", leave);
  return () => {
    canvas.removeEventListener("pointerenter", enter);
    canvas.removeEventListener("pointerleave", leave);
  };
}

/** 월드좌표 → 화면좌표(캔버스 px): 카메라 정수 스케일 + 센터링 오프셋. */
export function worldToScreen(
  wx: number,
  wy: number,
  scale: number,
  offsetX: number,
  offsetY: number
): { x: number; y: number } {
  return { x: offsetX + wx * scale, y: offsetY + wy * scale };
}

/** Largest integer scale that fits the map into the viewport. Minimum 1. */
export function computeIntegerScale(viewW: number, viewH: number, mapPxW: number, mapPxH: number): number {
  const s = Math.floor(Math.min(viewW / mapPxW, viewH / mapPxH));
  return Math.max(1, s);
}

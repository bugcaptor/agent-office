// src/renderer/labels/labelStack.ts
//
// 머리 위 이름표 겹침 피하기(순수). 책상이 나란한 층에서는 옆 사람 이름표가 가로로 겹쳐 글씨가 섞인다. 아래(앞)에 있는
// 이름표부터 제자리에 두고, 이미 놓인 이름표와 겹치는 것은 그 위로 한 칸씩 올린다(최대 `maxLift`칸 — 그 위로는 겹쳐도 둔다).
// 좌표는 화면 정수 px, 상자는 왼쪽 위 기준.

export interface LabelBox {
  id: string;
  /** 왼쪽 위 x·y(원하는 자리). */
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 겹치지 않게 고친 y(id → y). 겹침이 없으면 원래 y. */
export function stackLabels(boxes: readonly LabelBox[], gap = 1, maxLift = 3): Map<string, number> {
  const out = new Map<string, number>();
  const placed: { x: number; y: number; w: number; h: number }[] = [];
  // 아래쪽(머리가 낮은 = 화면 앞)부터, 같은 줄이면 왼쪽부터.
  const order = [...boxes].sort((a, b) => b.y + b.h - (a.y + a.h) || a.x - b.x || (a.id < b.id ? -1 : 1));
  for (const box of order) {
    let y = box.y;
    for (let lift = 0; lift < maxLift; lift++) {
      const hit = placed.find((p) => box.x < p.x + p.w && p.x < box.x + box.w && y < p.y + p.h && p.y < y + box.h);
      if (!hit) break;
      y = hit.y - gap - box.h;
    }
    out.set(box.id, y);
    placed.push({ x: box.x, y, w: box.w, h: box.h });
  }
  return out;
}

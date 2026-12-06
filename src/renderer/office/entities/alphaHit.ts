// src/renderer/office/entities/alphaHit.ts
//
// 텍스처 픽셀 불투명도 조회(겹친 캐릭터 고르기용). 캐릭터 누르기 영역은 칸 전체 사각형이라 이웃 캐릭터의 투명한 여백이 서로
// 덮는다 — 실제로 그림이 겹친 자리인지는 픽셀로 가른다. 텍스처마다 알파 한 장을 한 번만 읽어 둔다(WeakMap, 텍스처가 버려지면 같이).
import type { Texture } from "pixi.js";

interface AlphaMap {
  w: number;
  h: number;
  a: Uint8ClampedArray;
}

const cache = new WeakMap<Texture, AlphaMap | null>();

function read(tex: Texture): AlphaMap | null {
  const src = tex.source?.resource as CanvasImageSource | undefined;
  const f = tex.frame;
  const w = Math.max(1, Math.round(f.width));
  const h = Math.max(1, Math.round(f.height));
  if (!src || typeof document === "undefined") return null;
  try {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(src, f.x, f.y, f.width, f.height, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const a = new Uint8ClampedArray(w * h);
    for (let i = 0; i < a.length; i++) a[i] = data[i * 4 + 3];
    return { w, h, a };
  } catch {
    return null; // 다른 출처 그림 등 — 읽을 수 없다
  }
}

/** 텍스처 프레임 안 (px, py) 픽셀의 알파(0–255). 밖이면 0, 픽셀을 읽을 수 없으면 null. */
export function alphaAt(tex: Texture, px: number, py: number): number | null {
  let map = cache.get(tex);
  if (map === undefined) {
    map = read(tex);
    cache.set(tex, map);
  }
  if (!map) return null;
  const x = Math.floor(px);
  const y = Math.floor(py);
  if (x < 0 || y < 0 || x >= map.w || y >= map.h) return 0;
  return map.a[y * map.w + x];
}

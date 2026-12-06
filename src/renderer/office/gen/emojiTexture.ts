// 시스템 이모지의 색과 부드러운 윤곽을 유지하는 텍스처. 그림 크기는 월드 px로
// 받되, 실제 비트맵은 확대와 Retina 화면을 감당하도록 훨씬 촘촘하게 유지한다.
import { CanvasSource, Texture } from "pixi.js";

const TEXTURE_RESOLUTION = 16;
const FONT_CANVAS_PX = 256;
const FONT_PX = 220; // 잘리지 않게 여백을 둔다
const ALPHA_FLOOR = 10;
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

/** 외곽선 두께(월드 px). 글리프 크기는 그대로 두고 사방에 이만큼 여백을 더한다. */
export const EMOJI_OUTLINE_PX = 1;

// 씬을 다시 만들거나 테마를 왕복할 때도 같은 (문자, 크기, 외곽선색)은 재사용한다.
const cache = new Map<string, Texture | null>();

/** 글리프가 실제로 칠해진 영역. 폰트가 넣는 여백은 표시 크기에서 제외한다. */
function glyphBounds(
  data: Uint8ClampedArray,
  side: number,
): { x: number; y: number; w: number; h: number } | null {
  let x0 = side;
  let y0 = side;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      if (data[(y * side + x) * 4 + 3] <= ALPHA_FLOOR) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** `size` 월드 px 정사각형 안에 원래 비율로 맞춘다. 2d가 없거나 글리프가 비면 null. */
export function bakeEmojiTexture(char: string, size: number, outline?: number): Texture | null {
  const key = `${char}@${size}@${outline ?? "none"}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const baked = bake(char, size, outline);
  cache.set(key, baked);
  return baked;
}

function bake(char: string, size: number, outline?: number): Texture | null {
  if (typeof document === "undefined") return null;
  try {
    const fontCanvas = document.createElement("canvas");
    fontCanvas.width = fontCanvas.height = FONT_CANVAS_PX;
    const fontCtx = fontCanvas.getContext("2d");
    if (!fontCtx) return null;
    fontCtx.textAlign = "center";
    fontCtx.textBaseline = "middle";
    fontCtx.font = `${FONT_PX}px ${EMOJI_FONT}`;
    fontCtx.fillText(char, FONT_CANVAS_PX / 2, FONT_CANVAS_PX / 2 + FONT_PX * 0.045);
    const box = glyphBounds(fontCtx.getImageData(0, 0, FONT_CANVAS_PX, FONT_CANVAS_PX).data, FONT_CANVAS_PX);
    if (!box) return null;

    const scale = size * TEXTURE_RESOLUTION / Math.max(box.w, box.h);
    const w = Math.max(1, Math.round(box.w * scale));
    const h = Math.max(1, Math.round(box.h * scale));
    const pad = outline === undefined ? 0 : EMOJI_OUTLINE_PX * TEXTURE_RESOLUTION;
    const canvas = document.createElement("canvas");
    canvas.width = w + pad * 2;
    canvas.height = h + pad * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const drawGlyph = (dx: number, dy: number) => {
      ctx.drawImage(fontCanvas, box.x, box.y, box.w, box.h, pad + dx, pad + dy, w, h);
    };

    if (outline !== undefined) {
      // 글리프의 알파 마스크를 둘레로 조금씩 밀어 외곽선을 만든다. 반투명 경계를 살린다.
      drawGlyph(0, 0);
      for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4;
        drawGlyph(Math.round(Math.cos(angle) * pad), Math.round(Math.sin(angle) * pad));
      }
      ctx.globalCompositeOperation = "source-in";
      ctx.fillStyle = `#${outline.toString(16).padStart(6, "0")}`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "source-over";
    }
    drawGlyph(0, 0);

    return new Texture({ source: new CanvasSource({
      resource: canvas,
      resolution: TEXTURE_RESOLUTION,
      scaleMode: "linear",
      autoGenerateMipmaps: true,
    }) });
  } catch (err) {
    console.warn(`emojiTexture: failed to bake ${char} — keeping overlay fallback`, err);
    return null;
  }
}

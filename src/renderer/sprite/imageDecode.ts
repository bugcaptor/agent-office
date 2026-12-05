// src/renderer/sprite/imageDecode.ts
//
// 올린 캐릭터 그림(PNG) → 오피스 씬이 쓰는 캔버스. 스토어·Tauri API를 모르는 순수 디코드라 앱 캐시(`spriteCache`·
// `minimiCache`, base64)와 웹 타워(`webtower/`, `/api/agents/:id/sprite` 주소)가 같이 쓴다.
import { CELL_MAX, CELL_MIN, SHEET_COLS, SHEET_H, SHEET_W, detectSheet } from "./spriteNormalize";

/** 시트 디코드 캔버스 크기(순수, detectSheet 위임). 256 초과 시트는 이미 줄인 목표 크기, 예상 밖 크기는 레거시 64×16. */
export function sheetCanvasDims(w: number, h: number): { w: number; h: number } {
  const det = detectSheet(w, h);
  return det.kind === "sheet" ? { w: SHEET_COLS * det.n, h: det.n } : { w: SHEET_W, h: SHEET_H };
}

/**
 * 미니미 디코드 캔버스 크기(순수). 저장물은 단일 N×N이지만 4N×N 시트면 첫 프레임, 그 외는 짧은 변 기준 정사각,
 * [16,256] 클램프.
 */
export function minimiCanvasDims(w: number, h: number): { n: number; side: number } {
  const det = detectSheet(w, h);
  const side = det.kind === "sheet" ? h : Math.min(w, h);
  return { n: Math.max(CELL_MIN, Math.min(CELL_MAX, Math.round(side))), side };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image decode failed"));
    img.src = src;
  });
}

function pixelCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  // 캔버스 리사이즈가 2D 컨텍스트 상태를 리셋하므로, 크기 설정 후에 플래그를 세운다.
  canvas.width = w;
  canvas.height = h;
  ctx.imageSmoothingEnabled = false;
  return { canvas, ctx };
}

/** 시트 PNG 주소(data URL·http) → 4N×N 캔버스. */
export async function decodeSheetImage(src: string): Promise<CanvasImageSource> {
  const img = await loadImage(src);
  const { w, h } = sheetCanvasDims(img.naturalWidth, img.naturalHeight);
  const { canvas, ctx } = pixelCanvas(w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}

/** 미니미 PNG 주소 → 단일 N×N 캔버스(시트면 첫 프레임). */
export async function decodeMinimiImage(src: string): Promise<CanvasImageSource> {
  const img = await loadImage(src);
  const { n, side } = minimiCanvasDims(img.naturalWidth, img.naturalHeight);
  const { canvas, ctx } = pixelCanvas(n, n);
  ctx.drawImage(img, 0, 0, side, side, 0, 0, n, n);
  return canvas;
}

// src/renderer/office/gen/dollFactory.ts
//
// 캐릭터(또는 커스텀 미니미) → 책상 위 봉제인형 Pixi 텍스처.
// 미니미 소스 우선순위는 `MiniAgentsOverlay`와 완전히 같다:
//   1) 커스텀 미니미(`getMinimiOverride`)
//   2) 커스텀 캐릭터 시트(`getSpriteOverride`)의 idle0 프레임
//   3) 절차 생성 스프라이트(`generateSheet`)의 idle0 프레임
// 추출한 RGBA에 `plushifySprite` 알고리즘을 적용해 nearest 텍스처로 굽는다.

import { Texture } from "pixi.js";
import type { ColorOverrides } from "@shared/types";
import type { AgentProfile } from "../types";
import { resolveArchetype } from "./archetypes";
import { CELL, defaultCanvasFactory, type CanvasFactory } from "./compositor";
import { DOLL_SIZE, plushifySprite } from "./dollPlush";
import { getMinimiOverride } from "./minimiOverrides";
import { generateSheet } from "./sheetGen";
import { getSpriteOverride } from "./spriteOverrides";
import type { Rgba } from "./spriteResample";

export interface DollAssets {
  /** 봉제인형 텍스처(nearest, `size × size`). */
  texture: Texture;
  /** 텍스처 한 변(px). */
  size: number;
  /** GPU 텍스처·소스 해제. */
  dispose: () => void;
}

/** 캔버스 소스의 (sx, sy, sw, sh) 영역을 RGBA 버퍼로 읽는다. 2d 컨텍스트가 없으면 null. */
function readRegionRgba(
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  factory: CanvasFactory,
): Rgba | null {
  const { ctx } = factory(sw, sh);
  if (!ctx) return null;
  (ctx as { imageSmoothingEnabled: boolean }).imageSmoothingEnabled = false;
  (ctx as CanvasRenderingContext2D).drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  const img = (ctx as CanvasRenderingContext2D).getImageData(0, 0, sw, sh);
  return { data: img.data, width: sw, height: sh };
}

/** `Rgba` 버퍼 → nearest Pixi `DollAssets`. 2d 컨텍스트가 없으면 null. */
export function dollAssetsFromRgba(
  src: Rgba,
  outSize = DOLL_SIZE,
  factory: CanvasFactory = defaultCanvasFactory,
): DollAssets | null {
  const plush = plushifySprite(src, outSize);
  const { ctx, canvas } = factory(plush.width, plush.height);
  if (!ctx) return null;
  const dctx = ctx as CanvasRenderingContext2D;
  const imgData = dctx.createImageData(plush.width, plush.height);
  imgData.data.set(plush.data);
  dctx.putImageData(imgData, 0, 0);
  const texture = Texture.from(canvas as any);
  texture.source.scaleMode = "nearest";
  return {
    texture,
    size: plush.width,
    dispose: () => texture.destroy(true),
  };
}

/**
 * 이 캐릭터의 미니미 스프라이트를 찾아 봉제인형 텍스처로 만든다.
 * 2d 컨텍스트가 없는 테스트 환경(jsdom)에서는 조용히 null을 돌려준다.
 * 호출자(`OfficeWorld`)가 소유하며 외형 변경·파괴 시 `dispose()`를 호출한다.
 */
export function createDollAssets(
  profile: AgentProfile,
  outSize = DOLL_SIZE,
  factory: CanvasFactory = defaultCanvasFactory,
): DollAssets | null {
  try {
    const minimi = getMinimiOverride(profile.id);
    if (minimi) {
      const n = (minimi as { height?: number }).height ?? CELL;
      const rgba = readRegionRgba(minimi, 0, 0, n, n, factory);
      return rgba ? dollAssetsFromRgba(rgba, outSize, factory) : null;
    }
    const sheetOverride = getSpriteOverride(profile.id);
    if (sheetOverride) {
      const n = (sheetOverride as { height?: number }).height ?? CELL;
      const rgba = readRegionRgba(sheetOverride, 0, 0, n, n, factory);
      return rgba ? dollAssetsFromRgba(rgba, outSize, factory) : null;
    }
    const seed = profile.seed || profile.id;
    const archetype = resolveArchetype(profile.archetype as string | undefined, seed);
    const { sheet } = generateSheet(seed, factory, archetype, profile.colors as ColorOverrides | undefined);
    const rgba = readRegionRgba(sheet.canvas as CanvasImageSource, 0, 0, CELL, CELL, factory);
    return rgba ? dollAssetsFromRgba(rgba, outSize, factory) : null;
  } catch {
    return null;
  }
}

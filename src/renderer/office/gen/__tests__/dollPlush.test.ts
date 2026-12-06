// src/renderer/office/gen/__tests__/dollPlush.test.ts
//
// 미니미 → 봉제인형(plush doll) 변환 알고리즘(`dollPlush.ts`) 및 팩토리(`dollFactory.ts`) 단위 테스트.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCanvas } from "@napi-rs/canvas";

import { ARCHETYPE_IDS } from "../archetypes";
import { CELL, type CanvasFactory } from "../compositor";
import { DOLL_SIZE, findContentBounds, plushifySprite } from "../dollPlush";
import { resetMinimiOverrides, setMinimiOverride } from "../minimiOverrides";
import { generateSheet } from "../sheetGen";
import { resetSpriteOverrides, setSpriteOverride } from "../spriteOverrides";
import type { Rgba } from "../spriteResample";

const pixiMocks = vi.hoisted(() => ({
  destroySpies: [] as ReturnType<typeof vi.fn>[],
}));

vi.mock("pixi.js", () => ({
  Texture: {
    from: vi.fn((canvas: unknown) => {
      const destroy = vi.fn();
      pixiMocks.destroySpies.push(destroy);
      return {
        canvas,
        source: { scaleMode: "linear" },
        destroy,
      };
    }),
  },
}));

const { createDollAssets, dollAssetsFromRgba } = await import("../dollFactory");

const napiFactory: CanvasFactory = (w, h) => {
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  return { ctx: ctx as any, canvas: canvas as any };
};

function makeSolidCanvas(size: number, fill: string): CanvasImageSource {
  const c = createCanvas(size, size);
  const ctx = c.getContext("2d");
  ctx.fillStyle = fill;
  ctx.fillRect(Math.floor(size * 0.2), Math.floor(size * 0.15), Math.floor(size * 0.6), Math.floor(size * 0.7));
  return c as unknown as CanvasImageSource;
}

function readIdle0(archetype: string, seed = "doll-seed"): Rgba {
  const { sheet } = generateSheet(seed, napiFactory, archetype);
  const ctx = (sheet.canvas as any).getContext("2d");
  const img = ctx.getImageData(0, 0, CELL, CELL);
  return { data: img.data, width: CELL, height: CELL };
}

describe("dollPlush (plushifySprite)", () => {
  it("빈 투명 입력은 빈 출력을 돌려준다", () => {
    const empty: Rgba = { data: new Uint8ClampedArray(16 * 16 * 4), width: 16, height: 16 };
    expect(findContentBounds(empty)).toBeNull();
    const out = plushifySprite(empty);
    expect(out.width).toBe(DOLL_SIZE);
    expect(out.height).toBe(DOLL_SIZE);
    expect(out.data.every((v) => v === 0)).toBe(true);
  });

  it("결정적이다: 같은 입력을 두 번 변환하면 바이트가 완전히 같다", () => {
    const src = readIdle0("human", "deterministic-seed");
    const a = plushifySprite(src);
    const b = plushifySprite(src);
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });

  it.each(ARCHETYPE_IDS)(
    "아키타입 %s: 봉제선·직물 태그·바닥 접촉 그림자를 갖춘 24x24 인형을 생성한다",
    (arch) => {
      const src = readIdle0(arch, `arch-${arch}`);
      const out = plushifySprite(src, DOLL_SIZE);
      expect(out.width).toBe(DOLL_SIZE);
      expect(out.height).toBe(DOLL_SIZE);

      let opaque = 0;
      let semiShadow = 0;
      let hasTagCream = false;
      let hasSeamDark = false;
      for (let i = 0; i < out.data.length; i += 4) {
        const r = out.data[i];
        const g = out.data[i + 1];
        const b = out.data[i + 2];
        const a = out.data[i + 3];
        if (a === 255) {
          opaque++;
          if (r === 248 && g === 241 && b === 226) hasTagCream = true;
          if (r === 56 && g === 38 && b === 34) hasSeamDark = true;
        } else if (a > 0 && a < 200) {
          semiShadow++;
        }
      }
      expect(opaque).toBeGreaterThan(40);
      expect(hasSeamDark).toBe(true);
      expect(hasTagCream).toBe(true);
      expect(semiShadow).toBeGreaterThanOrEqual(4);
    },
  );

  it("고해상 커스텀(64x64) 미니미도 깔끔하게 24x24 인형으로 변환한다", () => {
    const c = createCanvas(64, 64);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#e87a38";
    ctx.fillRect(14, 10, 36, 46);
    ctx.fillStyle = "#18141c";
    ctx.fillRect(24, 22, 4, 4);
    ctx.fillRect(36, 22, 4, 4);
    const img = ctx.getImageData(0, 0, 64, 64);

    const out = plushifySprite({ data: img.data, width: 64, height: 64 }, DOLL_SIZE);
    const bounds = findContentBounds(out);
    expect(bounds).not.toBeNull();
    // 주색(주황 계열)이 인형 내부에 살아남아 원본 미니미를 닮아야 한다.
    let warmOrange = 0;
    for (let i = 0; i < out.data.length; i += 4) {
      if (out.data[i + 3] === 255 && out.data[i] > 160 && out.data[i + 1] > 80 && out.data[i + 2] < 100) {
        warmOrange++;
      }
    }
    expect(warmOrange).toBeGreaterThan(30);
  });
});

describe("dollFactory (createDollAssets)", () => {
  afterEach(() => {
    resetMinimiOverrides();
    resetSpriteOverrides();
    pixiMocks.destroySpies.length = 0;
  });

  it("미니미 오버라이드 > 커스텀 시트 > 절차 생성 순으로 소스를 고른다", () => {
    const profile = { id: "a1", name: "Alice", role: "dev", seed: "alice" };

    // 1) 절차 생성
    const proc = createDollAssets(profile, DOLL_SIZE, napiFactory);
    expect(proc).not.toBeNull();
    expect(proc!.size).toBe(DOLL_SIZE);
    expect(proc!.texture.source.scaleMode).toBe("nearest");
    const procData = Array.from(
      ((proc!.texture as any).canvas.getContext("2d") as CanvasRenderingContext2D).getImageData(0, 0, DOLL_SIZE, DOLL_SIZE).data,
    );

    // 2) 커스텀 시트(파란 사각형) 등록 → 결과 픽셀이 달라진다
    const sheet = createCanvas(64, 16);
    const sctx = sheet.getContext("2d");
    sctx.fillStyle = "#2060ee";
    sctx.fillRect(3, 2, 10, 12);
    setSpriteOverride("a1", sheet as unknown as CanvasImageSource);
    const fromSheet = createDollAssets(profile, DOLL_SIZE, napiFactory);
    const sheetData = Array.from(
      ((fromSheet!.texture as any).canvas.getContext("2d") as CanvasRenderingContext2D).getImageData(0, 0, DOLL_SIZE, DOLL_SIZE).data,
    );
    expect(sheetData).not.toEqual(procData);

    // 3) 커스텀 미니미(초록 사각형) 등록 → 커스텀 시트보다 우선한다
    setMinimiOverride("a1", makeSolidCanvas(32, "#22cc44"));
    const fromMinimi = createDollAssets(profile, DOLL_SIZE, napiFactory);
    const minimiData = Array.from(
      ((fromMinimi!.texture as any).canvas.getContext("2d") as CanvasRenderingContext2D).getImageData(0, 0, DOLL_SIZE, DOLL_SIZE).data,
    );
    expect(minimiData).not.toEqual(sheetData);

    // dispose가 Pixi 텍스처를 해제한다
    fromMinimi!.dispose();
    expect(pixiMocks.destroySpies[pixiMocks.destroySpies.length - 1]).toHaveBeenCalledWith(true);
  });

  it("2d 컨텍스트가 없는 환경(jsdom)에서는 예외 없이 null을 반환한다", () => {
    const nullFactory: CanvasFactory = () => ({ ctx: null as any, canvas: {} as any });
    const src = readIdle0("slime");
    expect(dollAssetsFromRgba(src, DOLL_SIZE, nullFactory)).toBeNull();
    expect(createDollAssets({ id: "x", name: "X", role: "", seed: "x" }, DOLL_SIZE, nullFactory)).toBeNull();
  });
});

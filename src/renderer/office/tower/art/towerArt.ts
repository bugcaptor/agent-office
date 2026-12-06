// src/renderer/office/tower/art/towerArt.ts
//
// 타워 그림 재료: 아틀라스(`towerPixelAtlas.generated.ts`, `assets-src/tower/pixel/` 직접 작화 → `scripts/tower-pixel.mjs build`)의
// 부품 텍스처와 — 풍경 세트(`towerSceneAtlases.generated.ts`, `assets-src/tower/scenes/<풍경>/`)가 있으면 같은 이름 부품은 세트
// 것을 먼저 쓴다(`TowerArt.load(풍경)`, 풍경 → 공용 순으로 찾기) — 시간대(앱 테마 → 낮·노을·밤·단색 화면)별 하늘·그늘 색, 저장소 벽 색. 예전 사무실 타일 그리기·테마 팔레트를 쓰지
// 않는다 — 테마는 타워 색을 바꾸지 않고 시간대만 고른다.
//
// 밀도: 아틀라스는 그림 px, 그림 1px = 월드 1/ART_DENSITY px. 텍스처 소스 해상도를 ART_DENSITY로 올려 부품 크기·좌표를 월드
// 단위로 그대로 쓴다(`size`는 월드 px). 놓는 자리는 그림 px 격자(`snapArt`)에 맞춘다.
//
// 호스트 독립: Pixi와 생성 모듈만 쓴다(스토어·i18n 없음). 텍스처는 씬마다 새로 올린다 — 씬 파기 때 함께 버려진다.
import { Container, ImageSource, Rectangle, Sprite, Texture } from "pixi.js";
import { TOWER_ATLAS_FRAMES, TOWER_ATLAS_PNG, type TowerArtName as BaseArtName } from "./towerPixelAtlas.generated";
import { TOWER_SCENE_ATLASES, type TowerSceneArtName } from "./towerSceneAtlases.generated";
import type { AtlasFrame } from "./towerArtTypes";
import { ART_DENSITY } from "../towerCamera";
import { hashStringToSeed } from "../../gen/prng";

/** 부품 이름: 공용 부품 + 풍경 세트 전용 소품. */
export type TowerArtName = BaseArtName | TowerSceneArtName;
export { ART_DENSITY };

/** 월드 좌표를 그림 px 격자(월드 1/ART_DENSITY px)에 맞춘다. */
export function snapArt(v: number): number {
  return Math.round(v * ART_DENSITY) / ART_DENSITY;
}

/** 아틀라스 프레임(그림 px) → 월드 px 사각형. */
function worldFrame(f: AtlasFrame, w = f.w, h = f.h): Rectangle {
  return new Rectangle(f.x / ART_DENSITY, f.y / ART_DENSITY, w / ART_DENSITY, h / ART_DENSITY);
}

/** 시간대. 앱 테마에서 고른다(`timeOfDay`). */
export type TimeOfDay = "day" | "dusk" | "night" | "crt";

export function timeOfDay(themeId: string): TimeOfDay {
  if (themeId === "midnight") return "night";
  if (themeId === "sakura") return "dusk";
  if (themeId === "pipboy") return "crt";
  return "day";
}

export interface SkyColors {
  /** 하늘 위·아래(세로 단계로 섞는다). */
  top: number;
  bottom: number;
  /** 바깥 물건(벽돌 외벽·나무·도시 실루엣)에 곱할 색. 낮은 0xffffff. */
  shade: number;
  /** 불 꺼진 방에 덮는 어둠의 진하기. */
  darkAlpha: number;
  stars: boolean;
}

export const SKY: Record<TimeOfDay, SkyColors> = {
  day: { top: 0x5fb6f0, bottom: 0xcfeefc, shade: 0xffffff, darkAlpha: 0.18, stars: false },
  dusk: { top: 0x4c3f86, bottom: 0xffbe9c, shade: 0xf0c4c8, darkAlpha: 0.3, stars: false },
  night: { top: 0x070a1e, bottom: 0x26305c, shade: 0x6d7499, darkAlpha: 0.62, stars: true },
  crt: { top: 0x020a04, bottom: 0x0d2a16, shade: 0x5b8a66, darkAlpha: 0.62, stars: true },
};

/** 단색 화면(핍보이) 시간대에 화면 전체에 덮는 초록(곱하기에 가까운 반투명). */
export const CRT_TINT = { color: 0x2fd46a, alpha: 0.22 } as const;

/** 저장소 벽지 색(밝은 벽지에 곱한다). key 해시로 고른다 — 같은 저장소는 어디서나 같은 색. */
const REPO_WALLS = [0xf7d8d0, 0xd6edd2, 0xd2e1f5, 0xefd9ee, 0xf6e8c8, 0xcfeae6, 0xe2d9f5, 0xf4dac4] as const;
export function repoWallTint(key: string): number {
  return REPO_WALLS[hashStringToSeed(key) % REPO_WALLS.length];
}
export const WALL_TINT = { lobby: 0xf6ead4, meeting: 0xdfe7f2, server: 0x6f7686 } as const;

/** 상태 불빛 색(모든 시간대에서 그대로). */
export const STATE_COLORS = {
  alert: 0xff8a1f,
  lit: 0xffd76a,
  unread: 0x4aa3ff,
  dim: 0x8c7f55,
  dark: 0x3a3f50,
  working: 0x3ddc84,
} as const;

export function mixColor(a: number, b: number, t: number): number {
  const ch = (s: number) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** 풍경이 쓰는 그림 세트 이름(세트가 없으면 공용 `office`) — 같으면 아틀라스를 다시 올리지 않아도 된다. */
export function artSetOf(scene: string): string {
  return Object.prototype.hasOwnProperty.call(TOWER_SCENE_ATLASES, scene) ? scene : "office";
}

interface Sheet {
  source: ImageSource;
  frames: Readonly<Record<string, AtlasFrame>>;
}

async function loadSheet(png: string, frames: Readonly<Record<string, AtlasFrame>>): Promise<Sheet> {
  const img = new Image();
  img.src = png;
  await img.decode();
  // 해상도 = 밀도: 소스 폭이 월드 px가 된다(그림 2px = 월드 1px).
  return { source: new ImageSource({ resource: img, scaleMode: "nearest", resolution: ART_DENSITY }), frames };
}

export class TowerArt {
  private constructor(
    /** 부품 이름 → 텍스처·그 부품이 든 시트(풍경 세트가 같은 이름을 덮어쓴다). */
    private parts: Map<string, { tex: Texture; sheet: Sheet; frame: AtlasFrame }>,
    private sheets: Sheet[],
    /** 이 그림의 세트 이름(`artSetOf`). */
    readonly set: string,
  ) {}

  /** 풍경 그림을 올린다: 공용 아틀라스 + 그 풍경 세트(있으면 같은 이름 부품을 덮어쓴다). */
  static async load(scene = "office"): Promise<TowerArt> {
    const set = artSetOf(scene);
    const sheets = [await loadSheet(TOWER_ATLAS_PNG, TOWER_ATLAS_FRAMES)];
    const extra = set === "office" ? undefined : TOWER_SCENE_ATLASES[set];
    if (extra) sheets.push(await loadSheet(extra.png, extra.frames));
    const parts = new Map<string, { tex: Texture; sheet: Sheet; frame: AtlasFrame }>();
    for (const sheet of sheets) {
      for (const [name, f] of Object.entries(sheet.frames)) {
        parts.get(name)?.tex.destroy(false);
        parts.set(name, { tex: new Texture({ source: sheet.source, frame: worldFrame(f) }), sheet, frame: f });
      }
    }
    return new TowerArt(parts, sheets, set);
  }

  private part(name: TowerArtName): { tex: Texture; sheet: Sheet; frame: AtlasFrame } {
    const p = this.parts.get(name);
    if (!p) throw new Error(`tower art: missing part ${name} (set ${this.set})`);
    return p;
  }

  has(name: string): boolean {
    return this.parts.has(name);
  }

  /** 부품 크기(월드 px, 그림 px ÷ 밀도 — 0.5 단위일 수 있다). */
  size(name: TowerArtName): { w: number; h: number } {
    const f = this.part(name).frame;
    return { w: f.w / ART_DENSITY, h: f.h / ART_DENSITY };
  }

  texture(name: TowerArtName): Texture {
    return this.part(name).tex;
  }

  /** 부품 하나(왼쪽 위 기준). */
  sprite(name: TowerArtName, x: number, y: number, parent?: Container, tint?: number): Sprite {
    const s = new Sprite(this.texture(name));
    s.position.set(snapArt(x), snapArt(y));
    if (tint !== undefined) s.tint = tint;
    parent?.addChild(s);
    return s;
  }

  /** 바닥선(아래 끝)·가운데 x 기준으로 놓는다. */
  stand(name: TowerArtName, cx: number, bottom: number, parent?: Container, tint?: number): Sprite {
    const { w, h } = this.size(name);
    return this.sprite(name, cx - w / 2, bottom - h, parent, tint);
  }

  /** 사각형(월드 px)을 부품으로 채운다(오른쪽·아래 끝은 그림 px 단위로 잘라 맞춤). */
  fill(parent: Container, name: TowerArtName, x: number, y: number, w: number, h: number, tint?: number): void {
    const { tex, sheet, frame: f } = this.part(name);
    // 그림 px로 센다.
    const X = Math.round(x * ART_DENSITY), Y = Math.round(y * ART_DENSITY);
    const W = Math.round(w * ART_DENSITY), H = Math.round(h * ART_DENSITY);
    for (let yy = 0; yy < H; yy += f.h) {
      for (let xx = 0; xx < W; xx += f.w) {
        const cw = Math.min(f.w, W - xx);
        const chh = Math.min(f.h, H - yy);
        const t = cw === f.w && chh === f.h ? tex : new Texture({ source: sheet.source, frame: worldFrame(f, cw, chh) });
        const s = new Sprite(t);
        s.position.set((X + xx) / ART_DENSITY, (Y + yy) / ART_DENSITY);
        if (tint !== undefined) s.tint = tint;
        parent.addChild(s);
      }
    }
  }

  destroy(): void {
    for (const p of this.parts.values()) p.tex.destroy(false);
    for (const s of this.sheets) s.source.destroy();
  }
}

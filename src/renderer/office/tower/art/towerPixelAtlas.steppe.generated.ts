// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/scenes/steppe/에서 만든다.
// 풍경 세트 'steppe': 공용 부품을 같은 이름으로 덮어쓰는 부품과 이 풍경 전용 소품(그림 px).
import type { SceneAtlas } from "./towerArtTypes";

export const FRAMES = {
  "airag_barrel": {
    "x": 335,
    "y": 85,
    "w": 28,
    "h": 44
  },
  "awning": {
    "x": 458,
    "y": 134,
    "w": 54,
    "h": 13
  },
  "banner": {
    "x": 37,
    "y": 0,
    "w": 34,
    "h": 66
  },
  "baseboard": {
    "x": 130,
    "y": 167,
    "w": 64,
    "h": 8
  },
  "brick": {
    "x": 302,
    "y": 85,
    "w": 32,
    "h": 48
  },
  "chest": {
    "x": 33,
    "y": 134,
    "w": 40,
    "h": 28
  },
  "door": {
    "x": 169,
    "y": 0,
    "w": 48,
    "h": 62
  },
  "felt_rug": {
    "x": 195,
    "y": 167,
    "w": 96,
    "h": 6
  },
  "floor_planks": {
    "x": 0,
    "y": 167,
    "w": 64,
    "h": 12
  },
  "flower_pot": {
    "x": 364,
    "y": 85,
    "w": 28,
    "h": 40
  },
  "ger": {
    "x": 72,
    "y": 0,
    "w": 96,
    "h": 62
  },
  "ger_canopy": {
    "x": 132,
    "y": 134,
    "w": 96,
    "h": 26
  },
  "grass": {
    "x": 65,
    "y": 167,
    "w": 64,
    "h": 12
  },
  "hitch_post": {
    "x": 218,
    "y": 0,
    "w": 12,
    "h": 60
  },
  "iron_stove": {
    "x": 0,
    "y": 0,
    "w": 36,
    "h": 84
  },
  "lamp_off": {
    "x": 74,
    "y": 134,
    "w": 28,
    "h": 28
  },
  "lamp_on": {
    "x": 103,
    "y": 134,
    "w": 28,
    "h": 28
  },
  "low_table": {
    "x": 352,
    "y": 134,
    "w": 40,
    "h": 16
  },
  "morin_khuur": {
    "x": 309,
    "y": 0,
    "w": 16,
    "h": 50
  },
  "ornament_plate": {
    "x": 229,
    "y": 134,
    "w": 24,
    "h": 24
  },
  "ovoo": {
    "x": 257,
    "y": 85,
    "w": 44,
    "h": 48
  },
  "parapet": {
    "x": 287,
    "y": 134,
    "w": 64,
    "h": 16
  },
  "shrub": {
    "x": 254,
    "y": 134,
    "w": 32,
    "h": 22
  },
  "sidewalk": {
    "x": 393,
    "y": 134,
    "w": 64,
    "h": 14
  },
  "skyline": {
    "x": 0,
    "y": 85,
    "w": 256,
    "h": 48
  },
  "soil": {
    "x": 450,
    "y": 85,
    "w": 32,
    "h": 32
  },
  "wall_rug": {
    "x": 280,
    "y": 0,
    "w": 28,
    "h": 50
  },
  "wallpaper": {
    "x": 0,
    "y": 134,
    "w": 32,
    "h": 32
  },
  "window": {
    "x": 393,
    "y": 85,
    "w": 56,
    "h": 36
  },
  "window_arch": {
    "x": 231,
    "y": 0,
    "w": 48,
    "h": 52
  }
} as const;
/** 이 세트에만 있는 부품 이름. */
export type OwnArtName = "airag_barrel" | "banner" | "chest" | "felt_rug" | "flower_pot" | "ger" | "ger_canopy" | "hitch_post" | "iron_stove" | "low_table" | "morin_khuur" | "ornament_plate" | "ovoo" | "shrub" | "wall_rug";
export const ATLAS: SceneAtlas = { png: "data:image/png;base64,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", frames: FRAMES };

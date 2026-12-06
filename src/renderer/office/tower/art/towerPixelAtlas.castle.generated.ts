// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/scenes/castle/에서 만든다.
// 풍경 세트 'castle': 공용 부품을 같은 이름으로 덮어쓰는 부품과 이 풍경 전용 소품(그림 px).
import type { SceneAtlas } from "./towerArtTypes";

export const FRAMES = {
  "armor": {
    "x": 125,
    "y": 0,
    "w": 28,
    "h": 60
  },
  "awning": {
    "x": 430,
    "y": 126,
    "w": 54,
    "h": 13
  },
  "barrel": {
    "x": 205,
    "y": 126,
    "w": 32,
    "h": 26
  },
  "baseboard": {
    "x": 130,
    "y": 157,
    "w": 64,
    "h": 8
  },
  "brazier": {
    "x": 97,
    "y": 126,
    "w": 24,
    "h": 30
  },
  "brick": {
    "x": 257,
    "y": 77,
    "w": 32,
    "h": 48
  },
  "crest": {
    "x": 122,
    "y": 126,
    "w": 24,
    "h": 30
  },
  "door": {
    "x": 76,
    "y": 0,
    "w": 48,
    "h": 62
  },
  "flag": {
    "x": 41,
    "y": 0,
    "w": 34,
    "h": 66
  },
  "floor_planks": {
    "x": 0,
    "y": 157,
    "w": 64,
    "h": 12
  },
  "goblet_shelf": {
    "x": 316,
    "y": 126,
    "w": 48,
    "h": 24
  },
  "grass": {
    "x": 65,
    "y": 157,
    "w": 64,
    "h": 12
  },
  "hedge_cone": {
    "x": 216,
    "y": 0,
    "w": 28,
    "h": 52
  },
  "lamp_off": {
    "x": 147,
    "y": 126,
    "w": 28,
    "h": 28
  },
  "lamp_on": {
    "x": 176,
    "y": 126,
    "w": 28,
    "h": 28
  },
  "parapet": {
    "x": 251,
    "y": 126,
    "w": 64,
    "h": 24
  },
  "red_carpet": {
    "x": 195,
    "y": 157,
    "w": 96,
    "h": 6
  },
  "royal_canopy": {
    "x": 0,
    "y": 126,
    "w": 96,
    "h": 30
  },
  "sconce": {
    "x": 238,
    "y": 126,
    "w": 12,
    "h": 26
  },
  "sidewalk": {
    "x": 365,
    "y": 126,
    "w": 64,
    "h": 14
  },
  "skyline": {
    "x": 0,
    "y": 77,
    "w": 256,
    "h": 48
  },
  "soil": {
    "x": 421,
    "y": 77,
    "w": 32,
    "h": 32
  },
  "tapestry": {
    "x": 245,
    "y": 0,
    "w": 28,
    "h": 50
  },
  "topiary_pot": {
    "x": 335,
    "y": 77,
    "w": 28,
    "h": 46
  },
  "torch_post": {
    "x": 154,
    "y": 0,
    "w": 12,
    "h": 60
  },
  "turret": {
    "x": 0,
    "y": 0,
    "w": 40,
    "h": 76
  },
  "wallpaper": {
    "x": 454,
    "y": 77,
    "w": 32,
    "h": 32
  },
  "well": {
    "x": 290,
    "y": 77,
    "w": 44,
    "h": 46
  },
  "window": {
    "x": 364,
    "y": 77,
    "w": 56,
    "h": 36
  },
  "window_arch": {
    "x": 167,
    "y": 0,
    "w": 48,
    "h": 52
  }
} as const;
/** 이 세트에만 있는 부품 이름. */
export type OwnArtName = "armor" | "barrel" | "brazier" | "crest" | "flag" | "goblet_shelf" | "hedge_cone" | "red_carpet" | "royal_canopy" | "sconce" | "tapestry" | "topiary_pot" | "torch_post" | "turret" | "well";
export const ATLAS: SceneAtlas = { png: "data:image/png;base64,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", frames: FRAMES };

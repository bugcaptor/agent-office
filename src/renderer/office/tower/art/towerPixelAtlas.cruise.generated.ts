// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/scenes/cruise/에서 만든다.
// 풍경 세트 'cruise': 공용 부품을 같은 이름으로 덮어쓰는 부품과 이 풍경 전용 소품(그림 px).
import type { SceneAtlas } from "./towerArtTypes";

export const FRAMES = {
  "awning": {
    "x": 257,
    "y": 164,
    "w": 54,
    "h": 13
  },
  "bar_shelf": {
    "x": 0,
    "y": 130,
    "w": 96,
    "h": 33
  },
  "baseboard": {
    "x": 442,
    "y": 164,
    "w": 64,
    "h": 8
  },
  "brick": {
    "x": 257,
    "y": 81,
    "w": 32,
    "h": 48
  },
  "buoy": {
    "x": 323,
    "y": 81,
    "w": 20,
    "h": 48
  },
  "cocktail": {
    "x": 163,
    "y": 164,
    "w": 28,
    "h": 22
  },
  "deck_chair": {
    "x": 118,
    "y": 164,
    "w": 44,
    "h": 26
  },
  "dolphin": {
    "x": 385,
    "y": 81,
    "w": 44,
    "h": 34
  },
  "door": {
    "x": 82,
    "y": 0,
    "w": 48,
    "h": 62
  },
  "floor_planks": {
    "x": 312,
    "y": 164,
    "w": 64,
    "h": 12
  },
  "funnel": {
    "x": 37,
    "y": 0,
    "w": 44,
    "h": 64
  },
  "grass": {
    "x": 377,
    "y": 164,
    "w": 64,
    "h": 12
  },
  "gull_post": {
    "x": 131,
    "y": 0,
    "w": 18,
    "h": 60
  },
  "hull_red": {
    "x": 290,
    "y": 81,
    "w": 32,
    "h": 48
  },
  "lamp_off": {
    "x": 462,
    "y": 130,
    "w": 28,
    "h": 28
  },
  "lamp_on": {
    "x": 0,
    "y": 164,
    "w": 28,
    "h": 28
  },
  "life_ring": {
    "x": 259,
    "y": 130,
    "w": 28,
    "h": 30
  },
  "lifeboat": {
    "x": 97,
    "y": 130,
    "w": 64,
    "h": 32
  },
  "palm_planter": {
    "x": 150,
    "y": 0,
    "w": 34,
    "h": 58
  },
  "parapet": {
    "x": 288,
    "y": 130,
    "w": 128,
    "h": 28
  },
  "pool": {
    "x": 29,
    "y": 164,
    "w": 88,
    "h": 26
  },
  "radar_mast": {
    "x": 0,
    "y": 0,
    "w": 36,
    "h": 80
  },
  "sea_chart": {
    "x": 417,
    "y": 130,
    "w": 44,
    "h": 28
  },
  "ship_wheel": {
    "x": 228,
    "y": 130,
    "w": 30,
    "h": 30
  },
  "sidewalk": {
    "x": 192,
    "y": 164,
    "w": 64,
    "h": 14
  },
  "skyline": {
    "x": 0,
    "y": 81,
    "w": 256,
    "h": 48
  },
  "soil": {
    "x": 162,
    "y": 130,
    "w": 32,
    "h": 32
  },
  "telegraph": {
    "x": 185,
    "y": 0,
    "w": 24,
    "h": 54
  },
  "wallpaper": {
    "x": 195,
    "y": 130,
    "w": 32,
    "h": 32
  },
  "window": {
    "x": 344,
    "y": 81,
    "w": 40,
    "h": 40
  },
  "window_arch": {
    "x": 210,
    "y": 0,
    "w": 48,
    "h": 52
  }
} as const;
/** 이 세트에만 있는 부품 이름. */
export type OwnArtName = "bar_shelf" | "buoy" | "cocktail" | "deck_chair" | "dolphin" | "funnel" | "gull_post" | "hull_red" | "life_ring" | "lifeboat" | "palm_planter" | "pool" | "radar_mast" | "sea_chart" | "ship_wheel" | "telegraph";
export const ATLAS: SceneAtlas = { png: "data:image/png;base64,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", frames: FRAMES };

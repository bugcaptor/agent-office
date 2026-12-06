// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/scenes/zombie/에서 만든다.
// 풍경 세트 'zombie': 공용 부품을 같은 이름으로 덮어쓰는 부품과 이 풍경 전용 소품(그림 px).
import type { SceneAtlas } from "./towerArtTypes";

export const FRAMES = {
  "awning": {
    "x": 110,
    "y": 209,
    "w": 54,
    "h": 13
  },
  "barbed_fence": {
    "x": 97,
    "y": 174,
    "w": 48,
    "h": 34
  },
  "barricade": {
    "x": 146,
    "y": 174,
    "w": 48,
    "h": 34
  },
  "baseboard": {
    "x": 360,
    "y": 209,
    "w": 64,
    "h": 8
  },
  "bedroll": {
    "x": 165,
    "y": 209,
    "w": 64,
    "h": 12
  },
  "brick": {
    "x": 57,
    "y": 0,
    "w": 32,
    "h": 96
  },
  "burn_barrel": {
    "x": 347,
    "y": 125,
    "w": 22,
    "h": 42
  },
  "cinder_block": {
    "x": 257,
    "y": 125,
    "w": 32,
    "h": 48
  },
  "dead_tree": {
    "x": 219,
    "y": 0,
    "w": 48,
    "h": 84
  },
  "door": {
    "x": 268,
    "y": 0,
    "w": 48,
    "h": 62
  },
  "floor_planks": {
    "x": 230,
    "y": 209,
    "w": 64,
    "h": 12
  },
  "grass": {
    "x": 295,
    "y": 209,
    "w": 64,
    "h": 12
  },
  "lamp_off": {
    "x": 357,
    "y": 174,
    "w": 28,
    "h": 28
  },
  "lamp_on": {
    "x": 386,
    "y": 174,
    "w": 28,
    "h": 28
  },
  "parapet": {
    "x": 442,
    "y": 174,
    "w": 64,
    "h": 24
  },
  "radio_bench": {
    "x": 290,
    "y": 125,
    "w": 56,
    "h": 44
  },
  "ration_shelf": {
    "x": 317,
    "y": 0,
    "w": 52,
    "h": 56
  },
  "sandbags": {
    "x": 0,
    "y": 209,
    "w": 44,
    "h": 22
  },
  "sidewalk": {
    "x": 45,
    "y": 209,
    "w": 64,
    "h": 14
  },
  "skyline": {
    "x": 0,
    "y": 125,
    "w": 256,
    "h": 48
  },
  "soil": {
    "x": 293,
    "y": 174,
    "w": 32,
    "h": 32
  },
  "solar_panel": {
    "x": 195,
    "y": 174,
    "w": 48,
    "h": 32
  },
  "supply_canopy": {
    "x": 0,
    "y": 174,
    "w": 96,
    "h": 34
  },
  "survival_map": {
    "x": 244,
    "y": 174,
    "w": 48,
    "h": 32
  },
  "tally_board": {
    "x": 415,
    "y": 174,
    "w": 26,
    "h": 26
  },
  "tire_stack": {
    "x": 326,
    "y": 174,
    "w": 30,
    "h": 28
  },
  "wallpaper": {
    "x": 90,
    "y": 0,
    "w": 128,
    "h": 84
  },
  "watch_tower": {
    "x": 0,
    "y": 0,
    "w": 56,
    "h": 124
  },
  "water_barrel": {
    "x": 370,
    "y": 0,
    "w": 34,
    "h": 56
  },
  "window": {
    "x": 370,
    "y": 125,
    "w": 56,
    "h": 36
  },
  "window_arch": {
    "x": 405,
    "y": 0,
    "w": 48,
    "h": 52
  }
} as const;
/** 이 세트에만 있는 부품 이름. */
export type OwnArtName = "barbed_fence" | "barricade" | "bedroll" | "burn_barrel" | "cinder_block" | "dead_tree" | "radio_bench" | "ration_shelf" | "sandbags" | "solar_panel" | "supply_canopy" | "survival_map" | "tally_board" | "tire_stack" | "watch_tower" | "water_barrel";
export const ATLAS: SceneAtlas = { png: "data:image/png;base64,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", frames: FRAMES };

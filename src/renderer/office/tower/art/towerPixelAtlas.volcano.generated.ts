// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/scenes/volcano/에서 만든다.
// 풍경 세트 'volcano': 공용 부품을 같은 이름으로 덮어쓰는 부품과 이 풍경 전용 소품(그림 px).
import type { SceneAtlas } from "./towerArtTypes";

export const FRAMES = {
  "anvil": {
    "x": 372,
    "y": 113,
    "w": 44,
    "h": 37
  },
  "awning": {
    "x": 138,
    "y": 195,
    "w": 54,
    "h": 13
  },
  "baseboard": {
    "x": 323,
    "y": 195,
    "w": 64,
    "h": 8
  },
  "brick": {
    "x": 257,
    "y": 113,
    "w": 32,
    "h": 48
  },
  "door": {
    "x": 155,
    "y": 0,
    "w": 48,
    "h": 62
  },
  "ember_rug": {
    "x": 388,
    "y": 195,
    "w": 96,
    "h": 6
  },
  "floor_planks": {
    "x": 193,
    "y": 195,
    "w": 64,
    "h": 12
  },
  "forge": {
    "x": 41,
    "y": 0,
    "w": 48,
    "h": 84
  },
  "forge_chimney": {
    "x": 0,
    "y": 0,
    "w": 40,
    "h": 112
  },
  "forge_emblem": {
    "x": 397,
    "y": 162,
    "w": 24,
    "h": 26
  },
  "grass": {
    "x": 258,
    "y": 195,
    "w": 64,
    "h": 12
  },
  "lamp_off": {
    "x": 339,
    "y": 162,
    "w": 28,
    "h": 28
  },
  "lamp_on": {
    "x": 368,
    "y": 162,
    "w": 28,
    "h": 28
  },
  "lava_bar": {
    "x": 323,
    "y": 113,
    "w": 48,
    "h": 40
  },
  "lava_flower": {
    "x": 277,
    "y": 162,
    "w": 20,
    "h": 30
  },
  "lava_lantern": {
    "x": 204,
    "y": 0,
    "w": 14,
    "h": 60
  },
  "lava_pool": {
    "x": 0,
    "y": 195,
    "w": 72,
    "h": 18
  },
  "magma_rock": {
    "x": 290,
    "y": 113,
    "w": 32,
    "h": 48
  },
  "obsidian_rock": {
    "x": 298,
    "y": 162,
    "w": 40,
    "h": 28
  },
  "ore_cart": {
    "x": 211,
    "y": 162,
    "w": 40,
    "h": 30
  },
  "parapet": {
    "x": 422,
    "y": 162,
    "w": 64,
    "h": 24
  },
  "quench_barrel": {
    "x": 252,
    "y": 162,
    "w": 24,
    "h": 30
  },
  "sidewalk": {
    "x": 73,
    "y": 195,
    "w": 64,
    "h": 14
  },
  "skyline": {
    "x": 0,
    "y": 113,
    "w": 256,
    "h": 48
  },
  "soil": {
    "x": 90,
    "y": 0,
    "w": 64,
    "h": 64
  },
  "throne_crest": {
    "x": 0,
    "y": 162,
    "w": 96,
    "h": 32
  },
  "tool_rack": {
    "x": 162,
    "y": 162,
    "w": 48,
    "h": 30
  },
  "wallpaper": {
    "x": 97,
    "y": 162,
    "w": 64,
    "h": 32
  },
  "window": {
    "x": 417,
    "y": 113,
    "w": 56,
    "h": 36
  },
  "window_arch": {
    "x": 219,
    "y": 0,
    "w": 48,
    "h": 52
  }
} as const;
/** 이 세트에만 있는 부품 이름. */
export type OwnArtName = "anvil" | "ember_rug" | "forge" | "forge_chimney" | "forge_emblem" | "lava_bar" | "lava_flower" | "lava_lantern" | "lava_pool" | "magma_rock" | "obsidian_rock" | "ore_cart" | "quench_barrel" | "throne_crest" | "tool_rack";
export const ATLAS: SceneAtlas = { png: "data:image/png;base64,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", frames: FRAMES };

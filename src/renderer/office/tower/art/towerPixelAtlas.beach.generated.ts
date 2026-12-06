// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/scenes/beach/에서 만든다.
// 풍경 세트 'beach': 공용 부품을 같은 이름으로 덮어쓰는 부품과 이 풍경 전용 소품(그림 px).
import type { SceneAtlas } from "./towerArtTypes";

export const FRAMES = {
  "awning": {
    "x": 0,
    "y": 203,
    "w": 54,
    "h": 13
  },
  "beach_ball": {
    "x": 396,
    "y": 172,
    "w": 16,
    "h": 16
  },
  "brick": {
    "x": 257,
    "y": 123,
    "w": 32,
    "h": 48
  },
  "dune_grass": {
    "x": 290,
    "y": 172,
    "w": 40,
    "h": 22
  },
  "floor_planks": {
    "x": 55,
    "y": 203,
    "w": 64,
    "h": 12
  },
  "grass": {
    "x": 120,
    "y": 203,
    "w": 64,
    "h": 12
  },
  "lamp_off": {
    "x": 97,
    "y": 172,
    "w": 28,
    "h": 28
  },
  "lamp_on": {
    "x": 126,
    "y": 172,
    "w": 28,
    "h": 28
  },
  "lifebuoy": {
    "x": 155,
    "y": 172,
    "w": 28,
    "h": 28
  },
  "lifeguard": {
    "x": 81,
    "y": 0,
    "w": 64,
    "h": 110
  },
  "palm": {
    "x": 0,
    "y": 0,
    "w": 80,
    "h": 122
  },
  "palm_pot": {
    "x": 290,
    "y": 123,
    "w": 32,
    "h": 44
  },
  "parapet": {
    "x": 331,
    "y": 172,
    "w": 64,
    "h": 16
  },
  "parasol": {
    "x": 146,
    "y": 0,
    "w": 56,
    "h": 64
  },
  "shell_shelf": {
    "x": 241,
    "y": 172,
    "w": 48,
    "h": 22
  },
  "sidewalk": {
    "x": 413,
    "y": 172,
    "w": 64,
    "h": 14
  },
  "skyline": {
    "x": 0,
    "y": 123,
    "w": 256,
    "h": 48
  },
  "soil": {
    "x": 409,
    "y": 123,
    "w": 32,
    "h": 32
  },
  "sunbed": {
    "x": 184,
    "y": 172,
    "w": 56,
    "h": 23
  },
  "surfboard": {
    "x": 203,
    "y": 0,
    "w": 14,
    "h": 64
  },
  "tiki_roof": {
    "x": 0,
    "y": 172,
    "w": 96,
    "h": 30
  },
  "tiki_torch": {
    "x": 218,
    "y": 0,
    "w": 12,
    "h": 60
  },
  "towel": {
    "x": 323,
    "y": 123,
    "w": 28,
    "h": 44
  },
  "wallpaper": {
    "x": 442,
    "y": 123,
    "w": 32,
    "h": 32
  },
  "window": {
    "x": 352,
    "y": 123,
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
export type OwnArtName = "beach_ball" | "dune_grass" | "lifebuoy" | "lifeguard" | "palm" | "palm_pot" | "parasol" | "shell_shelf" | "sunbed" | "surfboard" | "tiki_roof" | "tiki_torch" | "towel";
export const ATLAS: SceneAtlas = { png: "data:image/png;base64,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", frames: FRAMES };

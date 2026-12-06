// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/scenes/valley/에서 만든다.
// 풍경 세트 'valley': 공용 부품을 같은 이름으로 덮어쓰는 부품과 이 풍경 전용 소품(그림 px).
import type { SceneAtlas } from "./towerArtTypes";

export const FRAMES = {
  "awning": {
    "x": 225,
    "y": 172,
    "w": 54,
    "h": 13
  },
  "brick": {
    "x": 404,
    "y": 0,
    "w": 32,
    "h": 48
  },
  "cabin_eave": {
    "x": 316,
    "y": 125,
    "w": 96,
    "h": 26
  },
  "camp_mat": {
    "x": 410,
    "y": 172,
    "w": 44,
    "h": 10
  },
  "campfire": {
    "x": 0,
    "y": 172,
    "w": 28,
    "h": 24
  },
  "chimney": {
    "x": 470,
    "y": 0,
    "w": 24,
    "h": 48
  },
  "floor_planks": {
    "x": 280,
    "y": 172,
    "w": 64,
    "h": 12
  },
  "grass": {
    "x": 345,
    "y": 172,
    "w": 64,
    "h": 12
  },
  "kettle_shelf": {
    "x": 413,
    "y": 125,
    "w": 52,
    "h": 24
  },
  "lamp_off": {
    "x": 258,
    "y": 125,
    "w": 28,
    "h": 28
  },
  "lamp_on": {
    "x": 287,
    "y": 125,
    "w": 28,
    "h": 28
  },
  "mountain_pic": {
    "x": 466,
    "y": 125,
    "w": 32,
    "h": 24
  },
  "paddles": {
    "x": 114,
    "y": 0,
    "w": 32,
    "h": 52
  },
  "parapet": {
    "x": 95,
    "y": 172,
    "w": 64,
    "h": 16
  },
  "pine": {
    "x": 0,
    "y": 0,
    "w": 64,
    "h": 124
  },
  "pine_pot": {
    "x": 0,
    "y": 125,
    "w": 28,
    "h": 46
  },
  "rock": {
    "x": 29,
    "y": 172,
    "w": 40,
    "h": 22
  },
  "sidewalk": {
    "x": 160,
    "y": 172,
    "w": 64,
    "h": 14
  },
  "skyline": {
    "x": 147,
    "y": 0,
    "w": 256,
    "h": 48
  },
  "soil": {
    "x": 151,
    "y": 125,
    "w": 32,
    "h": 32
  },
  "stone_wall": {
    "x": 437,
    "y": 0,
    "w": 32,
    "h": 48
  },
  "stump": {
    "x": 70,
    "y": 172,
    "w": 24,
    "h": 20
  },
  "tent": {
    "x": 29,
    "y": 125,
    "w": 64,
    "h": 44
  },
  "wallpaper": {
    "x": 184,
    "y": 125,
    "w": 32,
    "h": 32
  },
  "window": {
    "x": 94,
    "y": 125,
    "w": 56,
    "h": 36
  },
  "window_arch": {
    "x": 65,
    "y": 0,
    "w": 48,
    "h": 52
  },
  "woodpile": {
    "x": 217,
    "y": 125,
    "w": 40,
    "h": 28
  }
} as const;
/** 이 세트에만 있는 부품 이름. */
export type OwnArtName = "cabin_eave" | "camp_mat" | "campfire" | "chimney" | "kettle_shelf" | "mountain_pic" | "paddles" | "pine" | "pine_pot" | "rock" | "stone_wall" | "stump" | "tent" | "woodpile";
export const ATLAS: SceneAtlas = { png: "data:image/png;base64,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", frames: FRAMES };

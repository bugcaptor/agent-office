// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/pixel/에서 만든다.
// 타워 그림 아틀라스(그림 px, 그림 1px = 월드 1/ART_DENSITY px). 부품은 모두 목표 해상도로 직접 찍은 격자다.
export const TOWER_ATLAS_SIZE = { w: 494, h: 262 } as const;
export const TOWER_ATLAS_FRAMES = {
  "antenna": {
    "x": 303,
    "y": 0,
    "w": 14,
    "h": 64
  },
  "baseboard": {
    "x": 416,
    "y": 237,
    "w": 64,
    "h": 8
  },
  "bookshelf": {
    "x": 367,
    "y": 0,
    "w": 36,
    "h": 60
  },
  "brick": {
    "x": 78,
    "y": 113,
    "w": 32,
    "h": 48
  },
  "bush": {
    "x": 361,
    "y": 208,
    "w": 40,
    "h": 24
  },
  "car_closed": {
    "x": 237,
    "y": 0,
    "w": 32,
    "h": 64
  },
  "car_open": {
    "x": 270,
    "y": 0,
    "w": 32,
    "h": 64
  },
  "chair": {
    "x": 446,
    "y": 0,
    "w": 48,
    "h": 52
  },
  "chair_meeting": {
    "x": 426,
    "y": 113,
    "w": 28,
    "h": 44
  },
  "clock": {
    "x": 435,
    "y": 208,
    "w": 24,
    "h": 24
  },
  "coat_rack": {
    "x": 425,
    "y": 0,
    "w": 20,
    "h": 54
  },
  "coffee_table": {
    "x": 0,
    "y": 237,
    "w": 40,
    "h": 18
  },
  "condenser": {
    "x": 445,
    "y": 166,
    "w": 40,
    "h": 28
  },
  "cooler": {
    "x": 144,
    "y": 113,
    "w": 24,
    "h": 48
  },
  "desk": {
    "x": 251,
    "y": 208,
    "w": 60,
    "h": 26
  },
  "door": {
    "x": 318,
    "y": 0,
    "w": 48,
    "h": 62
  },
  "doormat": {
    "x": 0,
    "y": 256,
    "w": 40,
    "h": 6
  },
  "fern": {
    "x": 243,
    "y": 166,
    "w": 32,
    "h": 40
  },
  "floor_lamp": {
    "x": 404,
    "y": 0,
    "w": 20,
    "h": 60
  },
  "floor_planks": {
    "x": 221,
    "y": 237,
    "w": 64,
    "h": 12
  },
  "grass": {
    "x": 286,
    "y": 237,
    "w": 64,
    "h": 12
  },
  "lamp_off": {
    "x": 0,
    "y": 208,
    "w": 28,
    "h": 28
  },
  "lamp_on": {
    "x": 29,
    "y": 208,
    "w": 28,
    "h": 28
  },
  "landing": {
    "x": 135,
    "y": 0,
    "w": 40,
    "h": 70
  },
  "laptop": {
    "x": 106,
    "y": 237,
    "w": 24,
    "h": 16
  },
  "laptop_closed": {
    "x": 41,
    "y": 256,
    "w": 24,
    "h": 4
  },
  "laptop_on": {
    "x": 131,
    "y": 237,
    "w": 24,
    "h": 16
  },
  "meeting_table": {
    "x": 58,
    "y": 208,
    "w": 192,
    "h": 26
  },
  "parapet": {
    "x": 41,
    "y": 237,
    "w": 64,
    "h": 16
  },
  "picture": {
    "x": 402,
    "y": 208,
    "w": 32,
    "h": 24
  },
  "pipe": {
    "x": 424,
    "y": 166,
    "w": 20,
    "h": 30
  },
  "plant_small": {
    "x": 399,
    "y": 166,
    "w": 24,
    "h": 30
  },
  "plant_tall": {
    "x": 49,
    "y": 113,
    "w": 28,
    "h": 50
  },
  "rack": {
    "x": 90,
    "y": 0,
    "w": 44,
    "h": 72
  },
  "reception": {
    "x": 162,
    "y": 166,
    "w": 80,
    "h": 40
  },
  "shaft": {
    "x": 111,
    "y": 113,
    "w": 32,
    "h": 48
  },
  "sidewalk": {
    "x": 156,
    "y": 237,
    "w": 64,
    "h": 14
  },
  "skyline": {
    "x": 169,
    "y": 113,
    "w": 256,
    "h": 46
  },
  "slab": {
    "x": 351,
    "y": 237,
    "w": 64,
    "h": 12
  },
  "sofa": {
    "x": 73,
    "y": 166,
    "w": 88,
    "h": 40
  },
  "soil": {
    "x": 333,
    "y": 166,
    "w": 32,
    "h": 32
  },
  "street_lamp": {
    "x": 73,
    "y": 0,
    "w": 16,
    "h": 88
  },
  "tree": {
    "x": 0,
    "y": 0,
    "w": 72,
    "h": 112
  },
  "vent": {
    "x": 460,
    "y": 208,
    "w": 28,
    "h": 20
  },
  "wall_ac": {
    "x": 312,
    "y": 208,
    "w": 48,
    "h": 24
  },
  "wallpaper": {
    "x": 366,
    "y": 166,
    "w": 32,
    "h": 32
  },
  "water_tank": {
    "x": 176,
    "y": 0,
    "w": 60,
    "h": 64
  },
  "whiteboard": {
    "x": 0,
    "y": 166,
    "w": 72,
    "h": 41
  },
  "window": {
    "x": 276,
    "y": 166,
    "w": 56,
    "h": 36
  },
  "window_arch": {
    "x": 0,
    "y": 113,
    "w": 48,
    "h": 52
  }
} as const;
export type TowerArtName = keyof typeof TOWER_ATLAS_FRAMES;
export const TOWER_ATLAS_PNG = "data:image/png;base64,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";

// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/pixel/에서 만든다.
// 타워 그림 아틀라스(그림 px, 그림 1px = 월드 1/ART_DENSITY px). 직접 작화 부품 + 아직 안 그린 부품은 예전 아틀라스 2배(임시).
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
/** 아직 직접 그리지 않은 임시 부품(예전 아틀라스 2배). */
export const TOWER_ATLAS_TEMP: readonly TowerArtName[] = [];
export const TOWER_ATLAS_PNG = "data:image/png;base64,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";

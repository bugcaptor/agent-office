// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/pixel/에서 만든다.
// 타워 그림 아틀라스(그림 px, 그림 1px = 월드 1/ART_DENSITY px). 직접 작화 부품 + 아직 안 그린 부품은 예전 아틀라스 2배(임시).
export const TOWER_ATLAS_SIZE = { w: 505, h: 220 } as const;
export const TOWER_ATLAS_FRAMES = {
  "antenna": {
    "x": 203,
    "y": 136,
    "w": 14,
    "h": 40
  },
  "baseboard": {
    "x": 375,
    "y": 204,
    "w": 64,
    "h": 8
  },
  "bookshelf": {
    "x": 327,
    "y": 0,
    "w": 36,
    "h": 60
  },
  "brick": {
    "x": 42,
    "y": 85,
    "w": 32,
    "h": 48
  },
  "bush": {
    "x": 398,
    "y": 177,
    "w": 36,
    "h": 20
  },
  "car_closed": {
    "x": 151,
    "y": 0,
    "w": 32,
    "h": 64
  },
  "car_open": {
    "x": 184,
    "y": 0,
    "w": 32,
    "h": 64
  },
  "chair": {
    "x": 406,
    "y": 0,
    "w": 48,
    "h": 52
  },
  "chair_meeting": {
    "x": 390,
    "y": 85,
    "w": 28,
    "h": 44
  },
  "clock": {
    "x": 373,
    "y": 177,
    "w": 24,
    "h": 24
  },
  "coat_rack": {
    "x": 385,
    "y": 0,
    "w": 20,
    "h": 54
  },
  "coffee_table": {
    "x": 464,
    "y": 177,
    "w": 40,
    "h": 18
  },
  "condenser": {
    "x": 254,
    "y": 177,
    "w": 36,
    "h": 26
  },
  "cooler": {
    "x": 108,
    "y": 85,
    "w": 24,
    "h": 48
  },
  "desk": {
    "x": 193,
    "y": 177,
    "w": 60,
    "h": 26
  },
  "door": {
    "x": 278,
    "y": 0,
    "w": 48,
    "h": 62
  },
  "doormat": {
    "x": 440,
    "y": 204,
    "w": 40,
    "h": 6
  },
  "fern": {
    "x": 170,
    "y": 136,
    "w": 32,
    "h": 40
  },
  "floor_lamp": {
    "x": 364,
    "y": 0,
    "w": 20,
    "h": 60
  },
  "floor_planks": {
    "x": 180,
    "y": 204,
    "w": 64,
    "h": 12
  },
  "grass": {
    "x": 245,
    "y": 204,
    "w": 64,
    "h": 12
  },
  "lamp_off": {
    "x": 387,
    "y": 136,
    "w": 28,
    "h": 28
  },
  "lamp_on": {
    "x": 416,
    "y": 136,
    "w": 28,
    "h": 28
  },
  "landing": {
    "x": 110,
    "y": 0,
    "w": 40,
    "h": 70
  },
  "laptop": {
    "x": 65,
    "y": 204,
    "w": 24,
    "h": 16
  },
  "laptop_closed": {
    "x": 481,
    "y": 204,
    "w": 24,
    "h": 4
  },
  "laptop_on": {
    "x": 90,
    "y": 204,
    "w": 24,
    "h": 16
  },
  "meeting_table": {
    "x": 0,
    "y": 177,
    "w": 192,
    "h": 26
  },
  "parapet": {
    "x": 0,
    "y": 204,
    "w": 64,
    "h": 16
  },
  "picture": {
    "x": 340,
    "y": 177,
    "w": 32,
    "h": 24
  },
  "pipe": {
    "x": 366,
    "y": 136,
    "w": 20,
    "h": 30
  },
  "plant_small": {
    "x": 341,
    "y": 136,
    "w": 24,
    "h": 30
  },
  "plant_tall": {
    "x": 0,
    "y": 85,
    "w": 28,
    "h": 50
  },
  "rack": {
    "x": 65,
    "y": 0,
    "w": 44,
    "h": 72
  },
  "reception": {
    "x": 89,
    "y": 136,
    "w": 80,
    "h": 40
  },
  "shaft": {
    "x": 75,
    "y": 85,
    "w": 32,
    "h": 48
  },
  "sidewalk": {
    "x": 115,
    "y": 204,
    "w": 64,
    "h": 14
  },
  "skyline": {
    "x": 133,
    "y": 85,
    "w": 256,
    "h": 46
  },
  "slab": {
    "x": 310,
    "y": 204,
    "w": 64,
    "h": 12
  },
  "sofa": {
    "x": 0,
    "y": 136,
    "w": 88,
    "h": 40
  },
  "soil": {
    "x": 275,
    "y": 136,
    "w": 32,
    "h": 32
  },
  "street_lamp": {
    "x": 29,
    "y": 85,
    "w": 12,
    "h": 50
  },
  "tree": {
    "x": 0,
    "y": 0,
    "w": 64,
    "h": 84
  },
  "vent": {
    "x": 435,
    "y": 177,
    "w": 28,
    "h": 20
  },
  "wall_ac": {
    "x": 291,
    "y": 177,
    "w": 48,
    "h": 24
  },
  "wallpaper": {
    "x": 308,
    "y": 136,
    "w": 32,
    "h": 32
  },
  "water_tank": {
    "x": 217,
    "y": 0,
    "w": 60,
    "h": 62
  },
  "whiteboard": {
    "x": 419,
    "y": 85,
    "w": 72,
    "h": 41
  },
  "window": {
    "x": 218,
    "y": 136,
    "w": 56,
    "h": 36
  },
  "window_arch": {
    "x": 455,
    "y": 0,
    "w": 48,
    "h": 52
  }
} as const;
export type TowerArtName = keyof typeof TOWER_ATLAS_FRAMES;
/** 아직 직접 그리지 않은 임시 부품(예전 아틀라스 2배). */
export const TOWER_ATLAS_TEMP: readonly TowerArtName[] = ["antenna","bush","condenser","grass","parapet","sidewalk","skyline","soil","street_lamp","tree","water_tank"];
export const TOWER_ATLAS_PNG = "data:image/png;base64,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";

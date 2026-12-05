// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/pixel/에서 만든다.
// 타워 그림 아틀라스(그림 px, 그림 1px = 월드 1/ART_DENSITY px). 직접 작화 부품 + 아직 안 그린 부품은 예전 아틀라스 2배(임시).
export const TOWER_ATLAS_SIZE = { w: 505, h: 216 } as const;
export const TOWER_ATLAS_FRAMES = {
  "antenna": {
    "x": 203,
    "y": 132,
    "w": 14,
    "h": 40
  },
  "baseboard": {
    "x": 375,
    "y": 200,
    "w": 64,
    "h": 8
  },
  "bookshelf": {
    "x": 220,
    "y": 0,
    "w": 36,
    "h": 60
  },
  "brick": {
    "x": 275,
    "y": 132,
    "w": 32,
    "h": 32
  },
  "bush": {
    "x": 380,
    "y": 173,
    "w": 36,
    "h": 20
  },
  "car_closed": {
    "x": 257,
    "y": 85,
    "w": 32,
    "h": 46
  },
  "car_open": {
    "x": 290,
    "y": 85,
    "w": 32,
    "h": 46
  },
  "chair": {
    "x": 332,
    "y": 0,
    "w": 48,
    "h": 52
  },
  "chair_meeting": {
    "x": 323,
    "y": 85,
    "w": 28,
    "h": 44
  },
  "clock": {
    "x": 355,
    "y": 173,
    "w": 24,
    "h": 24
  },
  "coat_rack": {
    "x": 311,
    "y": 0,
    "w": 20,
    "h": 54
  },
  "coffee_table": {
    "x": 417,
    "y": 173,
    "w": 40,
    "h": 18
  },
  "condenser": {
    "x": 254,
    "y": 173,
    "w": 36,
    "h": 26
  },
  "cooler": {
    "x": 472,
    "y": 0,
    "w": 24,
    "h": 48
  },
  "desk": {
    "x": 193,
    "y": 173,
    "w": 60,
    "h": 26
  },
  "door": {
    "x": 171,
    "y": 0,
    "w": 48,
    "h": 62
  },
  "doormat": {
    "x": 440,
    "y": 200,
    "w": 40,
    "h": 6
  },
  "fern": {
    "x": 170,
    "y": 132,
    "w": 32,
    "h": 40
  },
  "floor_lamp": {
    "x": 290,
    "y": 0,
    "w": 20,
    "h": 60
  },
  "floor_planks": {
    "x": 180,
    "y": 200,
    "w": 64,
    "h": 12
  },
  "grass": {
    "x": 245,
    "y": 200,
    "w": 64,
    "h": 12
  },
  "lamp_off": {
    "x": 448,
    "y": 132,
    "w": 28,
    "h": 28
  },
  "lamp_on": {
    "x": 477,
    "y": 132,
    "w": 28,
    "h": 28
  },
  "landing": {
    "x": 352,
    "y": 85,
    "w": 40,
    "h": 42
  },
  "laptop": {
    "x": 65,
    "y": 200,
    "w": 24,
    "h": 16
  },
  "laptop_closed": {
    "x": 481,
    "y": 200,
    "w": 24,
    "h": 4
  },
  "laptop_on": {
    "x": 90,
    "y": 200,
    "w": 24,
    "h": 16
  },
  "meeting_table": {
    "x": 0,
    "y": 173,
    "w": 192,
    "h": 26
  },
  "parapet": {
    "x": 0,
    "y": 200,
    "w": 64,
    "h": 16
  },
  "picture": {
    "x": 291,
    "y": 173,
    "w": 32,
    "h": 24
  },
  "pipe": {
    "x": 458,
    "y": 173,
    "w": 20,
    "h": 18
  },
  "plant_small": {
    "x": 423,
    "y": 132,
    "w": 24,
    "h": 30
  },
  "plant_tall": {
    "x": 430,
    "y": 0,
    "w": 28,
    "h": 50
  },
  "rack": {
    "x": 65,
    "y": 0,
    "w": 44,
    "h": 70
  },
  "reception": {
    "x": 89,
    "y": 132,
    "w": 80,
    "h": 40
  },
  "shaft": {
    "x": 257,
    "y": 0,
    "w": 32,
    "h": 60
  },
  "sidewalk": {
    "x": 115,
    "y": 200,
    "w": 64,
    "h": 14
  },
  "skyline": {
    "x": 0,
    "y": 85,
    "w": 256,
    "h": 46
  },
  "slab": {
    "x": 310,
    "y": 200,
    "w": 64,
    "h": 12
  },
  "sofa": {
    "x": 0,
    "y": 132,
    "w": 88,
    "h": 40
  },
  "soil": {
    "x": 308,
    "y": 132,
    "w": 32,
    "h": 32
  },
  "street_lamp": {
    "x": 459,
    "y": 0,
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
    "x": 324,
    "y": 173,
    "w": 30,
    "h": 24
  },
  "wall_ac": {
    "x": 374,
    "y": 132,
    "w": 48,
    "h": 30
  },
  "wallpaper": {
    "x": 341,
    "y": 132,
    "w": 32,
    "h": 32
  },
  "water_tank": {
    "x": 110,
    "y": 0,
    "w": 60,
    "h": 62
  },
  "whiteboard": {
    "x": 393,
    "y": 85,
    "w": 72,
    "h": 41
  },
  "window": {
    "x": 218,
    "y": 132,
    "w": 56,
    "h": 36
  },
  "window_arch": {
    "x": 381,
    "y": 0,
    "w": 48,
    "h": 52
  }
} as const;
export type TowerArtName = keyof typeof TOWER_ATLAS_FRAMES;
/** 아직 직접 그리지 않은 임시 부품(예전 아틀라스 2배). */
export const TOWER_ATLAS_TEMP: readonly TowerArtName[] = ["antenna","brick","bush","car_closed","car_open","condenser","grass","landing","parapet","pipe","rack","shaft","sidewalk","skyline","slab","soil","street_lamp","tree","vent","wall_ac","water_tank"];
export const TOWER_ATLAS_PNG = "data:image/png;base64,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";

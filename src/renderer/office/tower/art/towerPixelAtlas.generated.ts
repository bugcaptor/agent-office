// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/pixel/에서 만든다.
// 타워 그림 아틀라스(그림 px, 그림 1px = 월드 1/ART_DENSITY px). 직접 작화 부품 + 아직 안 그린 부품은 예전 아틀라스 2배(임시).
export const TOWER_ATLAS_SIZE = { w: 503, h: 227 } as const;
export const TOWER_ATLAS_FRAMES = {
  "antenna": {
    "x": 89,
    "y": 132,
    "w": 14,
    "h": 40
  },
  "armchair": {
    "x": 446,
    "y": 132,
    "w": 28,
    "h": 28
  },
  "baseboard": {
    "x": 0,
    "y": 219,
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
    "x": 273,
    "y": 132,
    "w": 32,
    "h": 32
  },
  "bush": {
    "x": 420,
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
    "x": 339,
    "y": 0,
    "w": 48,
    "h": 52
  },
  "chair_meeting": {
    "x": 411,
    "y": 85,
    "w": 28,
    "h": 44
  },
  "clock": {
    "x": 395,
    "y": 173,
    "w": 24,
    "h": 24
  },
  "coat_rack": {
    "x": 323,
    "y": 85,
    "w": 18,
    "h": 46
  },
  "coffee_table": {
    "x": 180,
    "y": 202,
    "w": 40,
    "h": 14
  },
  "condenser": {
    "x": 283,
    "y": 173,
    "w": 36,
    "h": 26
  },
  "cooler": {
    "x": 451,
    "y": 0,
    "w": 24,
    "h": 48
  },
  "desk": {
    "x": 222,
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
    "x": 65,
    "y": 219,
    "w": 40,
    "h": 6
  },
  "fern": {
    "x": 104,
    "y": 132,
    "w": 30,
    "h": 38
  },
  "floor_lamp": {
    "x": 417,
    "y": 0,
    "w": 20,
    "h": 50
  },
  "floor_planks": {
    "x": 221,
    "y": 202,
    "w": 64,
    "h": 12
  },
  "grass": {
    "x": 286,
    "y": 202,
    "w": 64,
    "h": 12
  },
  "lamp_off": {
    "x": 475,
    "y": 132,
    "w": 28,
    "h": 28
  },
  "lamp_on": {
    "x": 0,
    "y": 173,
    "w": 28,
    "h": 28
  },
  "landing": {
    "x": 440,
    "y": 85,
    "w": 40,
    "h": 42
  },
  "laptop": {
    "x": 65,
    "y": 202,
    "w": 24,
    "h": 16
  },
  "laptop_closed": {
    "x": 106,
    "y": 219,
    "w": 24,
    "h": 4
  },
  "laptop_on": {
    "x": 90,
    "y": 202,
    "w": 24,
    "h": 16
  },
  "meeting_table": {
    "x": 29,
    "y": 173,
    "w": 192,
    "h": 26
  },
  "parapet": {
    "x": 0,
    "y": 202,
    "w": 64,
    "h": 16
  },
  "picture": {
    "x": 331,
    "y": 173,
    "w": 32,
    "h": 24
  },
  "pipe": {
    "x": 457,
    "y": 173,
    "w": 20,
    "h": 18
  },
  "plant_small": {
    "x": 421,
    "y": 132,
    "w": 24,
    "h": 30
  },
  "plant_tall": {
    "x": 388,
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
    "x": 192,
    "y": 132,
    "w": 80,
    "h": 34
  },
  "rope": {
    "x": 416,
    "y": 202,
    "w": 36,
    "h": 12
  },
  "shaft": {
    "x": 257,
    "y": 0,
    "w": 32,
    "h": 60
  },
  "sidewalk": {
    "x": 115,
    "y": 202,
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
    "x": 351,
    "y": 202,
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
    "x": 306,
    "y": 132,
    "w": 32,
    "h": 32
  },
  "stanchion": {
    "x": 320,
    "y": 173,
    "w": 10,
    "h": 26
  },
  "street_lamp": {
    "x": 438,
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
    "x": 364,
    "y": 173,
    "w": 30,
    "h": 24
  },
  "wall_ac": {
    "x": 372,
    "y": 132,
    "w": 48,
    "h": 30
  },
  "wallpaper": {
    "x": 339,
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
    "x": 342,
    "y": 85,
    "w": 68,
    "h": 44
  },
  "window": {
    "x": 135,
    "y": 132,
    "w": 56,
    "h": 36
  },
  "window_arch": {
    "x": 290,
    "y": 0,
    "w": 48,
    "h": 54
  }
} as const;
export type TowerArtName = keyof typeof TOWER_ATLAS_FRAMES;
/** 아직 직접 그리지 않은 임시 부품(예전 아틀라스 2배). */
export const TOWER_ATLAS_TEMP: readonly TowerArtName[] = ["antenna","armchair","brick","bush","car_closed","car_open","coat_rack","coffee_table","condenser","door","doormat","fern","floor_lamp","grass","landing","meeting_table","parapet","pipe","rack","reception","rope","shaft","sidewalk","skyline","slab","sofa","soil","stanchion","street_lamp","tree","vent","wall_ac","water_tank","whiteboard","window_arch"];
export const TOWER_ATLAS_PNG = "data:image/png;base64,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";

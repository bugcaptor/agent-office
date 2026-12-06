// src/renderer/office/tower/art/towerScenes.ts
//
// 풍경 정의: 그림(부품)이 아닌 풍경별 값을 한 곳에 모은다 — 하늘 색 보정, 땅·외벽·옥상 부품, 멀리 보이는 띠, 바깥 물건 배치,
// 방마다 소품 배치·창·천장등 자리, 벽지 색 규칙, 멀리 보기 색. `towerPaint`·`TowerScene`은 이 정의만 읽어 그린다 — 사무실도
// 정의 하나(`OFFICE`)다. 부품 그림 자체는 풍경 세트(`assets-src/tower/scenes/<풍경>/`)가 같은 이름으로 덮어쓴다(`TowerArt.load`).
//
// 공유(풍경마다 바꾸지 않는 것): 책상·의자·노트북·카페 탁자(공용 좌석)·안내 데스크 자리·엘리베이터·층 배치(`towerLayout`)·간판·
// 상태 불빛. 소품은 층 배치를 바꾸지 않는 자리(벽 장식·바깥·옥상·로비 빈 곳·회의실 벽)에만 둔다.
//
// 좌표: 월드 px(타일 16). 바깥 물건은 건물 왼쪽 끝(0)에서 왼쪽으로, 오른쪽 끝(W)에서 오른쪽으로 잰 거리. 방 안 x는 건물 왼쪽 끝 기준.
// 아직 그리지 않은 풍경은 사무실 정의를 쓴다(그림이 같으므로 화면도 같다) — 풍경 단계마다 자기 항목을 더한다.
import type { SceneId } from "@shared/scenes";
import { sceneOrDefault } from "@shared/scenes";
import { TILE_SIZE } from "../../map/mapData";
import { LOUNGE, RECEPTION, type TowerFloor } from "../towerLayout";
import type { SkyColors, TimeOfDay, TowerArtName } from "./towerArt";
import { mixColor, repoWallTint, SKY, WALL_TINT } from "./towerArt";

const S = TILE_SIZE;

/** 방 안 물건 하나. `at`: floor = 바닥선에 세움, top = 층 위 끝에서 `y`만큼 아래가 그림 위 끝(벽 장식), counter = 안내 데스크 상판 위
 * (x는 데스크 왼쪽 끝에서 잰 가운데). */
export interface RoomProp {
  name: TowerArtName;
  x: number;
  at: "floor" | "top" | "counter";
  y?: number;
  /** 시간대 그늘에 곱하기 전 바탕 색조. */
  tint?: number;
  /** 해가 지면(노을·밤) 켜지는 불빛 — 초원 무쇠 화로의 불꽃처럼 방 불을 꺼도 밝은 것. 그림 px, 부품 왼쪽 위 기준. */
  glow?: PropGlow;
}

/** 창 하나(유리 자리는 엔진이 하늘색을 깐다). `top`은 층 위 끝에서. */
export interface RoomWindow {
  name: "window" | "window_arch";
  x: number;
  top: number;
}

export interface RoomDef {
  windows: readonly RoomWindow[];
  props: readonly RoomProp[];
  /** 천장등 x. */
  lamps: readonly number[];
}

/** 해가 지면 켜지는 불빛(가로등 유리·안테나 항공등). 그림 px, 부품 왼쪽 위 기준. */
export interface PropGlow {
  /** 빛 둘레 가운데·반지름(월드 px). 안쪽 둘레가 없으면 rIn 0. */
  cx: number;
  cy: number;
  r: number;
  rIn: number;
  /** 색조 없이 다시 칠할 유리(밝은 칸 0, 어두운 칸 1). */
  glass: readonly { x: number; y: number; w: number; h: number; tone: 0 | 1 }[];
  /** 불빛 색(밝음·어두움): lamp = 노란 등, beacon = 빨간 항공등, cyan = 시안 유도등, lava = 주황 용암·화덕 불. 단색 화면은 초록. */
  color: "lamp" | "beacon" | "cyan" | "lava";
  /** 빛 둘레 진하기(노을·밤). */
  alpha: { dusk: number; night: number; duskIn?: number; nightIn?: number };
}

/** 바깥 물건 하나: 건물 왼쪽(L) 또는 오른쪽(R) 끝에서 잰 가운데 거리. */
export interface OutsideProp {
  name: TowerArtName;
  side: "L" | "R";
  d: number;
  glow?: PropGlow;
}

/** 옥상 물건 하나(x는 건물 왼쪽 끝 기준 가운데). */
export interface RoofProp {
  name: TowerArtName;
  x: number;
  glow?: PropGlow;
}

/** 하늘에 거는 그림(행성·성운): 건물 왼쪽(L)·오른쪽(R) 끝에서 잰 가운데 거리 `d`, 옥상 위로 잰 가운데 높이 `y`(월드 px). */
export interface SkyArt {
  name: TowerArtName;
  side: "L" | "R";
  d: number;
  y: number;
}

/** 창 밖 풍경 띠: 유리 아래쪽에 하늘 대신 까는 가로 띠(바다·산 등). 색은 바깥 그늘(`SkyColors.shade`)을 곱해 시간대를 따른다. */
export interface WindowView {
  /** 띠가 시작하는 높이(창 그림 위 끝에서 그림 px) — 창 종류마다. */
  horizon: Record<RoomWindow["name"], number>;
  /** 위에서 아래로 띠(색·높이 그림 px). 마지막 띠는 유리 끝까지. */
  bands: readonly { color: number; h: number }[];
}

export interface TowerSceneDef {
  id: SceneId;
  /** 시간대별 하늘 보정(바꿀 값만). */
  sky?: Partial<Record<TimeOfDay, Partial<SkyColors>>>;
  /** 창 밖 풍경 띠(없으면 하늘만). */
  windowView?: WindowView;
  /** 작은 창(`window`) 유리를 둥글게 깐다(크루즈 현창): 그림 가운데 원, 반지름 = 짧은 변 / 2 - 2.5 그림 px. 틀이 가장자리를 덮는다. */
  roundWindow?: boolean;
  /** 하늘 그림(별 위에 덮인다). 주면 해·달 대신 이것을 그린다 — 우주처럼 시간대와 상관없는 하늘. */
  skyArt?: readonly SkyArt[];
  /** 별 개수(별이 뜨는 시간대, 없으면 260) — 우주처럼 별이 빽빽한 하늘. */
  starCount?: number;
  /** 땅: 길(땅 위 끝에 까는 띠)·흙(그 아래)·땅 위 풀숲 띠·맨 아래 바탕 색. */
  ground: {
    surface: TowerArtName;
    walk: TowerArtName;
    under: TowerArtName;
    /** 흙에 곱할 색조. */
    underTint: number;
    /** 땅속 맨 바탕 색. */
    deep: number;
  };
  /** 멀리 보이는 풍경 띠(땅 위 4px에 앉는다). `dayTint`·`tint`는 낮·그 밖 시간대에 곱할 색(먼 곳이 하늘에 묻히게). */
  far: { name: TowerArtName; dayTint: number; tint: number };
  outside: readonly OutsideProp[];
  /** 외벽: 벽 타일·승강로·층 바닥 단면(나무 층 아래 / 돌 층 아래)·옥상 난간·현관(문·차양·입간판). */
  exterior: {
    wall: TowerArtName;
    /** 땅속 외벽(서버실 층)·기초 벽 부품(없으면 `wall`) — 계곡의 막돌 기초처럼 땅 아래만 재질이 다를 때. */
    underWall?: TowerArtName;
    shaft: TowerArtName;
    planks: TowerArtName;
    slab: TowerArtName;
    parapet: TowerArtName;
    door: TowerArtName;
    awning?: TowerArtName;
    sign?: { name: TowerArtName; d: number };
    /** 땅속 외벽(서버실 층)에 곱할 색, 기초 슬래브·기초 벽 색. */
    underTint: number;
    baseSlabTint: number;
    baseWallTint: number;
  };
  roof: readonly RoofProp[];
  /** 방 안: 벽지·걸레받이 부품과 층마다 소품. 저장소 층은 책상이 넉넉하면(4개) `repoRoomy`를 더 놓고 천장등을 책상마다 단다. */
  rooms: {
    wallpaper: TowerArtName;
    baseboard: TowerArtName;
    /** 서버실 걸레받이 색조. */
    serverBaseboardTint: number;
    repo: RoomDef;
    repoRoomy: { props: readonly RoomProp[] };
    meeting: RoomDef;
    lobby: RoomDef;
    server: RoomDef;
  };
  /** 벽지 색(밝은 벽지에 곱한다): 저장소 층은 key 해시로 고른 색, 그 밖은 방 종류마다. */
  walls: { repo: (key: string) => number; lobby: number; meeting: number; server: number };
  /** 멀리 보기 띠 색(외벽·난간 윗줄·기초·나무 바닥·돌 바닥). */
  farColors: { wall: number; wallTop: number; base: number; wood: number; stone: number };
}

const LOUNGE_X = LOUNGE.x * S + 42;
const COUNTER_X = RECEPTION.x * S;

/** 가로등 유리(그림 x 4..11, y 7..15)와 둘레 빛. */
const STREET_LAMP_GLOW: PropGlow = {
  cx: 8,
  cy: 11,
  r: 10,
  rIn: 6,
  glass: [
    { x: 4, y: 7, w: 8, h: 6, tone: 0 },
    { x: 4, y: 13, w: 8, h: 3, tone: 1 },
  ],
  color: "lamp",
  alpha: { dusk: 0.06, night: 0.1, duskIn: 0.08, nightIn: 0.14 },
};

/** 안테나 항공등(그림 x 5..8, y 1..3). */
const BEACON_GLOW: PropGlow = {
  cx: 7,
  cy: 2.5,
  r: 4,
  rIn: 0,
  glass: [
    { x: 5, y: 1, w: 4, h: 1, tone: 0 },
    { x: 5, y: 2, w: 4, h: 2, tone: 1 },
  ],
  color: "beacon",
  alpha: { dusk: 0.12, night: 0.2 },
};

/** 사무실: 벽돌 타워, 카페 로비, 도시 스카이라인(기본 풍경). */
export const OFFICE: TowerSceneDef = {
  id: "office",
  ground: { surface: "grass", walk: "sidewalk", under: "soil", underTint: 0xd8d0c8, deep: 0x5a3a28 },
  far: { name: "skyline", dayTint: 0xe6eef8, tint: 0xc8d0e0 },
  outside: [
    { name: "street_lamp", side: "L", d: 18, glow: STREET_LAMP_GLOW },
    { name: "bush", side: "L", d: 44 },
    { name: "tree", side: "L", d: 84 },
    { name: "bush", side: "L", d: 128 },
    { name: "tree", side: "L", d: 170 },
    { name: "street_lamp", side: "L", d: 220, glow: STREET_LAMP_GLOW },
    { name: "bush", side: "L", d: 262 },
    { name: "street_lamp", side: "R", d: 18, glow: STREET_LAMP_GLOW },
    { name: "tree", side: "R", d: 62 },
    { name: "bush", side: "R", d: 104 },
    { name: "tree", side: "R", d: 148 },
    { name: "bush", side: "R", d: 190 },
    { name: "street_lamp", side: "R", d: 230, glow: STREET_LAMP_GLOW },
  ],
  exterior: {
    wall: "brick",
    shaft: "shaft",
    planks: "floor_planks",
    slab: "slab",
    parapet: "parapet",
    door: "door",
    awning: "awning",
    sign: { name: "aboard", d: 28 },
    underTint: 0x9a9aa6,
    baseSlabTint: 0xb0b0b8,
    baseWallTint: 0x6e6a74,
  },
  roof: [
    { name: "water_tank", x: 58 },
    { name: "vent", x: 150 },
    { name: "condenser", x: 200 },
    { name: "antenna", x: 270, glow: BEACON_GLOW },
  ],
  rooms: {
    wallpaper: "wallpaper",
    baseboard: "baseboard",
    serverBaseboardTint: 0x8a8f9c,
    repo: {
      windows: [{ name: "window", x: 112, top: 10 }, { name: "window", x: 208, top: 10 }],
      props: [{ name: "clock", x: 160, at: "top", y: 12 }],
      lamps: [72, 136, 200, 264],
    },
    repoRoomy: {
      props: [
        { name: "bookshelf", x: 40, at: "floor" },
        { name: "plant_small", x: 60, at: "floor" },
        { name: "plant_tall", x: 256, at: "floor" },
        { name: "cooler", x: 275, at: "floor" },
        { name: "picture", x: 256, at: "top", y: 11 },
      ],
    },
    meeting: {
      windows: [{ name: "window", x: 52, top: 10 }, { name: "window", x: 236, top: 10 }],
      props: [
        { name: "whiteboard", x: 136, at: "top", y: 9 },
        { name: "bookshelf", x: 272, at: "floor" },
        { name: "fern", x: 204, at: "floor" },
        { name: "plant_small", x: 28, at: "floor" },
      ],
      lamps: [104, 168],
    },
    // 카페 로비: 창가 탁자(공용 좌석), 카운터(보스 자리) 위 에스프레소 머신·벽 칠판 메뉴판, 라운지 소파 위 컵 선반.
    lobby: {
      windows: [{ name: "window_arch", x: 120, top: 12 }, { name: "window_arch", x: 200, top: 12 }],
      props: [
        { name: "menu_board", x: COUNTER_X + (RECEPTION.w * S) / 2, at: "top", y: 11 },
        { name: "cup_shelf", x: LOUNGE_X, at: "top", y: 21 },
        { name: "doormat", x: 26, at: "floor" },
        { name: "sofa", x: LOUNGE_X, at: "floor" },
        { name: "coffee_table", x: LOUNGE_X, at: "floor" },
        { name: "floor_lamp", x: LOUNGE.x * S + 74, at: "floor" },
        { name: "coat_rack", x: LOUNGE.x * S + 88, at: "floor" },
        { name: "fern", x: 226, at: "floor" },
        // 머신은 카운터 상판 위 왼쪽(아랫단은 카운터 앞판이 가린다). 휴가 팻말은 가운데에 선다.
        { name: "espresso", x: 10, at: "counter" },
      ],
      lamps: [96, 160],
    },
    // 냉매 관(폭 10)은 천장에서 내려와 에어컨(폭 24, 가운데 266) 왼쪽 옆구리로 들어간다 — 관 오른쪽 끝 = 에어컨 왼쪽 끝 254 + 0.5
    // (1px이 에어컨 밑에). 통풍구는 간판 아래 벽.
    server: {
      windows: [],
      props: [
        { name: "pipe", x: 249.5, at: "top", y: 6 },
        { name: "wall_ac", x: 266, at: "top", y: 12 },
        { name: "vent", x: 38, at: "top", y: 22 },
      ],
      lamps: [96, 192],
    },
  },
  walls: { repo: repoWallTint, lobby: WALL_TINT.lobby, meeting: WALL_TINT.meeting, server: WALL_TINT.server },
  farColors: { wall: 0xa4503a, wallTop: 0xd88a64, base: 0x4a4c56, wood: 0xb4783e, stone: 0x9aa0aa },
};

/** 티키 횃불 불꽃(그림 x 2..9, y 1..11): 불꽃 줄마다 바깥(어두운 칸) 위에 속(밝은 칸). */
const TIKI_GLOW: PropGlow = {
  cx: 6,
  cy: 7,
  r: 9,
  rIn: 5,
  glass: [
    { x: 5, y: 1, w: 1, h: 1, tone: 1 },
    { x: 5, y: 2, w: 2, h: 1, tone: 1 },
    { x: 4, y: 3, w: 3, h: 1, tone: 1 },
    { x: 4, y: 4, w: 4, h: 1, tone: 1 },
    { x: 3, y: 5, w: 5, h: 1, tone: 1 },
    { x: 3, y: 6, w: 6, h: 1, tone: 1 },
    { x: 2, y: 7, w: 7, h: 1, tone: 1 },
    { x: 2, y: 8, w: 8, h: 3, tone: 1 },
    { x: 3, y: 11, w: 6, h: 1, tone: 1 },
    { x: 5, y: 5, w: 1, h: 1, tone: 0 },
    { x: 5, y: 6, w: 2, h: 2, tone: 0 },
    { x: 4, y: 8, w: 3, h: 1, tone: 0 },
    { x: 4, y: 9, w: 4, h: 1, tone: 0 },
    { x: 5, y: 10, w: 2, h: 1, tone: 0 },
  ],
  color: "lamp",
  alpha: { dusk: 0.07, night: 0.12, duskIn: 0.09, nightIn: 0.16 },
};

/**
 * 해변: 민트 판자벽·흰 나무 난간의 바닷가 집, 모래사장과 부서지는 파도 뒤로 수평선·섬·요트. 바깥은 야자수·파라솔·선베드·
 * 라이프가드 타워·티키 횃불(해 지면 불), 옥상은 파라솔·선베드·화분 야자. 실내는 흰 판자 벽지·볕에 바랜 데크·민트 창틀(창밖에
 * 바다 띠)·라탄 갓 등, 소품은 구명튜브·서핑보드·수건·조개 선반·비치볼·티키 바 짚 차양.
 */
export const BEACH: TowerSceneDef = {
  id: "beach",
  sky: { day: { top: 0x48b4f0, bottom: 0xd4f4fc } },
  windowView: {
    horizon: { window: 19, window_arch: 31 },
    bands: [
      { color: 0xc0e8dc, h: 1 },
      { color: 0x78cac6, h: 2 },
      { color: 0x3fa2b8, h: 3 },
      { color: 0x26759a, h: 40 },
    ],
  },
  ground: { surface: "grass", walk: "sidewalk", under: "soil", underTint: 0xd0c0b0, deep: 0x5a3e28 },
  far: { name: "skyline", dayTint: 0xf4f8fc, tint: 0xd8e0ea },
  outside: [
    { name: "tiki_torch", side: "L", d: 18, glow: TIKI_GLOW },
    { name: "dune_grass", side: "L", d: 42 },
    { name: "palm", side: "L", d: 72 },
    { name: "lifeguard", side: "L", d: 124 },
    { name: "parasol", side: "L", d: 178 },
    { name: "sunbed", side: "L", d: 170 },
    { name: "palm", side: "L", d: 232 },
    { name: "dune_grass", side: "L", d: 272 },
    { name: "tiki_torch", side: "L", d: 300, glow: TIKI_GLOW },
    { name: "tiki_torch", side: "R", d: 18, glow: TIKI_GLOW },
    { name: "palm", side: "R", d: 62 },
    { name: "dune_grass", side: "R", d: 104 },
    { name: "beach_ball", side: "R", d: 128 },
    { name: "parasol", side: "R", d: 164 },
    { name: "sunbed", side: "R", d: 172 },
    { name: "palm", side: "R", d: 218 },
    { name: "tiki_torch", side: "R", d: 256, glow: TIKI_GLOW },
  ],
  exterior: {
    wall: "brick",
    shaft: "shaft",
    planks: "floor_planks",
    slab: "slab",
    parapet: "parapet",
    door: "door",
    awning: "awning",
    sign: { name: "surfboard", d: 28 },
    underTint: 0xa8a4a0,
    baseSlabTint: 0xb0b0b8,
    baseWallTint: 0x6e6a74,
  },
  roof: [
    { name: "parasol", x: 58 },
    { name: "sunbed", x: 76 },
    { name: "palm_pot", x: 140 },
    { name: "condenser", x: 200 },
    { name: "antenna", x: 270, glow: BEACON_GLOW },
  ],
  rooms: {
    wallpaper: "wallpaper",
    baseboard: "baseboard",
    serverBaseboardTint: 0x8a8f9c,
    repo: {
      windows: [{ name: "window", x: 112, top: 10 }, { name: "window", x: 208, top: 10 }],
      props: [{ name: "lifebuoy", x: 160, at: "top", y: 11 }],
      lamps: [72, 136, 200, 264],
    },
    repoRoomy: {
      props: [
        { name: "surfboard", x: 38, at: "floor" },
        { name: "towel", x: 60, at: "top", y: 16 },
        { name: "beach_ball", x: 60, at: "floor" },
        { name: "palm_pot", x: 256, at: "floor" },
        { name: "cooler", x: 275, at: "floor" },
        { name: "shell_shelf", x: 256, at: "top", y: 11 },
      ],
    },
    meeting: {
      windows: [{ name: "window", x: 52, top: 10 }, { name: "window", x: 236, top: 10 }],
      props: [
        { name: "whiteboard", x: 136, at: "top", y: 9 },
        { name: "lifebuoy", x: 188, at: "top", y: 10 },
        { name: "surfboard", x: 274, at: "floor" },
        { name: "palm_pot", x: 204, at: "floor" },
        { name: "beach_ball", x: 28, at: "floor" },
      ],
      lamps: [104, 168],
    },
    // 티키 바 로비: 카운터(보스 자리) 위 천장에 짚 차양, 라운지 소파 위 조개 선반, 옷걸이 자리에 서핑보드.
    lobby: {
      windows: [{ name: "window_arch", x: 120, top: 12 }, { name: "window_arch", x: 200, top: 12 }],
      props: [
        { name: "tiki_roof", x: COUNTER_X + (RECEPTION.w * S) / 2, at: "top", y: 6 },
        { name: "shell_shelf", x: LOUNGE_X, at: "top", y: 20 },
        { name: "doormat", x: 26, at: "floor" },
        { name: "sofa", x: LOUNGE_X, at: "floor" },
        { name: "coffee_table", x: LOUNGE_X, at: "floor" },
        { name: "floor_lamp", x: LOUNGE.x * S + 74, at: "floor" },
        { name: "surfboard", x: LOUNGE.x * S + 90, at: "floor" },
        { name: "palm_pot", x: 226, at: "floor" },
        { name: "espresso", x: 10, at: "counter" },
      ],
      lamps: [96, 160],
    },
    server: OFFICE.rooms.server,
  },
  walls: { repo: repoWallTint, lobby: 0xf8ead0, meeting: 0xd8eeea, server: WALL_TINT.server },
  farColors: { wall: 0x78cac6, wallTop: 0xe4d9c2, base: 0x4a4c56, wood: 0xddb97e, stone: 0x9aa0aa },
};

/** 모닥불 불꽃(그림 x 4..23, y 1..14): 줄마다 바깥 불꽃(어두운 칸) 사이 속불(밝은 칸). */
const CAMPFIRE_GLOW: PropGlow = {
  cx: 14,
  cy: 9,
  r: 16,
  rIn: 9,
  glass: [
    { x: 13, y: 1, w: 2, h: 1, tone: 1 },
    { x: 13, y: 2, w: 2, h: 1, tone: 1 },
    { x: 12, y: 3, w: 4, h: 1, tone: 1 },
    { x: 12, y: 4, w: 1, h: 1, tone: 1 },
    { x: 13, y: 4, w: 2, h: 1, tone: 0 },
    { x: 15, y: 4, w: 1, h: 1, tone: 1 },
    { x: 11, y: 5, w: 2, h: 1, tone: 1 },
    { x: 13, y: 5, w: 2, h: 1, tone: 0 },
    { x: 15, y: 5, w: 2, h: 1, tone: 1 },
    { x: 6, y: 6, w: 1, h: 1, tone: 1 },
    { x: 11, y: 6, w: 1, h: 1, tone: 1 },
    { x: 12, y: 6, w: 4, h: 1, tone: 0 },
    { x: 16, y: 6, w: 1, h: 1, tone: 1 },
    { x: 21, y: 6, w: 1, h: 1, tone: 1 },
    { x: 6, y: 7, w: 1, h: 1, tone: 1 },
    { x: 10, y: 7, w: 1, h: 1, tone: 1 },
    { x: 11, y: 7, w: 6, h: 1, tone: 0 },
    { x: 17, y: 7, w: 1, h: 1, tone: 1 },
    { x: 21, y: 7, w: 1, h: 1, tone: 1 },
    { x: 5, y: 8, w: 3, h: 1, tone: 1 },
    { x: 10, y: 8, w: 1, h: 1, tone: 1 },
    { x: 11, y: 8, w: 6, h: 1, tone: 0 },
    { x: 17, y: 8, w: 1, h: 1, tone: 1 },
    { x: 20, y: 8, w: 3, h: 1, tone: 1 },
    { x: 5, y: 9, w: 1, h: 1, tone: 1 },
    { x: 6, y: 9, w: 1, h: 1, tone: 0 },
    { x: 7, y: 9, w: 3, h: 1, tone: 1 },
    { x: 10, y: 9, w: 8, h: 1, tone: 0 },
    { x: 18, y: 9, w: 3, h: 1, tone: 1 },
    { x: 21, y: 9, w: 1, h: 1, tone: 0 },
    { x: 22, y: 9, w: 1, h: 1, tone: 1 },
    { x: 4, y: 10, w: 2, h: 1, tone: 1 },
    { x: 6, y: 10, w: 16, h: 1, tone: 0 },
    { x: 22, y: 10, w: 2, h: 1, tone: 1 },
    { x: 4, y: 11, w: 1, h: 1, tone: 1 },
    { x: 5, y: 11, w: 18, h: 1, tone: 0 },
    { x: 23, y: 11, w: 1, h: 1, tone: 1 },
    { x: 4, y: 12, w: 1, h: 1, tone: 1 },
    { x: 5, y: 12, w: 18, h: 1, tone: 0 },
    { x: 23, y: 12, w: 1, h: 1, tone: 1 },
    { x: 5, y: 13, w: 1, h: 1, tone: 1 },
    { x: 6, y: 13, w: 16, h: 1, tone: 0 },
    { x: 22, y: 13, w: 1, h: 1, tone: 1 },
    { x: 6, y: 14, w: 2, h: 1, tone: 1 },
    { x: 8, y: 14, w: 12, h: 1, tone: 0 },
    { x: 20, y: 14, w: 2, h: 1, tone: 1 },
  ],
  color: "lamp",
  alpha: { dusk: 0.08, night: 0.14, duskIn: 0.1, nightIn: 0.18 },
};

/**
 * 계곡: 통나무 오두막(땅속·기초는 막돌), 너와 차양·통나무 난간. 바깥은 풀밭·자갈길과 계곡 물줄기 뒤로 침엽수림·눈 덮인 산능선,
 * 양옆에 전나무·텐트·바위·그루터기·모닥불(해 지면 불), 옥상은 막돌 굴뚝·장작더미·화분 전나무. 실내는 통나무 벽·널마루·나무 창틀
 * (창밖에 산·숲 띠)·랜턴 조명, 소품은 장작더미·카누 노·산 그림 액자·주전자 선반·캠핑 돗자리·화분 전나무, 로비 카운터 위 오두막 처마(깃발 줄).
 */
export const VALLEY: TowerSceneDef = {
  id: "valley",
  sky: { day: { top: 0x58aee6, bottom: 0xdaf0f2 } },
  windowView: {
    horizon: { window: 18, window_arch: 30 },
    bands: [
      { color: 0xa6c4d2, h: 2 },
      { color: 0x7c9cb0, h: 2 },
      { color: 0x50786e, h: 3 },
      { color: 0x2a5644, h: 40 },
    ],
  },
  ground: { surface: "grass", walk: "sidewalk", under: "soil", underTint: 0xd8ccc0, deep: 0x4a3020 },
  far: { name: "skyline", dayTint: 0xf0f6f8, tint: 0xd0dae6 },
  outside: [
    { name: "pine", side: "L", d: 62 },
    { name: "campfire", side: "L", d: 100, glow: CAMPFIRE_GLOW },
    { name: "tent", side: "L", d: 136 },
    { name: "rock", side: "L", d: 178 },
    { name: "pine", side: "L", d: 214 },
    { name: "stump", side: "L", d: 246 },
    { name: "pine", side: "L", d: 278 },
    { name: "campfire", side: "L", d: 312, glow: CAMPFIRE_GLOW },
    { name: "campfire", side: "R", d: 22, glow: CAMPFIRE_GLOW },
    { name: "rock", side: "R", d: 48 },
    { name: "pine", side: "R", d: 82 },
    { name: "stump", side: "R", d: 112 },
    { name: "tent", side: "R", d: 148 },
    { name: "pine", side: "R", d: 194 },
    { name: "rock", side: "R", d: 228 },
    { name: "campfire", side: "R", d: 258, glow: CAMPFIRE_GLOW },
    { name: "pine", side: "R", d: 290 },
  ],
  exterior: {
    wall: "brick",
    underWall: "stone_wall",
    shaft: "shaft",
    planks: "floor_planks",
    slab: "slab",
    parapet: "parapet",
    door: "door",
    awning: "awning",
    sign: { name: "woodpile", d: 30 },
    underTint: 0xb8b4ae,
    baseSlabTint: 0xb0b0b8,
    baseWallTint: 0x8a8680,
  },
  roof: [
    { name: "chimney", x: 58 },
    { name: "woodpile", x: 110 },
    { name: "pine_pot", x: 150 },
    { name: "antenna", x: 270, glow: BEACON_GLOW },
  ],
  rooms: {
    wallpaper: "wallpaper",
    baseboard: "baseboard",
    serverBaseboardTint: 0x8a8f9c,
    repo: {
      windows: [{ name: "window", x: 112, top: 10 }, { name: "window", x: 208, top: 10 }],
      props: [{ name: "mountain_pic", x: 160, at: "top", y: 12 }],
      lamps: [72, 136, 200, 264],
    },
    repoRoomy: {
      props: [
        { name: "woodpile", x: 38, at: "floor" },
        { name: "paddles", x: 62, at: "top", y: 10 },
        { name: "pine_pot", x: 256, at: "floor" },
        { name: "cooler", x: 275, at: "floor" },
        { name: "kettle_shelf", x: 256, at: "top", y: 10 },
      ],
    },
    meeting: {
      windows: [{ name: "window", x: 52, top: 10 }, { name: "window", x: 236, top: 10 }],
      props: [
        { name: "whiteboard", x: 136, at: "top", y: 9 },
        { name: "mountain_pic", x: 190, at: "top", y: 11 },
        { name: "woodpile", x: 272, at: "floor" },
        { name: "pine_pot", x: 204, at: "floor" },
        { name: "camp_mat", x: 28, at: "floor" },
      ],
      lamps: [104, 168],
    },
    // 오두막 로비: 카운터(보스 자리) 위 천장에 너와 처마와 깃발 줄, 라운지 소파 위 주전자 선반, 아치 창 사이 산 그림.
    lobby: {
      windows: [{ name: "window_arch", x: 120, top: 12 }, { name: "window_arch", x: 200, top: 12 }],
      props: [
        { name: "cabin_eave", x: COUNTER_X + (RECEPTION.w * S) / 2, at: "top", y: 6 },
        { name: "kettle_shelf", x: LOUNGE_X, at: "top", y: 19 },
        { name: "camp_mat", x: 26, at: "floor" },
        { name: "sofa", x: LOUNGE_X, at: "floor" },
        { name: "coffee_table", x: LOUNGE_X, at: "floor" },
        { name: "floor_lamp", x: LOUNGE.x * S + 74, at: "floor" },
        { name: "mountain_pic", x: 160, at: "top", y: 22 },
        { name: "pine_pot", x: 226, at: "floor" },
        { name: "espresso", x: 10, at: "counter" },
      ],
      lamps: [96, 160],
    },
    server: OFFICE.rooms.server,
  },
  // 통나무 벽은 나무 색을 살려 저장소 색을 옅게만(흰색과 섞음) 곱한다.
  walls: { repo: (key) => mixColor(repoWallTint(key), 0xffffff, 0.6), lobby: 0xfff2e0, meeting: 0xf2f2ee, server: WALL_TINT.server },
  farColors: { wall: 0xb06c3a, wallTop: 0xd18e4e, base: 0x57524b, wood: 0xd18e4e, stone: 0xa1998b },
};

/** 착륙장 유도등 머리(그림 x 2..9, y 3..6): 위 두 줄 밝은 칸, 아래 두 줄 어두운 칸. */
const GUIDE_GLOW: PropGlow = {
  cx: 6,
  cy: 5,
  r: 9,
  rIn: 5,
  glass: [
    { x: 2, y: 3, w: 8, h: 2, tone: 0 },
    { x: 2, y: 5, w: 8, h: 2, tone: 1 },
  ],
  color: "cyan",
  alpha: { dusk: 0.06, night: 0.11, duskIn: 0.08, nightIn: 0.15 },
};

/** 옥상 추진기 노즐 입(그림 x 6..25, y 5). */
const THRUSTER_GLOW: PropGlow = {
  cx: 16,
  cy: 5,
  r: 10,
  rIn: 0,
  glass: [{ x: 6, y: 5, w: 20, h: 1, tone: 1 }],
  color: "cyan",
  alpha: { dusk: 0.06, night: 0.1 },
};

/** 우주의 하늘(시간대와 상관없이 같은 어둠 — 시간대는 조명 색 `shade`·방 어둠으로만 드러난다). 단색 화면은 공용 초록 하늘. */
const SPACE_SKY: Partial<SkyColors> = { top: 0x070a1c, bottom: 0x2a2250, stars: true };

/**
 * 우주선: 행성에 내려앉은 우주선 — 금속 선체 외판(현창·리벳·환기 슬릿, 땅속은 현창 없는 외판), 경고 빗금·유도등이 든 선체 윗테.
 * 하늘은 우주(별·고리 행성·성운, 해·달 없음), 땅 대신 착륙장 데크(경고 빗금·시안 유도등)와 그 아래 붉은 행성 지표·먼 능선과 돔 기지.
 * 바깥은 유도등 기둥(해 지면 시안 불빛)·셔틀·외계 수정·바위·화물 컨테이너, 옥상은 안테나 접시·추진기 둘(노즐 불빛)·화물·항공등.
 * 실내는 금속 격벽 판·금속 데크(아래 천장 조명 띠)·바닥 조명 띠·금속 틀 관측창(창밖 행성 지평선 띠)·조명 막대, 소품은 수경재배 포드·
 * 홀로그램 패드·조종 콘솔·상태 화면(시계 자리)·성도(액자 자리)·에어록 경고 매트, 로비 카운터(보스 자리 = 함장석) 위 함교 휘장.
 */
export const SPACESHIP: TowerSceneDef = {
  id: "spaceship",
  sky: { day: SPACE_SKY, dusk: SPACE_SKY, night: SPACE_SKY },
  starCount: 900,
  skyArt: [
    { name: "nebula", side: "L", d: 100, y: 80 },
    { name: "planet", side: "R", d: 112, y: 96 },
  ],
  windowView: {
    horizon: { window: 20, window_arch: 32 },
    bands: [
      { color: 0x342c5a, h: 2 },
      { color: 0x4e3c5c, h: 2 },
      { color: 0x7a5866, h: 1 },
      { color: 0x643e46, h: 40 },
    ],
  },
  ground: { surface: "grass", walk: "sidewalk", under: "soil", underTint: 0xe0d8d8, deep: 0x2c1c24 },
  far: { name: "skyline", dayTint: 0xffffff, tint: 0xe4e4f0 },
  outside: [
    { name: "guide_light", side: "L", d: 18, glow: GUIDE_GLOW },
    { name: "crystal", side: "L", d: 42 },
    { name: "boulder", side: "L", d: 68 },
    { name: "shuttle", side: "L", d: 126 },
    { name: "guide_light", side: "L", d: 184, glow: GUIDE_GLOW },
    { name: "cargo", side: "L", d: 208 },
    { name: "crystal", side: "L", d: 234 },
    { name: "boulder", side: "L", d: 264 },
    { name: "guide_light", side: "L", d: 298, glow: GUIDE_GLOW },
    { name: "guide_light", side: "R", d: 18, glow: GUIDE_GLOW },
    { name: "cargo", side: "R", d: 42 },
    { name: "cargo", side: "R", d: 57 },
    { name: "crystal", side: "R", d: 84 },
    { name: "boulder", side: "R", d: 116 },
    { name: "guide_light", side: "R", d: 150, glow: GUIDE_GLOW },
    { name: "crystal", side: "R", d: 178 },
    { name: "boulder", side: "R", d: 210 },
    { name: "guide_light", side: "R", d: 246, glow: GUIDE_GLOW },
  ],
  exterior: {
    wall: "brick",
    underWall: "hull_plate",
    shaft: "shaft",
    planks: "floor_planks",
    slab: "slab",
    parapet: "parapet",
    door: "door",
    awning: "awning",
    sign: { name: "cargo", d: 28 },
    underTint: 0xb0b0bc,
    baseSlabTint: 0xb0b0b8,
    baseWallTint: 0x7a7c8c,
  },
  roof: [
    { name: "dish", x: 60 },
    { name: "thruster", x: 122, glow: THRUSTER_GLOW },
    { name: "thruster", x: 142, glow: THRUSTER_GLOW },
    { name: "cargo", x: 200 },
    { name: "antenna", x: 270, glow: BEACON_GLOW },
  ],
  rooms: {
    wallpaper: "wallpaper",
    baseboard: "baseboard",
    serverBaseboardTint: 0x8a8f9c,
    repo: {
      windows: [{ name: "window", x: 112, top: 10 }, { name: "window", x: 208, top: 10 }],
      props: [{ name: "status_screen", x: 160, at: "top", y: 12 }],
      lamps: [72, 136, 200, 264],
    },
    repoRoomy: {
      props: [
        { name: "hydro_pod", x: 38, at: "floor" },
        { name: "holo_pad", x: 62, at: "floor" },
        { name: "hydro_pod", x: 256, at: "floor" },
        { name: "cooler", x: 275, at: "floor" },
        { name: "star_chart", x: 256, at: "top", y: 11 },
      ],
    },
    meeting: {
      windows: [{ name: "window", x: 52, top: 10 }, { name: "window", x: 236, top: 10 }],
      props: [
        { name: "whiteboard", x: 136, at: "top", y: 9 },
        { name: "star_chart", x: 190, at: "top", y: 11 },
        { name: "nav_console", x: 270, at: "floor" },
        { name: "hydro_pod", x: 206, at: "floor" },
        { name: "holo_pad", x: 28, at: "floor" },
      ],
      lamps: [104, 168],
    },
    // 함교 로비: 카운터(보스 자리 = 함장석) 위 천장에 함교 휘장, 라운지 소파 위 성도, 아치 창 사이 상태 화면, 옷걸이 자리에 조종 콘솔.
    lobby: {
      windows: [{ name: "window_arch", x: 120, top: 12 }, { name: "window_arch", x: 200, top: 12 }],
      props: [
        { name: "bridge_header", x: COUNTER_X + (RECEPTION.w * S) / 2, at: "top", y: 6 },
        { name: "star_chart", x: LOUNGE_X, at: "top", y: 21 },
        { name: "hazard_mat", x: 26, at: "floor" },
        { name: "sofa", x: LOUNGE_X, at: "floor" },
        { name: "coffee_table", x: LOUNGE_X, at: "floor" },
        { name: "floor_lamp", x: LOUNGE.x * S + 74, at: "floor" },
        { name: "nav_console", x: LOUNGE.x * S + 92, at: "floor" },
        { name: "status_screen", x: 160, at: "top", y: 22 },
        { name: "hydro_pod", x: 226, at: "floor" },
        { name: "espresso", x: 10, at: "counter" },
      ],
      lamps: [96, 160],
    },
    server: OFFICE.rooms.server,
  },
  // 격벽은 밝은 금속이라 저장소 색을 조금 옅게(흰색과 섞어) 곱한다.
  walls: { repo: (key) => mixColor(repoWallTint(key), 0xffffff, 0.35), lobby: 0xe6ecf6, meeting: 0xdee6f0, server: WALL_TINT.server },
  farColors: { wall: 0x6e7286, wallTop: 0xc8ccd8, base: 0x3c2a36, wood: 0x9a9eb0, stone: 0x6e7286 },
};

/** 성 횃불 기둥·화로 불꽃: 티키 횃불과 같은 불꽃 그림(그림 x 2..9, y 1..11)을 `dx`만큼 옮긴 자리. */
function flameGlow(dx: number): PropGlow {
  return { ...TIKI_GLOW, cx: TIKI_GLOW.cx + dx, glass: TIKI_GLOW.glass.map((r) => ({ ...r, x: r.x + dx })) };
}
const TORCH_GLOW = flameGlow(0);
const BRAZIER_GLOW = flameGlow(6);

/**
 * 성: 마름돌 석축 외벽(총안 흉벽·성가퀴마다 화살 구멍), 홍예석 둘레 나무 양문 위 빨강·금 문장 천 차양. 땅은 잔디·들꽃과 자갈 돌길,
 * 멀리 언덕 위 마을(종탑). 바깥은 횃불 기둥(해 지면 불)·원뿔 관목·나무·우물·술통, 옥상은 망루 둘·깃발 둘·쇠 화로(불). 실내는 크림
 * 석벽·플래그스톤 바닥(아래 돌 코벨)·돌 걸레받이·뾰족 아치 돌 창(아치 머리 스테인드글라스, 창밖 언덕 띠)·로비는 스테인드글라스 아치 창·
 * 쇠 촛대 샹들리에, 소품은 방패 문장(시계 자리)·휘장·갑옷·연회 술통·금 잔 선반·돌 화분 관목·벽 횃불·붉은 카펫, 로비 카운터
 * (보스 자리 = 왕좌) 위 왕좌 닫집(금 왕관).
 */
export const CASTLE: TowerSceneDef = {
  id: "castle",
  windowView: {
    horizon: { window: 17, window_arch: 30 },
    bands: [
      { color: 0xb6d0c2, h: 2 },
      { color: 0x8cb092, h: 2 },
      { color: 0x6c9478, h: 2 },
      { color: 0x6e9a52, h: 40 },
    ],
  },
  ground: { surface: "grass", walk: "sidewalk", under: "soil", underTint: 0xd8ccc0, deep: 0x4a3020 },
  far: { name: "skyline", dayTint: 0xf0f6f4, tint: 0xd0dae6 },
  outside: [
    { name: "torch_post", side: "L", d: 18, glow: TORCH_GLOW },
    { name: "hedge_cone", side: "L", d: 40 },
    { name: "tree", side: "L", d: 80 },
    { name: "well", side: "L", d: 132 },
    { name: "barrel", side: "L", d: 166 },
    { name: "torch_post", side: "L", d: 194, glow: TORCH_GLOW },
    { name: "hedge_cone", side: "L", d: 220 },
    { name: "tree", side: "L", d: 260 },
    { name: "torch_post", side: "L", d: 300, glow: TORCH_GLOW },
    { name: "torch_post", side: "R", d: 18, glow: TORCH_GLOW },
    { name: "hedge_cone", side: "R", d: 40 },
    { name: "barrel", side: "R", d: 66 },
    { name: "barrel", side: "R", d: 83 },
    { name: "tree", side: "R", d: 124 },
    { name: "hedge_cone", side: "R", d: 164 },
    { name: "well", side: "R", d: 202 },
    { name: "torch_post", side: "R", d: 238, glow: TORCH_GLOW },
    { name: "hedge_cone", side: "R", d: 264 },
  ],
  exterior: {
    wall: "brick",
    shaft: "shaft",
    planks: "floor_planks",
    slab: "slab",
    parapet: "parapet",
    door: "door",
    awning: "awning",
    sign: { name: "barrel", d: 30 },
    underTint: 0xb0aca8,
    baseSlabTint: 0xb0b0b8,
    baseWallTint: 0x7a7678,
  },
  roof: [
    { name: "turret", x: 36 },
    { name: "flag", x: 104 },
    { name: "brazier", x: 160, glow: BRAZIER_GLOW },
    { name: "flag", x: 216 },
    { name: "turret", x: 284 },
  ],
  rooms: {
    wallpaper: "wallpaper",
    baseboard: "baseboard",
    serverBaseboardTint: 0x8a8f9c,
    repo: {
      windows: [{ name: "window", x: 112, top: 10 }, { name: "window", x: 208, top: 10 }],
      props: [{ name: "crest", x: 160, at: "top", y: 10 }],
      lamps: [72, 136, 200, 264],
    },
    repoRoomy: {
      props: [
        { name: "armor", x: 38, at: "floor" },
        { name: "topiary_pot", x: 60, at: "floor" },
        { name: "topiary_pot", x: 254, at: "floor" },
        { name: "barrel", x: 274, at: "floor" },
        { name: "goblet_shelf", x: 256, at: "top", y: 10 },
      ],
    },
    meeting: {
      windows: [{ name: "window", x: 52, top: 10 }, { name: "window", x: 236, top: 10 }],
      props: [
        { name: "whiteboard", x: 136, at: "top", y: 9 },
        { name: "tapestry", x: 188, at: "top", y: 6 },
        { name: "armor", x: 272, at: "floor" },
        { name: "topiary_pot", x: 206, at: "floor" },
        { name: "barrel", x: 30, at: "floor" },
      ],
      lamps: [104, 168],
    },
    // 대전당 로비: 카운터(보스 자리 = 왕좌) 위 천장에 왕좌 닫집, 라운지 소파 위 금 잔 선반, 아치 창 사이 벽 횃불 둘과 방패 문장,
    // 문 안쪽·가운데 붉은 카펫, 옷걸이 자리에 갑옷.
    lobby: {
      windows: [{ name: "window_arch", x: 120, top: 12 }, { name: "window_arch", x: 200, top: 12 }],
      props: [
        { name: "royal_canopy", x: COUNTER_X + (RECEPTION.w * S) / 2, at: "top", y: 5 },
        { name: "goblet_shelf", x: LOUNGE_X, at: "top", y: 19 },
        { name: "red_carpet", x: 40, at: "floor" },
        { name: "red_carpet", x: 160, at: "floor" },
        { name: "sofa", x: LOUNGE_X, at: "floor" },
        { name: "coffee_table", x: LOUNGE_X, at: "floor" },
        { name: "floor_lamp", x: LOUNGE.x * S + 74, at: "floor" },
        { name: "armor", x: LOUNGE.x * S + 92, at: "floor" },
        { name: "sconce", x: 146, at: "top", y: 16 },
        { name: "crest", x: 160, at: "top", y: 17 },
        { name: "sconce", x: 174, at: "top", y: 16 },
        { name: "topiary_pot", x: 226, at: "floor" },
        { name: "espresso", x: 10, at: "counter" },
      ],
      lamps: [96, 160],
    },
    server: OFFICE.rooms.server,
  },
  // 크림 석벽은 돌 빛을 살려 저장소 색을 반쯤 옅게(흰색과 섞어) 곱한다.
  walls: { repo: (key) => mixColor(repoWallTint(key), 0xffffff, 0.5), lobby: 0xfff0e0, meeting: 0xf0ece8, server: WALL_TINT.server },
  farColors: { wall: 0x77737a, wallTop: 0xbdb7b6, base: 0x34303a, wood: 0x9a9599, stone: 0x9a9599 },
};

/** 초원 말뚝 등불: 성 횃불 기둥과 같은 불꽃 자리. */
const HITCH_GLOW = flameGlow(0);

/** 초원 무쇠 화로 불 문(그림 x 12..23, y 57..65): 불꽃 줄마다 바깥(어두운 칸 X)·속(밝은 칸 Z·W) — 방 불을 꺼도 밝다. */
const STOVE_GLOW: PropGlow = {
  cx: 18,
  cy: 61,
  r: 14,
  rIn: 8,
  glass: [
    { x: 14, y: 57, w: 1, h: 1, tone: 1 },
    { x: 21, y: 57, w: 1, h: 1, tone: 1 },
    { x: 13, y: 58, w: 2, h: 1, tone: 1 },
    { x: 17, y: 58, w: 2, h: 1, tone: 1 },
    { x: 21, y: 58, w: 2, h: 1, tone: 1 },
    { x: 13, y: 59, w: 1, h: 1, tone: 1 },
    { x: 14, y: 59, w: 1, h: 1, tone: 0 },
    { x: 15, y: 59, w: 1, h: 1, tone: 1 },
    { x: 17, y: 59, w: 2, h: 1, tone: 1 },
    { x: 20, y: 59, w: 1, h: 1, tone: 1 },
    { x: 21, y: 59, w: 1, h: 1, tone: 0 },
    { x: 22, y: 59, w: 1, h: 1, tone: 1 },
    { x: 12, y: 60, w: 2, h: 1, tone: 1 },
    { x: 14, y: 60, w: 1, h: 1, tone: 0 },
    { x: 15, y: 60, w: 2, h: 1, tone: 1 },
    { x: 17, y: 60, w: 2, h: 1, tone: 0 },
    { x: 19, y: 60, w: 2, h: 1, tone: 1 },
    { x: 21, y: 60, w: 1, h: 1, tone: 0 },
    { x: 22, y: 60, w: 2, h: 1, tone: 1 },
    { x: 12, y: 61, w: 1, h: 1, tone: 1 },
    { x: 13, y: 61, w: 3, h: 1, tone: 0 },
    { x: 16, y: 61, w: 1, h: 1, tone: 1 },
    { x: 17, y: 61, w: 2, h: 1, tone: 0 },
    { x: 19, y: 61, w: 1, h: 1, tone: 1 },
    { x: 20, y: 61, w: 3, h: 1, tone: 0 },
    { x: 23, y: 61, w: 1, h: 1, tone: 1 },
    { x: 12, y: 62, w: 1, h: 1, tone: 1 },
    { x: 13, y: 62, w: 10, h: 1, tone: 0 },
    { x: 23, y: 62, w: 1, h: 1, tone: 1 },
    { x: 12, y: 63, w: 1, h: 1, tone: 1 },
    { x: 13, y: 63, w: 10, h: 1, tone: 0 },
    { x: 23, y: 63, w: 1, h: 1, tone: 1 },
    { x: 13, y: 64, w: 1, h: 1, tone: 1 },
    { x: 14, y: 64, w: 8, h: 1, tone: 0 },
    { x: 22, y: 64, w: 1, h: 1, tone: 1 },
    { x: 13, y: 65, w: 2, h: 1, tone: 1 },
    { x: 15, y: 65, w: 6, h: 1, tone: 0 },
    { x: 21, y: 65, w: 2, h: 1, tone: 1 },
  ],
  color: "lamp",
  alpha: { dusk: 0.05, night: 0.1, duskIn: 0.07, nightIn: 0.14 },
};

/**
 * 초원: 몽골 초원 캠프. 펠트 누빔 외벽(꼰 밧줄 띠)·게르 지붕 끝 띠(파랑 기하 문양)·칠한 주황 나무 문 위 펠트 차양. 땅은 풀밭과
 * 야생화·흙 수레길, 멀리 눈 덮인 산맥·구름·완만한 언덕. 바깥은 게르·말뚝 등불(해 지면 불)·관목·오보, 옥상은 게르·깃발 둘·마유주 통.
 * 실내는 크림 펠트 위 나무 격자 벽(게르 벽)·기하 문양 펠트 깔개 바닥·칠한 걸레받이·주황 창틀(창밖 산·언덕 띠)·로비는 천창 바퀴살
 * 아치 창·놋쇠 매단 등, 소품은 장식 접시(시계 자리)·칠한 궤짝·마두금·무쇠 화로(불꽃은 방 불빛과 상관없이 밝다)·마유주 통·
 * 벽걸이 펠트·화분 들꽃·낮은 좌탁·펠트 깔개, 로비 카운터 위 게르 천창 휘장.
 */
export const STEPPE: TowerSceneDef = {
  id: "steppe",
  sky: { day: { top: 0x3c9ee8, bottom: 0xd2ecf8 } },
  windowView: {
    horizon: { window: 18, window_arch: 30 },
    bands: [
      { color: 0xa6b8d0, h: 2 },
      { color: 0x8498b6, h: 2 },
      { color: 0xb8c886, h: 2 },
      { color: 0x96ae64, h: 40 },
    ],
  },
  ground: { surface: "grass", walk: "sidewalk", under: "soil", underTint: 0xd8ccc0, deep: 0x4a3020 },
  far: { name: "skyline", dayTint: 0xf0f6f8, tint: 0xd0dae6 },
  outside: [
    { name: "hitch_post", side: "L", d: 16, glow: HITCH_GLOW },
    { name: "shrub", side: "L", d: 50 },
    { name: "ger", side: "L", d: 96 },
    { name: "ovoo", side: "L", d: 144 },
    { name: "shrub", side: "L", d: 170 },
    { name: "hitch_post", side: "L", d: 192, glow: HITCH_GLOW },
    { name: "shrub", side: "L", d: 212 },
    { name: "ger", side: "L", d: 258 },
    { name: "hitch_post", side: "L", d: 304, glow: HITCH_GLOW },
    { name: "hitch_post", side: "R", d: 18, glow: HITCH_GLOW },
    { name: "shrub", side: "R", d: 40 },
    { name: "ovoo", side: "R", d: 70 },
    { name: "ger", side: "R", d: 122 },
    { name: "shrub", side: "R", d: 168 },
    { name: "hitch_post", side: "R", d: 192, glow: HITCH_GLOW },
    { name: "shrub", side: "R", d: 214 },
    { name: "ovoo", side: "R", d: 244 },
    { name: "hitch_post", side: "R", d: 280, glow: HITCH_GLOW },
  ],
  exterior: {
    wall: "brick",
    shaft: "shaft",
    planks: "floor_planks",
    slab: "slab",
    parapet: "parapet",
    door: "door",
    awning: "awning",
    sign: { name: "airag_barrel", d: 30 },
    underTint: 0xa8a4a0,
    baseSlabTint: 0xb0b0b8,
    baseWallTint: 0x76706a,
  },
  roof: [
    { name: "ger", x: 70 },
    { name: "banner", x: 132 },
    { name: "banner", x: 180 },
    { name: "airag_barrel", x: 222 },
    { name: "antenna", x: 270, glow: BEACON_GLOW },
  ],
  rooms: {
    wallpaper: "wallpaper",
    baseboard: "baseboard",
    serverBaseboardTint: 0x8a8f9c,
    repo: {
      windows: [{ name: "window", x: 112, top: 10 }, { name: "window", x: 208, top: 10 }],
      props: [{ name: "ornament_plate", x: 160, at: "top", y: 12 }],
      lamps: [72, 136, 200, 264],
    },
    repoRoomy: {
      props: [
        { name: "chest", x: 38, at: "floor" },
        { name: "flower_pot", x: 62, at: "floor" },
        { name: "iron_stove", x: 256, at: "floor", glow: STOVE_GLOW },
        { name: "airag_barrel", x: 277, at: "floor" },
      ],
    },
    meeting: {
      windows: [{ name: "window", x: 52, top: 10 }, { name: "window", x: 236, top: 10 }],
      props: [
        { name: "whiteboard", x: 136, at: "top", y: 9 },
        { name: "wall_rug", x: 188, at: "top", y: 6 },
        { name: "chest", x: 270, at: "floor" },
        { name: "flower_pot", x: 206, at: "floor" },
        { name: "airag_barrel", x: 28, at: "floor" },
      ],
      lamps: [104, 168],
    },
    // 게르 로비: 카운터(보스 자리) 위 천장에 게르 천창 휘장, 라운지 소파 위 장식 접시·앞에 낮은 좌탁, 옷걸이 자리 벽에 마두금,
    // 아치 창 사이 벽걸이 펠트, 문 안쪽·가운데 펠트 깔개, 오른쪽에 무쇠 화로(불꽃).
    lobby: {
      windows: [{ name: "window_arch", x: 120, top: 12 }, { name: "window_arch", x: 200, top: 12 }],
      props: [
        { name: "ger_canopy", x: COUNTER_X + (RECEPTION.w * S) / 2, at: "top", y: 5 },
        { name: "ornament_plate", x: LOUNGE_X, at: "top", y: 22 },
        { name: "felt_rug", x: 40, at: "floor" },
        { name: "felt_rug", x: 160, at: "floor" },
        { name: "sofa", x: LOUNGE_X, at: "floor" },
        { name: "low_table", x: LOUNGE_X, at: "floor" },
        { name: "floor_lamp", x: LOUNGE.x * S + 74, at: "floor" },
        { name: "morin_khuur", x: LOUNGE.x * S + 90, at: "top", y: 12 },
        { name: "wall_rug", x: 160, at: "top", y: 14 },
        { name: "iron_stove", x: 228, at: "floor", glow: STOVE_GLOW },
        { name: "espresso", x: 10, at: "counter" },
      ],
      lamps: [96, 160],
    },
    server: OFFICE.rooms.server,
  },
  // 크림 펠트 격자 벽은 펠트 빛을 살려 저장소 색을 옅게(흰색과 섞어) 곱한다.
  walls: { repo: (key) => mixColor(repoWallTint(key), 0xffffff, 0.45), lobby: 0xfff4e4, meeting: 0xf4eee4, server: WALL_TINT.server },
  farColors: { wall: 0xc2b59c, wallTop: 0x3a64a8, base: 0x4a4c56, wood: 0xb06c3a, stone: 0x9aa0aa },
};

/** 크루즈 등부표 등(그림 x 8..11, y 7..9): 빨간 항해등. */
const BUOY_GLOW: PropGlow = {
  cx: 10,
  cy: 8.5,
  r: 5,
  rIn: 0,
  glass: [
    { x: 8, y: 7, w: 4, h: 2, tone: 0 },
    { x: 8, y: 9, w: 4, h: 1, tone: 1 },
  ],
  color: "beacon",
  alpha: { dusk: 0.12, night: 0.2 },
};

/** 크루즈 레이더 돛대 꼭대기 항공등(그림 x 16..19, y 1..3). */
const MAST_GLOW: PropGlow = {
  cx: 18,
  cy: 2.5,
  r: 4,
  rIn: 0,
  glass: [
    { x: 16, y: 1, w: 4, h: 1, tone: 0 },
    { x: 16, y: 2, w: 4, h: 2, tone: 1 },
  ],
  color: "beacon",
  alpha: { dusk: 0.12, night: 0.2 },
};

/**
 * 크루즈: 바다 위 크루즈 선상. 흰 선체 외벽(놋쇠 현창·빗물받이 눈썹), 옥상은 티크 손잡이 선박 난간(흰 기둥·줄 난간·남색 띠 불워크,
 * 구명환)과 굴뚝·레이더 돛대(해 지면 항공등)·갑판 의자·화분 야자. 땅 대신 바다 — 물결·수면·물속, 흘수선 아래 선체는 빨간 방오 도료
 * (땅속 외벽). 멀리 먼 바다·섬·등대·돛배. 바깥은 등부표(해 지면 빨간 불)·말뚝 갈매기·구명정·돌고래가 물에 떠 있다. 실내는 따뜻한 흰 패널 벽·
 * 티크 갑판 바닥(놋쇠 몰딩)·티크 걸레받이·둥근 놋쇠 현창(창밖 바다 띠)·로비는 흰 틀 아치 창·놋쇠 선박등, 소품은 타륜(시계 자리)·
 * 엔진 텔레그래프·해도·구명환·화분 야자·작은 수영장, 로비 카운터는 칵테일 바(뒷선반·칵테일).
 */
export const CRUISE: TowerSceneDef = {
  id: "cruise",
  sky: { day: { top: 0x52b0ec, bottom: 0xdcf2fb } },
  windowView: {
    horizon: { window: 21, window_arch: 30 },
    bands: [
      { color: 0xa4cfe4, h: 1 },
      { color: 0x78aed2, h: 3 },
      { color: 0x4f9ccc, h: 3 },
      { color: 0x2b86bb, h: 40 },
    ],
  },
  roundWindow: true,
  ground: { surface: "grass", walk: "sidewalk", under: "soil", underTint: 0xe8eef4, deep: 0x0b2c48 },
  far: { name: "skyline", dayTint: 0xf4f8fc, tint: 0xd8e0ea },
  outside: [
    { name: "buoy", side: "L", d: 50, glow: BUOY_GLOW },
    { name: "lifeboat", side: "L", d: 96 },
    { name: "dolphin", side: "L", d: 150 },
    { name: "buoy", side: "L", d: 190, glow: BUOY_GLOW },
    { name: "gull_post", side: "L", d: 214 },
    { name: "lifeboat", side: "L", d: 262 },
    { name: "dolphin", side: "L", d: 318 },
    { name: "buoy", side: "L", d: 350, glow: BUOY_GLOW },
    { name: "buoy", side: "R", d: 18, glow: BUOY_GLOW },
    { name: "dolphin", side: "R", d: 58 },
    { name: "gull_post", side: "R", d: 96 },
    { name: "lifeboat", side: "R", d: 142 },
    { name: "buoy", side: "R", d: 190, glow: BUOY_GLOW },
    { name: "dolphin", side: "R", d: 232 },
    { name: "gull_post", side: "R", d: 264 },
    { name: "buoy", side: "R", d: 300, glow: BUOY_GLOW },
  ],
  exterior: {
    wall: "brick",
    underWall: "hull_red",
    shaft: "shaft",
    planks: "floor_planks",
    slab: "slab",
    parapet: "parapet",
    door: "door",
    awning: "awning",
    sign: { name: "gull_post", d: 26 },
    underTint: 0xc8c4c8,
    baseSlabTint: 0xb0b0b8,
    baseWallTint: 0x9a8c90,
  },
  roof: [
    { name: "funnel", x: 54 },
    { name: "pool", x: 124 },
    { name: "palm_planter", x: 172 },
    { name: "deck_chair", x: 210 },
    { name: "radar_mast", x: 268, glow: MAST_GLOW },
  ],
  rooms: {
    wallpaper: "wallpaper",
    baseboard: "baseboard",
    serverBaseboardTint: 0x8a8f9c,
    repo: {
      windows: [{ name: "window", x: 112, top: 8 }, { name: "window", x: 208, top: 8 }],
      props: [{ name: "ship_wheel", x: 160, at: "top", y: 10 }],
      lamps: [72, 136, 200, 264],
    },
    repoRoomy: {
      props: [
        { name: "telegraph", x: 38, at: "floor" },
        { name: "life_ring", x: 62, at: "top", y: 19 },
        { name: "sea_chart", x: 248, at: "top", y: 10 },
        { name: "palm_planter", x: 274, at: "floor" },
      ],
    },
    meeting: {
      windows: [{ name: "window", x: 60, top: 17 }, { name: "window", x: 236, top: 17 }],
      props: [
        { name: "whiteboard", x: 136, at: "top", y: 9 },
        { name: "ship_wheel", x: 190, at: "top", y: 9 },
        { name: "telegraph", x: 272, at: "floor" },
        { name: "palm_planter", x: 206, at: "floor" },
        { name: "life_ring", x: 28, at: "top", y: 20 },
      ],
      lamps: [104, 168],
    },
    // 칵테일 바 로비: 카운터(보스 자리) 위 벽에 바 뒷선반, 상판 위 칵테일, 라운지 소파 위 해도, 아치 창 사이 타륜,
    // 옷걸이 자리에 엔진 텔레그래프, 오른쪽에 화분 야자.
    lobby: {
      windows: [{ name: "window_arch", x: 120, top: 12 }, { name: "window_arch", x: 200, top: 12 }],
      props: [
        { name: "bar_shelf", x: COUNTER_X + (RECEPTION.w * S) / 2, at: "top", y: 5 },
        { name: "sea_chart", x: LOUNGE_X, at: "top", y: 16 },
        { name: "doormat", x: 26, at: "floor" },
        { name: "ship_wheel", x: 176, at: "top", y: 18 },
        { name: "sofa", x: LOUNGE_X, at: "floor" },
        { name: "coffee_table", x: LOUNGE_X, at: "floor" },
        { name: "floor_lamp", x: LOUNGE.x * S + 74, at: "floor" },
        { name: "telegraph", x: LOUNGE.x * S + 92, at: "floor" },
        { name: "palm_planter", x: 226, at: "floor" },
        { name: "cocktail", x: 12, at: "counter" },
      ],
      lamps: [96, 160],
    },
    server: OFFICE.rooms.server,
  },
  // 흰 패널 벽은 밝은 판 빛을 살려 저장소 색을 반쯤 옅게(흰색과 섞어) 곱한다.
  walls: { repo: (key) => mixColor(repoWallTint(key), 0xffffff, 0.5), lobby: 0xfff6ea, meeting: 0xeef2f6, server: WALL_TINT.server },
  farColors: { wall: 0xe4e8ee, wallTop: 0x22385e, base: 0xa83440, wood: 0xb06c3a, stone: 0x9aa0aa },
};

/** 공장 투광등(그림 x 1..6·17..22, y 7..8): 양쪽 투광기 유리 — 밝은 줄 W·아래 줄 Z. */
const FLOOD_GLOW: PropGlow = {
  cx: 12,
  cy: 9,
  r: 15,
  rIn: 8,
  glass: [
    { x: 1, y: 7, w: 6, h: 1, tone: 0 },
    { x: 17, y: 7, w: 6, h: 1, tone: 0 },
    { x: 1, y: 8, w: 6, h: 1, tone: 1 },
    { x: 17, y: 8, w: 6, h: 1, tone: 1 },
  ],
  color: "lamp",
  alpha: { dusk: 0.06, night: 0.11, duskIn: 0.08, nightIn: 0.15 },
};

/**
 * 공장: 철골 기둥 사이를 메운 붉은 산업 벽돌(회색 줄눈 — 사무실 테라코타 벽돌과 갈린다), 옥상은 노란 안전 난간과 톱니 지붕 채광창·
 * 벽돌 굴뚝(연기)·터빈 환풍기·안테나, 현관은 빗금 기둥 셔터 문과 골함석 차양. 땅은 콘크리트 야적장(노란 선·균열·기름 얼룩, 아래 다진
 * 자갈), 땅속·기초는 거푸집 콘크리트, 멀리 공장 지대(톱니 지붕·냉각탑·굴뚝 연기·갠트리 크레인). 바깥은 투광등(해 지면 불)·드럼통·
 * 지게차·팔레트 상자·볼라드. 실내는 칠한 블록 벽(허리 아래 두 톤)과 천장 아래 노출 배관·콘크리트 바닥판과 아래 I형 철골 보·줄무늬
 * 강판 걸레받이·철골 다창(창밖 공장 지대 띠)·산업 돔 펜던트, 소품은 압력계(시계 자리)·공구판·공구함·소화기·드럼통·롤러 컨베이어·
 * 노란 빗금 안전구역, 로비 카운터 위 벽 제어반.
 */
export const FACTORY: TowerSceneDef = {
  id: "factory",
  sky: { day: { top: 0x5aa4dc, bottom: 0xd8e6ee } },
  windowView: {
    horizon: { window: 18, window_arch: 30 },
    bands: [
      { color: 0xa8b4c4, h: 3 },
      { color: 0x8896aa, h: 3 },
      { color: 0x9c978c, h: 40 },
    ],
  },
  ground: { surface: "grass", walk: "sidewalk", under: "soil", underTint: 0xd8d4cc, deep: 0x3a3632 },
  far: { name: "skyline", dayTint: 0xf0f4f8, tint: 0xd0d8e4 },
  outside: [
    { name: "yard_light", side: "L", d: 16, glow: FLOOD_GLOW },
    { name: "drum", side: "L", d: 44 },
    { name: "drum", side: "L", d: 55 },
    { name: "forklift", side: "L", d: 96 },
    { name: "pallet_crates", side: "L", d: 150 },
    { name: "bollard", side: "L", d: 178 },
    { name: "yard_light", side: "L", d: 200, glow: FLOOD_GLOW },
    { name: "pallet_crates", side: "L", d: 236 },
    { name: "drum", side: "L", d: 266 },
    { name: "yard_light", side: "R", d: 16, glow: FLOOD_GLOW },
    { name: "bollard", side: "R", d: 36 },
    { name: "pallet_crates", side: "R", d: 64 },
    { name: "forklift", side: "R", d: 120 },
    { name: "drum", side: "R", d: 162 },
    { name: "drum", side: "R", d: 173 },
    { name: "yard_light", side: "R", d: 204, glow: FLOOD_GLOW },
    { name: "pallet_crates", side: "R", d: 244 },
    { name: "bollard", side: "R", d: 274 },
  ],
  exterior: {
    wall: "brick",
    underWall: "foundation",
    shaft: "shaft",
    planks: "floor_planks",
    slab: "slab",
    parapet: "parapet",
    door: "door",
    awning: "awning",
    sign: { name: "bollard", d: 30 },
    underTint: 0xc0bcb8,
    baseSlabTint: 0xb0b0b8,
    baseWallTint: 0x9a9690,
  },
  // 톱니 지붕 세 칸은 붙여 놓는다(한 칸 32).
  roof: [
    { name: "sawtooth", x: 52 },
    { name: "sawtooth", x: 84 },
    { name: "sawtooth", x: 116 },
    { name: "smokestack", x: 168 },
    { name: "roof_fan", x: 210 },
    { name: "roof_fan", x: 234 },
    { name: "antenna", x: 276, glow: BEACON_GLOW },
  ],
  rooms: {
    wallpaper: "wallpaper",
    baseboard: "baseboard",
    serverBaseboardTint: 0x8a8f9c,
    repo: {
      windows: [{ name: "window", x: 112, top: 10 }, { name: "window", x: 208, top: 10 }],
      props: [{ name: "gauge", x: 160, at: "top", y: 12 }],
      lamps: [72, 136, 200, 264],
    },
    repoRoomy: {
      props: [
        { name: "hazard_zone", x: 46, at: "floor" },
        { name: "tool_chest", x: 38, at: "floor" },
        { name: "extinguisher", x: 60, at: "floor" },
        { name: "pegboard", x: 256, at: "top", y: 11 },
        { name: "drum", x: 276, at: "floor" },
      ],
    },
    meeting: {
      windows: [{ name: "window", x: 52, top: 10 }, { name: "window", x: 236, top: 10 }],
      props: [
        { name: "whiteboard", x: 136, at: "top", y: 9 },
        { name: "gauge", x: 188, at: "top", y: 10 },
        { name: "hazard_zone", x: 216, at: "floor" },
        { name: "conveyor", x: 216, at: "floor" },
        { name: "tool_chest", x: 272, at: "floor" },
        { name: "drum", x: 30, at: "floor" },
      ],
      lamps: [104, 168],
    },
    // 공장 로비: 카운터(보스 자리) 위 벽 제어반, 라운지 소파 위 공구판, 문 안쪽·가운데 노란 빗금 안전구역, 아치 창 사이 압력계,
    // 옷걸이 자리에 소화기, 오른쪽에 드럼통.
    lobby: {
      windows: [{ name: "window_arch", x: 120, top: 12 }, { name: "window_arch", x: 200, top: 12 }],
      props: [
        { name: "control_board", x: COUNTER_X + (RECEPTION.w * S) / 2, at: "top", y: 5 },
        { name: "pegboard", x: LOUNGE_X, at: "top", y: 16 },
        { name: "hazard_zone", x: 40, at: "floor" },
        { name: "hazard_zone", x: 160, at: "floor" },
        { name: "sofa", x: LOUNGE_X, at: "floor" },
        { name: "coffee_table", x: LOUNGE_X, at: "floor" },
        { name: "floor_lamp", x: LOUNGE.x * S + 74, at: "floor" },
        { name: "extinguisher", x: LOUNGE.x * S + 90, at: "floor" },
        { name: "gauge", x: 160, at: "top", y: 17 },
        { name: "drum", x: 226, at: "floor" },
        { name: "espresso", x: 10, at: "counter" },
      ],
      lamps: [96, 160],
    },
    server: OFFICE.rooms.server,
  },
  // 칠한 블록 벽은 크림 빛을 살려 저장소 색을 반쯤 옅게(흰색과 섞어) 곱한다.
  walls: { repo: (key) => mixColor(repoWallTint(key), 0xffffff, 0.5), lobby: 0xf6f0e4, meeting: 0xeef0f0, server: WALL_TINT.server },
  farColors: { wall: 0x8e3828, wallTop: 0xf0c040, base: 0x7c7870, wood: 0x9c978c, stone: 0x9aa0aa },
};

/** 불빛 유리 줄 목록([x, y, w, 톤] — 높이 1)을 유리 사각형으로. */
function glowRuns(runs: readonly (readonly [number, number, number, 0 | 1])[]): PropGlow["glass"] {
  return runs.map(([x, y, w, tone]) => ({ x, y, w, h: 1, tone }));
}

/** 화산 용암 웅덩이(그림 x 10..61, y 6..15): 용암 칸마다 — 밝은 칸 Z·W, 어두운 칸 V·U. 해가 지면 웅덩이가 환하다. */
const LAVA_POOL_GLOW: PropGlow = {
  cx: 36,
  cy: 11,
  r: 18,
  rIn: 11,
  glass: glowRuns([[23, 6, 3, 0], [22, 7, 5, 0], [22, 8, 5, 0], [44, 8, 2, 1], [10, 9, 26, 0], [41, 9, 13, 0], [57, 9, 5, 0], [10, 10, 16, 1], [26, 10, 1, 0], [27, 10, 9, 1], [41, 10, 5, 1], [46, 10, 1, 0], [47, 10, 7, 1], [57, 10, 2, 1], [61, 10, 1, 1], [10, 11, 1, 1], [13, 11, 45, 1], [14, 12, 44, 1], [14, 13, 44, 1], [14, 15, 44, 1]]),
  color: "lava",
  alpha: { dusk: 0.07, night: 0.13, duskIn: 0.09, nightIn: 0.17 },
};

/** 화산 바깥 화로 등 불꽃(그림 x 3..10, y 0..10). */
const LAVA_LANTERN_GLOW: PropGlow = {
  cx: 7,
  cy: 6,
  r: 9,
  rIn: 5,
  glass: glowRuns([[6, 0, 1, 1], [6, 1, 2, 1], [5, 2, 3, 1], [5, 3, 4, 1], [4, 4, 5, 1], [4, 5, 2, 1], [6, 5, 2, 0], [8, 5, 2, 1], [4, 6, 2, 1], [6, 6, 2, 0], [8, 6, 2, 1], [3, 7, 2, 1], [5, 7, 4, 0], [9, 7, 1, 1], [3, 8, 2, 1], [5, 8, 4, 0], [9, 8, 2, 1], [3, 9, 2, 1], [5, 9, 4, 0], [9, 9, 2, 1], [3, 10, 2, 1], [5, 10, 4, 0], [9, 10, 2, 1]]),
  color: "lava",
  alpha: { dusk: 0.07, night: 0.12, duskIn: 0.09, nightIn: 0.16 },
};

/** 화산 화덕 불 아가리(그림 x 13..34, y 64..78): 불꽃·잉걸 — 방 불을 꺼도 밝다. */
const FORGE_GLOW: PropGlow = {
  cx: 24,
  cy: 71,
  r: 16,
  rIn: 9,
  glass: glowRuns([[18, 64, 1, 1], [29, 64, 1, 1], [17, 65, 3, 1], [28, 65, 3, 1], [16, 66, 5, 1], [23, 66, 2, 1], [27, 66, 5, 1], [15, 67, 18, 1], [14, 68, 20, 1], [14, 69, 4, 1], [18, 69, 12, 0], [30, 69, 4, 1], [13, 70, 4, 1], [17, 70, 14, 0], [31, 70, 4, 1], [13, 71, 4, 1], [17, 71, 14, 0], [31, 71, 4, 1], [13, 72, 3, 1], [16, 72, 16, 0], [32, 72, 3, 1], [13, 73, 2, 1], [16, 73, 3, 1], [20, 73, 3, 1], [24, 73, 3, 1], [28, 73, 7, 1], [13, 74, 1, 1], [15, 74, 7, 1], [23, 74, 3, 1], [27, 74, 3, 1], [31, 74, 3, 1], [14, 75, 3, 1], [18, 75, 3, 1], [22, 75, 7, 1], [30, 75, 3, 1], [34, 75, 1, 1], [13, 76, 3, 1], [17, 76, 3, 1], [21, 76, 3, 1], [25, 76, 3, 1], [29, 76, 6, 1], [14, 77, 1, 1], [16, 77, 7, 1], [24, 77, 3, 1], [28, 77, 3, 1], [32, 77, 2, 1], [15, 78, 3, 1], [19, 78, 3, 1], [23, 78, 7, 1], [31, 78, 2, 1]]),
  color: "lava",
  alpha: { dusk: 0.05, night: 0.1, duskIn: 0.07, nightIn: 0.14 },
};

/** 재 낀 하늘: 낮에도 맑은 파랑 대신 잿빛 남색 → 흙먼지 살구(너무 밝지 않게), 노을은 붉게, 밤은 지평선이 용암 빛으로 붉다. */
const VOLCANO_SKY: TowerSceneDef["sky"] = {
  day: { top: 0x66708a, bottom: 0xcfb09a },
  dusk: { top: 0x3a2040, bottom: 0xec7e4e },
  night: { top: 0x0a0710, bottom: 0x3e1618 },
};

/**
 * 화산: 화산 대장간 캠프. 주상절리 현무암 외벽(용암 빛 틈), 옥상은 부러진 현무암 기둥 끝 난간과 대장간 굴뚝 둘(아가리 불씨·연기)·
 * 광석 수레·흑요석 바위·안테나, 현관은 현무암 문틀 쇠 양문(불빛 엿보기 창살·용암 룬 쐐기돌)과 흑요석 이빨 쇠 갓. 땅은 현무암 덩이와
 * 식은 용암 껍질(용암 빛 틈), 땅속은 마그마 맥, 땅속·기초 외벽은 마그마 맥 막돌, 멀리 연기 오르는 화산 봉우리(용암 줄기). 바깥은 화로 등
 * (해 지면 불)·용암 웅덩이(해 지면 환하게)·흑요석 바위·용암꽃·광석 수레. 실내는 응회암 막돌 암벽·흑요석 판 바닥(아래 현무암 들보)·
 * 흑요석 걸레받이·깎은 현무암 창(창밖 화산 띠)·매단 쇠 등롱, 소품은 망치 문장(시계 자리)·모루 작업대·연장 걸이·담금질 물통·화덕(불은
 * 방 불빛과 상관없이 밝다)·용암석 바·용암 무늬 깔개, 로비 카운터(보스 자리) 위 용암 왕좌 등받이 장식.
 */
export const VOLCANO: TowerSceneDef = {
  id: "volcano",
  sky: VOLCANO_SKY,
  starCount: 140,
  windowView: {
    horizon: { window: 18, window_arch: 30 },
    bands: [
      { color: 0x9a8a92, h: 2 },
      { color: 0x786a74, h: 3 },
      { color: 0xd23c1e, h: 1 },
      { color: 0x564e58, h: 40 },
    ],
  },
  ground: { surface: "grass", walk: "sidewalk", under: "soil", underTint: 0xd8d0d0, deep: 0x1c1418 },
  far: { name: "skyline", dayTint: 0xf4eeec, tint: 0xd8d0d8 },
  outside: [
    { name: "lava_lantern", side: "L", d: 16, glow: LAVA_LANTERN_GLOW },
    { name: "obsidian_rock", side: "L", d: 50 },
    { name: "lava_pool", side: "L", d: 100, glow: LAVA_POOL_GLOW },
    { name: "lava_flower", side: "L", d: 144 },
    { name: "ore_cart", side: "L", d: 174 },
    { name: "lava_lantern", side: "L", d: 202, glow: LAVA_LANTERN_GLOW },
    { name: "lava_flower", side: "L", d: 222 },
    { name: "obsidian_rock", side: "L", d: 254 },
    { name: "lava_pool", side: "L", d: 306, glow: LAVA_POOL_GLOW },
    { name: "lava_lantern", side: "R", d: 16, glow: LAVA_LANTERN_GLOW },
    { name: "lava_flower", side: "R", d: 38 },
    { name: "obsidian_rock", side: "R", d: 66 },
    { name: "lava_pool", side: "R", d: 118, glow: LAVA_POOL_GLOW },
    { name: "lava_flower", side: "R", d: 160 },
    { name: "lava_lantern", side: "R", d: 186, glow: LAVA_LANTERN_GLOW },
    { name: "ore_cart", side: "R", d: 216 },
    { name: "obsidian_rock", side: "R", d: 256 },
    { name: "lava_flower", side: "R", d: 282 },
  ],
  exterior: {
    wall: "brick",
    underWall: "magma_rock",
    shaft: "shaft",
    planks: "floor_planks",
    slab: "slab",
    parapet: "parapet",
    door: "door",
    awning: "awning",
    sign: { name: "quench_barrel", d: 30 },
    underTint: 0xb8b0b0,
    baseSlabTint: 0xb0b0b8,
    baseWallTint: 0x9a9290,
  },
  roof: [
    { name: "forge_chimney", x: 56 },
    { name: "ore_cart", x: 112 },
    { name: "obsidian_rock", x: 160 },
    { name: "forge_chimney", x: 214 },
    { name: "antenna", x: 276, glow: BEACON_GLOW },
  ],
  rooms: {
    wallpaper: "wallpaper",
    baseboard: "baseboard",
    serverBaseboardTint: 0x8a8f9c,
    repo: {
      windows: [{ name: "window", x: 112, top: 10 }, { name: "window", x: 208, top: 10 }],
      props: [{ name: "forge_emblem", x: 160, at: "top", y: 12 }],
      lamps: [72, 136, 200, 264],
    },
    repoRoomy: {
      props: [
        { name: "anvil", x: 38, at: "floor" },
        { name: "quench_barrel", x: 63, at: "floor" },
        { name: "forge", x: 254, at: "floor", glow: FORGE_GLOW },
        { name: "lava_flower", x: 279, at: "floor" },
      ],
    },
    meeting: {
      windows: [{ name: "window", x: 52, top: 10 }, { name: "window", x: 236, top: 10 }],
      props: [
        { name: "whiteboard", x: 136, at: "top", y: 9 },
        { name: "forge_emblem", x: 188, at: "top", y: 10 },
        { name: "ore_cart", x: 270, at: "floor" },
        { name: "lava_flower", x: 206, at: "floor" },
        { name: "quench_barrel", x: 28, at: "floor" },
      ],
      lamps: [104, 168],
    },
    // 대장간 로비: 카운터(보스 자리) 위 벽에 용암 왕좌 등받이 장식, 라운지 소파 위 연장 걸이, 문 안쪽·가운데 용암 무늬 깔개,
    // 아치 창 사이 망치 문장, 옷걸이 자리에 담금질 물통, 오른쪽에 용암석 바.
    lobby: {
      windows: [{ name: "window_arch", x: 120, top: 12 }, { name: "window_arch", x: 200, top: 12 }],
      props: [
        { name: "throne_crest", x: COUNTER_X + (RECEPTION.w * S) / 2, at: "top", y: 5 },
        { name: "tool_rack", x: LOUNGE_X, at: "top", y: 19 },
        { name: "ember_rug", x: 40, at: "floor" },
        { name: "ember_rug", x: 160, at: "floor" },
        { name: "sofa", x: LOUNGE_X, at: "floor" },
        { name: "coffee_table", x: LOUNGE_X, at: "floor" },
        { name: "floor_lamp", x: LOUNGE.x * S + 74, at: "floor" },
        { name: "quench_barrel", x: LOUNGE.x * S + 90, at: "floor" },
        { name: "forge_emblem", x: 160, at: "top", y: 17 },
        { name: "lava_bar", x: 222, at: "floor" },
        { name: "espresso", x: 10, at: "counter" },
      ],
      lamps: [96, 160],
    },
    server: OFFICE.rooms.server,
  },
  // 응회암 막돌 벽은 돌 빛을 살려 저장소 색을 반쯤 옅게(흰색과 섞어) 곱한다.
  walls: { repo: (key) => mixColor(repoWallTint(key), 0xffffff, 0.5), lobby: 0xfff0e4, meeting: 0xf2ece8, server: WALL_TINT.server },
  farColors: { wall: 0x564e58, wallTop: 0x72686e, base: 0x2a262e, wood: 0x3c2e52, stone: 0x72686e },
};

/** 좀비 드럼통 모닥불(그림 x 3..17, y 1..9 불꽃 + 숨구멍 다섯): 불꽃 칸마다 — 밝은 칸 W·Z, 어두운 칸 Y. */
const BURN_BARREL_GLOW: PropGlow = {
  cx: 10,
  cy: 6,
  r: 12,
  rIn: 7,
  glass: glowRuns([[10, 1, 1, 1], [10, 2, 1, 0], [11, 2, 1, 1], [15, 2, 1, 1], [4, 3, 1, 1], [9, 3, 2, 0], [11, 3, 1, 1], [15, 3, 1, 0], [4, 4, 1, 0], [5, 4, 1, 1], [8, 4, 4, 0], [12, 4, 1, 1], [15, 4, 1, 0], [16, 4, 1, 1], [3, 5, 2, 0], [5, 5, 1, 1], [7, 5, 5, 0], [12, 5, 1, 1], [14, 5, 2, 0], [16, 5, 1, 1], [3, 6, 3, 0], [6, 6, 1, 1], [7, 6, 6, 0], [13, 6, 1, 1], [14, 6, 3, 0], [17, 6, 1, 1], [3, 7, 14, 0], [17, 7, 1, 1], [4, 8, 13, 0], [17, 8, 1, 1], [4, 9, 1, 1], [5, 9, 12, 0], [17, 9, 1, 1], [7, 16, 2, 0], [7, 17, 1, 1], [8, 17, 1, 0], [13, 17, 2, 0], [13, 18, 1, 1], [14, 18, 1, 0], [10, 27, 2, 0], [10, 28, 1, 1], [11, 28, 1, 0], [6, 37, 2, 0], [14, 37, 2, 0], [6, 38, 1, 1], [7, 38, 1, 0], [14, 38, 1, 1], [15, 38, 1, 0]]),
  color: "lava",
  alpha: { dusk: 0.07, night: 0.12, duskIn: 0.09, nightIn: 0.16 },
};

/** 좀비 작업대 위 캠핑 랜턴 유리(그림 x 37..40, y 11..14) — 방 불을 꺼도 밝다. */
const BENCH_LANTERN_GLOW: PropGlow = {
  cx: 39,
  cy: 13,
  r: 9,
  rIn: 5,
  glass: glowRuns([[37, 11, 4, 0], [37, 12, 4, 0], [37, 13, 4, 0], [37, 14, 1, 1], [38, 14, 2, 0], [40, 14, 1, 1]]),
  color: "lamp",
  alpha: { dusk: 0.04, night: 0.08, duskIn: 0.06, nightIn: 0.11 },
};

/** 좀비 감시탑 처마 끝 작은 랜턴(그림 x 6, y 33..34). */
const TOWER_LANTERN_GLOW: PropGlow = {
  cx: 6.5,
  cy: 34,
  r: 5,
  rIn: 0,
  glass: glowRuns([[6, 33, 1, 0], [6, 34, 1, 1]]),
  color: "lamp",
  alpha: { dusk: 0.06, night: 0.1 },
};

/** 흐린 하늘: 낮도 맑은 파랑 대신 구름 낀 회청색 → 옅은 잿빛, 노을은 탁한 자주 → 흙빛 주황, 밤은 구름에 가려 별이 적다. */
const ZOMBIE_SKY: TowerSceneDef["sky"] = {
  day: { top: 0x7c8698, bottom: 0xc6c8c2 },
  dusk: { top: 0x3c3448, bottom: 0xb27c5c },
  night: { top: 0x0a0c12, bottom: 0x262a34 },
};

/**
 * 좀비: 아기자기한 생존자 기지(핏자국·시체 없이 "고쳐 쓴 흔적"). 덧댄 낡은 널판 외벽(녹슨 골함석·함석·새 널 덧판), 옥상은 철조망 두른
 * 판자 바리케이드와 모래주머니 난간·감시탑(깃발·처마 랜턴)·빗물 통·태양광 패널 조각·안테나, 현관은 빗장·자물쇠 건 널 문(아래 녹슨 함석)과
 * 덧댄 방수포 차양. 땅은 흙 둔덕·잡초와 금 간 아스팔트(바랜 차선), 땅속은 흙과 잔해, 땅속·기초 외벽은 시멘트 블록, 멀리 무너진 폐건물·
 * 끊긴 고가도로·연기. 바깥은 드럼통 모닥불(해 지면 불빛)·모래주머니·말라죽은 나무와 까마귀·철조망·폐타이어·깡통 경보 바리케이드.
 * 실내는 헝겊 패치 기운 회벽·짝 안 맞는 낡은 마루·청테이프 붙인 널 걸레받이·판자 X자 못질 창(창밖 폐건물 띠)·로비는 판자 친 아치 창·
 * 매단 캠핑 랜턴, 소품은 날 세는 칠판(시계 자리)·동네 지도·캠핑 매트·무전기 작업대(랜턴은 방 불빛과 상관없이 밝다)·통조림 보급소 선반·
 * 드럼통 모닥불, 로비 카운터(보스 자리) 위 덧댄 천막과 깃발 줄.
 */
export const ZOMBIE: TowerSceneDef = {
  id: "zombie",
  sky: ZOMBIE_SKY,
  starCount: 90,
  windowView: {
    horizon: { window: 18, window_arch: 30 },
    bands: [
      { color: 0xa6acb6, h: 3 },
      { color: 0x868c98, h: 4 },
      { color: 0x4a4a4e, h: 40 },
    ],
  },
  ground: { surface: "grass", walk: "sidewalk", under: "soil", underTint: 0xd0c8c0, deep: 0x2e2018 },
  far: { name: "skyline", dayTint: 0xf2f2f2, tint: 0xd4d6dc },
  outside: [
    { name: "burn_barrel", side: "L", d: 14, glow: BURN_BARREL_GLOW },
    { name: "dead_tree", side: "L", d: 62 },
    { name: "barbed_fence", side: "L", d: 100 },
    { name: "tire_stack", side: "L", d: 130 },
    { name: "barricade", side: "L", d: 162 },
    { name: "burn_barrel", side: "L", d: 192, glow: BURN_BARREL_GLOW },
    { name: "sandbags", side: "L", d: 214 },
    { name: "barbed_fence", side: "L", d: 246 },
    { name: "dead_tree", side: "L", d: 290 },
    { name: "burn_barrel", side: "R", d: 14, glow: BURN_BARREL_GLOW },
    { name: "tire_stack", side: "R", d: 34 },
    { name: "barricade", side: "R", d: 64 },
    { name: "sandbags", side: "R", d: 96 },
    { name: "dead_tree", side: "R", d: 132 },
    { name: "burn_barrel", side: "R", d: 166, glow: BURN_BARREL_GLOW },
    { name: "barbed_fence", side: "R", d: 192 },
    { name: "tire_stack", side: "R", d: 220 },
    { name: "barricade", side: "R", d: 252 },
  ],
  exterior: {
    wall: "brick",
    underWall: "cinder_block",
    shaft: "shaft",
    planks: "floor_planks",
    slab: "slab",
    parapet: "parapet",
    door: "door",
    awning: "awning",
    sign: { name: "sandbags", d: 34 },
    underTint: 0xb8b4b0,
    baseSlabTint: 0xb0b0b0,
    baseWallTint: 0x9a9894,
  },
  roof: [
    { name: "watch_tower", x: 60, glow: TOWER_LANTERN_GLOW },
    { name: "water_barrel", x: 112 },
    { name: "solar_panel", x: 156 },
    { name: "solar_panel", x: 186 },
    { name: "sandbags", x: 226 },
    { name: "antenna", x: 276, glow: BEACON_GLOW },
  ],
  rooms: {
    wallpaper: "wallpaper",
    baseboard: "baseboard",
    serverBaseboardTint: 0x8a8f9c,
    repo: {
      windows: [{ name: "window", x: 112, top: 10 }, { name: "window", x: 208, top: 10 }],
      props: [{ name: "tally_board", x: 160, at: "top", y: 10 }],
      lamps: [72, 136, 200, 264],
    },
    repoRoomy: {
      props: [
        { name: "bedroll", x: 46, at: "floor" },
        { name: "radio_bench", x: 262, at: "floor", glow: BENCH_LANTERN_GLOW },
      ],
    },
    meeting: {
      windows: [{ name: "window", x: 52, top: 10 }, { name: "window", x: 236, top: 10 }],
      props: [
        { name: "whiteboard", x: 136, at: "top", y: 9 },
        { name: "tally_board", x: 188, at: "top", y: 9 },
        { name: "sandbags", x: 268, at: "floor" },
        { name: "burn_barrel", x: 28, at: "floor", glow: BURN_BARREL_GLOW },
      ],
      lamps: [104, 168],
    },
    // 보급소 로비: 카운터(보스 자리) 위 덧댄 천막과 깃발 줄, 라운지 소파 위 동네 지도, 아치 창 사이 캠핑 매트·날 세는 칠판,
    // 옷걸이 자리에 드럼통 모닥불, 오른쪽에 통조림 보급소 선반.
    lobby: {
      windows: [{ name: "window_arch", x: 120, top: 12 }, { name: "window_arch", x: 200, top: 12 }],
      props: [
        { name: "supply_canopy", x: COUNTER_X + (RECEPTION.w * S) / 2, at: "top", y: 4 },
        { name: "survival_map", x: LOUNGE_X, at: "top", y: 14 },
        { name: "doormat", x: 26, at: "floor" },
        { name: "bedroll", x: 160, at: "floor" },
        { name: "sofa", x: LOUNGE_X, at: "floor" },
        { name: "coffee_table", x: LOUNGE_X, at: "floor" },
        { name: "floor_lamp", x: LOUNGE.x * S + 74, at: "floor" },
        { name: "burn_barrel", x: LOUNGE.x * S + 90, at: "floor", glow: BURN_BARREL_GLOW },
        { name: "tally_board", x: 160, at: "top", y: 15 },
        { name: "ration_shelf", x: 222, at: "floor" },
        { name: "espresso", x: 10, at: "counter" },
      ],
      lamps: [96, 160],
    },
    server: OFFICE.rooms.server,
  },
  // 헝겊 패치 회벽은 크림 빛을 살려 저장소 색을 반쯤 옅게(흰색과 섞어) 곱한다.
  walls: { repo: (key) => mixColor(repoWallTint(key), 0xffffff, 0.5), lobby: 0xf6eee2, meeting: 0xeeeee8, server: WALL_TINT.server },
  farColors: { wall: 0x786a5a, wallTop: 0x9c8c74, base: 0x4a4a4e, wood: 0x786a5a, stone: 0x6c6a6a },
};

/** 그린 풍경의 정의. 없는 풍경은 사무실 정의로 그린다. */
export const TOWER_SCENE_DEFS: Readonly<Partial<Record<SceneId, TowerSceneDef>>> = {
  office: OFFICE,
  beach: BEACH,
  valley: VALLEY,
  spaceship: SPACESHIP,
  castle: CASTLE,
  steppe: STEPPE,
  cruise: CRUISE,
  factory: FACTORY,
  volcano: VOLCANO,
  zombie: ZOMBIE,
};
const SCENE_DEFS: Partial<Record<SceneId, TowerSceneDef>> = { ...TOWER_SCENE_DEFS };

/** 테스트·임시 확인용으로 풍경 정의를 바꿔 끼운다(undefined면 원래 정의로 — 그리지 않은 풍경은 사무실). */
export function overrideTowerScene(id: SceneId, def: TowerSceneDef | undefined): void {
  if (def) SCENE_DEFS[id] = def;
  else if (TOWER_SCENE_DEFS[id]) SCENE_DEFS[id] = TOWER_SCENE_DEFS[id];
  else delete SCENE_DEFS[id];
}

/** 풍경 id(모르는 값·없음은 사무실) → 그릴 정의. */
export function towerScene(id: unknown): TowerSceneDef {
  return SCENE_DEFS[sceneOrDefault(id)] ?? OFFICE;
}

/** 풍경 하늘(시간대 기본 + 풍경 보정). */
export function sceneSky(def: TowerSceneDef, time: TimeOfDay): SkyColors {
  const over = def.sky?.[time];
  return over ? { ...SKY[time], ...over } : SKY[time];
}

/** 방 벽지 색. */
export function sceneWallTint(def: TowerSceneDef, f: Pick<TowerFloor, "kind" | "id" | "repo">): number {
  if (f.kind === "repo") return def.walls.repo(f.repo?.key ?? f.id);
  if (f.kind === "lobby") return def.walls.lobby;
  if (f.kind === "meeting") return def.walls.meeting;
  return def.walls.server;
}

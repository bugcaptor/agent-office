// src/renderer/office/map/mapData.ts
//
// Hardcoded office tile map + desk slot derivation.
//
// Pure data + pure derivation function — no Pixi/DOM dependency.

export const TILE_SIZE = 16;

export const enum Tile {
  Floor = 0,
  Wall = 1,
  DeskTop = 2, // 책상 상판 (캐릭터가 앉는 위쪽)
  Rug = 3, // 장식 러그
  Plant = 4, // 화분 (장식, 통행 불가)
  Counter = 5, // 탕비실 카운터 (장식, 통행 불가)
  Table = 6, // 탕비실 테이블 (장식, 통행 불가) — DeskTop과 구분되어 deriveDesks가 무시함
  BossDesk = 7, // 보스 책상 (통행 불가, 전용 렌더링) — deriveDesks가 무시함
  MeetingFloor = 8, // 회의실 바닥(걸을 수 있음) — 회의 테이블은 Table을 그대로 쓴다
}

export interface DeskSlot {
  index: number; // 0..N-1
  // 캐릭터가 앉는 타일(의자 위치) — 그리드 좌표. sinkPx: 착석 때 발을 좌석 타일 아래 끝보다 내리는 px(없으면 위에서 보는
  // 사무실 값 SEAT_SINK_PX). 사이드뷰 타워는 음수 — 의자 위로 올려 앉혀 앞의 책상이 허리 아래를 가린다.
  seat: { tx: number; ty: number; sinkPx?: number };
  // 바라보는 방향 (좌석이 책상 위쪽이므로 보통 'down' — 정면이 보인다)
  facing: 'up' | 'down' | 'left' | 'right';
}

export interface OfficeMap {
  width: number;
  height: number;
  tiles: readonly (readonly Tile[])[]; // [ty][tx]
  desks: readonly DeskSlot[];
  /**
   * 휴게 공간(탕비실/라운지) 사각형 — 내부 전 타일이 걸을 수 있어야 한다.
   * 씬(office/beach/valley)마다 위치가 다르므로 맵이 들고 다닌다.
   * 미지정이면 소비처가 오피스 기본값(BREAK_ROOM_RECT)으로 폴백한다 —
   * 이 필드가 생기기 전부터 있던 테스트 픽스처 맵과의 호환.
   */
  breakRoom?: TileRect;
  /** 보스 책상(BossDesk 타일들을 감싸는 사각형). 미지정 시 BOSS_DESK_RECT 폴백. */
  bossDesk?: TileRect;
  /** 줄서기 슬롯(0 = 맨 앞). 미지정 시 QUEUE_SLOTS 폴백. */
  queueSlots?: readonly { tx: number; ty: number }[];
  /**
   * 탕비실 커피 머신 앞 자리(저장소 타워 로비 카운터 왼쪽). 있으면 쉬는 캐릭터가 가끔 거기 가서 커피를 내리고(`facing` 쪽을 보고
   * 잠시 선다), 잔을 들고 탕비실로 돌아와 홀짝 마신다. 한 번에 한 사람(탕비실 예약을 같이 쓴다). 없으면 커피 동작을 하지 않는다.
   */
  coffeeSpot?: { tx: number; ty: number; facing: 'left' | 'right' };
  /**
   * 토의 회의실. 모든 풍경이 하나씩 둔다(`meetingRoomAt`). 미지정이면(구 테스트 픽스처) 토의 참가자는
   * 제자리에서 말풍선만 띄운다.
   */
  meetingRoom?: MeetingRoom;
  /**
   * 층 띠(타일 줄 범위). 저장소 타워처럼 맵 하나에 층을 쌓은 경우에만 있다. 다른 층으로 가는 이동은 엘리베이터(`elevator`)를
   * 타고, 엘리베이터가 없거나 꺼져 있으면(동작 줄이기) 순간이동한다. 탕비실 넘침 자리는 탕비실과 같은 층에서만 고른다.
   */
  floorBands?: readonly { y: number; h: number }[];
  /**
   * 엘리베이터(층 띠가 있을 때만). 승강로 칸 x(`tx`)와 층 띠 순번별 문 줄(`doorRows[i]` = i번 띠에서 칸이 서는 타일 y — 그
   * 칸과 그 왼쪽 칸은 걸을 수 있어야 한다), 처음 칸이 서 있는 띠(`home`).
   */
  elevator?: { tx: number; doorRows: readonly number[]; home: number };
}

/** 회의실 의자 하나. 캐릭터가 서는(앉는) 타일과 테이블 쪽을 보는 방향. */
export interface MeetingSeat {
  tx: number;
  ty: number;
  facing: 'down' | 'left' | 'right';
  /** 착석 발 내림 px(DeskSlot.sinkPx와 같다). 있으면 방향과 무관하게 쓴다. */
  sinkPx?: number;
}

/** 토의 회의실: 바닥 사각형 + 의자(0번 = 사회자 자리, 나머지 = 토론자 순서). */
export interface MeetingRoom {
  rect: TileRect;
  seats: readonly MeetingSeat[];
}

/** 회의실 의자 상한 = 토의 인원 상한(사회자 포함 5명). */
export const MEETING_MAX_SEATS = 5;

/** 타일 좌표계 사각형(폭/높이는 타일 단위). */
export interface TileRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// F=Floor, W=Wall, D=DeskTop, R=Rug, P=Plant, C=Counter, T=Table, B=BossDesk, M=MeetingFloor 로 읽기 쉽게
// 구성 후 숫자로 변환. 씬(scenes/*)들도 자기 GRID를 이 함수로 읽는다 —
// 의미 타일(Tile) 계약은 씬 전체가 공유하고, 각 칸을 무엇으로 *그릴지*만
// 씬이 정한다(scenes/sceneTypes.ts의 TileDrawFn).
export const L = (row: string): Tile[] =>
  [...row].map(
    (ch) =>
      ({
        F: Tile.Floor,
        W: Tile.Wall,
        D: Tile.DeskTop,
        R: Tile.Rug,
        P: Tile.Plant,
        C: Tile.Counter,
        T: Tile.Table,
        B: Tile.BossDesk,
        M: Tile.MeetingFloor,
      })[ch] ?? Tile.Floor,
  );

// 위쪽: 데스크 2행 x 4쌍 = 8개. 가운데 왼쪽(tx3..7, ty7..9): 회의실 — 바닥 마감(M) 위
// 3칸 테이블(T). 줄서기 레인(ty8, tx9..16)과 탕비실 사이를 비켜 앉힌다. 아래쪽(ty=10..12):
// 탕비실(휴게 공간) — 러그 라운지 + 테이블 + 카운터(하단 벽 쪽) + 화분 장식.
const GRID: Tile[][] = [
  L('WWWWWWWWWWWWWWWWWWWW'), // ty0
  L('WFFFFFFFFFFFFFFFFFFW'), // ty1
  L('WFDDFFDDFFDDFFDDFFFW'), // ty2 - 데스크 상판 행 1
  L('WFFFFFFFFFFFFFFFFFFW'), // ty3 - 의자(seat) 행 1
  L('WFFFFFFFFFFFFFFFFFFW'), // ty4
  L('WFDDFFDDFFDDFFDDFFFW'), // ty5 - 데스크 상판 행 2
  L('WFFFFFFFFFFFFFFFFFFW'), // ty6 - 의자(seat) 행 2
  L('WFFMMMMMFFFFFFFFFBFW'), // ty7  - 회의실 북쪽 의자 행 + 보스 책상 상단(tx17) — 우측 벽에서 한 칸(tx18) 띄움
  L('WFFMTTTMFFFFFFFFFBFW'), // ty8  - 회의 테이블(tx4..6) + 양 끝 의자 + 보스 책상 하단(tx17) + 줄서기 레인
  L('WFPMMMMMFFFFFFFFFPFW'), // ty9  - 회의실 남쪽 + 탕비실 진입부 + 화분(모서리)
  L('WFRRRRRRRRRRRRRRRRFW'), // ty10 - 러그 라운지
  L('WFRRRRRRRTTRRRRRRRFW'), // ty11 - 러그 라운지 + 테이블(2칸)
  L('WFFCCCCCCFFFFFFFFFFW'), // ty12 - 카운터(하단 벽 쪽)
  L('WWWWWWWWWWWWWWWWWWWW'), // ty13
];

/** GRID의 BossDesk 셀들을 감싸는 사각형 — deriveDesks처럼 지오메트리의
 * 소스는 GRID 하나. 책상을 옮기면 히트영역·표지판·줄 슬롯이 함께 따라온다. */
function deriveBossDeskRect(grid: Tile[][]): TileRect {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let ty = 0; ty < grid.length; ty++) {
    for (let tx = 0; tx < grid[ty].length; tx++) {
      if (grid[ty][tx] !== Tile.BossDesk) continue;
      minX = Math.min(minX, tx);
      minY = Math.min(minY, ty);
      maxX = Math.max(maxX, tx);
      maxY = Math.max(maxY, ty);
    }
  }
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

const QUEUE_MAX_SLOTS = 8;

/**
 * 줄서기 슬롯(슬롯 0 = 맨 앞) — 보스 책상 하단 행을 따라 옆으로 늘어선다.
 * 책상이 맵 오른쪽 절반에 있으면 서쪽으로, 왼쪽 절반이면 동쪽으로 뻗는다
 * (씬마다 보스 자리가 달라 방향을 고정할 수 없다).
 */
function deriveQueueSlots(rect: TileRect, mapWidth: number): { tx: number; ty: number }[] {
  const westward = rect.x >= mapWidth / 2;
  const ty = rect.y + rect.h - 1;
  const startX = westward ? rect.x - 1 : rect.x + rect.w;
  return Array.from({ length: QUEUE_MAX_SLOTS }, (_, i) => ({
    tx: westward ? startX - i : startX + i,
    ty,
  }));
}

// 데스크 상판(ty=2,5)의 각 DeskTop 쌍마다 그 *위* 타일을 seat으로 생성 —
// 캐릭터가 책상 뒤(북쪽)에 앉아 정면이 보이고, 랩탑은 뒷면이 보인다.
export function deriveDesks(grid: readonly (readonly Tile[])[]): DeskSlot[] {
  const desks: DeskSlot[] = [];
  let idx = 0;
  for (let ty = 0; ty < grid.length; ty++) {
    for (let tx = 0; tx < grid[ty].length; tx++) {
      // 데스크 쌍의 왼쪽 타일에서만 슬롯 생성 (오른쪽은 짝)
      if (grid[ty][tx] === Tile.DeskTop && grid[ty][tx - 1] !== Tile.DeskTop) {
        desks.push({ index: idx++, seat: { tx, ty: ty - 1 }, facing: 'down' });
      }
    }
  }
  return desks;
}

/**
 * 문자 GRID + 휴게 사각형 → 완성된 OfficeMap. 좌석/보스 책상/줄 슬롯은 전부
 * GRID에서 유도되므로, 씬은 레이아웃 문자열과 라운지 위치만 정하면 된다.
 * 오피스 맵도 이 함수로 만든다(씬 3종이 같은 기계를 쓴다는 보증).
 */
export function buildSceneMap(grid: Tile[][], breakRoom: TileRect): OfficeMap {
  const width = grid[0].length;
  const bossDesk = deriveBossDeskRect(grid);
  return {
    width,
    height: grid.length,
    tiles: grid,
    desks: deriveDesks(grid),
    breakRoom,
    bossDesk,
    queueSlots: deriveQueueSlots(bossDesk, width),
  };
}

/**
 * 5×3 회의실의 표준 배치. GRID에는 같은 자리에 `MMMMM / MTTTM / MMMMM`을 그린다.
 * 0번(사회자)은 테이블 서쪽 끝에서 동쪽을 보고, 토론자는 북쪽 세 자리(정면이 보이게 아래를 본다 —
 * 책상 좌석과 같은 구도) 다음 동쪽 끝 순서다. 남쪽 줄은 비워 등만 보이는 자리를 피한다.
 */
export function meetingRoomAt(x: number, y: number): MeetingRoom {
  return {
    rect: { x, y, w: 5, h: 3 },
    seats: [
      { tx: x, ty: y + 1, facing: 'right' },
      { tx: x + 1, ty: y, facing: 'down' },
      { tx: x + 2, ty: y, facing: 'down' },
      { tx: x + 3, ty: y, facing: 'down' },
      { tx: x + 4, ty: y + 1, facing: 'left' },
    ],
  };
}

export const OFFICE_MAP: OfficeMap = {
  ...buildSceneMap(GRID, { x: 11, y: 10, w: 5, h: 2 }),
  meetingRoom: meetingRoomAt(3, 7),
};

/** 휴게 공간(탕비실) 내부의 걸을 수 있는 러그 라운지 사각형(타일 좌표).
 * `map.breakRoom`이 없는 맵(구 테스트 픽스처)의 폴백 겸 오피스 씬의 값. */
export const BREAK_ROOM_RECT: TileRect = OFFICE_MAP.breakRoom!;

/** 보스 책상 타일 영역(우측 벽을 등진 세로 1×2). 렌더링·히트영역·표지판 위치의 단일 출처. */
export const BOSS_DESK_RECT: TileRect = OFFICE_MAP.bossDesk!;

/** 줄서기 슬롯(슬롯 0 = 맨 앞) — 책상 하단 행을 따라 서쪽으로 늘어선다. */
export const QUEUE_SLOTS: readonly { tx: number; ty: number }[] = OFFICE_MAP.queueSlots!;

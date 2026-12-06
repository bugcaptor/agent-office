// src/renderer/office/tower/art/towerPaint.ts
//
// 사이드뷰 타워 그리기: 건물 단면(벽돌 외벽, 층마다 벽지·창·천장등·가구, 오른쪽 엘리베이터 승강로), 옥상, 바깥(하늘·도시·
// 길·나무·땅속). 맵 계약(`towerLayout`)의 좌석·회의실·로비·랙 칸에 맞춰 부품(`TowerArt`)을 놓는다. 상호작용(간판·랙·책상
// 누르기)과 카메라는 `TowerScene`이 맡는다.
//
// 좌표: 월드 px(타일 16). 그림 1px = 월드 0.5px(`ART_DENSITY`) — 부품 크기는 `art.size`(월드 px), 놓는 자리는 그림 px 격자. 층 띠 위 끝 y0, 바닥선 yB(= 캐릭터 발). 띠 맨 위 6px은 위층 바닥(나무 마루·돌 슬래브) 단면이다.
// 안쪽은 x 16..288, 엘리베이터 승강로는 x 288..304, 외벽은 양 끝 16px.
//
// 방 불빛: 저장소 층은 일하는 사람이 없으면 어둡다(`setRoomLit`). 그림자 색은 시간대(`TimeOfDay`)마다 다르고 스프라이트 색조를
// 곱해 바꾼다 — 층 뒷면은 한 장으로 구워 두고(`cacheAsTexture`) 불빛이 바뀔 때만 다시 굽는다.
import { Container, Graphics, Sprite } from "pixi.js";
import { TILE_SIZE } from "../../map/mapData";
import {
  ELEVATOR_TX,
  LOBBY_ID,
  LOUNGE,
  MEETING_SEATS_X,
  RECEPTION,
  type TowerFloor,
  type TowerLayout,
} from "../towerLayout";
import { ART_DENSITY, SKY, WALL_TINT, mixColor, repoWallTint, snapArt, type TimeOfDay, type TowerArt, type TowerArtName } from "./towerArt";

const S = TILE_SIZE;
/** 띠 맨 위 바닥 단면 두께. */
export const SLAB_PX = 6;
/** 안내 데스크 그림 위쪽 소품(서류·종) 높이(월드 px) — 상판은 그 아래. 휴가 팻말이 상판 위에 선다. */
export const RECEPTION_PROPS_PX = 3;
/** 아치 창(`window_arch`) 바깥 반지름 = 아치 중심 높이(그림 px, 그림 위 끝에서). */
const ARCH_R = 22;
/** 해·달 가운데 높이(월드 px, 맵 위 끝 위로). 옥상 장식(최고 약 38) 위, 멀리서 맞춘 보기에 들어오는 높이. */
const ROOF_ORB_Y = 96;
/** 옥상 물건 바닥 높이(월드 px, 맵 위 끝 위로). 난간(높이 8) 뒤에 발 2px만 숨는다. */
const ROOF_BASE = 6;
/** 바깥 그림이 건물 양옆으로 뻗는 폭. */
const OUT_PAD = 1600;
const IN_X0 = S;
const IN_X1 = ELEVATOR_TX * S;
const SHAFT_X = ELEVATOR_TX * S;

/** 그림 px 격자에 맞춘 원(가로 줄마다 사각형). Graphics 원은 기기 px로 래스터돼 그림 격자보다 잘다. */
export function pixelDisc(g: Graphics, cx: number, cy: number, r: number, color: number): void {
  const px = 1 / ART_DENSITY;
  const n = Math.round(r * ART_DENSITY);
  for (let i = -n; i < n; i++) {
    const yc = (i + 0.5) * px;
    const half = Math.round(Math.sqrt(Math.max(0, r * r - yc * yc)) * ART_DENSITY) * px;
    if (half > 0) g.rect(snapArt(cx) - half, snapArt(cy) + i * px, half * 2, px).fill(color);
  }
}

/** 색 곱하기(색조). */
export function mulColor(a: number, b: number): number {
  const ch = (s: number) => Math.round((((a >> s) & 255) * ((b >> s) & 255)) / 255);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** 방 안 그림자 색: 불 켜진 방 / 꺼진 방. */
const ROOM_SHADE: Record<TimeOfDay, { lit: number; dark: number }> = {
  day: { lit: 0xffffff, dark: 0x9ca2b6 },
  dusk: { lit: 0xfff2ea, dark: 0x9a90ac },
  night: { lit: 0xfff6e6, dark: 0x464e70 },
  crt: { lit: 0x9cf0b0, dark: 0x2c5a3a },
};

/** 천장등 빛 원뿔 진하기. */
const CONE_ALPHA: Record<TimeOfDay, number> = { day: 0.07, dusk: 0.1, night: 0.16, crt: 0.12 };
const CONE_COLOR = 0xffe7a8;

interface Shaded {
  s: Sprite;
  base: number;
}

export interface FloorPaint {
  floor: TowerFloor;
  /** 층 뒷면(벽·창·장식·천장등). 구워 둔다. */
  back: Container;
  /** 캐릭터와 겹쳐 정렬되는 앞 물건(책상·탁자·안내 데스크). zIndex를 이미 정했다. */
  front: Sprite[];
  /** 책상 인덱스 → 노트북(빈 책상은 닫힌 노트북). */
  laptops: Map<number, Sprite>;
  /** 로비 에스프레소 머신 위 김 두 가닥(누가 커피를 내릴 때만 그린다 — `renderable`, 화면 밖 숨기기는 `visible`을 쓴다). */
  steam: Sprite[];
  shaded: Shaded[];
  lamps: Sprite[];
  cones: Graphics;
  lit: boolean | null;
  working: boolean | null;
}

export interface TowerPaint {
  outside: Container;
  floors: FloorPaint[];
}

export function roomShade(time: TimeOfDay, lit: boolean): number {
  return lit ? ROOM_SHADE[time].lit : ROOM_SHADE[time].dark;
}

/** 시간대 하늘 색(위·아래 섞기, t=0 아래 → 1 위). */
export function skyAt(time: TimeOfDay, t: number): number {
  const sky = SKY[time];
  return mixColor(sky.bottom, sky.top, Math.max(0, Math.min(1, t)));
}

function floorWallTint(f: TowerFloor): number {
  if (f.kind === "repo") return repoWallTint(f.repo?.key ?? f.id);
  if (f.kind === "lobby") return WALL_TINT.lobby;
  if (f.kind === "meeting") return WALL_TINT.meeting;
  return WALL_TINT.server;
}

/** 저장소 층 책상이 넉넉한가(4개) — 장식을 둘 자리. */
function roomy(f: TowerFloor): boolean {
  return f.desks.length <= 4;
}

export function paintTower(art: TowerArt, layout: TowerLayout, time: TimeOfDay): TowerPaint {
  const floors = layout.floors;
  const lobby = floors.find((f) => f.id === LOBBY_ID);
  const ground = lobby ? (lobby.y + lobby.h) * S : layout.map.height * S;
  const outside = paintOutside(art, layout, time, ground);
  const paints = floors.map((f, i) => paintFloor(art, layout, f, i, time, ground));
  return { outside, floors: paints };
}

// ── 바깥 ───────────────────────────────────────────────────────────

function paintOutside(art: TowerArt, layout: TowerLayout, time: TimeOfDay, ground: number): Container {
  const root = new Container();
  const sky = SKY[time];
  const W = layout.map.width * S;
  const bottom = layout.map.height * S;
  const x0 = -OUT_PAD;
  const x1 = W + OUT_PAD;
  const g = new Graphics();
  // 하늘: 위는 한 색, 땅 위 700px 동안 계단식으로 섞는다(픽셀아트 띠).
  const gradTop = Math.min(-200, ground - 900);
  g.rect(x0, gradTop - 4000, x1 - x0, 4000).fill(sky.top);
  const steps = 14;
  const band = Math.ceil((ground - gradTop) / steps);
  const bandColor = (i: number) => skyAt(time, 1 - (i + 0.5) / steps);
  for (let i = 0; i < steps; i++) g.rect(x0, gradTop + i * band, x1 - x0, band + 1).fill(bandColor(i));
  /** 그 높이 하늘 띠 색(달 그림자를 하늘과 같은 색으로). */
  const skyColorAt = (y: number) => (y < gradTop ? sky.top : bandColor(Math.min(steps - 1, Math.floor((y - gradTop) / band))));
  // 해·달은 건물 오른쪽 위(옥상 위로 보이는 높이). 그림 px 격자의 원.
  const orbX = W + 112;
  const orbY = -ROOF_ORB_Y;
  const halo = new Graphics();
  if (sky.stars) {
    let seed = 1337;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const starColor = time === "crt" ? 0x8dffb0 : 0xfff8e8;
    const px = 1 / ART_DENSITY;
    for (let i = 0; i < 260; i++) {
      // 그림 px 격자에: 대부분 1점, 가끔 2×2, 드물게 십자(밝은 별). 밝기는 세 단계.
      const x = snapArt(x0 + rnd() * (x1 - x0));
      const y = snapArt(gradTop - 300 + rnd() * (ground - 80 - gradTop + 300));
      const kind = rnd();
      const alpha = [0.45, 0.7, 1][Math.floor(rnd() * 3)];
      if (Math.abs(x - orbX) < 16 && Math.abs(y - orbY) < 16) continue;
      if (kind < 0.8) g.rect(x, y, px, px).fill({ color: starColor, alpha });
      else if (kind < 0.95) g.rect(x, y, 2 * px, 2 * px).fill({ color: starColor, alpha });
      else {
        g.rect(x - px, y, 3 * px, px).fill({ color: starColor, alpha: 1 });
        g.rect(x, y - px, px, 3 * px).fill({ color: starColor, alpha: 1 });
      }
    }
    // 초승달: 밝은 원에 하늘색 원을 오른쪽 위로 비켜 덮는다.
    pixelDisc(g, orbX, orbY, 9, time === "crt" ? 0xb8ffc8 : 0xfff4d0);
    pixelDisc(g, orbX + 4, orbY - 3, 8, skyColorAt(orbY));
  } else if (time === "day") {
    // 해: 옅은 둘레(반투명 원) + 밝은 원 + 왼쪽 위 빛.
    pixelDisc(halo, orbX, orbY, 14, 0xfff6c8);
    halo.alpha = 0.35;
    pixelDisc(g, orbX, orbY, 10, 0xffe58a);
    pixelDisc(g, orbX - 1, orbY - 1, 8, 0xfff1a8);
    pixelDisc(g, orbX - 3, orbY - 3, 3, 0xfffbe0);
  } else if (time === "dusk") {
    // 노을 해: 지평선 쪽 띠 색에 묻히는 큰 주황 원(아래는 먼 도시가 가린다).
    pixelDisc(g, orbX, ground - 40, 16, 0xffb07a);
    pixelDisc(g, orbX - 1, ground - 41, 13, 0xffcc96);
  }
  // 땅속.
  g.rect(x0, ground, x1 - x0, bottom - ground + 4000).fill(mulColor(0x5a3a28, sky.shade));
  root.addChild(g, halo);
  const shade = sky.shade;
  const far = mulColor(shade, time === "day" ? 0xe6eef8 : 0xc8d0e0);
  // 먼 도시와 풀숲.
  art.fill(root, "skyline", x0, ground - 4 - art.size("skyline").h, x1 - x0, art.size("skyline").h, far);
  art.fill(root, "grass", x0, ground - art.size("grass").h, x1 - x0, art.size("grass").h, shade);
  art.fill(root, "sidewalk", x0, ground, x1 - x0, art.size("sidewalk").h, shade);
  art.fill(root, "soil", x0, ground + art.size("sidewalk").h, x1 - x0, bottom - ground + 300, mulColor(shade, 0xd8d0c8));
  // 길가 나무·가로등·덤불(건물 양옆).
  const props: [TowerArtName, number][] = [
    ["street_lamp", -18], ["bush", -44], ["tree", -84], ["bush", -128], ["tree", -170], ["street_lamp", -220], ["bush", -262],
    ["street_lamp", W + 18], ["tree", W + 62], ["bush", W + 104], ["tree", W + 148], ["bush", W + 190], ["street_lamp", W + 230],
  ];
  for (const [name, cx] of props) art.stand(name, cx, ground, root, shade);
  // 해가 지면 가로등이 켜진다: 유리(그림 x 4..11, y 7..15)를 색조 없이 다시 칠하고 둘레에 옅은 빛.
  if (time !== "day") {
    const glow = new Graphics();
    const glowIn = new Graphics();
    const glass = new Graphics();
    const lamp = art.size("street_lamp");
    const px = 1 / ART_DENSITY;
    const lit = time === "crt" ? [0xd8ffe0, 0x8dffb0] : [0xfff0b0, 0xf0c040];
    for (const [name, cx] of props) {
      if (name !== "street_lamp") continue;
      const left = snapArt(cx - lamp.w / 2);
      const top = snapArt(ground - lamp.h);
      pixelDisc(glow, left + 8 * px, top + 11 * px, 10, lit[0]);
      pixelDisc(glowIn, left + 8 * px, top + 11 * px, 6, lit[0]);
      glass.rect(left + 4 * px, top + 7 * px, 8 * px, 6 * px).fill(lit[0]);
      glass.rect(left + 4 * px, top + 13 * px, 8 * px, 3 * px).fill(lit[1]);
    }
    // 빛 둘레는 두 단(바깥 옅게·안쪽 한 겹 더) — 픽셀아트 계단 빛.
    glow.alpha = time === "dusk" ? 0.06 : 0.1;
    glowIn.alpha = time === "dusk" ? 0.08 : 0.14;
    root.addChild(glow, glowIn, glass);
  }
  return root;
}

// ── 층 ─────────────────────────────────────────────────────────────

function paintFloor(art: TowerArt, layout: TowerLayout, f: TowerFloor, index: number, time: TimeOfDay, ground: number): FloorPaint {
  const back = new Container();
  const y0 = f.y * S;
  const yB = (f.y + f.h) * S;
  const fp: FloorPaint = { floor: f, back, front: [], laptops: new Map(), steam: [], shaded: [], lamps: [], cones: new Graphics(), lit: null, working: null };
  const exterior = SKY[time].shade;
  const underground = y0 >= ground;
  const room = (name: TowerArtName, cx: number, bottom: number, tint = 0xffffff) => {
    const s = art.stand(name, cx, bottom, back);
    fp.shaded.push({ s, base: tint });
    return s;
  };
  const roomTop = (name: TowerArtName, cx: number, top: number) => room(name, cx, top + art.size(name).h);
  const fillRoom = (name: TowerArtName, x: number, y: number, w: number, h: number, tint = 0xffffff) => {
    const start = back.children.length;
    art.fill(back, name, x, y, w, h);
    for (const c of back.children.slice(start)) fp.shaded.push({ s: c as Sprite, base: tint });
  };

  // 벽지·걸레받이.
  fillRoom("wallpaper", IN_X0, y0 + SLAB_PX, IN_X1 - IN_X0, yB - y0 - SLAB_PX, floorWallTint(f));
  fillRoom("baseboard", IN_X0, yB - art.size("baseboard").h, IN_X1 - IN_X0, art.size("baseboard").h, f.kind === "server" ? 0x8a8f9c : 0xffffff);

  // 창(유리는 하늘색).
  const glass = new Graphics();
  back.addChild(glass);
  const windowAt = (name: "window" | "window_arch", cx: number, top: number) => {
    const { w, h } = art.size(name);
    const x = snapArt(cx - w / 2);
    const t = Math.max(0, Math.min(1, (ground - top) / 900 + 0.2));
    if (name === "window_arch") {
      // 아치 부분은 그림 px 줄마다 원 폭으로(틀 가운데까지 — 틀이 가장자리를 덮고, 틀 밖 벽에는 하늘이 새지 않는다).
      const D = ART_DENSITY;
      const r = ARCH_R - 2.5;
      for (let j = 0; j < ARCH_R; j++) {
        const dy = j + 0.5 - ARCH_R;
        const hw = Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy)));
        if (hw > 0) glass.rect(x + w / 2 - hw / D, top + j / D, (2 * hw) / D, 1 / D).fill(skyAt(time, t));
      }
      glass.rect(x + 2, top + ARCH_R / D, w - 4, h - 2 - ARCH_R / D).fill(skyAt(time, t));
    } else glass.rect(x + 2, top + 2, w - 4, h - 4).fill(skyAt(time, t));
    glass.rect(x + 4, top + 4, 2, h - 9).fill({ color: 0xffffff, alpha: time === "day" ? 0.35 : 0.12 });
    room(name, cx, top + h);
  };

  const lampXs: number[] = [];
  let espressoTop: { cx: number; top: number } | null = null;
  if (f.kind === "repo") {
    const xs = f.desks.map((d) => d.seat.tx * S + S / 2);
    windowAt("window", 112, y0 + 10);
    windowAt("window", 208, y0 + 10);
    roomTop("clock", 160, y0 + 12);
    if (roomy(f)) {
      room("bookshelf", 40, yB);
      room("plant_small", 60, yB);
      room("plant_tall", 256, yB);
      room("cooler", 275, yB);
      roomTop("picture", 256, y0 + 11);
      lampXs.push(...xs);
    } else lampXs.push(72, 136, 200, 264);
  } else if (f.kind === "meeting") {
    windowAt("window", 52, y0 + 10);
    windowAt("window", 236, y0 + 10);
    roomTop("whiteboard", 136, y0 + 9);
    room("bookshelf", 272, yB);
    room("fern", 204, yB);
    room("plant_small", 28, yB);
    lampXs.push(104, 168);
  } else if (f.kind === "lobby") {
    // 카페 로비: 창가 탁자(공용 좌석), 카운터(보스 자리) 위 에스프레소 머신·벽 칠판 메뉴판, 라운지 소파 위 컵 선반.
    const counterX = RECEPTION.x * S + (RECEPTION.w * S) / 2;
    windowAt("window_arch", 120, y0 + 12);
    windowAt("window_arch", 200, y0 + 12);
    roomTop("menu_board", counterX, y0 + 11);
    roomTop("cup_shelf", LOUNGE.x * S + 42, y0 + 21);
    room("doormat", 26, yB);
    room("sofa", LOUNGE.x * S + 42, yB);
    room("coffee_table", LOUNGE.x * S + 42, yB);
    room("floor_lamp", LOUNGE.x * S + 74, yB);
    room("coat_rack", LOUNGE.x * S + 88, yB);
    room("fern", 226, yB);
    // 머신은 카운터 상판 위 왼쪽(아랫단은 카운터 앞판이 가린다). 휴가 팻말은 가운데에 선다.
    const counter = art.size("reception");
    const machine = room("espresso", counterX - counter.w / 2 + 10, yB - counter.h + RECEPTION_PROPS_PX + 1);
    espressoTop = { cx: machine.x + art.size("espresso").w / 2, top: machine.y };
    lampXs.push(96, 160);
  } else {
    // 냉매 관은 천장에서 내려와 에어컨 왼쪽 옆구리로 들어간다(관 오른쪽 끝 1px이 에어컨 밑에). 통풍구는 간판 아래 벽.
    const ac = art.size("wall_ac");
    const acX = 266 - ac.w / 2;
    roomTop("pipe", acX + 0.5 - art.size("pipe").w / 2, y0 + SLAB_PX);
    roomTop("wall_ac", 266, y0 + 12);
    roomTop("vent", 38, y0 + 22);
    lampXs.push(96, 192);
  }
  // 천장등과 빛 원뿔.
  back.addChild(fp.cones);
  for (const x of lampXs) {
    const s = art.sprite("lamp_off", x - art.size("lamp_off").w / 2, y0 + SLAB_PX, back);
    fp.lamps.push(s);
    const ly = y0 + SLAB_PX + art.size("lamp_off").h - 1;
    fp.cones.poly([x - 3, ly, x + 3, ly, x + 17, yB, x - 17, yB]).fill({ color: CONE_COLOR, alpha: CONE_ALPHA[time] });
  }

  // 위층 바닥 단면(맨 위 층은 옥상 슬래브, 로비·서버실 바닥은 돌).
  const above = index > 0 ? layout.floors[index - 1] : null;
  const strip: TowerArtName = above && above.kind !== "server" && above.kind !== "lobby" ? "floor_planks" : "slab";
  art.fill(back, strip, IN_X0, y0, IN_X1 - IN_X0 + S, SLAB_PX, exterior === 0xffffff ? undefined : mixColor(exterior, 0xffffff, 0.5));
  // 승강로.
  art.fill(back, "shaft", SHAFT_X, y0 + (index === 0 ? 0 : 0), S, yB - y0, mulColor(0xd0d4dc, mixColor(exterior, 0xffffff, 0.4)));
  // 층 승강로 입구(인방·층 표시등·문설주, 왼쪽 벽에 호출 버튼 판) — 오른쪽 끝이 승강로 오른쪽 끝에 맞는다.
  const landing = art.size("landing");
  fp.shaded.push({ s: art.sprite("landing", SHAFT_X + S - landing.w, yB - landing.h, back), base: 0xffffff });
  // 외벽.
  const brick = underground ? mulColor(exterior, 0x9a9aa6) : exterior;
  art.fill(back, "brick", 0, y0, S, yB - y0, brick);
  art.fill(back, "brick", IN_X1 + S, y0, S, yB - y0, brick);
  if (f.kind === "lobby") {
    art.stand("door", 14, yB, back, exterior);
    // 카페 바깥: 문 위 줄무늬 차양, 길가 칠판 입간판.
    art.stand("awning", 14, yB - art.size("door").h - 0.5, back, exterior);
    art.stand("aboard", -28, yB, back, exterior);
  }
  if (index === 0) paintRoof(art, back, layout, exterior, time);
  if (index === layout.floors.length - 1) {
    // 기초.
    const fy = yB;
    art.fill(back, "slab", 0, fy, layout.map.width * S, SLAB_PX, mulColor(exterior, 0xb0b0b8));
    // 슬래브 아래 기초 벽: 외벽 벽돌을 땅속 쪽으로 더 어둡게(민 회색 판 대신 — 건물이 땅에 박힌 느낌).
    art.fill(back, "brick", 0, fy + SLAB_PX, layout.map.width * S, S - SLAB_PX, mulColor(exterior, 0x6e6a74));
  }

  // 앞 물건.
  const front = (name: TowerArtName, cx: number, bottom: number, z: number): Sprite => {
    const s = art.stand(name, cx, bottom);
    s.zIndex = z;
    fp.front.push(s);
    fp.shaded.push({ s, base: 0xffffff });
    return s;
  };
  // 로비 공용 좌석은 카페 탁자(깅엄 식탁보·커피 잔), 저장소 층은 사무 책상. 탁자 높이는 책상과 같다(트로피·노트북 자리).
  const cafe = f.kind === "lobby";
  const table: TowerArtName = cafe ? "cafe_table" : "desk";
  for (const d of f.desks) {
    const cx = d.seat.tx * S + S / 2;
    front(cafe ? "cafe_chair" : "chair", cx, yB, yB - 10);
    front(table, cx, yB, yB - 1);
    const top = yB - art.size(table).h;
    if (cafe) front("cafe_cup", cx - 8, top, yB - 0.5);
    const lap = front("laptop_closed", cx + 8, top, yB - 0.5);
    fp.laptops.set(d.index, lap);
  }
  if (f.kind === "meeting") {
    MEETING_SEATS_X.forEach((tx, i) => {
      if (i === 0 || i === MEETING_SEATS_X.length - 1) return;
      front("chair_meeting", tx * S + S / 2, yB, yB - 10);
    });
    front("meeting_table", (MEETING_SEATS_X[0] + MEETING_SEATS_X.length / 2) * S, yB, yB - 1);
  }
  if (f.kind === "lobby") front("reception", RECEPTION.x * S + (RECEPTION.w * S) / 2, yB, yB - 1);
  if (espressoTop) {
    // 머신 위 김: 캐릭터보다 뒤(머신 앞에 선 사람이 가린다), 그림은 머신 윗판 위로 피어오른다.
    for (const dx of [-4, 4]) {
      const steam = front("steam_a", espressoTop.cx + dx, espressoTop.top + 1, yB - 12);
      steam.alpha = 0.9;
      steam.renderable = false;
      fp.steam.push(steam);
    }
  }
  return fp;
}

function paintRoof(art: TowerArt, back: Container, layout: TowerLayout, shade: number, time: TimeOfDay): void {
  const W = layout.map.width * S;
  // 물건 바닥은 난간 위 끝보다 2px 아래(발만 난간 뒤에 숨는다).
  art.stand("water_tank", 58, -ROOF_BASE, back, shade);
  art.stand("vent", 150, -ROOF_BASE, back, shade);
  art.stand("condenser", 200, -ROOF_BASE, back, shade);
  const antenna = art.stand("antenna", 270, -ROOF_BASE, back, shade);
  // 해가 지면 항공등(그림 x 5..8, y 1..3)을 색조 없이 다시 칠하고 둘레에 옅은 빨간 빛 — 색조 곱하기로 어둡게 남지 않게.
  if (time !== "day") {
    const px = 1 / ART_DENSITY;
    const lit = time === "crt" ? [0xd8ffe0, 0x8dffb0] : [0xff8a70, 0xe0604e];
    const cx = antenna.x + 7 * px, cy = antenna.y + 2.5 * px;
    const glow = new Graphics();
    pixelDisc(glow, cx, cy, 4, lit[1]);
    glow.alpha = time === "dusk" ? 0.12 : 0.2;
    const lamp = new Graphics();
    lamp.rect(antenna.x + 5 * px, antenna.y + 1 * px, 4 * px, 1 * px).fill(lit[0]);
    lamp.rect(antenna.x + 5 * px, antenna.y + 2 * px, 4 * px, 2 * px).fill(lit[1]);
    back.addChild(glow, lamp);
  }
  art.fill(back, "parapet", 0, -art.size("parapet").h, W, art.size("parapet").h, shade);
}

/** 방 불빛을 바꾼다(그림자 색·천장등·빛 원뿔). 바뀌었으면 true — 구운 뒷면을 다시 구워야 한다. */
export function setRoomLit(art: TowerArt, fp: FloorPaint, time: TimeOfDay, lit: boolean, working: boolean): boolean {
  if (fp.lit === lit && fp.working === working) return false;
  fp.lit = lit;
  fp.working = working;
  const shade = roomShade(time, lit);
  for (const { s, base } of fp.shaded) s.tint = mulColor(base, shade);
  for (const l of fp.lamps) {
    l.texture = art.texture(lit ? "lamp_on" : "lamp_off");
    l.tint = lit ? (time === "crt" ? 0xb0ffc0 : 0xffffff) : shade;
  }
  fp.cones.visible = lit && working;
  return true;
}

/** 책상 노트북: 앉은 사람이 있으면 열고(일하는 층이면 화면이 켜진다), 비면 닫는다. */
export function setLaptop(art: TowerArt, fp: FloorPaint, deskIndex: number, open: boolean, on: boolean): void {
  const s = fp.laptops.get(deskIndex);
  if (!s) return;
  const name: TowerArtName = open ? (on ? "laptop_on" : "laptop") : "laptop_closed";
  const tex = art.texture(name);
  if (s.texture === tex) return;
  const bottom = s.y + s.height;
  const cx = s.x + s.width / 2;
  s.texture = tex;
  const { w, h } = art.size(name);
  s.position.set(snapArt(cx - w / 2), snapArt(bottom - h));
}

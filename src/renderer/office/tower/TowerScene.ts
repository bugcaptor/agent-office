// src/renderer/office/tower/TowerScene.ts
//
// 저장소 타워 Pixi 씬. 층 하나가 저장소 하나인 세로 건물을 맵 하나(`towerLayout.buildTower`)로 그리고, 캐릭터는 사무실과
// 같은 `OfficeWorld`가 세운다(책상 배정만 저장소 단위로 바꿔 낀다). 데이터와 동작은 `TowerHost`로만 받는다 — 스토어·
// Tauri API·i18n 전역을 부르지 않는다(웹이 같은 모듈을 쓴다).
//
// 그리는 것: 층 띠(사무실 타일 그리기, 풍경과 무관하게 기본 외관), 층 간판(저장소 이름)·창문 불빛, 엘리베이터 칸, 지하 서버
// 랙(누르면 저장소 점검), 로비 보스 책상(누르면 휴가, 휴가 팻말)·줄·탕비실·공용 책상, 회의실(토의 연출·회의록 보드 자리),
// 수상자 트로피.
// 조작: 간판 누르기 → 저장소 상세, 간판 끌기 → 층 순서, 쉬는 캐릭터를 층으로 끌기 → 그 캐릭터로 시작, 빈 책상 누르기 →
// 쉬는 캐릭터 고르기, 휠·빈 곳 끌기 → 세로로 굴리기, Ctrl/⌘+휠(트랙패드 오므리기)·확대 단추 → 배율.
// 카메라(`towerCamera`): 처음에는 로비와 일하는 층이 보이게 맞추고(사람이 카메라를 만지기 전까지 잠깐 따라 맞춘다), 화면 밖 층은
// 그리지 않는다(층마다 구운 바닥과 그 층 물건의 visible). 배율이 1보다 작으면 멀리 보기 — 타일 대신 층마다 얇은 띠(간판 이름·
// 불빛·사람 점, 답 대기 깜박임)를 화면 px로 그리고, 띠를 누르면 그 층 상세를 열며 그 층으로 들어간다.
// 층 사이 이동은 엘리베이터(`world/elevator.ts`)를 탄다. 호스트가 동작 줄이기를 알리면 순간이동한다.
// 그림(색·모양)은 다음 단계(타워 그림·층 구성 제로베이스)에서 새로 그린다 — 여기서는 동작과 구조만 정한다.
//
// 파기 안전: init()은 비동기라 그 전에 destroy()가 올 수 있다 — OfficeScene과 같은 규칙(`started` 가드)을 쓴다.
import { Application, Container, Graphics, Rectangle, Text, type FederatedPointerEvent, type Ticker } from "pixi.js";
import { TileRenderer } from "../map/TileRenderer";
import { TILE_SIZE, Tile, type DeskSlot } from "../map/mapData";
import { tileCenterPx } from "../world/pathing";
import { OfficeWorld } from "../world/OfficeWorld";
import { SCENES } from "../scenes/scenes";
import type { TileDrawFn } from "../scenes/sceneTypes";
import { THEMES, type ThemeDef } from "../../theme/themes";
import type { LabelAnchor, OfficeAwardee, OfficeBus, ScreenRect } from "../bus";
import { TrophyOverlay } from "../entities/TrophyOverlay";
import { resolveAwardeeSeat } from "../awardee";
import { bindHoverGate, worldToScreen } from "../sceneUtil";
import {
  ELEVATOR_TX,
  LOBBY_ID,
  assignTowerDesks,
  buildTower,
  floorAtRow,
  floorIdOfRepoKey,
  reorderFloors,
  repoDropIndex,
  towerDemand,
  towerLight,
  towerRepoOrder,
  type TowerFloor,
  type TowerLayout,
  type TowerLight,
  type TowerWorker,
} from "./towerLayout";
import {
  FAR_ROOF,
  ROOF_PX,
  buildFarBands,
  farBandAt,
  farYOfWorld,
  fitView,
  focusFloorView,
  maxZoom,
  scrollView,
  stepZoom,
  towerCamera,
  visibleRows,
  zoomViewAt,
  type FarLayout,
  type TowerCamera,
  type TowerFrame,
  type TowerView,
} from "./towerCamera";
import { bandAtPx } from "./towerLayout";
import type { TowerDebugInfo, TowerHost, TowerRepo, TowerSnapshot } from "./towerTypes";

const S = TILE_SIZE;
/** 끌기로 볼 만큼 움직였는가(화면 px). */
const DRAG_START_PX = 6;
/** 답 대기 불빛 깜박임 주기(ms). */
const BLINK_MS = 520;
const SIGN_FONT = 11;
/** 간판 판 너비(월드 px): tx1부터 8칸 남짓. */
const SIGN_W = 8 * S - 6;
/** 처음 맞춤을 따라 하는 시간(ms) — 세션·등록부가 늦게 들어와도 맞추되, 그 뒤로는 카메라가 혼자 움직이지 않는다. */
const AUTO_FIT_MS = 5000;
/** 트랙패드 오므리기(Ctrl+휠)를 배율 한 단계로 모으는 양. */
const WHEEL_ZOOM_STEP = 60;
/** 엘리베이터 칸 높이(월드 px). */
const CAR_H = S + 8;
/** 멀리 보기 사람 점 색: 쉼. */
const DOT_IDLE = 0xc9d2e3;
const LIGHT_COLORS: Record<TowerLight, number> = {
  alert: 0xff8a3d,
  lit: 0xffd76a,
  unread: 0x6cc8ff,
  dim: 0x8c7f55,
  dark: 0x243042,
};

/** 기본 사무실 그리기. 맨 위 벽 줄에 사무실 창을 그리지 않는다(타워는 층마다 불빛 창을 따로 그린다). */
function towerTileDraw(theme: ThemeDef): TileDrawFn {
  const base = SCENES.office.resolve(theme).drawTile;
  return (g, ctx) => base(g, ctx.t === Tile.Wall && ctx.ty === 0 ? { ...ctx, ty: 1 } : ctx);
}

interface SignView {
  floor: TowerFloor;
  root: Container;
  board: Graphics;
  label: Text;
  lights: Graphics;
  name: string;
}

type DragState =
  | { kind: "agent"; agentId: string; x: number; y: number; moved: boolean }
  | { kind: "sign"; repoId: string; x: number; y: number; moved: boolean; sign: SignView }
  | { kind: "pan"; x: number; y: number; lastY: number; moved: boolean };

/** 화면 밖이면 숨길 물건과 그것이 걸친 타일 줄 [y0, y1). */
interface Cullable {
  obj: Container;
  y0: number;
  y1: number;
}

export interface TowerSceneOptions {
  canvas: HTMLCanvasElement;
  host: TowerHost;
  theme?: ThemeDef;
}

export class TowerScene {
  private app = new Application();
  private worldContainer = new Container();
  private floorLayer = new Container();
  private sortableLayer = new Container();
  private overlayLayer = new Container();
  /** 멀리 보기 띠(화면 px). */
  private farLayer = new Container();
  private farBg = new Graphics();
  private farDyn = new Graphics();
  private farLabels: Text[] = [];
  private farKey = "";
  private far: FarLayout;
  private started = false;
  private destroyed = false;
  private theme: ThemeDef;
  private host: TowerHost;
  private bus: OfficeBus;
  private world: OfficeWorld;
  private snap: TowerSnapshot;
  private layout: TowerLayout;
  /** 직전 책상 배정(층 안 순번) — 같은 층이면 자리를 지킨다. */
  private seats = new Map<string, { floorId: string; slot: number }>();
  private workers: TowerWorker[] = [];
  private view: TowerView = { zoom: 2, fromBottom: 0 };
  private camera: TowerCamera = { far: false, scale: 1, x: 0, y: 0, width: 0, scrollable: false, view: { zoom: 2, fromBottom: 0 } };
  /** 사람이 카메라를 만지기 전(그리고 AUTO_FIT_MS 안)에는 스냅샷이 바뀔 때마다 다시 맞춘다. */
  private autoFit = true;
  private elapsedMs = 0;
  private wheelZoomAcc = 0;
  /** init 전에 들어온 캐릭터 초점. */
  private pendingFocus: string | null = null;
  private cull: Cullable[] = [];
  private car?: Graphics;
  private carOpen: boolean | null = null;
  private farDotsMs = 0;
  // 맵을 다시 지을 때 버리는 표시 객체.
  private floorTiles?: Container;
  private furniture: Container[] = [];
  private built: Container[] = [];
  private signs: SignView[] = [];
  private deskHits: { floorId: string; desk: DeskSlot; hit: Container }[] = [];
  private bossSign?: Container;
  private bossSignLabel?: Text;
  private trophy?: TrophyOverlay;
  private awardee: OfficeAwardee | null = null;
  private vacationOn = false;
  private dropMark = new Graphics();
  private dropLabel: Text;
  private drag: DragState | null = null;
  private blinkMs = 0;
  private blinkOn = true;
  private unsub: Array<() => void> = [];
  private ro?: ResizeObserver;
  private onWake?: () => void;
  private onWheel?: (e: WheelEvent) => void;
  private tickerCallback?: (ticker: Ticker) => void;
  private labelWorld = new Map<string, LabelAnchor>();
  private labelScreen = new Map<string, LabelAnchor>();
  private lastRoomRect: ScreenRect | null | undefined = undefined;

  constructor(private opts: TowerSceneOptions) {
    this.host = opts.host;
    this.theme = opts.theme ?? THEMES.midnight;
    const canvas = opts.canvas;
    // 클릭은 호스트의 "캐릭터 열기"로, hover 카드는 창 좌표로 넘긴다(캔버스가 화면 어디에 있든).
    this.bus = {
      ...opts.host.bus,
      emitAgentClicked: (id) => this.host.openCharacter(id),
      emitAgentHoverChanged: (id, x, y) => {
        const rect = canvas.getBoundingClientRect();
        opts.host.bus.emitAgentHoverChanged(id, x + rect.left, y + rect.top);
      },
    };
    this.snap = opts.host.snapshot();
    this.workers = this.computeWorkers(this.snap);
    this.layout = buildTower({ repos: this.snap.repos, demand: towerDemand(this.workers) });
    this.far = buildFarBands(this.layout.floors, S);
    this.sortableLayer.sortableChildren = true;
    this.world = new OfficeWorld({
      bus: this.bus,
      characterLayer: this.sortableLayer,
      overlayLayer: this.overlayLayer,
      map: this.layout.map,
      onDesksChanged: () => {
        this.updateDeskHits();
        this.updateTrophy();
      },
      assignDesks: (candidates) => this.assign(candidates.map((c) => c.id)),
      lift: !(opts.host.reducedMotion?.() ?? false),
    });
    this.dropLabel = new Text({ text: "", style: { fontFamily: "DungGeunMo", fontSize: SIGN_FONT, fill: 0xffffff }, resolution: 2 });
    this.dropLabel.anchor.set(0.5, 1);
  }

  /** 에이전트 CLI가 떠 있는 캐릭터 → 그 세션 저장소 층. */
  private computeWorkers(snap: TowerSnapshot): TowerWorker[] {
    return snap.characters.filter((c) => c.atWork).map((c) => ({ id: c.id, floorId: floorIdOfRepoKey(snap.repos, c.repoKey) }));
  }

  /** OfficeWorld의 책상 배정 자리: 이 층에 선 캐릭터 중 일하는 캐릭터만 자기 층 책상에 앉힌다. */
  private assign(present: readonly string[]): Map<string, DeskSlot> {
    const here = new Set(present);
    const plan = assignTowerDesks(this.layout, this.workers.filter((w) => here.has(w.id)), this.seats);
    this.seats = new Map([...plan].map(([id, s]) => [id, { floorId: s.floorId, slot: s.slot }]));
    return new Map([...plan].map(([id, s]) => [id, s.desk]));
  }

  async init(): Promise<void> {
    await this.app.init({
      canvas: this.opts.canvas,
      background: SCENES.office.resolve(this.theme).background,
      antialias: false,
      roundPixels: true,
      resolution: 1,
      autoDensity: false,
      resizeTo: this.opts.canvas.parentElement ?? undefined,
    });
    if (this.destroyed) {
      // init 전에 버려진 씬(StrictMode 두 번 마운트): 이제 렌더러가 있으니 GPU 자원을 바로 놓는다.
      this.app.destroy(true, { children: true, texture: true });
      return;
    }
    this.worldContainer.addChild(this.floorLayer, this.sortableLayer, this.overlayLayer);
    this.farLayer.addChild(this.farBg, this.farDyn);
    this.farLayer.visible = false;
    this.app.stage.addChild(this.worldContainer, this.farLayer);
    this.overlayLayer.addChild(this.dropMark, this.dropLabel);
    this.dropMark.visible = false;
    this.dropLabel.visible = false;
    this.build();
    this.bindInput();
    this.started = true;
    this.world.syncAgents(this.snap.characters.map((c) => c.profile));
    this.fitNow();
    this.updateLights();
    if (this.pendingFocus) {
      const id = this.pendingFocus;
      this.pendingFocus = null;
      this.focusAgent(id);
    }

    this.unsub.push(this.host.subscribe(() => this.refresh()));
    this.unsub.push(this.bus.onVacationModeChanged((on) => {
      this.vacationOn = on;
      if (this.bossSign) this.bossSign.visible = on;
    }));
    this.unsub.push(this.bus.onAwardeeChanged((a) => {
      this.awardee = a;
      this.updateTrophy();
    }));

    const events = this.app.renderer.events;
    if (events?.features) this.unsub.push(bindHoverGate(events.features, this.opts.canvas));

    this.tickerCallback = (ticker) => {
      const dt = ticker.deltaMS;
      this.elapsedMs += dt;
      this.world.update(dt);
      this.updateCar();
      this.blinkMs += dt;
      let farDirty = false;
      if (this.blinkMs >= BLINK_MS) {
        this.blinkMs = 0;
        this.blinkOn = !this.blinkOn;
        this.updateLights();
        farDirty = true;
      }
      this.farDotsMs += dt;
      if (this.farDotsMs >= 200) {
        this.farDotsMs = 0;
        farDirty = true; // 사람 점은 움직임을 따라간다(엘리베이터 포함)
      }
      if (farDirty && this.camera.far) this.drawFarDynamic();
      this.publishLabelAnchors();
    };
    this.app.ticker.add(this.tickerCallback);

    const parent = this.opts.canvas.parentElement;
    if (parent) {
      this.ro = new ResizeObserver(() => this.applyCamera());
      this.ro.observe(parent);
    }
    this.onWake = () => {
      if (!document.hidden) this.applyCamera();
    };
    document.addEventListener("visibilitychange", this.onWake);
    window.addEventListener("focus", this.onWake);
  }

  /** 스냅샷을 다시 읽는다. 층 모양이 바뀌면 맵을 새로 짓고, 아니면 간판·불빛·책상만 고친다. */
  refresh(): void {
    this.snap = this.host.snapshot();
    this.workers = this.computeWorkers(this.snap);
    const next = buildTower({ repos: this.snap.repos, demand: towerDemand(this.workers) });
    const reshaped = next.shapeKey !== this.layout.shapeKey;
    if (reshaped) {
      this.layout = next;
      this.far = buildFarBands(this.layout.floors, S);
    } else this.layout = { ...this.layout, floors: this.layout.floors.map((f, i) => ({ ...f, repo: next.floors[i].repo })) };
    this.world.setLiftEnabled(!(this.host.reducedMotion?.() ?? false));
    if (!this.started) {
      if (reshaped) this.world.setMap(this.layout.map);
      return;
    }
    if (reshaped) {
      this.teardown();
      this.world.setMap(this.layout.map);
      this.build();
    } else {
      this.updateSignTexts();
    }
    this.world.syncAgents(this.snap.characters.map((c) => c.profile));
    this.updateDeskHits();
    this.updateLights();
    this.farKey = ""; // 이름·층이 바뀌었을 수 있다
    if (this.autoFit && this.elapsedMs < AUTO_FIT_MS) this.fitNow();
    else this.applyCamera();
  }

  setTheme(theme: ThemeDef): void {
    if (theme === this.theme) return;
    this.theme = theme;
    if (!this.started) return;
    this.app.renderer.background.color = SCENES.office.resolve(theme).background;
    this.teardown();
    this.build();
    this.farKey = "";
    this.applyCamera();
    this.updateLights();
  }

  // ── 짓기 ─────────────────────────────────────────────────────────

  private build(): void {
    const tiles = new TileRenderer(this.layout.map, S, towerTileDraw(this.theme));
    // 층마다 따로 굽는다(화면 밖 층 숨기기·텍스처 크기 한도). 맨 아래 층은 기초 줄까지.
    this.floorTiles = new Container();
    const floors = this.layout.floors;
    floors.forEach((f, i) => {
      const y1 = i === floors.length - 1 ? this.layout.map.height : f.y + f.h;
      const chunk = tiles.buildRows(f.y, y1);
      this.floorTiles!.addChild(chunk);
      this.cull.push({ obj: chunk, y0: f.y, y1 });
    });
    this.floorLayer.addChildAt(this.floorTiles, 0);
    this.furniture = tiles.buildFurniture();
    this.sortableLayer.addChild(...this.furniture);
    for (const g of this.furniture) this.cull.push({ obj: g, y0: Math.floor(g.y / S), y1: Math.floor(g.y / S) + 1 });
    this.buildRoof();
    this.buildElevators();
    this.buildRacks();
    this.buildBossDesk();
    this.buildSigns();
    this.buildDeskHits();
    this.buildCar();
    this.trophy = new TrophyOverlay(this.theme.pixi);
    this.trophy.setVisible(false);
    this.sortableLayer.addChild(this.trophy.root);
    this.updateTrophy();
  }

  /** 짓는 물건을 층에 붙여 두고(다시 지을 때 버린다), 줄 범위 [y0, y1)를 주면 화면 밖일 때 숨긴다. */
  private keep<T extends Container>(c: T, layer: Container = this.floorLayer, rows?: [number, number]): T {
    layer.addChild(c);
    this.built.push(c);
    if (rows) this.cull.push({ obj: c, y0: rows[0], y1: rows[1] });
    return c;
  }

  /** 엘리베이터 칸(하나). 승강로 그림 위, 캐릭터 아래에 그린다 — 탄 사람이 칸 안에 보인다. */
  private buildCar(): void {
    const g = new Graphics();
    this.keep(g);
    this.car = g;
    this.carOpen = null;
    this.updateCar();
  }

  private updateCar(): void {
    const g = this.car;
    if (!g || g.destroyed) return;
    const car = this.world.liftCar();
    g.visible = !!car && !this.camera.far;
    if (!car) return;
    g.position.set(car.tx * S, Math.round(car.y) - CAR_H);
    if (this.carOpen === car.doorsOpen) return;
    this.carOpen = car.doorsOpen;
    const pal = this.theme.pixi;
    g.clear()
      .rect(0, 0, S, CAR_H).fill(pal.counter)
      .rect(1, 2, S - 2, CAR_H - 3).fill(car.doorsOpen ? pal.floorB : pal.laptopBody)
      .rect(0, 0, S, 2).fill(pal.deskEdge)
      .rect(S / 2 - 2, 0, 4, 1).fill(car.doorsOpen ? LIGHT_COLORS.lit : LIGHT_COLORS.dim);
    if (!car.doorsOpen) g.rect(S / 2 - 0.5, 2, 1, CAR_H - 3).fill(pal.deskEdge);
  }

  private teardown(): void {
    if (this.floorTiles) {
      this.floorLayer.removeChild(this.floorTiles);
      this.floorTiles.cacheAsTexture(false);
      this.floorTiles.destroy({ children: true });
      this.floorTiles = undefined;
    }
    for (const g of this.furniture) {
      this.sortableLayer.removeChild(g);
      g.destroy();
    }
    this.furniture = [];
    for (const c of this.built) {
      c.parent?.removeChild(c);
      c.destroy({ children: true });
    }
    this.built = [];
    this.cull = [];
    this.car = undefined;
    this.signs = [];
    this.deskHits = [];
    this.bossSign = undefined;
    this.bossSignLabel = undefined;
    if (this.trophy) {
      this.sortableLayer.removeChild(this.trophy.root);
      this.trophy.destroy();
      this.trophy = undefined;
    }
    this.cancelDrag();
  }

  /** 옥상 난간과 안테나(맵 위로 ROOF_PX). */
  private buildRoof(): void {
    const pal = this.theme.pixi;
    const g = new Graphics();
    const w = this.layout.map.width * S;
    g.rect(2, -4, w - 4, 4).fill(pal.wallTop);
    g.rect(0, -6, w, 2).fill(pal.wall);
    g.rect(w - 3 * S, -ROOF_PX, 2, ROOF_PX - 6).fill(pal.deskEdge);
    g.rect(w - 3 * S - 1, -ROOF_PX, 4, 1).fill(LIGHT_COLORS.alert);
    this.keep(g, this.floorLayer, [-1, 1]);
  }

  /** 층마다 오른쪽 끝 엘리베이터 칸: 위는 승강로, 맨 아래 줄은 문. */
  private buildElevators(): void {
    const pal = this.theme.pixi;
    for (const f of this.layout.floors) {
      const g = new Graphics();
      const x = ELEVATOR_TX * S;
      const top = (f.y + 1) * S;
      const doorY = (f.y + f.h - 1) * S;
      g.rect(x + 1, top, S - 2, doorY - top).fill({ color: 0x0b1018, alpha: 0.85 });
      g.rect(x + 7, top, 2, doorY - top).fill({ color: pal.deskEdge, alpha: 0.6 }); // 케이블
      // 문: 두 짝 + 위 표시등.
      g.rect(x, doorY - 2, S, S + 2).fill(pal.counter);
      g.rect(x + 1, doorY, S / 2 - 1, S - 1).fill(pal.laptopBody);
      g.rect(x + S / 2, doorY, S / 2 - 1, S - 1).fill(pal.laptopBody);
      g.rect(x + S / 2 - 1, doorY, 1, S - 1).fill(pal.deskEdge);
      g.rect(x + S / 2 - 2, doorY - 2, 4, 1).fill(LIGHT_COLORS.lit);
      this.keep(g, this.floorLayer, [f.y, f.y + f.h]);
    }
  }

  /** 지하 서버실 랙. 누르면 저장소 점검(OfficeScene의 공용 서버 랙과 같은 동작). */
  private buildRacks(): void {
    const pal = this.theme.pixi;
    const width = 22;
    const height = 34;
    for (const r of this.layout.racks) {
      const rack = new Container();
      rack.position.set(r.tx * S + 3, (r.ty + 1) * S - height - 1);
      const art = new Graphics();
      art.rect(2, 1, width - 4, height - 3).fill({ color: 0x080b12, alpha: 0.45 });
      art.rect(1, 0, width - 3, height - 4).fill({ color: pal.text, alpha: 0.9 });
      art.rect(3, 2, width - 7, height - 8).fill({ color: pal.laptopBody });
      art.rect(4, 3, width - 9, 2).fill({ color: pal.text, alpha: 0.4 });
      for (const y of [7, 14, 21]) {
        art.rect(4, y, width - 9, 5).fill({ color: 0x090d16, alpha: 0.9 });
        art.rect(6, y + 1, 6, 1).fill({ color: pal.text, alpha: 0.45 });
        art.rect(width - 7, y + 1, 2, 2).fill({ color: y === 14 ? 0xf0b84f : 0x50d890 });
      }
      art.rect(3, height - 4, 5, 2).fill({ color: pal.text, alpha: 0.8 });
      art.rect(width - 9, height - 4, 5, 2).fill({ color: pal.text, alpha: 0.8 });
      rack.addChild(art);
      rack.eventMode = "static";
      rack.cursor = "pointer";
      rack.hitArea = new Rectangle(0, 0, width, height);
      rack.on("pointertap", () => this.bus.emitRepositoryServerClicked());
      this.keep(rack, this.floorLayer, [r.ty - 2, r.ty + 1]);
    }
  }

  /** 로비 보스 책상: 누르면 휴가 토글, 휴가면 텐트 카드. */
  private buildBossDesk(): void {
    const rect = this.layout.map.bossDesk;
    if (!rect) return;
    const hit = new Container();
    hit.position.set(rect.x * S, rect.y * S);
    hit.eventMode = "static";
    hit.cursor = "pointer";
    hit.hitArea = new Rectangle(0, 0, S * rect.w, S * rect.h);
    hit.on("pointertap", () => this.bus.emitBossDeskClicked());
    this.keep(hit);
    const sign = new Container();
    const board = new Graphics();
    board.position.x = -2.25;
    sign.addChild(board);
    const label = new Text({ text: this.snap.text.vacation, style: { fontFamily: "DungGeunMo", fontSize: SIGN_FONT, fill: this.theme.pixi.text }, resolution: 2 });
    label.anchor.set(0.5, 0.5);
    label.position.set(1 - 2.25, -3.5);
    sign.addChild(label);
    board.poly([9, -7, 11.5, 0, 7, 0]).fill(this.theme.pixi.deskEdge).poly([-7, 0, 7, 0, 9, -7, -5, -7]).fill(this.theme.pixi.counterTop);
    const p = tileCenterPx({ tx: rect.x, ty: rect.y + rect.h - 1 });
    sign.position.set(p.x, p.y);
    sign.visible = this.vacationOn;
    this.keep(sign, this.overlayLayer);
    this.bossSign = sign;
    this.bossSignLabel = label;
  }

  /** 층 간판(층 띠 첫 줄 왼쪽)과 창문 불빛(오른쪽). 저장소 층 간판은 누르면 상세, 끌면 층 순서. 로비 간판은 저장소 없음 상세. */
  private buildSigns(): void {
    const pal = this.theme.pixi;
    for (const floor of this.layout.floors) {
      const root = new Container();
      root.position.set(S + 3, floor.y * S + 3);
      const board = new Graphics();
      root.addChild(board);
      const label = new Text({ text: "", style: { fontFamily: "DungGeunMo", fontSize: SIGN_FONT, fill: pal.text }, resolution: 2 });
      label.anchor.set(0, 0.5);
      label.position.set(5, 5);
      root.addChild(label);
      const repoFloor = floor.kind === "repo";
      board.rect(0, 0, SIGN_W, 10).fill(repoFloor ? pal.counterTop : pal.wallTop).rect(0, 9, SIGN_W, 1).fill(pal.deskEdge);
      if (repoFloor) board.rect(0, 0, 2, 10).fill(pal.deskEdge);
      if (repoFloor || floor.id === LOBBY_ID) {
        root.eventMode = "static";
        root.cursor = repoFloor ? "grab" : "pointer";
        root.hitArea = new Rectangle(0, 0, SIGN_W, 10);
        root.on("pointerdown", (e: FederatedPointerEvent) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          const sign = this.signs.find((s) => s.root === root);
          if (!sign) return;
          if (repoFloor) this.drag = { kind: "sign", repoId: floor.id, x: e.global.x, y: e.global.y, moved: false, sign };
          else this.host.openFloor(LOBBY_ID);
        });
      }
      const lights = new Graphics();
      lights.position.set((10 * S) - root.position.x, 1);
      root.addChild(lights);
      this.keep(root, this.floorLayer, [floor.y, floor.y + 1]);
      this.signs.push({ floor, root, board, label, lights, name: "" });
    }
    this.updateSignTexts();
  }

  private signName(floor: TowerFloor): string {
    const text = this.snap.text;
    if (floor.kind === "repo") return floor.repo?.name ?? floor.id;
    if (floor.kind === "lobby") return text.lobby;
    if (floor.kind === "meeting") return text.meeting;
    return text.server;
  }

  /** 간판 글씨를 지금 이름·배율로 맞춘다(판을 넘으면 말줄임). */
  private updateSignTexts(): void {
    const scale = this.camera.scale || 1;
    const max = (SIGN_W - 8) * scale;
    for (const s of this.signs) {
      const floor = this.layout.floors.find((f) => f.id === s.floor.id) ?? s.floor;
      s.floor = floor;
      const name = this.signName(floor);
      s.name = name;
      s.label.scale.set(1 / scale);
      s.label.style.fill = this.theme.pixi.text;
      s.label.text = name;
      if (s.label.width * scale > max) {
        let cut = name;
        while (cut.length > 1) {
          cut = cut.slice(0, -1);
          s.label.text = `${cut}…`;
          if (s.label.width * scale <= max) break;
        }
      }
    }
    if (this.bossSignLabel) {
      this.bossSignLabel.text = this.snap.text.vacation;
      this.bossSignLabel.scale.set(1 / scale);
    }
    this.dropLabel.scale.set(1 / scale);
  }

  /** 창문 불빛: 저장소 층은 상태대로, 로비·회의실은 늘 켜짐, 서버실은 흐림. */
  private updateLights(): void {
    if (!this.started) return;
    const repos = new Map<string, TowerRepo>(this.snap.repos.map((r) => [r.id, r]));
    for (const s of this.signs) {
      let light: TowerLight;
      if (s.floor.kind === "repo") {
        const r = repos.get(s.floor.id);
        light = r ? towerLight(r.state, r.workers) : "dark";
      } else light = s.floor.kind === "server" ? "dim" : "lit";
      const color = light === "alert" && !this.blinkOn ? LIGHT_COLORS.dim : LIGHT_COLORS[light];
      const g = s.lights.clear();
      for (let i = 0; i < 3; i++) {
        const x = i * 36;
        g.rect(x, 2, 28, 9).fill(this.theme.pixi.laptopBody);
        g.rect(x + 1, 3, 26, 7).fill(color);
        g.rect(x + 13, 3, 2, 7).fill(this.theme.pixi.laptopBody);
        if (light === "unread" && i === 2) g.rect(x + 22, 4, 3, 3).fill(0xffffff);
      }
    }
  }

  /** 저장소 층 책상마다 누르기 영역(좌석 + 상판 2×2 칸). 빈 책상만 받는다 → 쉬는 캐릭터 고르기. */
  private buildDeskHits(): void {
    for (const floor of this.layout.floors) {
      if (floor.kind !== "repo") continue;
      for (const desk of floor.desks) {
        const hit = new Container();
        hit.position.set(desk.seat.tx * S, desk.seat.ty * S);
        hit.hitArea = new Rectangle(0, 0, 2 * S, 2 * S);
        hit.cursor = "pointer";
        hit.on("pointertap", () => this.host.requestStart(floor.id));
        this.keep(hit, this.floorLayer, [desk.seat.ty, desk.seat.ty + 2]);
        this.deskHits.push({ floorId: floor.id, desk, hit });
      }
    }
    this.updateDeskHits();
  }

  private updateDeskHits(): void {
    const taken = new Set<number>();
    for (const c of this.snap.characters) {
      const d = this.world.deskOf(c.id);
      if (d) taken.add(d.index);
    }
    for (const h of this.deskHits) h.hit.eventMode = taken.has(h.desk.index) ? "none" : "static";
  }

  private updateTrophy(): void {
    if (!this.trophy) return;
    const seat = resolveAwardeeSeat(this.awardee?.agentId ?? null, (id) => this.world.deskOf(id));
    if (!seat) {
      this.trophy.setVisible(false);
      return;
    }
    const deskTy = seat.ty + 1;
    const p = tileCenterPx({ tx: seat.tx + 1, ty: deskTy });
    this.trophy.root.position.set(p.x, p.y - 2);
    this.trophy.root.zIndex = (deskTy + 1) * S + 1;
    this.trophy.setVisible(true);
  }

  // ── 입력 ─────────────────────────────────────────────────────────

  private bindInput(): void {
    const stage = this.app.stage;
    stage.eventMode = "static";
    stage.hitArea = this.app.screen;
    stage.on("pointerdown", (e: FederatedPointerEvent) => {
      if (e.button !== 0 || this.drag) return;
      const agentId = this.camera.far ? null : this.world.agentOfTarget(e.target as Container);
      const c = agentId ? this.snap.characters.find((x) => x.id === agentId) : undefined;
      // 로비에서 쉬는 캐릭터만 끈다(일하는 캐릭터는 누르면 터미널). 그 밖의 빈 곳은 끌어서 굴린다.
      if (agentId && c && !c.atWork) this.drag = { kind: "agent", agentId, x: e.global.x, y: e.global.y, moved: false };
      else if (!agentId) this.drag = { kind: "pan", x: e.global.x, y: e.global.y, lastY: e.global.y, moved: false };
    });
    stage.on("globalpointermove", (e: FederatedPointerEvent) => this.onDragMove(e));
    stage.on("pointerup", (e: FederatedPointerEvent) => this.onDragEnd(e));
    stage.on("pointerupoutside", (e: FederatedPointerEvent) => this.onDragEnd(e));
    this.onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        // 트랙패드 오므리기는 Ctrl+휠로 온다 — 조금씩 모아 한 단계씩.
        e.preventDefault();
        this.wheelZoomAcc += e.deltaY;
        if (Math.abs(this.wheelZoomAcc) < WHEEL_ZOOM_STEP) return;
        const dir = this.wheelZoomAcc < 0 ? 1 : -1;
        this.wheelZoomAcc = 0;
        const rect = this.opts.canvas.getBoundingClientRect();
        this.zoomBy(dir, e.clientY - rect.top);
        return;
      }
      if (!this.camera.scrollable) return;
      e.preventDefault();
      this.autoFit = false;
      this.setView(scrollView(this.frame(), this.camera, e.deltaY));
    };
    this.opts.canvas.addEventListener("wheel", this.onWheel, { passive: false });
  }

  private toWorld(gx: number, gy: number): { x: number; y: number } {
    const s = this.camera.scale || 1;
    return { x: (gx - this.camera.x) / s, y: (gy - this.camera.y) / s };
  }

  private onDragMove(e: FederatedPointerEvent): void {
    const d = this.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.global.x - d.x, e.global.y - d.y) < DRAG_START_PX) return;
    d.moved = true;
    if (d.kind === "pan") {
      const dy = e.global.y - d.lastY;
      d.lastY = e.global.y;
      this.opts.canvas.style.cursor = "grabbing";
      if (!this.camera.scrollable || dy === 0) return;
      this.autoFit = false;
      this.setView(scrollView(this.frame(), this.camera, -dy));
      return;
    }
    const w = this.toWorld(e.global.x, e.global.y);
    if (d.kind === "sign") {
      d.sign.root.y = Math.round(w.y - 5);
      d.sign.root.alpha = 0.85;
      this.opts.canvas.style.cursor = "grabbing";
      const repos = this.layout.floors.filter((f) => f.kind === "repo");
      const index = repoDropIndex(this.layout, Math.floor(w.y / S));
      const target = repos[repos.length - 1 - index];
      this.showDropMark(target, null);
      return;
    }
    const floor = floorAtRow(this.layout, Math.floor(w.y / S));
    this.showDropMark(floor?.kind === "repo" ? floor : null, floor?.kind === "repo" ? this.snap.text.dropStart(floor.repo?.name ?? floor.id) : null);
    this.opts.canvas.style.cursor = floor?.kind === "repo" ? "copy" : "no-drop";
  }

  private onDragEnd(e: FederatedPointerEvent): void {
    const d = this.drag;
    if (!d) return;
    this.cancelDrag();
    if (d.kind === "pan") {
      if (!d.moved && this.camera.far) this.onFarTap(e.global.y);
      return;
    }
    const w = this.toWorld(e.global.x, e.global.y);
    if (d.kind === "sign") {
      if (!d.moved) {
        this.host.openFloor(d.repoId);
        return;
      }
      const ids = towerRepoOrder(this.snap.repos).map((r) => r.id).reverse();
      const next = reorderFloors(ids, d.repoId, repoDropIndex(this.layout, Math.floor(w.y / S)));
      if (next.join("\n") !== ids.join("\n")) this.host.reorderFloors(next);
      return;
    }
    if (!d.moved) return; // 그냥 누름 — 캐릭터 클릭(pointertap)이 처리한다
    const floor = floorAtRow(this.layout, Math.floor(w.y / S));
    if (floor?.kind === "repo") this.host.requestStart(floor.id, d.agentId);
  }

  private cancelDrag(): void {
    const d = this.drag;
    this.drag = null;
    if (d?.kind === "sign" && !d.sign.root.destroyed) {
      d.sign.root.y = d.sign.floor.y * S + 3;
      d.sign.root.alpha = 1;
    }
    this.dropMark.visible = false;
    this.dropLabel.visible = false;
    this.opts.canvas.style.cursor = "";
  }

  private showDropMark(floor: TowerFloor | null | undefined, text: string | null): void {
    if (!floor) {
      this.dropMark.visible = false;
      this.dropLabel.visible = false;
      return;
    }
    const w = this.layout.map.width * S;
    this.dropMark.clear()
      .rect(0, floor.y * S, w, floor.h * S).fill({ color: LIGHT_COLORS.lit, alpha: 0.18 })
      .rect(0, floor.y * S, w, 2).fill({ color: LIGHT_COLORS.lit, alpha: 0.9 })
      .rect(0, (floor.y + floor.h) * S - 2, w, 2).fill({ color: LIGHT_COLORS.lit, alpha: 0.9 });
    this.dropMark.visible = true;
    if (text) {
      this.dropLabel.text = text;
      this.dropLabel.position.set(w / 2, (floor.y + 1) * S - 2);
      this.dropLabel.visible = true;
    } else this.dropLabel.visible = false;
  }

  // ── 카메라·라벨 ──────────────────────────────────────────────────

  /** 층 간판 가운데의 캔버스 좌표(CSS px). 멀리 보기면 그 띠의 이름 자리. init 전이거나 모르는 층이면 null. 화면 밖일 수 있다. */
  locateSign(floorId: string): { x: number; y: number } | null {
    if (!this.started) return null;
    const floor = this.layout.floors.find((f) => f.id === floorId);
    if (!floor) return null;
    const { scale, x, y } = this.camera;
    if (this.camera.far) {
      const band = this.far.bands.find((b) => b.id === floorId);
      return band ? { x: x + 40, y: y + band.y + band.h / 2 } : null;
    }
    return { x: x + (S + 3 + SIGN_W / 2) * scale, y: y + (floor.y * S + 8) * scale };
  }

  /** 씬 밖에서 캐릭터를 골랐다: 그 캐릭터가 앉을(있는) 층으로 카메라를 옮긴다. */
  focusAgent(agentId: string): void {
    if (!this.started) {
      this.pendingFocus = agentId;
      return;
    }
    const floor = this.floorOfAgent(agentId);
    if (floor) this.focusFloor(floor);
  }

  focusFloor(floorId: string): void {
    const floor = this.layout.floors.find((f) => f.id === floorId);
    if (!floor || !this.started) return;
    this.autoFit = false;
    this.setView(focusFloorView(this.frame(), this.view, floor, S));
  }

  /** 배율 한 단계(+1 키우기, -1 줄이기). `sy`(캔버스 y)에 있던 점을 그 자리에 둔다(없으면 가운데). */
  zoomBy(dir: 1 | -1, sy?: number): void {
    if (!this.started) return;
    const f = this.frame();
    const next = stepZoom(this.view.zoom, dir, maxZoom(f.viewW, f.mapPxW));
    if (next === this.view.zoom) return;
    this.autoFit = false;
    this.setView(zoomViewAt(f, this.camera, next, sy ?? f.viewH / 2));
  }

  /** 로비와 일하는 층이 보이게 맞춘다. */
  fit(): void {
    this.autoFit = false;
    this.fitNow();
  }

  debugInfo(): TowerDebugInfo {
    const rows = visibleRows(this.camera, this.frame().viewH, S);
    const visibleFloors = this.camera.far
      ? []
      : this.layout.floors.filter((f) => rows && f.y + f.h > rows.top && f.y < rows.bottom).map((f) => f.id);
    return {
      far: this.camera.far,
      zoom: this.view.zoom,
      scale: this.camera.scale,
      floors: this.layout.floors.length,
      visibleFloors,
      drawnFloorChunks: this.floorTiles ? this.floorTiles.children.filter((c) => c.visible).length : 0,
      lift: this.world.liftCar(),
      agents: Object.fromEntries(this.snap.characters.map((c) => [c.id, this.agentFloorDebug(c.id)])),
    };
  }

  private agentFloorDebug(id: string): { floor: string | null; state: string | null } {
    const p = this.world.positionOf(id);
    const band = p ? bandAtPx(this.layout.map, p.y, S) : -1;
    return { floor: band >= 0 ? this.layout.floors[band]?.id ?? null : null, state: this.world.behaviorOf(id) };
  }

  /** 캐릭터의 층: 앉을 책상의 층 → 지금 서 있는 층 → 로비. */
  private floorOfAgent(agentId: string): string | null {
    if (!this.snap.characters.some((c) => c.id === agentId)) return null;
    const desk = this.world.deskOf(agentId);
    if (desk) return floorAtRow(this.layout, desk.seat.ty)?.id ?? LOBBY_ID;
    const p = this.world.positionOf(agentId);
    if (p) {
      const band = bandAtPx(this.layout.map, p.y, S);
      if (band >= 0) return this.layout.floors[band].id;
    }
    return LOBBY_ID;
  }

  private frame(): TowerFrame {
    const parent = this.opts.canvas.parentElement;
    return {
      viewW: parent?.clientWidth ?? 0,
      viewH: parent?.clientHeight ?? 0,
      mapPxW: this.layout.map.width * S,
      mapPxH: this.layout.map.height * S,
      far: this.far,
    };
  }

  private fitNow(): void {
    if (!this.started) return;
    const f = this.frame();
    if (f.viewW <= 0 || f.viewH <= 0) return;
    const focus = new Set<string>([LOBBY_ID]);
    for (const r of this.snap.repos) if (r.workers > 0 || r.state === "human" || r.state === "working") focus.add(r.id);
    this.setView(fitView(f, this.layout.floors, focus, S));
  }

  private setView(view: TowerView): void {
    this.view = view;
    this.applyCamera();
  }

  /** 멀리 보기에서 띠를 눌렀다: 저장소·로비면 상세를 열고, 그 층으로 들어간다. */
  private onFarTap(gy: number): void {
    const band = farBandAt(this.far, gy - this.camera.y);
    if (!band) return;
    if (band.kind === "repo" || band.kind === "lobby") this.host.openFloor(band.id);
    this.focusFloor(band.id);
  }

  private applyCamera(): void {
    if (!this.started) return;
    const f = this.frame();
    if (f.viewW <= 0 || f.viewH <= 0) return;
    const view = this.app.renderer;
    if (view.width !== f.viewW || view.height !== f.viewH) view.resize(f.viewW, f.viewH);
    const prevScale = this.camera.scale;
    const wasFar = this.camera.far;
    this.camera = towerCamera(f, this.view);
    this.view = this.camera.view;
    const far = this.camera.far;
    this.worldContainer.visible = !far;
    this.farLayer.visible = far;
    if (far) {
      this.farLayer.position.set(this.camera.x, this.camera.y);
      this.drawFar();
      if (!wasFar) this.cancelDrag();
    } else {
      this.worldContainer.scale.set(this.camera.scale);
      this.worldContainer.position.set(this.camera.x, this.camera.y);
      this.world.setRenderScale(this.camera.scale);
      if (prevScale !== this.camera.scale || wasFar || this.signs.some((s) => s.label.scale.x !== 1 / this.camera.scale)) this.updateSignTexts();
      this.applyCull(f.viewH);
    }
    this.updateCar();
    this.publishLabelAnchors();
  }

  /** 화면 밖 층의 바닥·물건을 숨긴다(한 줄 여유). */
  private applyCull(viewH: number): void {
    const rows = visibleRows(this.camera, viewH, S);
    if (!rows) return;
    const top = rows.top - 1;
    const bottom = rows.bottom + 1;
    for (const c of this.cull) if (!c.obj.destroyed) c.obj.visible = c.y1 > top && c.y0 < bottom;
  }

  // ── 멀리 보기 ────────────────────────────────────────────────────

  private farName(id: string): string {
    const floor = this.layout.floors.find((f) => f.id === id);
    return floor ? this.signName(floor) : id;
  }

  /** 띠 바탕·이름(층 모양·이름·폭·테마가 바뀔 때만) + 불빛·사람 점. */
  private drawFar(): void {
    const w = this.camera.width;
    const key = `${w}|${this.layout.shapeKey}|${this.far.bands.map((b) => this.farName(b.id)).join("\u0001")}|${this.theme.id}`;
    if (key !== this.farKey) {
      this.farKey = key;
      this.buildFarStatic(w);
    }
    this.drawFarDynamic();
  }

  private buildFarStatic(w: number): void {
    const pal = this.theme.pixi;
    const g = this.farBg.clear();
    for (const t of this.farLabels) t.destroy();
    this.farLabels = [];
    // 지붕과 기초.
    g.rect(4, -FAR_ROOF, w - 8, FAR_ROOF - 1).fill(pal.wallTop);
    g.rect(0, -2, w, 2).fill(pal.wall);
    g.rect(0, this.far.height, w, 3).fill(pal.wall);
    this.far.bands.forEach((b, i) => {
      const fill = b.kind === "repo" ? (i % 2 ? pal.wall : pal.wallTop) : b.kind === "lobby" ? pal.counterTop : pal.counter;
      g.rect(0, b.y, w, b.h).fill(fill);
      g.rect(0, b.y + b.h - 1, w, 1).fill(pal.deskEdge);
      g.rect(w - 12, b.y, 10, b.h - 1).fill({ color: 0x0b1018, alpha: 0.85 }); // 승강로
      const label = new Text({ text: this.farName(b.id), style: { fontFamily: "DungGeunMo", fontSize: b.h >= 16 ? 11 : 9, fill: pal.text }, resolution: 2 });
      label.anchor.set(0, 0.5);
      label.position.set(6, b.y + b.h / 2);
      const max = Math.floor(w * 0.4);
      if (label.width > max) {
        let cut = label.text;
        while (cut.length > 1 && label.width > max) {
          cut = cut.slice(0, -1);
          label.text = `${cut}…`;
        }
      }
      this.farLayer.addChild(label);
      this.farLabels.push(label);
    });
  }

  /** 불빛(답 대기 깜박임)·사람 점(지금 서 있는 층)·엘리베이터 칸. */
  private drawFarDynamic(): void {
    const g = this.farDyn.clear();
    const w = this.camera.width;
    const repos = new Map<string, TowerRepo>(this.snap.repos.map((r) => [r.id, r]));
    const lightX = w - 12 - 3 * 14;
    for (const b of this.far.bands) {
      let light: TowerLight;
      if (b.kind === "repo") {
        const r = repos.get(b.id);
        light = r ? towerLight(r.state, r.workers) : "dark";
      } else light = b.kind === "server" ? "dim" : "lit";
      const color = light === "alert" && !this.blinkOn ? LIGHT_COLORS.dim : LIGHT_COLORS[light];
      for (let i = 0; i < 3; i++) g.rect(lightX + i * 14, b.y + 3, 10, Math.max(3, b.h - 7)).fill(color);
    }
    // 사람 점: 띠마다 왼쪽(이름 뒤)부터.
    const counts = new Map<number, number>();
    const dotX0 = Math.floor(w * 0.42);
    const room = Math.max(1, Math.floor((lightX - 6 - dotX0) / 6));
    for (const c of this.snap.characters) {
      const p = this.world.positionOf(c.id);
      if (!p) continue;
      const band = bandAtPx(this.layout.map, p.y, S);
      const b = this.far.bands[band];
      if (!b) continue;
      const n = counts.get(band) ?? 0;
      counts.set(band, n + 1);
      if (n >= room) continue;
      const color = c.waiting ? (this.blinkOn ? LIGHT_COLORS.alert : LIGHT_COLORS.dim) : c.atWork ? LIGHT_COLORS.lit : DOT_IDLE;
      g.rect(dotX0 + n * 6, b.y + b.h - 8, 4, 5).fill(color);
    }
    const car = this.world.liftCar();
    if (car) {
      const fy = farYOfWorld(this.far, car.y);
      g.rect(w - 11, Math.round(fy) - 6, 8, 6).fill(car.doorsOpen ? LIGHT_COLORS.lit : this.theme.pixi.counter);
    }
  }

  private publishLabelAnchors(): void {
    if (!this.started) return;
    if (this.camera.far) {
      // 멀리 보기에는 머리 위 이름표·회의실 표시가 없다.
      this.labelScreen.clear();
      this.bus.emitLabelAnchorsChanged(this.labelScreen);
      if (this.lastRoomRect !== null) {
        this.lastRoomRect = null;
        this.bus.emitMeetingRoomRectChanged(null);
      }
      return;
    }
    this.world.collectLabelAnchors(this.labelWorld);
    this.labelScreen.clear();
    const { scale, x, y } = this.camera;
    for (const [id, p] of this.labelWorld) this.labelScreen.set(id, worldToScreen(p.x, p.y, scale, x, y));
    this.bus.emitLabelAnchorsChanged(this.labelScreen);
    const room = this.layout.map.meetingRoom?.rect;
    let rect: ScreenRect | null = null;
    if (room) {
      const tl = worldToScreen(room.x * S, room.y * S, scale, x, y);
      rect = { x: tl.x, y: tl.y, w: room.w * S * scale, h: room.h * S * scale };
    }
    const last = this.lastRoomRect;
    if (last !== undefined && last !== null && rect && last.x === rect.x && last.y === rect.y && last.w === rect.w && last.h === rect.h) return;
    if (last === null && rect === null) return;
    this.lastRoomRect = rect;
    this.bus.emitMeetingRoomRectChanged(rect);
  }

  destroy(): void {
    this.destroyed = true;
    this.ro?.disconnect();
    this.ro = undefined;
    if (this.onWake) {
      document.removeEventListener("visibilitychange", this.onWake);
      window.removeEventListener("focus", this.onWake);
      this.onWake = undefined;
    }
    if (this.onWheel) this.opts.canvas.removeEventListener("wheel", this.onWheel);
    this.unsub.forEach((u) => u());
    this.unsub = [];
    this.trophy?.destroy();
    this.trophy = undefined;
    for (const t of this.farLabels) t.destroy();
    this.farLabels = [];
    this.world.destroy();
    if (!this.started) return;
    this.started = false;
    if (this.tickerCallback) this.app.ticker.remove(this.tickerCallback);
    this.app.destroy(true, { children: true, texture: true });
  }
}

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
// 쉬는 캐릭터 고르기, 휠 → 세로로 굴리기. 층 사이 이동은 순간이동이다(엘리베이터 연출은 다음 단계).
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
import { ROOF_PX, towerCamera, type TowerCamera } from "./towerCamera";
import type { TowerHost, TowerRepo, TowerSnapshot } from "./towerTypes";

const S = TILE_SIZE;
/** 끌기로 볼 만큼 움직였는가(화면 px). */
const DRAG_START_PX = 6;
/** 답 대기 불빛 깜박임 주기(ms). */
const BLINK_MS = 520;
const SIGN_FONT = 11;
/** 간판 판 너비(월드 px): tx1부터 8칸 남짓. */
const SIGN_W = 8 * S - 6;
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
  | { kind: "sign"; repoId: string; x: number; y: number; moved: boolean; sign: SignView };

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
  private camera: TowerCamera = { scale: 1, x: 0, y: 0, maxScroll: 0, scroll: 0 };
  private scrollUp = 0;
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
    this.app.stage.addChild(this.worldContainer);
    this.overlayLayer.addChild(this.dropMark, this.dropLabel);
    this.dropMark.visible = false;
    this.dropLabel.visible = false;
    this.build();
    this.bindInput();
    this.started = true;
    this.applyCamera();
    this.world.syncAgents(this.snap.characters.map((c) => c.profile));
    this.updateLights();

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
      this.world.update(ticker.deltaMS);
      this.blinkMs += ticker.deltaMS;
      if (this.blinkMs >= BLINK_MS) {
        this.blinkMs = 0;
        this.blinkOn = !this.blinkOn;
        this.updateLights();
      }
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
    if (reshaped) this.layout = next;
    else this.layout = { ...this.layout, floors: this.layout.floors.map((f, i) => ({ ...f, repo: next.floors[i].repo })) };
    if (!this.started) {
      if (reshaped) this.world.setMap(this.layout.map);
      return;
    }
    if (reshaped) {
      this.teardown();
      this.world.setMap(this.layout.map);
      this.build();
      this.applyCamera();
    } else {
      this.updateSignTexts();
    }
    this.world.syncAgents(this.snap.characters.map((c) => c.profile));
    this.updateDeskHits();
    this.updateLights();
  }

  setTheme(theme: ThemeDef): void {
    if (theme === this.theme) return;
    this.theme = theme;
    if (!this.started) return;
    this.app.renderer.background.color = SCENES.office.resolve(theme).background;
    this.teardown();
    this.build();
    this.applyCamera();
    this.updateLights();
  }

  // ── 짓기 ─────────────────────────────────────────────────────────

  private build(): void {
    const tiles = new TileRenderer(this.layout.map, S, towerTileDraw(this.theme));
    this.floorTiles = tiles.build();
    this.floorLayer.addChildAt(this.floorTiles, 0);
    this.furniture = tiles.buildFurniture();
    this.sortableLayer.addChild(...this.furniture);
    this.buildRoof();
    this.buildElevators();
    this.buildRacks();
    this.buildBossDesk();
    this.buildSigns();
    this.buildDeskHits();
    this.trophy = new TrophyOverlay(this.theme.pixi);
    this.trophy.setVisible(false);
    this.sortableLayer.addChild(this.trophy.root);
    this.updateTrophy();
  }

  private keep<T extends Container>(c: T, layer: Container = this.floorLayer): T {
    layer.addChild(c);
    this.built.push(c);
    return c;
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
    this.keep(g);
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
      this.keep(g);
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
      this.keep(rack);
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
      this.keep(root);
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
        this.keep(hit);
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
      const agentId = this.world.agentOfTarget(e.target as Container);
      if (!agentId) return;
      const c = this.snap.characters.find((x) => x.id === agentId);
      // 로비에서 쉬는 캐릭터만 끈다(일하는 캐릭터는 누르면 터미널).
      if (!c || c.atWork) return;
      this.drag = { kind: "agent", agentId, x: e.global.x, y: e.global.y, moved: false };
    });
    stage.on("globalpointermove", (e: FederatedPointerEvent) => this.onDragMove(e));
    stage.on("pointerup", (e: FederatedPointerEvent) => this.onDragEnd(e));
    stage.on("pointerupoutside", (e: FederatedPointerEvent) => this.onDragEnd(e));
    this.onWheel = (e: WheelEvent) => {
      if (this.camera.maxScroll <= 0) return;
      e.preventDefault();
      this.scrollUp = Math.max(0, Math.min(this.camera.maxScroll, this.camera.scroll - e.deltaY));
      this.applyCamera();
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

  /** 층 간판 가운데의 캔버스 좌표(CSS px). init 전이거나 모르는 층이면 null. 화면 밖일 수 있다. */
  locateSign(floorId: string): { x: number; y: number } | null {
    if (!this.started) return null;
    const floor = this.layout.floors.find((f) => f.id === floorId);
    if (!floor) return null;
    const { scale, x, y } = this.camera;
    return { x: x + (S + 3 + SIGN_W / 2) * scale, y: y + (floor.y * S + 8) * scale };
  }

  private applyCamera(): void {
    if (!this.started) return;
    const parent = this.opts.canvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    if (w <= 0 || h <= 0) return;
    const view = this.app.renderer;
    if (view.width !== w || view.height !== h) view.resize(w, h);
    const prevScale = this.camera.scale;
    this.camera = towerCamera(w, h, this.layout.map.width * S, this.layout.map.height * S, this.scrollUp);
    this.scrollUp = this.camera.scroll;
    this.worldContainer.scale.set(this.camera.scale);
    this.worldContainer.position.set(this.camera.x, this.camera.y);
    this.world.setRenderScale(this.camera.scale);
    if (prevScale !== this.camera.scale || this.signs.some((s) => s.label.scale.x !== 1 / this.camera.scale)) this.updateSignTexts();
    this.publishLabelAnchors();
  }

  private publishLabelAnchors(): void {
    if (!this.started) return;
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
    this.world.destroy();
    if (!this.started) return;
    this.started = false;
    if (this.tickerCallback) this.app.ticker.remove(this.tickerCallback);
    this.app.destroy(true, { children: true, texture: true });
  }
}

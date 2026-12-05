// src/renderer/office/tower/TowerScene.ts
//
// 저장소 타워 Pixi 씬. 층 하나가 저장소 하나인 세로 건물을 맵 하나(`towerLayout.buildTower`)로 그리고, 캐릭터는 사무실과
// 같은 `OfficeWorld`가 세운다(책상 배정만 저장소 단위로 바꿔 낀다). 데이터와 동작은 `TowerHost`로만 받는다 — 스토어·
// Tauri API·i18n 전역을 부르지 않는다(웹이 같은 모듈을 쓴다).
//
// 그리는 것(사이드뷰 픽셀아트, `art/`): 건물 단면 — 층마다 벽지·창·천장등·가구, 벽돌 외벽, 옥상, 바깥(하늘·도시·길·땅속),
// 층 간판(저장소 이름·상태 등), 엘리베이터 칸, 지하 서버 랙(누르면 저장소 점검), 로비 안내 데스크(누르면 휴가, 휴가 팻말)·
// 줄·라운지·공용 책상, 회의실(토의 연출·회의록 보드 자리), 수상자 트로피. 앱 테마는 시간대(낮·노을·밤·단색 화면)만 고른다.
// 조작: 간판 누르기 → 저장소 상세, 간판 끌기 → 층 순서, 쉬는 캐릭터를 층으로 끌기 → 그 캐릭터로 시작, 빈 책상 누르기 →
// 쉬는 캐릭터 고르기, 휠·빈 곳 끌기 → 세로로 굴리기, Ctrl/⌘+휠(트랙패드 오므리기)·확대 단추 → 배율.
// 카메라(`towerCamera`): 처음에는 로비와 일하는 층이 보이게 맞추고(사람이 카메라를 만지기 전까지 잠깐 따라 맞춘다), 화면 밖 층은
// 그리지 않는다(층마다 구운 바닥과 그 층 물건의 visible). 배율이 1보다 작으면 멀리 보기 — 타일 대신 층마다 얇은 띠(간판 이름·
// 불빛·사람 점, 답 대기 깜박임)를 화면 px로 그리고, 띠를 누르면 그 층 상세를 열며 그 층으로 들어간다.
// 층 사이 이동은 엘리베이터(`world/elevator.ts`)를 탄다. 호스트가 동작 줄이기를 알리면 순간이동한다.
// 터치(폰·태블릿): 두 손가락 오므리기·벌리기 → 배율, 한 손가락 끌기 → 굴리기. 끌어 시작 대신 로비의 쉬는 캐릭터를 눌러 고르고
// (호스트에 `onPickChanged`로 알린다) 층·간판·빈 책상·멀리 보기 띠를 누르면 그 저장소에서 시작한다. 같은 캐릭터를 다시 누르면 연다.
// 호스트가 숨기라고 하거나(`setPaused`) 문서가 숨으면 그리기(티커)를 멈춘다.
// 옆 건물(`towerStreet.ts`): 스냅샷에 연동 머신 건물이 있으면 크게 보는 건물 양옆에 작은 건물(멀리 보기 띠)을 세우고, 누르면
// 호스트가 그 건물을 크게 보게 바꾼다(가로로 미끄러지며 옮겨 간다). 다른 머신 건물을 크게 볼 때는 그 머신 캐릭터를 같은 그림으로
// 세우되 상태는 스냅샷에서 가짜 버스로 넣고(`RemoteFloor`와 같은 방식), 이 머신 것인 조작(층 순서·끌어 시작·빈 책상·보스 책상·
// 서버 랙)은 막는다. 끊긴 머신 건물은 어둡게 그린다.
//
// 파기 안전: init()은 비동기라 그 전에 destroy()가 올 수 있다 — OfficeScene과 같은 규칙(`started` 가드)을 쓴다.
import { Application, Container, Graphics, Rectangle, Sprite, Text, type FederatedPointerEvent, type Ticker } from "pixi.js";
import { TILE_SIZE, type DeskSlot } from "../map/mapData";
import { OfficeWorld } from "../world/OfficeWorld";
import { THEMES, type ThemeDef } from "../../theme/themes";
import { SKY, STATE_COLORS, TowerArt, repoWallTint, timeOfDay, type TimeOfDay, WALL_TINT } from "./art/towerArt";
import { SLAB_PX, mulColor, paintTower, roomShade, setLaptop, setRoomLit, type TowerPaint } from "./art/towerPaint";
import { createMockOfficeBus, type LabelAnchor, type MockOfficeBus, type OfficeAwardee, type OfficeBus, type ScreenRect } from "../bus";
import { OFFLINE_ALPHA } from "../world/RemoteFloor";
import {
  MINI_GAP,
  MINI_LABEL,
  MINI_ROOF,
  MINI_W,
  miniTower,
  sideReserve,
  sideSlots,
  streetOrder,
  streetSplit,
  subjectOf,
  type StreetBuilding,
} from "./towerStreet";
import { TrophyOverlay } from "../entities/TrophyOverlay";
import { resolveAwardeeSeat } from "../awardee";
import { bindHoverGate, worldToScreen } from "../sceneUtil";
import {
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
  FAR_ZOOM,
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
import { HERE_BUILDING, type TowerDebugInfo, type TowerHost, type TowerRepo, type TowerSnapshot } from "./towerTypes";

const S = TILE_SIZE;
/** 끌기로 볼 만큼 움직였는가(화면 px). */
const DRAG_START_PX = 6;
/** 답 대기 불빛 깜박임 주기(ms). */
const BLINK_MS = 520;
const SIGN_FONT = 11;

/** 렌더러 해상도 = 기기 픽셀 비율(정수로 반올림, 1~3). 글씨(Text)는 따로 정하지 않아 이 값을 따른다. */
function deviceResolution(): number {
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  return Math.min(3, Math.max(1, Math.round(dpr)));
}
/** 간판 판(월드 px): 왼쪽 벽 위. 오른쪽 끝에 상태 등. */
const SIGN_X = S + 3;
const SIGN_DY = SLAB_PX + 3;
const SIGN_W = 62;
const SIGN_H = 11;
/** 처음 맞춤을 따라 하는 시간(ms) — 세션·등록부가 늦게 들어와도 맞추되, 그 뒤로는 카메라가 혼자 움직이지 않는다. */
const AUTO_FIT_MS = 5000;
/** 트랙패드 오므리기(Ctrl+휠)를 배율 한 단계로 모으는 양. */
const WHEEL_ZOOM_STEP = 60;
/** 멀리 보기 사람 점 색: 쉼. */
const DOT_IDLE = 0xc9d2e3;
/** 오므리기·벌리기를 배율 한 단계로 모으는 손가락 거리 비. */
const PINCH_STEP = 1.3;
/** 다른 건물로 옮겨 갈 때 미끄러지는 시간(ms). */
const SLIDE_MS = 320;
const LIGHT_COLORS: Record<TowerLight, number> = {
  alert: STATE_COLORS.alert,
  lit: STATE_COLORS.lit,
  unread: STATE_COLORS.unread,
  dim: STATE_COLORS.dim,
  dark: STATE_COLORS.dark,
};
/** 간판 판 색(저장소 층 / 고정 층)과 글씨. */
const SIGN_COLORS = {
  repo: { board: 0x4a2f1e, edge: 0x2a1a10, text: 0xffeccb },
  fixed: { board: 0x2c3442, edge: 0x161b24, text: 0xe6eefc },
} as const;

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
  /** 처음 맞춤을 멀리 보기 배율로(폰). 맞춤 단추·사람이 만진 뒤에는 보통 맞춤이다. */
  startFar?: boolean;
  /** 터치로 로비 캐릭터를 골랐다·풀었다(null). 호스트가 ‘층을 누르면 시작’ 안내를 띄운다. */
  onPickChanged?: (agentId: string | null) => void;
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
  /** 크게 보는 건물(이 머신 또는 연동 머신)과 그 양옆 건물. */
  private subjectId = HERE_BUILDING;
  private sub: StreetBuilding;
  private street: { left: StreetBuilding[]; right: StreetBuilding[] } = { left: [], right: [] };
  /** 다른 머신 건물을 볼 때 그 캐릭터 상태를 넣는 가짜 버스(이 머신 건물이면 null). */
  private worldMock: MockOfficeBus | null = null;
  private streetLayer = new Container();
  private streetG = new Graphics();
  private streetLabels = new Map<string, Text>();
  private streetHits = new Map<string, Container>();
  private streetDrawn: { id: string; online: boolean; x: number; y: number }[] = [];
  /** 옆 건물 자리(화면 px, 왼쪽·오른쪽). */
  private sideL = 0;
  private sideR = 0;
  private slideMs = 0;
  private slideFrom = 0;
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
  private outsideLayer = new Container();
  private art: TowerArt | null = null;
  private time: TimeOfDay = "night";
  private paint: TowerPaint | null = null;
  private car?: Sprite;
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
  /** 터치로 고른 로비 캐릭터(층을 누르면 그 저장소에서 시작). */
  private picked: string | null = null;
  /** 마지막 누름의 포인터 종류(`mouse`·`touch`·`pen`). */
  private lastPointerType = "mouse";
  /** 화면에 닿은 손가락(DOM 포인터 id → 창 좌표). */
  private touches = new Map<number, { x: number; y: number }>();
  /** 두 손가락 배율 중(손가락이 다 떨어질 때까지 끌기·누르기를 받지 않는다). */
  private pinch: { dist: number } | null = null;
  private domPointer: Array<[string, (e: PointerEvent) => void]> = [];
  /** 호스트가 그리기를 멈추게 했다(탭이 숨었다). */
  private paused = false;

  constructor(private opts: TowerSceneOptions) {
    this.host = opts.host;
    this.theme = opts.theme ?? THEMES.midnight;
    this.time = timeOfDay(this.theme.id);
    const canvas = opts.canvas;
    // 클릭은 호스트의 "캐릭터 열기"로, hover 카드는 창 좌표로 넘긴다(캔버스가 화면 어디에 있든).
    this.bus = {
      ...opts.host.bus,
      emitAgentClicked: (id) => this.onAgentTap(id),
      emitAgentHoverChanged: (id, x, y) => {
        const rect = canvas.getBoundingClientRect();
        opts.host.bus.emitAgentHoverChanged(id, x + rect.left, y + rect.top);
      },
    };
    this.snap = opts.host.snapshot();
    this.sub = this.pickSubject(this.snap);
    this.workers = this.computeWorkers();
    this.layout = buildTower({ repos: this.sub.repos, demand: towerDemand(this.workers) });
    this.far = buildFarBands(this.layout.floors, S);
    this.sortableLayer.sortableChildren = true;
    this.world = this.makeWorld();
    this.dropLabel = new Text({ text: "", style: { fontFamily: "DungGeunMo", fontSize: SIGN_FONT, fill: 0xffffff } });
    this.dropLabel.anchor.set(0.5, 1);
  }

  /** 스냅샷에서 크게 볼 건물을 고르고 양옆 건물을 정한다. */
  private pickSubject(snap: TowerSnapshot): StreetBuilding {
    const split = streetSplit(streetOrder(snap), subjectOf(snap));
    this.subjectId = split.subject.id;
    this.street = { left: split.left, right: split.right };
    return split.subject;
  }

  /** 이 머신 건물을 크게 보는가(층 순서·끌어 시작·빈 책상·보스 책상·서버 랙은 이 머신 것이다). */
  private get here(): boolean {
    return this.sub.here;
  }

  /** 크게 볼 건물의 캐릭터 세계. 다른 머신 건물이면 상태를 스냅샷에서 넣는 가짜 버스를 쓴다(클릭·hover는 호스트로). */
  private makeWorld(): OfficeWorld {
    let bus = this.bus;
    this.worldMock = null;
    if (!this.sub.here) {
      const mock = createMockOfficeBus();
      this.worldMock = mock;
      bus = { ...mock, emitAgentClicked: this.bus.emitAgentClicked, emitAgentHoverChanged: this.bus.emitAgentHoverChanged };
    }
    return new OfficeWorld({
      bus,
      characterLayer: this.sortableLayer,
      overlayLayer: this.overlayLayer,
      map: this.layout.map,
      onDesksChanged: () => {
        this.updateDeskHits();
        this.updateTrophy();
      },
      assignDesks: (candidates) => this.assign(candidates.map((c) => c.id)),
      lift: !(this.host.reducedMotion?.() ?? false),
      queueMoreText: this.snap.text.queueMore,
      // 답 대기 캐릭터는 로비 줄 대신 자기 층 책상(책상이 다 찼으면 그 층 선 자리)에서 기다린다.
      queue: false,
    });
  }

  /** 다른 머신 건물: 스냅샷의 CLI·답 대기·끊김을 캐릭터에 넣는다. */
  private applyRemoteStates(): void {
    const mock = this.worldMock;
    if (!mock) return;
    for (const c of this.sub.characters) {
      mock.triggerAgentCliChanged(c.id, c.atWork ? "remote" : null);
      mock.triggerNotificationChanged(c.id, c.waiting);
      this.world.setAgentAlpha(c.id, this.sub.online ? 1 : OFFLINE_ALPHA);
    }
  }

  /** 에이전트 CLI가 떠 있거나 답을 기다리는 캐릭터 → 그 세션 저장소 층. 둘 다 아니게 되면 로비 라운지로 간다. */
  private computeWorkers(): TowerWorker[] {
    const sub = this.sub;
    return sub.characters.filter((c) => c.atWork || c.waiting).map((c) => ({ id: c.id, floorId: floorIdOfRepoKey(sub.repos, c.repoKey) }));
  }

  /** OfficeWorld의 책상 배정 자리: 이 층에 선 캐릭터 중 일하는·답 대기 캐릭터만 자기 층 책상(모자라면 선 자리)에 둔다. */
  private assign(present: readonly string[]): Map<string, DeskSlot> {
    const here = new Set(present);
    const plan = assignTowerDesks(this.layout, this.workers.filter((w) => here.has(w.id)), this.seats);
    this.seats = new Map([...plan].map(([id, s]) => [id, { floorId: s.floorId, slot: s.slot }]));
    return new Map([...plan].map(([id, s]) => [id, s.desk]));
  }

  async init(): Promise<void> {
    const art = await TowerArt.load();
    if (this.destroyed) {
      art.destroy();
      return;
    }
    this.art = art;
    await this.app.init({
      canvas: this.opts.canvas,
      background: SKY[this.time].top,
      antialias: false,
      roundPixels: true,
      // 화면 밀도 그대로 그린다: 픽셀아트는 정수 배율 nearest라 그대로 또렷하고, 글씨는 기기 픽셀로 래스터돼 흐리지 않다.
      resolution: deviceResolution(),
      autoDensity: true,
      resizeTo: this.opts.canvas.parentElement ?? undefined,
    });
    if (this.destroyed) {
      // init 전에 버려진 씬(StrictMode 두 번 마운트): 이제 렌더러가 있으니 GPU 자원을 바로 놓는다.
      this.app.destroy(true, { children: true, texture: true });
      return;
    }
    this.worldContainer.addChild(this.outsideLayer, this.floorLayer, this.sortableLayer, this.overlayLayer);
    this.farLayer.addChild(this.farBg, this.farDyn);
    this.farLayer.visible = false;
    this.streetLayer.addChild(this.streetG);
    // 옆 건물은 크게 보는 건물의 하늘·땅 위에 선다(바깥 풍경이 화면 폭 전체를 덮는다).
    this.app.stage.addChild(this.worldContainer, this.farLayer, this.streetLayer);
    this.overlayLayer.addChild(this.dropMark, this.dropLabel);
    this.dropMark.visible = false;
    this.dropLabel.visible = false;
    this.build();
    this.bindInput();
    this.started = true;
    this.world.syncAgents(this.sub.characters.map((c) => c.profile));
    this.applyRemoteStates();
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
      if (this.slideMs > 0) {
        this.slideMs = Math.max(0, this.slideMs - dt);
        this.applyCamera();
      }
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
      // 창이 밀도가 다른 화면으로 옮겨 갔다(크기는 그대로일 수 있다).
      if (deviceResolution() !== this.app.renderer.resolution) this.applyCamera();
      if (farDirty && this.camera.far) this.drawFarDynamic();
      if (farDirty && this.streetDrawn.length) this.drawStreet();
      this.publishLabelAnchors();
    };
    this.app.ticker.add(this.tickerCallback);

    const parent = this.opts.canvas.parentElement;
    if (parent) {
      this.ro = new ResizeObserver(() => this.applyCamera());
      this.ro.observe(parent);
    }
    this.onWake = () => {
      this.syncTicker();
      if (!document.hidden) this.applyCamera();
    };
    document.addEventListener("visibilitychange", this.onWake);
    window.addEventListener("focus", this.onWake);
    this.syncTicker();
  }

  /** 그리기를 멈춘다(호스트 화면에서 타워가 숨었다)·다시 한다. 문서가 숨어도 멈춘다. */
  setPaused(paused: boolean): void {
    this.paused = paused;
    this.syncTicker();
  }

  private syncTicker(): void {
    if (!this.started) return;
    const run = !this.paused && !document.hidden;
    const ticker = this.app.ticker;
    if (run && !ticker.started) {
      ticker.start();
      this.applyCamera();
    } else if (!run && ticker.started) ticker.stop();
  }

  /** 스냅샷을 다시 읽는다. 층 모양이 바뀌면 맵을 새로 짓고, 아니면 간판·불빛·책상만 고친다. */
  refresh(): void {
    this.snap = this.host.snapshot();
    const before = this.subjectId;
    const order = streetOrder(this.snap).map((b) => b.id);
    this.sub = this.pickSubject(this.snap);
    this.workers = this.computeWorkers();
    const next = buildTower({ repos: this.sub.repos, demand: towerDemand(this.workers) });
    if (this.subjectId !== before) {
      this.switchBuilding(next, order.indexOf(this.subjectId) - order.indexOf(before));
      return;
    }
    const reshaped = next.shapeKey !== this.layout.shapeKey;
    if (reshaped) {
      this.layout = next;
      this.far = buildFarBands(this.layout.floors, S);
    } else this.layout = { ...this.layout, floors: this.layout.floors.map((f, i) => ({ ...f, repo: next.floors[i].repo })) };
    this.world.setLiftEnabled(!(this.host.reducedMotion?.() ?? false));
    if (this.snap.text.queueMore) this.world.setQueueMoreText(this.snap.text.queueMore);
    if (this.picked && !this.sub.characters.some((c) => c.id === this.picked && !c.atWork)) this.setPicked(null);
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
    this.world.syncAgents(this.sub.characters.map((c) => c.profile));
    this.applyRemoteStates();
    this.updateDeskHits();
    this.updateLights();
    this.farKey = ""; // 이름·층이 바뀌었을 수 있다
    if (this.autoFit && this.elapsedMs < AUTO_FIT_MS) this.fitNow();
    else this.applyCamera();
  }

  /**
   * 크게 보는 건물이 바뀌었다: 맵·캐릭터 세계를 새로 짓고 그 건물을 맞춤 배율로 본다. `dir`은 거리에서 옮겨 간 쪽(양수 = 오른쪽
   * 건물로) — 새 건물이 그쪽에서 미끄러져 들어온다(동작 줄이기면 바로).
   */
  private switchBuilding(next: TowerLayout, dir: number): void {
    this.layout = next;
    this.far = buildFarBands(this.layout.floors, S);
    this.seats.clear();
    this.cancelDrag();
    this.setPicked(null);
    if (this.started) this.teardown();
    this.world.destroy();
    this.world = this.makeWorld();
    if (!this.started) return;
    this.build();
    this.world.syncAgents(this.sub.characters.map((c) => c.profile));
    this.applyRemoteStates();
    this.updateDeskHits();
    this.updateLights();
    this.farKey = "";
    const reduced = this.host.reducedMotion?.() ?? false;
    const f = this.frame();
    this.slideFrom = reduced || !dir ? 0 : Math.sign(dir) * Math.min(260, Math.round(f.viewW / 3));
    this.slideMs = this.slideFrom ? SLIDE_MS : 0;
    this.autoFit = false;
    this.fitNow();
  }

  setTheme(theme: ThemeDef): void {
    if (theme === this.theme) return;
    this.theme = theme;
    this.time = timeOfDay(theme.id);
    if (!this.started) return;
    this.app.renderer.background.color = SKY[this.time].top;
    this.teardown();
    this.build();
    this.farKey = "";
    this.applyCamera();
    this.updateLights();
  }

  // ── 짓기 ─────────────────────────────────────────────────────────

  private build(): void {
    const art = this.art!;
    const paint = paintTower(art, this.layout, this.time);
    this.paint = paint;
    this.outsideLayer.addChild(paint.outside);
    this.built.push(paint.outside);
    // 층마다 따로 굽는다(화면 밖 층 숨기기·텍스처 크기 한도). 옥상·기초는 맨 위·맨 아래 층에 붙어 있다.
    this.floorTiles = new Container();
    const floors = this.layout.floors;
    paint.floors.forEach((fp, i) => {
      const f = fp.floor;
      this.floorTiles!.addChild(fp.back);
      const y0 = i === 0 ? -3 : f.y;
      const y1 = i === floors.length - 1 ? this.layout.map.height : f.y + f.h;
      this.cull.push({ obj: fp.back, y0, y1 });
      for (const s of fp.front) {
        this.sortableLayer.addChild(s);
        this.furniture.push(s);
        this.cull.push({ obj: s, y0: f.y, y1: f.y + f.h });
      }
    });
    this.floorLayer.addChildAt(this.floorTiles, 0);
    this.updateRooms(true);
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

  /** 방 불빛(저장소 층은 일하는 사람이 있거나 볼 일이 있으면 켠다)과 노트북. 바뀐 층만 다시 굽는다. */
  private updateRooms(first = false): void {
    const paint = this.paint;
    const art = this.art;
    if (!paint || !art) return;
    const repos = new Map<string, TowerRepo>(this.sub.repos.map((r) => [r.id, r]));
    const taken = new Set<number>();
    for (const c of this.sub.characters) {
      const d = this.world.deskOf(c.id);
      if (d) taken.add(d.index);
    }
    for (const fp of paint.floors) {
      const f = fp.floor;
      let lit = true;
      let working = true;
      if (f.kind === "repo") {
        const r = repos.get(f.id);
        const light = r && this.sub.online ? towerLight(r.state, r.workers) : "dark";
        lit = light !== "dark";
        working = light === "lit" || light === "alert";
      } else if (f.kind === "server") working = false;
      // 끊긴 머신 건물은 불을 끈다.
      if (!this.sub.online) {
        lit = f.kind === "lobby";
        working = false;
      }
      let changed = setRoomLit(art, fp, this.time, lit, working);
      for (const d of f.desks) {
        const before = fp.laptops.get(d.index)?.texture;
        setLaptop(art, fp, d.index, taken.has(d.index), working);
        if (fp.laptops.get(d.index)?.texture !== before) changed = true;
      }
      if (changed || first) {
        if (first) fp.back.cacheAsTexture({ scaleMode: "nearest" });
        else fp.back.updateCacheTexture();
      }
    }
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
    const s = new Sprite(this.art!.texture("car_closed"));
    this.keep(s);
    this.car = s;
    this.carOpen = null;
    this.updateCar();
  }

  private updateCar(): void {
    const s = this.car;
    if (!s || s.destroyed || !this.art) return;
    const car = this.world.liftCar();
    s.visible = !!car && !this.camera.far;
    if (!car) return;
    s.position.set(car.tx * S, Math.round(car.y) - s.height);
    if (this.carOpen === car.doorsOpen) return;
    this.carOpen = car.doorsOpen;
    s.texture = this.art.texture(car.doorsOpen ? "car_open" : "car_closed");
    s.tint = this.time === "crt" ? 0x9cf0b0 : 0xffffff;
  }

  private teardown(): void {
    if (this.floorTiles) {
      this.floorLayer.removeChild(this.floorTiles);
      for (const c of this.floorTiles.children) c.cacheAsTexture(false);
      this.floorTiles.destroy({ children: true });
      this.floorTiles = undefined;
    }
    this.paint = null;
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

  /** 지하 서버실 랙. 누르면 저장소 점검(OfficeScene의 공용 서버 랙과 같은 동작). */
  private buildRacks(): void {
    const art = this.art!;
    const { w, h } = art.size("rack");
    for (const r of this.layout.racks) {
      const rack = new Container();
      rack.position.set(r.tx * S + S / 2 - w / 2, (r.ty + 1) * S - h);
      const s = art.sprite("rack", 0, 0, rack);
      if (this.time === "crt") s.tint = 0x9cf0b0;
      if (this.here) {
        rack.eventMode = "static";
        rack.cursor = "pointer";
        rack.hitArea = new Rectangle(0, 0, w, h);
        rack.on("pointertap", () => this.bus.emitRepositoryServerClicked());
      }
      this.keep(rack, this.floorLayer, [r.ty - 2, r.ty + 1]);
    }
  }

  /** 로비 보스 책상: 누르면 휴가 토글, 휴가면 텐트 카드. */
  private buildBossDesk(): void {
    const rect = this.layout.map.bossDesk;
    if (!rect || !this.here) return;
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
    const label = new Text({ text: this.snap.text.vacation, style: { fontFamily: "DungGeunMo", fontSize: SIGN_FONT, fill: SIGN_COLORS.repo.board } });
    label.anchor.set(0.5, 0.5);
    label.position.set(1 - 2.25, -3.5);
    sign.addChild(label);
    board.poly([9, -7, 11.5, 0, 7, 0]).fill(0xb08a5a).poly([-7, 0, 7, 0, 9, -7, -5, -7]).fill(0xfff2d6);
    // 안내 데스크 위(데스크 높이 17).
    sign.position.set((rect.x + rect.w / 2) * S, (rect.y + rect.h) * S - this.art!.size("reception").h);
    sign.visible = this.vacationOn;
    this.keep(sign, this.overlayLayer);
    this.bossSign = sign;
    this.bossSignLabel = label;
  }

  /** 층 간판(왼쪽 벽 위)과 상태 등(간판 오른쪽 끝). 저장소 층 간판은 누르면 상세, 끌면 층 순서. 로비 간판은 저장소 없음 상세. */
  private buildSigns(): void {
    for (const floor of this.layout.floors) {
      const repoFloor = floor.kind === "repo";
      const col = repoFloor ? SIGN_COLORS.repo : SIGN_COLORS.fixed;
      const root = new Container();
      root.position.set(SIGN_X, floor.y * S + SIGN_DY);
      const board = new Graphics();
      root.addChild(board);
      const label = new Text({ text: "", style: { fontFamily: "DungGeunMo", fontSize: SIGN_FONT, fill: col.text } });
      label.anchor.set(0, 0.5);
      label.position.set(4, SIGN_H / 2);
      root.addChild(label);
      const shade = this.time === "crt" ? 0x9cf0b0 : 0xffffff;
      const stripe = repoFloor ? repoWallTint(floor.repo?.key ?? floor.id) : floor.kind === "lobby" ? WALL_TINT.lobby : 0x8fa0b8;
      board
        .rect(-1, -1, SIGN_W + 2, SIGN_H + 2).fill(mulColor(col.edge, shade))
        .rect(0, 0, SIGN_W, SIGN_H).fill(mulColor(col.board, shade))
        .rect(0, 0, 2, SIGN_H).fill(mulColor(stripe, shade))
        .rect(2, 0, SIGN_W - 2, 1).fill({ color: 0xffffff, alpha: 0.12 })
        .rect(SIGN_W - 9, 2, 7, SIGN_H - 4).fill(mulColor(col.edge, shade));
      if (this.here && (repoFloor || floor.id === LOBBY_ID)) {
        root.eventMode = "static";
        root.cursor = repoFloor ? "grab" : "pointer";
        root.hitArea = new Rectangle(0, 0, SIGN_W, SIGN_H);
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
      lights.position.set(SIGN_W - 8, 3);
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
    const max = (SIGN_W - 14) * scale;
    for (const s of this.signs) {
      const floor = this.layout.floors.find((f) => f.id === s.floor.id) ?? s.floor;
      s.floor = floor;
      const name = this.signName(floor);
      s.name = name;
      s.label.scale.set(1 / scale);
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

  /** 간판 상태 등: 저장소 층은 상태대로(답 대기는 깜박임, 안 읽음은 흰 점), 로비·회의실은 늘 켜짐, 서버실은 흐림. */
  private updateLights(): void {
    if (!this.started) return;
    const repos = new Map<string, TowerRepo>(this.sub.repos.map((r) => [r.id, r]));
    for (const s of this.signs) {
      let light: TowerLight;
      if (!this.sub.online) light = "dark";
      else if (s.floor.kind === "repo") {
        const r = repos.get(s.floor.id);
        light = r ? towerLight(r.state, r.workers) : "dark";
      } else light = s.floor.kind === "server" ? "dim" : "lit";
      const color = light === "alert" && !this.blinkOn ? LIGHT_COLORS.dim : LIGHT_COLORS[light];
      const g = s.lights.clear();
      g.rect(0, 0, 5, SIGN_H - 6).fill(color);
      if (light === "alert" || light === "lit") g.rect(-1, -1, 7, SIGN_H - 4).fill({ color, alpha: 0.35 });
      if (light === "unread") g.rect(1, 1, 2, 2).fill(0xffffff);
    }
  }

  /** 저장소 층 책상마다 누르기 영역(좌석 + 상판 2×2 칸). 빈 책상만 받는다 → 쉬는 캐릭터 고르기. */
  private buildDeskHits(): void {
    if (!this.here) return;
    for (const floor of this.layout.floors) {
      if (floor.kind !== "repo") continue;
      for (const desk of floor.desks) {
        const hit = new Container();
        hit.position.set(desk.seat.tx * S + S / 2 - S, (desk.seat.ty + 1) * S - 28);
        hit.hitArea = new Rectangle(0, 0, 2 * S, 28);
        hit.cursor = "pointer";
        hit.on("pointertap", () => this.host.requestStart(floor.id, this.takePick()));
        this.keep(hit, this.floorLayer, [desk.seat.ty - 1, desk.seat.ty + 1]);
        this.deskHits.push({ floorId: floor.id, desk, hit });
      }
    }
    this.updateDeskHits();
  }

  private updateDeskHits(): void {
    const taken = new Set<number>();
    for (const c of this.sub.characters) {
      const d = this.world.deskOf(c.id);
      if (d) taken.add(d.index);
    }
    for (const h of this.deskHits) h.hit.eventMode = taken.has(h.desk.index) ? "none" : "static";
    this.updateRooms();
  }

  private updateTrophy(): void {
    if (!this.trophy) return;
    if (!this.here) {
      this.trophy.setVisible(false);
      return;
    }
    // 선 자리(음수 인덱스)에는 책상이 없다.
    const seat = resolveAwardeeSeat(this.awardee?.agentId ?? null, (id) => {
      const d = this.world.deskOf(id);
      return d && d.index >= 0 ? d : null;
    });
    if (!seat) {
      this.trophy.setVisible(false);
      return;
    }
    // 책상 왼쪽 끝 위(노트북은 오른쪽).
    const floorY = (seat.ty + 1) * S;
    this.trophy.root.position.set(seat.tx * S + S / 2 - 9, floorY - (this.art?.size("desk").h ?? 13));
    this.trophy.root.zIndex = floorY - 0.5;
    this.trophy.setVisible(true);
  }

  // ── 입력 ─────────────────────────────────────────────────────────

  private bindInput(): void {
    const stage = this.app.stage;
    stage.eventMode = "static";
    stage.hitArea = this.app.screen;
    stage.on("pointerdown", (e: FederatedPointerEvent) => {
      if (e.button !== 0 || this.drag || this.pinch) return;
      const agentId = this.camera.far ? null : this.world.agentOfTarget(e.target as Container);
      const c = agentId ? this.sub.characters.find((x) => x.id === agentId) : undefined;
      // 로비에서 쉬는 캐릭터만 끈다(일하는 캐릭터는 누르면 터미널). 그 밖의 빈 곳은 끌어서 굴린다. 다른 머신 건물에서는 끌어 시작이 없다.
      if (agentId && c && !c.atWork && this.here) this.drag = { kind: "agent", agentId, x: e.global.x, y: e.global.y, moved: false };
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
    this.bindTouch();
  }

  /**
   * 손가락 추적(DOM 포인터 이벤트). Pixi 이벤트 시스템이 먼저 같은 이벤트를 받으므로(캔버스 등록이 먼저다) 두 번째 손가락이
   * 닿으면 여기서 끌기를 거두고 오므리기로 바꾼다. 포인터 종류는 캐릭터 누르기(고르기·열기)를 가른다.
   */
  private bindTouch(): void {
    const canvas = this.opts.canvas;
    const on = (type: string, fn: (e: PointerEvent) => void) => {
      canvas.addEventListener(type, fn as EventListener, true);
      this.domPointer.push([type, fn]);
    };
    on("pointerdown", (e) => {
      this.lastPointerType = e.pointerType || "mouse";
      if (e.pointerType !== "touch") return;
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.touches.size === 2) {
        this.cancelDrag();
        this.pinch = { dist: this.touchDist() };
      }
    });
    on("pointermove", (e) => {
      if (!this.touches.has(e.pointerId)) return;
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pinch = this.pinch;
      if (!pinch || this.touches.size < 2) return;
      const dist = this.touchDist();
      if (pinch.dist <= 0) {
        pinch.dist = dist;
        return;
      }
      const ratio = dist / pinch.dist;
      if (ratio < PINCH_STEP && ratio > 1 / PINCH_STEP) return;
      pinch.dist = dist;
      const pts = [...this.touches.values()];
      const midY = (pts[0].y + pts[1].y) / 2 - canvas.getBoundingClientRect().top;
      this.zoomBy(ratio > 1 ? 1 : -1, midY);
    });
    const lift = (e: PointerEvent) => {
      if (!this.touches.delete(e.pointerId)) return;
      if (this.touches.size === 0) this.pinch = null;
    };
    on("pointerup", lift);
    on("pointercancel", lift);
  }

  private touchDist(): number {
    const [a, b] = [...this.touches.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  /** 캐릭터를 눌렀다: 터치로 로비의 쉬는 캐릭터를 처음 누르면 고르고(층을 누르면 시작), 아니면 연다. */
  private onAgentTap(agentId: string): void {
    if (this.pinch) return;
    const c = this.sub.characters.find((x) => x.id === agentId);
    if (this.lastPointerType === "touch" && this.here && c && !c.atWork && this.picked !== agentId) {
      this.setPicked(agentId);
      return;
    }
    this.setPicked(null);
    this.host.openCharacter(agentId);
  }

  private setPicked(agentId: string | null): void {
    if (this.picked === agentId) return;
    if (this.picked) this.world.setAgentAlpha(this.picked, 1);
    this.picked = agentId;
    // 고른 캐릭터는 살짝 흐리게(끌 때와 같은 ‘들림’ 표시는 없다) — 안내는 호스트가 띄운다.
    if (agentId) this.world.setAgentAlpha(agentId, 0.6);
    this.opts.onPickChanged?.(agentId);
  }

  /** 고른 캐릭터를 꺼내고 고르기를 푼다. */
  private takePick(): string | undefined {
    const id = this.picked ?? undefined;
    this.setPicked(null);
    return id;
  }

  private toWorld(gx: number, gy: number): { x: number; y: number } {
    const s = this.camera.scale || 1;
    return { x: (gx - this.camera.x) / s, y: (gy - this.camera.y) / s };
  }

  private onDragMove(e: FederatedPointerEvent): void {
    const d = this.drag;
    if (!d || this.pinch) return;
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
    if (this.pinch) return;
    if (d.kind === "pan") {
      if (d.moved) return;
      if (this.camera.far) this.onFarTap(e.global.y);
      else if (this.picked) this.onPickedTap(e);
      return;
    }
    const w = this.toWorld(e.global.x, e.global.y);
    if (d.kind === "sign") {
      if (!d.moved) {
        const agent = this.takePick();
        if (agent) this.host.requestStart(d.repoId, agent);
        else this.host.openFloor(d.repoId);
        return;
      }
      const ids = towerRepoOrder(this.sub.repos).map((r) => r.id).reverse();
      const next = reorderFloors(ids, d.repoId, repoDropIndex(this.layout, Math.floor(w.y / S)));
      if (next.join("\n") !== ids.join("\n")) this.host.reorderFloors(next);
      return;
    }
    if (!d.moved) return; // 그냥 누름 — 캐릭터 클릭(pointertap)이 처리한다
    const floor = floorAtRow(this.layout, Math.floor(w.y / S));
    if (floor?.kind === "repo") this.host.requestStart(floor.id, d.agentId);
  }

  /** 캐릭터를 고른 채 빈 곳을 눌렀다: 저장소 층이면 거기서 시작, 아니면 고르기를 푼다. 빈 책상은 그 누르기가 맡는다. */
  private onPickedTap(e: FederatedPointerEvent): void {
    if (this.deskHits.some((h) => h.hit === e.target)) return;
    const agent = this.takePick();
    if (!agent || e.target !== this.app.stage) return;
    const w = this.toWorld(e.global.x, e.global.y);
    const floor = floorAtRow(this.layout, Math.floor(w.y / S));
    if (floor?.kind === "repo") this.host.requestStart(floor.id, agent);
  }

  private cancelDrag(): void {
    const d = this.drag;
    this.drag = null;
    if (d?.kind === "sign" && !d.sign.root.destroyed) {
      d.sign.root.y = d.sign.floor.y * S + SIGN_DY;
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
      this.dropLabel.position.set(w / 2, floor.y * S + SIGN_DY + SIGN_H);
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
    return { x: x + (SIGN_X + SIGN_W / 2) * scale, y: y + (floor.y * S + SIGN_DY + SIGN_H / 2) * scale };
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
      agents: Object.fromEntries(this.sub.characters.map((c) => [c.id, this.agentFloorDebug(c.id)])),
      building: this.subjectId,
      street: this.streetDrawn.map((b) => ({ ...b })),
      running: this.started && this.app.ticker.started,
      picked: this.picked,
    };
  }

  /** 캐릭터 몸 가운데의 캔버스 좌표(멀리 보기·그리기 전·없는 캐릭터면 null) — 화면 확인 스크립트가 끌기·누르기에 쓴다. */
  locateAgent(agentId: string): { x: number; y: number } | null {
    if (!this.started || this.camera.far) return null;
    const p = this.world.positionOf(agentId);
    if (!p) return null;
    const { scale, x, y } = this.camera;
    return { x: x + p.x * scale, y: y + (p.y - 7) * scale };
  }

  /** 옆 건물 가운데의 캔버스 좌표(그리지 않았으면 null). */
  locateBuilding(id: string): { x: number; y: number } | null {
    const b = this.streetDrawn.find((x) => x.id === id);
    return b ? { x: b.x, y: b.y } : null;
  }

  private agentFloorDebug(id: string): { floor: string | null; state: string | null } {
    const p = this.world.positionOf(id);
    const band = p ? bandAtPx(this.layout.map, p.y, S) : -1;
    return { floor: band >= 0 ? this.layout.floors[band]?.id ?? null : null, state: this.world.behaviorOf(id) };
  }

  /** 캐릭터의 층: 앉을 책상의 층 → 지금 서 있는 층 → 로비. */
  private floorOfAgent(agentId: string): string | null {
    if (!this.sub.characters.some((c) => c.id === agentId)) return null;
    const desk = this.world.deskOf(agentId);
    if (desk) return floorAtRow(this.layout, desk.seat.ty)?.id ?? LOBBY_ID;
    const p = this.world.positionOf(agentId);
    if (p) {
      const band = bandAtPx(this.layout.map, p.y, S);
      if (band >= 0) return this.layout.floors[band].id;
    }
    return LOBBY_ID;
  }

  /** 카메라 틀: 화면 폭에서 옆 건물 자리를 뺀 가운데 폭(건물은 그 안 가운데에 선다). */
  private frame(): TowerFrame {
    const parent = this.opts.canvas.parentElement;
    const fullW = parent?.clientWidth ?? 0;
    this.sideL = sideReserve(this.street.left.length, fullW);
    this.sideR = sideReserve(this.street.right.length, fullW);
    return {
      viewW: Math.max(0, fullW - this.sideL - this.sideR),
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
    for (const r of this.sub.repos) if (r.workers > 0 || r.state === "human" || r.state === "working") focus.add(r.id);
    const view = fitView(f, this.layout.floors, focus, S);
    // 폰은 처음에 멀리 보기로 연다(층 전체가 한 화면에, 띠를 누르면 들어간다).
    this.setView(this.opts.startFar && this.autoFit ? { zoom: FAR_ZOOM, fromBottom: view.fromBottom } : view);
  }

  private setView(view: TowerView): void {
    this.view = view;
    this.applyCamera();
  }

  /** 멀리 보기에서 띠를 눌렀다: 저장소·로비면 상세를 열고, 그 층으로 들어간다. */
  private onFarTap(gy: number): void {
    const band = farBandAt(this.far, gy - this.camera.y);
    const agent = this.takePick();
    if (!band) return;
    if (agent) {
      if (this.here && band.kind === "repo") this.host.requestStart(band.id, agent);
      return;
    }
    if (this.here && (band.kind === "repo" || band.kind === "lobby")) this.host.openFloor(band.id);
    this.focusFloor(band.id);
  }

  private applyCamera(): void {
    if (!this.started) return;
    const f = this.frame();
    if (f.viewW <= 0 || f.viewH <= 0) return;
    const view = this.app.renderer;
    const fullW = f.viewW + this.sideL + this.sideR;
    const res = deviceResolution();
    if (view.width !== fullW || view.height !== f.viewH || view.resolution !== res) view.resize(fullW, f.viewH, res);
    const prevScale = this.camera.scale;
    const wasFar = this.camera.far;
    const cam = towerCamera(f, this.view);
    // 옆 건물 자리만큼 옮기고, 다른 건물로 옮겨 가는 중이면 미끄러지는 만큼 더한다.
    const t = this.slideMs / SLIDE_MS;
    const slide = Math.round(this.slideFrom * t * t);
    this.camera = { ...cam, x: cam.x + this.sideL + slide };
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
    this.drawStreet();
    this.publishLabelAnchors();
  }

  // ── 옆 건물 ──────────────────────────────────────────────────────

  /** 크게 보는 건물의 땅(로비 바닥) 화면 y. */
  private groundY(): number {
    const lobby = this.layout.floors.find((f) => f.kind === "lobby");
    const row = lobby ? lobby.y + lobby.h : this.layout.map.height;
    if (this.camera.far) return this.camera.y + farYOfWorld(this.far, row * S);
    return this.camera.y + row * S * this.camera.scale;
  }

  /** 양옆 작은 건물(멀리 보기 띠). 자리에 다 못 들어가면 가까운 것부터 보인다(나머지는 건물 고르기 탭으로). */
  private drawStreet(): void {
    if (!this.started) return;
    const g = this.streetG.clear();
    const drawn: typeof this.streetDrawn = [];
    const ground = Math.round(this.groundY());
    const maxAbove = Math.max(24, ground - MINI_ROOF - MINI_LABEL - 6);
    const mainL = this.camera.x;
    const mainR = this.camera.x + this.camera.width;
    const right = this.street.right.slice(0, sideSlots(this.sideR));
    const leftSlots = sideSlots(this.sideL);
    const left = leftSlots ? this.street.left.slice(-leftSlots) : [];
    right.forEach((b, i) => drawn.push(this.drawMini(g, b, mainR + MINI_GAP + i * (MINI_W + MINI_GAP), ground, maxAbove)));
    left.forEach((b, i) => drawn.push(this.drawMini(g, b, mainL - (left.length - i) * (MINI_W + MINI_GAP), ground, maxAbove)));
    const keep = new Set(drawn.map((d) => d.id));
    for (const [id, label] of this.streetLabels) {
      if (keep.has(id)) continue;
      label.destroy();
      this.streetLabels.delete(id);
    }
    for (const [id, hit] of this.streetHits) {
      if (keep.has(id)) continue;
      hit.destroy();
      this.streetHits.delete(id);
    }
    this.streetDrawn = drawn;
  }

  /** 작은 건물 하나(왼쪽 x, 땅 y). 그린 자리의 가운데를 돌려준다. */
  private drawMini(g: Graphics, b: StreetBuilding, x: number, ground: number, maxAbove: number): { id: string; online: boolean; x: number; y: number } {
    const time = this.time;
    const sky = SKY[time];
    const tower = miniTower(b, maxAbove);
    const brick = mulColor(0xa4503a, sky.shade);
    const top = ground - tower.above - MINI_ROOF;
    // 길과 지붕 난간.
    g.rect(x - 6, ground, MINI_W + 12, 2).fill(mulColor(0x4a4c56, sky.shade));
    g.rect(x, top, MINI_W, MINI_ROOF).fill(brick);
    g.rect(x, top, MINI_W, 1).fill(mulColor(0xd88a64, sky.shade));
    for (const band of tower.bands) {
      const y = ground + band.y;
      g.rect(x, y, MINI_W, band.h).fill(brick);
      const wall = band.kind === "repo" ? repoWallTint(band.repoKey ?? band.id) : band.kind === "lobby" ? WALL_TINT.lobby : band.kind === "server" ? WALL_TINT.server : WALL_TINT.meeting;
      if (band.h >= 3) g.rect(x + 3, y + 1, MINI_W - 14, band.h - 1).fill(mulColor(wall, roomShade(time, band.lit)));
      g.rect(x + MINI_W - 9, y, 6, band.h).fill(0x1a1e28); // 승강로
      if (band.kind === "repo" && band.h >= 3 && band.light !== "dark") {
        const color = band.light === "alert" && !this.blinkOn ? LIGHT_COLORS.dim : LIGHT_COLORS[band.light];
        g.rect(x + MINI_W - 16, y + 1, 5, band.h - 2).fill(color);
      }
      const dot = Math.min(3, band.h - 2);
      if (dot >= 2) {
        const room = Math.max(0, Math.floor((MINI_W - 26) / (dot + 1)));
        band.people.slice(0, room).forEach((p, n) => {
          const color = p === "waiting" ? (this.blinkOn ? LIGHT_COLORS.alert : LIGHT_COLORS.dim) : p === "working" ? LIGHT_COLORS.lit : DOT_IDLE;
          g.rect(x + 5 + n * (dot + 1), y + band.h - dot - 1, dot, dot).fill(color);
        });
      }
    }
    const height = MINI_ROOF + tower.above + tower.below;
    if (!b.online) g.rect(x, top, MINI_W, height).fill({ color: 0x05070c, alpha: 0.5 });
    let label = this.streetLabels.get(b.id);
    if (!label) {
      label = new Text({ text: "", style: { fontFamily: "DungGeunMo", fontSize: 10, fill: 0xffffff, stroke: { color: 0x10131a, width: 3 } } });
      label.anchor.set(0.5, 1);
      this.streetLayer.addChild(label);
      this.streetLabels.set(b.id, label);
    }
    if (label.text !== b.name) {
      label.text = b.name;
      let cut = b.name;
      while (cut.length > 1 && label.width > MINI_W + 12) {
        cut = cut.slice(0, -1);
        label.text = `${cut}…`;
      }
    }
    label.position.set(x + MINI_W / 2, top - 2);
    label.alpha = b.online ? 1 : 0.6;
    let hit = this.streetHits.get(b.id);
    if (!hit) {
      const id = b.id;
      hit = new Container();
      hit.eventMode = "static";
      hit.cursor = "pointer";
      hit.on("pointerdown", (e: FederatedPointerEvent) => e.stopPropagation());
      hit.on("pointertap", () => this.host.openBuilding?.(id));
      this.streetLayer.addChild(hit);
      this.streetHits.set(b.id, hit);
    }
    hit.hitArea = new Rectangle(x - 4, top - MINI_LABEL, MINI_W + 8, height + MINI_LABEL);
    return { id: b.id, online: b.online, x: x + MINI_W / 2, y: top + height / 2 };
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
    const key = `${this.subjectId}|${this.sub.online}|${w}|${this.layout.shapeKey}|${this.far.bands.map((b) => this.farName(b.id)).join("\u0001")}|${this.theme.id}`;
    if (key !== this.farKey) {
      this.farKey = key;
      this.buildFarStatic(w);
    }
    this.drawFarDynamic();
  }

  private buildFarStatic(w: number): void {
    const time = this.time;
    const sky = SKY[time];
    const g = this.farBg.clear();
    for (const t of this.farLabels) t.destroy();
    this.farLabels = [];
    const brick = mulColor(0xa4503a, sky.shade);
    const repos = new Map<string, TowerRepo>(this.sub.repos.map((r) => [r.id, r]));
    // 옥상 난간과 기초.
    g.rect(0, -FAR_ROOF, w, FAR_ROOF).fill(brick);
    g.rect(0, -FAR_ROOF, w, 1).fill(mulColor(0xd88a64, sky.shade));
    g.rect(0, this.far.height, w, 3).fill(mulColor(0x4a4c56, sky.shade));
    this.far.bands.forEach((b) => {
      const floor = this.layout.floors.find((f) => f.id === b.id);
      let lit = true;
      if (floor?.kind === "repo") {
        const r = repos.get(b.id);
        lit = !!r && this.sub.online && towerLight(r.state, r.workers) !== "dark";
      } else if (!this.sub.online) lit = floor?.kind === "lobby";
      const wall = floor?.kind === "repo" ? repoWallTint(floor.repo?.key ?? floor.id) : floor?.kind === "lobby" ? WALL_TINT.lobby : floor?.kind === "server" ? WALL_TINT.server : WALL_TINT.meeting;
      g.rect(0, b.y, w, b.h).fill(brick);
      g.rect(4, b.y + 2, w - 20, b.h - 2).fill(mulColor(wall, roomShade(time, lit)));
      g.rect(4, b.y, w - 20, 2).fill(floor?.kind === "server" || floor?.kind === "lobby" ? 0x9aa0aa : 0xb4783e); // 바닥 단면
      g.rect(w - 14, b.y, 10, b.h).fill(0x1a1e28); // 승강로
      const label = new Text({
        text: this.farName(b.id),
        style: { fontFamily: "DungGeunMo", fontSize: b.h >= 16 ? 11 : 9, fill: 0xffffff, stroke: { color: 0x10131a, width: 3 } },
      });
      label.anchor.set(0, 0.5);
      label.position.set(8, b.y + b.h / 2 + 1);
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
    const repos = new Map<string, TowerRepo>(this.sub.repos.map((r) => [r.id, r]));
    const lightX = w - 16 - 3 * 14;
    for (const b of this.far.bands) {
      let light: TowerLight;
      if (!this.sub.online) light = "dark";
      else if (b.kind === "repo") {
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
    for (const c of this.sub.characters) {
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
      g.rect(w - 13, Math.round(fy) - 6, 8, 6).fill(car.doorsOpen ? LIGHT_COLORS.lit : 0x8a909c);
    }
  }

  private publishLabelAnchors(): void {
    if (!this.started) return;
    if (this.camera.far || !this.here) {
      // 멀리 보기와 다른 머신 건물에는 머리 위 이름표·회의실 표시가 없다(이름표 층은 이 머신 캐릭터만 그린다).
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
    for (const [type, fn] of this.domPointer) this.opts.canvas.removeEventListener(type, fn as EventListener, true);
    this.domPointer = [];
    this.unsub.forEach((u) => u());
    this.unsub = [];
    this.trophy?.destroy();
    this.trophy = undefined;
    for (const t of this.farLabels) t.destroy();
    this.farLabels = [];
    for (const t of this.streetLabels.values()) t.destroy();
    this.streetLabels.clear();
    this.streetHits.clear();
    this.world.destroy();
    const art = this.art;
    this.art = null;
    if (!this.started) {
      art?.destroy();
      return;
    }
    this.started = false;
    if (this.tickerCallback) this.app.ticker.remove(this.tickerCallback);
    this.app.destroy(true, { children: true, texture: true });
    art?.destroy();
  }
}

// src/renderer/office/OfficeScene.ts
//
// Pixi Application wrapper: init/resize/destroy + the fixed, integer-scale
// camera.
//
// Scope note (frozen): `OfficeWorld` owns entity diff-sync/behavior
// FSM/click hit-testing; this class only owns the Pixi Application
// lifecycle, static map render, camera, and the ticker->world.update() wire.
// The scene deliberately has no addAgent/removeAgent/setPending methods —
// `syncAgents` is the single entry point C ever needs.
//
// Dispose-safety note: `init()` is
// async, but React (StrictMode double-mount in particular) can invoke the
// effect cleanup — and thus `destroy()` — before `app.init()` has resolved.
// Pixi's `Application.renderer` is only assigned once `init()` completes, so
// calling `app.destroy()` beforehand throws (`this.renderer` is undefined).
// `destroy()` therefore guards on `started` and is a safe no-op pre-init;
// `useOfficeScene`'s `disposed` flag + init-`.then` callback performs the
// real teardown once init later resolves. This keeps `destroy()` idempotent
// and leak-free regardless of when it's called. `world.destroy()` runs
// unconditionally (before the `started` guard) since it only unsubscribes
// from `bus` and tears down entities — neither depends on the Pixi app being
// initialized, and it must not leak listeners on the pre-init destroy path.
import { Application, Container, Graphics, Rectangle, Text, type FederatedPointerEvent, type Texture, type Ticker } from "pixi.js";
import { i18n, t } from "../i18n";
import { TileRenderer } from "./map/TileRenderer";
import { BOSS_DESK_RECT, TILE_SIZE, type OfficeMap, type TileRect } from "./map/mapData";
import { tileCenterPx } from "./world/pathing";
import { OfficeWorld } from "./world/OfficeWorld";
import { RemoteFloor, type RemoteFloorView } from "./world/RemoteFloor";
import { THEMES } from "../theme/themes";
import type { ThemeDef } from "../theme/themes";
import { SCENES } from "./scenes/scenes";
import { awardFrameRectPx } from "./scenes/officeScene";
import type { SceneDef, SceneRender } from "./scenes/sceneTypes";
import type { LabelAnchor, OfficeAwardee, OfficeBus, ScreenRect } from "./bus";
import type { AgentProfile } from "./types";
import { awardeeEquals, resolveAwardeeSeat, shouldShowAwardFrame } from "./awardee";
import { TrophyOverlay } from "./entities/TrophyOverlay";
import { AwardFrameOverlay, awardPhotoSlotPx } from "./entities/AwardFrameOverlay";
import { awardPortraitTexture, loadAwardPortraitSource } from "./gen/awardPortraitTexture";
import { tauriApi } from "../ipc/tauriApi";

export interface OfficeSceneOptions {
  canvas: HTMLCanvasElement;
  bus: OfficeBus; // handed straight to this scene's `OfficeWorld` (3H)
  /** 테마(색 축). 기본은 테마 도입 이전 룩(midnight). */
  theme?: ThemeDef;
  /** 풍경(scene 축) — 맵 + 타일 드로잉. 기본은 사무실. */
  scene?: SceneDef;
  /** 머신 연동: 다른 머신 층의 캐릭터를 눌렀다(`기기id:캐릭터id`). */
  onRemoteClick?: (id: string) => void;
  /** 머신 연동: 다른 머신 층 캐릭터 hover(창 좌표). id=null이면 해제. */
  onRemoteHover?: (id: string | null, x: number, y: number) => void;
}

export class OfficeScene {
  private app: Application;
  private worldContainer: Container; // camera transform target
  private sortableLayer: Container; // furniture + characters (zIndex = worldY)
  private floorLayer: Container;
  private overlayLayer: Container;
  private ro?: ResizeObserver;
  private onWake?: () => void;
  private opts: OfficeSceneOptions;
  private started = false;
  private world: OfficeWorld;
  /** 다른 머신 층(머신 연동 호스트). 보일 때는 이 머신 캐릭터·책상 클릭을 숨긴다. */
  private remote: RemoteFloor;
  private remoteView: RemoteFloorView | null = null;
  /**
   * 이 머신 2층 이상(층 나누기). 1층(`world`)과 같은 버스를 받아 클릭·hover·터미널 열기·책상 지정·대기 줄이 똑같이
   * 동작한다. 보스 책상(휴가)·토의 회의실·트로피는 1층에만 있다. 보고 있는 층의 캐릭터만 세운다.
   */
  private upper: OfficeWorld;
  /** 이 머신 캐릭터 → 층 번호(없으면 1층). */
  private floorOf: ReadonlyMap<string, number> = new Map();
  /** 보고 있는 이 머신 층(1 = 1층). 다른 머신 층을 보는 동안에는 무시한다. */
  private localView = 1;
  /** 마지막으로 받은 이 머신 프로필(층을 바꿀 때 다시 나눠 세운다). */
  private profiles: readonly AgentProfile[] = [];
  private tickerCallback?: (ticker: Ticker) => void;
  private labelAnchorsWorld = new Map<string, LabelAnchor>();
  private labelAnchorsScreen = new Map<string, LabelAnchor>();
  // 마지막으로 알린 회의실 화면 사각형. undefined = 아직 한 번도 알리지 않음.
  private lastMeetingRoomRect: ScreenRect | null | undefined = undefined;
  // 현재 테마·풍경 + 전환 시 파기/재구축해야 하는 표시 객체 추적.
  // (캐릭터 엔티티는 sortableLayer를 공유하므로 레이어 통째 removeChildren은 불가.)
  private theme: ThemeDef;
  private scene: SceneDef;
  /** 현재 씬×테마로 확정된 렌더 바인딩(배경색 + 타일 드로잉). */
  private render: SceneRender;
  private floorTiles?: Container;
  private furnitureTiles: Container[] = [];
  private deskHits: Container[] = [];
  private bossHit?: Container;
  private repositoryServer?: Container;
  private bossSign?: Container;
  private bossSignBoard?: Graphics;
  private bossSignLabel?: Text;
  private offVacation?: () => void;
  private offHoverGate?: () => void;
  /** 휴가 팻말 글씨의 언어 갱신 구독 해제자. 씬은 여러 번 만들어졌다 없어지므로
   *  팻말을 파기하는 곳에서 반드시 함께 떼어 낸다 — 남으면 파기된 Pixi `Text`를
   *  건드리게 된다. */
  private offLanguage?: () => void;
  /** 휴가 모드 최신값 — 씬 재구축 후 팻말 표시 상태를 되살리기 위해 보관. */
  private vacationOn = false;
  // "이 달의 우수사원" 오피스 연출.
  private trophyOverlay?: TrophyOverlay;
  private awardFrame?: AwardFrameOverlay;
  private offAwardee?: () => void;
  /** 확정 수상자 최신값 — 씬 재구축 후 표시 상태를 되살리기 위해 보관(bus는 값이
   * 바뀔 때만 발화하므로 재구축 직후엔 replay가 안 온다 — vacationOn과 동일 이유). */
  private awardee: OfficeAwardee | null = null;
  private awardPortraitReq = 0;
  private awardPortraitTexture?: Texture;
  /** 디코드한 초상 원본 — 카메라 정수 스케일 S가 바뀌면 여기서 텍스처를 다시
   * 프리필터한다(IPC 재요청 없음). */
  private awardPortraitSrc?: HTMLCanvasElement;
  /** awardPortraitTexture가 어느 달의 것인지 — 같은 달이면 재구축 시 IPC를 다시 타지 않는다. */
  private awardPortraitFor?: string;
  /** 초상 텍스처를 프리필터한 카메라 정수 스케일 S. */
  private awardRenderScale = 1;

  constructor(opts: OfficeSceneOptions) {
    // hover/책상 메뉴는 fixed DOM이라 창 좌표를 받는다. 라벨 앵커는 캔버스
    // 내부 좌표를 유지하고, 포인터 이벤트에만 축소된 캔버스의 원점을 더한다.
    this.opts = {
      ...opts,
      bus: {
        ...opts.bus,
        emitAgentHoverChanged: (id, x, y) => {
          const rect = opts.canvas.getBoundingClientRect();
          opts.bus.emitAgentHoverChanged(id, x + rect.left, y + rect.top);
        },
        emitDeskClicked: (index, x, y) => {
          const rect = opts.canvas.getBoundingClientRect();
          opts.bus.emitDeskClicked(index, x + rect.left, y + rect.top);
        },
      },
    };
    this.theme = opts.theme ?? THEMES.midnight;
    this.scene = opts.scene ?? SCENES.office;
    this.render = this.scene.resolve(this.theme);
    this.app = new Application();
    this.worldContainer = new Container();
    this.floorLayer = new Container();
    this.sortableLayer = new Container();
    this.overlayLayer = new Container();
    this.sortableLayer.sortableChildren = true;
    // Constructed eagerly (doesn't need the Pixi renderer): `characterLayer`
    // is just a plain Container, and bus subscriptions are pure JS. Actual
    // entity creation only ever happens via `syncAgents`, which stays
    // guarded on `started` below.
    this.world = new OfficeWorld({
      bus: this.opts.bus,
      characterLayer: this.sortableLayer,
      overlayLayer: this.overlayLayer,
      map: this.scene.map,
      onDesksChanged: () => this.updateTrophy(), // 핫데스킹으로 수상자 책상이 바뀌면 트로피도 옮긴다
    });
    this.upper = new OfficeWorld({
      bus: this.opts.bus,
      characterLayer: this.sortableLayer,
      overlayLayer: this.overlayLayer,
      map: this.scene.map,
      upperFloor: true,
    });
    this.upper.setHidden(true);
    this.remote = new RemoteFloor({
      characterLayer: this.sortableLayer,
      overlayLayer: this.overlayLayer,
      map: this.scene.map,
      onClick: (id) => opts.onRemoteClick?.(id),
      onHover: (id, x, y) => {
        const rect = opts.canvas.getBoundingClientRect();
        opts.onRemoteHover?.(id, x + rect.left, y + rect.top);
      },
    });
  }

  /**
   * 머신 연동: 다른 머신의 층을 보이거나(view) 이 머신 층으로 돌아온다(null). 다른 층을 보는 동안에는 이 머신
   * 캐릭터를 숨기고, 책상 주인 지정·보스 책상·저장소 점검 클릭과 트로피·회의록 보드 자리를 끈다.
   * init 전에 불려도 값만 둔다.
   */
  setRemoteFloor(view: RemoteFloorView | null): void {
    this.remoteView = view;
    if (!this.started) return;
    this.applyFloor();
  }

  /**
   * 층 나누기: 이 머신 캐릭터의 층(`floorOf`, 없으면 1층)과 보고 있는 이 머신 층(1부터). 다른 머신 층을 보는
   * 동안에는 값만 둔다. init 전에 불려도 값만 둔다.
   */
  setLocalFloors(floorOf: ReadonlyMap<string, number>, view: number): void {
    if (floorOf === this.floorOf && view === this.localView) return;
    this.floorOf = floorOf;
    this.localView = Math.max(1, view);
    if (!this.started) return;
    this.applyFloor();
  }

  /** 이 머신 1층을 보고 있다(다른 머신 층도, 이 머신 위층도 아님). */
  private get onGroundFloor(): boolean {
    return this.remoteView === null && this.localView <= 1;
  }

  /** 보고 있는 이 머신 위층 번호(위층이 아니면 0). */
  private get upperView(): number {
    return this.remoteView === null && this.localView > 1 ? this.localView : 0;
  }

  /** 1층 월드에는 1층 캐릭터를, 위층 월드에는 보고 있는 위층 캐릭터를 세운다(안 보는 위층은 비운다). */
  private syncFloors(): void {
    const floorOf = this.floorOf;
    this.world.syncAgents(this.profiles, (id) => (floorOf.get(id) ?? 1) === 1);
    const upper = this.upperView;
    this.upper.syncAgents(this.profiles, (id) => upper > 1 && floorOf.get(id) === upper);
  }

  private applyFloor(): void {
    const remote = this.remoteView !== null;
    const ground = this.onGroundFloor;
    this.syncFloors();
    this.remote.show(this.remoteView);
    this.world.setHidden(!ground);
    this.upper.setHidden(this.upperView === 0);
    // 책상 주인 지정·저장소 점검은 이 머신 층이면 어느 층이든, 보스 책상(휴가)은 1층에서만.
    const mode = remote ? "none" : "static";
    for (const hit of this.deskHits) hit.eventMode = mode;
    if (this.bossHit) this.bossHit.eventMode = ground ? "static" : "none";
    if (this.bossSign) this.bossSign.visible = this.vacationOn && ground;
    if (this.repositoryServer) this.repositoryServer.eventMode = mode;
    this.updateTrophy();
    this.publishLabelAnchors();
  }

  /** 현재 풍경의 타일 맵 — 좌석/보스 책상/줄 슬롯/라운지의 단일 출처. */
  private get map(): OfficeMap {
    return this.scene.map;
  }

  /** 현재 맵의 보스 책상 사각형(맵이 안 들고 있으면 오피스 기본값). */
  private get bossDeskRect(): TileRect {
    return this.map.bossDesk ?? BOSS_DESK_RECT;
  }

  /** Async init. Awaited from the React hook. */
  async init(): Promise<void> {
    await this.app.init({
      canvas: this.opts.canvas,
      background: this.render.background, // init 전 setTheme()/setScene()가 왔어도 최신 값이 반영된다
      antialias: false, // pixel art: no AA
      roundPixels: true, // avoid subpixel rendering
      resolution: 1, // sharpness comes from the integer-scale camera, not DPR
      autoDensity: false,
      resizeTo: this.opts.canvas.parentElement ?? undefined,
    });

    this.worldContainer.addChild(this.floorLayer, this.sortableLayer, this.overlayLayer);
    this.app.stage.addChild(this.worldContainer);

    // Static map render.
    this.buildMapLayers();
    this.buildDeskHitAreas();
    this.buildBossDesk();
    this.buildRepositoryServer();
    this.buildAwardDisplays();

    this.applyCamera();
    this.started = true;
    if (!this.onGroundFloor) this.applyFloor();

    // 오버레이(터미널 창 등)가 캔버스를 덮고 있을 때 뒤의 캐릭터가 hover되는
    // 것을 차단. 유닛 테스트의 FakeApplication renderer에는 events가 없어
    // 옵셔널 체이닝으로 건너뛴다.
    const events = this.app.renderer.events;
    if (events?.features) {
      this.offHoverGate = bindHoverGate(events.features, this.opts.canvas);
    }

    // Drive entity FSM/movement/animation from Pixi's own frame clock —
    // never a real timer/Date.now (keeps `CharacterEntity.update` testable
    // and consistent with the rest of this subsystem's determinism rules).
    this.tickerCallback = (ticker) => {
      this.world.update(ticker.deltaMS);
      if (this.upperView) this.upper.update(ticker.deltaMS);
      this.remote.update(ticker.deltaMS);
      this.publishLabelAnchors();
    };
    this.app.ticker.add(this.tickerCallback);

    // Parent resize -> recompute camera (Pixi's resizeTo already matches canvas pixels).
    const parent = this.opts.canvas.parentElement;
    if (parent) {
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(parent);
    }

    // Wake (tab refocused / window restored) -> recompute camera. A minimized
    // window or hidden tab can report a 0-size parent while backgrounded;
    // `applyCamera()` bails out on that (see below), so the camera can go
    // stale until something explicitly recomputes it once real dimensions
    // are back. Skip while still hidden (`document.hidden`) since the
    // measurement would still be 0.
    this.onWake = () => {
      if (!document.hidden) this.resize();
    };
    document.addEventListener("visibilitychange", this.onWake);
    window.addEventListener("focus", this.onWake);
  }

  resize(): void {
    if (!this.started) return;
    this.applyCamera();
  }

  /** 현재 씬×테마 드로잉으로 정적 바닥/벽 레이어 + 가구를 (재)구축한다.
   *
   * `addChildAt(…, 0)`으로 floorLayer 맨 아래에 꽂는다(append가 아니라) —
   * 액자 오버레이(`buildAwardDisplays`)도 이제 floorLayer에 있고, `repaint()`는
   * 데스크/보스 히트영역·액자를 그대로 둔 채 이 메서드만 다시 불러 floorTiles를
   * 교체한다. append였다면 새 floorTiles가 기존 액자보다 나중에 추가돼 그 위를
   * 덮어버린다(벽 타일에 액자가 가려짐) — 맨 아래 고정이면 순서와 무관하게
   * 항상 바닥에 깔린다.
   */
  private buildMapLayers(): void {
    const tiles = new TileRenderer(this.map, TILE_SIZE, this.render.drawTile);
    this.floorTiles = tiles.build();
    this.floorLayer.addChildAt(this.floorTiles, 0);
    this.furnitureTiles = tiles.buildFurniture();
    this.sortableLayer.addChild(...this.furnitureTiles);
  }

  /**
   * 데스크 슬롯마다 데스크 쌍(2x1 타일)을 덮는 보이지 않는 히트영역을
   * floorLayer(최하단)에 만든다 — 캐릭터·가구보다 아래라서 캐릭터 클릭이
   * 항상 우선하고, 빈 책상 클릭만 여기로 떨어진다. 테마 전환과는 무관하고
   * (색이 없다), 풍경 전환에서는 좌석 좌표가 바뀌므로 재구축한다.
   */
  private buildDeskHitAreas(): void {
    for (const desk of this.map.desks) {
      const hit = new Container();
      // 좌석은 데스크 상판 바로 위 타일 — 상판 행은 seat.ty + 1.
      hit.position.set(desk.seat.tx * TILE_SIZE, (desk.seat.ty + 1) * TILE_SIZE);
      hit.eventMode = "static";
      hit.cursor = "pointer";
      hit.hitArea = new Rectangle(0, 0, TILE_SIZE * 2, TILE_SIZE);
      hit.on("pointertap", (e: FederatedPointerEvent) =>
        this.opts.bus.emitDeskClicked(desk.index, e.global.x, e.global.y),
      );
      this.floorLayer.addChild(hit);
      this.deskHits.push(hit);
    }
  }

  /** 보스 책상: 클릭 히트영역(휴가 토글) + "휴가중" 표지판(휴가 모드일 때만 표시). */
  private buildBossDesk(): void {
    const rect = this.bossDeskRect;
    const hit = new Container();
    hit.position.set(rect.x * TILE_SIZE, rect.y * TILE_SIZE);
    hit.eventMode = "static";
    hit.cursor = "pointer";
    hit.hitArea = new Rectangle(0, 0, TILE_SIZE * rect.w, TILE_SIZE * rect.h);
    hit.on("pointertap", () => this.opts.bus.emitBossDeskClicked());
    this.floorLayer.addChild(hit); // 데스크 히트영역과 동일 레이어(캐릭터 클릭 우선)
    this.bossHit = hit;

    // 책상 위 텐트 카드(/휴가중/\): 앞면 평행사변형 + 능선을 공유하는 뒤판 삼각형.
    const sign = new Container();
    const board = new Graphics();
    board.position.x = -2.25; // 뒤판 포함 전체 폭(-7~11.5)의 중심을 앵커(책상 중앙)에 정렬
    sign.addChild(board);
    this.bossSignBoard = board;
    // 글씨는 월드 배율에서 비정수 리샘플링으로 깨져, applyCamera가 1/scale로 상쇄한다.
    // 문구는 React 밖이라 언어를 바꿔도 저절로 안 바뀐다 — `languageChanged`를
    // 구독해 `.text`만 갈아 끼운다(씬 재구축 없이).
    const label = new Text({
      text: t("office:sign.vacation"),
      style: { fontFamily: "DungGeunMo", fontSize: 11, fill: this.theme.pixi.text },
      resolution: 2,
    });
    label.anchor.set(0.5, 0.5);
    label.position.set(1 - 2.25, -3.5);
    sign.addChild(label);
    this.bossSignLabel = label;
    const onLanguageChanged = (): void => {
      if (this.bossSignLabel) this.bossSignLabel.text = t("office:sign.vacation");
    };
    i18n.on("languageChanged", onLanguageChanged);
    this.offLanguage = () => i18n.off("languageChanged", onLanguageChanged);
    this.paintBossSign();
    const p = tileCenterPx({ tx: rect.x, ty: rect.y + rect.h - 1 });
    sign.position.set(p.x, p.y);
    // 풍경을 바꿔도 휴가 팻말이 사라지지 않도록 최신 휴가 상태로 복원한다
    // (bus는 값이 *바뀔 때만* 발화하므로 재구축 직후엔 아무 이벤트도 안 온다).
    sign.visible = this.vacationOn && this.onGroundFloor;
    // 글씨는 월드 배율을 1/scale로 상쇄한다(applyCamera와 같은 규칙) — 재구축
    // 직후 카메라가 다시 측정되지 못하는 경우에도 배율이 어긋나지 않게 여기서 건다.
    label.scale.set(1 / (this.worldContainer.scale.x || 1));
    this.overlayLayer.addChild(sign);
    this.bossSign = sign;

    this.offVacation = this.opts.bus.onVacationModeChanged((on) => {
      this.vacationOn = on;
      if (this.bossSign) this.bossSign.visible = on && this.onGroundFloor;
    });
  }

  /** 모든 풍경의 왼쪽 아래에 공용 서버 랙을 얹는다. 바닥 레이어에 있어
   * 캐릭터/가구 클릭이 우선하며, 씬 전환 때 히트영역과 함께 다시 만든다. */
  private buildRepositoryServer(): void {
    const width = 22;
    const height = 34;
    const rack = new Container();
    // 하단 벽 바로 위에 세워 벽 타일을 덮지 않고도 좌하단에 붙어 보이게 한다.
    rack.position.set(4, (this.map.height - 1) * TILE_SIZE - height);
    const art = new Graphics();
    // 작지만 한눈에 랙으로 읽히도록 외곽 캐비닛 안에 3개의 장비 베이,
    // 통풍구, 상태 LED와 받침발을 픽셀 단위로 분리한다.
    art.rect(2, 1, width - 4, height - 3).fill({ color: 0x080b12, alpha: 0.45 });
    art.rect(1, 0, width - 3, height - 4).fill({ color: this.theme.pixi.text, alpha: 0.9 });
    art.rect(3, 2, width - 7, height - 8).fill({ color: this.theme.pixi.laptopBody });
    art.rect(4, 3, width - 9, 2).fill({ color: this.theme.pixi.text, alpha: 0.4 });
    for (const y of [7, 14, 21]) {
      art.rect(4, y, width - 9, 5).fill({ color: 0x090d16, alpha: 0.9 });
      art.rect(6, y + 1, 6, 1).fill({ color: this.theme.pixi.text, alpha: 0.45 });
      art.rect(width - 7, y + 1, 2, 2).fill({ color: y === 14 ? 0xf0b84f : 0x50d890 });
    }
    art.rect(5, 27, 2, 2).fill({ color: this.theme.pixi.text, alpha: 0.45 });
    art.rect(9, 27, 2, 2).fill({ color: this.theme.pixi.text, alpha: 0.45 });
    art.rect(13, 27, 2, 2).fill({ color: this.theme.pixi.text, alpha: 0.45 });
    art.rect(3, height - 4, 5, 2).fill({ color: this.theme.pixi.text, alpha: 0.8 });
    art.rect(width - 9, height - 4, 5, 2).fill({ color: this.theme.pixi.text, alpha: 0.8 });
    rack.addChild(art);
    rack.eventMode = "static";
    rack.cursor = "pointer";
    rack.hitArea = new Rectangle(0, 0, width, height);
    rack.on("pointertap", () => this.opts.bus.emitRepositoryServerClicked());
    this.floorLayer.addChild(rack);
    this.repositoryServer = rack;
  }

  /**
   * "이 달의 우수사원" 표시객체(책상 트로피 + 벽 폴라로이드)를 만들고 bus를
   * 구독한다. 좌표/가시성은 최신 awardee + 월드의 책상 배정으로 결정되므로, 구독 전에
   * 한 번 `updateAwardDisplays()`로 최신 상태를 먼저 복원한다 — 휴가 팻말과
   * 같은 이유(bus replay는 subscribe 시점에만 오고, 값이 안 바뀌었으면
   * 재구축 후에도 다시 안 온다).
   */
  private buildAwardDisplays(): void {
    const trophy = new TrophyOverlay(this.theme.pixi);
    trophy.setVisible(false);
    this.sortableLayer.addChild(trophy.root);
    this.trophyOverlay = trophy;

    const rect = awardFrameRectPx();
    const frame = new AwardFrameOverlay(this.theme.pixi, rect);
    frame.root.position.set(rect.x, rect.y);
    frame.setVisible(false);
    // floorLayer에 둔다(overlayLayer가 아니라) — 벽 타일이 이미 floorLayer에
    // 있어 그 위에 자연히 겹치고, sortableLayer의 캐릭터·가구는 전부 이
    // 레이어보다 위라 "벽에 걸린 그림 앞을 사람이 지나간다"가 z-order 계산
    // 없이 그냥 성립한다.
    this.floorLayer.addChild(frame.root);
    this.awardFrame = frame;

    this.updateAwardDisplays();
    this.offAwardee = this.opts.bus.onAwardeeChanged((awardee) => {
      if (awardeeEquals(this.awardee, awardee)) return; // 같은 값 재발화는 무시 — 재조회/재도색 없음
      this.awardee = awardee;
      this.updateAwardDisplays();
    });
  }

  /** 트로피 좌석 + 벽 폴라로이드 표시 여부를 최신 awardee·책상 배정으로 재계산한다. */
  private updateAwardDisplays(): void {
    this.updateTrophy();
    this.updateAwardFrame();
  }

  /** 수상자 좌석(책상) 위치로 트로피를 옮긴다. 좌석이 없으면(프로필 삭제/퇴근/
   * 핫데스킹으로 자리를 내줌) 숨긴다. 책상 쌍의 오른쪽 타일(랩탑이 없는 쪽 — officeTileDraw의
   * DeskTop 케이스는 왼쪽 타일에만 랩탑을 그린다) 위에 얹는다. */
  private updateTrophy(): void {
    if (!this.trophyOverlay) return;
    if (!this.onGroundFloor) {
      // 트로피는 이 머신 1층 수상자의 책상에 놓인다 — 다른 층에서는 치운다.
      this.trophyOverlay.setVisible(false);
      return;
    }
    const seat = resolveAwardeeSeat(this.awardee?.agentId ?? null, (id) => this.world.deskOf(id));
    if (!seat) {
      this.trophyOverlay.setVisible(false);
      return;
    }
    const deskTy = seat.ty + 1; // 좌석은 상판 바로 위 타일 — 상판 행은 seat.ty + 1
    const p = tileCenterPx({ tx: seat.tx + 1, ty: deskTy });
    this.trophyOverlay.root.position.set(p.x, p.y - 2); // 책상 상판 위에 살짝 얹힌 높이
    // zIndex는 y가 아니라 **얹힌 책상의 정렬값 + 1**이다. 가구는 자기 아래
    // 모서리로 정렬하므로(TileRenderer.buildFurniture: `(ty+1)*TILE_SIZE`) 책상
    // 상판의 정렬값이 상판 *중앙*보다 10px 크고, 트로피에 y를 그대로 쓰면
    // 트로피가 자기가 올라앉은 책상 뒤로 들어가 통째로 가려진다(눈검증:
    // "트로피 안 보이는데?"). 이 규칙이면 남쪽에 선 캐릭터((ty+1)*16+8)는
    // 여전히 트로피 앞에, 북쪽에 앉은 캐릭터는 뒤에 온다.
    this.trophyOverlay.root.zIndex = (deskTy + 1) * TILE_SIZE + 1;
    this.trophyOverlay.setVisible(true);
  }

  /** 벽 폴라로이드(카드+압정+콘텐츠 전체) 표시 여부. `AwardFrameOverlay`가
   * 카드와 압정까지 통째로 그리므로 `root.visible` 하나로 전체를 켜고 끈다 —
   * 수상자가 없으면 빈 카드를 벽에 남기지 않는다. 현재는 오피스 씬에만 이
   * 아트가 있어 다른 풍경에서는 항상 숨긴다. */
  private updateAwardFrame(): void {
    if (!this.awardFrame) return;
    const show = this.scene.id === "office" && shouldShowAwardFrame(this.awardee);
    this.awardFrame.setVisible(show);
    if (!show) return;
    if (this.awardPortraitTexture && this.awardPortraitFor === this.awardee?.month) {
      this.awardFrame.showPhoto(this.awardPortraitTexture, this.awardRenderScale); // 캐시 재적용 — 재구축돼도 IPC 재요청 없음
    } else {
      this.awardFrame.showSilhouette();
      this.loadAwardPortrait();
    }
  }

  /** 확정 수상자의 초상을 비동기 로드해 액자에 반영한다. 초상이 없거나 로드에
   * 실패하면 실루엣 폴백을 유지한다. 그 사이 수상자가 바뀌면(reqId/month 불일치)
   * 도착한 텍스처를 버린다(stale 반영 방지). */
  private loadAwardPortrait(): void {
    const awardee = this.awardee;
    if (!awardee) return;
    this.disposePortraitTexture();
    if (!awardee.hasPortrait) return;
    const reqId = ++this.awardPortraitReq;
    void tauriApi
      .loadAwardPortrait(awardee.month)
      .then((b64) => (b64 ? loadAwardPortraitSource(b64) : null))
      .then((src) => {
        if (!src) return; // 초상 없음/디코드 실패 — 실루엣 유지
        if (reqId !== this.awardPortraitReq || this.awardee?.month !== awardee.month) {
          return; // stale — 이 사이 수상자가 바뀌었다
        }
        const texture = awardPortraitTexture(src, this.awardPhotoSlot(), this.awardRenderScale);
        this.awardPortraitSrc = src;
        this.awardPortraitTexture = texture;
        this.awardPortraitFor = awardee.month;
        this.awardFrame?.showPhoto(texture, this.awardRenderScale);
      })
      .catch((err) => console.warn("OfficeScene: failed to load awardee portrait", err));
  }

  private awardPhotoSlot(): { w: number; h: number } {
    return awardPhotoSlotPx(awardFrameRectPx());
  }

  /**
   * 카메라 정수 스케일 S 반영 — 초상은 사진칸(14×14 월드 px)에 17배 축소돼
   * 들어가므로 물리 해상도에 맞춰 area 프리필터해 둔다(이슈 #47과 같은 처방).
   * S가 바뀔 때만 원본 캔버스에서 텍스처를 다시 만든다(IPC 재요청 없음).
   */
  private setAwardRenderScale(scale: number): void {
    const s = Math.max(1, Math.round(scale));
    if (s === this.awardRenderScale) return;
    this.awardRenderScale = s;
    const src = this.awardPortraitSrc;
    if (!src) return;
    const old = this.awardPortraitTexture;
    this.awardPortraitTexture = awardPortraitTexture(src, this.awardPhotoSlot(), s);
    this.updateAwardFrame(); // 사진이 떠 있으면 새 텍스처로 갈아 끼운다
    old?.destroy(true); // 스프라이트를 교체한 뒤에 파기한다
  }

  private disposePortraitTexture(): void {
    this.awardPortraitTexture?.destroy(true);
    this.awardPortraitTexture = undefined;
    this.awardPortraitSrc = undefined;
    this.awardPortraitFor = undefined;
  }

  /**
   * 테마 전환: 배경색을 라이브로 갱신하고, `build()`가 한 장으로 베이크해 둔
   * 타일 텍스처를 파기 후 새 색으로 재베이크한다. 맵(지오메트리)은 그대로라
   * 히트영역·보스 책상·월드는 손대지 않는다. 캐릭터 엔티티도 sortableLayer에
   * 그대로 남는다(가구 Graphics만 교체).
   * init() 전에 불리면 값만 바꿔 둔다 — init()이 그 값을 사용한다.
   */
  setTheme(theme: ThemeDef): void {
    this.theme = theme;
    this.render = this.scene.resolve(theme);
    if (!this.started) return;
    this.repaint();
  }

  /**
   * 풍경 전환: 색뿐 아니라 **지오메트리 전체**가 바뀐다. 재도색(repaint)에
   * 더해 좌석 히트영역·보스 책상(히트영역+팻말)·월드 맵을 다시 만들고,
   * 카메라와 라벨 앵커를 새 맵 기준으로 갱신한다.
   * init() 전에 불리면 값만 바꿔 둔다 — init()이 그 씬으로 처음부터 짓는다.
   */
  setScene(scene: SceneDef): void {
    if (scene === this.scene) return;
    this.scene = scene;
    this.render = scene.resolve(this.theme);
    // 월드는 Pixi 렌더러에 의존하지 않으므로 init 전에도 안전하게 전파한다
    // (init 전이면 엔티티가 없어 사실상 맵 참조 교체뿐).
    this.world.setMap(scene.map);
    this.upper.setMap(scene.map);
    this.remote.setMap(scene.map);
    if (!this.started) return;
    // 파기 → 재도색 → 재구축 순서. 먼저 파기해야 repaint가 곧 버릴 팻말을
    // 헛되이 칠하지 않는다(paintBossSign은 팻말이 없으면 no-op).
    this.teardownHitAreas();
    this.repaint();
    this.buildDeskHitAreas();
    this.buildBossDesk();
    this.buildRepositoryServer();
    this.buildAwardDisplays();
    if (!this.onGroundFloor) this.applyFloor(); // 새 히트영역도 다른 층이면 꺼 둔다
    this.applyCamera(); // 맵 크기가 달라질 수 있고, 팻말 글씨 배율도 여기서 다시 건다
    this.publishLabelAnchors(); // 순간이동한 캐릭터의 라벨을 즉시 따라오게
  }

  /** 색만 갱신: 배경 + 바닥/가구 재베이크 + 텐트 카드 재도색. */
  private repaint(): void {
    this.app.renderer.background.color = this.render.background;
    if (this.floorTiles) {
      this.floorLayer.removeChild(this.floorTiles);
      this.floorTiles.cacheAsTexture(false); // 베이크된 캐시 텍스처 명시 해제(GPU 릭 방지)
      this.floorTiles.destroy({ children: true });
      this.floorTiles = undefined;
    }
    for (const g of this.furnitureTiles) {
      this.sortableLayer.removeChild(g);
      g.destroy();
    }
    this.furnitureTiles = [];
    this.buildMapLayers();
    this.paintBossSign();
    this.trophyOverlay?.paint(this.theme.pixi);
    this.awardFrame?.paint(this.theme.pixi);
  }

  /** 좌석/보스 히트영역과 휴가 팻말을 파기한다(풍경 전환 전용). */
  private teardownHitAreas(): void {
    for (const hit of this.deskHits) {
      this.floorLayer.removeChild(hit);
      hit.destroy();
    }
    this.deskHits = [];
    if (this.bossHit) {
      this.floorLayer.removeChild(this.bossHit);
      this.bossHit.destroy();
      this.bossHit = undefined;
    }
    if (this.repositoryServer) {
      this.floorLayer.removeChild(this.repositoryServer);
      this.repositoryServer.destroy({ children: true });
      this.repositoryServer = undefined;
    }
    this.offVacation?.(); // buildBossDesk가 다시 구독한다 — 중복 구독 방지
    this.offVacation = undefined;
    this.offLanguage?.(); // 팻말과 한 몸 — 파기 전에 떼어야 죽은 Text를 건드리지 않는다
    this.offLanguage = undefined;
    if (this.bossSign) {
      this.overlayLayer.removeChild(this.bossSign);
      this.bossSign.destroy({ children: true });
      this.bossSign = undefined;
      this.bossSignBoard = undefined;
      this.bossSignLabel = undefined;
    }
    this.offAwardee?.(); // buildAwardDisplays가 다시 구독한다 — 중복 구독 방지
    this.offAwardee = undefined;
    if (this.trophyOverlay) {
      this.sortableLayer.removeChild(this.trophyOverlay.root);
      this.trophyOverlay.destroy();
      this.trophyOverlay = undefined;
    }
    if (this.awardFrame) {
      this.floorLayer.removeChild(this.awardFrame.root);
      this.awardFrame.destroy(); // 텍스처는 안 건드린다(awardPortraitTexture는 캐시로 남아 재구축 후 재적용됨)
      this.awardFrame = undefined;
    }
  }

  /** 텐트 카드를 현재 테마로 (재)도색 — 타일 재베이크(repaint)와 동기.
   * 씬 팔레트가 아니라 **테마** 팔레트를 쓴다(씬 안 텍스트/명패는 테마 축). */
  private paintBossSign(): void {
    if (!this.bossSignBoard || !this.bossSignLabel) return;
    this.bossSignBoard
      .clear()
      .poly([9, -7, 11.5, 0, 7, 0])
      .fill(this.theme.pixi.deskEdge)
      .poly([-7, 0, 7, 0, 9, -7, -5, -7])
      .fill(this.theme.pixi.counterTop);
    this.bossSignLabel.style.fill = this.theme.pixi.text;
  }

  private applyCamera(): void {
    // Measure the canvas's parent directly rather than trusting
    // `app.renderer.width/height`: this method can run from our own
    // ResizeObserver callback, which can fire before Pixi's own `resizeTo`
    // observer has applied the new size to the renderer — and if the parent
    // is momentarily unmeasurable (minimized window, hidden tab -> 0x0), the
    // renderer's stale/negative-going size would otherwise park the camera
    // at a garbage offset that never gets corrected.
    const parent = this.opts.canvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    if (w <= 0 || h <= 0) return; // unmeasurable right now; leave the camera as-is rather than going negative

    // Keep Pixi's renderer in sync in case our observer got here first.
    const view = this.app.renderer;
    if (view.width !== w || view.height !== h) {
      this.app.renderer.resize(w, h);
    }

    const mapPxW = this.map.width * TILE_SIZE;
    const mapPxH = this.map.height * TILE_SIZE;
    const scale = computeIntegerScale(w, h, mapPxW, mapPxH);
    this.worldContainer.scale.set(scale);
    // 커스텀 고해상 시트를 이 정수 스케일에 맞춰 프리필터(이슈 #47). S가 바뀔
    // 때만 커스텀 엔티티 텍스처를 재생성한다(내부에서 no-op 가드).
    this.world.setRenderScale(scale);
    this.upper.setRenderScale(scale);
    this.remote.setRenderScale(scale);
    this.setAwardRenderScale(scale); // 벽 폴라로이드 초상도 같은 S로 프리필터(내부 no-op 가드)
    this.bossSignLabel?.scale.set(1 / scale);
    // Center, snapped to integer position to preserve sharpness.
    this.worldContainer.position.set(
      Math.floor((w - mapPxW * scale) / 2),
      Math.floor((h - mapPxH * scale) / 2),
    );
  }

  /**
   * Diff-syncs the live entity set against `profiles` via `OfficeWorld`.
   * Guarded on `started` (preserved from the 3E skeleton): `useOfficeScene`'s
   * `[profiles]`-keyed effect calls this unconditionally on every render —
   * including the very first one, before `init()` has resolved. `useOfficeScene`
   * itself performs the actual initial sync from its `init().then(...)`
   * callback once `started` flips true, so dropping pre-init calls here is
   * safe — but ONLY because that post-init sync reads the hook's
   * `profilesRef` (latest render's profiles), not a mount-time closure
   * capture. With a stale capture, a hydrate that lands mid-init would be
   * dropped here and never replayed → 간헐적 "캐릭터 전원 미표시" 버그.
   */
  syncAgents(profiles: readonly AgentProfile[]): void {
    this.profiles = profiles; // init 전이어도 둔다 — 층을 바꿀 때 다시 나눠 세운다
    if (!this.started) return; // init() hasn't finished; nothing to sync into yet
    this.syncFloors();
    this.updateTrophy(); // 로스터/책상 배정이 바뀌면 수상자 좌석도 바뀔 수 있다
  }

  /** 캐릭터 머리 위 월드좌표를 화면좌표로 투영해 bus로 발행한다(매 tick).
   * Map 두 개를 재사용해 per-frame 할당을 상수로 유지한다. */
  private publishLabelAnchors(): void {
    // 다른 머신 층을 보는 동안 이 머신 캐릭터의 작업 라벨은 내지 않는다(숨긴 월드는 앵커를 비운다). 이 머신 위층을
    // 보면 그 층 캐릭터의 라벨을 낸다.
    (this.upperView ? this.upper : this.world).collectLabelAnchors(this.labelAnchorsWorld);
    this.labelAnchorsScreen.clear();
    const scale = this.worldContainer.scale.x;
    const ox = this.worldContainer.position.x;
    const oy = this.worldContainer.position.y;
    for (const [id, p] of this.labelAnchorsWorld) {
      this.labelAnchorsScreen.set(id, worldToScreen(p.x, p.y, scale, ox, oy));
    }
    this.opts.bus.emitLabelAnchorsChanged(this.labelAnchorsScreen);
    this.publishMeetingRoomRect(scale, ox, oy);
  }

  /** 회의실의 화면 사각형을 바뀔 때만 알린다(회의록 보드가 그 옆에 붙는다). 회의실 없는 맵(구 픽스처)이면 null. */
  private publishMeetingRoomRect(scale: number, ox: number, oy: number): void {
    // 회의록 보드는 이 머신의 토의다 — 다른 층에서는 붙일 자리를 내지 않는다.
    const room = this.onGroundFloor ? this.map.meetingRoom?.rect : undefined;
    let rect: ScreenRect | null = null;
    if (room) {
      const tl = worldToScreen(room.x * TILE_SIZE, room.y * TILE_SIZE, scale, ox, oy);
      rect = { x: tl.x, y: tl.y, w: room.w * TILE_SIZE * scale, h: room.h * TILE_SIZE * scale };
    }
    const last = this.lastMeetingRoomRect;
    const same = last !== undefined && (last === rect || (last !== null && rect !== null
      && last.x === rect.x && last.y === rect.y && last.w === rect.w && last.h === rect.h));
    if (same) return;
    this.lastMeetingRoomRect = rect;
    this.opts.bus.emitMeetingRoomRectChanged(rect);
  }

  destroy(): void {
    this.ro?.disconnect();
    this.ro = undefined;
    if (this.onWake) {
      document.removeEventListener("visibilitychange", this.onWake);
      window.removeEventListener("focus", this.onWake);
      this.onWake = undefined;
    }
    this.offVacation?.();
    this.offLanguage?.();
    this.offLanguage = undefined;
    this.offAwardee?.();
    this.trophyOverlay?.destroy();
    this.trophyOverlay = undefined;
    this.awardFrame?.destroy();
    this.awardFrame = undefined;
    this.disposePortraitTexture();
    this.offHoverGate?.();
    this.world.destroy(); // unconditional: only unsubscribes bus + destroys entities, no Pixi dependency
    this.upper.destroy();
    this.remote.destroy();
    if (!this.started) return; // init() never completed -> nothing else to tear down yet
    this.started = false;
    if (this.tickerCallback) this.app.ticker.remove(this.tickerCallback);
    this.app.destroy(true, { children: true, texture: true }); // release GPU resources
  }
}

/**
 * Pixi v8 EventSystem은 pointermove를 캔버스가 아닌 document(캡처)에 등록하므로,
 * 캔버스를 덮은 DOM(터미널 오버레이·다이얼로그 등) 위에서 마우스를 움직여도
 * 씬 히트테스트가 계속 돌아 뒤의 캐릭터에 pointerover가 발화한다. 포인터가
 * 실제로 캔버스 위에 있을 때만 `features.move`를 켜서 이를 차단한다.
 * EventsTicker의 합성 pointermove(정지 커서 밑으로 캐릭터가 걸어올 때)도 같은
 * `features.move` 게이트를 지나므로 함께 정리된다. 캔버스 pointerleave 처리는
 * `features.click` 게이트라 계속 살아 있어, 커서가 오버레이로 넘어가는 순간
 * 기존 hover 상태는 정상 해제된다. 초기값은 false — 첫 pointerenter 전에는
 * 포인터 위치를 모르니 안전하게 차단해 두면, 캔버스 위에서의 첫 이동이 바로
 * enter를 발화해 스스로 풀린다.
 */
export function bindHoverGate(features: { move: boolean }, canvas: HTMLElement): () => void {
  const enter = () => {
    features.move = true;
  };
  const leave = () => {
    features.move = false;
  };
  features.move = false;
  canvas.addEventListener("pointerenter", enter);
  canvas.addEventListener("pointerleave", leave);
  return () => {
    canvas.removeEventListener("pointerenter", enter);
    canvas.removeEventListener("pointerleave", leave);
  };
}

/** 월드좌표 → 화면좌표(캔버스 px): 카메라 정수 스케일 + 센터링 오프셋. */
export function worldToScreen(
  wx: number,
  wy: number,
  scale: number,
  offsetX: number,
  offsetY: number
): { x: number; y: number } {
  return { x: offsetX + wx * scale, y: offsetY + wy * scale };
}

/** Largest integer scale that fits the map into the viewport. Minimum 1. */
export function computeIntegerScale(viewW: number, viewH: number, mapPxW: number, mapPxH: number): number {
  const s = Math.floor(Math.min(viewW / mapPxW, viewH / mapPxH));
  return Math.max(1, s);
}

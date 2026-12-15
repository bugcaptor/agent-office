// src/renderer/office/entities/CharacterEntity.ts
//
// Pixi display object + behavior/movement/animation owner for a single
// character.
//
// Wires together:
// - `gen/characterFactory.ts`: pre-baked idle/walk textures.
// - `map/mapData.ts`: tile size, walkability grid.
// - `entities/behaviorFsm.ts` + `world/pathing.ts`: pure state
//   transition + grid<->pixel/break-target helpers, both injected with a
//   `rand: () => number` seam (no `Math.random`) and driven by an
//   externally-supplied `dt` (no real timers) so this class stays testable
//   with a fake Pixi-free-ish setup (real `Container`/`Sprite`/`Graphics`,
//   since those construct fine without a live renderer — only `Application`
//   needs one).
//
// Manual frame swap (not `AnimatedSprite`): only 2 frames per state, so a
// plain texture swap on a timer is simpler and keeps animation speed control
// (different periods for idle vs walk) trivial.
//
// Behavior (Phase B office redesign): a character sits at its desk only
// while it is "at work" (its agent CLI runs, per `setSessionActive`)
// or a notification is pending; otherwise it gets up (after a short linger)
// and hangs out in the break room, occasionally strolling to another spot
// in it, until the session re-activates (or a notification arrives), at
// which point it heads straight back to its desk — even pre-empting an
// in-progress stroll toward the break room.
//
// 책상 없음(핫데스킹): 월드가 책상을 주지 않으면 `seat`이 null이다. 그런 캐릭터는 탕비실에서 시작하고,
// 활성이 돼도 탕비실에 남으며(줄·회의실은 평소대로), `setSeat`으로 책상을 받으면 그때 자리로 걸어간다.
// 탕비실 타일은 예약해 겹쳐 서지 않고, 꽉 차면 그 곁의 다른 바닥으로 흩어진다(pathing.overflowTiles).
//
// 커피(맵 `coffeeSpot`, 저장소 타워 로비): 쉬다가 가끔 머신 앞에 가서 커피를 내리고(`coffee` 상태, 자리는 탕비실 예약을 같이
// 써서 한 사람씩), 잔을 손에 들고 돌아와 몇 번 홀짝인다. 들고 있는 동안 잔에서 김이 나고(입에 댄 동안만 쉰다), 잔을 받을 때와
// 모금마다 머리 위에 기분 이모지를 잠깐 띄운다(EmoteOverlay). 다 마시면 잔이 없어지고, 일하러 가면 자리에
// 내려놓는다(도착하면 잔이 사라진다). 잔·김 그림은 호스트가 준다(`setCarryArt`) — 없으면 동작만 하고 잔은 보이지 않는다.
//
// 기분 이모지(EmoteOverlay, 머리 위 생각 말풍선 자리): 커피 말고도 일하는 중엔 "…" 차례에 가끔 💪·💡 같은 이모지로 바꿔 띄우고,
// 잔 없이 쉬거나 회의실에서 듣는 동안엔 가끔 쉬는·듣는 기분을, 일을 마치고 쉬러 일어설 때 🙌·🎉를 띄운다. 알림 "!"·발언 말풍선이 이긴다.

import { Container, Point, Rectangle, Sprite, Texture, type RenderLayer } from "pixi.js";

import type { CharacterAssets } from "../gen/characterFactory";
import type { MinimiAssets } from "../gen/minimiFactory";
import { BREAK_ROOM_RECT, OfficeMap, QUEUE_SLOTS, TILE_SIZE } from "../map/mapData";
import type { MeetingSeat } from "../map/mapData";
import { GridPos, pickBreakTarget, pickOverflowTarget, tileCenterPx, tileKey } from "../world/pathing";
import { BehaviorState, inLift, isTraveling, stepBehavior, stepLift } from "./behaviorFsm";
import { bandAtPx } from "../tower/towerLayout";
import type { Elevator } from "../world/elevator";
import { hashStringToSeed, mulberry32 } from "../gen/prng";
import { ExclamationOverlay } from "./ExclamationOverlay";
import {
  MODERATOR_BADGE_POS,
  ModeratorBadge,
  SPEECH_BUBBLE_MEETING_POS,
  SPEECH_BUBBLE_POS,
  SpeechOverlay,
} from "./DiscussionOverlay";
import { MiniAgentsOverlay } from "./MiniAgentsOverlay";
import { EmoteOverlay } from "./EmoteOverlay";
import { ThinkingOverlay } from "./ThinkingOverlay";
import { alphaAt } from "./alphaHit";

const WALK_SPEED = 28; // px/sec
const ANIM_IDLE_MS = 480; // idle frame swap period
const ANIM_WALK_MS = 140;
const ARRIVE_EPS_PX = 0.5;
const APPARENT_CELL = 16; // 겉보기 셀 크기(px). 실제 텍스처 셀 N을 이 크기로 스케일.

/** 착석 시 발 위치를 좌석 타일 하단보다 이만큼 내린다(px). 좌석이 책상
 * *위쪽* 타일이므로(맵 데이터 계약), 남쪽의 책상(zIndex = 책상 하단 y)이
 * 캐릭터 다리를 가려 "책상 뒤에 앉은" 모습이 된다. */
export const SEAT_SINK_PX = 6;

/** 회의실 의자에서 발 위치(월드 px). 북쪽 의자(아래를 봄)는 책상 좌석처럼 발을 테이블 쪽으로 내려 다리가 가려진다. */
export function meetingSeatFeetPx(seat: MeetingSeat): { x: number; y: number } {
  const p = tileCenterPx(seat);
  return { x: p.x, y: p.y + TILE_SIZE / 2 + (seat.sinkPx ?? (seat.facing === "down" ? SEAT_SINK_PX : 0)) };
}

// "..." 생각 말풍선 점멸 주기(캐릭터마다 seeded rand로 편차를 둔다).
const THINK_HIDDEN_MIN_MS = 4000;
const THINK_HIDDEN_MAX_MS = 7000;
const THINK_VISIBLE_MIN_MS = 2000;
const THINK_VISIBLE_MAX_MS = 2500;

type TargetKind = "seat" | "break" | "coffee" | "queue" | "meeting";

/** 손에 드는 잔 그림(월드 크기 텍스처): 잔(손잡이 오른쪽) + 김 두 장(번갈아). */
export interface CarryArt {
  mug: Texture;
  steam: readonly Texture[];
}

/** 손에 든 커피. */
interface HeldCup {
  sipsLeft: number;
  /** 다음 모금까지(쉬는 동안만 줄어든다). */
  untilSipMs: number;
  /** 모금 중 남은 시간(0 = 손에 들고 있음). */
  sipMs: number;
}

const CUP_SIPS_MIN = 3;
const CUP_SIPS_MAX = 5;
const SIP_MS = 1200;
/** 모금 처음·끝에 잔이 손과 입 사이에 머무는 시간(두 단 들기). */
const SIP_LIFT_MS = 150;
const SIP_GAP_MIN_MS = 2500;
const SIP_GAP_MAX_MS = 5500;
const STEAM_FRAME_MS = 360;
/** 커피를 즐기며 띄우는 이모지: 잔을 받을 때, 모금 뒤, 마지막 모금 뒤. */
const CUP_TAKE_EMOTES = ["☕"] as const;
const SIP_EMOTES = ["😌", "😊", "🥰", "✨", "☕"] as const;
const LAST_SIP_EMOTES = ["😋", "👍"] as const;
const EMOTE_MS = 1800;
/** 일하는 중: 생각 말풍선("…")이 뜰 차례에 이 확률로 대신 띄운다(같은 자리·같은 주기). */
const WORK_EMOTE_CHANCE = 0.4;
const WORK_EMOTES = ["💪", "🔥", "💡", "🤔", "💻", "📝"] as const;
/** 잔 없이 쉬는 중·회의실에서 듣는 중: 이 간격마다 하나. */
const REST_EMOTES = ["😌", "🎵", "😴", "💭", "🙂"] as const;
const MEETING_EMOTES = ["🤔", "👀", "👍", "💡", "📝"] as const;
const AMBIENT_EMOTE_MIN_MS = 9000;
const AMBIENT_EMOTE_MAX_MS = 18000;
/** 일을 마치고(세션이 쉬고 알림도 없이) 자리에서 일어날 때. */
const DONE_EMOTES = ["🙌", "✅", "🎉"] as const;
/** 잔 자리(몸 16px 기준 px — 몸 배율을 곱한다, 발이 0). 손: 몸 옆 허리 높이, 입: 얼굴 아래쪽 가운데 가까이. */
const CUP_HAND = { x: 3.5, y: -4.5 };
const CUP_MOUTH = { x: 2, y: -7.5 };

/** 책상 좌석(`DeskSlot.seat`): 타일 + 착석 발 내림(px, 없으면 SEAT_SINK_PX). */
type SeatPos = GridPos & { sinkPx?: number };

/** 토의 참가 표시. 회의실 의자는 맵에 회의실이 있을 때만 있다(없으면 제자리에서 말풍선만). */
export interface CharacterDiscussionRole {
  seat: MeetingSeat | null;
  moderator: boolean;
  speaking: boolean;
}

/** 올린 캐릭터의 zIndex 가산 — 같은 줄(같은 y)의 다른 캐릭터보다 앞, 그 줄 앞의 가구보다는 뒤. */
const RAISED_Z = 0.5;

export class CharacterEntity {
  private alertLayer?: RenderLayer;
  readonly root = new Container(); // added to the scene's sortable layer; zIndex = worldY
  private sprite: Sprite;
  private overlay: ExclamationOverlay;
  private thinkOverlay: ThinkingOverlay;
  private emoteOverlay: EmoteOverlay;
  // 다음 한가한 기분 이모지까지(쉬는 중·회의에서 듣는 중). 0 = 조건이 열리면 새로 굴린다.
  private moodMs = 0;
  // 기분 이모지 전용 난수(이름으로 고정). 행동 난수(`rand`)를 건드리지 않아 꾸밈이 동작 순서를 바꾸지 않는다.
  private moodRand: () => number;
  private miniOverlay: MiniAgentsOverlay;
  private speechOverlay: SpeechOverlay;
  private moderatorBadge: ModeratorBadge;
  private state: BehaviorState = "sitting";
  private stateTimer = 0;
  private animTimer = 0;
  private frameIdx = 0;
  private targetPx: { x: number; y: number } | null = null;
  private targetKind: TargetKind | null = null;
  private hasPending = false;
  private sessionActive = false;
  private subagentCount = 0;
  private spriteScale = 1; // 16 / cellSize, 좌우 반전과 결합할 배율 크기.
  // 이 캐릭터가 breakReservations에 넣어 둔 탕비실 타일 키(예약 중이면 non-null).
  private reservedBreakKey: string | null = null;
  // 보스 책상 줄 슬롯(월드가 배정). null = 줄에 서 있지 않음.
  private queueSlot: number | null = null;
  // 토의 회의실 의자(월드가 배정). null = 진행 중인 토의에 없거나 이 맵에 회의실이 없음.
  private meetingSeat: MeetingSeat | null = null;
  private speaking = false;
  private moderator = false;
  // 층을 쌓은 맵의 엘리베이터(월드가 준다). null이면 다른 층으로 순간이동한다(동작 줄이기·엘리베이터 없는 맵).
  private lift: Elevator | null = null;
  // 엘리베이터 갈래: 부른 목적 층, 내린 뒤 걸어 나갈 자리.
  private liftTo = -1;
  private liftExitPx: { x: number; y: number } | null = null;
  // 문 앞·칸 안에서 겹치지 않게 비키는 x 오프셋(px, id로 고정).
  private liftJitter = 0;
  // 마우스를 올렸거나 씬 밖 목록에서 가리켰다 — 같은 줄에 선 다른 캐릭터보다 앞에 그린다(가구 앞뒤 순서는 그대로).
  private raised = false;
  // 손에 든 커피(null = 빈손)와 그 그림.
  private cup: HeldCup | null = null;
  private carryArt: CarryArt | null = null;
  private cupLayer = new Container();
  private mugSprite: Sprite | null = null;
  private steamSprite: Sprite | null = null;
  private steamMs = 0;

  // "..." 말풍선 점멸 사이클 상태 (dt 누적 기반, Date.now 사용 안 함).
  private thinkHidden = true;
  private thinkPhaseTimer = 0;
  private thinkPhaseDurationMs = 0; // 0 = 다음 평가 시 새로 굴려야 함

  constructor(
    readonly agentId: string,
    private assets: CharacterAssets,
    // null = 책상 없음(핫데스킹으로 자리를 못 받음).
    private seat: SeatPos | null,
    private map: OfficeMap,
    private rand: () => number,
    // 월드가 소유한 탕비실 타일 예약 집합(tileKey). 모든 캐릭터가 공유해
    // 쉬는 타일이 겹치지 않게 한다. 미주입 시(단독 테스트 등) 예약 없이 동작.
    private breakReservations?: Set<string>,
    // 서브에이전트 미니미 전용 커스텀 픽셀아트. null/미주입이면 현행대로
    // 부모 idle0 축소판을 쓴다. 이 엔티티가 소유(교체·파괴 시 dispose).
    private minimi: MinimiAssets | null = null,
    // 몸 겉보기 배율(1 = 16px). 저장소 타워는 가구에 비해 캐릭터를 크게 그린다. 머리 위 표시는 그만큼 올린다.
    private bodyScale = 1,
  ) {
    this.sprite = new Sprite(assets.idle[0]);
    this.spriteScale = (APPARENT_CELL / this.assets.cellSize) * bodyScale;
    this.sprite.scale.set(this.spriteScale); // 텍스처 셀 N -> 겉보기 16px
    this.sprite.anchor.set(0.5, 1); // feet-aligned, for y-sort
    this.root.addChild(this.sprite);

    this.overlay = new ExclamationOverlay();
    const lift = this.headLift;
    this.overlay.root.position.set(0, -TILE_SIZE - lift); // above the head
    this.root.addChild(this.overlay.root);
    this.overlay.setVisible(false);

    this.thinkOverlay = new ThinkingOverlay();
    this.thinkOverlay.root.position.set(0, -TILE_SIZE - 2 - lift); // a couple px higher than the "!" badge
    this.root.addChild(this.thinkOverlay.root);
    this.thinkOverlay.setVisible(false);

    this.miniOverlay = new MiniAgentsOverlay(this.assets.idle[0], this.spriteScale);
    if (this.minimi) this.miniOverlay.setCustomBase(this.minimi.texture, this.minimi.scale);
    this.miniOverlay.root.position.set(0, -TILE_SIZE - lift); // 머리 위(기존 오버레이와 동일 높이)
    this.root.addChild(this.miniOverlay.root);

    this.speechOverlay = new SpeechOverlay();
    this.speechOverlay.root.position.set(SPEECH_BUBBLE_POS.x, SPEECH_BUBBLE_POS.y - lift);
    this.root.addChild(this.speechOverlay.root);
    this.moderatorBadge = new ModeratorBadge();
    this.moderatorBadge.root.position.set(MODERATOR_BADGE_POS.x, MODERATOR_BADGE_POS.y - lift);
    this.root.addChild(this.moderatorBadge.root);
    // 손에 든 잔(몸 앞). 머리 위 표시와 겹치지 않아 맨 뒤에 붙인다(자식 순서는 기존 표시들 그대로).
    this.cupLayer.visible = false;
    this.root.addChild(this.cupLayer);
    // 기분 이모지(커피를 즐길 때). 생각 말풍선과 같은 자리 — 생각 말풍선은 앉아서 일할 때만, 이것은 쉴 때만 뜬다.
    this.emoteOverlay = new EmoteOverlay();
    this.emoteOverlay.root.position.set(0, -TILE_SIZE - 2 - lift);
    this.root.addChild(this.emoteOverlay.root);

    if (seat) {
      // Seated placement (feet sunk toward the desk so it overlaps the legs).
      const p = tileCenterPx(seat);
      this.root.position.set(p.x, p.y + TILE_SIZE / 2 + (seat.sinkPx ?? SEAT_SINK_PX));
    } else {
      // 책상 없음: 탕비실에 서서 시작한다.
      this.placeInBreakRoom();
    }
    this.root.zIndex = this.root.y;
    this.liftJitter = (hashStringToSeed(agentId) % 5) - 2;
    this.moodRand = mulberry32(hashStringToSeed(`mood:${agentId}`));

    // Click hit test: eventMode + explicit hit area (the 16x16 sprite is
    // small, so widen it a touch beyond the anchor-derived default bounds).
    // NOTE: Pixi v8 hitArea is evaluated in the sprite's *local* (pre-scale)
    // coordinate space (EventBoundary.hitPruneFn applies the inverse world
    // transform, i.e. undoes `sprite.scale`, before calling `contains`). So
    // this must be sized to the texture's own cell size N (not the apparent
    // 16px on-screen size) or a high-res custom sheet (cellSize=N>16, scaled
    // down by `spriteScale` = 16/N) would end up with a ~1x1px on-screen
    // click/hover target.
    const n = this.assets.cellSize;
    this.sprite.eventMode = "static";
    this.sprite.cursor = "pointer";
    this.sprite.hitArea = new Rectangle(-n / 2, -n, n, n);
  }

  /** 몸이 16px보다 커진 만큼 머리 위 표시를 올리는 높이(월드 px). */
  private get headLift(): number {
    return Math.round(TILE_SIZE * (this.bodyScale - 1));
  }

  /** 머리 위에 ! 배지·생각 풍선·기분 이모지가 떠 있다(이름표가 그만큼 비켜 선다). */
  get headBadgeShown(): boolean {
    return this.overlay.root.visible || this.thinkOverlay.root.visible || this.emoteOverlay.visible;
  }

  /** 지금 머리 위에 띄운 기분 이모지(없으면 null, 테스트·진단용). */
  get emote(): string | null {
    return this.emoteOverlay.emoji;
  }

  /** 책상이 없다(핫데스킹으로 자리를 못 받음). */
  get deskless(): boolean {
    return this.seat === null;
  }

  /** 지금 행동 상태(테스트·진단용). */
  get behaviorState(): BehaviorState {
    return this.state;
  }

  /** 일하러 와서 책상에 앉아 있고 활성 서브에이전트가 없다 → 책상 위에 미니미 인형을 올려둔다. */
  get showDeskDoll(): boolean {
    return this.state === "sitting" && (this.sessionActive || this.hasPending) && this.subagentCount === 0 && this.seat !== null;
  }

  /**
   * 엘리베이터를 준다(null = 끈다). 끄면 갈래 안에 있던 캐릭터는 부름을 지우고 걷기로 돌아가, 다음 틱에 목적 층으로
   * 순간이동한다.
   */
  setLift(lift: Elevator | null): void {
    if (lift === this.lift) return;
    this.lift?.cancel(this.agentId);
    this.lift = lift;
    if (inLift(this.state)) this.state = stepLift(this.state, "cancel");
    this.liftTo = -1;
    this.liftExitPx = null;
  }

  /** 회의실 의자에 앉아 있다(도착함). 월드는 이때 그 의자의 분신을 숨긴다. */
  get seatedInMeeting(): boolean {
    return this.state === "meeting";
  }

  /** 현재 렌더 셀 크기(텍스처 셀 px). 커스텀 시트 S-적응 재생성 판단용. */
  /**
   * 그림 위치를 격자(`step` 월드 px, 타워는 그림 1px = 0.5)에 맞춘다. 걷기 위치(root)는 소수 그대로 두고 몸 스프라이트만
   * 가장 가까운 격자점으로 비킨다 — 걸음이 격자보다 잘게 쌓여도 멈추지 않는다.
   */
  snapToGrid(step: number): void {
    const snap = (v: number) => Math.round(v / step) * step - v;
    this.sprite.position.set(snap(this.root.x), snap(this.root.y));
    this.cupLayer.position.copyFrom(this.sprite.position);
  }

  /** 손에 드는 잔 그림을 준다(null = 거둔다 — 잔을 들고 있어도 보이지 않는다). */
  setCarryArt(art: CarryArt | null): void {
    if (art === this.carryArt) return;
    this.carryArt = art;
    this.mugSprite?.destroy();
    this.steamSprite?.destroy();
    this.mugSprite = null;
    this.steamSprite = null;
    if (!art) return;
    this.mugSprite = new Sprite(art.mug);
    this.mugSprite.anchor.set(0.5, 1);
    this.steamSprite = new Sprite(art.steam[0] ?? Texture.EMPTY);
    this.steamSprite.anchor.set(0.5, 1);
    this.steamSprite.alpha = 0.9;
    this.cupLayer.addChild(this.steamSprite, this.mugSprite);
    this.layoutCup();
  }

  /** 커피 머신 앞에서 커피를 내리는 중이다(머신 김을 띄운다). */
  get brewing(): boolean {
    return this.state === "coffee";
  }

  /** 커피 잔을 들고 있다(테스트·진단용). */
  get holdingCup(): boolean {
    return this.cup !== null;
  }

  get cellSize(): number {
    return this.assets.cellSize;
  }

  /** 커스텀 미니미의 현재 렌더 셀 크기 D. 커스텀 미니미가 없으면 null.
   *  캐릭터 본체와 겉보기 크기(8px vs 16px)가 달라 D도 따로 관리한다. */
  get minimiCellSize(): number | null {
    return this.minimi?.cellSize ?? null;
  }

  /**
   * 외형은 그대로 두고 텍스처 에셋만 교체한다(커스텀 고해상 시트를 카메라 정수
   * 스케일 S에 맞춰 재프리필터할 때 — 이슈 #47). FSM/이동/애니메이션 상태를
   * 보존하므로 창 리사이즈로 S가 바뀌어도 캐릭터가 튀거나 초기화되지 않는다.
   */
  replaceAssets(next: CharacterAssets): void {
    const prev = this.assets;
    this.assets = next;
    this.spriteScale = (APPARENT_CELL / next.cellSize) * this.bodyScale;
    const flip = this.sprite.scale.x < 0 ? -1 : 1;
    this.sprite.scale.set(flip * this.spriteScale, this.spriteScale);
    // 진행 중이던 상태의 현재 프레임을 새 텍스처 셋에서 다시 집는다.
    const frames = this.state === "walking" ? next.walk : next.idle;
    this.sprite.texture = frames[this.frameIdx % frames.length];
    // 히트 영역은 텍스처 셀(local, pre-scale) 기준이라 새 cellSize를 따른다.
    const n = next.cellSize;
    this.sprite.hitArea = new Rectangle(-n / 2, -n, n, n);
    // 커스텀 미니미가 있으면 부모 텍스처로 덮어쓰지 않는다(미니미는 부모
    // 스프라이트와 독립적인 자기 텍스처·자기 배율을 쓴다).
    if (!this.minimi) this.miniOverlay.setBase(next.idle[0], this.spriteScale);
    prev.dispose?.();
  }

  /**
   * 커스텀 미니미 에셋만 교체한다(S 변경에 따른 재프리필터, 또는 지정 해제).
   * `null`을 주면 현행 기본(부모 idle0 축소판)으로 되돌린다. 이전 에셋은 여기서
   * 해제하므로 호출자는 새 에셋만 만들어 넘기면 된다.
   */
  replaceMinimi(next: MinimiAssets | null): void {
    const prev = this.minimi;
    this.minimi = next;
    if (next) this.miniOverlay.setCustomBase(next.texture, next.scale);
    else this.miniOverlay.setBase(this.assets.idle[0], this.spriteScale);
    prev?.dispose?.();
  }

  /** 앞으로 올린다(겹친 캐릭터 가운데 가리킨 캐릭터가 보이게). */
  setRaised(on: boolean): void {
    if (this.raised === on) return;
    this.raised = on;
    this.root.zIndex = this.root.y + (on ? RAISED_Z : 0);
  }

  /** 화면 좌표(Pixi 전역 px)가 이 캐릭터의 누르기 영역 안이다. 숨은 캐릭터는 아니다. */
  hitsGlobal(x: number, y: number): boolean {
    if (!this.root.visible || !this.root.parent || this.root.alpha === 0) return false;
    for (let n: Container | null = this.root; n; n = n.parent) if (!n.visible) return false;
    const area = this.sprite.hitArea as Rectangle | null;
    if (!area) return false;
    const p = this.sprite.toLocal(new Point(x, y));
    return area.contains(p.x, p.y);
  }

  /**
   * 화면 좌표가 이 캐릭터 그림의 불투명 픽셀 위다(누르기 사각형 안이어도 투명한 여백이면 아니다). 픽셀을 읽을 수 없으면
   * 누르기 사각형으로 본다.
   */
  opaqueAtGlobal(x: number, y: number): boolean {
    if (!this.hitsGlobal(x, y)) return false;
    const tex = this.sprite.texture;
    const p = this.sprite.toLocal(new Point(x, y));
    // 앵커(0.5, 1): 로컬 x는 [-w/2, w/2), y는 [-h, 0). 좌우 반전은 toLocal이 되돌린다.
    const w = tex.frame.width;
    const h = tex.frame.height;
    const a = alphaAt(tex, p.x + w / 2, p.y + h);
    return a === null ? true : a > 0;
  }

  /** 서 있는 앞모습 한 칸(씬 밖 얼굴 그림용). */
  get faceTexture(): Texture {
    return this.assets.idle[0];
  }

  onClicked(cb: (id: string) => void): void {
    this.sprite.on("pointertap", () => cb(this.agentId));
  }

  /** pointerover -> (agentId, 화면좌표), pointerout -> (null, 0, 0). */
  onHover(cb: (id: string | null, x: number, y: number) => void): void {
    this.sprite.on("pointerover", (e) => cb(this.agentId, e.global.x, e.global.y));
    this.sprite.on("pointerout", () => cb(null, 0, 0));
  }

  setPending(v: boolean): void {
    // 착석 고정 조건이 풀리는 순간부터 SIT_LINGER_MS를 새로 재기 시작해야
    // 한다 — 리셋하지 않으면 누적된 stateTimer 때문에 즉시 일어나 버린다.
    if (this.state === "sitting" && this.hasPending && !v) this.stateTimer = 0;
    this.hasPending = v;
    this.overlay.setVisible(v);
    // Priority: the exclamation badge always wins over the thinking bubble (and the mood emoji).
    if (v) {
      this.thinkOverlay.setVisible(false);
      this.emoteOverlay.hide();
    }
    this.syncDiscussionMarks();
  }

  setSessionActive(v: boolean): void {
    if (this.state === "sitting" && this.sessionActive && !v) this.stateTimer = 0;
    this.sessionActive = v;
  }

  /** 활성 서브에이전트 수 반영(0~3 미니 표시). */
  setSubagentCount(n: number): void {
    this.subagentCount = Math.max(0, Math.floor(n));
    this.miniOverlay.setCount(n);
  }

  /** 좌석(책상 지정) 변경. 앉아 있거나 자리로 걸어가는 중이면 즉시 새
   * 좌석으로 걸어간다. 휴식 중이면 그대로 두고, 복귀 시점에 새 좌석을 쓴다.
   * null = 책상을 잃음: 앉아 있거나 자리로 가던 중이면 탕비실(토의 중이면 회의실)로 비켜 준다.
   * 책상 없이 쉬던 캐릭터가 책상을 받으면, 활성일 때 FSM이 다음 틱에 자리로 데려간다. */
  setSeat(seat: SeatPos | null): void {
    if (seat === this.seat || (seat && this.seat && seat.tx === this.seat.tx && seat.ty === this.seat.ty)) return;
    this.seat = seat;
    const atOrToSeat = this.state === "sitting" || (isTraveling(this.state) && this.targetKind === "seat");
    if (!atOrToSeat) return;
    if (seat) this.setSeatTarget();
    else if (this.meetingSeat) this.setMeetingTarget();
    else if (!this.setBreakTarget()) return; // 탕비실 타일이 없으면 FSM이 다음 틱에 다시 시도한다
    this.startWalk();
  }

  /** 보스 책상 줄 슬롯 배정/해제(월드가 호출). null = 줄에서 빠짐. */
  setQueueSlot(slot: number | null): void {
    if (slot === this.queueSlot) return;
    this.queueSlot = slot;
    if (slot !== null) {
      this.setQueueTarget(slot);
      this.startWalk();
    } else if (this.state === "queueing" || (isTraveling(this.state) && this.targetKind === "queue")) {
      // 이동 중 해제도 즉시 자리로 리타깃 — FSM은 queueing 상태에서만 복귀를 처리한다.
      this.goHome();
      this.startWalk();
    }
  }

  /**
   * 토의 참가 반영(월드가 호출). null = 토의에 없음. 의자가 생기면 쉬는 중(탕비실·탕비실로 가는 길)인
   * 캐릭터만 곧장 회의실로 간다. 앉아 있는 캐릭터는 FSM이 본업이 쉴 때 데려가고, 일하는 중이면 자리에 남는다
   * (그동안 의자는 월드의 분신이 채운다). 의자가 풀리면 회의실에 있거나 가던 캐릭터가 탕비실로 돌아간다.
   */
  setDiscussionRole(role: CharacterDiscussionRole | null): void {
    this.speaking = role?.speaking ?? false;
    this.moderator = role?.moderator ?? false;
    const seat = role?.seat ?? null;
    if (sameSeat(seat, this.meetingSeat)) return this.syncDiscussionMarks();
    this.meetingSeat = seat;
    this.syncDiscussionMarks();
    const toMeeting = this.state === "meeting" || (isTraveling(this.state) && this.targetKind === "meeting");
    if (seat === null) {
      if (!toMeeting) return;
      if (!this.setBreakTarget()) this.setSeatTarget(); // 책상도 없으면 setSeatTarget은 아무것도 안 한다
      this.startWalk();
      return;
    }
    const resting =
      this.state === "breakIdle" ||
      this.state === "coffee" ||
      (isTraveling(this.state) && (this.targetKind === "break" || this.targetKind === "coffee"));
    if (toMeeting || (resting && !this.sessionActive && !this.hasPending && this.queueSlot === null)) {
      this.setMeetingTarget();
      this.startWalk();
    }
  }

  /**
   * 발언 말풍선·의사봉. 회의실이 있으면 의자에 앉아 있을 때만 띄운다 — 자리에 있는 동안은 분신이 띄운다.
   * 회의실이 없는 맵이면 어디서든 띄운다. 알림 "!"가 말풍선을 이기고, 생각 말풍선은 발언 말풍선이 떠 있으면
   * 쉰다(updateThinkingOverlay의 게이트).
   */
  private syncDiscussionMarks(): void {
    const here = this.meetingSeat === null || this.state === "meeting";
    this.speechOverlay.setVisible(here && this.speaking && !this.hasPending);
    this.moderatorBadge.setVisible(here && this.moderator);
  }

  /** dt: ms, ticker-supplied (never a real timer / Date.now internally). */
  update(dt: number): void {
    this.stateTimer += dt;
    const r = this.rand();
    const res = stepBehavior(
      this.state,
      {
        hasPending: this.hasPending,
        sessionActive: this.sessionActive,
        shouldQueue: this.queueSlot !== null,
        shouldMeet: this.meetingSeat !== null,
        hasDesk: this.seat !== null,
        canBrew: this.canBrew(),
        timerMs: this.stateTimer,
        rand: r,
      },
      dt,
    );

    if (res.next !== this.state) {
      let accepted = true;
      if (res.requestBreakTarget || res.requestBreakWander) {
        accepted = this.setBreakTarget();
      } else if (res.requestReturnToDesk) {
        this.goHome();
      } else if (res.requestQueueSlot) {
        this.setQueueTarget(this.queueSlot!); // shouldQueue=true일 때만 오므로 non-null
      } else if (res.requestMeetingSeat) {
        this.setMeetingTarget(); // shouldMeet=true일 때만 오므로 의자가 있다
      } else if (res.requestCoffee) {
        accepted = this.setCoffeeTarget();
      }
      if (accepted) {
        const prev = this.state;
        this.state = res.next;
        this.stateTimer = 0;
        if (res.brewed) this.takeCup();
        // 일을 마치고 일어선다(알림·줄·회의로 불려 가는 게 아니라 쉬러 간다).
        if (prev === "sitting" && res.requestBreakTarget && !this.sessionActive && !this.hasPending) this.emoteFrom(DONE_EMOTES);
      }
      // else: no reachable break-room tile (e.g. a misconfigured/tiny map)
      // — stay in the current state and let a future tick retry.
    }

    // Responsiveness: a session activating (or a notification arriving)
    // mid-stroll toward the break room pre-empts the stroll — retarget to
    // the seat (or the queue slot, if one is assigned) immediately rather
    // than finishing the walk. 책상이 없으면 줄로 갈 때만 리타깃한다(탕비실·회의실에 남는다).
    if (
      isTraveling(this.state) &&
      (this.targetKind === "break" || this.targetKind === "coffee" || this.targetKind === "meeting") &&
      (this.sessionActive || this.hasPending)
    ) {
      if (this.queueSlot !== null) this.setQueueTarget(this.queueSlot);
      else if (this.seat) this.setSeatTarget();
    }

    if (this.targetPx) this.moveToward(dt);
    this.syncDiscussionMarks(); // 회의실 도착·이탈에 따라 말풍선·의사봉이 분신과 자리를 바꾼다
    this.animate(dt);
    this.updateCup(dt);
    this.updateMood(dt);
    this.updateThinkingOverlay(dt);
    this.root.zIndex = this.root.y + (this.raised ? RAISED_Z : 0); // y-sort refresh
    this.overlay.update(dt);
    this.miniOverlay.update(dt);
    const bubble = this.state === "meeting" ? SPEECH_BUBBLE_MEETING_POS : SPEECH_BUBBLE_POS;
    this.speechOverlay.root.position.set(bubble.x, bubble.y - this.headLift);
    this.speechOverlay.update(dt);

    // Belt-and-suspenders: never let a character leave the map rect.
    const mapPxW = this.map.width * TILE_SIZE;
    const mapPxH = this.map.height * TILE_SIZE;
    this.root.x = Math.min(Math.max(this.root.x, 0), mapPxW);
    this.root.y = Math.min(Math.max(this.root.y, 0), mapPxH);
  }

  /** 답 대기(!) 표시를 다른 렌더 층에서 그린다(위치·보임은 그대로 캐릭터를 따른다). */
  setAlertLayer(layer: RenderLayer): void {
    layer.attach(this.overlay.root);
    this.alertLayer = layer;
  }

  destroy(): void {
    this.lift?.cancel(this.agentId);
    this.alertLayer?.detach(this.overlay.root);
    this.setCarryArt(null);
    this.releaseBreakTile();
    this.overlay.destroy();
    this.thinkOverlay.destroy();
    this.emoteOverlay.destroy();
    this.miniOverlay.destroy();
    this.speechOverlay.destroy();
    this.moderatorBadge.destroy();
    this.root.destroy({ children: true });
    this.assets.dispose?.(); // 커스텀 다운스케일 프레임 텍스처/소스 해제(누수 방지)
    this.minimi?.dispose?.(); // 커스텀 미니미도 같은 이유로 해제
  }

  /** 새 목적지로 출발한다. 엘리베이터 갈래 안이면 갈래를 이어 간다(칸 안에서 걷기로 바꾸면 승강로 한가운데 선다). */
  private startWalk(): void {
    if (!inLift(this.state)) this.state = "walking";
    this.stateTimer = 0;
  }

  /** 자리로, 책상이 없으면 탕비실로. */
  private goHome(): void {
    if (this.seat) this.setSeatTarget();
    else this.setBreakTarget();
  }

  private setSeatTarget(): void {
    if (!this.seat) return;
    this.releaseBreakTile();
    const p = tileCenterPx(this.seat);
    this.targetPx = { x: p.x, y: p.y + TILE_SIZE / 2 + (this.seat.sinkPx ?? SEAT_SINK_PX) };
    this.targetKind = "seat";
  }

  /** Returns false (and leaves targetPx/targetKind untouched) if no reachable break-room tile was found. */
  private setBreakTarget(): boolean {
    const p = this.pickBreakTile();
    if (!p) return false;
    this.targetPx = { x: p.x, y: p.y + TILE_SIZE / 2 };
    this.targetKind = "break";
    return true;
  }

  /**
   * 탕비실 타일을 골라 예약한다(이전 예약은 해제). 도착 전(목적지 선정 시점)부터 예약해, 같은 타일로 동시에
   * 걸어가는 경합까지 막는다. 탕비실이 꽉 차면 그 곁의 다른 바닥(`pickOverflowTarget`)으로 흩어진다. 그마저
   * 없으면 책상 있는 캐릭터는 자리에 남고(다음 틱에 다시 시도), 돌아갈 자리가 없는 책상 없는 캐릭터만 예약 없이
   * 탕비실에 겹쳐 선다. 못 고르면 null.
   */
  private pickBreakTile(): { x: number; y: number } | null {
    let p = pickBreakTarget(this.map, this.rand, this.breakReservations);
    if (!p && this.breakReservations) p = pickOverflowTarget(this.map, this.rand, this.breakReservations);
    let reserve = true;
    if (!p && this.seat === null) {
      p = pickBreakTarget(this.map, this.rand);
      reserve = false;
    }
    if (!p) return null;
    this.releaseBreakTile();
    if (reserve) {
      this.reservedBreakKey = tileKey(Math.floor(p.x / TILE_SIZE), Math.floor(p.y / TILE_SIZE));
      this.breakReservations?.add(this.reservedBreakKey);
    }
    return p;
  }

  /** 책상 없이 시작할 때: 탕비실 타일에 바로 세운다(못 고르면 탕비실 사각형 가운데). */
  private placeInBreakRoom(): void {
    const p = this.pickBreakTile();
    if (p) {
      this.root.position.set(p.x, p.y + TILE_SIZE / 2);
    } else {
      const rect = this.map.breakRoom ?? BREAK_ROOM_RECT;
      const c = tileCenterPx({ tx: rect.x + Math.floor(rect.w / 2), ty: rect.y + Math.floor(rect.h / 2) });
      this.root.position.set(c.x, c.y + TILE_SIZE / 2);
    }
    this.state = "breakIdle";
  }

  private setQueueTarget(slot: number): void {
    this.releaseBreakTile();
    // 줄 슬롯도 씬마다 다르다(보스 자리가 다르므로) — 맵에서 읽고 폴백은 오피스 값.
    const p = tileCenterPx((this.map.queueSlots ?? QUEUE_SLOTS)[slot]);
    this.targetPx = { x: p.x, y: p.y + TILE_SIZE / 2 };
    this.targetKind = "queue";
  }

  /** 회의실 의자로. */
  private setMeetingTarget(): void {
    this.releaseBreakTile();
    this.targetPx = meetingSeatFeetPx(this.meetingSeat!);
    this.targetKind = "meeting";
  }

  /** 커피를 내리러 갈 수 있다: 맵에 머신 자리가 있고, 빈손이고, 그 자리를 다른 사람이 잡지 않았다. */
  private canBrew(): boolean {
    const spot = this.map.coffeeSpot;
    if (!spot || this.cup) return false;
    const key = tileKey(spot.tx, spot.ty);
    return key === this.reservedBreakKey || !this.breakReservations?.has(key);
  }

  /** 커피 머신 앞으로(자리를 예약한다). 다른 사람이 잡았으면 false. */
  private setCoffeeTarget(): boolean {
    const spot = this.map.coffeeSpot;
    if (!spot || !this.canBrew()) return false;
    this.releaseBreakTile();
    this.reservedBreakKey = tileKey(spot.tx, spot.ty);
    this.breakReservations?.add(this.reservedBreakKey);
    const p = tileCenterPx(spot);
    this.targetPx = { x: p.x, y: p.y + TILE_SIZE / 2 };
    this.targetKind = "coffee";
    return true;
  }

  /** 커피를 다 내렸다 — 잔을 손에 든다. */
  private takeCup(): void {
    const sips = CUP_SIPS_MIN + Math.floor(this.rand() * (CUP_SIPS_MAX - CUP_SIPS_MIN + 1));
    this.cup = { sipsLeft: sips, untilSipMs: this.randRange(SIP_GAP_MIN_MS, SIP_GAP_MAX_MS) * 0.5, sipMs: 0 };
    this.steamMs = 0;
    this.emoteFrom(CUP_TAKE_EMOTES);
  }

  /** 한가할 때의 기분 이모지: 잔 없이 쉬는 중이면 쉬는 기분, 회의실에서 듣고 있으면 듣는 기분. */
  private updateMood(dt: number): void {
    const pool =
      this.state === "breakIdle" && !this.cup ? REST_EMOTES : this.state === "meeting" && !this.speaking ? MEETING_EMOTES : null;
    if (!pool) {
      this.moodMs = 0;
      return;
    }
    if (this.moodMs <= 0) {
      this.moodMs = this.moodGapMs();
      return;
    }
    this.moodMs -= dt;
    if (this.moodMs > 0) return;
    if (this.emoteOverlay.emoji === null) this.emoteFrom(pool);
    this.moodMs = this.moodGapMs();
  }

  private pickMood(pool: readonly string[]): string {
    return pool[Math.floor(this.moodRand() * pool.length) % pool.length];
  }

  private moodGapMs(): number {
    return AMBIENT_EMOTE_MIN_MS + this.moodRand() * (AMBIENT_EMOTE_MAX_MS - AMBIENT_EMOTE_MIN_MS);
  }

  /** 머리 위에 기분 이모지를 잠깐 띄운다(알림 !·발언 중이면 참는다). */
  private emoteFrom(pool: readonly string[]): void {
    if (this.hasPending || this.speechOverlay.visible) return;
    this.emoteOverlay.show(this.pickMood(pool), EMOTE_MS);
  }

  /**
   * 손에 든 커피: 쉬는 동안 가끔 입으로 가져간다(모금). 다 마시면 잔이 없어진다. 일하러 자리·회의실·줄에 닿으면 내려놓는다.
   */
  private updateCup(dt: number): void {
    const cup = this.cup;
    if (cup && (this.state === "sitting" || this.state === "meeting" || this.state === "queueing")) {
      this.cup = null;
      this.emoteOverlay.hide();
    } else if (cup) {
      if (cup.sipMs > 0) {
        cup.sipMs -= dt;
        if (cup.sipMs <= 0) {
          cup.sipMs = 0;
          cup.sipsLeft--;
          cup.untilSipMs = this.randRange(SIP_GAP_MIN_MS, SIP_GAP_MAX_MS);
          this.emoteFrom(cup.sipsLeft <= 0 ? LAST_SIP_EMOTES : SIP_EMOTES);
          if (cup.sipsLeft <= 0) this.cup = null;
        }
      } else if (this.state === "breakIdle") {
        cup.untilSipMs -= dt;
        if (cup.untilSipMs <= 0) cup.sipMs = SIP_MS;
      }
    }
    if (this.hasPending || this.speechOverlay.visible) this.emoteOverlay.hide();
    this.emoteOverlay.update(dt);
    this.steamMs += dt;
    this.layoutCup();
  }

  /** 잔·김 그림 자리(바라보는 쪽 손 또는 입, 뒤집기 포함). */
  private layoutCup(): void {
    const cup = this.cup;
    const mug = this.mugSprite;
    const steam = this.steamSprite;
    this.cupLayer.visible = !!cup && !!mug;
    if (!cup || !mug || !steam || !this.carryArt) return;
    const dir = this.sprite.scale.x < 0 ? -1 : 1;
    // 모금: 처음·끝 SIP_LIFT_MS 동안은 손과 입 가운데(두 단 들기), 그 사이는 입.
    const t = cup.sipMs <= 0 ? 0 : cup.sipMs > SIP_MS - SIP_LIFT_MS || cup.sipMs < SIP_LIFT_MS ? 0.5 : 1;
    const k = this.bodyScale;
    const half = (v: number) => Math.round(v * 2) / 2;
    const x = half((CUP_HAND.x + (CUP_MOUTH.x - CUP_HAND.x) * t) * k) * dir;
    const y = half((CUP_HAND.y + (CUP_MOUTH.y - CUP_HAND.y) * t) * k);
    mug.position.set(x, y);
    mug.scale.x = dir;
    // 김: 잔 몸통(손잡이 반대쪽) 위. 들고 즐기는 동안 내내 나고, 입에 댄 동안만 쉰다.
    const hot = cup.sipMs <= 0;
    steam.visible = hot;
    if (hot) {
      const frames = this.carryArt.steam;
      steam.texture = frames[Math.floor(this.steamMs / STEAM_FRAME_MS) % frames.length] ?? Texture.EMPTY;
      steam.position.set(x - dir, y - mug.height);
    }
  }

  private releaseBreakTile(): void {
    if (this.reservedBreakKey === null) return;
    this.breakReservations?.delete(this.reservedBreakKey);
    this.reservedBreakKey = null;
  }

  /** `p`로 한 걸음. 닿았으면 true. */
  private walkTo(p: { x: number; y: number }, dt: number): boolean {
    const dx = p.x - this.root.x;
    const dy = p.y - this.root.y;
    const dist = Math.hypot(dx, dy);
    const step = (WALK_SPEED * dt) / 1000;
    if (dist <= step || dist < ARRIVE_EPS_PX) {
      this.root.position.set(p.x, p.y);
      return true;
    }
    this.sprite.scale.x = dx < 0 ? -this.spriteScale : this.spriteScale;
    this.root.x += (dx / dist) * step;
    this.root.y += (dy / dist) * step;
    return false;
  }

  /** 엘리베이터 문(칸이 서는 자리) 발 위치. */
  private liftDoorPx(band: number): { x: number; y: number } {
    const e = this.map.elevator!;
    return { x: e.tx * TILE_SIZE + TILE_SIZE / 2, y: (e.doorRows[band] + 1) * TILE_SIZE };
  }

  /** 문 앞(승강로 왼쪽 칸) 발 위치 — 기다리는 자리이자 내려서 걸어 나오는 자리. */
  private liftFrontPx(band: number): { x: number; y: number } {
    const d = this.liftDoorPx(band);
    return { x: d.x - TILE_SIZE + this.liftJitter * 2, y: d.y };
  }

  /**
   * 다른 층으로 가는 길(엘리베이터 갈래). 처리했으면 true(이번 틱의 이동은 끝), 같은 층이라 평소처럼 걸으면 false.
   * 엘리베이터가 없으면 다른 층 목적지로 순간이동한다.
   */
  private travelBetweenFloors(dt: number, t: { x: number; y: number }): boolean {
    if (!this.map.floorBands) return false;
    const there = bandAtPx(this.map, t.y, TILE_SIZE);
    const lift = this.map.elevator && there >= 0 ? this.lift : null;
    if (inLift(this.state)) {
      if (!lift) {
        this.state = stepLift(this.state, "cancel");
        return false;
      }
      return this.stepLiftLeg(dt, lift, there);
    }
    const here = bandAtPx(this.map, this.root.y, TILE_SIZE);
    if (here === there || here < 0 || there < 0) return false;
    if (!lift) {
      this.root.position.set(t.x, t.y);
      return false;
    }
    if (!this.walkTo(this.liftFrontPx(here), dt)) return true;
    this.liftTo = there;
    lift.call(this.agentId, here, there);
    this.state = stepLift(this.state, "atDoor");
    this.stateTimer = 0;
    return true;
  }

  private stepLiftLeg(dt: number, lift: Elevator, there: number): boolean {
    const id = this.agentId;
    if (this.state === "liftExit") {
      if (!this.liftExitPx || !this.walkTo(this.liftExitPx, dt)) return true;
      lift.finish(id);
      this.liftExitPx = null;
      this.liftTo = -1;
      this.state = stepLift(this.state, "stepOut");
      return false; // 같은 틱에 목적지로 이어 걷는다(다시 다른 층이면 새 갈래)
    }
    const status = lift.statusOf(id);
    if (this.state === "liftWait") {
      const here = bandAtPx(this.map, this.root.y, TILE_SIZE);
      if (status === null || there === here) {
        // 부름이 사라졌거나 갈 곳이 지금 층이 됐다 — 걸어서 간다.
        lift.cancel(id);
        this.liftTo = -1;
        this.state = stepLift(this.state, "cancel");
        return false;
      }
      if (there !== this.liftTo) {
        lift.setDestination(id, there);
        this.liftTo = there;
      }
      if (status === "riding") this.state = stepLift(this.state, "boarded");
      else if (status === "arrived") this.beginExit(lift);
      return true;
    }
    // liftRide: 칸을 따라간다.
    if (there !== this.liftTo) {
      lift.setDestination(id, there);
      this.liftTo = there;
    }
    const door = this.liftDoorPx(0);
    this.root.position.set(door.x + this.liftJitter, lift.carY);
    if (lift.statusOf(id) === "arrived") this.beginExit(lift);
    else if (lift.statusOf(id) === null) this.state = stepLift(this.state, "cancel");
    return true;
  }

  private beginExit(lift: Elevator): void {
    const band = bandAtPx(this.map, lift.carY, TILE_SIZE);
    this.root.position.set(this.liftDoorPx(band).x, lift.carY);
    this.liftExitPx = this.liftFrontPx(band);
    this.state = stepLift(this.state, "arrived");
    this.stateTimer = 0;
  }

  private moveToward(dt: number): void {
    const t = this.targetPx!;
    // 층을 쌓은 맵(저장소 타워): 다른 층으로는 엘리베이터를 탄다(없으면 순간이동).
    if (this.travelBetweenFloors(dt, t)) return;
    const dx = t.x - this.root.x;
    const dy = t.y - this.root.y;
    const dist = Math.hypot(dx, dy);
    const step = (WALK_SPEED * dt) / 1000;
    if (dist <= step || dist < ARRIVE_EPS_PX) {
      this.root.position.set(Math.round(t.x), Math.round(t.y));
      this.targetPx = null;
      // Arrival: walking ends -> sitting for the seat leg, queueing for the
      // boss-desk queue leg, breakIdle for a break-room leg (initial or a
      // stroll).
      this.state =
        this.targetKind === "seat"
          ? "sitting"
          : this.targetKind === "queue"
            ? "queueing"
            : this.targetKind === "meeting"
              ? "meeting"
              : this.targetKind === "coffee"
                ? "coffee"
                : "breakIdle";
      // 커피 머신 앞에서는 머신 쪽을 본다.
      if (this.state === "coffee" && this.map.coffeeSpot) {
        this.sprite.scale.x = this.map.coffeeSpot.facing === "left" ? -this.spriteScale : this.spriteScale;
      }
      // 회의실에서는 테이블 쪽을 본다(걸어온 방향 그대로 두면 사회자가 벽을 보고 앉기도 한다).
      if (this.state === "meeting" && this.meetingSeat) {
        this.sprite.scale.x = this.meetingSeat.facing === "left" ? -this.spriteScale : this.spriteScale;
      }
      this.targetKind = null;
      this.stateTimer = 0;
      return;
    }
    this.sprite.scale.x = dx < 0 ? -this.spriteScale : this.spriteScale; // 진행 방향으로 반전(배율 유지)
    this.root.x += (dx / dist) * step;
    this.root.y += (dy / dist) * step;
  }

  /** dt-accumulator driven "..." bubble cadence: hidden ~4-7s, visible ~2-2.5s, while sitting+active+!pending. */
  private updateThinkingOverlay(dt: number): void {
    const gate = this.state === "sitting" && this.sessionActive && !this.hasPending && !this.speechOverlay.visible;
    if (!gate) {
      this.thinkOverlay.setVisible(false);
      this.thinkHidden = true;
      this.thinkPhaseTimer = 0;
      this.thinkPhaseDurationMs = 0; // force a fresh roll next time the gate opens
      return;
    }

    this.thinkPhaseTimer += dt;
    if (this.thinkPhaseDurationMs <= 0) {
      this.thinkPhaseDurationMs = this.randRange(THINK_HIDDEN_MIN_MS, THINK_HIDDEN_MAX_MS);
    }
    if (this.thinkPhaseTimer >= this.thinkPhaseDurationMs) {
      this.thinkPhaseTimer = 0;
      this.thinkHidden = !this.thinkHidden;
      this.thinkPhaseDurationMs = this.thinkHidden
        ? this.randRange(THINK_HIDDEN_MIN_MS, THINK_HIDDEN_MAX_MS)
        : this.randRange(THINK_VISIBLE_MIN_MS, THINK_VISIBLE_MAX_MS);
      // 뜰 차례면 가끔 "…" 대신 일하는 기분 이모지(💪·💡 …)를 그 시간만큼 띄운다.
      const asEmote = !this.thinkHidden && this.moodRand() < WORK_EMOTE_CHANCE;
      if (asEmote) this.emoteOverlay.show(this.pickMood(WORK_EMOTES), this.thinkPhaseDurationMs);
      this.thinkOverlay.setVisible(!this.thinkHidden && !asEmote);
    }
    this.thinkOverlay.update(dt);
  }

  private randRange(min: number, max: number): number {
    return min + this.rand() * (max - min);
  }

  private animate(dt: number): void {
    const walking = this.state === "walking" || this.state === "liftExit";
    const frames = walking ? this.assets.walk : this.assets.idle;
    this.animTimer += dt;
    const period = walking ? ANIM_WALK_MS : ANIM_IDLE_MS;
    if (this.animTimer >= period) {
      this.animTimer = 0;
      this.frameIdx = (this.frameIdx + 1) % frames.length;
    }
    this.sprite.texture = frames[this.frameIdx % frames.length];
  }
}

function sameSeat(a: MeetingSeat | null, b: MeetingSeat | null): boolean {
  return a === b || (a !== null && b !== null && a.tx === b.tx && a.ty === b.ty && a.facing === b.facing);
}

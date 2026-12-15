// src/renderer/office/world/OfficeWorld.ts
//
// World manager: reflects A/C bus events onto entities, and diff-syncs the
// live entity set against the current profile list.
//
// This is the integration point for everything built in earlier tasks:
// - `map/deskAssignment.ts` (3D): deterministic agentId -> seat (핫데스킹: 등급·직전 배정을 넣어 다시 배정).
// - `gen/characterFactory.ts` (3C): profile -> Pixi textures.
// - `entities/CharacterEntity.ts` (3G): the per-agent display object, which
//   owns its own FSM/movement/animation/click-hookup/overlay.
// - `bus.ts` (3E): the `OfficeBus` contract — this is the *only* thing B
//   depends on from A/C; no scene-level addAgent/removeAgent/setPending
//   surface exists (frozen) because `syncAgents` below is the single
//   entry point C ever needs to drive.
//
// Determinism (binding requirement): seating comes from `assignDesks`
// (hash-based, order-independent, 직전 배정과 논리 시각만 더 받는다); each entity's movement `rand` stream is
// seeded from `profile.id` via `hashStringToSeed`/`mulberry32` — no
// `Math.random` anywhere in this file.
import { Sprite, type Container, type RenderLayer, type Texture } from "pixi.js";

import type { LabelAnchor, OfficeBus, OfficeDiscussionStage } from "../bus";
import type { AgentProfile } from "../types";
import { QUEUE_SLOTS } from "../map/mapData";
import type { OfficeMap } from "../map/mapData";
import { assignDesks, deskTierOf, type DeskCandidate } from "../map/deskAssignment";
import type { DeskSlot } from "../map/mapData";
import { createCharacterAssets } from "../gen/characterFactory";
import type { ColorOverrides } from "@shared/types";
import { detailCellSize, minimiDetailCellSize } from "../gen/spriteResample";
import { CELL } from "../gen/compositor";
import { getSpriteOverride } from "../gen/spriteOverrides";
import { getMinimiOverride } from "../gen/minimiOverrides";
import { createMinimiAssets } from "../gen/minimiFactory";
import { createDollAssets, type DollAssets } from "../gen/dollFactory";
import { CharacterEntity } from "../entities/CharacterEntity";
import { MeetingAvatar } from "../entities/MeetingAvatar";
import type { CarryArt, CharacterDiscussionRole } from "../entities/CharacterEntity";
import { mulberry32, hashStringToSeed } from "../gen/prng";
import { QueueOverflowOverlay, type QueueMoreFormat } from "../entities/QueueOverflowOverlay";
import { queueMarkerTile, tileCenterPx } from "./pathing";
import { Elevator } from "./elevator";
import { TILE_SIZE } from "../map/mapData";

export interface OfficeWorldOptions {
  bus: OfficeBus;
  characterLayer: Container; // sortable layer entities are parented into (zIndex = worldY)
  overlayLayer: Container; // 엔티티에 속하지 않는 표시(줄 넘침 "+N" 표지)
  /** 있으면 답 대기(!) 표시를 이 렌더 층에서 그린다(캐릭터 앞에 놓인 것에 가려지지 않게). 자리는 캐릭터를 따른다. */
  alertLayer?: RenderLayer;
  map: OfficeMap;
  /** 책상 배정이 바뀔 때(수상자 트로피처럼 책상 위치를 따르는 것을 다시 맞출 때). */
  onDesksChanged?: () => void;
  /**
   * 이 머신 2층 이상(층 나누기). 토의 회의실 연출을 하지 않는다 —
   * 토의 참가자는 자기 층에서 하던 대로 지내고, 1층 회의실에는 분신이 앉는다.
   */
  upperFloor?: boolean;
  /**
   * 책상 배정을 바꿔 낀다(저장소 타워: 캐릭터는 자기 세션 저장소 층 책상에만 앉는다). 없으면 맵 전체 핫데스킹(`assignDesks`).
   * 후보는 이 월드에 선 캐릭터(id 순), `prev`는 직전 배정(agentId → 맵 책상 인덱스).
   */
  assignDesks?: (candidates: readonly DeskCandidate[], prev: ReadonlyMap<string, number>) => Map<string, DeskSlot>;
  /**
   * 층을 쌓은 맵(`map.elevator`)에서 엘리베이터를 탈지. false면(동작 줄이기) 다른 층으로 순간이동한다. 기본 true.
   * 나중에 `setLiftEnabled`로 바꾼다.
   */
  lift?: boolean;
  /** 줄 넘침 표지 문구(`+N명`). 호스트가 언어에 맞춰 넣는다(오피스 모듈은 i18n을 부르지 않는다). 없으면 `+N`. */
  queueMoreText?: QueueMoreFormat;
  /**
   * 답 대기 캐릭터를 보스(안내 데스크) 앞 줄에 세울지. 기본 true. false면(저장소 타워) 아무도 줄을 서지 않는다 — 책상 배정
   * (`assignDesks`)이 답 대기 캐릭터에게도 자리를 주고, 캐릭터는 그 자리에서 `!`를 띄운다.
   */
  queue?: boolean;
  /** 캐릭터 몸 겉보기 배율(1 = 16px 타일 하나). 머리 위 표시·이름표 자리도 따라 올라간다. 기본 1. */
  characterScale?: number;
  /**
   * 그림 밀도(그림 px / 월드 px). 주면(저장소 타워 = 2) 캐릭터 그림 위치를 그림 px 격자(월드 1/밀도 px)에 맞춘다.
   * 커스텀 시트는 밀도와 상관없이 화면에 그려지는 크기(카메라 S × 몸 배율 × 기기 픽셀 비율)에 맞춰 원본에서 줄인다 —
   * 가까이 보면 원본 해상도까지 보인다(12-06 결정: 생성 그림은 격자가 없어 고정 칸으로 줄이면 흐리다).
   */
  artDensity?: number;
  /** 책상 위 미니미 인형 자리 계산(책상 슬롯·캐릭터 id → 배치, null이면 놓지 않는다). 미지정이면 인형을 그리지 않는다. */
  placeDeskDoll?: (desk: DeskSlot, agentId: string) => DeskDollPlacement | null;
}

/** 책상 위 미니미 인형을 놓을 자리(씬이 책상 모양·불빛·트로피 겹침에 맞춰 계산한다). */
export interface DeskDollPlacement {
  /** 인형 바닥 중심 x(월드 px). */
  x: number;
  /** 인형 바닥 y(월드 px). */
  y: number;
  zIndex: number;
  /** 인형 한 변의 월드 크기(px). */
  size: number;
  /** 방 불빛·시간대 색조(없으면 0xffffff). */
  tint?: number;
  /** 화면 밖 층 컬링 등으로 숨길 때 false(기본 true). */
  visible?: boolean;
}

/** 엘리베이터 칸의 지금 모습(그리기용). */
export interface LiftCarView {
  /** 승강로 칸 x(타일). */
  tx: number;
  /** 칸 발 y(월드 px). */
  y: number;
  doorsOpen: boolean;
  /** 탄 사람 수. */
  riders: number;
}

/** Distinct XOR salt so an entity's movement RNG stream never collides with
 * anything else derived from the same agentId (e.g. desk-assignment hashing,
 * which reuses `hashStringToSeed(id)` directly with no salt). */
const MOVEMENT_RNG_SALT = 0x9e3779b9;

/** 라벨 앵커의 머리 위 오프셋(월드 px). ExclamationOverlay(-TILE_SIZE)보다 살짝 위.
 * exported for test-only position lookups via `collectLabelAnchors` (no other entity-position accessor exists). */
export const LABEL_ANCHOR_OFFSET_Y = 20;
/** ! 배지·생각 풍선이 떠 있을 때 이름표를 더 올리는 높이(월드 px, 배지 반지름 6 + 흔들림). */
export const LABEL_BADGE_CLEARANCE = 9;

/** 엔티티 외형을 결정하는 키 — 바뀌면 재생성한다. archetype, seed 편집, 사용자
 * 색 오버라이드(colors), 커스텀 시트 등록/변경/해제(spriteUpdatedAt + 오버라이드
 * 유무), 그리고 미니미 커스텀 등록/변경/해제(minimiUpdatedAt + 오버라이드 유무)를
 * 모두 반영한다. */
/** 색 오버라이드를 외형 키에 실을 수 있는 안정된 문자열로. 슬롯 순서를 고정해
 *  키 나열 순서 차이로 헛되이 재생성되지 않게 한다. */
function colorKey(colors: ColorOverrides | undefined): string {
  if (!colors) return "";
  const parts = (["skin", "hair", "shirt"] as const).map((s) => colors[s] ?? "");
  // 빈 객체는 "오버라이드 없음"과 같은 뜻이라 같은 키여야 한다 — 아니면 저장
  // 경로가 `{}`를 남기는 것만으로 엔티티가 헛되이 재생성된다.
  return parts.some(Boolean) ? parts.join(",") : "";
}

export function appearanceKey(p: AgentProfile): string {
  return [
    p.archetype ?? "human",
    p.seed,
    colorKey(p.colors as ColorOverrides | undefined),
    p.spriteUpdatedAt ?? 0,
    getSpriteOverride(p.id) ? 1 : 0,
    p.minimiUpdatedAt ?? 0,
    getMinimiOverride(p.id) ? 1 : 0,
  ].join("|");
}

/** 커스텀 시트 프리필터 기본 렌더 스케일. 카메라가 측정되기 전(init~첫 resize
 * 사이)의 폴백 — 대개 곧바로 setRenderScale로 실제 정수 S가 들어온다. */
const DEFAULT_RENDER_SCALE = 3;

export class OfficeWorld {
  private entities = new Map<string, CharacterEntity>();
  private appearanceKeys = new Map<string, string>();
  // 에이전트 CLI가 떠 있는 캐릭터(책상에 앉는다).
  private cliRunning = new Map<string, boolean>();
  // 핫데스킹: 지금 책상 배정(다음 배정의 "직전 배정"), 캐릭터별 마지막 활성 논리 시각과 그 시계.
  // 시계는 재배정마다 1씩 오른다 — Date.now 없이도 "누가 더 오래 쉬었나"를 가린다.
  private desks = new Map<string, DeskSlot>();
  private lastActiveAt = new Map<string, number>();
  private clock = 0;
  private subagentCounts = new Map<string, number>();
  // 라이브 프로필 스냅샷(이 층에 세운 캐릭터) — setRenderScale이 커스텀 엔티티를 재프리필터할 때 필요.
  private profiles = new Map<string, AgentProfile>();
  // 모든 캐릭터(다른 층 포함) — 회의실 분신은 다른 층 참가자도 그린다.
  private allProfiles = new Map<string, AgentProfile>();
  // 프리필터 배율 P = 카메라 정수 스케일 S × 몸 배율 × 기기 픽셀 비율. 커스텀 시트는 D=min(N,16·P)로
  // 프리필터한다 — 화면(기기 픽셀)에 그려지는 크기와 같아야 텍셀이 1:1이다.
  private detailScale: number;
  // 탕비실 타일 예약(tileKey) — 전 엔티티 공유. 쉬는 캐릭터가 같은 타일에
  // 겹쳐 서지 않게 한다. 엔티티가 예약/해제하고(destroy 포함) 여기서는 소유만.
  private breakReservations = new Set<string>();
  // 알림 대기 agentId(도착 순서 = 삽입 순서). 휴가 중에도 유지되고, 줄
  // 순서는 매번 여기서 유도한다(recomputeQueue) — 동기화할 사본이 없다.
  private pendingIds = new Set<string>();
  private vacationMode = false;
  // 진행 중인 토의(없으면 null). 엔티티를 다시 만들 때(외형 변경·풍경 교체) 재주입한다.
  private discussionStage: OfficeDiscussionStage | null = null;
  // 회의실 의자의 분신(agentId → 분신). 본체가 그 의자에 앉아 있지 않은 동안 보인다(update에서 판단).
  // 본체 Map과 따로 둔다 — 분신은 라벨·알림 줄·탕비실 동선에 끼지 않는다.
  private avatars = new Map<string, MeetingAvatar>();
  // 분신을 다시 만들어야 하는지 가르는 키(외형 + 의자). 같으면 역할(말풍선·의사봉)만 고친다.
  private avatarKeys = new Map<string, string>();
  // 책상 위 미니미 봉제인형(agentId → 텍스처 + 스프라이트). 일하러 와서 서브에이전트가 없을 때 지연 생성해
  // 책상 위에 올려두고, 외형 변경·퇴장·파괴 시 함께 해제한다.
  private dolls = new Map<string, { assets: DollAssets; sprite: Sprite }>();
  private unsub: Array<() => void> = [];
  // 다른 층(머신)을 보는 동안 이 월드의 캐릭터를 통째로 숨긴다. 움직임은 계속 돈다.
  private hidden = false;
  // 캐릭터별 불투명도(끊긴 머신의 캐릭터를 흐리게). 엔티티를 다시 만들어도 남는다.
  private alphas = new Map<string, number>();
  /** 손에 드는 잔 그림(호스트가 준다). 새로 서는 캐릭터에도 넣는다. */
  private carryArt: CarryArt | null = null;
  // 줄이 슬롯 수를 넘을 때 맨 뒤에 띄우는 "+N" 표지(맵의 줄 끝 칸에 놓는다).
  private queueMore: QueueOverflowOverlay;
  private liftEnabled: boolean;
  private elevator: Elevator | null = null;

  constructor(private o: OfficeWorldOptions) {
    this.liftEnabled = o.lift !== false;
    this.detailScale = this.detailScaleOf(DEFAULT_RENDER_SCALE, 1);
    this.queueMore = new QueueOverflowOverlay(o.queueMoreText);
    this.elevator = this.makeElevator();
    o.overlayLayer.addChild(this.queueMore.root);
    this.placeQueueMore();
    this.queueMore.setTextScale(1 / DEFAULT_RENDER_SCALE);
    this.unsub.push(
      o.bus.onNotificationChanged((id, hasPending) => {
        this.entities.get(id)?.setPending(hasPending);
        if (this.pendingIds.has(id) === hasPending) return; // 멤버십 불변 → 큐 재계산 불필요
        if (hasPending) this.pendingIds.add(id);
        else this.pendingIds.delete(id);
        this.reassignDesks(); // 답 대기는 책상 등급을 바꾼다
        this.recomputeQueue();
        this.syncDeskDolls();
      }),
    );
    this.unsub.push(
      o.bus.onAgentCliChanged((agentId, cli) => {
        const running = cli !== null;
        const changed = (this.cliRunning.get(agentId) ?? false) !== running;
        this.cliRunning.set(agentId, running);
        this.entities.get(agentId)?.setSessionActive(this.atWork(agentId));
        if (changed) this.reassignDesks();
        this.syncDeskDolls();
      }),
    );
    this.unsub.push(
      o.bus.onSubagentCountChanged((agentId, count) => {
        this.subagentCounts.set(agentId, count);
        this.entities.get(agentId)?.setSubagentCount(count);
        this.syncDeskDolls();
      }),
    );
    this.unsub.push(
      o.bus.onDiscussionStageChanged((stage) => {
        this.discussionStage = stage;
        for (const [id, e] of this.entities) e.setDiscussionRole(this.discussionRoleFor(id));
        this.syncMeetingAvatars();
      }),
    );
    this.unsub.push(
      o.bus.onVacationModeChanged((on) => {
        this.vacationMode = on;
        this.recomputeQueue();
      }),
    );
  }

  /** 멤버십(알림×휴가) 재계산 후 전 엔티티에 슬롯 반영. 줄 순서는
   * pendingIds(도착 순) ∩ entities에서 매번 유도 — 엔티티 없는(다른 층·프로필 없음)
   * pending은 자동으로 걸러져 유령 자리를 만들지 않는다. 책상이 없는 캐릭터도 엔티티가 있어 줄을 선다. */
  private recomputeQueue(): void {
    const order = this.vacationMode || this.o.queue === false
      ? []
      : [...this.pendingIds].filter((id) => this.entities.has(id));
    // 슬롯 수는 씬(맵)이 정한다 — 폴백은 오피스 값.
    const slots = this.o.map.queueSlots ?? QUEUE_SLOTS;
    for (const [id, e] of this.entities) {
      const i = order.indexOf(id);
      e.setQueueSlot(i === -1 || i >= slots.length ? null : i);
    }
    this.queueMore.setCount(Math.max(0, order.length - slots.length));
  }

  /** 줄 넘침 표지 문구 함수를 바꾼다(언어가 바뀌었을 때). */
  setQueueMoreText(format: QueueMoreFormat): void {
    this.queueMore.setFormat(format);
  }

  /** 줄 넘침 표지 "+N" 문구(테스트·진단용). 줄이 넘치지 않으면 빈 문자열. */
  get queueOverflowText(): string {
    return this.queueMore.text;
  }

  /** "+N" 표지를 맵의 줄 끝 칸(마지막 슬롯 다음)에, 캐릭터 머리 높이로 놓는다. 그 칸이 맵 밖이면 마지막 슬롯 위. */
  private placeQueueMore(): void {
    const slots = this.o.map.queueSlots ?? QUEUE_SLOTS;
    let tile = queueMarkerTile(slots);
    if (tile && (tile.tx < 0 || tile.ty < 0 || tile.tx >= this.o.map.width || tile.ty >= this.o.map.height)) tile = slots[slots.length - 1];
    if (!tile) return;
    const p = tileCenterPx(tile);
    this.queueMore.root.position.set(p.x, p.y);
  }

  /**
   * 토의 참가자의 연출 역할. 회의실 의자는 `members` 순서(0번 = 사회자)로 고정 배정해, 본업이 쉬었다
   * 일했다 해도 같은 의자로 돌아온다. 회의실이 없는 맵이면 의자 없이 말풍선·사회자 표시만 한다.
   */
  private discussionRoleFor(agentId: string): CharacterDiscussionRole | null {
    if (this.o.upperFloor) return null;
    const members = this.discussionStage?.members ?? [];
    const i = members.findIndex((m) => m.agentId === agentId);
    if (i === -1) return null;
    const seat = this.o.map.meetingRoom?.seats[i] ?? null;
    return { seat, moderator: members[i].moderator, speaking: members[i].speaking };
  }

  /**
   * 회의실 분신을 토의 참가자·의자·외형에 맞춘다. 회의실이 없는 맵이면 분신이 없다(본체가 제자리에서 말풍선을
   * 띄운다). 책상이 모자라 본체가 없는 참가자도 분신으로 회의실에 앉는다. 프로필이 없는(삭제된) 참가자는 건너뛴다.
   */
  private syncMeetingAvatars(): void {
    const members = this.o.upperFloor ? [] : this.discussionStage?.members ?? [];
    const seats = this.o.map.meetingRoom?.seats ?? [];
    const wanted = new Map<string, { seatIndex: number; moderator: boolean; speaking: boolean; profile: AgentProfile }>();
    members.forEach((m, i) => {
      const profile = this.allProfiles.get(m.agentId) ?? m.profile;
      if (i < seats.length && profile) wanted.set(m.agentId, { seatIndex: i, moderator: m.moderator, speaking: m.speaking, profile });
    });
    for (const [id, avatar] of this.avatars) {
      if (wanted.has(id)) continue;
      avatar.destroy();
      this.avatars.delete(id);
      this.avatarKeys.delete(id);
    }
    for (const [id, w] of wanted) {
      const p = w.profile;
      const seat = seats[w.seatIndex];
      const key = `${appearanceKey(p)}|${seat.tx},${seat.ty},${seat.facing}`;
      let avatar = this.avatars.get(id);
      if (avatar && this.avatarKeys.get(id) !== key) {
        avatar.destroy();
        avatar = undefined;
      }
      if (!avatar) {
        avatar = new MeetingAvatar(id, createCharacterAssets(p, this.detailScale), seat, this.o.characterScale ?? 1);
        avatar.onClicked((agentId) => this.o.bus.emitAgentClicked(agentId));
        avatar.onHover((agentId, x, y) => this.o.bus.emitAgentHoverChanged(agentId, x, y));
        this.o.characterLayer.addChild(avatar.root);
        this.avatars.set(id, avatar);
        this.avatarKeys.set(id, key);
      }
      avatar.setRole(w.moderator, w.speaking);
    }
    this.refreshAvatarVisibility();
  }

  /** 분신은 본체가 그 의자에 앉아 있지 않을 때만 보인다 — 의자가 비는 순간도, 둘이 겹치는 순간도 없다. */
  private refreshAvatarVisibility(): void {
    for (const [id, avatar] of this.avatars) avatar.setVisible(!this.hidden && !this.entities.get(id)?.seatedInMeeting);
  }

  /** 맵에 엘리베이터가 있고 켜져 있으면 새 엘리베이터(칸은 처음 층에 선다). */
  private makeElevator(): Elevator | null {
    const e = this.o.map.elevator;
    if (!this.liftEnabled || !e || !this.o.map.floorBands || e.doorRows.length === 0) return null;
    return new Elevator({ stopY: e.doorRows.map((row) => (row + 1) * TILE_SIZE), home: e.home });
  }

  /** 엘리베이터 켜기·끄기(동작 줄이기). 끄면 타고 있거나 기다리던 캐릭터는 목적 층으로 순간이동한다. */
  setLiftEnabled(on: boolean): void {
    if (on === this.liftEnabled) return;
    this.liftEnabled = on;
    this.elevator = this.makeElevator();
    for (const e of this.entities.values()) e.setLift(this.elevator);
  }

  /** 엘리베이터 칸(없거나 꺼져 있으면 null). */
  liftCar(): LiftCarView | null {
    const e = this.elevator;
    const m = this.o.map.elevator;
    if (!e || !m) return null;
    return { tx: m.tx, y: e.carY, doorsOpen: e.doorsOpen, riders: e.ridingIds.length };
  }

  /** 다른 층을 보는 동안 이 월드를 숨긴다(라벨 앵커도 내지 않는다). */
  setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    for (const e of this.entities.values()) e.root.visible = !hidden;
    this.queueMore.setHidden(hidden);
    this.refreshAvatarVisibility();
    this.syncDeskDolls();
  }

  /** 캐릭터 하나의 불투명도(1 = 그대로). */
  setAgentAlpha(agentId: string, alpha: number): void {
    if (alpha === 1) this.alphas.delete(agentId);
    else this.alphas.set(agentId, alpha);
    const e = this.entities.get(agentId);
    if (e) e.root.alpha = alpha;
    const d = this.dolls.get(agentId);
    if (d) d.sprite.alpha = alpha;
  }

  /** 지금 책상 배정(agentId → 책상). 책상 없는 캐릭터는 없다. */
  deskOf(agentId: string): DeskSlot | null {
    return this.desks.get(agentId) ?? null;
  }

  /** 표시 객체(이벤트 대상)가 속한 캐릭터 id. 캐릭터가 아니면 null. */
  agentOfTarget(target: Container | null | undefined): string | null {
    for (let node: Container | null | undefined = target; node; node = node.parent) {
      for (const [id, e] of this.entities) if (e.root === node) return id;
    }
    return null;
  }

  /** 화면 좌표(Pixi 전역 px)에 그림(불투명 픽셀)이 걸친 캐릭터들, 앞에 그린 것부터. */
  agentsAtGlobal(x: number, y: number): string[] {
    const hits = [...this.entities.values()].filter((e) => e.opaqueAtGlobal(x, y));
    hits.sort((a, b) => b.root.zIndex - a.root.zIndex || this.o.characterLayer.getChildIndex(b.root) - this.o.characterLayer.getChildIndex(a.root));
    return hits.map((e) => e.agentId);
  }

  /** 캐릭터를 앞으로 올린다·내린다(씬 밖 목록에서 가리킬 때). */
  setAgentRaised(agentId: string, on: boolean): void {
    this.entities.get(agentId)?.setRaised(on);
  }

  /** 손에 드는 잔 그림(커피 머신이 있는 맵). null이면 거둔다. */
  setCarryArt(art: CarryArt | null): void {
    this.carryArt = art;
    for (const e of this.entities.values()) e.setCarryArt(art);
  }

  /** 캐릭터가 커피 잔을 들고 있다(화면 확인용). */
  holdingCupOf(agentId: string): boolean {
    return this.entities.get(agentId)?.holdingCup ?? false;
  }

  /** 누가 커피 머신 앞에서 커피를 내리고 있다(머신 김). */
  anyBrewing(): boolean {
    for (const e of this.entities.values()) if (e.brewing) return true;
    return false;
  }

  /** 캐릭터의 서 있는 앞모습 텍스처(씬 밖 얼굴 그림용). 이 월드에 없으면 null. */
  faceTextureOf(agentId: string): Texture | null {
    return this.entities.get(agentId)?.faceTexture ?? null;
  }

  /** 캐릭터 발 위치(월드 px). 이 월드에 없으면 null. */
  positionOf(agentId: string): { x: number; y: number } | null {
    const e = this.entities.get(agentId);
    return e ? { x: e.root.x, y: e.root.y } : null;
  }

  /** 캐릭터 행동 상태(테스트·화면 확인용). 이 월드에 없으면 null. */
  behaviorOf(agentId: string): string | null {
    return this.entities.get(agentId)?.behaviorState ?? null;
  }

  /** 지금 책상 위에 미니미 인형이 보이고 있다(테스트·화면 확인용). */
  hasVisibleDeskDoll(agentId: string): boolean {
    return this.dolls.get(agentId)?.sprite.visible === true;
  }

  /** 책상 위 미니미 인형 배치·가시성·색조를 즉시 다시 맞춘다(트로피·테마·컬링 변화 시). */
  refreshDeskDolls(): void {
    this.syncDeskDolls();
  }

  /** 책상 배정 입력(배정 함수가 읽는 바깥 상태)이 바뀌었다 — 다시 배정한다. */
  refreshDesks(): void {
    this.reassignDesks();
  }

  /** 일하는 중인가(책상에 앉는다): 에이전트 CLI가 떠 있다. */
  private atWork(agentId: string): boolean {
    return this.cliRunning.get(agentId) ?? false;
  }

  /** 캐릭터 등급·직전 배정으로 책상을 다시 정한다(순수 계산, 엔티티는 건드리지 않는다). */
  private computeDesks(): Map<string, DeskSlot> {
    const now = ++this.clock;
    const candidates: DeskCandidate[] = [];
    for (const p of [...this.profiles.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      const tier = deskTierOf(this.cliRunning.get(p.id) ?? false, this.pendingIds.has(p.id));
      if (tier === "active") this.lastActiveAt.set(p.id, now);
      candidates.push({ id: p.id, tier, lastActiveAt: this.lastActiveAt.get(p.id) ?? 0 });
    }
    const prev = new Map([...this.desks].map(([id, d]) => [id, d.index]));
    return this.o.assignDesks ? this.o.assignDesks(candidates, prev) : assignDesks(this.o.map, candidates, prev);
  }

  /** 새 배정을 저장하고 바뀌었으면 알린다. */
  private commitDesks(next: Map<string, DeskSlot>): void {
    const changed = next.size !== this.desks.size || [...next].some(([id, d]) => this.desks.get(id) !== d);
    this.desks = next;
    if (changed) this.o.onDesksChanged?.();
  }

  /** CLI 실행·알림이 바뀌었을 때: 다시 배정해 엔티티의 책상을 옮긴다(자리를 잃은 캐릭터는 탕비실로 비켜 준다). */
  private reassignDesks(): void {
    if (this.profiles.size === 0) return;
    const next = this.computeDesks();
    for (const [id, e] of this.entities) e.setSeat(next.get(id)?.seat ?? null);
    this.commitDesks(next);
  }

  /** Diff the live entity set against `profiles`: destroy dropped agents, create new ones,
   * recreate agents whose appearance key changed, leave the rest untouched.
   * 책상을 못 받은 캐릭터도 엔티티를 만들어 탕비실에 세운다(핫데스킹).
   *
   * `onFloor`(층 나누기): 이 층에 세울 캐릭터만 고른다. 없으면 모두. 고르지 않은 캐릭터도 목록에 있는 한
   * 세션·알림 캐시를 남긴다 — 층을 옮겨 와도 그대로 이어진다(bus는 바뀔 때만 발화한다). */
  syncAgents(profiles: readonly AgentProfile[], onFloor?: (agentId: string) => boolean): void {
    const known = new Set(profiles.map((p) => p.id));
    const present = onFloor ? profiles.filter((p) => onFloor(p.id)) : [...profiles];
    const next = new Set(present.map((p) => p.id));
    // setRenderScale 재프리필터·재배정이 참조할 최신(이 층에 선) 프로필 스냅샷.
    this.profiles = new Map(present.map((p) => [p.id, p]));
    this.allProfiles = new Map(profiles.map((p) => [p.id, p]));

    // 목록에서 사라진 에이전트의 캐시를 비운다. 다른 층 캐릭터는 캐시(CLI·알림·마지막 활성)를 남긴다 —
    // 층을 옮겨 와도 그대로 이어진다(bus는 바뀔 때만 발화한다).
    for (const id of [...this.pendingIds]) if (!known.has(id)) this.pendingIds.delete(id);
    for (const id of [...this.cliRunning.keys()]) if (!known.has(id)) this.cliRunning.delete(id);
    for (const id of [...this.subagentCounts.keys()]) if (!known.has(id)) this.subagentCounts.delete(id);
    for (const id of [...this.alphas.keys()]) if (!known.has(id)) this.alphas.delete(id);
    for (const id of [...this.lastActiveAt.keys()]) if (!known.has(id)) this.lastActiveAt.delete(id);

    for (const [id, entity] of this.entities) {
      if (next.has(id)) continue;
      entity.destroy();
      this.disposeDoll(id);
      this.entities.delete(id);
      this.appearanceKeys.delete(id);
    }

    // 외형 키가 바뀐 기존 엔티티는 파괴해 아래 생성 루프에서 재생성한다.
    for (const p of present) {
      const entity = this.entities.get(p.id);
      if (!entity) continue;
      if (this.appearanceKeys.get(p.id) === appearanceKey(p)) continue;
      entity.destroy();
      this.disposeDoll(p.id);
      this.entities.delete(p.id);
    }

    // 좌석 변화 반영: 책상이 바뀐 엔티티는 새 좌석으로 걸어가고, 책상을 잃은 엔티티는 탕비실로 비켜 준다
    // (setSeat은 같은 타일이면 no-op이라 매 sync 호출해도 안전).
    const desks = this.computeDesks();
    for (const p of present) {
      const e = this.entities.get(p.id);
      if (!e) continue;
      e.setSeat(desks.get(p.id)?.seat ?? null);
      e.setSessionActive(this.atWork(p.id));
    }

    for (const p of present) {
      if (this.entities.has(p.id)) continue;
      const assets = createCharacterAssets(p, this.detailScale);
      const minimi = createMinimiAssets(p.id, this.detailScale);
      const rand = mulberry32(hashStringToSeed(p.id) ^ MOVEMENT_RNG_SALT);
      const entity = new CharacterEntity(
        p.id,
        assets,
        desks.get(p.id)?.seat ?? null, // 책상 없음 = 탕비실에서 시작
        this.o.map,
        rand,
        this.breakReservations,
        minimi,
        this.o.characterScale ?? 1,
      );
      entity.setLift(this.elevator);
      entity.setCarryArt(this.carryArt);
      entity.setSessionActive(this.atWork(p.id));
      entity.setSubagentCount(this.subagentCounts.get(p.id) ?? 0);
      entity.setPending(this.pendingIds.has(p.id));
      entity.setDiscussionRole(this.discussionRoleFor(p.id));
      entity.onClicked((id) => this.o.bus.emitAgentClicked(id));
      entity.onHover((id, x, y) => this.o.bus.emitAgentHoverChanged(id, x, y));
      entity.root.visible = !this.hidden;
      entity.root.alpha = this.alphas.get(p.id) ?? 1;
      this.o.characterLayer.addChild(entity.root);
      if (this.o.alertLayer) entity.setAlertLayer(this.o.alertLayer);
      this.entities.set(p.id, entity);
      this.appearanceKeys.set(p.id, appearanceKey(p));
    }
    this.commitDesks(desks);

    // 외형 재생성으로 새로 만들어진 엔티티(같은 id)에 큐 슬롯을 재주입한다.
    this.recomputeQueue();
    // 분신도 외형·프로필 목록 변화를 따른다(키가 같으면 그대로 둔다).
    this.syncMeetingAvatars();
    this.syncDeskDolls();
  }

  /**
   * 풍경(scene) 교체로 타일 맵이 통째로 바뀔 때의 전파. 좌석·라운지·줄 슬롯
   * 좌표가 전부 달라지므로, 살아 있는 엔티티를 전부 파기하고 새 맵으로 다시
   * 만든다(엔티티는 생성 시점의 맵 참조를 자기 안에 들고 있어 부분 갱신이
   * 불가능하다). 걸어가던 캐릭터도 새 좌석에서 다시 시작한다 — 순간이동을
   * 허용하는 대신 상태 전이 경로를 하나로 유지한다(설계 결정).
   *
   * 책상 배정은 좌표계가 달라졌으니 직전 배정을 버리고 새 맵으로 다시 정한다.
   * 세션 활성/서브에이전트 수/알림 대기 캐시는 유지되므로 재생성된 엔티티에
   * `syncAgents`가 그대로 다시 주입하고, 줄 순서도 그 끝의 recomputeQueue가
   * 새 슬롯 기준으로 되살린다. 탕비실 예약은 좌표계가 바뀌었으니 비운다.
   */
  setMap(map: OfficeMap): void {
    if (map === this.o.map) return;
    const profiles = [...this.profiles.values()];
    const all = [...this.allProfiles.values()];
    for (const entity of this.entities.values()) entity.destroy();
    this.entities.clear();
    this.appearanceKeys.clear();
    this.breakReservations.clear();
    this.desks = new Map();
    this.destroyAvatars(); // 의자 좌표가 바뀌었다 — syncAgents 끝에서 새 맵의 회의실로 다시 만든다
    this.destroyDolls();
    this.o.map = map;
    this.elevator = this.makeElevator(); // 문 자리가 바뀌었다(엔티티는 아래 syncAgents가 새로 만들며 새 칸을 받는다)
    this.placeQueueMore();
    const here = new Set(profiles.map((p) => p.id));
    this.syncAgents(all, (id) => here.has(id));
  }

  /**
   * 카메라 정수 스케일 S 반영(이슈 #47). 커스텀 고해상 시트를 가진 엔티티만
   * D=min(N,16·P)로 재프리필터해 텍스처를 교체한다(FSM/이동 상태는 보존).
   * P = S × 몸 배율(`characterScale`) × 기기 픽셀 비율(`pixelRatio`) — 캐릭터가 실제로
   * 그려지는 기기 픽셀 크기다. 이 셋 중 하나라도 빠지면 작게 줄인 텍스처를 다시
   * nearest로 늘려 그려 흐릿해진다.
   * 절차 생성 스프라이트(항상 16px)와 목표 해상도 D가 그대로인 엔티티는 건너뛴다.
   *
   * 커스텀 미니미는 겉보기 크기가 8px이라 D=min(N,8·P)로 **따로** 판단한다 —
   * 부모가 절차 생성(비커스텀)이어도 미니미만 커스텀일 수 있으므로, 두 갈래를
   * 독립적으로 검사한다.
   */
  setRenderScale(scale: number, pixelRatio = 1): void {
    const s = Math.max(1, Math.round(scale));
    this.queueMore.setTextScale(1 / s); // 글씨는 월드 배율을 상쇄한다(휴가 팻말과 같은 규칙)
    const d = this.detailScaleOf(s, pixelRatio);
    if (d === this.detailScale) return;
    this.detailScale = d;
    for (const [id, entity] of this.entities) {
      const p = this.profiles.get(id);
      if (!p) continue;
      const override = getSpriteOverride(id);
      if (override) {
        const n = (override as { height?: number }).height ?? CELL;
        // 목표 해상도가 그대로면 교체 불필요.
        if (detailCellSize(n, d) !== entity.cellSize) entity.replaceAssets(createCharacterAssets(p, d));
      }
      const minimi = getMinimiOverride(id);
      if (minimi) {
        const n = (minimi as { height?: number }).height ?? CELL;
        if (minimiDetailCellSize(n, d) !== entity.minimiCellSize) {
          entity.replaceMinimi(createMinimiAssets(id, d));
        }
      }
    }
    // 커스텀 시트 분신은 새 해상도로 다시 만든다(키를 지우면 syncMeetingAvatars가 다시 만든다). 절차 생성
    // 스프라이트는 P와 무관해 그대로다.
    for (const [id, avatar] of this.avatars) {
      const override = getSpriteOverride(id);
      if (!override) continue;
      const n = (override as { height?: number }).height ?? CELL;
      if (detailCellSize(n, d) !== avatar.cellSize) this.avatarKeys.delete(id);
    }
    this.syncMeetingAvatars();
  }


  /** 프리필터 배율 P = S × 몸 배율 × 기기 픽셀 비율(정수, 최소 1). */
  private detailScaleOf(s: number, pixelRatio: number): number {
    return Math.max(1, Math.round(s * (this.o.characterScale ?? 1) * (pixelRatio || 1)));
  }

  private destroyAvatars(): void {
    for (const avatar of this.avatars.values()) avatar.destroy();
    this.avatars.clear();
    this.avatarKeys.clear();
  }

  private disposeDoll(id: string): void {
    const d = this.dolls.get(id);
    if (!d) return;
    d.sprite.parent?.removeChild(d.sprite);
    d.sprite.destroy({ texture: false });
    d.assets.dispose();
    this.dolls.delete(id);
  }

  private destroyDolls(): void {
    for (const id of [...this.dolls.keys()]) this.disposeDoll(id);
  }

  /** 일하러 와서 책상에 앉아 있고 서브에이전트가 없는 캐릭터의 미니미 봉제인형을 책상에 올린다. */
  private syncDeskDolls(): void {
    const place = this.o.placeDeskDoll;
    if (!place) return;
    const dens = this.o.artDensity;
    const snap = (v: number) => (dens ? Math.round(v * dens) / dens : v);
    for (const [id, entity] of this.entities) {
      const desk = this.desks.get(id) ?? null;
      const p = !this.hidden && desk && entity.showDeskDoll ? place(desk, id) : null;
      if (!p) {
        const existing = this.dolls.get(id);
        if (existing) existing.sprite.visible = false;
        continue;
      }
      let entry = this.dolls.get(id);
      if (!entry) {
        const profile = this.profiles.get(id);
        if (!profile) continue;
        const assets = createDollAssets(profile);
        if (!assets) continue;
        const sprite = new Sprite(assets.texture);
        sprite.anchor.set(0.5, 1);
        sprite.eventMode = "none";
        this.o.characterLayer.addChild(sprite);
        entry = { assets, sprite };
        this.dolls.set(id, entry);
      }
      const s = entry.sprite;
      s.scale.set(p.size / entry.assets.size);
      s.position.set(snap(p.x), snap(p.y));
      s.zIndex = p.zIndex;
      s.tint = p.tint ?? 0xffffff;
      s.alpha = this.alphas.get(id) ?? 1;
      s.visible = p.visible !== false;
    }
  }

  /** 라벨 앵커(머리 위, 월드좌표)를 out에 채운다. out은 호출자가 재사용(per-frame 할당 최소화). */
  collectLabelAnchors(out: Map<string, LabelAnchor>): void {
    out.clear();
    if (this.hidden) return;
    // 몸이 커진 만큼 이름표도 올린다.
    const offset = LABEL_ANCHOR_OFFSET_Y + Math.round(TILE_SIZE * ((this.o.characterScale ?? 1) - 1));
    for (const [id, e] of this.entities) {
      // ! 배지·생각 풍선이 떠 있으면 이름표가 그 위로 비켜 선다(가리지 않게).
      out.set(id, { x: e.root.x, y: e.root.y - offset - (e.headBadgeShown ? LABEL_BADGE_CLEARANCE : 0) });
    }
  }

  /** dt: ms, ticker-supplied. Forwarded verbatim to every live entity. */
  update(dt: number): void {
    this.elevator?.update(dt);
    for (const entity of this.entities.values()) entity.update(dt);
    const dens = this.o.artDensity;
    if (dens) for (const entity of this.entities.values()) entity.snapToGrid(1 / dens);
    this.refreshAvatarVisibility();
    for (const avatar of this.avatars.values()) avatar.update(dt);
    this.syncDeskDolls();
  }

  destroy(): void {
    this.unsub.forEach((u) => u());
    this.unsub = [];
    for (const entity of this.entities.values()) entity.destroy();
    this.entities.clear();
    this.destroyAvatars();
    this.destroyDolls();
    this.queueMore.destroy();
    this.appearanceKeys.clear();
    this.cliRunning.clear();
    this.subagentCounts.clear();
    this.profiles.clear();
    this.allProfiles.clear();
    this.pendingIds.clear();
    this.desks.clear();
    this.lastActiveAt.clear();
  }
}

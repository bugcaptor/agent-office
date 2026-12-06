// src/renderer/office/entities/behaviorFsm.ts
//
// Spec: Phase B office redesign — "sit at desk only while the session is
// active, otherwise hang out in the break room".
//
// Pure transition function — no clock, no RNG owned internally. The caller
// (movement/entity controller, `CharacterEntity`) injects `dtMs`, the
// accumulated per-state timer and this tick's random draw. That keeps the
// FSM itself fully deterministic and testable without Math.random or real
// timers.
//
// Flow: sitting -[session goes inactive, small linger]-> walking(break
// target) -> [arrival, owned by the movement controller] -> breakIdle ->
// [session/pending goes active] -> walking(return to desk) -> [arrival] ->
// sitting. While in breakIdle and still inactive, the character may stroll
// to another break-room tile (walking(break wander) -> [arrival] ->
// breakIdle) purely for flavor.
//
// 토의(회의실): 월드가 회의실 의자를 배정하면(`shouldMeet`) 탕비실로 가던 자리에 의자가 들어선다.
// 본업이 쉬는 동안에만 회의실에 앉고, 본업이 다시 돌면(세션 활성·알림) 자리로, 줄을 서야 하면 줄로,
// 의자가 풀리면(토의 끝) 탕비실로 간다 — 본업 우선 규칙은 탕비실과 같다.
//
// 책상 없음(핫데스킹, `hasDesk` false): 책상이 캐릭터보다 적으면 월드가 일부에게 책상을 주지 않는다.
// 그런 캐릭터는 활성이 돼도 탕비실(또는 회의실)에 남고, 줄을 다 서면 탕비실로 돌아간다. 앉아 있다가 책상을
// 잃으면 곧장 일어나 탕비실로 간다. 책상을 다시 받으면 위의 평소 규칙대로 자리로 걸어간다.
//
// 엘리베이터(층을 쌓은 맵): 다른 층으로 가는 길은 걷기의 한 갈래다 — 문 앞까지 걷고(walking) → 기다리기(liftWait) → 타기
// (liftRide) → 내리기(liftExit, 문에서 한 걸음 나옴) → 다시 걷기. 이 사이의 전이는 엘리베이터 사건(`stepLift`)이 정하고,
// `stepBehavior`는 이동 중 상태들처럼 그대로 둔다(목적지 바꾸기는 걷기와 같이 이동 컨트롤러가 받는다).
//
// 커피(맵에 커피 머신 자리가 있을 때, `canBrew`): 탕비실에서 쉬다가 가끔 머신 앞으로 가(walking → coffee) 잠시 커피를 내리고,
// 다 내리면 잔을 들고(`brewed`) 탕비실로 돌아간다. 머신 앞에서도 본업·줄·회의가 먼저다(탕비실과 같은 규칙) — 그때는 잔 없이 떠난다.

export type LiftState = "liftWait" | "liftRide" | "liftExit";
export type BehaviorState = "sitting" | "walking" | "breakIdle" | "coffee" | "queueing" | "meeting" | LiftState;

/** 엘리베이터 갈래 안에 있다. */
export function inLift(state: BehaviorState): state is LiftState {
  return state === "liftWait" || state === "liftRide" || state === "liftExit";
}

/** 목적지로 가는 중이다(걷기 또는 엘리베이터 갈래). */
export function isTraveling(state: BehaviorState): boolean {
  return state === "walking" || inLift(state);
}

/**
 * 엘리베이터 사건: atDoor(문 앞 도착, 부름) · boarded(탔다) · arrived(목적 층에서 문이 열렸다) · stepOut(문에서 나왔다) ·
 * cancel(갈 곳이 지금 층이 됐거나 엘리베이터가 꺼졌다). 맞지 않는 사건은 상태를 바꾸지 않는다.
 */
export type LiftEvent = "atDoor" | "boarded" | "arrived" | "stepOut" | "cancel";

export function stepLift(state: BehaviorState, ev: LiftEvent): BehaviorState {
  if (state === "walking" && ev === "atDoor") return "liftWait";
  if (state === "liftWait" && ev === "boarded") return "liftRide";
  if (state === "liftWait" && ev === "arrived") return "liftExit"; // 같은 층으로 바뀌어 탄 즉시 내림
  if (state === "liftRide" && ev === "arrived") return "liftExit";
  if (state === "liftExit" && ev === "stepOut") return "walking";
  if (ev === "cancel" && inLift(state)) return "walking";
  return state;
}

export interface FsmContext {
  hasPending: boolean; // 알림 대기 (있으면 자리 지킴/즉시 복귀)
  sessionActive: boolean; // 세션이 starting/running 인가 (있으면 자리 지킴/즉시 복귀)
  shouldQueue: boolean; // 보스 줄에 서야 하는가 — 월드가 계산(hasPending && !휴가 && 슬롯 배정)
  shouldMeet: boolean; // 회의실 의자를 배정받았는가(진행 중인 토의 참가자 + 이 맵에 회의실이 있음)
  hasDesk: boolean; // 월드가 책상을 배정했는가(핫데스킹으로 없을 수 있다)
  /** 커피를 내리러 갈 수 있는가 — 맵에 머신 자리가 있고, 잔을 들고 있지 않고, 자리가 비었다. 없으면 false. */
  canBrew?: boolean;
  timerMs: number; // 현재 상태 경과
  rand: number; // [0,1) 이번 틱 난수
}

export interface FsmResult {
  next: BehaviorState;
  // walking 진입 시 목적지 요청 플래그
  requestBreakTarget?: boolean; // sitting -> walking: 탕비실로 이동
  requestBreakWander?: boolean; // breakIdle -> walking: 탕비실 내 다른 타일로 산책
  requestReturnToDesk?: boolean; // breakIdle -> walking: 자기 자리로 복귀(책상이 있을 때만 온다)
  requestQueueSlot?: boolean; // walking 진입: 보스 책상 줄 슬롯으로 이동
  requestMeetingSeat?: boolean; // walking 진입: 회의실 의자로 이동
  requestCoffee?: boolean; // breakIdle -> walking: 커피 머신 앞으로
  brewed?: boolean; // coffee -> walking: 커피를 다 내렸다(잔을 들고 탕비실로)
}

// 세션이 끝난 뒤 곧장 일어서지 않도록 두는 짧은 여유 시간.
const SIT_LINGER_MS = 2000;
const BREAK_WANDER_CHANCE_PER_SEC = 0.06;
const COFFEE_CHANCE_PER_SEC = 0.025;
/** 머신 앞에서 커피를 내리는 시간. */
export const BREW_MS = 5000;

/** 초당 확률 → 이번 틱(dtMs) 확률. */
function tickChance(perSec: number, dtMs: number): number {
  return 1 - Math.pow(1 - perSec, dtMs / 1000);
}

export function stepBehavior(state: BehaviorState, c: FsmContext, dtMs: number): FsmResult {
  switch (state) {
    case "sitting": {
      if (c.shouldQueue) return { next: "walking", requestQueueSlot: true };
      // 책상을 잃었다 — 머뭇거리지 않고 비켜 준다.
      if (!c.hasDesk) {
        return c.shouldMeet ? { next: "walking", requestMeetingSeat: true } : { next: "walking", requestBreakTarget: true };
      }
      // 세션이 활성 상태이거나 알림 대기 중이면 자리 고정 — 배회하지 않는다.
      if (c.sessionActive || c.hasPending) return { next: "sitting" };
      if (c.timerMs < SIT_LINGER_MS) return { next: "sitting" };
      if (c.shouldMeet) return { next: "walking", requestMeetingSeat: true };
      return { next: "walking", requestBreakTarget: true };
    }
    case "walking":
    case "liftWait":
    case "liftRide":
    case "liftExit": {
      // 도착 판정·엘리베이터 갈래는 이동 컨트롤러가 정한다(`stepLift`).
      return { next: state };
    }
    case "queueing": {
      if (!c.shouldQueue) {
        return c.hasDesk ? { next: "walking", requestReturnToDesk: true } : { next: "walking", requestBreakTarget: true };
      }
      return { next: "queueing" };
    }
    case "breakIdle": {
      if (c.shouldQueue) return { next: "walking", requestQueueSlot: true };
      // 세션이 다시 활성화되거나 알림이 오면 즉시 자리로 복귀(책상이 없으면 탕비실에 남는다).
      if (c.hasDesk && (c.sessionActive || c.hasPending)) {
        return { next: "walking", requestReturnToDesk: true };
      }
      if (c.shouldMeet) return { next: "walking", requestMeetingSeat: true };
      // 초당 확률 -> 이번 틱 확률로 변환해 탕비실 내 산책·커피 여부를 결정(난수 하나를 두 구간으로 나눈다).
      const p = tickChance(BREAK_WANDER_CHANCE_PER_SEC, dtMs);
      if (c.rand < p) return { next: "walking", requestBreakWander: true };
      if (c.canBrew && c.rand < p + tickChance(COFFEE_CHANCE_PER_SEC, dtMs)) return { next: "walking", requestCoffee: true };
      return { next: "breakIdle" };
    }
    case "coffee": {
      if (c.shouldQueue) return { next: "walking", requestQueueSlot: true };
      if (c.hasDesk && (c.sessionActive || c.hasPending)) return { next: "walking", requestReturnToDesk: true };
      if (c.shouldMeet) return { next: "walking", requestMeetingSeat: true };
      if (c.timerMs >= BREW_MS) return { next: "walking", requestBreakTarget: true, brewed: true };
      return { next: "coffee" };
    }
    case "meeting": {
      if (c.shouldQueue) return { next: "walking", requestQueueSlot: true };
      if (c.hasDesk && (c.sessionActive || c.hasPending)) return { next: "walking", requestReturnToDesk: true };
      if (!c.shouldMeet) return { next: "walking", requestBreakTarget: true };
      return { next: "meeting" };
    }
  }
}

// src/renderer/office/entities/__tests__/behaviorFsm.test.ts
//
// TDD for the Phase B office redesign: "sit at desk only while the session
// is active, otherwise hang out in the break room".
//
// `stepBehavior` is a pure transition function — no clock, no RNG owned
// internally. Every tick's elapsed time (`dtMs`), accumulated state timer
// (`c.timerMs`) and random draw (`c.rand`) are injected by the caller, so
// tests fully control time and randomness (no Math.random / real timers).
//
// Coverage:
// - sitting: an active session or a pending notification pins the
//   character at the desk forever (no linger/timer/rand can override it).
// - sitting: once inactive+no-pending, a short linger (SIT_LINGER_MS) must
//   elapse before the character gets up (deterministically — no rand
//   check), then it transitions to walking with a break-target request.
// - walking: arrival is owned by the movement controller — always stays.
// - breakIdle: session/pending going active triggers an immediate,
//   deterministic return-to-desk request, no matter the timer/rand.
// - breakIdle: otherwise, a small per-second probability (scaled by dtMs)
//   sends the character on a break-room stroll (requestBreakWander).

import { describe, expect, it } from "vitest";
import { BREW_MS, inLift, isTraveling, stepBehavior, stepLift, type BehaviorState, type FsmContext } from "../behaviorFsm";

const ctx = (overrides: Partial<FsmContext> = {}): FsmContext => ({
  hasPending: false,
  sessionActive: false,
  shouldQueue: false,
  shouldMeet: false,
  hasDesk: true,
  timerMs: 0,
  rand: 0.999, // 기본값: "전이 안 함" 쪽으로 치우친 난수
  ...overrides,
});

describe("stepBehavior: sitting", () => {
  it("stays sitting while the session is active, no matter the timer or rand", () => {
    const r = stepBehavior("sitting", ctx({ sessionActive: true, timerMs: 999_999, rand: 0 }), 1000);
    expect(r).toEqual({ next: "sitting" });
  });

  it("stays sitting while a notification is pending, no matter the timer or rand", () => {
    const r = stepBehavior("sitting", ctx({ hasPending: true, timerMs: 999_999, rand: 0 }), 1000);
    expect(r).toEqual({ next: "sitting" });
  });

  it("stays sitting before the linger time elapses, even once inactive", () => {
    const r = stepBehavior("sitting", ctx({ timerMs: 1999 }), 16);
    expect(r).toEqual({ next: "sitting" });
  });

  it("transitions to walking with a break-target request once the linger time has passed while inactive", () => {
    const r = stepBehavior("sitting", ctx({ timerMs: 2000 }), 16);
    expect(r).toEqual({ next: "walking", requestBreakTarget: true });
  });

  it("the sitting -> walking transition is deterministic (does not depend on rand)", () => {
    const r = stepBehavior("sitting", ctx({ timerMs: 5000, rand: 0.999999 }), 16);
    expect(r).toEqual({ next: "walking", requestBreakTarget: true });
  });
});

describe("stepBehavior: walking", () => {
  it("stays walking regardless of inputs — arrival is owned by the movement controller", () => {
    const r = stepBehavior(
      "walking",
      ctx({ timerMs: 999_999, rand: 0, hasPending: true, sessionActive: true }),
      16,
    );
    expect(r).toEqual({ next: "walking" });
  });
});

describe("stepBehavior: breakIdle", () => {
  it("stays breakIdle while inactive with no pending notification and unfavorable rand", () => {
    const r = stepBehavior("breakIdle", ctx({ timerMs: 1000, rand: 0.999999 }), 16);
    expect(r).toEqual({ next: "breakIdle" });
  });

  it("returns to desk immediately once the session becomes active, no matter the timer/rand", () => {
    const r = stepBehavior("breakIdle", ctx({ sessionActive: true, timerMs: 0, rand: 0.999999 }), 16);
    expect(r).toEqual({ next: "walking", requestReturnToDesk: true });
  });

  it("returns to desk immediately when a notification becomes pending, no matter the timer/rand", () => {
    const r = stepBehavior("breakIdle", ctx({ hasPending: true, timerMs: 0, rand: 0.999999 }), 16);
    expect(r).toEqual({ next: "walking", requestReturnToDesk: true });
  });

  it("the return-to-desk transition is deterministic (does not consult rand)", () => {
    const r = stepBehavior("breakIdle", ctx({ sessionActive: true, rand: 0 }), 16);
    expect(r).toEqual({ next: "walking", requestReturnToDesk: true });
  });

  it("strolls to another break-room tile when rand is favorable while still inactive", () => {
    const r = stepBehavior("breakIdle", ctx({ timerMs: 500, rand: 0 }), 1000);
    expect(r).toEqual({ next: "walking", requestBreakWander: true });
  });

  it("scales the per-tick stroll probability with dtMs (larger dt -> larger chance of transition)", () => {
    // BREAK_WANDER_CHANCE_PER_SEC = 0.06. At dt=1000ms the per-tick
    // probability equals 0.06, so rand=0.05 should trigger but the same
    // rand should not trigger at dt=1ms (per-tick prob ~= 0.00006).
    const long = stepBehavior("breakIdle", ctx({ rand: 0.05 }), 1000);
    expect(long.next).toBe("walking");
    expect(long.requestBreakWander).toBe(true);

    const short = stepBehavior("breakIdle", ctx({ rand: 0.05 }), 1);
    expect(short).toEqual({ next: "breakIdle" });
  });
});

describe("queueing (보스 책상 줄서기)", () => {
  it("sitting: shouldQueue → walking + requestQueueSlot (린저·세션 상태 무시, 즉시)", () => {
    const r = stepBehavior("sitting", ctx({ shouldQueue: true, sessionActive: true, hasPending: true, timerMs: 0 }), 16);
    expect(r).toEqual({ next: "walking", requestQueueSlot: true });
  });

  it("breakIdle: shouldQueue는 복귀 요청보다 우선한다", () => {
    const r = stepBehavior("breakIdle", ctx({ shouldQueue: true, hasPending: true }), 16);
    expect(r).toEqual({ next: "walking", requestQueueSlot: true });
  });

  it("queueing: shouldQueue 유지 중엔 그대로 서 있는다", () => {
    expect(stepBehavior("queueing", ctx({ shouldQueue: true, timerMs: 99999, rand: 0 }), 16)).toEqual({ next: "queueing" });
  });

  it("queueing: shouldQueue 해제 → 자리로 복귀", () => {
    const r = stepBehavior("queueing", ctx({ shouldQueue: false }), 16);
    expect(r).toEqual({ next: "walking", requestReturnToDesk: true });
  });

  it("sitting: 휴가 모드(shouldQueue=false) + hasPending → 기존처럼 자리 고정", () => {
    expect(stepBehavior("sitting", ctx({ hasPending: true, timerMs: 99999 }), 16)).toEqual({ next: "sitting" });
  });
});

describe("stepBehavior: 토의 회의실", () => {
  it("sitting: 본업이 쉬고 의자가 있으면 여유 시간 뒤 탕비실 대신 회의실로 간다", () => {
    expect(stepBehavior("sitting", ctx({ shouldMeet: true, timerMs: 0 }), 16)).toEqual({ next: "sitting" });
    expect(stepBehavior("sitting", ctx({ shouldMeet: true, timerMs: 99999 }), 16)).toEqual({ next: "walking", requestMeetingSeat: true });
  });

  it("sitting: 본업이 일하는 중이면 의자가 있어도 자리를 지킨다(제자리 말풍선)", () => {
    expect(stepBehavior("sitting", ctx({ shouldMeet: true, sessionActive: true, timerMs: 99999 }), 16)).toEqual({ next: "sitting" });
  });

  it("breakIdle: 의자가 생기면 산책보다 먼저 회의실로 간다", () => {
    expect(stepBehavior("breakIdle", ctx({ shouldMeet: true, rand: 0 }), 16)).toEqual({ next: "walking", requestMeetingSeat: true });
  });

  it("breakIdle: 세션 활성은 회의실보다 우선한다", () => {
    expect(stepBehavior("breakIdle", ctx({ shouldMeet: true, sessionActive: true }), 16)).toEqual({ next: "walking", requestReturnToDesk: true });
  });

  it("meeting: 의자가 있는 동안엔 그대로 앉아 있다", () => {
    expect(stepBehavior("meeting", ctx({ shouldMeet: true, timerMs: 99999, rand: 0 }), 16)).toEqual({ next: "meeting" });
  });

  it("meeting: 본업이 다시 돌면 자리로, 알림 줄이 먼저면 줄로", () => {
    expect(stepBehavior("meeting", ctx({ shouldMeet: true, sessionActive: true }), 16)).toEqual({ next: "walking", requestReturnToDesk: true });
    expect(stepBehavior("meeting", ctx({ shouldMeet: true, hasPending: true }), 16)).toEqual({ next: "walking", requestReturnToDesk: true });
    expect(stepBehavior("meeting", ctx({ shouldMeet: true, hasPending: true, shouldQueue: true }), 16)).toEqual({ next: "walking", requestQueueSlot: true });
  });

  it("meeting: 토의가 끝나 의자가 풀리면 탕비실로 돌아간다", () => {
    expect(stepBehavior("meeting", ctx({ shouldMeet: false }), 16)).toEqual({ next: "walking", requestBreakTarget: true });
  });
});

describe("stepBehavior: 책상 없음(핫데스킹)", () => {
  it("앉아 있다가 책상을 잃으면 머뭇거림 없이 탕비실로 간다(활성이어도)", () => {
    const r = stepBehavior("sitting", ctx({ hasDesk: false, sessionActive: true, timerMs: 0 }), 16);
    expect(r).toEqual({ next: "walking", requestBreakTarget: true });
  });

  it("책상을 잃은 토의 참가자는 회의실로 간다", () => {
    const r = stepBehavior("sitting", ctx({ hasDesk: false, shouldMeet: true }), 16);
    expect(r).toEqual({ next: "walking", requestMeetingSeat: true });
  });

  it("책상을 잃어도 줄 설 일이 먼저다", () => {
    const r = stepBehavior("sitting", ctx({ hasDesk: false, hasPending: true, shouldQueue: true }), 16);
    expect(r).toEqual({ next: "walking", requestQueueSlot: true });
  });

  it("탕비실에서 활성이 돼도 책상이 없으면 남는다", () => {
    const r = stepBehavior("breakIdle", ctx({ hasDesk: false, sessionActive: true, hasPending: true }), 16);
    expect(r).toEqual({ next: "breakIdle" });
  });

  it("탕비실에 남은 활성 캐릭터가 책상을 받으면 자리로 간다", () => {
    const r = stepBehavior("breakIdle", ctx({ hasDesk: true, sessionActive: true }), 16);
    expect(r).toEqual({ next: "walking", requestReturnToDesk: true });
  });

  it("책상 없이 줄에서 빠지면 탕비실로 돌아간다", () => {
    const r = stepBehavior("queueing", ctx({ hasDesk: false, shouldQueue: false }), 16);
    expect(r).toEqual({ next: "walking", requestBreakTarget: true });
  });

  it("책상 없는 활성 토의 참가자는 회의실에 남는다", () => {
    const r = stepBehavior("meeting", ctx({ hasDesk: false, sessionActive: true, shouldMeet: true }), 16);
    expect(r).toEqual({ next: "meeting" });
  });
});

describe("엘리베이터 갈래(stepLift)", () => {
  it("문 앞 → 기다리기 → 타기 → 내리기 → 걷기", () => {
    let s: BehaviorState = "walking";
    s = stepLift(s, "atDoor");
    expect(s).toBe("liftWait");
    s = stepLift(s, "boarded");
    expect(s).toBe("liftRide");
    s = stepLift(s, "arrived");
    expect(s).toBe("liftExit");
    s = stepLift(s, "stepOut");
    expect(s).toBe("walking");
  });

  it("맞지 않는 사건은 상태를 바꾸지 않는다", () => {
    expect(stepLift("sitting", "atDoor")).toBe("sitting");
    expect(stepLift("liftRide", "boarded")).toBe("liftRide");
    expect(stepLift("walking", "cancel")).toBe("walking");
  });

  it("취소는 갈래 어디서든 걷기로", () => {
    expect(stepLift("liftWait", "cancel")).toBe("walking");
    expect(stepLift("liftRide", "cancel")).toBe("walking");
    expect(inLift("liftExit")).toBe(true);
    expect(isTraveling("liftRide")).toBe(true);
    expect(isTraveling("sitting")).toBe(false);
  });

  it("stepBehavior는 갈래 상태를 그대로 둔다(알림이 와도 칸 안에서는 이동 컨트롤러 몫)", () => {
    for (const st of ["liftWait", "liftRide", "liftExit"] as const) {
      expect(stepBehavior(st, ctx({ shouldQueue: true, hasPending: true }), 16)).toEqual({ next: st });
    }
  });
});

describe("stepBehavior: 커피", () => {
  it("breakIdle: 머신 자리가 있으면 산책 구간 다음 난수 구간에서 커피를 내리러 간다", () => {
    expect(stepBehavior("breakIdle", ctx({ canBrew: true, rand: 0.0012 }), 16)).toEqual({ next: "walking", requestCoffee: true });
    // 머신이 없거나 자리가 잡혔으면 그대로 쉰다.
    expect(stepBehavior("breakIdle", ctx({ canBrew: false, rand: 0.0012 }), 16)).toEqual({ next: "breakIdle" });
    // 산책 구간이 먼저다.
    expect(stepBehavior("breakIdle", ctx({ canBrew: true, rand: 0 }), 16)).toEqual({ next: "walking", requestBreakWander: true });
  });

  it("coffee: 다 내릴 때까지 머신 앞에 있다가 잔을 들고 탕비실로", () => {
    expect(stepBehavior("coffee", ctx({ timerMs: BREW_MS - 1 }), 16)).toEqual({ next: "coffee" });
    expect(stepBehavior("coffee", ctx({ timerMs: BREW_MS }), 16)).toEqual({ next: "walking", requestBreakTarget: true, brewed: true });
  });

  it("coffee: 본업·줄·회의가 먼저다(잔 없이 떠난다)", () => {
    expect(stepBehavior("coffee", ctx({ sessionActive: true }), 16)).toEqual({ next: "walking", requestReturnToDesk: true });
    expect(stepBehavior("coffee", ctx({ hasPending: true }), 16)).toEqual({ next: "walking", requestReturnToDesk: true });
    expect(stepBehavior("coffee", ctx({ shouldQueue: true }), 16)).toEqual({ next: "walking", requestQueueSlot: true });
    expect(stepBehavior("coffee", ctx({ shouldMeet: true }), 16)).toEqual({ next: "walking", requestMeetingSeat: true });
    // 책상이 없으면 활성이어도 머신 앞에서 마저 내린다.
    expect(stepBehavior("coffee", ctx({ hasDesk: false, sessionActive: true }), 16)).toEqual({ next: "coffee" });
  });
});

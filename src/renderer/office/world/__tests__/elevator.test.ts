// 엘리베이터(순수): 부른 순서대로 멈추고, 한 층에서 여러 명이 타며, 탄 사람의 목적 층이 줄 뒤에 붙는다.
import { describe, expect, it } from "vitest";
import { Elevator } from "../elevator";

// 층 0(맨 위) … 3(맨 아래), 층마다 64px.
const STOPS = [64, 128, 192, 256];
const make = (home = 3) => new Elevator({ stopY: STOPS, home, speed: 64, maxTripMs: 100_000, doorMs: 500 });
/** 조건이 맞을 때까지 16ms씩 돌린다. */
function run(e: Elevator, until: () => boolean, maxMs = 60_000): number {
  let t = 0;
  while (!until() && t < maxMs) {
    e.update(16);
    t += 16;
  }
  if (!until()) throw new Error("timed out");
  return t;
}

describe("Elevator", () => {
  it("서 있는 층에서 부르면 바로 타고, 목적 층에서 내린다", () => {
    const e = make();
    e.call("a", 3, 0);
    expect(e.statusOf("a")).toBe("riding");
    expect(e.doorsOpen).toBe(true);
    run(e, () => e.statusOf("a") === "arrived");
    expect(e.carY).toBe(64);
    expect(e.floor).toBe(0);
  });

  it("다른 층에서 부르면 칸이 그 층으로 온다", () => {
    const e = make();
    e.call("a", 1, 3);
    expect(e.statusOf("a")).toBe("waiting");
    run(e, () => e.statusOf("a") === "riding");
    expect(e.carY).toBe(128);
    run(e, () => e.statusOf("a") === "arrived");
    expect(e.carY).toBe(256);
  });

  it("한 층에서 기다리던 여러 명이 함께 탄다", () => {
    const e = make(0);
    e.call("a", 3, 0);
    e.call("b", 3, 1);
    run(e, () => e.statusOf("a") === "riding");
    expect(e.statusOf("b")).toBe("riding");
    expect(e.ridingIds).toEqual(["a", "b"]);
  });

  it("요청 순서대로 멈춘다(가는 길에 있는 층이라도 순서가 뒤면 나중)", () => {
    const e = make(3);
    e.call("a", 0, 3); // 먼저: 맨 위로 태우러
    e.call("b", 2, 3); // 나중: 가는 길의 2층
    const visits: number[] = [];
    let last: number | null = e.floor;
    run(e, () => {
      const f = e.floor;
      if (f !== null && f !== last) visits.push(f);
      last = f;
      return e.statusOf("a") === "arrived" && e.statusOf("b") === "arrived";
    });
    expect(visits.slice(0, 2)).toEqual([0, 2]);
  });

  it("문이 열린 사이에 온 사람도 탄다", () => {
    const e = make();
    e.call("a", 3, 0);
    e.update(100);
    e.call("b", 3, 1);
    expect(e.statusOf("b")).toBe("riding");
  });

  it("목적지 바꾸기: 탄 뒤에 바꾸면 새 층이 줄에 붙는다", () => {
    const e = make();
    e.call("a", 3, 0);
    e.setDestination("a", 2);
    run(e, () => e.statusOf("a") === "arrived");
    expect(e.carY).toBe(192);
  });

  it("취소하면 그 층은 건너뛴다", () => {
    const e = make(3);
    e.call("a", 0, 3);
    e.cancel("a");
    run(e, () => !e.doorsOpen, 1000);
    for (let i = 0; i < 100; i++) e.update(16);
    expect(e.carY).toBe(256);
    expect(e.pendingStops).toEqual([]);
  });

  it("먼 층은 maxTripMs 안에 간다", () => {
    const e = new Elevator({ stopY: [0, 6400], home: 1, speed: 64, maxTripMs: 2000, doorMs: 0 });
    e.call("a", 1, 0);
    const t = run(e, () => e.statusOf("a") === "arrived");
    expect(t).toBeLessThanOrEqual(2100);
  });

  it("모르는 층은 무시", () => {
    const e = make();
    e.call("a", 9, 0);
    expect(e.statusOf("a")).toBeNull();
  });
});

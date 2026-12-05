// src/renderer/office/world/elevator.ts
//
// 층을 쌓은 맵(저장소 타워)의 엘리베이터(순수 — Pixi·시계 없음, 경과 시간은 호출자가 넣는다).
// 칸 하나가 승강로를 오르내린다. 부른 순서대로 멈출 층(`stops`)을 쌓고 맨 앞부터 간다. 멈춘 층에서 문이 열려 있는 동안
// 그 층에서 내릴 사람은 내리고(`arrived`), 기다리던 사람은 모두 탄다(여러 명 탑승). 탄 사람의 목적 층은 그때 줄 뒤에 붙는다.
// 아무도 필요 없는 층(부른 사람이 취소했거나 목적지를 바꿨다)은 그 차례에 건너뛴다.
//
// 층 번호는 맵 `floorBands`의 순번이고, 칸 위치는 그 층 문 줄의 발 y(월드 px)다.

export type RiderStatus = "waiting" | "riding" | "arrived";

interface Rider {
  from: number;
  to: number;
  status: RiderStatus;
}

export interface ElevatorOptions {
  /** 층 번호 → 문 앞 발 y(월드 px). */
  stopY: readonly number[];
  /** 처음 칸이 서 있는 층. */
  home: number;
  /** 최소 속도(px/s). */
  speed?: number;
  /** 아무리 멀어도 한 구간은 이 시간(ms) 안에 간다(먼 층은 빨리 달린다). */
  maxTripMs?: number;
  /** 문이 열려 있는 시간(ms). */
  doorMs?: number;
}

const DEFAULT_SPEED = 64;
const DEFAULT_MAX_TRIP_MS = 3500;
const DEFAULT_DOOR_MS = 700;

export class Elevator {
  private stopY: readonly number[];
  private speed: number;
  private maxTripMs: number;
  private doorMs: number;
  /** 칸 발 y(월드 px). */
  carY: number;
  /** 멈춰 있는 층(움직이는 중이면 null). */
  private at: number | null;
  private target: number | null = null;
  private tripSpeed = 0;
  private doorLeft = 0;
  private queue: number[] = [];
  /** 탄 순서 = 부른 순서. */
  private riders = new Map<string, Rider>();

  constructor(o: ElevatorOptions) {
    this.stopY = o.stopY;
    this.speed = o.speed ?? DEFAULT_SPEED;
    this.maxTripMs = o.maxTripMs ?? DEFAULT_MAX_TRIP_MS;
    this.doorMs = o.doorMs ?? DEFAULT_DOOR_MS;
    const home = Math.max(0, Math.min(o.stopY.length - 1, o.home));
    this.at = home;
    this.carY = o.stopY[home] ?? 0;
  }

  /** 문이 열려 있는가. */
  get doorsOpen(): boolean {
    return this.doorLeft > 0;
  }

  /** 멈춰 있는 층(움직이면 null). */
  get floor(): number | null {
    return this.at;
  }

  /** 앞으로 멈출 층(진행 중인 목표 포함, 테스트·진단용). */
  get pendingStops(): number[] {
    return this.target !== null ? [this.target, ...this.queue] : [...this.queue];
  }

  /** 지금 칸에 탄 사람(탄 순서). */
  get ridingIds(): string[] {
    return [...this.riders].filter(([, r]) => r.status === "riding").map(([id]) => id);
  }

  statusOf(id: string): RiderStatus | null {
    return this.riders.get(id)?.status ?? null;
  }

  /** `from` 층 문 앞에서 `to` 층으로 가려고 부른다. 칸이 그 층에 서 있으면 바로 문을 연다. */
  call(id: string, from: number, to: number): void {
    if (!this.valid(from) || !this.valid(to)) return;
    this.riders.set(id, { from, to, status: "waiting" });
    if (this.at === from && this.target === null) {
      this.doorLeft = Math.max(this.doorLeft, this.doorMs);
      this.board(from);
      return;
    }
    this.enqueue(from);
  }

  /** 목적 층을 바꾼다(기다리는 중이든 탄 뒤든). */
  setDestination(id: string, to: number): void {
    const r = this.riders.get(id);
    if (!r || !this.valid(to) || r.to === to) return;
    r.to = to;
    if (r.status !== "riding") return;
    if (this.at === to && this.doorsOpen) r.status = "arrived";
    else this.enqueue(to);
  }

  /** 부름·탑승을 없던 일로(캐릭터가 사라졌거나 갈 곳이 같은 층이 됐다). */
  cancel(id: string): void {
    this.riders.delete(id);
  }

  /** 내려서 다 걸어 나갔다 — 기록을 지운다. */
  finish(id: string): void {
    this.riders.delete(id);
  }

  update(dt: number): void {
    if (this.doorLeft > 0) {
      this.doorLeft -= dt;
      if (this.at !== null) this.board(this.at); // 문이 열린 사이에 온 사람도 탄다
      if (this.doorLeft > 0) return;
      this.doorLeft = 0;
    }
    if (this.target === null) this.pickTarget();
    if (this.target === null) return;
    const goal = this.stopY[this.target];
    const step = (this.tripSpeed * dt) / 1000;
    const d = goal - this.carY;
    if (Math.abs(d) <= step) {
      this.carY = goal;
      this.arrive(this.target);
    } else {
      this.carY += Math.sign(d) * step;
    }
  }

  private valid(band: number): boolean {
    return Number.isInteger(band) && band >= 0 && band < this.stopY.length;
  }

  private enqueue(band: number): void {
    if (this.target === band || this.queue.includes(band)) return;
    this.queue.push(band);
  }

  private needed(band: number): boolean {
    for (const r of this.riders.values()) {
      if (r.status === "waiting" && r.from === band) return true;
      if (r.status === "riding" && r.to === band) return true;
    }
    return false;
  }

  private pickTarget(): void {
    while (this.queue.length) {
      const b = this.queue.shift()!;
      if (!this.needed(b)) continue;
      if (this.at === b) {
        // 이미 그 층에 서 있다 — 문만 다시 연다.
        this.arrive(b);
        return;
      }
      this.target = b;
      this.at = null;
      const dist = Math.abs(this.stopY[b] - this.carY);
      this.tripSpeed = Math.max(this.speed, (dist * 1000) / this.maxTripMs);
      return;
    }
  }

  private arrive(band: number): void {
    this.target = null;
    this.at = band;
    this.queue = this.queue.filter((b) => b !== band);
    for (const r of this.riders.values()) if (r.status === "riding" && r.to === band) r.status = "arrived";
    this.board(band);
    this.doorLeft = this.doorMs;
  }

  /** 이 층에서 기다리던 사람을 모두 태운다. 목적 층이 같은 층이면 바로 내린 셈이다. */
  private board(band: number): void {
    for (const r of this.riders.values()) {
      if (r.status !== "waiting" || r.from !== band) continue;
      if (r.to === band) {
        r.status = "arrived";
        continue;
      }
      r.status = "riding";
      this.enqueue(r.to);
    }
  }
}

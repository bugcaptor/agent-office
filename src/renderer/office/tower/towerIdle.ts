// src/renderer/office/tower/towerIdle.ts
//
// 타워 그리기 쉬기 판단(순수). 사람 입력도, 일하는 캐릭터·토의도 없이 정한 시간이 지나면 쉬고, 쉬는 동안 크게 보는 건물의
// 캐릭터·층 상태가 바뀌면 깨운다. 씬(`TowerScene`)이 시계·입력·스냅샷을 넣고 티커를 멈추거나 다시 돌린다.
import type { TowerCharacter, TowerRepo } from "./towerTypes";

/** 쉬기 판단에 보는 건물(크게 보는 건물). */
export interface IdleBuilding {
  id: string;
  online: boolean;
  repos: readonly TowerRepo[];
  characters: readonly TowerCharacter[];
}

/** 캐릭터가 일하는 중이다(턴이 돈다). 캐릭터 값이 없는 건물(연동 머신)은 층 상태로 본다. */
export function buildingBusy(b: IdleBuilding): boolean {
  return b.characters.some((c) => c.working) || b.repos.some((r) => r.state === "working");
}

/** 바뀌면 깨울 상태(출근·자리·답 대기·일함, 층 상태·인원·안 읽음, 연결). 이름·외형·문구는 넣지 않는다. */
export function idleActivityKey(b: IdleBuilding): string {
  const repos = b.repos.map((r) => `${r.id}:${r.state}:${r.workers}:${r.unread}`);
  const chars = b.characters.map((c) => `${c.id}:${c.atWork ? 1 : 0}${c.waiting ? 1 : 0}${c.working ? 1 : 0}:${c.repoKey ?? ""}`);
  return [b.id, b.online ? 1 : 0, ...repos, "", ...chars].join("|");
}

export class TowerIdleGate {
  private limit = 0;
  private last: number;
  private key: string | null = null;
  private resting = false;

  constructor(private readonly now: () => number) {
    this.last = now();
  }

  /** 쉬기까지의 시간(ms). 0이면 끈다. */
  get limitMs(): number {
    return this.limit;
  }

  get paused(): boolean {
    return this.resting;
  }

  /** 시간을 바꾼다. 시계는 새로 센다. 끄면 쉬던 것도 깨운다(돌려준 값이 true면 깨워야 한다). */
  setLimit(ms: number): boolean {
    this.limit = Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : 0;
    this.last = this.now();
    return this.limit === 0 && this.wake();
  }

  /** 무언가 있었다(사람 입력·카메라 조작). 쉬는 중이면 깨우지는 않는다 — 깨우는 것은 단추·상태 변화다. */
  touch(): void {
    this.last = this.now();
  }

  /** 상태를 본다. 처음 본 상태가 아니고 바뀌었으면 시계를 새로 세고, 쉬는 중이었으면 true(깨워야 한다). */
  observe(key: string): boolean {
    if (key === this.key) return false;
    const first = this.key === null;
    this.key = key;
    if (first) return false;
    this.last = this.now();
    return this.wake();
  }

  /** 깨운다. 쉬는 중이었으면 true. */
  wake(): boolean {
    this.last = this.now();
    if (!this.resting) return false;
    this.resting = false;
    return true;
  }

  /** 주기 확인. 일하는 중이면 시계를 미룬다. 지금 쉬어야 하면 true(쉬는 상태로 바뀐다). */
  check(busy: boolean): boolean {
    if (this.resting || this.limit === 0) return false;
    if (busy) {
      this.last = this.now();
      return false;
    }
    if (this.now() - this.last < this.limit) return false;
    this.resting = true;
    return true;
  }
}

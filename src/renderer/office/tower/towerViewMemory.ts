// src/renderer/office/tower/towerViewMemory.ts
//
// 타워 보기(배율·높이) 기억: 건물마다(이 머신·연동 머신 id) 사람이 마지막으로 본 보기를 저장해, 다시 열거나 다른 건물에 갔다 와도
// 그 보기로 연다. 저장소는 호스트 창의 `localStorage`(앱·웹 상태판이 각자) — 스토어·Tauri를 부르지 않는다. 저장소를 못 쓰면(사생활
// 모드 등) 기억 없이 동작한다.
import { parseSavedView, type TowerView } from "./towerCamera";

/** `getItem`·`setItem`만 쓴다(테스트는 가짜를 넣는다). */
export type ViewStorage = Pick<Storage, "getItem" | "setItem">;

const PREFIX = "agent-office.tower.view.";

export function defaultViewStorage(): ViewStorage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export class TowerViewMemory {
  constructor(private storage: ViewStorage | null) {}

  /** 그 건물의 기억한 보기(없거나 망가졌으면 null). */
  load(building: string): TowerView | null {
    try {
      const raw = this.storage?.getItem(PREFIX + building);
      return raw ? parseSavedView(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  }

  save(building: string, view: TowerView): void {
    try {
      this.storage?.setItem(PREFIX + building, JSON.stringify({ zoom: view.zoom, fromBottom: Math.round(view.fromBottom * 10) / 10 }));
    } catch {
      // 저장소가 가득 찼거나 막혔다 — 기억 없이 계속한다.
    }
  }
}

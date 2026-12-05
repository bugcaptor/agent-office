// src/renderer/tower/towerFocus.ts
//
// 씬 밖(알림 카드·상단 바·업무 패널·터미널 탭)에서 이 머신 캐릭터를 고르면 타워 카메라를 그 캐릭터의 층으로 옮긴다
// (`link/localFloors.showAgentFloor`가 부른다). 다른 머신 층을 보다가 고르면 타워가 아직 없으니, 붙는 대로 옮긴다.
import type { TowerHandle } from "../office/tower/mountTower";

let active: TowerHandle | null = null;
let pending: string | null = null;

/** TowerCanvas가 붙거나(handle) 떨어질 때(null) 부른다. */
export function setActiveTower(handle: TowerHandle | null): void {
  active = handle;
  if (handle && pending) {
    const id = pending;
    pending = null;
    handle.focusAgent(id);
  }
}

/** 떨어지는 그 타워일 때만 비운다(StrictMode 두 번 마운트). */
export function clearActiveTower(handle: TowerHandle): void {
  if (active === handle) active = null;
}

export function focusTowerAgent(agentId: string): void {
  if (active) active.focusAgent(agentId);
  else pending = agentId;
}

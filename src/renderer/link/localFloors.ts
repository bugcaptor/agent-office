// src/renderer/link/localFloors.ts
//
// 씬 밖(알림 카드·상단 바·터미널 탭·업무 패널·마스코트)에서 캐릭터를 고르면 타워가 그 캐릭터가 있는 곳을 보이게 한다.
// 이 머신 캐릭터는 이 머신 건물로, 다른 머신 캐릭터(`기기id:캐릭터id`)는 그 머신 건물(타워 옆 건물)로 가서 카메라를 그
// 캐릭터의 층으로 옮긴다. 층 나누기는 없다 — 저장소마다 층이 있는 타워다.
import { useAppStore } from "../store/appStore";
import { findRemote, selectFloor, useRemoteFloors } from "./remoteFloors";
import { focusTowerAgent } from "../tower/towerFocus";

/**
 * 모르는 캐릭터면 그대로 둔다. 씬 안의 클릭은 이미 그 건물을 보고 있어 부르지 않는다.
 */
export function showAgentFloor(agentId: string): void {
  const local = useAppStore.getState().agents[agentId];
  const floors = useRemoteFloors.getState();
  let building: string | null;
  if (local) building = null;
  else {
    const found = findRemote(floors.office, agentId);
    if (!found) return;
    building = found.machine.deviceId;
  }
  if (floors.floor !== building) selectFloor(building);
  focusTowerAgent(agentId);
}

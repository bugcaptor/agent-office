// src/renderer/link/localFloors.ts
//
// 다른 머신 층 나누기 상태: 붙은 머신의 캐릭터가 씬 하나(책상 + 탕비실 정원)에 다 들어가지 않으면 그 머신을 "1층·2층…"으로
// 나눈다(`map/floorAssignment.ts`). 그 머신이 올린 스냅숏(`link-remote`)의 캐릭터를 이 머신이 지금 그리는 풍경의 책상·정원에
// 맞춰 1층(기기 id)·2층(`기기id#2`)…으로. 에이전트 CLI가 떠 있거나(`remoteAtWork`) 답을 기다리면 활성이다. 보던 그 머신 층이
// 사라지면 그 머신 1층으로 간다.
//
// 이 머신은 층을 나누지 않는다 — 저장소 타워(`office/tower/`)가 저장소마다 층을 둔다. 연동 머신의 옆 건물은 다음 단계에서
// 타워로 바뀌고 이 파일도 함께 정리된다.
import { create } from "zustand";
import { useAppStore } from "../store/appStore";
import { SCENES } from "../office/scenes/scenes";
import { deskTierOf } from "../office/map/deskAssignment";
import {
  EMPTY_LOCAL_FLOORS,
  floorShape,
  parseRemoteFloor,
  remoteFloorKey,
  stepLocalFloors,
  type FloorShape,
  type LocalFloorsState,
} from "../office/map/floorAssignment";
import { findRemote, remoteAtWork, selectFloor, useRemoteFloors } from "./remoteFloors";
import type { RemoteOffice } from "@shared/types";
import { focusTowerAgent } from "../tower/towerFocus";

/** 층 탭에 보일 요약: 일하는 수·답을 기다리는 수. */
export interface FloorSummary {
  working: number;
  waiting: number;
}

/** 한 머신의 층 나누기 상태와 층별 요약(인덱스 0 = 1층). */
export interface MachineFloors extends LocalFloorsState {
  summaries: readonly FloorSummary[];
}

interface LocalFloorsStore {
  /** 다른 머신별 층 나누기(기기 id → 상태). 붙은 머신만 있다. */
  remote: Readonly<Record<string, MachineFloors>>;
}

const NO_REMOTE: Readonly<Record<string, MachineFloors>> = {};

export const useLocalFloors = create<LocalFloorsStore>(() => ({ remote: NO_REMOTE }));

const shapeOf = (sceneId: string): FloorShape => floorShape((SCENES[sceneId as keyof typeof SCENES] ?? SCENES.office).map);

function sameSummaries(a: readonly FloorSummary[], b: readonly FloorSummary[]): boolean {
  return a.length === b.length && a.every((x, i) => x.working === b[i].working && x.waiting === b[i].waiting);
}

/**
 * 붙은 머신들의 다음 층 상태(테스트용으로도 쓴다). 이 머신과 같은 규칙·같은 씬 모양으로 나눈다. 바뀐 것이 없는 머신은 직전 객체를, 아무 머신도 바뀌지 않았으면 직전 맵을 그대로 돌려준다.
 */
export function nextRemoteFloors(
  prev: Readonly<Record<string, MachineFloors>>,
  office: RemoteOffice,
  sceneId: string,
): Readonly<Record<string, MachineFloors>> {
  const shape = shapeOf(sceneId);
  const out: Record<string, MachineFloors> = {};
  let changed = Object.keys(prev).length !== office.machines.length;
  for (const m of office.machines) {
    const before = prev[m.deviceId];
    const chars = m.characters;
    const next = stepLocalFloors(
      before ?? EMPTY_LOCAL_FLOORS,
      shape,
      chars.map((c) => ({ id: c.id, tier: deskTierOf(false, remoteAtWork(c), c.needsHuman) })),
    );
    const summaries: FloorSummary[] = Array.from({ length: next.count }, () => ({ working: 0, waiting: 0 }));
    for (const c of chars) {
      const sum = summaries[(next.floorOf.get(c.id) ?? 1) - 1];
      if (c.needsHuman) sum.waiting += 1;
      else if (remoteAtWork(c)) sum.working += 1;
    }
    const same = before && before.count === next.count && before.floorOf === next.floorOf && sameSummaries(before.summaries, summaries);
    // 같은 결과면 직전 객체를 두되 시계·시각은 이어 간다(다음 나누기의 우선순위가 맞게).
    out[m.deviceId] = same ? Object.assign(before, { clock: next.clock, activeSince: next.activeSince, lastActiveAt: next.lastActiveAt }) : { ...next, summaries };
    if (!same) changed = true;
  }
  return changed ? out : prev;
}

/** 붙은 머신 스냅숏(과 풍경)을 따라 그 머신들의 층을 다시 나눈다. 부트에서 한 번 건다. */
export function installLocalFloors(): () => void {
  const recomputeRemote = () => {
    const prev = useLocalFloors.getState().remote;
    const remote = nextRemoteFloors(prev, useRemoteFloors.getState().office, useAppStore.getState().scene);
    if (remote !== prev) useLocalFloors.setState({ remote });
    // 보던 다른 머신 층이 사라졌으면 그 머신 1층으로.
    const viewing = parseRemoteFloor(useRemoteFloors.getState().floor);
    const m = viewing && remote[viewing.deviceId];
    if (viewing && m && viewing.n > m.count) selectFloor(viewing.deviceId);
  };
  recomputeRemote();
  const offApp = useAppStore.subscribe((s, p) => {
    if (s.scene !== p.scene) recomputeRemote();
  });
  const offRemote = useRemoteFloors.subscribe((s, p) => {
    if (s.office !== p.office) recomputeRemote();
  });
  return () => {
    offApp();
    offRemote();
  };
}

/**
 * 씬 밖(알림 카드·상단 바·터미널 탭·업무 패널·마스코트)에서 캐릭터를 고르면 오피스가 그 캐릭터가 있는 곳을
 * 보이게 한다. 이 머신 캐릭터는 타워(이 머신)로 가서 카메라를 그 캐릭터의 층으로 옮기고, 다른 머신 캐릭터(`기기id:캐릭터id`)는 그 머신의 그 층으로 간다.
 * 모르는 캐릭터면 그대로 둔다. 씬 안의 클릭은 이미 그 층을 보고 있어 부르지 않는다 — 1층 회의실의
 * 다른 층 참가자 분신을 눌러도 보던 회의실에 머문다.
 */
export function showAgentFloor(agentId: string): void {
  const local = useAppStore.getState().agents[agentId];
  const floors = useRemoteFloors.getState();
  let key: string | null;
  if (local) {
    key = null; // 이 머신 = 타워
  } else {
    const found = findRemote(floors.office, agentId);
    if (!found) return;
    const split = useLocalFloors.getState().remote[found.machine.deviceId];
    key = remoteFloorKey(found.machine.deviceId, split?.floorOf.get(agentId) ?? 1);
  }
  if (floors.floor !== key) selectFloor(key);
  if (local) focusTowerAgent(agentId); // 타워 카메라를 그 캐릭터의 층으로
}

/** 테스트용: 상태를 처음으로. */
export function resetLocalFloors(): void {
  useLocalFloors.setState({ remote: NO_REMOTE });
}

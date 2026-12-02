// src/renderer/link/localFloors.ts
//
// 이 머신 층 나누기 상태: 출근한 캐릭터가 씬 하나(책상 + 탕비실 정원)에 다 들어가지 않으면 "1층·2층…"으로
// 나눈다(`map/floorAssignment.ts`). 앱 스토어(캐릭터·세션·알림·풍경)가 바뀔 때마다 다시 나누고, 직전 배정을
// 넣어 캐릭터가 층을 오가지 않게 한다. 층 탭(`RemoteFloorBar`)과 오피스 씬이 읽는다.
//
// 보던 층이 사라지면(층이 줄면) 1층(null)으로 돌아온다(`remoteFloors.ts`의 `floor`).
import { create } from "zustand";
import { useAppStore } from "../store/appStore";
import { pendingAgentIds } from "../store/selectors";
import { SCENES } from "../office/scenes/scenes";
import { deskTierOf } from "../office/map/deskAssignment";
import {
  EMPTY_LOCAL_FLOORS,
  floorShape,
  parseLocalFloor,
  stepLocalFloors,
  type LocalFloorInput,
  type LocalFloorsState,
} from "../office/map/floorAssignment";
import { selectFloor, useRemoteFloors } from "./remoteFloors";
import type { AgentProfile, SessionStatus } from "@shared/types";

/** 층 탭에 보일 요약: 일하는 수·답을 기다리는 수. */
export interface FloorSummary {
  working: number;
  waiting: number;
}

interface LocalFloorsStore extends LocalFloorsState {
  /** 층별 요약(인덱스 0 = 1층). */
  summaries: readonly FloorSummary[];
}

export const useLocalFloors = create<LocalFloorsStore>(() => ({ ...EMPTY_LOCAL_FLOORS, summaries: [{ working: 0, waiting: 0 }] }));

const isActive = (status: SessionStatus | undefined) => status === "starting" || status === "running";

interface Inputs {
  agentOrder: readonly string[];
  agents: Readonly<Record<string, AgentProfile | undefined>>;
  sessions: Readonly<Record<string, { status: SessionStatus } | undefined>>;
  notifications: ReadonlyArray<{ agentId: string }>;
  scene: string;
}

/** 앱 상태로 다음 층 상태를 만든다(테스트용으로도 쓴다). 퇴근한 캐릭터는 세지 않는다. */
export function nextLocalFloors(prev: LocalFloorsState, s: Inputs): LocalFloorsStore {
  const scene = SCENES[s.scene as keyof typeof SCENES] ?? SCENES.office;
  const pending = pendingAgentIds(s.notifications);
  const agents: LocalFloorInput[] = [];
  for (const id of s.agentOrder) {
    const a = s.agents[id];
    if (!a || a.clockedOut) continue;
    agents.push({
      id,
      tier: deskTierOf(a.shellAssist === true, isActive(s.sessions[id]?.status), pending.has(id)),
      assignedDeskIndex: typeof a.assignedDeskIndex === "number" ? a.assignedDeskIndex : undefined,
    });
  }
  const next = stepLocalFloors(prev, floorShape(scene.map), agents);
  const summaries: FloorSummary[] = Array.from({ length: next.count }, () => ({ working: 0, waiting: 0 }));
  for (const a of agents) {
    const sum = summaries[(next.floorOf.get(a.id) ?? 1) - 1];
    if (pending.has(a.id)) sum.waiting += 1;
    else if (isActive(s.sessions[a.id]?.status)) sum.working += 1;
  }
  return { ...next, summaries };
}

function sameSummaries(a: readonly FloorSummary[], b: readonly FloorSummary[]): boolean {
  return a.length === b.length && a.every((x, i) => x.working === b[i].working && x.waiting === b[i].waiting);
}

/** 앱 스토어를 따라 층을 다시 나눈다. 부트에서 한 번 건다. */
export function installLocalFloors(): () => void {
  const recompute = () => {
    const s = useAppStore.getState();
    const prev = useLocalFloors.getState();
    const next = nextLocalFloors(prev, s);
    useLocalFloors.setState({
      ...next,
      // 바뀌지 않았으면 같은 참조를 둔다 — 층 탭·씬이 헛되이 다시 그리지 않게.
      summaries: sameSummaries(prev.summaries, next.summaries) ? prev.summaries : next.summaries,
    });
    // 보던 이 머신 층이 사라졌으면 1층으로.
    const viewing = parseLocalFloor(useRemoteFloors.getState().floor);
    if (viewing !== null && viewing > next.count) selectFloor(null);
  };
  recompute();
  return useAppStore.subscribe((s, p) => {
    if (s.agentOrder === p.agentOrder && s.agents === p.agents && s.sessions === p.sessions && s.notifications === p.notifications && s.scene === p.scene) return;
    recompute();
  });
}

/** 테스트용: 상태를 처음으로. */
export function resetLocalFloors(): void {
  useLocalFloors.setState({ ...EMPTY_LOCAL_FLOORS, summaries: [{ working: 0, waiting: 0 }] });
}

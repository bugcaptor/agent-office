// src/renderer/link/remoteBoard.ts
//
// 머신 연동 호스트: 업무 패널에서 고른 다른 머신의 업무 보드. 이 머신 보드(`workItemStore`)와 섞지 않는 별도
// 스토어다 — 그래서 이 머신의 자동 진행(`autoRun.ts`)·예약(`scheduleRunner.ts`)·업무 파일 저장은 원격 보드 업무를
// 보지도 건드리지도 않는다. 읽기는 `link_board_list`(끊긴 머신은 마지막 사본이 `readOnly`로 온다)를 폴링해
// `rev`로 비교하고, 조작은 `link_board_op`로 그 머신에 보낸다(보내기·자동 진행·예약도 그 머신 렌더러가 돈다).
// 고른 보드는 localStorage에 기억한다. 그 머신이 명단에 없으면(해제·아직 명단 전) 업무 패널은 이 머신 보드를 보인다.
import { create } from "zustand";
import type { RemoteBoard, RemoteBoardOp, RemoteBoardTask, RemoteCharacter, WorkItem } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { remoteAtWork } from "./remoteFloors";

/** 고른 보드를 기억하는 키(값은 기기 id, 이 머신이면 없음). */
export const BOARD_KEY = "agent-office.work-board.v1";
/** 원격 보드를 다시 읽는 간격. 원격 보드에는 실시간 이벤트가 없다. */
export const BOARD_POLL_MS = 3000;

export interface BoardEntry {
  board?: RemoteBoard;
  /** 읽기 실패 코드(`link-board-unsupported` 따위). 사본이 있어도 마지막 실패를 둔다. */
  error?: string;
  /** 마지막으로 읽은 시각(성공·실패 모두). */
  fetchedAt: number;
}

interface RemoteBoardState {
  /** 업무 패널이 보는 보드(기기 id). null = 이 머신. */
  selected: string | null;
  boards: Record<string, BoardEntry>;
  /** 조작 중인 업무 id(만들기는 "create"). */
  busy: Record<string, boolean>;
  /** 끝난 업무를 모두 볼지(보드마다 따로가 아니라 지금 보드에만 쓴다). */
  allDone: boolean;
}

function loadSelected(): string | null {
  try { return localStorage.getItem(BOARD_KEY) || null; } catch { return null; }
}

export const useRemoteBoard = create<RemoteBoardState>(() => ({ selected: loadSelected(), boards: {}, busy: {}, allDone: false }));

export function selectBoard(deviceId: string | null): void {
  if (useRemoteBoard.getState().selected === deviceId) return;
  useRemoteBoard.setState({ selected: deviceId, allDone: false });
  try {
    if (deviceId) localStorage.setItem(BOARD_KEY, deviceId);
    else localStorage.removeItem(BOARD_KEY);
  } catch { /* 기억 불가 환경에서도 고를 수 있다 */ }
}

/** IPC 오류 → 코드(`link-board-offline: …`처럼 상세가 붙어 오면 앞부분). */
export function errorCode(err: unknown): string {
  const text = err instanceof Error ? err.message : typeof err === "string" ? err : String(err);
  return text.trim() || "unknown";
}

/** 보드를 다시 읽는다. rev가 같으면 상태를 바꾸지 않는다(다시 그리지 않게). */
export async function refreshRemoteBoard(deviceId: string): Promise<void> {
  const allDone = useRemoteBoard.getState().allDone;
  try {
    const board = await tauriApi.linkBoardList(deviceId, allDone || undefined);
    useRemoteBoard.setState((s) => {
      const prev = s.boards[deviceId];
      if (prev?.board?.rev === board.rev && !prev.error) return { boards: { ...s.boards, [deviceId]: { ...prev, fetchedAt: Date.now() } } };
      return { boards: { ...s.boards, [deviceId]: { board, fetchedAt: Date.now() } } };
    });
  } catch (err) {
    useRemoteBoard.setState((s) => ({ boards: { ...s.boards, [deviceId]: { ...s.boards[deviceId], error: errorCode(err), fetchedAt: Date.now() } } }));
  }
}

export function setAllDone(deviceId: string, allDone: boolean): void {
  useRemoteBoard.setState({ allDone });
  void refreshRemoteBoard(deviceId);
}

/** 조작 하나를 그 머신에 보내고 보드를 다시 읽는다. 실패하면 오류 코드를 돌려준다. */
export async function remoteBoardOp(deviceId: string, op: RemoteBoardOp): Promise<{ ok: true; result: unknown } | { ok: false; error: string }> {
  const key = op.op === "create" ? "create" : op.id;
  useRemoteBoard.setState((s) => ({ busy: { ...s.busy, [key]: true } }));
  try {
    const result = await tauriApi.linkBoardOp(deviceId, op);
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: errorCode(err) };
  } finally {
    useRemoteBoard.setState((s) => { const busy = { ...s.busy }; delete busy[key]; return { busy }; });
    await refreshRemoteBoard(deviceId);
  }
}

/** 원격 보드 행 → 업무 모양(null 필드는 뺀다). 계획 배치·선행 판정 같은 순수 함수를 그대로 쓰려고. */
export function boardTaskToWorkItem(task: RemoteBoardTask): WorkItem {
  const item: WorkItem = {
    id: task.id,
    title: task.title,
    body: task.body,
    status: task.status,
    order: task.order,
    sessionIds: task.sessionIds ?? [],
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
  if (task.assigneeAgentId) item.assigneeAgentId = task.assigneeAgentId;
  if (task.agent) item.agent = task.agent;
  if (task.lastError) item.lastError = task.lastError;
  if (task.dependsOn?.length) item.dependsOn = task.dependsOn;
  if (task.plan) item.plan = true;
  if (task.maxFollowUps != null) item.maxFollowUps = task.maxFollowUps;
  if (task.permissionWaitMinutes != null) item.permissionWaitMinutes = task.permissionWaitMinutes;
  if (task.autoRun) item.autoRun = task.autoRun;
  if (task.schedule) item.schedule = task.schedule;
  if (task.scheduledFrom) item.scheduledFrom = task.scheduledFrom;
  if (task.repo) item.repo = task.repo;
  return item;
}

/** 보드의 업무 전부(열린 것 + 보이는 끝난 것). */
export function boardItems(board: RemoteBoard | undefined): WorkItem[] {
  return board ? [...board.open, ...board.done].map(boardTaskToWorkItem) : [];
}

/** 편집 초안의 바뀐 필드 → `edit` 조작의 patch(웹 라우트가 받는 필드만, 빈 값은 null로 지운다). */
export function editPatch(patch: Partial<WorkItem>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ["title", "body", "status", "assigneeAgentId", "agent", "dependsOn", "plan", "maxFollowUps", "permissionWaitMinutes"] as const) {
    if (!(key in patch)) continue;
    const v = patch[key];
    out[key] = key === "plan" ? !!v : key === "dependsOn" ? (Array.isArray(v) && v.length ? v : null) : v === undefined || v === "" ? null : v;
  }
  return out;
}

/**
 * 다른 머신 보드에서 시작할 때 처음 골라 둘 그 머신 캐릭터(그 머신 id): 지금·지난 담당이 그 머신에 있으면 그 캐릭터, 아니면
 * 쉬는(CLI가 안 떴고 답을 기다리지 않는) 첫 캐릭터, 없으면 첫 캐릭터.
 */
export function defaultRemotePick(item: { assigneeAgentId?: string; lastAssigneeAgentId?: string }, chars: readonly RemoteCharacter[]): string | undefined {
  const ids = new Set(chars.map((c) => c.agentId));
  for (const id of [item.assigneeAgentId, item.lastAssigneeAgentId]) if (id && ids.has(id)) return id;
  return (chars.find((c) => !c.needsHuman && !remoteAtWork(c)) ?? chars[0])?.agentId;
}

/** 시작 고르기에 보일 그 머신 캐릭터 상태(시작 창 `start.state.*`와 같은 이름). */
export function remotePickState(c: RemoteCharacter, online: boolean): "idle" | "working" | "waiting" | "offline" {
  if (!online) return "offline";
  if (c.needsHuman) return "waiting";
  return remoteAtWork(c) ? "working" : "idle";
}

// 저장소 터미널(곁 탭). 캐릭터도 에이전트도 없이 특정 저장소(또는 워크트리) 폴더에서 순수 셸을 연다.
// 탭·상태는 여기만 쥔다(appStore.sessions·recentAgentIds에 넣지 않는다).
import { nanoid } from "nanoid";
import { REPO_TERMINAL_PREFIX, isRepoTerminalId } from "@shared/types";
import type { SessionStateEvent, SessionStatus } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { terminalRegistry } from "../terminal/TerminalRegistry";
import { closeSideTab, isLiveStatus as isLive, sideTabInitialSize, sideTabStatus } from "../terminal/sideTabs";
import {
  clearRepoTerminalError,
  useRepoTerminalStore,
  type RepoTerminalSession,
} from "./repoTerminalState";

export {
  baseRepoTerminalTitle,
  clearRepoTerminalError,
  isRepoTerminalId,
  liveRepoTerminalCwds,
  repoTerminalTitle,
  useRepoTerminalStore,
  type RepoTerminalSession,
  type RepoTerminalState,
} from "./repoTerminalState";

function forget(agentId: string): void {
  terminalRegistry.destroy(agentId);
  latest.delete(agentId);
  useRepoTerminalStore.setState((s) => {
    const sessions = { ...s.sessions };
    delete sessions[agentId];
    return {
      sessions,
      order: s.order.filter((id) => id !== agentId),
      relaunching: s.relaunching.filter((id) => id !== agentId),
    };
  });
}

export interface OpenRepoTerminalOptions {
  cwd: string;
  label: string;
  repoId?: string;
  worktreeLabel?: string;
  /** true면 같은 폴더에 살아 있는 탭이 있어도 새 터미널 탭을 연다. */
  forceNew?: boolean;
  /** 기본 true: 연 뒤 바로 그 탭을 보여 준다. */
  focus?: boolean;
}

/**
 * 캐릭터·에이전트 없이 특정 저장소(또는 워크트리) 폴더에서 터미널을 연다.
 * `forceNew`가 꺼져 있고 같은 폴더에 살아 있는 탭이 있으면 그 탭으로 이동하고,
 * 끝난 탭이 있으면 그 탭을 다시 띄운다. 실패하면 오류 문자열을 돌려준다.
 */
export async function openRepoTerminal(options: OpenRepoTerminalOptions): Promise<string | undefined> {
  const cwd = options.cwd.trim();
  const focus = options.focus ?? true;
  if (!cwd) return "repo-terminal-no-cwd";
  const state = useRepoTerminalStore.getState();

  if (!options.forceNew) {
    const existingLive = state.order
      .map((id) => state.sessions[id])
      .find((s) => s && s.cwd === cwd && isLive(s.status));
    if (existingLive) {
      clearRepoTerminalError();
      if (focus) useAppStore.getState().openTerminal(existingLive.agentId);
      return undefined;
    }
    const existingExited = state.order
      .map((id) => state.sessions[id])
      .find((s) => s && s.cwd === cwd && !isLive(s.status));
    if (existingExited) {
      return relaunchRepoTerminal(existingExited.agentId, { focus });
    }
    if (state.openingCwds.includes(cwd)) return "repo-terminal-busy";
  }

  const agentId = `${REPO_TERMINAL_PREFIX}${nanoid(8)}`;
  useRepoTerminalStore.setState((s) => ({
    openingCwds: [...s.openingCwds, cwd],
    error: null,
  }));
  // 출력을 먼저 구독해 첫 프롬프트를 놓치지 않는다.
  terminalRegistry.ensure(agentId);
  try {
    const agentName = options.worktreeLabel ? `${options.label} ⎇ ${options.worktreeLabel}` : options.label;
    const result = await tauriApi.createSession(agentId, {
      cwd,
      agentName,
      ...sideTabInitialSize(),
    });
    const status = latest.get(agentId)?.sessionId === result.sessionId
      ? latest.get(agentId)!.status
      : sideTabStatus({ state: result.state });
    const session: RepoTerminalSession = {
      agentId,
      sessionId: result.sessionId,
      status,
      cwd,
      ...(options.repoId ? { repoId: options.repoId } : {}),
      label: options.label,
      ...(options.worktreeLabel ? { worktreeLabel: options.worktreeLabel } : {}),
      openedAt: Date.now(),
      epoch: 0,
    };
    useRepoTerminalStore.setState((s) => ({
      sessions: { ...s.sessions, [agentId]: session },
      order: [...s.order.filter((id) => id !== agentId), agentId],
    }));
    if (focus) useAppStore.getState().openTerminal(agentId);
    return undefined;
  } catch (error) {
    terminalRegistry.destroy(agentId);
    latest.delete(agentId);
    const message = error instanceof Error ? error.message : String(error);
    useRepoTerminalStore.setState({ error: message });
    return message;
  } finally {
    useRepoTerminalStore.setState((s) => {
      const idx = s.openingCwds.indexOf(cwd);
      if (idx < 0) return s;
      const openingCwds = [...s.openingCwds];
      openingCwds.splice(idx, 1);
      return { openingCwds };
    });
  }
}

/** 기존 저장소 터미널 탭을 같은 자리·같은 폴더에서 새로 띄운다(종료 후 재실행·살아 있는 탭 재시작 공용). */
export async function relaunchRepoTerminal(
  agentId: string,
  options: { focus?: boolean } = { focus: true },
): Promise<string | undefined> {
  const focus = options.focus ?? true;
  const current = useRepoTerminalStore.getState().sessions[agentId];
  if (!current) return "repo-terminal-missing";
  if (useRepoTerminalStore.getState().relaunching.includes(agentId)) return "repo-terminal-busy";

  useRepoTerminalStore.setState((s) => ({
    relaunching: [...s.relaunching, agentId],
    error: null,
  }));
  const live = isLive(current.status);
  // 살아 있는 세션을 교체할 때는 성공한 뒤 새 xterm으로 갈아끼워, 실패 시 기존 화면을 잃지 않는다.
  if (!live) {
    terminalRegistry.destroy(agentId);
    terminalRegistry.ensure(agentId);
  }
  try {
    const agentName = current.worktreeLabel ? `${current.label} ⎇ ${current.worktreeLabel}` : current.label;
    const result = await tauriApi.createSession(agentId, {
      cwd: current.cwd,
      agentName,
      ...(live ? { replaceSessionId: current.sessionId } : {}),
      ...sideTabInitialSize(),
    });
    if (live) {
      terminalRegistry.destroy(agentId);
      terminalRegistry.ensure(agentId);
    }
    const status = latest.get(agentId)?.sessionId === result.sessionId
      ? latest.get(agentId)!.status
      : sideTabStatus({ state: result.state });
    useRepoTerminalStore.setState((s) => {
      const prev = s.sessions[agentId];
      if (!prev) return s;
      return {
        sessions: {
          ...s.sessions,
          [agentId]: {
            ...prev,
            sessionId: result.sessionId,
            status,
            openedAt: Date.now(),
            epoch: prev.epoch + 1,
          },
        },
      };
    });
    if (focus) useAppStore.getState().openTerminal(agentId);
    return undefined;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    useRepoTerminalStore.setState({ error: message });
    return message;
  } finally {
    useRepoTerminalStore.setState((s) => ({
      relaunching: s.relaunching.filter((id) => id !== agentId),
    }));
  }
}

/** 탭을 닫고 셸을 끝낸다. 사람이 쓰는 보통 셸이라 확인창 없이 닫는다. */
export async function closeRepoTerminal(agentId: string): Promise<void> {
  const { sessions, order } = useRepoTerminalStore.getState();
  const session = sessions[agentId];
  if (!session) {
    try { await tauriApi.disposeSession(agentId); } catch (err) { console.warn("repo-terminal: dispose failed", err); }
    return;
  }
  await closeSideTab(agentId, { order, live: isLive(session.status), forget, logTag: "repo-terminal" });
}

/** 마지막 세션 상태(탭이 생기기 전에 온 것도). 열기 결과의 sessionId와 맞으면 그 상태로 시작한다. */
const latest = new Map<string, { sessionId: string; status: SessionStatus }>();
export function applyRepoTerminalState(e: SessionStateEvent): void {
  const status = sideTabStatus(e);
  const { sessions, openingCwds, relaunching } = useRepoTerminalStore.getState();
  if (!latest.has(e.agentId) && !sessions[e.agentId] && openingCwds.length === 0 && relaunching.length === 0 && status === "exited") return;
  latest.set(e.agentId, { sessionId: e.sessionId, status });
  useRepoTerminalStore.setState((s) => {
    const session = s.sessions[e.agentId];
    if (!session || session.sessionId !== e.sessionId || session.status === status) return s;
    return { sessions: { ...s.sessions, [e.agentId]: { ...session, status } } };
  });
}

export function installRepoTerminalTracking(): () => void {
  return tauriApi.onSessionState((e) => { if (isRepoTerminalId(e.agentId)) applyRepoTerminalState(e); });
}

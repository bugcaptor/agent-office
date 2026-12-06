// 머신 셸(셸 도우미, 곁 탭). 캐릭터와 무관한 머신당 셸 세션 한 칸(`office-shell`)을 연다. 터미널 위
// 입력줄에 말로 시키면 LLM이 명령을 만들어 입력줄에 채운다(실행은 사람이 Enter). 웹 상태판 셸 탭이
// 같은 세션을 쓴다(`webDashControl`의 `machine-shell-open`). 탭·상태는 여기만 쥔다
// (appStore.sessions·recentAgentIds에 넣지 않는다).
import { create } from "zustand";
import { MACHINE_SHELL_ID, isMachineShellId } from "@shared/types";
import type { SessionStateEvent, SessionStatus } from "@shared/types";
import { t } from "../i18n";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { terminalRegistry } from "../terminal/TerminalRegistry";
import { closeSideTab, isLiveStatus as isLive, leaveSideTab, sideTabInitialSize, sideTabStatus } from "../terminal/sideTabs";

export interface MachineShellSession {
  agentId: string;
  sessionId: string;
  status: SessionStatus;
  openedAt: number;
  /** 늘 없다(홈에서 연다). 다른 곁 탭 세션과 모양을 맞춘다. */
  cwd?: string;
}
interface MachineShellState {
  /** agentId → 세션. 한 칸이지만 다른 곁 탭 스토어와 같은 모양으로 둔다. */
  sessions: Record<string, MachineShellSession>;
  order: string[];
  opening: boolean;
}
export const useMachineShellStore = create<MachineShellState>(() => ({ sessions: {}, order: [], opening: false }));

export { isMachineShellId };

/** 탭에 보일 제목. */
export function machineShellTitle(): string {
  return t("terminal:tab.machineShell");
}

function forget(agentId: string): void {
  terminalRegistry.destroy(agentId);
  latest.delete(agentId);
  useMachineShellStore.setState((s) => {
    const sessions = { ...s.sessions };
    delete sessions[agentId];
    return { sessions, order: s.order.filter((id) => id !== agentId) };
  });
}

/**
 * 머신 셸을 연다. 살아 있으면 그 탭을 그대로 쓰고, 끝났으면 새로 띄운다. `focus`면 그 탭으로 간다
 * (웹에서 연 것은 책상 앞 화면을 뺏지 않게 탭만 만든다). 실패하면 오류 코드를 돌려준다.
 */
export async function openMachineShell(options: { focus?: boolean } = {}): Promise<string | undefined> {
  const agentId = MACHINE_SHELL_ID;
  const show = () => { if (options.focus) useAppStore.getState().openTerminal(agentId); };
  const { sessions, opening } = useMachineShellStore.getState();
  if (opening) return "machine-shell-busy";
  if (isLive(sessions[agentId]?.status)) {
    show();
    return undefined;
  }
  useMachineShellStore.setState({ opening: true });
  const viewing = useAppStore.getState().activeTerminalAgentId === agentId;
  // 끝난 탭은 새 화면으로 다시 연다. 출력을 먼저 구독해 첫 화면을 놓치지 않는다.
  if (sessions[agentId]) forget(agentId);
  terminalRegistry.ensure(agentId);
  try {
    const result = await tauriApi.createSession(agentId, { agentName: machineShellTitle(), ...sideTabInitialSize() });
    const status = latest.get(agentId)?.sessionId === result.sessionId ? latest.get(agentId)!.status : sideTabStatus({ state: result.state });
    const session: MachineShellSession = { agentId, sessionId: result.sessionId, status, openedAt: Date.now() };
    useMachineShellStore.setState((s) => ({ sessions: { ...s.sessions, [agentId]: session }, order: [...s.order.filter((id) => id !== agentId), agentId] }));
    if (viewing) useAppStore.getState().openTerminal(agentId);
    show();
    return undefined;
  } catch (error) {
    terminalRegistry.destroy(agentId);
    leaveSideTab(agentId, []);
    return error instanceof Error ? error.message : String(error);
  } finally {
    useMachineShellStore.setState({ opening: false });
  }
}

/** 탭을 닫고 셸을 끝낸다. 사람이 쓰는 보통 셸이라 확인창 없이 닫는다. */
export async function closeMachineShell(agentId: string = MACHINE_SHELL_ID): Promise<void> {
  const { sessions, order } = useMachineShellStore.getState();
  const session = sessions[agentId];
  if (!session) {
    // 탭은 없는데 세션이 남아 있으면(앱이 다시 뜬 뒤 등) 세션만 버린다.
    try { await tauriApi.disposeSession(agentId); } catch (err) { console.warn("machine-shell: dispose failed", err); }
    return;
  }
  await closeSideTab(agentId, { order, live: isLive(session.status), forget, logTag: "machine-shell" });
}

/** 마지막 세션 상태(탭이 생기기 전에 온 것도). 열기 결과의 sessionId와 맞으면 그 상태로 시작한다. */
const latest = new Map<string, { sessionId: string; status: SessionStatus }>();
export function applyMachineShellState(e: SessionStateEvent): void {
  const status = sideTabStatus(e);
  const { sessions, opening } = useMachineShellStore.getState();
  if (!latest.has(e.agentId) && !sessions[e.agentId] && !opening && status === "exited") return;
  latest.set(e.agentId, { sessionId: e.sessionId, status });
  useMachineShellStore.setState((s) => {
    const session = s.sessions[e.agentId];
    if (!session || session.sessionId !== e.sessionId || session.status === status) return s;
    return { sessions: { ...s.sessions, [e.agentId]: { ...session, status } } };
  });
}

export function installMachineShellTracking(): () => void {
  return tauriApi.onSessionState((e) => { if (isMachineShellId(e.agentId)) applyMachineShellState(e); });
}

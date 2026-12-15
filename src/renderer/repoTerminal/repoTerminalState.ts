// 저장소 터미널(곁 탭)의 순수 상태 스토어와 제목·cwd 파생 함수.
// DOM/xterm(TerminalRegistry)을 끌어오지 않아 Node 환경 테스트(gitBranchWatcher 등)에서도 안전하게 import된다.
import { create } from "zustand";
import { isRepoTerminalId } from "@shared/types";
import type { RepoEntry, SessionStatus } from "@shared/types";

export interface RepoTerminalSession {
  agentId: string;
  sessionId: string;
  status: SessionStatus;
  cwd: string;
  /** 등록부 항목 id. 저장소 이름을 바꾸면 탭 제목도 따라간다. */
  repoId?: string;
  /** 기본 표시 이름(저장소 이름·폴더 이름). */
  label: string;
  /** 워크트리에서 열었을 때 표시할 브랜치·워크트리 이름. */
  worktreeLabel?: string;
  openedAt: number;
  /** 재시작 시 TerminalMount를 강제 리마운트해 새 xterm을 붙이기 위한 세대 번호. */
  epoch: number;
}

export interface RepoTerminalState {
  sessions: Record<string, RepoTerminalSession>;
  order: string[];
  /** 같은 폴더 중복 열기 방지용 진행 중 목록. */
  openingCwds: string[];
  /** 재시작 중인 탭 id 목록. */
  relaunching: string[];
  error: string | null;
}

export const useRepoTerminalStore = create<RepoTerminalState>(() => ({
  sessions: {},
  order: [],
  openingCwds: [],
  relaunching: [],
  error: null,
}));

export { isRepoTerminalId };

export function clearRepoTerminalError(): void {
  if (useRepoTerminalStore.getState().error !== null) {
    useRepoTerminalStore.setState({ error: null });
  }
}

/** 기본 표시 제목(중복 번호 전). 등록부 저장소면 최신 이름과 폴더 메모를 쓴다. */
export function baseRepoTerminalTitle(
  session: Pick<RepoTerminalSession, "repoId" | "label" | "worktreeLabel">,
  repos: readonly RepoEntry[],
): string {
  const entry = session.repoId ? repos.find((r) => r.id === session.repoId) : undefined;
  const base = entry ? [entry.name, entry.note].filter(Boolean).join(" — ") : session.label;
  return session.worktreeLabel ? `${base} ⎇ ${session.worktreeLabel}` : base;
}

/** 탭에 보일 제목. 같은 제목의 저장소 터미널이 둘 이상이면 `#1`, `#2`를 붙인다. */
export function repoTerminalTitle(
  session: RepoTerminalSession,
  order: readonly string[],
  sessions: Readonly<Record<string, RepoTerminalSession>>,
  repos: readonly RepoEntry[],
): string {
  const base = baseRepoTerminalTitle(session, repos);
  const same = order.filter((id) => {
    const s = sessions[id];
    return s && baseRepoTerminalTitle(s, repos) === base;
  });
  if (same.length <= 1) return base;
  const idx = same.indexOf(session.agentId);
  return idx >= 0 ? `${base} #${idx + 1}` : base;
}

/** 살아 있는 저장소 터미널의 중복 없는 cwd 목록(gitBranchWatcher용). */
export function liveRepoTerminalCwds(
  state: Pick<RepoTerminalState, "order" | "sessions"> = useRepoTerminalStore.getState(),
): string[] {
  const seen = new Set<string>();
  for (const id of state.order) {
    const s = state.sessions[id];
    if (s && (s.status === "starting" || s.status === "running") && s.cwd) seen.add(s.cwd);
  }
  return [...seen];
}

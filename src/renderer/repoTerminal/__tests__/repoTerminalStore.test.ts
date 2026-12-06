import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RepoEntry, SessionStateEvent } from "@shared/types";

const { api, registry, stateCbs } = vi.hoisted(() => ({
  api: { createSession: vi.fn(), disposeSession: vi.fn() },
  registry: { ensure: vi.fn(), destroy: vi.fn(), get: vi.fn(), has: vi.fn() },
  stateCbs: new Set<(e: SessionStateEvent) => void>(),
}));
vi.mock("../../ipc/tauriApi", () => ({
  tauriApi: {
    ...api,
    onSessionState: (cb: (e: SessionStateEvent) => void) => {
      stateCbs.add(cb);
      return () => stateCbs.delete(cb);
    },
  },
}));
vi.mock("../../terminal/TerminalRegistry", () => ({ terminalRegistry: registry }));

import { REPO_TERMINAL_PREFIX, isRepoTerminalId, isSideSessionId } from "@shared/types";
import { useAppStore } from "../../store/appStore";
import {
  closeRepoTerminal,
  installRepoTerminalTracking,
  liveRepoTerminalCwds,
  openRepoTerminal,
  relaunchRepoTerminal,
  repoTerminalTitle,
  useRepoTerminalStore,
} from "../repoTerminalStore";

const initialApp = useAppStore.getState();
let off: () => void;

function emit(e: Partial<SessionStateEvent> & { agentId: string }) {
  stateCbs.forEach((cb) => cb({ sessionId: "", state: "running", at: 1, ...e } as SessionStateEvent));
}

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  Object.values(registry).forEach((f) => f.mockReset());
  let n = 0;
  api.createSession.mockImplementation(async () => ({ sessionId: `sid-${++n}`, state: "running" }));
  api.disposeSession.mockResolvedValue(undefined);
  useAppStore.setState({ ...initialApp, activeTerminalAgentId: null, recentAgentIds: [] }, true);
  useRepoTerminalStore.setState({ sessions: {}, order: [], openingCwds: [], relaunching: [], error: null }, true);
  off = installRepoTerminalTracking();
});

afterEach(() => off());

describe("저장소 터미널 탭", () => {
  it("캐릭터·에이전트 없이 지정한 폴더에 곁 탭을 열고 바로 포커스한다", async () => {
    expect(await openRepoTerminal({ cwd: "/dev/alpha", label: "alpha", repoId: "r1" })).toBeUndefined();
    const { order, sessions } = useRepoTerminalStore.getState();
    expect(order).toHaveLength(1);
    const id = order[0];
    expect(id.startsWith(REPO_TERMINAL_PREFIX)).toBe(true);
    expect(isRepoTerminalId(id)).toBe(true);
    expect(isSideSessionId(id)).toBe(true);
    expect(api.createSession).toHaveBeenCalledWith(id, expect.objectContaining({ cwd: "/dev/alpha", agentName: "alpha" }));
    expect(registry.ensure).toHaveBeenCalledWith(id);
    expect(sessions[id]).toMatchObject({ cwd: "/dev/alpha", label: "alpha", repoId: "r1", status: "running", epoch: 0 });
    expect(useAppStore.getState().activeTerminalAgentId).toBe(id);
    // 캐릭터 탭 목록(recentAgentIds)에는 넣지 않는다.
    expect(useAppStore.getState().recentAgentIds).toEqual([]);
    expect(liveRepoTerminalCwds()).toEqual(["/dev/alpha"]);
  });

  it("같은 폴더에 살아 있는 탭이 있으면 새로 만들지 않고 그 탭으로 옮기고, forceNew면 새 탭을 연다", async () => {
    await openRepoTerminal({ cwd: "/dev/alpha", label: "alpha", repoId: "r1" });
    const firstId = useRepoTerminalStore.getState().order[0];
    useAppStore.getState().closeTerminal();

    expect(await openRepoTerminal({ cwd: "/dev/alpha", label: "alpha", repoId: "r1" })).toBeUndefined();
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().activeTerminalAgentId).toBe(firstId);

    expect(await openRepoTerminal({ cwd: "/dev/alpha", label: "alpha", repoId: "r1", forceNew: true })).toBeUndefined();
    expect(api.createSession).toHaveBeenCalledTimes(2);
    const { order, sessions } = useRepoTerminalStore.getState();
    expect(order).toHaveLength(2);
    expect(repoTerminalTitle(sessions[order[0]], order, sessions, [])).toBe("alpha #1");
    expect(repoTerminalTitle(sessions[order[1]], order, sessions, [])).toBe("alpha #2");
  });

  it("저장소 이름이 바뀌면 탭 제목도 등록부 최신 이름을 따른다", async () => {
    await openRepoTerminal({ cwd: "/dev/alpha", label: "alpha", repoId: "r1", worktreeLabel: "feat" });
    const { order, sessions } = useRepoTerminalStore.getState();
    const renamed: RepoEntry[] = [{ id: "r1", key: "local:r1", name: "alpha-v2", path: "/dev/alpha", kind: "local", order: 0 }];
    expect(repoTerminalTitle(sessions[order[0]], order, sessions, renamed)).toBe("alpha-v2 ⎇ feat");
  });

  it("종료된 탭이 있는 폴더를 다시 열면 그 탭을 같은 자리에서 재시작한다", async () => {
    await openRepoTerminal({ cwd: "/dev/alpha", label: "alpha" });
    const id = useRepoTerminalStore.getState().order[0];
    emit({ agentId: id, sessionId: "sid-1", state: "exited" });
    expect(useRepoTerminalStore.getState().sessions[id].status).toBe("exited");
    expect(liveRepoTerminalCwds()).toEqual([]);

    expect(await openRepoTerminal({ cwd: "/dev/alpha", label: "alpha" })).toBeUndefined();
    expect(useRepoTerminalStore.getState().order).toEqual([id]);
    expect(useRepoTerminalStore.getState().sessions[id]).toMatchObject({ sessionId: "sid-2", status: "running", epoch: 1 });
  });

  it("살아 있는 탭을 재시작하면 replaceSessionId로 교체하고 epoch를 올린다", async () => {
    await openRepoTerminal({ cwd: "/dev/alpha", label: "alpha" });
    const id = useRepoTerminalStore.getState().order[0];
    expect(await relaunchRepoTerminal(id)).toBeUndefined();
    expect(api.createSession).toHaveBeenLastCalledWith(id, expect.objectContaining({ cwd: "/dev/alpha", replaceSessionId: "sid-1" }));
    // 교체 전 옛 세션의 exited 이벤트는 새 세션 상태를 덮지 않는다.
    emit({ agentId: id, sessionId: "sid-1", state: "exited" });
    expect(useRepoTerminalStore.getState().sessions[id]).toMatchObject({ sessionId: "sid-2", status: "running", epoch: 1 });
  });

  it("열기에 실패하면 탭을 남기지 않고 오류를 기록한다", async () => {
    api.createSession.mockRejectedValueOnce(new Error("no such directory"));
    expect(await openRepoTerminal({ cwd: "/dev/missing", label: "missing" })).toBe("no such directory");
    expect(useRepoTerminalStore.getState().order).toEqual([]);
    expect(useRepoTerminalStore.getState().error).toBe("no such directory");
    expect(registry.destroy).toHaveBeenCalledTimes(1);
  });

  it("닫으면 세션을 버리고 탭을 없앤다", async () => {
    await openRepoTerminal({ cwd: "/dev/alpha", label: "alpha" });
    const id = useRepoTerminalStore.getState().order[0];
    await closeRepoTerminal(id);
    expect(api.disposeSession).toHaveBeenCalledWith(id);
    expect(useRepoTerminalStore.getState().order).toEqual([]);
    expect(useAppStore.getState().activeTerminalAgentId).toBeNull();
  });
});

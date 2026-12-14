// src/renderer/__tests__/bootstrap.test.ts
//
// TDD for `bootApp`'s boot sequence,
// integration-level over the real store/`installSessionBridge`/
// `installPersistence` (only `tauriApi` is mocked, same convention as
// `ipc/__tests__/sessionBridge.test.ts` and `store/__tests__/persist.test.ts`).
//
// Coverage:
// - `loadState`'s result reaches the store via `hydrate` before `bootApp`
//   resolves.
// - The session bridge is live afterwards: an incoming notification updates
//   the store and syncs the badge.
// - Persistence is live afterwards: an agent-profile change (post-boot)
//   queues a debounced `saveState`, and it is NOT fired by the hydrate call
//   itself (persistence installed after hydrate, per the ordering comment).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationEvent, PersistedState } from "@shared/types";

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    createSession: vi.fn(),
    disposeSession: vi.fn(),
    writeInput: vi.fn(),
    resize: vi.fn(),
    clearNotifications: vi.fn(),
    listNotifications: vi.fn(),
    loadState: vi.fn(),
    loadWorkItems: vi.fn().mockResolvedValue([]),
    saveWorkItems: vi.fn().mockResolvedValue(undefined),
    loadSessionSummaries: vi.fn().mockResolvedValue([]),
    appendSessionSummaries: vi.fn().mockResolvedValue(undefined),
    saveState: vi.fn(),
    setBadgeCount: vi.fn(),
    getAppSettings: vi.fn(),
    setAppSettings: vi.fn(),
    setKeepAwake: vi.fn(),
    webDashStatus: vi.fn().mockResolvedValue({ config: { enabled: false, bind: "tailnet", port: 7788, images: true, features: { shell: true, files: true, asks: true }, tailnetOwnerOnly: true }, running: false, urls: [], clients: 0, devices: [], pending: [] }),
    webDashPublishLabels: vi.fn().mockResolvedValue(undefined),
    linkStatus: vi.fn().mockResolvedValue({ config: { mode: "off", hostAddress: "" }, protocol: 1, appVersion: "0.0.0", machineId: "m" }),
    linkRemote: vi.fn().mockResolvedValue({ machines: [] }),
    onData: vi.fn(),
    onSessionState: vi.fn(() => vi.fn()),
    onNotification: vi.fn(),
    onNotificationCleared: vi.fn(() => vi.fn()),
    onActivity: vi.fn(() => vi.fn()),
    onTurnUsage: vi.fn(() => vi.fn()),
    onAgentCli: vi.fn(() => vi.fn()),
    getAgentClis: vi.fn(() => Promise.resolve([])),
    onLinkDiscussionSession: vi.fn(() => vi.fn()),
    onLinkTask: vi.fn(() => vi.fn()),
    linkTaskStates: vi.fn(async () => []),
    onAppSettingsChanged: vi.fn(() => vi.fn()),
    onTalkMessage: vi.fn(() => vi.fn()),
    appendSessionTurn: vi.fn(),
    loadSessionTurns: vi.fn(),
    handoffSupported: vi.fn(),
    handoffSessions: vi.fn(),
    adoptDetachedSessions: vi.fn(),
    automationStatus: vi.fn().mockResolvedValue({ agents: {} }),
    automationStart: vi.fn(),
    automationStop: vi.fn(),
    automationDecide: vi.fn(),
    // 이 달의 우수사원(#89) 부팅 시 자동 확정(fire-and-forget) — 스텁을 둬서
    // 실패 경고로 테스트 출력이 지저분해지지 않게 한다.
    loadAwards: vi.fn(),
    finalizeAward: vi.fn(),
    loadSessionEvents: vi.fn(),
    // 라벨 브랜치 폴링(installGitBranchWatcher) — 부팅 직후 라이브 탭이 없으면
    // 호출되지 않지만, 스텁을 둬서 배선이 실수로 늘어도 조용히 죽지 않게 한다.
    workdirGitBranch: vi.fn().mockResolvedValue({ isRepo: false, branch: null }),
  },
}));

vi.mock("../ipc/tauriApi", () => ({ tauriApi: mockApi }));

// `TerminalRegistry`는 실제 xterm(DOM 필요)을 구성한다 — node 환경인 이 테스트
// 파일에서는 `installSoundManager`와 같은 이유로 목으로 대체하고, 입양 시드가
// `markAdopted`를 호출하는지만 배선으로 검증한다.
const markAdopted = vi.fn();
const serializeAll = vi.fn(() => ({}) as Record<string, string>);
vi.mock("../terminal/TerminalRegistry", () => ({
  terminalRegistry: {
    markAdopted: (...args: unknown[]) => markAdopted(...args),
    serializeAll: () => serializeAll(),
    // 30초 업로더는 flush 후 직렬화하는 async 경로를 쓴다 — 목은 동일한
    // serializeAll 스텁을 Promise로 감싸 돌려준다.
    flushAndSerializeAll: () => Promise.resolve(serializeAll()),
    // #49: 업로더는 스냅샷과 함께 렌더러 누적 바이트를 실어 보낸다.
  },
}));

// `installQuitGuard` (Task: quit confirmation gate) talks to
// `@tauri-apps/api/window` directly, not through `tauriApi` — mock it at
// this boundary the same way `tauriApi.test.ts` mocks `@tauri-apps/api/core`
// and `@tauri-apps/api/event`, so bootApp doesn't hit the real (absent)
// Tauri runtime in tests.
const mockOnCloseRequested = vi.fn(() => Promise.resolve(vi.fn()));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onCloseRequested: mockOnCloseRequested }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(vi.fn())),
}));

// `installSoundManager`는 장식 기능 — node 테스트 환경엔 AudioContext가
// 없어 목 없이도 통과하지만(backend가 null → no-op teardown), 의도를
// 명시하기 위해 목을 건다.
vi.mock("../sound/soundManager", () => ({ installSoundManager: () => () => {} }));

import { useAppStore } from "../store/appStore";
import { bootApp } from "../bootstrap";
import { retryProfileLoad, useProfileLoadStore } from "../store/profileLoad";

const initialState = useAppStore.getState();

function mkPersisted(): PersistedState {
  return {
    agents: [
      {
        id: "a1",
        name: "Loaded Agent",
        role: "backend",
        seed: "seed-a1",
        createdAt: Date.now(),
        deskIndex: 0,
      },
    ],
    version: 1,
  };
}

function mkNotifEvent(overrides: Partial<NotificationEvent> = {}): NotificationEvent {
  return {
    id: "n1",
    sessionId: "s1",
    agentId: "a1",
    source: "bell",
    message: "hello",
    dedupKey: "dedup-1",
    at: Date.now(),
    ...overrides,
  };
}

let capturedOnNotification: ((e: NotificationEvent) => void) | undefined;
let teardown: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  useAppStore.setState(initialState, true);
  useProfileLoadStore.setState({ error: null, retrying: false });
  Object.values(mockApi).forEach((fn) => fn.mockClear());
  mockApi.loadState.mockResolvedValue(mkPersisted());
  mockApi.getAppSettings.mockResolvedValue({
    settings: {
      version: 1,
      language: "system",
      summarizerEnabled: false,
      summaryProvider: "claude",
      summaryModels: {
        claude: { light: "", heavy: "", command: "" },
        codex: { light: "", heavy: "", command: "" },
        agy: { light: "", heavy: "", command: "" },
        gemini: { light: "", heavy: "", command: "" },
        opencode: { light: "", heavy: "", command: "" },
        openrouter: { light: "", heavy: "", command: "" },
      },
      diaryEnabled: false,
      observerEnabled: false,
      typingSoundEnabled: true,
      notifySoundEnabled: true,
      soundVolume: 0.5,
    },
    firstRun: false,
  });
  mockApi.loadSessionTurns.mockResolvedValue([]);
  mockApi.handoffSupported.mockResolvedValue(false);
  mockApi.handoffSessions.mockResolvedValue(0);
  mockApi.adoptDetachedSessions.mockResolvedValue([]);
  mockApi.loadAwards.mockResolvedValue({ version: 1, awards: [] });
  mockApi.finalizeAward.mockResolvedValue({ version: 1, awards: [] });
  mockApi.loadSessionEvents.mockResolvedValue([]);
  markAdopted.mockClear();
  serializeAll.mockClear();
  serializeAll.mockReturnValue({});
  mockApi.onNotification.mockImplementation((cb: (e: NotificationEvent) => void) => {
    capturedOnNotification = cb;
    return vi.fn();
  });
});

afterEach(() => {
  teardown?.();
  vi.useRealTimers();
});

describe("bootApp", () => {
  it("hydrates the store from loadState before resolving", async () => {
    teardown = await bootApp();

    const st = useAppStore.getState();
    expect(st.agentOrder).toEqual(["a1"]);
    expect(st.agents.a1.name).toBe("Loaded Agent");
  });

  it("does not queue a save just from the initial hydrate", async () => {
    teardown = await bootApp();

    await vi.advanceTimersByTimeAsync(1000);

    expect(mockApi.saveState).not.toHaveBeenCalled();
  });

  it("getAppSettings 결과를 부팅 전에 스토어에 반영한다", async () => {
    mockApi.getAppSettings.mockResolvedValue({
      settings: {
        version: 1,
        language: "system",
        summarizerEnabled: true,
        summaryProvider: "codex",
        summaryModels: {
          claude: { light: "", heavy: "", command: "" },
          codex: { light: "", heavy: "", command: "" },
          agy: { light: "", heavy: "", command: "" },
          gemini: { light: "", heavy: "", command: "" },
          opencode: { light: "", heavy: "", command: "" },
          openrouter: { light: "", heavy: "", command: "" },
        },
        diaryEnabled: false,
        observerEnabled: false,
        typingSoundEnabled: true,
        notifySoundEnabled: true,
        soundVolume: 0.5,
      },
      firstRun: true,
    });

    teardown = await bootApp();

    const s = useAppStore.getState();
    expect(s.appSettings).toEqual({
      version: 1,
      language: "system",
      summarizerEnabled: true,
      summaryProvider: "codex",
      summaryModels: {
        claude: { light: "", heavy: "", command: "" },
        codex: { light: "", heavy: "", command: "" },
        agy: { light: "", heavy: "", command: "" },
        gemini: { light: "", heavy: "", command: "" },
        opencode: { light: "", heavy: "", command: "" },
        openrouter: { light: "", heavy: "", command: "" },
      },
      diaryEnabled: false,
      observerEnabled: false,
      typingSoundEnabled: true,
      notifySoundEnabled: true,
      soundVolume: 0.5,
    });
    expect(s.settingsFirstRun).toBe(true);
  });

  it("getAppSettings가 실패해도 부팅은 계속되고 기본값(전부 OFF)이 유지된다", async () => {
    mockApi.getAppSettings.mockRejectedValue(new Error("backend not ready"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    teardown = await bootApp();

    const s = useAppStore.getState();
    expect(s.appSettings).toEqual({
      version: 1,
      language: "system",
      summarizerEnabled: false,
      summaryProvider: "claude",
      summaryModels: {
        claude: { light: "", heavy: "", command: "" },
        codex: { light: "", heavy: "", command: "" },
        agy: { light: "", heavy: "", command: "" },
        gemini: { light: "", heavy: "", command: "" },
        opencode: { light: "", heavy: "", command: "" },
        openrouter: { light: "", heavy: "", command: "" },
      },
      diaryEnabled: false,
      observerEnabled: false,
      typingSoundEnabled: true,
      notifySoundEnabled: true,
      soundVolume: 0.5,
      externalTerminal: "terminal",
      externalEditor: "system",
      workdirViewer: "builtin",
      folderEditor: "vscode",
      attentionHoldMs: 5000,
      gitStatusEnabled: true,
      workdirShowIgnored: false,
      fileIndexBackend: "walker",
      cliEnabled: false,
      cliAutoRunEnabled: false,
      keepAwakeEnabled: false,
      sessionLogEnabled: true,
      runRecipesEnabled: false,
      repoMemoEnabled: true,
      characterProposalEnabled: true,
      workWorktreeDefault: true,
      worktreeSweepMode: "ask",
      worktreeSweepMinutes: 30,
      towerIdlePauseMinutes: 5,
      mascotEnabled: false,
      mascotLightsMode: "off",
      mascotLightsVertical: false,
      mascotLightsProjects: [],
      mascotLightsFace: "sprite",
      mascotLightsLabel: "auto",
      mascotSpeechEnabled: true,
      usageFloatEnabled: true,
      sessionCostEnabled: true,
      agentShortcuts: {},
      notifyJumpShortcut: "",
      repoStartShortcut: "",
      updateCheckEnabled: true,
      skippedUpdateVersion: "",
    });
    expect(s.settingsFirstRun).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      "bootstrap: app settings load failed, continuing with defaults (all off)",
      expect.any(Error)
    );

    warn.mockRestore();
  });

  it("installs a live session bridge (notification -> store + badge sync)", async () => {
    teardown = await bootApp();

    capturedOnNotification?.(mkNotifEvent({ agentId: "a1" }));

    expect(useAppStore.getState().notifications).toHaveLength(1);
    expect(mockApi.setBadgeCount).toHaveBeenCalledWith(1);
  });

  it("installs live persistence (post-boot agent change debounces a save)", async () => {
    teardown = await bootApp();

    useAppStore.getState().addAgent({
      id: "a2",
      name: "New Agent",
      role: "eng",
      seed: "seed-a2",
      createdAt: Date.now(),
      deskIndex: 1,
    });

    expect(mockApi.saveState).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(mockApi.saveState).toHaveBeenCalledTimes(1);
  });

  it("continues booting read-only with empty state when loadState rejects (no half-boot, no overwrite)", async () => {
    mockApi.loadState.mockRejectedValue(new Error("backend not ready"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    // Must resolve, not reject — main.tsx calls `void bootApp()`, so a throw
    // here would be an unhandled rejection and would skip bridge/persistence.
    teardown = await bootApp();

    // Hydrated with the empty fallback.
    const st = useAppStore.getState();
    expect(st.agentOrder).toEqual([]);
    expect(st.agents).toEqual({});
    expect(warn).toHaveBeenCalledWith(
      "bootApp: loadState failed, continuing with empty read-only state",
      expect.any(Error)
    );

    // Session bridge still installed: notification -> store + badge.
    useAppStore.getState().addAgent({
      id: "a1",
      name: "Agent",
      role: "eng",
      seed: "seed-a1",
      createdAt: Date.now(),
      deskIndex: 0,
    });
    capturedOnNotification?.(mkNotifEvent({ agentId: "a1" }));
    expect(useAppStore.getState().notifications).toHaveLength(1);
    expect(mockApi.setBadgeCount).toHaveBeenCalledWith(1);

    // 수정 F2: 읽지 못한 profiles.json을 빈 목록으로 덮어쓰지 않는다 —
    // 저장과 세션 입양(Kill 위험)을 모두 건너뛰고 오류를 남긴다.
    expect(useProfileLoadStore.getState().error).toContain("backend not ready");
    await vi.advanceTimersByTimeAsync(500);
    expect(mockApi.saveState).not.toHaveBeenCalled();
    expect(mockApi.adoptDetachedSessions).not.toHaveBeenCalled();

    // 재시도 성공: 실제 프로필로 hydrate하고, 저장·입양이 다시 열린다.
    mockApi.loadState.mockResolvedValue(mkPersisted());
    expect(await retryProfileLoad()).toBe(true);
    expect(useProfileLoadStore.getState().error).toBeNull();
    expect(useAppStore.getState().agentOrder).toContain("a1");
    expect(mockApi.adoptDetachedSessions).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(mockApi.saveState).toHaveBeenCalledTimes(1);

    warn.mockRestore();
  });
});

describe("session-handoff adoption (bootApp)", () => {
  it("seeds an adopted session's status/size and marks it for a terminal redraw nudge", async () => {
    mockApi.adoptDetachedSessions.mockResolvedValue([
      { agentId: "a1", sessionId: "s-old", rows: 40, cols: 120 },
    ]);

    teardown = await bootApp();

    const session = useAppStore.getState().sessions.a1;
    expect(session.status).toBe("running");
    expect(session.cols).toBe(120);
    expect(session.rows).toBe(40);
    expect(markAdopted).toHaveBeenCalledWith(["a1"]);

    // 세션 사용량(리뷰 C): 입양 폴백도 noteUsageSession을 불러
    // session-state 이벤트가 유실/지연돼도 사용량 스팬이 죽지 않는다.
    expect(useAppStore.getState().sessionUsage.a1?.sessionId).toBe("s-old");
  });

  it("does not touch the store or mark anything when adoptDetachedSessions resolves empty (default/unsupported)", async () => {
    teardown = await bootApp();

    // mkPersisted's a1 keeps its post-hydrate idle status untouched.
    expect(useAppStore.getState().sessions.a1.status).toBe("idle");
    expect(markAdopted).not.toHaveBeenCalled();
  });

  it("seeds every returned session when multiple sessions are adopted", async () => {
    mockApi.loadState.mockResolvedValue({
      agents: [
        { id: "a1", name: "A1", role: "", seed: "s1", createdAt: 0, deskIndex: 0 },
        { id: "a2", name: "A2", role: "", seed: "s2", createdAt: 0, deskIndex: 1 },
      ],
      version: 1,
    });
    mockApi.adoptDetachedSessions.mockResolvedValue([
      { agentId: "a1", sessionId: "s-old-1", rows: 24, cols: 80 },
      { agentId: "a2", sessionId: "s-old-2", rows: 30, cols: 100 },
    ]);

    teardown = await bootApp();

    expect(useAppStore.getState().sessions.a1.status).toBe("running");
    expect(useAppStore.getState().sessions.a2.status).toBe("running");
    expect(markAdopted).toHaveBeenCalledWith(["a1", "a2"]);
  });

  it("continues booting (no half-boot) when adoptDetachedSessions rejects", async () => {
    mockApi.adoptDetachedSessions.mockRejectedValue(new Error("no sessiond socket"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    teardown = await bootApp();

    expect(useAppStore.getState().agentOrder).toEqual(["a1"]); // hydrate still ran
    expect(markAdopted).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      "bootstrap: session adoption failed, continuing without prior sessions",
      expect.any(Error)
    );

    // Rest of boot still live (bridge + persistence).
    capturedOnNotification?.(mkNotifEvent({ agentId: "a1" }));
    expect(useAppStore.getState().notifications).toHaveLength(1);

    warn.mockRestore();
  });
});


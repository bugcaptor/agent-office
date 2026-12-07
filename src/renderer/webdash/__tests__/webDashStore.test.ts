import { afterEach, expect, it, vi } from "vitest";
import type { AgentProfile } from "@shared/types";

const { api } = vi.hoisted(() => ({
  api: {
    webDashStatus: vi.fn().mockResolvedValue({ running: true }),
    webDashPublishLabels: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));

import { useAppStore } from "../../store/appStore";
import { addTurn, emptyTotals } from "../../usage/sessionCost";
import { installWebDash, useWebDashStore } from "../webDashStore";

const initialApp = useAppStore.getState();
const agent: AgentProfile = { id: "a", name: "Ada", role: "dev", seed: "s", createdAt: 1, deskIndex: 0 };

afterEach(() => {
  useAppStore.setState(initialApp, true);
  useWebDashStore.setState({ status: null });
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("비용을 숨겨도 현재 세션의 모델을 발행하고 새 관측과 세션 전환을 반영한다", async () => {
  vi.useFakeTimers();
  useAppStore.setState({
    agents: { a: agent },
    appSettings: { ...initialApp.appSettings, sessionCostEnabled: false },
  });
  const store = useAppStore.getState();
  store.noteUsageSession("a", "s1");
  store.setSessionUsageSeed({ at: 1, bySession: { s1: addTurn(emptyTotals(), { model: "claude-sonnet-4-6", input: 100 }) } });
  const off = installWebDash();
  try {
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.webDashPublishLabels).toHaveBeenLastCalledWith({ a: { model: { sessionId: "s1", name: "claude-sonnet-4-6" } } });

    store.applyTurnUsage({ agentId: "a", sessionId: "s1", at: 2, partial: true, tokens: { model: "claude-opus-4-6", input: 20 } });
    useAppStore.setState({ appSettings: { ...initialApp.appSettings, sessionCostEnabled: true } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.webDashPublishLabels).toHaveBeenLastCalledWith({ a: {
      model: { sessionId: "s1", name: "claude-opus-4-6" },
      usage: expect.objectContaining({ sessionId: "s1", turns: 1 }),
    } });

    store.noteUsageSession("a", "s2");
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.webDashPublishLabels).toHaveBeenLastCalledWith({});
  } finally {
    off();
  }
});

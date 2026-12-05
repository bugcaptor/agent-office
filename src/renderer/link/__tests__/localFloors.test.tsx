// @vitest-environment jsdom
//
// 층 탭(`RemoteFloorBar`)과 다른 머신 층 나누기(`localFloors.ts`). 이 머신은 층을 나누지 않고(저장소 타워) 탭 하나에
// 작업·대기 수를 보인다. 다른 머신은 붙은 스냅숏을 따라 층을 나눈다.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { useAppStore } from "../../store/appStore";
import { installLocalFloors, resetLocalFloors, showAgentFloor, useLocalFloors } from "../localFloors";
import { selectFloor, setRemoteOffice, useRemoteFloors } from "../remoteFloors";
import { RemoteFloorBar } from "../RemoteFloorBar";
import { clearActiveTower, setActiveTower } from "../../tower/towerFocus";
import type { TowerHandle } from "../../office/tower/mountTower";
import type { AgentProfile, SessionStatus } from "@shared/types";

const initial = useAppStore.getState();

const agent = (id: string, extra: Partial<AgentProfile> = {}): AgentProfile =>
  ({ id, name: id.toUpperCase(), role: "", seed: id, createdAt: 0, ...extra }) as AgentProfile;

/** n명 중 앞의 running명은 에이전트 CLI가 떠 있다(책상 기준). */
function setOffice(n: number, running: number, opts: { pending?: string[] } = {}) {
  const ids = Array.from({ length: n }, (_, i) => `c${String(i).padStart(2, "0")}`);
  const agents = Object.fromEntries(ids.map((id) => [id, agent(id)]));
  const sessions = Object.fromEntries(ids.slice(0, running).map((id) => [id, { status: "running" as SessionStatus }]));
  const agentClis = Object.fromEntries(ids.slice(0, running).map((id) => [id, "claude"]));
  const notifications = (opts.pending ?? []).map((agentId, i) => ({ id: `n${i}`, agentId }));
  useAppStore.setState({ agentOrder: ids, agents, sessions, agentClis, notifications, scene: "office" } as never);
}

let off: (() => void) | undefined;

beforeEach(() => {
  useAppStore.setState(initial, true);
  resetLocalFloors();
  useRemoteFloors.setState({ office: { machines: [] }, floor: null, chat: null, hover: null, imagesRev: 0 });
  off = installLocalFloors();
});

afterEach(() => {
  off?.();
  cleanup();
});

describe("RemoteFloorBar: 이 머신 층", () => {
  it("층이 하나이고 붙은 머신이 없으면 그리지 않는다", () => {
    setOffice(3, 1);
    const { container } = render(<RemoteFloorBar />);
    expect(container.innerHTML).toBe("");
  });

  it("활성이 책상보다 많아도 이 머신은 탭 하나다(저장소 타워)", () => {
    setOffice(12, 10);
    setRemoteOffice({ machines: [{ deviceId: "dev-b", name: "B", online: true, characters: [] }] } as never);
    render(<RemoteFloorBar />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent?.replace(/작업 \d+/, "").trim())).toEqual(["이 머신", "B"]);
    expect(tabs[0].textContent).toMatch(/작업 10/);
  });
});

describe("showAgentFloor: 씬 밖에서 고른 캐릭터의 층으로", () => {
  it("이 머신 캐릭터면 이 머신(타워)으로 간다", () => {
    setOffice(12, 10);
    selectFloor("dev-b");
    showAgentFloor("c11");
    expect(useRemoteFloors.getState().floor).toBeNull();
  });

  it("이 머신 캐릭터면 타워 카메라를 그 캐릭터로(타워가 아직 없으면 붙는 대로)", () => {
    setOffice(12, 10);
    const handle = { focusAgent: vi.fn() } as unknown as TowerHandle;
    showAgentFloor("c03");
    setActiveTower(handle);
    expect(handle.focusAgent).toHaveBeenCalledWith("c03");
    showAgentFloor("c04");
    expect(handle.focusAgent).toHaveBeenLastCalledWith("c04");
    clearActiveTower(handle);
    showAgentFloor("dev-b:x");
    expect(handle.focusAgent).toHaveBeenCalledTimes(2);
  });

  it("다른 머신 캐릭터면 그 머신 층, 모르는 캐릭터면 그대로", () => {
    setOffice(4, 1);
    setRemoteOffice({ machines: [{ deviceId: "dev-b", name: "B", online: true, characters: [{ id: "dev-b:x", name: "X", role: "", cwd: "", needsHuman: false }] }] } as never);
    showAgentFloor("dev-b:x");
    expect(useRemoteFloors.getState().floor).toBe("dev-b");
    showAgentFloor("nobody");
    expect(useRemoteFloors.getState().floor).toBe("dev-b");
    showAgentFloor("c00");
    expect(useRemoteFloors.getState().floor).toBeNull();
  });
});

describe("RemoteFloorBar: 답 대기 강조", () => {
  it("층이 하나여도 붙은 머신이 있으면 이 머신 탭에 배지를 달고, 다른 머신을 보는 동안 답 대기를 강조한다", () => {
    setOffice(3, 2, { pending: ["c00"] });
    setRemoteOffice({ machines: [{ deviceId: "dev-b", name: "B", online: true, characters: [{ id: "dev-b:x", name: "X", role: "", cwd: "", sessionState: "running", needsHuman: false }] }] } as never);
    selectFloor("dev-b");
    render(<RemoteFloorBar />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["이 머신작업 1답 대기 1", "B작업 1"]);
    expect(tabs[0].className).toContain("alert");
    expect(tabs[1].className).not.toContain("alert");
  });
});

describe("다른 머신 층 나누기", () => {
  /** 기기 dev-c: n명 중 앞의 running명이 일하고, pending 번호는 답을 기다린다. */
  const machine = (n: number, running: number, opts: { pending?: number[]; online?: boolean } = {}) => ({
    machines: [
      {
        deviceId: "dev-c",
        name: "C",
        online: opts.online ?? true,
        characters: Array.from({ length: n }, (_, i) => ({
          id: `dev-c:r${String(i).padStart(2, "0")}`,
          agentId: `r${i}`,
          name: `R${i}`,
          role: "",
          sessionState: i < running ? "running" : "exited",
          needsHuman: opts.pending?.includes(i) ?? false,
        })),
      },
    ],
  }) as never;

  it("활성이 책상보다 많으면 그 머신도 1층·2층으로 나누고 층마다 작업·대기를 센다", () => {
    setOffice(2, 0);
    setRemoteOffice(machine(12, 10, { pending: [0] }));
    const split = useLocalFloors.getState().remote["dev-c"];
    expect(split.count).toBe(2);
    const total = split.summaries.reduce((n, x) => ({ working: n.working + x.working, waiting: n.waiting + x.waiting }), { working: 0, waiting: 0 });
    expect(total).toEqual({ working: 9, waiting: 1 });
    // 층마다 활성은 책상(8)을 넘지 않는다.
    for (const f of [1, 2]) {
      const active = [...split.floorOf].filter(([id, n]) => n === f && Number(id.slice(-2)) < 10).length;
      expect(active).toBeLessThanOrEqual(8);
    }
  });

  it("같은 스냅숏이 다시 와도 층 배정이 그대로다(같은 참조)", () => {
    setOffice(2, 0);
    setRemoteOffice(machine(12, 10));
    const before = useLocalFloors.getState().remote;
    setRemoteOffice(machine(12, 10));
    expect(useLocalFloors.getState().remote).toBe(before);
  });

  it("층 탭에 그 머신 1층·2층을 두고, 누르면 그 층 키로 가며, 층이 줄면 그 머신 1층으로 돌아온다", () => {
    setOffice(2, 0);
    setRemoteOffice(machine(12, 10));
    render(<RemoteFloorBar />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent?.replace(/작업 \d+|답 대기 \d+/g, "").trim())).toEqual(["이 머신", "C 1층", "2층"]);
    fireEvent.click(tabs[2]);
    expect(useRemoteFloors.getState().floor).toBe("dev-c#2");
    setRemoteOffice(machine(12, 4));
    expect(useLocalFloors.getState().remote["dev-c"].count).toBe(1);
    expect(useRemoteFloors.getState().floor).toBe("dev-c");
  });

  it("다른 머신 위층 캐릭터를 씬 밖에서 고르면 그 머신의 그 층으로 간다", () => {
    setOffice(2, 0);
    setRemoteOffice(machine(12, 10));
    const upper = [...useLocalFloors.getState().remote["dev-c"].floorOf].find(([, f]) => f === 2)![0];
    showAgentFloor(upper);
    expect(useRemoteFloors.getState().floor).toBe("dev-c#2");
  });

  it("보던 머신이 해제되면 이 머신으로 돌아온다(위층을 보고 있었어도)", () => {
    setOffice(2, 0);
    setRemoteOffice(machine(12, 10));
    selectFloor("dev-c#2");
    setRemoteOffice({ machines: [] });
    expect(useRemoteFloors.getState().floor).toBeNull();
    expect(useLocalFloors.getState().remote).toEqual({});
  });
});

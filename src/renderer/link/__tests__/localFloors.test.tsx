// @vitest-environment jsdom
//
// 건물 고르기(`RemoteFloorBar`)와 씬 밖에서 고른 캐릭터의 건물로(`localFloors.showAgentFloor`). 건물 하나가 머신 하나다
// (이 머신 건물 + 연동 머신 옆 건물). 탭마다 작업·대기 수를 보인다.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { useAppStore } from "../../store/appStore";
import { showAgentFloor } from "../localFloors";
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

beforeEach(() => {
  useAppStore.setState(initial, true);
  useRemoteFloors.setState({ office: { machines: [] }, floor: null, chat: null, hover: null, imagesRev: 0 });
});

afterEach(() => {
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

  it("다른 머신 캐릭터도 그 건물로 가서 타워 카메라를 그 캐릭터로", () => {
    setOffice(2, 0);
    setRemoteOffice({ machines: [{ deviceId: "dev-b", name: "B", online: true, characters: [{ id: "dev-b:x", name: "X", role: "", cwd: "", needsHuman: false }] }] } as never);
    const handle = { focusAgent: vi.fn() } as unknown as TowerHandle;
    setActiveTower(handle);
    showAgentFloor("dev-b:x");
    expect(useRemoteFloors.getState().floor).toBe("dev-b");
    expect(handle.focusAgent).toHaveBeenLastCalledWith("dev-b:x");
    clearActiveTower(handle);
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

describe("RemoteFloorBar: 건물 고르기", () => {
  it("머신마다 탭 하나, 누르면 그 건물로, 끊긴 머신은 배지 없이 흐리게", () => {
    setOffice(1, 0);
    setRemoteOffice({ machines: [
      { deviceId: "dev-b", name: "B", online: true, characters: [{ id: "dev-b:x", name: "X", role: "", cwd: "", liveCli: "claude", needsHuman: false }], repos: [] },
      { deviceId: "dev-c", name: "C", online: false, characters: [{ id: "dev-c:y", name: "Y", role: "", cwd: "", needsHuman: true }], repos: [] },
    ] } as never);
    render(<RemoteFloorBar />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.getAttribute("data-floor"))).toEqual(["local", "dev-b", "dev-c"]);
    expect(tabs[1].textContent).toMatch(/작업 1/);
    expect(tabs[2].className).toContain("offline");
    expect(tabs[2].textContent).toBe("C");
    fireEvent.click(tabs[1]);
    expect(useRemoteFloors.getState().floor).toBe("dev-b");
    fireEvent.click(screen.getAllByRole("tab")[0]);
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

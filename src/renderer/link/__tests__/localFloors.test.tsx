// @vitest-environment jsdom
//
// 이 머신 층 나누기 상태(`localFloors.ts`)와 층 탭(`RemoteFloorBar`): 앱 스토어를 따라 층을 다시 나누고, 보던 층이
// 사라지면 1층으로 돌아오며, 나뉜 층마다 작업·대기 수를 탭에 보인다.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { useAppStore } from "../../store/appStore";
import { installLocalFloors, resetLocalFloors, useLocalFloors } from "../localFloors";
import { selectFloor, setRemoteOffice, useRemoteFloors } from "../remoteFloors";
import { RemoteFloorBar } from "../RemoteFloorBar";
import type { AgentProfile, SessionStatus } from "@shared/types";

const initial = useAppStore.getState();

const agent = (id: string, extra: Partial<AgentProfile> = {}): AgentProfile =>
  ({ id, name: id.toUpperCase(), role: "", seed: id, createdAt: 0, ...extra }) as AgentProfile;

function setOffice(n: number, running: number, opts: { pending?: string[]; clockedOut?: string[] } = {}) {
  const ids = Array.from({ length: n }, (_, i) => `c${String(i).padStart(2, "0")}`);
  const agents = Object.fromEntries(ids.map((id) => [id, agent(id, opts.clockedOut?.includes(id) ? { clockedOut: true } : {})]));
  const sessions = Object.fromEntries(ids.slice(0, running).map((id) => [id, { status: "running" as SessionStatus }]));
  const notifications = (opts.pending ?? []).map((agentId, i) => ({ id: `n${i}`, agentId }));
  useAppStore.setState({ agentOrder: ids, agents, sessions, notifications, scene: "office" } as never);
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

describe("localFloors", () => {
  it("책상(8)보다 활성이 많으면 2층을 만들고 층마다 작업·대기를 센다", () => {
    setOffice(12, 10, { pending: ["c00"] });
    const s = useLocalFloors.getState();
    expect(s.count).toBe(2);
    expect(s.summaries).toHaveLength(2);
    const total = s.summaries.reduce((n, x) => ({ working: n.working + x.working, waiting: n.waiting + x.waiting }), { working: 0, waiting: 0 });
    expect(total).toEqual({ working: 9, waiting: 1 });
    expect(s.summaries[1].working + s.summaries[1].waiting).toBe(2);
  });

  it("퇴근한 캐릭터는 층 정원에 세지 않는다", () => {
    setOffice(20, 0, { clockedOut: ["c18", "c19"] }); // 출근 18명 = 오피스 정원 18
    expect(useLocalFloors.getState().count).toBe(1);
    expect(useLocalFloors.getState().floorOf.has("c19")).toBe(false);
  });

  it("보던 층이 사라지면 1층으로 돌아온다", () => {
    setOffice(12, 10);
    selectFloor("local:2");
    setRemoteOffice({ machines: [] }); // 머신 스냅숏이 와도 이 머신 층 키는 남는다
    expect(useRemoteFloors.getState().floor).toBe("local:2");
    setOffice(12, 6);
    expect(useLocalFloors.getState().count).toBe(1);
    expect(useRemoteFloors.getState().floor).toBeNull();
  });
});

describe("RemoteFloorBar: 이 머신 층", () => {
  it("층이 하나이고 붙은 머신이 없으면 그리지 않는다", () => {
    setOffice(3, 1);
    const { container } = render(<RemoteFloorBar />);
    expect(container.innerHTML).toBe("");
  });

  it("나뉜 층마다 탭을 두고 작업 수를 보이며, 누르면 그 층으로 간다", () => {
    setOffice(12, 10);
    render(<RemoteFloorBar />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent?.replace(/작업 \d+/, "").trim())).toEqual(["이 머신 1층", "2층"]);
    expect(tabs[1].textContent).toMatch(/작업 \d+/);
    fireEvent.click(tabs[1]);
    expect(useRemoteFloors.getState().floor).toBe("local:2");
    expect(screen.getAllByRole("tab")[1].getAttribute("aria-selected")).toBe("true");
  });
});

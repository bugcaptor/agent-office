// @vitest-environment jsdom
// src/renderer/labels/__tests__/TaskLabelLayer.test.tsx
//
// 라벨 레이어: 모든 캐릭터에 폴더 이름표, 일하는 중(세션 + 에이전트 CLI)이면 1/2줄 내용
// (요약 우선, 원문 폴백), phase 클래스, bus 앵커 → transform 직접 갱신.
import { beforeEach, describe, expect, it } from "vitest";
import { act, render } from "@testing-library/react";
import { createMockOfficeBus } from "../../office/bus";
import { useAppStore } from "../../store/appStore";
import { initialTurnState } from "../../timeline/turnReducer";
import { TaskLabelLayer } from "../TaskLabelLayer";
import { useRepoRegistry } from "../../repoRegistry/repoRegistryStore";
import type { AgentProfile } from "@shared/types";

function agent(id: string): AgentProfile {
  return { id, name: id, role: "", seed: "s", createdAt: 0, deskIndex: 0 };
}

function seedStore(opts: {
  status?: "idle" | "starting" | "running" | "exited" | "disposed";
  label?: Partial<import("../../store/types").AgentTaskLabel>;
  phase?: "idle" | "working" | "waiting";
  cli?: string | null;
  /** 세션 시작 폴더(캐릭터에는 작업 폴더가 없다). */
  dir?: { cwd: string; home?: boolean; repoKey?: string };
}) {
  useAppStore.setState({
    agents: { a1: agent("a1") },
    agentOrder: ["a1"],
    sessions: {
      a1: { agentId: "a1", status: opts.status ?? "running", cols: 80, rows: 24, lastActivityAt: 0, ...(opts.dir ?? { cwd: "/Users/me/dev/agent-office" }) },
    },
    agentClis: opts.cli === null ? {} : { a1: opts.cli ?? "claude" },
    taskLabels: opts.label ? { a1: { sessionId: "s1", ...opts.label } } : {},
    timeTracking: { a1: { ...initialTurnState(), phase: opts.phase ?? "working" } },
  });
}

beforeEach(() => {
  useRepoRegistry.setState({ repos: [], loaded: true, error: null });
  useAppStore.setState({ agents: {}, agentOrder: [], sessions: {}, agentClis: {}, taskLabels: {}, timeTracking: {} });
});

describe("TaskLabelLayer", () => {
  it("요약이 있으면 '프로젝트명 · 목표'와 현재 명령 요약을 보여준다", () => {
    seedStore({ label: { firstPromptText: "버그 고쳐줘", latestPromptText: "버그 고쳐줘", goal: "버그 수정", currentSummary: "버그 고치는 중" } });
    const { container } = render(<TaskLabelLayer bus={createMockOfficeBus()} />);
    const el = container.querySelector(".task-label")!;
    expect(el.querySelector(".task-label-line1")!.textContent).toBe("agent-office · 버그 수정");
    expect(el.querySelector(".task-label-line2")!.textContent).toBe("버그 고치는 중");
    expect(el.className).toContain("phase-working");
  });

  it("2줄은 실황(assistant > tool) > 지시 요약 > 프롬프트 순으로 우선한다", () => {
    // 모두 있을 때: assistant 내레이션이 이긴다.
    seedStore({
      label: {
        firstPromptText: "버그 고쳐줘",
        latestPromptText: "버그 고쳐줘",
        currentSummary: "버그 고치는 중",
        latestToolText: "Bash: npm test",
        latestAssistantText: "원인을 좁히는 중",
      },
    });
    const { container } = render(<TaskLabelLayer bus={createMockOfficeBus()} />);
    expect(container.querySelector(".task-label-line2")!.textContent).toBe("원인을 좁히는 중");

    // assistant 없으면 도구 요약.
    act(() => {
      seedStore({
        label: {
          latestPromptText: "버그 고쳐줘",
          currentSummary: "버그 고치는 중",
          latestToolText: "Bash: npm test",
        },
      });
    });
    expect(container.querySelector(".task-label-line2")!.textContent).toBe("Bash: npm test");

    // 실황이 없으면 지시 요약.
    act(() => {
      seedStore({ label: { latestPromptText: "버그 고쳐줘", currentSummary: "버그 고치는 중" } });
    });
    expect(container.querySelector(".task-label-line2")!.textContent).toBe("버그 고치는 중");
  });

  it("요약이 없으면 원문 첫 줄 절단으로 폴백한다", () => {
    seedStore({ label: { firstPromptText: "버그를 고쳐줘\n상세", latestPromptText: "테스트 추가해줘" } });
    const { container } = render(<TaskLabelLayer bus={createMockOfficeBus()} />);
    expect(container.querySelector(".task-label-line1")!.textContent).toBe("agent-office · 버그를 고쳐줘");
    expect(container.querySelector(".task-label-line2")!.textContent).toBe("테스트 추가해줘");
  });

  it("라벨 cwd(hook이 본 실제 디렉터리)가 시작 폴더 밖이면 그쪽 이름을 쓴다", () => {
    // 세션은 /Users/me/dev/agent-office 에서 떴는데 에이전트가 다른 곳으로 이동해 실행됐다.
    seedStore({
      label: { firstPromptText: "x", latestPromptText: "x", cwd: "/w/other-proj", goal: "작업" },
    });
    const { container } = render(<TaskLabelLayer bus={createMockOfficeBus()} />);
    expect(container.querySelector(".task-label-line1")!.textContent).toBe("other-proj · 작업");
  });

  it("goalFallback이 있으면 1줄 목표로 쓴다(goal 부재 시)", () => {
    seedStore({ label: { firstPromptText: "맥락. 로그인 고쳐줘", goalFallback: "로그인 고쳐줘", latestPromptText: "x" } });
    const { container } = render(<TaskLabelLayer bus={createMockOfficeBus()} />);
    expect(container.querySelector(".task-label-line1")!.textContent).toBe("agent-office · 로그인 고쳐줘");
  });

  it("프롬프트가 아직 없으면 프로젝트명만 표시한다", () => {
    seedStore({ label: undefined });
    const { container } = render(<TaskLabelLayer bus={createMockOfficeBus()} />);
    expect(container.querySelector(".task-label-line1")!.textContent).toBe("agent-office");
    expect(container.querySelector(".task-label-line2")).toBeNull();
  });

  it("세션이 없으면 이름표가 없다(캐릭터에는 작업 폴더가 없다)", () => {
    seedStore({ status: "idle", label: { firstPromptText: "x", latestPromptText: "x" } });
    const { container } = render(<TaskLabelLayer bus={createMockOfficeBus()} />);
    expect(container.querySelector(".task-label")).toBeNull();
  });

  it("홈에서 뜬 세션은 프로젝트명을 보이지 않는다(쉬면 이름표 없음, 일하면 목표만)", () => {
    seedStore({ cli: null, dir: { cwd: "/Users/me", home: true }, label: { firstPromptText: "x", latestPromptText: "x", cwd: "/Users/me" } });
    const { container } = render(<TaskLabelLayer bus={createMockOfficeBus()} />);
    expect(container.querySelector(".task-label")).toBeNull();
    act(() => {
      seedStore({ dir: { cwd: "/Users/me", home: true }, label: { firstPromptText: "x", latestPromptText: "x", cwd: "/Users/me/dev/x", goal: "목표" } });
    });
    expect(container.querySelector(".task-label-line1")!.textContent).toBe("목표");
  });

  it("세션이 떠 있어도 에이전트 CLI가 없으면(셸 프롬프트) 쉬는 이름표다", () => {
    seedStore({ cli: null, label: { firstPromptText: "x", latestPromptText: "x", goal: "목표" } });
    const { container } = render(<TaskLabelLayer bus={createMockOfficeBus()} />);
    expect(container.querySelector(".task-label")!.className).toContain("phase-resting");
    expect(container.querySelector(".task-label-line1")!.textContent).toBe("agent-office");
  });

  it("waiting phase가 클래스에 반영된다", () => {
    seedStore({ phase: "waiting", label: { firstPromptText: "x", latestPromptText: "x" } });
    const { container } = render(<TaskLabelLayer bus={createMockOfficeBus()} />);
    expect(container.querySelector(".task-label")!.className).toContain("phase-waiting");
  });

  it("등록된 저장소 층 책상에서 일하면 폴더 이름을 빼고 브랜치만 보인다(층 간판이 이름)", () => {
    const key = "github.com/acme/agent-office";
    useRepoRegistry.setState({ repos: [{ id: "r1", key, name: "agent-office", path: "/Users/me/dev/agent-office", kind: "remote", order: 0 }] });
    seedStore({ dir: { cwd: "/Users/me/dev/agent-office", repoKey: key }, label: { goal: "목표", cwd: "/Users/me/dev/agent-office" } });
    useAppStore.setState({ gitBranches: { "/Users/me/dev/agent-office": "main" } });
    const { container } = render(<TaskLabelLayer bus={createMockOfficeBus()} />);
    expect(container.querySelector(".task-label-line1")!.textContent).toBe("⎇ main · 목표");
    // 쉬는(로비) 캐릭터는 여전히 이름을 보인다.
    act(() => useAppStore.setState({ agentClis: {} }));
    expect(container.querySelector(".task-label-line1")!.textContent).toBe("agent-office (main)");
  });

  it("가로로 겹치는 이름표는 한 칸 위로 올린다", () => {
    seedStore({ label: { firstPromptText: "x", latestPromptText: "x" } });
    useAppStore.setState({
      agents: { a1: agent("a1"), a2: agent("a2") },
      agentOrder: ["a1", "a2"],
      sessions: { ...useAppStore.getState().sessions, a2: { ...useAppStore.getState().sessions.a1, agentId: "a2" } },
      agentClis: { a1: "claude", a2: "claude" },
      taskLabels: { a1: { sessionId: "s1", firstPromptText: "x" }, a2: { sessionId: "s2", firstPromptText: "y" } },
    });
    const bus = createMockOfficeBus();
    const { container } = render(<TaskLabelLayer bus={bus} />);
    const els = [...container.querySelectorAll(".task-label")] as HTMLElement[];
    for (const el of els) {
      Object.defineProperty(el, "offsetWidth", { configurable: true, value: 80 });
      Object.defineProperty(el, "offsetHeight", { configurable: true, value: 18 });
    }
    act(() => bus.emitLabelAnchorsChanged(new Map([["a1", { x: 100, y: 60 }], ["a2", { x: 140, y: 60 }]])));
    expect(els.map((el) => el.style.transform).sort()).toEqual(["translate(100px, 23px)", "translate(60px, 42px)"]);
  });

  it("bus 앵커 이벤트가 transform/visibility를 직접 갱신한다 (앵커 없는 라벨은 숨김)", () => {
    seedStore({ label: { firstPromptText: "x", latestPromptText: "x" } });
    const bus = createMockOfficeBus();
    const { container } = render(<TaskLabelLayer bus={bus} />);
    const el = container.querySelector(".task-label") as HTMLElement;
    expect(el.style.visibility).toBe(""); // CSS 기본 hidden(스타일시트) — 인라인은 아직 없음

    // 가운데·아래 맞춤은 정수 픽셀로 계산한다(반픽셀이면 글씨가 번진다). jsdom엔 레이아웃이 없어 크기를 넣어 준다.
    Object.defineProperty(el, "offsetWidth", { configurable: true, value: 41 });
    Object.defineProperty(el, "offsetHeight", { configurable: true, value: 18 });
    act(() => {
      bus.emitLabelAnchorsChanged(new Map([["a1", { x: 100.4, y: 60.6 }]]));
    });
    expect(el.style.visibility).toBe("visible");
    expect(el.style.transform).toBe("translate(80px, 43px)");

    act(() => {
      bus.emitLabelAnchorsChanged(new Map());
    });
    expect(el.style.visibility).toBe("hidden");
  });
});

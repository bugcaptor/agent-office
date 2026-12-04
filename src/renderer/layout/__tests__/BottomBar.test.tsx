// @vitest-environment jsdom
//
// src/renderer/layout/__tests__/BottomBar.test.tsx
//
// Coverage:
// - "New Agent" opens the profile-create modal (already covered by
//   App.test.tsx too, kept minimal here).
// - 출퇴근·전체 자리로 버튼은 없다(책상은 에이전트 CLI 실행 여부로만 정한다).
// - "📊 기록" merges 분석/우수사원.
// - "🎨 {풍경}·{테마}"는 풍경/테마 두 값을 한 버튼에 보여주고, 메뉴는
//   "풍경"/"테마" 섹션 헤더로 나뉜다.
import { t } from "@renderer/i18n";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/appStore";
import type { AgentProfile } from "../../store/types";

const setAppSettings = vi.fn((_settings: unknown) => Promise.resolve());
vi.mock("../../ipc/tauriApi", () => ({
  tauriApi: {
    setAppSettings: (settings: unknown) => setAppSettings(settings),
  },
}));

const { BottomBar } = await import("../BottomBar");

function mkProfile(id: string, overrides: Partial<AgentProfile> = {}): AgentProfile {
  return {
    id,
    name: `Agent ${id}`,
    role: "eng",
    seed: id,
    createdAt: Date.now(),
    deskIndex: 0,
    ...overrides,
  };
}

const initialState = useAppStore.getState();

beforeEach(() => {
  useAppStore.setState(initialState, true);
});

afterEach(() => cleanup());

describe("New Agent", () => {
  it("opens the profile-create modal", () => {
    const { getByText } = render(<BottomBar />);
    fireEvent.click(getByText("＋ New Agent"));
    expect(useAppStore.getState().modal).toEqual({ kind: "profile-create" });
  });
});

describe("풍경·테마 통합 버튼", () => {
  it("라벨에 현재 풍경·테마 값을 둘 다 보여준다", async () => {
    const { THEMES, DEFAULT_THEME_ID } = await import("../../theme/themes");
    const { SCENES, DEFAULT_SCENE_ID } = await import("../../office/scenes/scenes");
    const { getByRole } = render(<BottomBar />);

    const btn = getByRole("button", { name: "풍경·테마 선택" });
    expect(btn.textContent).toContain(t(SCENES[DEFAULT_SCENE_ID].labelKey));
    expect(btn.textContent).toContain(t(THEMES[DEFAULT_THEME_ID].labelKey));
  });

  it("메뉴가 '풍경'/'테마' 섹션 헤더로 나뉘고, 각 섹션에 값이 모두 나온다", async () => {
    const { THEME_ORDER } = await import("../../theme/themes");
    const { SCENES, SCENE_ORDER } = await import("../../office/scenes/scenes");
    const { THEMES } = await import("../../theme/themes");
    const { getByRole, getByText } = render(<BottomBar />);

    fireEvent.click(getByRole("button", { name: "풍경·테마 선택" }));

    expect(getByText("풍경")).toBeTruthy();
    expect(getByText("테마")).toBeTruthy();
    for (const id of SCENE_ORDER) {
      expect(getByRole("menuitem", { name: new RegExp(t(SCENES[id].labelKey)) })).toBeTruthy();
    }
    for (const id of THEME_ORDER) {
      // 현재 테마는 체크 아이콘이 붙으므로 이름이 라벨과 정확히 같지 않다.
      expect(getByRole("menuitem", { name: new RegExp(t(THEMES[id].labelKey)) })).toBeTruthy();
    }
  });

  it("테마를 고르면 setTheme이 불리고 메뉴가 닫힌다", async () => {
    const { DEFAULT_THEME_ID } = await import("../../theme/themes");
    const { getByRole, queryByRole } = render(<BottomBar />);

    fireEvent.click(getByRole("button", { name: "풍경·테마 선택" }));
    fireEvent.click(getByRole("menuitem", { name: /핍보이/ }));

    expect(useAppStore.getState().theme).toBe("pipboy");
    expect(queryByRole("menu")).toBeNull();

    useAppStore.getState().setTheme(DEFAULT_THEME_ID); // 모듈 전역 DOM/영속 원복
  });

  it("풍경을 고르면 setScene이 불리고 메뉴가 닫힌다", async () => {
    const { SCENES, SCENE_ORDER, DEFAULT_SCENE_ID } = await import("../../office/scenes/scenes");
    const other = SCENE_ORDER.find((id) => id !== DEFAULT_SCENE_ID);
    if (!other) throw new Error("테스트용 대체 풍경이 없다");
    const { getByRole, queryByRole } = render(<BottomBar />);

    fireEvent.click(getByRole("button", { name: "풍경·테마 선택" }));
    fireEvent.click(getByRole("menuitem", { name: new RegExp(t(SCENES[other].labelKey)) }));

    expect(useAppStore.getState().scene).toBe(other);
    expect(queryByRole("menu")).toBeNull();

    useAppStore.getState().setScene(DEFAULT_SCENE_ID); // 원복
  });
});

describe("정보 버튼(ℹ)", () => {
  it("클릭하면 about 모달을 연다", () => {
    const { getByRole } = render(<BottomBar />);
    fireEvent.click(getByRole("button", { name: "정보" }));
    expect(useAppStore.getState().modal).toEqual({ kind: "about" });
  });
});

describe("출퇴근 버튼 없음", () => {
  it("출근·전체 출퇴근 버튼을 그리지 않는다", () => {
    useAppStore.getState().addAgent(mkProfile("a1"));
    const { queryByRole } = render(<BottomBar />);
    expect(queryByRole("button", { name: "전체 출퇴근" })).toBeNull();
    expect(queryByRole("button", { name: /출근/ })).toBeNull();
  });
});

describe("기록 버튼(📊, 분석·우수사원 통합)", () => {
  it("분석/우수사원을 고르면 각각 모달을 열고 메뉴가 닫힌다", () => {
    const { getByRole, getByText, queryByRole } = render(<BottomBar />);

    fireEvent.click(getByRole("button", { name: "기록" }));
    fireEvent.click(getByText("세션 활동 분석"));
    expect(useAppStore.getState().modal).toEqual({ kind: "analytics" });
    expect(queryByRole("menu")).toBeNull();

    fireEvent.click(getByRole("button", { name: "기록" }));
    fireEvent.click(getByText("이 달의 우수사원"));
    expect(useAppStore.getState().modal).toEqual({ kind: "awards" });
  });

});

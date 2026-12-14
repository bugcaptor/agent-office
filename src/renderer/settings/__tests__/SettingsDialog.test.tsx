// @vitest-environment jsdom
//
// src/renderer/settings/__tests__/SettingsDialog.test.tsx
//
// 상시 설정 다이얼로그(ConfirmQuitDialog와 동일 패턴). FirstRunDialog와
// 달리 스토어 값을 직접 바인딩한다 — 토글 클릭이 즉시 updateAppSettings로
// 반영되는지, 닫기 버튼/백드롭이 closeModal을 부르는지 확인한다.
//
// 탭 5개로 나뉜 뒤로 항목은 해당 탭을 먼저 눌러야 화면에 있다 — 각 테스트가
// `openTab()`으로 자기 탭을 연다(기본은 첫 탭 "일반").
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "../../store/appStore";
import { SettingsDialog } from "../SettingsDialog";

const initialState = useAppStore.getState();

/** 이름으로 탭을 연다. 탭 버튼은 role="tab"이라 항목 셀렉터와 부딪히지 않는다. */
function openTab(name: string) {
  fireEvent.click(screen.getByRole("tab", { name }));
}

beforeEach(() => {
  useAppStore.setState(initialState, true);
});

afterEach(() => cleanup());

describe("SettingsDialog", () => {
  it("modal이 settings가 아니면 아무것도 렌더하지 않는다", () => {
    const { container } = render(<SettingsDialog />);
    expect(container.firstChild).toBeNull();
  });

  it("settings 모달일 때 렌더되고 공통 설정 변경을 즉시 반영한다", () => {
    useAppStore.getState().hydrateSettings(
      {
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
      },
      false,
    );
    useAppStore.getState().openModal({ kind: "settings" });

    render(<SettingsDialog />);
    expect(screen.getByText("설정")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /에이전트 관찰/ }));

    expect(useAppStore.getState().appSettings).toEqual({
      version: 1,
      language: "system",
      summarizerEnabled: false,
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
      observerEnabled: true,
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
  });

  it("외부 터미널 앱 셀렉터가 iTerm2 선택을 즉시 반영한다", () => {
    useAppStore.getState().hydrateSettings(
      {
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
      },
      false,
    );
    useAppStore.getState().openModal({ kind: "settings" });

    render(<SettingsDialog />);
    openTab("시스템");
    // 이제 셀렉터가 둘(외부 터미널/셸 출력 에디터)이므로 이름으로 특정한다.
    fireEvent.change(screen.getByRole("combobox", { name: /외부 터미널/ }), {
      target: { value: "iterm" },
    });

    expect(useAppStore.getState().appSettings.externalTerminal).toBe("iterm");
  });

  it("꽉 채우기 모드 사용량 표시 체크박스가 즉시 반영된다", () => {
    useAppStore.getState().hydrateSettings(
      {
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
      },
      false,
    );
    useAppStore.getState().openModal({ kind: "settings" });

    render(<SettingsDialog />);
    openTab("시스템");
    fireEvent.click(screen.getByRole("checkbox", { name: /꽉 채우기 모드 사용량 표시/ }));

    expect(useAppStore.getState().appSettings.usageFloatEnabled).toBe(false);
  });

  it("현재 세션 토큰·비용 표시 체크박스가 즉시 반영된다(updateAppSettings 배선)", () => {
    useAppStore.getState().hydrateSettings(
      {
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
      },
      false,
    );
    useAppStore.getState().openModal({ kind: "settings" });

    render(<SettingsDialog />);
    openTab("시스템");
    fireEvent.click(screen.getByRole("checkbox", { name: /현재 세션 토큰·비용 표시/ }));

    expect(useAppStore.getState().appSettings.sessionCostEnabled).toBe(false);
  });

  it("셸 출력 에디터 셀렉터가 VS Code 선택을 즉시 반영한다", () => {
    useAppStore.getState().hydrateSettings(
      {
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
      },
      false,
    );
    useAppStore.getState().openModal({ kind: "settings" });

    render(<SettingsDialog />);
    openTab("시스템");
    fireEvent.change(screen.getByRole("combobox", { name: /셸 출력 에디터/ }), {
      target: { value: "vscode" },
    });

    expect(useAppStore.getState().appSettings.externalEditor).toBe("vscode");
  });


  // 터미널 색상만은 AppSettings(Rust 영속)가 아니라 zustand+localStorage에 산다 —
  // updateAppSettings가 아닌 setXtermTheme에 바인딩돼야 한다.
  it("터미널 색상 셀렉터가 xtermTheme을 즉시 반영한다(앱 테마는 그대로)", () => {
    useAppStore.getState().openModal({ kind: "settings" });
    render(<SettingsDialog />);
    openTab("시스템");

    const select = screen.getByRole("combobox", { name: /터미널 색상/ });
    expect((select as HTMLSelectElement).value).toBe("auto");

    fireEvent.change(select, { target: { value: "pipboy" } });
    expect(useAppStore.getState().xtermTheme).toBe("pipboy");
    expect(useAppStore.getState().theme).toBe(initialState.theme);

    fireEvent.change(select, { target: { value: "auto" } });
    expect(useAppStore.getState().xtermTheme).toBe("auto");
  });

  // 사운드 3분할: 타건음/알림음이 서로 독립된 토글이어야 한다.
  it("타건음·알림음 토글이 각각 독립적으로 반영된다", () => {
    useAppStore.getState().openModal({ kind: "settings" });
    render(<SettingsDialog />);
    openTab("소리");

    fireEvent.click(screen.getByLabelText(/타건음/));
    expect(useAppStore.getState().appSettings.typingSoundEnabled).toBe(false);
    expect(useAppStore.getState().appSettings.notifySoundEnabled).toBe(true);

    fireEvent.click(screen.getByLabelText(/알림음/));
    expect(useAppStore.getState().appSettings.notifySoundEnabled).toBe(false);
    expect(useAppStore.getState().appSettings.typingSoundEnabled).toBe(false);
  });

  // 탭 재편(kbm #2dt): 열 때는 항상 첫 탭 "일반"이고, 탭을 바꾸면 그 탭
  // 항목만 남는다. 탭 상태는 기억하지 않으므로 닫았다 열면 다시 "일반".
  it("탭 전환이 해당 탭 항목만 보여주고, 다시 열면 첫 탭으로 돌아온다", () => {
    useAppStore.getState().openModal({ kind: "settings" });
    const { rerender } = render(<SettingsDialog />);

    const tabName = (t: HTMLElement) => t.textContent;
    expect(screen.getAllByRole("tab").map(tabName)).toEqual([
      "일반",
      "저장소",
      "소리",
      "단축키",
      "시스템",
      "제어",
      "머신 연동",
      "셸 도우미",
    ]);

    // 기본 탭 = 일반. 다른 탭 항목은 아직 DOM에 없다.
    expect(screen.getByRole("tab", { name: "일반" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByLabelText(/타건음/)).toBeNull();
    expect(screen.queryByLabelText(/데스크톱 마스코트/)).toBeNull();
    expect(screen.queryByLabelText(/CLI 제어/)).toBeNull();

    openTab("소리");
    expect(screen.getByRole("tab", { name: "소리" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByRole("tab", { name: "일반" }).getAttribute("aria-selected")).toBe("false");
    expect(screen.getByLabelText(/타건음/)).toBeTruthy();
    // 일반 탭 항목(관찰)은 사라진다.
    expect(screen.queryByLabelText(/에이전트 관찰/)).toBeNull();

    openTab("시스템");
    expect(screen.getByLabelText(/데스크톱 마스코트/)).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /터미널 색상/ })).toBeTruthy();
    expect(screen.queryByLabelText(/타건음/)).toBeNull();

    openTab("제어");
    expect(screen.getByLabelText(/CLI 제어/)).toBeTruthy();
    expect(screen.queryByLabelText(/데스크톱 마스코트/)).toBeNull();

    // 닫으면 본체가 언마운트되므로 탭 상태도 사라진다.
    useAppStore.getState().closeModal();
    rerender(<SettingsDialog />);
    useAppStore.getState().openModal({ kind: "settings" });
    rerender(<SettingsDialog />);
    expect(screen.getByRole("tab", { name: "일반" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByLabelText(/CLI 제어/)).toBeNull();
  });

  // 요약 모델 오버라이드는 "지금 고른 요약기"의 두 칸만 보여준다 — 네 provider의
  // 여덟 칸을 한꺼번에 띄우면 어느 값이 쓰이는지 알 수 없다.
  it("요약 모델 오버라이드는 선택된 요약기의 두 칸만 보이고 그 값이 저장된다", () => {
    useAppStore.getState().hydrateSettings(
      { ...useAppStore.getState().appSettings, summaryProvider: "codex" },
      false,
    );
    useAppStore.getState().openModal({ kind: "settings" });
    render(<SettingsDialog />);

    // placeholder = 비웠을 때 실제로 쓰이는 백엔드 기본 모델.
    const light = screen.getByPlaceholderText("gpt-5.4-mini") as HTMLInputElement;
    const heavy = screen.getByPlaceholderText("gpt-5.4") as HTMLInputElement;
    expect(light.value).toBe("");
    expect(screen.queryByPlaceholderText("haiku")).toBeNull();

    fireEvent.change(light, { target: { value: "gpt-5.4-nano" } });
    fireEvent.change(heavy, { target: { value: "gpt-5.4-pro" } });

    const models = useAppStore.getState().appSettings.summaryModels;
    expect(models.codex).toEqual({ light: "gpt-5.4-nano", heavy: "gpt-5.4-pro", command: "" });
    // 다른 provider의 칸은 건드리지 않는다.
    expect(models.claude).toEqual({ light: "", heavy: "", command: "" });
  });

  // OpenRouter는 유일한 비-CLI 경로라 API 키가 따로 필요하다 — 어디서 넣는지
  // 알려주지 않으면 "요약이 그냥 안 되는" 것으로만 보인다.
  it("OpenRouter를 고르면 키 안내와 OpenRouter 기본 모델이 뜬다", () => {
    useAppStore
      .getState()
      .hydrateSettings(
        { ...useAppStore.getState().appSettings, summaryProvider: "openrouter" },
        false,
      );
    useAppStore.getState().openModal({ kind: "settings" });
    render(<SettingsDialog />);

    expect(screen.getByText(/OPENROUTER_API_KEY/)).toBeTruthy();
    const light = screen.getByPlaceholderText("openai/gpt-5.4-mini") as HTMLInputElement;
    expect(screen.getByPlaceholderText("openai/gpt-5.4")).toBeTruthy();
    // CLI provider의 칸은 보이지 않는다.
    expect(screen.queryByPlaceholderText("haiku")).toBeNull();

    fireEvent.change(light, { target: { value: "anthropic/claude-haiku-4.5" } });
    expect(useAppStore.getState().appSettings.summaryModels.openrouter).toEqual({
      light: "anthropic/claude-haiku-4.5",
      heavy: "",
      command: "",
    });
  });

  // opencode는 한 CLI가 여러 벤더를 묶어서 모델 id가 `provider/model`이다 —
  // 기본값이 opencode 자체 구독(opencode-go)이라는 것을 안내해야 다른 벤더를
  // 쓰는 사용자가 왜 요약이 실패하는지 알 수 있다.
  it("opencode를 고르면 CLI·모델 표기 안내와 opencode 기본 모델이 뜬다", () => {
    useAppStore
      .getState()
      .hydrateSettings(
        { ...useAppStore.getState().appSettings, summaryProvider: "opencode" },
        false,
      );
    useAppStore.getState().openModal({ kind: "settings" });
    render(<SettingsDialog />);

    expect(screen.getByText(/opencode models/)).toBeTruthy();
    const light = screen.getByPlaceholderText(
      "opencode-go/deepseek-v4-flash",
    ) as HTMLInputElement;
    expect(screen.getByPlaceholderText("opencode-go/deepseek-v4-pro")).toBeTruthy();
    // 다른 provider의 칸·안내는 보이지 않는다.
    expect(screen.queryByPlaceholderText("haiku")).toBeNull();
    expect(screen.queryByText(/OPENROUTER_API_KEY/)).toBeNull();

    fireEvent.change(light, { target: { value: "opencode-go/glm-5.3" } });
    expect(useAppStore.getState().appSettings.summaryModels.opencode).toEqual({
      light: "opencode-go/glm-5.3",
      heavy: "",
      command: "",
    });
  });

  it("닫기 버튼 클릭 시 closeModal을 부른다", () => {
    useAppStore.getState().openModal({ kind: "settings" });

    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));

    expect(useAppStore.getState().modal).toEqual({ kind: "none" });
  });

  it("백드롭 클릭 시 closeModal을 부른다", () => {
    useAppStore.getState().openModal({ kind: "settings" });

    const { container } = render(<SettingsDialog />);
    const backdrop = container.querySelector(".modal-backdrop");
    expect(backdrop).toBeTruthy();
    fireEvent.mouseDown(backdrop as Element, { button: 0 });

    expect(useAppStore.getState().modal).toEqual({ kind: "none" });
  });
});

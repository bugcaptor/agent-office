// src/renderer/theme/themes.ts
//
// 테마 레지스트리 — DOM(CSS 커스텀 프로퍼티)과 Pixi(타워 트로피 팔레트) 색의
// 단일 원천(single source of truth).
//
// - DOM 쪽: `applyTheme()`(./applyTheme.ts)가 각 테마의 `css` 맵을
//   documentElement 인라인 커스텀 프로퍼티로 주입한다. tokens.css의 :root
//   블록은 기본 테마(daylight)의 부트 폴백일 뿐이다.
// - Pixi 쪽: `pixi` 팔레트는 타워 트로피 색. 타워 그림은 테마가 고르는 시간대(낮·밤·노을·초록 화면)로
//   물든다(`office/tower/art/towerArt.ts` `timeOfDay`).
// - xterm 쪽: `xterm` 팔레트는 터미널 화면(ITheme) 전용. 해석/영속은
//   terminal/theme.ts(resolveXtermTheme)가 맡고, 라이브 재도색은
//   TerminalRegistry.setTheme()이 한다. 유저가 "터미널 색상만 딴 테마로
//   고정"을 고를 수 있으므로 앱 테마와 1:1로 묶여 있지는 않다.
// - 캐릭터 스프라이트 팔레트(office/gen/palette.ts)는 에이전트별 절차
//   생성이므로 테마 대상이 아니다.
import type { ITheme } from "@xterm/xterm";

/** tokens.css가 선언하는 색 토큰 전부(--unit 같은 비색상 토큰 제외). */
export const CSS_TOKEN_KEYS = [
  "--bg-base",
  "--bg-panel",
  "--bg-panel-hi",
  "--border-lite",
  "--border-dark",
  "--accent",
  "--accent-warn",
  "--accent-error",
  "--text",
  "--text-dim",
  // 포스트잇 위젯 전용 지면색(memo.css). 예전에는 노란 반투명 레이어를
  // --bg-panel-hi 위에 겹쳐 만들었는데, 어두운 테마에서 종이·글자가 함께
  // 탁해져 대비가 무너졌다(#미드나이트 흐릿함). 테마마다 지면/필기면/잉크를
  // 직접 고르게 해 밝은 테마는 노란 쪽지, 어두운 테마는 회색조 다크 쪽지로 간다.
  "--postit-paper",
  "--postit-note",
  "--postit-ink",
  "--postit-ink-dim",
] as const;
type CssTokenKey = (typeof CSS_TOKEN_KEYS)[number];

/** 타워 트로피(`entities/TrophyOverlay.ts`)가 테마마다 받는 색 키. */
export const TROPHY_PALETTE_KEYS = [
  "trophyCup", // 책상 위 트로피 컵/손잡이
  "trophyCupShine", // 트로피 광택 하이라이트
  "trophyBase", // 트로피 받침/기둥
  "trophyRibbon", // 트로피 목 리본 + 받침 명패(금색 일변도를 깨는 포인트 색)
] as const;
type TrophyPaletteKey = (typeof TROPHY_PALETTE_KEYS)[number];

/** Pixi 씬이 테마마다 받는 색(0xRRGGBB). 타워 외관·실내 색은 풍경 세트·시간대가 정한다(`office/tower/art/`). */
export type PixiThemePalette = Record<TrophyPaletteKey, number>;

export type ThemeId = "daylight" | "midnight" | "sakura" | "pipboy";

export interface ThemeDef {
  id: ThemeId;
  /** 픽커 버튼/드롭다운에 노출되는 라벨의 **번역 키**(`office` 네임스페이스).
   *  이 레지스트리는 모듈 최상위 상수라 `t()`를 부를 수 없다 — 값이 아니라
   *  키를 담고 렌더 시점에 번역한다(`themeLabel`, 또는 컴포넌트의 `t`). */
  labelKey: string;
  css: Record<CssTokenKey, string>;
  pixi: PixiThemePalette;
  /**
   * 터미널(xterm) 팔레트. 앱 테마를 따르는 게 기본이지만 별도 고정도 가능.
   * `ITheme`은 전 필드가 optional이지만 background/foreground는 필수로 좁힌다 —
   * `--term-bg` 주입(applyTheme)이 배경색을 항상 얻을 수 있어야 하고, 전경 없이
   * 배경만 바뀌면 대비가 깨지기 때문.
   */
  xterm: ITheme & { background: string; foreground: string };
}

export const THEMES: Record<ThemeId, ThemeDef> = {
  // 밝고 따뜻한 주간 오피스 — 새 기본 테마.
  daylight: {
    id: "daylight",
    labelKey: "office:theme.daylight",
    css: {
      "--bg-base": "#f2ede2",
      "--bg-panel": "#fbf6ea",
      "--bg-panel-hi": "#f3ead6",
      "--border-lite": "#fffdf2",
      "--border-dark": "#6b5c44",
      "--accent": "#2f9e44",
      "--accent-warn": "#d9770a",
      "--accent-error": "#d6336c",
      "--text": "#3a3428",
      "--text-dim": "#857a66",
      /* 포스트잇: 고전적인 노란 쪽지 + 더 밝은 필기면. */
      "--postit-paper": "#f7e4af",
      "--postit-note": "#fdf4dc",
      "--postit-ink": "#3a3428",
      "--postit-ink-dim": "#7b6f58",
    },
    pixi: {
      trophyCup: 0xe0a53d, // 골드 트로피
      trophyCupShine: 0xfff0c2,
      trophyBase: 0x8a6a2f, // 짙은 황동 받침
      trophyRibbon: 0xc0453a, // 딥 레드 리본 — 골드·오크 웜톤 사이에서 유일한 한색 대비축
    },
    // 밝은 배경의 터미널 — ANSI 16색은 "밝을수록 잘 보인다"가 뒤집히므로
    // 흰색 계열을 어둡게 보정하고, bright는 더 진하게(대비 강화) 간다.
    // 유채색 6색은 전경·배경 겸용이다(agnoster류 프롬프트가 blue/green 배경 +
    // black 글자로 세그먼트를 그린다). 너무 어두우면 세그먼트 글자가 안 보이고
    // 너무 밝으면 색 글자가 안 보이므로, 터미널 배경 대비(전경용)와 black 대비
    // (배경용)가 같아지는 균형 휘도(~0.21, 양방향 약 3.7:1)에 맞춘다.
    xterm: {
      background: "#fbf6ea",
      foreground: "#3a3428",
      cursor: "#2f9e44",
      cursorAccent: "#fbf6ea",
      selectionBackground: "#cfc0a480",
      black: "#2b2620",
      red: "#d4554a",
      green: "#369043",
      yellow: "#a87500",
      blue: "#407de4",
      magenta: "#c751b2",
      cyan: "#118e89",
      white: "#7a7161",
      brightBlack: "#857a66",
      brightRed: "#d94f3d",
      brightGreen: "#3f9c4a",
      brightYellow: "#b8860b",
      brightBlue: "#3b7ddd",
      brightMagenta: "#c04aa8",
      brightCyan: "#14968f",
      brightWhite: "#3a3428",
    },
  },
  // 테마 도입 이전의 기존 룩 — tokens.css/PAL/배경 0x1b1b24를 그대로 보존.
  midnight: {
    id: "midnight",
    labelKey: "office:theme.midnight",
    css: {
      "--bg-base": "#12131a",
      "--bg-panel": "#1e2130",
      "--bg-panel-hi": "#2a2e42",
      "--border-lite": "#4a5170",
      "--border-dark": "#0a0b12",
      "--accent": "#7cff6b",
      "--accent-warn": "#ffd866",
      "--accent-error": "#ff5c6a",
      "--text": "#c8d0e0",
      "--text-dim": "#8a93b0",
      /* 포스트잇: One Dark 계열 다크 쪽지 — 테마의 청보라 기운만 살짝 남긴
         회색조 지면(카드) + 더 어두운 필기면 + 밝은 잉크(대비 ≥ 10:1). */
      "--postit-paper": "#2b3040",
      "--postit-note": "#21252f",
      "--postit-ink": "#d3d9e6",
      "--postit-ink-dim": "#9099ad",
    },
    pixi: {
      trophyCup: 0xd9b84a, // 골드 트로피(어두운 배경에서도 도드라지게)
      trophyCupShine: 0xf3e2a0,
      trophyBase: 0x6b5a2e,
      trophyRibbon: 0xd4534d, // 어두운 배경이라 daylight보다 한 단계 밝은 레드
    },
    // 터미널 테마 도입 이전의 유일한 팔레트(구 XTERM_THEME)를 값 그대로 이관.
    // "green-CRT meets modern dark" — 가독성 유지한 레트로.
    xterm: {
      background: "#12131a",
      foreground: "#c8d0e0",
      cursor: "#7cff6b",
      cursorAccent: "#12131a",
      selectionBackground: "#2b3350",
      black: "#1b1d2a",
      red: "#ff5c6a",
      green: "#7cff6b",
      yellow: "#ffd866",
      blue: "#6fb3ff",
      magenta: "#c792ea",
      cyan: "#5be7d6",
      white: "#c8d0e0",
      brightBlack: "#4a5170",
      brightRed: "#ff8791",
      brightGreen: "#a5ff9c",
      brightYellow: "#ffe699",
      brightBlue: "#a0cbff",
      brightMagenta: "#e0b7ff",
      brightCyan: "#8ff4e8",
      brightWhite: "#ffffff",
    },
  },
  // 파스텔 핑크 — 블러시 패널 + 플럼 텍스트.
  sakura: {
    id: "sakura",
    labelKey: "office:theme.sakura",
    css: {
      "--bg-base": "#f5e0e8",
      "--bg-panel": "#fcf0f5",
      "--bg-panel-hi": "#f7e3ec",
      "--border-lite": "#fff8fb",
      "--border-dark": "#7c4a60",
      "--accent": "#d6488c",
      "--accent-warn": "#cf7d22",
      "--accent-error": "#d64550",
      "--text": "#4a2b3c",
      "--text-dim": "#9a7286",
      /* 포스트잇: 블러시 테마에 맞춘 살구빛 쪽지. */
      "--postit-paper": "#f7ddc0",
      "--postit-note": "#fdf1e0",
      "--postit-ink": "#4a2b3c",
      "--postit-ink-dim": "#8f6a7c",
    },
    pixi: {
      trophyCup: 0xe0a85c, // 골드 트로피(블러시 배경에 어울리는 살구빛 웜톤)
      trophyCupShine: 0xffe9c2,
      trophyBase: 0x8a6a4a,
      trophyRibbon: 0x4f9a94, // 블러시·로즈 일색이라 레드는 묻힌다 — 보색 틸로 간다
    },
    // 밝은 블러시 배경 + 플럼 전경. 유채색 6색은 daylight와 같은 이유로
    // 전경·배경 겸용 균형 휘도에 맞춘다(이 배경/black에서는 양방향 약 3.5:1).
    xterm: {
      background: "#fcf0f5",
      foreground: "#4a2b3c",
      cursor: "#d6488c",
      cursorAccent: "#fcf0f5",
      selectionBackground: "#e2c2d080",
      black: "#3f2433",
      red: "#ce5a75",
      green: "#3f8f6a",
      yellow: "#b06a12",
      blue: "#687cca",
      magenta: "#cc559e",
      cyan: "#2f8a94",
      white: "#8a6d7c",
      brightBlack: "#9a7286",
      brightRed: "#e05575",
      brightGreen: "#4faa80",
      brightYellow: "#cf8a2a",
      brightBlue: "#6a80d8",
      brightMagenta: "#dd57a6",
      brightCyan: "#40a5b0",
      brightWhite: "#4a2b3c",
    },
  },
  // 폴아웃 Pip-Boy 오마주 — 인광 초록 모노크롬 CRT. 오피스 씬까지 통째로
  // 초록 계열이며, App 루트에 스캔라인 오버레이(.crt-overlay)가 겹친다.
  pipboy: {
    id: "pipboy",
    labelKey: "office:theme.pipboy",
    css: {
      "--bg-base": "#071209",
      "--bg-panel": "#0c1f10",
      "--bg-panel-hi": "#133019",
      "--border-lite": "#2e6b3a",
      "--border-dark": "#051007",
      "--accent": "#33ff66",
      "--accent-warn": "#d7ff3d",
      "--accent-error": "#ff7a5c",
      "--text": "#8dffa8",
      "--text-dim": "#43a35e",
      /* 포스트잇: 인광 초록 모노크롬 — CRT 지면 + 형광 잉크. */
      "--postit-paper": "#16341c",
      "--postit-note": "#0a1c0e",
      "--postit-ink": "#a8ffbe",
      "--postit-ink-dim": "#58b872",
    },
    // midnight의 명암 구조(바닥 < 벽 < 가구 < 하이라이트)를 그대로 초록으로 옮김.
    pixi: {
      trophyCup: 0x2e8a55,
      trophyCupShine: 0x8dffa8, // = --text(가장 밝은 인광 초록)
      trophyBase: 0x1b4a28,
      trophyRibbon: 0x4bbf6b,
    },
    // 완전 단색은 로그 가독성을 죽인다(빨강 에러/노랑 경고 구분 불가) —
    // 색상(hue) 정체성은 남기되 채도를 낮추고 전부 초록 쪽으로 기울인다.
    xterm: {
      background: "#071209",
      foreground: "#66ff99",
      cursor: "#33ff66",
      cursorAccent: "#071209",
      selectionBackground: "#2e6b3a99",
      black: "#0a1c0f",
      red: "#ff6a4d",
      green: "#33ff66",
      yellow: "#c8e04a",
      blue: "#5ba8c4",
      magenta: "#c07fb0",
      cyan: "#45d6c0",
      white: "#8dffa8",
      brightBlack: "#2e6b3a",
      brightRed: "#ff9478",
      brightGreen: "#8dffb0",
      brightYellow: "#e4ff7a",
      brightBlue: "#8ccfe0",
      brightMagenta: "#dda8cc",
      brightCyan: "#86f0e0",
      brightWhite: "#d6ffe2",
    },
  },
};

/** 픽커의 순환 순서(= 기본 테마가 첫 번째). */
export const THEME_ORDER: readonly ThemeId[] = [
  "daylight",
  "midnight",
  "sakura",
  "pipboy",
];

export const DEFAULT_THEME_ID: ThemeId = "daylight";

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === "string" && v in THEMES;
}

/**
 * THEME_ORDER 기준 다음 테마. BottomBar가 순환 버튼에서 드롭다운으로 바뀌면서
 * UI 소비처는 없어졌지만, 순환 순서 계약(레지스트리 무결성 테스트)과 향후
 * 단축키/CLI 전환을 위해 남겨 둔다.
 */
export function nextThemeId(id: ThemeId): ThemeId {
  const i = THEME_ORDER.indexOf(id);
  return THEME_ORDER[(i + 1) % THEME_ORDER.length];
}

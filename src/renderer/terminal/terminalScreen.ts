// src/renderer/terminal/terminalScreen.ts
//
// 살아있는 xterm.js `Terminal`에서 현재 화면(활성 뷰포트)의 스타일 스냅샷을 뽑는다.
// 재시작 경고 창(앱 + 웹 상태판)에서 사람이 현재 터미널에 무엇이 떠 있는지 한눈에 판단하도록
// 작게 보여 주는 용도다. HTML 문자열 대신 순수 데이터(`TerminalScreenSnapshot`)만 내어
// React와 웹 상태판 양쪽에서 `textContent`만으로 안전하게 그린다.
import type { IBufferCell, ITheme, Terminal } from "@xterm/xterm";
import type { TerminalScreenSnapshot, TerminalScreenSpan } from "@shared/types";

const DEFAULT_BG = "#1a1b26";
const DEFAULT_FG = "#c0caf5";

/** ANSI 0–15 기본 팔레트(xterm 테마에 항목이 비어 있을 때 폴백). */
const FALLBACK_ANSI_16 = [
  "#15161e", "#f7768e", "#9ece6a", "#e0af68", "#7aa2f7", "#bb9af7", "#7dcfff", "#a9b1d6",
  "#414868", "#f7768e", "#9ece6a", "#e0af68", "#7aa2f7", "#bb9af7", "#7dcfff", "#c0caf5",
] as const;

const THEME_ANSI_KEYS = [
  "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
  "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
] as const;

const CUBE_STEPS = [0x00, 0x5f, 0x87, 0xaf, 0xd7, 0xff] as const;

/** 재시작 미리보기에서 한 번에 담을 최대 행 수(매우 큰 창도 페이로드를 작게 유지). */
const MAX_CAPTURE_ROWS = 60;

function hex2(n: number): string {
  return Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
}

function rgbHex(rgb: number): string {
  return `#${(rgb & 0xffffff).toString(16).padStart(6, "0")}`;
}

function resolvePaletteColor(index: number, theme: ITheme | undefined): string {
  if (index >= 0 && index < 16) {
    const key = THEME_ANSI_KEYS[index];
    const fromTheme = theme?.[key];
    return typeof fromTheme === "string" && fromTheme.length > 0 ? fromTheme : FALLBACK_ANSI_16[index];
  }
  if (index >= 16 && index <= 231) {
    const n = index - 16;
    const r = CUBE_STEPS[Math.floor(n / 36)];
    const g = CUBE_STEPS[Math.floor((n % 36) / 6)];
    const b = CUBE_STEPS[n % 6];
    return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  }
  if (index >= 232 && index <= 255) {
    const v = 8 + (index - 232) * 10;
    return `#${hex2(v)}${hex2(v)}${hex2(v)}`;
  }
  return DEFAULT_FG;
}

function resolveCellColors(
  cell: IBufferCell,
  theme: ITheme | undefined,
  defaultBg: string,
  defaultFg: string,
): { fg?: string; bg?: string } {
  let fg: string | undefined;
  if (cell.isFgRGB()) fg = rgbHex(cell.getFgColor());
  else if (cell.isFgPalette()) fg = resolvePaletteColor(cell.getFgColor(), theme);

  let bg: string | undefined;
  if (cell.isBgRGB()) bg = rgbHex(cell.getBgColor());
  else if (cell.isBgPalette()) bg = resolvePaletteColor(cell.getBgColor(), theme);

  if (cell.isInverse()) {
    const nextFg = bg ?? defaultBg;
    const nextBg = fg ?? defaultFg;
    fg = nextFg;
    bg = nextBg;
  }

  if (fg === defaultFg) fg = undefined;
  if (bg === defaultBg) bg = undefined;
  return { fg, bg };
}

interface RawCell {
  ch: string;
  fg?: string;
  bg?: string;
  b?: true;
  d?: true;
  i?: true;
  u?: true;
}

function sameStyle(a: TerminalScreenSpan, c: RawCell): boolean {
  return a.fg === c.fg && a.bg === c.bg && a.b === c.b && a.d === c.d && a.i === c.i && a.u === c.u;
}

/**
 * xterm.js `Terminal`의 현재 화면(맨 아래 활성 뷰포트)을 구조화된 스냅샷으로 추출한다.
 * 스크롤백을 위로 올려 보고 있더라도 실제 최신 화면(`baseY` 기준)을 보여 준다.
 */
export function captureTerminalScreen(term: Terminal): TerminalScreenSnapshot {
  const theme = term.options.theme;
  const defaultBg = (typeof theme?.background === "string" && theme.background) || DEFAULT_BG;
  const defaultFg = (typeof theme?.foreground === "string" && theme.foreground) || DEFAULT_FG;
  const buf = term.buffer.active;
  const cols = term.cols;
  const totalRows = term.rows;
  const altBuffer = buf.type === "alternate";

  const endExclusive = Math.min(buf.length, buf.baseY + totalRows);
  const startLine = Math.max(buf.baseY, endExclusive - MAX_CAPTURE_ROWS);
  const scratch = buf.getNullCell();

  const rawLines: TerminalScreenSpan[][] = [];

  for (let y = startLine; y < endExclusive; y++) {
    const line = buf.getLine(y);
    if (!line) {
      rawLines.push([]);
      continue;
    }

    const cells: RawCell[] = [];
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x, scratch);
      if (!cell) continue;
      // 폭 2 문자(한글·이모지) 바로 뒤의 연속 셀은 건너뛴다.
      if (cell.getWidth() === 0) continue;

      const ch = cell.isInvisible() ? " " : (cell.getChars() || " ");
      const { fg, bg } = resolveCellColors(cell, theme, defaultBg, defaultFg);
      cells.push({
        ch,
        ...(fg ? { fg } : {}),
        ...(bg ? { bg } : {}),
        ...(cell.isBold() ? { b: true as const } : {}),
        ...(cell.isDim() ? { d: true as const } : {}),
        ...(cell.isItalic() ? { i: true as const } : {}),
        ...(cell.isUnderline() ? { u: true as const } : {}),
      });
    }

    // 끝쪽의 배경색 없는 단순 공백 셀만 잘라 내어 불필요한 가로 스크롤을 막는다.
    let lastVisible = cells.length - 1;
    while (lastVisible >= 0) {
      const c = cells[lastVisible];
      if (c.bg || c.u || c.ch.trim().length > 0) break;
      lastVisible--;
    }

    const spans: TerminalScreenSpan[] = [];
    for (let idx = 0; idx <= lastVisible; idx++) {
      const c = cells[idx];
      const prev = spans[spans.length - 1];
      if (prev && sameStyle(prev, c)) {
        prev.t += c.ch;
      } else {
        spans.push({
          t: c.ch,
          ...(c.fg ? { fg: c.fg } : {}),
          ...(c.bg ? { bg: c.bg } : {}),
          ...(c.b ? { b: true as const } : {}),
          ...(c.d ? { d: true as const } : {}),
          ...(c.i ? { i: true as const } : {}),
          ...(c.u ? { u: true as const } : {}),
        });
      }
    }
    rawLines.push(spans);
  }

  // 앞뒤 완전히 빈 줄은 덜어 내어 작은 미리보기 안에 실제 내용이 바로 보이게 한다.
  let firstNonEmpty = 0;
  while (firstNonEmpty < rawLines.length && rawLines[firstNonEmpty].length === 0) {
    firstNonEmpty++;
  }
  let lastNonEmpty = rawLines.length - 1;
  while (lastNonEmpty >= firstNonEmpty && rawLines[lastNonEmpty].length === 0) {
    lastNonEmpty--;
  }

  const lines = firstNonEmpty <= lastNonEmpty ? rawLines.slice(firstNonEmpty, lastNonEmpty + 1) : [];
  return {
    cols,
    rows: lines.length,
    totalRows,
    bg: defaultBg,
    fg: defaultFg,
    altBuffer,
    empty: lines.length === 0,
    lines,
  };
}

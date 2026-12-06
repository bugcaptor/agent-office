import { describe, expect, it } from "vitest";
import type { IBufferCell, IBufferLine, ITheme, Terminal } from "@xterm/xterm";
import { captureTerminalScreen } from "../terminalScreen";

interface MockCell {
  ch?: string;
  width?: number;
  fgMode?: "default" | "palette" | "rgb";
  fg?: number;
  bgMode?: "default" | "palette" | "rgb";
  bg?: number;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  inverse?: boolean;
  invisible?: boolean;
}

function makeCell(spec: MockCell = {}): IBufferCell {
  const fgMode = spec.fgMode ?? "default";
  const bgMode = spec.bgMode ?? "default";
  return {
    getWidth: () => spec.width ?? 1,
    getChars: () => spec.ch ?? "",
    getCode: () => (spec.ch ? spec.ch.codePointAt(0) ?? 0 : 0),
    getFgColorMode: () => 0,
    getBgColorMode: () => 0,
    getFgColor: () => spec.fg ?? 0,
    getBgColor: () => spec.bg ?? 0,
    isBold: () => (spec.bold ? 1 : 0),
    isItalic: () => (spec.italic ? 1 : 0),
    isDim: () => (spec.dim ? 1 : 0),
    isUnderline: () => (spec.underline ? 1 : 0),
    isBlink: () => 0,
    isInverse: () => (spec.inverse ? 1 : 0),
    isInvisible: () => (spec.invisible ? 1 : 0),
    isStrikethrough: () => 0,
    isOverline: () => 0,
    isFgRGB: () => fgMode === "rgb",
    isFgPalette: () => fgMode === "palette",
    isFgDefault: () => fgMode === "default",
    isBgRGB: () => bgMode === "rgb",
    isBgPalette: () => bgMode === "palette",
    isBgDefault: () => bgMode === "default",
    isAttributeDefault: () => fgMode === "default" && bgMode === "default" && !spec.bold && !spec.dim && !spec.italic && !spec.underline && !spec.inverse && !spec.invisible,
  };
}

function textRow(text: string, style: Omit<MockCell, "ch"> = {}): MockCell[] {
  return [...text].map((ch) => ({ ch, ...style }));
}

function makeTerminal(opts: {
  cols?: number;
  rows?: number;
  baseY?: number;
  type?: "normal" | "alternate";
  theme?: ITheme;
  lines: MockCell[][];
}): Terminal {
  const cols = opts.cols ?? 80;
  const rows = opts.rows ?? opts.lines.length;
  const baseY = opts.baseY ?? 0;
  const bufLines: IBufferLine[] = opts.lines.map((cells) => ({
    length: cells.length,
    isWrapped: false,
    getCell: (x) => (x < cells.length ? makeCell(cells[x]) : undefined),
    translateToString: () => cells.map((c) => (c.width === 0 ? "" : c.ch || " ")).join(""),
  }));
  return {
    cols,
    rows,
    options: { theme: opts.theme ?? { background: "#11121a", foreground: "#dde1f0", red: "#ee4455", green: "#33cc77" } },
    buffer: {
      active: {
        type: opts.type ?? "normal",
        cursorX: 0,
        cursorY: 0,
        viewportY: baseY,
        baseY,
        length: bufLines.length,
        getLine: (y: number) => bufLines[y],
        getNullCell: () => makeCell(),
      },
    },
  } as unknown as Terminal;
}

describe("captureTerminalScreen", () => {
  it("빈 화면은 empty=true, lines=[]로 반환한다", () => {
    const term = makeTerminal({
      rows: 4,
      lines: [textRow("   "), textRow(""), textRow("  "), []],
    });
    const snap = captureTerminalScreen(term);
    expect(snap.empty).toBe(true);
    expect(snap.lines).toEqual([]);
    expect(snap.rows).toBe(0);
    expect(snap.totalRows).toBe(4);
    expect(snap.bg).toBe("#11121a");
    expect(snap.fg).toBe("#dde1f0");
  });

  it("앞뒤 빈 줄과 배경 없는 꼬리 공백을 정리하고 같은 스타일을 병합한다", () => {
    const term = makeTerminal({
      cols: 40,
      rows: 5,
      lines: [
        textRow("   "),
        [...textRow("$ ", { fgMode: "palette", fg: 2, bold: true }), ...textRow("npm test   ")],
        textRow("PASS", { fgMode: "rgb", fg: 0x12ab34 }),
        textRow("   "),
        [],
      ],
    });
    const snap = captureTerminalScreen(term);
    expect(snap.empty).toBe(false);
    expect(snap.rows).toBe(2);
    expect(snap.lines).toEqual([
      [{ t: "$ ", fg: "#33cc77", b: true }, { t: "npm test" }],
      [{ t: "PASS", fg: "#12ab34" }],
    ]);
  });

  it("한글(폭 2 + 폭 0 연속 셀), 반전(inverse), 비가시(invisible), 256색과 배경 있는 공백을 정확히 처리한다", () => {
    const term = makeTerminal({
      rows: 2,
      type: "alternate",
      lines: [
        [
          { ch: "한", width: 2 },
          { ch: "", width: 0 },
          { ch: "글", width: 2 },
          { ch: "", width: 0 },
          { ch: "X", invisible: true },
          { ch: " ", bgMode: "palette", bg: 232 },
        ],
        [
          { ch: "R", inverse: true, fgMode: "palette", fg: 1, italic: true, underline: true, dim: true },
          { ch: "C", fgMode: "palette", fg: 196 },
        ],
      ],
    });
    const snap = captureTerminalScreen(term);
    expect(snap.altBuffer).toBe(true);
    expect(snap.lines).toEqual([
      [{ t: "한글 " }, { t: " ", bg: "#080808" }],
      [
        { t: "R", fg: "#11121a", bg: "#ee4455", d: true, i: true, u: true },
        { t: "C", fg: "#ff0000" },
      ],
    ]);
  });

  it("스크롤백이 있어도 baseY 기준 활성 화면만 캡처한다", () => {
    const term = makeTerminal({
      rows: 2,
      baseY: 2,
      lines: [
        textRow("old line 1"),
        textRow("old line 2"),
        textRow("active line 1"),
        textRow("active line 2"),
      ],
    });
    const snap = captureTerminalScreen(term);
    expect(snap.lines).toEqual([
      [{ t: "active line 1" }],
      [{ t: "active line 2" }],
    ]);
  });
});

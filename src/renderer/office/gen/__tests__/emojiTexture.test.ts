// @vitest-environment jsdom
// 실제 글리프 모양은 시스템 폰트에 맡기고, 표시 크기·샘플링·폴백 경로를 검증한다.
import { afterEach, describe, expect, it, vi } from "vitest";
import { bakeEmojiTexture } from "../emojiTexture";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("bakeEmojiTexture", () => {
  it("2d 컨텍스트가 없으면 던지지 않고 null을 낸다(jsdom·헤드리스 경로)", () => {
    const spy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null);
    expect(bakeEmojiTexture("🧪", 13, 0x112233)).toBeNull();
    expect(spy).toHaveBeenCalled();
  });

  it("아무것도 안 그려진 글리프(폰트 없음)는 null이다", () => {
    // 알파가 전부 0인 이미지 = 경계 상자 없음.
    const blank = {
      fillText: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      blank as unknown as ReturnType<HTMLCanvasElement["getContext"]>,
    );
    expect(bakeEmojiTexture("\u{1F9EA}\u{200D}\u{1F9EB}", 13)).toBeNull();
  });

  it("표시 크기와 글리프 비율을 유지하면서 확대에 쓸 고해상도 텍스처를 재사용한다", () => {
    const ctx = {
      fillText: vi.fn(),
      drawImage: vi.fn(),
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        const data = new Uint8ClampedArray(w * h * 4);
        // 세로로 긴 가짜 글리프(96×192)와 투명한 여백.
        for (let y = 32; y < 224; y++) data.fill(255, (y * w + 80) * 4, (y * w + 176) * 4);
        return { data };
      },
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      ctx as unknown as ReturnType<HTMLCanvasElement["getContext"]>,
    );
    const tex = bakeEmojiTexture("🧫", 8)!;
    expect(tex.width).toBe(4);
    expect(tex.height).toBe(8);
    // 6배 확대, DPR 2에서도 월드 px 격자로 미리 뭉개지지 않는다.
    expect(tex.source.pixelHeight).toBeGreaterThanOrEqual(tex.height * 6 * 2);
    expect(tex.source.scaleMode).toBe("linear");
    expect(tex.source.autoGenerateMipmaps).toBe(true);
    expect(bakeEmojiTexture("🧫", 8)).toBe(tex);
    expect(ctx.fillText).toHaveBeenCalledTimes(1);
  });
});

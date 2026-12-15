// src/renderer/office/tower/fitText.ts
//
// 간판·쪽지·멀리 보기 이름을 폭에 맞춰 줄이는 순수 규칙. 이모지(`🕷️`·`👩‍💻`처럼 코드 여러 개로 된 글자)가 반으로 잘리지 않게
// 사람이 보는 글자 단위로 자른다.

/** 사람이 보는 글자 단위로 나눈다. `Intl.Segmenter`가 없는 곳은 코드 포인트 단위. */
export function graphemes(text: string): string[] {
  const Segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: "grapheme" }) => { segment(text: string): Iterable<{ segment: string }> } }).Segmenter;
  return Segmenter ? Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment) : Array.from(text);
}

/** `fits`가 받아들일 때까지 뒤에서 한 글자씩 줄이고 `…`를 붙인다. 한 글자까지 줄여도 안 맞으면 그대로 둔다. 마지막으로 시험한 글을 돌려준다. */
export function fitText(text: string, fits: (text: string) => boolean): string {
  if (fits(text)) return text;
  const parts = graphemes(text);
  let shown = text;
  for (let n = parts.length - 1; n >= 1; n--) {
    shown = `${parts.slice(0, n).join("").trimEnd()}…`;
    if (fits(shown)) break;
  }
  return shown;
}

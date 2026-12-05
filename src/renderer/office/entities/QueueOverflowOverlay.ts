// src/renderer/office/entities/QueueOverflowOverlay.ts
//
// 보스 책상 앞 줄이 슬롯 수를 넘을 때 맨 뒤 슬롯 다음 칸에 띄우는 "+N" 표지. 줄에 못 선 답 대기 캐릭터가
// 몇 명 더 있는지 알린다(그 캐릭터들은 자리나 탕비실에서 "!"를 띄운 채 기다린다).
//
// 글씨는 휴가 팻말과 같은 규칙이다: 월드 배율에서 비정수 리샘플링으로 깨지지 않게 `setTextScale(1/S)`로
// 상쇄한다. 문구는 호스트가 넣는다(`setFormat`) — 오피스 모듈은 i18n 전역을 부르지 않는다(웹 타워가 같은 코드를 쓴다).
// 언어가 바뀌면 호스트가 새 문구 함수를 다시 넣는다.
import { Container, Graphics, Text } from "pixi.js";

/** 줄에 못 선 인원 → 표지 문구. */
export type QueueMoreFormat = (count: number) => string;

export const DEFAULT_QUEUE_MORE: QueueMoreFormat = (count) => `+${count}`;

const PAD_X = 3;
const HEIGHT = 9;
const FONT_SIZE = 11;

export class QueueOverflowOverlay {
  readonly root = new Container();
  private pill = new Graphics();
  private label: Text;
  private count = 0;
  private textScale = 1;
  private hidden = false;

  constructor(private format: QueueMoreFormat = DEFAULT_QUEUE_MORE) {
    this.label = new Text({
      text: "",
      style: { fontFamily: "DungGeunMo", fontSize: FONT_SIZE, fill: 0x3a2600 },
      // 해상도는 렌더러를 따른다(타워는 기기 픽셀 비율) — 배율을 상쇄하므로 1글자 픽셀 = 1 화면 픽셀.
    });
    this.label.anchor.set(0.5, 0.5);
    this.root.addChild(this.pill, this.label);
    this.root.visible = false;
  }

  /** 줄에 못 선 인원. 0이면 숨긴다. */
  setCount(n: number): void {
    if (n === this.count) return;
    this.count = n;
    this.refresh();
  }

  /** 문구 함수를 바꾼다(언어가 바뀌었을 때). */
  setFormat(format: QueueMoreFormat): void {
    if (format === this.format) return;
    this.format = format;
    this.refresh();
  }

  /** 월드가 숨으면(다른 층을 보는 동안) 함께 숨는다. */
  setHidden(hidden: boolean): void {
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    this.refresh();
  }

  /** 표지 문구(테스트·진단용). 숨겨져 있으면 빈 문자열. */
  get text(): string {
    return this.root.visible ? this.label.text : "";
  }

  /** 월드 배율 상쇄(1/S). */
  setTextScale(scale: number): void {
    if (scale === this.textScale) return;
    this.textScale = scale;
    this.label.scale.set(scale);
    this.paint();
  }

  destroy(): void {
    this.root.destroy({ children: true });
  }

  private refresh(): void {
    this.root.visible = this.count > 0 && !this.hidden;
    if (!this.root.visible) return;
    this.label.text = this.format(this.count);
    this.paint();
  }

  /**
   * 글씨 폭(월드 px)에 맞춘 노란 알약. 알림 "!" 뱃지와 같은 색이라 답 대기 인원임을 알 수 있다. 폭은 글자 수로
   * 어림한다(DungGeunMo는 고정폭: 반각 ≈ 글꼴 크기의 절반, 한글·한자 ≈ 글꼴 크기) — 글씨를 재지 않으니 캔버스가
   * 없는 곳(테스트)에서도 그린다.
   */
  private paint(): void {
    if (!this.root.visible) return;
    let em = 0;
    for (const ch of this.label.text) em += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 1 : 0.5;
    const textW = em * FONT_SIZE * this.textScale;
    const w = Math.max(HEIGHT, Math.ceil(textW) + PAD_X * 2);
    this.pill
      .clear()
      .roundRect(-w / 2, -HEIGHT / 2, w, HEIGHT, 3)
      .fill(0xffcc33)
      .stroke({ width: 1, color: 0x8a5a00 });
  }
}

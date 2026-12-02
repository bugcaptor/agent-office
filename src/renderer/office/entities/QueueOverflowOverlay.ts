// src/renderer/office/entities/QueueOverflowOverlay.ts
//
// 보스 책상 앞 줄이 슬롯 수를 넘을 때 맨 뒤 슬롯 다음 칸에 띄우는 "+N" 표지. 줄에 못 선 답 대기 캐릭터가
// 몇 명 더 있는지 알린다(그 캐릭터들은 자리나 탕비실에서 "!"를 띄운 채 기다린다).
//
// 글씨는 휴가 팻말과 같은 규칙이다: 월드 배율에서 비정수 리샘플링으로 깨지지 않게 `setTextScale(1/S)`로
// 상쇄하고, React 밖이라 언어가 바뀌면 `languageChanged`를 구독해 문구만 갈아 끼운다. 구독은 표지가 보이는
// 동안만 둔다(월드마다 하나씩 있어도 평소엔 리스너가 늘지 않는다).
import { Container, Graphics, Text } from "pixi.js";

import { i18n, t } from "../../i18n";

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
  private listening = false;
  private readonly onLanguageChanged = (): void => this.refresh();

  constructor() {
    this.label = new Text({
      text: "",
      style: { fontFamily: "DungGeunMo", fontSize: FONT_SIZE, fill: 0x3a2600 },
      resolution: 2,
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
    this.listen(false);
    this.root.destroy({ children: true });
  }

  private refresh(): void {
    this.root.visible = this.count > 0 && !this.hidden;
    this.listen(this.root.visible);
    if (!this.root.visible) return;
    this.label.text = t("office:queue.more", { count: this.count });
    this.paint();
  }

  private listen(on: boolean): void {
    if (on === this.listening) return;
    this.listening = on;
    if (on) i18n.on("languageChanged", this.onLanguageChanged);
    else i18n.off("languageChanged", this.onLanguageChanged);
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

// src/renderer/office/entities/EmoteOverlay.ts
//
// 감정 이모지 말풍선: 머리 위 작은 흰 말풍선 안에 이모지 하나(☕·😌·😋 …)를 잠깐 띄운다.
// 커피를 즐기는 캐릭터가 모금마다 기분을 보여 줄 때 쓴다(CharacterEntity가 언제·무엇을 정한다).
//
// 이모지는 주변 픽셀아트와 달리 시스템 글리프의 부드러운 윤곽을 유지한다.
// 굽기에 실패하면 빈 말풍선을 띄우지 않고 상태(`emoji`)만 남긴다.
//
// 연출: 처음 POP_MS 동안 작게 시작해 커지고(톡), 마지막 FADE_MS 동안 흐려진다.
import { Container, Graphics, Sprite } from "pixi.js";
import { bakeEmojiTexture } from "../gen/emojiTexture";

const EMOJI_WORLD_PX = 8;
const POP_MS = 140;
const FADE_MS = 260;

export class EmoteOverlay {
  readonly root = new Container();
  private bubble = new Graphics();
  private icon = new Sprite();
  private current: string | null = null;
  private t = 0;
  private durationMs = 0;

  constructor() {
    // 몸통 12×11 + 머리 쪽으로 내린 꼬리(생각 말풍선과 같은 결).
    this.bubble.roundRect(-6, -12, 12, 11, 3).fill(0xffffff).stroke({ width: 1, color: 0x555555 });
    this.bubble.poly([-2, -1, 2, -1, 0, 2]).fill(0xffffff);
    this.bubble.moveTo(-2, -1).lineTo(0, 2).lineTo(2, -1).stroke({ width: 1, color: 0x555555 });
    this.icon.anchor.set(0.5, 0.5);
    this.icon.position.set(0, -6.5);
    this.root.addChild(this.bubble, this.icon);
    this.root.visible = false;
  }

  /** 지금 띄운 이모지(없으면 null). 굽기에 실패해 그림이 안 보여도 값은 남는다. */
  get emoji(): string | null {
    return this.current;
  }

  get visible(): boolean {
    return this.root.visible;
  }

  /** `emoji`를 `durationMs` 동안 띄운다(떠 있던 것은 바꿔 낀다). */
  show(emoji: string, durationMs: number): void {
    this.current = emoji;
    this.t = 0;
    this.durationMs = durationMs;
    const tex = bakeEmojiTexture(emoji, EMOJI_WORLD_PX);
    if (tex) this.icon.texture = tex;
    this.root.visible = tex !== null;
    this.paint();
  }

  hide(): void {
    this.current = null;
    this.root.visible = false;
  }

  /** dt: ms. 시간이 다 되면 스스로 숨는다. */
  update(dt: number): void {
    if (this.current === null) return;
    this.t += dt;
    if (this.t >= this.durationMs) {
      this.hide();
      return;
    }
    if (this.root.visible) this.paint();
  }

  private paint(): void {
    const pop = Math.min(1, this.t / POP_MS);
    this.root.scale.set(0.6 + 0.4 * pop);
    const left = this.durationMs - this.t;
    this.root.alpha = left < FADE_MS ? Math.max(0, left / FADE_MS) : 1;
  }

  destroy(): void {
    this.root.destroy({ children: true });
  }
}

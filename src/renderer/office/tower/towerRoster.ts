// src/renderer/office/tower/towerRoster.ts
//
// 타워 위에 붙는 씬 밖 캐릭터 고르기(DOM). 캐릭터가 로비에 몰려 겹치면 씬에서 누르기 어려워 둘을 둔다.
// - 캐릭터 목록(`TowerRoster`): 오른쪽 아래에 크게 보는 건물의 모든 캐릭터 얼굴·이름을 답 대기 → 일하는 중 → 쉬는 중으로 묶어
//   세로로 보인다. 얼굴은 씬이 실제로 그리는 앞모습(`TowerScene.drawFace`)이라 올린 시트·다른 머신 캐릭터도 같다. 누르면
//   그 층으로 카메라를 옮기고 씬에서 누른 것과 같이 연다(`tapAgent`). 쉬는 캐릭터를 마우스로 누르면 호스트가 그 캐릭터로 시작할
//   저장소를 고르게 한다(`startCharacter`, 앱은 저장소로 시작 검색). 쉬는 캐릭터는 마우스로 층에 끌어 놓으면 그 저장소에서
//   시작하고, 터치로 누르면 씬처럼 고른다(층을 누르면 시작). 마우스를 올리면 호스트 hover 카드를 띄우고 씬에서 앞으로 올린다.
//   아래 단추로 접고 편다(창 localStorage에 기억). 좁은 화면이면 이름을 빼고 얼굴만.
// - 겹침 고르기(`CrowdPicker`): 씬에서 누른 자리에 캐릭터가 여럿 겹쳐 있으면 그 자리에 작은 얼굴·이름 목록을 띄운다.
// 모양은 호스트 CSS에 기대지 않게 여기서 정한다(`mountTower`의 배율 단추와 같은 규칙).
import type { TowerScene } from "./TowerScene";
import type { TowerCharacter, TowerHost } from "./towerTypes";

export type RosterState = "waiting" | "working" | "idle";

export interface RosterEntry {
  id: string;
  name: string;
  state: RosterState;
}

const STATE_RANK: Record<RosterState, number> = { waiting: 0, working: 1, idle: 2 };

export function rosterState(c: Pick<TowerCharacter, "waiting" | "atWork">): RosterState {
  return c.waiting ? "waiting" : c.atWork ? "working" : "idle";
}

/** 목록 순서: 답 대기 → 일하는 중 → 쉬는 중, 묶음 안은 스냅샷 순서. */
export function rosterEntries(characters: readonly TowerCharacter[]): RosterEntry[] {
  return characters
    .map((c, i) => ({ i, e: { id: c.id, name: c.profile.name || c.id, state: rosterState(c) } }))
    .sort((a, b) => STATE_RANK[a.e.state] - STATE_RANK[b.e.state] || a.i - b.i)
    .map((x) => x.e);
}

const STATE_CSS: Record<RosterState, string> = { waiting: "#ff8a1f", working: "#3ddc84", idle: "#6b7385" };
/** 얼굴 칸 CSS px(캔버스는 기기 밀도만큼 더 크게 그린다). */
const FACE_PX = 26;
/** 이 폭보다 좁은 타워면 이름을 빼고 얼굴만. */
const NAMES_MIN_WIDTH = 520;
/** 이만큼 움직여야 끌기(그 전엔 누르기). */
const DRAG_START_PX = 6;
const COLLAPSED_KEY = "agent-office.tower.roster.collapsed";
const FONT = "12px/1.2 DungGeunMo, monospace";

function faceCanvas(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  const dpr = Math.max(1, Math.round(globalThis.devicePixelRatio || 1));
  c.width = FACE_PX * dpr;
  c.height = FACE_PX * dpr;
  c.style.cssText = `width:${FACE_PX}px;height:${FACE_PX}px;image-rendering:pixelated;flex:none;background:rgba(255,255,255,0.06);border-radius:2px`;
  return c;
}

function nameSpan(name: string): HTMLSpanElement {
  const s = document.createElement("span");
  s.textContent = name;
  s.style.cssText = "max-width:84px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
  return s;
}

function itemButton(e: RosterEntry, className: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.dataset.agent = e.id;
  b.dataset.state = e.state;
  b.setAttribute("aria-label", e.name);
  b.style.cssText = [
    "display:flex", "align-items:center", "gap:5px", "padding:1px 5px 1px 1px", "margin:0", "min-height:28px",
    "background:transparent", "color:#e8ecf4", "border:1px solid transparent", `border-left:3px solid ${STATE_CSS[e.state]}`,
    "border-radius:2px", `font:${FONT}`, "text-align:left", "cursor:pointer", "flex:none",
  ].join(";");
  b.addEventListener("mouseenter", () => { b.style.background = "rgba(255,255,255,0.12)"; });
  b.addEventListener("mouseleave", () => { b.style.background = "transparent"; });
  return b;
}

function readCollapsed(): boolean {
  try {
    return globalThis.localStorage?.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCollapsed(on: boolean): void {
  try {
    globalThis.localStorage?.setItem(COLLAPSED_KEY, on ? "1" : "0");
  } catch {
    // 저장 못 해도 이번 화면은 그대로 간다.
  }
}

/** 오른쪽 아래 캐릭터 목록. */
export class TowerRoster {
  readonly root = document.createElement("div");
  private list = document.createElement("div");
  private toggle = document.createElement("button");
  private collapsed = readCollapsed();
  private key = "";
  private entries: RosterEntry[] = [];
  private items = new Map<string, { b: HTMLButtonElement; face: HTMLCanvasElement }>();
  private picked: string | null = null;
  /** 지금 누른 항목(끌기 판정 중). */
  private press: { id: string; x: number; y: number; pointerType: string; dragging: boolean } | null = null;
  /** 끌기로 끝난 누름의 click을 거른다. */
  private swallowClick = false;
  private lastPointerType = "mouse";
  private hovered: string | null = null;

  constructor(private el: HTMLElement, private scene: TowerScene, private host: TowerHost) {
    this.root.className = "tower-roster";
    this.root.style.cssText = [
      "position:absolute", "right:8px", "bottom:8px", "z-index:2", "display:flex", "flex-direction:column", "align-items:flex-end",
      "gap:4px", "max-height:calc(100% - 16px)", "pointer-events:none",
    ].join(";");
    this.list.className = "tower-roster-list";
    this.list.setAttribute("role", "list");
    this.list.style.cssText = [
      "display:flex", "flex-direction:column", "gap:1px", "padding:3px", "min-height:0", "overflow-y:auto", "overflow-x:hidden",
      "background:rgba(10,14,22,0.8)", "border:1px solid rgba(255,255,255,0.28)", "border-radius:3px", "pointer-events:auto",
      "touch-action:pan-y", "scrollbar-width:thin",
    ].join(";");
    this.toggle.type = "button";
    this.toggle.className = "tower-roster-toggle";
    this.toggle.style.cssText = [
      "height:26px", "padding:0 8px", "background:rgba(10,14,22,0.78)", "color:#e8ecf4", "border:1px solid rgba(255,255,255,0.28)",
      "border-radius:3px", `font:${FONT}`, "cursor:pointer", "pointer-events:auto", "flex:none", "white-space:nowrap",
    ].join(";");
    this.toggle.addEventListener("click", () => {
      this.collapsed = !this.collapsed;
      writeCollapsed(this.collapsed);
      this.render();
    });
    this.root.append(this.list, this.toggle);
    this.list.addEventListener("pointerdown", this.onDown);
    this.list.addEventListener("click", this.onClick);
    this.list.addEventListener("mouseover", this.onOver);
    this.list.addEventListener("mouseleave", () => this.hover(null));
  }

  /** 씬의 캐릭터·호스트 문구로 다시 그린다. */
  render(): void {
    const text = this.host.snapshot().text;
    this.entries = rosterEntries(this.scene.characters());
    const count = this.entries.length;
    const label = text.roster ? text.roster(count) : String(count);
    this.toggle.textContent = `${label} ${this.collapsed ? "▴" : "▾"}`;
    this.toggle.title = label;
    this.toggle.setAttribute("aria-expanded", String(!this.collapsed));
    this.root.style.display = count ? "flex" : "none";
    this.list.style.display = this.collapsed ? "none" : "flex";
    const names = this.el.clientWidth === 0 || this.el.clientWidth >= NAMES_MIN_WIDTH;
    const key = JSON.stringify([names, this.entries]);
    if (key !== this.key) {
      this.key = key;
      this.rebuild(names);
    }
    for (const [id, it] of this.items) this.scene.drawFace(id, it.face);
    this.markPicked();
  }

  /** 터치로 고른 캐릭터(씬 `onPickChanged`). */
  setPicked(agentId: string | null): void {
    this.picked = agentId;
    this.markPicked();
  }

  destroy(): void {
    this.endPress(true);
    this.hover(null);
    this.root.remove();
  }

  private rebuild(names: boolean): void {
    this.list.replaceChildren();
    this.items.clear();
    let prev: RosterState | null = null;
    for (const e of this.entries) {
      const b = itemButton(e, "tower-roster-item");
      b.setAttribute("role", "listitem");
      if (prev && prev !== e.state) b.style.marginTop = "4px";
      prev = e.state;
      const face = faceCanvas();
      b.append(face);
      if (names) b.append(nameSpan(e.name));
      else b.title = e.name;
      this.list.append(b);
      this.items.set(e.id, { b, face });
    }
  }

  private markPicked(): void {
    for (const [id, it] of this.items) it.b.style.borderColor = id === this.picked ? "#ffe9a8" : "transparent";
    for (const [id, it] of this.items) it.b.style.borderLeftColor = STATE_CSS[this.entries.find((e) => e.id === id)?.state ?? "idle"];
  }

  private itemOf(target: EventTarget | null): string | null {
    const b = (target as HTMLElement | null)?.closest?.(".tower-roster-item") as HTMLElement | null;
    return b?.dataset.agent ?? null;
  }

  private draggable(id: string): boolean {
    const c = this.scene.characters().find((x) => x.id === id);
    return this.scene.isHere && !!c && !c.atWork;
  }

  private onOver = (ev: MouseEvent): void => {
    const id = this.itemOf(ev.target);
    if (id !== this.hovered) this.hover(id, ev.target as HTMLElement);
  };

  /** 항목을 가리킨다: 씬에서 앞으로 올리고 호스트 hover 카드를 띄운다(창 좌표, 목록 왼쪽 옆). */
  private hover(id: string | null, target?: HTMLElement): void {
    this.hovered = id;
    this.scene.raiseAgent(id);
    if (!id || !target) {
      this.host.bus.emitAgentHoverChanged(null, 0, 0);
      return;
    }
    const b = (target.closest(".tower-roster-item") as HTMLElement | null) ?? target;
    const r = b.getBoundingClientRect();
    const l = this.list.getBoundingClientRect();
    this.host.bus.emitAgentHoverChanged(id, l.left, r.top + r.height / 2, "left");
  }

  private onDown = (ev: PointerEvent): void => {
    this.lastPointerType = ev.pointerType || "mouse";
    const id = this.itemOf(ev.target);
    if (!id || ev.button !== 0) return;
    this.press = { id, x: ev.clientX, y: ev.clientY, pointerType: this.lastPointerType, dragging: false };
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("pointercancel", this.onCancel);
  };

  private onMove = (ev: PointerEvent): void => {
    const p = this.press;
    if (!p) return;
    if (!p.dragging) {
      // 터치는 목록 굴리기라 끌어 시작하지 않는다(터치는 눌러 고르고 층을 누른다).
      if (p.pointerType === "touch" || !this.draggable(p.id)) return;
      if (Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < DRAG_START_PX) return;
      p.dragging = true;
      this.items.get(p.id)?.b.style.setProperty("opacity", "0.5");
      this.hover(null);
    }
    const ok = this.scene.dragAgentOver(p.id, ev.clientX, ev.clientY);
    document.documentElement.style.cursor = ok ? "copy" : "no-drop";
  };

  private onUp = (ev: PointerEvent): void => {
    const p = this.press;
    if (p?.dragging) {
      this.swallowClick = true;
      this.scene.dropAgent(p.id, ev.clientX, ev.clientY);
    }
    this.endPress(false);
  };

  private onCancel = (): void => this.endPress(true);

  private endPress(cancel: boolean): void {
    const p = this.press;
    this.press = null;
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    window.removeEventListener("pointercancel", this.onCancel);
    if (!p?.dragging) return;
    document.documentElement.style.cursor = "";
    this.items.get(p.id)?.b.style.removeProperty("opacity");
    if (cancel) this.scene.cancelAgentDrag();
  }

  private onClick = (ev: MouseEvent): void => {
    const id = this.itemOf(ev.target);
    if (this.swallowClick) {
      this.swallowClick = false;
      return;
    }
    if (!id) return;
    // 키보드(Enter·Space)는 pointerdown 없이 click만 온다 — 마우스처럼 연다.
    const pointerType = ev.detail === 0 ? "mouse" : this.lastPointerType;
    this.lastPointerType = "mouse";
    activateAgent(this.scene, this.host, id, pointerType);
  };
}

/**
 * 목록에서 캐릭터를 골랐다: 터치로 이 머신의 쉬는 캐릭터면 씬처럼 고르고(층을 누르면 시작), 마우스·키보드로 쉬는 캐릭터면 호스트가
 * 그 캐릭터로 시작할 저장소를 고르게 하고(`startCharacter`), 아니면 그 층으로 옮겨 연다.
 */
function activateAgent(scene: TowerScene, host: TowerHost, id: string, pointerType: string): void {
  const c = scene.characters().find((x) => x.id === id);
  if (pointerType === "touch" && scene.isHere && c && !c.atWork) {
    scene.tapAgent(id, pointerType);
    return;
  }
  if (scene.isHere && c && rosterState(c) === "idle" && host.startCharacter) {
    host.startCharacter(id);
    return;
  }
  scene.focusAgent(id);
  scene.tapAgent(id, pointerType);
}

/** 씬에서 누른 자리에 겹친 캐릭터를 고르는 작은 창. */
export class CrowdPicker {
  readonly root = document.createElement("div");
  private ids: string[] = [];
  private lastPointerType = "mouse";

  constructor(private el: HTMLElement, private scene: TowerScene, private host: TowerHost) {
    this.root.className = "tower-crowd";
    this.root.setAttribute("role", "menu");
    this.root.style.cssText = [
      "position:absolute", "z-index:3", "display:none", "flex-direction:column", "gap:1px", "padding:3px",
      "background:rgba(10,14,22,0.92)", "border:1px solid rgba(255,214,120,0.6)", "border-radius:3px",
      "max-height:calc(100% - 16px)", "overflow-y:auto",
    ].join(";");
    this.root.addEventListener("pointerdown", (ev) => { this.lastPointerType = ev.pointerType || "mouse"; });
    this.root.addEventListener("click", (ev) => {
      const b = (ev.target as HTMLElement).closest?.(".tower-crowd-item") as HTMLElement | null;
      const id = b?.dataset.agent;
      if (!id) return;
      const pointerType = ev.detail === 0 ? "mouse" : this.lastPointerType;
      this.close();
      // 씬에서 그 캐릭터를 바로 누른 것과 같다(카메라는 이미 그 자리를 보고 있다).
      this.scene.tapAgent(id, pointerType);
    });
    this.root.addEventListener("mouseover", (ev) => {
      const b = (ev.target as HTMLElement).closest?.(".tower-crowd-item") as HTMLElement | null;
      this.scene.raiseAgent(b?.dataset.agent ?? null);
    });
    this.root.addEventListener("mouseleave", () => this.scene.raiseAgent(null));
  }

  get isOpen(): boolean {
    return this.root.style.display !== "none";
  }

  /** 캔버스 좌표(x, y) 근처에 연다. */
  open(agentIds: string[], x: number, y: number): void {
    const byId = new Map(this.scene.characters().map((c) => [c.id, c]));
    this.ids = agentIds.filter((id) => byId.has(id));
    if (this.ids.length < 2) return;
    this.root.replaceChildren();
    for (const id of this.ids) {
      const c = byId.get(id)!;
      const b = itemButton({ id, name: c.profile.name || id, state: rosterState(c) }, "tower-crowd-item");
      b.setAttribute("role", "menuitem");
      const face = faceCanvas();
      b.append(face, nameSpan(c.profile.name || id));
      this.root.append(b);
      this.scene.drawFace(id, face);
    }
    this.root.style.display = "flex";
    // 누른 캐릭터 위에 떠 있던 hover 카드가 창을 덮지 않게 내린다.
    this.host.bus.emitAgentHoverChanged(null, 0, 0);
    // 누른 자리 오른쪽 아래, 타워 밖으로 나가지 않게.
    const w = this.el.clientWidth;
    const h = this.el.clientHeight;
    const rw = this.root.offsetWidth;
    const rh = this.root.offsetHeight;
    const left = Math.max(4, Math.min(x + 8, w - rw - 4));
    const top = Math.max(4, Math.min(y - rh / 2, h - rh - 4));
    this.root.style.left = `${Math.round(left)}px`;
    this.root.style.top = `${Math.round(top)}px`;
    document.addEventListener("pointerdown", this.onOutside, true);
    document.addEventListener("keydown", this.onKey, true);
    this.el.addEventListener("wheel", this.onWheel, { passive: true });
    (this.root.firstElementChild as HTMLElement | null)?.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.isOpen) return;
    this.root.style.display = "none";
    this.root.replaceChildren();
    this.ids = [];
    this.scene.raiseAgent(null);
    document.removeEventListener("pointerdown", this.onOutside, true);
    document.removeEventListener("keydown", this.onKey, true);
    this.el.removeEventListener("wheel", this.onWheel);
  }

  /** 캐릭터가 바뀌었다: 고를 캐릭터가 둘 미만으로 줄면 닫는다. */
  sync(): void {
    if (!this.isOpen) return;
    const known = new Set(this.scene.characters().map((c) => c.id));
    if (this.ids.filter((id) => known.has(id)).length < 2) this.close();
  }

  destroy(): void {
    this.close();
    this.root.remove();
  }

  private onOutside = (ev: PointerEvent): void => {
    if (!this.root.contains(ev.target as Node)) this.close();
  };

  private onKey = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      this.close();
    }
  };

  private onWheel = (): void => this.close();
}

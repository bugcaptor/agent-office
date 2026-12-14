// src/renderer/office/tower/mountTower.ts
//
// 저장소 타워를 DOM 요소에 붙인다. 앱(`renderer/tower/TowerCanvas.tsx`)과 웹(저장소 탭)이 같은 진입점을 쓴다.
// 부를 때마다 자기 캔버스를 만든다 — 캔버스 하나는 WebGL 문맥 하나만 쥘 수 있어, React StrictMode의 두 번 마운트에서
// 버려진 쪽 파기가 살아 있는 쪽 문맥을 건드리지 않게 한다.
// 왼쪽 아래에 배율 단추(키우기·줄이기·맞춤)를 DOM으로 붙인다 — 호스트의 CSS에 기대지 않게 모양은 여기서 정한다. `el`은
// 위치가 정해진(relative·absolute) 요소여야 한다. 캔버스는 브라우저 터치 굴림·확대를 막는다(`touch-action: none`) —
// 타워가 손가락 끌기·오므리기를 직접 받는다. 터치로 로비 캐릭터를 고르면 위쪽 가운데에 ‘층을 누르면 시작’ 안내를 띄운다.
// 오른쪽 아래에 캐릭터 목록을, 씬에서 겹친 캐릭터를 누르면 그 자리에 고르기 창을 붙인다(`towerRoster.ts`).
// 그리기 쉬기(`setIdlePause`)에 들어가면 타워 전체를 어둡게 덮고 가운데에 다시 그리기 단추를 띄운다(덮개 어디를 눌러도 깬다).
import type { ThemeDef } from "../../theme/themes";
import { TowerScene } from "./TowerScene";
import { CrowdPicker, TowerRoster } from "./towerRoster";
import type { TowerHandle, TowerHost, TowerText } from "./towerTypes";

export interface MountTowerOptions {
  theme?: ThemeDef;
  /** 이 머신 건물의 풍경(`@shared/scenes` id, 없으면 사무실). 나중에는 `setScene`. */
  scene?: string;
  /** 기억한 보기가 없는 건물의 첫 보기를 멀리 보기로(폰). */
  startFar?: boolean;
}

/** 터치 고르기 안내(위쪽 가운데). */
function pickHint(): HTMLDivElement {
  const hint = document.createElement("div");
  hint.className = "tower-pick";
  hint.setAttribute("role", "status");
  hint.style.cssText = [
    "position:absolute", "left:50%", "top:8px", "transform:translateX(-50%)", "z-index:2", "max-width:calc(100% - 24px)",
    "padding:5px 10px", "background:rgba(10,14,22,0.85)", "color:#ffe9a8", "border:1px solid rgba(255,214,120,0.6)",
    "border-radius:3px", "font:13px/1.3 DungGeunMo, monospace", "text-align:center", "pointer-events:none", "display:none",
  ].join(";");
  return hint;
}

const BUTTON_STYLE = [
  "width:26px", "height:26px", "padding:0", "display:flex", "align-items:center", "justify-content:center",
  "background:rgba(10,14,22,0.78)", "color:#e8ecf4", "border:1px solid rgba(255,255,255,0.28)", "border-radius:3px",
  "font:14px/1 DungGeunMo, monospace", "cursor:pointer",
].join(";");

/** 그리기 쉬기 덮개(타워 전체, 가운데 안내와 다시 그리기 단추). */
function idleCover(onResume: () => void): { root: HTMLDivElement; relabel: (text: TowerText) => void; show: (on: boolean) => void } {
  const root = document.createElement("div");
  root.className = "tower-idle";
  root.dataset.towerIdle = "1";
  root.style.cssText = [
    "position:absolute", "inset:0", "z-index:3", "display:none", "flex-direction:column", "align-items:center",
    "justify-content:center", "gap:10px", "background:rgba(6,9,15,0.45)", "cursor:pointer",
  ].join(";");
  const note = document.createElement("div");
  note.style.cssText = [
    "padding:4px 10px", "background:rgba(10,14,22,0.85)", "color:#c9d2e3", "border-radius:3px",
    "font:13px/1.3 DungGeunMo, monospace", "text-align:center", "max-width:calc(100% - 24px)",
  ].join(";");
  const button = document.createElement("button");
  button.type = "button";
  button.style.cssText = [
    "padding:8px 16px", "background:rgba(10,14,22,0.9)", "color:#ffe9a8", "border:1px solid rgba(255,214,120,0.7)",
    "border-radius:3px", "font:15px/1 DungGeunMo, monospace", "cursor:pointer",
  ].join(";");
  root.append(note, button);
  root.addEventListener("click", (e) => {
    e.stopPropagation();
    onResume();
  });
  return {
    root,
    relabel: (text) => {
      note.textContent = text.idlePaused ?? "";
      note.style.display = text.idlePaused ? "block" : "none";
      button.textContent = text.idleResume ?? "▶";
    },
    show: (on) => {
      root.style.display = on ? "flex" : "none";
      if (on) button.focus({ preventScroll: true });
    },
  };
}

function zoomBar(scene: TowerScene, text: () => TowerText): { root: HTMLDivElement; relabel: () => void } {
  const root = document.createElement("div");
  root.className = "tower-zoom";
  root.style.cssText = "position:absolute;left:8px;bottom:8px;display:flex;flex-direction:column;gap:4px;z-index:2";
  const make = (glyph: string, key: "zoomIn" | "zoomOut" | "zoomFit", act: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = glyph;
    b.dataset.zoom = key;
    b.style.cssText = BUTTON_STYLE;
    b.addEventListener("click", act);
    root.appendChild(b);
    return { b, key };
  };
  const buttons = [
    make("+", "zoomIn", () => scene.zoomBy(1)),
    make("−", "zoomOut", () => scene.zoomBy(-1)),
    make("◎", "zoomFit", () => scene.fit()),
  ];
  const relabel = () => {
    const t = text();
    for (const { b, key } of buttons) {
      b.title = t[key];
      b.setAttribute("aria-label", t[key]);
    }
  };
  relabel();
  return { root, relabel };
}

export function mountTower(el: HTMLElement, host: TowerHost, options: MountTowerOptions = {}): TowerHandle {
  const canvas = document.createElement("canvas");
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.dataset.tower = "1";
  canvas.style.touchAction = "none";
  el.appendChild(canvas);
  const hint = pickHint();
  const showPick = (agentId: string | null) => {
    const snap = host.snapshot();
    const name = agentId ? snap.characters.find((c) => c.id === agentId)?.profile.name : undefined;
    const text = name && snap.text.pickFloor ? snap.text.pickFloor(name) : "";
    hint.textContent = text;
    hint.style.display = text ? "block" : "none";
    if (agentId) hint.dataset.agent = agentId;
    else delete hint.dataset.agent;
  };
  let roster: TowerRoster | null = null;
  let crowd: CrowdPicker | null = null;
  let cover: ReturnType<typeof idleCover> | null = null;
  const scene = new TowerScene({
    canvas,
    host,
    theme: options.theme,
    scene: options.scene,
    startFar: options.startFar,
    onPickChanged: (agentId) => {
      showPick(agentId);
      roster?.setPicked(agentId);
    },
    onCharactersChanged: () => {
      roster?.render();
      crowd?.sync();
    },
    onCrowd: (ids, x, y) => crowd?.open(ids, x, y),
    onIdlePausedChanged: (paused) => cover?.show(paused),
  });
  cover = idleCover(() => scene.wakeIdle());
  cover.relabel(host.snapshot().text);
  roster = new TowerRoster(el, scene, host);
  crowd = new CrowdPicker(el, scene, host);
  const bar = zoomBar(scene, () => host.snapshot().text);
  el.appendChild(bar.root);
  el.appendChild(hint);
  el.appendChild(roster.root);
  el.appendChild(crowd.root);
  el.appendChild(cover.root);
  roster.render();
  // 문구(언어)·폭(이름 보이기)이 바뀌면 목록 머리·이름을 다시 맞춘다. 캐릭터가 바뀐 것은 씬이 다시 세운 뒤 알린다.
  const offText = host.subscribe(() => {
    bar.relabel();
    cover?.relabel(host.snapshot().text);
    roster?.render();
  });
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => roster?.render()) : null;
  ro?.observe(el);
  let disposed = false;
  scene.init().then(() => {
    if (disposed) scene.destroy();
  }).catch((err) => console.warn("tower: init failed", err));
  return {
    setTheme: (theme) => scene.setTheme(theme),
    setScene: (id) => scene.setScene(id),
    refresh: () => scene.refresh(),
    locateSign: (floorId) => scene.locateSign(floorId),
    focusAgent: (agentId) => scene.focusAgent(agentId),
    focusFloor: (floorId) => scene.focusFloor(floorId),
    zoomBy: (dir) => scene.zoomBy(dir),
    fit: () => scene.fit(),
    locateAgent: (id) => scene.locateAgent(id),
    agentsAt: (x, y) => (disposed ? [] : scene.agentsAt(x, y)),
    debugInfo: () => (disposed ? null : scene.debugInfo()),
    setPaused: (paused) => scene.setPaused(paused),
    setIdlePause: (ms) => scene.setIdlePause(ms),
    wakeIdle: () => scene.wakeIdle(),
    destroy: () => {
      if (disposed) return;
      disposed = true;
      offText();
      ro?.disconnect();
      roster?.destroy();
      crowd?.destroy();
      scene.destroy();
      canvas.remove();
      bar.root.remove();
      hint.remove();
      cover?.root.remove();
    },
  };
}

export type { TowerHandle, TowerHost, TowerSnapshot, TowerRepo, TowerCharacter, TowerText, TowerDebugInfo, TowerBuilding } from "./towerTypes";
export { HERE_BUILDING } from "./towerTypes";

// src/renderer/office/tower/mountTower.ts
//
// 저장소 타워를 DOM 요소에 붙인다. 앱(`renderer/tower/TowerCanvas.tsx`)과 웹(저장소 탭)이 같은 진입점을 쓴다.
// 부를 때마다 자기 캔버스를 만든다 — 캔버스 하나는 WebGL 문맥 하나만 쥘 수 있어, React StrictMode의 두 번 마운트에서
// 버려진 쪽 파기가 살아 있는 쪽 문맥을 건드리지 않게 한다(`useOfficeScene` 주석과 같은 이유).
// 왼쪽 아래에 배율 단추(키우기·줄이기·맞춤)를 DOM으로 붙인다 — 호스트의 CSS에 기대지 않게 모양은 여기서 정한다. `el`은
// 위치가 정해진(relative·absolute) 요소여야 한다.
import type { ThemeDef } from "../../theme/themes";
import { TowerScene } from "./TowerScene";
import type { TowerHandle, TowerHost, TowerText } from "./towerTypes";

export interface MountTowerOptions {
  theme?: ThemeDef;
}

const BUTTON_STYLE = [
  "width:26px", "height:26px", "padding:0", "display:flex", "align-items:center", "justify-content:center",
  "background:rgba(10,14,22,0.78)", "color:#e8ecf4", "border:1px solid rgba(255,255,255,0.28)", "border-radius:3px",
  "font:14px/1 DungGeunMo, monospace", "cursor:pointer",
].join(";");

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
  el.appendChild(canvas);
  const scene = new TowerScene({ canvas, host, theme: options.theme });
  const bar = zoomBar(scene, () => host.snapshot().text);
  el.appendChild(bar.root);
  const offText = host.subscribe(bar.relabel);
  let disposed = false;
  scene.init().then(() => {
    if (disposed) scene.destroy();
  }).catch((err) => console.warn("tower: init failed", err));
  return {
    setTheme: (theme) => scene.setTheme(theme),
    refresh: () => scene.refresh(),
    locateSign: (floorId) => scene.locateSign(floorId),
    focusAgent: (agentId) => scene.focusAgent(agentId),
    focusFloor: (floorId) => scene.focusFloor(floorId),
    zoomBy: (dir) => scene.zoomBy(dir),
    fit: () => scene.fit(),
    locateBuilding: (id) => scene.locateBuilding(id),
    debugInfo: () => (disposed ? null : scene.debugInfo()),
    destroy: () => {
      if (disposed) return;
      disposed = true;
      offText();
      scene.destroy();
      canvas.remove();
      bar.root.remove();
    },
  };
}

export type { TowerHandle, TowerHost, TowerSnapshot, TowerRepo, TowerCharacter, TowerText, TowerDebugInfo, TowerBuilding } from "./towerTypes";
export { HERE_BUILDING } from "./towerTypes";

// src/renderer/office/tower/mountTower.ts
//
// 저장소 타워를 DOM 요소에 붙인다. 앱(`renderer/tower/TowerCanvas.tsx`)과 웹(저장소 탭)이 같은 진입점을 쓴다.
// 부를 때마다 자기 캔버스를 만든다 — 캔버스 하나는 WebGL 문맥 하나만 쥘 수 있어, React StrictMode의 두 번 마운트에서
// 버려진 쪽 파기가 살아 있는 쪽 문맥을 건드리지 않게 한다(`useOfficeScene` 주석과 같은 이유).
import type { ThemeDef } from "../../theme/themes";
import { TowerScene } from "./TowerScene";
import type { TowerHandle, TowerHost } from "./towerTypes";

export interface MountTowerOptions {
  theme?: ThemeDef;
}

export function mountTower(el: HTMLElement, host: TowerHost, options: MountTowerOptions = {}): TowerHandle {
  const canvas = document.createElement("canvas");
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.dataset.tower = "1";
  el.appendChild(canvas);
  const scene = new TowerScene({ canvas, host, theme: options.theme });
  let disposed = false;
  scene.init().then(() => {
    if (disposed) scene.destroy();
  }).catch((err) => console.warn("tower: init failed", err));
  return {
    setTheme: (theme) => scene.setTheme(theme),
    refresh: () => scene.refresh(),
    locateSign: (floorId) => scene.locateSign(floorId),
    destroy: () => {
      if (disposed) return;
      disposed = true;
      scene.destroy();
      canvas.remove();
    },
  };
}

export type { TowerHandle, TowerHost, TowerSnapshot, TowerRepo, TowerCharacter, TowerText } from "./towerTypes";

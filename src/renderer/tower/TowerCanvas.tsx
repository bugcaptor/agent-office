// src/renderer/tower/TowerCanvas.tsx
//
// 앱 중앙 씬: 저장소 타워(`office/tower/mountTower`)를 앱 어댑터로 붙인다. 풍경 설정과 무관하게 기본 외관으로 그리고,
// 테마(색)만 따른다.
import { useEffect, useRef } from "react";
import type { ThemeDef } from "../theme/themes";
import { mountTower, type TowerHandle } from "../office/tower/mountTower";
import { createAppTowerHost } from "./appTowerHost";
import { clearActiveTower, setActiveTower } from "./towerFocus";

export function TowerCanvas({ theme }: { theme?: ThemeDef }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const handle = useRef<TowerHandle | null>(null);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = mountTower(el, createAppTowerHost(), { theme: themeRef.current });
    handle.current = h;
    // 화면 확인 하네스(`scripts/gui-steps/tower.mjs`)가 간판 위치를 묻는다.
    (el as HTMLDivElement & { towerHandle?: TowerHandle }).towerHandle = h;
    setActiveTower(h);
    return () => {
      clearActiveTower(h);
      handle.current = null;
      h.destroy();
    };
  }, []);
  useEffect(() => {
    if (theme) handle.current?.setTheme(theme);
  }, [theme]);
  return <div ref={ref} className="tower-canvas" style={{ position: "absolute", inset: 0, imageRendering: "pixelated" }} />;
}

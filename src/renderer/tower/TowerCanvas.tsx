// src/renderer/tower/TowerCanvas.tsx
//
// 앱 중앙 씬: 저장소 타워(`office/tower/mountTower`)를 앱 어댑터로 붙인다. 테마(→ 시간대)와 이 머신 풍경(🎨, 스토어 `scene`)을
// 따른다 — 바꾸면 새로 고침 없이 다시 그린다. 옆 건물 풍경은 연동 머신이 보낸 값(`towerSnapshot.remoteBuilding`).
import { useEffect, useRef } from "react";
import type { ThemeDef } from "../theme/themes";
import { mountTower, type TowerHandle } from "../office/tower/mountTower";
import { createAppTowerHost } from "./appTowerHost";
import { clearActiveTower, setActiveTower } from "./towerFocus";

export function TowerCanvas({ theme, scene }: { theme?: ThemeDef; scene?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const handle = useRef<TowerHandle | null>(null);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = mountTower(el, createAppTowerHost(), { theme: themeRef.current, scene: sceneRef.current });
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
  useEffect(() => {
    if (scene) handle.current?.setScene(scene);
  }, [scene]);
  return <div ref={ref} className="tower-canvas" style={{ position: "absolute", inset: 0, imageRendering: "pixelated" }} />;
}

// src/renderer/webtower/main.ts
//
// 웹 상태판 타워 번들의 엔트리(Vite `vite.web-tower.config.ts` → `src-tauri/web/gen/web-tower.js`, webdash가 `/tower.js`로
// 서빙). 앱과 같은 타워 모듈(`office/tower/mountTower`)과 Pixi를 한 파일로 묶어 `window.AgentOfficeTower`로 내놓는다.
// 상태판 CSP는 `script-src 'self'`(eval 없음)라 Pixi의 셰이더 코드 생성 대신 `pixi.js/unsafe-eval` 다형 구현을 쓴다.
// 저장소 탭(`repos.js`)이 처음 열릴 때만 `<script src="/tower.js">`로 불러온다.
import "pixi.js/unsafe-eval";
import { mountTower } from "../office/tower/mountTower";
import { HERE_BUILDING, type TowerHandle } from "../office/tower/towerTypes";
import { LOBBY_ID } from "../office/tower/towerLayout";
import { THEMES, type ThemeDef } from "../theme/themes";
import { createWebTowerHost, type WebTowerControls, type WebTowerState } from "./webTowerHost";

export type WebTheme = "light" | "dark";

export interface WebTowerMountOptions {
  state: WebTowerState;
  controls: WebTowerControls;
  theme: WebTheme;
  /** 처음 맞춤을 멀리 보기 배율로(폰). */
  startFar?: boolean;
}

export interface WebTowerApi {
  update(next: Partial<WebTowerState>): void;
  setTheme(theme: WebTheme): void;
  /** 타워가 화면에서 빠졌다(다른 탭·폰 상세 화면) — 그리기를 멈춘다. */
  setPaused(paused: boolean): void;
  handle: TowerHandle;
  destroy(): void;
}

/** 상태판 밝음·어둠 → 타워 시간대(낮·밤). */
export function towerTheme(theme: WebTheme): ThemeDef {
  return theme === "light" ? THEMES.daylight : THEMES.midnight;
}

/** 간판 글꼴이 오기 전에 글씨를 재면 대체 글꼴 폭으로 굳는다 — 잠깐 기다린다. */
async function fontReady(): Promise<void> {
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts?.load) return;
  await Promise.race([fonts.load("11px DungGeunMo").catch(() => undefined), new Promise((r) => setTimeout(r, 1500))]);
}

async function mount(el: HTMLElement, opts: WebTowerMountOptions): Promise<WebTowerApi> {
  await fontReady();
  const web = createWebTowerHost(opts.controls, opts.state);
  let scene = opts.state.scene;
  const handle = mountTower(el, web.host, { theme: towerTheme(opts.theme), scene, startFar: opts.startFar });
  web.replay();
  return {
    update: (next) => {
      // 접속 머신 풍경은 스냅샷이 아니라 `setScene`으로(바뀐 때만).
      if ("scene" in next && next.scene !== scene) {
        scene = next.scene;
        handle.setScene(scene ?? "office");
      }
      web.update(next);
    },
    setTheme: (theme) => handle.setTheme(towerTheme(theme)),
    setPaused: (paused) => handle.setPaused(paused),
    handle,
    destroy: () => handle.destroy(),
  };
}

declare global {
  interface Window {
    AgentOfficeTower?: { mount: typeof mount; HERE: string; LOBBY: string; missing?: boolean };
  }
}

window.AgentOfficeTower = { mount, HERE: HERE_BUILDING, LOBBY: LOBBY_ID };

// src/renderer/webtower/webTowerHost.ts
//
// 웹 상태판의 타워 어댑터(`TowerHost`). 데이터는 저장소 탭(`src-tauri/web/repos.js`)이 이미 받는 것 — `/api/repos` 요약(이벤트
// 스트림)과 `/api/state` 캐릭터·머신 — 을 `update`로 넣고, 동작은 상태판 함수(저장소 상세 열기·시작 창·층 순서 API·캐릭터 화면)로
// 돌려준다. 앱처럼 렌더러 버스가 없으므로 캐릭터 상태(에이전트 CLI·답 대기)는 가짜 버스로 넣는다(옆 건물 `applyRemoteStates`와
// 같은 방식). 올린 캐릭터 그림은 `/api/agents/:id/sprite`·`minimi`로 받아 앱과 같은 오버라이드 레지스트리에 넣는다.
import { createMockOfficeBus, type MockOfficeBus } from "../office/bus";
import { HERE_BUILDING, type TowerHost, type TowerSnapshot, type TowerText } from "../office/tower/towerTypes";
import { setSpriteOverride } from "../office/gen/spriteOverrides";
import { setMinimiOverride } from "../office/gen/minimiOverrides";
import { decodeMinimiImage, decodeSheetImage } from "../sprite/imageDecode";
import { buildWebTower, type WebTowerInput } from "./webTowerSnapshot";

export interface WebTowerControls {
  /** 층 간판·띠를 눌렀다(`@lobby` = 저장소 없음). */
  openFloor(repoId: string): void;
  /** 그 저장소에서 시작(캐릭터를 끌어 놓았거나 터치로 골랐으면 그 캐릭터, 빈 책상이면 없음). */
  requestStart(repoId: string, agentId?: string): void;
  /** 간판을 끌어 층 순서를 바꿨다(아래층부터 모든 저장소 id). */
  reorderFloors(idsBottomUp: string[]): void;
  openCharacter(agentId: string): void;
  /** 옆 건물을 골랐다(호스트가 기억한다). */
  openBuilding?(id: string): void;
  /** 캐릭터 위에 마우스를 올렸다(null = 벗어남). */
  hover?(agentId: string | null): void;
}

export interface WebTowerState extends WebTowerInput {
  text: TowerText;
  /** 크게 보는 건물(없으면 이 머신). */
  building?: string;
  reducedMotion?: boolean;
}

/** 그림 판 주소(판이 바뀌면 주소도 바뀌어 캐시를 지난다). */
export function characterImageUrl(agentId: string, kind: "sprite" | "minimi", version: number): string {
  return `/api/agents/${encodeURIComponent(agentId)}/${kind}?v=${version}`;
}

export interface WebTowerHost {
  host: TowerHost;
  bus: MockOfficeBus;
  update(next: Partial<WebTowerState>): void;
  /** 캐릭터 상태를 가짜 버스로 다시 넣는다(씬이 새 캐릭터 세계를 지은 뒤). */
  replay(): void;
}

export interface WebTowerHostOptions {
  /** 그림 디코드(테스트에서 바꾼다). */
  decodeSheet?: (url: string) => Promise<CanvasImageSource>;
  decodeMinimi?: (url: string) => Promise<CanvasImageSource>;
}

export function createWebTowerHost(controls: WebTowerControls, initial: WebTowerState, opts: WebTowerHostOptions = {}): WebTowerHost {
  const bus = createMockOfficeBus();
  const decodeSheet = opts.decodeSheet ?? decodeSheetImage;
  const decodeMinimi = opts.decodeMinimi ?? decodeMinimiImage;
  let state: WebTowerState = initial;
  let snap: TowerSnapshot | null = null;
  const listeners = new Set<() => void>();
  /** `id|kind` → 받은(받는 중인) 판. */
  const images = new Map<string, number>();

  const snapshot = (): TowerSnapshot => {
    if (snap) return snap;
    const built = buildWebTower(state);
    snap = {
      repos: built.repos,
      characters: built.characters,
      text: state.text,
      buildings: built.buildings,
      building: state.building ?? HERE_BUILDING,
    };
    return snap;
  };

  const replay = () => {
    for (const c of snapshot().characters) {
      bus.triggerAgentCliChanged(c.id, c.atWork ? "web" : null);
      bus.triggerNotificationChanged(c.id, c.waiting);
    }
  };

  const notify = () => {
    snap = null;
    for (const fn of [...listeners]) fn();
    replay();
  };

  /** 올린 시트·미니미 판이 있는 캐릭터의 그림을 받는다(판마다 한 번). 받으면 외형을 다시 맞춘다. */
  const fetchImages = () => {
    const s = snapshot();
    const all = [...s.characters, ...(s.buildings ?? []).flatMap((b) => b.characters)];
    for (const c of all) {
      for (const kind of ["sprite", "minimi"] as const) {
        const v = c.profile[kind === "sprite" ? "spriteUpdatedAt" : "minimiUpdatedAt"];
        if (typeof v !== "number") continue;
        const key = `${c.id}|${kind}`;
        if (images.get(key) === v) continue;
        images.set(key, v);
        const url = characterImageUrl(c.id, kind, v);
        (kind === "sprite" ? decodeSheet(url) : decodeMinimi(url))
          .then((img) => {
            if (images.get(key) !== v) return;
            if (kind === "sprite") setSpriteOverride(c.id, img);
            else setMinimiOverride(c.id, img);
            notify();
          })
          .catch(() => { /* 그림이 없으면 생성 외형으로 둔다 */ });
      }
    }
  };

  const host: TowerHost = {
    bus: {
      ...bus,
      emitAgentHoverChanged(id, x, y) {
        bus.emitAgentHoverChanged(id, x, y);
        controls.hover?.(id);
      },
    },
    snapshot,
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    openFloor: (id) => controls.openFloor(id),
    requestStart: (id, agentId) => controls.requestStart(id, agentId),
    reorderFloors: (ids) => controls.reorderFloors(ids),
    openCharacter: (id) => controls.openCharacter(id),
    reducedMotion: () => state.reducedMotion === true,
    openBuilding(id) {
      state = { ...state, building: id };
      controls.openBuilding?.(id);
      notify();
    },
  };

  fetchImages();
  return {
    host,
    bus,
    update(next) {
      state = { ...state, ...next };
      notify();
      fetchImages();
    },
    replay,
  };
}

// src/renderer/office/tower/towerTypes.ts
//
// 저장소 타워의 호스트 계약. 타워 모듈(`office/tower/`)은 스토어·Tauri API·i18n 전역을 부르지 않고, 데이터(스냅샷)와
// 동작을 이 어댑터로만 받는다. 앱은 렌더러 스토어·IPC로, 웹은 `/api/repos`·이벤트 스트림·HTTP로 구현한다.
import type { OfficeBus } from "../bus";
import type { AgentProfile } from "../types";
import type { TowerFloorState } from "./towerLayout";

/** 이 머신 건물 id(옆 건물 id는 호스트가 정한다 — 앱은 연동 기기 id). */
export const HERE_BUILDING = "@here";

/** 저장소 층 하나(등록부 항목 + 층 상태). */
export interface TowerRepo {
  id: string;
  key: string;
  name: string;
  /** 그 폴더에 적은 짧은 메모. 간판 옆 종이쪽지와 멀리 보기 이름 뒤에 보인다. */
  note?: string;
  /** 클수록 위층(등록부 order). */
  order: number;
  /** 답 대기 → 작업 중 → 안 읽음(검토할 업무) → 쉼. */
  state: TowerFloorState;
  /** 이 저장소에 세션을 띄운 캐릭터 수. */
  workers: number;
  /** 검토할(안 읽은) 업무 수. */
  unread: number;
}

/** 타워에 서는 캐릭터. */
export interface TowerCharacter {
  id: string;
  profile: AgentProfile;
  /** 살아 있는 세션의 저장소 key. 홈·세션 없음이면 없다. */
  repoKey?: string;
  /** 에이전트 CLI가 떠 있다 — 그 저장소 층 책상에 앉는다. */
  atWork: boolean;
  /** 사람 답을 기다린다. */
  waiting: boolean;
  /** 턴이 돌고 있다(일하는 중). 그리기 쉬기(`setIdlePause`)는 이런 캐릭터가 있으면 멈추지 않는다. 없으면 층 상태로 본다. */
  working?: boolean;
  /** 올린 캐릭터 이미지 주소(웹 전용, 앱은 스프라이트 등록부를 쓴다). */
  imageUrl?: string;
}

/**
 * 옆 건물 하나(머신 연동 호스트의 연동 머신). 층은 그 머신 등록부(아래층부터 order), 캐릭터는 그 머신 캐릭터다. 이 건물을 보고
 * 있으면 타워가 같은 그림으로 크게 그린다 — 다만 층 순서 바꾸기·끌어 시작·빈 책상·보스 책상은 이 머신 것이라 없다.
 */
export interface TowerBuilding {
  id: string;
  name: string;
  /** 붙어 있다. 끊겼으면 어둡게(불 꺼짐) 그린다. */
  online: boolean;
  repos: readonly TowerRepo[];
  characters: readonly TowerCharacter[];
  /** 그 머신이 고른 풍경(`@shared/scenes` id). 없거나 모르는 값(옛·새 버전 머신)이면 사무실로 그린다. */
  scene?: string;
}

/** 타워 안에 그리는 문구(호스트가 언어에 맞춰 넘긴다). */
export interface TowerText {
  lobby: string;
  meeting: string;
  server: string;
  /** 보스 책상 휴가 팻말. */
  vacation: string;
  /** 캐릭터를 끌어 층에 놓을 때 그 층 위에 뜨는 안내(저장소 이름). */
  dropStart: (repoName: string) => string;
  /** 배율 단추 풀이(마우스를 올리면 뜬다). */
  zoomIn: string;
  zoomOut: string;
  zoomFit: string;
  /** 옆 건물이 있을 때 이 머신 건물 이름표. */
  here?: string;
  /** 보스 책상 앞 줄이 넘칠 때 맨 뒤 표지(`+N명`). 없으면 `+N`. */
  queueMore?: (count: number) => string;
  /** 터치로 로비 캐릭터를 골랐을 때 위에 뜨는 안내(층을 누르면 시작). 없으면 안내를 띄우지 않는다. */
  pickFloor?: (name: string) => string;
  /** 오른쪽 아래 캐릭터 목록 접기·펴기 단추(`캐릭터 12`). 없으면 수만. */
  roster?: (count: number) => string;
  /** 그리기 쉬기 덮개의 안내·다시 그리기 단추. */
  idlePaused?: string;
  idleResume?: string;
}

export interface TowerSnapshot {
  /** 이 머신 건물의 층·캐릭터. */
  repos: readonly TowerRepo[];
  characters: readonly TowerCharacter[];
  text: TowerText;
  /** 오른쪽 옆 건물(왼쪽부터). 없으면 이 건물 하나. */
  buildings?: readonly TowerBuilding[];
  /** 지금 크게 보는 건물(`HERE_BUILDING` 또는 옆 건물 id). 없거나 모르는 id면 이 건물. */
  building?: string;
}

export interface TowerHost {
  /**
   * 캐릭터 연출 이벤트(알림·CLI·서브에이전트·토의·휴가·수상자)와 라벨 앵커·회의실 사각형·hover를 주고받는 버스.
   * 클릭(`emitAgentClicked`)은 타워가 `openCharacter`로 바꿔 부른다.
   */
  bus: OfficeBus;
  snapshot(): TowerSnapshot;
  /** 스냅샷이 바뀌면 부른다. 해제 함수를 돌려준다. */
  subscribe(onChange: () => void): () => void;
  /** 층 간판을 눌렀다: 그 저장소 상세를 연다(로비 간판은 `@lobby` = 저장소 없음). */
  openFloor(repoId: string): void;
  /** 그 저장소에서 시작(캐릭터를 끌어다 놓았으면 그 캐릭터, 빈 책상을 눌렀으면 없음 = 쉬는 캐릭터 고르기). */
  requestStart(repoId: string, agentId?: string): void;
  /** 간판을 끌어 층 순서를 바꿨다(아래층부터 모든 저장소 id). */
  reorderFloors(idsBottomUp: string[]): void;
  /** 캐릭터를 눌렀다. */
  openCharacter(agentId: string): void;
  /**
   * 씬 밖 캐릭터 목록에서 이 건물의 쉬는 캐릭터(답 대기·일하는 중이 아님)를 마우스·키보드로 눌렀다: 그 캐릭터를 골라 둔 채 시작할
   * 저장소를 고르게 한다. 없으면 `openCharacter`.
   */
  startCharacter?(agentId: string): void;
  /** 동작 줄이기(엘리베이터 대신 순간이동). 바뀌면 `subscribe`로 알린다. 없으면 false. */
  reducedMotion?(): boolean;
}

/** 화면 확인 스크립트·진단용 카메라·엘리베이터 상태. */
export interface TowerDebugInfo {
  far: boolean;
  /** 지금 보이는 배율(화면 폭에 맞춰 잘린 값, 멀리 보기는 0.5). */
  zoom: number;
  /** 사람이 고른 배율(희망 배율). 화면이 좁으면 `zoom`보다 클 수 있다. */
  wantZoom: number;
  scale: number;
  floors: number;
  /** 화면에 걸친 층(가까이 보기). */
  visibleFloors: string[];
  /** 지금 그리는(보이는) 층 바닥 덩어리 수. */
  drawnFloorChunks: number;
  lift: import("../world/OfficeWorld").LiftCarView | null;
  /** 캐릭터별 지금 서 있는 층과 행동 상태, 커피 잔을 들고 있는지. */
  agents: Record<string, { floor: string | null; state: string | null; cup: boolean }>;
  /** 크게 보는 건물 id. */
  building: string;
  /** 그리기(티커)가 돌고 있다(`setPaused`·문서 숨김이면 false). */
  running: boolean;
  /** 터치로 고른 로비 캐릭터. */
  picked: string | null;
  /** 가만히 있어 그리기를 쉬는 중(`setIdlePause`). */
  idlePaused: boolean;
  /** 지금 그린 풍경(크게 보는 건물의 풍경 — 그림을 불러오는 중이면 이전 풍경). */
  scene: string;
}

export interface TowerHandle {
  /** 테마 → 시간대(낮·노을·밤·단색 화면). */
  setTheme(theme: import("../../theme/themes").ThemeDef): void;
  /** 이 머신 건물의 풍경(`@shared/scenes` id). 새로 고침 없이 외관·실내·바깥을 다시 그린다(풍경 그림을 불러온 뒤). 옆 건물은
   *  `TowerBuilding.scene`을 따른다. */
  setScene(scene: string): void;
  /** 스냅샷을 다시 읽는다(구독 밖에서 바뀐 외형 입력 등). */
  refresh(): void;
  /** 층 간판 가운데의 캔버스 좌표(CSS px). 그리기 전이면 null — 화면 확인 스크립트·다음 단계 카메라 초점용. */
  locateSign(floorId: string): { x: number; y: number } | null;
  /** 씬 밖에서 캐릭터를 골랐다 — 그 캐릭터의 층으로 카메라를 옮긴다(그리기 전이면 그린 뒤). */
  focusAgent(agentId: string): void;
  /** 층으로 카메라를 옮긴다(배율은 그대로). */
  focusFloor(floorId: string): void;
  /** 배율 한 단계(+1 키우기, -1 줄이기 — 1보다 작아지면 멀리 보기). */
  zoomBy(dir: 1 | -1): void;
  /** 로비와 일하는 층이 보이게 지금 맞춘다(◎). */
  fit(): void;
  /** 캐릭터 몸 가운데의 캔버스 좌표(CSS px). 멀리 보기·그리기 전이면 null — 화면 확인 스크립트용. */
  locateAgent(agentId: string): { x: number; y: number } | null;
  /** 캔버스 좌표(CSS px)에 그림이 걸친 캐릭터들(앞에 그린 것부터) — 화면 확인 스크립트용. */
  agentsAt(x: number, y: number): string[];
  debugInfo(): TowerDebugInfo | null;
  /** 그리기를 멈춘다·다시 한다(호스트 화면에서 타워가 숨었을 때). 문서가 숨으면 따로 부르지 않아도 멈춘다. */
  setPaused(paused: boolean): void;
  /**
   * 그리기 쉬기: 사람 입력(창 안 마우스·휠·키)도, 일하는 캐릭터·토의도 없이 `ms`가 지나면 그리기를 멈추고 다시 그리기 단추를 띄운다.
   * 쉬는 동안 캐릭터·층 상태가 바뀌면 저절로 다시 그린다. 0이면 끈다(쉬는 중이면 깬다). 앱만 쓴다.
   */
  setIdlePause(ms: number): void;
  /** 그리기 쉬기에서 깬다(다시 그리기 단추와 같다). */
  wakeIdle(): void;
  destroy(): void;
}

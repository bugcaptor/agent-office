// src/renderer/office/scenes/scenes.ts
//
// 풍경(scene) 레지스트리 — theme/themes.ts와 같은 모양으로 맞춘 순수 데이터
// 계층(부수효과는 sceneStorage.ts / appStore.setScene이 담당).
//
// 테마(색 축)와 직교한다: 어떤 씬 × 어떤 테마 조합도 유효하며, 씬 색은
// sceneColor.ts가 테마별로 자동 변환한다.
import { OFFICE_SCENE } from "./officeScene";
import { BEACH_SCENE } from "./beachScene";
import { VALLEY_SCENE } from "./valleyScene";
import { SPACESHIP_SCENE } from "./spaceshipScene";
import { CASTLE_SCENE } from "./castleScene";
import { STEPPE_SCENE } from "./steppeScene";
import { CRUISE_SCENE } from "./cruiseScene";
import { FACTORY_SCENE } from "./factoryScene";
import { VOLCANO_SCENE } from "./volcanoScene";
import { ZOMBIE_SCENE } from "./zombieScene";
import type { SceneDef, SceneId } from "./sceneTypes";

export const SCENES: Record<SceneId, SceneDef> = {
  office: OFFICE_SCENE,
  beach: BEACH_SCENE,
  valley: VALLEY_SCENE,
  spaceship: SPACESHIP_SCENE,
  castle: CASTLE_SCENE,
  steppe: STEPPE_SCENE,
  cruise: CRUISE_SCENE,
  factory: FACTORY_SCENE,
  volcano: VOLCANO_SCENE,
  zombie: ZOMBIE_SCENE,
};

// id 목록·순서·검사는 `@shared/scenes`로 옮겼다(타워·웹 타워가 함께 쓴다). 이 레지스트리는 예전 사무실 씬(앱에 마운트되지
// 않음)의 타일 맵·그리기만 남아 있고, 풍경 복원 마지막 단계에서 지운다.
export { SCENE_ORDER, DEFAULT_SCENE_ID, isSceneId, nextSceneId } from "@shared/scenes";

export type { SceneDef, SceneId, SceneRender, TileDrawFn } from "./sceneTypes";

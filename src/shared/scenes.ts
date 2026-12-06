// src/shared/scenes.ts
//
// 풍경(scene) id 레지스트리 — 테마(색·시간대 축)와 직교하는 풍경 축의 순수 데이터. 앱 스토어(🎨 메뉴)·타워(`office/tower/`)·
// 웹 타워 번들이 함께 쓴다. 풍경은 머신별 설정이라 Rust(웹 상태판 `/api/state`의 `scene`, 연동 머신 저장소 보고의 `scene`)에도
// 이 id 문자열로 실린다 — 모르는 값(새 버전 머신의 새 풍경)이나 값이 없으면(옛 버전 머신) 사무실로 본다.
// 저장(localStorage)은 `renderer/theme/sceneStorage.ts`, 풍경별 그림 값은 `office/tower/art/towerScenes.ts`.

export type SceneId =
  | "office"
  | "beach"
  | "valley"
  | "spaceship"
  | "castle"
  | "steppe"
  | "cruise"
  | "factory"
  | "volcano"
  | "zombie";

/** 픽커 순서(= 기본 풍경이 첫 번째). */
export const SCENE_ORDER: readonly SceneId[] = [
  "office",
  "beach",
  "valley",
  "spaceship",
  "castle",
  "steppe",
  "cruise",
  "factory",
  "volcano",
  "zombie",
];

export const DEFAULT_SCENE_ID: SceneId = "office";

export function isSceneId(v: unknown): v is SceneId {
  return typeof v === "string" && (SCENE_ORDER as readonly string[]).includes(v);
}

/** 알 수 없는 값·없음 → 사무실(옛 버전·새 버전 머신이 보낸 값). */
export function sceneOrDefault(v: unknown): SceneId {
  return isSceneId(v) ? v : DEFAULT_SCENE_ID;
}

/** 픽커 라벨의 번역 키(`office` 네임스페이스). 값이 아니라 키를 담고 렌더 시점에 번역한다. */
export function sceneLabelKey(id: SceneId): string {
  return `office:scene.${id}`;
}

/** SCENE_ORDER 기준 다음 풍경(순환 — 단축키·CLI 전환용, nextThemeId와 같은 꼴). */
export function nextSceneId(id: SceneId): SceneId {
  const i = SCENE_ORDER.indexOf(id);
  return SCENE_ORDER[(i + 1) % SCENE_ORDER.length];
}

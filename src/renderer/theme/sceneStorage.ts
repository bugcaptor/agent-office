// src/renderer/theme/sceneStorage.ts
//
// 풍경 선택의 영속 계층 — applyTheme.ts와 같은 관례(레지스트리는 순수 데이터 `@shared/scenes`, localStorage를 만지는 코드는 여기
// 한 곳). 스토어 초기값이 `loadStoredSceneId()`라 첫 렌더부터 저장된 풍경이 뜬다. 타워 반영은 `TowerCanvas`의 `scene` →
// `TowerHandle.setScene`, 다른 머신·웹 상태판으로 알리기는 `publishScene`(Rust 상태로 올림)이 맡는다.
import { DEFAULT_SCENE_ID, isSceneId, type SceneId } from "@shared/scenes";

export const SCENE_STORAGE_KEY = "agent-office.scene";

/** 저장된 풍경 id를 읽는다. 없거나 알 수 없는 값이면 기본(office). */
export function loadStoredSceneId(): SceneId {
  try {
    const raw = localStorage.getItem(SCENE_STORAGE_KEY);
    return isSceneId(raw) ? raw : DEFAULT_SCENE_ID;
  } catch {
    return DEFAULT_SCENE_ID; // localStorage 부재(node) 포함
  }
}

/** 풍경 선택을 영속한다. 저장 불가 환경(프라이빗 모드/node)에서는 조용히 넘어간다. */
export function persistSceneId(id: SceneId): void {
  try {
    localStorage.setItem(SCENE_STORAGE_KEY, id);
  } catch {
    // 적용 자체는 유효하므로 무시 — applyTheme과 같은 판단.
  }
}

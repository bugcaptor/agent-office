// @vitest-environment jsdom
//
// 풍경 id 레지스트리(`@shared/scenes`)와 저장(`theme/sceneStorage`), 스토어 `setScene`.
import { t } from "@renderer/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SCENE_ID, SCENE_ORDER, isSceneId, nextSceneId, sceneLabelKey, sceneOrDefault } from "@shared/scenes";

// 이 프로젝트의 jsdom 환경은 localStorage 전역을 노출하지 않는다 — 모듈 최상단에서 스텁해야 동적 import도 같은 스텁을 본다.
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, String(v)),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
});

afterEach(() => {
  localStorage.clear();
});

describe("풍경 id 레지스트리", () => {
  it("순서는 겹치지 않고 기본 풍경이 맨 앞이다", () => {
    expect(new Set(SCENE_ORDER).size).toBe(SCENE_ORDER.length);
    expect(SCENE_ORDER[0]).toBe(DEFAULT_SCENE_ID);
    expect(SCENE_ORDER).toHaveLength(10);
  });

  it("풍경마다 번역된 라벨이 있다", () => {
    for (const id of SCENE_ORDER) {
      expect(t(sceneLabelKey(id)).trim().length).toBeGreaterThan(0);
      expect(t(sceneLabelKey(id))).not.toBe(sceneLabelKey(id));
    }
  });

  it("isSceneId / sceneOrDefault / nextSceneId", () => {
    expect(isSceneId("beach")).toBe(true);
    expect(isSceneId("bogus")).toBe(false);
    expect(isSceneId(null)).toBe(false);
    expect(sceneOrDefault("castle")).toBe("castle");
    expect(sceneOrDefault(undefined)).toBe(DEFAULT_SCENE_ID); // 옛 버전 머신
    expect(sceneOrDefault("moon")).toBe(DEFAULT_SCENE_ID); // 새 버전 머신의 모르는 풍경
    expect(nextSceneId("office")).toBe("beach");
    expect(nextSceneId(SCENE_ORDER[SCENE_ORDER.length - 1])).toBe(SCENE_ORDER[0]);
  });
});

describe("sceneStorage", () => {
  it("저장한 풍경을 그대로 복원한다(라운드트립)", async () => {
    const { SCENE_STORAGE_KEY, loadStoredSceneId, persistSceneId } = await import("../sceneStorage");
    for (const id of SCENE_ORDER) {
      persistSceneId(id);
      expect(localStorage.getItem(SCENE_STORAGE_KEY)).toBe(id);
      expect(loadStoredSceneId()).toBe(id);
    }
  });

  it("부재/오염된 값이면 기본 풍경으로 폴백한다", async () => {
    const { SCENE_STORAGE_KEY, loadStoredSceneId } = await import("../sceneStorage");
    expect(loadStoredSceneId()).toBe(DEFAULT_SCENE_ID);
    for (const junk of ["", "  ", "OFFICE", "beach ", "{}", "null"]) {
      localStorage.setItem(SCENE_STORAGE_KEY, junk);
      expect(loadStoredSceneId()).toBe(DEFAULT_SCENE_ID);
    }
  });

  it("store.setScene: 상태 갱신 + 영속을 한 번에 수행한다", async () => {
    const { SCENE_STORAGE_KEY } = await import("../sceneStorage");
    const { useAppStore } = await import("../../store/appStore");
    useAppStore.getState().setScene("valley");
    expect(useAppStore.getState().scene).toBe("valley");
    expect(localStorage.getItem(SCENE_STORAGE_KEY)).toBe("valley");
    useAppStore.getState().setScene(DEFAULT_SCENE_ID);
  });
});

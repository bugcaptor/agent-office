// src/renderer/theme/scenePublish.ts
//
// 이 머신 풍경(앱 스토어 `scene`)을 Rust 상태로 올린다 — 앱 시작 때 한 번, 바꿀 때마다. Rust는 웹 상태판 `/api/state`의
// `scene`(웹 타워가 접속 머신 풍경으로 그린다)과 연동 호스트에 올리는 저장소 보고(`repos`의 `scene` — 호스트 타워의 옆 건물)에
// 싣는다. 올리기 전(앱이 막 뜬 때)이나 옛 버전이면 값이 없고, 받는 쪽은 사무실로 그린다.
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";

export function installScenePublish(): () => void {
  let sent: string | null = null;
  const publish = (scene: string) => {
    if (scene === sent) return;
    sent = scene;
    const fail = (err: unknown) => {
      sent = null;
      console.warn("scene: publish failed", err);
    };
    try {
      void tauriApi.officeScenePublish(scene).catch(fail);
    } catch (err) {
      fail(err); // 이 명령이 없는 API(테스트 목업 등)
    }
  };
  publish(useAppStore.getState().scene);
  return useAppStore.subscribe((s) => publish(s.scene));
}

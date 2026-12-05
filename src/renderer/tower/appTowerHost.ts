// src/renderer/tower/appTowerHost.ts
//
// 앱의 타워 어댑터: 렌더러 스토어(캐릭터·세션·알림·턴·등록부·업무)로 스냅샷을 만들고, 동작은 앱 기능(저장소 상세 패널·
// 시작 창·등록부 순서·터미널 열기)으로 잇는다. 타워 모듈(`office/tower/`)은 이 파일을 모른다.
import { officeBus } from "../ipc/sessionBridge";
import { i18n, t } from "../i18n";
import { useAppStore } from "../store/appStore";
import { pendingAgentIds } from "../store/selectors";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { useWorkItemStore } from "../workpanels/workItemStore";
import { startRepoWithPicker } from "../workpanels/startActions";
import { LOBBY_ID } from "../office/tower/towerLayout";
import type { TowerHost, TowerSnapshot, TowerText } from "../office/tower/towerTypes";
import { buildTowerSnapshot } from "./towerSnapshot";
import { HOME_REPO, openRepoDetail } from "./rightPanelStore";

function towerText(): TowerText {
  return {
    lobby: t("office:tower.lobby"),
    meeting: t("office:tower.meeting"),
    server: t("office:tower.server"),
    vacation: t("office:sign.vacation"),
    dropStart: (name) => t("office:tower.dropStart", { name }),
    zoomIn: t("office:tower.zoomIn"),
    zoomOut: t("office:tower.zoomOut"),
    zoomFit: t("office:tower.zoomFit"),
  };
}

/** OS의 동작 줄이기 설정(앱에는 따로 설정이 없다). */
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
function reducedMotionQuery(): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(REDUCED_MOTION) : null;
}

export function createAppTowerHost(): TowerHost {
  let cache: { key: unknown[]; snap: TowerSnapshot } | null = null;
  return {
    bus: officeBus,
    snapshot() {
      const s = useAppStore.getState();
      const registry = useRepoRegistry.getState().repos;
      const items = useWorkItemStore.getState().items;
      const key = [s.agentOrder, s.agents, s.sessions, s.agentClis, s.notifications, s.timeTracking, registry, items, i18n.language];
      if (cache && cache.key.every((v, i) => v === key[i])) return cache.snap;
      const phases: Record<string, string | undefined> = {};
      for (const [id, st] of Object.entries(s.timeTracking)) phases[id] = st?.phase;
      const snap: TowerSnapshot = {
        ...buildTowerSnapshot({
          agentOrder: s.agentOrder,
          agents: s.agents,
          sessions: s.sessions,
          agentClis: s.agentClis,
          pending: pendingAgentIds(s.notifications),
          phases,
          registry,
          items,
        }),
        text: towerText(),
      };
      cache = { key, snap };
      return snap;
    },
    subscribe(onChange) {
      const offApp = useAppStore.subscribe((s, p) => {
        if (
          s.agentOrder !== p.agentOrder || s.agents !== p.agents || s.sessions !== p.sessions || s.agentClis !== p.agentClis
          || s.notifications !== p.notifications || s.timeTracking !== p.timeTracking
          // 커스텀 시트·미니미 디코드가 끝나면 프로필은 그대로여도 외형을 다시 맞춘다.
          || s.spritePreviews !== p.spritePreviews || s.minimiPreviews !== p.minimiPreviews
        ) onChange();
      });
      const offRepos = useRepoRegistry.subscribe((s, p) => { if (s.repos !== p.repos) onChange(); });
      const offItems = useWorkItemStore.subscribe((s, p) => { if (s.items !== p.items) onChange(); });
      i18n.on("languageChanged", onChange);
      const motion = reducedMotionQuery();
      motion?.addEventListener?.("change", onChange);
      return () => {
        offApp();
        offRepos();
        offItems();
        i18n.off("languageChanged", onChange);
        motion?.removeEventListener?.("change", onChange);
      };
    },
    openFloor(repoId) {
      openRepoDetail(repoId === LOBBY_ID ? HOME_REPO : repoId);
    },
    requestStart(repoId, agentId) {
      void startRepoWithPicker(repoId, agentId);
    },
    reorderFloors(ids) {
      void useRepoRegistry.getState().reorder(ids);
    },
    openCharacter(agentId) {
      officeBus.emitAgentClicked(agentId);
    },
    reducedMotion() {
      return reducedMotionQuery()?.matches ?? false;
    },
  };
}

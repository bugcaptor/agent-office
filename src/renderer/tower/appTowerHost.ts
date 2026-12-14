// src/renderer/tower/appTowerHost.ts
//
// 앱의 타워 어댑터: 렌더러 스토어(캐릭터·세션·알림·턴·등록부·업무)로 스냅샷을 만들고, 동작은 앱 기능(저장소 상세 패널·
// 시작 창·등록부 순서·터미널 열기)으로 잇는다. 타워 모듈(`office/tower/`)은 이 파일을 모른다.
// 머신 연동 호스트면 붙은 머신마다 옆 건물(`remoteBuilding`)을 싣고, 크게 볼 건물은 건물 고르기 탭과 같은 상태
// (`remoteFloors.floor`: null = 이 머신, 기기 id = 그 머신)를 따른다. 다른 머신 캐릭터를 누르면 원격 대화 보기를 연다.
import { officeBus } from "../ipc/sessionBridge";
import { i18n, t } from "../i18n";
import { useAppStore } from "../store/appStore";
import { pendingAgentIds } from "../store/selectors";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { useWorkItemStore } from "../workpanels/workItemStore";
import { startRepoWithPicker } from "../workpanels/startActions";
import { openRepoStartPalette } from "../repoRegistry/RepoStartPalette";
import { LOBBY_ID } from "../office/tower/towerLayout";
import { HERE_BUILDING, type TowerHost, type TowerSnapshot, type TowerText } from "../office/tower/towerTypes";
import type { OfficeBus } from "../office/bus";
import { findRemote, openRemoteChat, setRemoteHover, useRemoteFloors } from "../link/remoteFloors";
import { buildTowerSnapshot, remoteBuilding } from "./towerSnapshot";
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
    here: t("office:floors.local"),
    queueMore: (count) => t("office:queue.more", { count }),
    pickFloor: (name) => t("office:tower.pickFloor", { name }),
    roster: (count) => t("office:tower.roster", { count }),
    idlePaused: t("office:tower.idlePaused"),
    idleResume: t("office:tower.idleResume"),
  };
}

/** 다른 머신 캐릭터(`기기id:캐릭터id`)인가. */
function isRemote(id: string | null): boolean {
  return !!id && !!findRemote(useRemoteFloors.getState().office, id);
}

/** 앱 버스에 다른 머신 캐릭터 hover를 원격 hover 카드로 돌린다(이 머신 hover 카드는 이 머신 캐릭터만 안다). */
const towerBus: OfficeBus = {
  ...officeBus,
  emitAgentHoverChanged(id, x, y, side) {
    if (isRemote(id)) {
      setRemoteHover(id, x, y, side);
      return;
    }
    if (useRemoteFloors.getState().hover) setRemoteHover(null, 0, 0);
    officeBus.emitAgentHoverChanged(id, x, y, side);
  },
};

/** OS의 동작 줄이기 설정(앱에는 따로 설정이 없다). */
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
function reducedMotionQuery(): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(REDUCED_MOTION) : null;
}

export function createAppTowerHost(): TowerHost {
  let cache: { key: unknown[]; snap: TowerSnapshot } | null = null;
  return {
    bus: towerBus,
    snapshot() {
      const s = useAppStore.getState();
      const registry = useRepoRegistry.getState().repos;
      const items = useWorkItemStore.getState().items;
      const remote = useRemoteFloors.getState();
      const key = [s.agentOrder, s.agents, s.sessions, s.agentClis, s.notifications, s.timeTracking, registry, items, i18n.language, remote.office, remote.floor, remote.imagesRev];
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
        buildings: remote.office.machines.map(remoteBuilding),
        building: remote.floor ?? HERE_BUILDING,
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
      const offRemote = useRemoteFloors.subscribe((s, p) => { if (s.office !== p.office || s.floor !== p.floor || s.imagesRev !== p.imagesRev) onChange(); });
      i18n.on("languageChanged", onChange);
      const motion = reducedMotionQuery();
      motion?.addEventListener?.("change", onChange);
      return () => {
        offApp();
        offRepos();
        offItems();
        offRemote();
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
      if (isRemote(agentId)) openRemoteChat(agentId);
      else officeBus.emitAgentClicked(agentId);
    },
    // 쉬는 캐릭터: 홈 폴더 터미널 대신 그 캐릭터를 골라 둔 저장소로 시작 검색(거기서 저장소 추가·터미널만 열기도 된다).
    startCharacter(agentId) {
      if (isRemote(agentId)) openRemoteChat(agentId);
      else openRepoStartPalette(agentId);
    },
    reducedMotion() {
      return reducedMotionQuery()?.matches ?? false;
    },
  };
}

// src/renderer/ipc/sessionBridge.ts
//
// Wires the frozen `tauriApi` adapter to the zustand app store, and
// implements the `OfficeBus` contract (subsystem B <-> C, `office/bus.ts`)
// as a thin store-backed relay. Installed once at app boot, after
// `loadState` -> `hydrate`.
//
// `onData` is deliberately NOT wired here — each `TerminalMount` subscribes
// to it directly: it's a high-frequency stream and routing it through the
// store would cause a render storm.
//
// Deviations from the original design sketch (which predated `tauriApi` and
// used placeholder names):
// - `window.api` -> `tauriApi` (the sketch's `window.api` is what became the
//   `tauriApi` module).
// - `setSessionState` is given the wire `SessionStateEvent.state`
//   (`SessionState`) directly, with no cast: `SessionStatus` (shared/types)
//   is defined as exactly `SessionState | "idle"`, so every `SessionState`
//   value is already a valid `SessionStatus`. The sketch's `status: e.state
//   as any` was papering over a mismatch that doesn't actually exist once
//   the shared types are used consistently — the `as any` has been dropped.
// - 씬의 책상 앉기는 세션 상태가 아니라 `agent-cli`(에이전트 CLI가 떠 있나)를 따른다.
//   스토어 `agentClis`에 담고 `OfficeBus.onAgentCliChanged`로 릴레이한다.
//
// Badge/mute addition: a second subscription on `s.muted` resyncs the badge
// the instant the BottomBar mute toggle flips, instead of waiting for the
// next notification event.
import { isSideSessionId } from "@shared/types";
import type { HoverSide, LabelAnchor, OfficeAwardee, OfficeBus, OfficeDiscussionStage, ScreenRect } from "../office/bus";
import { awardeeEquals, latestAwardee } from "../office/awardee";
import { useAppStore } from "../store/appStore";
import { useAwardsStore } from "../awards/awardsStore";
import { useDiscussionStore } from "../discussion/discussionStore";
import { discussionStageEquals, officeDiscussionStage } from "../discussion/officeStage";
import { remoteParticipantProfile } from "../discussion/participants";
import { openRemoteChat, useRemoteFloors } from "../link/remoteFloors";
import { pendingAgentIds } from "../store/selectors";
import { tauriApi } from "./tauriApi";
import { sessionOptsFor } from "./sessionOpts";
import { SubagentCountTracker } from "./subagentCounts";
import { maybeSendOsNotification } from "./osNotify";
import { computeAnyWorking, createKeepAwakeController } from "../power/keepAwake";
import { useRepositoryAuditStore } from "../repository-audit/repositoryAuditStore";
import { recordTurnUsage } from "../usage/usageForecastStore";

/** OS 알림 본문 길이 상한(제목 옆 본문은 짧게). */
const OS_NOTIFY_BODY_MAX = 120;

type NotifCb = (agentId: string, hasPending: boolean) => void;
type AgentCliCb = (agentId: string, cli: string | null) => void;
type HoverCb = (agentId: string | null, screenX: number, screenY: number, side?: HoverSide) => void;
type LabelAnchorCb = (anchors: ReadonlyMap<string, LabelAnchor>) => void;
type VacationModeCb = (on: boolean) => void;
type AwardeeCb = (awardee: OfficeAwardee | null) => void;

const notifCbs = new Set<NotifCb>();
const agentCliCbs = new Set<AgentCliCb>();
const hoverCbs = new Set<HoverCb>();
const labelAnchorCbs = new Set<LabelAnchorCb>();
const vacationModeCbs = new Set<VacationModeCb>();
const awardeeCbs = new Set<AwardeeCb>();
const discussionStageCbs = new Set<(stage: OfficeDiscussionStage | null) => void>();
const meetingRoomRectCbs = new Set<(rect: ScreenRect | null) => void>();
let lastMeetingRoomRect: ScreenRect | null = null;
const subagentCounts = new SubagentCountTracker();

// vacationMode -> officeBus relay. 모듈 스코프라 부팅 순서(hydrate ↔ 씬 마운트
// ↔ 브리지 설치)와 무관하게 항상 살아 있다. 앱 수명 동안 해제하지 않는다.
useAppStore.subscribe(
  (s) => s.vacationMode,
  (on) => vacationModeCbs.forEach((cb) => cb(on)),
);

// awards -> officeBus awardee relay(같은 이유로 모듈 스코프). `useAwardsStore`는
// (다른 곳과 달리) `subscribeWithSelector` 미들웨어가 없어 셀렉터 오버로드를
// 못 쓴다 — 대신 전체 상태 구독 + `latestAwardee`로 직접 파생 비교한다.
// `latestAwardee`가 뽑아낸 값이 실제로 바뀔 때만 발화한다(loaded/finalizing
// 같은 무관한 필드 변화나, load()가 매번 배열을 새로 만들어도 내용이 같으면
// 씬이 헛되이 트로피/액자를 다시 계산하지 않도록) — `awards`가 처음 로드되기
// 전에도 latestAwardee([])=null로 안전하게 시작한다.
let lastAwardee: OfficeAwardee | null = latestAwardee(useAwardsStore.getState().awards);
useAwardsStore.subscribe((state) => {
  const next = latestAwardee(state.awards);
  if (awardeeEquals(lastAwardee, next)) return;
  lastAwardee = next;
  awardeeCbs.forEach((cb) => cb(next));
});

// discussions -> officeBus 토의 연출 relay(같은 이유로 모듈 스코프). 토의 스토어도 셀렉터 미들웨어가
// 없고 실행기가 commit을 자주 하므로, 파생값(참가자·사회자·말하는 사람)이 실제로 바뀔 때만 발화한다.
// 머신 연동 호스트면 다른 머신 참가자의 외형(회의실 분신)이 연동 머신 목록에서 오므로 그쪽이 바뀔 때도 본다.
const stageNow = () => officeDiscussionStage(useDiscussionStore.getState().discussions, (id) => remoteParticipantProfile(id));
let lastDiscussionStage: OfficeDiscussionStage | null = stageNow();
const publishDiscussionStage = () => {
  const next = stageNow();
  if (discussionStageEquals(lastDiscussionStage, next)) return;
  lastDiscussionStage = next;
  discussionStageCbs.forEach((cb) => cb(next));
};
useDiscussionStore.subscribe(publishDiscussionStage);
useRemoteFloors.subscribe((s, prev) => { if (s.office !== prev.office) publishDiscussionStage(); });

// Agents with an in-flight createSession, so a double-click (two
// emitAgentClicked in a row) can only ever produce ONE createSession call.
const startingInFlight = new Set<string>();
// dispose의 종료 이벤트가 starting을 exited로 바꿔도 교체가 끝나기 전에는
// ensureSession이 프로필 기본값으로 중간 세션을 만들 수 없다.
const replacingSessions = new Set<string>();

export function reserveSessionReplacement(agentId: string): (() => void) | undefined {
  if (replacingSessions.has(agentId)) return undefined;
  replacingSessions.add(agentId);
  return () => replacingSessions.delete(agentId);
}


/** createSession invoke가 settle되지 않을 때의 복구 한계선. 백엔드 커맨드가
 * 패닉하면 Tauri invoke 프라미스는 영원히 settle되지 않는다(2026-07-11
 * "터미널 영구 고착" 실사고) — 이 시간이 지나면 실패로 간주해 상태를
 * exited로 되돌리고 재시도를 가능하게 한다. */
export const CREATE_SESSION_TIMEOUT_MS = 15_000;

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/**
 * createSession 호출 공통 가드 — ensureSession과 restartAgentSession이 공유.
 * 호출 전 상태를 "starting"으로 만든 뒤 불러야 한다.
 *
 * - 성공: 결과의 state를 반영한다(단, 스토어가 아직 "starting"일 때만 —
 *   invoke 응답보다 먼저 도착한 백엔드 상태 이벤트를 덮어쓰지 않는다).
 *   백엔드가 살아있는 세션을 재사용한 경우 상태 이벤트를 방출하지 않고
 *   결과만 돌려주므로, 이 반영이 없으면 "starting"에 영구 고착된다.
 * - 실패/타임아웃: exited로 되돌려 이후 클릭·재시작이 재시도할 수 있게 한다.
 *
 * overrides의 `startupCommand`는 Claude 세션 이어하기에 쓰인다.
 *
 * 시작 폴더는 넘겨받은 `overrides.cwd`, 없으면 홈이다(프로필 시작 폴더는 없다).
 * 그 폴더가 지워졌으면(백엔드 `session-cwd-missing:<경로>`) 사람이 여는 터미널은
 * 홈에서 열고, `strictCwd`(업무 보내기)는 홈에서 CLI를 띄우지 않도록
 * `work-send-cwd-missing:<경로>`를 던진다. 다른 실패는 undefined로 끝난다.
 * `replaceSessionId`가 있으면 기존 PTY를 유지한 채 스폰하고 실패해도 기존 상태를 보존한다.
 */
export async function runGuardedCreateSession(
  agentId: string,
  overrides?: { startupCommand?: string; cwd?: string },
  options?: { strictCwd?: boolean; replaceSessionId?: string },
): Promise<import("@shared/types").CreateSessionResult | undefined> {
  const agent = useAppStore.getState().agents[agentId];
  const replaceSessionId = options?.replaceSessionId;
  // 시작 폴더 후보: 이번 위치 → (사람이 여는 터미널만) 홈.
  const wanted = [sessionOptsFor(agent, overrides)];
  if (!options?.strictCwd && overrides?.cwd) wanted.push(sessionOptsFor(agent, { ...overrides, cwd: undefined }));
  const candidates = wanted.filter((o, i) => wanted.findIndex((p) => p?.cwd === o?.cwd) === i);
  for (const [index, opts] of candidates.entries()) {
    const last = index === candidates.length - 1;
    // 새 세션의 첫 prompt hook 전까지 이전 세션 라벨이 남을 수 있다. VS Code는
    // 라벨 cwd를 현재 폴더로 우선하므로, 모든 공통 생성 경로(재시작·이어하기·
    // ensureSession)에서 실제 시작 cwd로 즉시 맞춘다.
    const state = useAppStore.getState();
    const previousLabel = state.taskLabels[agentId];
    const updateLabelCwd = () => {
      const { taskLabels } = useAppStore.getState();
      if (!previousLabel || taskLabels[agentId] !== previousLabel) return;
      useAppStore.setState({ taskLabels: { ...taskLabels, [agentId]: { ...previousLabel, cwd: opts?.cwd } } });
    };
    if (!replaceSessionId) updateLabelCwd();
    try {
      const size = state.sessions[agentId];
      const res = await withTimeout(
        tauriApi.createSession(agentId, replaceSessionId
          ? { ...opts, replaceSessionId, cols: size?.cols, rows: size?.rows }
          : opts),
        CREATE_SESSION_TIMEOUT_MS,
        `createSession(${agentId})`,
      );
      if (replaceSessionId && res?.state === "running") updateLabelCwd();
      const cur = useAppStore.getState().sessions[agentId]?.status;
      if (cur === "starting" && res?.state) {
        useAppStore.getState().setSessionState({
          agentId,
          status: res.state === "disposed" ? "exited" : res.state,
        });
      }
      return res;
    } catch (err) {
      const missing = missingCwd(err);
      if (missing !== undefined && !last) {
        console.warn(`createSession(${agentId}): start folder is gone, trying the next one`, missing);
        continue;
      }
      if (!replaceSessionId) useAppStore.getState().setSessionState({ agentId, status: "exited" });
      console.warn(`createSession failed for ${agentId}`, err);
      if (missing !== undefined && options?.strictCwd) throw new Error(`work-send-cwd-missing:${missing}`);
      return;
    }
  }
}

/** 백엔드 spawn 오류가 시작 폴더 없음이면 그 경로. */
function missingCwd(err: unknown): string | undefined {
  const text = err instanceof Error ? err.message : String(err);
  const marker = "session-cwd-missing:";
  const at = text.indexOf(marker);
  return at < 0 ? undefined : text.slice(at + marker.length);
}

/**
 * Ensures a live backend session exists for `agentId`. If the
 * store shows the agent as `idle`/`exited` (or has no session row yet), mark it
 * `starting` and start a PTY. Recreating a session for the same agentId reuses
 * the renderer's already-attached output Channel on the backend (see
 * SessionManager sink re-keying), so no re-subscribe is needed here.
 *
 * Idempotent per agent while a start is in flight; on failure/timeout the
 * status flips to `exited` so a later click retries.
 */
export function ensureSession(agentId: string): void {
  const { sessions, setSessionState } = useAppStore.getState();
  const status = sessions[agentId]?.status;
  const needsStart = status === undefined || status === "idle" || status === "exited";
  if (!needsStart || startingInFlight.has(agentId) || replacingSessions.has(agentId)) return;

  startingInFlight.add(agentId);
  setSessionState({ agentId, status: "starting" });
  void runGuardedCreateSession(agentId).finally(() => {
    startingInFlight.delete(agentId);
  });
}

/** Store-backed `OfficeBus` implementation handed to the tower (`renderer/tower/appTowerHost.ts`). */
export const officeBus: OfficeBus = {
  onNotificationChanged(cb) {
    notifCbs.add(cb);
    // 구독 즉시 pending 상태 replay — 재마운트된 씬이 대기 중 알림을 놓치지 않는다.
    for (const id of pendingAgentIds(useAppStore.getState().notifications)) cb(id, true);
    return () => notifCbs.delete(cb);
  },
  onAgentCliChanged(cb) {
    agentCliCbs.add(cb);
    // 구독 시점 replay — CLI가 떠 있는 캐릭터만.
    for (const [id, cli] of Object.entries(useAppStore.getState().agentClis)) cb(id, cli);
    return () => agentCliCbs.delete(cb);
  },
  onAgentHoverChanged(cb) {
    hoverCbs.add(cb);
    return () => hoverCbs.delete(cb);
  },
  emitAgentHoverChanged(agentId, screenX, screenY, side) {
    hoverCbs.forEach((cb) => cb(agentId, screenX, screenY, side));
  },
  emitLabelAnchorsChanged(anchors) {
    labelAnchorCbs.forEach((cb) => cb(anchors));
  },
  onLabelAnchorsChanged(cb) {
    labelAnchorCbs.add(cb);
    return () => labelAnchorCbs.delete(cb);
  },
  onSubagentCountChanged(cb) {
    return subagentCounts.subscribe(cb);
  },
  onVacationModeChanged(cb) {
    vacationModeCbs.add(cb);
    // 늦게 마운트된 씬(구독 시점이 언제든)도 현재값을 즉시 받도록 동기 replay.
    cb(useAppStore.getState().vacationMode);
    return () => vacationModeCbs.delete(cb);
  },
  onAwardeeChanged(cb) {
    awardeeCbs.add(cb);
    // 늦게 마운트된 씬도 현재값을 즉시 받도록 동기 replay(lastAwardee가 항상
    // useAwardsStore.getState().awards의 최신 파생값과 일치하게 유지된다).
    cb(lastAwardee);
    return () => awardeeCbs.delete(cb);
  },
  onDiscussionStageChanged(cb) {
    discussionStageCbs.add(cb);
    cb(lastDiscussionStage);
    return () => discussionStageCbs.delete(cb);
  },
  emitMeetingRoomRectChanged(rect) {
    lastMeetingRoomRect = rect;
    meetingRoomRectCbs.forEach((cb) => cb(rect));
  },
  onMeetingRoomRectChanged(cb) {
    meetingRoomRectCbs.add(cb);
    cb(lastMeetingRoomRect);
    return () => meetingRoomRectCbs.delete(cb);
  },
  emitBossDeskClicked() {
    useAppStore.getState().toggleVacationMode();
  },
  emitRepositoryServerClicked() {
    useRepositoryAuditStore.getState().openOverlay();
  },
  emitAgentClicked(agentId) {
    // 클릭 시 호버 카드 즉시 숨김.
    hoverCbs.forEach((cb) => cb(null, 0, 0));
    // 회의실의 다른 머신 참가자 분신: 그 머신 캐릭터의 대화 보기를 연다(이 머신 세션이 아니다).
    if (remoteParticipantProfile(agentId)) { openRemoteChat(agentId); return; }
    // Recreate the session for persisted/exited agents before opening
    // the terminal, so clicking a character that has no live PTY restarts it.
    ensureSession(agentId);
    useAppStore.getState().openTerminal(agentId);
    tauriApi.clearNotifications(agentId);
  },
};

/**
 * Subscribes the store to `tauriApi`'s events and keeps the dock badge in
 * sync. Call once at app boot; returns an unsubscribe for symmetry /
 * test teardown (the app itself never tears this down during its lifetime).
 */
export function installSessionBridge(): () => void {
  // 태스크 대화·토의 세션(task-chat-…·discuss-…)은 캐릭터가 아니다. 상태는 taskChatStore가 따로 받고,
  // 여기서는 턴 시간·알림·사용량·라벨·오피스 씬 어디에도 넣지 않는다.
  const offState = tauriApi.onSessionState((e) => {
    if (isSideSessionId(e.agentId)) return;
    // 스토어에는 disposed를 exited로 흡수한다(runGuardedCreateSession과 동일).
    // disposed가 스토어에 남으면 ensureSession(idle/exited만 재시작)과
    // TerminalHost의 exited 배너가 막혀 재소환이 안 된다. 시간 정산과
    // officeBus 릴레이에는 원본 e.state를 그대로 준다 — 둘 다 disposed를
    // 이미 종료/비활성으로 처리한다.
    useAppStore.getState().setSessionState({
      agentId: e.agentId,
      status: e.state === "disposed" ? "exited" : e.state,
      ...(e.cwd ? { dir: { cwd: e.cwd, repoKey: e.repoKey, home: e.home === true } } : {}),
      // 백엔드 상태 이벤트마다 실린다(유지되는 세션은 필드가 빠진다).
      notKeptOnExit: e.notKeptOnExit === true,
    });
    // 시간 추적: 세션 종료(exited/disposed) 시 열린 턴 강제 정산(백엔드 e.at 사용).
    useAppStore.getState().applySessionTiming(e.agentId, e.state, e.at);
    // 세션 사용량(터미널 요약 바): sessionId를 잡아둬야 stop이 아직 안 온
    // 세션에도 시드를 붙일 수 있다.
    useAppStore.getState().noteUsageSession(e.agentId, e.sessionId);
    if (e.state === "exited" || e.state === "disposed") {
      subagentCounts.reset(e.agentId);
      useAppStore.getState().setAgentCli(e.agentId, null); // 세션이 끝나면 CLI도 없다
    }
  });

  const offNotif = tauriApi.onNotification((e) => {
    if (isSideSessionId(e.agentId)) return;
    const store = useAppStore.getState();
    store.pushNotification(e);
    // 시간 추적은 활성 터미널이어도 항상 공급한다.
    // Stop 카운트 reset 안전망은 백엔드 Stop→sub-count(0 fallback)로 이동했다.
    store.applyNotificationTiming(e);
    // 이슈 #39: 창이 비포커스일 때만 OS 데스크탑 알림 발송(터미널이 열려 있어도).
    // 제목=에이전트 이름/ID, 본문=메시지 excerpt.
    if (!store.windowFocused) {
      const agent = store.agents[e.agentId];
      const title = agent?.name ?? e.agentId;
      const body =
        e.message.length > OS_NOTIFY_BODY_MAX
          ? e.message.slice(0, OS_NOTIFY_BODY_MAX - 1) + "…"
          : e.message;
      void maybeSendOsNotification(title, body);
    }
  });

  // 에이전트 CLI가 떴다·내려갔다 → 스토어(책상 앉기·업무 패널 표시). 부팅 때 지금 떠 있는 것을 한 번 받는다.
  const offCli = tauriApi.onAgentCli((e) => {
    if (isSideSessionId(e.agentId)) return;
    useAppStore.getState().setAgentCli(e.agentId, e.cli);
  });
  void tauriApi.getAgentClis().then(
    (list) => { for (const e of list) if (!isSideSessionId(e.agentId)) useAppStore.getState().setAgentCli(e.agentId, e.cli); },
    (err) => console.warn("getAgentClis failed", err),
  );
  const offCliRelay = useAppStore.subscribe(
    (s) => s.agentClis,
    (next, prev) => {
      for (const id of new Set([...Object.keys(prev), ...Object.keys(next)])) {
        if (next[id] !== prev[id]) agentCliCbs.forEach((cb) => cb(id, next[id] ?? null));
      }
    },
  );

  const offCleared = tauriApi.onNotificationCleared(({ agentId, ids }) => {
    if (isSideSessionId(agentId)) return;
    useAppStore.getState().clearNotificationByIds(agentId, ids);
  });

  // 세션 사용량(터미널 요약 바): 알림과 분리된 채널이라 서브에이전트로 억제된
  // Stop에서도 온다.
  const offUsage = tauriApi.onTurnUsage((e) => {
    // 사용량 예측 장부는 태스크 대화도 센다. 같은 구독 한도를 쓴다.
    recordTurnUsage(e);
    if (isSideSessionId(e.agentId)) return;
    useAppStore.getState().applyTurnUsage(e);
  });

  const offActivity = tauriApi.onActivity((e) => {
    if (isSideSessionId(e.agentId)) return;
    if (e.kind === "sub-start") {
      subagentCounts.bump(e.agentId, +1, e.at);
      return;
    }
    if (e.kind === "sub-stop") {
      subagentCounts.bump(e.agentId, -1, e.at);
      return;
    }
    if (e.kind === "sub-count") {
      subagentCounts.setAbsolute(e.agentId, e.count ?? 0, e.at);
      return;
    }
    useAppStore.getState().applyActivityEvent(e);
  });

  // notifications changed -> relay hasPending per known agent + sync the dock badge
  // (badge count = number of distinct agents with an unread notification;
  // this only respects the mute flag, it doesn't own the toggle).
  const offPending = useAppStore.subscribe(
    (s) => s.notifications,
    (notifications) => {
      const pending = pendingAgentIds(notifications);
      const { agents, muted } = useAppStore.getState();
      for (const id of Object.keys(agents)) {
        notifCbs.forEach((cb) => cb(id, pending.has(id)));
      }
      if (!muted) tauriApi.setBadgeCount(pending.size);
    }
  );

  // Toggling `muted` itself (BottomBar) must resync the
  // badge immediately rather than waiting for the next notification: mute ->
  // force the dock badge to 0; unmute -> resync to the current pending count
  // (which may have drifted from the badge while muted).
  const offMuted = useAppStore.subscribe(
    (s) => s.muted,
    (muted) => {
      tauriApi.setBadgeCount(muted ? 0 : pendingAgentIds(useAppStore.getState().notifications).size);
    }
  );

  // 작업 중 잠자기 방지(#68): 턴 상태와 설정에서 "일하는 캐릭터 있음"을 집계해
  // 백엔드 웨이크락을 구동한다. 백엔드가 설정으로 게이트하므로 설정이 꺼져 있으면
  // 통지는 무시된다(여기서도 enabled=false면 즉시 해제 통지).
  const keepAwake = createKeepAwakeController((active) => {
    void tauriApi.setKeepAwake(active).catch((err) => console.warn("keepAwake: notify failed", err));
  });
  const recomputeKeepAwake = () => {
    const s = useAppStore.getState();
    keepAwake.update(s.appSettings.keepAwakeEnabled, computeAnyWorking(s.timeTracking));
  };
  const offKeepAwakeTiming = useAppStore.subscribe((s) => s.timeTracking, recomputeKeepAwake);
  const offKeepAwakeSetting = useAppStore.subscribe(
    (s) => s.appSettings.keepAwakeEnabled,
    recomputeKeepAwake
  );
  recomputeKeepAwake(); // 부트 시 현재 상태 1회 반영.

  return () => {
    offState();
    offCli();
    offCliRelay();
    offNotif();
    offCleared();
    offUsage();
    offActivity();
    offPending();
    offMuted();
    offKeepAwakeTiming();
    offKeepAwakeSetting();
    keepAwake.dispose();
  };
}

// src/renderer/agent/ConfirmQuitDialog.tsx
//
// 앱 종료 확인 다이얼로그. `quitGuard`가 `CloseRequested`를 가로채 아직 퇴근하지
// 않은(on-duty) 에이전트가 있을 때 이 모달을 연다. CSS는 ProfileDialog와 동일한
// 전역 클래스(modal-backdrop / pixel-panel / pixel-btn / dialog-actions)를 재사용.
//
// 세션 핸드오프: 핸드오프 지원 && 실행 중
// 세션이 있으면 3버튼[터미널 유지하고 종료 / 모두 종료하고 종료 / 취소], 아니면
// 2버튼[종료 / 취소]. "유지"는 `handoffSessions()`가 실패해도 종료는 진행한다.
//
// 캐릭터 일기(#60): "종료" 확정 시, 밀린(종료된 미기록) 세션 일기가 있으면 곧바로
// destroy하지 않고 flushing 단계로 전환해 잠시 일기를 쓴다. 사용자는 [건너뛰고
// 종료]로 언제든 취소할 수 있고, 데드라인(QUIT_FLUSH_DEADLINE_MS)을 넘겨도 그냥
// 종료한다. 캔슬해도 작업 로그는 디스크에 남아 다음 실행에 이어진다. 밀린 게
// 없으면(대부분) 예전처럼 즉시 종료한다.
import { hasPendingWorkPanelWrites, flushWorkPanelWrites } from "../workpanels/lifecycle";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../store/appStore";
import { isLiveStatus } from "../terminal/sideTabs";
import { tauriApi } from "../ipc/tauriApi";
import { isHandoffSupported } from "../quitGuard";
import { terminalRegistry } from "../terminal/TerminalRegistry";
import { useTaskChatStore } from "../workpanels/taskChatStore";
import { useDiscussionSessionStore } from "../discussion/discussionSessionStore";
import { useOfficeAgentStore } from "../officeAgent/officeAgentStore";
import {
  pendingDiaryAgents,
  runQuitDiaryFlush,
  QUIT_FLUSH_DEADLINE_MS,
} from "../diary/quitDiaryFlush";

type Phase = "confirm" | "flushing";

export function ConfirmQuitDialog() {
  const { t } = useTranslation("app");
  const [saveFailed, setSaveFailed] = useState(false);
  const modal = useAppStore((s) => s.modal);
  const closeModal = useAppStore((s) => s.closeModal);
  // "유지"로 남길 수 있는 터미널이 하나라도 있다.
  const hasKeepableSession = useAppStore((s) =>
    s.agentOrder.some((id) => s.sessions[id]?.status === "running" && !s.sessions[id]?.notKeptOnExit)
  );
  // 세션 호스트 없이 앱 안에서 열려 종료와 함께 끝나는 터미널의 캐릭터 이름.
  const notKeptNames = useAppStore(
    useShallow((s) =>
      s.agentOrder
        .filter((id) => s.sessions[id]?.status === "running" && s.sessions[id]?.notKeptOnExit)
        .map((id) => s.agents[id]?.name ?? id)
    )
  );
  // 터미널 세션이 하나라도 살아 있다(시작 중 포함).
  const anyOnDuty = useAppStore((s) =>
    s.agentOrder.some((id) => s.sessions[id]?.status === "running" || s.sessions[id]?.status === "starting")
  );
  // 태스크 대화는 핸드오프하지 않고 종료와 함께 끝난다.
  const liveChats = useTaskChatStore((s) =>
    s.order.filter((id) => isLiveStatus(s.chats[id]?.status)).length
  );
  // 토의 세션도 핸드오프하지 않는다.
  const liveDiscussionSessions = useDiscussionSessionStore((s) =>
    s.order.filter((id) => isLiveStatus(s.sessions[id]?.status)).length
  );
  // 일반 에이전트도 핸드오프하지 않는다.
  const liveOfficeAgent = useOfficeAgentStore((s) => s.order.some((id) => isLiveStatus(s.sessions[id]?.status)));
  const chatNotice = (liveChats > 0 || liveDiscussionSessions > 0 || liveOfficeAgent || notKeptNames.length > 0) && (
    <>
      {notKeptNames.length > 0 && (
        <p className="confirm-quit-task-chats">
          {t("confirm.quit.notKeptNotice", { names: notKeptNames.join(", "), count: notKeptNames.length })}
        </p>
      )}
      {liveChats > 0 && (
        <p className="confirm-quit-task-chats">{t("workpanels:taskChat.quitNotice", { count: liveChats })}</p>
      )}
      {liveDiscussionSessions > 0 && (
        <p className="confirm-quit-task-chats">{t("discussion:session.quitNotice", { count: liveDiscussionSessions })}</p>
      )}
      {liveOfficeAgent && (
        <p className="confirm-quit-task-chats">{t("terminal:officeAgent.quitNotice")}</p>
      )}
    </>
  );

  const [phase, setPhase] = useState<Phase>("confirm");
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  // 캔슬 버튼이 resolve하는 프라미스 — flush 레이스의 한 갈래.
  const cancelRef = useRef<(() => void) | null>(null);
  // destroy를 한 번만 부르게 하는 가드.
  const destroyedRef = useRef(false);

  if (modal.kind !== "confirm-quit") return null;

  // 남길 수 있는 터미널이 없으면 "유지" 버튼을 보이지 않는다.
  const showHandoffOptions = isHandoffSupported() && hasKeepableSession;

  const destroyWindow = () => {
    if (destroyedRef.current) return;
    destroyedRef.current = true;
    const finish = () => {
      if (useAppStore.getState().modal !== modal) { destroyedRef.current = false; return; }
      closeModal();
      void getCurrentWindow().destroy();
    };
    if (hasPendingWorkPanelWrites()) {
      void flushWorkPanelWrites().then((saved) => {
        if (saved) finish();
        else {
          destroyedRef.current = false;
          if (useAppStore.getState().modal === modal) { setPhase("confirm"); setSaveFailed(true); }
        }
      });
    } else finish();
  };

  // 종료 확정 공통 경로: (핸드오프면) 세션 이관 → 밀린 일기 flush(있으면 잠시 대기)
  // → destroy. 밀린 게 없으면 즉시 destroy.
  const beginQuit = async (handoff: boolean) => {
    setSaveFailed(false);
    // 세션을 이관하기 전에 사람의 편집을 확정한다. 저장 중 취소한 모달은
    // 재사용하지 않아 취소 직후/다음 종료 시도의 창을 늦게 파괴하지 않는다.
    if (hasPendingWorkPanelWrites()) {
      const saved = await flushWorkPanelWrites();
      if (useAppStore.getState().modal !== modal) return;
      if (!saved) { setSaveFailed(true); return; }
    }
    if (handoff) {
      try {
        // 종료 직전 화면(스크롤백)을 실어 보낸다 — 데몬은 핸드오프 이후 출력만
        // 보관하므로. 직렬화 전에 xterm write 큐를 flush한다.
        const snapshots = await terminalRegistry.flushAndSerializeAll();
        await tauriApi.handoffSessions(snapshots);
      } catch (err) {
        console.warn("confirm-quit: session handoff failed, quitting without keeping terminals", err);
      }
    }

    // 살아서 데몬으로 넘어간 세션은 "종료"가 아니므로 제외(includeLive=false).
    const targets = pendingDiaryAgents();
    if (targets.length === 0) {
      destroyWindow();
      return;
    }

    setProgress({ done: 0, total: targets.length });
    setPhase("flushing");

    const cancelled = new Promise<void>((resolve) => {
      cancelRef.current = resolve;
    });
    const deadline = new Promise<void>((resolve) => setTimeout(resolve, QUIT_FLUSH_DEADLINE_MS));
    const flushed = runQuitDiaryFlush(targets, {
      onProgress: (done, total) => setProgress({ done, total }),
    });

    // 완료·캔슬·데드라인 중 먼저 오는 것에서 종료.
    await Promise.race([flushed, cancelled, deadline]);
    destroyWindow();
  };

  if (phase === "flushing") {
    return (
      <div className="modal-backdrop">
        <div className="pixel-panel confirm-quit-dialog">
          <h2 className="pixel-title">{t("confirm.quit.flushTitle")}</h2>
          <p>
            {progress.total > 0
              ? t("confirm.quit.flushBodyProgress", {
                  done: progress.done,
                  total: progress.total,
                })
              : t("confirm.quit.flushBody")}
          </p>
          <div className="dialog-actions">
            <button className="pixel-btn" onClick={() => cancelRef.current?.()}>
              {t("confirm.quit.skip")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.button === 0 && e.target === e.currentTarget) closeModal();
      }}
    >
      <div className="pixel-panel confirm-quit-dialog">
        <h2 className="pixel-title">{t("confirm.quit.title")}</h2>
        {saveFailed && <p role="alert">{t("workpanels:quitSaveError")}</p>}
        {showHandoffOptions ? (
          <>
            <p>{t("confirm.quit.handoffBody")}</p>
            {chatNotice}
            <div className="dialog-actions">
              <button className="pixel-btn primary" onClick={() => void beginQuit(true)}>
                {t("confirm.quit.keepTerminals")}
              </button>
              <button className="pixel-btn" onClick={() => void beginQuit(false)}>
                {t("confirm.quit.closeAll")}
              </button>
              <button className="pixel-btn" onClick={closeModal}>
                {t("confirm.quit.cancel")}
              </button>
            </div>
          </>
        ) : (
          <>
            {/* 근무 중인 캐릭터 없이 대화만 남았으면 캐릭터 문구는 빼고 대화 안내만 보인다. */}
            {(anyOnDuty || liveChats === 0) && <p>{t("confirm.quit.body")}</p>}
            {chatNotice}
            <div className="dialog-actions">
              <button className="pixel-btn primary" onClick={() => void beginQuit(false)}>
                {t("confirm.quit.confirm")}
              </button>
              <button className="pixel-btn" onClick={closeModal}>
                {t("confirm.quit.cancel")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

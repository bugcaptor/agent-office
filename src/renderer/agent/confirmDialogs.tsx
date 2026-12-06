// src/renderer/agent/confirmDialogs.tsx
//
// 확인(confirm-*) 모달들을 한 껍데기로 모은 모듈. 예전엔 파일 6개가 스토어
// 셀렉터·running 계산·backdrop mousedown 핸들러·패널 마크업·버튼 쌍까지
// 그대로 복사돼 있었고 modal.kind 문자열/액션/문구만 달랐다 — 그 공통부를
// `ConfirmDialog`(껍데기) + `useConfirmTarget`(대상 이름/실행 여부)로 뽑고,
// 각 종류는 얇은 래퍼로 남겼다.
//
// CSS는 ProfileDialog와 동일한 전역 클래스(modal-backdrop / pixel-panel /
// pixel-btn / dialog-actions)를 재사용 — layout.css가 App 부팅 시 로드되어
// 있어 별도 import 불필요. `confirm-<slug>-dialog` / `confirm-<slug>-warning`은
// 현재 어떤 CSS도 정의하지 않는 식별용 훅(DOM 계약)이며, 종류별로 정확히
// 붙는다. 경고색은 하드코딩 #e0574a 대신 테마 토큰
// `--accent-warn`을 쓴다.
import type { ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";

import { useAppStore } from "../store/appStore";
import { cwdSameOrUnder } from "../labels/labelText";
import { deleteAgent } from "./deleteAgent";
import { restartAgentSession } from "./restartAgentSession";
import { confirmLeavingWorktree } from "../repoRegistry/worktreeLeftoverStore";
import { TerminalScreenPreview } from "../terminal/TerminalScreenPreview";

/** 워크트리에 남은 작업을 두고 떠나면 한 번 더 묻고(같은 워크트리로 다시 열면 묻지 않는다) 진행한다. */
async function afterLeaveCheck(agentId: string, target: string | undefined, go: () => unknown): Promise<void> {
  if (await confirmLeavingWorktree(agentId, target)) await go();
}
import { resumeAgentSession } from "./resumeAgentSession";

interface ConfirmDialogProps {
  /** `confirm-<slug>-dialog` / `confirm-<slug>-warning` 클래스의 어근. */
  slug: string;
  title: string;
  /** 확인 버튼 라벨(취소 버튼은 항상 `app:confirm.cancel`). */
  confirmLabel: string;
  /** 확인 시 실행할 동작. 호출 뒤 모달은 껍데기가 닫는다. */
  onConfirm: () => void;
  /** 본문 문단(들). */
  children: ReactNode;
  /** 경고 문단 — falsy면 렌더하지 않는다(대개 `running &&`로 게이트). */
  warning?: ReactNode;
  /** 경고 뒤에 오는 마무리 문단(봇 모드 시작처럼 경고 다음에 질문이 오는 경우). */
  footer?: ReactNode;
}

/**
 * 확인 모달의 공통 껍데기. backdrop 왼쪽 버튼 클릭(패널 바깥)으로 닫히고,
 * [확인][취소] 두 버튼을 낸다. 확인은 `onConfirm` 후 항상 모달을 닫는다.
 */
export function ConfirmDialog({
  slug,
  title,
  confirmLabel,
  onConfirm,
  children,
  warning,
  footer,
}: ConfirmDialogProps) {
  const { t } = useTranslation("app");
  const closeModal = useAppStore((s) => s.closeModal);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.button === 0 && e.target === e.currentTarget) closeModal();
      }}
    >
      <div className={`pixel-panel confirm-${slug}-dialog`}>
        <h2 className="pixel-title">{title}</h2>
        {children}
        {warning && (
          <p className={`confirm-${slug}-warning`} style={{ color: "var(--accent-warn)" }}>
            {warning}
          </p>
        )}
        {footer}
        <div className="dialog-actions">
          <button
            className="pixel-btn primary"
            onClick={() => {
              onConfirm();
              closeModal();
            }}
          >
            {confirmLabel}
          </button>
          <button className="pixel-btn" onClick={closeModal}>
            {t("confirm.cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * 확인 대상 에이전트의 표시 이름(프로필 이름 없으면 id 폴백)과 세션이
 * 실행 중(starting/running)인지. `agentId`가 없으면 이름 undefined·running false.
 */
export function useConfirmTarget(agentId: string | undefined) {
  const name = useAppStore((s) => (agentId ? (s.agents[agentId]?.name ?? agentId) : undefined));
  const running = useAppStore((s) => {
    if (!agentId) return false;
    const status = s.sessions[agentId]?.status;
    return status === "starting" || status === "running";
  });
  return { name, running };
}

/** 캐릭터 삭제 확인. 실행 중이면 세션 종료 경고. */
export function ConfirmDeleteDialog() {
  const { t } = useTranslation("app");
  const modal = useAppStore((s) => s.modal);
  const agentId = modal.kind === "confirm-delete" ? modal.agentId : undefined;
  const { name, running } = useConfirmTarget(agentId);

  if (modal.kind !== "confirm-delete") return null;

  return (
    <ConfirmDialog
      slug="delete"
      title={t("confirm.delete.title")}
      confirmLabel={t("confirm.delete.confirm")}
      onConfirm={() => {
        if (agentId) void deleteAgent(agentId);
      }}
      warning={running && t("confirm.delete.warning")}
    >
      <p>
        <Trans
          t={t}
          i18nKey="confirm.delete.body"
          values={{ name }}
          components={{ strong: <strong /> }}
        />
      </p>
    </ConfirmDialog>
  );
}

/** 터미널 재시작 확인. 실행 중이면 종료+스크롤백 소실 경고. */
export function ConfirmRestartDialog() {
  const { t } = useTranslation("app");
  const modal = useAppStore((s) => s.modal);
  const agentId = modal.kind === "confirm-restart" ? modal.agentId : undefined;
  const { name, running } = useConfirmTarget(agentId);
  // hook이 관측한 현재 cwd와 이번 세션의 시작 폴더(캐릭터에는 작업 폴더가 없다). 세션 라벨은
  // 세션 교체 시 리셋되므로 여기서는 현재 세션의 관측값으로 쓸 수 있다.
  const currentCwd = useAppStore((s) => (agentId ? s.taskLabels[agentId]?.cwd : undefined));
  const startCwd = useAppStore((s) => (agentId ? s.sessions[agentId]?.cwd : undefined));
  const closeModal = useAppStore((s) => s.closeModal);

  if (modal.kind !== "confirm-restart") return null;

  // 에이전트가 작업 중 시작 폴더의 하위로 들어간 경우는 묻지 않는다.
  const needsCwdChoice =
    currentCwd !== undefined &&
    startCwd !== undefined &&
    !cwdSameOrUnder(currentCwd, startCwd);

  if (needsCwdChoice) {
    const restart = (cwd: string) => {
      if (!agentId) return;
      closeModal();
      void afterLeaveCheck(agentId, cwd, () => restartAgentSession(agentId, { cwd }));
    };

    return (
      <div
        className="modal-backdrop"
        onMouseDown={(e) => {
          if (e.button === 0 && e.target === e.currentTarget) closeModal();
        }}
      >
        <div className="pixel-panel confirm-restart-dialog confirm-restart-cwd-choice">
          <h2 className="pixel-title">{t("confirm.restart.title")}</h2>
          <p>
            <Trans
              t={t}
              i18nKey="confirm.restart.bodyDifferent"
              values={{ name, currentFolder: currentCwd, startFolder: startCwd }}
              components={{ strong: <strong /> }}
            />
          </p>
          <p className="confirm-restart-cwd-path">
            {t("confirm.restart.currentFolder", { path: currentCwd })}
          </p>
          <p className="confirm-restart-cwd-path">
            {t("confirm.restart.startFolder", { path: startCwd })}
          </p>
          {running && (
            <p className="confirm-restart-warning" style={{ color: "var(--accent-warn)" }}>
              {t("confirm.restart.warning")}
            </p>
          )}
          <TerminalScreenPreview agentId={agentId} />
          <div className="dialog-actions confirm-restart-cwd-actions">
            <button className="pixel-btn primary" onClick={() => restart(startCwd)}>
              {t("confirm.restart.restartFromStart")}
            </button>
            <button className="pixel-btn" onClick={() => restart(currentCwd)}>
              {t("confirm.restart.restartHere")}
            </button>
            <button className="pixel-btn" onClick={closeModal}>
              {t("confirm.cancel")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ConfirmDialog
      slug="restart"
      title={t("confirm.restart.title")}
      confirmLabel={t("confirm.restart.confirm")}
      onConfirm={() => {
        // 이번 세션의 시작 폴더에서 다시 연다(홈 세션이면 홈).
        if (agentId) void afterLeaveCheck(agentId, startCwd, () => restartAgentSession(agentId, startCwd ? { cwd: startCwd } : undefined));
      }}
      warning={running && t("confirm.restart.warning")}
      footer={<TerminalScreenPreview agentId={agentId} />}
    >
      <p>
        <Trans
          t={t}
          i18nKey="confirm.restart.body"
          values={{ name }}
          components={{ strong: <strong /> }}
        />
      </p>
    </ConfirmDialog>
  );
}

/** 이전 Claude 세션 이어하기 확인. 캡처된 native sessionId를 함께 넘긴다. */
export function ConfirmResumeDialog() {
  const { t } = useTranslation("app");
  const modal = useAppStore((s) => s.modal);
  const agentId = modal.kind === "confirm-resume" ? modal.agentId : undefined;
  const sessionId = modal.kind === "confirm-resume" ? modal.sessionId : undefined;
  const resumeCwd = modal.kind === "confirm-resume" ? modal.cwd : undefined;
  const { name, running } = useConfirmTarget(agentId);

  if (modal.kind !== "confirm-resume") return null;

  return (
    <ConfirmDialog
      slug="resume"
      title={t("confirm.resume.title")}
      confirmLabel={t("confirm.resume.confirm")}
      onConfirm={() => {
        if (agentId && sessionId) void afterLeaveCheck(agentId, resumeCwd, () => resumeAgentSession(agentId, sessionId, resumeCwd));
      }}
      warning={running && t("confirm.resume.warning")}
      footer={<TerminalScreenPreview agentId={agentId} />}
    >
      <p>
        <Trans
          t={t}
          i18nKey="confirm.resume.body"
          values={{ name }}
          components={{ strong: <strong /> }}
        />
      </p>
    </ConfirmDialog>
  );
}

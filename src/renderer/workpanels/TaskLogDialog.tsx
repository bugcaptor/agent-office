// src/renderer/workpanels/TaskLogDialog.tsx
//
// 업무 팝업의 ‘대화 로그’: 이 업무를 진행한 세션들의 CLI 전사를 터미널 탭의 대화 보기(`ChatView`)로 보인다.
// 대화 보기에 `task~<업무 id>`를 넘기면 앱이 그 업무의 세션 로그에서 전사를 찾아 읽는다(`webdash::task_log`).
// 보기만 한다. 업무 팝업 위에 뜨므로 Esc·배경 누르기가 아래 팝업까지 닫지 않게 여기서 멈춘다.
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ChatView } from "../chatView/ChatView";

/** 수집기 안에서 업무 대화 로그를 가리키는 이름(`webdash::task_log::KEY_PREFIX`). */
export const taskLogKey = (taskId: string) => `task~${taskId}`;

export function TaskLogDialog({ taskId, title, thumbAgentId, onClose }: { taskId: string; title: string; thumbAgentId?: string; onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  // 열 때 한 번 포커스를 가져와 Esc가 이 창에 닿게 한다.
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  return createPortal(
    <div className="modal-backdrop task-log-backdrop"
      onMouseDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <section className="pixel-panel task-log-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <ChatView agentId={taskLogKey(taskId)} active history={{ title, thumbAgentId, onClose }} />
      </section>
    </div>,
    document.body,
  );
}

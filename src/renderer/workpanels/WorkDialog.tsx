import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

/** 복사 결과를 버튼에 보이는 시간. */
const COPY_FEEDBACK_MS = 1500;

/** 클립보드 복사. 지원하지 않는 환경(jsdom/구형)에서는 false를 돌려준다. */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.clipboard) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** 태스크 ID와 복사 버튼. ID만 복사하고 결과를 1.5초 동안 버튼에 보인다. */
function WorkDialogId({ id }: { id: string }) {
  const { t } = useTranslation("workpanels");
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onCopy = async () => {
    const ok = await writeClipboard(id);
    clearTimeout(timer.current);
    setCopy(ok ? "copied" : "failed");
    timer.current = setTimeout(() => setCopy("idle"), COPY_FEEDBACK_MS);
  };
  const label = copy === "copied" ? t("idCopied") : copy === "failed" ? t("idCopyFailed") : t("copyId");
  return <span className="work-dialog-id">
    <code>{id}</code>
    <button type="button" className={`pixel-btn work-dialog-copy ${copy}`} aria-label={label} title={label} onClick={() => void onCopy()}>
      {copy === "copied" ? "✓" : copy === "failed" ? "!" : "⧉"}
    </button>
  </span>;
}

/** 팝업 안의 닫기 단추가 헤더 ×와 같은 확인을 거치게 한다. */
const WorkDialogClose = createContext<(() => void) | null>(null);

/** 팝업 본문 안의 닫기 단추. 수정값이 있으면 헤더 ×처럼 확인을 받는다. */
export function WorkDialogCloseButton({ children }: { children: ReactNode }) {
  const close = useContext(WorkDialogClose);
  return <button type="button" className="pixel-btn" onClick={() => close?.()}>{children}</button>;
}

/**
 * 상세·편집 팝업. 헤더 ×, Esc, 배경 클릭으로 닫는다. `id`가 있으면(기존 업무) 제목 옆에 ID와 복사 버튼을 둔다.
 * `dirty`면 닫기 전에 확인을 받는다: 계속 편집 / 남기고 닫기(`onDiscard`가 있을 때 — 초안이 팝업 밖에 남는 경우) / 버리고 닫기.
 */
export function WorkDialog({ title, id, onClose, className, children, dirty = false, onDiscard }: {
  title: string; id?: string; onClose(): void; className?: string; children: ReactNode;
  /** 저장하지 않은 수정값이 있는지. */
  dirty?: boolean;
  /** 초안을 버린다. 없으면 닫기가 곧 버리기라 '남기고 닫기'를 두지 않는다. */
  onDiscard?(): void;
}) {
  const { t } = useTranslation("workpanels");
  const ref = useRef<HTMLElement>(null);
  const [confirming, setConfirming] = useState(false);
  const requestClose = () => { if (dirty) setConfirming(true); else onClose(); };
  // 헤더의 ×가 아니라 첫 입력란에 포커스를 둔다.
  useEffect(() => { ref.current?.querySelector<HTMLElement>("input, textarea, select")?.focus(); }, []);
  return createPortal(<div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}
    onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); requestClose(); } }}>
    <section ref={ref} className={`pixel-panel work-detail-dialog${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-labelledby="work-detail-title">
      <header className="work-dialog-header">
        <h2 id="work-detail-title">{title}</h2>
        {id && <WorkDialogId id={id} />}
        <button type="button" className="pixel-btn work-dialog-close" aria-label={t("collapseWork")} title={t("collapseWork")} onClick={requestClose}>×</button>
      </header>
      <WorkDialogClose.Provider value={requestClose}>{children}</WorkDialogClose.Provider>
    </section>
    {confirming && <CloseConfirm keepable={!!onDiscard} onCancel={() => setConfirming(false)}
      onKeep={() => { setConfirming(false); onClose(); }}
      onDiscard={() => { setConfirming(false); onDiscard?.(); onClose(); }} />}
  </div>, document.body);
}

/** 수정값이 있는 팝업을 닫을 때의 확인. Esc·배경 클릭은 계속 편집이다. */
function CloseConfirm({ keepable, onCancel, onKeep, onDiscard }: { keepable: boolean; onCancel(): void; onKeep(): void; onDiscard(): void }) {
  const { t } = useTranslation("workpanels");
  return <div className="modal-backdrop" onMouseDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onCancel(); }}
    onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
    <section className="pixel-panel work-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="work-close-title" aria-describedby="work-close-body">
      <h2 id="work-close-title">{t("closeConfirm.title")}</h2>
      <p id="work-close-body">{t(keepable ? "closeConfirm.body" : "closeConfirm.bodyNoKeep")}</p>
      <div className="dialog-actions">
        <button type="button" className="pixel-btn" autoFocus onClick={onCancel}>{t("closeConfirm.keepEditing")}</button>
        <span className="work-dialog-spacer" />
        {keepable && <button type="button" className="pixel-btn" onClick={onKeep}>{t("closeConfirm.keepDraft")}</button>}
        <button type="button" className="pixel-btn danger" onClick={onDiscard}>{t("closeConfirm.discard")}</button>
      </div>
    </section>
  </div>;
}

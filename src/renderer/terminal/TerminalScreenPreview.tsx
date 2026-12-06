// src/renderer/terminal/TerminalScreenPreview.tsx
//
// 재시작 경고 창에서 현재 터미널 화면을 작게 보여 주는 공용 미리보기.
// 로컬 캐릭터는 `terminalRegistry.captureScreen`을 바로 읽어 첫 렌더부터 깜빡임 없이
// 그리고, 창이 열려 있는 동안 1초마다 최신 화면을 반영한다. 다른 머신 캐릭터(`remote`)는
// `tauriApi.chatViewTerminalScreen`으로 1회 받아 온다. 터미널이 없거나 원격이 미지원이면
// 아무것도 그리지 않는다.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { TerminalScreenSnapshot, TerminalScreenSpan } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { terminalRegistry } from "./TerminalRegistry";

const LIVE_REFRESH_MS = 1000;

export interface TerminalScreenPreviewProps {
  /** 로컬 캐릭터 id, 또는 `remote`가 true일 때 원격 id(`기기id:캐릭터id`). */
  agentId: string | undefined;
  /** 다른 머신 캐릭터면 true. */
  remote?: boolean;
}

function snapshotSignature(s: TerminalScreenSnapshot | null): string {
  if (!s) return "";
  return `${s.cols}x${s.totalRows}:${s.bg}:${s.fg}:${s.empty ? 1 : 0}:${JSON.stringify(s.lines)}`;
}

function spanStyle(span: TerminalScreenSpan): CSSProperties | undefined {
  if (!span.fg && !span.bg && !span.b && !span.d && !span.i && !span.u) return undefined;
  return {
    ...(span.fg ? { color: span.fg } : {}),
    ...(span.bg ? { backgroundColor: span.bg } : {}),
    ...(span.b ? { fontWeight: 700 } : {}),
    ...(span.d ? { opacity: 0.65 } : {}),
    ...(span.i ? { fontStyle: "italic" } : {}),
    ...(span.u ? { textDecoration: "underline" } : {}),
  };
}

function readLocalScreen(agentId: string): TerminalScreenSnapshot | null {
  return typeof terminalRegistry.captureScreen === "function"
    ? terminalRegistry.captureScreen(agentId)
    : null;
}

export function TerminalScreenPreview({ agentId, remote = false }: TerminalScreenPreviewProps) {
  const { t } = useTranslation("terminal");
  const [snapshot, setSnapshot] = useState<TerminalScreenSnapshot | null>(() =>
    !remote && agentId ? readLocalScreen(agentId) : null,
  );
  const [loading, setLoading] = useState<boolean>(() => Boolean(remote && agentId && typeof tauriApi.chatViewTerminalScreen === "function"));
  const preRef = useRef<HTMLPreElement>(null);
  const sigRef = useRef<string>(snapshotSignature(snapshot));
  const pinnedRef = useRef<boolean>(true);
  const prevTargetRef = useRef<string>("");

  useEffect(() => {
    if (!agentId) {
      sigRef.current = "";
      setSnapshot(null);
      setLoading(false);
      return;
    }

    if (remote) {
      if (typeof tauriApi.chatViewTerminalScreen !== "function") {
        sigRef.current = "";
        setSnapshot(null);
        setLoading(false);
        return;
      }
      let alive = true;
      setLoading(true);
      setSnapshot(null);
      sigRef.current = "";
      void tauriApi.chatViewTerminalScreen(agentId).then(
        (next) => {
          if (!alive) return;
          const valid = next && Array.isArray(next.lines) ? next : null;
          sigRef.current = snapshotSignature(valid);
          setSnapshot(valid);
          setLoading(false);
        },
        () => {
          if (!alive) return;
          sigRef.current = "";
          setSnapshot(null);
          setLoading(false);
        },
      );
      return () => { alive = false; };
    }

    const pull = () => {
      const next = readLocalScreen(agentId);
      const nextSig = snapshotSignature(next);
      if (nextSig !== sigRef.current) {
        sigRef.current = nextSig;
        setSnapshot(next);
      }
    };
    setLoading(false);
    pull();
    const timer = setInterval(pull, LIVE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [agentId, remote]);

  // 처음 열리거나 대상이 바뀌면 맨 아래(프롬프트·최신 출력)로 스크롤.
  // 이후 라이브 갱신은 사용자가 위로 올려 보고 있지 않을 때만 바닥을 유지한다.
  useLayoutEffect(() => {
    const el = preRef.current;
    if (!el || !snapshot) return;
    const targetKey = `${remote ? "r" : "l"}:${agentId ?? ""}`;
    if (prevTargetRef.current !== targetKey) {
      prevTargetRef.current = targetKey;
      pinnedRef.current = true;
    }
    if (pinnedRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [snapshot, agentId, remote]);

  if (!agentId) return null;
  if (loading) {
    return (
      <div className="term-preview term-preview-loading" role="region" aria-label={t("preview.title")}>
        <div className="term-preview-header">
          <span className="term-preview-title">{t("preview.title")}</span>
        </div>
        <div className="term-preview-status">{t("preview.loading")}</div>
      </div>
    );
  }
  if (!snapshot) return null;

  const handleScroll = () => {
    const el = preRef.current;
    if (!el) return;
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 16;
  };

  return (
    <div className="term-preview" role="region" aria-label={t("preview.title")}>
      <div className="term-preview-header">
        <span className="term-preview-title">{t("preview.title")}</span>
        <span className="term-preview-meta">{snapshot.cols}×{snapshot.totalRows}</span>
      </div>
      <pre
        ref={preRef}
        className="term-preview-body"
        style={{ backgroundColor: snapshot.bg, color: snapshot.fg }}
        onScroll={handleScroll}
      >
        {snapshot.empty ? (
          <span className="term-preview-empty">{t("preview.empty")}</span>
        ) : (
          snapshot.lines.map((line, rowIdx) => (
            <span key={rowIdx} className="term-preview-line">
              {line.map((span, colIdx) => {
                const style = spanStyle(span);
                return style ? <span key={colIdx} style={style}>{span.t}</span> : span.t;
              })}
              {rowIdx < snapshot.lines.length - 1 ? "\n" : ""}
            </span>
          ))
        )}
      </pre>
    </div>
  );
}

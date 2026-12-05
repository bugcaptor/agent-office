// src/renderer/webdash/WebDashPairCard.tsx
//
// 웹 상태판 기기 등록 요청 카드와 등급 고르기. 초대 주소를 연 브라우저가 등록을 요청하면
// 화면 왼쪽 아래(표시기)와 설정 › 제어 › 웹 상태판에 같은 카드가 뜬다. 브라우저에 보이는
// 4자리 확인 코드가 같을 때 등급을 골라 허용한다. 요청은 백엔드에서 5분 뒤 사라지지만
// 그때 상태를 따로 알리지 않으므로, 여기서 만든 지 5분 지난 요청은 감춘다.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { WebDashLevel, WebDashPairRequest, WebDashStatus } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { setWebDashStatus } from "./webDashStore";

export const WEB_DASH_LEVELS: WebDashLevel[] = ["view", "control", "full"];
/** 백엔드 `PAIR_TTL`과 같은 5분. */
const PAIR_TTL_MS = 5 * 60_000;

/** 아직 살아 있는 등록 요청만 남기고, 하나라도 있으면 만료 시각에 맞춰 다시 그린다. */
export function useLivePending(pending: WebDashPairRequest[] | undefined): WebDashPairRequest[] {
  const [now, setNow] = useState(() => Date.now());
  const hasPending = !!pending?.length;
  useEffect(() => {
    if (!hasPending) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, [hasPending, pending]);
  return (pending ?? []).filter((p) => now - p.createdAt < PAIR_TTL_MS);
}

/** 등급 고르기. 항목에 마우스를 올리면 등급이 허용하는 일이 보인다. */
export function WebDashLevelSelect({ value, disabled, onChange }: {
  value: WebDashLevel;
  disabled?: boolean;
  onChange: (level: WebDashLevel) => void;
}) {
  const { t } = useTranslation("app");
  return (
    <select
      value={value}
      disabled={disabled}
      aria-label={t("webDash.pair.level")}
      title={t(`webDash.levelHelp.${value}`)}
      onChange={(e) => onChange(e.target.value as WebDashLevel)}
    >
      {WEB_DASH_LEVELS.map((level) => (
        <option key={level} value={level} title={t(`webDash.levelHelp.${level}`)}>{t(`webDash.levels.${level}`)}</option>
      ))}
    </select>
  );
}

/** `onFold`가 있으면(화면 표시기) 제목 줄에 접기 단추를 둔다. */
export function WebDashPairCard({ request, className, onFold }: { request: WebDashPairRequest; className?: string; onFold?: () => void }) {
  const { t } = useTranslation("app");
  const [level, setLevel] = useState<WebDashLevel>("view");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (call: () => Promise<WebDashStatus>) => {
    setBusy(true);
    setError(null);
    try {
      setWebDashStatus(await call());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`web-dash-pair ${className ?? ""}`} role="group" aria-label={t("webDash.pair.title")}>
      <span className="web-dash-pair-head">
        <strong className="web-dash-pair-title">{t("webDash.pair.title")}</strong>
        {onFold && <button type="button" className="web-dash-pair-fold" aria-label={t("webDash.pair.fold")} title={t("webDash.pair.fold")} onClick={onFold}>▾</button>}
      </span>
      <span className="web-dash-pair-who">{t("webDash.pair.from", { name: request.name, ip: request.ip })}</span>
      {request.tailnetUser && <small>{t("webDash.pair.tailnetUser", { user: request.tailnetUser })}</small>}
      <span className="web-dash-pair-code-row">
        <small>{t("webDash.pair.code")}</small>
        <code className="web-dash-pair-code">{request.code}</code>
      </span>
      <small className="web-dash-pair-help">{t("webDash.pair.codeHelp")}</small>
      <span className="web-dash-pair-actions">
        <WebDashLevelSelect value={level} disabled={busy} onChange={setLevel} />
        <button className="pixel-btn" disabled={busy} onClick={() => void run(() => tauriApi.webDashPairApprove(request.id, level))}>
          {t("webDash.pair.approve")}
        </button>
        <button className="pixel-btn" disabled={busy} onClick={() => void run(() => tauriApi.webDashPairDeny(request.id))}>
          {t("webDash.pair.deny")}
        </button>
      </span>
      {error && (
        <small className="link-error" role="alert">
          {t(`webDash.pair.errors.${error}`, { defaultValue: error })}
        </small>
      )}
    </div>
  );
}

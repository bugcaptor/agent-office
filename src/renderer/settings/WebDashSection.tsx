// src/renderer/settings/WebDashSection.tsx
//
// 설정 다이얼로그 "제어" 탭의 웹 상태판 섹션. 켜기·네트워크·포트·이미지 보이기·웹 기능 스위치를 고르고
// 초대 주소(초대 토큰 포함)를 복사한다. 초대 주소를 연 브라우저는 등록을 요청하고, 여기(또는 화면 왼쪽
// 아래 카드)에서 등급을 골라 허용해야 쓸 수 있다. 허용된 기기의 등급 바꾸기·해제, 최근 접속 기록도 여기서 본다.
// 설정은 앱 설정과 따로 `web-dash.json`에 저장된다.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { WebDashAuditEntry, WebDashBind, WebDashConfig, WebDashDevice, WebDashFeatures, WebDashStatus } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { setWebDashStatus, useWebDashStore } from "../webdash/webDashStore";
import { useLivePending, WEB_DASH_LEVELS, WebDashLevelSelect, WebDashPairCard } from "../webdash/WebDashPairCard";
import { formatRelativeTime } from "../shared/relativeTime";
import "../webdash/webDash.css";

const BINDS: WebDashBind[] = ["tailnet", "lan", "both"];
const FEATURES: (keyof WebDashFeatures)[] = ["shell", "files", "asks"];
/** "모든 기기 해제"를 한 번 누른 뒤 다시 눌러야 하는 시간. */
const REVOKE_ALL_CONFIRM_MS = 5000;
const AUDIT_LIMIT = 50;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function WebDashSection() {
  const { t } = useTranslation("settings");
  const status = useWebDashStore((s) => s.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [port, setPort] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const pending = useLivePending(status?.pending);

  useEffect(() => {
    void tauriApi.webDashStatus().then(setWebDashStatus).catch(() => {});
  }, []);
  useEffect(() => {
    if (status) setPort(String(status.config.port));
  }, [status?.config.port]);

  if (!status) return null;
  const config = status.config;

  /** 상태를 돌려주는 명령을 하나 실행하고 결과를 스토어에 넣는다. 실패는 섹션 아래에 보인다. */
  const run = async (call: () => Promise<WebDashStatus>) => {
    setBusy(true);
    setError(null);
    try {
      setWebDashStatus(await call());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const apply = (patch: Partial<WebDashConfig>) => run(() => tauriApi.webDashConfigure({ ...config, ...patch }));
  const copy = (url: string) => {
    void navigator.clipboard.writeText(url).then(() => {
      setCopied(url);
      setTimeout(() => setCopied((c) => (c === url ? null : c)), 1500);
    });
  };
  const commitPort = () => {
    const n = Number(port);
    if (Number.isInteger(n) && n >= 1024 && n <= 65535 && n !== config.port) void apply({ port: n });
    else setPort(String(config.port));
  };
  const problem = error ?? status.error;

  return (
    <div className="settings-form">
      <label className="settings-item">
        <input type="checkbox" checked={config.enabled} disabled={busy} onChange={(e) => void apply({ enabled: e.target.checked })} />
        <span>
          <strong>{t("webDash.title")}</strong>
          <small>{t("webDash.help")}</small>
        </span>
      </label>
      {config.enabled && (
        <div className="settings-item" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ minWidth: 80 }}>{t("webDash.bind")}</span>
            <select value={config.bind} disabled={busy} onChange={(e) => void apply({ bind: e.target.value as WebDashBind })}>
              {BINDS.map((b) => (
                <option key={b} value={b}>{t(`webDash.binds.${b}`)}</option>
              ))}
            </select>
          </label>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ minWidth: 80 }}>{t("webDash.port")}</span>
            <input
              type="number"
              min={1024}
              max={65535}
              value={port}
              disabled={busy}
              style={{ width: 100 }}
              onChange={(e) => setPort(e.target.value)}
              onBlur={commitPort}
              onKeyDown={(e) => { if (e.key === "Enter") commitPort(); }}
            />
          </label>
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
            <input type="checkbox" checked={config.images !== false} disabled={busy} onChange={(e) => void apply({ images: e.target.checked })} />
            <span>
              <span>{t("webDash.images")}</span>
              <small style={{ display: "block", opacity: 0.7 }}>{t("webDash.imagesHelp")}</small>
            </span>
          </label>
          <div style={{ fontSize: 12, opacity: 0.85 }}>{t("webDash.featuresIntro")}</div>
          {FEATURES.map((feature) => (
            <label key={feature} style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
              <input
                type="checkbox"
                checked={config.features?.[feature] !== false}
                disabled={busy}
                onChange={(e) => void apply({ features: { ...config.features, [feature]: e.target.checked } })}
              />
              <span>
                <span>{t(`webDash.features.${feature}`)}</span>
                <small style={{ display: "block", opacity: 0.7 }}>{t(`webDash.features.${feature}Help`)}</small>
              </span>
            </label>
          ))}
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
            <input type="checkbox" checked={config.tailnetOwnerOnly !== false} disabled={busy} onChange={(e) => void apply({ tailnetOwnerOnly: e.target.checked })} />
            <span>
              <span>{t("webDash.tailnetOwnerOnly")}</span>
              <small style={{ display: "block", opacity: 0.7 }}>{t("webDash.tailnetOwnerOnlyHelp")}</small>
            </span>
          </label>
          <div style={{ fontSize: 12, opacity: 0.85 }}>
            {status.running ? t("webDash.running", { count: status.clients }) : t("webDash.stopped")}
          </div>
          {pending.map((p) => (
            <WebDashPairCard key={p.id} request={p} className="web-dash-pair-inline" />
          ))}
          {problem && <div style={{ fontSize: 12, color: "var(--accent-warn)" }}>{t(`webDash.errors.${problem.split(":")[0]}`, { defaultValue: problem })}</div>}
          {status.lanFingerprint && (
            <div style={{ fontSize: 12, opacity: 0.85 }}>
              {t("webDash.lanTls")}
              <code style={{ display: "block", marginTop: 4, overflowWrap: "anywhere", userSelect: "text" }}>{status.lanFingerprint}</code>
            </div>
          )}
          {status.httpsError && (
            <div style={{ fontSize: 12, opacity: 0.85 }}>
              {t(`webDash.errors.${status.httpsError.split(":")[0]}`, { defaultValue: status.httpsError })}
            </div>
          )}
          {status.urls.length > 0 && (
            <div className="web-dash-urls">
              <div style={{ fontSize: 12, opacity: 0.85 }}>{t("webDash.urlsIntro")}</div>
              {status.urls.map((url) => (
                <div key={url} className="web-dash-url">
                  <code title={url}>{url.replace(/#t=.*/, "")}</code>
                  <button className="pixel-btn" onClick={() => copy(url)}>
                    {copied === url ? t("webDash.copied") : t("webDash.copy")}
                  </button>
                </div>
              ))}
            </div>
          )}
          <button className="pixel-btn" disabled={busy} onClick={() => void run(() => tauriApi.webDashRotateToken())}>
            {t("webDash.rotate")}
          </button>
          <small style={{ opacity: 0.7 }}>{t("webDash.rotateHelp")}</small>
          <strong style={{ marginTop: 4 }}>{t("webDash.devices.title")}</strong>
          {status.devices.length === 0 ? (
            <small style={{ opacity: 0.7 }}>{t("webDash.devices.none")}</small>
          ) : (
            <ul className="web-dash-devices">
              {status.devices.map((d) => (
                <DeviceRow key={d.id} device={d} busy={busy} run={run} />
              ))}
            </ul>
          )}
          <small style={{ opacity: 0.7 }}>{t("webDash.devices.levelHelp")}</small>
          <RevokeAllButton busy={busy} onConfirm={() => void run(() => tauriApi.webDashDeviceRevokeAll())} />
          <AuditLog />
        </div>
      )}
    </div>
  );
}

type Run = (call: () => Promise<WebDashStatus>) => Promise<void>;

/** 허용된 기기 한 줄: 이름(바꾸기), 등급(고르면 바로 바뀜), 마지막 접속·주소·Tailscale 사용자, 해제. */
function DeviceRow({ device, busy, run }: { device: WebDashDevice; busy: boolean; run: Run }) {
  const { t } = useTranslation("settings");
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(device.name);
  const [confirming, setConfirming] = useState(false);
  const commitName = () => {
    setRenaming(false);
    const next = name.trim();
    if (next && next !== device.name) void run(() => tauriApi.webDashDeviceRename(device.id, next));
    else setName(device.name);
  };
  const meta = [
    t("webDash.devices.lastSeen", { when: formatRelativeTime(device.lastSeenAt) }),
    device.lastIp,
    device.tailnetUser && t("webDash.devices.tailnetUser", { user: device.tailnetUser }),
  ].filter(Boolean).join(" · ");
  return (
    <li className="web-dash-device">
      <span className="web-dash-device-info">
        {renaming ? (
          <input
            value={name}
            autoFocus
            maxLength={60}
            aria-label={t("webDash.devices.rename")}
            onChange={(e) => setName(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitName();
              if (e.key === "Escape") { e.stopPropagation(); setName(device.name); setRenaming(false); }
            }}
          />
        ) : (
          <span title={new Date(device.createdAt).toLocaleString()}>{device.name || device.id}</span>
        )}
        <small title={new Date(device.lastSeenAt).toLocaleString()}>{meta}</small>
      </span>
      <WebDashLevelSelect value={device.level} disabled={busy} onChange={(level) => void run(() => tauriApi.webDashDeviceLevel(device.id, level))} />
      {!renaming && (
        <button className="pixel-btn" disabled={busy} onClick={() => { setName(device.name); setRenaming(true); }}>
          {t("webDash.devices.rename")}
        </button>
      )}
      {confirming ? (
        <>
          <button className="pixel-btn" disabled={busy} onClick={() => void run(() => tauriApi.webDashDeviceRevoke(device.id))}>
            {t("webDash.devices.revokeConfirm")}
          </button>
          <button className="pixel-btn" disabled={busy} onClick={() => setConfirming(false)}>{t("webDash.cancel")}</button>
        </>
      ) : (
        <button className="pixel-btn" disabled={busy} onClick={() => setConfirming(true)}>{t("webDash.devices.revoke")}</button>
      )}
    </li>
  );
}

/** 비상용 "모든 기기 해제": 한 번 누르면 확인 문구로 바뀌고 몇 초 안에 다시 눌러야 실행된다. */
function RevokeAllButton({ busy, onConfirm }: { busy: boolean; onConfirm: () => void }) {
  const { t } = useTranslation("settings");
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const click = () => {
    clearTimeout(timer.current);
    if (armed) {
      setArmed(false);
      onConfirm();
      return;
    }
    setArmed(true);
    timer.current = setTimeout(() => setArmed(false), REVOKE_ALL_CONFIRM_MS);
  };
  return (
    <>
      <button
        className="pixel-btn"
        disabled={busy}
        style={{ color: "var(--accent-error)", borderColor: armed ? "var(--accent-error)" : undefined }}
        onClick={click}
      >
        {armed ? t("webDash.revokeAllConfirm") : t("webDash.revokeAll")}
      </button>
      <small style={{ opacity: 0.7 }}>{t("webDash.revokeAllHelp")}</small>
    </>
  );
}

/** 기록 상세. 허용·등급 바꾸기의 상세는 등급 이름이라 화면 말로 바꾼다. */
function auditDetail(detail: string | undefined, levelLabel: (level: string) => string): string {
  if (!detail) return "";
  return (WEB_DASH_LEVELS as string[]).includes(detail) ? levelLabel(detail) : detail;
}

/** 접은 "최근 접속 기록". 펼칠 때 읽고 새로 고침 버튼으로 다시 읽는다. */
function AuditLog() {
  const { t } = useTranslation("settings");
  const { t: tApp } = useTranslation("app");
  const [entries, setEntries] = useState<WebDashAuditEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setEntries(await tauriApi.webDashAudit(AUDIT_LIMIT));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };
  return (
    <details onToggle={(e) => { if (e.currentTarget.open) void load(); }}>
      <summary style={{ cursor: "pointer", fontSize: 12 }}>{t("webDash.audit.title")}</summary>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
        <button className="pixel-btn" style={{ alignSelf: "flex-start" }} disabled={loading} onClick={() => void load()}>
          {t("webDash.audit.refresh")}
        </button>
        {error && <div className="link-error">{error}</div>}
        {entries && entries.length === 0 && <small style={{ opacity: 0.7 }}>{t("webDash.audit.empty")}</small>}
        {entries && entries.length > 0 && (
          <table className="web-dash-audit">
            <tbody>
              {entries.map((e, i) => (
                <tr key={`${e.at}-${i}`}>
                  <td>{new Date(e.at).toLocaleString()}</td>
                  <td>{t(`webDash.audit.kinds.${e.kind}`, { defaultValue: e.kind })}</td>
                  <td>{e.device ?? ""}</td>
                  <td>{e.ip ?? ""}</td>
                  <td>{auditDetail(e.detail, (level) => tApp(`webDash.levels.${level}`))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </details>
  );
}

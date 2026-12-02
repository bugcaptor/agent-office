// src/renderer/webdash/WebDashIndicator.tsx
//
// 웹 상태판이 떠 있고 누가 보고 있으면 화면 아래 왼쪽에 "웹 접속 n"을, 웹에서 명령이 들어오면 짧은
// 알림을 띄운다. 머신 연동 상태(호스트: 붙은 기기 수, 클라이언트: 호스트 연결)도 같은 자리에 보인다.
// 웹 기기 등록 요청이 있으면 같은 자리에 허용·거절 카드를 띄운다. 표시기 자체는 클릭을 막지 않고
// (UIChrome 위의 장식) 등록 카드만 누를 수 있다.
import { useTranslation } from "react-i18next";
import { useWebDashStore } from "./webDashStore";
import { useLivePending, WebDashPairCard } from "./WebDashPairCard";
import { linkIndicator, useLinkStore } from "../link/linkStore";
import "./webDash.css";

export function WebDashIndicator() {
  const { t } = useTranslation("app");
  const status = useWebDashStore((s) => s.status);
  const notices = useWebDashStore((s) => s.notices);
  const link = linkIndicator(useLinkStore((s) => s.status));
  const pending = useLivePending(status?.running ? status.pending : undefined);
  const clients = status?.running ? status.clients : 0;
  if (!clients && !notices.length && !link && !pending.length) return null;
  return (
    <div className="web-dash-indicator" aria-live="polite">
      {pending.map((p) => (
        <WebDashPairCard key={p.id} request={p} className="web-dash-pair-floating pixel-panel" />
      ))}
      {notices.map((n) => (
        <div key={n.id} className="web-dash-notice pixel-panel">
          {t(`webDash.op.${n.op}`, { name: n.name ?? "", detail: n.detail ?? "", defaultValue: t("webDash.op.other", { op: n.op }) })}
        </div>
      ))}
      {clients > 0 && <div className="web-dash-clients">{t("webDash.clients", { count: clients })}</div>}
      {link?.kind === "host" && <div className="web-dash-clients">{t("link.devices", { count: link.count })}</div>}
      {link?.kind === "client" && (
        <div className={link.connected ? "web-dash-clients" : "web-dash-clients link-offline"}>
          {t(link.connected ? "link.hostOnline" : "link.hostOffline", { name: link.name })}
        </div>
      )}
    </div>
  );
}

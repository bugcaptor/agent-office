// 작업 큐 트리거 실패 알림. Rust `queue_trigger::run`이 잇단 실패의 첫 번째와, 잇달아 실패해 저절로 끈 때 보내는
// `queue-trigger-alert`를 받아 앱 알림(OS 알림)으로 띄운다. 메인 창에서만 건다(bootstrap).
import { listen } from "@tauri-apps/api/event";
import { Events } from "@shared/ipc";
import type { QueueTriggerAlert } from "@shared/types";
import { t } from "../i18n";
import { maybeSendOsNotification } from "../ipc/osNotify";

const MAX_DETAIL_CHARS = 200;

/** 알림 제목·본문. */
export function queueTriggerAlertNotice(alert: QueueTriggerAlert): { title: string; body: string } {
  const queue = alert.queueName || alert.root;
  const status = alert.status === "timeout"
    ? t("workpanels:queue.trigger.notify.timeout")
    : alert.exit !== undefined ? t("workpanels:queue.trigger.notify.exit", { code: alert.exit }) : "";
  const detail = alert.detail.length > MAX_DETAIL_CHARS ? `${alert.detail.slice(0, MAX_DETAIL_CHARS)}…` : alert.detail;
  const parts = [status, detail].filter(Boolean).join(" — ");
  if (alert.kind === "disabled") {
    return {
      title: t("workpanels:queue.trigger.notify.disabledTitle", { queue }),
      body: t("workpanels:queue.trigger.notify.disabledBody", { count: alert.failures, detail: parts }),
    };
  }
  return { title: t("workpanels:queue.trigger.notify.failedTitle", { queue }), body: t("workpanels:queue.trigger.notify.failedBody", { detail: parts }) };
}

export function installQueueTriggerAlerts(): () => void {
  let disposed = false;
  let unlisten: (() => void) | null = null;
  void listen<QueueTriggerAlert>(Events.queueTriggerAlert, (e) => {
    if (disposed || !e.payload) return;
    const { title, body } = queueTriggerAlertNotice(e.payload);
    void maybeSendOsNotification(title, body);
  })
    .then((off) => { if (disposed) off(); else unlisten = off; })
    .catch(() => { /* 앱 밖(테스트·gui 하네스)에서는 이벤트가 없다. */ });
  return () => { disposed = true; unlisten?.(); };
}

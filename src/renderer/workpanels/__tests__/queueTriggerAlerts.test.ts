import { afterEach, describe, expect, it } from "vitest";
import type { QueueTriggerAlert } from "@shared/types";
import { initI18nForTest } from "../../i18n";
import { requesterName } from "../workQueueReport";
import { queueTriggerAlertNotice } from "../queueTriggerAlerts";

const alert = (extra: Partial<QueueTriggerAlert> = {}): QueueTriggerAlert => ({
  root: "q-docs", queueName: "Docs site", kind: "failed", status: "failed", exit: 2, failures: 1, detail: "curl: (6) Could not resolve host", ...extra,
});

afterEach(async () => { await initI18nForTest("ko"); });

describe("큐 트리거 알림", () => {
  it("첫 실패와 저절로 꺼짐을 큐 이름·종료 코드·까닭과 함께 알린다", async () => {
    await initI18nForTest("ko");
    expect(queueTriggerAlertNotice(alert())).toEqual({
      title: "작업 큐 \"Docs site\": 트리거가 실패했습니다",
      body: "이번 실행은 요청을 만들지 않았습니다. 종료 코드 2 — curl: (6) Could not resolve host 실패가 이어지면 저절로 꺼집니다.",
    });
    const off = queueTriggerAlertNotice(alert({ kind: "disabled", status: "timeout", exit: undefined, failures: 5, detail: "" }));
    expect(off.title).toBe("작업 큐 \"Docs site\": 트리거가 꺼졌습니다");
    expect(off.body).toContain("5번 잇달아 실패해 껐습니다. 시간 초과");
  });

  it("큐 이름이 비면 루트 id를 쓰고, 영어로도 낸다", async () => {
    await initI18nForTest("en");
    expect(queueTriggerAlertNotice(alert({ queueName: "" })).title).toBe("Work queue \"q-docs\": the trigger failed");
  });

  it("트리거가 만든 요청의 요청자는 `트리거 · 큐 이름`이다", async () => {
    await initI18nForTest("ko");
    expect(requesterName({ kind: "trigger", label: "Docs site" })).toBe("트리거 · Docs site");
  });
});

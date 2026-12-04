import { describe, expect, it } from "vitest";
import type { QueueTriggerView } from "@shared/types";
import { queueTriggerChipClass, queueTriggerState, shortSchedule, triggerErrorParts, triggerRule } from "../queueTriggerView";

const view = (extra: Partial<QueueTriggerView> = {}): QueueTriggerView => ({
  root: "q-docs", script: "true", schedule: "every 30m", by: "human", updatedAt: 1, enabled: true, queueExists: true, queueEnabled: true,
  queueName: "Docs", failures: 0, maxFailures: 5, seenCount: 0, overlaps: 0, timeoutSec: 600, maxPerRun: 20, ...extra,
});

describe("queueTriggerState", () => {
  it("runs only while both the trigger and its queue are on", () => {
    expect(queueTriggerState(view(), true)).toBe("on");
    expect(queueTriggerState(view({ queueEnabled: false }), true)).toBe("paused");
    // 렌더러가 큐를 막 껐는데 백엔드 목록이 아직 옛것이어도 멈춤으로 보인다.
    expect(queueTriggerState(view(), false)).toBe("paused");
    expect(queueTriggerState(view({ failures: 2 }), true)).toBe("failing");
  });
  it("tells why it is off, and a running run wins over everything", () => {
    expect(queueTriggerState(view({ enabled: false }), true)).toBe("off");
    expect(queueTriggerState(view({ enabled: false, offReason: "failures", failures: 5 }), true)).toBe("offFailures");
    expect(queueTriggerState(view({ enabled: false, offReason: "changed" }), true)).toBe("offChanged");
    const running = { id: "r", root: "q-docs", origin: "test" as const, startedAt: 1, status: "running" as const, folder: "/x", created: [], seenSkipped: 0, carried: 0, invalidCount: 0, log: "", logDropped: 0, timeoutSec: 600 };
    expect(queueTriggerState(view({ enabled: false, running }), false)).toBe("running");
    expect(queueTriggerChipClass("offFailures")).toBe("failed");
    expect(queueTriggerChipClass("paused")).toBe("off");
  });
});

describe("trigger schedule", () => {
  it("reads the stored forms and gives back the short form the editor takes", () => {
    expect(triggerRule("every 120m")).toEqual({ kind: "interval", minutes: 120 });
    expect(triggerRule("at 2026-12-05 09:00")).toBeUndefined();
    expect(shortSchedule("every 30m")).toBe("30m");
    expect(shortSchedule("every 120m")).toBe("2h");
    expect(shortSchedule("every 2880m")).toBe("2d");
    expect(shortSchedule("daily 09:00")).toBe("daily@09:00");
    expect(shortSchedule("weekly mon,wed 09:30")).toBe("mon,wed@09:30");
    expect(shortSchedule("garbage")).toBe("garbage");
  });
  it("splits IPC errors into code and detail", () => {
    expect(triggerErrorParts(new Error("queue-trigger-bad-schedule: too short"))).toEqual({ code: "queue-trigger-bad-schedule", detail: "too short" });
    expect(triggerErrorParts("queue-trigger-no-assignee")).toEqual({ code: "queue-trigger-no-assignee", detail: "" });
  });
});

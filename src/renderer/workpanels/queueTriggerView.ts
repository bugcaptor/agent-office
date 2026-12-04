// 작업 큐 트리거 화면의 순수 계산: 상태 하나로 줄이기, 주기 한 줄, 오류 코드. 스토어를 import하지 않는다.
import type { QueueTriggerView, WorkScheduleRule } from "@shared/types";
import { parseScheduleSpec } from "./workSchedule";

/**
 * 트리거 상태 하나. 큐가 꺼져 있으면(`queueOn` 거짓) 켜 둔 트리거도 멈춰 있다.
 * - running: 지금 도는 실행이 있다(시험 포함).
 * - on / failing: 켜져 돈다(잇단 실패가 있으면 failing).
 * - paused: 켜 두었지만 큐가 꺼져 멈췄다.
 * - off / offFailures / offChanged: 꺼짐(처음부터·잇단 실패로 저절로·켠 뒤 내용이나 큐 담당이 바뀌어).
 */
export type QueueTriggerState = "running" | "on" | "failing" | "paused" | "off" | "offFailures" | "offChanged";

export function queueTriggerState(view: QueueTriggerView, queueOn: boolean): QueueTriggerState {
  if (view.running) return "running";
  if (!view.enabled) return view.offReason === "failures" ? "offFailures" : view.offReason === "changed" ? "offChanged" : "off";
  if (!view.queueEnabled || !queueOn) return "paused";
  return view.failures > 0 ? "failing" : "on";
}

/** 칩 색 갈래(`work-queue-chip` 꾸밈 클래스). */
export function queueTriggerChipClass(state: QueueTriggerState): string {
  if (state === "failing" || state === "offFailures") return "failed";
  return state === "on" || state === "running" ? "running" : "off";
}

/** 저장된 정규형 주기 → 예약 규칙(반복만). 읽을 수 없으면 undefined. */
export function triggerRule(spec: string): WorkScheduleRule | undefined {
  const rule = parseScheduleSpec(spec);
  return rule && rule.kind !== "once" ? rule : undefined;
}

/** 편집기에 넣을 짧은 주기(`30m`·`2h`·`daily@09:00`·`mon,wed@09:00`). 정규형도 그대로 받지만 짧은 쪽이 읽기 쉽다. */
export function shortSchedule(spec: string): string {
  const rule = triggerRule(spec);
  if (!rule) return spec;
  switch (rule.kind) {
    case "interval": return rule.minutes % 1440 === 0 ? `${rule.minutes / 1440}d` : rule.minutes % 60 === 0 ? `${rule.minutes / 60}h` : `${rule.minutes}m`;
    case "daily": return `daily@${rule.time}`;
    case "weekly": return `${spec.trim().split(/\s+/u)[1]}@${rule.time}`;
    default: return spec;
  }
}

/** IPC 오류 → 코드(`queue-trigger-…`). 설명은 콜론 뒤에 있다. */
export function triggerErrorParts(err: unknown): { code: string; detail: string } {
  const text = err instanceof Error ? err.message : String(err);
  const at = text.indexOf(":");
  return at < 0 ? { code: text.trim(), detail: "" } : { code: text.slice(0, at).trim(), detail: text.slice(at + 1).trim() };
}


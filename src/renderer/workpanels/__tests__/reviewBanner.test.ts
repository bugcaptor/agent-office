import { describe, expect, it } from "vitest";
import type { WorkItem } from "@shared/types";
import { reviewTaskOf } from "../reviewBanner";

const work = (id: string, status: WorkItem["status"], sessionIds: string[], extra: Partial<WorkItem> = {}): WorkItem =>
  ({ id, title: id, body: "", status, order: 0, sessionIds, createdAt: 1, updatedAt: 1, ...extra });

describe("검토 대기 배너 업무 고르기", () => {
  const summaries = { s1: { agentId: "a" }, s2: { agentId: "b" } };
  const monitored = { s3: { agentId: "a" } };

  it("이 캐릭터의 살아 있는 마지막 세션을 가진 검토 대기 업무만 고른다", () => {
    const items = [work("todo", "in_progress", ["s1"]), work("r", "review", ["s0", "s1"])];
    expect(reviewTaskOf("a", items, ["s1"], summaries, monitored)).toEqual({ item: items[1], sessionId: "s1" });
    expect(reviewTaskOf("b", items, ["s1"], summaries, monitored)).toBeUndefined();
  });

  it("세션이 끝났거나 마지막 세션이 아니면 띄우지 않는다", () => {
    expect(reviewTaskOf("a", [work("r", "review", ["s1"])], [], summaries, monitored)).toBeUndefined();
    expect(reviewTaskOf("a", [work("r", "review", ["s1", "s2"])], ["s1", "s2"], summaries, monitored)).toBeUndefined();
  });

  it("세션 요약이 없으면 작업 관측으로 주인을 찾는다", () => {
    const items = [work("r", "review", ["s3"])];
    expect(reviewTaskOf("a", items, ["s3"], summaries, monitored)?.item.id).toBe("r");
  });

  it("자동 진행·작업 큐가 다루는 업무는 그쪽에 맡긴다", () => {
    const step = work("step", "review", ["s1"]);
    const plan = work("root", "in_progress", [], { autoRun: { state: "running", currentId: "step" } as WorkItem["autoRun"] });
    expect(reviewTaskOf("a", [plan, step], ["s1"], summaries, monitored)).toBeUndefined();
    const paused = { ...plan, autoRun: { ...plan.autoRun!, state: "paused" as const } };
    expect(reviewTaskOf("a", [paused, step], ["s1"], summaries, monitored)?.item.id).toBe("step");
    const queue = work("q", "todo", [], { queue: { current: { taskId: "step" } } as WorkItem["queue"] });
    expect(reviewTaskOf("a", [queue, step], ["s1"], summaries, monitored)).toBeUndefined();
  });
});

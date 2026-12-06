import { describe, expect, it } from "vitest";
import type { WorkItem } from "@shared/types";
import { planLayout, planMemberRuns } from "../workPlans";

const work = (id: string, assignee: string, order: number, dependsOn?: string[], status: WorkItem["status"] = "todo"): WorkItem =>
  ({ id, title: id, body: "", status, order, sessionIds: [], dependsOn, assigneeAgentId: assignee || undefined, createdAt: 1, updatedAt: 1 });
const keyOf = (item: WorkItem) => item.assigneeAgentId ?? "";

describe("plan layout", () => {
  it("사슬 맨 끝만 루트로 보고 같은 담당·미배정 업무를 진행 순서대로 아래에 들인다", () => {
    // a ← b ← c ← root, x는 다른 캐릭터
    const items = [work("root", "k", 0, ["a", "b", "c", "x"]), work("c", "", 1, ["b"]), work("b", "k", 2, ["a"]), work("a", "k", 3, undefined, "done"), work("x", "p", 4)];
    const { members, claimed } = planLayout(items, keyOf);
    expect([...members.keys()]).toEqual(["root"]);
    expect(members.get("root")!.map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect([...claimed].sort()).toEqual(["a", "b", "c"]);
  });
  it("완료된 루트는 묶지 않고, 두 플랜에 걸린 업무는 패널 순서가 앞선 루트가 가져간다", () => {
    const items = [work("s", "k", 0), work("r1", "k", 1, ["s"]), work("r2", "k", 2, ["s"]), work("r3", "k", 3, ["s"], "done")];
    const { members } = planLayout(items, keyOf);
    expect(members.get("r2")!.map((i) => i.id)).toEqual(["s"]);
    expect(members.get("r1")).toEqual([]);
    expect(members.has("r3")).toBe(false);
  });
  it("선행 작업이 모두 지워진 업무는 루트가 아니다", () => {
    expect(planLayout([work("r", "k", 0, ["gone"])], keyOf).members.size).toBe(0);
  });
});

describe("plan member runs", () => {
  it("연속된 완료 작업끼리 따로 묶고 미완료 작업은 순서를 지켜 제자리에 둔다", () => {
    const items = [
      work("d1", "k", 0, undefined, "done"),
      work("d2", "k", 1, undefined, "done"),
      work("t1", "k", 2, undefined, "todo"),
      work("d3", "k", 3, undefined, "done"),
      work("p1", "k", 4, undefined, "in_progress"),
      work("d4", "k", 5, undefined, "done"),
      work("d5", "k", 6, undefined, "done"),
      work("r1", "k", 7, undefined, "review"),
    ];
    expect(planMemberRuns(items).map((run) =>
      run.kind === "done" ? ["done", run.items.map((i) => i.id)] : ["item", run.item.id],
    )).toEqual([
      ["done", ["d1", "d2"]],
      ["item", "t1"],
      ["done", ["d3"]],
      ["item", "p1"],
      ["done", ["d4", "d5"]],
      ["item", "r1"],
    ]);
  });

  it("빈 목록과 완료 없는 목록을 그대로 처리한다", () => {
    expect(planMemberRuns([])).toEqual([]);
    const open = [work("a", "k", 0), work("b", "k", 1, undefined, "in_progress")];
    expect(planMemberRuns(open)).toEqual([
      { kind: "item", item: open[0] },
      { kind: "item", item: open[1] },
    ]);
  });
});

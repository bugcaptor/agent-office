import { describe, expect, it } from "vitest";
import { concurrentNames, initialPick, sessionNote, startRows, type StartRowInput } from "../startDialogModel";
import { workingRows } from "../workingRows";
import { repoGroupsOf, NO_REPO } from "../repoGroups";
import type { RepoEntry, WorkItem } from "@shared/types";

const row = (id: string, state: StartRowInput["state"], extra: Partial<StartRowInput> = {}): StartRowInput => ({ id, name: id.toUpperCase(), state, ...extra });

describe("startRows", () => {
  it("추천을 맨 위에, 그다음 쉬는 캐릭터·일하는 캐릭터·다른 머신 순으로 둔다", () => {
    const rows = startRows([row("w", "working"), row("r", "idle", { machine: "pc" }), row("i", "idle"), row("x", "waiting")], { recommended: "x" });
    expect(rows.map((r) => r.id)).toEqual(["x", "i", "w", "r"]);
    expect(rows[0].recommended).toBe(true);
  });
  it("같은 저장소에 세션을 띄운 캐릭터를 표시하고 고른 캐릭터는 경고에서 뺀다", () => {
    const rows = startRows([row("a", "working", { sessionRepoKey: "k" }), row("b", "idle", { sessionRepoKey: "k" }), row("c", "waiting", { sessionRepoKey: "other" }), row("d", "idle")], { repoKey: "k" });
    expect(rows.filter((r) => r.sameRepo).map((r) => r.id)).toEqual(["b", "a"]);
    expect(concurrentNames(rows, "b")).toEqual(["A"]);
    expect(concurrentNames(rows, "d")).toEqual(["B", "A"]);
  });
});

describe("initialPick", () => {
  it("막히지 않은 추천, 아니면 막히지 않은 첫 후보, 앞서 고른 값은 지킨다", () => {
    const rows = startRows([row("a", "idle"), row("b", "idle", { blocked: "x" })], { recommended: "b" });
    expect(initialPick(rows)).toBe("a");
    const ok = startRows([row("a", "idle"), row("b", "idle")], { recommended: "b" });
    expect(initialPick(ok)).toBe("b");
    expect(initialPick(ok, "a")).toBe("a");
    expect(initialPick(startRows([row("a", "idle", { blocked: "x" })], {}))).toBeUndefined();
    const working = startRows([row("a", "working")], {});
    expect(initialPick(working)).toBeUndefined();
    expect(initialPick(working, "a")).toBe("a");
  });
});

describe("sessionNote", () => {
  it("세션 없음·같은 폴더·폴더 다름·CLI 실행 중·지시 없는 저장소 시작을 가른다", () => {
    expect(sessionNote({ restartRequired: false })).toBe("new");
    expect(sessionNote({ sessionId: "s", restartRequired: false })).toBe("send");
    expect(sessionNote({ sessionId: "s", restartRequired: true, cwdMismatch: true })).toBe("restart-move");
    expect(sessionNote({ sessionId: "s", restartRequired: true })).toBe("restart");
    expect(sessionNote({ sessionId: "s", restartRequired: true }, { keepRunning: true })).toBe("keep");
    expect(sessionNote({ sessionId: "s", restartRequired: true, cwdMismatch: true }, { keepRunning: true })).toBe("restart-move");
  });
});

const item = (id: string, extra: Partial<WorkItem>): WorkItem => ({ id, title: id, body: "", status: "todo", order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, ...extra });

describe("workingRows", () => {
  it("세션이 살아 있고 일하거나 답을 기다리거나 진행 중 업무를 맡은 캐릭터만, 맡은 업무와 함께", () => {
    const items = [item("t1", { status: "in_progress", assigneeAgentId: "c", updatedAt: 5 }), item("t2", { status: "in_progress", assigneeAgentId: "c", updatedAt: 9 })];
    const rows = workingRows({ items, agents: [
      { id: "a", status: "running", phase: "working" }, { id: "b", status: "running", phase: "idle" },
      { id: "c", status: "running", phase: "idle" }, { id: "d", status: "exited", phase: "working" }, { id: "e", status: "starting" },
    ] });
    expect(rows.map((r) => [r.id, r.phase, r.task?.id])).toEqual([["a", "working", undefined], ["c", "assigned", "t2"], ["e", "starting", undefined]]);
  });
  it("남은 알림이 있으면 응답 대기·완료로 보인다(세션이 끝났어도), 응답 대기는 일하는 중보다 앞선다", () => {
    const rows = workingRows({ items: [], agents: [
      { id: "a", status: "running", phase: "working", notice: "waiting" }, { id: "b", status: "exited", notice: "done" },
      { id: "c", status: "running", phase: "working", notice: "done" }, { id: "d", status: "running", phase: "idle", notice: "done" },
      { id: "e", status: "exited", phase: "waiting" },
    ] });
    expect(rows.map((r) => [r.id, r.phase])).toEqual([["a", "waiting"], ["b", "done"], ["c", "working"], ["d", "done"]]);
  });
});

describe("repoGroupsOf", () => {
  const repos: RepoEntry[] = [
    { id: "r1", key: "k1", name: "one", path: "/1", kind: "local", order: 0 },
    { id: "r2", key: "k2", name: "two", path: "/2", kind: "remote", remoteUrl: "k2", order: 3 },
  ];
  it("등록부를 위층부터(빈 것도), 그다음 모르는 저장소, 저장소 없음은 끝", () => {
    const items = [item("a", {}), item("b", {}), item("c", {})];
    const of = (i: WorkItem) => i.id === "a" ? { key: "k1", name: "one", kind: "local" as const } : i.id === "b" ? { key: "zz", name: "zz", kind: "remote" as const } : undefined;
    const groups = repoGroupsOf(items, of, repos);
    expect(groups.map((g) => [g.key, g.items.map((i) => i.id), !!g.entry])).toEqual([["k2", [], true], ["k1", ["a"], true], ["zz", ["b"], false], [NO_REPO, ["c"], false]]);
  });
});

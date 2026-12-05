import { describe, expect, it } from "vitest";
import type { AgentProfile, RepoEntry, WorkItem } from "@shared/types";
import { buildTowerSnapshot, reviewCounts } from "../towerSnapshot";

const repo = (id: string, key: string, order: number): RepoEntry => ({ id, key, name: id, order, path: `/dev/${id}`, kind: "remote", remoteUrl: key });
const agent = (id: string, extra: Partial<AgentProfile> = {}): AgentProfile => ({ id, name: id, role: "", seed: id, createdAt: 0, ...extra }) as AgentProfile;
const item = (id: string, status: WorkItem["status"], key: string | null, extra: Partial<WorkItem> = {}): WorkItem =>
  ({ id, title: id, body: "", status, order: 0, sessionIds: [], createdAt: 0, updatedAt: 0, repo: key ? { key } : { none: true }, ...extra }) as WorkItem;

const REG = [repo("r-a", "github.com/x/a", 0), repo("r-b", "github.com/x/b", 1), repo("r-c", "github.com/x/c", 2)];

describe("buildTowerSnapshot", () => {
  const base = {
    agentOrder: ["p1", "p2", "p3", "p4"],
    agents: { p1: agent("p1"), p2: agent("p2"), p3: agent("p3"), p4: agent("p4", { shellAssist: true }) },
    sessions: {
      p1: { status: "running", repoKey: "github.com/x/a" },
      p2: { status: "running", repoKey: "github.com/x/b" },
      p3: { status: "exited", repoKey: "github.com/x/c" },
      p4: { status: "running", repoKey: "github.com/x/c" },
    },
    agentClis: { p1: "claude", p2: "codex", p4: "claude" },
    pending: new Set(["p2"]),
    phases: { p1: "working" },
    registry: REG,
    items: [item("w1", "review", "github.com/x/c"), item("w2", "review", "github.com/x/a"), item("w3", "todo", null)],
  };

  it("층 상태: 답 대기 > 작업 중 > 안 읽음 > 쉼", () => {
    const snap = buildTowerSnapshot(base);
    const state = Object.fromEntries(snap.repos.map((r) => [r.id, r.state]));
    expect(state).toEqual({ "r-a": "working", "r-b": "human", "r-c": "unread" });
    expect(snap.repos.find((r) => r.id === "r-c")!.workers).toBe(1); // 셸 캐릭터도 세션은 센다
  });

  it("캐릭터: 살아 있는 세션의 저장소, 셸 캐릭터는 책상에 앉지 않는다", () => {
    const chars = Object.fromEntries(buildTowerSnapshot(base).characters.map((c) => [c.id, c]));
    expect(chars.p1).toMatchObject({ repoKey: "github.com/x/a", atWork: true, waiting: false });
    expect(chars.p2).toMatchObject({ repoKey: "github.com/x/b", atWork: true, waiting: true });
    expect(chars.p3.repoKey).toBeUndefined();
    expect(chars.p4.atWork).toBe(false);
  });

  it("홈 세션은 저장소가 없다", () => {
    const snap = buildTowerSnapshot({ ...base, sessions: { ...base.sessions, p1: { status: "running", repoKey: "github.com/x/a", home: true } } });
    expect(snap.characters.find((c) => c.id === "p1")!.repoKey).toBeUndefined();
  });
});

describe("reviewCounts", () => {
  it("검토 업무만, 플랜·큐·예약은 빼고 저장소 key별로", () => {
    const items = [
      item("w1", "review", "github.com/x/a"),
      item("w2", "review", "github.com/x/a", { plan: true }),
      item("w3", "review", null),
      item("w4", "done", "github.com/x/a"),
    ];
    const c = reviewCounts(items, REG);
    expect(c.get("github.com/x/a")).toBe(1);
    expect(c.get("")).toBe(1);
  });
});

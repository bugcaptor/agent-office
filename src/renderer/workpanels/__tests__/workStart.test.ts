import { describe, expect, it } from "vitest";
import type { RepoEntry, WorkItem, WorkSendTarget } from "@shared/types";
import { inheritedRepo, localRepoIssue, normalizeWorkRepo, recommendStartAgent, repoActivityOf, repoKeyOf, resolveWorktree, sameRepoWorkers, sessionStep, stepRepo, usesWorktree, worktreeOwner } from "../workStart";
import { plannedWorkDir, worktreePath } from "../../repoRegistry/workPlace";
import { guardQueue, queueAgentOf } from "../workQueue";
import { RUN_CONTENT_KEYS, scheduleAgentOf } from "../workSchedule";

const app: RepoEntry = { id: "r-1", key: "github.com/acme/app", name: "app", path: "/w/app", kind: "remote", order: 0 };
const local: RepoEntry = { id: "r-2", key: "local:m:/w/tool", name: "tool", path: "/w/tool", kind: "local", order: 1 };
const repos = [app, local];

function work(id: string, patch: Partial<WorkItem> = {}): WorkItem {
  return { id, title: id, body: "", status: "todo", order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, ...patch } as WorkItem;
}

describe("업무 저장소", () => {
  it("자기 repo → 큐 루트 → 플랜 루트 순으로 물려받고, 자동 진행 단계는 단계 repo ?? 루트 repo", () => {
    const q = work("q", { queue: { enabled: true }, repo: { key: app.key } });
    const req = work("t-q", { queueRoot: "q" });
    const step = work("s1");
    const own = work("s2", { repo: { none: true } });
    const plan = work("p", { plan: true, dependsOn: ["s1", "s2"], repo: { key: local.key } });
    const items = [q, req, step, own, plan];
    expect(inheritedRepo(req, items)).toEqual({ key: app.key });
    expect(inheritedRepo(step, items)).toEqual({ key: local.key });
    expect(inheritedRepo(own, items)).toEqual({ none: true });
    expect(inheritedRepo(plan, items)).toEqual({ key: local.key });
    expect(inheritedRepo(work("loose"), items)).toBeUndefined();
    expect(stepRepo(step, plan)).toEqual({ key: local.key });
    expect(stepRepo(own, plan)).toEqual({ none: true });
  });
  it("저장 형식은 key·url·none 중 하나만 받고 나머지를 다듬는다", () => {
    expect(normalizeWorkRepo({ none: true, key: "x", branch: "b" })).toEqual({ none: true });
    expect(normalizeWorkRepo({ key: " github.com/acme/app ", url: "x", subpath: "/web/", branch: " ", worktree: true })).toEqual({ key: "github.com/acme/app", subpath: "web", worktree: true });
    expect(normalizeWorkRepo({ url: "git@github.com:acme/app.git", branch: "dev" })).toEqual({ url: "git@github.com:acme/app.git", branch: "dev" });
    // false(저장소에서 바로)도 남긴다. 없으면 설정 기본값을 따른다.
    expect(normalizeWorkRepo({ key: "k", worktree: false })).toEqual({ key: "k", worktree: false });
    expect(normalizeWorkRepo({ key: "k", worktree: "yes" })).toEqual({ key: "k" });
    expect(normalizeWorkRepo({ url: "???" })).toBeUndefined();
    expect(normalizeWorkRepo({})).toBeUndefined();
    expect(normalizeWorkRepo("github.com/acme/app")).toBeUndefined();
  });
  it("등록부에 없는 저장소만 이 머신 시작을 막고, key는 원격 주소도 정규형으로 맞춘다", () => {
    expect(localRepoIssue(repos, undefined)).toBeUndefined();
    expect(localRepoIssue(repos, { none: true })).toBeUndefined();
    expect(localRepoIssue(repos, { url: "https://github.com/acme/app.git" })).toBeUndefined();
    expect(localRepoIssue(repos, { key: "local:m:/gone" })).toBe("work-repo-missing");
    expect(repoKeyOf(repos, { url: "git@github.com:acme/app.git" })).toBe(app.key);
    expect(repoKeyOf(repos, { url: "github.com/acme/other" })).toBe("github.com/acme/other");
    expect(repoKeyOf(repos, { none: true })).toBeUndefined();
  });
  it("세션을 열 폴더: 하위 경로, 워크트리 자리, 저장소 없음·옛 업무는 홈, 모르는 저장소는 unknown", () => {
    expect(worktreePath("/w/app", "t-1/x")).toBe("/w/app/.worktrees/t-1-x");
    expect(worktreePath("C:\\w\\app\\", "t-1")).toBe("C:\\w\\app\\.worktrees\\t-1");
    expect(plannedWorkDir(repos, { key: app.key, subpath: "web" }, "t-1", false)).toMatchObject({ kind: "dir", path: "/w/app/web" });
    expect(plannedWorkDir(repos, { key: app.key, subpath: "web", worktree: true }, "t-1", false)).toMatchObject({ kind: "dir", path: "/w/app/.worktrees/t-1/web" });
    // 워크트리 칸이 없으면 기본값, false면 기본값과 상관없이 저장소에서 바로, 업무 없는 시작("")은 워크트리를 쓰지 않는다.
    expect(plannedWorkDir(repos, { key: app.key }, "t-1", true)).toMatchObject({ kind: "dir", path: "/w/app/.worktrees/t-1" });
    expect(plannedWorkDir(repos, { key: app.key, worktree: false }, "t-1", true)).toMatchObject({ kind: "dir", path: "/w/app" });
    expect(plannedWorkDir(repos, { key: app.key }, "", true)).toMatchObject({ kind: "dir", path: "/w/app" });
    expect(plannedWorkDir(repos, { none: true }, "t-1", true)).toEqual({ kind: "home" });
    expect(plannedWorkDir(repos, undefined, "t-1", true)).toEqual({ kind: "home" });
    expect(plannedWorkDir(repos, { key: "local:m:/gone" }, "t-1", true)).toEqual({ kind: "unknown" });
  });
  it("워크트리 여부: 시작 창 덮어쓰기 → 업무 값 → 기본값, 저장소 없음은 그대로", () => {
    expect(usesWorktree({ key: "k" }, true)).toBe(true);
    expect(usesWorktree({ key: "k", worktree: false }, true)).toBe(false);
    expect(usesWorktree({ none: true }, true)).toBe(false);
    expect(resolveWorktree({ key: "k" }, undefined, true)).toEqual({ key: "k", worktree: true });
    expect(resolveWorktree({ key: "k", worktree: false }, undefined, true)).toEqual({ key: "k", worktree: false });
    expect(resolveWorktree({ key: "k", worktree: false }, true, false)).toEqual({ key: "k", worktree: true });
    expect(resolveWorktree({ none: true }, true, true)).toEqual({ none: true });
    expect(resolveWorktree(undefined, true, true)).toBeUndefined();
  });
  it("워크트리 이름: 플랜 단계는 루트, 큐 요청은 큐 루트, 예약 회차는 템플릿, 아니면 자기 id", () => {
    const items = [
      work("plan", { plan: true, dependsOn: ["s2"] }),
      work("s1"), work("s2", { dependsOn: ["s1"] }),
      work("req", { queueRoot: "q" }), work("run", { scheduledFrom: "tpl" }), work("lone"),
    ];
    const owner = (id: string) => worktreeOwner(items.find((i) => i.id === id)!, items);
    expect(owner("s1")).toBe("plan");
    expect(owner("req")).toBe("q");
    expect(owner("run")).toBe("tpl");
    expect(owner("lone")).toBe("lone");
    expect(owner("plan")).toBe("plan");
  });
});

describe("담당 추천과 동시 작업", () => {
  const candidates = [{ id: "a", idle: false }, { id: "b", idle: true }, { id: "c", idle: true }];
  it("지난 담당 → 그 저장소에서 마지막으로 일한 쉬는 캐릭터 → 쉬는 캐릭터", () => {
    const history = [{ agentId: "a", repoKey: app.key, at: 30 }, { agentId: "c", repoKey: app.key, at: 20 }, { agentId: "b", repoKey: app.key, at: 10 }];
    expect(recommendStartAgent({ last: "a", repoKey: app.key, candidates, history })).toEqual({ agentId: "a", reason: "last" });
    // 지난 담당이 없어졌으면 저장소 기록으로, 가장 최근 사람이 바쁘면 다음 사람.
    expect(recommendStartAgent({ last: "gone", repoKey: app.key, candidates, history })).toEqual({ agentId: "c", reason: "repo" });
    expect(recommendStartAgent({ repoKey: "other", candidates, history })).toEqual({ agentId: "b", reason: "idle" });
    expect(recommendStartAgent({ candidates: [{ id: "a", idle: false }], history: [] })).toBeUndefined();
  });
  it("업무 기록에서 세션을 연 업무만 저장소별 마지막 작업으로 모은다", () => {
    const items = [
      work("t1", { lastAssigneeAgentId: "b", sessionIds: ["s"], repo: { key: app.key }, updatedAt: 5 }),
      work("t2", { assigneeAgentId: "c", repo: { key: app.key } }),
      work("t3", { assigneeAgentId: "c", sessionIds: ["s"], repo: { none: true } }),
    ];
    expect(repoActivityOf(items, repos)).toEqual([{ agentId: "b", repoKey: app.key, at: 5 }]);
  });
  it("같은 저장소에서 세션을 띄운 다른 캐릭터만 경고한다", () => {
    const sessions = [{ agentId: "a", repoKey: app.key, active: true }, { agentId: "b", repoKey: app.key, active: true }, { agentId: "c", repoKey: app.key, active: false }, { agentId: "d", repoKey: local.key, active: true }];
    expect(sameRepoWorkers(app.key, "a", sessions)).toEqual(["b"]);
    expect(sameRepoWorkers(undefined, "a", sessions)).toEqual([]);
  });
});

describe("재시작 판정", () => {
  const target = (patch: Partial<WorkSendTarget>): WorkSendTarget => ({ sessionId: "s", humanInputRevision: 0, restartRequired: false, hasUncommitted: false, ...patch } as WorkSendTarget);
  it("세션 없음은 새로 열고, 같은 폴더 셸 프롬프트는 바로 보낸다(받은 업무는 새 세션)", () => {
    expect(sessionStep(target({ sessionId: undefined }), {})).toEqual({ kind: "create" });
    expect(sessionStep(target({}), {})).toEqual({ kind: "send" });
    expect(sessionStep(target({}), { fresh: true, restart: true })).toEqual({ kind: "restart" });
  });
  it("폴더가 다르거나 CLI가 떠 있으면: 자동·허락은 재시작, 사람은 확인, noPrompt는 거절", () => {
    const busy = target({ restartRequired: true, cwdMismatch: true });
    expect(sessionStep(busy, {})).toEqual({ kind: "confirm" });
    expect(sessionStep(busy, { auto: true })).toEqual({ kind: "restart" });
    expect(sessionStep(busy, { restart: true })).toEqual({ kind: "restart" });
    expect(sessionStep(busy, { noPrompt: true })).toEqual({ kind: "error", code: "work-send-restart-required" });
  });
  it("사람이 쓰다 만 입력은 자동 진행의 overHumanInput만 버린다", () => {
    const typed = target({ restartRequired: true, hasUncommitted: true });
    expect(sessionStep(typed, { auto: true })).toEqual({ kind: "error", code: "work-send-human-input" });
    expect(sessionStep(typed, { restart: true, overHumanInput: true })).toEqual({ kind: "error", code: "work-send-human-input" });
    expect(sessionStep(typed, { auto: true, overHumanInput: true })).toEqual({ kind: "restart" });
    expect(sessionStep(typed, { noPrompt: true })).toEqual({ kind: "error", code: "work-send-human-input" });
  });
});

describe("시작 담당과 가드", () => {
  it("업무 담당은 실행 내용·큐 가드가 아니고, 켜진 예약·큐는 켤 때 정한 담당을 쓴다", () => {
    expect(RUN_CONTENT_KEYS).not.toContain("assigneeAgentId" as never);
    expect(RUN_CONTENT_KEYS).toContain("repo");
    const on = work("q", { queue: { enabled: true, agentId: "a" }, assigneeAgentId: "a" });
    expect(guardQueue(on, { ...on, assigneeAgentId: "b", lastAssigneeAgentId: "b" }).queue?.enabled).toBe(true);
    expect(guardQueue(on, { ...on, repo: { key: app.key } }).queue?.enabled).toBe(false);
    expect(queueAgentOf({ ...on, assigneeAgentId: "b" })).toBe("a");
    expect(queueAgentOf(work("old", { queue: { enabled: true }, assigneeAgentId: "b" }))).toBe("b");
    expect(scheduleAgentOf({ schedule: { rule: { kind: "daily", time: "09:00" }, enabled: true, agentId: "a" }, assigneeAgentId: "b" })).toBe("a");
    expect(scheduleAgentOf({ schedule: { rule: { kind: "daily", time: "09:00" }, enabled: true }, assigneeAgentId: "b" })).toBe("b");
  });
});

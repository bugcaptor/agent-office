import { describe, expect, it } from "vitest";
import fixture from "@shared/contract-fixtures/discussions-file.json";
import { discussionProblem, type AgentProfile, type Discussion, type DiscussionRole, type DiscussionsFile } from "@shared/types";
import {
  cleanDiscussionText, defaultDiscussionLimits, discussionFromDraft, humanTurnOf, isActiveDiscussion, participantRoleLabel, participantsModeratorFirst, draftFromDiscussion, newDiscussionDraft, participantDraft, validDiscussionCwd, withRole,
} from "../discussionModel";

const file = fixture as DiscussionsFile;
const profile = (id: string, extra: Partial<AgentProfile> = {}): AgentProfile => ({ id, name: id, role: "", seed: id, createdAt: 0, deskIndex: 0, ...extra });
const roles: DiscussionRole[] = [
  { id: "mod", name: "사회자", perspective: "", stance: "moderator", criteria: "" },
  { id: "critic", name: "비판자", perspective: "", stance: "critical", criteria: "", agent: { cli: "codex", model: "gpt" } },
  { id: "free", name: "자유", perspective: "", stance: "free", criteria: "" },
];
const profiles = {
  a: profile("a", { defaultRoleId: "critic" }),
  b: profile("b", { defaultRoleId: "mod", defaultAgent: { cli: "agy" } }),
  c: profile("c", { defaultRoleId: "free", defaultAgent: { cli: "pi", effort: "high" } }),
};

describe("discussion model", () => {
  it("accepts every contract fixture and rejects the same structures Rust rejects", () => {
    for (const d of file.discussions) expect(discussionProblem(d)).toBeNull();
    const base = file.discussions[1];
    const cases: [Partial<Discussion>, string][] = [
      [{ id: " " }, "id"],
      [{ topic: "  " }, "topic"],
      [{ participants: [base.participants[0], base.participants[0]] }, "duplicate"],
      [{ moderatorAgentId: "ghost" }, "moderator"],
      [{ participants: [base.participants[0]] }, "debaters"],
      [{ participants: ["m", "1", "2", "3", "4", "5"].map((agentId) => ({ agentId, agent: { cli: "claude" as const } })), moderatorAgentId: "m" }, "too-many"],
      [{ limits: { ...base.limits, maxRounds: 13 } }, "limits"],
      [{ limits: { ...base.limits, maxRounds: 2.5 } }, "limits"],
      [{ limits: { ...base.limits, maxMinutes: 4 } }, "limits"],
      [{ limits: { ...base.limits, maxCostUsd: NaN } }, "limits"],
    ];
    for (const [patch, code] of cases) expect(discussionProblem({ ...base, ...patch })).toBe(code);
  });

  it("fills roles from profiles (moderator seat only takes moderator roles) and CLI from role → profile → claude", () => {
    expect(participantDraft("a", profiles, roles, false)).toEqual({ agentId: "a", roleId: "critic", agent: { cli: "codex", model: "gpt" }, agentTouched: false });
    // 사회자 칸에서는 비판자 역할을 쓰지 않고 첫 사회자 역할을 넣는다.
    expect(participantDraft("a", profiles, roles, true)).toMatchObject({ roleId: "mod", agent: { cli: "claude" } });
    // 토론자 칸에서는 사회자 역할을 쓰지 않는다.
    expect(participantDraft("b", profiles, roles, false)).toMatchObject({ roleId: undefined, agent: { cli: "agy" } });
    expect(participantDraft("c", profiles, roles, false)).toMatchObject({ roleId: "free", agent: { cli: "pi", effort: "high" } });
    expect(participantDraft("ghost", profiles, [], false)).toEqual({ agentId: "ghost", roleId: undefined, agent: { cli: "claude" }, agentTouched: false });
  });

  it("changing the role refills the CLI only while the row was not edited by hand", () => {
    const row = participantDraft("c", profiles, roles, false);
    expect(withRole(row, "critic", profiles, roles).agent).toEqual({ cli: "codex", model: "gpt" });
    const touched = { ...row, agent: { cli: "claude" as const, model: "opus" }, agentTouched: true };
    expect(withRole(touched, "critic", profiles, roles)).toMatchObject({ roleId: "critic", agent: { cli: "claude", model: "opus" } });
  });

  it("starts a new draft with the default-moderator member and an empty folder (home)", () => {
    const draft = newDiscussionDraft(["a", "b", "c"], profiles, roles);
    expect(draft.moderator).toMatchObject({ agentId: "b", roleId: "mod" });
    // 캐릭터에는 작업 폴더가 없다: 사람이 고르지 않으면 홈에서 연다.
    expect(draft).toMatchObject({ cwd: "", debaters: [], limits: defaultDiscussionLimits() });
    expect(defaultDiscussionLimits()).toEqual({ maxRounds: 4, maxMinutes: 30, maxCostUsd: 5, usageGuard: true });
    expect(newDiscussionDraft(["a"], { a: profiles.a }, []).moderator).toMatchObject({ agentId: "a", roleId: undefined });
    expect(newDiscussionDraft([], {}, roles).moderator).toBeNull();
  });

  it("round-trips a saved discussion through the draft without touching run state", () => {
    for (const base of file.discussions) {
      expect(discussionFromDraft(draftFromDiscussion(base), 99, base)).toEqual({ ...base, updatedAt: 99 });
    }
    const draft = draftFromDiscussion(file.discussions[0]);
    const edited = discussionFromDraft({ ...draft, cwd: "  ", topic: " New " }, 5, file.discussions[0]);
    expect(edited.cwd).toBeUndefined();
    expect(edited).toMatchObject({ topic: "New", transcript: file.discussions[0].transcript, costUsd: file.discussions[0].costUsd });
  });

  it("builds a new ready discussion with the moderator listed first", () => {
    const draft = newDiscussionDraft(["a", "b", "c"], profiles, roles);
    draft.topic = " 방향 ";
    draft.debaters = [participantDraft("a", profiles, roles, false), { ...participantDraft("c", profiles, roles, false), agent: { cli: "pi", model: "  ", effort: "high" } }];
    const d = discussionFromDraft(draft, 7);
    expect(d.id).toMatch(/^disc-/);
    expect(d).toMatchObject({ topic: "방향", state: "ready", round: 0, transcript: [], costUsd: 0, createdAt: 7, updatedAt: 7, moderatorAgentId: "b" });
    expect(d.cwd).toBeUndefined();
    expect(d.participants).toEqual([
      { agentId: "b", roleId: "mod", agent: { cli: "agy" } },
      { agentId: "a", roleId: "critic", agent: { cli: "codex", model: "gpt" } },
      { agentId: "c", roleId: "free", agent: { cli: "pi", effort: "high" } },
    ]);
    expect(discussionProblem(d)).toBeNull();
  });
});

describe("사람 토론자", () => {
  const base = (): Discussion => discussionFromDraft({ ...newDiscussionDraft(["b", "a"], profiles, roles), topic: "t",
    debaters: [participantDraft("a", profiles, roles, false)] }, 1);

  it("초안에서 이름을 다듬어 저장하고, 빼면 칸을 지운다", () => {
    const draft = { ...draftFromDiscussion(base()), human: { name: "  Sol ", roleId: "critic" } };
    const d = discussionFromDraft(draft, 2, base());
    expect(d.human).toEqual({ name: "Sol", roleId: "critic" });
    expect(d.participants.map((p) => p.agentId)).toEqual(["b", "a"]);
    expect(discussionProblem(d)).toBeNull();
    expect(draftFromDiscussion(d).human).toEqual({ name: "Sol", roleId: "critic" });
    expect(discussionFromDraft({ ...draftFromDiscussion(d), human: null }, 3, d).human).toBeUndefined();
  });

  it("이름이 비거나 길거나, 팀원 id가 human이면 저장할 수 없다", () => {
    for (const name of ["  ", "가".repeat(41), "a\u0007"]) expect(discussionProblem({ ...base(), human: { name } })).toBe("human");
    expect(discussionProblem({ ...base(), human: { name: "가".repeat(40) } })).toBeNull();
    const clash = base();
    clash.participants[1] = { ...clash.participants[1], agentId: "human" };
    expect(discussionProblem({ ...clash, human: { name: "Sol" } })).toBe("human");
  });

  it("사람 차례는 첫 라운드에서 안 냈을 때, 지목 단계에서는 차례가 사람일 때만이다", () => {
    const run = (phase: "opening" | "speakers" | "moderator", turns: { agentId: string; text?: string }[]) => ({ phase, seen: {}, turns });
    const d = { ...base(), human: { name: "Sol" }, state: "running" as const };
    expect(humanTurnOf({ ...d, run: run("opening", [{ agentId: "a" }, { agentId: "human" }]) })).toEqual({ agentId: "human" });
    expect(humanTurnOf({ ...d, run: run("opening", [{ agentId: "a" }, { agentId: "human", text: "" }]) })).toBeUndefined();
    expect(humanTurnOf({ ...d, run: run("speakers", [{ agentId: "a" }, { agentId: "human" }]) })).toBeUndefined();
    expect(humanTurnOf({ ...d, run: run("speakers", [{ agentId: "a", text: "x" }, { agentId: "human" }]) })).toEqual({ agentId: "human" });
    expect(humanTurnOf({ ...d, state: "paused", run: run("speakers", [{ agentId: "human" }]) })).toBeUndefined();
    expect(humanTurnOf({ ...d, human: undefined, run: run("speakers", [{ agentId: "human" }]) })).toBeUndefined();
    expect(humanTurnOf({ ...d, run: run("moderator", [{ agentId: "m" }]) })).toBeUndefined();
  });
});

describe("작업 폴더", () => {
  it("현재 플랫폼에서 절대 경로와 빈 값만 받는다", () => {
    for (const windows of [true, false]) {
      expect(validDiscussionCwd(undefined, windows)).toBe(true);
      expect(validDiscussionCwd("./repo", windows)).toBe(false);
      expect(validDiscussionCwd("/work/repo", windows)).toBe(!windows);
      expect(validDiscussionCwd("C:\\work", windows)).toBe(windows);
      expect(validDiscussionCwd("C:work", windows)).toBe(false);
    }
    expect(validDiscussionCwd("\\\\server\\share", true)).toBe(true);
  });
});

describe("기록 글과 표시", () => {
  it("터미널 제어열과 제어 문자를 지우고 CR은 줄바꿈으로 바꾼다", () => {
    expect(cleanDiscussionText("\u001b[1;31mred\u001b[0m\r\nnext\rline\ttab\u0000\u007f\u009b")).toBe("red\nnext\nline\ttab");
    expect(cleanDiscussionText("\u001b]0;title\u0007body")).toBe("body");
    expect(cleanDiscussionText("한글 그대로")).toBe("한글 그대로");
  });

  it("준비·결론 확인·끝남만 끝나지 않은 토의가 아니다", () => {
    const active = (["ready", "running", "waiting_user", "wrapping_up", "review", "finished", "paused"] as const).filter((state) => isActiveDiscussion({ state }));
    expect(active).toEqual(["running", "waiting_user", "wrapping_up", "paused"]);
  });

  it("사회자 먼저 정렬하고, 역할 표시는 없음·지워짐을 구분한다", () => {
    const d = { moderatorAgentId: "m", participants: [{ agentId: "a", agent: { cli: "claude" as const } }, { agentId: "m", agent: { cli: "claude" as const } }] };
    expect(participantsModeratorFirst(d).map((p) => p.agentId)).toEqual(["m", "a"]);
    expect(participantRoleLabel("critic", roles)).toBe("비판자");
    expect(participantRoleLabel(undefined, roles)).not.toBe(participantRoleLabel("gone", roles));
  });
});

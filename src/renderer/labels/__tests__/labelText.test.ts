// src/renderer/labels/__tests__/labelText.test.ts
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cwdSameOrUnder,
  deriveTaskLabelLines,
  firstLine,
  projectAnchorCwd,
  projectLabel,
  projectNameFromCwd,
  requestSentence,
  truncateChars,
  worktreeOfCwd,
} from "../labelText";
import { worktreeTitleResolver } from "../worktreeTitle";
import type { AgentTaskLabel } from "../../store/types";
import { SOURCE_LANGUAGE, initI18nForTest } from "../../i18n";

describe("projectNameFromCwd", () => {
  it("basename을 돌려준다 (POSIX)", () => {
    expect(projectNameFromCwd("/Users/me/dev/agent-office")).toBe("agent-office");
  });
  it("트레일링 슬래시를 무시한다", () => {
    expect(projectNameFromCwd("/Users/me/dev/agent-office/")).toBe("agent-office");
  });
  it("윈도우 구분자도 처리한다", () => {
    expect(projectNameFromCwd("C:\\dev\\my-proj")).toBe("my-proj");
  });
  it("빈/undefined/루트는 undefined", () => {
    expect(projectNameFromCwd(undefined)).toBeUndefined();
    expect(projectNameFromCwd("")).toBeUndefined();
    expect(projectNameFromCwd("/")).toBeUndefined();
  });
});

describe("worktreeOfCwd", () => {
  it("앱 업무 워크트리와 그 하위를 알아본다", () => {
    expect(worktreeOfCwd("/dev/agent-office/.worktrees/r-XCzOevGMOb")).toEqual({ root: "/dev/agent-office", name: "r-XCzOevGMOb" });
    expect(worktreeOfCwd("/dev/agent-office/.worktrees/t-1/src/x")).toEqual({ root: "/dev/agent-office", name: "t-1" });
  });
  it("Claude Code 워크트리·Windows 경로도 알아본다", () => {
    expect(worktreeOfCwd("/dev/app/.claude/worktrees/fix-a")).toEqual({ root: "/dev/app", name: "fix-a" });
    expect(worktreeOfCwd("C:\\dev\\app\\.worktrees\\t-2")).toEqual({ root: "C:\\dev\\app", name: "t-2" });
  });
  it("워크트리가 아니면 undefined", () => {
    expect(worktreeOfCwd("/dev/agent-office")).toBeUndefined();
    expect(worktreeOfCwd("/dev/agent-office/.worktrees")).toBeUndefined();
    expect(worktreeOfCwd("/dev/x.worktrees/a")).toBeUndefined();
    expect(worktreeOfCwd(undefined)).toBeUndefined();
  });
  it("projectNameFromCwd는 워크트리면 저장소 이름", () => {
    expect(projectNameFromCwd("/dev/agent-office/.worktrees/r-XCzOevGMOb")).toBe("agent-office");
  });
});

describe("projectLabel", () => {
  const wt = "/dev/agent-office/.worktrees/t-abc";
  const titles = worktreeTitleResolver([{ id: "t-abc", title: "탭 저장소 표시 개선", body: "" }]);
  it("보통 폴더는 이름 (브랜치)", () => {
    expect(projectLabel("/dev/agent-office", { branch: "main" })).toBe("agent-office (main)");
    expect(projectLabel("/dev/agent-office")).toBe("agent-office");
    expect(projectLabel("/dev/agent-office", { hideProject: true })).toBeUndefined();
  });
  it("워크트리는 저장소 ⎇ 업무 제목, 기본 브랜치는 생략", () => {
    expect(projectLabel(wt, { branch: "office/t-abc", worktreeTitle: titles })).toBe("agent-office ⎇ 탭 저장소 표시 개선");
    expect(projectLabel(wt, { worktreeTitle: titles, hideProject: true })).toBe("⎇ 탭 저장소 표시 개선");
  });
  it("업무를 못 찾으면 워크트리 이름", () => {
    expect(projectLabel("/dev/agent-office/.worktrees/r-XCzOevGMOb", { branch: "office/r-XCzOevGMOb", worktreeTitle: titles }))
      .toBe("agent-office ⎇ r-XCzOevGMOb");
  });
  it("사람 읽기용 이름(<슬러그>-<id>) 워크트리도 업무 제목, 업무 없는 시작은 슬러그", () => {
    expect(projectLabel("/dev/agent-office/.worktrees/tab-label-t-abc", { branch: "office/tab-label-t-abc", worktreeTitle: titles }))
      .toBe("agent-office ⎇ 탭 저장소 표시 개선");
    expect(projectLabel("/dev/agent-office/.worktrees/tab-label-r-XCzOevGMOb", { branch: "office/tab-label-r-XCzOevGMOb", worktreeTitle: titles }))
      .toBe("agent-office ⎇ tab-label");
  });
  it("브랜치를 바꿨으면 그 브랜치", () => {
    expect(projectLabel(wt, { branch: "feat/x", worktreeTitle: titles })).toBe("agent-office ⎇ feat/x");
  });
  it("Claude Code 워크트리의 worktree-<이름> 브랜치도 기본으로 본다", () => {
    expect(projectLabel("/dev/app/.claude/worktrees/fix-a", { branch: "worktree-fix-a" })).toBe("app ⎇ fix-a");
  });
});

describe("projectAnchorCwd", () => {
  it("프로필 루트는 모든 절대 하위 폴더의 앵커다", () => {
    expect(projectAnchorCwd("/work", "/")).toBe("/");
  });

  it("세션이 프로필 cwd 하위(워크트리)면 프로필 cwd를 유지한다", () => {
    expect(projectAnchorCwd("/a/proj/.claude/worktrees/wt-x", "/a/proj")).toBe("/a/proj");
  });
  it("같은 경로면 프로필 cwd", () => {
    expect(projectAnchorCwd("/a/proj", "/a/proj")).toBe("/a/proj");
  });
  it("형제·무관 경로면 세션 cwd", () => {
    expect(projectAnchorCwd("/a/other", "/a/proj")).toBe("/a/other");
    expect(projectAnchorCwd("/b/elsewhere", "/a/proj")).toBe("/b/elsewhere");
  });
  it("prefix 함정: /a/proj2는 /a/proj의 하위가 아니다", () => {
    expect(projectAnchorCwd("/a/proj2", "/a/proj")).toBe("/a/proj2");
  });
  it("틸드 프로필은 `~` 뒤 나머지가 경로 경계로 등장하면 안으로 본다", () => {
    expect(projectAnchorCwd("/Users/u/dev/proj/.claude/worktrees/wt-x", "~/dev/proj")).toBe(
      "~/dev/proj"
    );
    expect(projectAnchorCwd("/Users/u/dev/proj", "~/dev/proj")).toBe("~/dev/proj");
    // `~` 단독은 홈 전체 → 항상 안.
    expect(projectAnchorCwd("/Users/u/anywhere", "~")).toBe("~");
  });
  it("틸드인데 무관 경로면 세션 cwd", () => {
    expect(projectAnchorCwd("/Users/u/work/other", "~/dev/proj")).toBe("/Users/u/work/other");
    // 경계가 아닌 부분 일치(mydev/proj)·뒤쪽 prefix 함정(proj2) 모두 밖으로 본다.
    expect(projectAnchorCwd("/Users/u/mydev/proj", "~/dev/proj")).toBe("/Users/u/mydev/proj");
    expect(projectAnchorCwd("/Users/u/dev/proj2", "~/dev/proj")).toBe("/Users/u/dev/proj2");
  });
  it("한쪽이 undefined면 있는 쪽", () => {
    expect(projectAnchorCwd("/a/proj", undefined)).toBe("/a/proj");
    expect(projectAnchorCwd(undefined, "/a/proj")).toBe("/a/proj");
    expect(projectAnchorCwd(undefined, undefined)).toBeUndefined();
  });
  it("트레일링 슬래시는 판정에 영향이 없다(반환은 원문 그대로)", () => {
    expect(projectAnchorCwd("/a/proj/.claude/worktrees/wt-x/", "/a/proj/")).toBe("/a/proj/");
    expect(projectAnchorCwd("/a/proj/", "/a/proj")).toBe("/a/proj");
  });
  it("대소문자는 구분한다", () => {
    expect(projectAnchorCwd("/a/Proj/sub", "/a/proj")).toBe("/a/Proj/sub");
  });
});

describe("cwdSameOrUnder", () => {
  it("트레일링 슬래시와 구분자 차이는 같은 폴더로 본다", () => {
    expect(cwdSameOrUnder("/work/proj/", "/work/proj")).toBe(true);
    expect(cwdSameOrUnder("C:\\work\\proj", "C:/work/proj/")).toBe(true);
  });

  it("같은 틸드 경로끼리는 끝 슬래시를 무시한다", () => {
    expect(cwdSameOrUnder("~/dev/proj", "~/dev/proj/")).toBe(true);
  });

  it("실제 홈을 모르는 상태에서 틸드와 절대경로를 동등하다고 추측하지 않는다", () => {
    expect(cwdSameOrUnder("~/dev/proj", "/Users/codex/dev/proj")).toBe(false);
    expect(cwdSameOrUnder("~/dev/proj", "/Users/other/dev/proj")).toBe(false);
    expect(cwdSameOrUnder("~/dev/proj", "/Users/codex/dev/proj2")).toBe(false);
    expect(cwdSameOrUnder("~/dev/proj", "/tmp/dev/proj")).toBe(false);
    expect(cwdSameOrUnder("~", "/Users/codex")).toBe(false);
    expect(cwdSameOrUnder("/Users/codex/dev/proj/sub", "~/dev/proj")).toBe(false);
  });

  it("하위 폴더는 포함하되 이름만 겹치는 형제나 상위 폴더는 제외한다", () => {
    expect(cwdSameOrUnder("/work/proj/packages/app", "/work/proj/")).toBe(true);
    expect(cwdSameOrUnder("~/dev/proj/sub", "~/dev/proj")).toBe(true);
    expect(cwdSameOrUnder("/work/proj2", "/work/proj")).toBe(false);
    expect(cwdSameOrUnder("/work", "/work/proj")).toBe(false);
  });
});

describe("firstLine", () => {
  it("첫 줄만 취해 max 초과 시 …로 절단한다", () => {
    expect(firstLine("버그를 고쳐줘\n그리고 테스트도", 30)).toBe("버그를 고쳐줘");
    expect(firstLine("아주 긴 지시문입니다 정말로 깁니다", 8)).toBe("아주 긴 지시문…");
  });
  it("빈/공백뿐/undefined는 undefined", () => {
    expect(firstLine(undefined, 10)).toBeUndefined();
    expect(firstLine("   \n  ", 10)).toBeUndefined();
  });
});

describe("truncateChars", () => {
  it("max 이하면 그대로, 초과면 …로 절단한다(멀티바이트 안전)", () => {
    expect(truncateChars("버그 수정", 24)).toBe("버그 수정");
    expect(truncateChars("아주 긴 지시문입니다", 4)).toBe("아주 긴…");
    expect(truncateChars("", 24)).toBe("");
  });
});

describe("requestSentence", () => {
  it("맥락 서술 뒤 요청 어미로 끝나는 조각을 고른다", () => {
    expect(
      requestSentence(
        "43번 이슈가 최신에 반영되긴 했는데, 첫째줄에 표시되는 것은 여전히 프롬프트야. 프롬프트가 충분히 현재 작업의 목적을 나타내게 하고 싶은데 아이디에이션 해보자. 44번 이슈에 코멘트해."
      )
    ).toBe("44번 이슈에 코멘트해");
  });

  it("단일 명령문은 그대로 돌려준다", () => {
    expect(requestSentence("로그인 버그 고쳐줘")).toBe("로그인 버그 고쳐줘");
  });

  it("소망(좋겠다) 뒤 명령(추가해)이 오면 뒤쪽 명령을 고른다", () => {
    expect(
      requestSentence(
        "고치는 김에 터미널 열었을 때도 요약을 볼 수 있으면 좋겠다. 그에 관한 아이디어도 추가해"
      )
    ).toBe("그에 관한 아이디어도 추가해");
  });

  it("동점이면 마지막(뒤쪽) 조각을 고른다", () => {
    // 둘 다 요청 어미(주세요/해줘) → 뒤쪽.
    expect(requestSentence("먼저 확인해주세요. 그다음 배포해줘")).toBe("그다음 배포해줘");
  });

  it("요청 어미가 하나도 없으면 마지막 조각", () => {
    expect(requestSentence("첫 문장이다. 두 번째 문장이다")).toBe("두 번째 문장이다");
  });

  it("인삿말뿐인 조각은 후보에서 뺀다", () => {
    expect(requestSentence("안녕하세요. 로그인 버그 고쳐줘")).toBe("로그인 버그 고쳐줘");
  });

  it("undefined/공백만/부호만은 undefined", () => {
    expect(requestSentence(undefined)).toBeUndefined();
    expect(requestSentence("   \n  ")).toBeUndefined();
    expect(requestSentence("...!!")).toBeUndefined();
  });
});

// 영어는 요청이 **문두**에 실린다(ko는 어미) — 규칙의 닻이 통째로 뒤집히므로
// ko 테스트를 번역만 해서는 이 차이를 못 잡는다. 여기서는 "문두 규칙이 실제로
// 가점을 주는가"와 "가점이 없어도 마지막 조각 규칙이 답을 내는가"를 본다.
describe("requestSentence (en 규칙)", () => {
  beforeAll(async () => {
    await initI18nForTest("en");
  });
  afterAll(async () => {
    await initI18nForTest(SOURCE_LANGUAGE);
  });

  it("맥락 서술 뒤 명령문으로 시작하는 조각을 고른다", () => {
    expect(
      requestSentence("The label still shows the raw prompt. Fix the summarizer fallback")
    ).toBe("Fix the summarizer fallback");
  });

  it("정중형(please)·청유형(let's)·희망형(I want)도 요청으로 본다", () => {
    expect(requestSentence("This is context. Please add a regression test")).toBe(
      "Please add a regression test"
    );
    expect(requestSentence("Some background here. Let's split the store")).toBe(
      "Let's split the store"
    );
    expect(requestSentence("Some background here. I want the badge to update live")).toBe(
      "I want the badge to update live"
    );
  });

  it("동점이면 마지막(뒤쪽) 조각을 고른다", () => {
    expect(requestSentence("Check the logs first. Then deploy the build")).toBe(
      "Then deploy the build"
    );
  });

  it("요청 규칙에 안 걸리면 마지막 조각", () => {
    expect(requestSentence("First sentence. Second sentence")).toBe("Second sentence");
  });

  it("인삿말뿐인 조각은 후보에서 뺀다", () => {
    expect(requestSentence("Hey there. Fix the login bug")).toBe("Fix the login bug");
  });

  it("요청 동사를 앞머리로 갖는 낱말은 오탐하지 않는다", () => {
    // "Added"/"Testing"은 동사 목록의 앞머리지만 `\b`가 막는다 — 가점이 없으니
    // 두 조각이 동점이 되어 마지막 조각이 나온다.
    expect(requestSentence("Added the parser. Testing it now")).toBe("Testing it now");
  });
});

describe("deriveTaskLabelLines", () => {
  const opts = { goalMax: 24, currentMax: 30 };
  function label(patch: Partial<AgentTaskLabel>): AgentTaskLabel {
    return { sessionId: "s1", ...patch };
  }

  it("LLM 목표와 실황을 프로젝트명과 함께 두 줄로 파생한다", () => {
    const { line1, line2 } = deriveTaskLabelLines(
      label({ cwd: "/w/agent-office", goal: "버그 수정", latestAssistantText: "원인 좁히는 중" }),
      undefined,
      opts
    );
    expect(line1).toBe("agent-office · 버그 수정");
    expect(line2).toBe("원인 좁히는 중");
  });

  it("목표 폴백 체인: goal > goalFallback > firstPromptText 요청 문장", () => {
    // goal 부재 → goalFallback 사용.
    expect(
      deriveTaskLabelLines(label({ cwd: "/w/proj", goalFallback: "로그인 고쳐줘" }), undefined, opts)
        .line1
    ).toBe("proj · 로그인 고쳐줘");
    // goal·goalFallback 부재 → firstPromptText의 요청 문장.
    expect(
      deriveTaskLabelLines(
        label({ cwd: "/w/proj", firstPromptText: "맥락 설명. 로그인 고쳐줘" }),
        undefined,
        opts
      ).line1
    ).toBe("proj · 로그인 고쳐줘");
  });

  it("cwd 폴백: 라벨 cwd 부재 시 세션 시작 폴더를 쓴다", () => {
    // 라벨 cwd가 시작 폴더 밖이면 그게 이긴다.
    expect(
      deriveTaskLabelLines(label({ cwd: "/w/other-proj", goal: "작업" }), { cwd: "/w/session-proj" }, opts)
        .line1
    ).toBe("other-proj · 작업");
    // 라벨 cwd 부재 → 세션 시작 폴더.
    expect(deriveTaskLabelLines(label({ goal: "작업" }), { cwd: "/w/session-proj" }, opts).line1).toBe(
      "session-proj · 작업"
    );
  });

  it("세션이 홈에서 떴으면 프로젝트명을 보이지 않는다(cd 해도)", () => {
    expect(
      deriveTaskLabelLines(label({ cwd: "/Users/u/elsewhere", goal: "작업" }), { cwd: "/Users/u", home: true }, opts)
        .line1
    ).toBe("작업");
    expect(
      deriveTaskLabelLines(label({ cwd: "/Users/u" }), { cwd: "/Users/u", home: true }, { ...opts, branch: "main" }).line1
    ).toBeUndefined();
  });

  it("세션이 워크트리로 옮겨가도 프로젝트명은 시작 폴더명, 브랜치는 워크트리 것", () => {
    expect(
      deriveTaskLabelLines(
        label({ cwd: "/w/agent-office/.claude/worktrees/fix-x", goal: "버그 수정" }),
        { cwd: "/w/agent-office" },
        { ...opts, branch: "worktree-fix-x" }
      ).line1
    ).toBe("agent-office (worktree-fix-x) · 버그 수정");
  });

  it("세션이 앱 워크트리에서 떴으면 저장소 ⎇ 업무 제목", () => {
    expect(
      deriveTaskLabelLines(
        label({ goal: "버그 수정" }),
        { cwd: "/w/agent-office/.worktrees/t-1" },
        { ...opts, branch: "office/t-1", worktreeTitle: (n) => (n === "t-1" ? "탭 표시" : undefined) }
      ).line1
    ).toBe("agent-office ⎇ 탭 표시 · 버그 수정");
  });

  it("실황 우선순위: assistant > tool > currentSummary > 최신 프롬프트 요청 문장", () => {
    const src = {
      currentSummary: "버그 고치는 중",
      latestToolText: "Bash: npm test",
      latestAssistantText: "원인을 좁히는 중",
      latestPromptText: "테스트 추가해줘",
    };
    expect(deriveTaskLabelLines(label(src), undefined, opts).line2).toBe("원인을 좁히는 중");
    expect(
      deriveTaskLabelLines(label({ ...src, latestAssistantText: undefined }), undefined, opts).line2
    ).toBe("Bash: npm test");
    expect(
      deriveTaskLabelLines(
        label({ ...src, latestAssistantText: undefined, latestToolText: undefined }),
        undefined,
        opts
      ).line2
    ).toBe("버그 고치는 중");
    expect(
      deriveTaskLabelLines(label({ latestPromptText: "테스트 추가해줘" }), undefined, opts).line2
    ).toBe("테스트 추가해줘");
  });

  it("절단 폭은 opts를 따른다(실황/폴백만 절단, LLM goal은 통과)", () => {
    const src = label({ goal: "아주길고긴목표문장입니다정말로", latestAssistantText: "원인을좁히는중입니다정말로" });
    const { line1, line2 } = deriveTaskLabelLines(src, undefined, { goalMax: 5, currentMax: 6 });
    // goal은 이미 있으면 절단하지 않는다(LLM 요약은 그대로) — 폴백만 절단 대상.
    expect(line1).toBe("아주길고긴목표문장입니다정말로");
    expect(line2).toBe("원인을좁히는…");
  });

  it("branch를 주면 프로젝트명 뒤에 (브랜치)를 붙인다", () => {
    expect(
      deriveTaskLabelLines(label({ cwd: "/w/agent-office", goal: "버그 수정" }), undefined, {
        ...opts,
        branch: "main",
      }).line1
    ).toBe("agent-office (main) · 버그 수정");
    // 목표가 없어도 프로젝트명 쪽만 브랜치를 단다.
    expect(
      deriveTaskLabelLines(label({ cwd: "/w/agent-office" }), undefined, {
        ...opts,
        branch: "feature/x",
      }).line1
    ).toBe("agent-office (feature/x)");
  });

  it("branch 부재(비저장소·detached·조회 전)면 기존 표시 그대로", () => {
    expect(
      deriveTaskLabelLines(label({ cwd: "/w/agent-office", goal: "버그 수정" }), undefined, opts)
        .line1
    ).toBe("agent-office · 버그 수정");
    // 프로젝트명이 없으면(cwd 부재) 괄호만 뜨지 않게 브랜치도 생략한다.
    expect(
      deriveTaskLabelLines(label({ goal: "버그 수정" }), undefined, { ...opts, branch: "main" })
        .line1
    ).toBe("버그 수정");
  });

  it("빈 라벨/undefined는 두 줄 모두 undefined", () => {
    expect(deriveTaskLabelLines(undefined, undefined, opts)).toEqual({
      line1: undefined,
      line2: undefined,
    });
    // cwd만 있으면 line1은 프로젝트명, line2는 undefined.
    expect(deriveTaskLabelLines(undefined, { cwd: "/w/proj" }, opts)).toEqual({
      line1: "proj",
      line2: undefined,
    });
  });
});

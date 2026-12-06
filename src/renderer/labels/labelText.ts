// src/renderer/labels/labelText.ts
//
// 머리 위 라벨의 파생 텍스트 순수 헬퍼. store에 저장하지 않고
// 표시 시점에 파생한다.
//
// 라벨 line1의 "프로젝트명 (브랜치)"는 서로 다른 두 cwd를 본다 —
// 프로젝트명은 탭을 연 프로필 cwd(정체성 앵커), 브랜치는 세션이 지금 실제로
// 있는 cwd. 세션 cwd는 훅 프롬프트마다 갱신되므로 작업 중
// `.claude/worktrees/<브랜치>` 같은 하위 폴더로 cd하면 basename이 브랜치명으로
// 바뀌어 프로젝트명 자리를 덮어쓴다. 그래서 세션 cwd가 프로필 cwd "안"에
// 있으면 프로젝트명은 프로필 cwd를 유지하고(projectAnchorCwd), 정말 다른
// 프로젝트로 이탈했을 때만 세션 cwd를 따른다. 브랜치 조회 키는 그대로
// effectiveCwd(세션 cwd 우선)라 워크트리의 브랜치가 제대로 보인다.
//
// 이 모듈은 스토어 런타임에 의존하지 않는 순수 모듈이다 — 아래
// AgentTaskLabel은 타입만 필요하므로 반드시 `import type`으로만 가져와
// 순수성을 유지한다(런타임 import가 섞이면 이 파일을 쓰는 곳마다 스토어를
// 끌고 들어온다).
import type { AgentTaskLabel } from "../store/types";
// 언어별 텍스트 판정 규칙(요청 어미/문두, 인삿말). 스토어가 아니라 i18n 계층이라
// 위 순수성 규칙에 걸리지 않는다 — 다만 **호출 시점에** 골라야 언어 전환을 따라간다.
import { currentTextRules } from "../i18n/textRules";

/** 경로의 basename. `/`와 `\` 둘 다 구분자로 취급, 트레일링 구분자 무시. */
function baseName(path: string): string | undefined {
  const parts = path.split(/[/\\]+/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : undefined;
}

/** 워크트리 폴더 안 경로의 정체: 저장소 폴더(`root`)와 워크트리 이름(`name`, 폴더 이름). */
export interface WorktreeDir {
  root: string;
  name: string;
}

/**
 * 워크트리 안 경로면 그 저장소 폴더와 워크트리 이름. 앱 업무 워크트리 `<저장소>/.worktrees/<이름>`(workPlace.worktreePath)과
 * Claude Code 워크트리 `<저장소>/.claude/worktrees/<이름>`을 알아본다. 워크트리 폴더 그 자체든 그 하위든 같다.
 */
export function worktreeOfCwd(cwd: string | undefined): WorktreeDir | undefined {
  if (!cwd) return undefined;
  const m = /^(.*?)[/\\](?:\.worktrees|\.claude[/\\]worktrees)[/\\]([^/\\]+)(?=$|[/\\])/u.exec(cwd);
  if (!m || !m[1] || !baseName(m[1])) return undefined;
  return { root: m[1], name: m[2] };
}

/**
 * 폴더의 프로젝트 이름: 보통은 basename, 워크트리 안이면 그 저장소 폴더의 basename(워크트리 폴더 이름은 업무 id·무작위
 * 이름이라 알아볼 수 없다 — 워크트리는 `projectLabel`이 따로 붙인다).
 */
export function projectNameFromCwd(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  return baseName(worktreeOfCwd(cwd)?.root ?? cwd);
}

/** 워크트리를 만들 때 붙는 기본 브랜치 이름인가(앱 `office/<이름>`, Claude Code `worktree-<이름>`, 이름 그대로). */
function isWorktreeBranch(branch: string, name: string): boolean {
  return branch === name || branch === `office/${name}` || branch === `worktree-${name}`;
}

/**
 * 업무를 찾지 못한 워크트리 이름의 표시: 업무 없이 시작한 워크트리(`<슬러그>-r-<10자>`)는 슬러그만, 그 밖은 그대로.
 */
function worktreeShownName(name: string): string {
  return /^(.+)-r-[A-Za-z0-9]{10}$/u.exec(name)?.[1] ?? name;
}

/**
 * 이름표·탭에 쓸 "프로젝트 (브랜치)" 표기. 보통 폴더는 `이름 (브랜치)`. 워크트리 안이면 `저장소 ⎇ 워크트리` — 워크트리
 * 자리에는 브랜치를 바꿨으면 그 브랜치, 아니면(기본 브랜치는 이름과 겹친다) `worktreeTitle`이 준 이름(업무 제목), 없으면
 * 워크트리 이름(업무 없이 시작한 `<슬러그>-r-…`는 슬러그만). `hideProject`(층 간판이 저장소 이름)면 앞 이름을 빼고 `⎇ …`만, 보통 폴더는 브랜치가 없으면 아무것도 없다.
 */
export function projectLabel(
  cwd: string | undefined,
  opts: { branch?: string; worktreeTitle?: (name: string) => string | undefined; hideProject?: boolean } = {}
): string | undefined {
  const name = projectNameFromCwd(cwd);
  if (!name) return undefined;
  const wt = worktreeOfCwd(cwd);
  const { branch } = opts;
  if (wt) {
    const shown = branch && !isWorktreeBranch(branch, wt.name) ? branch : (opts.worktreeTitle?.(wt.name) || worktreeShownName(wt.name));
    return opts.hideProject ? `⎇ ${shown}` : `${name} ⎇ ${shown}`;
  }
  if (opts.hideProject) return branch ? `⎇ ${branch}` : undefined;
  return branch ? `${name} (${branch})` : name;
}

/**
 * 이번 세션의 시작 폴더(`SessionRuntime.cwd`·`home`). 캐릭터에는 작업 폴더가 없어
 * 이름표·업무 패널의 프로젝트 이름은 이것을 기준으로 정한다.
 */
export interface SessionDir {
  cwd?: string;
  /** 시작 폴더가 홈이다 — 프로젝트 이름을 보이지 않는다. */
  home?: boolean;
}

/**
 * 프로젝트 이름을 뽑을 폴더. 세션이 홈에서 떴으면 없다(에이전트가 다른 폴더로 cd 해도
 * 세션 폴더 기준이라 보이지 않는다). 아니면 `projectAnchorCwd(라벨 cwd, 세션 시작 폴더)`.
 */
export function projectCwd(
  label: AgentTaskLabel | undefined,
  dir: SessionDir | undefined
): string | undefined {
  if (dir?.home) return undefined;
  return projectAnchorCwd(label?.cwd, dir?.cwd);
}

/**
 * 라벨이 실제로 가리키는 작업 폴더. hook이 본 실제 cwd 우선, 부재 시 세션 시작 폴더.
 * 브랜치 맵(cwd→브랜치)을 조회하는 호출부가 같은 키를 쓰도록 여기 한 곳에 둔다 —
 * 브랜치는 세션이 지금 있는 폴더의 것이어야 하므로 프로젝트명 앵커
 * (projectAnchorCwd)와는 규칙이 다르다.
 */
export function effectiveCwd(
  label: AgentTaskLabel | undefined,
  fallbackCwd: string | undefined
): string | undefined {
  return label?.cwd ?? fallbackCwd;
}

/** 경로 비교용 정규화: `\`→`/`, 트레일링 구분자 제거(대소문자는 보존). */
function normalizeCwd(cwd: string): string {
  return cwd.replace(/\\/g, "/").replace(/\/+$/, "");
}

/**
 * current가 start와 같은 폴더거나 그 하위 폴더인지 비교한다. 표시·프로필 양쪽
 * 모두에서 쓰이는 경로는 사용자가 끝 슬래시를 붙일 수 있고, 프로필은 `~/…`로
 * 저장되는 반면 hook이 보고하는 실제 cwd는 절대 경로일 수 있다.
 *
 * `~`의 실제 홈 디렉터리는 renderer가 알 수 없으므로, 틸드 경로와 절대 경로는
 * 같은 suffix여도 같거나 하위라고 추측하지 않는다(`isInsideCwd`와 다른 점).
 * 다른 사용자의 홈이나 `/tmp`를 같은 폴더로 오판해 재시작 위치 선택을 생략하는
 * 것보다 보수적으로 묻는 편이 안전하다.
 */
export function cwdSameOrUnder(current: string, start: string): boolean {
  const a = normalizeCwd(current);
  const b = normalizeCwd(start);
  return a === b || a.startsWith(b + "/");
}

/**
 * sessionCwd가 profileCwd(기준 폴더 — 지금은 세션 시작 폴더)와 같거나 그 하위인가.
 * profileCwd가 `~`/`~/...`이면 프런트는 홈 경로를 모르므로 `~` 뒤 나머지(suffix)가
 * sessionCwd 안에 경로 경계로 등장하고 그 뒤가 끝이거나 `/`인지로 판정한다
 * (`~` 단독이면 홈 전체라 항상 안으로 본다).
 *
 * 신호등의 프로젝트 소속 판정(mascotLights.ts)도 같은 규칙을 쓴다.
 */
export function isInsideCwd(sessionCwd: string, profileCwd: string): boolean {
  const session = normalizeCwd(sessionCwd);
  const profile = normalizeCwd(profileCwd);
  if (profile === "~" || profile.startsWith("~/")) {
    const suffix = profile.slice(1); // "~/dev/proj" → "/dev/proj", "~" → ""
    if (suffix === "") return true;
    // suffix는 `/`로 시작하므로 앞쪽 경계는 자동으로 맞는다. 뒤쪽만 확인
    // ("/dev/proj"가 "/x/dev/proj2"에 걸리지 않도록) — 여러 번 등장할 수 있어 전부 훑는다.
    for (let at = session.indexOf(suffix); at !== -1; at = session.indexOf(suffix, at + 1)) {
      const next = session[at + suffix.length];
      if (next === undefined || next === "/") return true;
    }
    return false;
  }
  return session === profile || session.startsWith(profile + "/");
}

/**
 * 프로젝트명을 뽑을 기준 cwd(정체성 앵커). 한쪽만 있으면 그쪽,
 * hook이 본 cwd가 세션 시작 폴더 안(같거나 하위 — 워크트리·서브폴더)이면 시작 폴더,
 * 정말 다른 곳으로 이탈했으면 hook cwd. 브랜치 조회 키(effectiveCwd)와는 별개다.
 * (매개변수 이름은 예전 그대로다: `profileCwd` = 세션 시작 폴더.)
 */
export function projectAnchorCwd(
  sessionCwd: string | undefined,
  profileCwd: string | undefined
): string | undefined {
  if (!profileCwd) return sessionCwd;
  if (!sessionCwd) return profileCwd;
  return isInsideCwd(sessionCwd, profileCwd) ? profileCwd : sessionCwd;
}

/** chars 기준 max자로 절단, 넘치면 "…" 부착(멀티바이트 안전). 표시 쪽 공용 헬퍼. */
export function truncateChars(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join("") + "…";
}

/** 원문 폴백 표시: 첫 비공백 줄을 max자(chars)로 절단, 넘치면 "…" 부착. */
export function firstLine(text: string | undefined, max: number): string | undefined {
  if (!text) return undefined;
  const line = text
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) return undefined;
  return truncateChars(line, max);
}

// 요청 문장 판정과 인삿말 판정은 **언어별 규칙**이라 i18n/textRules.ts에 산다.
// 한국어는 요청이 어미에 실리고 영어는 문두에 실려서, 목록을 번역하는 게 아니라
// 닻이 통째로 뒤집힌다 — 그 차이를 규칙 쪽에 두고 여기서는 적용만 한다.

/** 줄바꿈 → 문장 종결 부호(`. ! ? … 。`) 순으로 나눠, 내용 있는 조각만 남긴다. */
function splitSentences(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    for (const raw of line.split(/[.!?…。]+/)) {
      const frag = raw.trim();
      // 부호·공백뿐인 조각 제거(문자·숫자가 하나라도 있어야 조각으로 인정).
      if (frag.length > 0 && /[가-힣A-Za-z0-9]/.test(frag)) out.push(frag);
    }
  }
  return out;
}

/** 조각 점수: 끝 부호를 무시하고 지금 언어의 요청 규칙에 맞으면 2, 아니면 0. */
function scoreFragment(fragment: string): number {
  const core = fragment.replace(/[\s.?!~…]+$/u, "");
  return currentTextRules().requestPatterns.some((re) => re.test(core)) ? 2 : 0;
}

/** 인삿말뿐인(짧은) 조각인가. */
function isGreetingOnly(fragment: string): boolean {
  const rules = currentTextRules();
  return rules.greetingStart.test(fragment) && Array.from(fragment).length <= rules.greetingMaxChars;
}

/**
 * 프롬프트에서 "요청 문장"을 고른다(절단 없음 — 표시 쪽에서 truncateChars).
 * 한국어 프롬프트는 맥락 서술로 시작해 실제 요청이 끝에 오는 경우가 많으므로,
 * 요청·명령·소망 어미로 끝나는 조각을 우선하고 동점이면 뒤쪽(마지막) 조각을 쓴다.
 * 요청 어미가 하나도 없으면 마지막 조각, 내용 없으면 undefined(이슈 #44 작업 A).
 */
export function requestSentence(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const fragments = splitSentences(text);
  if (fragments.length === 0) return undefined;
  // 인삿말뿐인 조각은 후보에서 뺀다. 전부 인삿말이면 다시 전체를 후보로.
  const candidates = fragments.filter((f) => !isGreetingOnly(f));
  const pool = candidates.length > 0 ? candidates : fragments;
  let best = pool[0];
  let bestScore = scoreFragment(best);
  for (let i = 1; i < pool.length; i++) {
    const score = scoreFragment(pool[i]);
    // >= 로 동점 시 뒤쪽(마지막) 조각을 선택한다.
    if (score >= bestScore) {
      best = pool[i];
      bestScore = score;
    }
  }
  return best;
}

/**
 * 라벨 소스에서 머리 위 라벨의 두 줄(line1/line2)을 파생한다.
 * TaskLabelLayer와 터미널 요약 표시가 같은 규칙을 공유하도록 한 곳에 모은 것
 * (이슈 #44 T1/T2). 절단 폭은 표시처마다 다르므로 opts로 받는다.
 *
 * - line1 = 프로젝트명 · 목표. 프로젝트명은 `projectLabel(projectCwd(label, dir))` —
 *   세션이 시작 폴더 하위(워크트리 등)로 옮겨가도 시작 폴더 이름을 유지하고, 다른
 *   프로젝트로 이탈했을 때만 hook cwd를 쓴다. 세션이 홈에서 떴으면 프로젝트명이 없다.
 *   목표는 LLM 요약 > 저장된 요청 문장 폴백 > 첫 프롬프트의 요청 문장.
 *   `opts.branch`를 주면 프로젝트명 뒤에 `(브랜치)`를 붙인다 — 호출부가
 *   effectiveCwd(세션 cwd 우선)로 조회한 값이라 워크트리로 옮기면 그 브랜치가
 *   뜬다. 비저장소·detached HEAD는 호출부가 아예 넘기지 않으므로 여기선 유/무만
 *   본다. 프로젝트명이 없으면(cwd 부재) 브랜치도 붙이지 않는다 — 괄호만 뜬
 *   라벨은 읽을 수 없다.
 * - line2 = 실황(assistant 내레이션 > 도구 요약) > LLM 지시 요약 > 최신 프롬프트
 *   요청 문장. currentSummary는 지시 요약이라 턴 중 실황보다 오래됐다(이슈 #43).
 *
 * 빈 결과는 undefined로 흘려 옵셔널 흐름을 유지한다.
 */
export function deriveTaskLabelLines(
  label: AgentTaskLabel | undefined,
  dir: SessionDir | undefined,
  opts: {
    goalMax: number;
    currentMax: number;
    branch?: string;
    hideProject?: boolean;
    worktreeTitle?: (name: string) => string | undefined;
  }
): { line1?: string; line2?: string } {
  // 프로젝트명은 정체성 앵커 기준 — hook cwd가 세션 시작 폴더 하위면 시작 폴더를
  // 유지한다(워크트리로 cd해도 폴더명이 브랜치명으로 덮이지 않도록). 홈 세션은 없음.
  // 시작 폴더가 워크트리면 `저장소 ⎇ 업무 제목`(projectLabel).
  // `hideProject`(타워에서 자기 저장소 층 책상에 앉음 — 층 간판이 이름)면 이름은 빼고 `⎇ 브랜치`로.
  const project = projectLabel(projectCwd(label, dir), opts);
  const goal =
    label?.goal ??
    (truncateChars(
      label?.goalFallback ?? requestSentence(label?.firstPromptText) ?? "",
      opts.goalMax
    ) || undefined);
  const line1 = [project, goal].filter(Boolean).join(" · ") || undefined;
  const line2 =
    firstLine(label?.latestAssistantText, opts.currentMax) ??
    firstLine(label?.latestToolText, opts.currentMax) ??
    label?.currentSummary ??
    (truncateChars(requestSentence(label?.latestPromptText) ?? "", opts.currentMax) ||
      undefined);
  return { line1, line2 };
}

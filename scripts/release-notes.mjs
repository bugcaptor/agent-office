#!/usr/bin/env node
// 릴리즈 노트 만들기
//
// 사용법:
//   node scripts/release-notes.mjs <vX.Y.Z> [--out <파일>] [--no-ai]
//
// 직전 vX.Y.Z 태그부터 이 태그까지의 커밋 제목을 모아 간결한 한국어 불릿 목록을 만든다.
// ANTHROPIC_API_KEY가 있으면 Claude가 사용자 관점으로 묶어 요약하고, 없거나 실패하면
// 커밋 제목을 괄호 앞까지 잘라 그대로 나열한다. 어느 쪽이든 설치 안내를 덧붙인다.
// GITHUB_REPOSITORY가 있으면 전체 변경 비교 링크도 붙인다.

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MODEL = "claude-opus-5-5";

function git(...args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function previousTag(tag) {
  try {
    return git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*.[0-9]*.[0-9]*", `${tag}^`);
  } catch {
    return null; // 첫 릴리즈
  }
}

function commitSubjects(prev, tag) {
  const range = prev ? `${prev}..${tag}` : tag;
  return git("log", "--no-merges", "--reverse", "--format=%s", range)
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && !/^v?\.?\d+\.\d+\.\d+$/.test(s) && !/^버전.*올림$/.test(s));
}

// 커밋 제목은 "주제: 세부(긴 설명…)" 꼴이 많다. 괄호 앞까지만 남긴다.
function shorten(subject) {
  let s = subject.replace(/\s*\(.*$/s, "").trim() || subject;
  if (s.length > 100) s = `${s.slice(0, 99)}…`;
  return s;
}

function plainNotes(subjects) {
  const seen = new Set();
  const lines = [];
  for (const s of subjects.map(shorten)) {
    if (seen.has(s)) continue;
    seen.add(s);
    lines.push(`- ${s}`);
  }
  return lines.join("\n");
}

const SYSTEM = `너는 데스크톱 앱 agent-office(여러 AI 코딩 에이전트의 터미널 세션을 픽셀 오피스 씬으로 보여 주는 Tauri 앱)의 릴리즈 노트를 쓴다.
입력은 직전 릴리즈 이후의 커밋 제목 목록이다. 이것을 앱 사용자가 읽을 간결한 한국어 불릿 목록으로 요약한다.

규칙:
- 출력은 "- "로 시작하는 불릿 줄만. 머리말·제목·맺음말·코드 블록 없이.
- 같은 기능의 여러 커밋(예: "작업 큐 1~5")은 한 줄로 묶는다. 기능 이름을 앞에 두고 콜론 뒤에 핵심만.
- 한 줄은 짧게(대략 80자 이내). 내부 함수명·파일명·테스트·문서·i18n 언어 수 같은 구현 세부는 뺀다.
- 새 기능을 먼저, 그다음 개선, 마지막에 "안정성 수정: …" 한 줄로 버그 수정을 모은다.
- 사용자에게 안 보이는 리팩터링·테스트·문서만 바꾼 커밋은 뺀다.
- 전체 6~15줄.

문체 예:
- 업무 수신함: 에이전트가 office-task로 태스크를 만들고 고치고 지우고 완료 처리
- 사용량: OpenRouter 키 사용액, OpenCode Go 구독 사용량 표시
- 안정성 수정: 설정·프로필 손상 방지, 단일 인스턴스 보호 등`;

async function aiNotes(tag, prev, subjects) {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic();
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium" },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: `릴리즈 ${tag} (직전: ${prev ?? "없음"}) 커밋 제목 ${subjects.length}개:\n\n${subjects.map((s) => `* ${s}`).join("\n")}`,
      },
    ],
  });
  if (response.stop_reason !== "end_turn") {
    throw new Error(`요약이 끝나지 않았습니다(stop_reason: ${response.stop_reason})`);
  }
  const text = response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
  const bullets = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^[-*] /.test(l))
    .map((l) => `- ${l.slice(2).trim()}`);
  if (!bullets.length) throw new Error("요약에 불릿 줄이 없습니다");
  return bullets.join("\n");
}

const INSTALL = `### 설치
- macOS(Apple Silicon 전용): \`agent-office_<버전>_aarch64.dmg\`. 공증하지 않은 앱이라 첫 실행에 경고가 뜨면 **시스템 설정 → 개인정보 보호 및 보안** → 아래로 스크롤 → **"확인 없이 열기"**. 터미널에서는 \`xattr -dr com.apple.quarantine /Applications/agent-office.app\`
- Windows(x64): \`agent-office_<버전>_x64-setup.exe\``;

async function main() {
  const args = process.argv.slice(2);
  const outAt = args.indexOf("--out");
  const out = outAt >= 0 ? args[outAt + 1] : null;
  const tag = args.find((a, i) => !a.startsWith("--") && (outAt < 0 || i !== outAt + 1));
  if (!tag) {
    console.error("사용법: node scripts/release-notes.mjs <vX.Y.Z> [--out <파일>] [--no-ai]");
    process.exit(1);
  }
  const useAi = !args.includes("--no-ai") && Boolean(process.env.ANTHROPIC_API_KEY);

  const prev = previousTag(tag);
  const subjects = commitSubjects(prev, tag);
  let body;
  if (!subjects.length) {
    body = "- 사용자에게 보이는 변경 없음";
  } else if (useAi) {
    try {
      body = await aiNotes(tag, prev, subjects);
      console.error(`Claude가 커밋 ${subjects.length}개를 요약했습니다.`);
    } catch (error) {
      console.error(`Claude 요약 실패, 커밋 제목으로 대신합니다: ${error.message}`);
      body = plainNotes(subjects);
    }
  } else {
    console.error("ANTHROPIC_API_KEY가 없어 커밋 제목으로 노트를 만듭니다.");
    body = plainNotes(subjects);
  }

  const version = tag.replace(/^v/, "");
  const parts = [body, "", INSTALL.replaceAll("<버전>", version)];
  const repo = process.env.GITHUB_REPOSITORY;
  if (repo && prev) parts.push("", `**전체 변경**: https://github.com/${repo}/compare/${prev}...${tag}`);
  const notes = `${parts.join("\n")}\n`;

  if (out) writeFileSync(out, notes);
  else process.stdout.write(notes);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

#!/usr/bin/env node
// 릴리즈 노트 만들기
//
// 사용법:
//   node scripts/release-notes.mjs <태그|ref> [--local] [--body-only] [--no-ai] [--out <파일>]
//
// 직전 vX.Y.Z 태그부터 <태그|ref>까지의 커밋 제목을 모아 간결한 한국어 불릿 목록을 만든다.
//
//   --local      이 컴퓨터에서 요약한다: claude -p → codex exec → 로컬 모델(Ollama·LM Studio)
//                순으로 되는 것을 쓴다. npm run release가 태그 메시지에 넣을 노트를 만들 때 쓴다.
//   (기본, CI)   주석 태그 메시지 본문에 불릿이 있으면 그것을 쓴다. 없으면 ANTHROPIC_API_KEY로
//                Claude API 요약.
//   --no-ai      요약하지 않는다.
//   어느 방법도 안 되면 커밋 제목을 괄호 앞까지 잘라 나열한다.
//   --body-only  불릿만 출력한다. 없으면 설치 안내와(GITHUB_REPOSITORY가 있으면) 비교 링크를 덧붙인다.
//
// 로컬 모델 선택: RELEASE_NOTES_LOCAL_MODEL(없으면 서버의 첫 모델),
// 주소: OLLAMA_HOST(기본 http://localhost:11434), LMSTUDIO_URL(기본 http://localhost:1234).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API_MODEL = "claude-opus-5-5";
const CLI_TIMEOUT_MS = 5 * 60 * 1000;
const log = (message) => console.error(message);

function git(...args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function previousTag(ref) {
  try {
    return git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*.[0-9]*.[0-9]*", `${ref}^`);
  } catch {
    return null; // 첫 릴리즈
  }
}

function commitSubjects(prev, ref) {
  const range = prev ? `${prev}..${ref}` : ref;
  return git("log", "--no-merges", "--reverse", "--format=%s", range)
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && !/^v?\.?\d+\.\d+\.\d+$/.test(s) && !/^버전.*올림$/.test(s));
}

function bulletsOf(text) {
  const lines = String(text ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^[-*] /.test(l))
    .map((l) => `- ${l.slice(2).trim()}`);
  return lines.length ? lines.join("\n") : null;
}

// 커밋 제목은 "주제: 세부(긴 설명…)" 꼴이 많다. 괄호 앞까지만 남긴다.
function shorten(subject) {
  let s = subject.replace(/\s*\(.*$/s, "").trim() || subject;
  if (s.length > 100) s = `${s.slice(0, 99)}…`;
  return s;
}

function plainNotes(subjects) {
  return [...new Set(subjects.map(shorten))].map((s) => `- ${s}`).join("\n");
}

// 주석 태그 메시지 본문(첫 줄 제외). 경량 태그·태그 없음이면 null.
function tagMessageNotes(ref) {
  try {
    if (git("cat-file", "-t", `refs/tags/${ref}`) !== "tag") return null;
    return bulletsOf(git("tag", "-l", "--format=%(contents:body)", ref));
  } catch {
    return null;
  }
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

function userPrompt(ref, prev, subjects) {
  return `릴리즈 ${ref} (직전: ${prev ?? "없음"}) 커밋 제목 ${subjects.length}개:\n\n${subjects.map((s) => `* ${s}`).join("\n")}`;
}

// 프로젝트 안내 파일(CLAUDE.md·AGENTS.md)을 읽지 않도록 빈 임시 폴더에서 돌린다.
function inScratch(fn) {
  const dir = mkdtempSync(join(tmpdir(), "release-notes-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function viaClaudeCli(prompt) {
  return inScratch((cwd) =>
    execFileSync(
      "claude",
      ["-p", "--tools", "", "--no-session-persistence", "--strict-mcp-config", "--output-format", "text", "--system-prompt", SYSTEM],
      { cwd, input: prompt, encoding: "utf8", timeout: CLI_TIMEOUT_MS, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 16 << 20 },
    ),
  );
}

function viaCodexCli(prompt) {
  return inScratch((cwd) => {
    const out = join(cwd, "last.txt");
    execFileSync(
      "codex",
      ["exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "--color", "never", "-o", out, "-"],
      { cwd, input: `${SYSTEM}\n\n${prompt}`, encoding: "utf8", timeout: CLI_TIMEOUT_MS, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 16 << 20 },
    );
    return readFileSync(out, "utf8");
  });
}

async function fetchJson(url, body) {
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(body ? CLI_TIMEOUT_MS : 2000),
  });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function viaOllama(prompt) {
  const base = (process.env.OLLAMA_HOST ?? "http://localhost:11434").replace(/\/$/, "");
  const model = process.env.RELEASE_NOTES_LOCAL_MODEL ?? (await fetchJson(`${base}/api/tags`)).models?.[0]?.name;
  if (!model) throw new Error("Ollama에 받은 모델이 없습니다");
  log(`  Ollama 모델: ${model}`);
  const res = await fetchJson(`${base}/api/chat`, {
    model,
    stream: false,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: prompt },
    ],
  });
  return res.message?.content;
}

async function viaLmStudio(prompt) {
  const base = (process.env.LMSTUDIO_URL ?? "http://localhost:1234").replace(/\/$/, "");
  const model = process.env.RELEASE_NOTES_LOCAL_MODEL ?? (await fetchJson(`${base}/v1/models`)).data?.[0]?.id;
  if (!model) throw new Error("LM Studio에 불러온 모델이 없습니다");
  log(`  LM Studio 모델: ${model}`);
  const res = await fetchJson(`${base}/v1/chat/completions`, {
    model,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: prompt },
    ],
  });
  return res.choices?.[0]?.message?.content;
}

async function viaApi(prompt) {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic();
  const response = await client.beta.messages.create({
    model: API_MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium" },
    system: SYSTEM,
    messages: [{ role: "user", content: prompt }],
  });
  if (response.stop_reason !== "end_turn") {
    throw new Error(`요약이 끝나지 않았습니다(stop_reason: ${response.stop_reason})`);
  }
  return response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}

async function firstWorking(prompt, summarizers) {
  for (const [name, run] of summarizers) {
    try {
      log(`${name}로 요약 중…`);
      const bullets = bulletsOf(await run(prompt));
      if (bullets) {
        log(`${name}로 요약했습니다.`);
        return bullets;
      }
      log(`  ${name}: 불릿 줄이 없는 응답`);
    } catch (error) {
      const detail = error.code === "ENOENT" ? "설치되어 있지 않음" : (error.stderr?.toString().trim().split("\n").pop() || error.message);
      log(`  ${name} 실패: ${detail}`);
    }
  }
  return null;
}

const INSTALL = `### 설치
- macOS(Apple Silicon 전용): \`agent-office_<버전>_aarch64.dmg\`. 공증하지 않은 앱이라 첫 실행에 경고가 뜨면 **시스템 설정 → 개인정보 보호 및 보안** → 아래로 스크롤 → **"확인 없이 열기"**. 터미널에서는 \`xattr -dr com.apple.quarantine /Applications/agent-office.app\`
- Windows(x64): \`agent-office_<버전>_x64-setup.exe\``;

async function main() {
  const args = process.argv.slice(2);
  const outAt = args.indexOf("--out");
  const out = outAt >= 0 ? args[outAt + 1] : null;
  const ref = args.find((a, i) => !a.startsWith("--") && (outAt < 0 || i !== outAt + 1));
  if (!ref) {
    console.error("사용법: node scripts/release-notes.mjs <태그|ref> [--local] [--body-only] [--no-ai] [--out <파일>]");
    process.exit(1);
  }
  const local = args.includes("--local");
  const noAi = args.includes("--no-ai");

  const prev = previousTag(ref);
  const subjects = commitSubjects(prev, ref);
  let body = null;
  if (!subjects.length) {
    body = "- 사용자에게 보이는 변경 없음";
  } else if (!noAi) {
    const prompt = userPrompt(ref, prev, subjects);
    if (local) {
      body = await firstWorking(prompt, [
        ["claude -p", viaClaudeCli],
        ["codex exec", viaCodexCli],
        ["Ollama", viaOllama],
        ["LM Studio", viaLmStudio],
      ]);
    } else {
      body = tagMessageNotes(ref);
      if (body) log("태그 메시지의 노트를 씁니다.");
      else if (process.env.ANTHROPIC_API_KEY) body = await firstWorking(prompt, [["Claude API", viaApi]]);
      else log("태그 메시지에 노트가 없고 ANTHROPIC_API_KEY도 없습니다.");
    }
  }
  if (!body) {
    log("커밋 제목으로 노트를 만듭니다.");
    body = plainNotes(subjects);
  }

  const parts = [body];
  if (!args.includes("--body-only")) {
    parts.push("", INSTALL.replaceAll("<버전>", ref.replace(/^v/, "")));
    const repo = process.env.GITHUB_REPOSITORY;
    if (repo && prev) parts.push("", `**전체 변경**: https://github.com/${repo}/compare/${prev}...${ref}`);
  }
  const notes = `${parts.join("\n")}\n`;

  if (out) writeFileSync(out, notes);
  else process.stdout.write(notes);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

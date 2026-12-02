#!/usr/bin/env node
// 릴리즈 시작 스크립트
//
// 사용법:
//   node scripts/release.mjs [patch|minor|major|x.y.z] [--remote <이름>] [--no-push] [--no-ai]
//     직전 태그 이후 커밋을 이 컴퓨터에서 요약해(scripts/release-notes.mjs --local) 화면에 보이고,
//     버전 5개 파일을 올린 "버전을 x.y.z로 올림" 커밋과 노트를 메시지로 담은 vX.Y.Z 주석 태그를
//     만든 뒤 main과 태그를 GitHub 원격(기본 `github`)에 푸시한다. 태그 푸시가
//     .github/workflows/release.yml을 시작하고, 워크플로는 태그 메시지의 노트를 쓴다.
//     --no-push면 로컬에서 멈춘다. --no-ai면 요약 없이 커밋 제목을 나열한다.
//   node scripts/release.mjs --check <vX.Y.Z>
//     태그와 버전 5개 파일이 모두 같은지 확인한다(워크플로가 쓴다).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const VERSION_FILES = [
  "package.json",
  "package-lock.json",
  "src-tauri/Cargo.toml",
  "src-tauri/Cargo.lock",
  "src-tauri/tauri.conf.json",
];

function fail(message) {
  console.error(`오류: ${message}`);
  process.exit(1);
}

function git(...args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function read(relPath) {
  return readFileSync(join(ROOT, relPath), "utf8");
}

function cargoVersion(relPath) {
  return /name = "agent-office"\r?\nversion = "([^"]*)"/.exec(read(relPath))?.[1];
}

function versions() {
  const lock = JSON.parse(read("package-lock.json"));
  return {
    "package.json": JSON.parse(read("package.json")).version,
    "package-lock.json": lock.version,
    'package-lock.json packages[""]': lock.packages?.[""]?.version,
    "src-tauri/Cargo.toml": cargoVersion("src-tauri/Cargo.toml"),
    "src-tauri/Cargo.lock": cargoVersion("src-tauri/Cargo.lock"),
    "src-tauri/tauri.conf.json": JSON.parse(read("src-tauri/tauri.conf.json")).version,
  };
}

function check(tag) {
  const m = /^v(\d+\.\d+\.\d+)$/.exec(tag ?? "");
  if (!m) fail(`태그 형식은 vX.Y.Z여야 합니다: "${tag ?? ""}"`);
  const wrong = Object.entries(versions()).filter(([, v]) => v !== m[1]);
  if (wrong.length) {
    for (const [file, v] of wrong) console.error(`  ${file}: ${v ?? "(없음)"}`);
    fail(`태그 ${tag}와 버전이 다른 파일이 있습니다. npm run bump로 맞춘 뒤 다시 태그하세요.`);
  }
  console.log(`버전 확인: ${tag} = 5개 파일 모두 ${m[1]}`);
}

function release(args) {
  const noPush = args.includes("--no-push");
  const remoteAt = args.indexOf("--remote");
  const remote = remoteAt >= 0 ? args[remoteAt + 1] : "github";
  if (!remote || remote.startsWith("--")) fail("--remote 뒤에 원격 이름이 필요합니다.");
  const kind = args.find((a, i) => !a.startsWith("--") && (remoteAt < 0 || i !== remoteAt + 1)) ?? "patch";

  if (git("status", "--porcelain")) fail("작업 트리가 깨끗하지 않습니다. 커밋하거나 치운 뒤 실행하세요.");
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  if (branch !== "main") fail(`main 브랜치에서만 릴리즈합니다(지금: ${branch}).`);
  if (!noPush) git("remote", "get-url", remote); // 원격이 없으면 여기서 멈춘다

  // 요약이 실패해 멈추더라도 저장소가 바뀌지 않도록 버전을 올리기 전에 노트를 만든다.
  const notesArgs = [join(ROOT, "scripts/release-notes.mjs"), "HEAD", "--body-only", args.includes("--no-ai") ? "--no-ai" : "--local"];
  const notes = execFileSync(process.execPath, notesArgs, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
  console.log(`\n릴리즈 노트:\n${notes}\n`);

  execFileSync(process.execPath, [join(ROOT, "scripts/bump-version.mjs"), kind], { cwd: ROOT, stdio: "inherit" });
  const version = JSON.parse(read("package.json")).version;
  const tag = `v${version}`;
  if (git("tag", "--list", tag)) {
    git("checkout", "--", ...VERSION_FILES);
    fail(`태그 ${tag}가 이미 있습니다. 버전 파일을 되돌렸습니다.`);
  }
  check(tag);

  git("add", ...VERSION_FILES);
  git("commit", "-m", `버전을 ${version}로 올림`);
  const scratch = mkdtempSync(join(tmpdir(), "release-tag-"));
  try {
    const messageFile = join(scratch, "message.txt");
    writeFileSync(messageFile, `${tag}\n\n${notes}\n`);
    git("tag", "-a", tag, "-F", messageFile, "--cleanup=verbatim");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  console.log(`커밋과 태그를 만들었습니다: ${tag}`);

  if (noPush) {
    console.log(`푸시하지 않았습니다. 릴리즈를 시작하려면: git push ${remote} main && git push ${remote} ${tag}`);
    return;
  }
  execFileSync("git", ["push", remote, "main"], { cwd: ROOT, stdio: "inherit" });
  execFileSync("git", ["push", remote, tag], { cwd: ROOT, stdio: "inherit" });
  console.log(`${remote}에 ${tag}를 푸시했습니다. GitHub Actions의 release 워크플로가 빌드·게시합니다.`);
}

const args = process.argv.slice(2);
if (args[0] === "--check") check(args[1]);
else release(args);

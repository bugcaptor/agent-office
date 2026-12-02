#!/usr/bin/env node
// CI의 macOS 빌드가 안 될 때(GitHub macOS arm64 러너 부족 등) 이 Mac에서 릴리즈 DMG를 대신 올린다.
//
// 사용법:
//   node scripts/release-mac-local.mjs [vX.Y.Z] [--no-publish] [--dry-run] [--remote <이름>]
//     태그(기본: package.json 버전) 커밋을 빌드해 자체 서명 인증서("Agent Office Local
//     Signing", AGENT_OFFICE_SIGNING_CN로 변경)로 서명한 aarch64 DMG를 굽고, scripts/verify-dmg.sh로
//     인증서 서명을 확인한 뒤 GitHub 릴리즈(초안)에 올린다. 릴리즈에 Windows exe도 있으면
//     게시하고 Latest로 표시한다(--no-publish면 초안으로 둔다). --dry-run은 굽고 확인만 한다.
//
// - 지금 체크아웃이 태그 커밋이고 깨끗하면 여기서 굽고, 아니면 임시 git worktree에 태그를 꺼내
//   굽는다(Rust 빌드 캐시는 이 저장소의 src-tauri/target을 같이 쓴다).
// - 릴리즈는 워크플로의 첫 작업이 만든 초안이어야 한다. 없으면 태그 푸시부터 한다.
// - 같은 이름의 DMG는 덮어쓴다. 나중에 CI의 macOS 작업이 성공해도 같은 인증서라 결과가 같다.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SIGN_CN = process.env.AGENT_OFFICE_SIGNING_CN ?? "Agent Office Local Signing";

function fail(message) {
  console.error(`오류: ${message}`);
  process.exit(1);
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) fail(`${cmd} ${args.join(" ")} 실패(종료 코드 ${r.status})`);
}

function out(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
}

function githubRepo(remote) {
  const url = out("git", ["remote", "get-url", remote]);
  const m = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url);
  if (!m) fail(`원격 ${remote}가 GitHub 저장소가 아닙니다: ${url}`);
  return m[1];
}

function signingIdentity() {
  const list = out("security", ["find-identity", "-p", "codesigning"]);
  const line = list.split("\n").find((l) => l.includes(`"${SIGN_CN}"`));
  const hash = line && /\b([0-9A-F]{40})\b/.exec(line)?.[1];
  if (!hash) fail(`키체인에 코드 서명 인증서 "${SIGN_CN}"가 없습니다(npm run cert:mac, docs/macos-signing.md).`);
  return hash;
}

function main() {
  const args = process.argv.slice(2);
  const remoteAt = args.indexOf("--remote");
  const remote = remoteAt >= 0 ? args[remoteAt + 1] : "github";
  const publish = !args.includes("--no-publish");
  const dryRun = args.includes("--dry-run");
  const tag =
    args.find((a, i) => !a.startsWith("--") && (remoteAt < 0 || i !== remoteAt + 1)) ??
    `v${JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version}`;
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) fail(`태그 형식은 vX.Y.Z여야 합니다: ${tag}`);
  if (process.platform !== "darwin" || process.arch !== "arm64") fail("Apple Silicon Mac에서만 굽습니다(릴리즈 DMG는 aarch64).");

  const repo = githubRepo(remote);
  const gh = (...a) => out("gh", [...a, "-R", repo]);
  let release;
  try {
    release = JSON.parse(gh("release", "view", tag, "--json", "isDraft,assets"));
  } catch {
    fail(`${repo}에 ${tag} 릴리즈가 없습니다. 태그를 푸시해 워크플로가 초안을 만들게 하세요.`);
  }
  try {
    out("git", ["fetch", "--quiet", remote, `refs/tags/${tag}:refs/tags/${tag}`]);
  } catch {
    // 이미 같은 태그가 있으면 그대로 쓴다.
  }
  const tagCommit = out("git", ["rev-parse", `${tag}^{commit}`]);
  const identity = signingIdentity();
  console.log(`${tag} (${tagCommit.slice(0, 8)}) → ${repo}, 서명 인증서 ${identity}`);

  // 빌드할 곳: 지금 체크아웃이 태그 그대로면 여기, 아니면 임시 worktree.
  const here = out("git", ["rev-parse", "HEAD"]) === tagCommit && !out("git", ["status", "--porcelain"]);
  let workdir = ROOT;
  let scratch = null;
  if (!here) {
    scratch = mkdtempSync(join(tmpdir(), "agent-office-release-"));
    workdir = join(scratch, "src");
    console.log(`지금 체크아웃이 ${tag}가 아니라 임시 worktree에서 굽습니다: ${workdir}`);
    run("git", ["worktree", "add", "--detach", workdir, tagCommit]);
  }
  try {
    if (!here) run("npm", ["ci"], { cwd: workdir });
    const env = {
      ...process.env,
      APPLE_SIGNING_IDENTITY: identity,
      CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? join(ROOT, "src-tauri", "target"),
    };
    const dmgDir = join(env.CARGO_TARGET_DIR, "release", "bundle", "dmg");
    const dmgName = `agent-office_${tag.slice(1)}_aarch64.dmg`;
    rmSync(join(dmgDir, dmgName), { force: true });
    run(process.execPath, [join(workdir, "scripts/build-bundle.mjs"), "--bundles", "dmg"], { cwd: workdir, env });

    const dmg = join(dmgDir, dmgName);
    if (!existsSync(dmg)) fail(`DMG가 없습니다: ${dmg} (있는 파일: ${readdirSync(dmgDir).join(", ")})`);
    run("bash", [join(ROOT, "scripts/verify-dmg.sh"), dmg, "--require-cert"]);

    if (dryRun) {
      console.log(`--dry-run: 올리지 않습니다. ${dmg}`);
      return;
    }
    run("gh", ["release", "upload", tag, dmg, "--clobber", "-R", repo]);
    console.log(`올렸습니다: ${dmgName}`);
  } finally {
    if (scratch) {
      spawnSync("git", ["worktree", "remove", "--force", workdir], { cwd: ROOT, stdio: "inherit" });
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  const hasExe = release.assets.some((a) => a.name === `agent-office_${tag.slice(1)}_x64-setup.exe`);
  if (!release.isDraft) {
    console.log(`${tag}는 이미 게시된 릴리즈라 DMG만 바꿨습니다.`);
  } else if (!publish) {
    console.log("--no-publish: 초안으로 둡니다.");
  } else if (!hasExe) {
    console.log("Windows exe가 아직 없어 초안으로 둡니다. CI Windows 작업이 끝난 뒤 다시 실행하거나 직접 게시하세요.");
  } else {
    run("gh", ["release", "edit", tag, "--draft=false", "--latest", "-R", repo]);
    console.log(`${tag}를 게시하고 Latest로 표시했습니다: https://github.com/${repo}/releases/tag/${tag}`);
  }
}

main();

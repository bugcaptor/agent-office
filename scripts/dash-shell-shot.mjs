// scripts/dash-shell-shot.mjs
//
// 웹 상태판의 셸 탭(머신 셸, src-tauri/web/shell.js)을 가짜 API로 띄워 폰 크기로 찍는다.
//   node scripts/dash-shell-shot.mjs [출력 폴더(기본 /tmp/dash-shell-shot)]
// 찍고 확인하는 것: 꺼진 셸의 [셸 열기], 말 → 명령 제안 카드(위험 표시·수정·실행), `!` 직접 실행, 실행 중 칸(출력 꼬리·Ctrl-C),
// 명령 기록(최신이 위, 종료 코드, 결과 설명, 긴 출력 접기), LLM이 없을 때 안내, 연동 머신 고르기(`?machine=`).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-shell-shot");
const files = {
  "/": ["src-tauri/web/dash.html", "text/html; charset=utf-8"],
  "/dash.css": ["src-tauri/web/dash.css", "text/css; charset=utf-8"],
  "/dash.js": ["src-tauri/web/dash.js", "text/javascript; charset=utf-8"],
  "/theme.js": ["src-tauri/web/theme.js", "text/javascript; charset=utf-8"],
  "/boot.js": ["src-tauri/web/boot.js", "text/javascript; charset=utf-8"],
  "/tasks.js": ["src-tauri/web/tasks.js", "text/javascript; charset=utf-8"],
  "/shell.js": ["src-tauri/web/shell.js", "text/javascript; charset=utf-8"],
};
const assets = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, [f, type]]) => [k, [await readFile(resolve(f), "utf8"), type]])));
const now = Date.now();
const characters = [
  { agentId: "a", name: "에이다", role: "개발", session: null, turn: null, asks: [], cli: null, atPrompt: null, queue: { items: [] } },
];
let shellRev = 3;
const machines = [{ id: "d1", name: "스튜디오", online: true, count: 0 }];
const remoteShell = { running: false, sessionId: null, phase: "unknown", blocks: [], rev: 0, llm: true, explain: true };
let shell = {
  running: false,
  sessionId: "s1", shell: "zsh", cwd: "/Users/me/work/site", phase: "prompt", rev: shellRev, llm: true, explain: true, live: [],
  blocks: [
    { id: 1, command: "git status", cwd: "/Users/me/work/site", startedAt: now - 120000, endedAt: now - 119500, exit: 0,
      output: "On branch main\nnothing to commit, working tree clean", lines: 2, dropped: 0, fullscreen: false, origin: "web",
      explanation: { state: "done", text: "main 브랜치이고 바뀐 파일이 없습니다.", source: "4090 PC" } },
    { id: 2, command: "npm test", cwd: "/Users/me/work/site", startedAt: now - 60000, endedAt: now - 45000, exit: 1,
      output: Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n") + "\nFAIL src/app.test.ts\n  expected 2, got 3", lines: 32, dropped: 0, fullscreen: false, origin: "terminal",
      explanation: { state: "done", text: "테스트 하나가 실패했습니다. app.test.ts에서 2를 기대했지만 3이 나왔습니다.", source: "4090 PC" } },
  ],
};
const posts = [];
const send = (res, data) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ ok: true, data })); };
const fail = (res, error) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ ok: false, error })); };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (assets[url.pathname]) { res.setHeader("content-type", assets[url.pathname][1]); return res.end(assets[url.pathname][0]); }
  if (url.pathname === "/api/state") return send(res, { app: "0.0.0", host: "집 맥미니", rev: "r1", characters, machines, officeAgent: { session: null }, folders: [], home: "/Users/me", outputAt: {}, now: Date.now() });
  if (url.pathname === "/api/usage") return send(res, {});
  if (url.pathname === "/api/tasks") return send(res, { rev: "t1", open: [], done: [] });
  if (url.pathname === "/api/shell" && req.method === "GET") {
    if (url.searchParams.get("machine") === "d1") return send(res, remoteShell);
    if (url.searchParams.get("rev") === String(shell.rev)) return send(res, { same: true, rev: shell.rev });
    return send(res, shell);
  }
  if (req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : null;
    posts.push({ path: url.pathname + url.search, body: parsed });
    if (url.pathname === "/api/shell/open") {
      shell = { ...shell, running: true, rev: ++shellRev };
      return send(res, null);
    }
    if (url.pathname === "/api/shell/suggest") {
      if (parsed.text.includes("지워")) return send(res, { command: "rm -rf dist", explanation: "dist 폴더를 통째로 지웁니다.", interactive: false, risky: true, multiline: false, source: "4090 PC" });
      return send(res, { command: "du -sh * | sort -rh | head -10", explanation: "이 폴더에서 큰 항목 10개를 보여 줍니다.", interactive: false, risky: false, multiline: false, source: "4090 PC" });
    }
    if (url.pathname === "/api/shell/run") {
      if (shell.phase === "running") return fail(res, "shell-running");
      shell = { ...shell, phase: "running", rev: ++shellRev, live: ["12M\tnode_modules", "1.1M\tdist"],
        blocks: [...shell.blocks, { id: 3, command: parsed.command, cwd: shell.cwd, startedAt: Date.now(), endedAt: null, exit: null, output: "", lines: 0, dropped: 0, fullscreen: false, origin: "web", explanation: null }] };
      return send(res, null);
    }
    return send(res, null);
  }
  res.statusCode = 404; res.end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/#t=abc`;

const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: "ko-KR" });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
await mkdir(outDir, { recursive: true });
await p.goto(base);
await p.locator(".card.clickable").filter({ hasText: "에이다" }).waitFor();
// 캐릭터에는 셸 표시가 없다. 셸은 위 셸 탭에 있다.
assert.equal(await p.locator(".card.clickable").filter({ hasText: "에이다" }).locator(".chip.cli").count(), 0);
await p.locator("#nav").getByRole("button", { name: "셸" }).click();
// 꺼진 셸은 [셸 열기]만 보인다. 누르면 `/api/shell/open`.
await p.locator("#shstatus").getByRole("button", { name: "셸 열기" }).waitFor();
await p.screenshot({ path: `${outDir}/shell-off.png`, fullPage: true });
await p.locator("#shstatus").getByRole("button", { name: "셸 열기" }).click();
await p.locator("#shstatus").getByRole("button", { name: "셸 닫기" }).waitFor();
assert.deepEqual(posts.filter((x) => x.path.startsWith("/api/shell/open")).map((x) => x.path), ["/api/shell/open"]);
await p.locator("#shblocks .sh-block").first().waitFor();
// 기록은 최신이 위, 실패 코드와 설명이 보이고, 긴 출력은 접혀 있다.
assert.deepEqual(await p.locator("#shblocks .sh-line").allTextContents(), ["$ npm test", "$ git status"]);
assert.equal(await p.locator('#shblocks .sh-block[data-id="2"] .chip.bad').textContent(), "실패 1");
assert.equal(await p.locator('#shblocks .sh-block[data-id="2"] details.sh-out').getAttribute("open"), null);
assert.notEqual(await p.locator('#shblocks .sh-block[data-id="1"] details.sh-out').getAttribute("open"), null);
await p.screenshot({ path: `${outDir}/shell-idle.png`, fullPage: true });

// 위험한 제안은 경고와 함께, 수정 후 실행하면 고친 명령이 간다.
await p.locator("#shtext").fill("dist 지워");
await p.getByRole("button", { name: "명령 만들기" }).click();
await p.locator("#shprop .sh-prop.risky").waitFor();
await p.screenshot({ path: `${outDir}/shell-risky.png` });
await p.getByRole("button", { name: "취소" }).click();
assert.equal(await p.locator("#shprop .sh-prop").count(), 0);

await p.locator("#shtext").fill("큰 파일 보여 줘");
await p.getByRole("button", { name: "명령 만들기" }).click();
await p.locator("#shprop .sh-cmd").waitFor();
assert.equal(await p.locator("#shprop .sh-cmd").inputValue(), "du -sh * | sort -rh | head -10");
await p.getByRole("button", { name: "수정" }).click();
await p.locator("#shprop .sh-cmd").fill("du -sh * | sort -rh | head -5");
await p.screenshot({ path: `${outDir}/shell-proposal.png` });
await p.locator("#shprop").getByRole("button", { name: "실행" }).click();
await p.locator("#shstatus.busy").waitFor();
assert.deepEqual(posts.filter((x) => x.path === "/api/shell/run").map((x) => x.body.command), ["du -sh * | sort -rh | head -5"]);
assert.match(await p.locator("#shstatus .sh-tail").textContent(), /node_modules/);
await p.screenshot({ path: `${outDir}/shell-running.png` });

// 실행 중에 `!` 직접 실행은 거절 문구가 뜬다.
await p.locator("#shtext").fill("!ls");
await p.getByRole("button", { name: "바로 실행" }).click();
await p.locator("#toast.show").filter({ hasText: "명령이 실행 중입니다" }).waitFor();

// LLM이 없으면 안내가 보인다.
shell = { ...shell, llm: false, rev: ++shellRev };
await p.locator("#shask .warn-note").waitFor();

// 연동 머신을 고르면 그 머신 셸(`?machine=d1`)을 본다. 그 머신 셸은 꺼져 있다.
await p.locator("#shmachines").getByRole("button", { name: /스튜디오/ }).click();
await p.locator("#shstatus").getByRole("button", { name: "셸 열기" }).waitFor();
assert.equal(await p.locator("#shblocks .sh-block").count(), 0);
await p.locator("#shstatus").getByRole("button", { name: "셸 열기" }).click();
await p.waitForTimeout(300);
assert.ok(posts.some((x) => x.path === "/api/shell/open?machine=d1"));
await p.screenshot({ path: `${outDir}/shell-remote.png`, fullPage: true });
assert.deepEqual(errors, []);
console.log("ok", outDir);
await browser.close();
server.close();

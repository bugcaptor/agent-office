// scripts/dash-scripts-shot.mjs
//
// 웹 상태판 캐릭터 화면(다른 머신 캐릭터)의 저장소 스크립트 칸(src-tauri/web/scripts.js)을 가짜 API로 띄워 폰 크기로 찍는다.
//   node scripts/dash-scripts-shot.mjs [출력 폴더(기본 /tmp/dash-scripts-shot)]
// 찍고 확인하는 것: 켠 스크립트만 단추로 보임, 누르면 스크립트 내용과 함께 한 번 더 확인, 같은 폴더에서 작업 중이면
// 두 번째 확인(force), 실행 중 꼬리·중지, 최근 실행 블록(실패 코드·긴 출력 접기), 켠 스크립트가 없으면 칸이 없음.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-scripts-shot");
const files = {
  "/": ["src-tauri/web/dash.html", "text/html; charset=utf-8"],
  "/dash.css": ["src-tauri/web/dash.css", "text/css; charset=utf-8"],
  "/dash.js": ["src-tauri/web/dash.js", "text/javascript; charset=utf-8"],
  "/theme.js": ["src-tauri/web/theme.js", "text/javascript; charset=utf-8"],
  "/boot.js": ["src-tauri/web/boot.js", "text/javascript; charset=utf-8"],
  "/tasks.js": ["src-tauri/web/tasks.js", "text/javascript; charset=utf-8"],
  "/shell.js": ["src-tauri/web/shell.js", "text/javascript; charset=utf-8"],
  "/scripts.js": ["src-tauri/web/scripts.js", "text/javascript; charset=utf-8"],
};
const assets = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, [f, type]]) => [k, [await readFile(resolve(f), "utf8"), type]])));
const now = Date.now();
const repo = { key: "github.com/acme/app", name: "acme/app", kind: "remote" };
const characters = [
  // 이 머신 캐릭터의 스크립트는 저장소 탭으로 옮겼다(dash-repos-shot.mjs). 캐릭터 화면 칸은 다른 머신 캐릭터만(9단계 전까지).
  { agentId: "a", name: "에이다", role: "개발", cwd: "/Users/me/dev/app", repo, scripts: 2, remote: true, machine: { id: "m-studio", name: "studio", online: true }, scriptAlert: { id: "r1", label: "Push main", status: "failed", endedAt: now - 60000 },
    session: { sessionId: "s1", state: "running" }, turn: { phase: "working", at: now, since: now - 30000, agentId: "a" }, asks: [], cli: "claude", atPrompt: false, queue: { items: [] } },
  { agentId: "b", name: "보리", role: "문서", cwd: "/Users/me/notes", repo: { key: "", name: "", kind: "none" }, scripts: 0,
    session: null, turn: null, asks: [], cli: null, atPrompt: null, queue: { items: [] } },
];
let rev = 1;
const scripts = [
  { id: "s-1", label: "Pull", script: "set -eu\ngit pull --ff-only\ngit status -sb", note: "fast-forward만 합니다", by: "human", updatedAt: now - 86400000, enabled: true },
  { id: "s-2", label: "Push main", script: "set -eu\ngit push origin main", by: "에이다@Studio", updatedAt: now - 60000, enabled: true },
  { id: "s-3", label: "Reset", script: "git reset --hard", by: "에이다@Studio", updatedAt: now - 1000, enabled: false },
];
let runs = [
  { id: "r1", agentId: "a", agentName: "에이다", repoKey: repo.key, root: "/Users/me/dev/app", scriptId: "s-2", label: "Push main", script: "git push", origin: "app",
    startedAt: now - 900000, endedAt: now - 897000, exit: 1, status: "failed", output: Array.from({ length: 20 }, (_, i) => `remote: line ${i + 1}`).join("\n") + "\n! [rejected] main -> main (fetch first)", lines: 21, dropped: 0,
    timeoutSec: 600, repoState: ["ahead:2", "behind:1", "index-lock"] },
  { id: "r2", agentId: "a", agentName: "에이다", repoKey: repo.key, root: "/Users/me/dev/app", scriptId: "s-1", label: "Pull", script: "git pull", origin: "web",
    startedAt: now - 300000, endedAt: now - 297000, exit: 0, status: "ok", output: "Updating 1a2b3c4..5d6e7f8\nFast-forward\n src/main.ts | 4 ++--\n## main...origin/main", lines: 4, dropped: 0 },
];
const view = () => ({ agentId: "a", repo, root: "/Users/me/dev/app", scripts, runs, timeoutSec: 600, rev: `v${rev}` });
const posts = [];
const send = (res, data) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ ok: true, data })); };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (assets[url.pathname]) { res.setHeader("content-type", assets[url.pathname][1]); return res.end(assets[url.pathname][0]); }
  if (url.pathname === "/api/state") return send(res, { app: "0.0.0", host: "집 맥미니", rev: "r1", characters, officeAgent: { session: null }, folders: [], home: "/Users/me", outputAt: {}, now: Date.now() });
  if (url.pathname === "/api/usage") return send(res, {});
  if (url.pathname === "/api/tasks") return send(res, { rev: "t1", open: [], done: [] });
  if (url.pathname.startsWith("/api/log/")) return send(res, { epoch: 1, last: 0, attached: true, items: [] });
  if (url.pathname === "/api/scripts/a" && req.method === "GET") {
    if (url.searchParams.get("rev") === `v${rev}`) return send(res, { same: true, rev: `v${rev}` });
    return send(res, view());
  }
  if (req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : null;
    posts.push({ path: url.pathname, body: parsed });
    if (url.pathname === "/api/scripts/a/run") {
      if (!parsed.force) return send(res, { busy: ["에이다"] });
      const s = scripts.find((x) => x.id === parsed.scriptId);
      const run = { id: "r3", agentId: "a", agentName: "에이다", repoKey: repo.key, root: "/Users/me/dev/app", scriptId: s.id, label: s.label, script: s.script, origin: "web",
        startedAt: Date.now(), status: "running", output: "== fetch\nremote: Enumerating objects: 5, done.", lines: 2, dropped: 0 };
      runs = [...runs, run]; rev++;
      return send(res, { run });
    }
    if (url.pathname === "/api/scripts/a/explain") {
      runs = runs.map((r) => (r.id === parsed.runId ? { ...r, explanation: { state: "done", source: parsed.provider || "claude", text: "origin/main에 내 쪽에 없는 커밋이 있어 push가 거절됐습니다.\n다음: Pull을 누른 뒤 Push main을 다시 누르세요." } } : r)); rev++;
      return send(res, runs.find((r) => r.id === parsed.runId));
    }
    if (url.pathname === "/api/scripts/a/handoff") {
      runs = runs.map((r) => (r.id === parsed.runId ? { ...r, handedOffAt: Date.now() } : r)); rev++;
      return send(res, { outcome: "sent" });
    }
    if (url.pathname === "/api/scripts/a/stop") {
      runs = runs.map((r) => (r.status === "running" ? { ...r, status: "stopped", endedAt: Date.now() } : r)); rev++;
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

// 실패한 스크립트는 캐릭터 목록에 경고 칩과 한 번만 뜨는 알림으로 보인다.
await p.locator(".card.clickable").filter({ hasText: "에이다" }).locator(".chip.bad").waitFor();
await p.locator("#toast").filter({ hasText: "Push main" }).waitFor();
assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem("dash.scriptAlertsSeen"))), ["r1"]);
await p.screenshot({ path: `${outDir}/scripts-alert.png` });

// 켠 스크립트가 없는 캐릭터는 칸이 없다.
await p.locator(".card.clickable").filter({ hasText: "보리" }).waitFor();
await p.locator(".card.clickable").filter({ hasText: "보리" }).click();
await p.locator("#head").waitFor();
assert.equal(await p.locator("#scripts").count(), 0);
await p.locator("button.back").click();

await p.locator(".card.clickable").filter({ hasText: "에이다" }).click();
// 메시지 입력과 함께 머리 카드에 묶여 접힌다: 접힌 채로는 없고, 펼치면 사용량 줄 위에 끼워진다.
await p.locator("#head").waitFor();
assert.equal(await p.locator("#scripts").count(), 0);
await p.locator("#head .head-fold").click();
await p.locator("#scripts .btns button").first().waitFor();
assert.equal(await p.locator("#msgform ~ #scripts").count(), 1);
await p.locator("#head .head-fold").click();
await p.locator("#scripts").waitFor({ state: "detached" });
assert.equal(await p.locator("#msgform").count(), 0);
await p.locator("#head .head-fold").click();
await p.locator("#scripts .btns button").first().waitFor();
// 켠 것만 단추로 보인다.
assert.deepEqual(await p.locator("#scripts > .btns button").allTextContents(), ["▶ Pull", "▶ Push main"]);
await p.locator("#scripts").scrollIntoViewIfNeeded();
await p.screenshot({ path: `${outDir}/scripts-idle.png`, fullPage: true });

// 누르면 스크립트를 보여 주고 한 번 더 묻는다.
await p.locator("#scripts").getByRole("button", { name: "▶ Pull" }).click();
await p.locator("#scripts .sc-ask .sc-code").waitFor();
assert.match(await p.locator("#scripts .sc-code").textContent(), /git pull --ff-only/);
await p.locator("#scripts").screenshot({ path: `${outDir}/scripts-ask.png` });
await p.locator("#scripts .sc-ask").getByRole("button", { name: "실행", exact: true }).click();
// 같은 폴더에서 작업 중 → 두 번째 확인.
await p.locator("#scripts .sc-ask.warn").waitFor();
assert.match(await p.locator("#scripts .sc-ask.warn").textContent(), /에이다/);
await p.locator("#scripts").screenshot({ path: `${outDir}/scripts-busy.png` });
await p.locator("#scripts").getByRole("button", { name: "그래도 실행" }).click();
await p.locator("#scripts .sh-status.busy").waitFor();
assert.deepEqual(posts.filter((x) => x.path === "/api/scripts/a/run").map((x) => [x.body.scriptId, x.body.force]), [["s-1", false], ["s-1", true]]);
assert.match(await p.locator("#scripts .sh-tail").textContent(), /Enumerating/);
// 실행 중에는 다른 단추가 막힌다.
assert.equal(await p.locator("#scripts > .btns button").first().isDisabled(), true);
await p.locator("#scripts").screenshot({ path: `${outDir}/scripts-running.png` });
await p.locator("#scripts").getByRole("button", { name: "중지" }).click();
await p.waitForFunction(() => !document.querySelector("#scripts .sh-status.busy"));
await p.locator("#scripts .sc-runs > summary").click();
await p.locator("#scripts .sc-run").first().waitFor();
assert.equal(await p.locator('#scripts .sc-run[data-id="r1"] .chip.bad').textContent(), "실패 1");
assert.equal(await p.locator('#scripts .sc-run[data-id="r1"] details.sh-out').getAttribute("open"), null);
await p.locator("#scripts").screenshot({ path: `${outDir}/scripts-runs.png` });
// 실패 블록: 남은 저장소 상태, 설명 받기(provider 고름), 캐릭터에게 맡기기(두 번 눌러 보냄).
const fail = p.locator('#scripts .sc-run[data-id="r1"] .sc-fail');
assert.match(await fail.locator(".sc-state").textContent(), /2커밋 앞섬.*index\.lock/);
await fail.locator("select").selectOption("codex");
await fail.getByRole("button", { name: "💬 설명 받기" }).click();
await p.locator('#scripts .sc-run[data-id="r1"] .sc-expl.done').waitFor();
assert.match(await p.locator('#scripts .sc-run[data-id="r1"] .sc-expl').textContent(), /push가 거절.*codex/s);
await p.locator('#scripts .sc-run[data-id="r1"]').getByRole("button", { name: "🤝 캐릭터에게 맡기기" }).click();
await p.locator('#scripts .sc-run[data-id="r1"] .b.confirm').click();
await p.locator('#scripts .sc-run[data-id="r1"] .sc-fail .note').waitFor();
assert.deepEqual(posts.filter((x) => /explain|handoff/.test(x.path)).map((x) => [x.path.split("/").pop(), x.body.provider ?? null]), [["explain", "codex"], ["handoff", null]]);
await p.locator('#scripts .sc-run[data-id="r1"]').screenshot({ path: `${outDir}/scripts-failure.png` });
assert.deepEqual(errors, []);
console.log("ok", outDir);
await browser.close();
server.close();

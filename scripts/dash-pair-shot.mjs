// scripts/dash-pair-shot.mjs
//
// 웹 상태판의 기기 등록(초대 주소 → 앱 허용 → 기기 쿠키)과 거절 화면을 가짜 API로 확인한다. 앱·Tauri 없이 화면만 본다.
//   node scripts/dash-pair-shot.mjs [출력 폴더(기본 /tmp/dash-pair-shot)]
// 확인하는 것: 초대 주소로 열면 등록을 요청하고 확인 코드를 보임(전용 헤더·초대·기기 이름을 실어 보냄), 앱이 허용하면
// 바로 목록으로(초대는 탭에서 지움), 보기 전용 등급 표시·파일 기능을 끈 기기엔 파일 탭 없음, 예전 판이 localStorage에 둔
// 토큰은 초대로 한 번 쓰고 지움, 초대 없이 열면 안내, 거절·tailnet 거절 화면, 주소에 토큰을 싣지 않음.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-pair-shot");
const files = {
  "/": ["src-tauri/web/dash.html", "text/html; charset=utf-8"],
  "/dash.css": ["src-tauri/web/dash.css", "text/css; charset=utf-8"],
  "/dash.js": ["src-tauri/web/dash.js", "text/javascript; charset=utf-8"],
  "/theme.js": ["src-tauri/web/theme.js", "text/javascript; charset=utf-8"],
  "/boot.js": ["src-tauri/web/boot.js", "text/javascript; charset=utf-8"],
  "/tasks.js": ["src-tauri/web/tasks.js", "text/javascript; charset=utf-8"],
  "/shell.js": ["src-tauri/web/shell.js", "text/javascript; charset=utf-8"],
  "/files.js": ["src-tauri/web/files.js", "text/javascript; charset=utf-8"],
  "/memo.js": ["src-tauri/web/memo.js", "text/javascript; charset=utf-8"],
};
const assets = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, [f, type]]) => [k, [await readFile(resolve(f), "utf8"), type]])));
const characters = [{
  agentId: "a", name: "에이다", role: "개발", cwd: "/Users/me/a", clockedOut: false, defaultCli: "claude",
  session: { sessionId: "s-a", state: "running" }, turn: { phase: "idle", at: Date.now(), since: Date.now() }, cli: "claude", atPrompt: false,
  queue: { items: [] }, asks: [], label: { goal: "목표" },
}];
// 서버 쪽 상태: 등록 요청과 그 결과. `mode`로 거절 화면을 고른다.
let mode = "normal";
let polls = 0;
const pairBodies = [];
const urls = [];
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  urls.push(req.method + " " + url.pathname + url.search);
  const json = (status, body, cookie) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    if (cookie) res.setHeader("set-cookie", cookie);
    res.end(JSON.stringify(body));
  };
  const a = assets[url.pathname];
  if (a) { res.setHeader("content-type", a[1]); return res.end(a[0]); }
  const paired = (req.headers.cookie || "").includes("ao_dev_1=dev");
  if (url.pathname === "/auth/pair" && req.method === "POST") {
    let body = "";
    for await (const c of req) body += c;
    pairBodies.push({ body: JSON.parse(body), csrf: req.headers["x-agent-office"] });
    polls = 0;
    return json(200, { ok: true, data: { state: "waiting", code: "4821" } }, "ao_pair_1=sec; Path=/auth; HttpOnly; SameSite=Strict");
  }
  if (url.pathname === "/auth/pair") {
    if (!(req.headers.cookie || "").includes("ao_pair_1=sec")) return json(200, { ok: true, data: { state: "gone" } });
    if (mode === "deny") return json(200, { ok: true, data: { state: "denied" } }, "ao_pair_1=; Path=/auth; Max-Age=0");
    if (++polls < 3) return json(200, { ok: true, data: { state: "waiting", code: "4821" } });
    return json(200, { ok: true, data: { state: "approved", level: "view" } }, ["ao_pair_1=; Path=/auth; Max-Age=0", "ao_dev_1=dev; Path=/; HttpOnly; SameSite=Strict"]);
  }
  if (url.pathname.startsWith("/api/")) {
    if (mode === "tailnet") return json(403, { ok: false, error: "tailnet-forbidden" });
    if (!paired) return json(401, { ok: false, error: "unpaired" });
  }
  if (url.pathname === "/api/state") {
    return json(200, { ok: true, data: { app: "0.0.0", host: "회사 맥북", rev: "r1", characters, officeAgent: null, machines: [], folders: [], home: "/Users/me", outputAt: {}, now: Date.now(),
      access: { device: "Mac · Chrome", level: "view", features: { shell: false, files: false, asks: true } } } });
  }
  if (url.pathname === "/api/usage") return json(200, { ok: true, data: {} });
  if (url.pathname === "/api/tasks") return json(200, { ok: true, data: { rev: 1, items: [] } });
  if (url.pathname === "/api/memos") return json(200, { ok: true, data: { enabled: false, repos: [] } });
  if (url.pathname.startsWith("/api/log/")) return json(200, { ok: true, data: null });
  if (url.pathname.startsWith("/api/portrait/")) { res.statusCode = 404; return res.end(); }
  res.statusCode = 404; res.end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--no-proxy-server"] });
await mkdir(outDir, { recursive: true });
const newPage = async () => {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 820 }, locale: "ko-KR" });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => { console.error("pageerror:", e.message); process.exitCode = 1; });
  return p;
};

// 1) 초대 주소로 연다 → 등록 요청, 확인 코드 → 앱이 허용하면 목록.
let p = await newPage();
await p.goto(`${origin}/#t=abc123`);
await p.locator(".pair-code", { hasText: "4821" }).waitFor();
assert.equal(new URL(p.url()).hash, "", "초대는 주소에서 지운다");
assert.equal(pairBodies.length, 1);
assert.equal(pairBodies[0].body.invite, "abc123");
assert.equal(pairBodies[0].csrf, "1");
assert.match(pairBodies[0].body.name, /Chrome/);
await p.screenshot({ path: `${outDir}/pairing.png` });
await p.waitForSelector(".card", { timeout: 15000 });
assert.equal(await p.locator("#level").textContent(), "보기 전용");
assert.equal(await p.locator("#nav button", { hasText: "파일" }).count(), 0, "파일 기능을 끈 기기엔 파일 탭이 없다");
assert.equal(await p.evaluate(() => sessionStorage.getItem("agent-office-web-dash-invite")), null);
assert.ok(!urls.some((u) => /[?&]t=/.test(u)), "주소에 토큰을 싣지 않는다: " + urls.filter((u) => /[?&]t=/.test(u)).join(" "));
await p.screenshot({ path: `${outDir}/paired-view-only.png` });
await p.context().close();

// 2) 예전 판이 localStorage에 둔 토큰은 초대로 한 번 쓰고 지운다. 앱이 거절하면 거절 화면.
mode = "deny";
p = await newPage();
await p.goto(origin + "/");
await p.evaluate(() => localStorage.setItem("agent-office-web-dash-token", "legacy1"));
await p.reload();
await p.locator(".login h2", { hasText: "거절" }).waitFor({ timeout: 15000 });
assert.equal(pairBodies.at(-1).body.invite, "legacy1");
assert.equal(await p.evaluate(() => localStorage.getItem("agent-office-web-dash-token")), null);
await p.screenshot({ path: `${outDir}/denied.png` });
// 초대 없이 다시 열면 안내만.
await p.reload();
await p.locator(".login h2", { hasText: "등록되지 않은 기기" }).waitFor();
await p.screenshot({ path: `${outDir}/unpaired.png` });
await p.context().close();

// 3) 다른 Tailscale 계정의 기기.
mode = "tailnet";
p = await newPage();
await p.goto(origin + "/");
await p.locator(".login h2", { hasText: "Tailscale" }).waitFor();
await p.screenshot({ path: `${outDir}/tailnet-forbidden.png` });
await p.context().close();

await browser.close();
server.close();
console.log("ok", outDir);

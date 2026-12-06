// scripts/dash-session-card-shot.mjs
//
// 웹 상태판 업무 상세(src-tauri/web/tasks.js)의 진행 세션 카드를 가짜 API로 띄워 찍고 확인한다.
//   node scripts/dash-session-card-shot.mjs [출력 폴더(기본 /tmp/dash-session-card-shot)]
// 찍는 것: 세션이 살아 있는 업무 상세 머리 아래 카드(초상·이름·상태 칩·최근 출력, 머리 ‘대화 로그’ 단추 없음), 답 대기 카드(질문 문구),
// 세션 없는 업무(카드 없음, ‘대화 로그’ 단추), 카드를 누르면 그 캐릭터 화면.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-session-card-shot");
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
const now = Date.now();
const repo = { key: "", name: "", kind: "none" };
const characters = [
  { agentId: "a", name: "에이다", role: "개발", cwd: "/w/app", session: { sessionId: "s-a", state: "running" }, turn: { phase: "working", at: now, since: now - 60000 }, asks: [], repo,
    work: { id: "t1", title: "로그인 화면 고치기" } },
  { agentId: "b", name: "보", role: "문서", cwd: "/w/docs", session: { sessionId: "s-b", state: "running" }, turn: { phase: "needs-human", at: now, message: "배포 브랜치를 main으로 해도 될까요?" }, asks: [], repo },
  { agentId: "c", name: "씨", role: "검토", cwd: "/w/app", session: null, turn: null, asks: [], repo },
];
const item = (id, title, extra) => ({ id, title, body: "", status: "todo", order: 0, sessionIds: [], createdAt: now, updatedAt: now, ...extra });
const board = {
  open: [
    item("t1", "로그인 화면 고치기", { assigneeAgentId: "a", status: "in_progress", order: 1, sessionIds: ["s-a"] }),
    item("t2", "문서 배포", { assigneeAgentId: "b", status: "in_progress", order: 2, sessionIds: ["s-b"] }),
    item("t3", "리뷰 정리", { assigneeAgentId: "c", status: "review", order: 3, sessionIds: ["s-old"] }),
  ],
  done: [],
};
const logItems = [{ seq: 1, at: now - 5000, kind: "assistant", text: "로그인 폼 검증을 고치는 중입니다." }];
const reply = (res, body) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); };
const send = (res, data) => reply(res, { ok: true, data });
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (assets[url.pathname]) { res.setHeader("content-type", assets[url.pathname][1]); return res.end(assets[url.pathname][0]); }
  if (url.pathname === "/api/state") return send(res, { app: "0.0.0", host: "맥미니", rev: "r1", characters, officeAgent: { session: null }, machines: [], folders: [], home: "/Users/me", outputAt: { a: now - 2000 }, now: Date.now() });
  if (url.pathname === "/api/usage") return send(res, {});
  if (url.pathname.startsWith("/api/models/")) return send(res, []);
  if (url.pathname.startsWith("/api/log/")) return send(res, { epoch: 1, last: 1, attached: true, items: logItems });
  if (url.pathname === "/api/tasks" && req.method === "GET") return send(res, { ...board, doneTotal: 0, allDone: false, observerEnabled: true, sessionCostEnabled: false, rev: "1" });
  if (req.method === "POST") return send(res, null);
  res.statusCode = 404; res.end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/#t=abc`;

const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, locale: "ko-KR" });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
await mkdir(outDir, { recursive: true });
await p.addInitScript(() => { localStorage.setItem("agent-office-web-dash-tab", "tasks"); });
try {
  await p.goto(base);
  const card = (title) => p.locator(".tb-card", { has: p.locator(".tb-card-title", { hasText: title }) }).first();
  const open = async (title) => { await card(title).locator(".tb-card-btn").click(); await p.locator("#tb-detail .tb-panel-head h2", { hasText: title }).waitFor(); await p.waitForTimeout(300); };

  await card("로그인 화면 고치기").waitFor();
  await open("로그인 화면 고치기");
  const live = p.locator("#tb-session .tb-session");
  assert.equal(await live.count(), 1, "세션이 살아 있으면 카드");
  assert.match(await live.innerText(), /에이다[\s\S]*작업 중/);
  assert.equal(await p.locator("#tb-head-chips button").count(), 0, "카드가 있으면 머리 대화 로그 단추는 없다");
  await p.screenshot({ path: `${outDir}/live.png` });

  await open("문서 배포");
  assert.match(await live.innerText(), /배포 브랜치를 main으로 해도 될까요\?/);
  assert.equal(await p.locator("#tb-att .tb-att").count(), 0, "답 대기는 카드가 보인다");
  await p.screenshot({ path: `${outDir}/waiting.png` });

  await open("리뷰 정리");
  assert.equal(await live.count(), 0, "세션 없는 업무는 카드 없음");
  assert.equal(await p.locator("#tb-head-chips button").count(), 1, "대화 로그 단추는 그대로");
  await p.screenshot({ path: `${outDir}/no-session.png` });

  await open("로그인 화면 고치기");
  await live.click();
  await p.waitForFunction(() => !document.getElementById("tb-detail"));
  assert.match(await p.locator("#main").innerText(), /에이다/);
  await p.screenshot({ path: `${outDir}/opened.png` });
  assert.deepEqual(errors, []);
  console.log(`ok: ${outDir}`);
} finally {
  await browser.close();
  server.close();
}

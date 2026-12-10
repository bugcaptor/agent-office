// scripts/dash-talk-human-shot.mjs
//
// 웹 상태판에서 사람 토론자의 차례를 가짜 API로 띄워 찍는다. 앱·Tauri 없이 화면만 본다.
//   node scripts/dash-talk-human-shot.mjs [출력 폴더(기본 /tmp/dash-talk-human-shot)]
// 찍는 것: 머리 대기 줄의 토의 단추(내 차례), 참가자 줄의 사람(✋ 내 차례), 사람 발언 말풍선, 사회자 질문과 발언 칸·
// 발언하기·넘기기(폰·넓은 화면·다크). 발언하기가 `/api/discussions/:id/speak`에 글을 보내는지도 본다.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-talk-human-shot");
const files = {
  "/": ["src-tauri/web/dash.html", "text/html; charset=utf-8"],
  "/dash.css": ["src-tauri/web/dash.css", "text/css; charset=utf-8"],
  "/dash.js": ["src-tauri/web/dash.js", "text/javascript; charset=utf-8"],
  "/theme.js": ["src-tauri/web/theme.js", "text/javascript; charset=utf-8"],
  "/boot.js": ["src-tauri/web/boot.js", "text/javascript; charset=utf-8"],
  "/tasks.js": ["src-tauri/web/tasks.js", "text/javascript; charset=utf-8"],
  "/memo.js": ["src-tauri/web/memo.js", "text/javascript; charset=utf-8"],
};
const assets = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, [f, type]]) => [k, [await readFile(resolve(f), "utf8"), type]])));
const portrait = await readFile(resolve("scripts/icon-source-small.png"));
const now = Date.now();
const characters = [
  { agentId: "a", name: "에이다", role: "개발", cwd: "/w/app", portrait: 1, session: { sessionId: "s1", state: "running" }, turn: { phase: "idle", at: now }, asks: [], label: { cwd: "/w/app" } },
  { agentId: "b", name: "보리", role: "디자인", cwd: "/w/app", session: { sessionId: "s2", state: "running" }, turn: { phase: "idle", at: now }, asks: [], label: { cwd: "/w/app" } },
];
const topic = "회의실을 어디에 둘까";
const question = "창가 자리에 두면 오후에 너무 덥지 않을까요? 직접 써 본 경험으로 답해 주세요.";
const at = (min) => now - (30 - min) * 60000;
const u = (index, round, kind, agentId, name, html) => ({ index, at: at(index * 3), round, kind, agentId, name, html, text: html.replace(/<[^>]+>/g, ""), clipped: false, images: [] });
const detail = {
  status: {
    id: "disc-h", topic, state: "waiting_user", phase: "speakers",
    attention: { reason: "human-turn", detail: question, actions: ["wait"] },
    humanTurn: { phase: "speakers", question, since: now - 60000 },
    participants: [
      { agentId: "a", name: "에이다", moderator: true, cli: "claude", roleId: "mod", roleName: "사회자", speaking: false },
      { agentId: "b", name: "보리", moderator: false, cli: "codex", roleId: "critic", roleName: "비판자", speaking: false },
      { agentId: "human", human: true, name: "솔", moderator: false, roleId: "free", roleName: "자유 의견", speaking: false, yourTurn: true },
    ],
  },
  transcript: [
    u(0, 1, "opening", "b", "보리", "<p>탕비실 옆은 시끄럽습니다. <strong>북쪽 구석</strong>이 조용합니다.</p>"),
    u(1, 1, "opening", "human", "솔", "<p>저는 창가가 좋습니다. 낮에 불을 안 켜도 됩니다.</p>"),
    u(2, 2, "moderator", "a", "에이다", "<ul><li>솔: 창가 자리에 두면 오후에 너무 덥지 않을까요?</li></ul>"),
  ],
};
const talks = [{ id: "disc-h", topic, reason: "human-turn", detail: question, since: now - 60000 }];
let spoken = null;
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (data) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ ok: true, data })); };
  const asset = assets[url.pathname];
  if (asset) { res.setHeader("content-type", asset[1]); if (url.pathname === "/") res.setHeader("set-cookie", "ao_dev=abc; Path=/; HttpOnly"); return res.end(asset[0]); }
  if (url.pathname === "/api/state") return send({ app: "0.0.0", host: "회사 맥북", rev: "r1", characters, machines: [], folders: [], home: "/Users/me", outputAt: {}, now: Date.now(), talks });
  if (url.pathname === "/api/discussions") return send([{ id: "disc-h", topic, state: "waiting_user", updatedAt: now }]);
  if (url.pathname === "/api/discussions/disc-h") return send(detail);
  if (url.pathname === "/api/discussions/disc-h/speak" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { spoken = JSON.parse(body).text; send(null); });
    return;
  }
  if (url.pathname.startsWith("/api/portrait/")) {
    if (url.pathname.endsWith("/a")) { res.setHeader("content-type", "image/png"); return res.end(portrait); }
    res.statusCode = 404; return res.end();
  }
  if (url.pathname.startsWith("/api/")) return send(null);
  res.statusCode = 404; res.end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/#t=abc`;

const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ channel: "chrome", headless: true });
await mkdir(outDir, { recursive: true });
for (const [name, viewport, scheme] of [["phone", { width: 390, height: 844 }, "light"], ["wide", { width: 1100, height: 900 }, "light"], ["phone-dark", { width: 390, height: 844 }, "dark"]]) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, locale: "ko-KR", colorScheme: scheme });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.error("pageerror:", e.message));
  await p.goto(base);
  await p.waitForSelector(".card");
  // 머리 대기 줄의 토의 단추로 바로 들어간다.
  const attn = p.locator(".attn-b.talk");
  await attn.waitFor();
  if (name === "phone") {
    assert.equal(await attn.count(), 1);
    assert.match(await attn.textContent(), /토의 · 내 차례/);
    await p.screenshot({ path: `${outDir}/${name}-attn.png` });
  }
  await attn.click();
  await p.waitForSelector(".talk-turn");
  await p.waitForTimeout(300);
  if (name === "phone") {
    assert.equal(await p.locator(".talk-person.human.your-turn").count(), 1);
    assert.equal(await p.locator(".talk-utt .talk-badge.human").count(), 1);
    assert.match(await p.locator(".talk-turn").textContent(), /솔 차례.*사회자의 질문/s);
    // 사회자 질문 답하기 칸은 사람 차례일 때 보이지 않는다.
    assert.equal(await p.locator("textarea[placeholder='사회자에게 보낼 답']").count(), 0);
  }
  await p.screenshot({ path: `${outDir}/${name}.png`, fullPage: true });
  if (name === "phone") {
    await p.locator(".talk-turn textarea").fill("오후엔 블라인드를 내리면 됩니다.");
    await p.locator(".talk-turn button", { hasText: "발언하기" }).click();
    await p.waitForTimeout(300);
    assert.equal(spoken, "오후엔 블라인드를 내리면 됩니다.");
  }
  await ctx.close();
}
await browser.close();
server.close();
console.log(`saved to ${outDir}`);

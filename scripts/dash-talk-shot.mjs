// scripts/dash-talk-shot.mjs
//
// 웹 상태판 토의 화면(속기록)을 가짜 API로 띄워 찍는다. 앱·Tauri 없이 화면만 본다.
//   node scripts/dash-talk-shot.mjs [출력 폴더(기본 /tmp/dash-talk-shot)]
// 찍는 것: 참가자 줄(얼굴·역할·사회자·말하는 중), 라운드 구분, 얼굴+말풍선 발언(서버가 그린 Markdown — 목록·표·코드),
// 사회자·사람과 문답·알림 모양, 발언에 적힌 작업 폴더 그림 미리보기와 크게 보기, 잘린 긴 발언 안내(폰·넓은 화면·다크).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-talk-shot");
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
const picture = await readFile(resolve("assets-src/tower/keyart.png"));
const now = Date.now();
const characters = [
  { agentId: "a", name: "에이다", role: "개발", cwd: "/w/app", portrait: 1, session: { sessionId: "s1", state: "running" }, turn: { phase: "working", at: now }, asks: [], label: { cwd: "/w/app" } },
  { agentId: "b", name: "보리", role: "디자인", cwd: "/w/app", session: { sessionId: "s2", state: "running" }, turn: { phase: "idle", at: now }, asks: [], label: { cwd: "/w/app" } },
  { agentId: "c", name: "체리", role: "검토", cwd: "/w/app", session: null, turn: null, asks: [], label: { cwd: "/w/app" } },
];
const at = (min) => now - (40 - min) * 60000;
const u = (index, round, kind, agentId, name, html, extra = {}) => ({ index, at: at(index * 3), round, kind, agentId, name, html, text: html.replace(/<[^>]+>/g, ""), clipped: false, images: [], ...extra });
const detail = {
  status: {
    id: "disc-1", topic: "토의 속기록 화면을 어떻게 읽기 쉽게 만들까", state: "waiting_user",
    attention: { reason: "question", detail: "그림 미리보기를 앱과 웹 둘 다에 넣을까요, 웹만 넣을까요?" },
    participants: [
      { agentId: "a", name: "에이다", moderator: true, cli: "claude", roleId: "mod", roleName: "사회자", speaking: false },
      { agentId: "b", name: "보리", moderator: false, cli: "codex", roleId: "designer", roleName: "디자이너", speaking: true },
      { agentId: "c", name: "체리", moderator: false, cli: "claude", roleId: "critic", roleName: "비판자", speaking: false },
      { agentId: "dev2:d", name: "도토리 · 집 맥미니", moderator: false, cli: "claude", speaking: false },
    ],
  },
  transcript: [
    u(0, 1, "opening", "b", "보리", "<p>지금 웹 화면은 <strong>평문</strong>이라 누가 말했는지 한눈에 안 들어옵니다. 제안:</p><ul><li>화자 얼굴을 왼쪽에</li><li>말풍선 안에 Markdown 그대로</li><li>라운드마다 구분선</li></ul>", {
      images: [{ n: 0, source: "docs/shots/transcript-before.png", mediaType: "image/png" }],
    }),
    u(1, 1, "opening", "c", "체리", "<p>폰에서 볼 때 얼굴이 너무 크면 본문 폭이 줄어듭니다. <code>28px</code> 정도로 줄이는 게 좋겠습니다.</p><table><thead><tr><th>화면</th><th>얼굴</th></tr></thead><tbody><tr><td>폰</td><td>28px</td></tr><tr><td>넓은 화면</td><td>36px</td></tr></tbody></table>"),
    u(2, 1, "opening", "dev2:d", "도토리 · 집 맥미니", "<p>그림은 누르면 크게 보이고 복사·다운로드도 되면 좋겠어요.</p>"),
    u(3, 2, "moderator", "a", "에이다", "<p>정리하면 세 가지입니다.</p><ol><li>얼굴+말풍선</li><li>그림 미리보기</li><li>폰 크기 조정</li></ol><p>보리님, 그림 경로는 어떻게 찾나요?</p>"),
    u(4, 2, "statement", "b", "보리", "<p>대화 로그와 같은 규칙으로 발언에 적힌 경로 중 토의 폴더 안에 있는 그림만 씁니다:</p><pre><code>files::links(root, text, true, 0, 0)\n</code></pre>", {
      images: [{ n: 0, source: "assets-src/tower/keyart.png", mediaType: "image/png" }, { n: 1, source: "gone.png", mediaType: "image/png" }],
    }),
    u(5, 2, "notice", null, null, "<p>2라운드 시간 상한에 가까워졌습니다.</p>"),
    u(6, 2, "question", "a", "에이다", "<p>그림 미리보기를 앱과 웹 둘 다에 넣을까요, 웹만 넣을까요?</p>"),
    u(7, 2, "answer", null, null, "<p>둘 다 넣어 주세요.</p>"),
    u(8, 3, "statement", "c", "체리", `<p>${"긴 발언 예시입니다. ".repeat(30)}</p>`, { clipped: true }),
  ],
};
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (data) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ ok: true, data })); };
  const asset = assets[url.pathname];
  if (asset) { res.setHeader("content-type", asset[1]); if (url.pathname === "/") res.setHeader("set-cookie", "ao_dev=abc; Path=/; HttpOnly"); return res.end(asset[0]); }
  if (url.pathname === "/api/state") return send({ app: "0.0.0", host: "회사 맥북", rev: "r1", characters, machines: [], folders: [], home: "/Users/me", outputAt: {}, now: Date.now() });
  if (url.pathname === "/api/discussions") return send([{ id: "disc-1", topic: detail.status.topic, state: detail.status.state, updatedAt: now }]);
  if (url.pathname === "/api/discussions/disc-1") return send(detail);
  if (url.pathname.startsWith("/api/discussions/disc-1/image/")) {
    const [index, n] = url.pathname.split("/").slice(-2).map(Number);
    if (index === 4 && n === 1) { res.statusCode = 404; return res.end(); }
    res.setHeader("content-type", "image/png"); return res.end(picture);
  }
  if (url.pathname.startsWith("/api/portrait/")) {
    if (url.pathname.endsWith("/a") || url.pathname.endsWith("dev2%3Ad")) { res.setHeader("content-type", "image/png"); return res.end(portrait); }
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
  await p.locator("nav button", { hasText: "토의" }).click();
  await p.locator(".card.clickable", { hasText: "속기록" }).click();
  await p.waitForSelector(".talk-utt");
  await p.waitForTimeout(400);
  if (name === "phone") {
    assert.deepEqual(await p.locator(".talk-round").allTextContents(), ["1라운드", "2라운드", "3라운드"]);
    assert.equal(await p.locator(".talk-utt").count(), 8);
    assert.equal(await p.locator(".talk-notice").count(), 1);
    assert.equal(await p.locator(".talk-person").count(), 4);
    assert.equal(await p.locator(".talk-utt.by-mod").count(), 2);
    assert.equal(await p.locator(".talk-utt.g-human").count(), 2);
    assert.equal(await p.locator(".talk-bubble table").count(), 1);
    assert.equal(await p.locator(".talk-shot").count(), 2, "두 그림 + 없는 그림 한 줄");
    assert.equal(await p.locator(".tool", { hasText: "gone.png" }).count(), 1);
    assert.equal(await p.locator(".talk-clipped").count(), 1);
    // 초상이 없는 캐릭터는 이름 첫 글자.
    assert.equal(await p.locator(".talk-person", { hasText: "체리" }).locator("div.msgav").textContent(), "체");
  }
  await p.screenshot({ path: `${outDir}/${name}.png`, fullPage: true });
  if (name === "phone") {
    await p.locator(".talk-utt", { hasText: "files::links" }).locator(".shot-open").first().click();
    await p.waitForSelector(".lb img");
    await p.screenshot({ path: `${outDir}/phone-zoom.png` });
  }
  await ctx.close();
}
await browser.close();
server.close();
console.log(`saved to ${outDir}`);

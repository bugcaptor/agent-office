// scripts/dash-tower-shot.mjs
//
// 웹 상태판 저장소 탭의 타워(앱과 같은 `office/tower` 모듈, Vite `web-tower` 번들 → `/tower.js`)를 가짜 API로 띄워 넓은 화면·폰 폭으로
// 찍고 조작을 확인한다. 먼저 번들을 만든다: `npm run build:web-tower`.
//   node scripts/dash-tower-shot.mjs [출력 폴더(기본 /tmp/dash-tower-shot)]
//   DASH_SCENE=<풍경> — 접속 머신 풍경(`/api/state.scene`, 웹 타워가 따라 그린다). 기본은 값 없음(사무실).
//   DASH_REMOTE_SCENE=<풍경> — 연동 머신(ZOMENDESK) 풍경(`machines[].scene`). 그 건물을 크게 볼 때 그 풍경으로 그리는지 본다.
// 확인하는 것:
// - 페이지는 실제 상태판과 같은 CSP(`script-src 'self'`, eval 없음)로 서빙하고, `/tower.js`는 저장소 탭을 열 때만 한 번 받는다.
// - 넓은 화면: 왼쪽 타워(기본) + 오른쪽 상세, 간판 누르기 → 그 저장소 상세(#repo-<id>), 로비 캐릭터를 층으로 끌기 → 시작 창(그 캐릭터 미리
//   고름), 간판 끌기 → `POST /api/repos/order`(아래층부터), 어둠 테마 → 밤, 옆 건물은 그리지 않고 건물 고르기 칩 → 그 건물, 목록 보기 전환(기억),
//   다른 탭으로 가면 그리기 멈춤, 올린 캐릭터 시트(`/api/agents/:id/sprite`)를 받아 그린다.
// - 폰: 처음(기억한 보기 없음) 멀리 보기로 시작, 두 손가락 벌리기 → 가까이 보기, 로비 얼굴 누르기 → 안내 → 층 누르기 → 시작 창, 간판 누르기 → 상세 화면(그리기 멈춤) → 뒤로.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-tower-shot");
const js = ["dash", "theme", "boot", "start", "tasks", "repos", "shell", "scripts", "files", "memo", "proposals"];
const files = {
  "/": ["src-tauri/web/dash.html", "text/html; charset=utf-8"],
  "/dash.css": ["src-tauri/web/dash.css", "text/css; charset=utf-8"],
  "/tower.js": ["src-tauri/web/gen/web-tower.js", "text/javascript; charset=utf-8"],
  ...Object.fromEntries(js.map((n) => [`/${n}.js`, [`src-tauri/web/${n}.js`, "text/javascript; charset=utf-8"]])),
};
const assets = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, [f, type]]) => [k, [await readFile(resolve(f)).catch(() => {
  if (k === "/tower.js") throw new Error("타워 번들이 없습니다 — 먼저 npm run build:web-tower");
  throw new Error(`없음: ${f}`);
}), type]])));
// 타워 모듈은 스토어·Tauri API·i18n 전역을 부르지 않는다 — 번들에 그것들이 끌려오지 않아야 한다.
for (const banned of ["i18next", "@tauri-apps", "zustand"]) assert.ok(!assets["/tower.js"][0].includes(banned), `타워 번들에 ${banned}가 들어 있다`);
const font = await readFile(resolve("src/renderer/styles/fonts/DungGeunMo.woff2"));
// 실제 상태판 페이지 CSP(src-tauri/src/webdash/routes.rs `page`).
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const now = Date.now();
const app = { id: "r-1", key: "github.com/acme/agent-office", name: "agent-office", kind: "remote", note: "🕷️ 크롤링 전용" };
const zeta = { id: "r-2", key: "github.com/acme/note-zeta", name: "note-zeta", kind: "remote" };
const look = (seed, extra = {}) => ({ archetype: null, seed, colors: null, spriteUpdatedAt: null, minimiUpdatedAt: null, ...extra });
const characters = [
  { agentId: "a", name: "커널", role: "개발", repo: app, appearance: look("kernel"), liveCli: "claude",
    session: { sessionId: "s1", state: "running" }, turn: { phase: "needs-human", at: now - 4000 }, asks: [{ id: "q1", toolName: "Bash", toolInput: { command: "npm run build" }, at: now - 4000 }], queue: { items: [] } },
  { agentId: "b", name: "오버플로우", role: "테스트", repo: app, appearance: look("overflow"), liveCli: "claude",
    session: { sessionId: "s2", state: "running" }, turn: { phase: "working", at: now - 1000 }, asks: [], queue: { items: [] } },
  { agentId: "c", name: "에이다", role: "문서", repo: { key: "", name: "", kind: "none" }, appearance: look("ada", { spriteUpdatedAt: 5 }), liveCli: null,
    session: null, turn: null, asks: [], queue: { items: [] } },
  { agentId: "d", name: "시니어캣", role: "리뷰", repo: zeta, appearance: look("cat", { archetype: "cat" }), liveCli: "claude",
    session: { sessionId: "s4", state: "running" }, turn: { phase: "idle", at: now - 300000 }, asks: [], queue: { items: [] } },
  { agentId: "e", name: "버그", role: "QA", repo: { key: "", name: "", kind: "none" }, appearance: look("bug"), liveCli: null, session: null, turn: null, asks: [], queue: { items: [] } },
  // 연동 머신(ZOMENDESK) 캐릭터.
  { agentId: "m-2:x", name: "제로", role: "인프라", remote: true, machine: { id: "m-2", name: "ZOMENDESK", online: true }, repo: { key: "github.com/acme/infra", name: "infra", kind: "remote" },
    appearance: look("zero"), liveCli: "codex", session: { sessionId: "rs1", state: "running" }, turn: { phase: "working" }, asks: [], queue: { items: [] } },
  { agentId: "m-2:y", name: "와이", role: "웹", remote: true, machine: { id: "m-2", name: "ZOMENDESK", online: true }, repo: null,
    appearance: look("why"), liveCli: null, session: null, turn: null, asks: [], queue: { items: [] } },
];
const machines = [{ id: "m-2", name: "ZOMENDESK", online: true, count: 2, ...(process.env.DASH_REMOTE_SCENE ? { scene: process.env.DASH_REMOTE_SCENE } : {}), floors: [{ key: app.key, name: "agent-office", kind: "remote" }, { key: "github.com/acme/infra", name: "infra", kind: "remote" }] }];
let order = ["r-4", "r-3", "r-2", "r-1"]; // 아래층부터
let summaryRev = 1;
const repoRows = () => {
  const base = {
    "r-1": { ...app, path: "/Users/me/dev/agent-office", state: "human", workers: [{ agentId: "a", name: "커널", phase: "human" }, { agentId: "b", name: "오버플로우", phase: "working" }],
      tasks: { todo: 1, inProgress: 2, review: 1, queue: 0, open: 4 }, last: null, git: { branch: "main", ahead: 2, dirty: 3 } },
    "r-2": { ...zeta, path: "/Users/me/dev/note-zeta", state: "idle", workers: [{ agentId: "d", name: "시니어캣", phase: "idle" }], tasks: { todo: 2, inProgress: 0, review: 0, queue: 0, open: 2 }, last: null, git: { branch: "dev" } },
    "r-3": { id: "r-3", key: "github.com/acme/docs-site", name: "docs-site", kind: "remote", path: "/Users/me/dev/docs-site", state: "unread", workers: [],
      tasks: { todo: 0, inProgress: 0, review: 1, queue: 1, open: 2 }, last: { agentId: "c", name: "에이다", at: now - 2 * 86400000 }, git: { branch: "main" } },
    "r-4": { id: "r-4", key: "local:m1:/Users/me/dev/zelengine", name: "zelengine", kind: "local", path: "/Users/me/dev/zelengine", state: "idle", workers: [],
      tasks: { todo: 1, inProgress: 0, review: 0, queue: 0, open: 1 }, last: null, git: { branch: "main" } },
  };
  return order.map((id, i) => ({ ...base[id], order: i, folder: false }));
};
const repos = () => ({ rev: `s${summaryRev}`, repos: repoRows(),
  home: { id: "home", key: "", name: "", kind: "none", state: "idle", workers: [], tasks: { todo: 3, inProgress: 0, review: 0, queue: 0, open: 3 }, last: null } });
const startOptions = { recommended: { agentId: "e", reason: "idle" }, repoKey: app.key, candidates: [
  { agentId: "a", name: "커널", idle: false, concurrent: [], restartRequired: false, cwdMismatch: false, humanInputPending: true, session: true },
  { agentId: "c", name: "에이다", idle: true, concurrent: [], restartRequired: false, cwdMismatch: false, humanInputPending: false, session: false },
  { agentId: "e", name: "버그", idle: true, concurrent: [], restartRequired: false, cwdMismatch: false, humanInputPending: false, session: false },
] };

const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ channel: "chrome", headless: true });
await mkdir(outDir, { recursive: true });

// 올린 캐릭터 시트(4×16×16, 보라 망토) — 브라우저 캔버스로 PNG를 만든다.
const spritePng = await (async () => {
  const p = await browser.newPage();
  const b64 = await p.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 64; c.height = 16;
    const g = c.getContext("2d");
    for (let f = 0; f < 4; f++) {
      const x = f * 16;
      g.fillStyle = "#7a3cc8"; g.fillRect(x + 4, 6, 8, 9);
      g.fillStyle = "#f2c9a0"; g.fillRect(x + 5, 1, 6, 5);
      g.fillStyle = "#ffd23f"; g.fillRect(x + 4, 0, 8, 2);
      g.fillStyle = "#222"; g.fillRect(x + 6, 3, 1, 1); g.fillRect(x + 9, 3, 1, 1);
      g.fillStyle = "#3a2a1a"; g.fillRect(x + 5, 15 - (f % 2), 2, 1); g.fillRect(x + 9, 15 - ((f + 1) % 2), 2, 1);
    }
    return c.toDataURL("image/png").split(",")[1];
  });
  await p.close();
  return Buffer.from(b64, "base64");
})();

const requests = [];
// 프런트를 빌드하기 전 cargo가 넣는 대체 파일(src-tauri/build.rs)을 줄지.
let towerStub = false;
const posts = [];
const send = (res, data) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ ok: true, data })); };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  requests.push(url.pathname + url.search);
  if (url.pathname === "/tower.js" && towerStub) { res.setHeader("content-type", "text/javascript"); return res.end('"use strict";window.AgentOfficeTower={missing:true};\n'); }
  if (assets[url.pathname]) {
    res.setHeader("content-type", assets[url.pathname][1]);
    if (url.pathname === "/") res.setHeader("content-security-policy", CSP);
    return res.end(assets[url.pathname][0]);
  }
  if (url.pathname === "/fonts/DungGeunMo.woff2") { res.setHeader("content-type", "font/woff2"); return res.end(font); }
  if (url.pathname === "/api/agents/c/sprite") { res.setHeader("content-type", "image/png"); return res.end(spritePng); }
  if (url.pathname === "/api/repos/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.write(`event: repo-summary\ndata: ${JSON.stringify(repos())}\n\n`);
    const t = setInterval(() => res.write(": ping\n\n"), 5000);
    req.on("close", () => clearInterval(t));
    return;
  }
  if (url.pathname === "/api/state") return send(res, { app: "0.0.0", host: "Studio", rev: "r1", characters, officeAgent: { session: null }, machines, ...(process.env.DASH_SCENE ? { scene: process.env.DASH_SCENE } : {}), folders: [], home: "/Users/me", outputAt: {}, now: Date.now(), access: { device: "폰", level: "full", features: { shell: false, files: false, asks: true } } });
  if (url.pathname === "/api/usage") return send(res, {});
  if (url.pathname === "/api/memos") return send(res, { enabled: true, client: false, online: true, repos: [] });
  if (url.pathname === "/api/tasks") return send(res, { rev: "t1", open: [], done: [], doneTotal: 0, allDone: false });
  if (url.pathname === "/api/repos") return send(res, repos());
  if (/^\/api\/repos\/(r-\d|home)$/.test(url.pathname)) {
    const id = url.pathname.split("/").pop();
    const row = id === "home" ? repos().home : repoRows().find((r) => r.id === id);
    return send(res, { rev: `d${summaryRev}-${id}`, repo: row, tasks: { open: [], done: [] }, memo: { enabled: true, available: id !== "home", repo: null, entries: [] }, scripts: { enabled: 0, total: 0 }, triggers: [], sessions: [], git: null });
  }
  if (url.pathname === "/api/start-options") return send(res, startOptions);
  if (url.pathname.startsWith("/api/log/")) return send(res, { epoch: 1, last: 0, attached: true, items: [] });
  if (req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : null;
    posts.push({ path: url.pathname, body: parsed });
    if (url.pathname === "/api/repos/order") { order = parsed.ids; summaryRev += 1; return send(res, null); }
    return send(res, null);
  }
  res.statusCode = 404; res.end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const errors = [];
const watch = (p) => {
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/404|Failed to load resource/.test(m.text())) errors.push(m.text()); });
};
const tower = (p, expr, arg) => p.evaluate(expr, arg);
const towerReady = async (p) => {
  for (let i = 0; i < 80; i++) {
    const at = await tower(p, () => document.getElementById("rp-tower")?.towerApi?.handle.locateSign("r-1") ?? null);
    if (at) return;
    await p.waitForTimeout(100);
  }
  throw new Error("tower did not draw");
};
const info = (p) => tower(p, () => window.Dash.repos.tower().handle.debugInfo());
const canvasBox = async (p) => p.locator("#rp-tower canvas[data-tower]").boundingBox();
const signAt = async (p, id) => {
  const at = await tower(p, (fid) => document.getElementById("rp-tower").towerApi.handle.locateSign(fid), id);
  const box = await canvasBox(p);
  return { x: box.x + at.x, y: box.y + at.y, box };
};
const agentAt = async (p, id) => {
  const at = await tower(p, (aid) => document.getElementById("rp-tower").towerApi.handle.locateAgent(aid), id);
  if (!at) return null;
  const box = await canvasBox(p);
  return { x: box.x + at.x, y: box.y + at.y };
};
/** 캐릭터가 걸음을 멈출 때까지(로비 라운지·책상에 앉는다). */
const settle = async (p, id) => {
  let last = null;
  for (let i = 0; i < 60; i++) {
    const at = await agentAt(p, id);
    if (at && last && Math.abs(at.x - last.x) < 0.5 && Math.abs(at.y - last.y) < 0.5) return at;
    last = at;
    await p.waitForTimeout(150);
  }
  return last;
};

// ── 넓은 화면 ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, locale: "ko-KR" });
  const p = await ctx.newPage();
  watch(p);
  await p.goto(`${origin}/`);
  await p.locator("nav button").first().waitFor();
  await p.waitForTimeout(400);
  assert.equal(requests.filter((r) => r === "/tower.js").length, 0, "타워 번들은 저장소 탭을 열 때만 받는다");
  await p.locator("nav button").filter({ hasText: "저장소" }).click();
  await towerReady(p);
  assert.equal(requests.filter((r) => r === "/tower.js").length, 1);
  assert.equal(await p.locator(".rp-vbtn.on").textContent(), "타워", "왼쪽 기본은 타워");
  await settle(p, "c");
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${outDir}/tower-desktop.png` });
  let d = await info(p);
  assert.equal(d.floors, 7, "서버실·로비·회의실 + 저장소 4층");
  assert.ok(d.running, "보이는 동안 그린다");
  assert.equal(d.street, undefined, "옆 건물은 그리지 않는다");
  assert.ok(requests.some((r) => r === "/api/agents/c/sprite?v=5"), "올린 캐릭터 시트를 받는다");

  // 간판 누르기 → 그 저장소 상세.
  let s = await signAt(p, "r-3");
  await p.mouse.click(s.x, s.y);
  await p.locator("#rp-head .rp-title").filter({ hasText: "docs-site" }).waitFor();
  assert.match(p.url(), /#repo-r-3$/);
  await p.screenshot({ path: `${outDir}/tower-desktop-detail.png` });

  // 로비 캐릭터(에이다)를 note-zeta 층으로 끌기 → 시작 창에 에이다가 골라져 있다.
  const ada = await settle(p, "c");
  s = await signAt(p, "r-2");
  await p.mouse.move(ada.x, ada.y);
  await p.mouse.down();
  for (let i = 1; i <= 12; i++) await p.mouse.move(ada.x + ((s.box.x + s.box.width / 2) - ada.x) * i / 12, ada.y + (s.y + 14 - ada.y) * i / 12);
  await p.waitForTimeout(150);
  await p.screenshot({ path: `${outDir}/tower-desktop-drag.png` });
  await p.mouse.up();
  await p.locator(".st-cand.on").waitFor();
  assert.match(await p.locator(".st-dialog h2").textContent(), /note-zeta/);
  assert.match(await p.locator(".st-cand.on").textContent(), /에이다/);
  await p.keyboard.press("Escape");
  await p.locator("#st-layer").waitFor({ state: "detached" });

  // 간판 끌기: zelengine(맨 아래 저장소 층)을 agent-office 층(맨 위)으로 → 층 순서 API.
  const from = await signAt(p, "r-4");
  const to = await signAt(p, "r-1");
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  for (let i = 1; i <= 12; i++) await p.mouse.move(from.x, from.y + (to.y - from.y) * i / 12);
  await p.mouse.up();
  for (let i = 0; i < 30 && !posts.some((x) => x.path === "/api/repos/order"); i++) await p.waitForTimeout(100);
  const ord = posts.find((x) => x.path === "/api/repos/order");
  assert.ok(ord, "층 순서 API를 부른다");
  assert.deepEqual(ord.body.ids, ["r-3", "r-2", "r-1", "r-4"], "아래층부터 모든 저장소 id");
  await p.waitForTimeout(800);
  await p.screenshot({ path: `${outDir}/tower-desktop-reordered.png` });

  // 어둠 테마 → 밤.
  while ((await p.evaluate(() => document.documentElement.dataset.theme || "auto")) !== "dark") await p.locator("#theme").click();
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${outDir}/tower-desktop-dark.png` });

  // 건물 고르기 칩(연동 머신) → 그 건물을 크게.
  await p.locator(".rp-bchip").filter({ hasText: "ZOMENDESK" }).click();
  for (let i = 0; i < 30 && (await info(p)).building !== "m-2"; i++) await p.waitForTimeout(100);
  assert.equal((await info(p)).building, "m-2");
  assert.equal(await p.locator(".rp-bchip.on").textContent(), "ZOMENDESK");
  await p.waitForTimeout(700);
  if (process.env.DASH_REMOTE_SCENE) assert.equal((await info(p)).scene, process.env.DASH_REMOTE_SCENE);
  await p.screenshot({ path: `${outDir}/tower-desktop-remote.png` });
  await p.locator(".rp-bchip").filter({ hasText: "이 머신" }).click();
  for (let i = 0; i < 30 && (await info(p)).building !== "@here"; i++) await p.waitForTimeout(100);
  if (process.env.DASH_SCENE) {
    for (let i = 0; i < 30 && (await info(p)).scene !== process.env.DASH_SCENE; i++) await p.waitForTimeout(100);
    assert.equal((await info(p)).scene, process.env.DASH_SCENE);
  }

  // 목록 보기 전환(기억) → 다시 타워.
  await p.locator(".rp-vbtn").filter({ hasText: "목록" }).click();
  await p.locator(".rp-row").first().waitFor();
  assert.equal(await p.locator("#rp-tower").count(), 0);
  d = await info(p);
  assert.equal(d.running, false, "타워가 화면에서 빠지면 그리기를 멈춘다");
  await p.reload();
  await p.locator(".rp-row").first().waitFor();
  assert.equal(await p.locator(".rp-vbtn.on").textContent(), "목록", "고른 보기를 기억한다");
  await p.screenshot({ path: `${outDir}/tower-desktop-list.png` });
  await p.locator(".rp-vbtn").filter({ hasText: "타워" }).click();
  await towerReady(p);

  // 다른 탭으로 가면 멈추고, 돌아오면 다시 그린다.
  await p.locator("nav button").filter({ hasText: "업무" }).click();
  await p.waitForTimeout(200);
  assert.equal((await info(p)).running, false);
  await p.locator("nav button").filter({ hasText: "저장소" }).click();
  await p.waitForTimeout(200);
  assert.equal((await info(p)).running, true);
  await ctx.close();
}

// ── 폰 ──
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "ko-KR" });
  const p = await ctx.newPage();
  watch(p);
  await p.goto(`${origin}/#t=abc`);
  await p.locator("nav button").filter({ hasText: "저장소" }).click();
  await towerReady(p);
  let d = await info(p);
  assert.ok(d.far, "폰은 멀리 보기로 시작");
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${outDir}/tower-phone-far.png` });

  // 두 손가락 벌리기 → 가까이 보기.
  const box = await canvasBox(p);
  const cdp = await ctx.newCDPSession(p);
  const cx = box.x + box.width / 2, cy = box.y + box.height * 0.7;
  const touch = (type, gap) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: cx - gap, y: cy, id: 1 }, { x: cx + gap, y: cy, id: 2 }] });
  await touch("touchStart", 20);
  for (let g = 30; g <= 140; g += 10) await touch("touchMove", g);
  await touch("touchEnd", 0);
  await p.waitForTimeout(300);
  d = await info(p);
  assert.equal(d.far, false, "벌리면 가까이 보기");
  await p.evaluate(() => document.getElementById("rp-tower").towerApi.handle.focusFloor("@lobby"));
  const ada = await settle(p, "c");
  await p.screenshot({ path: `${outDir}/tower-phone-near.png` });

  // 로비 얼굴 누르기 → 안내 → docs-site 층 누르기 → 시작 창(에이다).
  await p.touchscreen.tap(ada.x, ada.y);
  await p.locator(".tower-pick").filter({ hasText: "에이다" }).waitFor();
  assert.equal((await info(p)).picked, "c");
  await p.evaluate(() => document.getElementById("rp-tower").towerApi.handle.focusFloor("r-3"));
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${outDir}/tower-phone-pick.png` });
  const s = await signAt(p, "r-3");
  await p.touchscreen.tap(s.box.x + s.box.width * 0.55, s.y + 18);
  await p.locator(".st-cand.on").waitFor();
  assert.match(await p.locator(".st-dialog h2").textContent(), /docs-site/);
  assert.match(await p.locator(".st-cand.on").textContent(), /에이다/);
  await p.screenshot({ path: `${outDir}/tower-phone-start.png` });
  await p.locator(".st-foot").getByRole("button", { name: "취소" }).click();
  await p.locator("#st-layer").waitFor({ state: "detached" });
  assert.equal(await p.locator(".tower-pick").isVisible(), false);

  // 건물 고르기 칩으로 옮겨 간다.
  await p.locator(".rp-bchip").filter({ hasText: "ZOMENDESK" }).click();
  for (let i = 0; i < 30 && (await info(p)).building !== "m-2"; i++) await p.waitForTimeout(100);
  assert.equal((await info(p)).building, "m-2");
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${outDir}/tower-phone-remote.png` });
  await p.locator(".rp-bchip").filter({ hasText: "이 머신" }).click();
  for (let i = 0; i < 30 && (await info(p)).building !== "@here"; i++) await p.waitForTimeout(100);
  await p.waitForTimeout(600); // 건물을 옮겨 가는 미끄러짐이 끝날 때까지

  // 간판 누르기 → 상세 화면(그리기 멈춤) → 뒤로.
  const sign = await signAt(p, "r-3");
  await p.touchscreen.tap(sign.x, sign.y);
  await p.locator("#rp-head .rp-title").filter({ hasText: "docs-site" }).waitFor();
  assert.equal((await info(p)).running, false, "상세 화면에서는 그리지 않는다");
  await p.locator("#rp-head button.back").click();
  await towerReady(p);
  await p.waitForTimeout(200);
  assert.equal((await info(p)).running, true);
  await ctx.close();
}

// ── 번들 없음(대체 파일) → 목록 보기로 남는다 ──
{
  towerStub = true;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: "ko-KR" });
  const p = await ctx.newPage();
  watch(p);
  await p.goto(`${origin}/`);
  await p.locator("nav button").filter({ hasText: "저장소" }).click();
  await p.locator(".rp-row").first().waitFor();
  assert.match(await p.locator("#toast").textContent(), /타워 번들이 없어/);
  await ctx.close();
}

assert.deepEqual(errors, []);
console.log("ok", outDir);
await browser.close();
server.close();

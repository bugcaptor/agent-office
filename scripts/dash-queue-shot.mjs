// scripts/dash-queue-shot.mjs
//
// 웹 상태판 업무 탭(src-tauri/web/tasks.js)의 작업 큐 표시를 가짜 API로 띄워 찍고 확인한다.
//   node scripts/dash-queue-shot.mjs [출력 폴더(기본 /tmp/dash-queue-shot)]
// 찍는 것: 큐 루트 칩(상태·요청 수), 요청 칩(요청한 쪽·시도 n/3·결과·완료 분리), 루트 상세(처리 중·대기·최근 실패·거절 수·
// 앱에서만 켠다는 안내, 켜기 단추 없음), 트리거 상태(칩·주기·다음 시각·최근 실행, 보기 전용), 트리거가 만든 요청의 요청한 쪽,
// 실패한 요청 상세(이유·작업자 내용), 큐 루트·요청의 보내기 막힘, 사용량 대기 큐(칩·이어 갈 시각·대기 이유·한계선·처리 시간 제한).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-queue-shot");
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
const characters = [
  { agentId: "a", name: "에이다", role: "개발", cwd: "/w/app", clockedOut: false, session: null, turn: null, asks: [], repo: { key: "", name: "", kind: "none" } },
  { agentId: "c", name: "씨", role: "문서", cwd: "/w/docs", clockedOut: false, session: { sessionId: "s1", state: "running" }, turn: { phase: "working", at: now, since: now - 60000 }, asks: [], repo: { key: "", name: "", kind: "none" } },
];
const item = (id, title, extra) => ({ id, title, body: "", status: "todo", order: 0, sessionIds: [], createdAt: now, updatedAt: now, ...extra });
const ada = { kind: "agent", agentId: "a", label: "에이다@맥미니" };
const board = {
  open: [
    item("q1", "문서 사이트 갱신", { assigneeAgentId: "c", order: 1, body: "docs/를 앱과 맞춘다.", queue: {
      enabled: true, current: { taskId: "q3", agentId: "c", startedAt: now - 60000, sentAt: now - 60000 },
      failures: [{ at: now - 3600000, taskId: "q4", title: "--queue 문서", reason: "reported-failed", detail: "CLI 절이 아직 없습니다. 절 목차를 먼저 넣고 다시 보내세요.", requester: ada, attempt: 1, delivered: true }],
      rejections: [{ at: now - 600000, title: "--queue 문서", attempt: 4, retryOf: "q4", requester: ada }],
    }, queueTrigger: {
      schedule: "every 30m", enabled: true, queueEnabled: true, nextAt: now + 12 * 60000, failures: 0, maxFailures: 5, running: false,
      lastRun: { status: "ok", startedAt: now - 18 * 60000, endedAt: now - 18 * 60000 + 4000, exit: 0, created: 2, seenSkipped: 5, carried: 0, invalid: 1 },
    } }),
    item("q3", "큐 화면 찍기", { assigneeAgentId: "c", status: "in_progress", order: 2, queueRoot: "q1", requester: { kind: "human" }, attempt: 1, createdAt: now - 70000 }),
    item("q2", "층 탭 설명", { order: 3, queueRoot: "q1", requester: ada, attempt: 1, createdAt: now - 50000 }),
    item("q6", "새 공지 문서 반영", { order: 3.5, queueRoot: "q1", requester: { kind: "trigger", label: "문서 사이트 갱신" }, attempt: 1, createdAt: now - 40000 }),
    item("q4", "--queue 문서", { assigneeAgentId: "c", status: "review", order: 4, queueRoot: "q1", requester: ada, attempt: 1, createdAt: now - 4000000 }),
    item("q8", "번역 큐", { assigneeAgentId: "a", order: 5, queue: { enabled: false }, queueTrigger: {
      schedule: "daily 09:00", enabled: false, offReason: "failures", queueEnabled: false, failures: 5, maxFailures: 5, running: false,
      lastRun: { status: "failed", startedAt: now - 7200000, endedAt: now - 7190000, exit: 2, created: 0, seenSkipped: 0, carried: 0, invalid: 0 },
    } }),
    item("q9", "야간 리뷰", { assigneeAgentId: "a", order: 6, queue: { enabled: true, usageLimits: { weekly: 70 }, timeLimit: { minutes: 12 }, usageWait: {
      provider: "claude", kind: "session", label: null, nowPercent: 96.2, addPercent: null, limit: 95, until: now + 97 * 60000, resetsAtMs: now + 95 * 60000, worker: "claude",
    } } }),
    item("q10", "12-04 병합 리뷰", { order: 7, queueRoot: "q9", requester: { kind: "trigger", label: "야간 리뷰" }, attempt: 1, createdAt: now - 30000 }),
  ],
  done: [item("q5", "핫데스킹 안내 고치기", { assigneeAgentId: "c", status: "done", queueRoot: "q1", requester: ada, attempt: 1 })],
};
const reply = (res, body) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); };
const send = (res, data) => reply(res, { ok: true, data });
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (assets[url.pathname]) { res.setHeader("content-type", assets[url.pathname][1]); return res.end(assets[url.pathname][0]); }
  if (url.pathname === "/api/state") return send(res, { app: "0.0.0", host: "맥미니", rev: "r1", characters, officeAgent: { session: null }, machines: [], folders: [], home: "/Users/me", outputAt: {}, now: Date.now() });
  if (url.pathname === "/api/usage") return send(res, {});
  if (url.pathname.startsWith("/api/models/")) return send(res, []);
  if (url.pathname.startsWith("/api/log/")) return send(res, { epoch: 1, last: 0, attached: true, items: [] });
  if (url.pathname === "/api/tasks" && req.method === "GET") {
    const body = { ...board, doneTotal: board.done.length, allDone: false, observerEnabled: true, sessionCostEnabled: false };
    return send(res, { ...body, rev: "1" });
  }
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
  await card("문서 사이트 갱신").waitFor();
  assert.match(await card("문서 사이트 갱신").innerText(), /큐 · 처리 중/);
  assert.match(await card("문서 사이트 갱신").innerText(), /요청 4/);
  assert.match(await card("문서 사이트 갱신").innerText(), /트리거 · 켜짐/);
  assert.match(await card("새 공지 문서 반영").innerText(), /← 트리거 · 문서 사이트 갱신/);
  assert.match(await card("번역 큐").innerText(), /트리거 · 꺼짐 · 잇단 실패/);
  assert.match(await card("층 탭 설명").innerText(), /← 에이다@맥미니[\s\S]*1\/3번째 시도[\s\S]*대기 1번째/);
  assert.match(await card("--queue 문서").innerText(), /실패/);
  assert.match(await card("번역 큐").innerText(), /큐 · 꺼짐/);
  await p.screenshot({ path: `${outDir}/queue-board.png` });

  await card("문서 사이트 갱신").locator(".tb-card-btn").click();
  const section = p.locator("#tb-queue");
  await section.waitFor();
  const text = await section.innerText();
  assert.match(text, /"큐 화면 찍기" 처리 중/);
  assert.match(text, /대기 2 · 실패 1 · 완료 1/);
  assert.match(text, /30분마다 · 다음 /);
  assert.match(text, /최근 실행 .* · 성공 · 만든 2 · 건너뜀 5 · 잘못된 줄 1/);
  assert.match(text, /트리거 편집·켜기·시험 실행은 앱/);
  assert.match(text, /재시도 한도 거절 1건 \(확인 안 함 1\)/);
  assert.match(text, /앱에서만/);
  assert.equal(await section.getByRole("button", { name: /켜기|끄기/ }).count(), 0, "웹에는 켜기·끄기가 없다");
  assert.equal(await p.locator("#tb-sched").isVisible(), false, "큐 루트에는 예약을 걸지 않는다");
  await section.locator("summary", { hasText: "최근 실패" }).click();
  await section.scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${outDir}/queue-root.png` });

  await section.getByRole("button", { name: "--queue 문서" }).first().click();
  await p.locator("#tb-queue", { hasText: "작업 큐 요청" }).waitFor();
  const req = await p.locator("#tb-queue").innerText();
  assert.match(req, /작업자가 실패로 보고했습니다/);
  assert.match(req, /CLI 절이 아직 없습니다/);
  await p.locator("#tb-queue").scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${outDir}/queue-request.png` });

  // 사용량 대기 큐: 카드 칩과 이어 갈 시각, 상세의 대기 이유(보기 전용).
  assert.match(await card("야간 리뷰").innerText(), /큐 · 켜짐 · 사용량 대기/);
  assert.match(await card("야간 리뷰").innerText(), /에 이어 감/);
  await card("야간 리뷰").locator(".tb-card-btn").click();
  await p.locator("#tb-queue", { hasText: "사용량 대기" }).waitFor();
  const usageText = await p.locator("#tb-queue").innerText();
  assert.match(usageText, /담당 구독 사용량이 모자라 리셋을 기다립니다/);
  assert.match(usageText, /예상 96% \/ 한도 95%/);
  assert.match(usageText, /리셋되면 스스로 이어 감/);
  assert.match(usageText, /사용량 대기 한계선 · 5시간 95% · 주간 70%/);
  // 인계 지시 기본 10분은 제한(12분)의 절반을 넘지 않는다.
  assert.match(usageText, /처리 시간 제한 12분 · 마감 6분 전 인계 지시/);
  await p.locator("#tb-queue").scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${outDir}/queue-usage.png` });
  assert.deepEqual(errors, []);
  console.log(`ok: ${outDir}`);
} finally {
  await browser.close();
  server.close();
}

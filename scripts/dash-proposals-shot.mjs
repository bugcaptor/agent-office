// scripts/dash-proposals-shot.mjs
//
// 웹 상태판 캐릭터 화면의 설정 제안 승인 카드(src-tauri/web/proposals.js)를
// 가짜 API로 띄워 보기·조작·전체 등급별 동작을 검증하고 폰 크기로 찍는다.
//   node scripts/dash-proposals-shot.mjs [출력 폴더(기본 /tmp/dash-proposals-shot)]
// 확인하는 것:
//   - 목록 카드의 제안 칩과 머신 간 수신 제안 표시
//   - 보기(view) 등급: diff·이미지 읽기 전용, 체크박스 비활성, 적용·거절 버튼 없음
//   - 조작(control) 등급: 작업 설정(cwd·startupCommand) 잠금, 나머지 필드 값 고치기·이미지 체크 후 적용
//   - 전체(full) 등급: 작업 설정 포함 모두 체크 가능, 거절(2회 확인) 동작
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-proposals-shot");
const files = {
  "/": ["src-tauri/web/dash.html", "text/html; charset=utf-8"],
  "/dash.css": ["src-tauri/web/dash.css", "text/css; charset=utf-8"],
  "/dash.js": ["src-tauri/web/dash.js", "text/javascript; charset=utf-8"],
  "/theme.js": ["src-tauri/web/theme.js", "text/javascript; charset=utf-8"],
  "/boot.js": ["src-tauri/web/boot.js", "text/javascript; charset=utf-8"],
  "/tasks.js": ["src-tauri/web/tasks.js", "text/javascript; charset=utf-8"],
  "/shell.js": ["src-tauri/web/shell.js", "text/javascript; charset=utf-8"],
  "/scripts.js": ["src-tauri/web/scripts.js", "text/javascript; charset=utf-8"],
  "/files.js": ["src-tauri/web/files.js", "text/javascript; charset=utf-8"],
  "/memo.js": ["src-tauri/web/memo.js", "text/javascript; charset=utf-8"],
  "/proposals.js": ["src-tauri/web/proposals.js", "text/javascript; charset=utf-8"],
};
const assets = Object.fromEntries(
  await Promise.all(
    Object.entries(files).map(async ([k, [f, type]]) => [k, [await readFile(resolve(f), "utf8"), type]]),
  ),
);

// 1x1 PNG (보라색·초록색 픽셀)
const PNG_PROPOSED = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const PNG_CURRENT = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const now = Date.now();
let currentLevel = "view";
let propRev = 1;
let stateRev = 1;

const makeInitialProposals = () => [
  {
    id: "cp-1",
    proposerAgentId: "a",
    proposerName: "에이다",
    kind: "self",
    fields: {
      role: "Rust 아키텍트",
      colors: { hair: "#3366aa", shirt: "#224466" },
      cwd: "/Users/me/dev/new-app",
      startupCommand: "claude --dangerously-skip-permissions",
    },
    images: [
      { kind: "portrait", source: "codex", state: "ready", updatedAt: now - 1000 },
      { kind: "sprite", source: "codex", state: "generating", updatedAt: now - 500 },
    ],
    note: "새 저장소로 옮기면서 역할과 초상화를 바꿨습니다.",
    status: "pending",
    createdAt: now - 60000,
    updatedAt: now - 1000,
    current: {
      id: "a",
      name: "에이다",
      role: "개발",
      colors: { hair: "#222222" },
      cwd: "/Users/me/dev/app",
      startupCommand: null,
      portraitUpdatedAt: now - 86400000,
    },
  },
  {
    id: "cp-2",
    proposerAgentId: "b",
    proposerName: "보리",
    kind: "new",
    fields: {
      name: "루나",
      role: "디자이너",
      archetype: "elf",
      cwd: "/Users/me/design",
    },
    images: [
      { kind: "portrait", source: "file", sourceName: "luna.png", state: "ready", updatedAt: now - 2000 },
    ],
    note: "UI 작업을 도와줄 디자이너 캐릭터를 제안합니다.",
    status: "pending",
    createdAt: now - 30000,
    updatedAt: now - 2000,
    current: null,
  },
];

let proposals = makeInitialProposals();
const posts = [];

const makeChars = () => [
  {
    agentId: "a",
    name: "에이다",
    role: "개발",
    cwd: "/Users/me/dev/app",
    clockedOut: false,
    proposals: proposals.filter((p) => p.proposerAgentId === "a").length,
    repo: { key: "", name: "", kind: "none" },
    scripts: 0,
    session: { sessionId: "s1", state: "running" },
    turn: { phase: "idle", at: now, since: now - 10000, agentId: "a" },
    asks: [],
    cli: "claude",
    atPrompt: false,
    queue: { items: [] },
  },
  {
    agentId: "b",
    name: "보리",
    role: "문서",
    cwd: "/Users/me/notes",
    clockedOut: false,
    proposals: proposals.filter((p) => p.proposerAgentId === "b").length,
    repo: { key: "", name: "", kind: "none" },
    scripts: 0,
    session: null,
    turn: null,
    asks: [],
    cli: null,
    atPrompt: null,
    queue: { items: [] },
  },
];

const send = (res, data) => {
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ ok: true, data }));
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (assets[url.pathname]) {
    res.setHeader("content-type", assets[url.pathname][1]);
    return res.end(assets[url.pathname][0]);
  }
  if (url.pathname === "/api/state") {
    return send(res, {
      app: "0.0.0",
      host: "집 맥미니",
      rev: `s${stateRev}-${currentLevel}`,
      characters: makeChars(),
      officeAgent: { session: null, proposals: 0 },
      machines: [],
      folders: [],
      home: "/Users/me",
      access: { device: "테스트 폰", level: currentLevel, features: { shell: true, files: true, asks: true } },
      outputAt: {},
      now: Date.now(),
    });
  }
  if (url.pathname === "/api/usage") return send(res, {});
  if (url.pathname === "/api/tasks") return send(res, { rev: "t1", open: [], done: [] });
  if (url.pathname.startsWith("/api/log/")) return send(res, { epoch: 1, last: 0, attached: true, items: [] });
  if (url.pathname === "/api/proposals" && req.method === "GET") {
    const curRev = `p${propRev}`;
    if (url.searchParams.get("rev") === curRev) return send(res, { same: true, rev: curRev });
    return send(res, {
      enabled: true,
      proposals,
      roles: [{ id: "r1", name: "리뷰어" }],
      workSettingFields: ["cwd", "startupCommand", "shell"],
      rev: curRev,
    });
  }
  if (/^\/api\/proposals\/[^/]+\/image\//.test(url.pathname)) {
    res.setHeader("content-type", "image/png");
    return res.end(PNG_PROPOSED);
  }
  if (/^\/api\/proposals\/[^/]+\/current-image\//.test(url.pathname)) {
    res.setHeader("content-type", "image/png");
    return res.end(PNG_CURRENT);
  }
  if (req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : null;
    posts.push({ path: url.pathname, level: currentLevel, body: parsed });

    const applyMatch = url.pathname.match(/^\/api\/proposals\/([^/]+)\/apply$/);
    if (applyMatch) {
      const id = applyMatch[1];
      const workKeys = ["cwd", "startupCommand", "shell"];
      const hasWork = workKeys.some((k) => parsed?.fieldSelections?.[k] === true);
      if (currentLevel === "view" || (hasWork && currentLevel !== "full")) {
        res.statusCode = 403;
        res.setHeader("content-type", "application/json");
        return res.end(JSON.stringify({ ok: false, error: "web-dash-level" }));
      }
      proposals = proposals.filter((p) => p.id !== id);
      propRev++;
      stateRev++;
      return send(res, { id, status: "applied" });
    }
    const rejectMatch = url.pathname.match(/^\/api\/proposals\/([^/]+)\/reject$/);
    if (rejectMatch) {
      const id = rejectMatch[1];
      if (currentLevel === "view") {
        res.statusCode = 403;
        res.setHeader("content-type", "application/json");
        return res.end(JSON.stringify({ ok: false, error: "web-dash-level" }));
      }
      proposals = proposals.filter((p) => p.id !== id);
      propRev++;
      stateRev++;
      return send(res, { id, status: "rejected" });
    }
    return send(res, null);
  }
  res.statusCode = 404;
  res.end();
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;

const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: "ko-KR" });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
await mkdir(outDir, { recursive: true });

// 1) 보기 등급(view): 목록 칩 + 읽기 전용 카드 확인
await p.goto(base);
await p.locator(".card.clickable").filter({ hasText: "에이다" }).locator(".chip.proposal").waitFor();
await p.screenshot({ path: `${outDir}/proposals-list.png` });

await p.locator(".card.clickable").filter({ hasText: "에이다" }).click();
await p.locator('.prop-card[data-proposal-id="cp-1"]').waitFor();
assert.equal(await p.locator('.prop-card[data-proposal-id="cp-1"] .prop-apply-btn').count(), 0, "view level has no apply button");
assert.equal(await p.locator('.prop-card[data-proposal-id="cp-1"] input[type="checkbox"]:not(:disabled)').count(), 0, "all checkboxes disabled in view level");
await p.locator('.prop-card[data-proposal-id="cp-1"]').filter({ hasText: "보기 전용 기기" }).waitFor();
await p.screenshot({ path: `${outDir}/proposals-view.png`, fullPage: true });

// 2) 조작 등급(control): 작업 설정 잠금, 일반 필드 값 고치기 후 적용
currentLevel = "control";
stateRev++;
await p.reload();
await p.locator(".card.clickable").filter({ hasText: "에이다" }).click();
const card1 = p.locator('.prop-card[data-proposal-id="cp-1"]');
await card1.waitFor();
assert.equal(await card1.locator('.prop-row[data-field="cwd"] input[type="checkbox"]').isDisabled(), true, "cwd locked in control");
assert.equal(await card1.locator('.prop-row[data-field="startupCommand"] input[type="checkbox"]').isDisabled(), true, "startupCommand locked in control");
assert.equal(await card1.locator('.prop-row[data-field="role"] input[type="checkbox"]').isChecked(), true, "role checked in control");
assert.equal(await card1.locator('.prop-img-row[data-image-kind="portrait"] input[type="checkbox"]').isChecked(), true, "ready portrait checked");
assert.equal(await card1.locator('.prop-img-row[data-image-kind="sprite"] input[type="checkbox"]').isDisabled(), true, "generating sprite disabled");
await p.screenshot({ path: `${outDir}/proposals-control.png`, fullPage: true });

// 값 고치기 → 적용
await card1.locator('.prop-row[data-field="role"] .prop-edit-btn').click();
await card1.locator('.prop-row[data-field="role"] .prop-input').fill("수석 Rust 엔지니어");
await card1.locator('.prop-row[data-field="role"] .prop-edit-btn').click();
await card1.locator('.prop-row[data-field="role"]').filter({ hasText: "수정됨" }).waitFor();
await p.screenshot({ path: `${outDir}/proposals-control-edited.png`, fullPage: true });

await card1.locator(".prop-apply-btn").click();
await p.locator("#toast").filter({ hasText: "제안을 적용했습니다" }).waitFor();
assert.equal(posts.length, 1);
assert.equal(posts[0].path, "/api/proposals/cp-1/apply");
assert.equal(posts[0].body.fieldSelections.role, true);
assert.equal(posts[0].body.fieldSelections.cwd, false);
assert.equal(posts[0].body.fieldSelections.startupCommand, false);
assert.equal(posts[0].body.editedValues.role, "수석 Rust 엔지니어");
assert.equal(posts[0].body.imageSelections.portrait, true);

// 3) 전체 등급(full): 새 캐릭터 제안에서 작업 설정(cwd) 체크 가능 + 2회 확인 거절
currentLevel = "full";
stateRev++;
await p.locator("button.back").click();
await p.locator(".card.clickable").filter({ hasText: "보리" }).click();
const card2 = p.locator('.prop-card[data-proposal-id="cp-2"]');
await card2.waitFor();
assert.equal(await card2.locator('.prop-row[data-field="cwd"] input[type="checkbox"]').isDisabled(), false, "cwd unlocked in full");
assert.equal(await card2.locator('.prop-row[data-field="cwd"] input[type="checkbox"]').isChecked(), true, "cwd checked in full");
await p.screenshot({ path: `${outDir}/proposals-full-new.png`, fullPage: true });

// 거절 (한 번 눌러 확인 → 두 번째 눌러 실행)
await card2.locator('[data-action="reject"]').click();
await card2.locator('[data-action="reject"]').click();
await p.locator("#toast").filter({ hasText: "제안을 거절했습니다" }).waitFor();
assert.equal(posts.length, 2);
assert.equal(posts[1].path, "/api/proposals/cp-2/reject");
assert.equal(await p.locator('.prop-card[data-proposal-id="cp-2"]').count(), 0);

assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
await browser.close();
server.close();
console.log(`OK (${posts.length} requests verified, screenshots in ${outDir})`);

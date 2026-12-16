// scripts/dash-repos-shot.mjs
//
// 웹 상태판 저장소 탭(src-tauri/web/repos.js)과 시작 창(start.js)을 가짜 API로 띄워 데스크톱·폰 크기로 찍는다.
//   node scripts/dash-repos-shot.mjs [출력 폴더(기본 /tmp/dash-repos-shot)]
// 찍고 확인하는 것: 이벤트 스트림(repo-summary)으로 받은 목록(위층부터, 상태 점, 안 읽음 굵게, 필터), `#repo-<id>` 해시로 바로 열기,
// 상세(머리·일하는 중 칸·칸반·메모/스크립트/기록/변경 탭), 저장소 스크립트 실행, 저장소로 시작(추천 선택·동시 작업 경고·
// 재시작 필요 캐릭터를 고르면 ‘재시작하고 시작’ → restart로 보냄), 폰 크기 목록 → 상세. 왼쪽은 목록 보기로 고정한다(타워는
// dash-tower-shot.mjs).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-repos-shot");
const js = ["dash", "theme", "boot", "start", "tasks", "repos", "shell", "scripts", "files", "memo", "proposals"];
const files = {
  "/": ["src-tauri/web/dash.html", "text/html; charset=utf-8"],
  "/dash.css": ["src-tauri/web/dash.css", "text/css; charset=utf-8"],
  ...Object.fromEntries(js.map((n) => [`/${n}.js`, [`src-tauri/web/${n}.js`, "text/javascript; charset=utf-8"]])),
};
const assets = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, [f, type]]) => [k, [await readFile(resolve(f), "utf8"), type]])));
const now = Date.now();
// 폴더 메모(이 체크아웃에만 붙는 짧은 글). 상세 머리에서 고치면 바뀐다.
const app = { id: "r-1", key: "github.com/acme/agent-office", name: "agent-office", kind: "remote", note: "🕷️ 크롤링 전용" };
const characters = [
  { agentId: "a", name: "커널", role: "개발", cwd: "/Users/me/dev/agent-office", repo: app, scripts: 2,
    session: { sessionId: "s1", state: "running" }, turn: { phase: "needs-human", at: now - 4000, since: now - 4000, agentId: "a" },
    asks: [{ id: "q1", toolName: "Bash", toolInput: { command: "npm run build" }, at: now - 4000 }], cli: "claude", atPrompt: false, queue: { items: [] },
    work: { title: "로그인 오류 고치기", id: "t-2" } },
  { agentId: "b", name: "오버플로우", role: "테스트", cwd: "/Users/me/dev/agent-office", repo: app, scripts: 2,
    session: { sessionId: "s2", state: "running" }, turn: { phase: "working", at: now - 1000, since: now - 60000, agentId: "b" }, asks: [], cli: "claude", atPrompt: false, queue: { items: [] } },
  { agentId: "c", name: "에이다", role: "문서", cwd: null, repo: { key: "", name: "", kind: "none" }, scripts: 0, session: null, turn: null, asks: [], cli: null, atPrompt: null, queue: { items: [] } },
  { agentId: "d", name: "시니어캣", role: "리뷰", cwd: "/Users/me/dev/note-zeta", repo: { id: "r-2", key: "github.com/acme/note-zeta", name: "note-zeta", kind: "remote" }, scripts: 0,
    session: { sessionId: "s4", state: "running" }, turn: { phase: "idle", at: now - 300000, agentId: "d" }, asks: [], cli: "claude", atPrompt: true, queue: { items: [] } },
];
const row = (id, title, status, extra = {}) => ({ id, title, body: "", status, order: 0, assigneeAgentId: null, assigneeName: null, plan: false, dependsOn: [], sessionIds: [],
  repo: { key: app.key }, repoRef: { id: "r-1", key: app.key, name: app.name, kind: "remote" }, createdAt: now - 86400000, updatedAt: now - 3600000, ...extra });
const tasks = {
  open: [
    row("t-1", "시작 창 다듬기", "todo"), row("t-5", "저장소 타워 플랜", "todo", { plan: true }),
    row("t-2", "로그인 오류 고치기", "in_progress", { assigneeAgentId: "a", assigneeName: "커널" }), row("t-3", "등록부 이주 테스트", "in_progress", { assigneeAgentId: "b", assigneeName: "오버플로우" }),
    row("t-4", "문서 갱신", "review", { lastAssigneeAgentId: "c" }),
  ],
  done: [row("t-9", "버전 0.9.1", "done", { updatedAt: now - 7200000 })],
};
let summaryRev = 1;
const repos = () => ({
  rev: `s${summaryRev}`,
  repos: [
    { ...app, path: "/Users/me/dev/agent-office", order: 3, lastUsedAt: now, folder: false, remoteUrl: "git@github.com:acme/agent-office.git", state: "human",
      workers: [{ agentId: "a", name: "커널", phase: "human" }, { agentId: "b", name: "오버플로우", phase: "working" }],
      tasks: { todo: 1, inProgress: 2, review: 1, queue: 0, open: 4 }, last: null, git: { branch: "main", ahead: 2, behind: 0, dirty: 3 } },
    { id: "r-2", key: "github.com/acme/note-zeta", name: "note-zeta", kind: "remote", note: "🤖 자동 작업용 — 사람이 직접 고치지 않는다", path: "/Users/me/dev/note-zeta", order: 2, folder: false, state: "idle",
      workers: [{ agentId: "d", name: "시니어캣", phase: "idle" }], tasks: { todo: 2, inProgress: 0, review: 0, queue: 0, open: 2 }, last: null, git: { branch: "dev", ahead: 0, behind: 1 } },
    { id: "r-3", key: "github.com/acme/docs-site", name: "docs-site", kind: "remote", path: "/Users/me/dev/docs-site", order: 1, folder: false, state: "unread",
      workers: [], tasks: { todo: 0, inProgress: 0, review: 1, queue: 1, open: 2 }, last: { agentId: "c", name: "에이다", at: now - 2 * 86400000 }, git: { branch: "main" } },
    { id: "r-4", key: "local:m1:/Users/me/dev/zelengine", name: "zelengine", kind: "local", path: "/Users/me/dev/zelengine", folderMissing: true, order: 0, folder: false, state: "idle",
      workers: [], tasks: { todo: 1, inProgress: 0, review: 0, queue: 0, open: 1 }, last: { agentId: "c", name: "에이다", at: now - 3 * 86400000 }, git: { branch: "main" } },
  ],
  home: { id: "home", key: "", name: "", kind: "none", state: "idle", workers: [], tasks: { todo: 3, inProgress: 0, review: 0, queue: 0, open: 3 }, last: null },
});
const detail = () => ({
  rev: `d${summaryRev}`,
  repo: repos().repos[0],
  tasks,
  memo: { enabled: true, available: true, repo: app, context: { updatedAt: "2026-12-05T09:10:00+09:00", updatedBy: "커널@Studio" },
    entries: [
      { id: "m-1", title: "빌드는 npm run tauri:build", summary: "릴리스 전 cargo test·vitest를 먼저 돌린다", updatedAt: "2026-12-04T18:00:00+09:00", updatedBy: "human@Studio" },
      { id: "m-2", title: "웹 상태판 캡처", summary: "dash-*-shot.mjs로 폰 크기 확인", updatedAt: "2026-12-03T11:00:00+09:00", updatedBy: "오버플로우@Studio" },
    ] },
  scripts: { enabled: 2, total: 3 },
  triggers: [{ root: "q-1", queueName: "문서 요청", enabled: true, nextAt: now + 3600000, schedule: { kind: "every", minutes: 60 } }],
  sessions: [
    { agentId: "a", name: "커널", sessionId: "s1", startedAt: now - 3600000, modifiedAt: now - 4000, cwd: "/Users/me/dev/agent-office" },
    { agentId: "b", name: "오버플로우", sessionId: "s2", startedAt: now - 7200000, modifiedAt: now - 1000, cwd: "/Users/me/dev/agent-office" },
  ],
  git: { branch: "main", ahead: 2, behind: 0, timedOut: false, changeCount: 3, truncated: false,
    changes: [{ path: "src-tauri/web/repos.js", status: "A", xy: "A." }, { path: "src-tauri/web/dash.js", status: "M", xy: ".M" }, { path: "src-tauri/src/webdash/board.rs", status: "M", xy: "M." }],
    commits: [{ hash: "e0580006", subject: "앱 업무 화면(저장소 분리)", author: "bugcaptor", date: "2026-12-05 10:12" }, { hash: "ae8df289", subject: "office-task CLI 저장소·시작", author: "bugcaptor", date: "2026-12-04 21:40" }] },
});
const scriptView = { agentId: "", repoId: "r-1", repo: app, root: "/Users/me/dev/agent-office", rev: "sc1", timeoutSec: 600,
  scripts: [
    { id: "s-1", label: "Pull", script: "set -eu\ngit pull --ff-only", by: "human", updatedAt: now, enabled: true },
    { id: "s-2", label: "Push main", script: "git push origin main", by: "human", updatedAt: now, enabled: true },
  ],
  runs: [{ id: "r1", agentId: "", agentName: "", repoKey: app.key, root: "/Users/me/dev/agent-office", scriptId: "s-1", label: "Pull", script: "git pull", origin: "web",
    startedAt: now - 300000, endedAt: now - 297000, exit: 0, status: "ok", output: "Already up to date.", lines: 1, dropped: 0 }] };
const startOptions = { recommended: { agentId: "c", reason: "repo" }, repoKey: app.key, candidates: [
  { agentId: "a", name: "커널", idle: false, concurrent: ["b"], restartRequired: false, cwdMismatch: false, humanInputPending: false, session: true },
  { agentId: "b", name: "오버플로우", idle: false, concurrent: ["a"], restartRequired: false, cwdMismatch: false, humanInputPending: false, session: true },
  { agentId: "c", name: "에이다", idle: true, concurrent: ["a", "b"], restartRequired: false, cwdMismatch: false, humanInputPending: false, session: false },
  { agentId: "d", name: "시니어캣", idle: true, concurrent: ["a", "b"], restartRequired: true, cwdMismatch: true, humanInputPending: false, session: true },
] };
const posts = [];
const send = (res, data) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ ok: true, data })); };
const failWith = (res, error) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ ok: false, error })); };
const logItems = (who) => [{ seq: 1, kind: "user", text: `${who}: 로그인 오류 고쳐 줘`, at: now - 60000 }, { seq: 2, kind: "assistant", text: "원인을 찾는 중입니다. 세션 쿠키 만료 처리를 보고 있습니다.", at: now - 30000 }];
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (assets[url.pathname]) { res.setHeader("content-type", assets[url.pathname][1]); return res.end(assets[url.pathname][0]); }
  if (url.pathname === "/api/repos/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.write(`event: repo-summary\ndata: ${JSON.stringify(repos())}\n\n`);
    const t = setInterval(() => res.write(": ping\n\n"), 5000);
    req.on("close", () => clearInterval(t));
    return;
  }
  if (url.pathname === "/api/state") return send(res, { app: "0.0.0", host: "Studio", rev: "r1", characters, officeAgent: { session: null }, machines: [], folders: [], home: "/Users/me", outputAt: {}, now: Date.now(), access: { device: "폰", level: "full", features: { shell: false, files: false, asks: true } } });
  if (url.pathname === "/api/usage") return send(res, {});
  if (url.pathname === "/api/memos") return send(res, { enabled: true, client: false, online: true, repos: [] });
  if (url.pathname === "/api/tasks") return send(res, { rev: "t1", ...tasks, doneTotal: 1, allDone: false });
  if (url.pathname === "/api/repos") return send(res, repos());
  if (url.pathname === "/api/repos/r-1") return send(res, detail());
  if (url.pathname === "/api/repos/home") return send(res, { rev: "h1", repo: repos().home, tasks: { open: [], done: [] } });
  if (url.pathname === "/api/repos/r-1/scripts" && req.method === "GET") return send(res, scriptView);
  if (url.pathname === "/api/start-options") return send(res, startOptions);
  if (url.pathname === "/api/agents/d/screen") return send(res, { cols: 80, totalRows: 3, empty: false, lines: [[{ t: "$ claude" }], [{ t: "> working...", fg: "#0a0" }], [{ t: "? for shortcuts" }]] });
  if (url.pathname.startsWith("/api/log/")) {
    const who = decodeURIComponent(url.pathname.split("/").pop());
    if (url.searchParams.get("after")) return send(res, { epoch: 1, last: 2, attached: true, items: [] });
    return send(res, { epoch: 1, last: 2, attached: true, items: logItems(who) });
  }
  if (req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : null;
    posts.push({ path: url.pathname, body: parsed });
    if (url.pathname === "/api/repos/r-1/start") {
      // 재시작이 필요한 캐릭터를 restart 없이 보내면 서버처럼 거절한다.
      if (parsed.agentId === "d" && !parsed.restart) return failWith(res, "restart-required");
      return send(res, { agentId: parsed.agentId });
    }
    if (url.pathname === "/api/repos/r-1/scripts/run") return send(res, { busy: ["커널", "오버플로우"] });
    return send(res, null);
  }
  res.statusCode = 404; res.end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ channel: "chrome", headless: true });
await mkdir(outDir, { recursive: true });
const errors = [];

// ── 데스크톱: 목록 + 상세 ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, locale: "ko-KR" });
  await ctx.addInitScript(() => localStorage.setItem("agent-office-web-dash-repo-view", "list"));
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(`${origin}/#repo-r-1`);
  await p.locator(".rp-row").first().waitFor();
  // 위층부터(order 내림차순), 맨 끝은 저장소 없음(홈).
  assert.deepEqual(await p.locator(".rp-row .rp-n").allTextContents(), ["agent-office", "note-zeta", "docs-site", "zelengine", "저장소 없음"]);
  assert.equal(await p.locator(".rp-row.unread .rp-n").textContent(), "docs-site", "안 읽음은 굵게");
  assert.equal(await p.locator(".rp-row").first().locator(".rp-dot.human").count(), 1);
  assert.equal(await p.locator('nav button.active').textContent(), "저장소");
  await p.locator("#rp-head .rp-title").filter({ hasText: "agent-office" }).waitFor();
  await p.locator("#rp-panes > .pane").nth(1).waitFor();
  await p.locator(".rp-kanban .rp-card").first().waitFor();
  await p.locator("#rp-tabbody .rp-memo li").first().waitFor();
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${outDir}/repos-desktop.png`, fullPage: true });
  assert.deepEqual(await p.locator(".rp-col h4").allTextContents(), ["할 일 2", "진행 중 2", "검토 1", "완료 · 최근 1"], "플랜 루트 카드도 할 일에 보인다");

  // 필터
  await p.locator(".rp-filter").fill("zeta");
  assert.deepEqual(await p.locator(".rp-row .rp-n").allTextContents(), ["note-zeta"]);
  await p.locator(".rp-filter").fill("");
  // 폴더 메모: 목록에 보이고, 메모로도 찾고, 상세 머리에서 고친다(비우면 지움).
  assert.deepEqual(await p.locator(".rp-row .repo-note").allTextContents(), ["🕷️ 크롤링 전용", "🤖 자동 작업용 — 사람이 직접 고치지 않는다"]);
  await p.locator(".rp-filter").fill("자동 작업");
  assert.deepEqual(await p.locator(".rp-row .rp-n").allTextContents(), ["note-zeta"]);
  await p.locator(".rp-filter").fill("");
  assert.equal(await p.locator("#rp-note").inputValue(), "🕷️ 크롤링 전용");
  await p.locator("#rp-note").fill("🛠️ 작업용");
  await p.locator("#rp-note").press("Enter");
  await p.locator(".rp-row").first().locator(".repo-note", { hasText: "🛠️ 작업용" }).waitFor();
  assert.deepEqual(posts.filter((x) => x.path === "/api/repos/r-1/note").map((x) => x.body), [{ note: "🛠️ 작업용" }]);
  await p.locator(".rp-busy input").check();
  assert.deepEqual(await p.locator(".rp-row .rp-n").allTextContents(), ["agent-office"]);
  await p.locator(".rp-busy input").uncheck();

  // 탭들
  await p.getByRole("tab", { name: /스크립트/ }).click();
  await p.locator("#scripts > .btns button").first().waitFor();
  assert.deepEqual(await p.locator("#scripts > .btns button").allTextContents(), ["▶ Pull", "▶ Push main"]);
  assert.equal(await p.locator("#scripts").getByRole("button", { name: /맡기기/ }).count(), 0, "저장소 실행엔 캐릭터에게 맡기기가 없다");
  await p.locator("#scripts").getByRole("button", { name: "▶ Pull" }).click();
  await p.locator("#scripts .sc-ask").getByRole("button", { name: "실행", exact: true }).click();
  await p.locator("#scripts .sc-ask.warn").waitFor();
  assert.ok(posts.some((x) => x.path === "/api/repos/r-1/scripts/run" && x.body.scriptId === "s-1"));
  await p.locator("#rp-tabs").screenshot({ path: `${outDir}/repos-scripts.png` });
  await p.getByRole("tab", { name: "기록" }).click();
  await p.locator("#rp-tabbody .linklike").first().waitFor();
  await p.locator("#rp-tabs").screenshot({ path: `${outDir}/repos-history.png` });
  await p.getByRole("tab", { name: /변경/ }).click();
  await p.locator(".rp-changes li").first().waitFor();
  await p.locator("#rp-tabs").screenshot({ path: `${outDir}/repos-changes.png` });

  // 저장소로 시작: 추천(에이다, 이 저장소에서 최근) 선택, 동시 작업 경고, 첫 지시 + 업무로 남기기.
  await p.locator("#rp-head").getByRole("button", { name: "▶ 저장소로 시작" }).click();
  await p.locator(".st-cand.on").waitFor();
  assert.match(await p.locator(".st-cand.on").textContent(), /에이다.*이 저장소에서 최근/);
  assert.match(await p.locator("div.st-note").textContent(), /커널, 오버플로우/);
  assert.equal(await p.locator(".st-body .repo-note").textContent(), "🛠️ 작업용");
  await p.locator("#st-text").fill("README의 설치 절을 고쳐 줘");
  // 업무로 남기기는 기본으로 켜져 있다.
  assert.equal(await p.locator(".st-keep input").isChecked(), true);
  await p.screenshot({ path: `${outDir}/repos-start.png` });
  // 다른 폴더에서 CLI가 떠 있는 캐릭터를 고르면 단추가 ‘재시작하고 시작’이 된다.
  await p.locator(".st-cand").filter({ hasText: "시니어캣" }).click();
  assert.equal(await p.locator("#st-go").textContent(), "재시작하고 시작");
  // 재시작할 캐릭터의 현재 터미널 화면 미리보기가 찌그러지지 않고 보인다(본문이 넘쳐도 높이 0이 되지 않게).
  await p.locator(".st-body .term-prev-body").waitFor();
  assert.match(await p.locator(".st-body .term-prev-body").textContent(), /working/);
  assert.ok((await p.locator(".st-body .term-prev").boundingBox()).height > 40);
  await p.locator(".st-dialog").screenshot({ path: `${outDir}/repos-start-restart.png` });
  await p.locator("#st-go").click();
  await p.locator("#st-layer").waitFor({ state: "detached" });
  const start = posts.filter((x) => x.path === "/api/repos/r-1/start").pop();
  assert.deepEqual(start.body, { agentId: "d", restart: true, text: "README의 설치 절을 고쳐 줘", keepAsTask: true, worktree: true });
  await ctx.close();
}

// ── 폰: 목록 → 상세 ──
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: "ko-KR" });
  await ctx.addInitScript(() => localStorage.setItem("agent-office-web-dash-repo-view", "list"));
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(`${origin}/#t=abc`);
  await p.locator("nav button").filter({ hasText: "저장소" }).click();
  await p.locator(".rp-row").first().waitFor({ timeout: 8000 }).catch(async (e) => { await p.screenshot({ path: `${outDir}/debug-phone.png` }); console.log(await p.locator("main").innerHTML()); throw e; });
  assert.equal(await p.locator("#rp-detail").count(), 0, "좁은 화면은 목록만");
  await p.screenshot({ path: `${outDir}/repos-phone-list.png` });
  await p.locator(".rp-row").first().click();
  await p.locator("#rp-head .rp-title").waitFor();
  assert.match(p.url(), /#repo-r-1$/);
  await p.locator(".rp-kanban .rp-card").first().waitFor();
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${outDir}/repos-phone-detail.png`, fullPage: true });
  await p.locator("#rp-head button.back").click();
  await p.locator(".rp-row").first().waitFor();
  // 등록한 폴더가 이 머신에 없는 저장소: 표시하고 시작 단추를 막는다.
  const gone = p.locator(".rp-row").filter({ hasText: "zelengine" });
  assert.match(await gone.locator(".rp-sub").textContent(), /^폴더 없음/);
  await gone.click();
  await p.locator("#rp-head .tb-missing").waitFor();
  assert.equal(await p.locator("#rp-head button.primary").isDisabled(), true, "폴더 없는 저장소는 시작할 수 없다");
  await p.screenshot({ path: `${outDir}/repos-phone-folder-missing.png` });
  await ctx.close();
}

assert.deepEqual(errors, []);
console.log("ok", outDir);
await browser.close();
server.close();

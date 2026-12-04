// scripts/dash-tasks-shot.mjs
//
// 웹 상태판 업무 탭(src-tauri/web/tasks.js)의 보드 고르기·저장소별 묶기를 가짜 API로 띄워 찍고 흐름을 확인한다.
//   node scripts/dash-tasks-shot.mjs [출력 폴더(기본 /tmp/dash-tasks-shot)]
// 찍는 것: 머신 연동 호스트의 `🏠 호스트 | 💻 머신 …` 보드 고르기, 붙은 머신 보드(그 머신 캐릭터만 담당 후보, 사본 `agents`로
// 채운 캐릭터)에서 업무 만들기·수정·보내기(`?machine=`, 담당은 `기기id:` 원격 id), 끊긴 머신 보드(읽기 전용 띠·조작 단추 꺼짐),
// 옛 앱 머신(업데이트 안내), 고른 보드 기억, 저장소별 묶기(업무 `repoRef` 먼저·담당 캐릭터 저장소·플랜 단계는 루트 묶음·
// 저장소 없음은 맨 끝·묶음 머리 `📝 메모 n`), 캐릭터 화면 업무 배지 → 그 머신 보드의 그 업무(없으면 이 머신 보드),
// 다른 머신 캐릭터 화면의 업무 보내기(그 머신 보드)·보낸 업무, 진행 중 업무 미리보기(원격 캐릭터 로그), 마크다운 플랜(템플릿·검사·
// 줄 번호 문제·적용·플랜 루트의 마크다운으로 고치기), 폰·다크.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-tasks-shot");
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
const APP = { key: "github.com/acme/app", name: "acme/app", kind: "remote" };
const TOOLS = { key: "local:d-st:/w/tools", name: "tools · studio", kind: "local" };
const ST = "d-st", LP = "d-lp", OLD = "d-old";
const machines = [
  { id: ST, name: "studio", online: true, count: 2 },
  { id: LP, name: "laptop", online: false, count: 1 },
  { id: OLD, name: "old-mac", online: true, count: 1 },
];
const remote = (device, id, name, extra) => ({
  agentId: `${device}:${id}`, name, role: "", cwd: "/w", clockedOut: false, portrait: null, remote: true,
  machine: { id: device, name: machines.find((m) => m.id === device).name, online: machines.find((m) => m.id === device).online },
  session: null, turn: null, asks: [], queue: null, ...extra,
});
const characters = [
  { agentId: "a", name: "에이다", role: "개발", cwd: "/w/app", clockedOut: false, session: { sessionId: "s1", state: "running" }, turn: { phase: "idle", at: now }, asks: [], repo: APP, label: { cwd: "/w/app" } },
  { agentId: "b", name: "보리", role: "리뷰", cwd: "/Users/me", clockedOut: false, session: null, turn: null, asks: [], repo: { key: "", name: "", kind: "none" } },
  remote(ST, "r1", "Ada", { repo: APP, cwd: "/w/app", session: { sessionId: "rs1", state: "running" }, turn: { phase: "working", at: now, since: now - 30000 }, cli: "claude", atPrompt: false, defaultCli: "claude",
    work: { id: "s-2", title: "API 테스트 고치기", plan: null }, label: { cwd: "/w/app", goal: "API 테스트" } }),
  remote(ST, "r2", "Bob", { repo: TOOLS, cwd: "/w/tools", session: { sessionId: "rs2", state: "running" }, turn: { phase: "idle", at: now - 1000 }, atPrompt: true,
    work: { id: "h-9", title: "호스트가 맡긴 업무", plan: null } }),
  remote(LP, "r3", "Cleo", { repo: APP }),
  remote(OLD, "r4", "Dan", {}),
];
let rev = 1;
const item = (id, title, extra) => ({ id, title, body: "", status: "todo", order: 0, sessionIds: [], createdAt: now, updatedAt: now, ...extra });
const host = {
  open: [
    item("h-1", "로그인 화면 고치기", { assigneeAgentId: "a", order: 1 }),
    item("h-2", "결제 플랜", { assigneeAgentId: "a", order: 2, dependsOn: ["h-3"], plan: true }),
    item("h-3", "결제 API 붙이기", { assigneeAgentId: "b", order: 3 }),
    item("h-9", "호스트가 맡긴 업무", { assigneeAgentId: `${ST}:r2`, status: "in_progress", order: 4,
      repo: { url: "git@github.com:acme/app.git", branch: "feat/pay" }, repoRef: APP }),
    item("h-5", "아무 데나 메모", { order: 5 }),
  ],
  done: [],
};
// 다른 머신 보드: 그 머신 캐릭터 id(`r1`)로 담는다 — 호스트(dash.js)가 받을 때 원격 id로 바꾼다.
const studio = {
  open: [item("s-1", "스크립트 정리", { assigneeAgentId: "r2", order: 1 }), item("s-2", "API 테스트 고치기", { assigneeAgentId: "r1", status: "in_progress", order: 2 })],
  done: [],
};
const laptop = { open: [item("l-1", "노트북에서 하던 일", { assigneeAgentId: "r3", order: 1 })], done: [] };
let seq = 0;
const posts = [];
const reqs = [];
const reply = (res, body) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); };
const send = (res, data) => reply(res, { ok: true, data });
const fail = (res, error) => reply(res, { ok: false, error });
const boardView = (b, extra) => {
  const body = { open: b.open, done: b.done, doneTotal: b.done.length, allDone: false, observerEnabled: true, sessionCostEnabled: false, ...extra };
  return { ...body, rev: String(JSON.stringify(body).length) + ":" + rev };
};
// 사본의 담당 후보는 호스트가 아는 그 머신 명단이다. Eve는 상태판 명단에 아직 안 올라온 캐릭터(사본 agents로 채운다).
const agentsOf = (device) => [...characters.filter((c) => c.remote && c.machine.id === device).map((c) => ({ id: c.agentId.split(":")[1], remoteId: c.agentId, name: c.name })),
  ...(device === ST ? [{ id: "r5", remoteId: `${ST}:r5`, name: "Eve" }] : [])];
// 호스트의 `local_assignee`: `기기id:` 원격 id를 그 머신 id로.
const local = (device, v) => (typeof v === "string" && v.startsWith(device + ":") ? v.slice(device.length + 1) : v);
function apply(b, device, path, body) {
  const all = () => [...b.open, ...b.done];
  if (path === "/api/tasks") {
    const id = `${device ? "s" : "h"}-n${++seq}`;
    b.open.push(item(id, body.title, { body: body.body, assigneeAgentId: local(device, body.assigneeAgentId) || undefined, order: 99, status: body.send ? "in_progress" : body.status || "todo" }));
    return { itemId: id };
  }
  const m = path.match(/^\/api\/tasks\/([^/]+)\/(\w+)$/);
  const it = m && all().find((t) => t.id === decodeURIComponent(m[1]));
  if (!it) return { error: "task-not-found" };
  if (m[2] === "edit") {
    const patch = { ...body };
    if ("assigneeAgentId" in patch) patch.assigneeAgentId = local(device, patch.assigneeAgentId) || undefined;
    Object.assign(it, patch, { updatedAt: Date.now() });
  } else if (m[2] === "send") it.status = "in_progress";
  else if (m[2] === "done") { b.open = b.open.filter((t) => t !== it); it.status = "done"; b.done.unshift(it); }
  else if (m[2] === "delete") { b.open = b.open.filter((t) => t !== it); b.done = b.done.filter((t) => t !== it); }
  return { ok: true };
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (assets[url.pathname]) { res.setHeader("content-type", assets[url.pathname][1]); return res.end(assets[url.pathname][0]); }
  if (url.pathname.startsWith("/api/")) reqs.push(url.pathname + url.search);
  if (url.pathname === "/api/state") return send(res, { app: "0.0.0", host: "맥미니", rev: "r" + rev, characters, officeAgent: { session: null }, machines, folders: [], home: "/Users/me", outputAt: {}, now: Date.now() });
  if (url.pathname === "/api/usage") return send(res, {});
  if (url.pathname.startsWith("/api/models/")) return send(res, []);
  if (url.pathname.startsWith("/api/log/")) return send(res, { epoch: 1, last: 1, attached: true, items: [{ seq: 1, role: "assistant", kind: "text", text: "테스트를 돌려 보겠습니다" }] });
  if (url.pathname === "/api/memos") return send(res, { enabled: true, client: false, online: true, repos: [{ ...APP, entries: 3, contextUpdatedAt: null, characters: ["에이다"] }] });
  if (url.pathname === "/api/memo") return send(res, { ...APP, context: null, entries: [], enabled: true, client: false, online: true, rev: "m1" });
  const device = url.searchParams.get("machine") || "";
  // 플랜 마크다운: 검사는 앱 렌더러(Rust `plan_md`) 몫이라 여기서는 `## ` 단계만 세어 답한다.
  if (url.pathname === "/api/tasks/plan-template") return send(res, { text: "# 플랜 제목\n\n```plan\nto:\n```\n\n목표와 맥락.\n\n## 첫 단계\n\n할 일.\n\n## 둘째 단계\n\n다음 일.\n" });
  const planMd = url.pathname.match(/^\/api\/tasks\/([^/]+)\/plan-md$/);
  if (planMd) return send(res, { title: "결제 플랜", text: `# 결제 플랜\n\n\`\`\`plan\nid: ${decodeURIComponent(planMd[1])}\nstatus: todo\n\`\`\`\n\n결제 붙이기.\n\n## 결제 API 붙이기\n\n\`\`\`step\nid: h-3\nstatus: todo\n\`\`\`\n\nAPI.\n` });
  if (url.pathname === "/api/tasks" && req.method === "GET") {
    if (!device) return send(res, boardView(host));
    const m = machines.find((x) => x.id === device);
    if (!m) return fail(res, "link-unknown-device");
    if (device === OLD) return fail(res, "link-board-unsupported");
    const b = device === ST ? studio : laptop;
    return send(res, boardView(b, { machine: { id: m.id, name: m.name }, online: m.online, readOnly: !m.online, syncedAt: m.online ? Date.now() : now - 5 * 60000, agents: agentsOf(device) }));
  }
  if (req.method === "POST") {
    let raw = ""; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    posts.push({ path: url.pathname, machine: device || null, body });
    if (!url.pathname.startsWith("/api/tasks")) return send(res, null);
    if (device === LP) return fail(res, "link-board-offline");
    if (url.pathname === "/api/tasks/plan-import") {
      const md = body.markdown || "";
      if (!/^## /m.test(md)) return send(res, { ok: false, issues: [{ code: "no-steps", message: "no ## step" }, { code: "unknown-key", line: 3, value: "colour", message: "unknown key" }] });
      const title = (md.match(/^# (.*)$/m) || [, ""])[1];
      const steps = [...md.matchAll(/^## (.*)$/gm)].map((m) => m[1]);
      const existing = (md.match(/^id: (\S+)$/m) || [])[1];
      const change = { rootId: existing || "h-new", rootTitle: title, createdPlan: !existing, unchanged: existing ? 1 : 0, warnings: [], deletes: [],
        updates: existing ? [{ id: "h-3", title: steps[0], fields: ["body"], patch: {} }] : [],
        creates: existing ? [] : [...steps.map((t, n) => ({ id: `h-s${n}`, title: t, plan: false })), { id: "h-new", title, plan: true }] };
      return send(res, body.dryRun ? { ok: true, change, applied: false } : { ok: true, change, applied: true });
    }
    const r = apply(device === ST ? studio : host, device, url.pathname, body);
    if (r.error) return fail(res, r.error);
    rev++;
    return send(res, r);
  }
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
await p.addInitScript(() => { if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); localStorage.setItem("agent-office-web-dash-tab", "tasks"); localStorage.setItem("agent-office-web-dash-head-open", "1"); } });
await p.goto(base);

const seg = p.locator(".tb-board-seg");
const pressed = async () => (await seg.locator('button[aria-pressed="true"]').textContent()).trim();
const groupNames = async () => p.locator(".tb-group > summary .tb-gname strong").allTextContents();
const lastPost = () => posts.at(-1);

// 1. 이 머신 보드: 보드 고르기가 보이고 이 머신 캐릭터 묶음.
await seg.waitFor();
assert.deepEqual((await seg.locator("button").allTextContents()).map((t) => t.trim()), ["🏠 맥미니", "💻 studio", "💻 laptop", "💻 old-mac"]);
assert.equal(await pressed(), "🏠 맥미니");
await p.locator(".tb-card", { hasText: "로그인 화면 고치기" }).waitFor();
assert.deepEqual(await groupNames(), ["에이다", "보리", "Bob · studio", "미배정"], "이 머신 보드: 이 머신 캐릭터 → 앱이 맡긴 다른 머신 캐릭터 → 미배정");
await p.screenshot({ path: `${outDir}/host-board.png` });
// 원격 배정 저장소 칸은 이 머신 보드에서만(읽기 전용 표시).
// 기존 업무는 읽기 보기로 열린다: 저장소는 표의 한 줄, 본문은 Markdown. 수정을 눌러야 편집 폼이 열린다.
await p.locator(".tb-card", { hasText: "호스트가 맡긴 업무" }).locator(".tb-card-btn").click();
await p.locator("#tb-detail .tb-view").waitFor();
assert.equal(await p.locator("#tb-detail .tb-form").count(), 0, "처음엔 편집 폼이 없다");
assert.equal(await p.locator(".tb-view-meta dd.mono").textContent(), "acme/app · ⎇ feat/pay");
await p.screenshot({ path: `${outDir}/task-view.png` });
await p.locator("#tb-edit-btn").click();
await p.locator(".tb-repo").waitFor();
assert.equal(await p.locator(".tb-repo").textContent(), "acme/app · ⎇ feat/pay");

// 2. 붙은 머신 보드: 그 머신 캐릭터만 묶음·담당 후보, 사본 agents의 캐릭터(Eve)도.
await seg.getByRole("button", { name: "studio" }).click();
await p.locator(".tb-card", { hasText: "스크립트 정리" }).waitFor();
assert.ok(reqs.some((r) => r === `/api/tasks?machine=${ST}`), reqs.slice(-5).join(" "));
assert.deepEqual(await groupNames(), ["Ada", "Bob", "Eve"], "그 머신 캐릭터는 머신 이름 없이, 명단에 없는 캐릭터는 사본 agents로");
assert.equal(await p.evaluate(() => localStorage.getItem("agent-office-web-dash-task-board")), ST);
assert.equal(await p.locator(".tb-band").count(), 0, "붙은 머신은 띠가 없다");
// 진행 중 업무 미리보기: 그 머신 캐릭터 로그(원격 id).
await p.locator(".tb-card", { hasText: "API 테스트 고치기" }).locator(".tb-pv .pv").waitFor();
assert.ok(reqs.some((r) => r.startsWith(`/api/log/${ST}%3Ar1`)), "미리보기는 원격 캐릭터 로그");
await p.screenshot({ path: `${outDir}/remote-board.png` });

// 3. 그 머신 보드에 만들기: 담당 후보는 그 머신 캐릭터, 담당은 원격 id로 보낸다.
await p.getByRole("button", { name: "+ 새 업무" }).click();
const form = p.locator("#tb-detail .tb-form");
await form.waitFor();
assert.deepEqual(await form.locator("select").first().locator("option").allTextContents(), ["미배정", "Ada", "Bob", "Eve"]);
await p.locator("#tb-detail .tb-form input[type=text]").first().fill("원격 새 업무");
await p.locator("#tb-detail .tb-form select").first().selectOption({ label: "Bob" });
await p.locator("#tb-save-btn").click();
await p.locator("#tb-detail[data-mode=item] h2", { hasText: "원격 새 업무" }).waitFor();
assert.equal(lastPost().path, "/api/tasks");
assert.equal(lastPost().machine, ST);
assert.equal(lastPost().body.assigneeAgentId, `${ST}:r2`);
assert.equal(studio.open.find((t) => t.title === "원격 새 업무").assigneeAgentId, "r2", "그 머신에는 그 머신 id로");
await p.locator("#tb-edit-btn").click();
assert.equal(await p.locator("#tb-detail .tb-form select").first().inputValue(), `${ST}:r2`, "받은 사본의 담당은 원격 id로 보인다");
assert.equal(await p.locator(".tb-repo").count(), 0, "다른 머신 보드에는 저장소 칸이 없다");

// 4. 수정·보내기도 그 머신으로.
await p.locator("#tb-detail .tb-form input[type=text]").first().fill("원격 새 업무 (고침)");
await p.locator("#tb-save-btn").click();
await p.locator("#tb-detail h2", { hasText: "원격 새 업무 (고침)" }).waitFor();
assert.deepEqual(lastPost(), { path: `/api/tasks/${encodeURIComponent(studio.open.at(-1).id)}/edit`, machine: ST, body: { title: "원격 새 업무 (고침)" } });
await p.locator("#tb-sendact").getByRole("button", { name: "보내기", exact: true }).click();
await p.waitForFunction(() => document.querySelector("#tb-detail .tb-pill.st-in_progress"));
assert.equal(lastPost().path.endsWith("/send"), true);
assert.equal(lastPost().machine, ST);
await p.screenshot({ path: `${outDir}/remote-board-edit.png` });

// 5. 끊긴 머신: 읽기 전용 띠, 조작 단추·입력이 꺼진다.
await seg.getByRole("button", { name: "laptop" }).click();
await p.locator(".tb-band.ro").waitFor();
assert.equal((await p.locator(".tb-band.ro strong").textContent()).trim(), "💻 laptop · 끊김 · 읽기 전용 · 5분 전 사본");
assert.ok(await p.getByRole("button", { name: "+ 새 업무" }).isDisabled());
assert.equal(await p.locator(".tb-add").count(), 0);
await p.locator(".tb-card", { hasText: "노트북에서 하던 일" }).locator(".tb-card-btn").click();
await p.locator("#tb-detail[data-mode=item]").waitFor();
assert.ok(await p.locator("#tb-edit-btn").isDisabled(), "끊긴 머신 업무는 수정을 열 수 없다");
for (const b of await p.locator("#tb-sendact button").all()) assert.ok(await b.isDisabled(), await b.textContent());
assert.ok(await p.locator("#tb-sched button").first().isDisabled());
assert.equal((await p.locator("#tb-sendact .tb-hint.err").textContent()).trim(), "그 머신이 끊겨 보드를 읽기만 할 수 있습니다");
await p.screenshot({ path: `${outDir}/remote-board-offline.png` });

// 6. 옛 앱 머신: 업데이트 안내.
await seg.getByRole("button", { name: "old-mac" }).click();
await p.locator(".tb-band.old").waitFor();
assert.match(await p.locator(".tb-band.old").textContent(), /old-mac의 Agent Office가 옛 버전/);
assert.equal(await p.locator(".tb-card").count(), 0);
await p.screenshot({ path: `${outDir}/remote-board-old.png` });

// 7. 고른 보드는 다시 열어도 남는다.
await p.reload();
await p.locator(".tb-band.old").waitFor();
assert.equal(await pressed(), "💻 old-mac");

// 8. 저장소별 묶기: 업무 repoRef → 담당 캐릭터 저장소, 플랜 단계는 루트 묶음, 저장소 없음은 끝.
await seg.getByRole("button", { name: "🏠 맥미니" }).click();
await p.locator(".tb-card", { hasText: "로그인 화면 고치기" }).waitFor();
await p.locator(".tb-boardbar .seg:not(.tb-board-seg)").getByRole("button", { name: "저장소별" }).click();
await p.locator(".tb-group.by-repo").first().waitFor();
assert.deepEqual(await groupNames(), ["acme/app", "저장소 없음"]);
const appGroup = p.locator(".tb-group.by-repo", { has: p.locator("strong", { hasText: "acme/app" }) });
assert.deepEqual(await appGroup.locator(".tb-card-title").allTextContents(), ["호스트가 맡긴 업무", "로그인 화면 고치기", "결제 플랜", "결제 API 붙이기"],
  "플랜 단계(보리 — 저장소 없음)는 루트 밑, 다른 머신 캐릭터 업무는 업무에 정한 저장소");
assert.equal(await appGroup.locator(".tb-plan-members .tb-card-title").textContent(), "결제 API 붙이기");
assert.deepEqual(await appGroup.locator(".tb-pill.who").allTextContents(), ["👤 Bob · studio", "👤 에이다", "👤 에이다", "👤 보리"]);
await appGroup.locator(".group-memo", { hasText: "📝 메모 3" }).waitFor({ timeout: 8000 });
assert.equal(await p.evaluate(() => localStorage.getItem("agent-office-web-dash-group")), "repo", "캐릭터 목록 토글과 같은 값");
await p.screenshot({ path: `${outDir}/host-board-by-repo.png` });
await appGroup.locator(".group-memo").click();
await p.locator(".memo-sheet").waitFor();
assert.equal(await appGroup.locator(".tb-group-body").isVisible(), true, "메모 단추는 묶음을 접지 않는다");
await p.keyboard.press("Escape");
await p.locator(".memo-sheet").waitFor({ state: "detached" });
// 다른 머신 보드도 저장소별: Bob은 로컬 저장소(tools · studio), Ada는 acme/app.
await seg.getByRole("button", { name: "studio" }).click();
await p.locator(".tb-group.by-repo", { hasText: "tools · studio" }).waitFor();
assert.deepEqual(await groupNames(), ["acme/app", "tools · studio"]);
await p.screenshot({ path: `${outDir}/remote-board-by-repo.png` });
await p.locator(".tb-boardbar .seg:not(.tb-board-seg)").getByRole("button", { name: "담당자별" }).click();
await p.locator(".tb-group:not(.by-repo)").first().waitFor();

// 9. 캐릭터 화면 업무 배지 → 그 머신 보드의 그 업무. 없으면(호스트가 맡긴 업무) 이 머신 보드에서.
await seg.getByRole("button", { name: "🏠 맥미니" }).click();
await p.locator(".tb-card", { hasText: "로그인 화면 고치기" }).waitFor();
await p.getByRole("button", { name: "캐릭터" }).click();
// 목록 카드의 업무 배지도 같은 곳으로 간다.
await p.locator(".card", { hasText: "Ada" }).first().locator(".work").click();
await p.locator("#tb-detail[data-mode=item] h2", { hasText: "API 테스트 고치기" }).waitFor();
await seg.getByRole("button", { name: "🏠 맥미니" }).click();
await p.locator(".tb-card", { hasText: "로그인 화면 고치기" }).waitFor();
await p.getByRole("button", { name: "캐릭터" }).click();
await p.locator(".card .name", { hasText: "Ada" }).first().click();
await p.locator("#head .work").click();
await p.locator("#tb-detail[data-mode=item] h2", { hasText: "API 테스트 고치기" }).waitFor();
assert.equal(await pressed(), "💻 studio");
await p.getByRole("button", { name: "캐릭터" }).click();
await p.locator(".card .name", { hasText: "Bob" }).first().click();
await p.locator("#head .work").click();
await p.locator("#tb-detail[data-mode=item] h2", { hasText: "호스트가 맡긴 업무" }).waitFor();
assert.equal(await pressed(), "🏠 맥미니", "그 머신 보드에 없어 호스트 보드에서 찾았다");

// 10. 다른 머신 캐릭터 화면: 업무 보내기는 그 머신 보드로, 보낸 업무는 그 머신 보드에서.
await p.getByRole("button", { name: "캐릭터" }).click();
await p.locator(".card .name", { hasText: "Ada" }).first().click();
await p.locator("#sent .sent-row", { hasText: "API 테스트 고치기" }).waitFor();
assert.match(await p.locator("#head .note").textContent(), /업무 보내기는 그 머신에 넘깁니다/);
const tf = p.locator("#taskform");
if (!(await tf.evaluate((d) => d.open))) await tf.locator("summary").click();
await tf.locator("input").fill("폰에서 보낸 일");
// Ada는 CLI가 돌고 있어 재시작 확인을 거친다(그 머신이 다시 확인한다).
await tf.getByRole("button", { name: "재시작하고 보내기" }).click();
await tf.getByRole("button", { name: "한 번 더 눌러 확인" }).click();
await p.locator("#sent .sent-row", { hasText: "폰에서 보낸 일" }).waitFor();
assert.deepEqual({ ...lastPost(), body: { ...lastPost().body, cli: undefined } },
  { path: "/api/tasks", machine: ST, body: { title: "폰에서 보낸 일", body: "", assigneeAgentId: `${ST}:r1`, cli: undefined, send: true, restart: true } });
assert.equal(studio.open.at(-1).assigneeAgentId, "r1");
await p.screenshot({ path: `${outDir}/agent-remote-send.png`, fullPage: true });
await p.locator("#sent .sent-row", { hasText: "폰에서 보낸 일" }).getByRole("button", { name: "완료" }).click();
await p.locator("#sent .sent-row", { hasText: "폰에서 보낸 일" }).waitFor({ state: "detached" });
assert.equal(lastPost().machine, ST);
assert.ok(lastPost().path.endsWith("/done"));

// 10.5 마크다운 플랜: 템플릿 → 검사(미리보기) → 적용, 문제는 줄 번호와 함께, 플랜 루트의 마크다운으로 고치기.
await p.getByRole("button", { name: "업무", exact: true }).click();
await seg.getByRole("button", { name: "🏠 맥미니" }).click();
await p.getByRole("button", { name: "M↓ 마크다운 플랜" }).click();
const pm = p.locator('#tb-detail[data-mode="plan-md"]');
await pm.waitFor();
assert.ok(await pm.getByRole("button", { name: "적용" }).isDisabled(), "검사 전에는 적용 불가");
await pm.locator("textarea").fill("# 빈 플랜\n\n메모\n");
await pm.getByRole("button", { name: "검사" }).click();
await pm.locator(".tb-plan-md-issues").waitFor();
assert.match(await pm.locator(".tb-plan-md-issues").textContent(), /3번째 줄: 모르는 메타데이터 키 "colour"/);
await pm.getByRole("button", { name: "템플릿 넣기" }).click();
await pm.getByRole("button", { name: "검사" }).click();
await pm.locator(".tb-plan-md-summary").waitFor();
assert.match(await pm.locator(".tb-plan-md-summary").textContent(), /새 플랜 「플랜 제목」 만들기 3/);
assert.equal(lastPost().body.dryRun, true);
await p.screenshot({ path: `${outDir}/plan-md-check.png` });
// 검사 뒤 글을 고치면 다시 검사해야 한다.
await pm.locator("textarea").press("End");
await pm.locator("textarea").type(" ");
assert.ok(await pm.getByRole("button", { name: "적용" }).isDisabled());
await pm.getByRole("button", { name: "검사" }).click();
await pm.getByRole("button", { name: "적용" }).click();
await pm.waitFor({ state: "detached" });
assert.equal(lastPost().body.dryRun, false);
await p.locator(".tb-card", { hasText: "결제 플랜" }).locator(".tb-card-btn").first().click();
await p.locator(".tb-plan-md-actions").waitFor();
await p.locator(".tb-plan-md-actions").getByRole("button", { name: "마크다운으로 고치기" }).click();
await pm.waitFor();
assert.match(await pm.locator("textarea").inputValue(), /^# 결제 플랜/);
await pm.getByRole("button", { name: "검사" }).click();
await pm.locator(".tb-plan-md-summary").waitFor();
await p.screenshot({ path: `${outDir}/plan-md-edit.png` });
await pm.getByRole("button", { name: "닫기" }).click();

// 11. 폰·다크: 고르기는 가로로 밀린다.
await p.setViewportSize({ width: 390, height: 844 });
await p.getByRole("button", { name: "업무", exact: true }).click();
await seg.getByRole("button", { name: "laptop" }).click();
await p.locator(".tb-band.ro").waitFor();
const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
assert.ok(overflow <= 0, "가로 스크롤이 없다: " + overflow);
await p.screenshot({ path: `${outDir}/phone-offline.png` });
await p.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
await seg.getByRole("button", { name: "studio" }).click();
await p.locator(".tb-card", { hasText: "스크립트 정리" }).waitFor();
await p.screenshot({ path: `${outDir}/phone-remote-dark.png` });

assert.deepEqual(errors, []);
console.log("ok", outDir);
await browser.close();
server.close();

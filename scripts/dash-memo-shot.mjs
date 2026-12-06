// scripts/dash-memo-shot.mjs
//
// 웹 상태판 저장소 공유 메모(src-tauri/web/memo.js)를 가짜 API로 띄워 찍고 흐름을 확인한다. 앱·Tauri 없이 화면만 본다.
//   node scripts/dash-memo-shot.mjs [출력 폴더(기본 /tmp/dash-memo-shot)]
// 찍는 것: 저장소 구역 머리 `📝 메모 n`으로 열기(폰·넓은 화면·다크), 항목 펼쳐 보기(정화된 HTML), 편집 중 새로 받아도
// 글이 남는지, 다른 곳에서 고친 뒤 저장(conflict → 알림 → 덮어쓰기), 두 번 눌러 삭제, 새 항목, 컨텍스트 편집,
// 스플릿뷰에서는 메모 단추 숨기기, 캐릭터 화면 머리 칩으로 열기, 연동 클라이언트가 끊겼을 때 알림.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-memo-shot");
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
const characters = [
  { agentId: "a", name: "에이다", role: "개발", cwd: "/w/app", session: { sessionId: "s1", state: "running" }, turn: { phase: "working", at: now }, asks: [], repo: APP, label: { cwd: "/w/app" } },
  { agentId: "b", name: "보리", role: "리뷰", cwd: "/w/notes", session: null, turn: null, asks: [], repo: { key: "local:m1:/w/notes", name: "notes · 맥미니", kind: "local" } },
];
const hash = (...parts) => createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 16);
const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
// 서버의 Markdown 정화(`webdash/markdown.rs`)를 흉내 낸다: 굵게만 살리고 나머지는 글자로.
const md = (t) => t.trim() ? `<p>${esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")}</p>\n` : "";
const memo = {
  context: { text: "**지금**: 로그인 리팩터링 중", updatedAt: "2026-11-30T10:00:00+09:00", updatedBy: "에이다@맥미니" },
  entries: [
    { id: "m-1", title: "빌드는 pnpm만 쓴다", summary: "npm은 lockfile을 깨뜨린다", body: "**pnpm i** 후 `pnpm build`", updatedAt: "2026-11-30T09:00:00+09:00", updatedBy: "보리@studio-pc" },
    { id: "m-2", title: "스테이징 DB는 읽기 전용", summary: "쓰기 테스트는 로컬 도커로", body: "", updatedAt: "2026-11-29T18:00:00+09:00", updatedBy: "human@맥미니" },
  ],
};
let status = { enabled: true, client: false, online: true };
let nextId = 3;
const revOf = (e) => hash(e.title, e.summary, e.body, e.updatedAt, e.updatedBy);
const ctxRev = (c) => hash(c.text, c.updatedAt, c.updatedBy);
function screen() {
  const context = memo.context && { ...memo.context, rev: ctxRev(memo.context), html: md(memo.context.text) };
  const entries = memo.entries.map((e) => ({ ...e, rev: revOf(e), html: md(e.body) }));
  return { ...APP, context, entries, ...status, rev: hash(JSON.stringify([context, entries, status])) };
}
let stamp = 0;
const at = () => `2026-11-30T11:${String(stamp++).padStart(2, "0")}:00+09:00`;
function apply(b) {
  if (b.key !== APP.key) return { error: "repo-memo-bad-key" };
  const e = memo.entries.find((x) => x.id === b.id);
  if (b.base != null && !b.force) {
    const nowRev = b.op.startsWith("context") ? (memo.context ? ctxRev(memo.context) : "") : e ? revOf(e) : "";
    if (nowRev !== b.base) return { error: "repo-memo-conflict" };
  }
  const by = "human@맥미니";
  if (b.op === "add") {
    const id = b.id || `m-${nextId++}`;
    memo.entries = memo.entries.filter((x) => x.id !== id);
    memo.entries.unshift({ id, title: b.title, summary: b.summary, body: b.body, updatedAt: at(), updatedBy: by });
    return { id };
  }
  if (b.op === "edit") {
    if (!e) return { error: "repo-memo-not-found" };
    Object.assign(e, { title: b.title, summary: b.summary, body: b.body, updatedAt: at(), updatedBy: by });
    return { id: e.id };
  }
  if (b.op === "delete") { memo.entries = memo.entries.filter((x) => x.id !== b.id); return { id: b.id }; }
  if (b.op === "context-set") { memo.context = { text: b.text, updatedAt: at(), updatedBy: by }; return { id: "context" }; }
  return { error: "repo-memo-invalid" };
}
const posts = [];
const reply = (res, body) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); };
const send = (res, data) => reply(res, { ok: true, data });
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (assets[url.pathname]) { res.setHeader("content-type", assets[url.pathname][1]); return res.end(assets[url.pathname][0]); }
  if (url.pathname === "/api/state") return send(res, { app: "0.0.0", host: "맥미니", rev: "r1", characters, officeAgent: { session: null }, machines: [], folders: [], home: "/Users/me", outputAt: {}, now: Date.now() });
  if (url.pathname === "/api/usage") return send(res, {});
  if (url.pathname.startsWith("/api/log/")) return send(res, { epoch: 1, last: 0, attached: true, items: [] });
  if (url.pathname === "/api/memos") {
    return send(res, { ...status, repos: [
      { ...APP, entries: memo.entries.length, contextUpdatedAt: memo.context?.updatedAt ?? null, characters: ["에이다"] },
      { key: "local:m1:/w/notes", name: "notes · 맥미니", kind: "local", entries: 0, contextUpdatedAt: null, characters: ["보리"] },
    ] });
  }
  if (url.pathname === "/api/memo" && req.method === "GET") {
    if (url.searchParams.get("key") !== APP.key) return send(res, { ...screen(), key: url.searchParams.get("key"), name: url.searchParams.get("name"), kind: url.searchParams.get("kind"), context: null, entries: [], rev: "empty" });
    const s = screen();
    return send(res, url.searchParams.get("rev") === s.rev ? { same: true, rev: s.rev } : s);
  }
  if (url.pathname === "/api/memo" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const b = JSON.parse(body);
    posts.push(b);
    const r = apply(b);
    if (r.error) return reply(res, { ok: false, error: r.error });
    return send(res, { id: r.id, queued: status.client, online: status.online });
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
await p.addInitScript(() => localStorage.setItem("agent-office-web-dash-group", "repo"));
await p.goto(base);

// 구역 머리 단추: 수가 보이고, 누르면 시트.
const appHead = p.locator(".group-h", { hasText: "acme/app" });
await appHead.locator(".group-memo", { hasText: "📝 메모 2" }).waitFor();
assert.equal(await p.locator(".group-h", { hasText: "notes · 맥미니" }).locator(".group-memo").textContent(), "📝 메모 0");
await p.screenshot({ path: `${outDir}/memo-list.png` });
// 스플릿 칸은 저장소 이름만, 다른 캐릭터 서랍은 메모 단추 없이 표시한다.
const splitSwitch = p.getByRole("switch", { name: "스플릿뷰" });
await splitSwitch.click();
const paneRepo = p.locator('#panes .pane[data-agent="a"] .repo-chip');
await paneRepo.waitFor();
assert.equal(await paneRepo.textContent(), "acme/app");
assert.equal(await p.locator("#panes .memo-chip").count(), 0);
await p.getByRole("button", { name: /다른 캐릭터/ }).click();
await p.locator("#split.side-open #side .group-h.repo", { hasText: "notes · 맥미니" }).waitFor();
assert.equal(await p.locator("#side .group-memo").count(), 0);
await p.screenshot({ path: `${outDir}/memo-split-drawer.png` });
await p.locator("#split .backdrop").click({ position: { x: 370, y: 400 } });
await p.screenshot({ path: `${outDir}/memo-split-pane.png` });
await splitSwitch.click();
await appHead.locator(".group-memo").click();
const sheet = p.locator(".memo-sheet");
await sheet.locator(".memo-item").first().waitFor();
assert.deepEqual(await sheet.locator(".memo-t").allTextContents(), ["빌드는 pnpm만 쓴다", "스테이징 DB는 읽기 전용"]);
assert.equal(await sheet.locator(".memo-ctx .md strong").textContent(), "지금");
await p.screenshot({ path: `${outDir}/memo-sheet-phone.png` });

// 펼쳐 보기.
await sheet.locator(".memo-item-h", { hasText: "빌드는 pnpm만 쓴다" }).click();
await sheet.locator(".memo-item.open .md strong", { hasText: "pnpm i" }).waitFor();
await p.screenshot({ path: `${outDir}/memo-entry-open.png` });

// 편집 중 다른 곳에서 고쳐지면: 새로 받아도 쓰던 글은 남고 알림이 뜬다 → 덮어써 저장.
await sheet.locator(".memo-item.open").getByRole("button", { name: "편집" }).click();
const bodyField = sheet.locator('textarea[data-draft="e:m-1"]');
await bodyField.fill("pnpm만 쓴다. 이유: 워크스페이스");
memo.entries[0] = { ...memo.entries[0], summary: "에이전트가 고침", updatedAt: "2026-11-30T10:30:00+09:00", updatedBy: "보리@studio-pc" };
await sheet.locator(".memo-stale").waitFor();
assert.equal(await bodyField.inputValue(), "pnpm만 쓴다. 이유: 워크스페이스", "새로 받아도 편집 중인 글이 남는다");
assert.equal(await p.evaluate(() => document.activeElement?.dataset?.draft), "e:m-1", "초점도 남는다");
await p.screenshot({ path: `${outDir}/memo-stale.png` });
await sheet.getByRole("button", { name: "덮어써 저장" }).click();
await p.locator("#toast.show", { hasText: "저장했습니다" }).waitFor();
assert.equal(posts.at(-1).op, "edit");
assert.equal(posts.at(-1).force, true);
assert.equal(memo.entries.find((e) => e.id === "m-1").body, "pnpm만 쓴다. 이유: 워크스페이스");

// 알림이 뜨기 전에 저장했는데 그사이 고쳐졌다: 서버가 거절 → 알림 → 다시 저장은 덮어쓰기.
await sheet.locator(".memo-item-h", { hasText: "스테이징 DB" }).click();
await sheet.locator(".memo-item.open", { hasText: "스테이징 DB" }).getByRole("button", { name: "편집" }).click();
await sheet.locator('input[data-draft="e:m-2"][data-field="summary"]').fill("쓰기는 로컬 도커로만");
const m2 = memo.entries.find((e) => e.id === "m-2");
Object.assign(m2, { body: "누군가 본문을 씀", updatedAt: "2026-11-30T10:40:00+09:00" });
await sheet.getByRole("button", { name: "저장", exact: true }).click();
await p.locator("#toast.show", { hasText: "다른 곳에서 먼저 고쳤습니다" }).waitFor();
assert.equal(posts.at(-1).force, false);
await sheet.getByRole("button", { name: "덮어써 저장" }).click();
await p.locator("#toast.show", { hasText: "저장했습니다" }).waitFor();
assert.equal(memo.entries.find((e) => e.id === "m-2").summary, "쓰기는 로컬 도커로만");

// 삭제는 두 번 눌러야(저장한 항목은 펼친 채로 남는다).
const del = sheet.locator(".memo-item.open", { hasText: "스테이징 DB" }).getByRole("button", { name: "삭제" });
await del.click();
assert.equal(memo.entries.length, 2, "한 번 누르면 확인 상태만");
await sheet.locator(".memo-item.open", { hasText: "스테이징 DB" }).getByRole("button", { name: "한 번 더 눌러 확인" }).click();
await p.locator("#toast.show", { hasText: "삭제했습니다" }).waitFor();
assert.deepEqual(posts.at(-1).op, "delete");
assert.ok(posts.at(-1).base, "삭제도 본 판을 보낸다");
await sheet.locator(".memo-item").filter({ hasText: "스테이징 DB" }).waitFor({ state: "detached" });

// 새 항목: 제목·요약이 없으면 막는다.
await sheet.getByRole("button", { name: "+ 새 항목" }).click();
await sheet.locator('input[data-draft="new"][data-field="title"]').fill("배포는 금요일 금지");
await sheet.getByRole("button", { name: "저장", exact: true }).click();
await p.locator("#toast.show", { hasText: "제목과 한 줄 요약을 적으세요" }).waitFor();
await sheet.locator('input[data-draft="new"][data-field="summary"]').fill("주말 장애 대응이 어렵다");
await sheet.locator('textarea[data-draft="new"]').fill("예외는 **핫픽스**만");
await p.screenshot({ path: `${outDir}/memo-new.png` });
await sheet.getByRole("button", { name: "저장", exact: true }).click();
await sheet.locator(".memo-t", { hasText: "배포는 금요일 금지" }).waitFor();
assert.deepEqual(posts.at(-1), { key: APP.key, name: APP.name, kind: "remote", op: "add", id: "", title: "배포는 금요일 금지", summary: "주말 장애 대응이 어렵다", body: "예외는 **핫픽스**만", base: "" });

// 컨텍스트 편집: 닫았다 열어도 초안이 남는다.
await sheet.locator(".memo-ctx").getByRole("button", { name: "편집" }).click();
await sheet.locator('textarea[data-draft="ctx"]').fill("로그인 리팩터링 끝, 다음은 결제");
await p.locator("#memo-close").click();
await appHead.locator(".group-memo").click();
assert.equal(await sheet.locator('textarea[data-draft="ctx"]').inputValue(), "로그인 리팩터링 끝, 다음은 결제");
await sheet.locator(".memo-ctx").getByRole("button", { name: "저장", exact: true }).click();
await sheet.locator(".memo-ctx .md", { hasText: "다음은 결제" }).waitFor();
assert.equal(posts.at(-1).op, "context-set");
await p.screenshot({ path: `${outDir}/memo-context.png` });
await p.keyboard.press("Escape");
await sheet.waitFor({ state: "detached" });
await appHead.locator(".group-memo", { hasText: "📝 메모 2" }).waitFor();

// 넓은 화면·다크: 오른쪽 패널.
await p.setViewportSize({ width: 1280, height: 800 });
await appHead.locator(".group-memo").click();
await sheet.locator(".memo-item").first().waitFor();
const box = await sheet.boundingBox();
assert.ok(box.width <= 680 && box.x > 500, JSON.stringify(box));
await p.screenshot({ path: `${outDir}/memo-sheet-wide.png` });
await p.evaluate(() => { localStorage.setItem("agent-office-web-dash-theme", "dark"); document.documentElement.dataset.theme = "dark"; });
await p.screenshot({ path: `${outDir}/memo-sheet-wide-dark.png` });
await p.evaluate(() => { localStorage.removeItem("agent-office-web-dash-theme"); delete document.documentElement.dataset.theme; });
await p.locator("#memo-close").click();

// 캐릭터 화면 머리 칩 → 메모. 연동 클라이언트가 끊겼으면 알림.
status = { enabled: true, client: true, online: false };
await p.setViewportSize({ width: 390, height: 844 });
await p.locator(".card", { hasText: "에이다" }).click();
const headChip = p.locator("#head .memo-chip");
await headChip.waitFor();
assert.equal(await headChip.textContent(), "📝 acme/app · 2");
await headChip.click();
await sheet.locator(".memo-note", { hasText: "호스트에 연결되어 있지 않습니다" }).waitFor();
await sheet.getByRole("button", { name: "+ 새 항목" }).click();
await sheet.locator('input[data-draft="new"][data-field="title"]').fill("오프라인에서 쓴 것");
await sheet.locator('input[data-draft="new"][data-field="summary"]').fill("다시 붙으면 올라간다");
await sheet.getByRole("button", { name: "저장", exact: true }).click();
await p.locator("#toast.show", { hasText: "쌓아 두었습니다" }).waitFor();
await p.screenshot({ path: `${outDir}/memo-client-offline.png` });

assert.deepEqual(errors, []);
console.log("ok", outDir);
await browser.close();
server.close();

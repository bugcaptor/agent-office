// scripts/dash-paste-shot.mjs
//
// 웹 상태판 직접 입력칸에 그림 붙여 넣기를 가짜 API로 확인한다. 앱·Tauri 없이 화면만 본다.
//   node scripts/dash-paste-shot.mjs [출력 폴더(기본 /tmp/dash-paste-shot)]
// 확인하는 것: 클립보드 그림 → 자리 표시 → 파일 보내기(올리기 PUT·send, 알림 없음, paste-날짜 이름) → 다 받으면 받은 곳 경로(공백이면 따옴표)로 바꿈,
// 보내는 중엔 보내기를 막음, 붙은 머신 캐릭터는 그 기기 대상으로, 글이 함께 있으면 글 붙여 넣기 그대로, 받기 꺼짐이면 이유 안내와 자리 표시 지움.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const outDir = resolve(process.argv[2] || "/tmp/dash-paste-shot");
const files = {
  "/": ["src-tauri/web/dash.html", "text/html; charset=utf-8"],
  "/dash.css": ["src-tauri/web/dash.css", "text/css; charset=utf-8"],
  "/dash.js": ["src-tauri/web/dash.js", "text/javascript; charset=utf-8"],
  "/theme.js": ["src-tauri/web/theme.js", "text/javascript; charset=utf-8"],
  "/boot.js": ["src-tauri/web/boot.js", "text/javascript; charset=utf-8"],
  "/tasks.js": ["src-tauri/web/tasks.js", "text/javascript; charset=utf-8"],
  "/shell.js": ["src-tauri/web/shell.js", "text/javascript; charset=utf-8"],
  "/files.js": ["src-tauri/web/files.js", "text/javascript; charset=utf-8"],
};
const assets = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, [f, type]]) => [k, [await readFile(resolve(f), "utf8"), type]])));
const now = Date.now();
const idle = { session: { sessionId: "s1", state: "running" }, turn: { phase: "idle", at: now, since: now - 60000 }, cli: "claude", atPrompt: false, asks: [], repo: { key: "", name: "", kind: "none" } };
const characters = [
  { agentId: "a", name: "에이다", role: "개발", cwd: "/w/app", ...idle },
  { agentId: "d-1:r1", name: "보리", role: "문서", cwd: "/w/docs", remote: true, machine: { id: "d-1", name: "studio-pc", online: true }, ...idle },
];
const HOST = { machineId: "m-host", machineName: "맥미니" };
const PC = { machineId: "m-pc", machineName: "studio-pc" };
const overview = {
  status: { config: { receiveEnabled: true }, receiveDir: "/Users/me/Downloads/Agent Office", machineId: "m-host", machineName: "맥미니", linked: true },
  targets: [
    { ...HOST, local: true, online: true, receive: true },
    { ...HOST, agentId: "a", agentName: "에이다", local: true, online: true, receive: true },
    { ...PC, deviceId: "d-1", local: false, online: true, receive: true },
    { ...PC, agentId: "r1", agentName: "보리", deviceId: "d-1", local: false, online: true, receive: true },
  ],
  hostMachineId: "m-host", sources: [], transfers: [],
};
const posts = [];
const puts = [];
let uploadN = 0, sendN = 0;
let hold = false; // true면 전송을 끝내지 않는다(보내는 중 막기 확인).
const names = new Map();
const reply = (res, body) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); };
const send = (res, data) => reply(res, { ok: true, data });
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (assets[url.pathname]) { res.setHeader("content-type", assets[url.pathname][1]); return res.end(assets[url.pathname][0]); }
  if (url.pathname === "/api/state") return send(res, { app: "0.0.0", host: "맥미니", rev: "r1", characters, officeAgent: { session: null }, machines: [{ id: "d-1", name: "studio-pc", online: true }], folders: [], home: "/Users/me", outputAt: {}, now: Date.now() });
  if (url.pathname === "/api/usage") return send(res, {});
  if (url.pathname.startsWith("/api/models/")) return send(res, []);
  if (url.pathname.startsWith("/api/log/")) return send(res, { epoch: 1, last: 0, attached: true, items: [] });
  if (url.pathname === "/api/tasks") return send(res, { rev: "t1", open: [], done: [] });
  if (url.pathname === "/api/files") {
    for (const t of overview.transfers) if (!hold && t.state === "sending") { t.state = "done"; }
    return send(res, overview);
  }
  let body = Buffer.alloc(0);
  for await (const chunk of req) body = Buffer.concat([body, chunk]);
  if (req.method === "PUT" && url.pathname.startsWith("/api/files/uploads/")) {
    puts.push({ path: url.pathname, len: body.length });
    return send(res, { received: Number(url.searchParams.get("offset")) + body.length });
  }
  if (req.method === "POST") {
    const parsed = body.length ? JSON.parse(body.toString()) : null;
    posts.push({ path: url.pathname, body: parsed });
    if (url.pathname === "/api/files/uploads") { const id = `u-${++uploadN}`; names.set(id, parsed.name); return send(res, { id }); }
    if (url.pathname === "/api/files/send") {
      const t = parsed.agentId === "r1" ? PC : HOST;
      const who = parsed.agentId === "r1" ? "보리" : "에이다";
      const dir = parsed.agentId === "r1" ? "C:\\Users\\me\\Downloads\\AgentOffice\\보리" : `/Users/me/Downloads/Agent Office/${who}`;
      const sep = parsed.agentId === "r1" ? "\\" : "/";
      const tr = { id: `f-${++sendN}`, createdAt: Date.now(), from: HOST, to: { ...t, agentId: parsed.agentId, agentName: who }, items: parsed.uploads.map((u) => names.get(u)),
        files: [], totalBytes: 0, doneBytes: 0, state: "sending", saved: parsed.uploads.map((u) => `${dir}${sep}${names.get(u)}`) };
      overview.transfers.unshift(tr);
      return send(res, tr);
    }
    return send(res, null);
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

/** #msgtext에 그림(그리고 글)을 붙여 넣는다. */
const paste = (images, text = "") => p.evaluate(([n, text]) => {
  const dt = new DataTransfer();
  // 1x1 PNG
  const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  for (let i = 0; i < n; i++) dt.items.add(new File([png], "image.png", { type: "image/png" }));
  if (text) dt.setData("text/plain", text);
  const box = document.getElementById("msgtext");
  box.focus();
  const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
  box.dispatchEvent(ev);
  return ev.defaultPrevented;
}, [images, text]);

await p.goto(base);
await p.locator(".card.clickable").filter({ hasText: "에이다" }).click();
await p.getByRole("button", { name: "제어 펼치기" }).click();
await p.locator("#msgtext").waitFor();
assert.match(await p.locator("#msgform .note").textContent(), /그림을 붙여 넣으면/);

// 1) 이 머신 캐릭터: 커서 자리에 자리 표시 → 경로(공백이 있어 따옴표).
hold = true;
await p.fill("#msgtext", "이 화면 봐 줘: ");
assert.equal(await paste(1), true, "그림 붙여 넣기는 기본 동작을 막는다");
await p.waitForFunction(() => /\[그림 보내는 중 #1\]/.test(document.getElementById("msgtext").value));
await p.locator("#msgform").screenshot({ path: `${outDir}/paste-pending.png` });
await p.getByRole("button", { name: "보내기", exact: true }).click();
await p.locator("#toast.show").filter({ hasText: "붙여 넣은 그림을 보내는 중" }).waitFor();
assert.equal(posts.filter((x) => x.path === "/api/agents/a/message").length, 0, "보내는 중에는 메시지를 보내지 않는다");
hold = false;
await p.waitForFunction(() => !/그림 보내는 중/.test(document.getElementById("msgtext").value));
const v1 = await p.locator("#msgtext").inputValue();
assert.match(v1, /^이 화면 봐 줘: "\/Users\/me\/Downloads\/Agent Office\/에이다\/paste-\d{8}-\d{6}\.png"$/, v1);
const send1 = posts.find((x) => x.path === "/api/files/send").body;
assert.deepEqual(send1, { uploads: ["u-1"], machineId: "m-host", agentId: "a", notify: false });
assert.match(names.get("u-1"), /^paste-\d{8}-\d{6}\.png$/);
assert.equal(puts.length, 1);
await p.locator("#msgform").screenshot({ path: `${outDir}/paste-done.png` });
await p.getByRole("button", { name: "보내기", exact: true }).click();
await p.waitForFunction(() => document.getElementById("msgtext").value === "");
assert.equal(posts.find((x) => x.path === "/api/agents/a/message").body.text, v1);

// 2) 글이 함께 있으면 글 붙여 넣기 그대로(표 복사 같은 경우).
assert.equal(await paste(1, "a\tb"), false);
assert.equal(posts.filter((x) => x.path === "/api/files/uploads").length, 1);

// 3) 붙은 머신 캐릭터: 그 기기 대상, 그림 두 장은 한 번에 보내고 각 자리에 경로.
await p.getByRole("button", { name: "← 목록" }).first().click();
await p.locator(".card.clickable").filter({ hasText: "보리" }).click();
await p.locator("#msgtext").waitFor();
await paste(2);
await p.waitForFunction(() => /AgentOffice/.test(document.getElementById("msgtext").value) && !/그림 보내는 중/.test(document.getElementById("msgtext").value));
const v2 = await p.locator("#msgtext").inputValue();
assert.match(v2, /^C:\\Users\\me\\Downloads\\AgentOffice\\보리\\paste-\d{8}-\d{6}\.png C:\\Users\\me\\Downloads\\AgentOffice\\보리\\paste-\d{8}-\d{6}-2\.png$/, v2);
const send2 = posts.filter((x) => x.path === "/api/files/send").at(-1).body;
assert.deepEqual(send2, { uploads: ["u-2", "u-3"], machineId: "m-pc", agentId: "r1", notify: false });

// 4) 받기 꺼짐: 이유 안내, 자리 표시는 남기지 않는다, 올리지 않는다.
await p.fill("#msgtext", "");
overview.targets[3].receive = false;
await paste(1);
await p.locator("#toast.show").filter({ hasText: "파일 받기가 꺼져 있어" }).waitFor();
await p.locator("#msgform").screenshot({ path: `${outDir}/paste-receive-off.png` });
await p.waitForFunction(() => document.getElementById("msgtext").value === "");
assert.equal(posts.filter((x) => x.path === "/api/files/uploads").length, 3);

assert.deepEqual(errors, []);
await browser.close();
server.close();
console.log(`ok · ${outDir}`);

"use strict";
// 저장소 스크립트 칸: 캐릭터 저장소에 사람이 앱에서 켜 둔 스크립트를 단추로 돌리고, 실행 중 출력 꼬리와
// 끝난 결과를 블록으로 본다(터미널 화면이 아니다). 만들기·고치기·켜기는 앱에서만 한다.
// dash.js의 window.Dash에 붙는다. 다른 머신 캐릭터는 서버가 그 머신에 넘긴다.
(() => {
const D = window.Dash;
if (!D) return;
const { el, toast, api, copyText, L } = D;

const T = {
  ko: {
    title: "저장소 스크립트", help: "앱에서 켜 둔 스크립트만 보입니다. 누르면 무엇을 돌리는지 보여 주고 한 번 더 확인합니다.",
    ask: (l) => `'${l}' 실행할까요?`, run: "실행", cancel: "취소", busy: (n) => `같은 폴더에서 작업 중입니다: ${n}. 그래도 실행할까요?`, runAnyway: "그래도 실행",
    started: "실행했습니다", stop: "중지", stopped: "중지했습니다", running: (l, t) => `실행 중 · ${l} · ${t}`,
    runs: "최근 실행", noRuns: "아직 실행한 스크립트가 없습니다.", output: (n) => `출력 ${n}줄`, dropped: (n) => `앞 ${n}줄 버림`,
    status: { ok: "성공", failed: "실패", stopped: "중지됨", timeout: "시간 초과", running: "실행 중" }, failedCode: (c) => `실패 ${c}`,
    copyOut: "출력 복사", viewOnly: "보기 등급 기기라 실행할 수 없습니다.", note: "메모",
    err: { "repo-scripts-running": "이 폴더에서 다른 스크립트가 도는 중입니다", "repo-scripts-disabled": "앱에서 꺼진 스크립트입니다", "repo-scripts-unknown": "없는 스크립트입니다", "repo-scripts-no-repo": "git 저장소가 아닙니다", "repo-scripts-unknown-run": "없는 실행입니다" },
  },
  en: {
    title: "Repository scripts", help: "Only scripts turned on in the app show here. Pressing one shows what it runs and asks again.",
    ask: (l) => `Run '${l}'?`, run: "Run", cancel: "Cancel", busy: (n) => `Working in the same folder: ${n}. Run anyway?`, runAnyway: "Run anyway",
    started: "Started", stop: "Stop", stopped: "Stopped", running: (l, t) => `Running · ${l} · ${t}`,
    runs: "Recent runs", noRuns: "No scripts have run yet.", output: (n) => `${n} lines of output`, dropped: (n) => `${n} earlier lines dropped`,
    status: { ok: "OK", failed: "Failed", stopped: "Stopped", timeout: "Timed out", running: "Running" }, failedCode: (c) => `Failed ${c}`,
    copyOut: "Copy output", viewOnly: "This device is view-only and can't run scripts.", note: "Note",
    err: { "repo-scripts-running": "Another script is running in this folder", "repo-scripts-disabled": "This script is turned off in the app", "repo-scripts-unknown": "No such script", "repo-scripts-no-repo": "Not a git repository", "repo-scripts-unknown-run": "No such run" },
  },
}[L];

function errOf(e) {
  const code = (e && e.code) || "";
  return T.err[code.split(":")[0]] || (e && e.message) || String(e);
}

const states = new Map();
function stateOf(agentId) {
  let s = states.get(agentId);
  if (!s) { s = { data: null, rev: null, ask: null, busy: null, sending: false, open: new Map(), runsOpen: null }; states.set(agentId, s); }
  return s;
}
function fmtDur(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${s}s`;
}
function canRun() {
  const a = D.access && D.access();
  return !a || a.level !== "view";
}
const path = (c, tail = "") => `/scripts/${encodeURIComponent(c.agentId)}${tail}`;

async function start(c, scriptId, force) {
  const s = stateOf(c.agentId);
  if (s.sending) return;
  s.sending = true; update(c);
  try {
    const r = await api(path(c, "/run"), { method: "POST", body: { scriptId, force } });
    s.ask = null;
    if (r && r.busy && r.busy.length) s.busy = { scriptId, names: r.busy };
    else { s.busy = null; toast(T.started); }
    s.rev = null;
    await refresh(c.agentId).catch(() => {});
  } catch (e) { toast(errOf(e)); }
  finally { s.sending = false; update(c); }
}

function renderButtons(c, d) {
  const s = stateOf(c.agentId);
  const on = (d.scripts || []).filter((x) => x.enabled);
  const running = (d.runs || []).some((r) => r.status === "running");
  const off = !canRun() || running || s.sending;
  const box = el("div", { class: "btns" },
    ...on.map((x) => el("button", { class: "b" + (s.ask === x.id ? " primary" : ""), disabled: off, title: x.note || "", text: "▶ " + x.label,
      onclick: () => { s.ask = s.ask === x.id ? null : x.id; s.busy = null; update(c); } })));
  const parts = [box];
  const asked = on.find((x) => x.id === s.ask);
  if (asked && !off) {
    parts.push(el("div", { class: "sc-ask" },
      el("div", { class: "sub", text: T.ask(asked.label) }),
      asked.note && el("div", { class: "note", text: asked.note }),
      el("pre", { class: "sc-code", text: asked.script }),
      el("div", { class: "btns" },
        el("button", { class: "b primary", text: T.run, onclick: () => start(c, asked.id, false) }),
        el("button", { class: "b", text: T.cancel, onclick: () => { s.ask = null; update(c); } }))));
  }
  if (s.busy) {
    const x = on.find((y) => y.id === s.busy.scriptId);
    parts.push(el("div", { class: "sc-ask warn" },
      el("div", { class: "sub", text: T.busy(s.busy.names.join(", ")) }),
      el("div", { class: "btns" },
        el("button", { class: "b danger", disabled: !x, text: T.runAnyway, onclick: () => start(c, s.busy.scriptId, true) }),
        el("button", { class: "b", text: T.cancel, onclick: () => { s.busy = null; update(c); } }))));
  }
  if (!canRun()) parts.push(el("div", { class: "note", text: T.viewOnly }));
  return parts;
}

function chip(r) {
  const cls = { ok: "idle", failed: "bad", timeout: "bad", stopped: "off", running: "working" }[r.status] || "off";
  const text = r.status === "failed" && r.exit != null ? T.failedCode(r.exit) : T.status[r.status] || r.status;
  return el("span", { class: "chip " + cls, text });
}
function renderRun(c, r) {
  const s = stateOf(c.agentId);
  if (r.status === "running") {
    return el("div", { class: "sh-status busy" },
      el("div", { class: "row" },
        el("span", { class: "live-dots", "aria-hidden": "true" }, el("i"), el("i"), el("i")),
        el("div", { class: "grow sc-now", "data-since": String(r.startedAt), "data-label": r.label, text: T.running(r.label, fmtDur(D.nowMs() - r.startedAt)) }),
        canRun() && el("button", { class: "b danger", text: T.stop, onclick: async () => {
          try { await api(path(c, "/stop"), { method: "POST", body: { runId: r.id } }); toast(T.stopped); s.rev = null; refresh(c.agentId).catch(() => {}); }
          catch (e) { toast(errOf(e)); }
        } })),
      r.output && el("pre", { class: "sh-tail", text: r.output }));
  }
  const key = r.id;
  // 접힘 상태는 누를 때 바로 적는다(`toggle`은 비동기라 그 사이 칸을 다시 그리면 잃는다).
  const out = r.output ? el("details", { class: "tool sh-out", open: s.open.has(key) ? s.open.get(key) : r.lines <= 12 },
    el("summary", { text: T.output(r.lines), onclick: (e) => { s.open.set(key, !e.currentTarget.parentElement.open); } }),
    r.dropped ? el("div", { class: "note", text: T.dropped(r.dropped) }) : null,
    el("pre", { text: r.output })) : null;
  return el("div", { class: "sh-block sc-run", "data-id": key },
    el("div", { class: "row sh-head" },
      el("strong", { class: "grow", text: r.label }),
      el("span", { class: "sh-origin", text: r.origin === "web" ? "🌐" : "🖥" }),
      chip(r)),
    el("div", { class: "sub", text: [D.fmtTime(r.startedAt), r.endedAt ? fmtDur(r.endedAt - r.startedAt) : null, r.agentName].filter(Boolean).join(" · ") }),
    out,
    r.output && el("div", { class: "content-actions" }, el("button", { class: "b", type: "button", text: T.copyOut, onclick: () => copyText(r.output) })));
}

// ── dash.js가 부르는 곳 ──
/** 캐릭터 화면의 스크립트 칸. 켜 둔 스크립트가 없는 캐릭터는 그리지 않는다. */
function render(c) {
  if (!(c.scripts > 0)) return null;
  const d = stateOf(c.agentId).data;
  const runs = d ? (d.runs || []).slice().reverse() : [];
  const live = runs.filter((r) => r.status === "running");
  const done = runs.filter((r) => r.status !== "running").slice(0, 5);
  return el("div", { class: "card", id: "scripts" },
    el("h3", null, T.title, d && d.repo && d.repo.name ? el("span", { class: "sub", text: " · " + d.repo.name }) : null),
    d ? renderButtons(c, d) : el("div", { class: "note", text: "…" }),
    ...live.map((r) => renderRun(c, r)),
    d && el("details", { class: "sc-runs", open: stateOf(c.agentId).runsOpen ?? (done.length > 0 && done.length <= 2) },
      el("summary", { text: `${T.runs} (${done.length})`, onclick: (e) => { stateOf(c.agentId).runsOpen = !e.currentTarget.parentElement.open; } }),
      done.length ? done.map((r) => renderRun(c, r)) : el("div", { class: "note", text: T.noRuns })),
    el("div", { class: "note", text: T.help }));
}
/** 받아 오고, 바뀌었으면 칸만 다시 그린다. */
async function refresh(agentId) {
  const c = D.charOf(agentId);
  if (!c || !(c.scripts > 0)) return false;
  const s = stateOf(agentId);
  const q = s.rev != null ? `?rev=${encodeURIComponent(s.rev)}` : "";
  const d = await api(`/scripts/${encodeURIComponent(agentId)}${q}`);
  if (d.same) return false;
  s.data = d; s.rev = d.rev;
  if (D.view.agent === agentId) update(c);
  return true;
}
function update(c) {
  const box = document.getElementById("scripts");
  const next = render(c);
  if (box && next) box.replaceWith(next);
}
setInterval(() => {
  const now = document.querySelector("#scripts .sc-now");
  if (now) now.textContent = T.running(now.dataset.label, fmtDur(D.nowMs() - Number(now.dataset.since)));
}, 1000);
D.scripts = { render, refresh, update };
})();

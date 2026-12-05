"use strict";
// 저장소 스크립트 칸: 캐릭터 저장소에 사람이 앱에서 켜 둔 스크립트를 단추로 돌리고, 실행 중 출력 꼬리와
// 끝난 결과를 블록으로 본다(터미널 화면이 아니다). 만들기·고치기·켜기는 앱에서만 한다.
// dash.js의 window.Dash에 붙는다. 주인은 둘이다: 이 머신 저장소는 저장소 탭(repos.js, `/repos/:id/scripts`), 다른 머신
// 캐릭터는 캐릭터 화면(`/scripts/:agent`, 서버가 그 머신에 넘긴다 — 머신 연동 단계에서 저장소 탭으로 옮긴다).
// 주인 객체 `c`: `{agentId(상태 키), name, scripts(켠 수), scriptsBase?(저장소 주소), repoOwner?}`.
(() => {
const D = window.Dash;
if (!D) return;
const { el, toast, api, copyText, confirmBtn, L } = D;
const PROVIDERS = ["", "claude", "codex", "gemini", "opencode", "agy", "openrouter"];

const T = {
  ko: {
    title: "저장소 스크립트", help: "앱에서 켜 둔 스크립트만 보입니다. 누르면 무엇을 돌리는지 보여 주고 한 번 더 확인합니다.",
    ask: (l) => `'${l}' 실행할까요?`, run: "실행", cancel: "취소", busy: (n) => `같은 폴더에서 작업 중입니다: ${n}. 그래도 실행할까요?`, runAnyway: "그래도 실행",
    started: "실행했습니다", stop: "중지", stopped: "중지했습니다", running: (l, t) => `실행 중 · ${l} · ${t}`,
    runs: "최근 실행", noRuns: "아직 실행한 스크립트가 없습니다.", output: (n) => `출력 ${n}줄`, dropped: (n) => `앞 ${n}줄 버림`,
    status: { ok: "성공", failed: "실패", stopped: "중지됨", timeout: "시간 초과", running: "실행 중" }, failedCode: (c) => `실패 ${c}`,
    copyOut: "출력 복사", viewOnly: "보기 등급 기기라 실행할 수 없습니다.", note: "메모",
    failedToast: (n, l) => `⚠ ${n}: 저장소 스크립트 '${l}' 실패`, timeoutToast: (n, l) => `⚠ ${n}: 저장소 스크립트 '${l}' 시간 초과`,
    stateTitle: "남은 저장소 상태",
    state: { merge: "병합이 진행 중인 채로 남았습니다", rebase: "rebase가 진행 중인 채로 남았습니다", "cherry-pick": "cherry-pick이 진행 중입니다", revert: "revert가 진행 중입니다", bisect: "bisect 중입니다", "index-lock": ".git/index.lock이 남았습니다(다른 git 명령이 막힐 수 있음)", detached: "분리된 HEAD입니다", conflicts: (n) => `충돌 파일 ${n}개`, dirty: (n) => `바뀐 파일 ${n}개`, ahead: (n) => `upstream보다 ${n}커밋 앞섬`, behind: (n) => `upstream보다 ${n}커밋 뒤처짐` },
    explain: "💬 설명 받기", explaining: (s) => `${s}에게 설명을 받는 중…`, explainFailed: (s, e) => `${s} 설명 실패: ${e}`, providerDefault: "기본(요약기 설정)",
    handoff: "🤝 캐릭터에게 맡기기", handedOff: (n) => `${n}에게 보냈습니다`, handedOffAt: (t) => `${t}에 맡김`,
    err: { "repo-scripts-running": "이 폴더에서 다른 스크립트가 도는 중입니다", "repo-scripts-disabled": "앱에서 꺼진 스크립트입니다", "repo-scripts-unknown": "없는 스크립트입니다", "repo-scripts-no-repo": "git 저장소가 아닙니다", "repo-scripts-unknown-run": "없는 실행입니다", "repo-scripts-not-failed": "성공한 실행은 설명할 것이 없습니다", "repo-scripts-bad-provider": "모르는 설명 provider입니다" },
  },
  en: {
    title: "Repository scripts", help: "Only scripts turned on in the app show here. Pressing one shows what it runs and asks again.",
    ask: (l) => `Run '${l}'?`, run: "Run", cancel: "Cancel", busy: (n) => `Working in the same folder: ${n}. Run anyway?`, runAnyway: "Run anyway",
    started: "Started", stop: "Stop", stopped: "Stopped", running: (l, t) => `Running · ${l} · ${t}`,
    runs: "Recent runs", noRuns: "No scripts have run yet.", output: (n) => `${n} lines of output`, dropped: (n) => `${n} earlier lines dropped`,
    status: { ok: "OK", failed: "Failed", stopped: "Stopped", timeout: "Timed out", running: "Running" }, failedCode: (c) => `Failed ${c}`,
    copyOut: "Copy output", viewOnly: "This device is view-only and can't run scripts.", note: "Note",
    failedToast: (n, l) => `⚠ ${n}: repository script '${l}' failed`, timeoutToast: (n, l) => `⚠ ${n}: repository script '${l}' timed out`,
    stateTitle: "Repository state left behind",
    state: { merge: "A merge was left in progress", rebase: "A rebase was left in progress", "cherry-pick": "A cherry-pick is in progress", revert: "A revert is in progress", bisect: "Bisecting", "index-lock": ".git/index.lock was left behind (other git commands may fail)", detached: "Detached HEAD", conflicts: (n) => `${n} conflicted files`, dirty: (n) => `${n} changed files`, ahead: (n) => `${n} commits ahead of upstream`, behind: (n) => `${n} commits behind upstream` },
    explain: "💬 Explain", explaining: (s) => `Asking ${s} to explain…`, explainFailed: (s, e) => `${s} couldn't explain: ${e}`, providerDefault: "Default (summarizer setting)",
    handoff: "🤝 Hand to character", handedOff: (n) => `Sent to ${n}`, handedOffAt: (t) => `handed over ${t}`,
    err: { "repo-scripts-running": "Another script is running in this folder", "repo-scripts-disabled": "This script is turned off in the app", "repo-scripts-unknown": "No such script", "repo-scripts-no-repo": "Not a git repository", "repo-scripts-unknown-run": "No such run", "repo-scripts-not-failed": "Nothing to explain for a successful run", "repo-scripts-bad-provider": "Unknown provider" },
  },
}[L];

function errOf(e) {
  const code = (e && e.code) || "";
  return T.err[code.split(":")[0]] || (e && e.message) || String(e);
}

const states = new Map();
function stateOf(agentId) {
  let s = states.get(agentId);
  if (!s) { s = { data: null, rev: null, ask: null, busy: null, sending: false, open: new Map(), runsOpen: null, provider: "" }; states.set(agentId, s); }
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
/** 캐릭터에게 글을 넣는 일(맡기기)은 전체 등급만. */
function canHand() {
  const a = D.access && D.access();
  return !a || !a.level || a.level === "full";
}
const path = (c, tail = "") => (c.scriptsBase || `/scripts/${encodeURIComponent(c.agentId)}`) + tail;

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
    await refreshOwner(c).catch(() => {});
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
function stateText(code) {
  const [k, n] = code.split(":");
  const v = T.state[k];
  return typeof v === "function" ? v(n) : v || code;
}
async function post(c, op, body, done) {
  const s = stateOf(c.agentId);
  try { await api(path(c, "/" + op), { method: "POST", body }); if (done) toast(done); s.rev = null; await refreshOwner(c).catch(() => {}); }
  catch (e) { toast(errOf(e)); }
}
/** 정상 종료가 아닌 실행: 남은 저장소 상태, LLM 설명, 캐릭터에게 맡기기. 고치지는 않는다. */
function renderFailure(c, r) {
  if (r.status === "ok" || r.status === "running") return null;
  const s = stateOf(c.agentId);
  const x = r.explanation;
  const pick = el("select", { class: "sc-provider", "aria-label": T.explain, onchange: (e) => { s.provider = e.target.value; } },
    ...PROVIDERS.map((p) => el("option", { value: p, text: p || T.providerDefault, selected: p === s.provider })));
  return el("div", { class: "sc-fail" },
    r.repoState && r.repoState.length ? el("ul", { class: "sc-state", "aria-label": T.stateTitle }, ...r.repoState.map((code) => el("li", { text: "⚠ " + stateText(code) }))) : null,
    x && el("div", { class: "sc-expl " + x.state },
      x.state === "pending" ? T.explaining(x.source) : x.state === "failed" ? T.explainFailed(x.source, x.error || "") : x.text,
      x.state === "done" ? el("span", { class: "sub", text: " · " + x.source }) : null),
    canRun() && el("div", { class: "btns" },
      pick,
      el("button", { class: "b", disabled: x && x.state === "pending", text: T.explain, onclick: () => post(c, "explain", { runId: r.id, provider: s.provider || null }) }),
      canHand() && !c.repoOwner && confirmBtn(T.handoff, () => post(c, "handoff", { runId: r.id }, T.handedOff(c.name)), "b")),
    r.handedOffAt ? el("div", { class: "note", text: T.handedOffAt(D.fmtTime(r.handedOffAt)) }) : null);
}
function renderRun(c, r) {
  const s = stateOf(c.agentId);
  if (r.status === "running") {
    return el("div", { class: "sh-status busy" },
      el("div", { class: "row" },
        el("span", { class: "live-dots", "aria-hidden": "true" }, el("i"), el("i"), el("i")),
        el("div", { class: "grow sc-now", "data-since": String(r.startedAt), "data-label": r.label, text: T.running(r.label, fmtDur(D.nowMs() - r.startedAt)) }),
        canRun() && el("button", { class: "b danger", text: T.stop, onclick: async () => {
          try { await api(path(c, "/stop"), { method: "POST", body: { runId: r.id } }); toast(T.stopped); s.rev = null; refreshOwner(c).catch(() => {}); }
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
    renderFailure(c, r),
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
  return refreshOwner(c);
}
/** 주인(캐릭터·저장소) 하나를 받아 온다. 저장소 주인은 저장소 탭에서 볼 때 칸을 다시 그린다. */
async function refreshOwner(c) {
  const s = stateOf(c.agentId);
  const q = s.rev != null ? `?rev=${encodeURIComponent(s.rev)}` : "";
  const d = await api(path(c, q));
  if (d.same) return false;
  s.data = d; s.rev = d.rev;
  if (c.repoOwner ? D.view.tab === "repos" : D.view.agent === c.agentId) update(c);
  return true;
}
// 실패·시간 초과 알림: 실행마다 한 번만(이 기기에서 본 id는 기억한다), 끝난 지 한 시간 안의 것만.
const SEEN_KEY = "dash.scriptAlertsSeen";
function alerts(chars) {
  let seen;
  try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]"); } catch { seen = []; }
  const fresh = chars.filter((c) => c.scriptAlert && !seen.includes(c.scriptAlert.id) && D.nowMs() - (c.scriptAlert.endedAt || 0) < 3600_000);
  if (!fresh.length) return;
  for (const c of fresh) {
    const a = c.scriptAlert;
    toast((a.status === "timeout" ? T.timeoutToast : T.failedToast)(c.name, a.label));
    seen.push(a.id);
    stateOf(c.agentId).rev = null;
  }
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-50))); } catch {}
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
D.scripts = { render, refresh, refreshOwner, update, alerts };
})();

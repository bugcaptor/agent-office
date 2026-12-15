"use strict";
// 시작 창: 업무 보내기·플랜 ▶·예약 켜기·저장소로 시작이 모두 이 창으로 캐릭터를 고른다(앱 StartDialog와 같은 규칙).
// 후보·추천(쉬는 후보 중 터미널이 깨끗하고 오래 안 쓴 순)·같은 저장소 동시 작업은 앱이 고르고
// (`GET /api/start-options`), 재시작 필요·사람 입력 남음은 서버가 붙인다. 다른 폴더에서 CLI가 떠 있는 캐릭터를 고르면
// 단추가 ‘재시작하고 시작’이 되고 restart로 보낸다.
//   D.start.open({ title, itemId?, repoId?, mode: "send"|"plan"|"schedule"|"repo", confirmLabel?, run: async (agentId, opts) => any })
//   다른 머신 보드는 그 머신 캐릭터를 웹이 미리 골라 `candidates`(·`recommended`)로 넘긴다(이 머신 앱에 묻지 않는다).
//   재시작 필요는 그 머신이 보내기 때 `restart-required`로 알리면 재시작 확인으로 바뀐다.
//   저장소로 시작은 `worktree`(저장소 기본값 → 이 머신 옵션)를 넘기면 첫 지시가 있을 때 시작 방식을 고르게 한다.
//   opts: { restart, text?, branch?, keepAsTask?, worktree? }. run이 던진 오류는 창에 보이고, `restart-required`면 재시작 확인으로 바뀐다.
(() => {
const D = window.Dash;
if (!D) return;
const { el, api, errText, L } = D;

const T = {
  ko: {
    pick: "누구에게 맡길까요?", loading: "후보를 불러오는 중…", none: "맡길 수 있는 캐릭터가 없습니다(셸·시작 명령 캐릭터는 빠집니다).",
    idle: "쉼", busy: "일하는 중", rec: { last: "지난 담당", repo: "이 저장소에서 최근", idle: "쉬는 캐릭터" }, recTitle: "추천",
    restart: "다른 폴더에서 CLI가 실행 중 · 고르면 지금 세션을 끝내고 이 저장소에서 새로 시작합니다",
    restartSame: "CLI가 실행 중 · 고르면 지금 세션을 끝내고 새로 시작합니다",
    human: "사람 입력이 남아 있어 지금은 시작할 수 없습니다",
    concurrent: (n) => `같은 저장소에서 ${n}도 일하는 중입니다(막지는 않습니다)`,
    remote: "다른 머신",
    branch: "브랜치",
    text: "첫 지시(비워 두면 터미널만 엽니다)", keep: "업무로 남기기(진행 중 카드로)",
    wtLabel: "시작 방식", wtOn: "업무용 워크트리를 만들어 그 안에서 (저장소/.worktrees)", wtOff: "저장소에서 바로 (지금 브랜치)", wtBranch: (b) => `저장소에서 바로 (${b} 브랜치로 바꿈)`,
    go: { send: "보내기", plan: "진행 시작", schedule: "켜기", repo: "시작" }, goRestart: "재시작하고 시작", cancel: "취소",
    failed: "시작하지 못했습니다",
  },
  en: {
    pick: "Who should take it?", loading: "Loading candidates…", none: "No character can take this (shell and startup-command characters are left out).",
    idle: "Idle", busy: "Working", rec: { last: "Last assignee", repo: "Recent in this repo", idle: "Idle character" }, recTitle: "Recommended",
    restart: "A CLI is running in another folder · picking ends that session and starts fresh in this repository",
    restartSame: "A CLI is running · picking ends that session and starts fresh",
    human: "Human input is pending, so it can't start now",
    concurrent: (n) => `${n} is also working in this repository (allowed)`,
    remote: "Other machine",
    branch: "Branch",
    text: "First instruction (leave empty to just open the terminal)", keep: "Keep as a task (in-progress card)",
    wtLabel: "Start in", wtOn: "A new task worktree (repo/.worktrees)", wtOff: "The repository directly (current branch)", wtBranch: (b) => `The repository directly (switch to ${b})`,
    go: { send: "Send", plan: "Start run", schedule: "Turn on", repo: "Start" }, goRestart: "Restart and start", cancel: "Cancel",
    failed: "Couldn't start",
  },
}[L];

let cur = null;

function close() {
  if (!cur) return;
  document.getElementById("st-layer")?.remove();
  document.removeEventListener("keydown", onKey);
  const opener = cur.opener;
  cur = null;
  if (opener && opener.isConnected) opener.focus({ preventScroll: true });
}
function onKey(e) { if (e.key === "Escape" && cur && !cur.busy) close(); }

function selected() { return cur && cur.data ? cur.data.candidates.find((c) => c.agentId === cur.pick) : null; }
function nameOf(id) {
  const c = cur && cur.data && cur.data.candidates.find((x) => x.agentId === id);
  return (c && c.name) || ((D.charOf(id) || {}).name) || id;
}

function candidateRow(c) {
  const ch = D.charOf(c.agentId) || { agentId: c.agentId, name: c.name };
  const rec = cur.data.recommended && cur.data.recommended.agentId === c.agentId ? cur.data.recommended.reason : null;
  const blocked = !!c.humanInputPending;
  const on = cur.pick === c.agentId;
  return el("button", { type: "button", class: "st-cand" + (on ? " on" : "") + (blocked ? " blocked" : ""), role: "radio", "aria-checked": String(on), disabled: blocked,
    onclick: () => { cur.pick = c.agentId; cur.error = null; paint(); } },
    D.avatar(ch),
    el("span", { class: "grow st-who" },
      el("b", { text: c.name || ch.name || c.agentId }),
      el("span", { class: "st-tags" },
        el("span", { class: "chip " + (c.idle ? "idle" : "working"), text: c.idle ? T.idle : T.busy }),
        rec && el("span", { class: "chip st-rec", title: T.recTitle, text: "★ " + T.rec[rec] }),
        c.remote && el("span", { class: "chip", text: T.remote })),
      blocked ? el("span", { class: "st-warn", text: T.human })
        : c.restartRequired ? el("span", { class: "st-warn", text: c.cwdMismatch ? T.restart : T.restartSame }) : null));
}

function paint() {
  const body = document.getElementById("st-body");
  if (!cur || !body) return;
  const parts = [];
  if (cur.loadError) parts.push(el("div", { class: "st-error", text: errText(cur.loadError) }));
  else if (!cur.data) parts.push(el("div", { class: "empty", text: T.loading }));
  else if (!cur.data.candidates.length) parts.push(el("div", { class: "empty", text: T.none }));
  else {
    parts.push(el("div", { class: "st-list", role: "radiogroup", "aria-label": T.pick }, ...cur.data.candidates.map(candidateRow)));
    const s = selected();
    const others = s ? (s.concurrent || []) : [];
    if (others.length) parts.push(el("div", { class: "st-note", text: T.concurrent(others.map(nameOf).join(", ")) }));
    const restart = !!(s && s.restartRequired) || cur.forceRestart;
    if (s && restart && D.termPreview) {
      if (cur.previewAgentId !== s.agentId) {
        cur.previewAgentId = s.agentId;
        cur.previewEl = D.termPreview(s.agentId);
      }
      if (cur.previewEl) parts.push(cur.previewEl);
    } else {
      cur.previewAgentId = null;
      cur.previewEl = null;
    }
  }
  if (cur.mode === "repo") {
    if (cur.note) parts.push(el("p", { class: "repo-note", text: cur.note }));
    if (cur.path) parts.push(el("p", { class: "st-note", text: cur.path }));
    if (!cur.folder) parts.push(el("label", { class: "f", for: "st-branch", text: T.branch }),
      el("input", { id: "st-branch", type: "text", value: cur.branch, spellcheck: false, oninput: (e) => { cur.branch = e.target.value; syncWorktree(); } }));
    parts.push(el("label", { class: "f", for: "st-text", text: T.text }),
      el("textarea", { id: "st-text", rows: "3", value: cur.text, oninput: (e) => { cur.text = e.target.value; syncKeep(); syncWorktree(); paintFoot(); } }),
      el("label", { class: "st-keep" + (cur.text.trim() ? "" : " off") },
        el("input", { type: "checkbox", checked: cur.keep, disabled: !cur.text.trim(), onchange: (e) => { cur.keep = e.target.checked; } }), T.keep));
    // 시작 방식: 첫 지시가 있을 때만(지시 없는 열기는 저장소 폴더 그대로). 고른 값은 이번 시작에만 쓴다.
    if (!cur.folder) {
      const radio = (on, text, id) => el("label", { class: "st-wt" },
        el("input", { type: "radio", name: "st-worktree", id, checked: cur.worktree === on, onchange: () => { cur.worktree = on; } }), text);
      parts.push(el("fieldset", { class: "st-worktree", id: "st-worktree", role: "radiogroup", "aria-label": T.wtLabel, hidden: !cur.text.trim() },
        el("legend", { class: "f", text: T.wtLabel }),
        radio(true, T.wtOn, "st-wt-on"),
        radio(false, cur.branch.trim() ? T.wtBranch(cur.branch.trim()) : T.wtOff, "st-wt-off")));
    }
  }
  const keepFocus = document.activeElement && document.activeElement.id === "st-text";
  body.replaceChildren(...parts);
  if (keepFocus) { const t = document.getElementById("st-text"); t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
  paintFoot();
}

/** 첫 지시가 있을 때만 ‘업무로 남기기’를 고를 수 있다(기본 켬, 지시를 지웠다 다시 써도 고른 값은 그대로). */
function syncKeep() {
  const box = document.querySelector(".st-keep");
  const input = box && box.querySelector("input");
  if (!input) return;
  const has = !!cur.text.trim();
  input.disabled = !has;
  box.classList.toggle("off", !has);
}
/** 시작 방식은 첫 지시가 있을 때만 보이고, ‘바로’ 쪽 글은 브랜치 칸을 따른다. */
function syncWorktree() {
  const box = document.getElementById("st-worktree");
  if (!box) return;
  box.hidden = !cur.text.trim();
  const off = document.getElementById("st-wt-off");
  if (off) off.parentElement.lastChild.textContent = cur.branch.trim() ? T.wtBranch(cur.branch.trim()) : T.wtOff;
}
function paintFoot() {
  const foot = document.getElementById("st-foot");
  if (!cur || !foot) return;
  const s = selected();
  const restart = !!(s && s.restartRequired) || cur.forceRestart;
  const ready = !!s && !s.humanInputPending && !cur.busy;
  foot.replaceChildren(...[
    cur.error ? el("div", { class: "st-error", text: `${T.failed}: ${errText(cur.error)}` }) : null,
    el("div", { class: "btns" },
      el("button", { class: "b " + (restart ? "danger" : "primary"), type: "button", id: "st-go", disabled: !ready,
        text: restart ? T.goRestart : cur.confirmLabel || T.go[cur.mode] || T.go.send, onclick: go }),
      el("button", { class: "b", type: "button", disabled: cur.busy, text: T.cancel, onclick: close }))].filter(Boolean));
}

async function go() {
  const s = selected();
  if (!cur || !s || cur.busy) return;
  const restart = !!s.restartRequired || cur.forceRestart;
  cur.busy = true; cur.error = null; paintFoot();
  const me = cur;
  try {
    const opts = { restart };
    if (cur.mode === "repo") { opts.text = cur.text.trim() || undefined; opts.branch = cur.branch.trim() || undefined; opts.keepAsTask = !!(cur.keep && cur.text.trim());
      if (cur.text.trim() && !cur.folder) opts.worktree = cur.worktree; }
    await cur.run(s.agentId, opts);
    if (cur === me) close();
  } catch (e) {
    if (cur !== me) return;
    cur.busy = false;
    const code = (e && e.code) || (e && e.message) || String(e);
    if (code === "restart-required" || code === "work-send-restart-required") { s.restartRequired = true; cur.forceRestart = true; cur.error = null; paint(); return; }
    cur.error = code; paintFoot();
  }
}

async function load() {
  const me = cur;
  const q = me.itemId ? `item=${encodeURIComponent(me.itemId)}` : `repo=${encodeURIComponent(me.repoId || "")}`;
  try {
    const d = me.candidates ? { candidates: me.candidates, recommended: me.recommended } : await api(`/start-options?${q}`);
    if (cur !== me) return;
    // 원격 후보는 머신 연동 단계 전까지 보내기·플랜·예약에서만(저장소로 시작은 이 머신만).
    const list = (d.candidates || []).filter((c) => me.mode !== "repo" || !c.remote);
    const available = list.filter((c) => c.idle && !c.humanInputPending);
    const recommended = available.some((c) => c.agentId === d.recommended?.agentId) ? d.recommended : null;
    me.data = { ...d, candidates: list, recommended };
    me.pick = list.some((c) => c.agentId === me.preferred && !c.humanInputPending)
      ? me.preferred : recommended?.agentId ?? available[0]?.agentId ?? null;
  } catch (e) {
    if (cur !== me) return;
    me.loadError = (e && e.code) || (e && e.message) || String(e);
  }
  paint();
}

function open(opts) {
  close();
  cur = {
    title: opts.title || "", mode: opts.mode || "send", itemId: opts.itemId || null, repoId: opts.repoId || null, run: opts.run,
    confirmLabel: opts.confirmLabel || "", preferred: opts.agentId || null, opener: document.activeElement,
    candidates: Array.isArray(opts.candidates) ? opts.candidates : null, recommended: opts.recommended || null,
    data: null, loadError: null, pick: null, error: null, busy: false, forceRestart: false, text: opts.text || "", branch: "", path: opts.path, note: opts.note || "", folder: opts.folder, keep: true,
    worktree: opts.worktree !== false,
    previewAgentId: null, previewEl: null,
  };
  const layer = el("div", { class: "st-layer", id: "st-layer", onclick: (e) => { if (e.target === e.currentTarget && !cur.busy) close(); } },
    el("section", { class: "st-dialog", role: "dialog", "aria-modal": "true", "aria-label": cur.title || T.pick },
      el("div", { class: "st-top" },
        el("div", { class: "grow" }, el("div", { class: "memo-kicker", text: T.pick }), el("h2", { text: cur.title })),
        el("button", { class: "b", type: "button", text: "✕", "aria-label": T.cancel, onclick: () => { if (!cur.busy) close(); } })),
      el("div", { class: "st-body", id: "st-body" }),
      el("div", { class: "st-foot", id: "st-foot" })));
  document.body.append(layer);
  document.addEventListener("keydown", onKey);
  paint();
  document.getElementById("st-go")?.focus({ preventScroll: true });
  void load();
}

D.start = { open, close, isOpen: () => !!cur };
})();

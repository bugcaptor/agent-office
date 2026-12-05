"use strict";
// 저장소 탭(`#repo-<id>`): 왼쪽 저장소 목록(등록부 층 순서, 위층부터 — 나중 단계에서 타워가 기본이 되고 이 목록은 ‘목록 보기’로
// 남는다), 오른쪽 저장소 상세(머리·일하는 중 카드·업무 칸반·메모/스크립트/기록/변경 탭). 좁은 화면에서는 목록 → 상세로 넘어간다.
// 목록 요약은 이벤트 스트림(`/api/repos/events`의 `repo-summary`)으로 받고, 끊기면 2.5초 폴링(`/api/repos?rev=`)으로 받는다.
// 상세는 10초마다(요약이 바뀌면 바로) `/api/repos/:id?rev=`로 받는다 — git 상태를 세는 요청이라 자주 부르지 않는다.
(() => {
const D = window.Dash;
if (!D) return;
const { el, api, toast, errText, L, view } = D;

const T = {
  ko: {
    list: "저장소", filter: "이름으로 찾기", onlyBusy: "일하는 곳만", empty: "등록한 저장소가 없습니다. 앱 설정 → 저장소에서 폴더를 추가하세요.", noMatch: "맞는 저장소가 없습니다.",
    home: "저장소 없음(홈)", tasks: (n) => `업무 ${n}`, queue: (n) => `큐 ${n}`, review: (n) => `검토 ${n}`,
    phase: { human: "답 대기", working: "작업 중", idle: "쉼" }, rest: "쉼", last: (d, n) => `마지막 ${d}${n ? " " + n : ""}`, never: "아직 일한 적 없음",
    state: { human: "답을 기다리는 캐릭터가 있음", working: "일하는 중", unread: "확인할 업무가 있음", idle: "조용함" },
    start: "▶ 저장소로 시작", newTask: "＋ 새 업무", memo: "📝 메모", back: "← 저장소 목록", pick: "왼쪽에서 저장소를 고르세요.",
    folder: "git 아님(폴더)", local: "원격 없음", working: "지금 일하는 중", noWorkers: "지금 이 저장소에서 일하는 캐릭터가 없습니다.",
    board: "업무", col: { todo: "할 일", in_progress: "진행 중", review: "검토", done: "완료 · 최근" }, noCards: "없음",
    plan: "플랜", queueRoot: "작업 큐", scheduled: "예약", who: (n) => `👤 ${n}`,
    tabs: { memo: (n) => `메모 ${n}`, scripts: (n, t) => `스크립트 ${n}` + (t ? ` · 트리거 ${t}` : ""), history: "기록", changes: (n) => `변경 ${n}` },
    memoOff: "저장소 메모가 꺼져 있습니다(앱 설정).", memoNone: "메모가 없습니다.", memoFolder: "git 저장소가 아니라 메모를 둘 수 없습니다.", memoOpen: "메모 열기", memoContext: (t) => `지금 상황 메모 · ${t}`,
    scriptsNone: "켠 스크립트가 없습니다. 스크립트는 앱에서 만들고 켭니다.", triggers: "큐 트리거", trigOn: "켜짐", trigOff: "꺼짐", trigNext: (t) => `다음 ${t}`,
    sessions: "최근 세션", noSessions: "이 저장소에서 연 세션 기록이 없습니다.", doneTasks: "최근 끝난 업무", noDone: "끝난 업무가 없습니다.",
    branch: "브랜치", ahead: (n) => `↑${n}`, behind: (n) => `↓${n}`, clean: "바뀐 파일 없음", changes: (n) => `바뀐 파일 ${n}`, truncated: "일부만 보입니다", commits: "최근 커밋", notGit: "git 저장소가 아닙니다.", timedOut: "git 상태를 제때 읽지 못했습니다.",
    started: "시작했습니다", startTitle: (n) => `저장소로 시작 · ${n}`, viewOnly: "보기 등급 기기라 시작할 수 없습니다.", loading: "…",
  },
  en: {
    list: "Repositories", filter: "Find by name", onlyBusy: "Only busy", empty: "No repositories registered. Add a folder in the app under Settings → Repositories.", noMatch: "No matching repository.",
    home: "No repository (home)", tasks: (n) => `${n} tasks`, queue: (n) => `${n} queued`, review: (n) => `${n} to review`,
    phase: { human: "needs answer", working: "working", idle: "idle" }, rest: "Idle", last: (d, n) => `last ${d}${n ? " " + n : ""}`, never: "No work yet",
    state: { human: "A character is waiting for an answer", working: "Working", unread: "Tasks to check", idle: "Quiet" },
    start: "▶ Start here", newTask: "＋ New task", memo: "📝 Memo", back: "← Repositories", pick: "Pick a repository on the left.",
    folder: "not git (folder)", local: "no remote", working: "Working now", noWorkers: "No character is working in this repository right now.",
    board: "Tasks", col: { todo: "To do", in_progress: "In progress", review: "Review", done: "Done · recent" }, noCards: "None",
    plan: "Plan", queueRoot: "Work queue", scheduled: "Scheduled", who: (n) => `👤 ${n}`,
    tabs: { memo: (n) => `Memo ${n}`, scripts: (n, t) => `Scripts ${n}` + (t ? ` · triggers ${t}` : ""), history: "History", changes: (n) => `Changes ${n}` },
    memoOff: "Repository memos are turned off (app settings).", memoNone: "No memos.", memoFolder: "Not a git repository, so it can't hold memos.", memoOpen: "Open memo", memoContext: (t) => `Current situation · ${t}`,
    scriptsNone: "No scripts turned on. Scripts are made and turned on in the app.", triggers: "Queue triggers", trigOn: "On", trigOff: "Off", trigNext: (t) => `next ${t}`,
    sessions: "Recent sessions", noSessions: "No sessions were opened in this repository.", doneTasks: "Recently finished", noDone: "No finished tasks.",
    branch: "Branch", ahead: (n) => `↑${n}`, behind: (n) => `↓${n}`, clean: "No changed files", changes: (n) => `${n} changed files`, truncated: "Showing part of the list", commits: "Recent commits", notGit: "Not a git repository.", timedOut: "Reading git status timed out.",
    started: "Started", startTitle: (n) => `Start in ${n}`, viewOnly: "This device is view-only and can't start work.", loading: "…",
  },
}[L];

const STATE_RANK = { human: 0, working: 1, unread: 2, idle: 3 };
const DETAIL_EVERY = 10000;
const FILTER_KEY = "agent-office-web-dash-repo-filter";
const TAB_KEY = "agent-office-web-dash-repo-tab";

let summary = null, summaryRev = null;
let es = null, esFailed = false;
let filter = "", onlyBusy = D.load(FILTER_KEY) === "busy";
let detailTab = D.load(TAB_KEY) || "memo";
const details = new Map(); // id -> { data, rev, at }
let shownKey = "";

// ── 받기 ──
function openStream() {
  if (es || esFailed || typeof EventSource !== "function") return;
  try {
    es = new EventSource("/api/repos/events");
    es.addEventListener("repo-summary", (e) => {
      try { setSummary(JSON.parse(e.data)); } catch (_) {}
    });
    // 인증이 끊기거나 서버가 닫으면 폴링으로 넘어간다(다음 틱).
    es.onerror = () => { if (es && es.readyState === 2) { es = null; esFailed = true; } };
  } catch (_) { es = null; esFailed = true; }
}
function closeStream() { if (es) { es.close(); es = null; } }
function setSummary(d) {
  if (!d || d.same) return false;
  if (d.rev && d.rev === summaryRev) return false;
  summary = d; summaryRev = d.rev || null;
  if (view.tab === "repos") paintList();
  if (view.tab === "tasks" && D.tasks && D.tasks.onRepos) D.tasks.onRepos();
  return true;
}
async function pollSummary() {
  const d = await api("/repos" + (summaryRev ? `?rev=${encodeURIComponent(summaryRev)}` : ""));
  return setSummary(d);
}
async function ensure() {
  if (!summary) await pollSummary().catch(() => false);
  return summary;
}
async function refreshDetail(id, force) {
  const cur = details.get(id);
  if (cur && !force && Date.now() - cur.at < DETAIL_EVERY) return false;
  const d = await api(`/repos/${encodeURIComponent(id)}` + (cur && cur.rev ? `?rev=${encodeURIComponent(cur.rev)}` : ""));
  if (d.same) { cur.at = Date.now(); return false; }
  details.set(id, { data: d, rev: d.rev, at: Date.now() });
  return true;
}

// ── 목록 ──
function topFirst(list) { return [...list].sort((a, b) => (b.order || 0) - (a.order || 0)); }
function dayText(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function gitText(g) {
  if (!g || !g.branch) return "";
  return ["⎇ " + g.branch, g.ahead ? T.ahead(g.ahead) : "", g.behind ? T.behind(g.behind) : "", g.dirty ? "±" + g.dirty : ""].filter(Boolean).join(" ");
}
function workersText(r) {
  if (r.workers && r.workers.length) return r.workers.map((w) => `${w.name} ${T.phase[w.phase] || w.phase}`).join(" · ");
  if (r.last && r.last.at) return `${T.rest} · ${T.last(dayText(r.last.at), r.last.name)}`;
  return T.rest;
}
function countText(t) {
  if (!t) return "";
  return [t.todo + t.inProgress + t.review ? T.tasks(t.todo + t.inProgress + t.review) : "", t.queue ? T.queue(t.queue) : ""].filter(Boolean).join(" · ");
}
function visibleRepos() {
  if (!summary) return [];
  const q = filter.trim().toLowerCase();
  return topFirst(summary.repos || []).filter((r) => (!q || r.name.toLowerCase().includes(q) || r.key.toLowerCase().includes(q))
    && (!onlyBusy || r.state === "human" || r.state === "working"));
}
function repoRow(r, home) {
  const on = (view.repo || "") === r.id;
  const unread = r.state === "unread";
  return el("button", { type: "button", class: "rp-row" + (on ? " on" : "") + (unread ? " unread" : ""), "aria-current": on ? "true" : null,
    onclick: () => { view.repo = r.id; D.syncHash(); paintAll(); D.refreshNow(); } },
    el("span", { class: "rp-dot " + r.state, title: T.state[r.state] || r.state }),
    el("span", { class: "grow rp-main" },
      el("span", { class: "rp-name" }, el("span", { class: "rp-n", text: home ? T.home : r.name }), countText(r.tasks) && el("span", { class: "rp-count", text: countText(r.tasks) })),
      el("span", { class: "rp-sub", text: [workersText(r), home ? "" : gitText(r.git)].filter(Boolean).join(" · ") })));
}
function renderList() {
  const box = el("div", { class: "rp-list", id: "rp-list" });
  fillList(box);
  return box;
}
function fillList(box) {
  const head = el("div", { class: "rp-tools" },
    el("input", { type: "search", class: "rp-filter", placeholder: T.filter, "aria-label": T.filter, value: filter,
      oninput: (e) => { filter = e.target.value; paintRows(); } }),
    el("label", { class: "rp-busy" }, el("input", { type: "checkbox", checked: onlyBusy,
      onchange: (e) => { onlyBusy = e.target.checked; D.store(FILTER_KEY, onlyBusy ? "busy" : null); paintRows(); } }), T.onlyBusy));
  const rows = el("div", { class: "rp-rows", id: "rp-rows" });
  box.replaceChildren(el("h2", { class: "rp-h", text: T.list }), head, rows);
  paintRows(rows);
}
function paintRows(into) {
  const rows = into || document.getElementById("rp-rows");
  if (!rows) return;
  if (!summary) { rows.replaceChildren(el("div", { class: "empty", text: T.loading })); return; }
  const list = visibleRepos();
  const out = list.map((r) => repoRow(r, false));
  if (!(summary.repos || []).length) out.push(el("div", { class: "empty", text: T.empty }));
  else if (!list.length) out.push(el("div", { class: "empty", text: T.noMatch }));
  const h = summary.home;
  const q = filter.trim().toLowerCase();
  if (h && (!q || T.home.toLowerCase().includes(q)) && (!onlyBusy || h.state === "human" || h.state === "working") && (h.tasks.open || h.workers.length)) out.push(repoRow(h, true));
  rows.replaceChildren(...out);
}
function paintList() {
  if (document.getElementById("rp-rows")) paintRows();
  if (view.repo && document.getElementById("rp-detail") && !document.getElementById("rp-head")) paintDetail(true, null);
  // 고른 저장소의 머리(상태·브랜치)가 바뀌었으면 상세도 다시 받는다.
  if (view.repo) { const d = details.get(view.repo); if (d) d.at = 0; }
}

// ── 상세 ──
function summaryOf(id) {
  if (!summary) return null;
  if (id === "home") return summary.home;
  return (summary.repos || []).find((r) => r.id === id) || null;
}
function canStart() { const a = D.access && D.access(); return !a || a.level === "full"; }
function startRepo(r, opener) {
  if (!canStart()) { toast(T.viewOnly); return; }
  D.start.open({
    title: T.startTitle(r.name), repoId: r.id, mode: "repo",
    run: async (agentId, opts) => {
      await api(`/repos/${encodeURIComponent(r.id)}/start`, { method: "POST", body: { agentId, restart: opts.restart, text: opts.text, keepAsTask: opts.keepAsTask } });
      toast(T.started);
      const d = details.get(r.id); if (d) d.at = 0;
      D.invalidateChars(); D.refreshNow();
    },
  });
  void opener;
}
function memoRepo(r, d) {
  const m = d && d.memo && d.memo.repo;
  return m || (r.kind !== "none" ? { key: r.key, name: r.name, kind: r.kind } : null);
}
function renderHead(r, d) {
  const home = r.id === "home";
  const sub = home ? [] : [r.folder ? T.folder : r.kind === "local" ? T.local : r.key, r.path].filter(Boolean);
  const memo = !home && memoRepo(r, d);
  return el("div", { class: "card rp-head", id: "rp-head" },
    !D.WIDE.matches && el("button", { class: "back", type: "button", text: T.back, onclick: () => { view.repo = null; D.syncHash(); paintAll(); } }),
    el("div", { class: "row" },
      el("span", { class: "rp-dot big " + r.state, title: T.state[r.state] || r.state }),
      el("div", { class: "grow" },
        el("h2", { class: "rp-title", text: home ? T.home : r.name }),
        sub.length ? el("div", { class: "sub rp-mono", title: sub.join(" · "), text: sub.join(" · ") }) : null,
        el("div", { class: "sub", text: [T.state[r.state], gitText(r.git), countText(r.tasks)].filter(Boolean).join(" · ") }))),
    !home && el("div", { class: "btns" },
      el("button", { class: "b primary", type: "button", disabled: !canStart(), text: T.start, onclick: (e) => startRepo(r, e.currentTarget) }),
      D.tasks && D.tasks.newInRepo && el("button", { class: "b", type: "button", text: T.newTask, onclick: () => D.tasks.newInRepo(r.key) }),
      memo && D.memo && el("button", { class: "b", type: "button", text: T.memo, onclick: (e) => D.memo.open(memo, e.currentTarget) })));
}
function workerChars(r) {
  return (r.workers || []).map((w) => D.charOf(w.agentId)).filter((c) => c && !c.remote);
}
function renderWorkers(r) {
  const list = workerChars(r);
  return el("div", { class: "rp-sec", id: "rp-workers" },
    el("h3", { text: T.working }),
    list.length ? el("div", { class: "panes rp-panes", id: "rp-panes" }, ...list.map(D.renderPane)) : el("div", { class: "note", text: T.noWorkers }));
}
function card(item) {
  const pills = [
    item.plan && T.plan, item.queue && T.queueRoot, item.scheduled && T.scheduled,
  ].filter(Boolean);
  const who = item.assigneeName || (item.assigneeAgentId && (D.charOf(item.assigneeAgentId) || {}).name);
  return el("button", { type: "button", class: "rp-card", title: item.title || D.firstLine(item.body || ""),
    onclick: () => D.openTask(item.id, "") },
    el("span", { class: "rp-card-t", text: item.title || D.firstLine(item.body || "") }),
    (pills.length || who) && el("span", { class: "rp-card-m" }, ...pills.map((p) => el("span", { class: "tb-pill", text: p })), who && el("span", { class: "sub", text: T.who(who) })));
}
function renderBoard(d) {
  const open = (d && d.tasks && d.tasks.open) || [];
  const done = ((d && d.tasks && d.tasks.done) || []).slice(0, 8);
  // 플랜 단계·큐 요청은 루트 카드로 모아 보이도록 칸반에서 뺀다(업무 탭에서 펼쳐 본다).
  const top = open.filter((i) => !i.queueRoot && !i.scheduledFrom && !(open.some((p) => p.plan && (p.dependsOn || []).includes(i.id))));
  const col = (k, items) => el("div", { class: "rp-col" },
    el("h4", null, T.col[k], el("span", { class: "sub", text: " " + items.length })),
    items.length ? items.map(card) : el("div", { class: "note", text: T.noCards }));
  return el("div", { class: "rp-sec", id: "rp-board" },
    el("h3", { text: T.board }),
    el("div", { class: "rp-kanban" },
      col("todo", top.filter((i) => i.status === "todo")),
      col("in_progress", top.filter((i) => i.status === "in_progress")),
      col("review", top.filter((i) => i.status === "review")),
      col("done", done)));
}
function scriptsOwner(r, d) {
  return { agentId: "repo:" + r.id, name: r.name, scripts: (d && d.scripts && d.scripts.enabled) || 0, scriptsBase: `/repos/${encodeURIComponent(r.id)}/scripts`, repoOwner: true };
}
function tabBar(r, d) {
  const memoN = d && d.memo ? d.memo.entries.length : 0;
  const scN = d && d.scripts ? d.scripts.enabled : 0;
  const trN = d && d.triggers ? d.triggers.length : 0;
  const chN = d && d.git ? d.git.changeCount : 0;
  const tabs = [["memo", T.tabs.memo(memoN)], ["scripts", T.tabs.scripts(scN, trN)], ["history", T.tabs.history], ["changes", T.tabs.changes(chN)]];
  return el("div", { class: "rp-tabs", role: "tablist" }, ...tabs.map(([k, label]) =>
    el("button", { type: "button", role: "tab", "aria-selected": String(detailTab === k), class: detailTab === k ? "active" : "",
      onclick: () => { detailTab = k; D.store(TAB_KEY, k); paintTabs(true); if (k === "scripts") refreshScripts(r, d); } }, label)));
}
function renderMemoTab(r, d) {
  const m = d && d.memo;
  if (!m) return el("div", { class: "note", text: T.loading });
  if (!m.available) return el("div", { class: "note", text: T.memoFolder });
  const parts = [];
  if (!m.enabled) parts.push(el("div", { class: "note", text: T.memoOff }));
  if (m.context) parts.push(el("div", { class: "sub", text: T.memoContext(`${m.context.updatedAt || ""} · ${m.context.updatedBy || ""}`) }));
  parts.push(m.entries.length
    ? el("ul", { class: "rp-memo" }, ...m.entries.map((e) => el("li", null, el("b", { text: e.title }), e.summary && el("div", { class: "sub", text: e.summary }), el("div", { class: "memo-meta", text: [e.updatedAt, e.updatedBy].filter(Boolean).join(" · ") }))))
    : el("div", { class: "note", text: T.memoNone }));
  if (D.memo && m.repo) parts.push(el("div", { class: "btns" }, el("button", { class: "b", type: "button", text: T.memoOpen, onclick: (e) => D.memo.open(m.repo, e.currentTarget) })));
  return el("div", null, ...parts);
}
function renderScriptsTab(r, d) {
  const owner = scriptsOwner(r, d);
  const parts = [];
  const box = owner.scripts > 0 && D.scripts ? D.scripts.render(owner) : null;
  parts.push(box || el("div", { class: "note", text: T.scriptsNone }));
  const trig = (d && d.triggers) || [];
  if (trig.length) {
    parts.push(el("h4", { text: T.triggers }),
      el("ul", { class: "rp-memo" }, ...trig.map((t) => el("li", null,
        el("b", { text: t.queueName || t.root }), " ",
        el("span", { class: "chip " + (t.enabled ? "working" : "off"), text: t.enabled ? T.trigOn : T.trigOff }),
        t.nextAt ? el("span", { class: "sub", text: " " + T.trigNext(D.fmtTime(t.nextAt)) }) : null))));
  }
  return el("div", null, ...parts);
}
function renderHistoryTab(r, d) {
  const sessions = (d && d.sessions) || [];
  const done = ((d && d.tasks && d.tasks.done) || []).slice(0, 10);
  return el("div", null,
    el("h4", { text: T.sessions }),
    sessions.length ? el("ul", { class: "rp-memo" }, ...sessions.map((s) => el("li", null,
      el("button", { type: "button", class: "linklike", text: s.name, onclick: () => D.openAgent(s.agentId) }),
      el("span", { class: "sub", text: ` · ${D.fmtTime(s.startedAt)} → ${D.fmtTime(s.modifiedAt)}` })))) : el("div", { class: "note", text: T.noSessions }),
    el("h4", { text: T.doneTasks }),
    done.length ? el("ul", { class: "rp-memo" }, ...done.map((i) => el("li", null,
      el("button", { type: "button", class: "linklike", text: i.title || D.firstLine(i.body || ""), onclick: () => D.openTask(i.id, "") }),
      el("span", { class: "sub", text: ` · ${D.fmtTime(i.updatedAt)}` })))) : el("div", { class: "note", text: T.noDone }));
}
function renderChangesTab(r, d) {
  const g = d && d.git;
  if (!g) return el("div", { class: "note", text: d ? T.notGit : T.loading });
  return el("div", null,
    el("div", { class: "sub", text: [`${T.branch} ${g.branch || "—"}`, g.ahead ? T.ahead(g.ahead) : "", g.behind ? T.behind(g.behind) : ""].filter(Boolean).join(" · ") }),
    g.timedOut && el("div", { class: "note", text: T.timedOut }),
    el("h4", { text: g.changeCount ? T.changes(g.changeCount) : T.clean }),
    g.changes.length ? el("ul", { class: "rp-changes rp-mono" }, ...g.changes.map((c) => el("li", null, el("span", { class: "rp-xy", text: c.xy || c.status }), " " + c.path))) : null,
    g.truncated && el("div", { class: "note", text: T.truncated }),
    el("h4", { text: T.commits }),
    el("ul", { class: "rp-changes" }, ...g.commits.map((c) => el("li", null, el("span", { class: "rp-mono rp-xy", text: c.hash }), " " + c.subject, el("span", { class: "sub", text: ` · ${c.author} · ${c.date}` })))));
}
function renderTabBody(r, d) {
  const body = detailTab === "scripts" ? renderScriptsTab(r, d)
    : detailTab === "history" ? renderHistoryTab(r, d)
    : detailTab === "changes" ? renderChangesTab(r, d)
    : renderMemoTab(r, d);
  return el("div", { class: "rp-tabbody", id: "rp-tabbody" }, body);
}
function renderTabs(r, d) {
  return el("div", { class: "rp-sec", id: "rp-tabs" }, tabBar(r, d), renderTabBody(r, d));
}
function refreshScripts(r, d) {
  if (!D.scripts || r.id === "home") return;
  const owner = scriptsOwner(r, d);
  if (owner.scripts > 0) D.scripts.refreshOwner(owner).catch(() => {});
}

function renderDetail() {
  const id = view.repo;
  const r = id ? summaryOf(id) : null;
  if (!r) return el("div", { class: "rp-detail", id: "rp-detail" }, el("div", { class: "empty", text: summary ? T.pick : T.loading }));
  const d = (details.get(id) || {}).data || null;
  const home = id === "home";
  return el("div", { class: "rp-detail", id: "rp-detail" },
    renderHead(r, d), renderWorkers(r), renderBoard(d), !home && renderTabs(r, d));
}
// 부분 갱신: 칸마다 지문을 두고 바뀐 칸만 갈아 끼운다(일하는 중 칸은 대화 로그를 살린다).
const keys = new Map();
function swap(id, key, make) {
  const node = document.getElementById(id);
  if (!node) return;
  if (keys.get(id) === key) return;
  keys.set(id, key);
  node.replaceWith(make());
}
function paintTabs(force) {
  const id = view.repo;
  const r = id && summaryOf(id);
  if (!r || id === "home") return;
  const d = (details.get(id) || {}).data || null;
  if (force) keys.delete("rp-tabs");
  swap("rp-tabs", JSON.stringify([detailTab, d && [d.memo, d.scripts, d.triggers, d.sessions, d.git, d.tasks && d.tasks.done.length]]), () => renderTabs(r, d));
}
function paintDetail(changedChars, modes) {
  const id = view.repo;
  const r = id && summaryOf(id);
  const box = document.getElementById("rp-detail");
  if (!box) return;
  if (!r || box.dataset.repo !== id || !document.getElementById("rp-head")) {
    const next = renderDetail(); next.dataset.repo = id || ""; keys.clear();
    const g = next.querySelector("#rp-panes"); if (g && r) g.dataset.ids = workerChars(r).map((c) => c.agentId).join(",");
    box.replaceWith(next); return;
  }
  const d = (details.get(id) || {}).data || null;
  swap("rp-head", JSON.stringify([r, d && d.memo && d.memo.repo, D.WIDE.matches]), () => renderHead(r, d));
  // 일하는 중: 캐릭터가 바뀌면 칸을 갈고, 같은 칸은 머리만 갈고 로그는 이어 붙인다.
  const want = workerChars(r);
  const grid = document.getElementById("rp-panes");
  const wantKey = want.map((c) => c.agentId).join(",");
  if (!grid || grid.dataset.ids !== wantKey) {
    const w = document.getElementById("rp-workers");
    if (w) { const next = renderWorkers(r); const g = next.querySelector("#rp-panes"); if (g) g.dataset.ids = wantKey; w.replaceWith(next); }
  } else {
    for (const p of grid.querySelectorAll(":scope > .pane")) {
      const c = D.charOf(p.dataset.agent);
      if (!c) continue;
      if (changedChars) { p.className = "pane " + D.phaseOf(c)[0]; p.querySelector(".pane-head").replaceWith(D.renderPaneHead(c)); }
      const live = p.querySelector(".live"); if (live) D.fillLive(live, c);
      const logBox = p.querySelector(".pane-body > .log");
      const mode = modes && modes.get(p.dataset.agent);
      if (mode === "reset") logBox.replaceWith(D.renderLog(p.dataset.agent, null));
      else if (mode === "append") D.appendLog(logBox);
    }
  }
  swap("rp-board", JSON.stringify(d && d.tasks), () => renderBoard(d));
  paintTabs(false);
}
function paintAll() {
  const main = document.getElementById("main");
  if (view.tab !== "repos" || !main) return;
  render(main);
}

function render(main) {
  openStream();
  const wide = D.WIDE.matches;
  const detail = renderDetail();
  detail.dataset.repo = view.repo || "";
  keys.clear();
  const g = detail.querySelector("#rp-panes");
  if (g) g.dataset.ids = workerChars(summaryOf(view.repo) || {}).map((c) => c.agentId).join(",");
  // 좁은 화면: 고른 저장소가 있으면 상세만, 없으면 목록만.
  const parts = wide ? [renderList(), detail] : view.repo ? [detail] : [renderList()];
  main.replaceChildren(el("div", { class: "rp-wrap" + (wide ? " wide" : "") }, ...parts));
  if (view.repo && detailTab === "scripts") { const r = summaryOf(view.repo); if (r) refreshScripts(r, (details.get(view.repo) || {}).data); }
  if (!summary) void pollSummary().catch((e) => console.warn(e));
}

/** dash.js 틱(저장소 탭일 때). */
async function tick(changedChars) {
  if (!es) {
    if (esFailed) await pollSummary().catch(() => false);
    else openStream();
  }
  if (!summary) await pollSummary().catch(() => false);
  const id = view.repo;
  if (!id || !summaryOf(id)) {
    if (!document.getElementById("rp-detail") || document.getElementById("rp-detail").dataset.repo !== (id || "")) paintAll();
    return;
  }
  const fresh = await refreshDetail(id, false).catch((e) => { if (e && e.code === "repo-not-found") { details.delete(id); } return false; });
  const r = summaryOf(id);
  const ids = workerChars(r).map((c) => c.agentId);
  D.keepLogs(ids);
  const modes = new Map(await Promise.all(ids.map(async (a) => [a, await D.refreshLog(a).catch(() => "same")])));
  if (view.tab !== "repos" || view.repo !== id) return;
  if (detailTab === "scripts") refreshScripts(r, (details.get(id) || {}).data);
  paintDetail(changedChars || fresh, modes);
}

document.addEventListener("visibilitychange", () => { if (document.hidden) closeStream(); });
// 저장소·업무 탭이 아니면 스트림을 닫는다(서버가 연결마다 요약을 센다). 돌아오면 다음 틱에 다시 연다.
setInterval(() => { if (view.tab !== "repos" && view.tab !== "tasks") closeStream(); }, 5000);

D.repos = { render, tick, summary: () => summary, ensure, refresh: () => pollSummary(), startRepo };
})();

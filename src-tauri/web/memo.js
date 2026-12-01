"use strict";
// 웹 상태판 저장소 공유 메모(`/api/memos`·`/api/memo`). 같은 저장소의 모든 머신·캐릭터가 함께 보는 항목형 메모리
// (항목 하나 = 사실 하나: 제목·한 줄 요약·본문)와 컨텍스트 메모 한 장(지금 상황·인계).
// - 여는 곳: 저장소 구역 머리 `📝 메모 n`(dash.js `groupHead`), 캐릭터 화면 머리·스플릿 칸 머리의 저장소 칩.
// - 화면: 덮개 시트(좁은 화면은 꽉 차게). 항목 목록(제목·요약·수정자·시각) → 눌러 펼쳐 본문(서버가 정화한 HTML),
//   편집·삭제(두 번 눌러 확인), 새 항목, 컨텍스트 편집.
// - 편집 중인 글은 초안(`drafts`, 이 탭 sessionStorage)에 두고 2.5초마다 새로 받아 다시 그려도 그대로 둔다(초점·커서도).
//   편집을 연 뒤 다른 곳에서 그 항목·컨텍스트가 바뀌면 편집기에 알리고, 저장은 본 판(`base`)을 함께 보내 서버가
//   다르면 거절한다(`repo-memo-conflict`). 알림을 본 뒤 저장하면 덮어쓴다(`force`).
(() => {
const D = window.Dash;
const { L, el, toast, api, confirmBtn } = D;

const T = {
  ko: {
    button: (n) => `📝 메모 ${n}`, buttonHint: "이 저장소의 공유 메모(항목·컨텍스트)를 엽니다", chipHint: (name) => `${name} 저장소 메모 열기`,
    title: "저장소 메모", close: "닫기", kindLocal: "원격 없는 저장소", kindRemote: "원격 저장소",
    localNote: "원격이 없는 저장소라 같은 머신 안의 캐릭터끼리만 공유합니다.",
    clientNote: "연동 클라이언트입니다. 호스트의 사본을 보고, 고친 것은 호스트로 올립니다.",
    offlineNote: "호스트에 연결되어 있지 않습니다. 고친 것은 쌓아 두었다가 다시 붙으면 올립니다.",
    offNote: "상태판을 띄운 앱의 설정에서 저장소 메모를 꺼서 보기만 합니다(앱 설정 › 머신 연동).",
    context: "컨텍스트 메모", contextHelp: "지금 상황·인계를 자유 Markdown으로 적습니다. 세션에는 있는지만 알립니다.", noContext: "아직 컨텍스트 메모가 없습니다.",
    entries: (n) => `항목 ${n}`, entriesHelp: "항목 하나에 사실 하나. 세션에는 제목·요약 목차만 들어갑니다.", noEntries: "아직 항목이 없습니다.",
    add: "+ 새 항목", edit: "편집", del: "삭제", save: "저장", saveForce: "덮어써 저장", cancel: "취소", reload: "새 내용 불러오기",
    titlePh: "제목(사실 하나)", summaryPh: "한 줄 요약(세션 목차에 실림)", bodyPh: "본문(Markdown, 선택)", contextPh: "지금 상황·인계(Markdown)",
    by: (who, at) => [who, at].filter(Boolean).join(" · "), empty: "본문 없음",
    staleEdited: "편집을 연 뒤 다른 곳에서 이 내용이 고쳐졌습니다. 그대로 저장하면 그 내용을 덮어씁니다.",
    staleDeleted: "편집을 연 뒤 다른 곳에서 이 항목이 지워졌습니다. 저장하면 다시 만듭니다.",
    saved: "저장했습니다", queued: "호스트로 보냈습니다", queuedOffline: "쌓아 두었습니다. 호스트에 다시 붙으면 올립니다", deleted: "삭제했습니다",
    needTitle: "제목과 한 줄 요약을 적으세요", tooLong: (what, n) => `${what}은(는) ${n}자까지입니다`, fTitle: "제목", fSummary: "요약",
    conflict: "다른 곳에서 먼저 고쳤습니다. 편집기의 알림을 보고 다시 저장하세요",
    loading: "불러오는 중…", draftKept: "편집 중인 내용이 있습니다",
  },
  en: {
    button: (n) => `📝 Memo ${n}`, buttonHint: "Open this repository's shared memo (entries and context)", chipHint: (name) => `Open the ${name} repository memo`,
    title: "Repository memo", close: "Close", kindLocal: "No remote", kindRemote: "Remote repository",
    localNote: "This repository has no remote, so only characters on the same machine share it.",
    clientNote: "Linked client. It shows the host's copy and sends edits to the host.",
    offlineNote: "Not connected to the host. Edits are queued and sent when it reconnects.",
    offNote: "Repository memos are off in the settings of the app serving this dashboard, so this is read-only (Settings › Machines).",
    context: "Context memo", contextHelp: "Where things stand and handoff notes, in free Markdown. Sessions only learn that it exists.", noContext: "No context memo yet.",
    entries: (n) => `${n} ${n === 1 ? "entry" : "entries"}`, entriesHelp: "One fact per entry. Sessions get only the titles and summaries.", noEntries: "No entries yet.",
    add: "+ New entry", edit: "Edit", del: "Delete", save: "Save", saveForce: "Save and overwrite", cancel: "Cancel", reload: "Load the new version",
    titlePh: "Title (one fact)", summaryPh: "One-line summary (shown in the session index)", bodyPh: "Body (Markdown, optional)", contextPh: "Where things stand, handoff (Markdown)",
    by: (who, at) => [who, at].filter(Boolean).join(" · "), empty: "No body",
    staleEdited: "This was changed elsewhere after you started editing. Saving now overwrites that change.",
    staleDeleted: "This entry was deleted elsewhere after you started editing. Saving creates it again.",
    saved: "Saved", queued: "Sent to the host", queuedOffline: "Queued; it is sent when the host reconnects", deleted: "Deleted",
    needTitle: "Write a title and a one-line summary", tooLong: (what, n) => `${what} can be at most ${n} characters`, fTitle: "Title", fSummary: "Summary",
    conflict: "Someone changed it first. Read the note in the editor and save again",
    loading: "Loading…", draftKept: "You have unsaved edits",
  },
}[L];
const ERR = {
  ko: { "repo-memo-off": "상태판을 띄운 앱의 설정에서 저장소 메모를 껐습니다", "repo-memo-no-repo": "git 저장소가 아니라 메모가 없습니다", "repo-memo-bad-key": "저장소를 알 수 없습니다", "repo-memo-bad-id": "항목 id가 올바르지 않습니다", "repo-memo-not-found": "항목이 없습니다(다른 곳에서 지웠을 수 있습니다)", "repo-memo-invalid": "내용이 상한을 넘거나 비었습니다", "repo-memo-io": "파일을 쓰지 못했습니다" },
  en: { "repo-memo-off": "Repository memos are off in the settings of the app serving this dashboard", "repo-memo-no-repo": "Not a git repository, so there is no memo", "repo-memo-bad-key": "Unknown repository", "repo-memo-bad-id": "Invalid entry id", "repo-memo-not-found": "No such entry (it may have been deleted elsewhere)", "repo-memo-invalid": "Too long or empty", "repo-memo-io": "Could not write the file" },
}[L];
const MAX_TITLE = 120, MAX_SUMMARY = 240;

function errOf(e) { return e && e.code === "repo-memo-conflict" ? T.conflict : (e && ERR[e.code]) || (e && e.message) || String(e); }
function fmtAt(text) {
  const ms = Date.parse(text || "");
  return Number.isFinite(ms) ? D.fmtTime(ms) : (text || "");
}

// ── 목록(구역 머리·칩의 항목 수) ──
let overview = null, overviewAt = 0, overviewBusy = false;
const OVERVIEW_EVERY = 10000;
function rowOf(key) { return overview && overview.repos ? overview.repos.find((r) => r.key === key) : null; }
function enabled() { return !overview || overview.enabled !== false; }
function count(key) { const r = rowOf(key); return r ? r.entries : 0; }
async function refreshOverview(force) {
  if (overviewBusy || (!force && Date.now() - overviewAt < OVERVIEW_EVERY)) return;
  overviewBusy = true;
  try {
    const d = await api("/memos");
    overviewAt = Date.now();
    const changed = JSON.stringify(d) !== JSON.stringify(overview);
    overview = d;
    if (changed) paintButtons();
  } catch (_) { /* 앱이 꺼졌거나 옛 앱 */ } finally { overviewBusy = false; }
}
function usable(repo) { return !!(repo && repo.key && (repo.kind === "remote" || repo.kind === "local")); }
/** 그려 둔 단추들의 수·보임을 바꾼다(목록을 다시 그리지 않는다). */
function paintButtons() {
  for (const b of document.querySelectorAll("[data-memo-key]")) {
    b.hidden = !enabled();
    const n = count(b.dataset.memoKey);
    if (b.classList.contains("group-memo")) b.textContent = T.button(n);
    else { const c = b.querySelector(".memo-n"); if (c) c.textContent = n ? " · " + n : ""; }
  }
}
/** 저장소 구역 머리의 `📝 메모 n`. */
function groupButton(repo) {
  if (!usable(repo)) return null;
  return el("button", { type: "button", class: "group-memo", hidden: !enabled(), "data-memo-key": repo.key, "data-repo": repo.key, title: T.buttonHint, "aria-label": T.buttonHint,
    text: T.button(count(repo.key)), onclick: (e) => { e.stopPropagation(); open(repo, e.currentTarget); } });
}
/** 캐릭터 화면 머리·스플릿 칸 머리의 저장소 칩(누르면 메모). 저장소가 아니면 null. */
function chip(repo) {
  if (!usable(repo)) return null;
  const n = count(repo.key);
  return el("button", { type: "button", class: "repo-chip memo-chip", hidden: !enabled(), "data-memo-key": repo.key, title: T.chipHint(repo.name), "aria-label": T.chipHint(repo.name),
    onclick: (e) => { e.stopPropagation(); open(repo, e.currentTarget); } },
    "📝 ", el("span", { class: "memo-name", text: repo.name }), el("span", { class: "memo-n", text: n ? " · " + n : "" }));
}

// ── 시트 ──
const DRAFT_KEY = "agent-office-web-dash-memo-drafts";
// 초안: 저장소 key → { "new"|"ctx"|"e:<id>": { title, summary, body, text, base, exists } }. 닫았다 열어도, 새로고침해도 남는다.
const drafts = new Map(Object.entries(D.sload(DRAFT_KEY) || {}));
function saveDrafts() { D.sstore(DRAFT_KEY, drafts.size ? Object.fromEntries(drafts) : null); }
function draftsOf(key) { if (!drafts.has(key)) drafts.set(key, {}); return drafts.get(key); }
function dropDraft(key, id) {
  const d = drafts.get(key);
  if (!d) return;
  delete d[id];
  if (!Object.keys(d).length) drafts.delete(key);
  saveDrafts();
}

let cur = null; // { repo, memo, rev, expanded:Set, opener, timer, busy }
function entryOf(id) { return cur && cur.memo ? cur.memo.entries.find((e) => e.id === id) : null; }
/** 초안이 본 판(`base`)과 지금이 다른지: "edited" | "deleted" | null. */
function staleOf(id, d) {
  if (!cur || !cur.memo || d.base == null) return null;
  if (id === "ctx") { const now = cur.memo.context ? cur.memo.context.rev : ""; return now === d.base ? null : "edited"; }
  if (id === "new") return null;
  const e = entryOf(id.slice(2));
  if (!e) return d.exists ? "deleted" : null;
  return e.rev === d.base ? null : "edited";
}

function open(repo, opener) {
  if (!usable(repo)) return;
  close(true);
  cur = { repo: { key: repo.key, name: repo.name, kind: repo.kind }, memo: null, rev: null, expanded: new Set(), opener: opener || null, timer: null, busy: false };
  const layer = el("div", { class: "memo-layer", id: "memo-layer", onclick: (e) => { if (e.target === e.currentTarget) close(); } },
    el("section", { class: "memo-sheet", role: "dialog", "aria-modal": "true", "aria-label": T.title + " · " + repo.name },
      el("div", { class: "memo-top" },
        el("div", { class: "grow" }, el("div", { class: "memo-kicker", text: T.title }), el("h2", { text: "📝 " + repo.name, title: repo.key })),
        el("button", { class: "b", type: "button", id: "memo-close", text: T.close, onclick: () => close() })),
      el("div", { class: "memo-scroll", id: "memo-scroll" }, el("div", { class: "empty", text: T.loading }))));
  document.body.append(layer);
  document.body.classList.add("memo-open");
  document.addEventListener("keydown", onKey);
  document.getElementById("memo-close").focus({ preventScroll: true });
  cur.timer = setInterval(() => void load(), 2500);
  void load();
}
function close(silent) {
  if (!cur) return;
  clearInterval(cur.timer);
  document.getElementById("memo-layer")?.remove();
  document.body.classList.remove("memo-open");
  document.removeEventListener("keydown", onKey);
  const opener = cur.opener;
  cur = null;
  if (!silent && opener && opener.isConnected) opener.focus({ preventScroll: true });
  void refreshOverview(true);
}
function onKey(e) {
  if (e.key !== "Escape" || !cur) return;
  // 쓰는 중이면 Esc로 닫지 않는다(초안은 남지만 실수로 닫히기 쉽다).
  if (e.target && (e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT")) { e.target.blur(); return; }
  close();
}
async function load() {
  if (!cur || cur.busy || document.hidden) return;
  const want = cur;
  const q = new URLSearchParams({ key: want.repo.key, name: want.repo.name, kind: want.repo.kind });
  if (want.rev) q.set("rev", want.rev);
  try {
    const d = await api("/memo?" + q);
    if (cur !== want || d.same) return;
    want.memo = d; want.rev = d.rev;
    paint();
  } catch (e) {
    if (cur === want && !want.memo) document.getElementById("memo-scroll")?.replaceChildren(el("div", { class: "empty", text: errOf(e) }));
  }
}

/** 다시 그린다. 초점이 있던 입력칸(초안 키·필드)과 커서·스크롤을 되살린다. */
function paint() {
  const box = document.getElementById("memo-scroll");
  if (!box || !cur || !cur.memo) return;
  const a = document.activeElement;
  const focus = a && a.dataset && a.dataset.draft ? { draft: a.dataset.draft, field: a.dataset.field, s: a.selectionStart, e: a.selectionEnd, top: a.scrollTop } : null;
  const top = box.scrollTop;
  box.replaceChildren(...body());
  box.scrollTop = top;
  if (focus) {
    const f = box.querySelector(`[data-draft="${CSS.escape(focus.draft)}"][data-field="${CSS.escape(focus.field)}"]`);
    if (f) { f.focus({ preventScroll: true }); try { f.setSelectionRange(focus.s, focus.e); } catch (_) {} f.scrollTop = focus.top; }
  }
}

function notes() {
  const m = cur.memo;
  const out = [];
  if (!m.enabled) out.push(T.offNote);
  else if (m.client && !m.online) out.push(T.offlineNote);
  else if (m.client) out.push(T.clientNote);
  if (m.kind === "local") out.push(T.localNote);
  return out.map((t) => el("div", { class: "memo-note", text: t }));
}
function body() {
  const m = cur.memo;
  const ds = draftsOf(cur.repo.key);
  const writable = m.enabled;
  return [
    ...notes(),
    contextSection(m, ds, writable),
    el("section", { class: "memo-sec" },
      el("div", { class: "memo-sec-h" }, el("h3", { text: T.entries(m.entries.length) }),
        writable && !ds.new && el("button", { class: "b primary", type: "button", text: T.add, onclick: () => { ds.new = { title: "", summary: "", body: "", base: "" }; saveDrafts(); paint(); focusFirst("new"); } })),
      el("p", { class: "memo-help", text: T.entriesHelp }),
      ds.new && editor("new", ds.new),
      ...(m.entries.length ? m.entries.map((e) => entryRow(e, ds, writable)) : ds.new ? [] : [el("div", { class: "empty", text: T.noEntries })]),
      // 지워졌는데 편집 중인 항목도 보이게 둔다.
      ...Object.keys(ds).filter((k) => k.startsWith("e:") && !entryOf(k.slice(2))).map((k) => editor(k, ds[k]))),
  ];
}
function focusFirst(id) {
  document.querySelector(`#memo-scroll [data-draft="${CSS.escape(id)}"]`)?.focus();
}
function contextSection(m, ds, writable) {
  const c = m.context;
  const d = ds.ctx;
  return el("section", { class: "memo-sec memo-ctx" },
    el("div", { class: "memo-sec-h" }, el("h3", { text: T.context }),
      writable && !d && el("button", { class: "b", type: "button", text: T.edit, onclick: () => {
        ds.ctx = { text: c ? c.text : "", base: c ? c.rev : "" }; saveDrafts(); paint(); focusFirst("ctx");
      } })),
    c && el("div", { class: "memo-meta", text: T.by(c.updatedBy, fmtAt(c.updatedAt)) }),
    d ? editor("ctx", d) : c && c.text.trim() ? D.markdownBody(c.html || "") : el("p", { class: "memo-help", text: c ? T.noContext : T.contextHelp + " " + T.noContext }));
}
function entryRow(e, ds, writable) {
  const id = "e:" + e.id;
  if (ds[id]) return editor(id, ds[id]);
  const openNow = cur.expanded.has(e.id);
  return el("article", { class: "memo-item" + (openNow ? " open" : "") },
    el("button", { type: "button", class: "memo-item-h", "aria-expanded": String(openNow), onclick: () => { openNow ? cur.expanded.delete(e.id) : cur.expanded.add(e.id); paint(); } },
      el("span", { class: "machine-caret", text: openNow ? "▾" : "▸" }),
      el("span", { class: "grow" },
        el("b", { class: "memo-t", text: e.title }),
        e.summary && el("span", { class: "memo-s", text: e.summary }),
        el("span", { class: "memo-meta", text: T.by(e.updatedBy, fmtAt(e.updatedAt)) }))),
    openNow && el("div", { class: "memo-item-b" },
      e.body.trim() ? D.markdownBody(e.html || "") : el("p", { class: "memo-help", text: T.empty }),
      writable && el("div", { class: "btns" },
        el("button", { class: "b", type: "button", text: T.edit, onclick: () => {
          ds[id] = { title: e.title, summary: e.summary, body: e.body, base: e.rev, exists: true }; saveDrafts(); paint(); focusFirst(id);
        } }),
        confirmBtn(T.del, () => void remove(e)))));
}
function field(id, d, name, tag, ph, max) {
  const attrs = { "data-draft": id, "data-field": name, placeholder: ph, "aria-label": ph };
  if (max) attrs.maxlength = String(max);
  const f = el(tag, attrs);
  f.value = d[name] || "";
  f.addEventListener("input", () => { d[name] = f.value; saveDrafts(); });
  return f;
}
function editor(id, d) {
  const stale = staleOf(id, d);
  const isCtx = id === "ctx";
  const fields = isCtx
    ? [field(id, d, "text", "textarea", T.contextPh)]
    : [field(id, d, "title", "input", T.titlePh, MAX_TITLE), field(id, d, "summary", "input", T.summaryPh, MAX_SUMMARY), field(id, d, "body", "textarea", T.bodyPh)];
  return el("div", { class: "memo-edit" + (stale ? " stale" : "") },
    stale && el("div", { class: "memo-stale" }, el("span", { text: stale === "deleted" ? T.staleDeleted : T.staleEdited }),
      stale === "edited" && el("button", { class: "b", type: "button", text: T.reload, onclick: () => reloadDraft(id) })),
    ...fields,
    el("div", { class: "btns" },
      el("button", { class: "b primary", type: "button", disabled: cur.busy, text: stale === "edited" ? T.saveForce : T.save, onclick: () => void save(id) }),
      el("button", { class: "b", type: "button", text: T.cancel, onclick: () => { dropDraft(cur.repo.key, id); paint(); } })));
}
function reloadDraft(id) {
  const ds = draftsOf(cur.repo.key);
  if (id === "ctx") { const c = cur.memo.context; ds.ctx = { text: c ? c.text : "", base: c ? c.rev : "" }; }
  else { const e = entryOf(id.slice(2)); if (e) ds[id] = { title: e.title, summary: e.summary, body: e.body, base: e.rev, exists: true }; }
  saveDrafts(); paint();
}
function check(d) {
  const title = (d.title || "").trim(), summary = (d.summary || "").trim();
  if (!title || !summary) return T.needTitle;
  if ([...title].length > MAX_TITLE) return T.tooLong(T.fTitle, MAX_TITLE);
  if ([...summary].length > MAX_SUMMARY) return T.tooLong(T.fSummary, MAX_SUMMARY);
  return null;
}
async function send(body) {
  const w = await api("/memo", { method: "POST", body: { key: cur.repo.key, name: cur.repo.name, kind: cur.repo.kind, ...body } });
  return w.queued ? (w.online ? T.queued : T.queuedOffline) : null;
}
async function save(id) {
  if (!cur || cur.busy) return;
  const want = cur;
  const ds = draftsOf(want.repo.key);
  const d = ds[id];
  if (!d) return;
  const stale = staleOf(id, d);
  let req;
  if (id === "ctx") req = { op: "context-set", text: d.text || "", base: d.base ?? "", force: stale === "edited" };
  else {
    const why = check(d);
    if (why) { toast(why); return; }
    const fields = { title: d.title.trim(), summary: d.summary.trim(), body: d.body || "" };
    if (id === "new") req = { op: "add", id: "", ...fields, base: "" };
    else if (stale === "deleted") req = { op: "add", id: id.slice(2), ...fields };
    else req = { op: "edit", id: id.slice(2), ...fields, base: d.base, force: stale === "edited" };
  }
  want.busy = true;
  try {
    const msg = await send(req);
    dropDraft(want.repo.key, id);
    toast(msg || T.saved);
    want.rev = null;
  } catch (e) {
    toast(errOf(e));
    // 판이 달랐다: 새로 받아 편집기에 알림을 띄운다(다음 저장은 덮어쓴다).
    if (e.code === "repo-memo-conflict") want.rev = null;
  } finally {
    want.busy = false;
    if (cur === want) { await load(); paint(); }
  }
}
async function remove(e) {
  if (!cur || cur.busy) return;
  const want = cur;
  want.busy = true;
  try {
    const msg = await send({ op: "delete", id: e.id, base: e.rev });
    want.expanded.delete(e.id);
    toast(msg || T.deleted);
    want.rev = null;
  } catch (err) {
    toast(errOf(err));
    if (err.code === "repo-memo-conflict") want.rev = null;
  } finally {
    want.busy = false;
    if (cur === want) await load();
  }
}

D.memo = {
  groupButton, chip, open, close, refreshOverview, paintButtons, count, enabled,
  /** 캐릭터 탭 틱마다(목록은 10초마다만 받는다). */
  tick: () => { void refreshOverview(false); },
  isOpen: () => !!cur,
};
})();

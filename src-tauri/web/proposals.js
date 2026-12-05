"use strict";
// 캐릭터 설정 변경·새 캐릭터 채용 제안 승인 카드(office-character).
// - 보기 등급(view): diff·이미지를 읽기만 한다(체크·고치기·적용·거절 비활성).
// - 조작 등급(control): 작업 설정 필드(cwd·startupCommand·shell)는 잠그고 나머지 필드·이미지 적용 및 거절 가능.
// - 전체 등급(full): 모든 필드·이미지 적용 및 거절 가능.
// dash.js의 window.Dash에 붙는다.
(() => {
const D = window.Dash;
if (!D) return;
const { el, toast, api, confirmBtn, fmtTime, L } = D;

const ARCHETYPES = ["auto", "human", "cat", "dog", "fox", "rabbit", "bear", "owl", "robot", "elf", "slime", "ghost"];
const KEYBOARD_SOUNDS = ["", "mechanical", "typewriter", "soft", "retro"];
const CLIS = ["", "claude", "codex", "agy", "pi", "kilo"];
const EFFORTS = ["", "low", "medium", "high", "max"];
const DEFAULT_WORK_FIELDS = ["cwd", "startupCommand", "shell"];

const FIELD_SPECS = [
  { key: "name", section: "identity", nullable: false, kind: "text" },
  { key: "role", section: "identity", nullable: false, kind: "text" },
  { key: "personalityPrompt", section: "identity", nullable: true, kind: "textarea" },
  { key: "archetype", section: "appearance", nullable: true, kind: "archetype" },
  { key: "colors", section: "appearance", nullable: true, kind: "colors" },
  { key: "seed", section: "appearance", nullable: false, kind: "text" },
  { key: "keyboardSound", section: "appearance", nullable: true, kind: "keyboardSound" },
  { key: "portraitRequest", section: "imagePrompts", nullable: true, kind: "textarea" },
  { key: "spriteRequest", section: "imagePrompts", nullable: true, kind: "textarea" },
  { key: "minimiRequest", section: "imagePrompts", nullable: true, kind: "textarea" },
  { key: "cwd", section: "workSettings", nullable: true, kind: "text" },
  { key: "startupCommand", section: "workSettings", nullable: true, kind: "text" },
  { key: "shell", section: "workSettings", nullable: true, kind: "text" },
  { key: "defaultAgent", section: "workSettings", nullable: true, kind: "defaultAgent" },
  { key: "defaultRoleId", section: "workSettings", nullable: true, kind: "defaultRoleId" },
  { key: "shellAssist", section: "workSettings", nullable: false, kind: "bool" },
];
const SECTIONS = ["identity", "appearance", "imagePrompts", "workSettings"];

const T = {
  ko: {
    selfTitle: "설정 변경 제안",
    newTitle: "새 캐릭터 채용 제안",
    fromMachine: (m) => `← ${m}`,
    newHint: "승인하면 로비 라운지에 세션 없이 만들어집니다. 터미널을 열 때까지 시작 명령이 돌지 않습니다.",
    selectAll: "전체 선택",
    clearAll: "전체 해제",
    apply: (n) => `선택 적용 (${n})`,
    applying: "적용 중…",
    applied: "제안을 적용했습니다",
    reject: "거절",
    rejecting: "거절 중…",
    rejected: "제안을 거절했습니다",
    viewOnly: "보기 전용 기기라 적용·거절할 수 없습니다.",
    fullRequired: "전체 등급 필요",
    fullHint: "작업 설정(작업 폴더·시작 명령·셸)은 전체 등급 기기에서만 체크할 수 있습니다.",
    edit: "고치기",
    doneEdit: "완료",
    reset: "되돌리기",
    clearVal: "비우기",
    edited: "수정됨",
    empty: "(없음)",
    cleared: "(비우기)",
    on: "켜짐",
    off: "꺼짐",
    nameRequired: "새 캐릭터는 이름을 선택하고 입력해야 합니다.",
    sections: {
      identity: "정체성",
      appearance: "외형",
      imagePrompts: "이미지 프롬프트",
      workSettings: "작업 설정",
    },
    fields: {
      name: "이름",
      role: "역할",
      personalityPrompt: "성격 프롬프트",
      archetype: "아키타입",
      colors: "색상",
      seed: "시드",
      keyboardSound: "키보드 소리",
      portraitRequest: "초상화 프롬프트",
      spriteRequest: "스프라이트 프롬프트",
      minimiRequest: "미니미 프롬프트",
      cwd: "작업 폴더",
      startupCommand: "시작 명령",
      shell: "셸",
      defaultAgent: "기본 에이전트",
      defaultRoleId: "기본 역할",
      shellAssist: "셸 캐릭터",
    },
    colorSlot: { skin: "피부", hair: "머리", shirt: "옷" },
    agentCli: "CLI",
    agentModel: "모델(선택)",
    agentEffort: "추론 강도",
    defaultVal: "기본",
    imagesTitle: "첨부 이미지",
    imageKind: { portrait: "초상화", sprite: "스프라이트", minimi: "미니미" },
    imageState: { ready: "준비됨", generating: "생성 중…", failed: "생성 실패" },
    imageSource: { file: (n) => (n ? `파일 · ${n}` : "파일"), codex: () => "Codex 생성", bundle: () => "번들" },
    currentImg: "현재",
    proposedImg: "제안",
    err: {
      "character-not-found": "이미 처리되었거나 없는 제안입니다",
      "character-not-pending": "이미 처리된 제안입니다",
      "character-name-required": "새 캐릭터 이름이 필요합니다",
      "character-image-missing": "첨부 이미지를 찾을 수 없습니다",
      "web-dash-level": "이 기기 등급으로는 선택한 항목을 적용할 수 없습니다",
      "bad-request": "적용할 항목을 하나 이상 선택하세요",
    },
  },
  en: {
    selfTitle: "Profile edit proposal",
    newTitle: "New character proposal",
    fromMachine: (m) => `← ${m}`,
    newHint: "Approved characters start in the lobby lounge without a session; startup commands do not run until you open their terminal.",
    selectAll: "Select all",
    clearAll: "Clear all",
    apply: (n) => `Apply selected (${n})`,
    applying: "Applying…",
    applied: "Proposal applied",
    reject: "Reject",
    rejecting: "Rejecting…",
    rejected: "Proposal rejected",
    viewOnly: "View-only device: proposals can only be reviewed here.",
    fullRequired: "Full level required",
    fullHint: "Work settings (folder, startup command, shell) require a Full-level device.",
    edit: "Edit",
    doneEdit: "Done",
    reset: "Reset",
    clearVal: "Clear",
    edited: "Edited",
    empty: "(none)",
    cleared: "(clear)",
    on: "On",
    off: "Off",
    nameRequired: "A new character requires a non-empty selected name.",
    sections: {
      identity: "Identity",
      appearance: "Appearance",
      imagePrompts: "Image prompts",
      workSettings: "Work settings",
    },
    fields: {
      name: "Name",
      role: "Role",
      personalityPrompt: "Personality prompt",
      archetype: "Archetype",
      colors: "Colors",
      seed: "Seed",
      keyboardSound: "Keyboard sound",
      portraitRequest: "Portrait prompt",
      spriteRequest: "Sprite prompt",
      minimiRequest: "Minimi prompt",
      cwd: "Working folder",
      startupCommand: "Startup command",
      shell: "Shell",
      defaultAgent: "Default agent",
      defaultRoleId: "Default role",
      shellAssist: "Shell character",
    },
    colorSlot: { skin: "Skin", hair: "Hair", shirt: "Shirt" },
    agentCli: "CLI",
    agentModel: "Model (optional)",
    agentEffort: "Effort",
    defaultVal: "Default",
    imagesTitle: "Attached images",
    imageKind: { portrait: "Portrait", sprite: "Sprite", minimi: "Minimi" },
    imageState: { ready: "Ready", generating: "Generating…", failed: "Failed" },
    imageSource: { file: (n) => (n ? `File · ${n}` : "File"), codex: () => "Codex", bundle: () => "Bundle" },
    currentImg: "Current",
    proposedImg: "Proposed",
    err: {
      "character-not-found": "Proposal not found or already resolved",
      "character-not-pending": "Proposal is already resolved",
      "character-name-required": "New character name is required",
      "character-image-missing": "Attached image could not be found",
      "web-dash-level": "This device's level cannot apply the selected fields",
      "bad-request": "Select at least one field or image to apply",
    },
  },
}[L];

let rev = null;
let enabled = true;
let proposals = [];
let roles = [];
let workFields = [...DEFAULT_WORK_FIELDS];
/** proposalId -> { fields: {}, edited: {}, editing: {}, images: {}, busy: false } */
const drafts = new Map();

function levelOf() {
  const a = D.access && D.access();
  return (a && a.level) || "full";
}
function isView() { return levelOf() === "view"; }
function isFull() { return levelOf() === "full"; }
function isWorkField(key) { return workFields.includes(key); }
function isLockedField(key) { return isView() || (!isFull() && isWorkField(key)); }

function errOf(e) {
  const code = (e && e.code) || "";
  return T.err[code.split(":")[0]] || (D.errText && D.errText(e)) || (e && e.message) || String(e);
}

function proposedKeys(p) {
  const f = p.fields || {};
  return FIELD_SPECS.filter((s) => Object.prototype.hasOwnProperty.call(f, s.key) && f[s.key] !== undefined).map((s) => s.key);
}

function cloneVal(v) {
  return v && typeof v === "object" ? JSON.parse(JSON.stringify(v)) : v;
}

function draftOf(p) {
  let d = drafts.get(p.id);
  if (!d) {
    d = { fields: {}, edited: {}, editing: {}, images: {}, busy: false, level: levelOf() };
    for (const k of proposedKeys(p)) {
      d.fields[k] = !isLockedField(k);
      d.edited[k] = cloneVal(p.fields[k]);
    }
    for (const img of p.images || []) {
      d.images[img.kind] = img.state === "ready" && !isView();
    }
    drafts.set(p.id, d);
    return d;
  }
  // 기기 등급이 바뀌었으면 잠금 상태에 맞춰 선택을 보정한다.
  const curLevel = levelOf();
  if (d.level !== curLevel) {
    d.level = curLevel;
    for (const k of proposedKeys(p)) {
      if (isLockedField(k)) {
        d.fields[k] = false;
        d.editing[k] = false;
      }
    }
    if (isView()) {
      for (const img of p.images || []) d.images[img.kind] = false;
    }
  }
  // 새로 준비된 이미지가 있으면 자동 체크(보기 등급 제외).
  for (const img of p.images || []) {
    if (img.state === "ready" && d.images[img.kind] === undefined) d.images[img.kind] = !isView();
    if (img.state !== "ready") d.images[img.kind] = false;
  }
  return d;
}

function normalizeVal(key, v) {
  if (key === "shellAssist") return Boolean(v);
  if (key === "colors") {
    if (!v || typeof v !== "object") return null;
    const out = {};
    for (const slot of ["skin", "hair", "shirt"]) {
      const s = typeof v[slot] === "string" ? v[slot].trim().toLowerCase() : "";
      if (s) out[slot] = s;
    }
    return Object.keys(out).length ? out : null;
  }
  if (key === "defaultAgent") {
    if (!v || typeof v !== "object" || !v.cli) return null;
    const out = { cli: String(v.cli).trim() };
    if (v.model && String(v.model).trim()) out.model = String(v.model).trim();
    if (v.effort && String(v.effort).trim()) out.effort = String(v.effort).trim();
    return out;
  }
  if (key === "name" || key === "role" || key === "seed") return typeof v === "string" ? v.trim() : "";
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length ? s : null;
}

function valsEqual(key, a, b) {
  return JSON.stringify(normalizeVal(key, a)) === JSON.stringify(normalizeVal(key, b));
}

function formatVal(key, v, isProposed) {
  if (key === "shellAssist") return v ? T.on : T.off;
  if (v === null || v === undefined || v === "") return isProposed ? T.cleared : T.empty;
  if (key === "colors" && typeof v === "object") {
    const parts = ["skin", "hair", "shirt"].filter((s) => v[s]).map((s) => `${T.colorSlot[s]} ${v[s]}`);
    return parts.length ? parts.join(" · ") : (isProposed ? T.cleared : T.empty);
  }
  if (key === "defaultAgent" && typeof v === "object") {
    if (!v.cli) return isProposed ? T.cleared : T.empty;
    return [v.cli, v.model, v.effort].filter(Boolean).join(" / ");
  }
  if (key === "defaultRoleId") {
    const r = roles.find((x) => x.id === v);
    return r ? r.name : String(v);
  }
  return String(v);
}

function renderValueBadge(key, v, isProposed) {
  const text = formatVal(key, v, isProposed);
  if (key === "colors" && v && typeof v === "object") {
    const dots = ["skin", "hair", "shirt"].filter((s) => v[s]).map((s) =>
      el("span", { class: "prop-swatch", style: `background:${v[s]}`, title: `${T.colorSlot[s]}: ${v[s]}` }));
    if (dots.length) return el("span", { class: "prop-val" }, ...dots, " " + text);
  }
  const muted = v === null || v === undefined || v === "";
  return el("span", { class: "prop-val" + (muted ? " muted" : ""), text });
}

function renderInlineEditor(p, spec, d, onChange) {
  const key = spec.key;
  const val = d.edited[key];
  const set = (next) => { d.edited[key] = next; onChange(); };

  if (spec.kind === "textarea") {
    const ta = el("textarea", { class: "prop-input", rows: "3", value: val == null ? "" : String(val),
      oninput: (e) => set(e.target.value) });
    return el("div", { class: "prop-edit-box" }, ta,
      spec.nullable && el("button", { type: "button", class: "b sm", text: T.clearVal, onclick: () => { set(null); ta.value = ""; } }));
  }
  if (spec.kind === "bool") {
    return el("label", { class: "prop-bool-edit" },
      el("input", { type: "checkbox", checked: Boolean(val), onchange: (e) => set(e.target.checked) }),
      " " + (val ? T.on : T.off));
  }
  if (spec.kind === "archetype") {
    const sel = el("select", { class: "prop-input", onchange: (e) => set(e.target.value || null) },
      ...ARCHETYPES.map((a) => el("option", { value: a, selected: (val || "auto") === a, text: a })));
    return el("div", { class: "prop-edit-box" }, sel);
  }
  if (spec.kind === "keyboardSound") {
    const sel = el("select", { class: "prop-input", onchange: (e) => set(e.target.value || null) },
      ...KEYBOARD_SOUNDS.map((k) => el("option", { value: k, selected: (val || "") === k, text: k || T.empty })));
    return el("div", { class: "prop-edit-box" }, sel);
  }
  if (spec.kind === "defaultRoleId") {
    const sel = el("select", { class: "prop-input", onchange: (e) => set(e.target.value || null) },
      el("option", { value: "", selected: !val, text: T.empty }),
      ...roles.map((r) => el("option", { value: r.id, selected: val === r.id, text: r.name })));
    return el("div", { class: "prop-edit-box" }, sel);
  }
  if (spec.kind === "colors") {
    const cur = (val && typeof val === "object") ? { ...val } : {};
    const updateSlot = (slot, hex) => {
      const next = { ...cur };
      if (hex) next[slot] = hex; else delete next[slot];
      set(Object.keys(next).length ? next : null);
    };
    return el("div", { class: "prop-edit-colors" },
      ...["skin", "hair", "shirt"].map((slot) =>
        el("div", { class: "prop-color-row" },
          el("span", { class: "sub", text: T.colorSlot[slot] }),
          el("input", { type: "color", value: /^#[0-9a-fA-F]{6}$/.test(cur[slot] || "") ? cur[slot] : "#888888",
            oninput: (e) => updateSlot(slot, e.target.value) }),
          el("input", { type: "text", class: "prop-input sm", placeholder: "#rrggbb", value: cur[slot] || "",
            oninput: (e) => updateSlot(slot, e.target.value.trim()) }),
          cur[slot] && el("button", { type: "button", class: "b sm", text: "×", onclick: () => updateSlot(slot, "") }))));
  }
  if (spec.kind === "defaultAgent") {
    const cur = (val && typeof val === "object") ? { ...val } : { cli: "", model: "", effort: "" };
    const commit = (patch) => {
      const next = { ...cur, ...patch };
      if (!next.cli) set(null);
      else {
        const clean = { cli: next.cli };
        if (next.model && next.model.trim()) clean.model = next.model.trim();
        if (next.effort) clean.effort = next.effort;
        set(clean);
      }
    };
    return el("div", { class: "prop-edit-agent" },
      el("select", { class: "prop-input", onchange: (e) => commit({ cli: e.target.value }) },
        ...CLIS.map((c) => el("option", { value: c, selected: (cur.cli || "") === c, text: c || T.empty }))),
      el("input", { type: "text", class: "prop-input", placeholder: T.agentModel, value: cur.model || "",
        oninput: (e) => commit({ model: e.target.value }) }),
      el("select", { class: "prop-input", onchange: (e) => commit({ effort: e.target.value }) },
        ...EFFORTS.map((ef) => el("option", { value: ef, selected: (cur.effort || "") === ef, text: ef || T.defaultVal }))));
  }
  // text
  const inp = el("input", { type: "text", class: "prop-input", value: val == null ? "" : String(val),
    oninput: (e) => set(e.target.value) });
  return el("div", { class: "prop-edit-box" }, inp,
    spec.nullable && el("button", { type: "button", class: "b sm", text: T.clearVal, onclick: () => { set(null); inp.value = ""; } }));
}

async function applyProposal(p) {
  const d = draftOf(p);
  if (d.busy || isView()) return;
  const fieldSelections = {};
  const editedValues = {};
  for (const k of proposedKeys(p)) {
    const on = Boolean(d.fields[k]) && !isLockedField(k);
    fieldSelections[k] = on;
    if (on) editedValues[k] = d.edited[k];
  }
  const imageSelections = {};
  for (const img of p.images || []) {
    imageSelections[img.kind] = img.state === "ready" && Boolean(d.images[img.kind]);
  }
  d.busy = true;
  rerenderCard(p);
  try {
    await api(`/proposals/${encodeURIComponent(p.id)}/apply`, {
      method: "POST",
      body: { fieldSelections, editedValues, imageSelections },
    });
    drafts.delete(p.id);
    toast(T.applied);
    rev = null;
    D.invalidateChars();
    await refresh();
    D.refreshNow();
  } catch (e) {
    toast(errOf(e));
  } finally {
    d.busy = false;
    if (drafts.has(p.id)) rerenderCard(p);
  }
}

async function rejectProposal(p) {
  const d = draftOf(p);
  if (d.busy || isView()) return;
  d.busy = true;
  rerenderCard(p);
  try {
    await api(`/proposals/${encodeURIComponent(p.id)}/reject`, { method: "POST" });
    drafts.delete(p.id);
    toast(T.rejected);
    rev = null;
    D.invalidateChars();
    await refresh();
    D.refreshNow();
  } catch (e) {
    toast(errOf(e));
  } finally {
    d.busy = false;
    if (drafts.has(p.id)) rerenderCard(p);
  }
}

function rerenderCard(p) {
  const elOld = document.querySelector(`.prop-card[data-proposal-id="${CSS.escape(p.id)}"]`);
  if (elOld) elOld.replaceWith(renderCard(p));
}

function renderCard(p) {
  const d = draftOf(p);
  const keys = proposedKeys(p);
  const readyImages = (p.images || []).filter((img) => img.state === "ready");
  const viewOnly = isView();
  const hasLockedWork = !viewOnly && !isFull() && keys.some(isWorkField);

  const selectableKeys = keys.filter((k) => !isLockedField(k));
  const selectedFieldCount = selectableKeys.filter((k) => d.fields[k]).length;
  const selectedImageCount = viewOnly ? 0 : readyImages.filter((img) => d.images[img.kind]).length;
  const selectedTotal = selectedFieldCount + selectedImageCount;
  const selectableTotal = selectableKeys.length + (viewOnly ? 0 : readyImages.length);

  const nameVal = "name" in d.edited ? d.edited.name : (p.fields && p.fields.name);
  const newNameMissing = p.kind === "new" && (!d.fields.name || !String(nameVal || "").trim());

  const title = p.kind === "new" ? T.newTitle : T.selfTitle;
  const subject = p.kind === "new"
    ? (p.fields && p.fields.name ? p.fields.name : p.proposerName || "")
    : (p.proposerName || "");

  const toggleAll = (on) => {
    for (const k of selectableKeys) d.fields[k] = on;
    for (const img of readyImages) d.images[img.kind] = on;
    rerenderCard(p);
  };

  const sectionEls = [];
  for (const sec of SECTIONS) {
    const specs = FIELD_SPECS.filter((s) => s.section === sec && keys.includes(s.key));
    if (!specs.length) continue;
    const rows = specs.map((spec) => {
      const k = spec.key;
      const locked = isLockedField(k);
      const checked = !locked && Boolean(d.fields[k]);
      const proposed = p.fields[k];
      const currentVal = p.current ? p.current[k] : undefined;
      const editedVal = d.edited[k];
      const isModified = !valsEqual(k, proposed, editedVal);
      const editing = !locked && Boolean(d.editing[k]);

      const diffEl = p.kind === "self"
        ? el("div", { class: "prop-diff" },
            renderValueBadge(k, currentVal, false),
            el("span", { class: "prop-arrow", text: "→" }),
            renderValueBadge(k, editedVal, true))
        : el("div", { class: "prop-diff" }, renderValueBadge(k, editedVal, true));

      return el("div", {
        class: "prop-row" + (!checked ? " unchecked" : "") + (locked && !viewOnly ? " locked" : ""),
        "data-field": k,
      },
        el("div", { class: "prop-row-top" },
          el("label", { class: "prop-check" },
            el("input", {
              type: "checkbox",
              checked,
              disabled: locked || d.busy,
              onchange: (e) => { d.fields[k] = e.target.checked; rerenderCard(p); },
            }),
            el("span", { class: "prop-fname", text: T.fields[k] || k })),
          el("div", { class: "prop-row-tags" },
            locked && !viewOnly && el("span", { class: "chip off", text: T.fullRequired }),
            isModified && el("span", { class: "chip working", text: T.edited }),
            !locked && !d.busy && el("button", {
              type: "button",
              class: "b sm prop-edit-btn",
              text: editing ? T.doneEdit : T.edit,
              onclick: () => { d.editing[k] = !d.editing[k]; rerenderCard(p); },
            }),
            !locked && isModified && !d.busy && el("button", {
              type: "button",
              class: "b sm",
              text: T.reset,
              onclick: () => { d.edited[k] = cloneVal(proposed); rerenderCard(p); },
            }))),
        diffEl,
        editing && renderInlineEditor(p, spec, d, () => {
          // 입력 중에는 포커스를 잃지 않도록 전체 카드 대신 diff와 적용 버튼만 갱신한다.
          const card = document.querySelector(`.prop-card[data-proposal-id="${CSS.escape(p.id)}"]`);
          if (!card) return;
          const row = card.querySelector(`.prop-row[data-field="${k}"]`);
          const oldDiff = row && row.querySelector(".prop-diff");
          if (oldDiff) {
            const nextDiff = p.kind === "self"
              ? el("div", { class: "prop-diff" },
                  renderValueBadge(k, currentVal, false),
                  el("span", { class: "prop-arrow", text: "→" }),
                  renderValueBadge(k, d.edited[k], true))
              : el("div", { class: "prop-diff" }, renderValueBadge(k, d.edited[k], true));
            oldDiff.replaceWith(nextDiff);
          }
          if (p.kind === "new" && k === "name") {
            const applyBtn = card.querySelector(".prop-apply-btn");
            if (applyBtn) applyBtn.disabled = d.busy || selectedTotal === 0 || !d.fields.name || !String(d.edited.name || "").trim();
          }
        }));
    });
    sectionEls.push(el("div", { class: "prop-sec" },
      el("div", { class: "prop-sec-h", text: T.sections[sec] }),
      ...rows));
  }

  // 이미지 영역
  let imagesEl = null;
  if (p.images && p.images.length) {
    const imgRows = p.images.map((img) => {
      const ready = img.state === "ready";
      const checked = ready && !viewOnly && Boolean(d.images[img.kind]);
      const srcFn = T.imageSource[img.source] || (() => img.source || "");
      const imgUrl = `/api/proposals/${encodeURIComponent(p.id)}/image/${encodeURIComponent(img.kind)}?v=${img.updatedAt || 0}`;
      const curUrl = p.kind === "self"
        ? `/api/proposals/${encodeURIComponent(p.id)}/current-image/${encodeURIComponent(img.kind)}`
        : null;
      const hasCur = p.kind === "self" && p.current && (
        (img.kind === "portrait" && p.current.portraitUpdatedAt) ||
        (img.kind === "sprite" && p.current.spriteUpdatedAt) ||
        (img.kind === "minimi" && p.current.minimiUpdatedAt)
      );
      return el("div", { class: "prop-img-row" + (!checked ? " unchecked" : ""), "data-image-kind": img.kind },
        el("div", { class: "prop-row-top" },
          el("label", { class: "prop-check" },
            el("input", {
              type: "checkbox",
              checked,
              disabled: !ready || viewOnly || d.busy,
              onchange: (e) => { d.images[img.kind] = e.target.checked; rerenderCard(p); },
            }),
            el("span", { class: "prop-fname", text: T.imageKind[img.kind] || img.kind })),
          el("div", { class: "prop-row-tags" },
            el("span", { class: "chip " + (ready ? "idle" : img.state === "failed" ? "bad" : "working"), text: T.imageState[img.state] || img.state }),
            el("span", { class: "sub", text: srcFn(img.sourceName) }))),
        img.state === "failed" && img.error && el("div", { class: "note bad", text: img.error }),
        ready && el("div", { class: "prop-img-pair" },
          hasCur && curUrl && el("figure", { class: "prop-img-fig" },
            el("figcaption", { class: "sub", text: T.currentImg }),
            el("img", { class: "prop-img", src: curUrl, alt: T.currentImg, loading: "lazy" })),
          el("figure", { class: "prop-img-fig" },
            el("figcaption", { class: "sub", text: T.proposedImg }),
            el("img", { class: "prop-img", src: imgUrl, alt: T.proposedImg, loading: "lazy" }))));
    });
    imagesEl = el("div", { class: "prop-sec" },
      el("div", { class: "prop-sec-h", text: T.imagesTitle }),
      ...imgRows);
  }

  const rejectBtn = confirmBtn(T.reject, () => rejectProposal(p), "b danger prop-reject-btn");
  rejectBtn.dataset.action = "reject";
  rejectBtn.disabled = d.busy;

  const actions = viewOnly
    ? el("div", { class: "note", text: T.viewOnly })
    : el("div", { class: "prop-actions" },
        newNameMissing && el("div", { class: "note bad", text: T.nameRequired }),
        el("div", { class: "btns" },
          el("button", {
            type: "button",
            class: "b primary prop-apply-btn",
            disabled: d.busy || selectedTotal === 0 || newNameMissing,
            text: d.busy ? T.applying : T.apply(selectedTotal),
            onclick: () => applyProposal(p),
          }),
          rejectBtn));

  return el("div", { class: "card prop-card", "data-proposal-id": p.id, "data-proposal-kind": p.kind },
    el("div", { class: "prop-head" },
      el("span", { class: "chip proposal", text: title }),
      subject && el("b", { class: "prop-subject", text: subject }),
      p.sourceMachine && el("span", { class: "chip cli", text: T.fromMachine(p.sourceMachine) }),
      p.createdAt && el("span", { class: "sub prop-time", text: fmtTime(p.createdAt) })),
    p.note && el("div", { class: "prop-note", text: p.note }),
    p.kind === "new" && el("div", { class: "note", text: T.newHint }),
    hasLockedWork && el("div", { class: "note prop-lock-note", text: T.fullHint }),
    !viewOnly && selectableTotal > 1 && el("div", { class: "prop-bulk" },
      el("button", { type: "button", class: "b sm", disabled: d.busy, text: T.selectAll, onclick: () => toggleAll(true) }),
      el("button", { type: "button", class: "b sm", disabled: d.busy, text: T.clearAll, onclick: () => toggleAll(false) })),
    ...sectionEls,
    imagesEl,
    actions);
}

function forChar(c) {
  if (!c || c.remote || !enabled) return [];
  if (c.office) return proposals.filter((p) => !p.proposerAgentId && p.kind === "new" && !p.sourceMachine);
  return proposals.filter((p) => p.proposerAgentId === c.agentId && !p.sourceMachine);
}

function looseProposals() {
  if (!enabled) return [];
  const localIds = new Set((D.getChars() || []).map((c) => c.agentId));
  return proposals.filter((p) => p.sourceMachine || (p.proposerAgentId && !localIds.has(p.proposerAgentId)));
}

function listKey(list) {
  return JSON.stringify([levelOf(), list.map((p) => [p.id, p.updatedAt, (p.images || []).map((i) => [i.kind, i.state, i.updatedAt])])]);
}

function render(c) {
  const list = forChar(c);
  const box = el("div", { id: "proposals", "data-key": listKey(list) });
  if (!list.length) { box.hidden = true; return box; }
  for (const p of list) box.append(renderCard(p));
  return box;
}

function renderLoose() {
  const list = looseProposals();
  const box = el("div", { id: "proposals-loose", "data-key": listKey(list) });
  if (!list.length) { box.hidden = true; return box; }
  for (const p of list) box.append(renderCard(p));
  return box;
}

function editingInside(box) {
  const a = document.activeElement;
  return Boolean(box && a && box.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
}

function updateDom() {
  const box = document.getElementById("proposals");
  if (box && D.view.tab === "chars" && D.view.agent && !editingInside(box)) {
    const c = D.view.agent === "__office_agent__" ? { office: true } : D.charOf(D.view.agent);
    const next = render(c);
    if (next.dataset.key !== box.dataset.key) box.replaceWith(next);
  }
  const loose = document.getElementById("proposals-loose");
  if (loose && D.view.tab === "chars" && !D.view.agent && !editingInside(loose)) {
    const next = renderLoose();
    if (next.dataset.key !== loose.dataset.key) loose.replaceWith(next);
  }
}

async function refresh() {
  try {
    const q = rev ? `?rev=${encodeURIComponent(rev)}` : "";
    const d = await api(`/proposals${q}`);
    if (d && d.same) {
      updateDom();
      return false;
    }
    rev = (d && d.rev) || null;
    enabled = d ? d.enabled !== false : true;
    proposals = (d && d.proposals) || [];
    roles = (d && d.roles) || [];
    workFields = (d && Array.isArray(d.workSettingFields) && d.workSettingFields.length) ? d.workSettingFields : [...DEFAULT_WORK_FIELDS];
    // 사라진 제안 draft 정리
    const liveIds = new Set(proposals.map((p) => p.id));
    for (const id of [...drafts.keys()]) if (!liveIds.has(id)) drafts.delete(id);
    updateDom();
    return true;
  } catch (_) {
    return false;
  }
}

window.Dash.proposals = {
  refresh,
  render,
  renderLoose,
  update: updateDom,
  countFor: (c) => forChar(c).length,
};
})();

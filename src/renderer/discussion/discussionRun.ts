// 토의 실행기. 사회자 주도로 한 토의를 진행한다. 루프와 진행 상태(`Discussion.run`)는 여기만 쥔다.
//
// - 첫 라운드(opening)는 토론자 전원에게 동시에 차례를 주고, 전원 발언을 받은 뒤 한꺼번에 공개한다.
// - 그다음은 사회자 차례(moderator)다. 사회자는 구조화된 지시(JSON 하나)를 낸다:
//   next = 토론자를 순서대로 지목(speakers 단계, 지목 한 번이 한 라운드), ask_user = 사람에게 질문(waiting_user),
//   wrap = 정리(wrap_up). 지시도 발언과 같은 경로(Claude·Codex는 마지막 응답, 나머지는 `office-discuss say`)로 받는다.
// - 참가자 세션은 이어지므로 차례마다 그 세션이 아직 못 본 기록(델타)만 전한다. 세션을 다시 열면 처음부터 전한다.
// - 차례를 받을 참가자의 세션은 그때 연다(첫 프롬프트에 차례를 싣는다). 사회자는 첫 라운드가 끝난 뒤 열린다.
// - 턴 종료는 관찰 훅의 턴 단계(idle, 보낸 뒤 신호)로 안다. 발언이 없거나 지시를 못 읽으면 한 번 재촉하고, 또 그러면 멈춘다.
// - 쓰다 만 사람 입력이 있으면 차례를 넣지 않고 멈춘다(자동 진행과 같은 `work-send-human-input`).
// - 토의 세션은 앱 재시작 때 버려진다. 재시작하면 진행 중이던 토의는 멈춤(restarted)이 되고, 계속하면 세션을 다시 연다.
// - 안전장치: 라운드·진행 시간·비용 상한에 닿으면 하던 차례를 버리고 사회자에게 정리 차례 하나(forced wrap_up)를 준다.
//   그 차례는 재촉하지 않고, 유예(WRAP_GRACE_MS) 안에 끝나지 않으면 요약 없이 끝낸다. 진행 시간은 진행 중·정리 중에만 흐른다.
//   사용량 대기가 켜져 있으면 차례를 넣기 전마다 그 참가자의 구독을 예측해, 모자라면 한도 창 리셋까지 기다렸다가 스스로 이어 간다.
// - 마무리: 정리 지시(wrap)의 칸으로 결정 메모를 써 앱 데이터에 저장하고(discussionMemo.ts), 토의 탭을 모두 닫고 OS 알림을 보낸 뒤
//   결론 확인(review)으로 둔다. 사람이 확인하면 끝남(finished)이다. 사람이 도중에 끝내면 메모 없이 바로 끝남이다.
// - 사람 토론자(`Discussion.human`, 참가자 id `human`)는 세션이 없다. 첫 라운드에 함께 내고, 그다음에는 사회자가 다른
//   토론자처럼 지목한다. 차례가 오면 알리고 앱·웹 상태판에서 받은 발언(또는 넘기기)을 기록에 넣는다. AI 차례가 다 끝나고
//   사람 차례만 남으면 사람 대기(waiting_user)로 두어 진행 시간이 흐르지 않는다.
// - 머신 연동 호스트면 다른 머신 캐릭터(`기기id:캐릭터id`)도 참가자가 된다. 진행·메모는 여기서 하고, 그 참가자 세션만
//   그 머신에서 연다(`remoteDiscussion.ts`). 그 머신이 끊기면 그 차례에서 멈추고(link-offline) 다시 붙으면 스스로 이어
//   간다. 원격 참가자는 이 머신 구독 사용량 대기에 넣지 않고, 턴 토큰은 그 머신에서 받아 비용 누계에 더한다.
import type {
  AgentProfile, Discussion, DiscussionLimitReason, DiscussionPauseReason, DiscussionRun, DiscussionTurn, DiscussionUsageWait,
  DiscussionUtterance, TurnUsageEvent,
} from "@shared/types";
import { HUMAN_PARTICIPANT_ID, discussionProblem, discussionSessionAgentId, parseDiscussionSessionAgentId, turnUsageEndsTurn } from "@shared/types";
import { currentLocale, i18n, t } from "../i18n";
import { tauriApi } from "../ipc/tauriApi";
import { maybeSendOsNotification } from "../ipc/osNotify";
import { useAppStore } from "../store/appStore";
import { useRemoteFloors } from "../link/remoteFloors";
import { useDiscussionStore } from "./discussionStore";
import {
  applyDiscussionTurn, closeDiscussionSession, closeDiscussionSessions, collectDiscussionUtterance, liveDiscussionSessions, openDiscussionSession, sendDiscussionTurn,
  useDiscussionSessionStore,
} from "./discussionSessionStore";
import { useRoleStore } from "./roleStore";
import { cleanDiscussionText, discussionElapsedMs, discussionTicking, humanTurnOf, isActiveDiscussion, validDiscussionCwd } from "./discussionModel";
import { isLiveStatus as isLive } from "../terminal/sideTabs";
import { tokensCost } from "../usage/usageForecast";
import { assessTurn, refreshUsage, workerProvider } from "../usage/usageForecastStore";
import { composeDecisionMemo, parseWrapMemo, wrapMemoEmpty, type MemoInput, type WrapMemo } from "./discussionMemo";
import { isHumanParticipantId, isRemoteParticipantId, memberLabel, participantName, remoteParticipant } from "./participants";
import {
  closeRemoteDiscussionSession, closeRemoteDiscussionSessions, collectRemoteDiscussionUtterance, installRemoteDiscussionPolling,
  liveRemoteDiscussionSessions, openRemoteDiscussionSession, remoteDiscussionSession, remoteMachineName, remoteParticipantOnline,
  sendRemoteDiscussionTurn, useRemoteDiscussionStore, type RemoteDiscussionSession,
} from "./remoteDiscussion";
import type { DiscussionSession } from "./discussionSessionStore";

/**
 * 정리 지시 형식. summary(결론)만 꼭 있어야 하고 나머지 칸은 결정 메모의 절이 된다. ideas는 아이디어 발산 토의에서
 * 나온 안을 주제별로 묶은 것이다.
 */
export const WRAP_FORMAT =
  '{"action":"wrap","summary":"<conclusion>","reasons":["<why>"],"rejected":[{"option":"<alternative>","reason":"<why not>"}],'
  + '"open_issues":["<unresolved point>"],"user_checks":["<what the person must confirm>"],"ideas":[{"group":"<theme>","items":["<idea>"]}]}';
/** 사회자 지시 형식. 키는 언어와 무관하게 고정이다. */
export const MODERATOR_FORMAT = [
  '{"action":"next","speakers":[{"id":"<debater id>","question":"<question for them>"}]}',
  '{"action":"ask_user","question":"<question for the person>"}',
  WRAP_FORMAT,
].join("\n");

/** 사람 답 상한(문자). */
const MAX_ANSWER_CHARS = 32_000;
/** 강제 정리 차례의 유예(진행 시간 기준). 넘기면 요약 없이 끝낸다. 정리가 상한을 크게 넘기지 않게 한다. */
export const WRAP_GRACE_MS = 5 * 60_000;

// ── 사회자 지시 ────────────────────────────────────────────────────────

export type ModeratorDirective =
  | { action: "next"; speakers: { agentId: string; question: string }[] }
  | { action: "ask_user"; question: string }
  | { action: "wrap"; summary: string; memo?: WrapMemo };
/** 지시를 못 읽은 이유. 사회자에게 다시 낼 때 알려 준다(`discussion:run.problems.*`). */
export type DirectiveProblem =
  | "no-json" | "bad-action" | "no-speakers" | "unknown-speaker" | "moderator-speaker" | "duplicate-speaker"
  | "empty-question" | "empty-summary";

/** 문자열 안의 날 줄바꿈·탭을 이스케이프한다. 긴 정리 요약을 여러 줄로 쓴 JSON도 읽게 한다. */
function escapeRawControls(raw: string): string {
  let out = "", inString = false, escaped = false;
  for (const ch of raw) {
    if (!inString) { if (ch === '"') inString = true; out += ch; continue; }
    if (escaped) { escaped = false; out += ch; continue; }
    if (ch === "\\") escaped = true;
    else if (ch === '"') inString = false;
    out += ch === "\n" ? "\\n" : ch === "\r" ? "\\r" : ch === "\t" ? "\\t" : ch;
  }
  return out;
}

function jsonObjects(text: string): unknown[] {
  const candidates = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  candidates.push(text);
  const out: unknown[] = [];
  for (const raw of candidates) {
    const start = raw.indexOf("{"), end = raw.lastIndexOf("}");
    if (start < 0 || end <= start) continue;
    const slice = raw.slice(start, end + 1);
    try { out.push(JSON.parse(slice)); continue; } catch { /* 날 줄바꿈을 고쳐 다시 */ }
    try { out.push(JSON.parse(escapeRawControls(slice))); } catch { /* 다음 후보 */ }
  }
  return out;
}
const str = (v: unknown) => (typeof v === "string" ? cleanDiscussionText(v).trim() : "");

/**
 * 사회자 발언에서 지시를 뽑는다. 산문 안이나 코드 블록 안의 JSON 객체 하나를 읽는다(마지막 응답 경로는
 * 답변 전체가 오므로). 지목은 토론자 id로 받고, id가 아니면 팀원 이름이 하나로 맞을 때만 받는다.
 */
export function parseModeratorDirective(
  text: string,
  d: Pick<Discussion, "participants" | "moderatorAgentId" | "human">,
  names: Readonly<Record<string, string>> = {},
): { directive: ModeratorDirective } | { problem: DirectiveProblem } {
  const object = jsonObjects(text).find((v): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v) && "action" in v);
  if (!object) return { problem: "no-json" };
  const action = str(object.action).toLowerCase();
  if (action === "ask_user") {
    const question = str(object.question);
    return question ? { directive: { action, question } } : { problem: "empty-question" };
  }
  if (action === "wrap") {
    const summary = str(object.summary);
    if (!summary) return { problem: "empty-summary" };
    const memo = parseWrapMemo(object);
    return { directive: { action, summary, ...(wrapMemoEmpty(memo) ? {} : { memo }) } };
  }
  if (action !== "next") return { problem: "bad-action" };
  const list = Array.isArray(object.speakers) ? object.speakers : [];
  if (!list.length) return { problem: "no-speakers" };
  // 사람 토론자도 지목할 수 있다(id `human` 또는 그 이름).
  const ids = [...d.participants.map((p) => p.agentId), ...(d.human ? [HUMAN_PARTICIPANT_ID] : [])];
  const debaters = ids.filter((id) => id !== d.moderatorAgentId);
  const byName = (name: string) => {
    const key = name.replace(/^@/, "").trim().toLowerCase();
    const nameOf = (id: string) => (id === HUMAN_PARTICIPANT_ID ? d.human?.name : names[id]) ?? "";
    const hits = ids.filter((id) => nameOf(id).trim().toLowerCase() === key);
    return hits.length === 1 ? hits[0] : undefined;
  };
  const speakers: { agentId: string; question: string }[] = [];
  for (const item of list) {
    const entry = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const ref = str(entry.id) || str(entry.agentId) || str(entry.name) || str(item);
    const agentId = ids.includes(ref) ? ref : byName(ref);
    if (!agentId) return { problem: "unknown-speaker" };
    if (agentId === d.moderatorAgentId || !debaters.includes(agentId)) return { problem: "moderator-speaker" };
    if (speakers.some((s) => s.agentId === agentId)) return { problem: "duplicate-speaker" };
    const question = str(entry.question);
    if (!question) return { problem: "empty-question" };
    speakers.push({ agentId, question });
  }
  return { directive: { action: "next", speakers } };
}

// ── 차례 지시 ──────────────────────────────────────────────────────────
//
// 모델에 가는 글(차례 지시·기록 머리말·이름표·지시 문제·상한 사유)은 첫 프롬프트(Rust `build_briefing`)와 같은
// 언어로 쓴다. 첫 프롬프트는 ko·en만 있으므로 화면 언어가 한국어면 ko, 아니면 en이다(`promptProfiles.ts`의 en
// 폴백과 같은 판단). 그 언어를 열기 요청(`lang`)에 실어 Rust도 같은 값을 쓴다. 화면(알림·멈춤 사유·기록)은 화면 언어 그대로다.

export type DiscussionPromptLang = "ko" | "en";
export function discussionPromptLang(locale = currentLocale()): DiscussionPromptLang {
  return locale.toLowerCase().split(/[-_.]/)[0] === "ko" ? "ko" : "en";
}
type Translate = (key: string, options?: Record<string, unknown>) => string;
function promptT(): Translate {
  const fixed = i18n.getFixedT(discussionPromptLang());
  return (key, options) => fixed(key, options);
}

/**
 * 차례 하나(기록 + 지시)의 UTF-8 상한. 보내기(`work_prompt`)의 256KB보다 작게 잡아, 새 세션의 첫 프롬프트에서도
 * Rust가 역할 카드·규칙·맥락을 붙일 자리를 남긴다(넘치면 Rust가 맥락을 줄인다).
 */
export const TURN_BUDGET_BYTES = 192 * 1024;
/** 고르게 줄일 때 발언 하나에 남기는 최소 바이트. 이것으로도 넘치면 오래된 기록부터 뺀다. */
const MIN_ENTRY_BYTES = 2 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const bytes = (text: string) => encoder.encode(text).length;
const ELLIPSIS = "…";
/** 끝에서 `max`바이트 안쪽만 남긴다(UTF-8 경계, 앞에 `…`). 결과는 `max`바이트를 넘지 않는다. */
function keepTailBytes(text: string, max: number): string {
  const raw = encoder.encode(text);
  if (raw.length <= max) return text;
  let start = raw.length - Math.max(0, max - bytes(ELLIPSIS));
  while (start < raw.length && (raw[start] & 0xc0) === 0x80) start += 1;
  return ELLIPSIS + decoder.decode(raw.subarray(start));
}

function memberName(agentId: string | undefined, tr: Translate = t): string {
  return participantName(agentId) || tr("discussion:board.missingAgent");
}
/** 토의 안 화자 이름(사람 토론자면 그 토의에 적은 이름). */
function nameIn(d: Discussion, agentId: string | undefined, tr: Translate = t): string {
  return memberLabel(d, agentId, (id) => memberName(id, tr));
}
function roleName(d: Discussion, agentId: string): string | undefined {
  const roleId = isHumanParticipantId(agentId) ? d.human?.roleId : d.participants.find((p) => p.agentId === agentId)?.roleId;
  return roleId ? useRoleStore.getState().roles.find((r) => r.id === roleId)?.name.trim() || undefined : undefined;
}
function names(d: Discussion): Record<string, string> {
  return Object.fromEntries(d.participants.map((p) => [p.agentId, memberName(p.agentId)]));
}
/** 모델에 가는 기록 머리말의 화자. 사람 토론자는 사람임을 밝힌다. */
function promptSpeaker(d: Discussion, agentId: string | undefined, tr: Translate): string {
  return isHumanParticipantId(agentId) ? tr("discussion:run.label.human", { name: nameIn(d, agentId, tr) }) : memberName(agentId, tr);
}

function entryLabel(d: Discussion, e: DiscussionUtterance, tr: Translate): string {
  if (e.kind === "answer") return tr("discussion:run.label.answer");
  if (e.kind === "notice") return tr("discussion:run.label.notice");
  const name = promptSpeaker(d, e.agentId, tr);
  if (e.kind === "question") return tr("discussion:run.label.question", { name });
  if (e.kind === "moderator") return tr("discussion:run.label.moderator", { name });
  const role = e.agentId ? roleName(d, e.agentId) : undefined;
  return role ? `${name} · ${role}` : name;
}

/** 이 세션이 아직 못 본 기록. 같은 세션이면 자기 발언은 뺀다. 새 세션이면 처음부터 다 전한다. */
export function deltaEntries(d: Discussion, agentId: string, sessionId: string | undefined): DiscussionUtterance[] {
  const seen = d.run?.seen[agentId];
  const same = !!sessionId && seen?.sessionId === sessionId;
  return d.transcript.slice(same ? seen.count : 0).filter((e) => !same || e.agentId !== agentId);
}

/**
 * 기록을 `budget`바이트 안에 담는다. 넘치면 먼저 긴 발언을 고르게 줄이고(끝부분을 남긴다 — 결론은 끝에 있다),
 * 발언마다 최소분만 남겨도 넘치면 오래된 기록부터 뺀다. 한 라운드의 발언이 한 사람 몫으로 사라지지 않게 한다.
 */
function fitEntries(head: string, blocks: { label: string; text: string }[], budget: number, tr: Translate): string {
  const SEP = "\n\n";
  const render = (b: { label: string; text: string }, cap = Infinity) =>
    `#### ${b.label}${SEP}${cap === Infinity ? b.text : keepTailBytes(b.text, cap)}`;
  const full = [head, ...blocks.map((b) => render(b))].join(SEP);
  if (bytes(full) <= budget) return full;
  // 크기는 한 번만 재고 탐색은 산술로 한다. 줄인 발언은 상한을 넘지 않으므로 이 셈은 실제 크기 이상이다.
  const sep = bytes(SEP);
  const sizes = blocks.map((b) => ({ head: bytes(`#### ${b.label}`) + sep, body: bytes(b.text) }));
  const trimmed = tr("discussion:run.prompt.trimmed");
  const notes = (omitted: number) => (omitted ? [tr("discussion:run.prompt.omitted", { count: omitted }), trimmed] : [trimmed]);
  const fixed = (omitted: number) => [head, ...notes(omitted)].reduce((n, x) => n + bytes(x) + sep, 0);
  const sizeAt = (from: number, cap: number) => {
    let n = fixed(from);
    for (let i = from; i < sizes.length; i++) n += sizes[i].head + Math.min(sizes[i].body, cap) + sep;
    return n - sep;
  };
  // 최소분으로도 넘치면 오래된 것부터 뺀다(가장 최근 하나는 남긴다).
  let from = 0;
  while (from < blocks.length - 1 && sizeAt(from, MIN_ENTRY_BYTES) > budget) from += 1;
  // 넘지 않는 가장 큰 발언당 상한을 찾는다.
  let lo = 0, hi = Math.max(...sizes.slice(from).map((x) => x.body));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (sizeAt(from, mid) <= budget) lo = mid; else hi = mid - 1;
  }
  return [head, ...notes(from), ...blocks.slice(from).map((b) => render(b, lo))].join(SEP);
}

export function deltaText(d: Discussion, agentId: string, sessionId: string | undefined, budget = TURN_BUDGET_BYTES, tr: Translate = promptT()): string {
  const entries = deltaEntries(d, agentId, sessionId);
  const fresh = !sessionId || d.run?.seen[agentId]?.sessionId !== sessionId;
  if (!entries.length) return fresh ? "" : tr("discussion:run.prompt.noNew");
  const head = tr(fresh ? "discussion:run.prompt.allHeader" : "discussion:run.prompt.newHeader");
  const blocks = entries.map((e) => ({ label: `${entryLabel(d, e, tr)} (R${e.round})`, text: e.text.trim() }));
  return fitEntries(head, blocks, budget, tr);
}

function roster(d: Discussion, tr: Translate): string {
  const lines = d.participants.filter((p) => p.agentId !== d.moderatorAgentId).map((p) => {
    const role = roleName(d, p.agentId);
    return `- ${memberName(p.agentId, tr)}${role ? ` (${role})` : ""}: \`${p.agentId}\``;
  });
  if (d.human) {
    const role = roleName(d, HUMAN_PARTICIPANT_ID);
    lines.push(tr("discussion:run.prompt.rosterHuman", { name: nameIn(d, HUMAN_PARTICIPANT_ID, tr), role: role ? ` (${role})` : "", id: HUMAN_PARTICIPANT_ID }));
  }
  return lines.join("\n");
}

/** 차례 하나의 지시. 앞에 델타, 뒤에 이번 차례에 할 일. 지시는 자르지 않고 남는 만큼만 기록을 싣는다. */
export function turnText(d: Discussion, turn: DiscussionTurn, sessionId: string | undefined): string {
  const run = d.run!;
  const tr = promptT();
  let instruction: string;
  if (run.phase === "opening") instruction = tr("discussion:run.prompt.opening");
  else if (run.phase === "speakers") instruction = tr("discussion:run.prompt.speaker", { question: turn.question ?? "" });
  else if (run.phase === "wrap_up") instruction = tr("discussion:run.prompt.forcedWrap", { reason: limitText(d, run.forced ?? "rounds", tr), format: WRAP_FORMAT });
  else instruction = tr("discussion:run.prompt.moderator", { round: d.round, max: d.limits.maxRounds, format: MODERATOR_FORMAT, roster: roster(d, tr) });
  const budget = Math.max(0, TURN_BUDGET_BYTES - bytes(instruction) - 2);
  return [deltaText(d, turn.agentId, sessionId, budget, tr), instruction].filter(Boolean).join("\n\n");
}

// ── 상태 쓰기 ──────────────────────────────────────────────────────────

function find(id: string): Discussion | undefined { return useDiscussionStore.getState().discussions.find((d) => d.id === id); }
function running(id: string): Discussion | undefined {
  const d = find(id);
  return d?.run && (d.state === "running" || d.state === "wrapping_up") ? d : undefined;
}
/**
 * 최신 토의를 읽어 고친다. 없으면 아무것도 하지 않는다. 진행 시간 시계도 여기서 맞춘다: 진행 중·정리 중으로
 * 들어가면 구간을 열고, 나가면 `clockAt`(기본 지금)에서 닫아 누계에 더한다.
 */
function update(id: string, change: (d: Discussion) => Discussion, clockAt?: number, options?: { defer?: boolean }): Discussion | undefined {
  const d = find(id);
  if (!d) return undefined;
  const now = Date.now();
  let next = { ...change(d), updatedAt: now };
  const was = discussionTicking(d.state), is = discussionTicking(next.state);
  if (!was && is) next = { ...next, activeSince: now };
  else if (was && !is) {
    const since = d.activeSince ?? now;
    next = { ...next, activeMs: (next.activeMs ?? 0) + Math.max(0, (clockAt ?? now) - since), activeSince: undefined };
  }
  void useDiscussionStore.getState().commit(next, options);
  return next;
}
function updateRun(id: string, change: (run: DiscussionRun, d: Discussion) => DiscussionRun): void {
  update(id, (d) => (d.run ? { ...d, run: change(d.run, d) } : d));
}
function patchTurn(id: string, agentId: string, patch: Partial<DiscussionTurn>): void {
  updateRun(id, (run) => ({ ...run, turns: run.turns.map((turn) => (turn.agentId === agentId ? { ...turn, ...patch } : turn)) }));
}
function utterance(d: Discussion, kind: DiscussionUtterance["kind"], text: string, agentId?: string): DiscussionUtterance {
  return { at: Date.now(), round: d.round, kind, ...(agentId ? { agentId } : {}), text: cleanDiscussionText(text) };
}
function pause(id: string, reason: DiscussionPauseReason, detail?: string): void {
  update(id, (d) => (d.run ? { ...d, state: "paused", run: { ...d.run, pauseReason: reason, pauseDetail: detail, usageWait: undefined } } : d));
}
function errorCode(error: unknown): string { return error instanceof Error ? error.message : String(error); }

// ── 사람 조작 ──────────────────────────────────────────────────────────

/** 시작을 막는 이유. 없으면 undefined. 문구는 `discussion:run.blocked.*`. */
export function discussionStartBlockedReason(
  d: Discussion,
  all: readonly Discussion[],
  agents: Readonly<Record<string, AgentProfile>>,
  observerEnabled: boolean,
): string | undefined {
  if (d.state !== "ready") return "discussion-not-ready";
  if (discussionProblem(d) || !validDiscussionCwd(d.cwd)) return "discussion-invalid";
  if (all.some((other) => other.id !== d.id && isActiveDiscussion(other))) return "discussion-busy";
  if ([...liveDiscussionSessions(), ...liveRemoteDiscussionSessions()].some((s) => s.discussionId !== d.id)) return "discussion-busy";
  const remote = d.participants.filter((p) => isRemoteParticipantId(p.agentId));
  if (d.participants.some((p) => (isRemoteParticipantId(p.agentId) ? !remoteParticipant(p.agentId) : !agents[p.agentId]))) return "discussion-missing-member";
  if (d.participants.some((p) => !isRemoteParticipantId(p.agentId) && !discussionSessionAgentId(d.id, p.agentId))) return "discussion-invalid";
  if (remote.some((p) => !remoteParticipantOnline(p.agentId))) return "discussion-remote-offline";
  if (!observerEnabled) return "discussion-observer-off";
  return undefined;
}

export function startDiscussion(id: string): string | undefined {
  const d = find(id);
  if (!d) return "discussion-not-ready";
  const app = useAppStore.getState();
  const blocked = discussionStartBlockedReason(d, useDiscussionStore.getState().discussions, app.agents, app.appSettings.observerEnabled);
  if (blocked) return blocked;
  const debaters = d.participants.filter((p) => p.agentId !== d.moderatorAgentId).map((p) => p.agentId);
  // 사람 토론자도 첫 라운드에 함께 낸다(맨 뒤에 공개).
  const turns = [...debaters, ...(d.human ? [HUMAN_PARTICIPANT_ID] : [])].map((agentId) => ({ agentId }));
  const run: DiscussionRun = { phase: "opening", turns, seen: {} };
  update(id, (latest) => ({ ...latest, state: "running", round: 1, transcript: [], costUsd: 0, startedAt: Date.now(), endedAt: undefined, activeMs: 0, run }));
  kick(id);
  return undefined;
}

/** 멈춤. 돌고 있는 턴은 끝까지 두고, 다음 차례를 넣지 않는다. 사용량 대기 중이면 스스로 이어 가지 않게 바꾼다. */
export function pauseDiscussion(id: string): void {
  if (find(id)?.run?.pendingMemo) return;
  if (running(id) || find(id)?.run?.pauseReason === "usage-wait") pause(id, "user");
}

/**
 * 계속. 세션이 사라진 차례는 다시 보내고(세션을 새로 연다), 재촉도 다시 한 번 할 수 있게 한다.
 * 관찰 훅이 꺼져 있으면 턴 종료를 알 수 없어 이어 가지 않는다. 사람이 사용량 대기를 계속하면 다음 차례 하나는
 * 검사 없이 보낸다(`auto`는 대기가 풀려 스스로 이어 가는 것).
 */
export function resumeDiscussion(id: string, options: { auto?: boolean } = {}): string | undefined {
  const d = find(id);
  if (!d?.run || d.state !== "paused") return undefined;
  if (options.auto && d.run.pauseReason !== "usage-wait" && d.run.pauseReason !== "link-offline") return undefined;
  const usageOverride = d.run.pauseReason === "usage-wait" && !options.auto ? true : undefined;
  if (!useAppStore.getState().appSettings.observerEnabled) return "discussion-observer-off";
  const live = new Map([...liveDiscussionSessions(), ...liveRemoteDiscussionSessions()].filter((s) => s.discussionId === id).map((s) => [s.participantAgentId, s.sessionId]));
  update(id, (latest) => {
    const run = latest.run!;
    const turns = run.turns.map((turn) => {
      // 사람 차례는 세션이 없다. 그대로 두고 이어 가면 다시 사람을 기다린다.
      if (turn.text !== undefined || isHumanParticipantId(turn.agentId)) return turn;
      const alive = turn.sessionId && live.get(turn.agentId) === turn.sessionId;
      return alive ? { ...turn, nudged: undefined } : { agentId: turn.agentId, ...(turn.question ? { question: turn.question } : {}) };
    });
    return { ...latest, state: run.phase === "user" ? "waiting_user" : run.phase === "wrap_up" ? "wrapping_up" : "running", run: { ...run, turns, pauseReason: undefined, pauseDetail: undefined, usageWait: undefined, usageOverride } };
  });
  kick(id);
  return undefined;
}

/** 사회자 질문에 사람이 답한다. 답은 기록에 남고 다시 사회자 차례가 된다. */
export function answerDiscussion(id: string, text: string): boolean {
  const d = find(id);
  // 발언과 같은 상한(Rust `MAX_UTTERANCE_CHARS`). 기록 전체가 새 세션의 첫 프롬프트로 다시 들어간다.
  const answer = cleanDiscussionText(text).trim().slice(0, MAX_ANSWER_CHARS).trim();
  if (!d?.run || d.state !== "waiting_user" || d.run.phase !== "user" || !answer) return false;
  update(id, (latest) => ({
    ...latest, state: "running", transcript: [...latest.transcript, utterance(latest, "answer", answer)],
    run: { ...latest.run!, phase: "moderator", question: undefined, turns: [{ agentId: latest.moderatorAgentId }] },
  }));
  kick(id);
  return true;
}

/** 사람 토론자가 자기 차례에 발언한다. 차례가 아니거나 빈 글이면 false. */
export function speakDiscussion(id: string, text: string): boolean {
  const said = cleanDiscussionText(text).trim().slice(0, MAX_ANSWER_CHARS).trim();
  return !!said && submitHumanTurn(id, said);
}

/** 사람 토론자가 이번 차례를 넘긴다. 차례가 아니면 false. */
export function passDiscussion(id: string): boolean {
  return submitHumanTurn(id, "");
}

/**
 * 사람 차례를 채운다. 첫 라운드는 다른 토론자와 함께 공개하려고 차례에만 두고, 지목 단계는 바로 기록에 넣는다.
 * 넘기면(빈 글) 넘겼다는 알림을 남겨 다음 사람이 알게 한다.
 */
function submitHumanTurn(id: string, text: string): boolean {
  const d = find(id);
  if (!d?.run || !humanTurnOf(d)) return false;
  const now = Date.now();
  update(id, (x) => {
    const run = x.run!;
    const turns = run.turns.map((y) => (isHumanParticipantId(y.agentId) && y.text === undefined ? { ...y, sentAt: y.sentAt ?? now, text } : y));
    if (run.phase === "opening") return { ...x, state: "running", run: { ...run, turns } };
    return { ...x, state: "running", transcript: [...x.transcript, humanUtterance(x, "statement", text)], run: { ...run, turns } };
  });
  kick(id);
  return true;
}

/** 사람 토론자의 기록 한 줄. 넘겼으면 알림이다. */
function humanUtterance(d: Discussion, kind: "opening" | "statement", text: string): DiscussionUtterance {
  return text ? utterance(d, kind, text, HUMAN_PARTICIPANT_ID) : utterance(d, "notice", t("discussion:run.notice.humanPassed", { name: nameIn(d, HUMAN_PARTICIPANT_ID) }));
}

/** 사람 토론자에게 차례가 왔음을 한 번 알린다(차례가 온 시각을 남긴다). */
function offerHumanTurn(id: string): void {
  const d = find(id);
  const turn = d && humanTurnOf(d);
  if (!d || !turn || turn.sentAt !== undefined) return;
  patchTurn(id, HUMAN_PARTICIPANT_ID, { sentAt: Date.now() });
  void maybeSendOsNotification(
    t("discussion:run.notify.humanTurn", { topic: d.topic }),
    turn.question ?? t("discussion:run.notify.humanOpening"),
  );
}

/** 끝내기. 어느 단계에서든 토의를 끝남으로 바꾸고 참가자 세션을 모두 닫는다. 결정 메모는 쓰지 않는다. */
export async function endDiscussion(id: string): Promise<void> {
  const d = find(id);
  if (!d || d.run?.pendingMemo || !isActiveDiscussion(d)) return;
  await finish(id, "ended-by-user");
}

/** 사람이 결론(결정 메모)을 확인했다. 결론 확인에서 끝남으로. */
export function confirmDiscussion(id: string): boolean {
  if (find(id)?.state !== "review") return false;
  update(id, (d) => ({ ...d, state: "finished" }));
  return true;
}

/** 결정 메모 본문을 진행 상태에 보관한다. 앱을 다시 열어도 같은 본문을 저장할 수 있다. */
async function conclude(id: string, input: Omit<MemoInput, "forced">): Promise<void> {
  const d = running(id);
  if (!d?.run) return;
  const endedAt = Date.now();
  const activeMs = discussionElapsedMs(d, endedAt);
  const transcript = [...d.transcript];
  if (input.notice) transcript.push(utterance(d, "notice", input.notice));
  else if (input.summary && d.run.turns.length) transcript.push(utterance(d, "moderator", input.summary, d.moderatorAgentId));
  const pendingMemo = composeDecisionMemo({ ...d, endedAt, activeMs }, { ...input, forced: d.run.forced });
  update(id, (x) => ({
    ...x, state: "wrapping_up", endedAt, activeMs, activeSince: undefined,
    transcript,
    run: { ...x.run!, phase: "wrap_up", turns: [], pendingMemo },
  }));
  return publishMemo(id, pendingMemo);
}

async function publishMemo(id: string, markdown: string): Promise<void> {
  let decisionMemoPath: string | undefined;
  try {
    decisionMemoPath = await tauriApi.saveDiscussionMemo(id, markdown);
  } catch (error) {
    console.warn("discussion: memo save failed", error);
  }
  await closeAllSessions(id);
  const d = update(id, (x) => ({ ...x, state: "review", decisionMemoPath, run: undefined }));
  if (d) void maybeSendOsNotification(
    t("discussion:run.notify.concluded", { topic: d.topic }),
    t(decisionMemoPath ? "discussion:run.notify.concludedBody" : "discussion:run.notify.concludedNoMemo"),
  );
}

async function finish(id: string, notice?: string): Promise<void> {
  update(id, (d) => ({
    ...d, state: "finished", endedAt: Date.now(), run: undefined,
    transcript: notice ? [...d.transcript, utterance(d, "notice", notice)] : d.transcript,
  }));
  // 안 닫으면 다음 토의가 discussion-session-other로 막힌다.
  await closeAllSessions(id);
}

/** 이 머신 탭과 다른 머신 참가자 세션을 모두 닫는다. */
async function closeAllSessions(id: string): Promise<void> {
  await Promise.all([closeDiscussionSessions(id), closeRemoteDiscussionSessions(id)]);
}

// ── 루프 ──────────────────────────────────────────────────────────────

const inFlight = new Map<string, { again: boolean }>();
/** 토의 하나의 단계를 직렬로 돌린다. 도는 중에 다시 불리면 끝난 뒤 한 번 더 돈다. */
function kick(id: string): void {
  const flight = inFlight.get(id);
  if (flight) { flight.again = true; return; }
  const state = { again: false };
  inFlight.set(id, state);
  void (async () => {
    try {
      do { state.again = false; await stepDiscussion(id); } while (state.again && running(id));
    } catch (error) {
      console.warn("discussion: step failed", error);
      if (running(id)) pause(id, "send-failed", errorCode(error));
    } finally { inFlight.delete(id); }
  })();
}
export function isDiscussionStepping(id: string): boolean { return inFlight.has(id); }

/** 한 단계. 기다릴 것이 있으면 바로 끝나고, 신호가 오면 다시 불린다. 테스트가 직접 부른다. */
export async function stepDiscussion(id: string): Promise<void> {
  const d = running(id);
  if (!d?.run) return;
  if (d.run.phase === "opening" || d.run.phase === "moderator" || d.run.phase === "speakers") {
    const reason = discussionLimitReached(d);
    // 이미 끝났지만 아직 받지 않은 차례가 있으면 먼저 받는다(그 턴이 상한을 넘긴 턴이어도 발언은 남긴다).
    // 받은 뒤 다시 이 검사를 지나며 정리한다.
    if (reason && !hasUnreceivedTurn(d)) return forceWrap(id, reason);
  }
  switch (d.run.phase) {
    case "opening": return stepOpening(id);
    case "moderator": return stepModerator(id);
    case "speakers": return stepSpeakers(id);
    case "wrap_up": return stepWrapUp(id);
    case "user": return;
  }
}

// ── 안전장치 ──────────────────────────────────────────────────────────

/** 진행 시간·비용 상한에 닿았으면 그 상한. 라운드 상한은 사회자 차례 앞에서 본다(지목 한 번이 한 라운드). */
export function discussionLimitReached(d: Discussion, now = Date.now()): Exclude<DiscussionLimitReason, "rounds"> | undefined {
  if (discussionElapsedMs(d, now) >= d.limits.maxMinutes * 60_000) return "time";
  if (d.costUsd >= d.limits.maxCostUsd) return "cost";
  return undefined;
}

/** 보낸 차례 중 턴은 끝났는데 발언을 아직 받지 않은 것이 있는가. */
function hasUnreceivedTurn(d: Discussion): boolean {
  return (d.run?.turns ?? []).some((turn) => {
    if (turn.sentAt === undefined || turn.text !== undefined) return false;
    const session = sessionOf(d, turn.agentId);
    return !!session && session.sessionId === turn.sessionId && isLive(session.status)
      && session.turn?.phase === "idle" && session.turn.at >= turn.sentAt;
  });
}

function limitText(d: Discussion, reason: DiscussionLimitReason, tr: Translate = t): string {
  const max = reason === "rounds" ? d.limits.maxRounds : reason === "time" ? d.limits.maxMinutes : d.limits.maxCostUsd;
  return tr(`discussion:run.limit.${reason}`, { max });
}

/**
 * 상한에 닿았다. 하던 차례는 버리고(동시 첫 라운드에서 이미 받은 발언은 공개한다) 사회자에게 정리 차례 하나를 준다.
 * 사회자 세션이 차례를 도는 중이면 끝난 뒤에 넣는다. 권한 대기 등으로 끝나지 않으면 유예가 지나 끝낸다.
 */
function forceWrap(id: string, reason: DiscussionLimitReason): Promise<void> {
  update(id, (x) => {
    const run = x.run!;
    const opening = run.phase === "opening"
      ? run.turns.filter((turn) => turn.text).map((turn) => utterance(x, "opening", turn.text!, turn.agentId)) : [];
    return {
      ...x, state: "wrapping_up",
      transcript: [...x.transcript, ...opening, utterance(x, "notice", t("discussion:run.notice.limit", { reason: limitText(x, reason) }))],
      run: { ...run, phase: "wrap_up", forced: reason, forcedAtMs: discussionElapsedMs(x), turns: [{ agentId: x.moderatorAgentId }], question: undefined },
    };
  });
  return stepDiscussion(id);
}

/**
 * 정리. 사회자가 스스로 정리했으면 요약이 이미 기록에 있으니 끝낸다. 강제 정리면 사회자의 정리 차례 하나를 받는다:
 * wrap 지시면 그 요약, JSON이 없으면 답변 전체를 요약으로 받고, 그 밖이거나 비었거나 유예가 지나면 요약 없이 끝낸다.
 */
async function stepWrapUp(id: string): Promise<void> {
  const d = running(id)!;
  const run = d.run!;
  if (run.pendingMemo) return publishMemo(id, run.pendingMemo);
  const turn = run.forced ? run.turns[0] : undefined;
  // 사회자가 스스로 정리하던 중 멈췄다 이어 가면(정리는 바로 끝나므로 드물다) 마지막 사회자 기록을 요약으로 쓴다.
  if (!turn) return conclude(id, { summary: [...d.transcript].reverse().find((e) => e.kind === "moderator")?.text });
  if (discussionElapsedMs(d) >= (run.forcedAtMs ?? 0) + WRAP_GRACE_MS) return conclude(id, { notice: t("discussion:run.notice.wrapTimeout") });
  if (turn.sentAt === undefined) return deliver(id, turn.agentId);
  const text = await receive(id, turn.agentId, { nudge: false });
  if (text === null) return;
  const latest = running(id);
  if (!latest) return;
  const parsed = parseModeratorDirective(text, latest, names(latest));
  const wrap = "directive" in parsed && parsed.directive.action === "wrap" ? parsed.directive : undefined;
  const summary = wrap ? wrap.summary : "problem" in parsed && parsed.problem === "no-json" ? text : "";
  if (!summary) return conclude(id, { notice: t("discussion:run.notice.wrapMissing") });
  return conclude(id, { summary, memo: wrap?.memo });
}

/** 참가자들의 구독 사용량이 모자랄 것 같으면 사용량 대기로 멈추고 true. 사람이 건너뛰었으면 통과시킨다. */
function waitForUsage(id: string, agentIds: string[]): boolean {
  const d = running(id);
  if (!d?.run || !d.limits.usageGuard || d.run.usageOverride) return false;
  let wait: DiscussionUsageWait | undefined;
  // 다른 머신 참가자는 그 머신 구독을 쓴다. 이 머신 사용량으로 판단하지 않는다.
  for (const agentId of agentIds.filter((x) => !isRemoteParticipantId(x) && !isHumanParticipantId(x))) {
    const participant = d.participants.find((p) => p.agentId === agentId);
    const block = assessTurn(workerProvider(participant?.agent));
    if (block && (!wait || block.until > wait.until)) {
      const { provider, kind, label, nowPercent, addPercent, limit, until, resetsAtMs } = block;
      wait = { agentId, provider, kind, label, nowPercent, addPercent, limit, until, resetsAtMs };
    }
  }
  if (!wait) return false;
  const usageWait = wait;
  update(id, (x) => (x.run ? { ...x, state: "paused", run: { ...x.run, pauseReason: "usage-wait", pauseDetail: memberName(usageWait.agentId), usageWait } } : x));
  return true;
}

function sessionOf(d: Discussion, agentId: string): DiscussionSession | RemoteDiscussionSession | undefined {
  if (isRemoteParticipantId(agentId)) return remoteDiscussionSession(d.id, agentId);
  const key = discussionSessionAgentId(d.id, agentId);
  return key ? useDiscussionSessionStore.getState().sessions[key] : undefined;
}
const isRemoteSession = (s: DiscussionSession | RemoteDiscussionSession): s is RemoteDiscussionSession => "deviceId" in s;
function sendTurnTo(session: DiscussionSession | RemoteDiscussionSession, text: string): Promise<{ submittedAt: number }> {
  return isRemoteSession(session) ? sendRemoteDiscussionTurn(session.agentId, text) : sendDiscussionTurn(session.agentId, text);
}
function closeSession(session: DiscussionSession | RemoteDiscussionSession): Promise<void> {
  return isRemoteSession(session) ? closeRemoteDiscussionSession(session.agentId) : closeDiscussionSession(session.agentId);
}
/** 다른 머신 참가자의 머신이 끊겼으면 멈추고 true. 다시 붙으면 스스로 이어 간다. */
function pauseIfOffline(id: string, agentId: string): boolean {
  if (!isRemoteParticipantId(agentId) || remoteParticipantOnline(agentId)) return false;
  pause(id, "link-offline", remoteMachineName(agentId));
  return true;
}

/**
 * 차례를 넣는다. 살아 있는 세션이면 델타와 함께 보내고(턴이 도는 중이면 기다린다), 없으면 첫 프롬프트에 실어 연다.
 * 넣었으면 그 시각을 since로 남기고, 이 세션이 본 기록을 지금 길이로 맞춘다.
 */
async function deliver(id: string, agentId: string): Promise<void> {
  const d = running(id);
  const turn = d?.run?.turns.find((x) => x.agentId === agentId);
  if (!d || !turn || turn.sentAt !== undefined || isHumanParticipantId(agentId)) return;
  const session = sessionOf(d, agentId);
  let sessionId: string, sentAt: number;
  if (session && isLive(session.status) && (session.turn?.phase === "working" || session.turn?.phase === "waiting")) return;
  if (pauseIfOffline(id, agentId)) return;
  if (waitForUsage(id, [agentId])) return;
  const remote = isRemoteParticipantId(agentId);
  if (session && isLive(session.status)) {
    try {
      ({ submittedAt: sentAt } = await sendTurnTo(session, turnText(d, turn, session.sessionId)));
    } catch (error) {
      const code = errorCode(error);
      if (running(id)) pause(id, code === "work-send-human-input" ? "human-input" : code === "link-device-offline" ? "link-offline" : "send-failed", remote && code === "link-device-offline" ? remoteMachineName(agentId) : code);
      return;
    }
    sessionId = session.sessionId;
  } else {
    const turnBody = turnText(d, turn, undefined);
    const open = () => remote
      ? openRemoteDiscussionSession(d, agentId, { turn: turnBody, lang: discussionPromptLang() })
      : openDiscussionSession(d.id, agentId, { turn: turnBody, lang: discussionPromptLang(), focus: false });
    let error = await open();
    // 렌더러만 다시 읽혀 네이티브 세션이 남아 있으면 버리고 다시 연다.
    if (!remote && error === "discussion-session-running") {
      const key = discussionSessionAgentId(d.id, agentId)!;
      await tauriApi.disposeSession(key).catch(() => undefined);
      error = await open();
    }
    const opened = sessionOf(d, agentId);
    // 여는 사이(CLI 기동에 몇 초) 토의가 끝났으면 끝내기의 탭 정리를 지나쳤으므로 여기서 닫는다.
    // 남겨 두면 다음 토의가 discussion-session-other로 막힌다.
    if (!running(id) && !find(id)?.run) {
      if (opened) await closeSession(opened);
      return;
    }
    if (error || !opened) {
      if (!running(id)) return;
      if (error === "link-device-offline") pause(id, "link-offline", remoteMachineName(agentId));
      else pause(id, error === "work-send-human-input" ? "human-input" : "open-failed", error ?? "discussion-session-missing");
      return;
    }
    ({ sessionId, submittedAt: sentAt } = opened);
  }
  // 보내는 사이 토의가 끝났거나 단계가 바뀌었으면 기록만 맞추지 않는다.
  updateRun(id, (run, latest) => ({
    ...run,
    turns: run.turns.map((x) => (x.agentId === agentId ? { ...x, sessionId, sentAt } : x)),
    seen: { ...run.seen, [agentId]: { sessionId, count: latest.transcript.length } },
    usageOverride: undefined,
  }));
}

/** 보낸 차례 하나를 받는다. 턴이 끝나지 않았으면 null. 발언이 없으면 한 번 재촉하고, 또 없으면 멈춘다. */
async function receive(id: string, agentId: string, options: { nudge?: boolean } = {}): Promise<string | null> {
  const d = running(id);
  const turn = d?.run?.turns.find((x) => x.agentId === agentId);
  if (!d || !turn || turn.sentAt === undefined || turn.text !== undefined) return null;
  const session = sessionOf(d, agentId);
  // 머신이 끊겨도 그 머신 세션은 돌고 있을 수 있다. 멈췄다가 다시 붙으면 같은 차례를 이어 받는다.
  if (session && isRemoteSession(session) && (session.offline || !remoteParticipantOnline(agentId))) {
    if (pauseIfOffline(id, agentId)) return null;
    return null;
  }
  if (!session || session.sessionId !== turn.sessionId || !isLive(session.status) || session.turn?.phase === "ended") {
    pause(id, "session-ended", memberName(agentId));
    return null;
  }
  if (session.turn?.phase !== "idle" || session.turn.at < turn.sentAt) return null;
  const collect = isRemoteSession(session)
    ? collectRemoteDiscussionUtterance(session.agentId, turn.sentAt)
    : collectDiscussionUtterance(session.agentId, turn.sentAt);
  const got = await collect.catch((error: unknown) => {
    console.warn("discussion: collect failed", error);
    return null;
  });
  const latest = running(id);
  if (!latest) return null;
  const text = got?.text.trim();
  if (text) return text;
  // 재촉하지 않는 차례(강제 정리)는 빈 발언을 그대로 돌려준다.
  if (options.nudge === false || discussionLimitReached(latest)) return "";
  await nudge(id, agentId, promptT()("discussion:run.prompt.nudge"), "no-utterance");
  return null;
}

/** 같은 차례를 한 번 더 요청한다. 이미 재촉했으면 멈춘다. */
async function nudge(id: string, agentId: string, text: string, reason: DiscussionPauseReason, detail?: string): Promise<void> {
  const d = running(id);
  const turn = d?.run?.turns.find((x) => x.agentId === agentId);
  if (!d || !turn) return;
  if (turn.nudged) return pause(id, reason, detail ?? memberName(agentId));
  const session = sessionOf(d, agentId);
  if (pauseIfOffline(id, agentId)) return;
  if (!session || !isLive(session.status)) return pause(id, "session-ended", memberName(agentId));
  if (waitForUsage(id, [agentId])) return;
  try {
    const { submittedAt } = await sendTurnTo(session, text);
    patchTurn(id, agentId, { sentAt: submittedAt, nudged: true });
    updateRun(id, (run) => ({ ...run, usageOverride: undefined }));
  } catch (error) {
    const code = errorCode(error);
    if (running(id)) pause(id, code === "work-send-human-input" ? "human-input" : "send-failed", code);
  }
}

/** 동시 첫 라운드. 전원에게 한꺼번에 차례를 주고, 다 받으면 한꺼번에 공개한다. */
async function stepOpening(id: string): Promise<void> {
  const d = running(id)!;
  const unsent = d.run!.turns.filter((x) => x.sentAt === undefined && !isHumanParticipantId(x.agentId)).map((x) => x.agentId);
  // 한 사람이라도 기다려야 하면 아무에게도 보내지 않는다(동시 라운드라 한꺼번에 시작한다).
  if (unsent.length && waitForUsage(id, unsent)) return;
  offerHumanTurn(id);
  await Promise.all(unsent.map((agentId) => deliver(id, agentId)));
  for (const turn of running(id)?.run?.turns ?? []) {
    if (turn.sentAt === undefined || turn.text !== undefined || isHumanParticipantId(turn.agentId)) continue;
    const text = await receive(id, turn.agentId);
    if (running(id)?.run?.phase !== "opening") return;
    if (text !== null) patchTurn(id, turn.agentId, { text });
  }
  const latest = running(id);
  if (!latest?.run || latest.run.phase !== "opening") return;
  const limit = discussionLimitReached(latest);
  if (limit && !hasUnreceivedTurn(latest)) return forceWrap(id, limit);
  const missing = latest.run.turns.filter((x) => x.text === undefined);
  if (missing.length) {
    // 사람 차례만 남았으면 사람 대기로 둔다(진행 시간이 흐르지 않는다).
    if (missing.every((x) => isHumanParticipantId(x.agentId))) update(id, (x) => ({ ...x, state: "waiting_user" }));
    return;
  }
  update(id, (x) => ({
    ...x,
    transcript: [...x.transcript, ...x.run!.turns.map((turn) => (isHumanParticipantId(turn.agentId)
      ? humanUtterance(x, "opening", turn.text!)
      : utterance(x, "opening", turn.text!, turn.agentId)))],
    run: { ...x.run!, phase: "moderator", turns: [{ agentId: x.moderatorAgentId }] },
  }));
  return stepDiscussion(id);
}

/** 사회자 차례. 지시를 받아 지목·질문·정리로 넘어간다. 못 읽으면 형식을 다시 알려 주고, 또 못 읽으면 멈춘다. */
async function stepModerator(id: string): Promise<void> {
  const d = running(id)!;
  const moderator = d.moderatorAgentId;
  const turn = d.run!.turns.find((x) => x.agentId === moderator);
  if (!turn) return pause(id, "moderator-invalid");
  // 마지막 라운드까지 말했으면 평소 지시 대신 정리 차례를 준다.
  if (turn.sentAt === undefined && d.round >= d.limits.maxRounds) return forceWrap(id, "rounds");
  if (turn.sentAt === undefined) return deliver(id, moderator);
  const text = await receive(id, moderator);
  if (text === null) return;
  const latest = running(id)!;
  const parsed = parseModeratorDirective(text, latest, names(latest));
  const limit = discussionLimitReached(latest);
  if (limit && (!("directive" in parsed) || parsed.directive.action !== "wrap")) return forceWrap(id, limit);
  if ("problem" in parsed) {
    const tr = promptT();
    const problem = tr(`discussion:run.problems.${parsed.problem}`);
    return nudge(id, moderator, tr("discussion:run.prompt.invalid", { problem, format: MODERATOR_FORMAT }), "moderator-invalid", parsed.problem);
  }
  const directive = parsed.directive;
  if (directive.action === "next") {
    update(id, (x) => {
      const round = x.round + 1;
      const lines = directive.speakers.map((s) => `- ${nameIn(x, s.agentId)}: ${s.question}`).join("\n");
      return {
        ...x, round,
        transcript: [...x.transcript, { ...utterance(x, "moderator", lines, moderator), round }],
        run: { ...x.run!, phase: "speakers", turns: directive.speakers.map((s) => ({ agentId: s.agentId, question: s.question })) },
      };
    });
    return stepDiscussion(id);
  }
  if (directive.action === "ask_user") {
    update(id, (x) => ({
      ...x, state: "waiting_user",
      transcript: [...x.transcript, utterance(x, "question", directive.question, moderator)],
      run: { ...x.run!, phase: "user", turns: [], question: directive.question },
    }));
    void maybeSendOsNotification(t("discussion:run.notify.question", { topic: latest.topic }), directive.question);
    return;
  }
  return conclude(id, { summary: directive.summary, memo: directive.memo });
}

/** 지목된 토론자가 순서대로 말한다. 뒤 사람은 앞 사람의 발언을 델타로 받는다. 다 말하면 사회자 차례. */
async function stepSpeakers(id: string): Promise<void> {
  const d = running(id)!;
  const turn = d.run!.turns.find((x) => x.text === undefined);
  if (!turn) {
    update(id, (x) => ({ ...x, run: { ...x.run!, phase: "moderator", turns: [{ agentId: x.moderatorAgentId }] } }));
    return stepDiscussion(id);
  }
  // 사람 차례: 알리고 사람 대기로 둔다. 발언·넘기기가 오면(`submitHumanTurn`) 다시 돈다.
  if (isHumanParticipantId(turn.agentId)) {
    offerHumanTurn(id);
    update(id, (x) => ({ ...x, state: "waiting_user" }));
    return;
  }
  if (turn.sentAt === undefined) return deliver(id, turn.agentId);
  const text = await receive(id, turn.agentId);
  if (text === null) return;
  if (!text) {
    patchTurn(id, turn.agentId, { text });
    return stepDiscussion(id);
  }
  update(id, (x) => ({
    ...x,
    transcript: [...x.transcript, utterance(x, "statement", text, turn.agentId)],
    run: { ...x.run!, turns: x.run!.turns.map((y) => (y.agentId === turn.agentId ? { ...y, text } : y)) },
  }));
  return stepDiscussion(id);
}

// ── 비용·사용량 대기 ──────────────────────────────────────────────────

/**
 * 토의 세션의 턴 토큰을 API 요율로 셈해 그 토의의 비용 누계에 더한다. 중간 갱신(partial)도 증분이므로 더한다.
 * 중간 갱신은 스토어만 바로 고치고(상한 검사는 스토어를 본다) 저장은 미룬다. 턴이 끝난 신호는 바로 저장한다.
 * 사용량 예측 장부는 sessionBridge가 따로 센다. 시작 전이거나 없는 토의는 무시한다.
 */
export function addDiscussionTurnCost(e: Pick<TurnUsageEvent, "agentId" | "tokens" | "at"> & { partial?: boolean }): void {
  const parsed = parseDiscussionSessionAgentId(e.agentId);
  if (parsed) addDiscussionCost(parsed.discussionId, e);
}

/** 토의 하나의 비용 누계에 턴 토큰을 더한다. 다른 머신 참가자의 턴 토큰(그 머신이 올린 것)도 여기로 온다. */
export function addDiscussionCost(discussionId: string, e: Pick<TurnUsageEvent, "tokens" | "at"> & { partial?: boolean }): void {
  const d = find(discussionId);
  if (!d || d.state === "ready") return;
  const cost = tokensCost(e.tokens, e.at);
  if (!(cost > 0)) return;
  update(d.id, (x) => ({ ...x, costUsd: x.costUsd + cost }), undefined, { defer: !!e.partial });
}

/** 머신이 끊겨 멈춘 토의를, 참가자 머신이 모두 다시 붙었으면 이어 간다. */
export function resumeLinkOfflineDiscussions(): void {
  for (const d of useDiscussionStore.getState().discussions) {
    if (d.state !== "paused" || d.run?.pauseReason !== "link-offline") continue;
    if (d.participants.every((p) => !isRemoteParticipantId(p.agentId) || remoteParticipantOnline(p.agentId))) resumeDiscussion(d.id, { auto: true });
  }
}

/**
 * 토의 탭의 turn-usage 하나. 턴이 끝난 신호(partial 아님)면 비용보다 턴 종료를 먼저 반영한다: 이 턴으로 비용 상한을
 * 넘겨도 방금 끝난 발언은 받은 뒤에 강제 정리하게 한다(리스너 등록 순서에 기대지 않는다. 같은 신호는 다시 반영해도 같다).
 */
export function handleDiscussionTurnUsage(e: TurnUsageEvent): void {
  if (!parseDiscussionSessionAgentId(e.agentId)) return;
  if (turnUsageEndsTurn(e)) applyDiscussionTurn(e.agentId, e.sessionId, "idle", e.at);
  addDiscussionTurnCost(e);
}

const waking = new Set<string>();
/**
 * 사용량 대기 중인 토의를 살핀다. 다시 볼 시각이 지났으면 사용량을 새로 받아 이어 가고(이어 간 차례가 다시
 * 검사한다), 그 전이라도 새 조회값으로 보니 모자라지 않으면 일찍 이어 간다.
 */
export async function checkDiscussionUsageWaits(now = Date.now()): Promise<void> {
  for (const d of useDiscussionStore.getState().discussions) {
    const wait = d.state === "paused" && d.run?.pauseReason === "usage-wait" ? d.run.usageWait : undefined;
    if (!wait || waking.has(d.id)) continue;
    if (now < wait.until && assessTurn(wait.provider, now)) continue;
    waking.add(d.id);
    try {
      if (now >= wait.until) await refreshUsage();
      // 그 사이 사람이 멈췄거나 끝냈으면 그대로 둔다.
      if (find(d.id)?.run?.pauseReason === "usage-wait") resumeDiscussion(d.id, { auto: true });
    } finally { waking.delete(d.id); }
  }
}

// ── 설치 ──────────────────────────────────────────────────────────────

/** 진행 시간 상한·정리 유예·사용량 대기를 다시 보는 주기. 차례가 끝없이 기다려도 상한이 걸리게 한다. */
const CHECK_MS = 15_000;

/**
 * 앱을 열 때: 토의 세션은 재시작 때 버려지므로 진행 중·정리 중이던 토의는 멈춤(restarted)으로 돌린다.
 * 사람 답을 기다리던 토의는 그대로 둔다(답하면 세션을 다시 연다).
 */
export function restoreDiscussionsAfterRestart(): void {
  for (const d of useDiscussionStore.getState().discussions) {
    if (!d.run || d.run.pendingMemo || (d.state !== "running" && d.state !== "wrapping_up")) continue;
    // 앱이 꺼져 있던 동안은 진행 시간에 넣지 않는다. 마지막으로 쓴 시각에서 구간을 닫는다.
    update(d.id, (x) => ({ ...x, state: "paused", run: { ...x.run!, pauseReason: "restarted", pauseDetail: undefined } }), d.updatedAt);
  }
}

/** 세션 턴 단계·토의 변화마다 진행 중인 토의를 깨운다. 할 일이 없으면 단계가 바로 끝난다. */
export function installDiscussionRunner(): () => void {
  let installed = true;
  // 복원 전에 깨우면 재시작 전 토의가 "세션이 끝남"으로 멈춘다. 복원한 뒤부터 깨운다.
  let restored = false;
  const wake = () => {
    if (!installed || !restored) return;
    for (const d of useDiscussionStore.getState().discussions) if (d.run && (d.state === "running" || d.state === "wrapping_up")) kick(d.id);
  };
  void useDiscussionStore.getState().ensureLoaded().then(() => {
    if (!installed) return;
    restoreDiscussionsAfterRestart();
    restored = true;
    wake();
    // 차례 지시의 역할 이름에 쓴다. 없어도 진행은 된다.
    if (useDiscussionStore.getState().discussions.length) void useRoleStore.getState().ensureLoaded();
  });
  const offSessions = useDiscussionSessionStore.subscribe((s, prev) => { if (s.sessions !== prev.sessions) wake(); });
  const offRemote = useRemoteDiscussionStore.subscribe((s, prev) => { if (s.sessions !== prev.sessions) wake(); });
  const offPoll = installRemoteDiscussionPolling((discussionId, u) => addDiscussionCost(discussionId, u));
  const offDiscussions = useDiscussionStore.subscribe((s, prev) => { if (s.discussions !== prev.discussions) wake(); });
  const offCost = tauriApi.onTurnUsage(handleDiscussionTurnUsage);
  const check = () => { if (installed && restored) { wake(); void checkDiscussionUsageWaits(); resumeLinkOfflineDiscussions(); } };
  // 머신이 다시 붙으면 바로 이어 간다.
  const offFloors = useRemoteFloors.subscribe((s, prev) => { if (s.office !== prev.office) check(); });
  const offUsage = useAppStore.subscribe((state, previous) => { if (state.usage !== previous.usage) check(); });
  const timer = setInterval(check, CHECK_MS);
  return () => { installed = false; offSessions(); offRemote(); offPoll(); offFloors(); offDiscussions(); offCost(); offUsage(); clearInterval(timer); };
}

/** 테스트 전용. */
export function resetDiscussionRunForTest(): void { inFlight.clear(); waking.clear(); }

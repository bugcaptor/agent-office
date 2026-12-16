// src/renderer/guiHarness/fakeApi.ts
//
// 헤드리스 GUI 하네스의 가짜 백엔드. 하네스 서버의
// Vite 플러그인이 `ipc/tauriApi.ts` import를 이 모듈로 바꿔 끼우므로 같은 이름
// `tauriApi`를 내보낸다. 구현한 메서드는 `AgentOfficeApi` 시그니처로 타입 검사를
// 받고, 구현하지 않은 메서드는 reject하면서 `log.unfaked`에 남긴다 — 화면이
// 그 호출에 기대면 하네스 출력에서 바로 보인다.
//
// 이벤트(`on*`)는 실제 `listen()`을 그대로 써서, 가짜 백엔드가 내는 이벤트와
// `@tauri-apps/api/event`를 직접 구독하는 모듈이 같은 경로로 받는다.
import { listen } from "@tauri-apps/api/event";
import { Events } from "@shared/ipc";
import { discussionCollectionMode, discussionSessionAgentId } from "@shared/types";
import type {
  AgentOfficeApi,
  CharacterProposal,
  CharacterProposalFieldResult,
  QueueTriggerRun,
  QueueTriggerView,
  RepoEntry,
  RepoScript,
  RepoScriptRun,
  AppSettings,
  MemoSheet,
  NotificationEvent,
  RepositoryAuditItem,
  RolesFile,
  Discussion,
  SessionState,
  SessionStateEvent,
  TaskChatRequest,
  DiscussionSessionRequest,
  UsageSnapshot,
  WebDashStatus,
  LinkStatus,
  WorkItem,
  ChatLogItem,
  PendingAsk,
  QueuedMessage,
  RepoMemo,
  RepoRef,
  RemoteBoard,
  RemoteBoardOp,
  RemoteBoardTask,
} from "@shared/types";
import memoFixture from "@shared/contract-fixtures/memo-sheet.current.json";
import webDashStatusFixture from "@shared/contract-fixtures/web-dash-status.json";
import linkStatusFixture from "@shared/contract-fixtures/link-status.json";
import linkBoardFixture from "@shared/contract-fixtures/link-board.json";
import { emitTauriEvent } from "./tauriStub";
import { loadScenario } from "./scenarios";
import { sameWorkValue } from "../workpanels/workItemSync";
import { IS_WINDOWS } from "../shared/platform";

const harness = window.__guiHarness!;

// 저장소 공유 메모(`repo_memo_*`): 원격 저장소 하나에 항목 둘·컨텍스트 하나. 쓰기는 이 페이지 동안 남는다.
// gui 스텝은 `window.__guiMemo`로 "다른 곳에서 고침"을 흉내 내고 보낸 쓰기(`writes`)를 본다.
const MEMO_REPO: RepoRef = { key: "github.com/acme/app", name: "acme/app", kind: "remote" };
const memoStatus = { enabled: true, client: false, online: true };
let memoRevs = 0;
const memoWrites: unknown[] = [];
const memoState: { context: RepoMemo["context"]; entries: RepoMemo["entries"] } = {
  context: { text: "**Now**: refactoring login. Next: payments.", updatedAt: "2026-11-30T10:00:00+09:00", updatedBy: "Ada@Studio", rev: "c0" },
  entries: [
    { id: "m-1", title: "Build with pnpm only", summary: "npm breaks the lockfile", body: "Run **pnpm i**, then `pnpm build`.", updatedAt: "2026-11-30T09:00:00+09:00", updatedBy: "Bo@studio-pc", rev: "e1" },
    { id: "m-2", title: "Staging DB is read-only", summary: "Write tests against local docker", body: "", updatedAt: "2026-11-29T18:00:00+09:00", updatedBy: "human@Studio", rev: "e2" },
  ],
};
function memoScreen(): RepoMemo {
  return { ...memoStatus, ...MEMO_REPO, context: memoState.context, entries: memoState.entries.map((e) => ({ ...e })), rev: JSON.stringify(memoState).length + ":" + memoRevs };
}
(window as unknown as { __guiMemo: unknown }).__guiMemo = {
  writes: memoWrites,
  /** 다른 곳에서 항목을 고친 것처럼. */
  touch(id: string, summary: string) {
    const e = memoState.entries.find((x) => x.id === id);
    if (e) Object.assign(e, { summary, updatedBy: "Bo@studio-pc", rev: `x${++memoRevs}` });
  },
};

// 다른 머신 업무 보드(`link_board_*`): 연동 머신이 있는 시나리오에서 붙은 studio-pc는 픽스처 보드(조작이 이 페이지
// 동안 남는다), 끊긴 laptop은 5분 전 사본(읽기 전용)이다. gui 스텝은 `window.__guiBoard`로 보낸 조작(`ops`)을 보고
// `unsupported(deviceId)`로 그 머신을 옛 앱처럼 만든다.
const boardOps: { deviceId: string; op: RemoteBoardOp }[] = [];
const oldBoards = new Set<string>();
let boardRevs = 0;
const liveBoard = structuredClone(linkBoardFixture) as unknown as RemoteBoard;
function offlineBoard(deviceId: string, name: string): RemoteBoard {
  const task = { ...liveBoard.open[1], id: "t-l1", title: "Write release notes", assigneeAgentId: "agent-c", assigneeName: "Cleo", dependsOn: [] };
  return { open: [task], done: [], doneTotal: 0, allDone: false, rev: "offline", machine: { id: deviceId, name }, online: false, readOnly: true,
    syncedAt: Date.now() - 5 * 60_000, agents: [{ id: "agent-c", remoteId: `${deviceId}:agent-c`, name: "Cleo" }] };
}
function applyBoardOp(op: RemoteBoardOp): unknown {
  const all = () => [...liveBoard.open, ...liveBoard.done];
  const find = (id: string) => { const t = all().find((x) => x.id === id); if (!t) throw new Error("task-not-found"); return t; };
  const resort = () => {
    const rows = all();
    liveBoard.open = rows.filter((r) => r.status !== "done").sort((a, b) => a.order - b.order);
    liveBoard.done = rows.filter((r) => r.status === "done").sort((a, b) => b.updatedAt - a.updatedAt);
    liveBoard.doneTotal = liveBoard.done.length;
  };
  const now = Date.now();
  switch (op.op) {
    case "create": {
      if (!op.title?.trim() && !op.body?.trim()) throw new Error("empty");
      const id = `t-n${++boardRevs}`;
      const name = liveBoard.agents.find((a) => a.id === op.assigneeAgentId)?.name ?? null;
      const row: RemoteBoardTask = { ...liveBoard.open[1], id, title: op.title ?? "", body: op.body ?? "", status: op.status ?? "todo", order: Math.max(...all().map((r) => r.order)) + 1,
        assigneeAgentId: op.assigneeAgentId ?? null, assigneeName: name, dependsOn: op.dependsOn ?? [], plan: !!op.plan, repo: null, repoRef: null, sessionIds: [], createdAt: now, updatedAt: now };
      liveBoard.open.push(row);
      break;
    }
    case "edit": Object.assign(find(op.id), op.patch, { updatedAt: now }); break;
    case "delete": liveBoard.open = liveBoard.open.filter((r) => r.id !== op.id); liveBoard.done = liveBoard.done.filter((r) => r.id !== op.id); break;
    case "done": Object.assign(find(op.id), { status: "done", updatedAt: now }); break;
    case "reorder": { const target = find(op.targetId); find(op.id).order = target.order + (op.after ? -0.5 : 0.5); break; }
    case "send": {
      const t = find(op.id);
      if (t.assigneeAgentId === "agent-a" && !op.restart) throw new Error("restart-required");
      Object.assign(t, { status: "in_progress", sessionIds: [...t.sessionIds, `s-${++boardRevs}`], updatedAt: now });
      break;
    }
    case "start": {
      // 새 앱: 시작 때 고른 그 머신 캐릭터로 보낸다(Ada는 터미널에 CLI가 돌고 있어 재시작 확인).
      const t = find(op.id);
      const agentId = op.agentId ?? t.assigneeAgentId;
      if (agentId === "agent-a" && !op.restart) throw new Error("restart-required");
      const name = liveBoard.agents.find((a) => a.id === agentId)?.name ?? null;
      Object.assign(t, { status: "in_progress", assigneeAgentId: agentId, assigneeName: name, sessionIds: [...t.sessionIds, `s-${++boardRevs}`], updatedAt: now });
      break;
    }
    case "autorun": {
      const t = find(op.id);
      const state = op.action === "pause" ? "paused" : op.action === "end" ? undefined : "running";
      t.autoRun = state ? { ...(t.autoRun ?? { log: [], followUps: 0, costUsd: 0, startedAt: now }), state, ...(state === "running" ? { currentId: "t-r1" } : {}) } as RemoteBoardTask["autoRun"] : null;
      break;
    }
    case "schedule": {
      const t = find(op.id);
      if (op.action === "remove") { t.schedule = null; t.scheduled = false; }
      else if (op.action === "set" && op.rule) { t.schedule = { rule: op.rule, enabled: true, nextAt: now + 3600_000 }; t.scheduled = true; }
      else if (t.schedule) t.schedule = { ...t.schedule, enabled: op.action === "enable", ...(op.action === "enable" ? { nextAt: now + 3600_000 } : { nextAt: undefined }) };
      break;
    }
  }
  resort();
  liveBoard.rev = `r${++boardRevs}`;
  return { ok: true };
}
(window as unknown as { __guiBoard: unknown }).__guiBoard = {
  ops: boardOps,
  unsupported(deviceId: string) { oldBoards.add(deviceId); },
};

/**
 * 계약 픽스처의 시각(2026-07)을 지금 기준으로 옮긴다. 그대로 두면 하루 넘게
 * 낡은 값이라 사용량 뱃지가 통째로 숨는다(usageView.isProviderGone).
 * 픽스처의 마지막 시도 시각을 "1분 전"에 맞추고 `*Ms` 필드를 모두 같은 만큼 민다.
 */
function rebaseUsage(snapshot: UsageSnapshot): UsageSnapshot {
  const offset = Date.now() - 60_000 - (snapshot.claudeLive.lastAttemptMs ?? Date.now());
  const shift = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(shift);
    if (!v || typeof v !== "object") return v;
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, k.endsWith("Ms") && typeof x === "number" ? x + offset : shift(x)]),
    );
  };
  return shift(snapshot) as UsageSnapshot;
}
const params = new URLSearchParams(location.search);
const scenario = loadScenario(String(harness.scenario), params.get("lang") ?? "ko");
let settings: AppSettings = scenario.settings.settings;
let state = scenario.state;
let proposals: CharacterProposal[] = structuredClone(scenario.characterProposals ?? []);
const proposalResolves: {
  id: string;
  status: "applied" | "rejected";
  fieldResults: Record<string, CharacterProposalFieldResult>;
  createdAgentId?: string;
}[] = [];
const sentChatMessages: { agentId: string; text: string; now?: boolean }[] = [];
const PROPOSAL_PORTRAIT_IMG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320"><rect width="240" height="320" fill="#1e2a4a"/><circle cx="120" cy="115" r="56" fill="#f5d0b5"/><path d="M64 110 Q120 40 176 110 L176 80 Q120 25 64 80 Z" fill="#3366aa"/><circle cx="100" cy="115" r="7" fill="#1e2a4a"/><circle cx="140" cy="115" r="7" fill="#1e2a4a"/><path d="M104 142 Q120 155 136 142" stroke="#994444" stroke-width="4" fill="none"/><rect x="65" y="185" width="110" height="135" fill="#224466"/></svg>',
  );
const PROPOSAL_SPRITE_IMG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#000000" fill-opacity="0"/><rect x="18" y="8" width="28" height="20" fill="#b084f5"/><rect x="20" y="18" width="24" height="14" fill="#f5d0b5"/><rect x="24" y="22" width="4" height="4" fill="#222"/><rect x="36" y="22" width="4" height="4" fill="#222"/><rect x="16" y="34" width="32" height="20" fill="#2d3561"/></svg>',
  );
(window as unknown as { __guiProposals: unknown }).__guiProposals = {
  get list() {
    return structuredClone(proposals);
  },
  resolves: proposalResolves,
  sentChatMessages,
  setList(next: CharacterProposal[]) {
    proposals = structuredClone(next);
    emitTauriEvent(Events.characterProposalsChanged, structuredClone(proposals));
  },
};
let workItems = scenario.workItems;
let triggerState: QueueTriggerView[] = structuredClone(scenario.queueTriggers ?? []);
const triggerRuns: Record<string, QueueTriggerRun[]> = structuredClone(scenario.queueTriggerRuns ?? {});
function fakeTrigger(rootId: string): QueueTriggerView {
  const t = triggerState.find((x) => x.root === rootId);
  if (!t) throw new Error("queue-trigger-unknown");
  return t;
}
function triggerChanged(rootId: string): void { setTimeout(() => emitTauriEvent(Events.queueTriggersChanged, rootId), 0); }
/** 짧은 주기(`30m`·`2h`·`daily@09:00`·`mon,wed@09:00`) → 정규형. Rust `schedule::normalize`의 흉내(5분 미만은 거절). */
function fakeTriggerSchedule(input: string): string {
  const v = input.trim();
  if (/^(every|daily|weekly) /u.test(v)) return v;
  const every = /^(\d+)([mhd])$/u.exec(v);
  const minutes = every ? Number(every[1]) * { m: 1, h: 60, d: 1440 }[every[2] as "m" | "h" | "d"] : NaN;
  if (minutes >= 5) return `every ${minutes}m`;
  const at = /^([a-z,]+)@(\d{2}:\d{2})$/u.exec(v);
  if (at) return at[1] === "daily" ? `daily ${at[2]}` : `weekly ${at[1]} ${at[2]}`;
  throw new Error(`queue-trigger-bad-schedule: ${JSON.stringify(input)} is not a repeating schedule of at least 5 minutes`);
}
let roles: RolesFile | null = null;
let discussions: Discussion[] = structuredClone(scenario.discussions);
const auditRepo = (name: string, extra: Partial<RepositoryAuditItem>): RepositoryAuditItem => ({
  path: `/work/${name}`, name, lastWorkedAt: 0, branch: "main", upstream: "origin/main", hasRemote: true,
  ahead: 0, behind: 0, changedCount: 0, conflictCount: 0, timedOut: false, unavailable: false, ...extra,
});
let auditRepos = [
  auditRepo("agent-office", { ahead: 3, changedCount: 2 }),
  auditRepo("diverged", { ahead: 1, behind: 2 }),
  auditRepo("tidy", {}),
];

const outputSubs = new Map<string, Set<(data: string, bytes: number) => void>>();
// 백엔드처럼 세션 출력 백로그를 쥐고 있다가 새 구독에 재생한다.
const backlog = new Map(Object.entries(scenario.output));
const sessions = new Map(scenario.adopted.map((s) => [s.agentId, s.sessionId]));
let sessionSeq = 100;
/** 가짜 홈 폴더. 시작 폴더를 받지 않은 세션은 여기서 뜬다(캐릭터에는 작업 폴더가 없다). */
const FAKE_HOME = IS_WINDOWS ? "C:/Users/me" : "/Users/me";
/** 세션 시작 폴더(agentId → cwd). 되찾은 세션은 시나리오 값, 없으면 홈. */
const sessionDirs = new Map(scenario.adopted.map((s) => [s.agentId, s.cwd ?? FAKE_HOME]));
/** `createSession`이 받은 요청(시작 폴더 확인용). */
const createSessionRequests: { agentId: string; cwd?: string }[] = [];
// Markdown 편집기(문서 뷰어 버튼 확인용). 어떤 경로든 같은 예시 문서를 돌려준다.
const markdownSample = "# Doc viewer\n\n- [x] GFM table\n- [ ] Mermaid\n\n```mermaid\ngraph LR; A-->B\n```\n";
/** `docViewOpen`이 받은 `root/relPath`(스크립트가 읽어 확인한다). */
const docViewOpened: string[] = [];
/** `openTaskChat`이 받은 요청(스크립트가 읽어 확인한다). */
const taskChatRequests: TaskChatRequest[] = [];
/** 결정 메모 본문(토의 id → Markdown). 픽스처의 메모 경로가 있는 토의는 예시 본문으로 채운다. */
const FAKE_MEMO_DIR = "/Users/me/Library/Application Support/agent-office/discussions/memos";
const discussionMemos: Record<string, string> = Object.fromEntries(
  discussions.filter((d) => d.decisionMemoPath).map((d) => [d.id, sampleMemo(d)]),
);
/** `openDiscussionMemo`가 받은 토의 id(스크립트가 읽어 확인한다). */
const discussionMemosOpened: string[] = [];
/** `openDiscussionTranscript`가 받은 속기록(스크립트가 읽어 확인한다). */
const discussionTranscriptsOpened: { id: string; markdown: string }[] = [];
function sampleMemo(d: Discussion): string {
  return [
    `# Decision memo: ${d.topic}`,
    "- When: 2024-07-03 10:00 – 10:12\n- Progress: 2/2 rounds · 4 min · $0.31\n- Ended: wrapped up by the moderator",
    "## Conclusion\n\nGo with **Pulse**: short, easy to say, fits the office theme.",
    "## Reasons\n\n- Short names were preferred by every debater\n- No clash with existing [docs](https://example.com/docs)",
    "## Rejected alternatives\n\n- **Office Weekly** — too generic\n- **Desk Notes** — sounds like a notes app",
    "## Open issues\n\n- Whether the digest also goes to email",
    "## Needs your confirmation\n\n- Final pick between Pulse and Beat",
    "## Ideas\n\n### Short\n\n- Pulse\n- Beat\n\n### Descriptive\n\n- Office Weekly\n- Desk Notes",
    "## Participants and roles\n\n- **Ana** — moderator · Moderator · claude\n- **Ben** — debater · Ideation · codex",
  ].join("\n\n") + "\n";
}
/** `openDiscussionSession`이 받은 요청. */
const discussionSessionRequests: DiscussionSessionRequest[] = [];

const byteLength = (data: string) => new TextEncoder().encode(data).length;

function pushOutput(agentId: string, data: string): void {
  backlog.set(agentId, (backlog.get(agentId) ?? "") + data);
  for (const cb of outputSubs.get(agentId) ?? []) cb(data, byteLength(data));
}

function emitSessionState(agentId: string, next: SessionState, exitCode = 0): void {
  const sessionId = sessions.get(agentId) ?? `s${sessionSeq++}`;
  sessions.set(agentId, sessionId);
  const event: SessionStateEvent = { sessionId, agentId, state: next, at: Date.now() };
  const cwd = sessionDirs.get(agentId);
  if (cwd) {
    event.cwd = cwd;
    if (cwd === FAKE_HOME) event.home = true;
  }
  if (next === "exited") event.exit = { sessionId, exitCode, intentional: false };
  emitTauriEvent(Events.sessionState, event);
  // 가짜 백엔드: 세션이 돌면 에이전트 CLI도 떠 있고, 끝나면 사라진다(실제는 포그라운드 프로세스로 판정).
  if (next === "running") emitAgentCli(agentId, "claude");
  else if (next === "exited" || next === "disposed") emitAgentCli(agentId, null);
}

/** 에이전트 CLI가 뜨고 내려간 것을 알린다(`null` = 셸 프롬프트로 돌아옴 → 탕비실). */
function emitAgentCli(agentId: string, cli: string | null): void {
  emitTauriEvent(Events.agentCli, { agentId, cli });
}

function notify(agentId: string, message = "needs input"): void {
  const sessionId = sessions.get(agentId) ?? "s0";
  const n: NotificationEvent = {
    id: `n${Date.now()}`,
    sessionId,
    agentId,
    source: "hook",
    message,
    dedupKey: `hook:${sessionId}:${Date.now()}`,
    at: Date.now(),
  };
  emitTauriEvent(Events.notificationNew, n);
}

function subscribe<T>(event: string, cb: (payload: T) => void): () => void {
  let un: (() => void) | null = null;
  let disposed = false;
  void listen<T>(event, (e) => cb(e.payload)).then((f) => {
    if (disposed) f();
    else un = f;
  });
  return () => {
    disposed = true;
    un?.();
  };
}

const memo = (): MemoSheet => ({ ...memoFixture, content: "" });

let nextPickedDir: string | null = null;
let repoState: RepoEntry[] = structuredClone(scenario.repos) ?? [{ id: "r-1", key: "github.com/acme/app", name: "app", path: "/Users/me/dev/app", remoteUrl: "github.com/acme/app", kind: "remote", order: 0 }];

/** 저장소 상세 워크트리 탭(첫 저장소 경로 아래 상태별 하나씩). */
let worktreeState: import("@shared/types").RepoWorktree[] = [];
function seedWorktrees(root: string): void {
  const w = (id: string, state: import("@shared/types").RepoWorktreeState, extra: Partial<import("@shared/types").RepoWorktree> = {}) =>
    ({ id, path: `${root}/.worktrees/${id}`, branch: `office/${id}`, state, ahead: 0, dirty: state === "dirty", removableByHand: ["removable", "missing", "task-open", "recent"].includes(state), ...extra });
  worktreeState = [
    w("t-merged", "removable", { task: { id: "t-merged", title: "Fix tower stairs", status: "done" } }),
    w("t-review", "task-open", { task: { id: "t-review", title: "Cafe lobby", status: "review" } }),
    w("t-busy", "in-use", { task: { id: "t-busy", title: "Worktree cleanup", status: "in_progress" } }),
    w("t-wip", "dirty"),
    w("t-ahead", "unmerged", { ahead: 3 }),
    w("r-x8f2k1m0qa", "recent"),
  ];
}
if (repoState[0]) seedWorktrees(repoState[0].path);
let scriptsState: RepoScript[] = [
  { id: "s-1", label: "Pull", script: "set -eu\ngit pull --ff-only\ngit status -sb", note: "fast-forward only", by: "human", updatedAt: Date.now() - 86_400_000, enabled: true },
  { id: "s-2", label: "Push main", script: "git push origin main", by: "Ada@Studio", updatedAt: Date.now() - 60_000, enabled: false },
];
const scriptRuns: RepoScriptRun[] = [
  { id: "r1", agentId: "a1", agentName: "Ada", repoKey: "", root: "/Users/me/dev/app", scriptId: "s-1", label: "Pull", script: "git pull --ff-only", origin: "web", startedAt: Date.now() - 300_000, endedAt: Date.now() - 297_000, exit: 0, status: "ok", output: "Updating 1a2b3c4..5d6e7f8\nFast-forward\n src/main.ts | 4 ++--\n 1 file changed, 2 insertions(+), 2 deletions(-)\n## main...origin/main", lines: 5, dropped: 0, timeoutSec: 600 },
  { id: "r2", agentId: "a1", agentName: "Ada", repoKey: "", root: "/Users/me/dev/app", scriptId: "s-2", label: "Push main", script: "git push origin main", origin: "web", startedAt: Date.now() - 120_000, endedAt: Date.now() - 118_000, exit: 1, status: "failed", output: "To github.com:acme/app.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to 'github.com:acme/app.git'", lines: 3, dropped: 0, timeoutSec: 600, repoState: ["ahead:2", "behind:1", "index-lock"] },
];

// 캐릭터 묶음 zip: gui 스텝은 `window.__guiCharacterZip.exported`로 내보낸 파일 이름을 본다.
// 가져오기 zip에는 이미 있는 이름(Bo)·새 캐릭터 둘·잘못된 파일·읽지 못한 파일이 들어 있다.
const characterZipExports: { defaultName: string; names: string[] }[] = [];
(window as unknown as { __guiCharacterZip: unknown }).__guiCharacterZip = { exported: characterZipExports };
const fakeBundle = (name: string, role: string, seed: string, archetype?: string) =>
  JSON.stringify({ kind: "agent-office.character", schemaVersion: 1, profile: { name, role, seed, ...(archetype ? { archetype } : {}) } });

const impl: Partial<AgentOfficeApi> = {
  // ── 부팅 ──
  async loadState() { return state; },
  async saveState(next) { state = next; },
  async getAppSettings() { return { firstRun: scenario.settings.firstRun, settings }; },
  // ── 앱 업데이트(시나리오 설정에 updateCheckEnabled가 없어 시작 시 확인은 돌지 않는다) ──
  async checkAppUpdate() {
    return {
      current: __APP_VERSION__,
      latest: "9.9.0",
      newer: true,
      notes: "- Team discussion: role agents discuss with a moderator\n- Web dashboard: check status from a phone\n\n### Install\n- macOS (Apple Silicon only): `agent-office_9.9.0_aarch64.dmg`",
      pageUrl: "https://github.com/bugcaptor/agent-office/releases/tag/v9.9.0",
      publishedAt: "2026-12-03T00:00:00Z",
      asset: { name: "agent-office_9.9.0_aarch64.dmg", size: 15_697_148 },
    };
  },
  async downloadAppUpdate(onProgress) {
    const total = 15_697_148;
    for (const step of [0, 0.4, 0.8, 1]) {
      onProgress({ received: Math.round(total * step), total });
      await new Promise((r) => setTimeout(r, 150));
    }
    return "9.9.0";
  },
  async setAppSettings(patch) {
    settings = { ...settings, ...patch };
    emitTauriEvent(Events.appSettingsChanged, settings);
  },
  async adoptDetachedSessions() {
    // 브리지가 붙은 뒤 불리므로 알림은 여기서 흘린다.
    setTimeout(() => scenario.notifications.forEach((n) => emitTauriEvent(Events.notificationNew, n)), 0);
    return scenario.adopted;
  },
  async handoffSupported() { return false; },
  async listAvailableShells() { return []; },
  async loadUsageSnapshot() { return rebaseUsage(scenario.usage); },
  async loadAwards() { return scenario.awards; },
  async finalizeAward() { return scenario.awards; },
  async loadAwardPortrait() { return null; },
  async loadSessionTurns() { return []; },
  async loadSessionEvents() { return []; },
  async loadRoles() { return structuredClone(roles); },
  async saveRoles(file) { roles = structuredClone(file); },
  async scanRoleInbox() { return null; },
  async loadDiscussions() { return structuredClone(discussions); },
  async saveDiscussion(next) {
    const copy = structuredClone(next);
    discussions = discussions.some((d) => d.id === next.id) ? discussions.map((d) => (d.id === next.id ? copy : d)) : [...discussions, copy];
  },
  async deleteDiscussion(id) { discussions = discussions.filter((d) => d.id !== id); delete discussionMemos[id]; },
  async saveDiscussionMemo(id, markdown) {
    if (!discussions.some((d) => d.id === id)) throw new Error("discussion-memo-missing");
    discussionMemos[id] = markdown;
    return `${FAKE_MEMO_DIR}/${id}.md`;
  },
  async loadDiscussionMemo(id) { return discussionMemos[id] ?? null; },
  async openDiscussionMemo(id) {
    if (discussionMemos[id] === undefined) throw new Error("discussion-memo-not-found");
    discussionMemosOpened.push(id);
  },
  async openDiscussionTranscript(id, markdown) { discussionTranscriptsOpened.push({ id, markdown }); },
  // 발언에 `.png` 경로가 적혀 있으면 그 자리에 가짜 그림을 둔다(속기록 그림 미리보기 화면 확인용).
  async discussionImages(id) {
    const d = discussions.find((x) => x.id === id);
    return (d?.transcript ?? []).flatMap((u, index) => {
      const sources = [...u.text.matchAll(/[\w./-]+\.png\b/g)].map((m) => m[0]);
      return sources.length ? [{ index, images: sources.map((source, n) => ({ n, source, mediaType: "image/png" })) }] : [];
    });
  },
  async discussionImage() { return CHAT_IMAGE; },
  async loadWorkItems() { return structuredClone(workItems); },
  async saveWorkItems(next, expectedItems) {
    if (expectedItems && !sameWorkValue(expectedItems, workItems)) throw "work-items-changed";
    workItems = structuredClone(next);
  },
  async loadSessionSummaries() { return []; },
  async appendSessionSummaries() {},
  async loadWorkLogs() { return {}; },
  async autoRunReport(taskId) { return scenario.workReports?.[taskId] ?? null; },
  async saveWorkLog() {},
  async scanWorkInbox() { return []; },
  // 플랜 마크다운: 실제 검사는 Rust(`plan_md`) 몫이라 화면 확인용으로 ## 단계 수만 센 미리보기를 돌려준다.
  async planMdResolve({ markdown }) {
    const lines = markdown.split("\n");
    const title = lines.find((l) => /^# /.test(l))?.slice(2).trim() ?? "";
    const steps = lines.filter((l) => /^## /.test(l)).map((l) => l.slice(3).trim());
    if (!title) return { ok: false, issues: [{ code: "missing-title", message: "no title" }] };
    if (!steps.length) return { ok: false, issues: [{ code: "no-steps", message: "no steps" }] };
    const existing = /^id:\s*(\S+)/m.exec(markdown)?.[1];
    return { ok: true, change: {
      rootId: existing ?? "t-new", rootTitle: title, createdPlan: !existing, unchanged: existing ? 1 : 0, warnings: [], deletes: [],
      updates: existing ? [{ id: existing, title, fields: ["body"], patch: {} }] : [],
      creates: [...steps.map((s, n) => ({ id: `t-s${n}`, title: s, body: "", dependsOn: [], plan: false })), ...existing ? [] : [{ id: "t-new", title, body: "", dependsOn: [], plan: true }]],
    } };
  },
  async planMdExport(rootId) {
    const root = workItems.find((i) => i.id === rootId);
    return `# ${root?.title ?? "Plan"}\n\n\`\`\`plan\nid: ${rootId}\nstatus: todo\n\`\`\`\n\n${root?.body ?? ""}\n\n## Step\n\nDo it.\n`;
  },
  async planMdTemplate() { return "<!--\nTemplate\n-->\n\n# Plan title\n\n\`\`\`plan\nrepo: .\n\`\`\`\n\nGoal and context.\n\n## First step\n\nWhat to do.\n\n## Second step\n\nNext.\n"; },
  async savePlanMdFile(defaultName) { return `/tmp/${defaultName}`; },
  async openPlanMdFile() { return null; },
  async scanDiscussionInbox() { return []; },
  async repositoryAuditList() { return auditRepos; },
  async repositoryAuditPush(path) {
    // 푸시 버튼 흐름을 화면에서 확인할 수 있게 잠깐 기다렸다가 성공시킨다.
    await new Promise((r) => setTimeout(r, 400));
    auditRepos = auditRepos.map((r) => (r.path === path ? { ...r, ahead: 0 } : r));
    return auditRepos.find((r) => r.path === path)!;
  },
  async listClaudeResumeSessions() { return {}; },
  async setKeepAwake() {},
  async setMascotVisible() {},
  // 마스코트 창 리사이즈 — 헤드리스 페이지는 창이 아니라 뷰포트라 할 일이 없다.
  async setMascotLayout() {},
  async mascotActivate() {},
  // 워크트리(`…/.worktrees/<이름>`) 안이면 브랜치 `office/<이름>`, main에 병합 안 된 커밋 2개.
  async workdirGitBranch(root) {
    const wt = /\/\.worktrees\/([^/]+)/u.exec(root ?? "")?.[1];
    return wt
      ? { isRepo: true, branch: `office/${wt}`, base: { name: "main", ahead: 2 } }
      : { isRepo: true, branch: "main", upstream: { name: "origin/main", ahead: 2, behind: 1 }, base: null };
  },
  // 워크트리 안 폴더를 떠나면(새 폴더가 그 워크트리 밖) 병합 안 된 커밋 2개·변경 있음.
  async worktreeLeavingWork(paths, target) {
    const out: import("@shared/types").WorktreeWork[] = [];
    for (const p of paths) {
      const m = /^(.*)\/\.worktrees\/([^/]+)/u.exec(p);
      if (!m) continue;
      const path = `${m[1]}/.worktrees/${m[2]}`;
      if ((target && (target === path || target.startsWith(`${path}/`))) || out.some((w) => w.path === path)) continue;
      out.push({ root: m[1], path, id: m[2], branch: `office/${m[2]}`, ahead: 2, dirty: true });
    }
    return out;
  },
  async markdownListFiles() { return { files: [{ relPath: "docs/plan.md", name: "plan.md" }], truncated: false }; },
  async markdownReadFile() { return { content: markdownSample, version: "v1" }; },
  async markdownWriteFile() { return { version: "v2" }; },
  async docViewOpen(root, relPath) { docViewOpened.push(`${root}/${relPath}`); },

  // ── 캐릭터 그림 ── (없으면 시드로 절차 생성)
  async loadPortrait() { return null; },
  async loadSprite() { return null; },
  async loadMinimi() { return null; },
  async savePortrait() {},
  async saveSprite() {},
  async saveMinimi() {},
  async deletePortrait() {},
  async deleteSprite() {},
  async deleteMinimi() {},
  async exportCharactersZip(defaultName, _filterName, entries) {
    characterZipExports.push({ defaultName, names: entries.map((e) => e.name) });
    return `/Users/me/Downloads/${defaultName}`;
  },
  // 한 개짜리 가져오기: 이미 있는 이름(Bo)의 번들이라 덮어쓰기·추가를 묻는다.
  async importCharacterFile() { return fakeBundle("Bo", "Reviewer", "zz9"); },
  async importCharactersZip() {
    return {
      entries: [
        { name: "team/Bo.aoc.json", content: fakeBundle("Bo", "Reviewer", "zz9") },
        { name: "team/Mina.aoc.json", content: fakeBundle("Mina", "Designer", "mina42", "cat") },
        { name: "team/Rex.aoc.json", content: fakeBundle("Rex", "Ops", "rex77", "robot") },
        { name: "team/notes.json", content: "{\"hello\": 1}" },
      ],
      skipped: ["team/huge.aoc.json"],
    };
  },

  // ── 세션 ──
  // 업무 보내기 대상: 세션이 있으면 그 폴더가 다르면 재시작이 필요하다(CLI 실행 여부는 보지 않는다).
  async inspectWorkSendTarget(agentId, cwd) {
    const sessionId = sessions.get(agentId);
    if (!sessionId) return { humanInputRevision: 0, restartRequired: false, hasUncommitted: false };
    const dir = sessionDirs.get(agentId) ?? FAKE_HOME;
    const mismatch = cwd !== undefined && (cwd === "~" ? dir !== FAKE_HOME : dir !== cwd);
    return { sessionId, humanInputRevision: 0, restartRequired: mismatch, hasUncommitted: false, ...cwd !== undefined ? { cwdMismatch: mismatch } : {} };
  },
  async createSession(agentId, opts) {
    if (opts?.replaceSessionId) {
      if (sessions.get(agentId) !== opts.replaceSessionId) throw new Error("session-replacement-changed");
      emitSessionState(agentId, "disposed");
      backlog.delete(agentId);
    }
    const sessionId = `s${sessionSeq++}`;
    sessions.set(agentId, sessionId);
    const cwd = opts?.cwd || FAKE_HOME;
    sessionDirs.set(agentId, cwd);
    createSessionRequests.push({ agentId, cwd: opts?.cwd });
    if (opts?.replaceSessionId) {
      emitSessionState(agentId, "running");
      pushOutput(agentId, `\x18\x1bc${cwd === FAKE_HOME ? "~" : cwd} $ `);
      return { sessionId, state: "running" };
    }
    setTimeout(() => {
      emitSessionState(agentId, "running");
      pushOutput(agentId, `\x1b[1;34m${cwd === FAKE_HOME ? "~" : cwd}\x1b[0m \x1b[1;32m$\x1b[0m `);
    }, 0);
    return { sessionId, state: "starting" };
  },
  // 태스크 대화: 세션을 띄우고 첫 프롬프트를 넣은 것처럼 맥락 요약을 찍는다.
  async openTaskChat(request) {
    const agentId = `task-chat-${request.taskId}`;
    const sessionId = `s${sessionSeq++}`;
    sessions.set(agentId, sessionId);
    taskChatRequests.push(request);
    emitSessionState(agentId, "running");
    pushOutput(agentId, `\x1b[1;36m> ${request.context.task.title}\x1b[0m\r\n${request.cwd ?? "~"} · ${request.agent.cli}\r\n`);
    return { agentId, sessionId };
  },
  // 일반 에이전트: 세션을 띄우고 지시를 넣은 것처럼 찍는다.
  async openOfficeAgent(request) {
    const agentId = "office-agent";
    const sessionId = `s${sessionSeq++}`;
    sessions.set(agentId, sessionId);
    emitSessionState(agentId, "running");
    pushOutput(agentId, `\x1b[1;36m> ${request.prompt}\x1b[0m\r\n${request.cwd ?? "~"} · ${request.agent.cli}\r\n`);
    return { agentId, sessionId };
  },
  // 토의 참가자 세션: 세션을 띄우고 첫 프롬프트를 넣은 것처럼 주제를 찍는다.
  async openDiscussionSession(request) {
    const agentId = discussionSessionAgentId(request.discussionId, request.agentId);
    if (!agentId) throw new Error("discussion-session-invalid-id");
    const discussion = discussions.find((d) => d.id === request.discussionId);
    const cli = discussion?.participants.find((p) => p.agentId === request.agentId)?.agent.cli ?? "claude";
    const sessionId = `s${sessionSeq++}`;
    sessions.set(agentId, sessionId);
    discussionSessionRequests.push(request);
    emitSessionState(agentId, "running");
    pushOutput(agentId, `\x1b[1;35m# ${discussion?.topic ?? request.discussionId}\x1b[0m\r\n${discussion?.cwd ?? "~"} · ${cli}\r\n`);
    return { agentId, sessionId, submittedAt: Date.now(), collection: discussionCollectionMode(cli), observed: true };
  },
  async sendDiscussionTurn(request) {
    pushOutput(request.agentId, `\r\n> ${request.text}\r\n`);
    return { sessionId: request.sessionId, submittedAt: Date.now() };
  },
  async collectDiscussionUtterance() { return null; },
  async disposeSession(agentId) {
    emitSessionState(agentId, "exited");
    sessions.delete(agentId);
  },
  writeInput(agentId, data, source = "human") {
    // 사람이 친 글자만 메아리친다. 엔터는 줄바꿈 + 새 프롬프트.
    if (source === "human") pushOutput(agentId, data.replace(/\r/g, "\r\n\x1b[1;32m$\x1b[0m "));
  },
  resize() {},
  onData(agentId, cb) {
    const subs = outputSubs.get(agentId) ?? new Set();
    outputSubs.set(agentId, subs);
    subs.add(cb);
    const replay = backlog.get(agentId);
    if (replay) setTimeout(() => subs.has(cb) && cb(replay, byteLength(replay)), 0);
    return () => { subs.delete(cb); };
  },
  onSessionState: (cb) => subscribe(Events.sessionState, cb),
  onAgentCli: (cb) => subscribe(Events.agentCli, cb),
  // 따로 정하지 않으면 되찾은 세션은 모두 Claude가 떠 있는 것으로 본다(책상에 앉는다).
  async getAgentClis() { return Object.entries(scenario.agentClis ?? Object.fromEntries(scenario.adopted.map((s) => [s.agentId, "claude"]))).map(([agentId, cli]) => ({ agentId, cli })); },
  onNotification: (cb) => subscribe(Events.notificationNew, cb),
  onNotificationCleared: (cb) => subscribe(Events.notificationCleared, cb),
  onActivity: (cb) => subscribe(Events.activityEvent, cb),
  onTurnUsage: (cb) => subscribe(Events.turnUsage, cb),
  onLinkTask: (cb) => subscribe(Events.linkTask, cb),
  onFileTransfers: (cb) => subscribe(Events.fileTransfers, cb),
  onFileReceived: (cb) => subscribe(Events.fileReceived, cb),
  onLinkDiscussionSession: (cb) => subscribe(Events.linkDiscussionSession, cb),
  onAppSettingsChanged: (cb) => subscribe(Events.appSettingsChanged, cb),
  appendSessionTurn() {},
  async listNotifications(agentId) { return scenario.notifications.filter((n) => n.agentId === agentId); },
  clearNotifications() {},
  setBadgeCount() {},
  async listSessionLogs() { return { total: 0, items: [] }; },

  // ── 패널·다이얼로그 ──
  async loadDiary() { return []; },
  async loadMemo() { return memo(); },
  async saveMemo() {},
  async listMemoArchive() { return []; },
  async archiveMemoSheet() { return memo(); },
  async deleteMemos() {},
  async apiKeyStatus() {
    return {
      anthropicSet: false,
      anthropicFromEnv: false,
      openrouterSet: false,
      openrouterFromEnv: false,
      opencodeSet: false,
      opencodeFromEnv: false,
    };
  },
  async controlStatus() {
    return { enabled: false, running: false, approved: false, port: null, appDataDir: "/tmp/gui-harness" };
  },
  async webDashStatus() {
    return fakeWebDash();
  },
  async webDashPairApprove(requestId, level) {
    const status = fakeWebDash();
    const req = status.pending.find((p) => p.id === requestId);
    if (!req) throw new Error("pair-gone");
    const now = Date.now();
    webDashState = {
      ...status,
      pending: status.pending.filter((p) => p.id !== requestId),
      devices: [{ id: `d-${req.id}`, name: req.name, level, createdAt: now, lastSeenAt: now, lastIp: req.ip, tailnetUser: req.tailnetUser }, ...status.devices],
    };
    return webDashState;
  },
  async webDashPairDeny(requestId) {
    const status = fakeWebDash();
    webDashState = { ...status, pending: status.pending.filter((p) => p.id !== requestId) };
    return webDashState;
  },
  async webDashDeviceLevel(deviceId, level) {
    const status = fakeWebDash();
    webDashState = { ...status, devices: status.devices.map((d) => (d.id === deviceId ? { ...d, level } : d)) };
    return webDashState;
  },
  async webDashDeviceRename(deviceId, name) {
    const status = fakeWebDash();
    webDashState = { ...status, devices: status.devices.map((d) => (d.id === deviceId ? { ...d, name } : d)) };
    return webDashState;
  },
  async webDashDeviceRevoke(deviceId) {
    const status = fakeWebDash();
    webDashState = { ...status, devices: status.devices.filter((d) => d.id !== deviceId) };
    return webDashState;
  },
  async webDashDeviceRevokeAll() {
    webDashState = { ...fakeWebDash(), devices: [] };
    return webDashState;
  },
  async webDashAudit() {
    const now = Date.now();
    return [
      { at: now - 20_000, kind: "pair-request", device: "iPad · Chrome", ip: "100.101.2.14", detail: "me@example.com" },
      { at: now - 5 * 60_000, kind: "new-ip", device: "iPhone · Safari", ip: "100.101.2.9", detail: "192.168.0.21" },
      { at: now - 40 * 60_000, kind: "tailnet-forbidden", ip: "100.88.1.2" },
      { at: now - 3 * 3600_000, kind: "pair-approve", device: "iPhone · Safari", ip: "192.168.0.21", detail: "control" },
    ];
  },
  async webDashPublishLabels() {},
  async officeScenePublish() {},
  async linkStatus() {
    // 호스트 모드 화면: 붙은 기기 하나·끊긴 기기 하나·떠 있는 코드. 코드는 지금부터 5분.
    const { client: _client, ...status } = linkStatusFixture as LinkStatus;
    return { ...status, host: status.host && { ...status.host, pairing: { code: "ABCDEFGH", expiresAt: Date.now() + 5 * 60_000 } } };
  },
  async linkWork() { return {}; },
  async filesStatus() {
    return { config: { receiveEnabled: true }, receiveDir: "/Users/me/Downloads/Agent Office", machineId: "m-host", machineName: "Studio", linked: true };
  },
  async filesConfigure(config) {
    return { config, receiveDir: config.receiveDir ?? "/Users/me/Downloads/Agent Office", machineId: "m-host", machineName: "Studio", linked: true };
  },
  async peerConfig() { return { enabled: false }; },
  async peerConfigure(config) { return config; },
  async filesTargets() { return scenario.fileTargets ?? []; },
  async filesList() { return scenario.fileTransfers ?? []; },
  async filesSend(request) {
    const target = (scenario.fileTargets ?? []).find((t) => t.machineId === request.machineId && t.agentId === request.agentId);
    return {
      id: "f-new", createdAt: Date.now(), updatedAt: Date.now(),
      from: { machineId: "m-host", machineName: "Studio" },
      to: { machineId: request.machineId, machineName: target?.machineName ?? "?", agentId: request.agentId, agentName: target?.agentName },
      items: request.paths.map((p) => p.split("/").pop() ?? p), files: [], totalBytes: 0, doneBytes: 0,
      state: "preparing", notify: request.notify, via: "app",
    };
  },
  async filesCancel() {},
  async filesResume() {},
  async filesForget() {},
  async filesPick() { return ["/Users/me/proj/report.pdf"]; },
  async filesReveal() {},
  async repoMemoOverview() {
    return {
      ...memoStatus,
      repos: [
        { key: MEMO_REPO.key, name: MEMO_REPO.name, kind: "remote", entries: memoState.entries.length, contextUpdatedAt: memoState.context?.updatedAt ?? null, characters: ["Ada", "Bo"] },
        { key: "local:m-host:/Users/me/notes", name: "notes · Studio", kind: "local", entries: 0, contextUpdatedAt: null, characters: ["Cleo"] },
      ],
    };
  },
  async repoMemoRepoOf() { return MEMO_REPO; },
  async repoMemoRead(repo) {
    if (repo.key !== MEMO_REPO.key) return { ...memoStatus, key: repo.key, name: repo.name, kind: repo.kind, context: null, entries: [], rev: "empty" };
    return memoScreen();
  },
  async repoMemoWrite(request) {
    memoWrites.push(request);
    const current = request.op === "context-set" || request.op === "context-append"
      ? memoState.context?.rev ?? ""
      : memoState.entries.find((e) => "id" in request && e.id === request.id)?.rev ?? "";
    if (request.base !== undefined && !request.force && current !== request.base) throw new Error("repo-memo-conflict: changed elsewhere");
    const at = new Date().toISOString();
    const by = "human@Studio";
    const rev = () => `r${++memoRevs}`;
    if (request.op === "add") {
      const id = request.id || `m-${memoRevs + 10}`;
      memoState.entries = [{ id, title: request.title, summary: request.summary, body: request.body, updatedAt: at, updatedBy: by, rev: rev() }, ...memoState.entries.filter((e) => e.id !== id)];
      return { id, queued: false, online: true };
    }
    if (request.op === "edit") {
      const e = memoState.entries.find((x) => x.id === request.id);
      if (!e) throw new Error("repo-memo-not-found: no such entry");
      Object.assign(e, { title: request.title ?? e.title, summary: request.summary ?? e.summary, body: request.body ?? e.body, updatedAt: at, updatedBy: by, rev: rev() });
      return { id: e.id, queued: false, online: true };
    }
    if (request.op === "delete") {
      memoState.entries = memoState.entries.filter((e) => e.id !== request.id);
      return { id: request.id, queued: false, online: true };
    }
    memoState.context = { text: request.text, updatedAt: at, updatedBy: by, rev: rev() };
    return { id: "context", queued: false, online: true };
  },
  /** 폴더 고르기 창: 스크립트가 `pickNextDirectory`로 정한 경로(없으면 취소). */
  async pickDirectory() { const path = nextPickedDir; nextPickedDir = null; return path; },
  // 저장소 등록부: 메모 저장소 하나.
  async repoList() { return repoState.map((r) => ({ ...r })); },
  async repoAdd(path) {
    const name = path.split("/").filter(Boolean).pop() ?? path;
    if (repoState.some((r) => r.path === path)) throw "repo-exists";
    const entry = { id: `r-${repoState.length + 1}`, key: `local:fake:${path}`, name, path, kind: "local" as const, order: Math.max(-1, ...repoState.map((r) => r.order)) + 1 };
    repoState.push(entry);
    return entry;
  },
  async repoRename(id, name) {
    const r = repoState.find((e) => e.id === id);
    if (!r) throw "repo-not-found";
    r.name = name.trim();
    return { ...r };
  },
  async repoSetWorktree(id, worktree) {
    const r = repoState.find((e) => e.id === id);
    if (!r) throw "repo-not-found";
    if (worktree === null) delete r.worktree; else r.worktree = worktree;
    return { ...r };
  },
  async repoSetNote(id, note) {
    const r = repoState.find((e) => e.id === id);
    if (!r) throw "repo-not-found";
    if (note.trim()) r.note = note.trim(); else delete r.note;
    return { ...r };
  },
  async repoSetDefaultCheckout(id) {
    const entry = repoState.find((r) => r.id === id);
    if (!entry) throw "repo-not-found";
    for (const r of repoState.filter((r) => r.key === entry.key)) r.alternate = r.id !== id;
    return repoState.map((r) => ({ ...r }));
  },
  async repoRemove(id) {
    const removed = repoState.find((r) => r.id === id);
    repoState = repoState.filter((r) => r.id !== id);
    if (removed && !removed.alternate) {
      const next = repoState.filter((r) => r.key === removed.key).sort((a, b) => a.id.localeCompare(b.id))[0];
      if (next) next.alternate = false;
    }
    return repoState.map((r) => ({ ...r }));
  },
  async repoReorder(ids) {
    for (const r of repoState) r.order = ids.indexOf(r.id);
    repoState.sort((a, b) => a.order - b.order);
    return repoState.map((r) => ({ ...r }));
  },
  async repoMigrationNotice() { return null; },
  async repoWorktrees(id) {
    const entry = repoState.find((r) => r.id === id);
    if (!entry) throw "repo-not-found";
    return worktreeState.filter((w) => w.path.startsWith(entry.path));
  },
  async repoWorktreesClean(id, options) {
    const entry = repoState.find((r) => r.id === id);
    if (!entry) throw "repo-not-found";
    const gone = worktreeState.filter((w) => w.path.startsWith(entry.path) && (!options?.only || w.id === options.only) && (!options?.ids || options.ids.includes(w.id))
      && (options?.byHand ? w.removableByHand : w.state === "removable" || w.state === "missing")).map((w) => w.id);
    worktreeState = worktreeState.filter((w) => !gone.includes(w.id));
    return { removed: gone, failed: [], remaining: worktreeState.filter((w) => w.path.startsWith(entry.path)) };
  },
  async repoDetailExtra(id) {
    const entry = repoState.find((r) => r.id === id);
    if (!entry) throw "repo-not-found";
    const now = Date.now();
    return {
      memo: { enabled: true, available: entry.kind !== "folder", entries: entry.kind === "folder" ? [] : [
        { id: "m1", title: "Release checklist", summary: "Bump version, tag, and run the signing script.", updatedAt: now - 3600_000, updatedBy: "Ada" },
        { id: "m2", title: "Flaky test", summary: "send_and_machines_roundtrip sometimes fails in the full run.", updatedAt: now - 86_400_000, updatedBy: "Bo" },
      ] },
      scripts: { enabled: 1, total: 2 },
      sessions: [{ agentId: "p1", name: "Ada", sessionId: "s-1", startedAt: now - 7200_000, modifiedAt: now - 600_000, cwd: entry.path }],
      git: entry.kind === "folder" ? null : {
        branch: "main", ahead: 1, behind: 0, changes: [{ path: "src/renderer/office/tower/TowerScene.ts", status: "modified", xy: " M" }, { path: "docs/guide.md", status: "modified", xy: " M" }],
        changeCount: 2, truncated: false,
        commits: [{ hash: "6730b52", subject: "Web repos tab", author: "me", date: "2026-12-05" }, { hash: "e058000", subject: "Repo registry tab", author: "me", date: "2026-12-04" }],
      },
    };
  },
  async repoPrepareWork(_taskId, repo) {
    if (!repo || repo.none) return "/Users/fake";
    const entry = repoState.find((r) => r.key === repo.key && (repo.repoId ? r.id === repo.repoId : !r.alternate));
    if (!entry) throw "work-repo-missing";
    return repo.subpath ? `${entry.path}/${repo.subpath}` : entry.path;
  },
  // 저장소 스크립트: 켠 것 하나, 에이전트가 막 만든(꺼진) 것 하나, 끝난 실행 하나.
  async repoScriptsForAgent(agentId) {
    return { agentId, repo: { key: MEMO_REPO.key, name: MEMO_REPO.name, kind: "remote" }, root: "/Users/me/dev/app", scripts: scriptsState, runs: scriptRuns, timeoutSec: 600 };
  },
  async repoScriptsAdd(_agentId, label, script, note, timeoutMin) {
    const s = { id: `s-${scriptsState.length + 1}`, label, script, note, timeoutMin, by: "human", updatedAt: Date.now(), enabled: false };
    scriptsState.push(s);
    return s;
  },
  async repoScriptsEdit(_key, id, change) {
    const s = scriptsState.find((x) => x.id === id);
    if (!s) throw new Error("repo-scripts-unknown");
    Object.assign(s, change, { by: "human", updatedAt: Date.now(), enabled: false });
    return s;
  },
  async repoScriptsDelete(_key, id) { scriptsState = scriptsState.filter((x) => x.id !== id); },
  async repoScriptsReorder() {},
  async repoScriptsSetEnabled(_key, id, enabled) { const s = scriptsState.find((x) => x.id === id); if (s) s.enabled = enabled; },
  async repoScriptsRun(agentId, scriptId) {
    const s = scriptsState.find((x) => x.id === scriptId)!;
    const run = { id: `r${scriptRuns.length + 1}`, agentId, agentName: "Ada", repoKey: MEMO_REPO.key, root: "/Users/me/dev/app", scriptId, label: s.label, script: s.script, origin: "app" as const, startedAt: Date.now(), status: "running" as const, output: "== fetch", lines: 1, dropped: 0, timeoutSec: 600 };
    scriptRuns.push(run);
    return { run };
  },
  async repoScriptsStop() {},
  async repoScriptsExplain(_agentId, runId, provider) {
    const r = scriptRuns.find((x) => x.id === runId)!;
    r.explanation = { state: "done", source: provider || "claude", text: "The push was rejected because origin/main has commits you do not have (fetch first).\nNext: run Pull, then press Push main again. If it conflicts, hand it to the character." };
    return r;
  },
  // 작업 큐 트리거: 시나리오의 목록을 이 페이지 동안 고친다. 지금 실행은 1.5초 뒤 끝나고 요청 하나를 만든 것처럼 남긴다.
  async queueTriggersList() { return structuredClone(triggerState); },
  async queueTriggerSet(rootId, change) {
    const root = workItems.find((i) => i.id === rootId && i.queue);
    if (!root) throw new Error(`queue-trigger-not-queue: ${rootId} is not a work queue on this machine's board`);
    const schedule = change.schedule === undefined ? undefined : fakeTriggerSchedule(change.schedule);
    let t = triggerState.find((x) => x.root === rootId);
    if (!t) {
      if (!change.script || !schedule) throw new Error("queue-trigger-incomplete: a new trigger needs a script and a schedule");
      t = { root: rootId, queueName: root.title, script: change.script, schedule, by: "human", updatedAt: Date.now(), enabled: false, queueExists: true,
        queueEnabled: !!root.queue?.enabled, failures: 0, maxFailures: 5, seenCount: 0, overlaps: 0, timeoutSec: 600, maxPerRun: 20 };
      triggerState.push(t);
    }
    if (change.script !== undefined) t.script = change.script;
    if (schedule) t.schedule = schedule;
    if (change.timeoutMin !== undefined) { t.timeoutMin = change.timeoutMin || undefined; t.timeoutSec = (change.timeoutMin || 10) * 60; }
    Object.assign(t, { by: "human", updatedAt: Date.now(), enabled: false, offReason: undefined, nextAt: undefined });
    triggerChanged(rootId);
    return structuredClone(t);
  },
  async queueTriggerDelete(rootId) { triggerState = triggerState.filter((x) => x.root !== rootId); triggerChanged(rootId); },
  async queueTriggerSetEnabled(rootId, enabled) {
    const t = fakeTrigger(rootId);
    if (enabled && !workItems.find((i) => i.id === rootId)?.assigneeAgentId) throw new Error("queue-trigger-no-assignee");
    Object.assign(t, { enabled, offReason: undefined, failures: enabled ? 0 : t.failures, nextAt: enabled && t.queueEnabled ? Date.now() + 30 * 60_000 : undefined });
    triggerChanged(rootId);
    return structuredClone(t);
  },
  async queueTriggerTest(rootId) {
    const t = fakeTrigger(rootId);
    const run = { id: `tt-${Date.now()}`, root: rootId, origin: "test" as const, startedAt: Date.now() - 2_000, endedAt: Date.now(), status: "ok" as const, exit: 0, folder: "/Users/me/dev/docs",
      created: [], seenSkipped: 2, carried: 0, invalidCount: 1, invalid: [{ line: 4, reason: "missing title", text: "{\"key\": \"notice:draft\"}" }],
      log: "listed 38 pages\nskipped 3 announcements", logDropped: 0, timeoutSec: t.timeoutSec };
    return {
      run,
      wouldCreate: [{ key: "page:/guide/floors:2026-12-04", title: "Reflect notice: Floor tabs", body: "https://docs.example.com/guide/floors" }],
      seen: ["notice:2-0-hotfix", "notice:2-1-release"],
      carried: [],
    };
  },
  async queueTriggerRunNow(rootId) {
    const t = fakeTrigger(rootId);
    if (!t.enabled) throw new Error("queue-trigger-disabled");
    if (t.running) throw new Error("queue-trigger-running");
    const run = { id: `tr-${Date.now()}`, root: rootId, origin: "manual" as const, startedAt: Date.now(), status: "running" as const, folder: "/Users/me/dev/docs",
      created: [], seenSkipped: 0, carried: 0, invalidCount: 0, log: "listed 38 pages", logDropped: 0, timeoutSec: t.timeoutSec };
    t.running = run;
    triggerChanged(rootId);
    setTimeout(() => {
      if (t.running?.id !== run.id) return;
      const done = { ...run, status: "ok" as const, exit: 0, endedAt: Date.now(), seenSkipped: 37, log: "listed 38 pages\nskipped 3 announcements" };
      t.running = undefined;
      t.lastRun = done;
      (triggerRuns[rootId] ??= []).push(done);
      triggerChanged(rootId);
    }, 1500);
    return structuredClone(run);
  },
  async queueTriggerStop(rootId) {
    const t = fakeTrigger(rootId);
    if (!t.running) throw new Error("queue-trigger-not-running");
    const stopped = { ...t.running, status: "stopped" as const, endedAt: Date.now() };
    t.running = undefined;
    t.lastRun = stopped;
    (triggerRuns[rootId] ??= []).push(stopped);
    triggerChanged(rootId);
  },
  async queueTriggerResetSeen(rootId) { const t = fakeTrigger(rootId); t.seenCount = 0; triggerChanged(rootId); return structuredClone(t); },
  async queueTriggerRuns(rootId) {
    const t = triggerState.find((x) => x.root === rootId);
    return structuredClone([...(triggerRuns[rootId] ?? []), ...(t?.running ? [t.running] : [])]);
  },
  async repoScriptsHandoff(_agentId, runId) { const r = scriptRuns.find((x) => x.id === runId); if (r) r.handedOffAt = Date.now(); return { outcome: "sent" }; },
  async linkTaskReport() {},
  async linkTaskStates() { return []; },
  async linkBoardList(deviceId) {
    const machine = scenario.remote?.machines.find((m) => m.deviceId === deviceId);
    if (!machine) throw new Error("link-unknown-device");
    if (oldBoards.has(deviceId)) throw new Error("link-board-unsupported");
    if (!machine.online) return offlineBoard(deviceId, machine.name);
    return structuredClone({ ...liveBoard, machine: { id: deviceId, name: machine.name }, syncedAt: Date.now() - 2000 });
  },
  async linkBoardOp(deviceId, op) {
    const machine = scenario.remote?.machines.find((m) => m.deviceId === deviceId);
    if (!machine) throw new Error("link-unknown-device");
    if (oldBoards.has(deviceId)) throw new Error("link-board-unsupported");
    if (!machine.online) throw new Error("link-board-offline");
    boardOps.push({ deviceId, op: structuredClone(op) });
    return applyBoardOp(op);
  },
  async linkRemote() {
    // `machines` 시나리오: 붙은 머신 하나(답을 기다리는 캐릭터 포함)·끊긴 머신 하나.
    return scenario.remote ?? { machines: [] };
  },
  async shellAssistGetConfig() {
    return {
      endpoints: [{ label: "4090 PC", baseUrl: "http://pc.tailnet:11434", model: "qwen2.5-coder:14b", apiKey: "", enabled: true }],
      fallbackEnabled: false,
      fallbackProvider: "openrouter",
      fallbackModel: "",
      explain: true,
    };
  },
  async shellAssistSetConfig(config) { return config; },
  async shellAssistListModels() { return ["qwen2.5-coder:14b", "qwen3:14b"]; },
  async shellAssistSuggest() {
    return { command: "du -sh * | sort -rh | head -10", explanation: "Shows the 10 largest entries in this folder.", interactive: false, risky: false, multiline: false, source: "4090 PC" };
  },
  async codexImageStatus() { return { available: false }; },
  async listProviderModels() { return []; },
  async workAgentModels() { return []; },
  async runRecipeStatus() { return null; },
  async chatViewTerminalScreen() { return null; },
  async chatViewLog(agentId, after, epoch) {
    const items = chatLog(agentId);
    const last = items[items.length - 1]?.seq ?? 0;
    return { epoch: 1, last, attached: true, items: epoch === 1 ? items.filter((i) => i.seq > (after ?? 0)) : items };
  },
  async chatViewImage() { return CHAT_IMAGE; },
  async chatViewDownload(agentId, source) {
    chatDownloads.push({ agentId, source });
    return true;
  },
  async chatViewAsks(agentId) { return chatAsks.filter((a) => a.id.startsWith(agentId + ":")); },
  async chatViewAnswer(askId, action, answers, message, agentId) {
    chatAnswers.push({ askId, action, answers, message, agentId });
    chatAsks = chatAsks.filter((a) => a.id !== askId);
  },
  async chatViewSend(agentId, text, now) {
    sentChatMessages.push({ agentId, text, now });
    // 가짜 터미널은 늘 작업 중이다 — "queue:"로 시작하면 대기열에 쌓는 길을 흉내 낸다.
    if (!now && text.startsWith("queue:")) {
      chatQueue.push({ id: `q${chatQueue.length + 1}`, text, at: Date.now() });
      return "queued";
    }
    const items = chatLog(agentId);
    items.push({ seq: (items[items.length - 1]?.seq ?? 0) + 1, role: "user", kind: "text", text, isError: false, sidechain: false });
    return "sent";
  },
  async chatViewStatus() {
    const now = Date.now();
    return { running: true, phase: "working", since: now - 42_000, outputAt: now - 300, now, queue: { items: [...chatQueue] } };
  },
  async chatViewCancelQueued(_agentId, id) {
    chatQueue = chatQueue.filter((m) => m.id !== id);
  },
  async chatViewRemoteOp(agentId, op) {
    remoteOps.push({ agentId, op });
  },
  async characterProposalsList() {
    return structuredClone(proposals);
  },
  async characterProposalImage(proposalId, kind) {
    const p = proposals.find((x) => x.id === proposalId);
    const img = p?.images.find((i) => i.kind === kind);
    if (!img || img.state !== "ready") return null;
    return kind === "portrait" ? PROPOSAL_PORTRAIT_IMG : PROPOSAL_SPRITE_IMG;
  },
  async characterProposalResolve(id, status, fieldResults, createdAgentId) {
    const idx = proposals.findIndex((p) => p.id === id);
    if (idx < 0) throw new Error("character-not-found");
    const now = Date.now();
    const resolved: CharacterProposal = {
      ...proposals[idx],
      status,
      fieldResults: structuredClone(fieldResults),
      ...(createdAgentId ? { createdAgentId } : {}),
      updatedAt: now,
      resolvedAt: now,
    };
    proposals[idx] = resolved;
    proposalResolves.push({
      id,
      status,
      fieldResults: structuredClone(fieldResults),
      createdAgentId,
    });
    emitTauriEvent(Events.characterProposalsChanged, structuredClone(proposals));
    return structuredClone(resolved);
  },
};

// ── 대화 보기(터미널 탭) 가짜 전사 ──
const CHAT_IMAGE = "data:image/svg+xml;utf8," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#9ad"/><circle cx="90" cy="90" r="50" fill="#fd6"/><rect x="170" y="50" width="110" height="80" fill="#486"/></svg>',
);
const chatLogs = new Map<string, ChatLogItem[]>();
function chatLog(agentId: string): ChatLogItem[] {
  let items = chatLogs.get(agentId);
  if (!items) {
    let seq = 0;
    const it = (o: Partial<ChatLogItem>): ChatLogItem => ({ seq: ++seq, role: "assistant", kind: "text", text: "", isError: false, sidechain: false, ...o });
    items = [
      it({ role: "user", text: "Look at this screen and fix the layout" }),
      it({ role: "user", kind: "image", image: { id: "shot", mediaType: "image/png", bytes: 1000, source: "/tmp/shot.png" } }),
      it({ text: "I'll check **the layout** first.\n\n- read the CSS\n- compare with `dash.html`\n\n```css\n.panel { display: grid; }\n```" }),
      // 사람 쪽 말에 섞인 CLI 감싸기 태그는 백엔드(`webdash::wrapped`)가 조각으로 나눠 온다.
      it({ role: "user", text: "Use this spec https://example.com/spec.\n<pasted_content id=\"44e8\">…</pasted_content>", parts: [
        { type: "text", text: "Use this spec https://example.com/spec." },
        { type: "tag", tag: "pasted_content", attrs: [["id", "44e8"]], body: "Layout rules\n\n- cards for tags\n- links for addresses (https://example.com/rules)" },
      ] }),
      it({ role: "user", text: "<task-notification>…</task-notification>", notice: true, parts: [
        { type: "tag", tag: "task-notification", fields: [["task-id", "b88xg3sqs"], ["output-file", "/tmp/claude/tasks/b88xg3sqs.output"], ["status", "failed"],
          ["summary", "Background command \"Wait until tailnet HTTPS starts responding\" failed with exit code 1"]] },
      ] }),
      it({ role: "user", text: "<command-name>/usage</command-name>", parts: [{ type: "tag", tag: "command", fields: [["name", "/usage"], ["message", "usage"], ["args", ""]] }] }),
      it({ role: "user", text: "Another Claude session sent a message:\n<agent-message …>", notice: true, parts: [
        { type: "text", text: "Another Claude session sent a message:" },
        { type: "tag", tag: "agent-message", attrs: [["from", "a7e4"]], body: "## Done\n\n- device pairing screen" },
      ] }),
      it({ kind: "tool_use", toolName: "Read", text: "src/renderer/terminal/terminal.css" }),
      it({ role: "user", kind: "tool_result", text: "1\t/* terminal */\n2\t.agent-tab-strip {" }),
      it({ kind: "tool_use", toolName: "Bash", text: "npm run typecheck" }),
      it({ role: "user", kind: "tool_result", text: "error TS2304: Cannot find name 'x'.", isError: true }),
      it({ text: "Found the cause. See [layout notes](layout-notes.md) and https://example.com/layout.", files: [{ name: "layout-notes.md" }] }),
    ];
    chatLogs.set(agentId, items);
  }
  return items;
}
let chatQueue: QueuedMessage[] = [];
let chatAsks: PendingAsk[] = [
  { id: "p1:ask-1", toolName: "AskUserQuestion", canAlways: false, sidechain: false, at: Date.now(), toolInput: { questions: [
    { question: "Which fix?", header: "Fix", multiSelect: false, options: [{ label: "Grid", description: "Rewrite with CSS grid" }, { label: "Flex", description: "Keep flexbox" }] },
  ] } },
  { id: "p1:ask-2", toolName: "Bash", canAlways: true, sidechain: false, at: Date.now(), toolInput: { command: "rm -rf dist && npm run build", description: "Clean build" } },
  // `machines` 시나리오: 다른 머신(studio-pc) 캐릭터 Ada의 권한 요청(원격 대화 보기에서 답하면 그 머신에 넘긴다).
  { id: "d-1a2b3c4d:agent-a:ask-1", toolName: "Bash", canAlways: true, sidechain: false, at: Date.now(), toolInput: { command: "cargo test --lib", description: "Run tests" } },
];
const chatAnswers: unknown[] = [];
const chatDownloads: unknown[] = [];
/** 원격 대화 보기의 세션 조작(열기·이어하기·닫기·중단). */
const remoteOps: unknown[] = [];

/** 웹 상태판 가짜 상태: 고정본에 시각만 지금 기준으로 맞춘다(등록 요청 카드·마지막 접속이 그럴듯하게 보이도록). */
let webDashState: WebDashStatus | null = null;
function fakeWebDash(): WebDashStatus {
  if (!webDashState) {
    const { error: _error, ...status } = webDashStatusFixture as WebDashStatus;
    const now = Date.now();
    webDashState = {
      ...status,
      devices: status.devices.map((d) => ({ ...d, lastSeenAt: now - 3 * 60_000 })),
      pending: status.pending.map((p) => ({ ...p, createdAt: now - 20_000 })),
    };
  }
  return webDashState;
}

export const tauriApi = new Proxy(impl, {
  get(target, key) {
    if (key in target) return target[key as keyof AgentOfficeApi];
    return async () => {
      harness.log.unfaked.push(String(key));
      throw new Error(`gui-harness: unfaked api ${String(key)}`);
    };
  },
}) as AgentOfficeApi;

Object.assign(harness, {
  pushOutput,
  /** 대화 보기에서 넣은 답(권한·질문). */
  chatAnswers,
  chatDownloads,
  remoteOps,
  /** 대화 보기 스토어(예: 탭을 대화 보기로). */
  chatViewStore: async () => (await import("../chatView/chatViewStore")).useChatViewStore,
  emitSessionState,
  emitAgentCli,
  createSessionRequests,
  /** 사무실에서 캐릭터를 누른 것과 같은 경로(`officeBus.emitAgentClicked`). */
  clickAgent: async (agentId: string) => (await import("../ipc/sessionBridge")).officeBus.emitAgentClicked(agentId),
  notify,
  /** 스크립트에서 스토어를 직접 조작할 때(예: `openTerminal`). */
  store: async () => (await import("../store/appStore")).useAppStore,
  /** Markdown 편집기 스토어(예: `openFile`). */
  markdownStore: async () => (await import("../markdown/markdownStore")).useMarkdownStore,
  docViewOpened,
  /** 태스크 대화 스토어(예: `openTaskChat`). */
  taskChatStore: async () => await import("../workpanels/taskChatStore"),
  taskChatRequests,
  /** 일반 에이전트 스토어(예: `openOfficeAgent`). */
  officeAgentStore: async () => await import("../officeAgent/officeAgentStore"),
  /** 토의 참가자 세션 스토어(예: `openDiscussionSession`). */
  discussionSessionStore: async () => await import("../discussion/discussionSessionStore"),
  /** 토의 목록 스토어와 실행기(예: 상태를 바꿔 질문 대기 장면 만들기, `startDiscussion`). */
  discussionStore: async () => await import("../discussion/discussionStore"),
  discussionRun: async () => await import("../discussion/discussionRun"),
  discussionSessionRequests,
  discussionMemos,
  discussionMemosOpened,
  discussionTranscriptsOpened,
  /** 외부 파일 쓰기처럼 백엔드 스냅샷만 교체한다. 렌더러가 poll로 받아야 한다. */
  replaceWorkItems: (items: WorkItem[]) => { workItems = structuredClone(items); },
  /** 다음 폴더 고르기 창이 돌려줄 경로. */
  pickNextDirectory: (path: string | null) => { nextPickedDir = path; },
  /** 등록부 자체가 바뀌면 이벤트를 낸다. 폴더만 사라지거나 돌아온 상황은 `notify: false`. */
  replaceRepos: (repos: RepoEntry[], notify = true) => {
    repoState = structuredClone(repos);
    if (notify) emitTauriEvent(Events.repoRegistryChanged, null);
  },
});

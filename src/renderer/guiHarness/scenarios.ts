// src/renderer/guiHarness/scenarios.ts
//
// 하네스 시나리오 — 부팅 시 가짜 백엔드가 돌려줄 초기 데이터. 응답 모양은
// Rust serde 출력과 대조되는 `@shared/contract-fixtures`를 바탕으로 만든다
// (손으로 쓴 모양이 백엔드와 어긋나 화면이 거짓으로 깨지거나 멀쩡해 보이지 않게).
// URL `?scenario=<id>&lang=<code>`로 고른다.
import { IS_WINDOWS } from "../shared/platform";
import type {
  AdoptedSessionInfo,
  RepoEntry,
  AgentProfile,
  AwardsFile,
  CharacterProposal,
  Discussion,
  DiscussionsFile,
  FileTarget,
  FileTransfer,
  GetAppSettingsResult,
  NotificationEvent,
  PersistedState,
  QueueTriggerRun,
  QueueTriggerView,
  RemoteOffice,
  UsageSnapshot,
  WorkItem,
} from "@shared/types";
import settingsFixture from "@shared/contract-fixtures/get-app-settings-result.json";
import awardsFixture from "@shared/contract-fixtures/awards-file.json";
import discussionsFixture from "@shared/contract-fixtures/discussions-file.json";
import usageFixture from "@shared/contract-fixtures/usage-snapshot.json";
import linkRemoteFixture from "@shared/contract-fixtures/link-remote.json";

export interface Scenario {
  state: PersistedState;
  settings: GetAppSettingsResult;
  awards: AwardsFile;
  usage: UsageSnapshot;
  /** sessiond에서 되찾은 것처럼 부팅 때 Running으로 시드할 세션. */
  adopted: AdoptedSessionInfo[];
  /** 에이전트 CLI가 떠 있는 캐릭터(agentId → CLI 이름). 없으면 되찾은 세션 모두 claude. */
  agentClis?: Record<string, string>;
  /** 세션 구독이 붙으면 흘려보낼 터미널 출력(agentId → ANSI 텍스트). */
  output: Record<string, string>;
  /** 부팅 직후 도착시킬 알림. */
  notifications: NotificationEvent[];
  /** 업무 패널의 저장된 업무 목록. */
  workItems: WorkItem[];
  /** 저장된 팀 토의. */
  discussions: Discussion[];
  /** 머신 연동 호스트가 받은 다른 머신 캐릭터(없으면 이 머신만). */
  remote?: RemoteOffice;
  /** 파일 보내기 대상·기록(없으면 빈 목록). */
  fileTargets?: FileTarget[];
  fileTransfers?: FileTransfer[];
  /** 업무별 작업자 보고(`office-task report`, 없으면 보고 없음). */
  workReports?: Record<string, string>;
  /** 캐릭터 설정 변경·채용 제안(`office-character`, 없으면 빈 목록). */
  characterProposals?: CharacterProposal[];
  /** 작업 큐 트리거와 큐별 최근 실행(오래된 것부터, 없으면 빈 목록). */
  queueTriggers?: QueueTriggerView[];
  queueTriggerRuns?: Record<string, QueueTriggerRun[]>;
  /** 저장소 등록부(없으면 app 하나). */
  repos?: RepoEntry[];
}

const HOST = { machineId: "m-host", machineName: "Studio" };
const PC = { machineId: "m-pc", machineName: "studio-pc" };
const FILE_TARGETS: FileTarget[] = [
  { ...HOST, local: true, online: true, receive: true },
  { ...HOST, agentId: "p1", agentName: "Ada", local: true, online: true, receive: true },
  { ...HOST, agentId: "p2", agentName: "Bo", local: true, online: true, receive: true },
  { ...PC, deviceId: "d-1a2b3c4d", local: false, online: true, receive: true },
  { ...PC, agentId: "agent-a", agentName: "Ada", deviceId: "d-1a2b3c4d", local: false, online: true, receive: true },
  { ...PC, agentId: "agent-b", agentName: "Bo", deviceId: "d-1a2b3c4d", local: false, online: true, receive: true },
  { machineId: "m-laptop", machineName: "old-laptop", deviceId: "d-9f8e7d6c", local: false, online: false, receive: false },
];
const fileEntry = (path: string, size: number) => ({ path, size, sha256: "0".repeat(64), mtime: 0 });
const FILE_TRANSFERS: FileTransfer[] = [
  {
    id: "f-1", createdAt: 1720000300000, updatedAt: 1720000300000, from: HOST, to: { ...PC, agentId: "agent-a", agentName: "Ada" },
    items: ["dataset"], files: [fileEntry("dataset/a.parquet", 900_000_000), fileEntry("dataset/b.parquet", 600_000_000)],
    totalBytes: 1_500_000_000, doneBytes: 630_000_000, state: "sending", notify: true, note: "Train on this split", via: "app",
  },
  {
    id: "f-2", createdAt: 1720000200000, updatedAt: 1720000200000, from: { ...PC, agentId: "agent-b", agentName: "Bo" }, to: { ...HOST, agentId: "p1", agentName: "Ada" },
    items: ["report.pdf"], files: [fileEntry("report.pdf", 2_400_000)], totalBytes: 2_400_000, doneBytes: 2_400_000, state: "done",
    notify: true, saved: ["/Users/me/Downloads/Agent Office/Ada/report.pdf"], via: "agent",
  },
  {
    id: "f-3", createdAt: 1720000100000, updatedAt: 1720000100000, from: HOST, to: PC,
    items: ["build.zip"], files: [fileEntry("build.zip", 300_000_000)], totalBytes: 300_000_000, doneBytes: 120_000_000, state: "failed",
    error: "link-device-offline", notify: false, via: "app",
  },
];

const harnessCwd = IS_WINDOWS ? "C:/tmp/gui-harness" : "/tmp/gui-harness";

const profile = (id: string, name: string, seed: string, deskIndex: number): AgentProfile => ({
  id,
  name,
  role: "engineer",
  seed,
  createdAt: 1720000000000 + deskIndex,
  deskIndex,
});

const AGENTS = [
  profile("p1", "Ada", "abc123", 0),
  profile("p2", "Bo", "zz9", 1),
  profile("p3", "Cy", "q7", 2),
];

function settings(firstRun: boolean, lang: string): GetAppSettingsResult {
  const base = settingsFixture as GetAppSettingsResult;
  return { firstRun, settings: { ...base.settings, language: lang } };
}

function base(lang: string): Scenario {
  return {
    state: { version: 1, agents: AGENTS, vacationMode: false },
    settings: settings(false, lang),
    awards: awardsFixture as AwardsFile,
    usage: usageFixture as UsageSnapshot,
    adopted: [],
    output: {},
    notifications: [],
    workItems: [],
    discussions: [],
  };
}

/** Claude 5시간 창을 96%로, 리셋을 95분 뒤로(가짜 백엔드가 시각을 지금으로 옮긴 뒤 기준). 사용량 대기 장면용. */
function nearLimitClaude(usage: UsageSnapshot): UsageSnapshot {
  const lastAttempt = usage.claudeLive.lastAttemptMs ?? 0;
  const windows = (usage.claude?.windows ?? []).map((w) => (w.kind === "session" ? { ...w, usedPercent: 96, resetsAtMs: lastAttempt + 60_000 + 95 * 60_000 } : w));
  return { ...usage, claude: usage.claude && { ...usage.claude, windows } };
}

const work = (id: string, title: string, status: WorkItem["status"], assigneeAgentId: string | undefined, order: number, extra: Partial<WorkItem> = {}): WorkItem => ({
  id, title, body: `${title} body`, status, assigneeAgentId, order, sessionIds: [], createdAt: 1720000000000 + order, updatedAt: 1720000000000 + order, ...extra,
});

const SCENARIOS: Record<string, (lang: string) => Scenario> = {
  /** 캐릭터마다 다른 프로젝트 폴더와 업무를 둔 사무실. */
  workpanels: (lang) => {
    const b = base(lang);
    const dev = IS_WINDOWS ? "C:/Users/me/dev" : "/Users/me/dev";
    // 캐릭터에는 작업 폴더가 없다: 프로젝트는 지금 세션의 시작 폴더다. p1·p2는 저장소에서, p3은 세션 없음.
    const cwds = [`${dev}/agent-office`, `${dev}/kbm-server`];
    return {
      ...b,
      adopted: cwds.map((cwd, i) => ({ agentId: AGENTS[i].id, sessionId: `s-wp${i}`, rows: 24, cols: 80, cwd })),
      settings: { ...b.settings, settings: { ...b.settings.settings } },
      usage: nearLimitClaude(b.usage),
      // 끝난 토의(결정 메모 있음)와 준비 상태 토의. 참가자 p1~p3은 AGENTS와 같다.
      discussions: (discussionsFixture as DiscussionsFile).discussions,
      workItems: [
        // w1은 p1의 지금 세션(s-wp0)에 연결돼 상세에 진행 세션 카드가 뜬다.
        work("w1", "Show project in work panel", "in_progress", "p1", 0, { sessionIds: ["s-wp0"] }),
        work("w2", "Tidy session log filters", "todo", "p1", 1),
        work("w3", "Add GUI harness scenario", "review", "p1", 2),
        work("w4", "Rebuild search index", "todo", "p2", 3, { dependsOn: ["w5"] }),
        work("w5", "DB migration", "todo", "p2", 4),
        work("w6", "Old chore", "done", "p2", 5),
        work("w7", "", "todo", undefined, 6, { body: "Unassigned note: things to sort out next sprint" }),
        // 자동 진행 루트: w4 ← w5를 Bo가 진행하다 판단자가 멈춘 상태.
        work("w8", "Ship search", "todo", "p2", 7, { dependsOn: ["w4"], body: "Keep the old index until the new one is verified.", autoRun: {
          state: "paused", judgeSessionId: "00000000-0000-4000-8000-000000000000", judgeStarted: true, judgeCli: "codex", currentId: "w5", followUps: 1,
          pauseReason: "judge-stop", pauseDetail: "The migration drops a column that production still reads. Confirm before continuing.", costUsd: 0.042, startedAt: 1720000000000,
          log: [
            { at: 1720000000000, kind: "start" },
            { at: 1720000060000, kind: "send", taskId: "w5" },
            { at: 1720000900000, kind: "followup", taskId: "w5", text: "Run the migration against a copy of the schema and report the result." },
            { at: 1720001500000, kind: "pause", text: "judge-stop" },
          ],
        } }),
        // 플랜 루트(메모 전용): w2를 마치면 끝나고 루트 자체는 실행하지 않는다.
        work("w9", "Clean up logs", "todo", "p1", 8, { dependsOn: ["w2"], plan: true, body: "Goal: session logs stay readable. Keep the old filter names working." }),
        // 사용량 대기: Cy의 플랜이 Claude 5시간 창이 모자랄 것 같아 리셋을 기다린다.
        work("w10", "Write release notes", "done", "p3", 9),
        work("w11", "Publish changelog page", "todo", "p3", 10, { dependsOn: ["w10"] }),
        work("w12", "Release 2.0", "todo", "p3", 11, { dependsOn: ["w11"], plan: true, body: "Ship docs together with the release." , autoRun: {
          state: "paused", judgeSessionId: "00000000-0000-4000-8000-000000000001", judgeStarted: true, followUps: 0, pauseReason: "usage-wait", costUsd: 0.018,
          startedAt: Date.now() - 2 * 3600_000, usageGuard: true,
          usageWait: { provider: "claude", kind: "session", label: null, nowPercent: 78.4, addPercent: 21.3, limit: 95, until: Date.now() + 95 * 60_000 + 120_000, resetsAtMs: Date.now() + 95 * 60_000, stage: "task", worker: "claude" },
          log: [
            { at: Date.now() - 2 * 3600_000, kind: "start" },
            { at: Date.now() - 2 * 3600_000 + 60_000, kind: "send", taskId: "w10" },
            { at: Date.now() - 20 * 60_000, kind: "next", taskId: "w10", text: "Notes live in docs/release-2.0.md." },
            { at: Date.now() - 20 * 60_000, kind: "pause", text: "usage-wait" },
          ],
        } }),
        // 예약: 매일 반복 템플릿(켜짐, 지난 회차 하나), CLI가 만든 꺼진 예약, 한 번 예약.
        work("w13", "Morning dependency audit", "todo", "p1", 12, { body: "Run npm audit and cargo audit; leave a task for anything new.", schedule: {
          rule: { kind: "weekly", days: [1, 2, 3, 4, 5], time: "09:00" }, enabled: true, nextAt: Date.now() + 14 * 3600_000, lastRunAt: Date.now() - 10 * 3600_000,
          lastSkip: { at: Date.now() - 34 * 3600_000, reason: "missed" },
        } }),
        work("w14", "Morning dependency audit", "review", "p1", 13, { scheduledFrom: "w13", body: "Run npm audit and cargo audit; leave a task for anything new." }),
        work("w15", "Clean build caches", "todo", "p2", 14, { schedule: { rule: { kind: "interval", minutes: 360 }, enabled: false } }),
        work("w16", "Tag release candidate", "todo", "p3", 15, { schedule: { rule: { kind: "once", at: Date.now() + 26 * 3600_000 }, enabled: true, nextAt: Date.now() + 26 * 3600_000 } }),
      ],
    };
  },
  /**
   * 저장소 등록부와 업무 화면: 저장소 셋(위층 docs-site → kbm-server → agent-office), 업무는 저장소를 들고 담당은 시작 때 정한다.
   * p1은 agent-office에서 일하는 중, p2는 kbm-server에서 답을 기다린다, p3은 쉰다.
   */
  repos: (lang) => {
    const w = SCENARIOS.workpanels(lang);
    const dev = IS_WINDOWS ? "C:/Users/me/dev" : "/Users/me/dev";
    const repo = (id: string, name: string, order: number, remote?: string): RepoEntry => ({
      id, name, order, path: `${dev}/${name}`, ...remote ? { key: remote, remoteUrl: remote, kind: "remote" as const } : { key: `local:m-host:${dev}/${name}`, kind: "local" as const },
    });
    const repos = [repo("r-ao", "agent-office", 0, "github.com/acme/agent-office"), repo("r-kbm", "kbm-server", 1, "github.com/acme/kbm-server"), repo("r-docs", "docs-site", 2)];
    const ao = { key: "github.com/acme/agent-office" };
    const kbm = { key: "github.com/acme/kbm-server" };
    return {
      ...w,
      repos,
      adopted: w.adopted.map((a, i) => ({ ...a, repoKey: [ao.key, kbm.key][i] })),
      workItems: [
        work("w1", "Show project in work panel", "in_progress", "p1", 0, { repo: ao, lastAssigneeAgentId: "p1" }),
        work("w2", "Tidy session log filters", "todo", undefined, 1, { repo: ao, lastAssigneeAgentId: "p1" }),
        work("w3", "Add GUI harness scenario", "review", undefined, 2, { repo: { ...ao, subpath: "scripts", branch: "gui" } }),
        work("w4", "Rebuild search index", "todo", undefined, 3, { repo: kbm, dependsOn: ["w5"] }),
        work("w5", "DB migration", "todo", undefined, 4, { repo: kbm }),
        work("w8", "Ship search", "todo", undefined, 5, { repo: kbm, dependsOn: ["w4"], plan: true, body: "Keep the old index until the new one is verified." }),
        work("w6", "Old chore", "done", undefined, 6, { repo: kbm, lastAssigneeAgentId: "p2" }),
        work("w7", "", "todo", undefined, 7, { repo: { none: true }, body: "Home note: things to sort out next sprint" }),
        work("w13", "Morning dependency audit", "todo", undefined, 8, { repo: ao, body: "Run npm audit and cargo audit.", schedule: { rule: { kind: "weekly", days: [1, 2, 3, 4, 5], time: "09:00" }, enabled: false } }),
      ],
    };
  },
  /**
   * 저장소 타워: 저장소 넷(아래부터 agent-office → kbm-server → docs-site → infra). agent-office에서 Ada·Dee가 일하고
   * (Dee는 desk가 모자라 2줄째), kbm-server에서 Bo가 답을 기다리며, docs-site는 검토 대기 업무만 있고(완료 안 읽음),
   * infra는 비었다. Cy는 저장소 없이(홈) 일하고 Eun·Fay는 로비에서 쉰다.
   */
  tower: (lang) => {
    const b = base(lang);
    const dev = IS_WINDOWS ? "C:/Users/me/dev" : "/Users/me/dev";
    const repo = (id: string, name: string, order: number): RepoEntry => ({
      id, name, order, path: `${dev}/${name}`, key: `github.com/acme/${name}`, remoteUrl: `github.com/acme/${name}`, kind: "remote" as const,
    });
    const repos = [repo("r-ao", "agent-office", 0), repo("r-kbm", "kbm-server", 1), repo("r-docs", "docs-site", 2), repo("r-infra", "infra", 3)];
    const names = ["Ada", "Bo", "Cy", "Dee", "Eun", "Fay", "Gus", "Hana", "Ivo"];
    const agents = names.map((n, i) => profile(`t${i + 1}`, n, `tower-${n.toLowerCase()}`, i));
    // Ada·Gus·Hana·Ivo·Dee = agent-office(책상 넷 + 한 줄 더), Bo = kbm-server, Cy = 홈.
    const at: [string, string | null][] = [["t1", "agent-office"], ["t2", "kbm-server"], ["t3", null], ["t4", "agent-office"], ["t7", "agent-office"], ["t8", "agent-office"], ["t9", "agent-office"]];
    const now = Date.now();
    return {
      ...b,
      state: { ...b.state, agents },
      repos,
      adopted: at.map(([agentId, name], i) => ({
        agentId, sessionId: `ts${i + 1}`, cols: 100, rows: 30, cwd: name ? `${dev}/${name}` : (IS_WINDOWS ? "C:/Users/me" : "/Users/me"),
        ...name ? { repoKey: `github.com/acme/${name}` } : {},
      })),
      notifications: [{ id: "tn0", sessionId: "ts2", agentId: "t2", source: "hook" as const, message: "needs input", dedupKey: "hook:ts2", at: now - 60_000 }],
      workItems: [
        work("w1", "Tower layout", "in_progress", "t1", 0, { repo: { key: "github.com/acme/agent-office" }, lastAssigneeAgentId: "t1" }),
        work("w2", "Floor signs", "todo", undefined, 1, { repo: { key: "github.com/acme/agent-office" } }),
        work("w3", "Search index", "in_progress", "t2", 2, { repo: { key: "github.com/acme/kbm-server" }, lastAssigneeAgentId: "t2" }),
        work("w4", "Release notes", "review", undefined, 3, { repo: { key: "github.com/acme/docs-site" }, lastAssigneeAgentId: "t5" }),
      ],
    };
  },
  /**
   * 저장소 30개 타워(카메라·멀리 보기·성능 확인): 위층부터 repo-30 … repo-01. 일하는 층은 repo-03·repo-12·repo-27(답 대기),
   * 나머지 캐릭터는 로비에서 쉰다. 검토 대기 업무가 있는 층이 몇 개 있다.
   */
  tower30: (lang) => {
    const t = SCENARIOS.tower(lang);
    const dev = IS_WINDOWS ? "C:/Users/me/dev" : "/Users/me/dev";
    const name = (i: number) => `repo-${String(i).padStart(2, "0")}`;
    const repos: RepoEntry[] = Array.from({ length: 30 }, (_, i) => ({
      id: `r${i + 1}`, name: name(i + 1), order: i, path: `${dev}/${name(i + 1)}`,
      key: `github.com/acme/${name(i + 1)}`, remoteUrl: `github.com/acme/${name(i + 1)}`, kind: "remote" as const,
    }));
    const at: [string, number][] = [["t1", 3], ["t4", 3], ["t2", 27], ["t7", 12], ["t8", 12]];
    const now = Date.now();
    return {
      ...t,
      repos,
      adopted: at.map(([agentId, n], i) => ({
        agentId, sessionId: `ts${i + 1}`, cols: 100, rows: 30, cwd: `${dev}/${name(n)}`, repoKey: `github.com/acme/${name(n)}`,
      })),
      notifications: [{ id: "tn0", sessionId: "ts3", agentId: "t2", source: "hook" as const, message: "needs input", dedupKey: "hook:ts3", at: now - 60_000 }],
      workItems: [5, 9, 18, 22].map((n, i) => work(`w${i + 1}`, `Review ${name(n)}`, "review", undefined, i, { repo: { key: `github.com/acme/${name(n)}` } })),
    };
  },
  /**
   * 작업 큐: Cy가 맡은 문서 사이트 큐(켜짐, 요청 하나 처리 중·대기·실패·완료 분리·재시도 한도 거절)와
   * 담당이 없어 보내지 못하는 큐, 꺼진 빈 큐. 관찰이 꺼져 있어 실행기가 하던 요청을 다시 보내지 않는다(장면 고정).
   */
  queue: (lang) => {
    const w = SCENARIOS.workpanels(lang);
    const now = Date.now();
    const docsRuns: QueueTriggerRun[] = [
      triggerRun("q1", "tr-1", now - 3 * 3600_000, { status: "failed", exit: 22, error: "queue-trigger-exit: the script exited with 22", log: "curl: (22) The requested URL returned error: 503" }),
      triggerRun("q1", "tr-2", now - 150 * 60_000, { created: [{ key: "notice:2-0-hotfix", title: "Reflect notice: 2.0 hotfix", taskId: "q5" }], seenSkipped: 34, log: "listed 35 pages\nskipped 3 announcements" }),
      triggerRun("q1", "tr-3", now - 18 * 60_000, { created: [{ key: "notice:2-1-release", title: "Reflect notice: 2.1 release", taskId: "q11" }], seenSkipped: 35, invalidCount: 1,
        invalid: [{ line: 4, reason: "missing title", text: "{\"key\": \"notice:draft\"}" }], log: "listed 37 pages\nskipped 3 announcements" }),
    ];
    const ada = { kind: "agent" as const, agentId: "p1", sessionId: "s-ada", label: "Ada@studio" };
    const bo = { kind: "agent" as const, agentId: "p2", label: "Bo@studio" };
    const remoteAgent = { kind: "agent" as const, agentId: "d-9f8e7d6c:agent-b", label: "Bo@old-laptop" };
    return {
      ...w,
      workItems: [
        ...w.workItems,
        work("q1", "Docs site updates", "todo", "p3", 20, { body: "Keep docs/ in sync with the app. Build the site with npm run docs:build before you report done.", queue: {
          enabled: true,
          current: { taskId: "q3", agentId: "p3", startedAt: now - 6 * 60_000, sentAt: now - 6 * 60_000 },
          failures: [
            { at: now - 3 * 3600_000, taskId: "q6", title: "Document the --queue flag", reason: "reported-failed", detail: "docs/work-and-cli.md has no CLI section yet. Add the section outline first, then send this again.", requester: ada, attempt: 1, delivered: true },
            { at: now - 50 * 60_000, taskId: "q4", title: "Document the --queue flag", reason: "no-report", requester: ada, attempt: 2, delivered: true },
          ],
          rejections: [{ at: now - 20 * 60_000, title: "Document the --queue flag", attempt: 4, retryOf: "q4", requester: ada, notified: true }],
        } }),
        work("q3", "Add work queue screenshots", "in_progress", "p3", 21, { queueRoot: "q1", requester: { kind: "human" }, attempt: 1, sessionIds: ["s-q3"], createdAt: now - 7 * 60_000 }),
        work("q2", "Explain floor tabs", "todo", undefined, 22, { queueRoot: "q1", requester: bo, attempt: 1, createdAt: now - 5 * 60_000 }),
        work("q7", "Fix broken link on the CLI page", "todo", undefined, 23, { queueRoot: "q1", requester: remoteAgent, attempt: 1, createdAt: now - 2 * 60_000 }),
        work("q4", "Document the --queue flag", "review", "p3", 24, { queueRoot: "q1", requester: ada, attempt: 2, retryOf: "q6", createdAt: now - 60 * 60_000 }),
        work("q6", "Document the --queue flag", "review", "p3", 25, { queueRoot: "q1", requester: ada, attempt: 1, createdAt: now - 4 * 3600_000 }),
        work("q5", "Update the guide for hot-desking", "done", "p3", 26, { queueRoot: "q1", requester: bo, attempt: 1, createdAt: now - 5 * 3600_000 }),
        work("q8", "Release notes queue", "todo", undefined, 27, { body: "Collect release note lines into CHANGELOG.md.", queue: { enabled: true } }),
        work("q9", "Add 2.1 line", "todo", undefined, 28, { queueRoot: "q8", requester: ada, attempt: 1 }),
        work("q10", "Translation queue", "todo", "p2", 29, { body: "Translate new UI strings into all six locales.", queue: { enabled: false } }),
        work("q11", "Reflect notice: 2.1 release", "todo", undefined, 22.5, { queueRoot: "q1", requester: { kind: "trigger", label: "Docs site updates" }, attempt: 1, createdAt: now - 4 * 60_000,
          body: "https://docs.example.com/notices/2-1-release changed. Update the matching pages under docs/." }),
      ],
      queueTriggers: [
        trigger("q1", "Docs site updates", {
          script: DOCS_TRIGGER, schedule: "every 30m", by: "human", updatedAt: now - 2 * 86400_000, enabled: true, queueEnabled: true,
          nextAt: now + 12 * 60_000, seenCount: 37, lastRun: docsRuns[docsRuns.length - 1],
        }),
        trigger("q10", "Translation queue", {
          script: "set -e\n# New UI strings since the last run, one request per locale file.\ngit -C \"$PWD\" diff --name-only HEAD@{1} -- src/shared/i18n/locales/en \\\n  | jq -R -c '{key: (\"i18n:\" + .), title: (\"Translate \" + .)}'",
          schedule: "daily 09:00", by: "p2", updatedAt: now - 15 * 60_000, enabled: false, queueEnabled: false,
        }),
      ],
      queueTriggerRuns: { q1: docsRuns },
      workReports: {
        q5: "status: done\nchanged: docs/guide.md hot-desking section\nverified: npm run docs:build — ok",
        q6: "status: failed\nreason: docs/work-and-cli.md has no CLI section yet. Add the section outline first, then send this again.",
      },
    };
  },
  /**
   * 작업 큐 사용량 대기: Ada가 맡은 리뷰 큐(켜짐, 트리거가 넣은 요청 둘). 관찰이 켜져 있어 실행기가 실제로 돌고,
   * Claude 5시간 창이 96%라 보내지 않고 리셋을 기다린다(실행기가 스스로 `usageWait`를 남긴다).
   */
  "queue-usage": (lang) => {
    const w = SCENARIOS.workpanels(lang);
    const now = Date.now();
    const trig = { kind: "trigger" as const, label: "Nightly review" };
    return {
      ...w,
      settings: { ...w.settings, settings: { ...w.settings.settings, observerEnabled: true } },
      workItems: [
        work("u1", "Nightly review", "todo", "p1", 0, { body: "Review yesterday's merged changes and leave findings as tasks.", queue: { enabled: true } }),
        work("u2", "Review 2026-12-03 merges", "todo", undefined, 1, { queueRoot: "u1", requester: trig, attempt: 1, createdAt: now - 30 * 60_000 }),
        work("u3", "Review 2026-12-04 merges", "todo", undefined, 2, { queueRoot: "u1", requester: trig, attempt: 1, createdAt: now - 5 * 60_000 }),
      ],
    };
  },
  /** 업무 패널 + 팀원 다섯 명. 토의 열기 대화상자를 사회자 1 + 토론자 4로 꽉 채워 보는 장면. */
  discussions: (lang) => {
    const w = SCENARIOS.workpanels(lang);
    return { ...w, state: { ...w.state, agents: [...w.state.agents, profile("p4", "Dee", "m4", 3), profile("p5", "Eun", "k5", 4)] } };
  },
  /**
   * 회의실 연출: 팀원 다섯 명, Bo(p2)만 본업 세션이 돈다. Ada가 사회자이고 Bo·Cy·Dee가 토론자인 준비 상태 토의
   * 하나 — 스크립트가 관찰을 켜고 시작하면 쉬는 Ada·Cy·Dee는 회의실로, 일하는 Bo는 자리에서 말풍선만 띄운다.
   */
  meeting: (lang) => {
    const b = base(lang);
    const now = Date.now();
    const meeting: Discussion = {
      id: "disc-meeting", topic: "Where should the release notes live?", context: "", cwd: harnessCwd,
      moderatorAgentId: "p1",
      participants: [
        { agentId: "p1", agent: { cli: "claude" } },
        { agentId: "p2", agent: { cli: "claude" } },
        { agentId: "p3", agent: { cli: "codex" } },
        { agentId: "p4", agent: { cli: "claude" } },
      ],
      limits: { maxRounds: 4, maxMinutes: 30, maxCostUsd: 5, usageGuard: false },
      state: "ready", round: 0, transcript: [], costUsd: 0, createdAt: now, updatedAt: now,
    };
    return {
      ...b,
      state: { ...b.state, agents: [...AGENTS, profile("p4", "Dee", "m4", 3), profile("p5", "Eun", "k5", 4)] },
      settings: { ...b.settings, settings: { ...b.settings.settings, observerEnabled: true } },
      adopted: [{ agentId: "p2", sessionId: "s2", cols: 100, rows: 30 }],
      output: { p2: "\x1b[1;32m$\x1b[0m cargo build\r\n   Compiling agent-office v0.1.0\r\n" },
      discussions: [meeting],
    };
  },
  /**
   * 머신 간 토의: 회의실 장면에 연동 머신(studio-pc의 Ada·Bo)을 붙이고, 토론자 둘을 그 머신 캐릭터로 둔다. 스크립트가
   * 진행 중 모습(원격 참가자가 말하는 중)으로 바꿔 회의실 분신과 회의록 보드를 본다.
   */
  "meeting-machines": (lang) => {
    const m = SCENARIOS.meeting(lang);
    const [d] = m.discussions;
    return {
      ...m,
      remote: linkRemoteFixture as RemoteOffice,
      discussions: [{
        ...d, id: "disc-machines", topic: "Which machine builds the release?",
        participants: [
          { agentId: "p1", agent: { cli: "claude" } },
          { agentId: "p3", agent: { cli: "codex" } },
          { agentId: "d-1a2b3c4d:agent-a", agent: { cli: "claude" } },
          { agentId: "d-1a2b3c4d:agent-b", agent: { cli: "codex" } },
        ],
      }],
    };
  },
  /**
   * 사람 토론자: 회의실 장면의 토의에 사람(Sol)이 토론자로 들어 있고, 사회자가 Sol을 지목해 사람 차례를 기다린다.
   * 회의록 보드의 "내 차례" 줄과 보기 창의 발언 칸을 본다.
   */
  "meeting-human": (lang) => {
    const m = SCENARIOS.meeting(lang);
    const [d] = m.discussions;
    const now = Date.now();
    const q = "Would a wiki page be easier for you to keep up to date than a file in the repo?";
    return {
      ...m,
      discussions: [{
        ...d, human: { name: "Sol", roleId: "preset-critic" }, state: "waiting_user", round: 2, startedAt: now - 600_000, activeMs: 420_000,
        transcript: [
          { at: now - 500_000, round: 1, kind: "opening", agentId: "p2", text: "Keep them in `CHANGELOG.md` so they ship with the code." },
          { at: now - 499_000, round: 1, kind: "opening", agentId: "p3", text: "A wiki page is easier for non-developers to read." },
          { at: now - 498_000, round: 1, kind: "opening", agentId: "human", text: "I read release notes on my phone, so **a web page** matters to me." },
          { at: now - 300_000, round: 2, kind: "moderator", agentId: "p1", text: `- Sol: ${q}\n- Cy: Reply to Bo.` },
        ],
        run: { phase: "speakers", seen: {}, turns: [{ agentId: "human", question: q, sentAt: now - 120_000 }, { agentId: "p3", question: "Reply to Bo." }] },
      }],
    };
  },
  /** 토의 열기 대화상자에서 다른 머신 캐릭터를 고르는 장면(업무 패널 + 연동 머신). */
  "discussions-machines": (lang) => ({ ...SCENARIOS.discussions(lang), remote: linkRemoteFixture as RemoteOffice }),
  /** 첫 실행: 캐릭터 없음, 온보딩 다이얼로그. */
  fresh: (lang) => ({ ...base(lang), state: { version: 1, agents: [] }, settings: settings(true, lang) }),
  /** 온보딩을 마친 사무실, 세션 없음. */
  office: base,
  /** 머신 연동 호스트: 붙은 머신 하나·끊긴 머신 하나의 층이 생긴다. 붙은 머신(studio-pc)은 화산 풍경을 골랐다(이 머신은 사무실). */
  machines: (lang) => {
    const remote = linkRemoteFixture as RemoteOffice;
    return {
      ...base(lang),
      remote: { ...remote, machines: remote.machines.map((m) => (m.deviceId === "d-1a2b3c4d" ? { ...m, scene: "volcano" } : m)) },
    };
  },
  /** 머신 간 파일 보내기: 이 머신·붙은 머신(캐릭터 포함)·끊긴 머신 대상과 보내는 중·받음·멈춤 기록. */
  files: (lang) => ({ ...base(lang), remote: linkRemoteFixture as RemoteOffice, fileTargets: FILE_TARGETS, fileTransfers: FILE_TRANSFERS }),
  /**
   * 머신 연동 업무 분배: 호스트 보드에 다른 머신 캐릭터(studio-pc의 Ada)에게 맡긴 플랜 단계가 있고, 이 앱이 클라이언트로
   * 받은 업무 하나가 맨 위 묶음에 있다(한 화면에서 두 쪽을 본다).
   */
  "machines-work": (lang) => {
    const b = base(lang);
    return {
      ...b,
      remote: linkRemoteFixture as RemoteOffice,
      settings: { ...b.settings, settings: { ...b.settings.settings } },
      workItems: [
        work("m1", "API: add search endpoint", "in_progress", "d-1a2b3c4d:agent-a", 0, { repo: { url: "github.com/acme/app", subpath: "server", worktree: true }, sessionIds: ["d-1a2b3c4d:s9"] }),
        work("m2", "Web: search page", "todo", "p1", 1, { dependsOn: ["m1"] }),
        work("m3", "Ship search across machines", "todo", "p1", 2, { dependsOn: ["m2"], plan: true, body: "Server on studio-pc, web here." }),
        work("t-recv1", "Fix flaky login test", "review", "p2", 3, { received: { hostName: "Studio", cwd: "/Users/me/dev/app/web", receivedAt: 1720000000000 }, sessionIds: ["s-r1"] }),
      ],
    };
  },
  /**
   * 핫데스킹: 캐릭터 12명(책상 8·10석보다 많다). 일곱이 일하고 둘이 답을 기다리고(활성 9), 하나(Jun)는 셸만 열고
   * CLI가 없어 세션이 있어도 탕비실에 있고, 둘은 세션 없이 탕비실에서 쉰다.
   * 다른 머신(crowd-pc)에도 같은 구성의 12명이 있다. 스크립트가 세션을 바꿔 자리를 넘겨주는 흐름을 본다.
   */
  crowd: (lang) => {
    const b = base(lang);
    const names = ["Ada", "Bo", "Cy", "Dee", "Eun", "Fay", "Gus", "Hana", "Ivo", "Jun", "Kai", "Lia"];
    const agents = names.map((n, i) => profile(`c${i + 1}`, n, `crowd-${n.toLowerCase()}`, i));
    const busy = agents.slice(0, 9).map((a) => a.id); // Ada..Ivo
    const now = Date.now();
    const remote = linkRemoteFixture as RemoteOffice;
    const crowdPc: RemoteOffice["machines"][number] = {
      deviceId: "d-c0ffee00", name: "crowd-pc", online: true, repos: ["github.com/crowd/api", "github.com/crowd/web", "github.com/crowd/ops"],
      floors: ["api", "web", "ops"].map((name) => ({ key: `github.com/crowd/${name}`, name, kind: "remote" })),
      characters: names.map((n, i) => ({
        id: `d-c0ffee00:r${i + 1}`, agentId: `r${i + 1}`, name: n, role: "",
        appearance: { archetype: null, seed: `remote-${n.toLowerCase()}`, colors: null },
        sessionState: i < 9 ? "running" : "exited", needsHuman: i === 7 || i === 8, liveCli: i < 9 ? "claude" : null,
        ...(i < 9 ? { repoKey: `github.com/crowd/${["api", "web", "ops"][i % 3]}` } : {}),
      })),
    };
    return {
      ...b,
      state: { ...b.state, agents },
      remote: { machines: [...remote.machines, crowdPc] },
      adopted: [...busy, "c10"].map((agentId, i) => ({ agentId, sessionId: `cs${i + 1}`, cols: 100, rows: 30 })),
      notifications: ["c8", "c9"].map((agentId, i) => ({
        id: `cn${i}`, sessionId: `cs${8 + i}`, agentId, source: "hook" as const, message: "needs input", dedupKey: `hook:cs${8 + i}`, at: now - 60_000 + i,
      })),
    };
  },
  /**
   * 건물 고르기: 이 머신 캐릭터 17명이 모두 활성, 둘은 답을 기다린다. 붙은 머신 한 대(floor-pc, 넷 중 둘이 일하고 하나가
   * 답 대기)가 옆 건물·탭으로 붙는다. 스크립트가 탭 배지·강조와 씬 밖(알림 카드)에서 고른 캐릭터의 건물로 넘어가는지를 본다.
   */
  floors: (lang) => {
    const b = base(lang);
    const names = ["Ada", "Bo", "Cy", "Dee", "Eun", "Fay", "Gus", "Hana", "Ivo", "Jun", "Kai", "Lia", "Mo", "Nia", "Oto", "Pia", "Quin"];
    const agents = names.map((n, i) => profile(`f${i + 1}`, n, `floors-${n.toLowerCase()}`, i));
    const now = Date.now();
    const floorPc: RemoteOffice["machines"][number] = {
      deviceId: "d-f100f100", name: "floor-pc", online: true, repos: ["github.com/floor/site"],
      floors: [{ key: "github.com/floor/site", name: "site", kind: "remote" }],
      characters: ["Rin", "Sol", "Tae", "Uma"].map((n, i) => ({
        id: `d-f100f100:r${i + 1}`, agentId: `r${i + 1}`, name: n, role: "",
        appearance: { archetype: null, seed: `floor-pc-${n.toLowerCase()}`, colors: null },
        sessionState: i < 3 ? "running" : "exited", needsHuman: i === 2, liveCli: i < 3 ? "claude" : null,
        ...(i < 3 ? { repoKey: "github.com/floor/site" } : {}),
      })),
    };
    return {
      ...b,
      state: { ...b.state, agents },
      remote: { machines: [floorPc] },
      adopted: agents.map((a, i) => ({ agentId: a.id, sessionId: `fs${i + 1}`, cols: 100, rows: 30 })),
      // 마지막 둘(Pia·Quin)이 답을 기다린다 — 층을 나눈 뒤 어느 층에 있든 스크립트가 찾아 본다.
      notifications: ["f16", "f17"].map((agentId, i) => ({
        id: `fn${i}`, sessionId: `fs${16 + i}`, agentId, source: "hook" as const, message: "needs input", dedupKey: `hook:fs${16 + i}`, at: now - 60_000 + i,
      })),
    };
  },
  /** 머신 연동 호스트: 연동된 머신(studio-pc)에서 보낸 캐릭터 번들이 새 캐릭터 제안으로 도착한 상태. */
  "machines-character": (lang) => {
    const b = base(lang);
    const now = Date.now();
    return {
      ...b,
      remote: linkRemoteFixture as RemoteOffice,
      characterProposals: [
        {
          id: "cp-remote-import",
          proposerAgentId: "remote:m-studio:agent-a",
          proposerName: "Mina",
          sourceMachine: "studio-pc",
          kind: "new",
          fields: {
            name: "Mina",
            role: "Build & Release Engineer",
            archetype: "elf",
            seed: "seed-mina-studio",
            colors: { hair: "#4a90d9", shirt: "#2b4162" },
            personalityPrompt: "Methodical, keeps CI green and release notes crisp.",
            keyboardSound: "topre-hhkb",
            portraitRequest: "Short blue hair, headset, warm smile",
            spriteRequest: "Navy jacket with silver pin",
          },
          images: [
            {
              kind: "portrait",
              source: "bundle",
              state: "ready",
              fileName: "cp-remote-import-portrait.png",
              sourceName: "portrait.png",
              updatedAt: now - 15_000,
            },
            {
              kind: "sprite",
              source: "bundle",
              state: "ready",
              fileName: "cp-remote-import-sprite.png",
              sourceName: "sprite.png",
              updatedAt: now - 15_000,
            },
          ],
          note: "Exported from studio-pc via office-character send",
          status: "pending",
          createdAt: now - 20_000,
          updatedAt: now - 15_000,
        },
      ],
    };
  },
  /** 캐릭터 설정 제안 승인 카드·새 캐릭터 채용·"캐릭터와 설정하기" 확인 시나리오. */
  "character-proposal": (lang) => {
    const b = base(lang);
    const now = Date.now();
    return {
      ...b,
      state: {
        ...b.state,
        agents: AGENTS.map((a, i) =>
          i === 0
            ? {
                ...a,
                archetype: "human",
                startupCommand: "echo hello",
                personalityPrompt: "Calm and direct.",
              }
            : a,
        ),
      },
      adopted: [
        { agentId: "p1", sessionId: "s1", cols: 100, rows: 30 },
        { agentId: "p2", sessionId: "s2", cols: 100, rows: 30 },
      ],
      characterProposals: [
        {
          id: "cp-demo-self",
          proposerAgentId: "p1",
          proposerName: "Ada",
          kind: "self",
          fields: {
            role: "Rust architect",
            archetype: "elf",
            colors: { hair: "#3366aa", shirt: "#224466" },
            personalityPrompt: "Concise, curious, and fond of clean abstractions.",
            startupCommand: null,
            shell: "pwsh",
          },
          images: [
            {
              kind: "portrait",
              source: "codex",
              state: "ready",
              fileName: "cp-demo-self-portrait.png",
              prompt: "Bust-up portrait of Ada with blue hair and glasses",
              updatedAt: now - 30_000,
            },
            {
              kind: "sprite",
              source: "codex",
              state: "generating",
              prompt: "16x16 elf sprite in blue cloak",
              updatedAt: now - 10_000,
            },
          ],
          note: "Adjusted role, colors, and portrait after our chat.",
          status: "pending",
          createdAt: now - 60_000,
          updatedAt: now - 10_000,
        },
        {
          id: "cp-demo-new",
          proposerAgentId: "p1",
          proposerName: "Ada",
          kind: "new",
          fields: {
            name: "Luna",
            role: "Design reviewer",
            archetype: "android",
            colors: { hair: "#b084f5", shirt: "#2d3561" },
            shell: "zsh",
            startupCommand: "npm run storybook",
          },
          images: [
            {
              kind: "sprite",
              source: "file",
              state: "ready",
              fileName: "cp-demo-new-sprite.png",
              sourceName: "luna-sprite.png",
              updatedAt: now - 20_000,
            },
          ],
          note: "Hiring a dedicated UI & pixel-art reviewer.",
          status: "pending",
          createdAt: now - 40_000,
          updatedAt: now - 20_000,
        },
      ],
    };
  },
  /** 세션 둘이 돌고 하나는 입력을 기다리는 상태. */
  working: (lang) => ({
    ...base(lang),
    adopted: [
      { agentId: "p1", sessionId: "s1", cols: 100, rows: 30 },
      { agentId: "p2", sessionId: "s2", cols: 100, rows: 30 },
    ],
    output: {
      p1: "\x1b[1;32m$\x1b[0m npm test\r\n\r\n \x1b[32m✓\x1b[0m src/a.test.ts (12)\r\n \x1b[32m✓\x1b[0m src/b.test.ts (4)\r\n\r\n Tests  16 passed\r\n\x1b[1;32m$\x1b[0m ",
      p2: "\x1b[1;36m?\x1b[0m Apply this change? (y/n) ",
    },
    notifications: [
      {
        id: "n1",
        sessionId: "s2",
        agentId: "p2",
        source: "hook",
        message: "needs input",
        dedupKey: "hook:s2",
        at: Date.now() - 60_000,
      },
    ],
  }),
};

export const SCENARIO_IDS = Object.keys(SCENARIOS);

const DOCS_TRIGGER = `set -euo pipefail
# Docs pages that changed since they were last turned into requests (announcements are left out).
curl -fsS https://docs.example.com/index.json \\
  | jq -c '.pages[] | select(.section != "announcements")
      | {key: ("page:" + .path + ":" + .updated), title: ("Reflect notice: " + .title), body: .url}'`;

function trigger(root: string, queueName: string, extra: Partial<QueueTriggerView> & Pick<QueueTriggerView, "script" | "schedule" | "by" | "updatedAt" | "enabled" | "queueEnabled">): QueueTriggerView {
  return { root, queueName, queueExists: true, failures: 0, maxFailures: 5, seenCount: 0, overlaps: 0, timeoutSec: 600, maxPerRun: 20, ...extra };
}
function triggerRun(root: string, id: string, startedAt: number, extra: Partial<QueueTriggerRun>): QueueTriggerRun {
  return { id, root, origin: "schedule", startedAt, endedAt: startedAt + 4_000, status: "ok", exit: 0, folder: "/Users/me/dev/docs", created: [], seenSkipped: 0, carried: 0, invalidCount: 0, log: "", logDropped: 0, timeoutSec: 600, ...extra };
}

export function loadScenario(id: string, lang: string): Scenario {
  const make = SCENARIOS[id];
  if (!make) throw new Error(`gui-harness: unknown scenario "${id}" (${SCENARIO_IDS.join(", ")})`);
  return make(lang);
}

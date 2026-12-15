import { workPlace } from "../repoRegistry/workPlace";
// src/renderer/webdash/webDashControl.ts
//
// 웹 상태판(브라우저)의 쓰기 요청을 받는다. 백엔드가 `web-dash-control` 이벤트로 넘기고, 여기서
// 앱 메뉴·버튼과 같은 함수를 부른 뒤 결과를 돌려준다. 백엔드 다리는 5초만 기다리므로 오래 걸리는 일
// (재시작·이어하기·보내기)은 시작만 확인하고 바로 답한다 — 결과는 웹이 상태 갱신으로 본다.
import { listen } from "@tauri-apps/api/event";
import { Events } from "@shared/ipc";
import type { WebDashControlRequest } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { useWorkItemStore } from "../workpanels/workItemStore";
import { concurrentWorkers, defaultStartAgent, recommendForStart, startCandidates, startRepoSession, startWork, workSendDisabledReason } from "../workpanels/workSendStore";
import { compareStartCandidates, inheritedRepo, repoKeyOf } from "../workpanels/workStart";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import type { WebDashStartOptions } from "@shared/types";
import { endAutoRun, pauseAutoRun, resumeAutoRun, setAutoRunUsageGuard, startAutoRun } from "../workpanels/autoRun";
import { validWorkLimits } from "../workpanels/autoRunLimits";
import { pendingPrerequisites } from "../workpanels/workDependencies";
import { importPlanMarkdown } from "../workpanels/planMarkdown";
import { hasWorkContent, type WorkItemDraft } from "../workpanels/workItemDraft";
import { disabledSchedule, enabledSchedule, scheduleTemplateOf } from "../workpanels/workSchedule";
import { guardQueue } from "../workpanels/workQueue";
import { handleDiscussionControl } from "../discussion/discussionControl";
import { isRemoteAgentId, remoteSendBlocked } from "../link/remoteWork";
import { reserveSessionReplacement, runGuardedCreateSession } from "../ipc/sessionBridge";

function fireAndForget(label: string, work: Promise<unknown>): void {
  work.catch((err: unknown) => console.warn(`web dash: ${label} failed`, err));
}

async function ensureWorkLoaded(): Promise<boolean> {
  const work = useWorkItemStore.getState();
  if (work.loaded) return true;
  await work.load();
  return useWorkItemStore.getState().loaded;
}

/** 요청 하나를 처리한다. 거절이면 이유 코드를, 성공이면 돌려줄 값을 준다. */
export async function handleWebDashControl(request: WebDashControlRequest): Promise<{ error?: string; data?: unknown }> {
  const app = useAppStore.getState();
  switch (request.op) {
    case "restart":
    case "terminate":
    case "resume": {
      const agentId = request.agentId ?? "";
      if (!app.agents[agentId]) return { error: "unknown-agent" };
      if (request.op === "restart") {
        const { restartAgentSession, sessionStartCwd } = await import("../agent/restartAgentSession");
        const cwd = sessionStartCwd(agentId);
        fireAndForget("restart", restartAgentSession(agentId, cwd ? { cwd } : undefined));
      } else if (request.op === "terminate") {
        const status = app.sessions[agentId]?.status ?? "idle";
        if (!["starting", "running"].includes(status)) return { error: "not-running" };
        const { terminateAgentSession } = await import("../agent/terminateSession");
        fireAndForget("terminate", terminateAgentSession(agentId));
      } else {
        const entries = await tauriApi.listClaudeResumeSessions();
        const entry = entries[agentId];
        if (!entry) return { error: "no-resume-session" };
        const { resumeAgentSession } = await import("../agent/resumeAgentSession");
        fireAndForget("resume", resumeAgentSession(agentId, entry.sessionId, entry.cwd));
      }
      return {};
    }
    // 터미널이 없는 캐릭터의 세션을 연다(에이전트끼리 대화가 세션 없는 상대에게 일을 맡길 때). 화면 탭은 바꾸지 않는다.
    // 다리는 5초만 기다리므로 시작만 하고 답한다 — 백엔드가 세션이 뜰 때까지 기다린다.
    // `cwd`가 있으면(대화가 지정한 저장소) 그 폴더에서만 연다. `replaceSessionId`는 셸 프롬프트만 있는 다른 폴더의
    // 터미널을 그 폴더의 새 터미널로 바꾼다(스폰이 실패하면 기존 터미널이 남는다).
    case "open-session": {
      const agentId = request.agentId ?? "";
      const agent = app.agents[agentId];
      if (!agent) return { error: "unknown-agent" };
      const cwd = request.cwd ?? undefined;
      const replaceSessionId = request.replaceSessionId;
      const status = app.sessions[agentId]?.status ?? "idle";
      if (!replaceSessionId && (status === "starting" || status === "running")) return {};
      const release = reserveSessionReplacement(agentId);
      if (!release) return { error: "work-send-busy" };
      if (!replaceSessionId) app.setSessionState({ agentId, status: "starting" });
      const created = cwd
        ? runGuardedCreateSession(agentId, { cwd }, { strictCwd: true, ...(replaceSessionId ? { replaceSessionId } : {}) })
        : runGuardedCreateSession(agentId);
      fireAndForget("open session", created.finally(release));
      return {};
    }
    case "work-create": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const work = useWorkItemStore.getState();
      const assignee = request.assigneeAgentId ?? undefined;
      if (assignee && !app.agents[assignee]) return { error: "unknown-agent" };
      const draft: WorkItemDraft = {
        title: request.title ?? "",
        body: request.body ?? "",
        status: request.status ?? "todo",
        assigneeAgentId: assignee,
        agent: request.agent ?? (request.cli ? { cli: request.cli } : undefined),
        dependsOn: request.dependsOn?.length ? request.dependsOn : undefined,
        plan: request.plan || undefined,
        maxFollowUps: request.maxFollowUps ?? undefined,
        permissionWaitMinutes: request.permissionWaitMinutes ?? undefined,
        ...(request.repo ? { repo: request.repo } : {}),
      };
      if (!hasWorkContent(draft)) return { error: "empty" };
      if (!validWorkLimits(draft)) return { error: "bad-request" };
      // `add`는 새 업무를 골라 앱에 업무 팝업을 띄운다. 웹에서 만든 업무는 앱 화면을 바꾸지 않게 고르던 것을 되돌린다.
      const selected = work.selectedId;
      const id = work.add(draft);
      if (!id) return { error: "empty" };
      if (useWorkItemStore.getState().selectedId === id) useWorkItemStore.getState().select(selected);
      await useWorkItemStore.getState().flush();
      // 담당은 시작할 때 정한다: 웹 시작 창에서 고른 캐릭터(서버가 추천으로 채운다), 옛 웹이 보낸 담당, 추천 1순위.
      const made = useWorkItemStore.getState().items.find((i) => i.id === id);
      const starter = request.agentId ?? assignee ?? (made ? defaultStartAgent(made) : undefined);
      if (request.send && starter) {
        const created = useWorkItemStore.getState().items.find((i) => i.id === id);
        if (created) {
          const all = useWorkItemStore.getState().items;
          const blocked = created.plan ? "work-send-plan-root"
            : pendingPrerequisites(created, all).length ? "work-send-blocked"
            : workSendDisabledReason(app.agents[starter]);
          if (blocked) return { error: blocked, data: { itemId: id } };
        }
        fireAndForget("work send", startWork(id, { agentId: starter, restart: request.restartConfirmed === true }));
      }
      return { data: { itemId: id } };
    }
    case "work-plan-import": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      if (typeof request.markdown !== "string" || !request.markdown.trim()) return { error: "bad-request" };
      const outcome = await importPlanMarkdown(request.markdown, { force: request.force === true, dryRun: request.dryRun === true });
      if ("error" in outcome) return { error: "work-not-loaded" };
      return { data: outcome };
    }
    case "work-edit": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const work = useWorkItemStore.getState();
      const item = work.items.find((i) => i.id === request.itemId);
      if (!item) return { error: "task-not-found" };
      const raw = request.patch;
      if (!raw) return { error: "bad-request" };
      const patch: Partial<WorkItemDraft> = {};
      if ("title" in raw && raw.title !== undefined) patch.title = raw.title;
      if ("body" in raw && raw.body !== undefined) patch.body = raw.body;
      if ("status" in raw && raw.status !== undefined) patch.status = raw.status;
      if ("assigneeAgentId" in raw) {
        const nextAssignee = raw.assigneeAgentId || undefined;
        if (nextAssignee && !app.agents[nextAssignee]) return { error: "unknown-agent" };
        patch.assigneeAgentId = nextAssignee;
      }
      if ("agent" in raw) patch.agent = raw.agent ?? undefined;
      if ("dependsOn" in raw) patch.dependsOn = raw.dependsOn?.length ? raw.dependsOn : undefined;
      if ("plan" in raw) patch.plan = raw.plan || undefined;
      if ("maxFollowUps" in raw) patch.maxFollowUps = raw.maxFollowUps ?? undefined;
      if ("permissionWaitMinutes" in raw) patch.permissionWaitMinutes = raw.permissionWaitMinutes ?? undefined;
      if (raw.repo) patch.repo = raw.repo;
      const merged = { ...item, ...patch };
      if (!hasWorkContent(merged)) return { error: "empty" };
      if (!validWorkLimits(merged)) return { error: "bad-request" };
      work.edit(item.id, patch);
      // 웹 상태판·다른 머신 보드는 밖이다. 켜진 큐 루트의 상시 지시·담당을 바꾸면 큐를 끈다.
      const edited = useWorkItemStore.getState().items.find((i) => i.id === item.id);
      const guarded = edited && guardQueue(item, edited);
      if (edited && guarded && guarded.queue !== edited.queue) useWorkItemStore.getState().setQueue(item.id, guarded.queue);
      await useWorkItemStore.getState().flush();
      return {};
    }
    case "work-delete": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const work = useWorkItemStore.getState();
      const item = work.items.find((i) => i.id === request.itemId);
      if (!item) return { error: "task-not-found" };
      work.remove(item.id);
      await useWorkItemStore.getState().flush();
      return {};
    }
    case "work-reorder": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const work = useWorkItemStore.getState();
      const id = request.itemId ?? "";
      const targetId = request.targetId ?? "";
      if (!work.items.some((i) => i.id === id) || !work.items.some((i) => i.id === targetId)) return { error: "task-not-found" };
      work.reorder(id, targetId, request.after === true);
      await useWorkItemStore.getState().flush();
      return {};
    }
    case "work-send": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const all = useWorkItemStore.getState().items;
      const item = all.find((i) => i.id === request.itemId);
      if (!item) return { error: "task-not-found" };
      // 담당은 시작할 때 정한다: 웹이 고른 캐릭터, 없으면 앱 추천 1순위.
      const agentId = request.agentId ?? defaultStartAgent(item);
      if (!agentId) return { error: "work-send-agent-missing" };
      const blocked = item.queue ? "work-send-queue-root" : item.queueRoot && item.status !== "done" ? "work-send-queue-request"
        : scheduleTemplateOf(item, all) ? "work-send-schedule-template"
        : item.plan ? "work-send-plan-root"
        : pendingPrerequisites(item, all).length ? "work-send-blocked"
        : isRemoteAgentId(agentId) ? remoteSendBlocked({ assigneeAgentId: agentId, repo: inheritedRepo(item, all) })
        : workSendDisabledReason(app.agents[agentId]);
      if (blocked) return { error: blocked };
      fireAndForget("work send", startWork(item.id, { agentId, restart: request.restartConfirmed === true }));
      return {};
    }
    case "start-options": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const registry = useRepoRegistry.getState();
      if (!registry.loaded) await registry.load();
      const repos = useRepoRegistry.getState().repos;
      const items = useWorkItemStore.getState().items;
      const item = request.itemId ? items.find((i) => i.id === request.itemId) : undefined;
      if (request.itemId && !item) return { error: "task-not-found" };
      const entry = request.repoId ? repos.find((r) => r.id === request.repoId) : undefined;
      if (request.repoId && !entry) return { error: "repo-not-found" };
      const repo = item ? inheritedRepo(item, items) : undefined;
      const place = workPlace(repos, repo);
      const repoKey = entry?.id ?? (place.kind === "dir" ? place.repo.id : repoKeyOf(repos, repo));
      const pick = recommendForStart({ item });
      const data: WebDashStartOptions = {
        recommended: pick ?? null,
        candidates: startCandidates().sort(compareStartCandidates).map((c) => ({ agentId: c.id, idle: c.idle, concurrent: concurrentWorkers(repoKey, c.id) })),
        repoKey: repoKey ?? null,
      };
      return { data };
    }
    case "repo-start": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const registry = useRepoRegistry.getState();
      if (!registry.loaded) await registry.load();
      const entry = useRepoRegistry.getState().repos.find((r) => r.id === request.repoId);
      if (!entry) return { error: "repo-not-found" };
      const agentId = request.agentId;
      if (!agentId || !app.agents[agentId]) return { error: "unknown-agent" };
      const blocked = workSendDisabledReason(app.agents[agentId]);
      if (blocked) return { error: blocked };
      const result = await startRepoSession(entry.id, {
        agentId, text: request.text, branch: request.branch, keepAsTask: request.keepAsTask === true, restart: request.restartConfirmed === true, noPrompt: true,
        worktree: request.worktree ?? undefined, worktreeId: request.worktreeId ?? undefined,
      });
      if (result.error === "work-send-restart-required") return { error: "restart-required" };
      // 첫 지시가 업무 카드에 남았으면(업무로 남김, 또는 실패해 ‘할 일’로 돌려놓음) 웹 창은 닫고 그 카드를 알린다(다시 보내 겹치지 않게).
      if (result.error && result.itemId) return { data: { itemId: result.itemId, error: result.error, recovered: !!result.recovered } };
      if (result.error || result.cancelled) return { error: result.error ?? "work-send-cancelled" };
      return { data: { sessionId: result.sessionId, ...result.itemId ? { itemId: result.itemId } : {} } };
    }
    case "repo-reorder": {
      const registry = useRepoRegistry.getState();
      if (!registry.loaded) await registry.load();
      if (!await useRepoRegistry.getState().reorder(request.ids ?? [])) return { error: useRepoRegistry.getState().error ?? "repo-reorder-mismatch" };
      return {};
    }
    case "repo-note": {
      const registry = useRepoRegistry.getState();
      if (!registry.loaded) await registry.load();
      if (!await useRepoRegistry.getState().setNote(request.repoId ?? "", request.text ?? "")) return { error: useRepoRegistry.getState().error ?? "repo-not-found" };
      return {};
    }
    case "work-start": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const { handleWorkStart } = await import("../workpanels/workStartControl");
      return { data: await handleWorkStart(request) };
    }
    case "work-done": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const work = useWorkItemStore.getState();
      const item = work.items.find((i) => i.id === request.itemId);
      if (!item) return { error: "task-not-found" };
      if (item.status !== "done") {
        work.edit(item.id, { status: "done" });
        await useWorkItemStore.getState().flush();
      }
      // 앱에 떠 있는 것도 내린다: 이 업무 팝업, 담당 캐릭터의 알림 카드·배지.
      if (useWorkItemStore.getState().selectedId === item.id) useWorkItemStore.getState().select(null);
      const agentId = item.assigneeAgentId;
      if (agentId) {
        useAppStore.getState().clearNotificationsFor(agentId);
        tauriApi.clearNotifications(agentId);
      }
      return {};
    }
    case "work-schedule": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const work = useWorkItemStore.getState();
      const item = work.items.find((i) => i.id === request.itemId);
      if (!item) return { error: "task-not-found" };
      const now = Date.now();
      switch (request.action) {
        case "remove":
          work.setSchedule(item.id, undefined);
          break;
        case "disable":
          if (!item.schedule) return { error: "bad-request" };
          work.setSchedule(item.id, disabledSchedule(item.schedule));
          break;
        case "enable": {
          if (!item.schedule || item.status === "done") return { error: "bad-request" };
          // 켤 때 담당을 정한다(켜져 있는 동안 회차를 맡는다).
          const agentId = request.agentId ?? defaultStartAgent(item);
          if (!agentId || !app.agents[agentId]) return { error: "work-send-agent-missing" };
          const next = enabledSchedule(item.schedule.rule, now, item.schedule, agentId);
          if (!next) return { error: "schedule-invalid" };
          work.setSchedule(item.id, next);
          break;
        }
        case "set": {
          if (item.status === "done" || item.scheduledFrom || !request.rule) return { error: "bad-request" };
          const agentId = request.agentId ?? item.schedule?.agentId ?? defaultStartAgent(item);
          if (!agentId || !app.agents[agentId]) return { error: "work-send-agent-missing" };
          const next = enabledSchedule(request.rule, now, item.schedule, agentId);
          if (!next) return { error: "schedule-invalid" };
          work.setSchedule(item.id, next);
          break;
        }
        default:
          return { error: "bad-request" };
      }
      await useWorkItemStore.getState().flush();
      return {};
    }
    case "autorun-start": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const root = useWorkItemStore.getState().items.find((i) => i.id === request.itemId);
      if (!root) return { error: "auto-run-no-plan" };
      if (root.autoRun && root.autoRun.state !== "finished") return { error: "auto-run-already-running" };
      // 끝난 실행은 앱 버튼처럼 기록을 지우고 새로 시작한다.
      if (root.autoRun) endAutoRun(root.id);
      const error = startAutoRun(root.id, { usageGuard: request.usageGuard !== false, runner: request.runner ?? defaultStartAgent(root) });
      if (!error) await useWorkItemStore.getState().flush();
      return error ? { error } : {};
    }
    case "autorun-pause": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const root = useWorkItemStore.getState().items.find((i) => i.id === request.itemId);
      if (!root?.autoRun) return { error: "auto-run-no-run" };
      pauseAutoRun(root.id);
      await useWorkItemStore.getState().flush();
      return {};
    }
    case "autorun-resume": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const root = useWorkItemStore.getState().items.find((i) => i.id === request.itemId);
      if (!root?.autoRun) return { error: "auto-run-no-run" };
      if (root.autoRun.state !== "paused") return { error: "auto-run-not-paused" };
      resumeAutoRun(root.id);
      await useWorkItemStore.getState().flush();
      return {};
    }
    case "autorun-end": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const root = useWorkItemStore.getState().items.find((i) => i.id === request.itemId);
      if (!root?.autoRun) return { error: "auto-run-no-run" };
      if (root.autoRun.state === "running") return { error: "auto-run-already-running" };
      endAutoRun(root.id);
      await useWorkItemStore.getState().flush();
      return {};
    }
    case "autorun-usage-guard": {
      if (!await ensureWorkLoaded()) return { error: "work-not-loaded" };
      const root = useWorkItemStore.getState().items.find((i) => i.id === request.itemId);
      if (!root?.autoRun) return { error: "auto-run-no-run" };
      setAutoRunUsageGuard(root.id, request.usageGuard !== false);
      await useWorkItemStore.getState().flush();
      return {};
    }
    case "discuss-start":
    case "discuss-answer":
    case "discuss-speak":
    case "discuss-pass": {
      const ops = { "discuss-start": "start", "discuss-answer": "answer", "discuss-speak": "speak", "discuss-pass": "pass" } as const;
      const error = await handleDiscussionControl({
        requestId: request.requestId,
        op: ops[request.op],
        discussionId: request.discussionId ?? "",
        options: { text: request.text ?? null },
      });
      return error ? { error } : {};
    }
    case "office-agent-open": {
      // 일반 에이전트를 연다. 기동·첫 프롬프트까지 5초를 넘기므로 막히는 이유만 보고 바로 답한다.
      // 실패는 네이티브가 기억해 웹 상태에 실린다(`office_agent::last_error`).
      const prompt = request.prompt ?? "";
      if (!prompt.trim()) return { error: "empty" };
      const restart = request.restartConfirmed === true;
      const cli = request.cli === "codex" ? "codex" : "claude";
      // 터미널(xterm)을 끌어오므로 쓸 때만 읽는다.
      const { officeAgentBlockedReason, openOfficeAgent } = await import("../officeAgent/officeAgentStore");
      const blocked = officeAgentBlockedReason(restart);
      if (blocked) return { error: blocked };
      fireAndForget("office agent open", openOfficeAgent({ prompt, cli, restart, ...(request.cwd ? { cwd: request.cwd } : {}) })
        .then((error) => { if (error) console.warn("web dash: office agent open failed", error); }));
      return {};
    }
    case "link-work-receive": {
      const { receiveHostWork } = await import("../link/receivedWork");
      return receiveHostWork(request);
    }
    case "machine-shell-open": {
      // 머신 셸(셸 도우미)을 연다. 탭만 만들고 앱에서 보던 화면은 그대로 둔다.
      const { openMachineShell } = await import("../machineShell/machineShellStore");
      const error = await openMachineShell();
      return error ? { error } : {};
    }
    case "machine-shell-close": {
      const { closeMachineShell } = await import("../machineShell/machineShellStore");
      fireAndForget("machine shell close", closeMachineShell());
      return {};
    }
    case "office-agent-close": {
      const { closeOfficeAgent } = await import("../officeAgent/officeAgentStore");
      fireAndForget("office agent close", closeOfficeAgent());
      return {};
    }
    case "proposal-apply":
    case "proposal-reject": {
      const { handleProposalControl } = await import("../characterProposal/webDashProposalControl");
      return handleProposalControl(request);
    }
    case "terminal-screen": {
      const agentId = request.agentId ?? "";
      if (!agentId) return { error: "bad-request" };
      const { isOfficeAgentId } = await import("@shared/types");
      if (!isOfficeAgentId(agentId) && !app.agents[agentId]) return { error: "unknown-agent" };
      const { terminalRegistry } = await import("../terminal/TerminalRegistry");
      return { data: terminalRegistry.captureScreen(agentId) };
    }
    default:
      return { error: "unknown-op" };
  }
}

export function installWebDashControl(): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  void listen<WebDashControlRequest>(Events.webDashControl, (event) => {
    const request = event.payload;
    if (!request || typeof request.requestId !== "string") return;
    void handleWebDashControl(request)
      .catch((err: unknown) => ({ error: err instanceof Error ? err.message : String(err), data: undefined }))
      .then(({ error, data }) => tauriApi.webDashControlReply(request.requestId, error, data))
      .catch((err: unknown) => console.warn("web dash control: reply failed", err));
  }).then((off) => {
    if (disposed) off();
    else unlisten = off;
  });
  return () => {
    if (disposed) return;
    disposed = true;
    unlisten?.();
    unlisten = null;
  };
}

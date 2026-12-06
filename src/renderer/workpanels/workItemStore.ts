import { create } from "zustand";
import { nanoid } from "nanoid";
import type { AutoRun, InboxQueue, PlanChange, WorkItem, WorkQueue, WorkQueueUsageLimits, WorkSchedule, WorkScheduleRule, WorkStatus } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { hasWorkContent, type WorkItemDraft } from "./workItemDraft";
import { explainDependsOn, normalizeDependsOn, type DroppedDependency } from "./workDependencies";
import type { ImportedWorkItem } from "./workItemFile";
import { mergeWorkItems, sameWorkValue } from "./workItemSync";
import { disabledSchedule, disableTouchedSchedules, RUN_CONTENT_KEYS } from "./workSchedule";
import { disabledQueue, guardQueue, inboxRequester, isQueueRoot, MAX_QUEUE_ATTEMPTS, queueAttempt, withRejection, withTimeLimit, withUsageGuard, withUsageLimits, type QueueTimeLimitPatch } from "./workQueue";
import { canRemoveQueue, queueCreateBlocked } from "./workQueueView";

export const WORK_STATUS_ORDER: WorkStatus[] = ["review", "in_progress", "todo", "done"];
/** 업무 목록 표시 순서(같은 상태 안): 최신(큰 order)이 위로 온다. 동률이면 완료는 최근 수정순, 열린 업무는 최근 생성순. */
export function compareWorkOrder(
  a: Pick<WorkItem, "status" | "order" | "createdAt" | "updatedAt">,
  b: Pick<WorkItem, "status" | "order" | "createdAt" | "updatedAt">,
): number {
  return b.order - a.order || (a.status === "done" ? b.updatedAt - a.updatedAt : b.createdAt - a.createdAt);
}
let timer: ReturnType<typeof setTimeout> | undefined;
let saving: Promise<void> | undefined;
let loading: Promise<void> | undefined;
let refreshing: Promise<boolean> | undefined;
let revision = 0;
export type InboxImport = Pick<WorkItem, "id" | "title" | "body" | "repo" | "dependsOn" | "plan" | "maxFollowUps" | "permissionWaitMinutes"> & {
  scheduleRule?: WorkScheduleRule; queue?: InboxQueue;
  /** 꺼진 작업 큐 루트로 만든다(`office-task add --make-queue`). `usageGuard`가 없으면 기본(켜짐). */
  makeQueue?: { usageGuard?: boolean; usageLimits?: WorkQueueUsageLimits; timeLimit?: QueueTimeLimitPatch };
};
/** 수신함이 바꾸는 큐 설정. 만들기(`root: true`, 꺼진 채로)·해제(`root: false`)·끄기·사용량 대기. 켜기는 없다(앱에서만). */
export type InboxQueuePatch = { root?: boolean; off?: boolean; usageGuard?: boolean; usageLimits?: WorkQueueUsageLimits; timeLimit?: QueueTimeLimitPatch };
/**
 * 수신함 업무 하나의 처리 결과.
 * - added: 새로 넣음. `dropped`는 버린 선행 작업.
 * - replayed: 같은 id·제목·본문이 이미 있음(저장 뒤 ack 전에 죽은 재수신). 파일만 지운다.
 * - duplicate: 같은 id에 내용이 다름. 넣지 않고 거부한다.
 * - skipped: 제목·본문이 비어 건너뜀.
 * - rejected: 작업 큐 요청을 받지 않음. 큐 루트가 아니거나(잇는 시도가 다른 큐·큐 밖이어도) 재시도 한도를 넘겼다.
 *   한도를 넘긴 것은 루트에 거절 기록을 남긴다.
 */
export type InboxImportResult =
  | { kind: "added"; dropped: DroppedDependency[] }
  | { kind: "replayed" | "duplicate" | "skipped" }
  | { kind: "rejected"; reason: "not-queue-root" | "retry-limit" };
/** CLI가 재시도 한도를 넘겨 받지 않은 작업 큐 요청(`queue-rejected: retry-limit`). */
export type QueueRejectionNote = { root: string; title: string; queue: InboxQueue };
/** 수신함의 기존 업무 변경 요청. 수정의 `assigneeAgentId: null`은 미배정이다. `repo`는 업무 저장소를 통째로 바꾼다. */
export type InboxRequest =
  | { kind: "done"; ids: string[] }
  | { kind: "delete"; ids: string[] }
  | { kind: "edit"; id: string; patch: Partial<Pick<WorkItem, "title" | "body" | "status" | "plan" | "repo">> & { assigneeAgentId?: string | null; maxFollowUps?: number | null; permissionWaitMinutes?: number | null; dependsOn?: string[]; addDependsOn?: string[]; removeDependsOn?: string[]; scheduleRule?: WorkScheduleRule | null }; queue?: InboxQueuePatch };
/**
 * 변경 요청 하나의 결과. `unknown`이 있거나 `empty`면 반영하지 않았다.
 * `dropped`는 수정에서 요청했지만 버린 선행 작업이다.
 */
export interface InboxRequestResult {
  unknown: string[]; empty?: boolean; dropped: DroppedDependency[];
  /** 큐 설정을 반영하지 못한 이유(`queueCreateBlocked` 코드, `not-queue`, `queue-busy`). 이때 수정 전체를 반영하지 않는다. */
  queueBlocked?: string;
}
interface WorkItemState {
  items: WorkItem[];
  /** 외부 변경 병합과 저장 충돌 검사에 쓰는 마지막 디스크 스냅샷. */
  persistedItems: WorkItem[] | null;
  loaded: boolean;
  dirty: boolean;
  error: "load" | "save" | null;
  selectedId: string | null;
  load(): Promise<void>;
  /** 실행 중 외부 파일 변경을 가져온다. 실패하면 현재 편집을 보존하고 다음 주기에 재시도한다. */
  refresh(): Promise<boolean>;
  add(draft: string | WorkItemDraft): string | undefined;
  /** 입력 순서대로 결과를 돌려준다. 로드 전·오류 중에는 빈 배열. */
  importInbox(entries: InboxImport[]): InboxImportResult[];
  /** 내보낸 파일 가져오기. 항상 새 id로 추가하고 추가한 수를 돌려준다. */
  importFile(entries: ImportedWorkItem[]): number;
  /**
   * 수신함 완료·삭제·수정 요청들을 차례로 적용한다. 요청마다 목록에 없는 id를 돌려주고,
   * 하나라도 없거나 수정 결과가 빈 업무면 그 요청은 반영하지 않는다(이미 완료는 건너뛴다).
   * 로드 전·오류 중에는 빈 배열.
   */
  applyInbox(requests: InboxRequest[]): InboxRequestResult[];
  /**
   * 플랜 마크다운 가져오기 결과(`plan_md::resolve`)를 한 번에 적용한다: 지우기 → 고치기 → 만들기.
   * 실행 내용이 바뀐 업무의 켜진 예약은 끈다. 로드 전·오류 중이면 false.
   */
  applyPlanChange(change: PlanChange): boolean;
  /** 재시도 한도 거절 기록을 큐 루트에 남긴다(사람에게 알릴 거리). 입력마다 그 루트가 큐였는지. 로드 전·오류 중이면 빈 배열. */
  noteQueueRejections(notes: QueueRejectionNote[]): boolean[];
  edit(id: string, patch: Partial<WorkItemDraft>): void;
  /**
   * 머신 연동 클라이언트: 호스트가 보낸 업무를 같은 id의 받은 업무로 넣거나(있으면 내용을 바꾼다) 할 일로 되돌린다.
   * 로드 전이면 false.
   */
  upsertReceived(entry: Pick<WorkItem, "id" | "title" | "body" | "assigneeAgentId" | "agent" | "received">): boolean;
  recordSend(id: string, result: { sessionId?: string; error?: string }): void;
  /** 시작할 때 맡은 캐릭터를 기록한다(담당·지난 담당). 실행 내용 변경으로 치지 않는다(켜진 예약·큐는 자기 담당을 쓴다). */
  assignForStart(id: string, agentId: string): void;
  /** 루트 업무의 자동 진행 상태를 바꾸거나(undefined면) 지운다. */
  setAutoRun(id: string, autoRun: AutoRun | undefined): void;
  /** 업무의 예약을 바꾸거나(undefined면) 지운다. */
  setSchedule(id: string, schedule: WorkSchedule | undefined): void;
  /** 업무의 작업 큐 상태를 바꾸거나(undefined면 큐가 아니게) 지운다. 켜기는 사람이 앱에서 할 때만 부른다. */
  setQueue(id: string, queue: WorkQueue | undefined): void;
  /**
   * 반복 예약 템플릿과 그 플랜 단계(`memberIds`)를 새 id의 할 일로 복제한다. 선행 작업은 복제본끼리 다시 잇고
   * 복제본에는 `scheduledFrom`을 남긴다. 새 루트 id가 맨 앞인 새 id 목록을 돌려준다.
   */
  cloneScheduled(templateId: string, memberIds: string[]): string[] | undefined;
  remove(id: string): void;
  reorder(id: string, targetId: string, after?: boolean): void;
  select(id: string | null): void;
  flush(): Promise<void>;
}
export function hasPendingWorkItems(): boolean { return useWorkItemStore.getState().dirty || saving !== undefined; }
/**
 * 루트를 완료로 바꾸면 그 자동 진행도 끝난다. 완료 묶음에 접힌 채
 * 진행자를 붙잡아 다른 플랜의 시작을 막지 않게 한다. 바뀔 것이 없으면 같은 객체를 돌려준다.
 */
function closeRunOfDone(item: WorkItem, at: number): WorkItem {
  // 완료한 업무의 예약도 끈다. 다시 할 일로 되돌려도 사람이 켜야 실행된다.
  if (item.status === "done" && item.schedule?.enabled) item = { ...item, schedule: disabledSchedule(item.schedule) };
  if (item.status === "done" && item.queue?.enabled) item = { ...item, queue: disabledQueue(item.queue) };
  const run = item.autoRun;
  if (item.status !== "done" || !run || run.state === "finished") return item;
  // 기록 상한은 autoRun.ts의 MAX_LOG와 같다.
  const log = [...run.log, { at, kind: "root-done" as const }].slice(-200);
  return { ...item, autoRun: { ...run, state: "finished", currentId: undefined, followUps: 0, sentAt: undefined, pauseReason: undefined, pauseDetail: undefined, usageWait: undefined, usageOverride: undefined, pendingFollowUp: undefined, pendingWaitCheck: undefined, jobWait: undefined, log } };
}
/**
 * 켤 때 담당이 없던 버전에서 켜 둔 예약·큐는 지금 업무 담당을 켤 때 담당으로 옮겨 둔다. 업무 담당은 이제 시작할 때마다
 * 바뀌고 밖에서 바꿔도 예약·큐를 끄지 않으므로, 켜진 동안의 담당을 렌더러 소유 상태에 고정한다. 바뀔 것이 없으면 같은 객체.
 */
function withEnabledAgents(item: WorkItem): WorkItem {
  const agentId = item.assigneeAgentId;
  if (!agentId) return item;
  let next = item;
  if (item.schedule?.enabled && !item.schedule.agentId) next = { ...next, schedule: { ...item.schedule, agentId } };
  if (item.queue?.enabled && !item.queue.agentId) next = { ...next, queue: { ...item.queue, agentId } };
  return next;
}
function changed() {
  revision++;
  clearTimeout(timer);
  timer = setTimeout(() => void useWorkItemStore.getState().flush(), 1000);
}
export const useWorkItemStore = create<WorkItemState>((set, get) => ({
  items: [], persistedItems: null, loaded: false, dirty: false, error: null, selectedId: null,
  async load() {
    if (get().loaded) return;
    if (loading) return loading;
    loading = (async () => {
      try {
        const loadedItems = await tauriApi.loadWorkItems();
        // 앱을 다시 켜면 돌던 자동 진행은 일시정지로 복원한다. 자동 재개는 하지 않는다.
        // 루트가 이미 완료인데 끝나지 않은 실행(이전 버전에서 남은 것)은 끝낸다.
        let restored = false;
        const at = Date.now();
        const items = loadedItems.map((loadedItem) => {
          const item = withEnabledAgents(loadedItem);
          if (item !== loadedItem) restored = true;
          const closed = closeRunOfDone(item, at);
          if (closed !== item) { restored = true; return closed; }
          if (item.autoRun?.state !== "running") return item;
          restored = true;
          return { ...item, autoRun: { ...item.autoRun, state: "paused" as const, pauseReason: "app-restarted" as const, pauseDetail: undefined } };
        });
        set({ items, persistedItems: loadedItems, loaded: true, error: null, dirty: restored || get().dirty });
        if (restored) changed();
      } catch (err) {
        console.warn("work-items: load failed", err);
        // 로드 실패를 빈 목록으로 간주해 덮어쓰지 않는다. 편집은 재시도 성공 후에만.
        set({ error: "load" });
      }
    })();
    await loading;
    loading = undefined;
  },
  async refresh() {
    if (!get().loaded) return false;
    if (refreshing) return refreshing;
    // 저장 중 읽은 옛 스냅샷으로 되돌리지 않는다. flush도 진행 중인 읽기를 기다린다.
    if (saving) { await saving; return get().refresh(); }
    const base = get().persistedItems;
    if (!base) return true;
    refreshing = (async () => {
      try {
        const remote = await tauriApi.loadWorkItems();
        if (get().persistedItems !== base) return false;
        reconcile(remote);
        return true;
      } catch (err) {
        console.warn("work-items: refresh failed", err);
        return false;
      }
    })();
    try { return await refreshing; } finally { refreshing = undefined; }
  },
  add(input) {
    const draft: WorkItemDraft = typeof input === "string" ? { title: input, body: "", status: "todo" } : input;
    if (!get().loaded || !hasWorkContent(draft)) return;
    const at = Date.now();
    const id = nanoid();
    const order = Math.max(-1, ...get().items.filter((i) => i.status === draft.status).map((i) => i.order)) + 1;
    const dependsOn = normalizeDependsOn(id, draft.dependsOn, get().items);
    set({ items: [...get().items, { ...draft, id, title: draft.title.trim(), dependsOn, plan: draft.plan || undefined, order, sessionIds: [], createdAt: at, updatedAt: at }], dirty: true, selectedId: id });
    changed();
    return id;
  },
  importInbox(entries) {
    if (!get().loaded || get().error) return [];
    const byId = new Map(get().items.map((item) => [item.id, item]));
    let order = Math.max(-1, ...get().items.filter((item) => item.status === "todo").map((item) => item.order)) + 1;
    const at = Date.now();
    const added: WorkItem[] = [];
    const rejectedRoots = new Map<string, WorkItem>();
    const results = entries.map((entry): InboxImportResult => {
      if (!entry.id || !hasWorkContent(entry)) return { kind: "skipped" };
      const existing = byId.get(entry.id);
      if (existing) return { kind: existing.title === entry.title && existing.body === entry.body ? "replayed" : "duplicate" };
      if (entry.queue) {
        // 큐 요청은 담당·선행·플랜·예약 없이 큐 루트에 붙는다. 큐 루트의 담당이 들어온 순서대로 처리한다.
        const root = byId.get(entry.queue.root);
        const attempt = isQueueRoot(root) ? queueAttempt(entry.queue, [...byId.values()]) : undefined;
        if (!root || attempt === undefined) return { kind: "rejected", reason: "not-queue-root" };
        const requester = inboxRequester(entry.queue);
        if (attempt > MAX_QUEUE_ATTEMPTS) {
          const noted: WorkItem = { ...root, queue: withRejection(root.queue!, { at, title: entry.title, attempt, ...entry.queue.retryOf ? { retryOf: entry.queue.retryOf } : {}, requester }) };
          byId.set(root.id, noted);
          rejectedRoots.set(root.id, noted);
          return { kind: "rejected", reason: "retry-limit" };
        }
        const item: WorkItem = {
          id: entry.id, title: entry.title, body: entry.body, queueRoot: root.id, requester, attempt,
          ...entry.queue.retryOf ? { retryOf: entry.queue.retryOf } : {},
          status: "todo", order: order++, sessionIds: [], createdAt: at, updatedAt: at,
        };
        byId.set(item.id, item);
        added.push(item);
        return { kind: "added", dropped: [] };
      }
      // 수신함(에이전트·스크립트)이 만든 예약은 꺼진 채로 둔다. 사람이 켜야 실행된다.
      // 수신함이 만든 큐 루트도 꺼진 채로 둔다. 사람이 앱에서 켜야 돈다.
      const { scheduleRule, queue: _queue, makeQueue, ...fields } = entry;
      const item: WorkItem = {
        ...fields, ...scheduleRule ? { schedule: { rule: scheduleRule, enabled: false } } : {},
        ...makeQueue ? { queue: withTimeLimit(withUsageLimits(withUsageGuard({ enabled: false }, makeQueue.usageGuard ?? true), makeQueue.usageLimits ?? {}), makeQueue.timeLimit ?? {}) } : {},
        status: "todo", order: order++, sessionIds: [], createdAt: at, updatedAt: at,
      };
      byId.set(item.id, item);
      added.push(item);
      return { kind: "added", dropped: [] };
    });
    // 같은 주기에 함께 들어온 업무끼리도 이을 수 있도록 모두 넣은 목록으로 다듬는다.
    const all = [...get().items.map((item) => rejectedRoots.get(item.id) ?? item), ...added];
    entries.forEach((entry, n) => {
      const result = results[n];
      const item = result.kind === "added" ? byId.get(entry.id) : undefined;
      if (!item || result.kind !== "added" || item.queueRoot) return;
      const { kept, dropped } = explainDependsOn(item.id, item.dependsOn, all);
      item.dependsOn = kept;
      result.dropped = dropped;
    });
    if (added.length || rejectedRoots.size) { set({ items: all, dirty: true }); changed(); }
    return results;
  },
  noteQueueRejections(notes) {
    if (!get().loaded || get().error) return [];
    const at = Date.now();
    let items = get().items;
    const results = notes.map((note) => {
      const root = items.find((item) => item.id === note.root);
      if (!root?.queue) return false;
      const rejection = {
        at, title: note.title, attempt: Math.max(MAX_QUEUE_ATTEMPTS + 1, note.queue.attempt),
        ...note.queue.retryOf ? { retryOf: note.queue.retryOf } : {}, requester: inboxRequester(note.queue),
      };
      items = items.map((item) => item.id === root.id ? { ...item, queue: withRejection(root.queue!, rejection) } : item);
      return true;
    });
    if (items !== get().items) { set({ items, dirty: true }); changed(); }
    return results;
  },
  importFile(entries) {
    if (!get().loaded || get().error || !entries.length) return 0;
    // 파일 안 선행 작업은 새 id로 다시 잇는다. 파일 밖 id는 지금 목록에 있으면 그대로 둔다.
    const ids = new Map<string, string>();
    for (const entry of entries) if (entry.sourceId && !ids.has(entry.sourceId)) ids.set(entry.sourceId, nanoid());
    const used = new Set<string>();
    const orders = new Map(WORK_STATUS_ORDER.map((status) => [status, Math.max(-1, ...get().items.filter((i) => i.status === status).map((i) => i.order)) + 1]));
    const at = Date.now();
    // 세션·오류는 원래 카드의 실행 기록이라 복사본에 잇지 않는다.
    // 담당 이름은 파일의 참고 값이라 저장하지 않는다.
    const added: WorkItem[] = entries.map(({ sourceId, assigneeName: _name, ...entry }) => {
      const mapped = sourceId ? ids.get(sourceId) : undefined;
      const id = mapped && !used.has(mapped) ? mapped : nanoid();
      used.add(id);
      const order = orders.get(entry.status)!;
      orders.set(entry.status, order + 1);
      return { ...entry, id, dependsOn: entry.dependsOn?.map((d) => ids.get(d) ?? d), order, sessionIds: [], updatedAt: at };
    });
    const all = [...get().items, ...added];
    for (const item of added) item.dependsOn = normalizeDependsOn(item.id, item.dependsOn, all);
    set({ items: all, dirty: true });
    changed();
    return added.length;
  },
  applyInbox(requests) {
    if (!get().loaded || get().error) return [];
    let items = get().items;
    let selectedId = get().selectedId;
    const at = Date.now();
    // 사람 없이 실행 내용이 바뀐 업무. 켜진 예약이 이 업무를 실행하면 끈다.
    const touched = new Set<string>();
    const nextOrder = (status: WorkStatus) => Math.max(-1, ...items.filter((i) => i.status === status).map((i) => i.order)) + 1;
    const results = requests.map((request): InboxRequestResult => {
      const known = new Set(items.map((item) => item.id));
      const unknown = (request.kind === "edit" ? [request.id] : request.ids).filter((id) => !known.has(id));
      if (unknown.length) return { unknown, dropped: [] };
      if (request.kind === "done") {
        let order = nextOrder("done");
        if (items.some((item) => request.ids.includes(item.id) && item.status !== "done")) {
          items = items.map((item) => !request.ids.includes(item.id) || item.status === "done" ? item : closeRunOfDone({ ...item, status: "done" as const, order: order++, updatedAt: at }, at));
        }
        return { unknown, dropped: [] };
      }
      if (request.kind === "delete") {
        // 지운 업무를 기다리던 후속 업무는 그 선행 조건만 풀린다.
        items = items.filter((item) => !request.ids.includes(item.id)).map((item) => {
          if (!item.dependsOn?.some((d) => request.ids.includes(d))) return item;
          touched.add(item.id);
          const dependsOn = item.dependsOn.filter((d) => !request.ids.includes(d));
          return { ...item, dependsOn: dependsOn.length ? dependsOn : undefined, updatedAt: at };
        });
        if (selectedId && request.ids.includes(selectedId)) selectedId = null;
        return { unknown, dropped: [] };
      }
      const { patch } = request;
      const item = items.find((i) => i.id === request.id)!;
      const next: WorkItem = { ...item, updatedAt: at };
      if (patch.title !== undefined) next.title = patch.title.trim();
      if (patch.body !== undefined) next.body = patch.body;
      if (patch.assigneeAgentId !== undefined) next.assigneeAgentId = patch.assigneeAgentId ?? undefined;
      if (patch.repo !== undefined) next.repo = patch.repo;
      if (patch.status && patch.status !== item.status) { next.status = patch.status; next.order = nextOrder(patch.status); }
      if (patch.maxFollowUps !== undefined) next.maxFollowUps = patch.maxFollowUps ?? undefined;
      if (patch.permissionWaitMinutes !== undefined) next.permissionWaitMinutes = patch.permissionWaitMinutes ?? undefined;
      if (patch.plan !== undefined) next.plan = patch.plan || undefined;
      // 수신함이 고친 예약은 꺼진 채로 둔다. null은 지우기다.
      if (patch.scheduleRule === null) delete next.schedule;
      else if (patch.scheduleRule) next.schedule = { ...item.schedule, rule: patch.scheduleRule, enabled: false, nextAt: undefined };
      if (!hasWorkContent(next)) return { unknown, empty: true, dropped: [] };
      let dropped: DroppedDependency[] = [];
      if (patch.dependsOn || patch.addDependsOn?.length || patch.removeDependsOn?.length) {
        const base = (patch.dependsOn ?? item.dependsOn ?? []).filter((d) => !patch.removeDependsOn?.includes(d));
        const explained = explainDependsOn(item.id, [...base, ...patch.addDependsOn ?? []], items);
        next.dependsOn = explained.kept;
        // 이미 걸려 있던 선행이 아니라 이번에 요청한 것만 알린다.
        const requested = new Set([...patch.dependsOn ?? [], ...patch.addDependsOn ?? []]);
        dropped = explained.dropped.filter((d) => requested.has(d.id));
      }
      if (request.queue) {
        const blocked = applyQueuePatch(item, next, request.queue, items);
        if (blocked) return { unknown, dropped: [], queueBlocked: blocked };
      }
      // 밖에서 큐 루트의 상시 지시·담당을 바꾸면 큐를 끈다. 사람이 다시 켜야 돈다.
      items = items.map((i) => i.id === item.id ? closeRunOfDone(guardQueue(item, next), at) : i);
      if (RUN_CONTENT_KEYS.some((key) => !sameWorkValue(item[key], next[key]))) touched.add(item.id);
      return { unknown, dropped };
    });
    items = disableTouchedSchedules(items, touched);
    if (items !== get().items) { set({ items, selectedId, dirty: true }); changed(); }
    return results;
  },
  applyPlanChange(change) {
    if (!get().loaded || get().error) return false;
    const at = Date.now();
    const touched = new Set<string>();
    const removed = new Set(change.deletes.map((d) => d.id));
    let items = get().items.filter((item) => !removed.has(item.id)).map((item) => {
      if (!item.dependsOn?.some((d) => removed.has(d))) return item;
      touched.add(item.id);
      const dependsOn = item.dependsOn.filter((d) => !removed.has(d));
      return { ...item, dependsOn: dependsOn.length ? dependsOn : undefined, updatedAt: at };
    });
    const patches = new Map(change.updates.map((u) => [u.id, u.patch]));
    items = items.map((item) => {
      const patch = patches.get(item.id);
      if (!patch) return item;
      const next: WorkItem = { ...item, updatedAt: at };
      if (patch.title !== undefined) next.title = patch.title.trim();
      if (patch.body !== undefined) next.body = patch.body;
      if (patch.repo !== undefined) { if (patch.repo) next.repo = patch.repo; else delete next.repo; }
      if (patch.agent !== undefined) next.agent = patch.agent ?? undefined;
      if (patch.dependsOn !== undefined) next.dependsOn = patch.dependsOn.length ? patch.dependsOn : undefined;
      if (patch.maxFollowUps !== undefined) next.maxFollowUps = patch.maxFollowUps ?? undefined;
      if (patch.permissionWaitMinutes !== undefined) next.permissionWaitMinutes = patch.permissionWaitMinutes ?? undefined;
      if (RUN_CONTENT_KEYS.some((key) => !sameWorkValue(item[key], next[key]))) touched.add(item.id);
      return guardQueue(item, next);
    });
    const known = new Set(items.map((item) => item.id));
    let order = Math.max(-1, ...items.filter((item) => item.status === "todo").map((item) => item.order)) + 1;
    const created: WorkItem[] = change.creates.filter((c) => !known.has(c.id)).map((c) => ({
      id: c.id, title: c.title.trim(), body: c.body, ...c.repo ? { repo: c.repo } : {}, agent: c.agent, status: "todo" as const,
      order: order++, sessionIds: [], dependsOn: c.dependsOn.length ? c.dependsOn : undefined, plan: c.plan || undefined,
      maxFollowUps: c.maxFollowUps, permissionWaitMinutes: c.permissionWaitMinutes, createdAt: at, updatedAt: at,
    }));
    items = disableTouchedSchedules([...items, ...created], touched);
    const selectedId = get().selectedId && removed.has(get().selectedId!) ? null : get().selectedId;
    set({ items, selectedId, dirty: true });
    changed();
    return true;
  },
  edit(id, patch) {
    if (!get().loaded) return;
    const item = get().items.find((i) => i.id === id);
    if (!item || !hasWorkContent({ ...item, ...patch })) return;
    if (patch.title !== undefined) patch = { ...patch, title: patch.title.trim() };
    if ("dependsOn" in patch) patch = { ...patch, dependsOn: normalizeDependsOn(id, patch.dependsOn, get().items) };
    // 플랜 루트 표시는 켜졌을 때만 저장한다.
    if ("plan" in patch) patch = { ...patch, plan: patch.plan || undefined };
    const order = patch.status && patch.status !== item.status
      ? Math.max(-1, ...get().items.filter((i) => i.status === patch.status).map((i) => i.order)) + 1 : item.order;
    const at = Date.now();
    set({ items: get().items.map((i) => i.id === id ? closeRunOfDone({ ...i, ...patch, order, updatedAt: at }, at) : i), dirty: true });
    changed();
  },
  upsertReceived(entry) {
    if (!get().loaded) return false;
    const at = Date.now();
    const existing = get().items.find((i) => i.id === entry.id);
    const order = Math.max(-1, ...get().items.filter((i) => i.status === "todo").map((i) => i.order)) + 1;
    const next: WorkItem = existing
      ? guardQueue(existing, { ...existing, ...entry, agent: entry.agent, status: "todo", order: existing.status === "todo" ? existing.order : order, lastError: undefined, updatedAt: at })
      : { ...entry, status: "todo", order, sessionIds: [], createdAt: at, updatedAt: at };
    set({ items: existing ? get().items.map((i) => i.id === entry.id ? next : i) : [...get().items, next], dirty: true });
    changed();
    return true;
  },
  recordSend(id, result) {
    const item = get().items.find((i) => i.id === id);
    if (!get().loaded || !item) return;
    const status = result.sessionId ? "in_progress" : item.status;
    const order = status !== item.status ? Math.max(-1, ...get().items.filter((i) => i.status === status).map((i) => i.order)) + 1 : item.order;
    set({ items: get().items.map((i) => i.id === id ? { ...i, status, order, lastError: result.error, sessionIds: result.sessionId ? [...new Set([...i.sessionIds, result.sessionId])] : i.sessionIds, updatedAt: Date.now() } : i), dirty: true });
    changed();
  },
  assignForStart(id, agentId) {
    const item = get().items.find((i) => i.id === id);
    if (!get().loaded || !item || (item.assigneeAgentId === agentId && item.lastAssigneeAgentId === agentId)) return;
    set({ items: get().items.map((i) => i.id === id ? { ...i, assigneeAgentId: agentId, lastAssigneeAgentId: agentId, updatedAt: Date.now() } : i), dirty: true });
    changed();
  },
  setAutoRun(id, autoRun) {
    if (!get().loaded || !get().items.some((i) => i.id === id)) return;
    set({ items: get().items.map((i) => {
      if (i.id !== id) return i;
      const { autoRun: _old, ...rest } = i;
      return autoRun ? { ...rest, autoRun } : rest;
    }), dirty: true });
    changed();
  },
  setSchedule(id, schedule) {
    if (!get().loaded || !get().items.some((i) => i.id === id)) return;
    set({ items: get().items.map((i) => {
      if (i.id !== id) return i;
      const { schedule: _old, ...rest } = i;
      return schedule ? { ...rest, schedule } : rest;
    }), dirty: true });
    changed();
  },
  setQueue(id, queue) {
    if (!get().loaded || !get().items.some((i) => i.id === id)) return;
    set({ items: get().items.map((i) => {
      if (i.id !== id) return i;
      const { queue: _old, ...rest } = i;
      return queue ? { ...rest, queue } : rest;
    }), dirty: true });
    changed();
  },
  cloneScheduled(templateId, memberIds) {
    const all = get().items;
    const template = all.find((i) => i.id === templateId);
    if (!get().loaded || get().error || !template) return;
    const sources = [template, ...memberIds.flatMap((id) => all.find((i) => i.id === id) ?? [])];
    const ids = new Map(sources.map((item) => [item.id, nanoid()]));
    let order = Math.max(-1, ...all.filter((i) => i.status === "todo").map((i) => i.order)) + 1;
    const at = Date.now();
    // 실행 기록(세션·오류·자동 진행)과 예약은 잇지 않는다. 플랜 밖 선행 작업은 그대로 둔다.
    const clones: WorkItem[] = sources.map((item) => ({
      id: ids.get(item.id)!, title: item.title, body: item.body, assigneeAgentId: item.assigneeAgentId, agent: item.agent,
      dependsOn: item.dependsOn?.map((d) => ids.get(d) ?? d), plan: item.plan, maxFollowUps: item.maxFollowUps, permissionWaitMinutes: item.permissionWaitMinutes,
      ...(item.repo ? { repo: item.repo } : {}),
      scheduledFrom: templateId, status: "todo", order: order++, sessionIds: [], createdAt: at, updatedAt: at,
    }));
    // 단계를 루트보다 앞에 둬 패널의 플랜 순서와 같게 한다.
    set({ items: [...all, ...clones.slice(1), clones[0]], dirty: true });
    changed();
    return clones.map((clone) => clone.id);
  },
  remove(id) {
    if (!get().loaded) return;
    // 지운 업무를 기다리던 후속 업무는 그 선행 조건만 풀린다.
    const items = get().items.filter((i) => i.id !== id).map((i) => {
      if (!i.dependsOn?.includes(id)) return i;
      const dependsOn = i.dependsOn.filter((d) => d !== id);
      return { ...i, dependsOn: dependsOn.length ? dependsOn : undefined };
    });
    set({ items, dirty: true, selectedId: get().selectedId === id ? null : get().selectedId });
    changed();
  },
  reorder(id, beforeId, after = false) {
    const { items } = get();
    const item = items.find((i) => i.id === id);
    const before = items.find((i) => i.id === beforeId);
    if (!item || !before || item.status !== before.status || id === beforeId) return;
    const group = items.filter((i) => i.status === item.status && i.id !== id).sort(compareWorkOrder);
    group.splice(group.findIndex((i) => i.id === beforeId) + (after ? 1 : 0), 0, item);
    const ranks = new Map(group.map((i, n) => [i.id, group.length - 1 - n]));
    set({ items: items.map((i) => ranks.has(i.id) ? { ...i, order: ranks.get(i.id)!, updatedAt: Date.now() } : i), dirty: true });
    changed();
  },
  select(selectedId) { set({ selectedId }); if (selectedId === null) void get().flush(); },
  async flush() {
    clearTimeout(timer); timer = undefined;
    if (refreshing) await refreshing;
    if (saving) { await saving; if (get().dirty && get().error !== "save") await get().flush(); return; }
    if (!get().loaded || !get().dirty) return;
    saving = (async () => {
      try {
        // 직접 수정이 poll보다 먼저 왔으면 저장 충돌로 다시 읽는다. 계속 바뀌는 파일에는
        // 무한 재시도하지 않고 기존 저장 오류 UI와 dirty 상태로 편집을 보존한다.
        for (let attempt = 0; ; attempt++) {
          const savedRevision = revision;
          const { items, persistedItems } = get();
          try {
            await tauriApi.saveWorkItems(items, persistedItems ?? undefined);
            set({ persistedItems: items, dirty: revision !== savedRevision, error: null });
            break;
          } catch (err) {
            if (String(err) !== "work-items-changed" || attempt >= 2) throw err;
            reconcile(await tauriApi.loadWorkItems());
          }
        }
      } catch (err) {
        console.warn("work-items: save failed", err);
        set({ dirty: true, error: "save" });
      }
    })();
    await saving; saving = undefined;
    if (get().dirty && get().error === null) await get().flush();
  },
}));

/**
 * 수신함 큐 설정을 `next`(수정 반영본)에 적용한다. 끄기 → 만들기·해제 → 사용량 대기·한계선 순이다. 켜는 길은 없다.
 * 반영할 수 없으면 이유 코드를 돌려주고 `next`는 버려진다.
 */
function applyQueuePatch(item: WorkItem, next: WorkItem, patch: InboxQueuePatch, items: readonly WorkItem[]): string | undefined {
  if (patch.off) {
    if (!next.queue) return "not-queue";
    next.queue = disabledQueue(next.queue);
  }
  if (patch.root === true) {
    if (item.queue) return "already-queue";
    const blocked = queueCreateBlocked({ ...next, queue: undefined }, items);
    if (blocked) return blocked;
    next.queue = { enabled: false };
  } else if (patch.root === false) {
    if (!next.queue) return "not-queue";
    if (!canRemoveQueue(next, items)) return "queue-busy";
    delete next.queue;
  }
  if (patch.usageGuard !== undefined) {
    if (!next.queue) return "not-queue";
    next.queue = withUsageGuard(next.queue, patch.usageGuard);
  }
  if (patch.usageLimits) {
    if (!next.queue) return "not-queue";
    next.queue = withUsageLimits(next.queue, patch.usageLimits);
  }
  if (patch.timeLimit) {
    if (!next.queue) return "not-queue";
    next.queue = withTimeLimit(next.queue, patch.timeLimit);
  }
  return undefined;
}

/** 폴링과 충돌 재시도 모두 같은 3-way 병합을 쓴다. 시작 시의 running→paused 복원은 하지 않는다. */
function reconcile(remote: WorkItem[]): void {
  const state = useWorkItemStore.getState();
  if (!state.persistedItems || sameWorkValue(remote, state.persistedItems)) return;
  const at = Date.now();
  let items = mergeWorkItems(state.persistedItems, state.items, remote);
  const current = new Map(state.items.map((item) => [item.id, item]));
  // 외부(에이전트가 직접 고친 파일 등)가 바꾼 실행 내용. 켜진 예약이 이 업무를 실행하면 끈다.
  const touched = new Set<string>();
  const merged = new Set(items.map((item) => item.id));
  for (const item of state.items) if (!merged.has(item.id)) touched.add(item.id);
  const closed = items.map((item) => {
    const previous = current.get(item.id);
    if (previous && RUN_CONTENT_KEYS.some((key) => !sameWorkValue(item[key], previous[key]))) touched.add(item.id);
    // 예약을 켜는 것은 사람만 한다. 외부가 만들거나 바꾼 예약은 꺼진 채로 받는다(지우기·끄기는 그대로).
    if (item.schedule?.enabled && !sameWorkValue(item.schedule, previous?.schedule)) item = { ...item, schedule: disabledSchedule(item.schedule) };
    // 실행 상태는 렌더러 소유다. 외부 편집자가 들고 있던 옛 스냅샷이 현재 단계·판단 기록을
    // 되돌리거나 실행을 새로 시작하게 하지 않는다. 처음 보는 실행은 부팅 복원처럼 멈춘다.
    if (previous && !sameWorkValue(item.autoRun, previous.autoRun)) item = { ...item, autoRun: previous.autoRun };
    else if (!previous && item.autoRun?.state === "running") {
      item = { ...item, autoRun: { ...item.autoRun, state: "paused", pauseReason: "app-restarted", pauseDetail: undefined } };
    }
    // 큐 상태도 렌더러 소유다. 외부는 큐를 만들거나 켜거나 바꿀 수 없다(처음 보는 큐는 꺼진 채로 받는다).
    // 외부가 켜진 큐 루트의 상시 지시·담당을 바꾸면 끈다.
    if (previous && !sameWorkValue(item.queue, previous.queue)) {
      const { queue: _queue, ...rest } = item;
      item = previous.queue ? { ...rest, queue: previous.queue } : rest;
    } else if (!previous && item.queue?.enabled) item = { ...item, queue: disabledQueue(item.queue) };
    item = guardQueue(previous, item);
    return closeRunOfDone(item, at);
  });
  const guarded = disableTouchedSchedules(closed, touched);
  if (guarded.some((item, index) => item !== items[index])) items = guarded;
  const dirty = !sameWorkValue(items, remote);
  // 같은 스냅샷은 items 참조도 유지해 자동 진행·화면 구독을 불필요하게 깨우지 않는다.
  useWorkItemStore.setState({ items, persistedItems: remote, dirty, error: dirty ? state.error : null,
    selectedId: items.some((item) => item.id === state.selectedId) ? state.selectedId : null });
  if (dirty) changed();
}

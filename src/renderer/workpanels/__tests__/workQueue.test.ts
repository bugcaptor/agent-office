import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxEntry, WorkItem } from "@shared/types";
const { api } = vi.hoisted(() => ({
  api: { loadWorkItems: vi.fn(), saveWorkItems: vi.fn(), scanWorkInbox: vi.fn(), ackWorkInbox: vi.fn(), rejectWorkInbox: vi.fn(), warnWorkInbox: vi.fn() },
}));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));
import { useWorkItemStore } from "../workItemStore";
import { startWorkInbox, stopWorkInbox } from "../workInbox";
import { guardQueue, inboxRequester, MAX_QUEUE_REJECTIONS, queueAttempt, withRejection, withTimeLimit } from "../workQueue";
import { effectiveHandoffMinutes, queueRunTimes } from "../workQueueRun";

const initial = useWorkItemStore.getState();
const work = (id: string, extra: Partial<WorkItem> = {}): WorkItem =>
  ({ id, title: id, body: "", status: "todo", order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, ...extra });
const entry = (fileName: string, title: string, extra: Partial<InboxEntry> = {}): InboxEntry => ({ fileName, key: fileName.padEnd(16, "0"), title, body: "", ...extra });
const root = () => work("q", { body: "Keep the docs current", assigneeAgentId: "w", queue: { enabled: true } });
let disk: WorkItem[] = [];
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks();
  disk = [];
  api.loadWorkItems.mockReset().mockImplementation(async () => structuredClone(disk));
  api.saveWorkItems.mockReset().mockImplementation(async (items: WorkItem[]) => { disk = structuredClone(items); });
  api.scanWorkInbox.mockResolvedValue([]); api.ackWorkInbox.mockResolvedValue(undefined);
  api.rejectWorkInbox.mockResolvedValue(undefined); api.warnWorkInbox.mockResolvedValue(undefined);
  useWorkItemStore.setState(initial, true);
});
afterEach(async () => { await stopWorkInbox(); await useWorkItemStore.getState().flush(); vi.useRealTimers(); });
async function loadWith(items: WorkItem[]) {
  disk = structuredClone(items);
  await useWorkItemStore.getState().load();
}
const item = (id: string) => useWorkItemStore.getState().items.find((i) => i.id === id);

describe("workQueue helpers", () => {
  it("요청자는 보드 id·세션·표시가 있으면 캐릭터, 없으면 사람이다", () => {
    expect(inboxRequester({ requester: "dev:a1", requesterSession: "s1", requesterLabel: "Ada@PC" })).toEqual({ kind: "agent", agentId: "dev:a1", sessionId: "s1", label: "Ada@PC" });
    expect(inboxRequester({ requester: " " })).toEqual({ kind: "human" });
    expect(inboxRequester({})).toEqual({ kind: "human" });
    expect(inboxRequester({ requesterKind: "trigger", requesterLabel: "Docs" })).toEqual({ kind: "trigger", label: "Docs" });
  });
  it("시도 횟수는 보드의 앞 시도를 정본으로 잇고 다른 큐·큐 밖 업무는 잇지 않는다", () => {
    const items = [work("t1", { queueRoot: "q", attempt: 2 }), work("t2", { queueRoot: "other", attempt: 1 }), work("plain")];
    expect(queueAttempt({ root: "q", attempt: 1 }, items)).toBe(1);
    expect(queueAttempt({ root: "q", retryOf: "t1", attempt: 9 }, items)).toBe(3);
    expect(queueAttempt({ root: "q", retryOf: "gone", attempt: 2 }, items)).toBe(2);
    expect(queueAttempt({ root: "q", retryOf: "t2", attempt: 2 }, items)).toBeUndefined();
    expect(queueAttempt({ root: "q", retryOf: "plain", attempt: 2 }, items)).toBeUndefined();
  });
  it("켜진 큐만 본문·CLI·저장소가 바뀌면 끄고 제목·상태·업무 담당은 두며 거절 기록은 최근 것만 남긴다", () => {
    const on = root();
    expect(guardQueue(on, { ...on, title: "New", order: 3 })).toEqual({ ...on, title: "New", order: 3 });
    // 업무 담당은 시작할 때 기록하는 값이다. 켜진 큐는 켤 때 정한 담당(queue.agentId)을 쓴다.
    expect(guardQueue(on, { ...on, assigneeAgentId: "other" }).queue?.enabled).toBe(true);
    for (const patch of [{ body: "x" }, { agent: { cli: "codex" as const } }, { repo: { url: "github.com/a/b" } }]) {
      expect(guardQueue(on, { ...on, ...patch }).queue).toEqual({ enabled: false });
    }
    const off = { ...on, queue: { enabled: false } };
    expect(guardQueue(off, { ...off, body: "x" })).toEqual({ ...off, body: "x" });
    let queue = on.queue!;
    for (let n = 0; n < MAX_QUEUE_REJECTIONS + 2; n++) queue = withRejection(queue, { at: n, title: "t", attempt: 4, requester: { kind: "human" } });
    expect(queue.rejections!.map((r) => r.at)).toEqual([...Array(MAX_QUEUE_REJECTIONS).keys()].map((n) => n + 2));
  });
});

describe("처리 시간 제한", () => {
  it("분은 5–1440, 인계 지시는 1–(제한−1)로 자르고 기본(10)·없음은 필드를 지운다", () => {
    const q = { enabled: true };
    expect(withTimeLimit(q, { minutes: 2 }).timeLimit).toEqual({ minutes: 5 });
    expect(withTimeLimit(q, { minutes: 3000, handoffMinutes: 20 }).timeLimit).toEqual({ minutes: 1440, handoffMinutes: 20 });
    expect(withTimeLimit(q, { minutes: 60, handoffMinutes: 10 }).timeLimit).toEqual({ minutes: 60 });
    expect(withTimeLimit(q, { minutes: 30, handoffMinutes: 90 }).timeLimit).toEqual({ minutes: 30, handoffMinutes: 29 });
    // 제한 없이 인계 지시만 주면 그대로, 기존 제한이 있으면 그 제한에 맞춘다.
    expect(withTimeLimit(q, { handoffMinutes: 5 })).toBe(q);
    expect(withTimeLimit({ ...q, timeLimit: { minutes: 60 } }, { handoffMinutes: 5 }).timeLimit).toEqual({ minutes: 60, handoffMinutes: 5 });
    expect(withTimeLimit({ ...q, timeLimit: { minutes: 60, handoffMinutes: 5 } }, { minutes: 90 }).timeLimit).toEqual({ minutes: 90, handoffMinutes: 5 });
    expect(withTimeLimit({ ...q, timeLimit: { minutes: 60 } }, { minutes: null })).toEqual(q);
    const same = { ...q, timeLimit: { minutes: 60 } };
    expect(withTimeLimit(same, { minutes: 60 })).toBe(same);
  });
  it("인계 지시는 제한의 절반을 넘지 않고, 손으로 고친 잘못된 제한은 없는 것으로 본다", () => {
    expect(effectiveHandoffMinutes({ minutes: 60 })).toBe(10);
    expect(effectiveHandoffMinutes({ minutes: 12 })).toBe(6);
    expect(effectiveHandoffMinutes({ minutes: 60, handoffMinutes: 45 })).toBe(30);
    expect(queueRunTimes({ minutes: 60 }, 0)).toEqual({ handoffAt: 50 * 60_000, deadline: 60 * 60_000 });
    expect(queueRunTimes({ minutes: 1 }, 0)).toBeUndefined();
    expect(queueRunTimes({ minutes: 7.5 }, 0)).toBeUndefined();
    expect(queueRunTimes(undefined, 0)).toBeUndefined();
  });
});

describe("work queue requests from the inbox", () => {
  it("큐 루트에 요청을 붙이고 요청자·시도를 남기며 큐가 아니거나 한도를 넘긴 요청은 받지 않는다", async () => {
    await loadWith([root(), work("plain"), work("t-try3", { queueRoot: "q", attempt: 3, status: "done" })]);
    api.scanWorkInbox.mockResolvedValueOnce([
      entry("1.md", "Update docs", { id: "t-new", body: "Add --queue", queue: { root: "q", attempt: 1, requester: "dev:a1", requesterSession: "s1", requesterLabel: "Ada@PC" } }),
      entry("2.md", "Nope", { id: "t-np", queue: { root: "plain", attempt: 1 } }),
      entry("3.md", "Gone", { id: "t-gone", queue: { root: "missing", attempt: 1 } }),
      // CLI를 거치지 않고 한도를 넘긴 재시도도 받지 않고 루트에 남긴다.
      entry("4.md", "Again", { id: "t-a4", queue: { root: "q", retryOf: "t-try3", attempt: 2 } }),
      // CLI가 거절한 기록: 업무를 만들지 않고 루트에 남긴다.
      entry("5.md", "Refused", { id: "t-r", queue: { root: "q", retryOf: "t-x", attempt: 4, rejected: "retry-limit" } }),
      entry("6.md", "Refused", { id: "t-r2", queue: { root: "plain", attempt: 4, rejected: "retry-limit" } }),
    ]);
    startWorkInbox(); await vi.advanceTimersByTimeAsync(3000);
    expect(api.ackWorkInbox).toHaveBeenCalledWith(["1.md", "5.md"]);
    expect(api.rejectWorkInbox).toHaveBeenCalledWith([
      { fileName: "2.md", reason: "not-queue-root", detail: "plain" },
      { fileName: "3.md", reason: "not-queue-root", detail: "missing" },
      { fileName: "4.md", reason: "retry-limit", detail: "q" },
      { fileName: "6.md", reason: "not-queue-root", detail: "plain" },
    ]);
    expect(item("t-new")).toMatchObject({
      title: "Update docs", body: "Add --queue", status: "todo", queueRoot: "q", attempt: 1,
      requester: { kind: "agent", agentId: "dev:a1", sessionId: "s1", label: "Ada@PC" },
    });
    expect(item("t-new")?.assigneeAgentId).toBeUndefined();
    expect(["t-np", "t-gone", "t-a4", "t-r", "t-r2"].map(item)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(item("q")?.queue).toMatchObject({ enabled: true, rejections: [
      { title: "Again", attempt: 4, retryOf: "t-try3", requester: { kind: "human" } },
      { title: "Refused", attempt: 4, retryOf: "t-x", requester: { kind: "human" } },
    ] });
    expect(disk.find((i) => i.id === "t-new")?.queueRoot).toBe("q");
  });
  it("수신함으로 큐를 만들며 처리 시간 제한을 정하고, minutes 0이면 제한을 없앤다", async () => {
    await loadWith([root()]);
    api.scanWorkInbox.mockResolvedValueOnce([
      entry("1.md", "Site", { id: "t-site", makeQueue: true, queueTimeLimit: { minutes: 45, handoffMinutes: 5 } }),
      entry("2.md", "", { edit: { id: "q", queueTimeLimit: { minutes: 0 } } }),
    ]);
    startWorkInbox(); await vi.advanceTimersByTimeAsync(3000);
    expect(api.ackWorkInbox).toHaveBeenCalledWith(["1.md", "2.md"]);
    expect(item("t-site")?.queue).toEqual({ enabled: false, timeLimit: { minutes: 45, handoffMinutes: 5 } });
    // 켤 때 담당이 없던 큐는 불러올 때 업무 담당을 켤 때 담당으로 옮긴다.
    expect(item("q")?.queue).toEqual({ enabled: true, agentId: "w" });
  });
  it("재시도는 보드의 앞 시도 횟수를 잇는다", async () => {
    await loadWith([root(), work("t-1", { queueRoot: "q", attempt: 1, status: "done" })]);
    expect(useWorkItemStore.getState().importInbox([{ id: "t-2", title: "Retry", body: "", queue: { root: "q", retryOf: "t-1", attempt: 1 } }]))
      .toEqual([{ kind: "added", dropped: [] }]);
    expect(item("t-2")).toMatchObject({ attempt: 2, retryOf: "t-1", requester: { kind: "human" } });
  });
});

describe("work queue turns off on outside changes", () => {
  it("수신함이 켜진 루트의 본문을 바꾸면 끄고 제목·업무 담당만 바꾸면 둔다", async () => {
    await loadWith([root()]);
    const store = useWorkItemStore.getState();
    store.applyInbox([{ kind: "edit", id: "q", patch: { title: "Docs queue" } }]);
    expect(item("q")?.queue?.enabled).toBe(true);
    store.applyInbox([{ kind: "edit", id: "q", patch: { body: "New standing order" } }]);
    expect(item("q")?.queue).toEqual({ enabled: false });
    store.setQueue("q", { enabled: true });
    useWorkItemStore.getState().applyInbox([{ kind: "edit", id: "q", patch: { assigneeAgentId: null } }]);
    expect(item("q")?.queue?.enabled).toBe(true);
  });
  it("외부 편집은 큐를 켜거나 바꾸지 못하고 켜진 루트의 본문을 바꾸면 끈다", async () => {
    await loadWith([root(), work("off", { queue: { enabled: false } }), work("plain")]);
    await useWorkItemStore.getState().flush();
    const current = useWorkItemStore.getState().items;
    disk = [
      { ...current[0], title: "Renamed" },
      { ...current[1], queue: { enabled: true } },
      { ...current[2], queue: { enabled: true } },
      work("new-queue", { queue: { enabled: true } }),
    ];
    await useWorkItemStore.getState().refresh();
    expect(item("q")?.queue?.enabled).toBe(true);
    expect(item("off")?.queue).toEqual({ enabled: false });
    expect(item("plain")?.queue).toBeUndefined();
    expect(item("new-queue")?.queue).toEqual({ enabled: false });
    disk = useWorkItemStore.getState().items.map((i) => i.id === "q" ? { ...i, body: "Changed outside" } : i);
    await useWorkItemStore.getState().refresh();
    expect(item("q")).toMatchObject({ body: "Changed outside", queue: { enabled: false } });
  });
  it("앱에서 사람이 고치면 켜진 채로 두고 완료로 옮기면 끈다", async () => {
    await loadWith([root()]);
    const store = useWorkItemStore.getState();
    store.edit("q", { body: "Edited by a person" });
    expect(item("q")?.queue?.enabled).toBe(true);
    store.edit("q", { status: "done" });
    expect(item("q")?.queue?.enabled).toBe(false);
  });
  it("앱을 다시 열어도 켜진 큐는 켜진 채로 읽는다", async () => {
    await loadWith([root()]);
    expect(item("q")?.queue?.enabled).toBe(true);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkItem, WorkQueueCompletion, WorkQueueFailure, WorkQueueRejection } from "@shared/types";
const { api, notify } = vi.hoisted(() => ({
  api: { loadWorkItems: vi.fn(), saveWorkItems: vi.fn(), deliverQueueReport: vi.fn() },
  notify: vi.fn(),
}));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));
vi.mock("../../ipc/osNotify", () => ({ maybeSendOsNotification: notify }));
import { useWorkItemStore } from "../workItemStore";
import { deliverQueueReports, installQueueDelivery, QUEUE_REPORT_MAX_TRIES, QUEUE_REPORT_RETRY_MS, resetQueueDeliveryForTest } from "../queueDelivery";

const initialWork = useWorkItemStore.getState();
const failure = (extra: Partial<WorkQueueFailure> = {}): WorkQueueFailure => ({
  at: 10, taskId: "t-1", title: "Update CLI page", reason: "reported-failed", detail: "no such page",
  requester: { kind: "agent", agentId: "a", sessionId: "s", label: "Ada@pc" }, attempt: 1, ...extra,
});
const completion = (extra: Partial<WorkQueueCompletion> = {}): WorkQueueCompletion => ({
  at: 12, taskId: "t-9", title: "Update release docs", report: "status: done\nchanged: docs/guide.md\nnotes: README.md is out of scope",
  requester: { kind: "agent", agentId: "a", sessionId: "s", label: "Ada@pc" }, attempt: 1, ...extra,
});
const rejection = (extra: Partial<WorkQueueRejection> = {}): WorkQueueRejection => ({
  at: 20, title: "Update", attempt: 4, retryOf: "t-3", requester: { kind: "agent", agentId: "a", label: "Ada@pc" }, ...extra,
});
const root = (queue: Partial<NonNullable<WorkItem["queue"]>>): WorkItem =>
  ({ id: "q", title: "Docs site", body: "", status: "todo", order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, assigneeAgentId: "w", queue: { enabled: true, ...queue } });
const queue = () => useWorkItemStore.getState().items.find((item) => item.id === "q")!.queue!;
let off: () => void = () => {};

async function boot(items: WorkItem[]) {
  useWorkItemStore.setState({ ...initialWork }, true);
  api.loadWorkItems.mockResolvedValue(structuredClone(items));
  await useWorkItemStore.getState().load();
}

beforeEach(async () => {
  vi.clearAllMocks();
  await resetQueueDeliveryForTest();
  api.saveWorkItems.mockResolvedValue(undefined);
  api.deliverQueueReport.mockResolvedValue({ outcome: "sent" });
});
afterEach(async () => { off(); off = () => {}; await resetQueueDeliveryForTest(); await useWorkItemStore.getState().flush(); });

describe("작업 큐 실패 보고 전달", () => {
  it("캐릭터가 넣은 요청의 실패 보고를 그 캐릭터 세션에 넣고, 전했다고 표시해 다시 보내지 않는다", async () => {
    await boot([root({ failures: [failure()] })]);
    await deliverQueueReports();
    expect(api.deliverQueueReport).toHaveBeenCalledTimes(1);
    const [agentId, text] = api.deliverQueueReport.mock.calls[0];
    expect(agentId).toBe("a");
    expect(text).toContain("office-task show t-1");
    expect(text).toContain("--queue q --retry-of t-1");
    expect(queue().failures?.[0].delivered).toBe(true);
    expect(notify).not.toHaveBeenCalled();
    await deliverQueueReports();
    expect(api.deliverQueueReport).toHaveBeenCalledTimes(1);
  });

  it("다른 머신 캐릭터도 보드 id(기기id:캐릭터id) 그대로 넘긴다(연동 경로는 Rust가 고른다)", async () => {
    await boot([root({ failures: [failure({ requester: { kind: "agent", agentId: "dev-2:a", label: "Ada@zbook" } })] })]);
    await deliverQueueReports();
    expect(api.deliverQueueReport.mock.calls[0][0]).toBe("dev-2:a");
  });

  it("사람이 넣은 요청이면 앱 알림을 보낸다", async () => {
    await boot([root({ failures: [failure({ requester: { kind: "human" } })] })]);
    await deliverQueueReports();
    expect(api.deliverQueueReport).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("작업 큐 \"Docs site\": 요청 실패", expect.stringContaining("작업자가 실패로 보고했습니다."));
    expect(queue().failures?.[0].delivered).toBe(true);
  });

  it("큐 트리거가 만든 요청이면 사람이 넣은 요청처럼 앱 알림을 보낸다", async () => {
    await boot([root({
      failures: [failure({ requester: { kind: "trigger", label: "Docs site" } })],
      completions: [completion({ requester: { kind: "trigger", label: "Docs site" } })],
    })]);
    await deliverQueueReports();
    expect(api.deliverQueueReport).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("작업 큐 \"Docs site\": 요청 실패", expect.any(String));
    expect(notify).toHaveBeenCalledWith("작업 큐 \"Docs site\": 요청 완료", expect.any(String));
    expect([queue().failures?.[0].delivered, queue().completions?.[0].delivered]).toEqual([true, true]);
  });

  it("넣지 못하면 잠시 뒤 다시 넣고, 여러 번 실패하면 사람에게 알린다", async () => {
    api.deliverQueueReport.mockRejectedValue(new Error("link-device-offline"));
    await boot([root({ failures: [failure()] })]);
    const start = Date.now();
    await deliverQueueReports(start);
    expect(queue().failures?.[0].delivered).toBeUndefined();
    // 다시 넣을 때가 아니면 넣지 않는다.
    await deliverQueueReports(start + 1);
    expect(api.deliverQueueReport).toHaveBeenCalledTimes(1);
    for (let i = 1; i < QUEUE_REPORT_MAX_TRIES; i += 1) await deliverQueueReports(start + i * QUEUE_REPORT_RETRY_MS + 1_000);
    expect(api.deliverQueueReport).toHaveBeenCalledTimes(QUEUE_REPORT_MAX_TRIES);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][1]).toContain("요청한 캐릭터(Ada@pc)에게 실패 보고를 전하지 못했습니다.");
    expect(queue().failures?.[0].delivered).toBe(true);
  });

  it("받을 캐릭터가 없거나 퇴근했으면 바로 사람에게 알린다", async () => {
    api.deliverQueueReport.mockRejectedValue(new Error("clocked-out"));
    await boot([root({ failures: [failure()] })]);
    await deliverQueueReports();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(queue().failures?.[0].delivered).toBe(true);
  });

  it("큐 담당이 자기 큐에 넣은 요청이면 다음 요청 세션에 끼어들지 않게 사람에게 알린다", async () => {
    await boot([root({ failures: [failure({ requester: { kind: "agent", agentId: "w", sessionId: "sw", label: "Wren@pc" } })] })]);
    await deliverQueueReports();
    expect(api.deliverQueueReport).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][1]).toContain("Wren@pc");
    expect(queue().failures?.[0].delivered).toBe(true);
  });

  it("같은 캐릭터에게 가는 보고는 차례로 넣는다(세션을 두 번 열지 않게)", async () => {
    const order: string[] = [];
    let release: () => void = () => {};
    api.deliverQueueReport.mockImplementation(async (_agent: string, text: string) => {
      const id = text.includes("t-1") ? "t-1" : "t-2";
      order.push(`start ${id}`);
      if (id === "t-1") await new Promise<void>((resolve) => { release = resolve; });
      order.push(`end ${id}`);
      return { outcome: "sent" };
    });
    await boot([root({ failures: [failure(), failure({ at: 11, taskId: "t-2", title: "Other" })] })]);
    const run = deliverQueueReports();
    await vi.waitFor(() => expect(order).toEqual(["start t-1"]));
    release();
    await run;
    expect(order).toEqual(["start t-1", "end t-1", "start t-2", "end t-2"]);
    expect(queue().failures?.every((f) => f.delivered)).toBe(true);
  });

  it("앱을 다시 켜면 못 전한 보고를 전하고, 새로 쌓인 실패도 바로 전한다", async () => {
    await boot([root({ failures: [failure()] })]);
    off = installQueueDelivery();
    await vi.waitFor(() => expect(queue().failures?.[0].delivered).toBe(true));
    useWorkItemStore.getState().setQueue("q", { ...queue(), failures: [...queue().failures!, failure({ at: 30, taskId: "t-5" })] });
    await vi.waitFor(() => expect(api.deliverQueueReport).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(queue().failures?.[1].delivered).toBe(true));
  });
});

describe("작업 큐 완료 보고 전달", () => {
  it("캐릭터가 넣은 요청이 끝나면 작업자 보고 전문을 그 캐릭터 세션에 넣고, 전했다고 표시한다", async () => {
    await boot([root({ completions: [completion()] })]);
    await deliverQueueReports();
    expect(api.deliverQueueReport).toHaveBeenCalledTimes(1);
    const [agentId, text] = api.deliverQueueReport.mock.calls[0];
    expect(agentId).toBe("a");
    expect(text).toContain("작업 큐 완료");
    expect(text).toContain("notes: README.md is out of scope");
    expect(text).toContain("office-task show t-9");
    expect(text).not.toContain("--retry-of");
    expect(queue().completions?.[0].delivered).toBe(true);
    expect(notify).not.toHaveBeenCalled();
    await deliverQueueReports();
    expect(api.deliverQueueReport).toHaveBeenCalledTimes(1);
  });

  it("사람이 넣은 요청이면 완료 알림을 보낸다", async () => {
    await boot([root({ completions: [completion({ requester: { kind: "human" } })] })]);
    await deliverQueueReports();
    expect(api.deliverQueueReport).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("작업 큐 \"Docs site\": 요청 완료", expect.stringContaining("\"Update release docs\"(t-9) 완료"));
    expect(queue().completions?.[0].delivered).toBe(true);
  });

  it("넣지 못하면 사람에게 완료 보고를 전하지 못했다고 알린다", async () => {
    api.deliverQueueReport.mockRejectedValue(new Error("unknown-agent"));
    await boot([root({ completions: [completion()] })]);
    await deliverQueueReports();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][1]).toContain("요청한 캐릭터(Ada@pc)에게 완료 보고를 전하지 못했습니다.");
    expect(queue().completions?.[0].delivered).toBe(true);
  });

  it("실패 보고와 완료 보고는 같은 캐릭터에게 일어난 순서대로 차례로 넣는다", async () => {
    await boot([root({ failures: [failure({ at: 30 })], completions: [completion({ at: 20 })] })]);
    await deliverQueueReports();
    expect(api.deliverQueueReport.mock.calls.map(([, text]) => (text as string).includes("완료") ? "done" : "failed")).toEqual(["done", "failed"]);
    expect(queue().failures?.[0].delivered).toBe(true);
    expect(queue().completions?.[0].delivered).toBe(true);
  });
});

describe("보고 전문과 순서", () => {
  it("작업자가 실패로 보고했으면 이유만이 아니라 보고 전문(notes 포함)을 싣는다", async () => {
    await boot([root({ failures: [failure({ report: "status: failed\nreason: no such page\nnotes: docs/old.md is stale" })] })]);
    await deliverQueueReports();
    const text = api.deliverQueueReport.mock.calls[0][1] as string;
    expect(text).toContain("작업자 보고:\nstatus: failed");
    expect(text).toContain("notes: docs/old.md is stale");
    expect(text).not.toContain("작업자가 남긴 내용:");
  });

  it("앞 보고가 다시 넣기를 기다리는 동안 같은 캐릭터에게 갈 뒤 보고는 넣지 않는다", async () => {
    api.deliverQueueReport.mockRejectedValueOnce(new Error("link-device-offline"));
    await boot([root({ failures: [failure({ at: 10 })], completions: [completion({ at: 20 })] })]);
    const start = Date.now();
    await deliverQueueReports(start);
    expect(api.deliverQueueReport).toHaveBeenCalledTimes(1);
    await deliverQueueReports(start + 1);
    expect(api.deliverQueueReport).toHaveBeenCalledTimes(1);
    expect(queue().completions?.[0].delivered).toBeUndefined();
    await deliverQueueReports(start + QUEUE_REPORT_RETRY_MS + 1_000);
    const order = api.deliverQueueReport.mock.calls.map(([, text]) => (text as string).includes("작업 큐 완료") ? "done" : "failed");
    expect(order).toEqual(["failed", "failed", "done"]);
    expect(queue().failures?.[0].delivered).toBe(true);
    expect(queue().completions?.[0].delivered).toBe(true);
  });

  it("다른 캐릭터에게 갈 보고는 기다리지 않는다", async () => {
    api.deliverQueueReport.mockImplementation(async (agent: string) => { if (agent === "a") throw new Error("link-device-offline"); return { outcome: "sent" }; });
    await boot([root({ failures: [failure({ at: 10 })], completions: [completion({ at: 20, requester: { kind: "agent", agentId: "b", label: "Bo@pc" } })] })]);
    await deliverQueueReports();
    expect(queue().completions?.[0].delivered).toBe(true);
    expect(queue().failures?.[0].delivered).toBeUndefined();
  });
});

describe("재시도 한도 거절 알림", () => {
  it("사람에게 한 번 알리고 표시한다. 큐는 그대로 켜져 있다", async () => {
    await boot([root({ rejections: [rejection(), rejection({ at: 5, notified: true })] })]);
    await deliverQueueReports();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("작업 큐 \"Docs site\": 재시도 한도 초과", expect.stringContaining("큐는 계속 돕니다"));
    expect(queue().rejections?.map((r) => !!r.notified)).toEqual([true, true]);
    expect(queue().enabled).toBe(true);
    await deliverQueueReports();
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

import { afterEach, describe, expect, it } from "vitest";
import type { WorkItem, WorkQueueFailure, WorkQueueRejection } from "@shared/types";
import { initI18nForTest } from "../../i18n";
import {
  failureKey, queueFailureNotice, queueFailureReport, queueRejectionNotice, rejectionKey,
  undeliveredFailures, unnotifiedRejections, withDelivered, withNotified,
} from "../workQueueReport";

const root: WorkItem = { id: "q", title: "Docs site", body: "Keep it current.", status: "todo", order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, queue: { enabled: true } };
const failure = (extra: Partial<WorkQueueFailure> = {}): WorkQueueFailure => ({
  at: 10, taskId: "t-1", title: "Update CLI page", reason: "reported-failed", detail: "no such page",
  requester: { kind: "agent", agentId: "a", sessionId: "s", label: "Ada@pc" }, attempt: 1, ...extra,
});
const rejection = (extra: Partial<WorkQueueRejection> = {}): WorkQueueRejection => ({
  at: 20, title: "Update", attempt: 4, retryOf: "t-3", requester: { kind: "agent", agentId: "a", label: "Ada@pc" }, ...extra,
});

afterEach(async () => { await initI18nForTest(); });

describe("실패 보고 글", () => {
  it("이유·office-task show·다시 넣는 법(--queue·--retry-of)과 남은 시도를 싣는다", () => {
    const text = queueFailureReport(root, failure());
    expect(text).toContain("[Agent Office · 작업 큐 실패]");
    expect(text).toContain("\"Docs site\"");
    expect(text).toContain("t-1 \"Update CLI page\"");
    expect(text).toContain("1/3번째 시도");
    expect(text).toContain("이유: 작업자가 실패로 보고했습니다.");
    expect(text).toContain("작업자가 남긴 내용: no such page");
    expect(text).toContain("office-task show t-1");
    expect(text).toContain("office-task add --queue q --retry-of t-1");
    expect(text).toContain("남은 시도 2번");
  });

  it("시도를 다 썼으면 다시 넣지 말라고 하고, 작업자 이유가 아닌 상세는 오류로 보인다", () => {
    const text = queueFailureReport(root, failure({ attempt: 3, reason: "send-failed", detail: "work-send-profile-unsupported" }));
    expect(text).not.toContain("--retry-of");
    expect(text).toContain("남은 시도가 없습니다(3번 모두 씀)");
    expect(text).toContain("오류: work-send-profile-unsupported");
  });

  it("세션 입력이 거절하는 제어 문자는 지운다", () => {
    const text = queueFailureReport(root, failure({ detail: "a\r\nb\u0007c" }));
    expect(text).toContain("a\nb c");
    expect(/[\r\u0007]/.test(text)).toBe(false);
  });

  it("에이전트에게 가는 글도 앱 언어를 따른다", async () => {
    await initI18nForTest("en");
    const text = queueFailureReport(root, failure({ reason: "no-report", detail: undefined }));
    expect(text).toContain("[Agent Office · work queue failure]");
    expect(text).toContain("Reason: The worker left no report.");
    expect(text).toContain("(2 tries left)");
  });
});

describe("앱 알림", () => {
  it("실패 알림은 큐·요청·이유를, 전하지 못했으면 요청한 캐릭터를 보인다", () => {
    const notice = queueFailureNotice(root, failure({ requester: { kind: "human" } }));
    expect(notice.title).toBe("작업 큐 \"Docs site\": 요청 실패");
    expect(notice.body).toContain("\"Update CLI page\"(t-1, 1/3번째 시도) — 작업자가 실패로 보고했습니다.");
    expect(notice.body).toContain("no such page");
    expect(queueFailureNotice(root, failure(), "undelivered").body).toContain("요청한 캐릭터(Ada@pc)에게 실패 보고를 전하지 못했습니다.");
  });

  it("재시도 한도 거절 알림은 큐가 계속 돈다고 알린다", () => {
    const notice = queueRejectionNotice(root, rejection());
    expect(notice.title).toBe("작업 큐 \"Docs site\": 재시도 한도 초과");
    expect(notice.body).toContain("Ada@pc");
    expect(notice.body).toContain("4번째 시도, 앞 시도 t-3");
    expect(notice.body).toContain("큐는 계속 돕니다");
  });
});

describe("보낼 것 고르기와 표시", () => {
  it("전하지 않은 실패 보고를 오래된 것부터, 알리지 않은 거절만 고른다", () => {
    const other: WorkItem = { ...root, id: "q2", queue: { enabled: true, failures: [failure({ at: 5, taskId: "t-9" })] } };
    const items = [
      { ...root, queue: { enabled: true, failures: [failure(), failure({ at: 1, taskId: "t-0", delivered: true })], rejections: [rejection(), rejection({ at: 2, notified: true })] } },
      other,
    ];
    expect(undeliveredFailures(items).map((entry) => entry.failure.taskId)).toEqual(["t-9", "t-1"]);
    expect(unnotifiedRejections(items).map((entry) => entry.rejection.at)).toEqual([20]);
  });

  it("같은 요청의 다른 실패는 시각으로 가르고, 표시한 것만 바꾼다", () => {
    const queue = { enabled: true, failures: [failure({ at: 1 }), failure({ at: 2 })], rejections: [rejection(), rejection({ at: 30 })] };
    const delivered = withDelivered(queue, "q", failureKey("q", { taskId: "t-1", at: 2 }));
    expect(delivered.failures?.map((f) => !!f.delivered)).toEqual([false, true]);
    // 이미 표시했거나 없는 것이면 같은 큐를 돌려준다(저장하지 않는다).
    expect(withDelivered(delivered, "q", failureKey("q", { taskId: "t-1", at: 2 }))).toBe(delivered);
    expect(withDelivered(queue, "q", "nope")).toBe(queue);
    const notified = withNotified(queue, "q", new Set([rejectionKey("q", rejection({ at: 30 }))]));
    expect(notified.rejections?.map((r) => !!r.notified)).toEqual([false, true]);
    expect(withNotified(notified, "q", new Set([rejectionKey("q", rejection({ at: 30 }))]))).toBe(notified);
  });
});

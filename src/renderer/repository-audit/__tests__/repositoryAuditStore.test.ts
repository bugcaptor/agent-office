import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RepositoryAuditItem } from "@shared/types";
import { auditActionPending, useRepositoryAuditStore } from "../repositoryAuditStore";

const api = vi.hoisted(() => ({ repositoryAuditList: vi.fn(), repositoryAuditPush: vi.fn(), openInTerminal: vi.fn() }));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));

const repo: RepositoryAuditItem = {
  path: "/repo", name: "repo", lastWorkedAt: 42, branch: "main", upstream: "origin/main", hasRemote: true,
  ahead: 1, behind: 0, changedCount: 0, conflictCount: 0, timedOut: false, unavailable: false,
};
const store = useRepositoryAuditStore.getState;
const initial = store();

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  useRepositoryAuditStore.setState({ ...initial, open: true, items: [repo] }, true);
  api.repositoryAuditList.mockResolvedValue([repo]);
});
afterEach(() => vi.restoreAllMocks());

describe("저장소 점검 액션", () => {
  it("푸시 도중 중복 푸시와 점검을 막고, 창을 다시 열어도 성공한 푸시를 재전송하지 않는다", async () => {
    const pending = deferred<RepositoryAuditItem>();
    api.repositoryAuditPush.mockReturnValueOnce(pending.promise);
    const run = store().push(repo.path);
    expect(auditActionPending(store())).toBe(true);
    await store().push(repo.path);
    await store().refresh();
    store().close();
    store().openOverlay();
    expect(api.repositoryAuditList).not.toHaveBeenCalled();
    expect(api.repositoryAuditPush).toHaveBeenCalledTimes(1);

    pending.resolve({ ...repo, ahead: 0, lastWorkedAt: 0 });
    await run;
    expect(store().items).toEqual([{ ...repo, ahead: 0 }]);
    expect(auditActionPending(store())).toBe(false);
    await store().push(repo.path);
    expect(api.repositoryAuditPush).toHaveBeenCalledTimes(1);
  });

  it("푸시 실패 뒤에는 새 점검으로 푸시 가능한 상태가 확인되어야 다시 보낸다", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    api.repositoryAuditPush.mockRejectedValueOnce("timed out").mockResolvedValueOnce({ ...repo, ahead: 0 });
    await store().push(repo.path);
    expect(store().pushErrors[repo.path]).toBe("timed out");
    await store().push(repo.path);
    expect(api.repositoryAuditPush).toHaveBeenCalledTimes(1);

    await store().refresh();
    await store().push(repo.path);
    expect(api.repositoryAuditPush).toHaveBeenCalledTimes(2);
  });

  it("터미널 열기는 같은 저장소에서 한 요청만 보내고, 다른 저장소나 완료 후에는 열 수 있다", async () => {
    const other = { ...repo, path: "/other" };
    useRepositoryAuditStore.setState({ items: [repo, other] });
    const pending = deferred<void>();
    api.openInTerminal.mockReturnValueOnce(pending.promise);
    const run = store().openTerminal(repo.path);
    await store().openTerminal(repo.path);
    await store().push(repo.path);
    await store().openTerminal(other.path);
    expect(api.openInTerminal.mock.calls).toEqual([[repo.path], [other.path]]);
    expect(api.repositoryAuditPush).not.toHaveBeenCalled();

    pending.resolve();
    await run;
    await store().openTerminal(repo.path);
    expect(api.openInTerminal).toHaveBeenCalledTimes(3);
  });
});

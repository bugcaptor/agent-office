// @vitest-environment jsdom
// 업무 패널 원격 보드: 원격 보드 행 → 업무 모양, 편집 patch, 저장소 묶기, 그리고 원격 보드 스토어·화면이 이 머신 보드
// (workItemStore — 자동 진행·예약이 보는 것)를 건드리지 않고 조작을 모두 그 머신(link_board_op)으로 보내는지.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RemoteBoard, RemoteOffice } from "@shared/types";
import boardFixture from "@shared/contract-fixtures/link-board.json";
import remoteFixture from "@shared/contract-fixtures/link-remote.json";

const { api } = vi.hoisted(() => ({
  api: {
    linkBoardList: vi.fn(), linkBoardOp: vi.fn(), saveWorkItems: vi.fn(), loadWorkItems: vi.fn().mockResolvedValue([]),
    workAgentModels: vi.fn().mockResolvedValue([]), repoMemoRepoOf: vi.fn(),
  },
}));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));
import { boardItems, boardTaskToWorkItem, editPatch, refreshRemoteBoard, remoteBoardOp, selectBoard, useRemoteBoard } from "../../link/remoteBoard";
import { setRemoteOffice } from "../../link/remoteFloors";
import { useWorkItemStore } from "../workItemStore";
import { groupByRepo, NO_REPO, repoOfUrl } from "../repoGroups";
import { RemoteBoardView, boardErrorText } from "../RemoteBoardView";

const STUDIO = "d-1a2b3c4d";
const LAPTOP = "d-5e6f7a8b";
const fixture = () => structuredClone(boardFixture) as unknown as RemoteBoard;

beforeEach(() => {
  api.linkBoardList.mockReset(); api.linkBoardOp.mockReset(); api.saveWorkItems.mockClear();
  useRemoteBoard.setState({ selected: null, boards: {}, busy: {}, allDone: false });
  setRemoteOffice(remoteFixture as RemoteOffice);
});
afterEach(() => cleanup());

describe("remote board model", () => {
  it("maps board rows to work items without null fields", () => {
    const board = fixture();
    const item = boardTaskToWorkItem(board.open[0]);
    expect(item).toMatchObject({ id: "t-r1", assigneeAgentId: "agent-a", status: "in_progress", repo: { url: "github.com/acme/app", subpath: "server" }, sessionIds: ["s-9"] });
    expect("lastError" in item || "autoRun" in item || "dependsOn" in item || "plan" in item).toBe(false);
    expect(boardTaskToWorkItem(board.open[2])).toMatchObject({ plan: true, dependsOn: ["t-r2"] });
    expect(boardItems(board).map((i) => i.id)).toEqual(["t-r1", "t-r2", "t-r3", "t-r4", "t-r5", "t-r6"]);
  });

  it("builds edit patches with only route fields and nulls for cleared values", () => {
    expect(editPatch({ title: "x", assigneeAgentId: undefined, dependsOn: [], plan: undefined, maxFollowUps: 3, repo: { url: "u" } }))
      .toEqual({ title: "x", assigneeAgentId: null, dependsOn: null, plan: false, maxFollowUps: 3 });
  });

  it("groups tasks by repository with the no-repo group last", () => {
    const acme = { key: "github.com/acme/app", name: "acme/app", kind: "remote" as const };
    const items = boardItems(fixture());
    const groups = groupByRepo(items, (i) => (i.assigneeAgentId === "agent-a" ? acme : undefined));
    expect(groups.map((g) => [g.key, g.items.length])).toEqual([[acme.key, 3], [NO_REPO, 3]]);
    expect(repoOfUrl("github.com/Acme/app.git/", [acme])).toBe(acme);
    expect(repoOfUrl("github.com/other/app", [acme])).toBeUndefined();
  });

  it("turns board error codes into sentences", () => {
    const t = (key: string, o?: Record<string, unknown>) => `${key}${o ? JSON.stringify(o) : ""}`;
    expect(boardErrorText(t, "link-board-offline", "pc")).toBe('board.errors.offline{"machine":"pc"}');
    expect(boardErrorText(t, "link-board-unsupported", "pc")).toBe('board.oldApp{"machine":"pc"}');
    expect(boardErrorText(t, "weird-thing", "pc")).toBe('board.errors.generic{"error":"weird-thing"}');
  });
});

describe("remote board store", () => {
  it("polls by rev and sends ops to that machine without touching this machine's board", async () => {
    const local = useWorkItemStore.getState().items;
    api.linkBoardList.mockResolvedValue(fixture());
    await refreshRemoteBoard(STUDIO);
    const first = useRemoteBoard.getState().boards[STUDIO].board;
    await refreshRemoteBoard(STUDIO);
    expect(useRemoteBoard.getState().boards[STUDIO].board).toBe(first);
    api.linkBoardOp.mockResolvedValue({ ok: true });
    await expect(remoteBoardOp(STUDIO, { op: "done", id: "t-r2" })).resolves.toEqual({ ok: true, result: { ok: true } });
    expect(api.linkBoardOp).toHaveBeenCalledWith(STUDIO, { op: "done", id: "t-r2" });
    api.linkBoardOp.mockRejectedValue("link-board-offline");
    await expect(remoteBoardOp(STUDIO, { op: "delete", id: "t-r2" })).resolves.toEqual({ ok: false, error: "link-board-offline" });
    expect(useRemoteBoard.getState().busy).toEqual({});
    expect(useWorkItemStore.getState().items).toBe(local);
    expect(api.saveWorkItems).not.toHaveBeenCalled();
  });

  it("keeps the last copy and records a failed read", async () => {
    api.linkBoardList.mockResolvedValueOnce(fixture()).mockRejectedValueOnce(new Error("link-board-unsupported"));
    await refreshRemoteBoard(STUDIO);
    await refreshRemoteBoard(STUDIO);
    expect(useRemoteBoard.getState().boards[STUDIO]).toMatchObject({ error: "link-board-unsupported", board: { rev: "0123456789abcdef" } });
    selectBoard(STUDIO);
    expect(useRemoteBoard.getState().selected).toBe(STUDIO);
  });
});

describe("RemoteBoardView", () => {
  it("shows that machine's characters and saves edits there", async () => {
    api.linkBoardList.mockResolvedValue(fixture());
    api.linkBoardOp.mockResolvedValue({ ok: true });
    render(<RemoteBoardView deviceId={STUDIO} />);
    await screen.findByText("Search API: query endpoint");
    // 저장소별로 묶고 카드에 그 머신 담당 이름을 단다.
    expect(screen.getAllByText("Ada").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Bo").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText("Search API: query endpoint"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryAllByRole("textbox")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "수정" }));
    const title = within(dialog).getAllByRole("textbox")[0];
    fireEvent.change(title, { target: { value: "Renamed" } });
    await act(async () => { fireEvent.submit(title.closest("form")!); });
    await waitFor(() => expect(api.linkBoardOp).toHaveBeenCalledWith(STUDIO, { op: "edit", id: "t-r2", patch: { title: "Renamed" } }));
  });

  it("picks that machine's character when starting (new app) and keeps the assignee field for an old app", async () => {
    api.linkBoardList.mockResolvedValue(fixture());
    api.linkBoardOp.mockResolvedValue({ ok: true });
    const { unmount } = render(<RemoteBoardView deviceId={STUDIO} />);
    fireEvent.click(await screen.findByText("Triage crash reports"));
    let dialog = await screen.findByRole("dialog");
    const pick = within(dialog).getByRole("combobox", { name: /맡길 캐릭터/ }) as HTMLSelectElement;
    // 담당이 없으면 쉬는 첫 캐릭터(Ada는 답 대기라 Bo).
    expect(pick.value).toBe("agent-b");
    fireEvent.change(pick, { target: { value: "agent-a" } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "보내기" })); });
    await waitFor(() => expect(api.linkBoardOp).toHaveBeenCalledWith(STUDIO, { op: "start", id: "t-r5", agentId: "agent-a" }));
    unmount();
    cleanup();
    useRemoteBoard.setState({ selected: null, boards: {}, busy: {}, allDone: false });
    const old = fixture();
    delete old.ops;
    api.linkBoardList.mockResolvedValue(old);
    api.linkBoardOp.mockClear();
    render(<RemoteBoardView deviceId={STUDIO} />);
    fireEvent.click(await screen.findByText("Triage crash reports"));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("combobox", { name: /맡길 캐릭터/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "수정" }));
    expect(within(dialog).getByRole("combobox", { name: /담당/ })).toBeTruthy();
  });

  it("locks an offline machine's copy", async () => {
    api.linkBoardList.mockResolvedValue({ ...fixture(), machine: { id: LAPTOP, name: "laptop" }, online: false, readOnly: true, syncedAt: Date.now() - 60_000 });
    render(<RemoteBoardView deviceId={LAPTOP} />);
    const band = await screen.findByRole("status");
    expect(band.className).toContain("ro");
    expect((document.querySelector(".work-new-btn") as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector(".work-group-add")).toBeNull();
  });

  it("collapses consecutive done plan members separately on a remote board", async () => {
    const base = fixture();
    const row = (id: string, title: string, status: "todo" | "done", order: number, extra: Record<string, unknown> = {}) => ({
      id, title, body: "", status, order, assigneeAgentId: "agent-a", sessionIds: [], createdAt: 1, updatedAt: 1, ...extra,
    });
    const board = {
      ...base,
      open: [
        row("p-root", "Remote Plan", "todo", 0, { plan: true, dependsOn: ["p-1", "p-2", "p-3", "p-4"] }),
        row("p-3", "Open Middle", "todo", 3, { dependsOn: ["p-2"] }),
      ],
      done: [
        row("p-1", "Done 1", "done", 1),
        row("p-2", "Done 2", "done", 2, { dependsOn: ["p-1"] }),
        row("p-4", "Done 4", "done", 4, { dependsOn: ["p-3"] }),
      ],
      doneTotal: 3,
    };
    api.linkBoardList.mockResolvedValue(board);
    render(<RemoteBoardView deviceId={STUDIO} />);
    await screen.findByText("Remote Plan");
    const members = document.querySelector(".work-plan-members")!;
    const children = [...members.children];
    expect(children.map((el) => el.tagName === "DETAILS" ? el.querySelector("summary")!.textContent : el.id)).toEqual([
      "완료 (2)", "remote-work-p-3", "완료 (1)",
    ]);
    const [firstDone, secondDone] = [children[0] as HTMLDetailsElement, children[2] as HTMLDetailsElement];
    expect(firstDone.open).toBe(false);
    expect(secondDone.open).toBe(false);
    firstDone.open = true; fireEvent(firstDone, new Event("toggle"));
    expect(firstDone.open).toBe(true);
    expect(secondDone.open).toBe(false);
  });
});

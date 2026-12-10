// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Discussion, DiscussionRun, RolesFile } from "@shared/types";
import forcedRun from "@shared/contract-fixtures/discussion-run.forced-wrap.json";

const api = vi.hoisted(() => ({
  loadRoles: vi.fn<() => Promise<RolesFile | null>>(),
  saveRoles: vi.fn().mockResolvedValue(undefined),
  loadDiscussions: vi.fn<() => Promise<Discussion[]>>(),
  saveDiscussion: vi.fn<(d: Discussion) => Promise<void>>(),
  deleteDiscussion: vi.fn<(id: string) => Promise<void>>(),
  workAgentModels: vi.fn().mockResolvedValue([]),
  // 답한 뒤 실행기가 사회자 탭을 열려고 한다. 이 테스트는 열기 실패(멈춤)까지만 본다.
  openDiscussionSession: vi.fn().mockRejectedValue(new Error("work-send-create-failed")),
  loadDiscussionMemo: vi.fn<(id: string) => Promise<string | null>>(),
  openDiscussionMemo: vi.fn<(id: string) => Promise<void>>(),
  openDiscussionTranscript: vi.fn<(id: string, markdown: string) => Promise<void>>(),
  discussionImages: vi.fn().mockResolvedValue([]),
  discussionImage: vi.fn<(id: string, index: number, n: number) => Promise<string | null>>(),
}));
const { openUrl } = vi.hoisted(() => ({ openUrl: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));
vi.mock("../../terminal/TerminalRegistry", () => ({ terminalRegistry: { ensure: vi.fn(), destroy: vi.fn(), get: vi.fn(), has: vi.fn() } }));
vi.mock("../../workpanels/AgentFace", () => ({ AgentFace: () => null }));

import { useAppStore } from "../../store/appStore";
import { resetRoleStoreForTest } from "../roleStore";
import { resetDiscussionStoreForTest, useDiscussionStore } from "../discussionStore";
import { DiscussionDialogs, DiscussionSection } from "../DiscussionSection";

/** 업무 패널은 카드 묶음과 (패널 밖의) 대화상자를 함께 마운트한다. */
const Discussions = () => <><DiscussionSection /><DiscussionDialogs /></>;

const adaCwd = "//office/share/ada";
const roles: RolesFile = {
  version: 1,
  roles: [
    { id: "mod", name: "사회자", perspective: "", stance: "moderator", criteria: "" },
    { id: "critic", name: "비판자", perspective: "", stance: "critical", criteria: "", agent: { cli: "codex", model: "gpt" } },
  ],
};
const agent = (id: string, name: string, extra = {}) => ({ id, name, role: "", seed: id, createdAt: 0, deskIndex: 0, ...extra });
const ready: Discussion = {
  id: "d1", topic: "회의실 이름", context: "맥락 글", participants: [
    { agentId: "a1", roleId: "mod", agent: { cli: "claude" } },
    { agentId: "a2", roleId: "gone", agent: { cli: "codex", model: "gpt" } },
  ],
  moderatorAgentId: "a1", limits: { maxRounds: 4, maxMinutes: 30, maxCostUsd: 5, usageGuard: true },
  state: "ready", round: 0, transcript: [], costUsd: 0, createdAt: 1, updatedAt: 1,
};

beforeEach(() => {
  resetRoleStoreForTest();
  resetDiscussionStoreForTest();
  api.loadRoles.mockReset().mockResolvedValue(structuredClone(roles));
  api.loadDiscussions.mockReset().mockResolvedValue([]);
  api.saveDiscussion.mockReset().mockResolvedValue(undefined);
  api.deleteDiscussion.mockReset().mockResolvedValue(undefined);
  useAppStore.setState({
    agents: {
      a1: agent("a1", "Ada", { defaultRoleId: "mod" }),
      a2: agent("a2", "Bo", { defaultRoleId: "critic" }),
      a3: agent("a3", "Cy", { defaultAgent: { cli: "agy" } }),
    },
    agentOrder: ["a1", "a2", "a3"],
  });
});
afterEach(() => cleanup());

const dialog = () => screen.getByRole("dialog");

describe("DiscussionSection", () => {
  it("hides the card group when there is nothing and creates a ready discussion from the dialog", async () => {
    const { container } = render(<Discussions />);
    await waitFor(() => expect(useDiscussionStore.getState().status).toBe("ready"));
    expect(container.querySelector(".discussion-group")).toBeNull();
    act(() => useDiscussionStore.getState().openDialog({ kind: "new" }));
    const topic = await screen.findByPlaceholderText(/무엇을 정하거나/);
    // 사회자는 기본 역할이 사회자인 Ada. 작업 폴더는 비어 있다(캐릭터에는 작업 폴더가 없다, 비우면 홈).
    const cwd = within(dialog()).getByPlaceholderText("비우면 ~/AgentOffice") as HTMLInputElement;
    expect(cwd.value).toBe("");
    const create = within(dialog()).getByRole("button", { name: "만들기" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    expect(screen.getByText("주제를 적으세요.")).toBeTruthy();
    fireEvent.change(topic, { target: { value: "저장 방식" } });
    expect(screen.getByText("토론자를 한 명 이상 넣으세요.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "토론자 추가" }));
    fireEvent.click(screen.getByRole("button", { name: "토론자 추가" }));
    expect(screen.getByText("토론자 (2/4)")).toBeTruthy();
    // 세 명이 다 들어가 더 넣을 팀원이 없다.
    expect((screen.getByRole("button", { name: "토론자 추가" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(cwd, { target: { value: "./repo" } });
    expect(create.disabled).toBe(true);
    expect(cwd.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(cwd, { target: { value: adaCwd } }); // 사람이 고른 폴더는 그대로 저장된다.
    const limitSummary = within(dialog()).getByText("최대 4라운드 · 30분 · $5");
    expect(limitSummary.closest("details")!.open).toBe(false);
    fireEvent.click(limitSummary);
    fireEvent.change(within(dialog()).getByRole("spinbutton", { name: "최대 라운드" }), { target: { value: "20" } });
    expect(create.disabled).toBe(true);
    fireEvent.change(within(dialog()).getByRole("spinbutton", { name: "최대 라운드" }), { target: { value: "3" } });
    fireEvent.click(create);
    await waitFor(() => expect(api.saveDiscussion).toHaveBeenCalledTimes(1));
    const saved = api.saveDiscussion.mock.calls[0][0];
    expect(saved).toMatchObject({ topic: "저장 방식", state: "ready", moderatorAgentId: "a1", cwd: adaCwd, limits: { maxRounds: 3, maxMinutes: 30, maxCostUsd: 5, usageGuard: true } });
    expect(saved.participants).toEqual([
      { agentId: "a1", roleId: "mod", agent: { cli: "claude" } },
      { agentId: "a2", roleId: "critic", agent: { cli: "codex", model: "gpt" } },
      { agentId: "a3", agent: { cli: "agy" } },
    ]);
    await waitFor(() => expect(container.querySelector(".discussion-card")).toBeTruthy());
    expect(useDiscussionStore.getState().dialog).toBeNull();
  });

  it("shows a card, opens the detail, edits a ready discussion and deletes it after confirming", async () => {
    api.loadDiscussions.mockResolvedValue([structuredClone(ready)]);
    const { container } = render(<Discussions />);
    const card = await screen.findByRole("button", { name: /회의실 이름/ });
    expect(container.querySelector(".discussion-card small")?.textContent).toBe("최대 4라운드 · 30분 · $5");
    fireEvent.click(card);
    expect(within(dialog()).getByText("맥락 글")).toBeTruthy();
    // 지워진 역할은 "지워진 역할"로 읽는다.
    await waitFor(() => expect(within(dialog()).getByText(/지워진 역할 · codex · gpt/)).toBeTruthy());
    fireEvent.click(within(dialog()).getByRole("button", { name: "고치기" }));
    const topic = await screen.findByDisplayValue("회의실 이름");
    fireEvent.change(topic, { target: { value: "회의실 이름 정하기" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(api.saveDiscussion).toHaveBeenCalledTimes(1));
    const saved = api.saveDiscussion.mock.calls[0][0];
    expect(saved).toMatchObject({ id: "d1", topic: "회의실 이름 정하기", createdAt: 1 });
    expect(saved.participants).toEqual(ready.participants);
    // 저장하면 보기로 돌아온다.
    fireEvent.click(await within(dialog()).findByRole("button", { name: "삭제" }));
    expect(api.deleteDiscussion).not.toHaveBeenCalled();
    fireEvent.click(within(dialog()).getByRole("button", { name: "정말 삭제" }));
    await waitFor(() => expect(api.deleteDiscussion).toHaveBeenCalledWith("d1"));
    await waitFor(() => expect(container.querySelector(".discussion-card")).toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not offer edit or delete while a discussion is running", async () => {
    // 진행 시간은 누계 7분 + 지금 흐르는 구간 5분, 비용은 추산 누계.
    api.loadDiscussions.mockResolvedValue([{ ...structuredClone(ready), state: "running", round: 2, costUsd: 0.4231,
      activeMs: 7 * 60_000, activeSince: Date.now() - 5 * 60_000 - 1000 }]);
    render(<Discussions />);
    const meter = `2/4 라운드 · 12/${ready.limits.maxMinutes}분 · $0.42/$${ready.limits.maxCostUsd}`;
    expect(await screen.findByText(meter, { selector: ".discussion-card .discussion-run-meter" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /회의실 이름/ }));
    expect(within(dialog()).getAllByText(meter).length).toBeGreaterThan(0);
    expect(within(dialog()).queryByRole("button", { name: "고치기" })).toBeNull();
    expect(within(dialog()).queryByRole("button", { name: "삭제" })).toBeNull();
  });
});

describe("DiscussionSection run controls", () => {
  const open = async () => fireEvent.click(await screen.findByRole("button", { name: /회의실 이름/ }));

  it("offers start for a ready discussion and explains why it is blocked", async () => {
    api.loadDiscussions.mockResolvedValue([structuredClone(ready)]);
    useAppStore.setState((s) => ({ appSettings: { ...s.appSettings, observerEnabled: false } }));
    render(<Discussions />);
    await open();
    expect((within(dialog()).getByRole("button", { name: "시작" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog()).getByText(/관찰 훅이 꺼져/)).toBeTruthy();
    act(() => useAppStore.setState((s) => ({ appSettings: { ...s.appSettings, observerEnabled: true } })));
    expect((within(dialog()).getByRole("button", { name: "시작" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("highlights a card whose moderator asked the person and takes the answer from the detail", async () => {
    const waiting: Discussion = { ...structuredClone(ready), state: "waiting_user", round: 2, run: { phase: "user", turns: [], seen: {}, question: "예산은 얼마인가요?" } };
    api.loadDiscussions.mockResolvedValue([waiting]);
    render(<Discussions />);
    const card = (await screen.findByRole("button", { name: /회의실 이름/ })).closest("article")!;
    expect(card.classList.contains("attention")).toBe(true);
    fireEvent.click(within(card).getByRole("button", { name: /회의실 이름/ }));
    expect(within(dialog()).getByText("예산은 얼마인가요?")).toBeTruthy();
    const submit = within(dialog()).getByRole("button", { name: "답하기" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(dialog()).getByRole("textbox", { name: "답" }), { target: { value: "10만 원" } });
    fireEvent.click(submit);
    const d = useDiscussionStore.getState().discussions[0];
    expect(d.transcript.slice(-1)[0]).toMatchObject({ kind: "answer", text: "10만 원" });
    expect(d.run?.phase).toBe("moderator");
  });

  it("shows the decision memo of a concluded discussion, opens it in the browser and confirms the conclusion", async () => {
    const review: Discussion = { ...structuredClone(ready), state: "review", round: 3, endedAt: 9, decisionMemoPath: "/data/discussions/memos/d1.md" };
    api.loadDiscussions.mockResolvedValue([review]);
    api.loadDiscussionMemo.mockReset().mockResolvedValue("# 결정 메모: 회의실 이름\n\n## 결론\n\n**북쪽** 구석 <img src=x onerror=alert(1)> [근거](https://example.com/a)\n");
    api.openDiscussionMemo.mockReset().mockResolvedValue(undefined);
    render(<Discussions />);
    const card = (await screen.findByRole("button", { name: /회의실 이름/ })).closest("article")!;
    expect(card.classList.contains("attention")).toBe(true);
    expect(within(card).getByText("결정 메모를 확인하고 결론 확인을 누르세요")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: /회의실 이름/ }));
    const body = await waitFor(() => {
      const el = dialog().querySelector(".discussion-memo-body");
      if (!el) throw new Error("memo not rendered yet");
      return el;
    });
    expect(api.loadDiscussionMemo).toHaveBeenCalledWith("d1");
    expect(body.querySelector("strong")?.textContent).toBe("북쪽");
    // 에이전트가 쓴 글이므로 스크립트 속성은 걸러진다. 링크는 웹뷰가 아니라 OS로 연다.
    expect(body.innerHTML).not.toContain("onerror");
    fireEvent.click(within(body as HTMLElement).getByRole("link", { name: "근거" }));
    expect(openUrl).toHaveBeenCalledWith("https://example.com/a");
    fireEvent.click(within(dialog()).getByRole("button", { name: "브라우저로 열기" }));
    expect(api.openDiscussionMemo).toHaveBeenCalledWith("d1");
    // 결론 확인 대기에서는 끝내기 대신 결론 확인을 보이고, 지울 수 있다.
    expect(within(dialog()).queryByRole("button", { name: "끝내기" })).toBeNull();
    expect(within(dialog()).getByRole("button", { name: "삭제" })).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole("button", { name: "결론 확인" }));
    expect(useDiscussionStore.getState().discussions[0].state).toBe("finished");
    expect(within(dialog()).queryByRole("button", { name: "결론 확인" })).toBeNull();
    expect(dialog().querySelector(".discussion-memo-body")).toBeTruthy();
  });

  it("says so when the memo file cannot be read", async () => {
    const done: Discussion = { ...structuredClone(ready), state: "finished", decisionMemoPath: "/data/discussions/memos/d1.md" };
    api.loadDiscussions.mockResolvedValue([done]);
    api.loadDiscussionMemo.mockReset().mockResolvedValue(null);
    render(<Discussions />);
    fireEvent.click(await screen.findByRole("button", { name: /회의실 이름/ }));
    expect(await within(dialog()).findByText("메모 파일을 읽지 못했습니다.")).toBeTruthy();
    expect((within(dialog()).getByRole("button", { name: "브라우저로 열기" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows a forced wrap-up waiting on usage, and offers skipping the wait or pausing it", async () => {
    // 계약 fixture: 시간 상한으로 강제 정리 중, 사회자 차례가 Claude 사용량을 기다린다.
    const run = structuredClone(forcedRun) as DiscussionRun;
    const waiting: Discussion = { ...structuredClone(ready), state: "paused", round: 3, run: { ...run, turns: [{ agentId: "a1" }], usageWait: { ...run.usageWait!, agentId: "a1" } } };
    api.loadDiscussions.mockResolvedValue([waiting]);
    render(<Discussions />);
    await open();
    expect(within(dialog()).getByText("정리 중 (시간 상한)")).toBeTruthy();
    expect(within(dialog()).getByText(/리셋되기를 기다립니다/)).toBeTruthy();
    expect(within(dialog()).getByText(/약 97%로 한도 95%에 닿았습니다/)).toBeTruthy();
    expect(within(dialog()).getByRole("button", { name: "기다리지 않고 계속" })).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole("button", { name: "멈춤" }));
    expect(useDiscussionStore.getState().discussions[0].run).toMatchObject({ pauseReason: "user", usageWait: undefined });
  });

  it("shows why a discussion paused and offers resume and end", async () => {
    const paused: Discussion = { ...structuredClone(ready), state: "paused", round: 1, run: { phase: "opening", turns: [], seen: {}, pauseReason: "human-input" } };
    api.loadDiscussions.mockResolvedValue([paused]);
    render(<Discussions />);
    await open();
    expect(within(dialog()).getByText(/쓰다 만 입력/)).toBeTruthy();
    expect(within(dialog()).getByRole("button", { name: "계속" })).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole("button", { name: "끝내기" }));
    expect(within(dialog()).getByRole("button", { name: "정말 끝내기" })).toBeTruthy();
  });
});

describe("DiscussionEditor stray roles", () => {
  it("keeps a saved role that no longer fits its seat visible by name", async () => {
    // a2의 역할 critic이 나중에 사회자 스탠스로 바뀐 경우: 토론자 칸 선택지에는 없지만 값은 남는다.
    api.loadRoles.mockResolvedValue({ version: 1, roles: [roles.roles[0], { ...roles.roles[1], stance: "moderator" }] });
    api.loadDiscussions.mockResolvedValue([{ ...structuredClone(ready), participants: [ready.participants[0], { ...ready.participants[1], roleId: "critic" }] }]);
    render(<Discussions />);
    await waitFor(() => expect(useDiscussionStore.getState().status).toBe("ready"));
    act(() => useDiscussionStore.getState().openDialog({ kind: "edit", id: "d1" }));
    await screen.findByDisplayValue("회의실 이름");
    const roleSelects = within(dialog()).getAllByRole("combobox", { name: "역할" }) as HTMLSelectElement[];
    expect(roleSelects[1].value).toBe("critic");
    expect(roleSelects[1].selectedOptions[0].textContent).toBe("비판자");
  });
});

describe("DiscussionTranscript", () => {
  const long = Array.from({ length: 14 }, (_, i) => `줄 ${i + 1}`).join("\n");
  const said = (round: number, kind: Discussion["transcript"][number]["kind"], text: string, agentId?: string) =>
    ({ at: 1_720_000_000_000 + round * 60_000, round, kind, text, ...(agentId ? { agentId } : {}) });
  const held: Discussion = {
    ...structuredClone(ready), state: "review", round: 2, endedAt: 9,
    transcript: [
      said(1, "opening", long, "a2"),
      said(2, "moderator", "- Bo: 근거는?", "a1"),
      said(2, "statement", "**측정값**이 있다", "a2"),
      said(2, "notice", "라운드 상한"),
    ],
  };

  it("opens on the overview, lists every utterance by round on the transcript tab, filters, folds long ones and exports all", async () => {
    api.loadDiscussions.mockResolvedValue([held]);
    api.openDiscussionTranscript.mockReset().mockResolvedValue(undefined);
    api.loadDiscussionMemo.mockReset().mockResolvedValue(null);
    render(<Discussions />);
    await waitFor(() => expect(useDiscussionStore.getState().status).toBe("ready"));
    act(() => useDiscussionStore.getState().openDialog({ kind: "view", id: "d1" }));
    expect(within(dialog()).getByRole("tab", { name: "개요" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(within(dialog()).getByRole("tab", { name: /속기록/ }));
    const list = () => dialog().querySelector(".discussion-transcript-list")!;
    expect([...list().querySelectorAll(".transcript-round")].map((el) => el.textContent)).toEqual(["1라운드", "2라운드"]);
    expect(list().querySelectorAll(".transcript-entry")).toHaveLength(4);
    expect(list().querySelector(".transcript-entry.kind-statement .transcript-entry-body strong")?.textContent).toBe("측정값");

    // 긴 발언은 접혀 있다가 펼친다.
    const more = within(dialog()).getByRole("button", { name: "더 보기" });
    expect(list().querySelector(".transcript-entry.kind-opening .transcript-entry-body")!.classList.contains("clamped")).toBe(true);
    fireEvent.click(more);
    expect(list().querySelector(".transcript-entry.kind-opening .transcript-entry-body")!.classList.contains("clamped")).toBe(false);
    expect(within(dialog()).getByRole("button", { name: "접기" })).toBeTruthy();

    // 사회자 묶음을 끄면 지목이 빠지고, 화자 Bo를 고르면 Bo의 발언만 남는다.
    fireEvent.click(within(dialog()).getByRole("button", { name: "사회자" }));
    expect(list().querySelector(".kind-moderator")).toBeNull();
    fireEvent.click(within(dialog()).getByRole("button", { name: "사회자" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Bo" }));
    expect([...list().querySelectorAll(".transcript-entry")].map((el) => el.className.match(/kind-(\w+)/)![1])).toEqual(["opening", "statement"]);

    // 내보내기는 필터와 상관없이 전체를 보낸다.
    fireEvent.click(within(dialog()).getByRole("button", { name: "내보내기" }));
    expect(api.openDiscussionTranscript).toHaveBeenCalledTimes(1);
    const [id, markdown] = api.openDiscussionTranscript.mock.calls[0];
    expect(id).toBe("d1");
    for (const u of held.transcript) expect(markdown).toContain(u.text);
  });

  it("opens straight on the transcript tab pointing at the given utterance (from the meeting board)", async () => {
    api.loadDiscussions.mockResolvedValue([held]);
    render(<Discussions />);
    await waitFor(() => expect(useDiscussionStore.getState().status).toBe("ready"));
    act(() => useDiscussionStore.getState().openDialog({ kind: "view", id: "d1", tab: "transcript", focus: 2 }));
    expect(within(dialog()).getByRole("tab", { name: /속기록/ }).getAttribute("aria-selected")).toBe("true");
    expect(dialog().querySelector('[data-index="2"]')!.classList.contains("focused")).toBe(true);
  });

  it("previews pictures named in a statement under it and zooms one without closing the dialog", async () => {
    const pictured: Discussion = { ...held, transcript: [...held.transcript, said(2, "statement", "시안: ![첫 화면](shots/a.png) 과 gone.png", "a2")] };
    api.loadDiscussions.mockResolvedValue([pictured]);
    api.discussionImages.mockReset().mockResolvedValue([{ index: 4, images: [
      { n: 0, source: "shots/a.png", mediaType: "image/png" }, { n: 1, source: "gone.png", mediaType: "image/png" }] }]);
    api.discussionImage.mockReset().mockImplementation(async (_id, _index, n) => (n === 0 ? "data:image/png;base64,AA==" : null));
    render(<Discussions />);
    await waitFor(() => expect(useDiscussionStore.getState().status).toBe("ready"));
    act(() => useDiscussionStore.getState().openDialog({ kind: "view", id: "d1", tab: "transcript" }));
    const entry = () => document.querySelector('[data-index="4"]')!;
    await waitFor(() => expect(entry().querySelector(".transcript-image-open img")?.getAttribute("src")).toBe("data:image/png;base64,AA=="), { timeout: 2000 });
    expect(api.discussionImages).toHaveBeenCalledWith("d1");
    expect(api.discussionImage).toHaveBeenCalledWith("d1", 4, 0);
    expect(entry().querySelector(".transcript-image.gone")?.textContent).toContain("gone.png");
    // 본문 안 그림 표기는 깨진 그림 대신 대체 글로.
    expect(entry().querySelector(".transcript-entry-body img")).toBeNull();
    expect(entry().querySelector(".transcript-inline-image")?.textContent).toBe("🖼 첫 화면");
    // 화자 얼굴 칸이 발언마다 있고, 알림은 얼굴 없이 한 줄이다.
    expect(entry().querySelector(".transcript-avatar")).toBeTruthy();
    expect(document.querySelector(".transcript-entry.kind-notice .transcript-avatar")).toBeNull();

    fireEvent.click(within(entry() as HTMLElement).getByRole("button", { name: "shots/a.png 크게 보기" }));
    const zoom = document.querySelector<HTMLElement>(".transcript-zoom")!;
    expect(zoom.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AA==");
    fireEvent.keyDown(zoom, { key: "Escape" });
    expect(document.querySelector(".transcript-zoom")).toBeNull();
    expect(document.querySelector(".discussion-transcript-list")).toBeTruthy();
  });

  it("shows only the submission count while the first round is still private, and who is speaking", async () => {
    const opening: Discussion = {
      ...structuredClone(ready), state: "running", round: 1, startedAt: 1, activeSince: 1,
      run: { phase: "opening", seen: {}, turns: [{ agentId: "a2", sentAt: Date.now() }] },
    };
    api.loadDiscussions.mockResolvedValue([opening]);
    render(<Discussions />);
    await waitFor(() => expect(useDiscussionStore.getState().status).toBe("ready"));
    act(() => useDiscussionStore.getState().openDialog({ kind: "view", id: "d1", tab: "transcript" }));
    const live = within(dialog()).getByRole("status");
    expect(live.textContent).toContain("0/1 제출");
    expect(live.textContent).toContain("Bo 말하는 중");
    expect(within(dialog()).getByText("아직 발언이 없습니다.")).toBeTruthy();
  });
});

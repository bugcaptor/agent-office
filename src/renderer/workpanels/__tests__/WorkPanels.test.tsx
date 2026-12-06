// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { api } = vi.hoisted(() => ({ api: {
  loadWorkItems: vi.fn().mockResolvedValue([]), saveWorkItems: vi.fn().mockResolvedValue(undefined),
  loadSessionEvents: vi.fn().mockResolvedValue([]), listSessionLogs: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  workAgentModels: vi.fn().mockResolvedValue(["custom/model"]), saveState: vi.fn().mockResolvedValue(undefined),
  inspectWorkSendTarget: vi.fn().mockResolvedValue({ sessionId: "s", humanInputRevision: 3, restartRequired: true, hasUncommitted: true }),
  sendWorkItem: vi.fn().mockResolvedValue({ sessionId: "s", submittedAt: 100 }),
  setAppSettings: vi.fn().mockResolvedValue(undefined),
  exportWorkItemsFile: vi.fn(), importWorkItemsFile: vi.fn(),
  openTaskChat: vi.fn(),
  clearNotifications: vi.fn().mockResolvedValue(undefined),
} }));
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: api }));
vi.mock("../../terminal/TerminalRegistry", () => ({ terminalRegistry: { destroy: vi.fn(), ensure: vi.fn(), get: vi.fn() } }));
vi.mock("../AgentFace", () => ({ AgentFace: () => null }));
vi.mock("../../layout/TopBar", () => ({ TopBar: () => null }));
vi.mock("../../layout/BottomBar", () => ({ BottomBar: () => null }));
vi.mock("../../timeline/SessionTimePanel", () => ({ SessionTimePanel: () => null }));
vi.mock("../../notification/NotificationTicker", () => ({ NotificationTicker: () => null }));
import { UIChrome } from "../../layout/UIChrome";
import { useAppStore } from "../../store/appStore";
import { useWorkItemStore } from "../workItemStore";
import { useSessionSummaryStore } from "../sessionSummaryStore";
import { settleWorkSends, useWorkSendStore } from "../workSendStore";
import { usePanelLayoutStore, useWorkGroupStore } from "../panelLayoutStore";
import { useWorkMonitorStore } from "../workMonitor";
import { useTaskChatStore } from "../taskChatStore";
import { useRepoRegistry } from "../../repoRegistry/repoRegistryStore";
import { useStartDialog } from "../startDialogStore";
const initial = useAppStore.getState();
const initialWork = useWorkItemStore.getState();
/** 기존 업무 팝업은 읽기 전용으로 열린다. 편집기를 쓰려면 수정을 누른다. */
const editMode = () => fireEvent.click(screen.getByRole("button", { name: "수정" }));
/** 새 업무 편집기에서 저장소를 고른다(새 업무는 저장소가 필수). 기본은 저장소 없음. */
const pickRepo = (value = "@none", root: HTMLElement = document.body) => fireEvent.change(within(root).getByLabelText("저장소"), { target: { value } });
/** 시작 창에서 고른 캐릭터로 시작한다. */
const confirmStart = async (label = "보내기") => {
  const start = await screen.findByRole("dialog", { name: /^(보내기|플랜 진행자 고르기|예약 켜기|작업 큐 켜기|저장소로 시작):/ });
  fireEvent.click(within(start).getByRole("button", { name: label }));
};
beforeEach(() => {
  useAppStore.setState(initial,true); useWorkItemStore.setState(initialWork,true);
  useSessionSummaryStore.setState({summaries:{},liveIds:[],error:false});
  usePanelLayoutStore.setState({ panels:{left:{width:280,collapsed:false},right:{width:280,collapsed:false}} });
  useWorkSendStore.setState({ busy: {}, confirmation: null });
  useRepoRegistry.setState({ repos: [], loaded: true, error: null });
  useStartDialog.setState({ request: null, resolve: null, error: null });
  api.sendWorkItem.mockClear(); api.inspectWorkSendTarget.mockClear();
  api.loadWorkItems.mockClear(); api.saveWorkItems.mockClear(); api.loadSessionEvents.mockClear();
});
afterEach(async () => { window.history.replaceState({}, "", "/"); cleanup(); await settleWorkSends(); await useWorkItemStore.getState().flush(); });
describe("업무 패널 UI", () => {
  it("늘 보이며 접기·펼치기와 키보드 폭 조절을 기억한다", async () => {
    render(<UIChrome />);
    await waitFor(() => expect(screen.getAllByRole("complementary")).toHaveLength(2));
    fireEvent.keyDown(screen.getAllByRole("separator")[0],{key:"ArrowRight"});
    expect(usePanelLayoutStore.getState().panels.left.width).toBe(290);
    fireEvent.click(screen.getAllByRole("button",{name:"패널 접기"})[0]);
    expect(usePanelLayoutStore.getState().panels.left.collapsed).toBe(true);
    expect(screen.queryByRole("button", { name: "새 태스크 만들기" })).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"패널 펼치기"}));
    expect(screen.getByRole("button", { name: "새 태스크 만들기" })).toBeTruthy();
  });
  it("CLI가 열린 지난 담당 대신 세션 없는 후보 중 터미널 사용이 가장 오래된 캐릭터를 추천한다", async () => {
    const ada = { id: "a", name: "Ada", role: "dev", seed: "s", createdAt: 1, deskIndex: 0 };
    const session = { cols: 80, rows: 24 };
    useAppStore.setState({
      agents: {
        a: ada, b: { ...ada, id: "b", name: "Bea", deskIndex: 1 },
        c: { ...ada, id: "c", name: "Cora", deskIndex: 2 }, d: { ...ada, id: "d", name: "Dana", deskIndex: 3 },
      }, agentOrder: ["a", "b", "c", "d"],
      sessions: {
        a: { ...session, agentId: "a", status: "running", lastActivityAt: 1 },
        b: { ...session, agentId: "b", status: "running", lastActivityAt: 2 },
        c: { ...session, agentId: "c", status: "idle", lastActivityAt: 10 },
        d: { ...session, agentId: "d", status: "exited", lastActivityAt: 5 },
      },
      agentClis: { a: "pi" },
    });
    useWorkItemStore.setState({ loaded: true });
    const store = useWorkItemStore.getState();
    store.assignForStart(store.add("Task")!, "a");
    render(<UIChrome />);
    fireEvent.click(screen.getByRole("button", { name: "보내기" }));
    const start = within(await screen.findByRole("dialog", { name: "보내기: Task" }));
    const first = start.getAllByRole("radio")[0] as HTMLInputElement;
    expect(first).toBe(start.getByRole("radio", { name: /Dana.*추천/ }));
    expect(first.checked).toBe(true);
    const previous = start.getByRole("radio", { name: /Ada/ }) as HTMLInputElement;
    fireEvent.click(previous);
    expect(previous.checked).toBe(true);
  });
  it("추가·저장·Esc 접기·삭제 확인을 제공한다", async () => {
    useAppStore.setState({appSettings:{...initial.appSettings}});
    render(<UIChrome />); await waitFor(() => expect(useWorkItemStore.getState().loaded).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "새 태스크 만들기" }));
    const input = screen.getByLabelText("제목");
    fireEvent.change(input,{target:{value:"Review feature"}});
    // 새 업무는 저장소를 골라야 추가할 수 있다.
    expect(screen.getByText(/업무에는 저장소가 필요합니다|등록된 저장소가 없습니다/)).toBeTruthy();
    fireEvent.submit(input.closest("form")!); expect(screen.getByRole("dialog")).toBeTruthy();
    pickRepo(); fireEvent.submit(input.closest("form")!);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByText("Review feature"));
    expect(screen.getByRole("dialog", { name: "Review feature" })).toBeTruthy();
    expect(screen.queryByLabelText("본문")).toBeNull();
    editMode();
    fireEvent.change(screen.getByLabelText("본문"),{target:{value:"Notes"}});
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    // 저장하면 읽기 보기로 돌아가 본문을 글로 보인다.
    expect(screen.queryByLabelText("본문")).toBeNull(); expect(screen.getByText("Notes")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"),{key:"Escape"}); expect(screen.queryByRole("dialog")).toBeNull();
    expect(useWorkItemStore.getState().items[0].body).toBe("Notes");
    fireEvent.click(screen.getByText("Review feature")); fireEvent.click(screen.getByRole("button",{name:"삭제"}));
    expect(screen.getByRole("alertdialog")).toBeTruthy(); fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button",{name:"취소"})); expect(useWorkItemStore.getState().items).toHaveLength(1);
    fireEvent.click(screen.getByRole("button",{name:"삭제"})); fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button",{name:"삭제"})); expect(useWorkItemStore.getState().items).toHaveLength(0);
  });
});


it("모델/노력 편집만으로 입력하지 않고 재시작 확인에서 미제출 경고와 취소를 제공하며 보내기에 성공하면 팝업을 닫는다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings }, agents: { a: { id: "a", name: "Ada", role: "dev", seed: "s", createdAt: 1, deskIndex: 0 } }, agentOrder: ["a"] });
  useWorkItemStore.setState({ loaded: true }); const id = useWorkItemStore.getState().add("Task")!;
  useWorkItemStore.getState().edit(id, { assigneeAgentId: "a" });
  render(<UIChrome />);
  editMode();
  fireEvent.change(screen.getByLabelText("업무 에이전트 지정"), { target: { value: "pi" } });
  fireEvent.change(screen.getByLabelText("모델"), { target: { value: "custom/model" } });
  fireEvent.change(screen.getByLabelText("노력"), { target: { value: "high" } });
  expect(api.sendWorkItem).not.toHaveBeenCalled(); expect(api.inspectWorkSendTarget).not.toHaveBeenCalled();
  expect(useWorkItemStore.getState().items[0].agent).toBeUndefined();
  expect(screen.queryByRole("button", { name: "보내기" })).toBeNull();
  expect(screen.getByRole("button", { name: "저장 후 보내기" }).hasAttribute("disabled")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  expect(screen.queryByRole("button", { name: "저장" })).toBeNull();
  expect(screen.getByText("pi · custom/model · high")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "보내기" }));
  // 시작 창: 유일한 후보 Ada가 골라져 있고, 지금 세션이 CLI를 돌리고 있어 재시작을 알린다.
  const start = await screen.findByRole("dialog", { name: "보내기: Task" });
  expect((within(start).getByRole("radio", { name: /Ada/ }) as HTMLInputElement).checked).toBe(true);
  expect(within(start).getByText("추천")).toBeTruthy();
  await within(start).findByText(/CLI가 실행 중이라 세션을 새로 시작합니다/);
  fireEvent.click(within(start).getByRole("button", { name: "보내기" }));
  await waitFor(() => expect(screen.getByRole("alertdialog")).toBeTruthy());
  expect(screen.getByText("미제출 입력도 사라집니다.")).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button", { name: "패널 접기" })[0]);
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "취소" }));
  await waitFor(() => expect(Object.keys(useWorkSendStore.getState().busy)).toHaveLength(0));
  expect(api.sendWorkItem).not.toHaveBeenCalled(); expect(useWorkItemStore.getState().items[0].agent).toEqual({ cli: "pi", model: "custom/model", effort: "high" });
  expect(screen.getByRole("dialog", { name: "Task" })).toBeTruthy();
  api.inspectWorkSendTarget.mockResolvedValue({ sessionId: "s", humanInputRevision: 3, restartRequired: false, hasUncommitted: false });
  fireEvent.click(screen.getByRole("button", { name: "보내기" }));
  await confirmStart();
  await waitFor(() => expect(api.sendWorkItem).toHaveBeenCalledTimes(1));
  api.inspectWorkSendTarget.mockResolvedValue({ sessionId: "s", humanInputRevision: 3, restartRequired: true, hasUncommitted: true });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(useWorkItemStore.getState().items[0]).toMatchObject({ status: "in_progress", sessionIds: ["s"] });
});


it("새 태스크는 추가할 때까지 저장하지 않고 초안을 버리거나 닫았다가 계속 쓸 수 있다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings } });
  render(<UIChrome />);
  await waitFor(() => expect(useWorkItemStore.getState().loaded).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: "새 태스크 만들기" }));
  expect(screen.getByRole("button", { name: "추가" }).hasAttribute("disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: "초안 버리기" })).toBeNull();
  fireEvent.change(screen.getByLabelText("본문"), { target: { value: "새 태스크의 본문\n둘째 줄" } });
  fireEvent.blur(screen.getByLabelText("본문"));
  await act(() => useWorkItemStore.getState().flush());
  expect(useWorkItemStore.getState().items).toHaveLength(0);
  expect(api.saveWorkItems).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "닫기" }));
  // 수정값이 있으면 닫기 전에 묻는다. 남기고 닫으면 이어 쓸 수 있다.
  expect(within(screen.getByRole("alertdialog")).getByText(/남겨 두고 닫으면/)).toBeTruthy();
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "남기고 닫기" }));
  expect(screen.queryByLabelText("본문")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "새 태스크 작성 계속" }));
  expect((screen.getByLabelText("본문") as HTMLTextAreaElement).value).toBe("새 태스크의 본문\n둘째 줄");
  fireEvent.click(screen.getByRole("button", { name: "초안 버리기" }));
  expect(screen.queryByLabelText("본문")).toBeNull();
  expect(useWorkItemStore.getState().items).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "새 태스크 만들기" }));
  expect((screen.getByLabelText("본문") as HTMLTextAreaElement).value).toBe("");
  fireEvent.change(screen.getByLabelText("본문"), { target: { value: "제목 없는 태스크\n상세 설명" } });
  expect((screen.getByLabelText("제목") as HTMLInputElement).placeholder).toBe("제목 없는 태스크 상세 설명");
  expect(screen.getByRole("button", { name: "추가" }).hasAttribute("disabled")).toBe(true);
  pickRepo();
  fireEvent.click(screen.getByRole("button", { name: "추가" }));
  expect(useWorkItemStore.getState().items[0]).toMatchObject({ title: "", body: "제목 없는 태스크\n상세 설명", repo: { none: true } });
  expect(screen.getByText("제목 없는 태스크 상세 설명", { selector: "strong" }).classList.contains("work-title-derived")).toBe(true);
  await waitFor(() => expect(api.saveWorkItems).toHaveBeenCalledTimes(1));
});

it("편집 초안은 닫기와 카드 전환에 보존되며 되돌리기는 팝업을 연 채 모든 필드를 되돌린다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings }, agents: {
    a: { id: "a", name: "Ada", role: "dev", seed: "s", createdAt: 1, deskIndex: 0 },
  } });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  const id = store.add("Original")!;
  store.add("Other"); store.select(id);
  await store.flush(); api.saveWorkItems.mockClear();
  render(<UIChrome />);
  editMode();
  fireEvent.change(screen.getByLabelText("제목"), { target: { value: "Draft" } });
  fireEvent.change(screen.getByLabelText("본문"), { target: { value: "Draft body" } });
  pickRepo();
  fireEvent.change(screen.getByLabelText("업무 에이전트 지정"), { target: { value: "codex" } });
  fireEvent.change(screen.getByLabelText("모델"), { target: { value: "custom/model" } });
  fireEvent.change(screen.getByLabelText("노력"), { target: { value: "high" } });
  fireEvent.change(screen.getByLabelText("상태"), { target: { value: "done" } });
  fireEvent.blur(screen.getByLabelText("본문"));
  await act(() => store.flush());
  expect(api.saveWorkItems).not.toHaveBeenCalled();
  expect(useWorkItemStore.getState().items.find((item) => item.id === id)).toMatchObject({ title: "Original", body: "", status: "todo" });
  fireEvent.click(screen.getByRole("button", { name: "닫기" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "남기고 닫기" }));
  fireEvent.click(screen.getByText("Other", { selector: "strong" }));
  fireEvent.click(screen.getByText("Original", { selector: "strong" }));
  expect((screen.getByLabelText("제목") as HTMLInputElement).value).toBe("Draft");
  fireEvent.click(screen.getAllByRole("button", { name: "패널 접기" })[0]);
  fireEvent.click(screen.getByRole("button", { name: "패널 펼치기" }));
  expect((screen.getByLabelText("본문") as HTMLTextAreaElement).value).toBe("Draft body");
  fireEvent.click(screen.getByRole("button", { name: "편집 취소" }));
  // 편집 취소는 초안을 버리고 팝업을 연 채 읽기 보기로 돌아간다.
  expect(screen.getByRole("dialog", { name: "Original" })).toBeTruthy();
  expect(screen.queryByLabelText("제목")).toBeNull();
  expect(screen.getByText("본문이 없습니다.")).toBeTruthy();
  editMode();
  expect((screen.getByLabelText("제목") as HTMLInputElement).value).toBe("Original");
  expect((screen.getByLabelText("본문") as HTMLTextAreaElement).value).toBe("");
  expect((screen.getByLabelText("저장소") as HTMLSelectElement).value).toBe("");
  expect((screen.getByLabelText("업무 에이전트 지정") as HTMLSelectElement).value).toBe("");
  expect((screen.getByLabelText("상태") as HTMLSelectElement).value).toBe("todo");
});

it("본문으로 만든 제목은 수정 저장 후 갱신되며 편집 중 자동 상태 전이를 덮어쓰지 않는다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings } });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  const id = store.add("Explicit")!;
  render(<UIChrome />);
  editMode();
  fireEvent.change(screen.getByLabelText("제목"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("본문"), { target: { value: "First body" } });
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  expect(screen.getByText("First body", { selector: "strong" }).classList.contains("work-title-derived")).toBe(true);
  editMode();
  fireEvent.change(screen.getByLabelText("본문"), { target: { value: "Updated body" } });
  act(() => store.recordSend(id, { sessionId: "session" }));
  expect((screen.getByLabelText("상태") as HTMLSelectElement).value).toBe("in_progress");
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  expect(screen.getByText("Updated body", { selector: "strong" }).classList.contains("work-title-derived")).toBe(true);
  expect(useWorkItemStore.getState().items[0]).toMatchObject({ title: "", body: "Updated body", status: "in_progress", sessionIds: ["session"] });
});

it("완료로 옮긴 업무는 살아 있는 세션의 질문 대기 신호가 남아도 완료로 보이고 강조하지 않는다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings } });
  useWorkItemStore.setState({ loaded: true });
  const id = useWorkItemStore.getState().add("Finished")!;
  useWorkItemStore.getState().recordSend(id, { sessionId: "live" });
  useSessionSummaryStore.setState({ liveIds: ["live"] });
  useWorkMonitorStore.setState({ sessions: { live: { phase: "waiting", at: 1, agentId: "a", transition: false } } });
  render(<UIChrome />);
  const card = document.getElementById(`work-item-${id}`)!;
  expect(within(card).getByText("질문 대기")).toBeTruthy(); expect(card.classList.contains("waiting")).toBe(true);
  act(() => useWorkItemStore.getState().edit(id, { status: "done" }));
  const doneCard = document.getElementById(`work-item-${id}`)!;
  expect(within(doneCard).queryByText("질문 대기")).toBeNull(); expect(doneCard.classList.contains("waiting")).toBe(false);
  expect(doneCard.querySelector(".work-card-monitor")?.textContent).toContain("완료");
});

it("편집기에서 선행 작업을 고르면 플랜으로 묶고 보내기를 막는다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings }, agents: {
    a: { id: "a", name: "Ada", role: "dev", seed: "s", createdAt: 1, deskIndex: 0 },
  } });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  const design = store.add("Design")!; const build = store.add("Build")!;
  store.edit(build, { assigneeAgentId: "a" }); store.select(build);
  render(<UIChrome />);
  editMode();
  const add = screen.getByLabelText("선행 작업 추가…") as HTMLSelectElement;
  expect(within(add).queryByText("Build")).toBeNull();
  fireEvent.change(add, { target: { value: design } });
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  expect(useWorkItemStore.getState().items.find((i) => i.id === build)?.dependsOn).toEqual([design]);
  // Build는 선행 사슬의 맨 끝(루트)이라 대기 줄 대신 플랜 머리로 보이고, 미배정 Design이 그 아래로 들어간다.
  const buildCard = document.getElementById(`work-item-${build}`)!;
  expect(within(buildCard).getByText("플랜")).toBeTruthy();
  expect(within(buildCard).queryByText("선행 작업 대기: Design")).toBeNull();
  const designCard = document.getElementById(`work-item-${design}`)!;
  expect(designCard.parentElement?.classList.contains("work-plan-members")).toBe(true);
  expect((screen.getByRole("button", { name: "보내기" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("button", { name: "보내기" }).getAttribute("aria-describedby")).toBe("work-send-hint");
  expect(screen.getByText("선행 작업을 모두 완료한 뒤 보내세요.")).toBeTruthy();
  // 읽기 보기에도 선행 작업과 그 상태가 보인다.
  expect(within(document.querySelector(".work-view-deps")!).getByText("Design")).toBeTruthy();
  editMode();
  fireEvent.click(screen.getByRole("button", { name: "“Design” 선행 작업 빼기" }));
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  expect(useWorkItemStore.getState().items.find((i) => i.id === build)?.dependsOn).toBeUndefined();
  expect(document.querySelector(".work-plan")).toBeNull();
});

it("플랜 안에서도 아직 못 하는 업무만 대기 줄을 보이고, 접으면 플랜 업무를 숨긴다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings }, agents: {
    a: { id: "a", name: "Ada", role: "dev", seed: "s", createdAt: 1, deskIndex: 0 },
  } });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  const first = store.add("First")!; const second = store.add("Second")!; const root = store.add("Root")!;
  store.edit(second, { dependsOn: [first] });
  store.edit(root, { assigneeAgentId: "a", dependsOn: [first, second] });
  render(<UIChrome />);
  expect(within(document.getElementById(`work-item-${first}`)!).queryByText(/선행 작업 대기/)).toBeNull();
  expect(within(document.getElementById(`work-item-${second}`)!).getByText("선행 작업 대기: First")).toBeTruthy();
  expect(screen.queryByText(/후속 작업 \d+개가 기다림/)).toBeNull();
  // 플랜 루트가 아니면 루트도 마지막 단계로 센다.
  expect(within(document.getElementById(`work-item-${root}`)!).getByText("0/3 완료")).toBeTruthy();
  expect(within(document.getElementById(`work-item-${root}`)!).getByText("루트 작업 포함")).toBeTruthy();
  act(() => store.edit(root, { plan: true }));
  expect(within(document.getElementById(`work-item-${root}`)!).getByText("0/2 완료")).toBeTruthy();
  expect(within(document.getElementById(`work-item-${root}`)!).queryByText("루트 작업 포함")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "플랜 태스크 펼치기·접기" }));
  expect(document.getElementById(`work-item-${first}`)).toBeNull();
});

it("플랜 하위 작업 중 연속된 완료 작업끼리 따로 접고 펼쳐서 볼 수 있다", () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings } });
  useWorkGroupStore.setState({ collapsed: [] });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  const d1 = store.add("Step 1")!;
  const d2 = store.add("Step 2")!;
  const open1 = store.add("Step 3")!;
  const d3 = store.add("Step 4")!;
  const d4 = store.add("Step 5")!;
  const open2 = store.add("Step 6")!;
  const root = store.add("Plan Root")!;
  store.edit(d1, { status: "done" });
  store.edit(d2, { status: "done", dependsOn: [d1] });
  store.edit(open1, { status: "todo", dependsOn: [d2] });
  store.edit(d3, { status: "done", dependsOn: [open1] });
  store.edit(d4, { status: "done", dependsOn: [d3] });
  store.edit(open2, { status: "in_progress", dependsOn: [d4] });
  store.edit(root, { plan: true, dependsOn: [d1, d2, open1, d3, d4, open2] });
  store.select(null);
  render(<UIChrome />);
  const members = document.querySelector(".work-plan-members")!;
  // 순서 보존: [완료(2)] → Step 3 → [완료(2)] → Step 6
  const children = [...members.children];
  expect(children.map((el) => el.tagName === "DETAILS" ? el.querySelector("summary")!.textContent : el.id)).toEqual([
    "완료 (2)", `work-item-${open1}`, "완료 (2)", `work-item-${open2}`,
  ]);
  const [firstDone, secondDone] = [children[0] as HTMLDetailsElement, children[2] as HTMLDetailsElement];
  expect(firstDone.open).toBe(false);
  expect(secondDone.open).toBe(false);
  expect([...firstDone.querySelectorAll(".work-card")].map((el) => el.id)).toEqual([`work-item-${d1}`, `work-item-${d2}`]);
  expect([...secondDone.querySelectorAll(".work-card")].map((el) => el.id)).toEqual([`work-item-${d3}`, `work-item-${d4}`]);
  // 첫 번째 묶음만 펼쳐도 두 번째 묶음은 접힌 채로 유지된다.
  firstDone.open = true; fireEvent(firstDone, new Event("toggle"));
  expect(firstDone.open).toBe(true);
  expect(secondDone.open).toBe(false);
  // 다른 리렌더링이 일어나도 펼쳐 둔 묶음은 유지된다.
  act(() => store.edit(open2, { title: "Step 6 updated" }));
  expect((document.querySelectorAll(".work-plan-done-group")[0] as HTMLDetailsElement).open).toBe(true);
  expect((document.querySelectorAll(".work-plan-done-group")[1] as HTMLDetailsElement).open).toBe(false);
  // 접혀 있던 두 번째 묶음 안의 카드를 선택하면 자동으로 펼쳐지고, 닫으면 다시 접힌다.
  act(() => store.select(d3));
  expect((document.querySelectorAll(".work-plan-done-group")[1] as HTMLDetailsElement).open).toBe(true);
  act(() => store.select(null));
  expect((document.querySelectorAll(".work-plan-done-group")[0] as HTMLDetailsElement).open).toBe(true);
  expect((document.querySelectorAll(".work-plan-done-group")[1] as HTMLDetailsElement).open).toBe(false);
});

it("기다리는 태스크가 있으면 플랜 루트로 표시할 수 있고, 플랜 루트는 보내지 않는다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings }, agents: {
    a: { id: "a", name: "Ada", role: "dev", seed: "s", createdAt: 1, deskIndex: 0 },
  } });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  const step = store.add("Step")!; const root = store.add("Goal")!;
  store.edit(root, { assigneeAgentId: "a", dependsOn: [step], status: "todo" });
  store.edit(step, { status: "done" });
  store.select(step);
  render(<UIChrome />);
  // 기다리는 태스크가 없으면 표시를 보이지 않는다.
  expect(screen.queryByLabelText("플랜 루트 (플랜 메모 전용)")).toBeNull();
  act(() => useWorkItemStore.getState().select(root));
  editMode();
  expect(screen.getByText("자동 진행은 기다리는 태스크를 마친 뒤 이 태스크도 마지막 단계로 실행합니다.")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("플랜 루트 (플랜 메모 전용)"));
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  expect(useWorkItemStore.getState().items.find((i) => i.id === root)?.plan).toBe(true);
  expect(screen.getByText("플랜 루트는 보내지 않습니다. 자동 진행으로 선행 태스크를 진행하세요.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "보내기" }).hasAttribute("disabled")).toBe(true);
});

it("수정값이 있는 팝업을 닫으면 확인을 받고, 계속 편집·버리고 닫기를 고를 수 있다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings } });
  useWorkItemStore.setState({ loaded: true });
  const id = useWorkItemStore.getState().add("Guarded")!; useWorkItemStore.getState().select(id);
  render(<UIChrome />);
  // 수정을 눌렀어도 고친 값이 없으면 묻지 않고 닫는다.
  editMode();
  fireEvent.keyDown(screen.getByLabelText("본문"), { key: "Escape" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByText("Guarded", { selector: "strong" }));
  editMode();
  fireEvent.change(screen.getByLabelText("본문"), { target: { value: "half done" } });
  // Esc → 확인, 확인 창의 Esc·계속 편집은 편집기로 돌아간다.
  fireEvent.keyDown(screen.getByLabelText("본문"), { key: "Escape" });
  fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect((screen.getByLabelText("본문") as HTMLTextAreaElement).value).toBe("half done");
  fireEvent.click(screen.getByRole("button", { name: "닫기" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "계속 편집" }));
  expect((screen.getByLabelText("본문") as HTMLTextAreaElement).value).toBe("half done");
  // 버리고 닫기: 초안이 사라져 다시 열면 읽기 보기다.
  fireEvent.click(screen.getByRole("button", { name: "닫기" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "버리고 닫기" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("저장하지 않은 변경")).toBeNull();
  fireEvent.click(screen.getByText("Guarded", { selector: "strong" }));
  expect(screen.queryByLabelText("본문")).toBeNull();
  expect(screen.getByText("본문이 없습니다.")).toBeTruthy();
});

it("완료로 표시는 상태만 즉시 저장하고 나머지 초안은 남긴다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings } });
  useWorkItemStore.setState({ loaded: true });
  const id = useWorkItemStore.getState().add("Wrap up")!; useWorkItemStore.getState().select(id);
  render(<UIChrome />);
  editMode();
  expect(screen.getByRole("button", { name: "저장" }).hasAttribute("disabled")).toBe(true);
  // 담당은 시작 창에서 고르므로 캐릭터가 없어도 보내기 버튼은 열려 있다(창이 후보 없음을 알린다).
  expect(screen.getByRole("button", { name: "보내기" }).hasAttribute("disabled")).toBe(false);
  fireEvent.change(screen.getByLabelText("본문"), { target: { value: "Draft notes" } });
  fireEvent.click(screen.getByRole("button", { name: "완료로 표시" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(useWorkItemStore.getState().items[0]).toMatchObject({ status: "done", body: "" });
  fireEvent.click(screen.getByText("Wrap up", { selector: "strong" }));
  expect((screen.getByLabelText("본문") as HTMLTextAreaElement).value).toBe("Draft notes");
  expect((screen.getByLabelText("상태") as HTMLSelectElement).value).toBe("done");
  expect(screen.queryByRole("button", { name: "완료로 표시" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "닫기" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "남기고 닫기" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("내보내기·가져오기 팝업은 고른 상태만 내보내고 취소·실패를 알리며 가져올 업무를 확인 후 새로 추가한다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings } });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  store.add("Open task"); const done = store.add("Closed task")!; store.edit(done, { status: "done" }); store.select(null);
  render(<UIChrome />);
  fireEvent.click(screen.getByRole("button", { name: "내보내기·가져오기" }));
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByLabelText("완료 (1)"));
  api.exportWorkItemsFile.mockResolvedValueOnce(null);
  fireEvent.click(within(dialog).getByRole("button", { name: "파일로 내보내기 (1개)" }));
  await waitFor(() => expect(api.exportWorkItemsFile).toHaveBeenCalledTimes(1));
  const [name, filter, json] = api.exportWorkItemsFile.mock.calls[0];
  expect(name).toMatch(/^agent-office-work-items-\d{8}\.json$/);
  expect(filter).toBe("Agent Office 업무");
  expect(JSON.parse(json).items.map((i: { title: string }) => i.title)).toEqual(["Open task"]);
  expect(within(dialog).queryByRole("status")).toBeNull();
  api.exportWorkItemsFile.mockRejectedValueOnce(new Error("disk"));
  fireEvent.click(within(dialog).getByRole("button", { name: "파일로 내보내기 (1개)" }));
  expect((await within(dialog).findByRole("alert")).textContent).toBe("업무를 내보내지 못했습니다.");
  api.exportWorkItemsFile.mockResolvedValueOnce("/tmp/tasks.json");
  fireEvent.click(within(dialog).getByRole("button", { name: "파일로 내보내기 (1개)" }));
  expect((await within(dialog).findByRole("status")).textContent).toBe("업무 1개를 내보냈습니다: /tmp/tasks.json");

  api.importWorkItemsFile.mockResolvedValueOnce("not json");
  fireEvent.click(within(dialog).getByRole("button", { name: "파일 고르기…" }));
  expect((await within(dialog).findByRole("alert")).textContent).toBe("JSON 형식이 올바르지 않습니다.");
  api.importWorkItemsFile.mockResolvedValueOnce(json.replace('"Open task"', '"Edited task"').replace('"items": [', '"items": [{"title":""},'));
  fireEvent.click(within(dialog).getByRole("button", { name: "파일 고르기…" }));
  await within(dialog).findByText("업무 1개를 새로 추가합니다. 내용이 없거나 형식이 맞지 않는 항목 1개는 건너뜁니다.");
  expect(useWorkItemStore.getState().items).toHaveLength(2);
  fireEvent.click(within(dialog).getByRole("button", { name: "추가" }));
  expect(within(dialog).getByRole("status").textContent).toBe("업무 1개를 추가했습니다.");
  expect(useWorkItemStore.getState().items.map((i) => i.title)).toEqual(["Open task", "Closed task", "Edited task"]);
  expect(screen.getByText("Edited task", { selector: "strong" })).toBeTruthy();
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("내보내기는 담당 캐릭터를 골라 이름과 함께 쓰고, 가져오기는 없는 캐릭터의 업무를 고른 캐릭터로 한꺼번에 바꾼다", async () => {
  const profile = (id: string, name: string) => ({ id, name, role: "dev", seed: id, createdAt: 1, deskIndex: 0 });
  useAppStore.setState({ appSettings: { ...initial.appSettings }, agents: { a: profile("a", "Ada"), b: profile("b", "Bob") }, agentOrder: ["a", "b"] });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  for (const [title, assigneeAgentId] of [["Ada 1", "a"], ["Ada 2", "a"], ["Bob 1", "b"], ["Free", undefined], ["Ghost", "gone"]] as const) {
    store.add({ title, body: "", status: "todo", assigneeAgentId });
  }
  store.select(null);
  render(<UIChrome />);
  fireEvent.click(screen.getByRole("button", { name: "내보내기·가져오기" }));
  const dialog = screen.getByRole("dialog");
  const assignees = within(dialog).getByRole("group", { name: "내보낼 담당 캐릭터" });
  expect(within(assignees).getAllByRole("checkbox").map((c) => c.parentElement!.textContent)).toEqual(["미배정 (1)", "Ada (2)", "Bob (1)", "삭제된 캐릭터 (1)"]);
  fireEvent.click(within(assignees).getByLabelText("Bob (1)"));
  fireEvent.click(within(assignees).getByLabelText("미배정 (1)"));
  fireEvent.click(within(assignees).getByLabelText("삭제된 캐릭터 (1)"));
  api.exportWorkItemsFile.mockResolvedValueOnce("/tmp/ada.json");
  fireEvent.click(within(dialog).getByRole("button", { name: "파일로 내보내기 (2개)" }));
  await within(dialog).findByText("업무 2개를 내보냈습니다: /tmp/ada.json");
  const exported = JSON.parse(api.exportWorkItemsFile.mock.lastCall![2]).items;
  expect(exported.map((i: { title: string; assigneeName?: string }) => [i.title, i.assigneeName])).toEqual([["Ada 1", "Ada"], ["Ada 2", "Ada"]]);

  // 다른 컴퓨터: 같은 이름의 캐릭터가 있으면 기본으로 그 캐릭터, 이름이 없으면 미배정.
  act(() => useAppStore.setState({ agents: { c: profile("c", "Cat"), d: profile("d", "Ada") }, agentOrder: ["c", "d"] }));
  const file = { items: [...exported, { title: "Other", assigneeAgentId: "zz" }, { title: "Mine", assigneeAgentId: "c" }] };
  api.importWorkItemsFile.mockResolvedValueOnce(JSON.stringify(file));
  fireEvent.click(within(dialog).getByRole("button", { name: "파일 고르기…" }));
  const replace = await within(dialog).findByRole("group", { name: "찾을 수 없는 캐릭터" });
  const ada = within(replace).getByLabelText("Ada (업무 2개) →") as HTMLSelectElement;
  const other = within(replace).getByLabelText("zz (업무 1개) →") as HTMLSelectElement;
  expect([ada.value, other.value]).toEqual(["d", ""]);
  fireEvent.change(ada, { target: { value: "c" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "추가" }));
  const added = useWorkItemStore.getState().items.slice(-4).map((i) => [i.title, i.assigneeAgentId]);
  expect(added).toEqual([["Ada 1", "c"], ["Ada 2", "c"], ["Other", undefined], ["Mine", "c"]]);
});

const REPOS = [
  { id: "r-app", key: "github.com/acme/app", name: "app", path: "/dev/app", remoteUrl: "github.com/acme/app", kind: "remote" as const, order: 0 },
  { id: "r-web", key: "local:m:/dev/web", name: "web", path: "/dev/web", kind: "local" as const, order: 1 },
];

it("업무를 저장소별(위층부터, 빈 저장소 포함)로 묶고 묶음 접힘을 기억한다", async () => {
  const profile = (id: string, name: string) => ({ id, name, role: "dev", seed: id, createdAt: 1, deskIndex: 0 });
  useWorkGroupStore.setState({ collapsed: [] });
  useRepoRegistry.setState({ repos: REPOS });
  useAppStore.setState({ appSettings: { ...initial.appSettings }, agents: { a: profile("a", "Ada"), b: profile("b", "Bob") }, agentOrder: ["b", "a"] });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  store.add({ title: "App todo", body: "", status: "todo", repo: { key: "github.com/acme/app" } });
  store.add({ title: "App done", body: "", status: "done", repo: { key: "github.com/acme/app" } });
  store.add({ title: "Home", body: "", status: "review", repo: { none: true } });
  store.add({ title: "Old", body: "", status: "todo", assigneeAgentId: "a" });
  store.add({ title: "Elsewhere", body: "", status: "todo", repo: { url: "github.com/other/thing" } });
  store.select(null);
  render(<UIChrome />);
  const groups = [...document.querySelectorAll(".work-repo-group")] as HTMLDetailsElement[];
  const heads = (list: Element[]) => list.map((g) => `${g.querySelector(".work-group-name > strong")!.textContent} ${g.querySelector(".work-group-count")!.textContent}`);
  // 등록부(위층 web → app, 빈 저장소도) → 등록부에 없는 저장소 → 저장소 없음(정하지 않은 옛 업무 포함). 개수는 완료를 뺀 남은 업무.
  expect(heads(groups)).toEqual(["web 0", "app 1", "thing 1", "저장소 없음 2"]);
  expect(groups[0].classList.contains("empty")).toBe(true);
  // 담당자별 묶기 토글은 없다.
  expect(screen.queryByRole("button", { name: "담당자별" })).toBeNull();
  const app = groups[1];
  expect(app.querySelector(".work-group-project")!.textContent).toBe("github.com/acme/app");
  expect([...app.querySelectorAll(":scope > .work-card .work-status-chip")].map((s) => s.textContent)).toEqual(["할 일"]);
  const done = app.querySelector(".work-done-group") as HTMLDetailsElement;
  expect(done.querySelector("summary")!.textContent).toBe("완료 (1)");
  expect(done.open).toBe(false);
  app.open = false; fireEvent(app, new Event("toggle"));
  expect(useWorkGroupStore.getState().collapsed).toEqual(["repo:github.com/acme/app"]);
  cleanup(); render(<UIChrome />);
  const reopened = document.querySelectorAll(".work-repo-group")[1] as HTMLDetailsElement;
  expect(reopened.open).toBe(false);
  reopened.open = true; fireEvent(reopened, new Event("toggle"));
  expect(useWorkGroupStore.getState().collapsed).toEqual([]);
});

it("저장소 묶음의 ＋는 그 저장소를 채운 새 태스크를 열고, ▶는 저장소로 시작 창을 연다", async () => {
  const profile = (id: string, name: string) => ({ id, name, role: "dev", seed: id, createdAt: 1, deskIndex: 0 });
  useWorkGroupStore.setState({ collapsed: ["repo:local:m:/dev/web"] });
  useRepoRegistry.setState({ repos: REPOS });
  useAppStore.setState({ appSettings: { ...initial.appSettings }, agents: { a: profile("a", "Ada"), b: profile("b", "Bob") }, agentOrder: ["a", "b"] });
  useWorkItemStore.setState({ loaded: true });
  useWorkItemStore.getState().select(null);
  render(<UIChrome />);
  const web = document.querySelector(".work-repo-group") as HTMLDetailsElement;
  fireEvent.click(screen.getByRole("button", { name: "web에 새 태스크" }));
  // ＋는 묶음을 접거나 펴지 않는다.
  expect(web.open).toBe(false);
  const dialog = screen.getByRole("dialog", { name: "새 태스크" });
  expect((within(dialog).getByLabelText("저장소") as HTMLSelectElement).value).toBe("local:m:/dev/web");
  fireEvent.change(within(dialog).getByLabelText("본문"), { target: { value: "keep me" } });
  fireEvent.keyDown(within(dialog).getByLabelText("본문"), { key: "Escape" });
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "남기고 닫기" }));
  // 쓰던 초안은 살리고 저장소만 바꾼다.
  fireEvent.click(screen.getByRole("button", { name: "app에 새 태스크" }));
  expect((screen.getByLabelText("저장소") as HTMLSelectElement).value).toBe("github.com/acme/app");
  expect((screen.getByLabelText("본문") as HTMLTextAreaElement).value).toBe("keep me");
  fireEvent.change(screen.getByLabelText("하위 경로"), { target: { value: "server" } });
  fireEvent.submit(screen.getByLabelText("본문").closest("form")!);
  expect(useWorkItemStore.getState().items.find((i) => i.body === "keep me")?.repo).toEqual({ key: "github.com/acme/app", subpath: "server" });
  // ▶ 저장소로 시작: 후보(쉬는 캐릭터)와 첫 지시·업무로 남기기.
  fireEvent.click(screen.getByRole("button", { name: "app에서 시작" }));
  const start = await screen.findByRole("dialog", { name: "저장소로 시작: app" });
  expect(within(start).getAllByRole("radio").map((r) => (r as HTMLInputElement).value)).toEqual(["a", "b"]);
  const keep = within(start).getByLabelText(/업무로 남기기/) as HTMLInputElement;
  expect(keep.disabled).toBe(true);
  fireEvent.change(within(start).getByLabelText("첫 지시 (선택)"), { target: { value: "look around" } });
  expect(keep.disabled).toBe(false);
  fireEvent.click(within(start).getByRole("button", { name: "취소" }));
  expect(screen.queryByRole("dialog", { name: "저장소로 시작: app" })).toBeNull();
});

it("지금 일하는 중 띠에 일하는 캐릭터·업무·저장소를 보이고 누르면 그 터미널을 연다", async () => {
  const profile = (id: string, name: string) => ({ id, name, role: "dev", seed: id, createdAt: 1, deskIndex: 0 });
  const live = (agentId: string, extra: object) => ({ agentId, status: "running" as const, cols: 80, rows: 24, lastActivityAt: 0, ...extra });
  useRepoRegistry.setState({ repos: REPOS });
  useAppStore.setState({
    appSettings: { ...initial.appSettings },
    agents: { a: profile("a", "Ada"), b: profile("b", "Bob"), c: profile("c", "Cy") },
    agentOrder: ["a", "b", "c"],
    sessions: { a: live("a", { cwd: "/dev/app", repoKey: "github.com/acme/app" }), b: live("b", { cwd: "/Users/me", home: true }), c: live("c", { cwd: "/dev/web", repoKey: "local:m:/dev/web" }) },
    timeTracking: { a: { phase: "working" }, b: { phase: "waiting" }, c: { phase: "idle" } } as never,
  });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  store.add({ title: "Fix login", body: "", status: "in_progress", assigneeAgentId: "a", repo: { key: "github.com/acme/app" } });
  store.select(null);
  render(<UIChrome />);
  const strip = screen.getByRole("region", { name: "지금 일하는 중" });
  const rows = within(strip).getAllByRole("button").map((b) => b.textContent);
  // 쉬는 Cy는 빠진다.
  expect(rows).toEqual(["Ada일하는 중 · appFix login", "Bob답 대기 · 저장소 없음"]);
  fireEvent.click(within(strip).getByTitle("Bob 터미널 열기"));
  await waitFor(() => expect(useAppStore.getState().activeTerminalAgentId).toBe("b"));
});

it("플랜 ▶와 자동 진행 시작은 시작 창에서 진행자를 고르고, 다른 실행에 붙잡힌 캐릭터는 고를 수 없다", async () => {
  useWorkGroupStore.setState({ collapsed: [] });
  const profile = (id: string, name: string) => ({ id, name, role: "dev", seed: id, createdAt: 1, deskIndex: 0 });
  useAppStore.setState({ appSettings: { ...initial.appSettings, observerEnabled: true }, agents: { a: profile("a", "Ada"), b: profile("b", "Bob") }, agentOrder: ["a", "b"] });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  const step = store.add({ title: "Step", body: "", status: "todo" })!;
  const held = store.add({ title: "Held plan", body: "", status: "todo", dependsOn: [step] })!;
  const next = store.add({ title: "Next plan", body: "", status: "todo", dependsOn: [step] })!;
  const run = { state: "paused" as const, runner: "a", judgeSessionId: "x", judgeStarted: true, followUps: 0, pauseReason: "app-restarted" as const, costUsd: 0, log: [], startedAt: 1 };
  store.setAutoRun(held, run);
  store.select(next);
  render(<UIChrome />);
  const dialog = screen.getByRole("dialog", { name: "Next plan" });
  expect(within(dialog).getByText(/진행자 한 명이 차례로 진행합니다/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "자동 진행 시작" }));
  const start = await screen.findByRole("dialog", { name: "플랜 진행자 고르기: Next plan" });
  const ada = within(start).getByRole("radio", { name: /Ada/ }) as HTMLInputElement;
  expect(ada.disabled).toBe(true);
  expect(ada.closest("label")!.getAttribute("title")).toContain("Held plan");
  expect((within(start).getByRole("radio", { name: /Bob/ }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(within(start).getByRole("button", { name: "자동 진행 시작" }));
  await waitFor(() => expect(useWorkItemStore.getState().items.find((i) => i.id === next)?.autoRun).toMatchObject({ state: "running", runner: "b" }));
  // 규칙 이전에 저장된 데이터처럼 완료 루트에 끝나지 않은 실행이 남아 있으면 완료 묶음을 펼친다.
  act(() => { useWorkItemStore.getState().select(null); useWorkItemStore.setState({ items: useWorkItemStore.getState().items.map((i) => i.id === held ? { ...i, status: "done" } : i) }); });
  expect((document.querySelector(".work-done-group") as HTMLDetailsElement).open).toBe(true);
});

it("기존 업무 팝업 머리에 ID와 복사 버튼을 두고 성공·실패를 1.5초 보이며 새 초안에는 두지 않는다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings } });
  useWorkItemStore.setState({ loaded: true });
  const id = useWorkItemStore.getState().add("Copy me")!;
  useWorkItemStore.getState().select(id);
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("denied"));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    render(<UIChrome />);
    const dialog = screen.getByRole("dialog", { name: "Copy me" });
    expect(within(dialog).getByText(id, { selector: "code" })).toBeTruthy();
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "태스크 ID 복사" })); });
    expect(writeText).toHaveBeenCalledWith(id);
    expect(within(dialog).getByRole("button", { name: "복사됨" })).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1500); });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "태스크 ID 복사" })); });
    expect(within(dialog).getByRole("button", { name: "복사 못 함" })).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1500); });
    expect(within(dialog).getByRole("button", { name: "태스크 ID 복사" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
    fireEvent.click(screen.getByRole("button", { name: "새 태스크 만들기" }));
    const draft = screen.getByRole("dialog", { name: "새 태스크" });
    expect(within(draft).queryByRole("button", { name: "태스크 ID 복사" })).toBeNull();
    expect(draft.querySelector(".work-dialog-id")).toBeNull();
  } finally {
    vi.useRealTimers();
    delete (navigator as { clipboard?: unknown }).clipboard;
  }
});

describe("태스크 대화 버튼", () => {
  beforeEach(() => {
    useTaskChatStore.setState({ chats: {}, order: [], opening: {} });
    api.openTaskChat.mockReset();
    api.openTaskChat.mockImplementation(async (r: { taskId: string }) => ({ agentId: `task-chat-${r.taskId}`, sessionId: `sid-${r.taskId}` }));
    useAppStore.setState({ appSettings: { ...initial.appSettings }, agents: { a: { id: "a", name: "Ada", role: "dev", seed: "s", createdAt: 1, deskIndex: 0 } }, agentOrder: ["a"] });
    useWorkItemStore.setState({ loaded: true });
  });
  it("실행 줄의 터미널 왼쪽에 두고, 미저장 변경이면 저장된 내용 기준 툴팁을 단 채 저장된 태스크로 열고 팝업만 닫는다", async () => {
    const store = useWorkItemStore.getState();
    const id = store.add({ title: "Chat me", body: "saved", status: "done", assigneeAgentId: "a" })!;
    store.select(id);
    render(<UIChrome />);
    const dialog = screen.getByRole("dialog", { name: "Chat me" });
    const row = dialog.querySelector(".work-dialog-run")!;
    const labels = [...row.querySelectorAll("button")].map((b) => b.textContent);
    expect(labels.indexOf("대화")).toBeGreaterThan(-1);
    expect(labels.indexOf("대화")).toBe(labels.indexOf("터미널") - 1);
    const chat = within(dialog).getByRole("button", { name: "대화" });
    expect(chat.getAttribute("title")).toContain("캐릭터 없는");
    fireEvent.click(within(dialog).getByRole("button", { name: "수정" }));
    fireEvent.change(within(dialog).getByLabelText("본문"), { target: { value: "unsaved" } });
    expect(chat.getAttribute("title")).toContain("저장된 내용");
    await act(async () => { fireEvent.click(chat); });
    expect(api.openTaskChat).toHaveBeenCalledTimes(1);
    expect(api.openTaskChat.mock.calls[0][0]).toMatchObject({ taskId: id, context: { task: { body: "saved" } } });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useTaskChatStore.getState().order).toEqual([`task-chat-${id}`]);
    expect(useAppStore.getState().activeTerminalAgentId).toBe(`task-chat-${id}`);
  });
  it("미저장 초안이 있는 팝업에서 대화를 열어 팝업이 닫혀도, 같은 카드를 다시 열면 초안이 그대로 남아 있다", async () => {
    const id = useWorkItemStore.getState().add({ title: "Draft me", body: "saved body", status: "todo", assigneeAgentId: "a" })!;
    useWorkItemStore.getState().select(null);
    render(<UIChrome />);
    fireEvent.click(screen.getByText("Draft me"));
    let dialog = screen.getByRole("dialog", { name: "Draft me" });
    fireEvent.click(within(dialog).getByRole("button", { name: "수정" }));
    fireEvent.change(within(dialog).getByLabelText("제목"), { target: { value: "Draft title" } });
    fireEvent.change(within(dialog).getByLabelText("본문"), { target: { value: "draft body" } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "대화" })); });
    expect(screen.queryByRole("dialog")).toBeNull();
    // 대화는 저장본으로 열고, 저장된 업무는 바뀌지 않으며 카드에 미저장 표시가 남는다.
    expect(api.openTaskChat.mock.calls[0][0]).toMatchObject({ taskId: id, context: { task: { title: "Draft me", body: "saved body" } } });
    expect(useWorkItemStore.getState().items.find((i) => i.id === id)).toMatchObject({ title: "Draft me", body: "saved body" });
    const card = screen.getByText("Draft me").closest(".work-card") as HTMLElement;
    expect(within(card).getByText("저장하지 않은 변경")).toBeTruthy();
    fireEvent.click(screen.getByText("Draft me"));
    dialog = screen.getByRole("dialog", { name: "Draft me" });
    expect((within(dialog).getByLabelText("제목") as HTMLInputElement).value).toBe("Draft title");
    expect((within(dialog).getByLabelText("본문") as HTMLTextAreaElement).value).toBe("draft body");
    // 저장 안 한 초안이 있으면 수정을 누르지 않아도 편집기로 열린다.
    expect(within(dialog).getByRole("button", { name: "편집 취소" })).toBeTruthy();
  });
  it("막힘 사유(미지원 셸·상한)는 버튼 아래 문구로 보이고, 열기 실패는 팝업을 열어 둔 채 오류를 보인다", async () => {
    const store = useWorkItemStore.getState();
    const id = store.add({ title: "Blocked", body: "", status: "todo", assigneeAgentId: "a" })!;
    act(() => useAppStore.setState((s) => ({ agents: { a: { ...s.agents.a, shell: "wsl" } } })));
    store.select(id);
    render(<UIChrome />);
    const dialog = screen.getByRole("dialog", { name: "Blocked" });
    const chat = within(dialog).getByRole("button", { name: "대화" }) as HTMLButtonElement;
    expect(chat.disabled).toBe(true);
    expect(document.getElementById(chat.getAttribute("aria-describedby")!)!.textContent).toContain("WSL");
    act(() => useAppStore.setState((s) => ({ agents: { a: { ...s.agents.a, shell: undefined } } })));
    const live = Object.fromEntries(["x1", "x2", "x3", "x4"].map((t, n) => [`task-chat-${t}`, { agentId: `task-chat-${t}`, taskId: t, title: `Old ${t}`, sessionId: t, status: "running" as const, openedAt: n, viewedAt: n }]));
    act(() => useTaskChatStore.setState({ chats: live, order: Object.keys(live) }));
    expect(chat.disabled).toBe(true);
    expect(document.getElementById(chat.getAttribute("aria-describedby")!)!.textContent).toContain("Old x1");
    act(() => useTaskChatStore.setState({ chats: {}, order: [] }));
    expect(chat.disabled).toBe(false);
    expect(chat.getAttribute("aria-describedby")).toBeNull();
    api.openTaskChat.mockRejectedValueOnce(new Error("work-send-shell-unsupported"));
    await act(async () => { fireEvent.click(chat); });
    expect(screen.getByRole("dialog", { name: "Blocked" })).toBeTruthy();
    expect(document.getElementById("work-chat-hint")!.textContent).toContain("WSL");
    expect(useTaskChatStore.getState().order).toEqual([]);
  });
  it("자동 진행 영역은 현재 태스크가 있을 때만 '현재 태스크에 대해 대화'를 두고 그 태스크로 연다", async () => {
    const store = useWorkItemStore.getState();
    const step = store.add({ title: "Step", body: "", status: "in_progress", assigneeAgentId: "a" })!;
    const root = store.add({ title: "Plan", body: "", status: "todo", assigneeAgentId: "a", dependsOn: [step] })!;
    const run = { state: "paused" as const, judgeSessionId: "x", judgeStarted: true, followUps: 0, pauseReason: "judge-stop" as const, costUsd: 0, log: [], startedAt: 1 };
    store.setAutoRun(root, run);
    store.select(root);
    render(<UIChrome />);
    const dialog = screen.getByRole("dialog", { name: "Plan" });
    expect(within(dialog).queryByRole("button", { name: "현재 태스크에 대해 대화" })).toBeNull();
    act(() => useWorkItemStore.getState().setAutoRun(root, { ...run, currentId: step }));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "현재 태스크에 대해 대화" })); });
    expect(api.openTaskChat.mock.calls[0][0]).toMatchObject({ taskId: step });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

it("사용량 대기 중이면 막는 창·예측·리셋 시각과 기다리지 않고 계속을 보이고, 누르면 한 번 건너뛴다", async ({ onTestFinished }) => {
  useAppStore.setState({ appSettings: { ...initial.appSettings, observerEnabled: true }, agents: { a: { id: "a", name: "Ada", role: "dev", seed: "s", createdAt: 1, deskIndex: 0 } }, agentOrder: ["a"] });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  const step = store.add({ title: "Step", body: "", status: "todo", assigneeAgentId: "a" })!;
  const root = store.add({ title: "Usage plan", body: "", status: "todo", assigneeAgentId: "a", dependsOn: [step], plan: true })!;
  const resetsAtMs = new Date(2026, 10, 3, 14, 0).getTime();
  const clock = vi.spyOn(Date, "now").mockReturnValue(resetsAtMs - 60_000);
  onTestFinished(() => clock.mockRestore());
  store.setAutoRun(root, {
    state: "paused", judgeSessionId: "x", judgeStarted: false, followUps: 0, pauseReason: "usage-wait", costUsd: 0, log: [], startedAt: 1,
    usageWait: { provider: "claude", kind: "session", label: null, nowPercent: 81.6, addPercent: 18.2, limit: 95, until: resetsAtMs + 120_000, resetsAtMs, stage: "task", worker: "claude" },
  });
  store.select(root);
  render(<UIChrome />);
  const dialog = screen.getByRole("dialog", { name: "Usage plan" });
  expect(within(dialog).getByText(/Claude 5시간 창이 지금 약 82%인데, 다음 태스크에 약 18%p가 더 들 것으로/)).toBeTruthy();
  expect(within(dialog).getByText(/11월 3일\(화\) 14:00 리셋/)).toBeTruthy();
  expect((within(dialog).getByRole("checkbox", { name: /리셋까지 기다리기/ }) as HTMLInputElement).checked).toBe(true);
  expect(within(dialog).queryByRole("button", { name: "계속" })).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: "기다리지 않고 계속" }));
  // 건너뛰기 자체(한 번만 통과)는 autoRunUsage.test.ts가 본다.
  const run = useWorkItemStore.getState().items.find((i) => i.id === root)!.autoRun!;
  expect(run).toMatchObject({ state: "running", usageWait: undefined });
  expect(run.log.map((e) => e.kind)).toContain("resume");
});

it("외부에서 추가한 플랜 단계가 재마운트 없이 보이고 편집 중 초안도 보존한다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings } });
  useWorkGroupStore.setState({ collapsed: [] });
  const root = { id: "external-root", title: "External goal", body: "Old memo", status: "todo" as const, order: 0, sessionIds: [], createdAt: 1, updatedAt: 1, plan: true };
  api.loadWorkItems.mockResolvedValueOnce([root]);
  render(<UIChrome />);
  await screen.findByText(root.title);
  fireEvent.click(screen.getByText(root.title));
  editMode();
  fireEvent.change(screen.getByLabelText("제목"), { target: { value: "Unsaved local title" } });
  const step = { ...root, id: "external-step", title: "External step", plan: undefined, body: "", order: 1 };
  api.loadWorkItems.mockResolvedValueOnce([{ ...root, body: "New external memo", dependsOn: [step.id] }, step]);
  await act(async () => { await useWorkItemStore.getState().refresh(); });
  expect(document.querySelector(".work-plan-members #work-item-external-step")).toBeTruthy();
  expect((screen.getByLabelText("제목") as HTMLInputElement).value).toBe("Unsaved local title");
  expect((screen.getByLabelText("본문") as HTMLTextAreaElement).value).toBe("New external memo");
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  expect(useWorkItemStore.getState().items[0]).toMatchObject({ title: "Unsaved local title", body: "New external memo", dependsOn: [step.id] });
});

it("업무 목록은 같은 상태 안에서 최신 업무가 위로 오고 완료 목록도 최근 완료가 위로 온다", async () => {
  useAppStore.setState({ appSettings: { ...initial.appSettings } });
  useWorkGroupStore.setState({ collapsed: [] });
  useWorkItemStore.setState({ loaded: true });
  const store = useWorkItemStore.getState();
  const first = store.add("First todo")!;
  const second = store.add("Second todo")!;
  const doneOld = store.add("Old done")!;
  const doneNew = store.add("New done")!;
  store.edit(doneOld, { status: "done" });
  store.edit(doneNew, { status: "done" });
  store.select(null);
  render(<UIChrome />);
  const openTitles = [...document.querySelectorAll(".work-repo-group > .work-card strong")].map((el) => el.textContent);
  expect(openTitles).toEqual(["Second todo", "First todo"]);
  const doneTitles = [...document.querySelectorAll(".work-done-group .work-card strong")].map((el) => el.textContent);
  expect(doneTitles).toEqual(["New done", "Old done"]);
  // 드래그 순서 변경도 화면 기준(위쪽이 앞)으로 반영된다.
  act(() => store.reorder(first, second, false));
  expect([...document.querySelectorAll(".work-repo-group > .work-card strong")].map((el) => el.textContent)).toEqual(["First todo", "Second todo"]);
});

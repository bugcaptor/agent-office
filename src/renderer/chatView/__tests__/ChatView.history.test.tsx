// @vitest-environment jsdom
import { fireEvent, render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ChatView } from "../ChatView";
import { tauriApi } from "../../ipc/tauriApi";

vi.mock("../../portrait/agentThumb", () => ({ useAgentThumb: () => undefined }));
vi.mock("../../ipc/tauriApi", () => ({
  tauriApi: {
    chatViewLog: vi.fn(), chatViewImage: vi.fn(),
    chatViewStatus: vi.fn().mockResolvedValue(null), chatViewAsks: vi.fn().mockResolvedValue([]),
  },
}));

it("shows a past task's conversation read-only, asking only for the log", async () => {
  vi.mocked(tauriApi.chatViewLog).mockResolvedValue({
    epoch: 1, last: 2, attached: true,
    items: [
      { seq: 1, role: "user", kind: "text", sidechain: false, isError: false, text: "버그 잡아 줘" },
      { seq: 2, role: "assistant", kind: "text", sidechain: false, isError: false, text: "잡았어" },
    ],
  });
  const onClose = vi.fn();
  const view = render(<ChatView agentId="task~t-1" active history={{ title: "고양이 버그", onClose }} />);
  try {
    await waitFor(() => expect(view.container.querySelectorAll(".chat-row")).toHaveLength(2));
    expect(tauriApi.chatViewLog).toHaveBeenCalledWith("task~t-1", undefined, undefined);
    expect(tauriApi.chatViewAsks).not.toHaveBeenCalled();
    expect(tauriApi.chatViewStatus).not.toHaveBeenCalled();
    expect(view.container.querySelector("textarea")).toBeNull();
    expect(view.container.querySelector(".chat-view-bar-title")?.textContent).toContain("고양이 버그");
    fireEvent.click(view.container.querySelector<HTMLButtonElement>(".chat-view-bar .pixel-btn")!);
    expect(onClose).toHaveBeenCalled();
  } finally {
    view.unmount();
  }
});

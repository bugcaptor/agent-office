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

it("renders a linked image inside its reply and opens it in the image viewer", async () => {
  const src = "data:image/jpeg;base64,/9j/";
  const image = { id: "file-1-1-0", mediaType: "image/jpeg", bytes: 3, source: "/work/비교 그림.jpg" };
  vi.mocked(tauriApi.chatViewImage).mockResolvedValue(src);
  vi.mocked(tauriApi.chatViewLog).mockResolvedValue({
    epoch: 1, last: 1, attached: true,
    items: [{ seq: 1, role: "assistant", kind: "text", sidechain: false, isError: false,
      text: "![원화와 조립본 비교](</work/비교 그림.jpg>)", files: [{ name: "비교 그림.jpg", image }] }],
  });
  const view = render(<ChatView agentId="agent" active />);
  try {
    const preview = await waitFor(() => {
      const img = view.container.querySelector<HTMLImageElement>(".chat-msg.assistant img");
      expect(img?.src).toBe(src);
      return img!;
    });
    expect(tauriApi.chatViewImage).toHaveBeenCalledWith("agent", image.id);
    expect(view.container.querySelector(".markdown-body")?.textContent).toContain("원화와 조립본 비교");
    expect(view.container.querySelectorAll(".chat-msg img")).toHaveLength(1);
    fireEvent.click(preview);
    expect(view.container.querySelector(".chat-view-zoom img")?.getAttribute("src")).toBe(src);
  } finally {
    view.unmount();
  }
});

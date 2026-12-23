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

it("renders video, audio, pdf previews inside replies and notice cards and opens zoom modal", async () => {
  const videoSrc = "data:video/mp4;base64,AAAA";
  const audioSrc = "data:audio/mpeg;base64,SUQz";
  const pdfSrc = "data:application/pdf;base64,JVBERg==";
  vi.mocked(tauriApi.chatViewImage).mockImplementation(async (_agent, id) => {
    if (id === "file-1-1-0") return videoSrc;
    if (id === "file-1-1-1") return audioSrc;
    if (id === "file-1-2-0") return pdfSrc;
    return null;
  });
  vi.mocked(tauriApi.chatViewLog).mockResolvedValue({
    epoch: 1, last: 2, attached: true,
    items: [
      {
        seq: 1, role: "assistant", kind: "text", sidechain: false, isError: false,
        text: "clips/demo.mp4 와 clips/bgm.mp3",
        files: [
          { name: "demo.mp4", media: { id: "file-1-1-0", mediaType: "video/mp4", bytes: 4096, source: "clips/demo.mp4" } },
          { name: "bgm.mp3", media: { id: "file-1-1-1", mediaType: "audio/mpeg", bytes: 2048, source: "clips/bgm.mp3" } },
        ],
      },
      {
        seq: 2, role: "user", kind: "text", sidechain: false, isError: false,
        notice: true,
        text: "<agent-message>clips/spec.pdf</agent-message>",
        parts: [{ type: "tag", tag: "agent-message", body: "clips/spec.pdf" }],
        files: [
          { name: "spec.pdf", media: { id: "file-1-2-0", mediaType: "application/pdf", bytes: 10240, source: "clips/spec.pdf" } },
        ],
      },
    ],
  });
  const view = render(<ChatView agentId="agent" active />);
  try {
    await waitFor(() => {
      expect(view.container.querySelector(".chat-msg.assistant video")?.getAttribute("src")).toBe(videoSrc);
      expect(view.container.querySelector(".chat-msg.assistant audio")?.getAttribute("src")).toBe(audioSrc);
      expect(view.container.querySelector(".chat-notice .chat-pdf-card")).not.toBeNull();
    });
    const pdfCard = view.container.querySelector<HTMLButtonElement>(".chat-notice .chat-pdf-card")!;
    fireEvent.click(pdfCard);
    expect(view.container.querySelector(".chat-view-zoom iframe.chat-zoom-pdf")?.getAttribute("src")).toBe(pdfSrc);
  } finally {
    view.unmount();
  }
});

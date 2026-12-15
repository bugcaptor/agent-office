// @vitest-environment jsdom
//
// 저장소 폴더 메모: 같은 원격의 클론마다 따로 보이고(고르기 목록·검색), 칸에서 고쳐 저장한다.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RepoEntry } from "@shared/types";

const repoSetNote = vi.hoisted(() => vi.fn());
vi.mock("../../ipc/tauriApi", () => ({ tauriApi: { repoSetNote } }));

const { RepoNote, RepoNoteInput } = await import("../RepoNote");
const { useRepoRegistry } = await import("../repoRegistryStore");
const { repoDisplayName, repoOptionLabel } = await import("../workPlace");
const { rankRepos } = await import("../repoSearch");

const clone = (n: number, note?: string): RepoEntry => ({ id: `r-${n}`, key: "github.com/acme/app", name: "app", path: `/w/app${n}`, kind: "remote", order: n, ...note ? { note } : {} });
const repos = [clone(1, "🕷️ 크롤링 전용"), clone(2, "🛠️ 작업용"), clone(3)];

beforeEach(() => {
  vi.clearAllMocks();
  useRepoRegistry.setState({ repos, loaded: true, error: null });
});
afterEach(cleanup);

describe("폴더 메모 보이기", () => {
  it("고르기 목록은 이름 — 메모 · 경로, 묶음 이름에는 메모를 넣지 않는다", () => {
    expect(repos.map((r) => repoOptionLabel(repos, r))).toEqual(["app — 🕷️ 크롤링 전용 · /w/app1", "app — 🛠️ 작업용 · /w/app2", "app · /w/app3"]);
    expect(repoOptionLabel([repos[0]], repos[0])).toBe("app — 🕷️ 크롤링 전용");
    expect(repoDisplayName(repos, repos[0])).toBe("app · /w/app1");
  });

  it("메모로도 찾는다", () => {
    expect(rankRepos(repos, "작업용").map((r) => r.id)).toEqual(["r-2"]);
  });

  it("등록부 id로 찾아 보이고, 메모가 없으면 그리지 않는다", () => {
    const { container } = render(<><RepoNote repoId="r-2" /><RepoNote repoId="r-3" /></>);
    expect(container.textContent).toBe("🛠️ 작업용");
    expect(container.querySelectorAll(".repo-note")).toHaveLength(1);
  });
});

describe("RepoNoteInput", () => {
  it("Enter·칸 벗어나기로 저장하고, 그대로면 부르지 않고, Esc면 되돌린다", () => {
    repoSetNote.mockResolvedValue(clone(1, "🤖 자동"));
    render(<RepoNoteInput repo={repos[0]} />);
    const input = screen.getByRole<HTMLInputElement>("textbox");
    expect(input.value).toBe("🕷️ 크롤링 전용");
    fireEvent.blur(input);
    expect(repoSetNote).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: " 🤖 자동 " } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(repoSetNote).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("🕷️ 크롤링 전용");

    fireEvent.change(input, { target: { value: " 🤖 자동 " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(repoSetNote).toHaveBeenCalledWith("r-1", "🤖 자동");
  });

  it("비우면 메모를 지운다", () => {
    repoSetNote.mockResolvedValue(clone(1));
    render(<RepoNoteInput repo={repos[0]} />);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(repoSetNote).toHaveBeenCalledWith("r-1", "");
  });
});

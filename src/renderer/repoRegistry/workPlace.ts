// src/renderer/repoRegistry/workPlace.ts
//
// 업무 저장소(`WorkRepo`: `{url}`·`{key}`·`{none:true}`, subpath) → 이 머신에서 세션을 열 폴더(순수).
// Rust `repo_registry::work_place`와 같은 규칙: `{url}`은 원격 정규형으로 등록부 key와 맞추고, 하위 경로는
// 저장소 안 상대 경로만 붙인다. 브랜치·워크트리 준비는 시작 흐름 단계(startWork)가 맡는다.
import type { RepoEntry, WorkRepo } from "@shared/types";
import { normalizeRepoUrl } from "../link/remoteWork";

export type WorkPlace =
  /** 저장소 없음 — 홈에서 연다. */
  | { kind: "home" }
  | { kind: "dir"; path: string; repo: RepoEntry }
  /** 이 머신 등록부에 없는 저장소(또는 저장소를 정하지 않은 업무). */
  | { kind: "unknown" };

export function workPlace(repos: readonly RepoEntry[], repo: WorkRepo | undefined): WorkPlace {
  if (!repo) return { kind: "unknown" };
  if (repo.none) return { kind: "home" };
  const key = repo.key || (repo.url ? normalizeRepoUrl(repo.url) : null);
  const entry = key ? repos.find((r) => r.key === key) : undefined;
  if (!entry) return { kind: "unknown" };
  const sub = (repo.subpath ?? "").trim().replace(/^\/+|\/+$/gu, "");
  const inside = sub && !/^[A-Za-z]:/u.test(sub) && !sub.split(/[/\\]+/u).some((p) => p === ".." || p === "");
  const sep = entry.path.includes("\\") && !entry.path.includes("/") ? "\\" : "/";
  return { kind: "dir", path: inside ? `${entry.path.replace(/[/\\]+$/u, "")}${sep}${sub}` : entry.path, repo: entry };
}

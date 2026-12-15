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

export function workRepoRef(entry: RepoEntry): WorkRepo {
  return { key: entry.key, repoId: entry.id };
}

/** 이름이나 원격 주소가 같은 다른 체크아웃이 있다 — 경로까지 보여야 구별된다. */
function hasTwin(repos: readonly RepoEntry[], entry: RepoEntry): boolean {
  return repos.some((r) => r.id !== entry.id && (r.key === entry.key || r.name === entry.name));
}

/** 폴더 메모를 따로 그리는 곳(묶음 머리 등)의 저장소 이름. */
export function repoDisplayName(repos: readonly RepoEntry[], entry: RepoEntry): string {
  return hasTwin(repos, entry) ? `${entry.name} · ${entry.path}` : entry.name;
}

/** 글 한 줄로 보이는 저장소 이름(고르기 목록·확인 문구): `이름 — 폴더 메모 · 경로`. 경로는 구별이 필요할 때만. */
export function repoOptionLabel(repos: readonly RepoEntry[], entry: RepoEntry): string {
  return [entry.note ? `${entry.name} — ${entry.note}` : entry.name, ...hasTwin(repos, entry) ? [entry.path] : []].join(" · ");
}

export function defaultRepoEntry(repos: readonly RepoEntry[], key: string): RepoEntry | undefined {
  return repos.reduce<RepoEntry | undefined>((best, entry) => {
    if (entry.key !== key) return best;
    if (!best || Number(!!entry.alternate) < Number(!!best.alternate)
      || (!!entry.alternate === !!best.alternate && entry.id < best.id)) return entry;
    return best;
  }, undefined);
}

export function checkoutForSession(repos: readonly RepoEntry[], session: { cwd?: string; repoKey?: string }): RepoEntry | undefined {
  if (!session.cwd) return session.repoKey ? defaultRepoEntry(repos, session.repoKey) : undefined;
  const normalized = (path: string) => path.replace(/\\/gu, "/").replace(/\/+$/u, "");
  const cwd = normalized(session.cwd);
  let closest: RepoEntry | undefined;
  for (const entry of repos) {
    const root = normalized(entry.path);
    if (root && (cwd === root || cwd.startsWith(`${root}/`)) && (!closest || root.length > normalized(closest.path).length)) closest = entry;
  }
  return closest;
}

export function workPlace(repos: readonly RepoEntry[], repo: WorkRepo | undefined): WorkPlace {
  if (!repo) return { kind: "unknown" };
  if (repo.none) return { kind: "home" };
  const key = repo.key || (repo.url ? normalizeRepoUrl(repo.url) : null);
  const entry = !key ? undefined : repo.repoId === undefined ? defaultRepoEntry(repos, key)
    : repos.find((r) => r.id === repo.repoId && r.key === key);
  if (!entry) return { kind: "unknown" };
  const sub = (repo.subpath ?? "").trim().replace(/^\/+|\/+$/gu, "");
  const inside = sub && !/^[A-Za-z]:/u.test(sub) && !sub.split(/[/\\]+/u).some((p) => p === ".." || p === "");
  const sep = entry.path.includes("\\") && !entry.path.includes("/") ? "\\" : "/";
  return { kind: "dir", path: inside ? `${entry.path.replace(/[/\\]+$/u, "")}${sep}${sub}` : entry.path, repo: entry };
}

/**
 * 업무 워크트리 자리: 저장소 안 `<저장소>/.worktrees/<업무 id>`(Rust `link::repos::worktree_path`와 같은 규칙). 저장소 안에
 * 두어 CLI가 저장소에 준 신뢰·권한을 그대로 받는다(저장소 밖이면 처음 열 때 신뢰를 다시 물어 자동 진행이 멈춘다).
 */
export function worktreePath(root: string, taskId: string): string {
  const trimmed = root.replace(/[/\\]+$/u, "") || root;
  const sep = trimmed.includes("\\") && !trimmed.includes("/") ? "\\" : "/";
  return `${trimmed}${sep}.worktrees${sep}${worktreeDirName(taskId)}`;
}

/** 워크트리 폴더 이름: 업무 id에서 파일 이름에 못 쓰는 글자를 `-`로(Rust `link::repos::worktree_path`와 같은 규칙). */
export function worktreeDirName(taskId: string): string {
  return taskId.replace(/[^A-Za-z0-9_-]/gu, "-");
}

/** 업무 워크트리(`<저장소>/.worktrees/<id>`) 안 경로면 저장소 폴더의 같은 하위 경로, 아니면 undefined. */
export function outsideWorktree(path: string): string | undefined {
  const out = path.replace(/[/\\]\.worktrees[/\\][^/\\]+(?=$|[/\\])/u, "");
  return out !== path && out ? out : undefined;
}

/**
 * 업무 저장소 값의 워크트리 기본값: 등록부 항목의 `worktree`, 없으면(모르는 저장소 포함) 설정 기본값 `global`
 * (`workWorktreeDefault`). 업무의 `worktree`는 이보다 먼저다. Rust `repo_registry::repo_worktree_default`와 같은 규칙.
 */
export function repoWorktreeDefault(repos: readonly RepoEntry[], repo: WorkRepo | undefined, global: boolean): boolean {
  const place = workPlace(repos, repo);
  return (place.kind === "dir" ? place.repo.worktree : undefined) ?? global;
}

/**
 * 업무를 보낼 폴더(부수 효과 없음, Rust `repo_registry::planned_work_dir`와 같은 규칙): `workPlace`에 워크트리면 그 자리.
 * `worktreeId`는 워크트리 이름(`workStart.worktreeOwner`)이고 비면(업무 없는 시작) 워크트리를 쓰지 않는다. 워크트리 여부는
 * 업무 저장소의 `worktree`, 없으면 등록부 항목의 `worktree`, 없으면 `defaultWorktree`(설정 `workWorktreeDefault`). repo가 없으면 홈이다(저장소를 정하지 않은 옛
 * 업무). 브랜치·워크트리 준비는 `repoPrepareWork`가 한다.
 */
export function plannedWorkDir(repos: readonly RepoEntry[], repo: WorkRepo | undefined, worktreeId: string, defaultWorktree: boolean): WorkPlace {
  if (!repo) return { kind: "home" };
  const place = workPlace(repos, repo);
  if (place.kind !== "dir" || !worktreeId || !(repo.worktree ?? place.repo.worktree ?? defaultWorktree)) return place;
  return workPlace([{ ...place.repo, path: worktreePath(place.repo.path, worktreeId) }], { ...repo, key: place.repo.key, url: undefined });
}

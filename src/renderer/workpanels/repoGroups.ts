// src/renderer/workpanels/repoGroups.ts
//
// 업무 패널 저장소별 묶기. 업무의 저장소는 업무에 정한 저장소(자기 것 → 큐 루트 → 플랜 루트)이고, 등록부 항목이면 그 이름,
// 아니면 다른 머신이 알린 저장소·원격 주소로 맞춘다. 저장소를 정하지 않은 옛 업무와 저장소 없음은 "저장소 없음" 묶음이다.
// 이 머신 보드는 등록부 층 순서(위층부터, 빈 저장소도)로(`repoGroupsOf`), 다른 머신 보드는 이름 순으로(`groupByRepo`) 묶는다.
// 플랜 단계는 루트 묶음에 둔다(부르는 쪽이 `planLayout`을 키 없이 부른다).
import type { RepoEntry, RepoRef, WorkItem, WorkRepo } from "@shared/types";
import { defaultRepoEntry, repoOptionLabel, workPlace } from "../repoRegistry/workPlace";

/** "저장소 없음" 묶음 키(저장소 키와 겹치지 않는다). */
export const NO_REPO = "@no-repo";
/** 저장소 묶음 접힘 키 앞머리(캐릭터 묶음 접힘과 같은 저장소에 둔다). */
export const REPO_FOLD = "repo:";

export interface RepoGroup {
  key: string;
  name: string;
  repo?: RepoRef;
  items: WorkItem[];
}

/** 업무를 저장소로 묶는다. 이름 순, "저장소 없음"은 맨 끝. 빈 묶음은 없다. */
export function groupByRepo(items: WorkItem[], repoOf: (item: WorkItem) => RepoRef | undefined): RepoGroup[] {
  const groups = new Map<string, RepoGroup>();
  for (const item of items) {
    const repo = repoOf(item);
    const real = repo && repo.kind !== "none" && repo.key ? repo : undefined;
    const key = real?.id ?? real?.key ?? NO_REPO;
    let g = groups.get(key);
    if (!g) groups.set(key, g = { key, name: real?.name ?? "", repo: real, items: [] });
    g.items.push(item);
  }
  return [...groups.values()].sort((a, b) => (a.key === NO_REPO ? 1 : 0) - (b.key === NO_REPO ? 1 : 0) || a.name.localeCompare(b.name));
}

/** 이 머신 보드의 저장소 묶음: 등록부 항목(`entry`)은 업무가 없어도 모두 보인다. */
export interface RegistryRepoGroup extends RepoGroup { entry?: RepoEntry }

/**
 * 이 머신 업무를 등록부 순서로 묶는다: 등록부 항목(위층 = order가 큰 것부터, 빈 묶음 포함) → 등록부에 없는 저장소(이름 순) →
 * 저장소 없음(업무가 있을 때만).
 */
export function repoGroupsOf(items: WorkItem[], repoOf: (item: WorkItem) => RepoRef | undefined, registry: readonly RepoEntry[]): RegistryRepoGroup[] {
  const byKey = new Map(groupByRepo(items, (item) => {
    const repo = repoOf(item);
    const id = repo && !repo.id ? defaultRepoEntry(registry, repo.key)?.id : undefined;
    return repo && id ? { ...repo, id } : repo;
  }).map((g) => [g.key, g]));
  const out: RegistryRepoGroup[] = [...registry].sort((a, b) => b.order - a.order).map((entry) => {
    const found = byKey.get(entry.id);
    byKey.delete(entry.id);
    const name = repoOptionLabel(registry, entry);
    const key = registry.some((r) => r.id !== entry.id && r.key === entry.key) ? entry.id : entry.key;
    return { key, name, repo: { id: entry.id, key: entry.key, name, kind: entry.kind === "remote" ? "remote" : "local" }, items: found?.items ?? [], entry };
  });
  // groupByRepo 순서(이름 순, 저장소 없음은 끝)를 그대로 잇는다.
  return [...out, ...byKey.values()];
}

/** 원격 배정 주소가 아는 저장소 키와 같으면 그 저장소(호스트 RepoFields는 정규형 목록에서 고른다). */
export function repoOfUrl(url: string | undefined, known: Iterable<RepoRef>): RepoRef | undefined {
  const key = url?.trim().replace(/\/+$/u, "").replace(/\.git$/u, "").toLowerCase();
  if (!key) return undefined;
  for (const r of known) if (r.key.toLowerCase() === key) return r;
  return undefined;
}

/**
 * 업무 저장소(`{key}`·`{url}`·`{none}`) → 묶을 저장소. 등록부 항목이면 그 이름, 아니면 아는 저장소(원격 캐릭터 저장소 등)와
 * 원격 주소로 맞춘다. 저장소 없음은 null, 저장소를 정하지 않은 옛 업무는 undefined(부르는 쪽이 담당 저장소로 대신한다).
 */
export function repoRefOfWork(repo: WorkRepo | undefined, registry: readonly RepoEntry[], known: Iterable<RepoRef>): RepoRef | null | undefined {
  if (!repo) return undefined;
  if (repo.none) return null;
  const place = workPlace(registry, repo);
  if (place.kind === "dir") return { id: place.repo.id, key: place.repo.key, name: repoOptionLabel(registry, place.repo), kind: place.repo.kind === "remote" ? "remote" : "local" };
  if (repo.repoId && (repo.key || repo.url)) {
    const key = repo.key || repo.url!;
    return { id: repo.repoId, key, name: key.split(/[/:]/u).pop() || key, kind: key.startsWith("local:") || key.startsWith("folder:") ? "local" : "remote" };
  }
  const url = repo.url ?? (repo.key && !repo.key.startsWith("local:") && !repo.key.startsWith("folder:") ? repo.key : undefined);
  return repoOfUrl(url, known) ?? (url ? { key: url, name: url.split("/").pop() || url, kind: "remote" } : null);
}

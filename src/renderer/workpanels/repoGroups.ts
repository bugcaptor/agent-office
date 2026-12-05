// src/renderer/workpanels/repoGroups.ts
//
// 업무 패널 저장소별 묶기(`담당자별 | 저장소별` 토글). 웹 업무 탭과 같은 규칙: 업무의 저장소는 업무에 정한 저장소
// (원격 보드는 `repoRef`, 이 머신 보드는 원격 배정 `repo.url`이 아는 저장소 키와 같을 때) → 담당 캐릭터의 저장소 →
// "저장소 없음" 순으로 정한다. 플랜 단계는 루트 묶음에 둔다(부르는 쪽이 `planLayout`을 키 없이 부른다).
// 이 머신 캐릭터의 저장소는 작업 폴더로 `repo_memo_repo_of`에 묻고 잠깐 기억한다.
import { useEffect, useState } from "react";
import type { RepoEntry, RepoRef, WorkItem, WorkRepo } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { workPlace } from "../repoRegistry/workPlace";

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
    const key = real?.key ?? NO_REPO;
    let g = groups.get(key);
    if (!g) groups.set(key, g = { key, name: real?.name ?? "", repo: real, items: [] });
    g.items.push(item);
  }
  return [...groups.values()].sort((a, b) => (a.key === NO_REPO ? 1 : 0) - (b.key === NO_REPO ? 1 : 0) || a.name.localeCompare(b.name));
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
 * 원격 주소로 맞춘다. 저장소 없음(홈)은 null, 저장소를 정하지 않은 옛 업무는 undefined(부르는 쪽이 담당 저장소로 대신한다).
 */
export function repoRefOfWork(repo: WorkRepo | undefined, registry: readonly RepoEntry[], known: Iterable<RepoRef>): RepoRef | null | undefined {
  if (!repo) return undefined;
  if (repo.none) return null;
  const place = workPlace(registry, repo);
  if (place.kind === "dir") return { key: place.repo.key, name: place.repo.name, kind: place.repo.kind === "remote" ? "remote" : "local" };
  const url = repo.url ?? (repo.key && !repo.key.startsWith("local:") && !repo.key.startsWith("folder:") ? repo.key : undefined);
  return repoOfUrl(url, known) ?? (url ? { key: url, name: url.split("/").pop() || url, kind: "remote" } : null);
}

const TTL_MS = 60_000;
const cache = new Map<string, { repo: RepoRef; at: number }>();
const pending = new Set<string>();

/** 작업 폴더별 저장소(`repo_memo_repo_of`). 아직 모르면 비어 있고, 알게 되면 다시 그린다. */
export function useDirRepos(dirs: (string | undefined)[], enabled: boolean): Record<string, RepoRef> {
  const [, bump] = useState(0);
  const wanted = enabled ? [...new Set(dirs.filter((d): d is string => !!d))] : [];
  const sig = wanted.join("\n");
  useEffect(() => {
    if (!sig) return;
    let alive = true;
    const now = Date.now();
    for (const dir of sig.split("\n")) {
      const hit = cache.get(dir);
      if ((hit && now - hit.at < TTL_MS) || pending.has(dir)) continue;
      pending.add(dir);
      void tauriApi.repoMemoRepoOf(dir).then((repo) => { cache.set(dir, { repo, at: Date.now() }); }, () => {
        cache.set(dir, { repo: { key: "", name: "", kind: "none" }, at: Date.now() });
      }).finally(() => { pending.delete(dir); if (alive) bump((n) => n + 1); });
    }
    return () => { alive = false; };
  }, [sig]);
  const out: Record<string, RepoRef> = {};
  for (const dir of wanted) { const hit = cache.get(dir); if (hit) out[dir] = hit.repo; }
  return out;
}

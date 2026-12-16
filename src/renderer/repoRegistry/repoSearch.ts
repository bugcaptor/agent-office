// src/renderer/repoRegistry/repoSearch.ts
//
// ‘저장소로 시작’ 검색의 순위(순수). 이름 매치를 폴더 메모·경로·원격 주소 매치보다 위로 둔다. 빈 검색어는 최근에 쓴 순(그다음 위층부터).
// 폴더가 이 머신에 없는 저장소(`folderMissing`)는 시작할 수 없으므로 검색어와 상관없이 맨 뒤로 보낸다.
import type { RepoEntry } from "@shared/types";
import { fuzzyScore } from "../markdown/fuzzy";

/** 이름 매치에 얹는 가산점. */
const NAME_BONUS = 20;

const missingLast = (a: RepoEntry, b: RepoEntry): number => Number(!!a.folderMissing) - Number(!!b.folderMissing);

export function rankRepos(repos: readonly RepoEntry[], query: string): RepoEntry[] {
  const q = query.trim();
  if (!q) return [...repos].sort((a, b) => missingLast(a, b) || (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || b.order - a.order);
  const scored: { repo: RepoEntry; score: number }[] = [];
  for (const repo of repos) {
    const name = fuzzyScore(q, repo.name);
    const where = Math.max(fuzzyScore(q, repo.path) ?? -Infinity, fuzzyScore(q, repo.remoteUrl ?? "") ?? -Infinity, fuzzyScore(q, repo.note ?? "") ?? -Infinity);
    const score = name !== null ? name + NAME_BONUS : where;
    if (score !== -Infinity) scored.push({ repo, score });
  }
  return scored.sort((a, b) => missingLast(a.repo, b.repo) || b.score - a.score || b.repo.order - a.repo.order).map((s) => s.repo);
}

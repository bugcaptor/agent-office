// src/renderer/repoRegistry/repoRegistryTabModel.ts
//
// 설정 → 저장소 탭의 순수 규칙: 층 순서 옮기기(`reorderedIds`)와 그 저장소를 쓰는 업무 수(`repoUsage`).
import type { RepoEntry, WorkItem } from "@shared/types";
import { workPlace } from "./workPlace";

/** `ids`(보이는 순서)에서 `id`를 `target` 앞(after면 뒤)으로 옮긴 순서. 바뀌지 않으면 undefined. */
export function reorderedIds(ids: readonly string[], id: string, target: string, after: boolean): string[] | undefined {
  if (id === target || !ids.includes(id) || !ids.includes(target)) return undefined;
  const rest = ids.filter((x) => x !== id);
  const at = rest.indexOf(target) + (after ? 1 : 0);
  const next = [...rest.slice(0, at), id, ...rest.slice(at)];
  return next.every((x, i) => x === ids[i]) ? undefined : next;
}

/** 이 저장소를 자기 저장소로 든 업무 수(끝나지 않은 것·전부). 빼기 경고에 쓴다. */
export function repoUsage(repo: RepoEntry, registry: readonly RepoEntry[], items: readonly WorkItem[]): { open: number; all: number } {
  let open = 0;
  let all = 0;
  for (const item of items) {
    if (!item.repo || item.repo.none) continue;
    const place = workPlace(registry, item.repo);
    if (place.kind !== "dir" || place.repo.id !== repo.id) continue;
    all += 1;
    if (item.status !== "done") open += 1;
  }
  return { open, all };
}

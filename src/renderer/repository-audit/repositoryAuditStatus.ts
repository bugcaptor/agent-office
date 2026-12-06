import type { RepositoryAuditItem } from "@shared/types";

type AuditState = "unknown" | "conflict" | "commit" | "diverged" | "push" | "pull" | "noRemote" | "noUpstream" | "clean";

/** 한 저장소에 여러 조치가 필요할 수 있으므로 상태를 하나로 접지 않는다. */
export function auditStates(item: RepositoryAuditItem): AuditState[] {
  if (item.unavailable || item.timedOut) return ["unknown"];
  const states: AuditState[] = [];
  if (item.conflictCount) states.push("conflict");
  if (item.ahead && item.behind) states.push("diverged");
  if (item.changedCount) states.push("commit");
  if (item.ahead && !item.behind) states.push("push");
  if (item.behind && !item.ahead) states.push("pull");
  if (!item.hasRemote) states.push("noRemote");
  else if (!item.upstream) states.push("noUpstream");
  return states.length > 0 ? states : ["clean"];
}

/** 분기된 저장소는 push가 거부되므로 터미널에서 통합하게 한다. */
export function canPush(item: RepositoryAuditItem): boolean {
  return auditStates(item).includes("push") && item.upstream !== null;
}

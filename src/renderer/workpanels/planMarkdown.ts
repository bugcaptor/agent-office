// 플랜 마크다운 가져오기·내보내기(렌더러 쪽). 파싱·검사·차이 계산은 Rust `plan_md`가 하고(CLI·웹과 같은 규칙),
// 여기서는 지금 보드(업무 저장 상태)와 저장소 등록부를 넘기고 결과를 한 번에 적용한다. 앱에서는 부른 폴더가 없어
// `repo: .`을 풀지 못한다(`repo-dot`: 이름을 쓰라고 알린다). CLI는 `.`을 key로 바꿔 수신함에 쓴다.
import type { PlanChange, PlanIssue, PlanResolveResult } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { useWorkItemStore } from "./workItemStore";
import { t } from "../i18n";

/** 지금 보드와 맞춘다(쓰지 않는다). */
export async function resolvePlanMarkdown(markdown: string, opts: { force?: boolean; newIds?: string[] } = {}): Promise<PlanResolveResult> {
  return await tauriApi.planMdResolve({
    markdown, items: useWorkItemStore.getState().items, repos: useRepoRegistry.getState().repos, force: !!opts.force, newIds: opts.newIds,
  });
}

export type PlanImportOutcome =
  | { ok: true; change: PlanChange; applied: boolean }
  | { ok: false; issues: PlanIssue[] }
  | { ok: false; error: "not-loaded" };

/** 가져오기. `dryRun`이면 맞춰 보기만 한다. 적용하면 저장까지 한다. 바뀔 것이 없으면 쓰지 않는다. */
export async function importPlanMarkdown(markdown: string, opts: { force?: boolean; dryRun?: boolean; newIds?: string[] } = {}): Promise<PlanImportOutcome> {
  const store = useWorkItemStore.getState();
  if (!store.loaded || store.error === "load") return { ok: false, error: "not-loaded" };
  const result = await resolvePlanMarkdown(markdown, opts);
  if (!result.ok) return result;
  if (opts.dryRun || isNoop(result.change)) return { ok: true, change: result.change, applied: false };
  if (!useWorkItemStore.getState().applyPlanChange(result.change)) return { ok: false, error: "not-loaded" };
  await useWorkItemStore.getState().flush();
  return { ok: true, change: result.change, applied: true };
}

export function isNoop(change: PlanChange): boolean {
  return !change.creates.length && !change.updates.length && !change.deletes.length;
}

/** 보드의 플랜 하나를 마크다운으로. 실패는 `PlanIssue`. */
export async function exportPlanMarkdown(rootId: string): Promise<string> {
  return await tauriApi.planMdExport(rootId, useWorkItemStore.getState().items, useRepoRegistry.getState().repos);
}

/** 문제 하나를 UI 언어로. 모르는 코드는 영어 설명을 그대로 쓴다. */
export function planIssueText(issue: PlanIssue): string {
  const key = `planMd.issues.${issue.code}`;
  const text = t(key, { ns: "workpanels", value: issue.value ?? "", defaultValue: issue.message });
  return issue.line ? t("planMd.atLine", { ns: "workpanels", line: issue.line, text }) : text;
}

/** 내보낼 파일 이름(제목에서 파일에 못 쓰는 문자를 뺀다). */
export function planFileName(title: string): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return `${base || "plan"}.md`;
}

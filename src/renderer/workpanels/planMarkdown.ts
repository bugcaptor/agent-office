// 플랜 마크다운 가져오기·내보내기(렌더러 쪽). 파싱·검사·차이 계산은 Rust `plan_md`가 하고(CLI·웹과 같은 규칙),
// 여기서는 지금 보드(저장소 상태)와 담당 목록을 넘기고 결과를 저장소에 한 번에 적용한다.
import type { PlanChange, PlanIssue, PlanResolveResult } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { useRemoteFloors } from "../link/remoteFloors";
import { useWorkItemStore } from "./workItemStore";
import { t } from "../i18n";

/** 담당 해석용 (id, 이름): 이 머신 캐릭터와 머신 연동으로 붙은 다른 머신 캐릭터. */
export function planMembers(): { id: string; name: string }[] {
  const local = Object.values(useAppStore.getState().agents).map((a) => ({ id: a.id, name: a.name }));
  const remote = useRemoteFloors.getState().office.machines.flatMap((m) => m.characters.map((c) => ({ id: c.id, name: c.name })));
  return [...local, ...remote];
}

/** 지금 보드와 맞춘다(쓰지 않는다). */
export async function resolvePlanMarkdown(markdown: string, opts: { force?: boolean; newIds?: string[] } = {}): Promise<PlanResolveResult> {
  return await tauriApi.planMdResolve({
    markdown, items: useWorkItemStore.getState().items, members: planMembers(), force: !!opts.force, newIds: opts.newIds,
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
  return await tauriApi.planMdExport(rootId, useWorkItemStore.getState().items, planMembers());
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

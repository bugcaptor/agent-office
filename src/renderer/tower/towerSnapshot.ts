// src/renderer/tower/towerSnapshot.ts
//
// 앱 스토어 → 타워 스냅샷(순수). 층 상태는 웹 저장소 목록(Rust `repo_routes::summarize`)과 같은 기준이다:
// 그 저장소에 세션을 띄운 캐릭터 중 답을 기다리면 답 대기, 턴이 돌면 작업 중, 아니면 검토할 업무가 있으면 안 읽음, 그 밖은 쉼.
import type { AgentProfile, RepoEntry, WorkItem } from "@shared/types";
import type { AgentProfile as OfficeProfile } from "../office/types";
import type { TowerFloorState } from "../office/tower/towerLayout";
import type { TowerCharacter, TowerRepo } from "../office/tower/towerTypes";
import { inheritedRepo } from "../workpanels/workStart";
import { repoRefOfWork } from "../workpanels/repoGroups";

export interface AppTowerInput {
  agentOrder: readonly string[];
  agents: Readonly<Record<string, AgentProfile | undefined>>;
  sessions: Readonly<Record<string, { status?: string; repoKey?: string; home?: boolean } | undefined>>;
  agentClis: Readonly<Record<string, string | undefined>>;
  /** 답을 기다리는 캐릭터(알림이 남아 있다). */
  pending: ReadonlySet<string>;
  /** 캐릭터별 턴 단계(working·waiting·idle). */
  phases: Readonly<Record<string, string | undefined>>;
  registry: readonly RepoEntry[];
  items: readonly WorkItem[];
}

const live = (status: string | undefined) => status === "running" || status === "starting";

/** 업무 → 저장소 key(자기 것 → 큐 루트 → 플랜 루트). 저장소 없음·정하지 않음·모르는 저장소는 "" (홈). */
export function itemRepoKey(item: WorkItem, items: readonly WorkItem[], registry: readonly RepoEntry[]): string {
  const ref = repoRefOfWork(inheritedRepo(item, items), registry, []);
  return ref?.key ?? "";
}

/** 저장소 key → 검토할(안 읽은) 업무 수. 완료·플랜 루트·큐 루트·큐 요청·예약 템플릿은 세지 않는다. */
export function reviewCounts(items: readonly WorkItem[], registry: readonly RepoEntry[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const item of items) {
    if (item.status !== "review" || item.plan || item.queue || item.schedule || item.queueRoot) continue;
    const key = itemRepoKey(item, items, registry);
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

export function buildTowerSnapshot(s: AppTowerInput): { repos: TowerRepo[]; characters: TowerCharacter[] } {
  const characters: TowerCharacter[] = [];
  const phaseOf = new Map<string, "human" | "working" | "idle">();
  const workersOf = new Map<string, string[]>();
  for (const id of s.agentOrder) {
    const p = s.agents[id];
    if (!p) continue;
    const session = s.sessions[id];
    const alive = live(session?.status);
    const repoKey = alive && !session?.home ? session?.repoKey : undefined;
    const waiting = s.pending.has(id);
    characters.push({
      id,
      profile: p as unknown as OfficeProfile,
      repoKey,
      atWork: !!s.agentClis[id] && p.shellAssist !== true,
      waiting,
    });
    if (!alive || !repoKey) continue;
    workersOf.set(repoKey, [...(workersOf.get(repoKey) ?? []), id]);
    const phase = s.phases[id];
    phaseOf.set(id, waiting || phase === "waiting" ? "human" : phase === "working" ? "working" : "idle");
  }
  const reviews = reviewCounts(s.items, s.registry);
  const repos: TowerRepo[] = s.registry.map((e) => {
    const workers = workersOf.get(e.key) ?? [];
    const unread = reviews.get(e.key) ?? 0;
    const phases = workers.map((id) => phaseOf.get(id));
    const state: TowerFloorState = phases.includes("human") ? "human" : phases.includes("working") ? "working" : unread > 0 ? "unread" : "idle";
    return { id: e.id, key: e.key, name: e.name, order: e.order, state, workers: workers.length, unread };
  });
  return { repos, characters };
}

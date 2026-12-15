// src/renderer/tower/towerSnapshot.ts
//
// 앱 스토어 → 타워 스냅샷(순수). 층 상태는 웹 저장소 목록(Rust `repo_routes::summarize`)과 같은 기준이다:
// 그 저장소에 세션을 띄운 캐릭터 중 답을 기다리면 답 대기, 턴이 돌면 작업 중, 아니면 검토할 업무가 있으면 안 읽음, 그 밖은 쉼.
import type { AgentProfile, RemoteFloor, RemoteMachine, RepoEntry, WorkItem } from "@shared/types";
import type { AgentProfile as OfficeProfile } from "../office/types";
import type { TowerFloorState } from "../office/tower/towerLayout";
import type { TowerBuilding, TowerCharacter, TowerRepo } from "../office/tower/towerTypes";
import { remoteAtWork, remoteProfile } from "../link/remoteFloors";
import { inheritedRepo } from "../workpanels/workStart";
import { repoRefOfWork } from "../workpanels/repoGroups";
import { checkoutForSession } from "../repoRegistry/workPlace";

export interface AppTowerInput {
  agentOrder: readonly string[];
  agents: Readonly<Record<string, AgentProfile | undefined>>;
  sessions: Readonly<Record<string, { status?: string; repoKey?: string; cwd?: string; home?: boolean } | undefined>>;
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
  const entry = ref?.id ? registry.find((r) => r.id === ref.id) : undefined;
  return entry ? entry.id : ref?.id ?? ref?.key ?? "";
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
    const waiting = s.pending.has(id);
    // 세션이 끝났어도 답을 기다리는 동안은 그 세션 저장소 층 책상을 지킨다(알림을 지우면 로비로).
    const checkout = (alive || waiting) && session && !session.home ? checkoutForSession(s.registry, session) : undefined;
    const repoKey = checkout ? checkout.id : undefined;
    characters.push({
      id,
      profile: p as unknown as OfficeProfile,
      repoKey,
      atWork: !!s.agentClis[id],
      waiting,
      working: alive && s.phases[id] === "working",
    });
    if (!alive || !repoKey) continue;
    workersOf.set(repoKey, [...(workersOf.get(repoKey) ?? []), id]);
    const phase = s.phases[id];
    phaseOf.set(id, waiting || phase === "waiting" ? "human" : phase === "working" ? "working" : "idle");
  }
  const reviews = reviewCounts(s.items, s.registry);
  const repos: TowerRepo[] = s.registry.map((e) => {
    const key = e.id;
    const workers = workersOf.get(key) ?? [];
    const unread = reviews.get(key) ?? 0;
    const phases = workers.map((id) => phaseOf.get(id));
    const state: TowerFloorState = phases.includes("human") ? "human" : phases.includes("working") ? "working" : unread > 0 ? "unread" : "idle";
    return { id: e.id, key, name: e.name, ...e.note ? { note: e.note } : {}, order: e.order, state, workers: workers.length, unread };
  });
  return { repos, characters };
}

/**
 * 연동 머신 → 옆 건물(순수). 층은 그 머신이 보낸 등록부 층 목록(아래층부터)이고, 층 목록을 보내지 않는 옛 앱이면 캐릭터 세션
 * 저장소로 층을 세운다. 층 상태는 이 머신과 같은 기준이다(답 대기 > 일함 > 쉼, 안 읽음은 그 머신 보드라 모른다).
 * 끊긴 머신은 캐릭터 명단만 서고 아무도 일하지 않는다.
 */
export function remoteBuilding(m: RemoteMachine): TowerBuilding {
  const floors: readonly RemoteFloor[] = m.floors ?? [...new Map(m.characters.filter((c) => c.repo?.key).map((c) => [c.repo!.key, { key: c.repo!.key, name: c.repo!.name, kind: c.repo!.kind }])).values()];
  const characters: TowerCharacter[] = m.characters.map((c) => {
    const atWork = m.online && remoteAtWork(c);
    const repoKey = c.repoKey ?? c.repo?.key;
    const floor = floors.find((f) => f.id && f.id === c.repoId) ?? floors.find((f) => f.key === repoKey);
    return {
      id: c.id,
      profile: remoteProfile(c),
      repoKey: m.online ? floor?.id ?? repoKey : undefined,
      atWork,
      waiting: m.online && c.needsHuman,
    };
  });
  const repos: TowerRepo[] = floors.map((f, i) => {
    const id = f.id ?? f.key;
    const here = characters.filter((c) => c.atWork && c.repoKey === id);
    const state: TowerFloorState = here.some((c) => c.waiting) ? "human" : here.length ? "working" : "idle";
    return { id, key: id, name: f.name || f.key.split(/[/:]/u).pop() || f.key, ...f.note ? { note: f.note } : {}, order: i, state, workers: here.length, unread: 0 };
  });
  return { id: m.deviceId, name: m.name, online: m.online, repos, characters, ...(m.scene ? { scene: m.scene } : {}) };
}

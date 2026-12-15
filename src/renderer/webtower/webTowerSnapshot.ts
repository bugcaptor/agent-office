// src/renderer/webtower/webTowerSnapshot.ts
//
// 웹 상태판 데이터 → 타워 스냅샷(순수). 층은 `/api/repos` 요약(Rust `repo_routes::summarize` — 앱 `towerSnapshot`과 같은
// 상태 기준)을, 캐릭터는 `/api/state`의 캐릭터(외형 `appearance`, 세션 저장소 `repo`, 에이전트 CLI `liveCli`, 턴·권한 요청)를
// 쓴다. 다른 머신 캐릭터(`remote`, `기기:캐릭터`)와 머신 목록(`machines[].floors` = 그 머신 등록부 층, `machines[].scene` = 그
// 머신 풍경)은 옆 건물이 된다. 이 머신 풍경(`/api/state`의 `scene`)은 `WebTowerState.scene` → `TowerHandle.setScene`.
import type { AgentProfile } from "../office/types";
import type { TowerFloorState } from "../office/tower/towerLayout";
import type { TowerBuilding, TowerCharacter, TowerRepo } from "../office/tower/towerTypes";

/** `/api/state` 캐릭터에서 타워가 보는 칸. */
export interface WebChar {
  agentId: string;
  name: string;
  role?: string;
  remote?: boolean;
  machine?: { id: string; name?: string; online?: boolean } | null;
  session?: { state?: string } | null;
  turn?: { phase?: string } | null;
  asks?: readonly unknown[] | null;
  /** 터미널에 지금 도는 에이전트 CLI(없으면 null). 키가 없으면 옛 앱 — 세션이 도는 동안으로 본다. */
  liveCli?: string | null;
  repo?: { id?: string; key?: string; name?: string; kind?: string } | null;
  appearance?: {
    archetype?: string | null;
    seed?: string | null;
    colors?: unknown;
    spriteUpdatedAt?: number | null;
    minimiUpdatedAt?: number | null;
  } | null;
}

/** `/api/repos` 요약의 저장소 한 줄. */
export interface WebRepoRow {
  id: string;
  key: string;
  name: string;
  /** 폴더 메모(없으면 null). */
  note?: string | null;
  order?: number;
  state?: string;
  workers?: readonly unknown[];
  tasks?: { review?: number } | null;
}

export interface WebMachine {
  id: string;
  name?: string;
  online?: boolean;
  floors?: readonly { id?: string; key: string; name?: string; kind?: string; note?: string }[] | null;
  /** 그 머신 풍경(없으면 옛 앱 — 사무실). */
  scene?: string | null;
}

export interface WebTowerInput {
  repos: readonly WebRepoRow[];
  chars: readonly WebChar[];
  machines: readonly WebMachine[];
}

const STATES: readonly TowerFloorState[] = ["human", "working", "unread", "idle"];

const alive = (c: WebChar) => c.session?.state === "running" || c.session?.state === "starting";

/** 사람 답을 기다린다(웹 상태판 `phaseOf`의 human과 같다: 걸린 권한 요청 또는 턴 단계). */
export function charWaiting(c: WebChar): boolean {
  if (c.session?.state !== "running") return false;
  return (c.asks?.length ?? 0) > 0 || c.turn?.phase === "needs-human";
}

/** 에이전트 CLI가 떠 있다(책상에 앉는다). */
export function charAtWork(c: WebChar): boolean {
  if (c.liveCli !== undefined) return c.liveCli !== null && c.liveCli !== "";
  return alive(c);
}

/** 살아 있는 세션의 저장소 key(홈·세션 없음이면 없다). */
export function charRepoKey(c: WebChar): string | undefined {
  if (!alive(c)) return undefined;
  const r = c.repo;
  return r && r.kind !== "none" && r.key ? r.key : undefined;
}

/** 오피스 프로필(같은 생성 코드가 `seed`·`archetype`·`colors`로 그리고, 올린 시트·미니미 판이 바뀌면 다시 만든다). */
export function charProfile(c: WebChar): AgentProfile {
  const a = c.appearance ?? {};
  return {
    id: c.agentId,
    name: c.name,
    role: c.role ?? "",
    seed: a.seed || c.agentId,
    ...(a.archetype ? { archetype: a.archetype } : {}),
    ...(a.colors ? { colors: a.colors } : {}),
    ...(a.spriteUpdatedAt != null ? { spriteUpdatedAt: a.spriteUpdatedAt } : {}),
    ...(a.minimiUpdatedAt != null ? { minimiUpdatedAt: a.minimiUpdatedAt } : {}),
  };
}

function towerChar(c: WebChar, online = true, repoKey: string | null | undefined = charRepoKey(c)): TowerCharacter {
  return {
    id: c.agentId,
    profile: charProfile(c),
    repoKey: online ? repoKey ?? undefined : undefined,
    atWork: online && charAtWork(c),
    waiting: online && charWaiting(c),
  };
}

export function webTowerRepos(rows: readonly WebRepoRow[]): TowerRepo[] {
  return rows.map((r, i) => ({
    id: r.id,
    key: r.id,
    name: r.name,
    ...(r.note ? { note: r.note } : {}),
    order: r.order ?? i,
    state: STATES.includes(r.state as TowerFloorState) ? (r.state as TowerFloorState) : "idle",
    workers: r.workers?.length ?? 0,
    unread: r.tasks?.review ?? 0,
  }));
}

/** 연동 머신 → 옆 건물(앱 `towerSnapshot.remoteBuilding`과 같은 기준: 답 대기 > 일함 > 쉼, 끊긴 머신은 아무도 일하지 않는다). */
export function webBuilding(m: WebMachine, chars: readonly WebChar[]): TowerBuilding {
  const online = m.online !== false;
  const floors: NonNullable<WebMachine["floors"]> = m.floors
    ?? [...new Map(chars.filter((c) => c.machine?.id === m.id && c.repo?.key && c.repo.kind !== "none").map((c) => [c.repo!.key!, { key: c.repo!.key!, name: c.repo!.name }])).values()];
  const characters = chars.filter((c) => c.machine?.id === m.id).map((c) => {
    const key = charRepoKey(c);
    const floor = key ? floors.find((f) => f.id && f.id === c.repo?.id) ?? floors.find((f) => f.key === key) : undefined;
    return towerChar(c, online, floor?.id ?? key);
  });
  const repos: TowerRepo[] = floors.map((f, i) => {
    const id = f.id ?? f.key;
    const here = characters.filter((c) => c.atWork && c.repoKey === id);
    const state: TowerFloorState = here.some((c) => c.waiting) ? "human" : here.length ? "working" : "idle";
    return { id, key: id, name: f.name || f.key.split(/[/:]/u).pop() || f.key, ...(f.note ? { note: f.note } : {}), order: i, state, workers: here.length, unread: 0 };
  });
  return { id: m.id, name: m.name || m.id, online, repos, characters, ...(m.scene ? { scene: m.scene } : {}) };
}

export function buildWebTower(input: WebTowerInput): { repos: TowerRepo[]; characters: TowerCharacter[]; buildings: TowerBuilding[] } {
  const local = input.chars.filter((c) => !c.remote && c.agentId !== "office-agent");
  const remote = input.chars.filter((c) => c.remote);
  return {
    repos: webTowerRepos(input.repos),
    characters: local.map((c) => {
      const key = charRepoKey(c);
      const id = key ? c.repo?.id ?? input.repos.find((r) => r.key === key)?.id : undefined;
      return towerChar(c, true, id ?? null);
    }),
    buildings: input.machines.map((m) => webBuilding(m, remote)),
  };
}

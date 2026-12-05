// src/shared/types/repoRegistry.ts
//
// 저장소 등록부(Rust `repo_registry`, `<app_data>/repos.json`). 이 머신에서 일하는 저장소 목록이고 캐릭터와 상관없다.
// 업무는 `WorkRepo.key`로 등록부 항목을 가리킨다. 머신 사이에서는 원격 주소(key)로 맞춘다.

/** `remote`: 원격이 있는 git 저장소, `local`: 원격 없는 git 저장소, `folder`: git이 아닌 폴더(이주에서만 생긴다). */
export type RepoKind = "remote" | "local" | "folder";

/** 등록부 항목 하나(Rust `RepoEntry`). */
export interface RepoEntry {
  /** `r-xxxxxxxx`, 이 머신 안에서만 쓰는 id. */
  id: string;
  /** `link/repos.rs` RepoId.key: 원격 정규형(`github.com/acme/app`), `local:<machineId>:<최상위>`, `folder:<machineId>:<경로>`. */
  key: string;
  /** 층 간판·목록 이름. */
  name: string;
  /** 이 머신의 저장소 최상위 경로. */
  path: string;
  /** 원격 주소 정규형(`remote`만). */
  remoteUrl?: string;
  kind: RepoKind;
  /** 타워 층 순서. 작은 값이 아래층, 새 항목은 맨 위. */
  order: number;
  lastUsedAt?: number;
}

/** 저장소 상세 중 스토어에 없는 칸(Rust `repo_routes::detail_extra`, 웹 `/api/repos/:id`와 같은 모양). */
export interface RepoDetailExtra {
  memo: {
    enabled: boolean;
    available: boolean;
    entries: { id: string; title: string; summary?: string; updatedAt?: number; updatedBy?: string }[];
    context?: { updatedAt?: number; updatedBy?: string } | null;
  };
  scripts: { enabled: number; total: number };
  sessions: { agentId: string; name: string; sessionId: string; startedAt?: number; modifiedAt: number; cwd: string }[];
  /** git 저장소가 아니면 null. */
  git: {
    branch?: string | null;
    ahead?: number;
    behind?: number;
    timedOut?: boolean;
    changes: { path: string; status: string; xy?: string }[];
    changeCount: number;
    truncated: boolean;
    commits: { hash: string; subject: string; author: string; date: string }[];
  } | null;
}

/** 첫 실행 이주(캐릭터 작업 폴더 → 등록부, 업무 저장소·담당 정리)의 요약(Rust `migrate::Summary`). */
export interface RepoMigrationSummary {
  reposAdded: number;
  characters: number;
  missingFolders: number;
  itemsRepoFilled: number;
  itemsUnassigned: number;
  assigneesKept: number;
}

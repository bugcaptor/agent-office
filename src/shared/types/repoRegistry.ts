// src/shared/types/repoRegistry.ts
//
// 저장소 등록부(Rust `repo_registry`, `<app_data>/repos.json`). 이 머신에서 일하는 저장소 목록이고 캐릭터와 상관없다.
// 업무는 `WorkRepo.repoId`로 등록부 항목을 가리킨다. 머신 사이에서는 원격 주소(key)로 맞춘다.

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
  /** 이 저장소 업무의 워크트리 기본값(true 워크트리·false 저장소에서 바로). 없으면 설정 `workWorktreeDefault`를 따른다. */
  worktree?: boolean;
  /** 같은 key가 있는 다른 체크아웃을 기본값으로 쓴다. */
  alternate?: boolean;
  /**
   * 이 폴더(체크아웃)에만 붙는 짧은 한 줄 메모(이모지 가능). 저장소를 보이는 곳마다 이름 옆에 붙는다. 같은 원격의 다른 클론과
   * 나누지 않는다(원격 단위로 나누는 저장소 메모 `repoMemo`와 다르다).
   */
  note?: string;
  /** 등록한 폴더가 지금 이 머신에 없다(지웠거나 옮겼거나 디스크를 뗐다). 저장하지 않고 목록을 읽을 때마다 Rust가 붙인다. */
  folderMissing?: boolean;
}

/** 폴더 메모 최대 글자 수(Rust `repo_registry::MAX_NOTE_CHARS`). */
export const REPO_NOTE_MAX = 120;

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

/**
 * 업무 워크트리 상태(Rust `repo_registry::worktrees::WorktreeState`). `removable`·`missing`만 자동 정리 대상이고,
 * `task-open`·`recent`는 사람이 저장소 탭에서 지울 수 있다. `in-use`·`dirty`·`unmerged`는 지우지 않는다.
 */
export type RepoWorktreeState = "removable" | "missing" | "in-use" | "dirty" | "unmerged" | "task-open" | "recent";

/** 저장소의 업무 워크트리 하나(`<저장소>/.worktrees/<id>`). */
export interface RepoWorktree {
  /** 폴더 이름(업무 id, 업무 없는 저장소로 시작은 `r-…`). */
  id: string;
  path: string;
  branch?: string | null;
  state: RepoWorktreeState;
  /** 기본 브랜치에 없는 커밋 수. */
  ahead: number;
  /** 커밋하지 않은 변경이 있다(`state`가 쓰는 중 등 다른 것이어도). */
  dirty: boolean;
  /** 사람 정리로 지울 수 있다. */
  removableByHand: boolean;
  task?: { id: string; title: string; status: import("./workPanels").WorkStatus };
}

/** 세션이 떠나려는 워크트리에 남은 작업(`worktree_leaving_work`). */
export interface WorktreeWork {
  /** 저장소 폴더. */
  root: string;
  /** 워크트리 폴더. */
  path: string;
  /** 워크트리 폴더 이름. */
  id: string;
  branch?: string | null;
  /** 기본 브랜치에 없는 커밋 수. */
  ahead: number;
  /** 커밋하지 않은 변경이 있다. */
  dirty: boolean;
}

/** 워크트리 정리 결과. */
export interface RepoWorktreeCleanResult {
  removed: string[];
  failed: { id: string; error: string }[];
  remaining: RepoWorktree[];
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

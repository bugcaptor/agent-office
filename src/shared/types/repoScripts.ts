// src/shared/types/repoScripts.ts
//
// 저장소 스크립트(Rust `repo_scripts`). 저장소마다 미리 정해 둔 기계적인 셸 스크립트를 캐릭터 단위로 돌린다.
// 만든 직후·고친 직후엔 비활성이고, 사람이 앱에서 켜야(`repoScriptsSetEnabled`) 웹·앱에서 돌릴 수 있다.

/** 스크립트 하나(Rust `ScriptView`). */
export interface RepoScript {
  id: string;
  label: string;
  script: string;
  note?: string;
  /** 만든·고친 이(`human` 또는 `캐릭터@머신`). */
  by: string;
  updatedAt: number;
  enabled: boolean;
}

export type RepoScriptRunStatus = "running" | "ok" | "failed" | "stopped" | "timeout";

/** 실행 하나(Rust `RunView`). 실행 중이면 `output`은 꼬리만. */
export interface RepoScriptRun {
  id: string;
  agentId: string;
  agentName: string;
  repoKey: string;
  root: string;
  scriptId: string;
  label: string;
  script: string;
  origin: "app" | "web";
  startedAt: number;
  endedAt?: number;
  exit?: number;
  status: RepoScriptRunStatus;
  output: string;
  lines: number;
  dropped: number;
}

/** 캐릭터 하나의 저장소 스크립트 화면(Rust `View`). */
export interface RepoScriptsView {
  agentId: string;
  repo: { key: string; name: string; kind: "remote" | "local" | "none" };
  /** 저장소 최상위(실행 폴더). 저장소가 아니면 없다. */
  root?: string;
  scripts: RepoScript[];
  /** 이 클론의 실행들(최신이 뒤). */
  runs: RepoScriptRun[];
  timeoutSec: number;
}

/** 실행 결과: 시작했으면 `run`, 같은 클론에서 작업 중인 캐릭터가 있으면 `busy`(한 번 더 확인 후 `force`). */
export interface RepoScriptStarted {
  run?: RepoScriptRun;
  busy?: string[];
}

export interface RepoScriptEdit {
  label?: string;
  script?: string;
  note?: string;
}

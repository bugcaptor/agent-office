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
  /** 제한 시간(분, 1~60). 없으면 기본(10분). */
  timeoutMin?: number;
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
  timeoutSec: number;
  /** 정상 종료가 아닐 때 본 저장소 상태(`merge`·`rebase`·`cherry-pick`·`revert`·`bisect`·`index-lock`·`detached`·`conflicts:N`·`dirty:N`·`ahead:N`·`behind:N`). */
  repoState?: string[];
  /** 사람이 부탁한 실패 설명. */
  explanation?: RepoScriptExplanation;
  /** 캐릭터에게 맡긴 시각. */
  handedOffAt?: number;
}

export interface RepoScriptExplanation {
  state: "pending" | "done" | "failed";
  text?: string;
  /** 답한 곳(`claude`·`codex`·`openrouter` …). */
  source?: string;
  error?: string;
}

/** 실패 설명에 고를 수 있는 곳(요약기 provider). 빈 문자열이면 요약기 설정을 따른다. */
export const REPO_SCRIPT_EXPLAIN_PROVIDERS = ["", "claude", "codex", "gemini", "opencode", "agy", "openrouter"] as const;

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
  /** 0이면 기본값으로. */
  timeoutMin?: number;
}

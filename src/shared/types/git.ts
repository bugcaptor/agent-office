// src/shared/types/git.ts
//
// Domain slice: workdir file browsing (이슈 #11) and git status/diff/history
// (이슈 #11, #54). See src/shared/types.ts for the frozen-contract overview.

/** 작업 폴더 보기(이슈 #11)의 파일 목록 항목. `relPath`가 목록/열기의 키. */
export interface WorkdirFileEntry {
  /** root 기준 상대 경로(POSIX 구분자). */
  relPath: string;
  /** 표시·퍼지 매칭용 파일명(경로 마지막 세그먼트). */
  name: string;
}

/** `workdir_list_files` 응답. `truncated`면 상한(5000)을 넘어 일부만 담겼다. */
export interface WorkdirListResult {
  files: WorkdirFileEntry[];
  truncated: boolean;
}

/** `workdir_search_files`(이슈 #67) 응답. 목록이 5000개 상한에 걸려 검색어
 * 대상 파일이 애초에 안 잡혔을 때, Everything 백엔드로 다시 검색한 결과.
 * `usedIndex`가 false면 Everything을 쓰지 않았거나(Walker 백엔드/빈 쿼리)
 * es.exe가 실패해 폴백했다는 뜻 — 이때 `files`는 항상 빈 배열이고, 호출부는
 * 기존 클라이언트 fuzzy 필터로 되돌아가야 한다. */
export interface WorkdirSearchResult {
  files: WorkdirFileEntry[];
  truncated: boolean;
  usedIndex: boolean;
}

/** 파일 하나의 git 상태. `status`는 표시용 단일 문자(M/A/D/R/U/? 등),
 * `xy`는 porcelain v2 원문 2글자(스테이지 X + 워킹트리 Y, 툴팁용). */
export interface GitFileStatus {
  /** 저장소 루트 기준 상대 경로(POSIX 구분자). */
  path: string;
  status: string;
  xy: string;
}

/** `workdir_git_status` 응답. 저장소가 아니거나(isRepo=false) 타임아웃
 * (timedOut=true)·사용자 취소(canceled=true)면 entries는 비고 프런트는 뱃지를
 * 조용히 생략한다(취소는 "다시 시도" 안내를 함께 띄운다).
 * 미추적 파일은 폴더로 접히지 않고 파일 단위로 온다(`-uall`, 이슈 #70). */
export interface GitStatusResult {
  isRepo: boolean;
  /** 현재 브랜치명(detached HEAD면 null). */
  branch: string | null;
  ahead: number;
  behind: number;
  entries: GitFileStatus[];
  timedOut: boolean;
  /** 사용자가 `workdirGitCancel`로 조회를 끊었는지(에러가 아닌 정상 상태). */
  canceled: boolean;
  /** 엔트리가 5000개 상한에 걸려 일부만 담겼는지(이슈 #70). */
  truncated: boolean;
}

/** `workdir_git_branch` 응답. 라벨 표면("프로젝트 (브랜치) · 목표")이 브랜치를
 * 덧붙일지 정하는 데만 쓰는 최소 결과다. 비저장소·git 부재·타임아웃은 전부
 * `isRepo=false`로 뭉뚱그린다(호출부가 할 일이 "브랜치 생략"으로 같다).
 * detached HEAD만 `isRepo=true` + `branch=null`. */
export interface GitBranchResult {
  isRepo: boolean;
  /** 현재 브랜치명(detached HEAD/비저장소면 null). */
  branch: string | null;
  /** 추적 브랜치(보통 `origin/<브랜치>`) 대비 앞섬·뒤처짐. `withUpstream`으로 물었을
   * 때만 키가 있고, 추적 브랜치가 없으면 null. 마지막 fetch 기준이다(조회가 fetch하지 않는다). */
  upstream?: GitUpstream | null;
  /** 기본 브랜치(보통 로컬 `main`) 대비 병합 안 된 커밋. `withBase`로 물었을 때만 키가 있고, 기본 브랜치를 모르거나 지금
   * 브랜치가 기본 브랜치 자신이면 null. */
  base?: GitBase | null;
}

/** 지금 브랜치가 기본 브랜치에 아직 들이지 않은 커밋. */
export interface GitBase {
  /** 기본 브랜치 이름(예 `main`). */
  name: string;
  /** 기본 브랜치에 없는 내 커밋 수(0이면 모두 들어갔다). */
  ahead: number;
}

/** 현재 브랜치와 추적 브랜치의 커밋 차이. */
export interface GitUpstream {
  /** 추적 브랜치 이름(예 `origin/main`). */
  name: string;
  /** 추적 브랜치에 없는 내 커밋 수. */
  ahead: number;
  /** 내게 없는 추적 브랜치 커밋 수. */
  behind: number;
}

/** `workdir_diff_file`의 diff 관점(이슈 #11 후속).
 * - `worktreeVsIndex`: 미스테이지 변경(워킹트리↔인덱스)
 * - `indexVsHead`: 스테이지된 변경(인덱스↔HEAD)
 * - `worktreeVsHead`: 전체 변경 합본(워킹트리↔HEAD) — 기본
 * - `untracked`: 미추적 파일을 새 파일로(`git diff --no-index`) */
export type GitDiffMode = "worktreeVsIndex" | "indexVsHead" | "worktreeVsHead" | "untracked";

/** `workdir_diff_file`/`workdir_diff_commit` 응답. `diff`가 빈 문자열이면 변경
 * 없음. `binary`면 텍스트 diff 불가, `truncated`면 상한(1MiB·5000줄)에 걸려
 * 잘렸고, `timedOut`이면 조회가 시간 초과(백스톱)됐으며, `canceled`면 사용자가
 * 조회를 취소했다(새 opId로 재시도 가능). */
export interface GitDiffResult {
  diff: string;
  binary: boolean;
  truncated: boolean;
  timedOut: boolean;
  canceled: boolean;
}

/** 파일 히스토리 커밋 1건. `hash`는 full 40-hex, `shortHash`는 축약. */
export interface GitCommitEntry {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  subject: string;
}

/** `workdir_file_history`/`workdir_repo_log` 응답. `hasMore`면 요청 limit을 다
 * 채워 더 있을 수 있다. `canceled`면 사용자가 조회를 취소했다(재시도 가능). */
export interface GitFileHistoryResult {
  commits: GitCommitEntry[];
  hasMore: boolean;
  timedOut: boolean;
  canceled: boolean;
}

/** 한 커밋이 바꾼 파일 1건(이슈 #54). `path`는 root 기준 상대경로(rename이면 새
 * 경로), `status`는 표시용 단일 문자(M/A/D/R/C/T 등). */
export interface GitCommitFileEntry {
  path: string;
  status: string;
}

/** `workdir_commit_files` 응답. `hasMore`면 이 페이지 뒤로 파일이 더 남았다.
 * `canceled`면 사용자가 조회를 취소했다(재시도 가능). */
export interface GitCommitFilesResult {
  files: GitCommitFileEntry[];
  hasMore: boolean;
  timedOut: boolean;
  canceled: boolean;
}

// src/shared/types/repoMemo.ts
//
// 저장소 공유 메모 창(`repo_memo_*` 커맨드). Rust `repo_memo::screen`과 같은 모양이다. 웹 상태판
// (`/api/memos`·`/api/memo`)도 같은 계약을 쓰되 본문 HTML(`html`)을 더 싣는다.

/** 저장소 이름. `remote`: 원격 정규형 key, `local`: `local:<machineId>:<최상위>`(그 머신 안에서만), `none`: git이 아니다. */
export interface RepoRef {
  /** 등록부에 있는 로컬 체크아웃의 id. */
  id?: string;
  key: string;
  name: string;
  kind: "remote" | "local" | "none";
  /** 등록부 폴더 메모(`RepoEntry.note`). 업무 보드의 `repoRef`에 실려 온다. */
  note?: string;
}

export interface RepoMemoStatus {
  /** 이 머신 설정(`repoMemoEnabled`). 꺼져 있으면 보기만 한다. */
  enabled: boolean;
  /** 연동 클라이언트: 호스트 사본을 읽고 쓰기는 호스트로 올린다. */
  client: boolean;
  /** 클라이언트일 때 지금 호스트에 붙어 있는지(호스트·단독은 늘 true). */
  online: boolean;
}

/** 목록 한 줄: 메모가 있는 저장소 + 지금 캐릭터들이 쓰는 저장소(항목 0개). */
export interface RepoMemoRow {
  key: string;
  name: string;
  kind: "remote" | "local";
  entries: number;
  contextUpdatedAt: string | null;
  /** 이 저장소에서 일하는 캐릭터 이름(이 머신·붙은 머신). */
  characters: string[];
}

export interface RepoMemoOverview extends RepoMemoStatus {
  repos: RepoMemoRow[];
}

export interface RepoMemoEntry {
  id: string;
  title: string;
  summary: string;
  /** RFC3339. */
  updatedAt: string;
  /** `캐릭터@머신`(사람이면 `human@머신`). */
  updatedBy: string;
  body: string;
  /** 판 지문 — 편집을 열 때 기억해 저장할 때 `base`로 보낸다. */
  rev: string;
}

export interface RepoMemoContext {
  text: string;
  updatedAt: string;
  updatedBy: string;
  rev: string;
}

/** 저장소 하나의 메모. 쓴 적이 없으면 빈 채로 온다. 항목은 최근 고친 것부터. */
export interface RepoMemo extends RepoMemoStatus {
  key: string;
  name: string;
  kind: string;
  context: RepoMemoContext | null;
  entries: RepoMemoEntry[];
  /** 전체 지문(바뀌었는지 보기). */
  rev: string;
}

export type RepoMemoOp =
  | { op: "add"; id: string; title: string; summary: string; body: string }
  | { op: "edit"; id: string; title?: string; summary?: string; body?: string }
  | { op: "delete"; id: string }
  | { op: "context-set"; text: string }
  | { op: "context-append"; text: string };

/** 쓰기 하나. `base`는 편집기가 본 판(컨텍스트가 없었으면 ""), 다르면 `repo-memo-conflict`. `force`면 덮어쓴다. */
export type RepoMemoWrite = RepoMemoOp & {
  key: string;
  name: string;
  kind: string;
  base?: string;
  force?: boolean;
};

export interface RepoMemoWritten {
  /** 바뀐 항목 id(컨텍스트면 `context`). */
  id: string;
  /** 호스트로 올릴 쓰기로 쌓았다(연동 클라이언트). */
  queued: boolean;
  /** 쌓을 때 호스트에 붙어 있었다. */
  online: boolean;
}

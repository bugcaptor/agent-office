// src/renderer/workpanels/startDialogModel.ts
//
// 시작 창(`StartDialog.tsx`)의 순수 규칙. 스토어·IPC를 부르지 않는다.
// - 후보 줄(`startRows`): 추천을 맨 위에, 그다음 쉬는 캐릭터, 일하는 캐릭터, 다른 머신 캐릭터 순. 같은 저장소에서 일하는지 표시.
// - 처음 고를 캐릭터(`initialPick`): 추천이 막히지 않았으면 추천, 아니면 막히지 않은 쉬는 후보.
// - 재시작 표시(`sessionNote`): 고른 캐릭터의 지금 세션(`inspectWorkSendTarget`)으로 새로 여는지·그대로 보내는지·재시작하는지.

/** 시작 창을 여는 진입점. work: 업무 보내기, plan: 플랜 ▶(진행자), schedule·queue: 켤 때 담당, repo: 저장소로 시작,
 * terminal: 저장소(워크트리) 폴더에서 고른 캐릭터의 터미널만 열기(›_). */
export type StartMode = "work" | "plan" | "schedule" | "queue" | "repo" | "terminal";

/** 후보의 지금 상태. starting은 세션을 여는 중, busy는 다른 보내기·자동 진행에 붙잡혀 있음, offline은 끊긴 머신. */
export type StartState = "idle" | "working" | "waiting" | "starting" | "busy" | "offline";

export interface StartRowInput {
  id: string;
  name: string;
  /** 다른 머신 캐릭터면 그 머신 이름. */
  machine?: string;
  state: StartState;
  /** 지금 세션의 저장소 key. 세션이 홈에서 떴으면 "~", 세션이 없으면 undefined. */
  sessionRepoKey?: string;
  /** 이 캐릭터로 시작할 수 없는 이유 코드(보내기 오류·자동 진행 차단 코드). */
  blocked?: string;
}

export interface StartRow extends StartRowInput {
  recommended: boolean;
  /** 같은 저장소에서 지금 세션을 띄워 둠(동시 작업 경고 대상, CLI `concurrentWorkers`와 같은 기준). */
  sameRepo: boolean;
}

const STATE_RANK: Record<StartState, number> = { idle: 0, waiting: 1, working: 1, starting: 2, busy: 2, offline: 3 };

/** 후보 줄. 추천 → 이 머신의 쉬는 캐릭터 → 이 머신의 나머지 → 다른 머신 캐릭터(같은 무리 안에서는 들어온 순서). */
export function startRows(input: readonly StartRowInput[], options: { recommended?: string; repoKey?: string }): StartRow[] {
  const rank = (row: StartRowInput) => (row.id === options.recommended ? -1 : (row.machine ? 10 : 0) + STATE_RANK[row.state]);
  return input
    .map((row, index) => ({ row, index }))
    .sort((a, b) => rank(a.row) - rank(b.row) || a.index - b.index)
    .map(({ row }) => ({
      ...row,
      recommended: row.id === options.recommended,
      sameRepo: !!options.repoKey && row.sessionRepoKey === options.repoKey,
    }));
}

/** 명시적으로 고른 값은 보존한다. 바쁜 캐릭터는 자동으로 고르지 않는다. */
export function initialPick(rows: readonly StartRow[], previous?: string): string | undefined {
  const usable = rows.filter((row) => !row.blocked);
  if (previous && usable.some((row) => row.id === previous)) return previous;
  return usable.find((row) => row.recommended)?.id ?? usable.find((row) => row.state === "idle")?.id;
}

/** 같은 저장소에서 지금 일하는 다른 캐릭터 이름(고른 캐릭터 빼고). */
export function concurrentNames(rows: readonly StartRow[], picked: string | undefined): string[] {
  return rows.filter((row) => row.sameRepo && row.id !== picked).map((row) => row.name);
}

/** 고른 캐릭터의 세션 처리 안내. */
export type SessionNote =
  /** 세션이 없다: 그 폴더에서 새로 연다. */
  | "new"
  /** 같은 폴더의 셸 프롬프트: 지금 세션에 보낸다. */
  | "send"
  /** 같은 폴더의 세션이 이미 있다: 그대로 두고 터미널만 연다(저장소로 시작, 첫 지시 없음). */
  | "keep"
  /** 세션이 다른 폴더에서 떴다: 끝내고 그 폴더에서 새로 시작. */
  | "restart-move"
  /** 같은 폴더지만 CLI가 떠 있거나 쓰던 세션이다: 새 세션으로 바꾼다. */
  | "restart";

/** `inspectWorkSendTarget` 결과로 시작할 때 세션을 어떻게 할지(`workSendStore.sessionFor`와 같은 판정). */
export function sessionNote(target: { sessionId?: string; restartRequired: boolean; cwdMismatch?: boolean }, options: { keepRunning?: boolean } = {}): SessionNote {
  if (!target.sessionId) return "new";
  if (options.keepRunning && !target.cwdMismatch) return "keep";
  if (!target.restartRequired) return "send";
  return target.cwdMismatch ? "restart-move" : "restart";
}

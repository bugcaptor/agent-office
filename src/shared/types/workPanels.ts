/** 업무 패널의 영속 계약. Rust types.rs 미러. */
import type { UsageWindowKind } from "./usage";
export interface WorkAgent {
  cli: "claude" | "codex" | "agy" | "kilo" | "pi";
  model?: string;
  effort?: string;
}
export type WorkStatus = "todo" | "in_progress" | "review" | "done";
/**
 * 업무의 저장소. `key` 또는 `url`은 저장소의 주소이고, `repoId`는 이 머신에서 고른 체크아웃이다.
 * `none: true`이면 홈에서 일한다.
 */
export interface WorkRepo {
  url?: string;
  key?: string;
  repoId?: string;
  none?: true;
  /** 저장소 최상위에서 들어갈 하위 폴더. */
  subpath?: string;
  /** 이 브랜치에서 일한다(없으면 만든다). 워크트리가 아니면 클론이 깨끗할 때만 바꾼다. */
  branch?: string;
  /** 업무마다 따로 워크트리를 만들어 그 안에서 일한다. */
  worktree?: boolean;
}
/** 호스트에서 받은 업무의 표시. id는 호스트 보드의 id와 같다. */
export interface WorkReceived {
  hostName: string;
  /** 그 머신에서 정한 작업 폴더. */
  cwd: string;
  receivedAt: number;
}
export interface WorkItem {
  id: string;
  /** 빈 문자열이면 표시 제목은 본문 앞부분에서 만든다. */
  title: string;
  body: string;
  /**
   * 지금(끝났으면 마지막으로) 맡은 캐릭터. 업무에는 담당 칸이 없고 시작할 때(`workSendStore.startWork`: 보내기·플랜 ▶·
   * 예약/큐 회차·저장소로 시작) 기록한다. 켜진 예약·큐의 담당은 `schedule.agentId`·`queue.agentId`다.
   */
  assigneeAgentId?: string;
  /** 지난 담당. 시작할 때 함께 기록하고, 담당이 풀릴 때(저장소 분리 이주 등) 옮겨 둔다. */
  lastAssigneeAgentId?: string;
  agent?: WorkAgent;
  status: WorkStatus;
  order: number;
  sessionIds: string[];
  lastError?: string;
  /** 선행 업무 id. 모두 완료돼야 보낼 수 있다. 비면 생략한다. */
  dependsOn?: string[];
  /** 플랜 루트(플랜 메모 전용). 자동 진행은 이 업무를 실행하지 않는다. 아니면 생략한다. */
  plan?: boolean;
  /** 자동 진행 단계별 한도. 생략한 값은 실행 중인 플랜 루트에서 상속한다. */
  maxFollowUps?: number;
  permissionWaitMinutes?: number;
  /** 자동 진행 상태. 이 업무를 루트로 시작했을 때만 있다. */
  autoRun?: AutoRun;
  /** 예약. 반복 예약이면 이 업무는 템플릿이고 회차마다 복제본을 실행한다. 렌더러가 소유한다. */
  schedule?: WorkSchedule;
  /** 반복 예약 회차로 복제된 업무면 원본 템플릿 id. */
  scheduledFrom?: string;
  /**
   * 일할 저장소. 업무는 저장소를 든다(`{none:true}` = 저장소 없음(홈)을 명시). 플랜 단계·큐 요청은 비워 두면 플랜 루트·
   * 큐 루트의 것을 따른다(`workStart.inheritedRepo`). 다른 머신 캐릭터에게 맡기면 그 머신이 같은 원격 주소의 클론을 가져야 한다.
   */
  repo?: WorkRepo;
  /** 클라이언트: 호스트에서 받은 업무. 로컬 보드에 따로 보이고 진행 상태는 호스트로 올라간다. */
  received?: WorkReceived;
  /** 작업 큐 루트. 본문은 상시 지시이고 담당 캐릭터가 하위 요청을 들어온 순서대로 하나씩 처리한다. 렌더러가 소유한다. */
  queue?: WorkQueue;
  /** 작업 큐 요청(`office-task add --queue`)이면 그 큐 루트 id. */
  queueRoot?: string;
  /** 작업 큐 요청을 넣은 쪽. */
  requester?: WorkRequester;
  /** 작업 큐 요청의 시도 횟수(1부터, 최대 `MAX_QUEUE_ATTEMPTS`). */
  attempt?: number;
  /** 다시 넣은 요청이면 앞 시도의 업무 id(`--retry-of`). */
  retryOf?: string;
  createdAt: number;
  updatedAt: number;
}
/**
 * 작업 큐 루트의 상태. 사람이 앱에서만 켠다(예약 켜기와 같은 모델). CLI·수신함·외부 편집·원격 보드가
 * 루트의 본문·담당·CLI·저장소를 바꾸면 꺼진다. 외부가 이 값 자체를 바꾸면 무시한다.
 */
export interface WorkQueue {
  enabled: boolean;
  /** 켤 때 정한 담당(이 머신 캐릭터). 켜져 있는 동안 요청을 이 캐릭터가 처리한다. 끄면 지운다. */
  agentId?: string;
  /** 재시도 한도를 넘겨 받지 않은 요청(최근 것이 뒤, 최대 20개). 사람에게 알린다. */
  rejections?: WorkQueueRejection[];
  /** 지금 처리 중인 요청(`queueRunner.ts`). 앱을 다시 켜면 이 요청을 한 번 다시 실행한다. */
  current?: WorkQueueRun;
  /** 실패한 요청(최근 것이 뒤, 최대 20개). 의뢰한 쪽에 보낼 실패 보고이고, 보냈으면 `delivered`. */
  failures?: WorkQueueFailure[];
  /** 완료한 요청(최근 것이 뒤, 최대 20개). 의뢰한 쪽에 보낼 완료 보고(작업자 보고 전문)이고, 보냈으면 `delivered`. */
  completions?: WorkQueueCompletion[];
  /** false면 사용량이 모자라도 기다리지 않는다. 없으면 켜짐(자동 진행 `usageGuard`와 같다). 앱과 `office-task edit --usage-guard`가 바꾸고, 바꿔도 큐는 켜진 채다. */
  usageGuard?: boolean;
  /**
   * 사용량 대기의 한계선(%, 50–100). 다음 요청까지 더해 이 사용률을 넘길 것 같으면 기다린다. `session`은 5시간 창
   * (모델별 5시간 포함), `weekly`는 주간 창(모델별 주간·월간 포함)이다. 없는 쪽은 95. 앱과 `office-task edit --usage-limit-5h|--usage-limit-week`가 바꾼다.
   */
  usageLimits?: WorkQueueUsageLimits;
  /**
   * 요청 하나의 처리 시간 제한. 보낸 시각부터 센다(앱 재시작으로 다시 실행하면 새로 센다). 마감 `handoffMinutes`분 전
   * (기본 10, 제한의 절반을 넘지 않는다)에 작업자 터미널로 인계 지시를 넣고, 마감이 지나면 세션을 끊고 실패(`time-limit`)로 처리한다.
   * 없으면 제한 없음. 앱과 `office-task edit --time-limit|--handoff-before`가 바꾼다.
   */
  timeLimit?: WorkQueueTimeLimit;
  /** 사용량 대기: 다음 요청을 보내면 담당 CLI 구독 한도를 넘길 것 같아 기다리는 중이다(`queueRunner.ts`). */
  usageWait?: WorkQueueUsageWait;
}
/** 작업 큐 요청의 처리 시간 제한(분). */
export interface WorkQueueTimeLimit { minutes: number; handoffMinutes?: number }
/** 작업 큐 사용량 대기의 창 종류별 한계선(%). */
export interface WorkQueueUsageLimits { session?: number; weekly?: number }
/** 작업 큐의 사용량 대기. 자동 진행 대기(`AutoRunUsageWait`)의 막는 창 필드와 같다. 판단자가 없어 `stage`는 늘 다음 요청이다. */
export type WorkQueueUsageWait = Omit<AutoRunUsageWait, "stage" | "remote">;
/** 큐가 처리 중인 요청 하나. */
export interface WorkQueueRun {
  taskId: string;
  /** 보낸 캐릭터(루트 담당). 중간에 담당이 바뀌어도 이 캐릭터의 세션을 본다. */
  agentId: string;
  /** 이 시도를 보낸 시각. 이 뒤에 쓰인 보고만 판정에 쓴다. */
  startedAt: number;
  /** 마지막으로 프롬프트(요청·후속 지시)를 넣은 시각. 그 전에 끝난 턴의 늦은 신호는 판정하지 않는다. */
  sentAt: number;
  /** "보고를 남겨라" 후속 지시를 보냈다(한 번만). */
  nudged?: boolean;
  /** 앱 재시작 뒤 다시 실행한 시도다. 또 끊기면 실패로 처리한다. */
  rerun?: boolean;
  /** 보낼 때 담당 캐릭터의 누적 비용 표시. 완료하면 차이를 사용량 예측 표본으로 남긴다. */
  costMark?: { epoch: number; cost: number; at: number };
  /** 처리 시간 마감이 다가와 인계 지시를 넣은 시각(넣지 못했어도 다시 넣지 않는다). */
  handoffAt?: number;
}
/**
 * 실패 판정 이유.
 * - reported-failed: 작업자가 `status: failed`(또는 done이 아닌 상태)로 보고했다.
 * - no-report: 후속 지시 뒤에도 보고 없이 턴이 끝났다(후속 지시를 보내지 못한 경우 포함).
 * - permission-timeout: 권한 승인·질문을 `permissionWaitMinutes`보다 오래 기다려 세션을 끊었다.
 * - session-ended: 처리 중 세션이 끝났다.
 * - send-failed: 요청을 보내지 못했다(`detail`에 보내기 오류 코드).
 * - app-restarted: 재시작 뒤 다시 실행한 시도도 재시작으로 끊겼다.
 * - time-limit: 처리 시간 제한(`queue.timeLimit`)을 넘겨 세션을 끊었다. 인계 지시 뒤 남긴 보고가 있으면 `report`에 싣는다.
 */
export type WorkQueueFailReason = "reported-failed" | "no-report" | "permission-timeout" | "session-ended" | "send-failed" | "app-restarted" | "time-limit";
/** 큐 요청 하나의 실패 보고. 의뢰한 쪽 세션(사람이면 앱 알림)에 보낼 내용이다. */
export interface WorkQueueFailure {
  at: number;
  taskId: string;
  title: string;
  reason: WorkQueueFailReason;
  /** 작업자가 쓴 이유(`reason:` 줄, 없으면 보고 전문)나 보내기 오류 코드. */
  detail?: string;
  /** 작업자가 실패로 보고했으면 그 보고 전문(길면 자른다). 의뢰한 쪽에 보낼 실패 보고에 싣는다. */
  report?: string;
  requester: WorkRequester;
  attempt: number;
  /** 의뢰한 쪽에 전달했다. */
  delivered?: boolean;
}
/** 큐 요청 하나의 완료 보고. 실패 보고처럼 의뢰한 쪽 세션(사람이면 앱 알림)에 보낸다. */
export interface WorkQueueCompletion {
  at: number;
  taskId: string;
  title: string;
  /** 작업자가 `office-task report`에 남긴 보고 전문(길면 자른다). */
  report: string;
  requester: WorkRequester;
  attempt: number;
  /** 의뢰한 쪽에 전달했다. */
  delivered?: boolean;
}
/** 작업 큐 요청을 넣은 쪽. 캐릭터면 보드 id(이 머신은 캐릭터 id, 다른 머신은 `기기id:캐릭터id`)와 보낸 세션. */
export type WorkRequester =
  | { kind: "agent"; agentId: string; sessionId?: string; /** 표시용 `캐릭터@머신`. */ label?: string }
  | { kind: "human" }
  /** 큐 트리거(Rust `queue_trigger`)가 만든 요청. `label`은 큐 이름. 보고는 사람 쪽(앱 알림)으로 간다. */
  | { kind: "trigger"; label: string };
export interface WorkQueueRejection {
  at: number;
  title: string;
  /** 거절된 시도 횟수(한도 + 1 이상). */
  attempt: number;
  retryOf?: string;
  requester: WorkRequester;
  /** 사람에게 앱 알림을 보냈다(`queueDelivery.ts`). 다시 켜도 또 알리지 않는다. */
  notified?: boolean;
  /** 사람이 알림을 확인했다. */
  seen?: boolean;
}
/** 예약 규칙. 시각은 모두 로컬 시간 기준이다. */
export type WorkScheduleRule =
  /** 한 번. `at`은 epoch ms. 복제하지 않고 그 업무 자체를 실행한다. */
  | { kind: "once"; at: number }
  /** N분마다. */
  | { kind: "interval"; minutes: number }
  /** 매일 `time`(HH:MM). */
  | { kind: "daily"; time: string }
  /** 매주 고른 요일(0=일요일)의 `time`(HH:MM). */
  | { kind: "weekly"; days: number[]; time: string };
/** 예약 회차를 건너뛴 이유. `missed`는 앱이 꺼져 있거나 잠자기 중이라 예정 시각을 놓친 것이다. */
/** `agent-session`은 담당 터미널에 CLI가 떠 있어(쉬는 중이어도) 대화를 끊지 않으려고 건너뛴 것이다. */
export type WorkScheduleSkipReason = "missed" | "previous-open" | "agent-working" | "agent-session" | "blocked" | "failed";
export interface WorkSchedule {
  rule: WorkScheduleRule;
  /** 켜져 있을 때만 실행한다. CLI·수신함·외부 편집이 만들거나 바꾼 예약은 꺼진 채로 둔다. */
  enabled: boolean;
  /** 켤 때 정한 담당(이 머신 캐릭터). 회차를 이 캐릭터가 맡는다(플랜이면 진행자). 끄면 지운다. */
  agentId?: string;
  /** 다음 실행 예정 시각(epoch ms). 켜져 있을 때만 있다. */
  nextAt?: number;
  /** 마지막으로 실행한 회차의 예정 시각. */
  lastRunAt?: number;
  /** 마지막으로 건너뛴 회차. `detail`은 막힌 이유 코드(`work-send-*`·`auto-run-*`)다. */
  lastSkip?: { at: number; reason: WorkScheduleSkipReason; detail?: string };
}
export type AutoRunState = "running" | "paused" | "finished";
export type AutoRunPauseReason =
  | "human-input" | "session-ended" | "send-failed" | "judge-failed" | "followup-limit"
  | "judge-stop" | "task-busy" | "task-changed" | "app-restarted" | "user"
  /** CLI(`ctl autorun pause`)가 멈췄다. 사람이 멈춘 것과 달리 CLI가 다시 이어 갈 수 있다. */
  | "ctl-pause"
  /** CLI가 사람에게 넘겼다(`ctl autorun escalate`). 사람만 이어 간다. */
  | "escalated"
  /** 권한 승인·질문을 너무 오래 기다렸다. */
  | "permission-timeout"
  /** 다음 단계를 맡은 머신이 끊겼다. 다시 붙으면 스스로 이어 간다. */
  | "link-offline"
  /** 구독 사용량이 모자랄 것으로 보여 한도 창 리셋을 기다린다. 때가 되면 스스로 이어 간다. */
  | "usage-wait"
  /** 판단자가 작업자의 별도 작업(백그라운드 명령·CI·다른 에이전트 답·큐 요청)을 기다리기로 했다. 작업자가 먼저 깨어나거나 시각이 되면 스스로 이어 간다. */
  | "job-wait"
  /** 한 태스크에서 기다린 시간이 한도를 넘었다. 터미널에서 답하면 스스로 이어 간다. */
  | "wait-limit";
export type AutoRunLogKind = "start" | "send" | "next" | "followup" | "pause" | "resume" | "finish" | "human-done" | "root-done";
export interface AutoRunLogEntry { at: number; kind: AutoRunLogKind; taskId?: string; text?: string; followUpLimit?: number }
/** 루트 업무 하나의 자동 진행. 렌더러가 소유하고 네이티브는 보존만 한다. */
export interface AutoRun {
  state: AutoRunState;
  /** 진행자: 시작할 때 고른 캐릭터 한 명(다른 머신 캐릭터면 `기기id:캐릭터id`). 모든 단계를 맡는다. 없으면(옛 실행) 루트 담당. */
  runner?: string;
  /** 판단자 claude 세션 uuid. 첫 호출은 --session-id, 이후는 --resume. */
  judgeSessionId: string;
  judgeStarted: boolean;
  /** 마지막으로 유효한 결정을 내린 CLI. 옛 실행의 판단자는 Claude다. */
  judgeCli?: JudgeCli;
  /** 판단자에게 마지막으로 보낸 루트 본문의 해시. 바뀌었을 때만 다시 보낸다. */
  judgedBodyHash?: string;
  /** 지금 진행 중인 태스크. */
  currentId?: string;
  /** 현재 태스크에 넣은 후속 지시 수. */
  followUps: number;
  /** 현재 태스크에 마지막으로 프롬프트를 넣은 시각. 그 전에 끝난 턴의 늦은 신호는 판단하지 않는다. */
  sentAt?: number;
  pauseReason?: AutoRunPauseReason;
  /** 판단자 메시지나 오류 코드. */
  pauseDetail?: string;
  /** 판단자 누적 비용(USD). */
  costUsd: number;
  log: AutoRunLogEntry[];
  startedAt: number;
  /** false면 사용량이 모자라도 기다리지 않는다. 없으면 켜짐. */
  usageGuard?: boolean;
  /** 사용량 대기(`pauseReason: "usage-wait"`)의 이유와 다시 볼 시각. */
  usageWait?: AutoRunUsageWait;
  /** 사람이 기다림을 건너뛰었다. 다음 사용량 검사 한 번을 통과시킨다. */
  usageOverride?: boolean;
  /** 사용량 대기 때문에 아직 보내지 않은 판단자의 후속 지시. 이어 갈 때 다시 판단하지 않고 보낸다. */
  pendingFollowUp?: string;
  /**
   * 사람에게 물으며 멈춘 사이 사람이 진행자 터미널에서 답했고 진행자가 보고(`answered:`)로 받았다고 알렸다.
   * 그래서 스스로 이어 갈 때 켜고, 다음 판단에 그 사실을 넘긴 뒤 지운다.
   */
  humanAnswer?: boolean;
  /** 사용량 대기로 미뤄 둔 후속 지시가 대기 확인 지시다. 후속 지시 횟수에 세지 않는다. */
  pendingWaitCheck?: boolean;
  /** 작업 대기(`pauseReason: "job-wait"`)의 다시 볼 시각과 그때 넣을 확인 지시. */
  jobWait?: AutoRunJobWait;
  /** 현재 태스크에서 판단자가 기다리기로 한 분의 합. 태스크가 바뀌면 지운다. */
  waitedMinutes?: number;
  /** 작업 대기가 끝난 방식. 다음 판단에 넘긴 뒤 지운다. `early`는 작업자가 먼저 새 턴을 시작했다. */
  waitEnded?: "early" | "timeout";
  /** 현재 태스크를 보낼 때와 마지막 후속 지시를 넣을 때의 비용 표시. 끝나면 차이를 사용량 표본으로 남긴다. */
  taskMark?: AutoRunCostMark;
  turnMark?: AutoRunCostMark;
}
/** 판단자가 기다리기로 한 작업. `until`(epoch ms)이 되도록 작업자가 깨어나지 않으면 `message`를 넣는다. */
export interface AutoRunJobWait {
  until: number;
  minutes: number;
  message: string;
  /** 판단한 턴이 끝난 시각. 이보다 뒤에 진행자 세션이 움직이면 깨어난 것으로 본다. */
  since: number;
}
/** 진행자 캐릭터의 누적 비용 표시. `epoch`는 비용 장부를 연 시각(앱 실행마다 다르다). */
export interface AutoRunCostMark { epoch: number; cost: number; at: number; judgeCost: number }
export interface AutoRunUsageWait {
  /** 기다리게 한 구독과 한도 창. */
  provider: "claude" | "codex";
  kind: UsageWindowKind;
  label: string | null;
  /** 판단 때의 지금 사용률 추정과 다음 일이 더할 것으로 본 양(%p, 모르면 null). */
  nowPercent: number;
  addPercent: number | null;
  limit: number;
  /** 다시 볼 시각(epoch ms). */
  until: number;
  resetsAtMs: number | null;
  /** 무엇을 보내기 전이었나. */
  stage: "task" | "followup" | "judge";
  /** 작업자 CLI의 구독(사용량 창이 없는 CLI면 null). 대기 중 다시 검사할 때 쓴다. */
  worker?: "claude" | "codex" | null;
  /** 다른 머신 작업자의 사용량으로 판단했으면 그 기기 id. 다시 볼 시각까지 기다린다. */
  remote?: string;
}
export interface SessionSummary {
  sessionId: string;
  agentId: string;
  agentName: string;
  cwd?: string;
  startedAt: number;
  endedAt?: number;
  goal?: string;
  prompts: { at: number; text: string; origin?: string }[];
  workItemId?: string;
}

/** 읽기 전용 보내기 사전 점검. 확인창의 응답은 이 세션/revision에만 유효하다. */
export interface WorkSendTarget {
  sessionId?: string;
  humanInputRevision: number;
  restartRequired: boolean;
  hasUncommitted: boolean;
  /** 살아 있는 세션이 업무를 보낼 폴더가 아닌 곳에서 시작했다(그래서 `restartRequired`). 폴더를 묻지 않았으면 없다. */
  cwdMismatch?: boolean;
}
export interface WorkSendRequest {
  agentId: string;
  sessionId: string;
  humanInputRevision: number;
  freshSession: boolean;
  agent: WorkAgent;
  title: string;
  body: string;
}
export interface WorkSendResult { sessionId: string; submittedAt: number }
/** 실행 중인 CLI에 넣는 후속 프롬프트. */
export interface WorkFollowUpRequest { agentId: string; sessionId: string; text: string }
/** 태스크 대화 열기. 네이티브가 보고·세션 로그 경로·Git 기록을 붙여 맥락 묶음을 만든다. */
export interface TaskChatRequest {
  taskId: string;
  /** 작업 폴더. 없으면 세션 기본(홈)이고 Git 기록은 찾지 않는다. */
  cwd?: string;
  agent: WorkAgent;
  /** 담당 프로필의 셸 선택 id(Windows 전용). */
  shell?: string;
  cols?: number;
  rows?: number;
  context: TaskChatContext;
}
export interface TaskChatContext {
  task: {
    /** 표시 제목(`workItemTitle`). */
    title: string;
    status: WorkStatus;
    /** 담당 캐릭터 이름. */
    assignee?: string;
    body: string;
    dependsOn?: TaskChatLink[];
    dependents?: TaskChatLink[];
    /** 업무 sessionIds를 보낸 순서대로. sentAt은 그 세션에 보낸 시각(epoch ms). */
    sessions?: { sessionId: string; agentId: string; sentAt?: number }[];
  };
  /** 이 태스크가 속한 자동 진행의 루트. */
  plan?: {
    id: string;
    title: string;
    body: string;
    state?: AutoRunState;
    pauseReason?: AutoRunPauseReason;
    pauseDetail?: string;
    /** 루트 autoRun.log에서 이 태스크의 항목만, 시간순. */
    log?: { at: number; kind: AutoRunLogKind; text?: string }[];
    /** 앞 태스크가 남긴 인계 메모 중 이 태스크에 넘어온 것. */
    handoffNotes?: { taskId: string; title: string; text: string }[];
  };
}
export interface TaskChatLink { id: string; title: string; status: WorkStatus }
export interface TaskChatResult { agentId: string; sessionId: string }
/** 일반 에이전트 열기(웹 상태판 지시). Rust `OfficeAgentRequest`와 같다. 결과는 `TaskChatResult` 모양이다. */
export interface OfficeAgentRequest {
  /** 첫 프롬프트(웹에서 쓴 지시). */
  prompt: string;
  /** 작업 폴더(절대 경로). 없으면 홈. */
  cwd?: string;
  agent: WorkAgent;
  cols?: number;
  rows?: number;
}
export type JudgeCli = "claude" | "codex" | "pi";
export interface AutoRunJudgeRequest { cli: JudgeCli; sessionId: string; resume: boolean; prompt: string; model?: string }
export interface AutoRunJudgeResult {
  decision: "next" | "followup" | "wait" | "stop";
  message: string;
  note: string;
  /** `wait`일 때 몇 분 뒤에 확인할지. */
  waitMinutes?: number;
  costUsd?: number;
}

/** 로컬 수신함 파일. key는 파일 이름과 원본 바이트의 해시 앞 16자. */
/** 수신함 파일을 `rejected/`로 옮길 의미 오류. `reason`은 `.error` 첫 줄의 사유 코드. */
export interface InboxRejection { fileName: string; reason: "duplicate-id" | "unknown-task" | "empty-task" | "plan-invalid" | "not-queue-root" | "retry-limit" | "queue-blocked"; detail?: string }
/** 업무는 만들었지만 입력 일부를 버리거나 바꾼 경우. `work-inbox/warnings.log`에 한 줄로 남는다. */
export interface InboxWarning {
  fileName: string;
  taskId: string;
  code: "assignee-ignored" | "unknown-prerequisite" | "self-prerequisite" | "cyclic-prerequisite";
  detail: string;
}
export interface InboxEntry {
  fileName: string;
  key: string;
  title: string;
  body: string;
  /** 예전 담당 키. 담당은 시작할 때 정하므로 경고만 남기고 무시한다. */
  assignee?: string;
  /** 업무 저장소: 등록부 key 또는 `none`. 없으면 저장소 없음. */
  repo?: string;
  /** 생산자가 정한 업무 id(`office-task`가 출력). 없으면 `inbox-<key>`. */
  id?: string;
  /** 선행 업무 id. */
  after?: string[];
  /** 플랜 루트(`office-task add --plan`). */
  plan?: boolean;
  maxFollowUps?: number | null;
  permissionWaitMinutes?: number | null;
  /** 예약 명세(`at 2026-11-20 09:00`, `every 30m`, `daily 09:00`, `weekly mon,wed 09:00`). 꺼진 채로 만든다. */
  schedule?: string;
  /** 완료 요청 파일이면 완료로 바꿀 업무 id. 이때 제목·본문은 쓰지 않는다. */
  done?: string[];
  /** 삭제 요청 파일이면 지울 업무 id. */
  delete?: string[];
  /** 수정 요청 파일이면 고칠 업무와 바꿀 필드. */
  edit?: InboxEdit;
  /** 플랜 마크다운 가져오기 요청(`office-task import`). 있으면 다른 필드는 비어 있다. */
  planImport?: InboxPlanImport;
  /** 작업 큐 요청(`office-task add --queue`). `rejected`면 업무가 아니라 재시도 한도 거절 기록이다. */
  queue?: InboxQueue;
  /** 꺼진 작업 큐 루트로 만든다(`office-task add --make-queue`). */
  makeQueue?: boolean;
  /** 새 큐 루트의 사용량 대기. 없으면 기본(켜짐). */
  queueUsageGuard?: boolean;
  /** 새 큐 루트의 사용량 대기 한계선(%). 95는 기본. */
  queueUsageLimits?: WorkQueueUsageLimits;
  /** 새 큐 루트의 처리 시간 제한. `minutes: 0`은 없음. */
  queueTimeLimit?: InboxQueueTimeLimit;
}
/** 수신함의 처리 시간 제한 바꾸기(Rust `QueueTimeLimit`). 있는 키만 바꾸고 `minutes: 0`이면 제한을 없앤다. */
export interface InboxQueueTimeLimit { minutes?: number; handoffMinutes?: number }
/** Rust `QueueRequest`. `requester`가 없으면 사람이 넣었다. */
export interface InboxQueue {
  root: string;
  retryOf?: string;
  attempt: number;
  requester?: string;
  requesterSession?: string;
  requesterLabel?: string;
  /** `trigger`면 큐 트리거가 만든 요청(`requester` 없음, `requesterLabel`은 큐 이름). */
  requesterKind?: "trigger";
  rejected?: "retry-limit";
}
/** `office-task import`가 쓴 플랜 가져오기. 렌더러가 지금 보드와 다시 맞춰 한 번에 적용한다. */
export interface InboxPlanImport {
  rootId: string;
  /** CLI가 정한 새 업무 id. 보드에 없으면 이 id로 만든다. */
  newIds: string[];
  force: boolean;
  markdown: string;
}
/** 플랜 마크다운의 문제 하나(Rust `plan_md::Issue`). `code`로 번역하고 `message`는 영어 설명이다. */
export interface PlanIssue { code: string; line?: number; value?: string; message: string }
/** 플랜 가져오기로 새로 만들 업무. */
export interface PlanNewItem {
  id: string; title: string; body: string; repo?: WorkRepo; agent?: WorkAgent; dependsOn: string[]; plan: boolean;
  maxFollowUps?: number; permissionWaitMinutes?: number;
}
/** 플랜 가져오기로 고칠 업무. `patch`의 null은 지우기다. `fields`는 문서 키 이름(title·body·repo·cli·after·한도). */
export interface PlanItemUpdate {
  id: string; title: string; fields: string[];
  patch: { title?: string; body?: string; repo?: WorkRepo | null; agent?: WorkAgent | null; dependsOn?: string[]; maxFollowUps?: number | null; permissionWaitMinutes?: number | null };
}
/** 플랜 마크다운을 보드에 맞춘 결과(Rust `plan_md::PlanChange`). */
export interface PlanChange {
  rootId: string; rootTitle: string; createdPlan: boolean;
  creates: PlanNewItem[]; updates: PlanItemUpdate[]; deletes: { id: string; title: string }[];
  unchanged: number; warnings: PlanIssue[];
}
export type PlanResolveResult = { ok: true; change: PlanChange } | { ok: false; issues: PlanIssue[] };
/** 기존 업무 하나의 수정 요청. 있는 필드만 바꾼다. */
export interface InboxEdit {
  id: string;
  title?: string;
  body?: string;
  /** 예전 담당 키. 경고만 남기고 무시한다. */
  assignee?: string;
  /** 업무 저장소를 바꾼다: 등록부 key 또는 `none`. */
  repo?: string;
  /** 선행 업무 전체를 이 목록으로 바꾼다. 비면 모두 뺀다. */
  after?: string[];
  addAfter?: string[];
  removeAfter?: string[];
  status?: WorkStatus;
  maxFollowUps?: number | null;
  permissionWaitMinutes?: number | null;
  /** 플랜 루트 표시를 켜거나 끈다. */
  plan?: boolean;
  /** 예약 명세. `none`이면 예약을 지운다. 바꾼 예약은 꺼진다. */
  schedule?: string;
  /** true면 꺼진 작업 큐 루트로 만들고, false면 큐를 해제한다. */
  queueRoot?: boolean;
  /** 큐를 끈다. 켜기는 앱에서만 한다. */
  queueOff?: boolean;
  /** 큐의 사용량 대기 켜기·끄기. */
  queueUsageGuard?: boolean;
  /** 큐의 사용량 대기 한계선(%). 있는 키만 바꾸고, 95는 기본으로 되돌린다. */
  queueUsageLimits?: WorkQueueUsageLimits;
  /** 큐의 처리 시간 제한. */
  queueTimeLimit?: InboxQueueTimeLimit;
}

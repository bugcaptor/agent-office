// src/shared/types/queueTriggers.ts
//
// 작업 큐 트리거(Rust `queue_trigger`). 큐 루트에 붙인 셸 스크립트를 앱이 주기마다 돌리고, stdout JSON Lines
// (`{"key","title","body"?}`)로 큐 요청을 만든다(요청자 `{ kind: "trigger" }`). 저장한 직후·고친 직후엔 꺼져 있고,
// 사람이 앱에서 켜야(`queueTriggerSetEnabled`) 돈다. 큐 담당이 바뀌어도 꺼진다. 이 머신에만 저장한다.

/** 정의(Rust `Trigger`). */
export interface QueueTrigger {
  /** 큐 루트 업무 id. */
  root: string;
  script: string;
  /** 주기 정규형(`every 30m`·`daily 09:00`·`weekly mon,wed 09:00`). */
  schedule: string;
  /** 제한 시간(분, 1~60). 없으면 기본(10분). */
  timeoutMin?: number;
  /** 만든·고친 쪽(`human` 또는 캐릭터 id). */
  by: string;
  updatedAt: number;
}

/** 꺼진 이유: 연속 실패로 저절로 / 켠 뒤 내용·큐 담당이 바뀜. */
export type QueueTriggerOffReason = "failures" | "changed";

/** 화면에 보이는 트리거(Rust `TriggerView`). */
export interface QueueTriggerView extends QueueTrigger {
  enabled: boolean;
  offReason?: QueueTriggerOffReason;
  queueExists: boolean;
  /** 큐가 꺼져 있으면 트리거도 돌지 않는다. */
  queueEnabled: boolean;
  queueName: string;
  /** 다음 예정 시각(켜져 있고 큐도 켜져 있을 때). */
  nextAt?: number;
  /** 잇달아 실패한 수. `maxFailures`에 이르면 꺼진다. */
  failures: number;
  maxFailures: number;
  seenCount: number;
  /** 앞 실행이 돌고 있어 건너뛴 회차 수와 마지막 시각. */
  overlaps: number;
  lastOverlapAt?: number;
  /** 지금 도는 실행(시험 포함). */
  running?: QueueTriggerRun;
  /** 마지막으로 끝난 실행(시험은 남지 않는다). */
  lastRun?: QueueTriggerRun;
  timeoutSec: number;
  /** 한 실행이 만드는 요청 상한. */
  maxPerRun: number;
}

/** 바꿀 내용(Rust `Change`). 빠진 칸은 그대로. 새 트리거는 `script`·`schedule`이 있어야 한다. */
export interface QueueTriggerChange {
  script?: string;
  /** `30m`·`2h`·`daily@09:00`·`mon,wed@09:00` 또는 정규형. 최소 5분. */
  schedule?: string;
  /** 0이면 기본값으로. */
  timeoutMin?: number;
}

export type QueueTriggerRunStatus = "running" | "ok" | "failed" | "timeout" | "stopped" | "discarded";

export interface QueueTriggerCreated { key: string; title: string; taskId: string }
export interface QueueTriggerInvalidLine { line: number; reason: string; text: string }

/** 실행 하나(Rust `RunRecord`). */
export interface QueueTriggerRun {
  id: string;
  root: string;
  origin: "schedule" | "manual" | "test";
  startedAt: number;
  endedAt?: number;
  status: QueueTriggerRunStatus;
  exit?: number;
  /** 실행 폴더. */
  folder: string;
  created: QueueTriggerCreated[];
  /** 이미 본 key라 건너뛴 수. */
  seenSkipped: number;
  /** 상한을 넘겨 다음 실행으로 미룬 수. */
  carried: number;
  invalidCount: number;
  /** 잘못된 줄(앞 10개). */
  invalid?: QueueTriggerInvalidLine[];
  /** 로그 꼬리(`{`로 시작하지 않는 stdout 줄과 stderr). */
  log: string;
  logDropped: number;
  stdoutTruncated?: boolean;
  /** 실패·버림의 까닭(`queue-trigger-…: 설명`). */
  error?: string;
  timeoutSec: number;
}

export interface QueueTriggerCandidate { key: string; title: string; body?: string }

/** 시험 실행 결과(Rust `TestReport`). 실패한 실행이면 목록은 비어 있다. */
export interface QueueTriggerTest {
  run: QueueTriggerRun;
  wouldCreate: QueueTriggerCandidate[];
  /** 이미 본 key라 건너뛸 key. */
  seen: string[];
  /** 상한을 넘겨 다음 실행으로 미룰 것. */
  carried: QueueTriggerCandidate[];
}

/** 사람에게 알릴 실패(Rust `Alert`, 이벤트 `queue-trigger-alert`). */
export interface QueueTriggerAlert {
  root: string;
  queueName: string;
  /** `failed`: 잇단 실패의 첫 번째. `disabled`: `maxFailures`번 잇달아 실패해 꺼졌다. */
  kind: "failed" | "disabled";
  status: QueueTriggerRunStatus;
  exit?: number;
  failures: number;
  detail: string;
}

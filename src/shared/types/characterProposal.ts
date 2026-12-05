// src/shared/types/characterProposal.ts
//
// Domain slice: character profile change / new character proposals created via
// `office-character` CLI (or cross-machine send) and reviewed by a person in
// the app or web dashboard. Mirrors Rust `CharacterProposal*` types in `types.rs`.

import type { ColorOverrides } from './profile';
import type { WorkAgent } from './workPanels';

/** 제안 종류. `self` = 자기 프로필 변경, `new` = 새 캐릭터 채용(또는 머신 간 수신). */
export type CharacterProposalKind = 'self' | 'new';

/** 제안 상태. Rust `CharacterProposalStatus` 미러. */
export type CharacterProposalStatus = 'pending' | 'applied' | 'rejected' | 'superseded';

/** 첨부 이미지 종류. Rust `CharacterImageKind` 미러. */
export type CharacterImageKind = 'portrait' | 'sprite' | 'minimi';

/** 첨부 이미지 출처. `file` = 파일 경로 첨부, `codex` = 앱 Codex 생성, `bundle` = 머신 간 번들. */
export type CharacterImageSource = 'file' | 'codex' | 'bundle';

/** 첨부 이미지 상태. Rust `CharacterImageState` 미러. */
export type CharacterImageState = 'ready' | 'generating' | 'failed';

/** 필드·이미지 하나에 대한 사람의 결정. Rust `CharacterFieldDecision` 미러. */
export type CharacterFieldDecision = 'applied' | 'edited' | 'rejected';

/**
 * 제안할 수 있는 프로필 필드 집합.
 * - 키 생략(`undefined`): 이 필드는 제안하지 않음(기존 값 유지).
 * - `null`: 선택 필드를 비우겠다는 제안.
 * - 값: 해당 값으로 설정하겠다는 제안.
 */
export interface CharacterProposalFields {
  // 정체성
  name?: string;
  role?: string;
  personalityPrompt?: string | null;
  // 외형
  archetype?: string | null;
  colors?: ColorOverrides | null;
  seed?: string;
  keyboardSound?: string | null;
  // 이미지 프롬프트
  portraitRequest?: string | null;
  spriteRequest?: string | null;
  minimiRequest?: string | null;
  // 작업 설정(캐릭터에는 작업 폴더가 없다 — 예전 제안 파일의 `cwd`는 보이지도 적용하지도 않는다)
  startupCommand?: string | null;
  shell?: string | null;
  defaultAgent?: WorkAgent | null;
  defaultRoleId?: string | null;
  shellAssist?: boolean;
}

/** 제안에 붙은 이미지 첨부 하나(초상·스프라이트·미니미). 원본 경로에 의존하지 않고 앱 저장소에 복사해 둔다. */
export interface CharacterProposalImage {
  kind: CharacterImageKind;
  source: CharacterImageSource;
  state: CharacterImageState;
  /** 저장소(`character-proposals/images/`) 안 파일명. 생성 중·실패면 부재. */
  fileName?: string;
  /** 원본 파일명(표시 참고용, 전체 경로는 남기지 않는다). */
  sourceName?: string;
  /** Codex 생성에 쓴 프롬프트. */
  prompt?: string;
  /** 생성 실패 사유. */
  error?: string;
  updatedAt: number;
}

/**
 * 필드(또는 이미지 슬롯: `portrait`·`sprite`·`minimi`) 하나의 처리 결과.
 * 사람이 체크를 풀면 `rejected`, 제안값 그대로 적용하면 `applied`,
 * 카드 안에서 값을 고쳐 적용하면 `edited` + `appliedValue`에 실제 적용된 값을 남긴다.
 */
export interface CharacterProposalFieldResult {
  decision: CharacterFieldDecision;
  /** 사람이 고쳐 적용한 값(`decision === 'edited'`일 때, 비웠으면 `null`). */
  appliedValue?: unknown;
}

/**
 * 캐릭터 설정 변경·채용 제안 한 건. Rust `CharacterProposal` 미러.
 */
export interface CharacterProposal {
  /** 고유 id(예: `cp-xxxxxxxx`). */
  id: string;
  /** 제안자 캐릭터 id. 일반 에이전트(`office-agent`)처럼 캐릭터 id가 없는 세션이면 부재. */
  proposerAgentId?: string;
  /** 제안자 표시 이름(조회·카드 표시용). */
  proposerName?: string;
  /** 머신 간 보내기로 받은 제안의 출처 머신 이름. 로컬 제안은 부재. */
  sourceMachine?: string;
  kind: CharacterProposalKind;
  /** 필드별 제안값. */
  fields: CharacterProposalFields;
  /** 이미지 첨부 목록(kind당 최대 1개). */
  images: CharacterProposalImage[];
  /** 제안 사유 메모. */
  note?: string;
  status: CharacterProposalStatus;
  /**
   * 사람이 적용·거절한 뒤 필드명(`name`, `cwd`, `portrait` 등)별 결과와 고친 값.
   * `pending`·`superseded`에서는 부재.
   */
  fieldResults?: Record<string, CharacterProposalFieldResult>;
  /** `kind === 'new'`가 승인되어 만들어진 캐릭터 id. */
  createdAgentId?: string;
  /** 생성 시각(epoch ms). */
  createdAt: number;
  /** 마지막 갱신 시각(epoch ms). */
  updatedAt: number;
  /** 적용·거절·대체 시각(epoch ms). 대기 중이면 부재. */
  resolvedAt?: number;
}

/** 디스크 저장 파일(`character-proposals/proposals.json`) 루트. Rust `CharacterProposalsFile` 미러. */
export interface CharacterProposalsFile {
  version: 1;
  proposals: CharacterProposal[];
}

/** 웹 상태판에서 전체 등급(full) 기기만 적용할 수 있는 작업 설정 필드 키 목록. */
export const WORK_SETTING_PROPOSAL_FIELDS = ['startupCommand', 'shell'] as const;

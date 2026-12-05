// src/shared/types/profile.ts
//
// Domain slice: persisted character profile / app state and sprite
// generation results. See src/shared/types.ts for the frozen-contract overview.

import type { WorkAgent } from './workPanels';

/**
 * 스프라이트 팔레트에서 사용자가 직접 고를 수 있는 색 슬롯. 아키타입마다
 * 부르는 이름은 달라도(머리/털, 피부/장갑/본체, 옷/포인트) 실제 램프는 이 셋뿐이다.
 */
export type PaletteSlot = 'skin' | 'hair' | 'shirt';

/**
 * 슬롯별 색 오버라이드("#rrggbb"). 시드에서 뽑힌 기본색 대신 이 색을 쓴다 —
 * 시드를 바꾸지 않고(=스프라이트 재생성 없이) 색만 갈아 끼우는 수단이다.
 * 부재/빈 객체 = 전부 시드 기본값. Rust `colors` 미러.
 */
export type ColorOverrides = Partial<Record<PaletteSlot, string>>;

/**
 * Agent profile (single definition). Mirrors Rust `AgentProfile`.
 */
export interface AgentProfile {
  /** nanoid */
  id: string;
  name: string;
  role: string;
  /** Sprite seed. */
  seed: string;
  createdAt: number;
  /** Reference only; actual seating is decided by B's assignDesks (deterministic hash). */
  deskIndex: number;
  /**
   * @deprecated 예전 캐릭터 작업 폴더. 캐릭터와 저장소를 분리하면서 등록부로 옮겼고(repo-split 이주),
   * 한 버전 동안 파일에 남기기만 하고 읽지 않는다. 세션 폴더는 `SessionRuntime.cwd`.
   */
  cwd?: string;
  /** 셸 id(예: "pwsh", "git-bash", "wsl", "powershell"). 부재 = 자동/기본 셸. */
  shell?: string;
  /** 새 세션이 뜰 때마다 셸 stdin에 주입할 시작 명령어. 부재/공백 = 미주입.
   * 예: "source ./init.sh", "mysetup.bat". 셸 문법은 사용자 책임. */
  startupCommand?: string;
  /** 업무 보내기의 기본 CLI·모델·노력. 부재 = claude 기본값. */
  defaultAgent?: WorkAgent;
  /** Claude Code 세션에 추가 시스템 프롬프트로 주입할 캐릭터 성격(멀티라인 가능). */
  personalityPrompt?: string;
  /** 초상화 추가 프롬프트(자유 텍스트). 초상 이미지 프롬프트에만 덧붙는다. */
  portraitRequest?: string;
  /** 초상 존재 표시 + 프론트 캐시 무효화 키(epoch ms). undefined = 초상 없음. */
  portraitUpdatedAt?: number;
  /** 스프라이트 추가 프롬프트(자유 텍스트). 스프라이트 프롬프트에만 덧붙는다
   * — 초상화 쪽으로 폴백하지 않는다(레거시 `appearance` 값은 로드 시 양쪽에 복사). */
  spriteRequest?: string;
  /** 커스텀 스프라이트 존재 표시 + 프론트 캐시 무효화 키(epoch ms). undefined = 절차 생성 사용. */
  spriteUpdatedAt?: number;
  /** 미니미(소환수) 추가 프롬프트(자유 텍스트). 비면 프롬프트가
   * "본체에 어울리는 소환수를 알아서 만들어 달라"는 문장으로 자동 폴백한다. */
  minimiRequest?: string;
  /** 서브에이전트 미니미용 커스텀 픽셀아트 존재 표시 + 프론트 캐시 무효화 키(epoch ms).
   * undefined = 부모 스프라이트 idle0 축소판을 그대로 사용(현행 기본). */
  minimiUpdatedAt?: number;
  /** 캐릭터 아키타입(종족) id. 부재/알 수 없음 = "human" 폴백, "auto" = 시드 추첨(저장 시 확정). */
  archetype?: string;
  /** 팔레트 슬롯별 색 오버라이드. 부재/빈 객체 = 시드에서 뽑힌 기본색 그대로.
   * 스프라이트·초상 프롬프트·분석 대표색이 모두 이 색을 따른다. */
  colors?: ColorOverrides;
  /** 키보드 사운드 팩 id (sound/packs.ts). 부재/무효 = 기본 팩. */
  keyboardSound?: string;
  /** 토의 기본 역할(`DiscussionRole.id`). 없는 id면 역할 없음으로 본다. 자유 텍스트 `role`과 별개. */
  defaultRoleId?: string;
  /** 셸 캐릭터: CLI 없이 셸만 두고, 말로 시키면 LLM이 명령을 제안한다(Rust `shell_assist`). 부재 = 일반 캐릭터. */
  shellAssist?: boolean;
}

/**
 * Persisted app state. Mirrors Rust `PersistedState`.
 * Stored by Rust `ProfileStore` (profiles.json in Tauri app data dir);
 * sessionId is never persisted (runtime-only).
 */
export interface PersistedState {
  agents: AgentProfile[];
  version: 1;
  /** 휴가 모드(보스 책상). 부재 = false. */
  vacationMode?: boolean;
}

/** 로컬 codex CLI 설치 탐지 결과 (Rust codex_imagegen::CodexImageStatus 미러). */
export interface CodexImageStatus {
  available: boolean;
  /** `codex --version` 첫 줄. 미설치면 없음. */
  version?: string;
}

/** codex 이미지 생성 결과 (Rust codex_imagegen::GeneratedCodexImage 미러). */
export interface GeneratedCodexImage {
  /** PNG 바이트의 base64(데이터 URL 접두사 없음). */
  pngBase64: string;
}

// src/renderer/analytics/pricing.ts
//
// 모델 ID → 공개 API 요율($/Mtok) 단가표와 비용 환산 순수 함수.
// aggregate.ts와 같은 결의 순수 모듈이라 vitest로 값싸게 경계를 검증한다.
//
// ⚠️ 여기 숫자는 **대표값**이며 실제 청구액이 아니다. 구간별 장문(long-context)
// 할증, 배치 할인, 계약 단가, 구독제(정액) 사용은 반영하지 않는다.
// 화면에도 "추정치"라고 못박아 표시한다. 요율이 바뀌면 아래 단가표만 고치면
// 되고, 집계·표시 코드는 손댈 필요가 없다.
//
// 2026-12-22 확인. 표준 텍스트 API의 짧은 컨텍스트를 기준으로 한다.
// 캐시 할인율도 버전마다 다르므로 입력·출력·캐시 읽기·쓰기를 각각 기록한다.
import type { SessionEventTokens, SessionModelTokens } from "@shared/types";

/** 1M 토큰당 달러 단가 4종. */
export interface ModelRate {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * Claude는 계열명만으로 가격이 정해지지 않으므로 알려진 버전만 등록한다.
 * 출처: https://platform.claude.com/docs/en/about-claude/pricing
 * 공급자별 ID: https://platform.claude.com/docs/en/models/overview
 * 캐시 쓰기는 기존 계약대로 5분 TTL 대표값이며 1시간 TTL은 구분하지 않는다.
 * Haiku 5.5는 프롬프트 100K 토큰 이하 요율이다. 그보다 긴 요청은 $0.50/$2.50이지만
 * 턴 토큰 합계로는 요청별 프롬프트 길이를 알 수 없어 구분하지 않는다.
 */
const ANTHROPIC_RATES: Readonly<Record<string, ModelRate>> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  "claude-mythos-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  "claude-mythos-5-1": { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  "claude-fable-5": { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  "claude-mythos-5": { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-7": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-6": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-1": { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  "claude-opus-4": { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-sonnet-4-5": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-sonnet-4": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  "claude-3-5-haiku": { input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1 },
};

function anthropicRateFor(model: string): ModelRate | null {
  // OpenRouter의 anthropic/ 접두사, Bedrock 지역·공급자 접두사, Vertex의
  // @날짜 및 마켓플레이스의 점 버전(4.5)을 기존 모델 ID와 연결한다.
  const base = model
    .replace(/^anthropic\//, "")
    .replace(/^(?:(?:global|[a-z]{2})\.)?anthropic\./, "")
    .replace(/-(?:thinking|low|medium|high|xhigh|max)$/, "")
    .replace(/-v1(?::0)?$/, "")
    .replace(/[-@]\d{8}$/, "")
    .replace(/(\d)\.(\d)/g, "$1-$2");
  return hasOwn(ANTHROPIC_RATES, base) ? ANTHROPIC_RATES[base] : null;
}

// 별도 캐시 쓰기 단가가 없으면 일반 입력으로 환산한다.
// 시간당 캐시 저장료는 턴 이벤트에 보관 시간이 없어 계산할 수 없다.
function tokenRate(input: number, output: number, cacheRead: number): ModelRate {
  return { input, output, cacheRead, cacheWrite: input };
}

// https://aistudio.google.com/docs/pricing — 표준 유료 텍스트 요율.
// 공지된 변경일은 UTC 자정을 경계로 삼고 이벤트 시각으로 적용한다.
const GEMINI_DECEMBER_CHANGE = Date.UTC(2026, 11, 1);
const GEMINI_FLASH_PROMO_END = Date.UTC(2027, 0, 1);
// https://aistudio.google.com/docs/caching#gemini-4-caching-pricing-changes
const GEMINI_4_PAID_WRITES = Date.UTC(2027, 0, 12);
const GEMINI_RATES: Readonly<Record<string, ModelRate>> = {
  "gemini-helium": tokenRate(1.5, 7.5, 0.075),
  "gemini-3.8-flash-cyber": tokenRate(1.5, 7.5, 0.15), // Google Cloud 글로벌 요율
  "gemini-3.5-flash": tokenRate(1.5, 9, 0.15),
  "gemini-3.5-flash-lite": tokenRate(0.3, 2.5, 0.03),
  "gemini-3.1-flash-lite": tokenRate(0.25, 1.5, 0.025),
  "gemini-3.1-flash-lite-preview": tokenRate(0.25, 1.5, 0.025),
  "gemini-3.1-pro": tokenRate(2, 12, 0.2),
  "gemini-3.1-pro-preview": tokenRate(2, 12, 0.2),
  "gemini-3.1-pro-preview-customtools": tokenRate(2, 12, 0.2),
  "gemini-3-pro": tokenRate(2, 12, 0.2),
  "gemini-3-pro-preview": tokenRate(2, 12, 0.2),
  "gemini-3-flash": tokenRate(0.5, 3, 0.05),
  "gemini-3-flash-preview": tokenRate(0.5, 3, 0.05),
  "gemini-2.5-pro": tokenRate(1.25, 10, 0.125),
  "gemini-2.5-flash": tokenRate(0.3, 2.5, 0.03),
  "gemini-2.5-flash-lite": tokenRate(0.1, 0.4, 0.01),
  "gemini-2.0-flash": tokenRate(0.1, 0.4, 0.025),
  "gemini-2.0-flash-001": tokenRate(0.1, 0.4, 0.025),
};

const AGY_ORCHESTRATORS: Readonly<Record<string, string>> = {
  "gemini-pro-orchestrator-neon": "gemini-4-neon",
  "gemini-pro-orchestrator": "gemini-4-carbon",
  "gemini-pro-orchestrator-argon": "gemini-4-argon",
};

function gemini4Rate(input: number, output: number, at: number): ModelRate {
  // 명시적으로 쓰기 토큰이 집계된 경우에만 할증한다.
  return { input, output, cacheRead: input / 20, cacheWrite: at < GEMINI_4_PAID_WRITES ? input : input * 1.25 };
}

function geminiRateFor(model: string, at: number): ModelRate | null {
  const base = model
    .replace(/^(?:projects\/[^/]+\/locations\/[^/]+\/)?publishers\/google\/models\//, "")
    .replace(/^(?:google\/|models\/)/, "")
    .replace(/-(?:minimal|low|medium|high|xhigh)$/, "")
    .replace(/-tiered$/, ""); // agy의 gemini-4-hydrogen-tiered-high 등
  // Antigravity의 Orchestrator는 같은 계열 Gemini 4 모델로 계획·실행한다(`agy models`:
  // "Orchestrator (Neon)"·"(Carbon)"·"(Argon)"). 공개 요율이 따로 없어 그 모델 요율로 셈한다.
  const orchestrated = AGY_ORCHESTRATORS[base] ?? base;
  // 12월부터 2.5 Pro API 요청은 3.8 Flash로 라우팅된다.
  const billedModel =
    orchestrated === "gemini-2.5-pro" && at >= GEMINI_DECEMBER_CHANGE ? "gemini-3.8-flash" : orchestrated;
  switch (billedModel) {
    case "gemini-4-neon":
      return gemini4Rate(3, 15, at);
    case "gemini-4-hydrogen":
      return gemini4Rate(1.5, 7.5, at);
    case "gemini-4-carbon":
    case "gemini-4-argon":
      return at < GEMINI_DECEMBER_CHANGE ? gemini4Rate(2, 10, at) : gemini4Rate(4, 20, at);
    case "gemini-3.6-flash":
    case "gemini-3.7-flash":
    case "gemini-3.8-flash":
      return at < GEMINI_FLASH_PROMO_END ? tokenRate(0.75, 3.75, 0.075) : tokenRate(1.5, 7.5, 0.15);
    default:
      return hasOwn(GEMINI_RATES, billedModel) ? GEMINI_RATES[billedModel] : null;
  }
}

// https://api-docs.deepseek.com/quick_start/pricing/ — 대표값은 피크 시간대 요율.
const DEEPSEEK_FLASH_RATE = tokenRate(0.3, 1.2, 0.006);
const DEEPSEEK_PRO_RATE = tokenRate(1.32, 3.96, 0.044);
const DEEPSEEK_RATES: Readonly<Record<string, ModelRate>> = {
  "deepseek-flash": DEEPSEEK_FLASH_RATE,
  "deepseek-v4-flash": DEEPSEEK_FLASH_RATE,
  "deepseek-v4.1-flash": DEEPSEEK_FLASH_RATE,
  "deepseek-v4.1-flash-1214": DEEPSEEK_FLASH_RATE,
  "deepseek-v4.1-flash-1017": DEEPSEEK_FLASH_RATE,
  "deepseek-v4-flash-vision-exp": DEEPSEEK_FLASH_RATE,
  "deepseek-v4-pro": DEEPSEEK_PRO_RATE,
  "deepseek-v4-pro-0813": DEEPSEEK_PRO_RATE,
};

/**
 * OpenAI GPT-5·6 계열은 이름만 비슷해도 모델별 단가가 다르다. 따라서 일반
 * `gpt-5` 부분문자열은 쓰지 않고, 공식 모델 ID·별칭·날짜 스냅샷만 정확히
 * 허용한다. 캐시 쓰기는 Standard의 30분 요율을 쓴다. 출처:
 * https://developers.openai.com/api/docs/pricing,
 * https://developers.openai.com/api/docs/models/gpt-6-sol,
 * https://developers.openai.com/api/docs/models/gpt-6.1-sol,
 * https://openai.com/index/introducing-gpt-6-1-terra/,
 * https://developers.openai.com/api/docs/models/gpt-6-luna,
 * https://developers.openai.com/api/docs/models/gpt-5,
 * https://developers.openai.com/api/docs/models/gpt-5.4,
 * https://developers.openai.com/api/docs/models/gpt-5.5,
 * https://developers.openai.com/api/docs/models/gpt-5.6-sol,
 * https://developers.openai.com/api/docs/models/compare.
 * 별도 쓰기 단가가 없는 모델은 입력 단가로 환산한다. Pro는 캐시 할인을
 * 제공하지 않으므로 `cacheRead`도 입력 단가다.
 */
const OPENAI_RATES: Readonly<Record<string, ModelRate>> = {
  "chat-latest": tokenRate(5, 30, 0.5),
  "gpt-4o": tokenRate(2.5, 10, 1.25),
  "gpt-4o-mini": tokenRate(0.15, 0.6, 0.075),
  "gpt-4.1": tokenRate(2, 8, 0.5),
  "gpt-4.1-mini": tokenRate(0.4, 1.6, 0.1),
  "gpt-4.1-nano": tokenRate(0.1, 0.4, 0.025),
  "gpt-5": { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  "gpt-5-codex": { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  "gpt-5-pro": { input: 15, output: 120, cacheRead: 15, cacheWrite: 15 },
  "gpt-5-mini": { input: 0.25, output: 2, cacheRead: 0.025, cacheWrite: 0.25 },
  "gpt-5-nano": { input: 0.05, output: 0.4, cacheRead: 0.005, cacheWrite: 0.05 },
  "gpt-5.1": { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  "gpt-5.1-codex": { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  "gpt-5.1-codex-max": { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  "gpt-5.1-codex-mini": { input: 0.25, output: 2, cacheRead: 0.025, cacheWrite: 0.25 },
  "gpt-5.2": { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 1.75 },
  "gpt-5.2-codex": { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 1.75 },
  "gpt-5.2-pro": { input: 21, output: 168, cacheRead: 21, cacheWrite: 21 },
  "gpt-5.3-codex": { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 1.75 },
  "gpt-5.4": { input: 2.5, output: 15, cacheRead: 0.25, cacheWrite: 2.5 },
  "gpt-5.4-pro": { input: 30, output: 180, cacheRead: 30, cacheWrite: 30 },
  "gpt-5.4-mini": { input: 0.75, output: 4.5, cacheRead: 0.075, cacheWrite: 0.75 },
  "gpt-5.4-nano": { input: 0.2, output: 1.25, cacheRead: 0.02, cacheWrite: 0.2 },
  "gpt-5.5": { input: 5, output: 30, cacheRead: 0.5, cacheWrite: 5 },
  "gpt-5.5-pro": { input: 30, output: 180, cacheRead: 30, cacheWrite: 30 },
  "gpt-5.6-sol": { input: 5, output: 30, cacheRead: 0.5, cacheWrite: 6.25 },
  "gpt-5.6-terra": { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 2.5 },
  "gpt-5.6-luna": { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.25 },
  "gpt-6-astra": { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  "gpt-6-sol": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "gpt-6.1-sol": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "gpt-6.2-astra": { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
  "gpt-6.2-sol": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "gpt-6.3-astra": { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
  "gpt-6.1-terra": { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25 },
  "gpt-6-luna": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },

  // https://developers.openai.com/api/docs/pricing#specialized-models
  // 전용 모델은 기본 모델과 캐시 쓰기 단가가 다르기도 하므로 별도로 등록한다.
  "gpt-6.3-astra-healthcare": { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
  "gpt-6.2-astra-healthcare": { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
  "gpt-6.2-sol-healthcare": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "gpt-6.1-sol-healthcare": tokenRate(2, 10, 0.1),
  "gpt-6.1-terra-healthcare": { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25 },
  "gpt-6-astra-healthcare": tokenRate(10, 50, 1),
  "gpt-6-luna-healthcare": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "gpt-6.3-astra-law": { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
  "gpt-6.2-astra-law": { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
  "gpt-6-astra-law": tokenRate(10, 50, 1),
  "gpt-6.2-cyber": { input: 40, output: 200, cacheRead: 2, cacheWrite: 50 },
  "gpt-6-cyber": { input: 20, output: 100, cacheRead: 2, cacheWrite: 25 },
  "gpt-5.6-cyber": { input: 12.5, output: 75, cacheRead: 1.25, cacheWrite: 15.625 },
  "gpt-5.5-cyber-preview": tokenRate(12.5, 75, 1.25),
  "gpt-6-rosalind": { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  "gpt-rosalind-research": tokenRate(5, 25, 0.5),
  "gpt-rosalind-discovery": tokenRate(5, 25, 0.5),
  "gpt-5-search-api": tokenRate(1.25, 10, 0.125),
};

/** 공식 문서에 명시된 별칭·날짜 스냅샷만 위의 모델 단가에 연결한다. */
const OPENAI_BASES: Readonly<Record<string, keyof typeof OPENAI_RATES>> = {
  "gpt-5.6": "gpt-5.6-sol",
  "gpt-daybreak-blue-latest": "gpt-5.6-sol",
  "gpt-daybreak-red-latest": "gpt-5.6-cyber",
  "gpt-4o-2024-08-06": "gpt-4o",
  "gpt-4o-2024-11-20": "gpt-4o",
  "gpt-4o-mini-2024-07-18": "gpt-4o-mini",
  "gpt-4.1-2025-04-14": "gpt-4.1",
  "gpt-4.1-mini-2025-04-14": "gpt-4.1-mini",
  "gpt-4.1-nano-2025-04-14": "gpt-4.1-nano",
  "gpt-5-2025-08-07": "gpt-5",
  "gpt-5-mini-2025-08-07": "gpt-5-mini",
  "gpt-5-nano-2025-08-07": "gpt-5-nano",
  "gpt-5-pro-2025-10-06": "gpt-5-pro",
  "gpt-5.1-2025-11-13": "gpt-5.1",
  "gpt-5.2-2025-12-11": "gpt-5.2",
  "gpt-5.2-pro-2025-12-11": "gpt-5.2-pro",
  "gpt-5.4-2026-03-05": "gpt-5.4",
  "gpt-5.4-pro-2026-03-05": "gpt-5.4-pro",
  "gpt-5.4-mini-2026-03-17": "gpt-5.4-mini",
  "gpt-5.4-nano-2026-03-17": "gpt-5.4-nano",
  "gpt-5.5-2026-04-23": "gpt-5.5",
  "gpt-5.5-pro-2026-04-23": "gpt-5.5-pro",
};

// TS target lacks Object.hasOwn, so retain the same own-property semantics.
function hasOwn(object: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

// 8월 21일 할인 시작, 11월 30일까지 적용(UTC 날짜 기준).
// https://developers.openai.com/api/docs/changelog/ · https://lmprices.com/openai/gpt-5.6-sol
const SOL_56_PROMO_START = Date.UTC(2026, 7, 21);
const SOL_56_PROMO_END = Date.UTC(2026, 11, 1);
const SOL_56_PROMO_RATE: ModelRate = { input: 4, output: 20, cacheRead: 0.4, cacheWrite: 5 };

function openAiRateFor(model: string, at: number): ModelRate | null {
  const base = hasOwn(OPENAI_BASES, model) ? OPENAI_BASES[model] : model;
  if (base === "gpt-5.6-sol" && at >= SOL_56_PROMO_START && at < SOL_56_PROMO_END) {
    return SOL_56_PROMO_RATE;
  }
  return hasOwn(OPENAI_RATES, base) ? OPENAI_RATES[base] : null;
}

/**
 * 모델 ID에 맞는 요율. 모델이 없거나 표에 없는 모델이면 `null`
 * (→ 비용 집계에서 제외하고 "단가를 모르는 사용량"으로 따로 센다).
 */
export function rateFor(model: string | undefined, at = Date.now()): ModelRate | null {
  if (!model) return null;
  const key = model.toLowerCase().trim();
  const deepseek = key.replace(/^(?:deepseek|opencode-go)\//, "");
  return openAiRateFor(key.replace(/^openai\//, ""), at)
    ?? anthropicRateFor(key)
    ?? geminiRateFor(key, at)
    ?? (hasOwn(DEEPSEEK_RATES, deepseek) ? DEEPSEEK_RATES[deepseek] : null);
}

/** 비용을 일부 계산할 수 있어도, 단가를 모르는 모델이 있었는지 함께 나타낸다. */
export interface CostBreakdown {
  costUsd: number;
  hasUnknown: boolean;
}

function costForSingleModel(tokens: SessionModelTokens, at: number): number | null {
  const r = rateFor(tokens.model, at);
  if (!r) return null;
  const cost =
    (tokens.input ?? 0) * r.input +
    (tokens.output ?? 0) * r.output +
    (tokens.cacheRead ?? 0) * r.cacheRead +
    (tokens.cacheWrite ?? 0) * r.cacheWrite;
  return cost / 1_000_000;
}

/**
 * 한 턴의 비용과 단가를 모르는 구성 모델 존재 여부를 함께 반환한다. 모델별
 * 내역이 있으면 그 합계만 쓴다. 최상위 토큰은 구형 소비자용 총계이므로
 * 이 경우 다시 더하면 이중 집계가 된다.
 */
export function estimateCostBreakdown(
  tokens: SessionEventTokens | undefined,
  at = Date.now(),
): CostBreakdown | null {
  if (!tokens) return null;
  const byModel = tokens.byModel;
  if (byModel?.length) {
    let costUsd = 0;
    let hasUnknown = false;
    for (const component of byModel) {
      const reported = component.estimatedCostNanoUsd;
      const cost = reported !== undefined && Number.isSafeInteger(reported) && reported > 0
        ? reported / 1e9 : costForSingleModel(component, at);
      if (cost === null) hasUnknown = true;
      else costUsd += cost;
    }
    return { costUsd, hasUnknown };
  }
  // 도중에 다 낸 사용량의 0 델타 마감은 단가를 몰라도 비용이 없다.
  const noDelta = tokens.input === 0 && tokens.output === 0 && tokens.cacheRead === 0 && tokens.cacheWrite === 0;
  const costUsd = noDelta ? 0 : costForSingleModel(tokens, at);
  return costUsd === null ? { costUsd: 0, hasUnknown: true } : { costUsd, hasUnknown: false };
}

/**
 * 한 턴의 토큰 사용량 → 완전한 추정 비용(USD). 토큰이 없거나 하나라도 단가를
 * 모르면 `null`이다. 일부 비용이 필요하면 `estimateCostBreakdown`을 쓴다.
 */
export function estimateCostUsd(tokens: SessionEventTokens | undefined, at = Date.now()): number | null {
  const breakdown = estimateCostBreakdown(tokens, at);
  return !breakdown || breakdown.hasUnknown ? null : breakdown.costUsd;
}

/**
 * 표 셀용 달러 표기. 아주 작은 값이 `$0.00`으로 뭉개지지 않게 자릿수를
 * 크기에 따라 늘린다: ≥1 → 2자리, ≥0.01 → 3자리, 그 외 4자리.
 */
export function formatUsd(usd: number): string {
  const abs = Math.abs(usd);
  const digits = abs >= 1 ? 2 : abs >= 0.01 ? 3 : 4;
  return `$${usd.toFixed(digits)}`;
}

/** 토큰 수 축약 표기(한국어 UI지만 K/M은 관용대로 유지). 1234567 → "1.2M". */
export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

/**
 * 토큰 셀 표기 — `11.7K CH(1.7M)`처럼 **순수 입출력과 캐시 포함 전체를
 * 병기**한다: 순수 입출력 뒤에 공백, 캐시(Cache)를 뜻하는 `CH` 표식, 그
 * 뒤 괄호 안에 캐시까지 넣은 전체. 요약 바와 분석 패널이 같은 함수를 쓴다
 * (두 화면이 같은 숫자를 다르게 그리지 않게).
 *
 * 왜 병기인가: 예전에는 두 화면 모두 `input + output`만 그렸는데, 프롬프트
 * 캐시가 켜진 요즘 세션에서는 그 둘이 전체의 1% 남짓이라(실측: 11.7K /
 * 1.68M = 0.7%) 셀이 사실상 "거의 0"으로 보였다. 게다가 바로 옆 비용 셀은
 * `estimateCostUsd`가 캐시까지 넣어 계산하므로 두 셀의 기준이 서로 어긋나
 * 있었다 — 괄호 안 숫자가 그 비용과 같은 기준이다.
 *
 * 처음엔 `11.7K(1.7M)`처럼 괄호를 숫자에 바로 붙였는데, 그러면 두 숫자가
 * 시각적으로 뭉쳐 읽기 어렵다는 지적을 받아 공백과 `CH` 표식을 더했다(가독성
 * 개선, 병기 자체의 뜻은 그대로).
 *
 * - 전체가 0이면 `—`(집계된 토큰이 없다).
 * - 캐시가 없어 둘이 같으면 괄호(와 `CH` 표식)를 붙이지 않는다 — 같은 숫자를
 *   두 번 쓰는 셈이라 폭만 먹는다.
 * - 캐시만 있는 턴은 `0 CH(500)`으로 정직하게 그린다. 예전에 이걸 `—`로
 *   떨궜던 건 캐시가 셀에서 통째로 안 보였기 때문이고, 지금은 괄호가 그
 *   값을 보여준다.
 *
 * 괄호의 뜻은 호출부가 툴팁에 `tokenPairHint`로 붙인다(괄호가 붙었을 때만).
 */
export function formatTokenPair(net: number, gross: number): string {
  if (gross <= 0) return "—";
  if (net === gross) return formatTokens(net);
  return `${formatTokens(net)} CH(${formatTokens(gross)})`;
}

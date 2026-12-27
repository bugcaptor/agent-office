// src/renderer/usage/__tests__/sessionCost.test.ts
//
// sessionCost.ts 순수 함수 검증: addTurn 누적/불변성, 단가를 모르는 모델이
// costUnknownTurns로 빠지는지, mergeTotals, aggregateSeed의 stop·tokens·
// at<=maxAt 3중 필터.
import { describe, expect, it } from "vitest";
import type { SessionEventRecord } from "@shared/types";
import { addTurn, aggregateSeed, currentSessionTotals, emptyTotals, formatSessionContext, formatSessionCost, mergeTotals } from "../sessionCost";

function record(overrides: Partial<SessionEventRecord>): SessionEventRecord {
  return {
    schemaVersion: 1,
    runId: "run1",
    seq: 1,
    at: 1000,
    agentId: "a1",
    sessionId: "s1",
    kind: "stop",
    ...overrides,
  };
}

describe("emptyTotals", () => {
  it("전부 0인 빈 누계를 반환한다", () => {
    expect(emptyTotals()).toEqual({
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      costUsd: 0,
      costUnknownTurns: 0,
      turns: 0,
    });
  });
});

describe("addTurn", () => {
  it("토큰을 누적하고 원본 totals는 건드리지 않는다(불변)", () => {
    const t0 = emptyTotals();
    const t1 = addTurn(t0, { input: 100, output: 50, cacheRead: 20, cacheWrite: 10, model: "claude-opus-5" });
    expect(t0).toEqual(emptyTotals()); // 원본 불변
    expect(t1.input).toBe(100);
    expect(t1.output).toBe(50);
    expect(t1.cacheRead).toBe(20);
    expect(t1.cacheWrite).toBe(10);
    expect(t1.turns).toBe(1);
    expect(t1.model).toBe("claude-opus-5");
    expect(t1.costUsd).toBeGreaterThan(0);
    expect(t1.costUnknownTurns).toBe(0);

    const t2 = addTurn(t1, { input: 100, model: "claude-opus-5" });
    expect(t2.input).toBe(200);
    expect(t2.turns).toBe(2);
  });

  it("단가를 모르는 모델은 costUsd에 더하지 않고 costUnknownTurns만 올린다", () => {
    const t1 = addTurn(emptyTotals(), { input: 1000, output: 1000, model: "llama-3" });
    expect(t1.costUsd).toBe(0);
    expect(t1.costUnknownTurns).toBe(1);
    expect(t1.turns).toBe(1);
  });

  it("uses Pi's estimate where available, prices the other model, and replaces rather than accumulates context", () => {
    const partial = addTurn(emptyTotals(), {
      input: 1100, output: 10, model: "custom", context: { tokens: 25_000, window: 200_000 },
      byModel: [
        { model: "custom", input: 1000, output: 10, estimatedCostNanoUsd: 12_500_000 },
        { model: "gpt-6.2-sol", input: 100 },
      ],
    }, true);
    expect(partial.costUsd).toBeCloseTo(0.0127, 10);
    expect(partial.turns).toBe(0);
    expect(formatSessionContext(partial.context)).toBe("25.0K/200.0K (12.5%)");

    const finalDelta = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, model: "custom", byModel: [], context: { window: 200_000 } };
    const final = addTurn(partial, finalDelta);
    expect(final).toMatchObject({ input: partial.input, costUsd: partial.costUsd, costUnknownTurns: 0, turns: 1 });
    expect(formatSessionContext(final.context)).toBe("—/200.0K");
    expect(mergeTotals(partial, addTurn(emptyTotals(), finalDelta))).toEqual(final);
  });

  it("model이 없는 턴은 이전 model을 유지하고, 있으면 최신 값으로 갱신한다", () => {
    const t1 = addTurn(emptyTotals(), { input: 10, model: "claude-sonnet-4-5" });
    const t2 = addTurn(t1, { input: 10 }); // 이 턴엔 model 없음
    expect(t2.model).toBe("claude-sonnet-4-5");
    const t3 = addTurn(t2, { input: 10, model: "claude-opus-5" });
    expect(t3.model).toBe("claude-opus-5");
  });

  // 턴 중간 갱신: PostToolUse가 낸 partial 사용량은 토큰·비용은 그대로
  // 더하되 turns는 올리지 않는다 — 그 턴의 최종 Stop이
  // partial:false로 다시 잡히면서 그때 턴 하나로 센다.
  it("partial=true면 토큰·비용은 더하되 turns를 올리지 않는다", () => {
    const t1 = addTurn(emptyTotals(), { input: 100, output: 50, model: "claude-opus-5" }, true);
    expect(t1.input).toBe(100);
    expect(t1.output).toBe(50);
    expect(t1.costUsd).toBeGreaterThan(0);
    expect(t1.turns).toBe(0);

    // 같은 턴 안에서 도구를 두 번 더 불러도(partial 두 번) turns는 여전히 0.
    const t2 = addTurn(t1, { input: 10, model: "claude-opus-5" }, true);
    expect(t2.turns).toBe(0);
    expect(t2.input).toBe(110);

    // 그 턴의 최종 Stop(partial 기본값 false)이 와야 비로소 turns가 1이 된다.
    const t3 = addTurn(t2, { input: 5, model: "claude-opus-5" });
    expect(t3.turns).toBe(1);
  });

  it("중간 갱신에서 단가를 모르더라도 누락 표시를 보존한다", () => {
    const t1 = addTurn(emptyTotals(), { input: 1000, model: "llama-3" }, true);
    expect(t1.costUsd).toBe(0);
    expect(t1.costUnknownTurns).toBe(1);
    expect(t1.turns).toBe(0);
    const completed = addTurn(t1, { input: 0, model: "gpt-5.5" });
    expect(completed.costUnknownTurns).toBe(1);
    expect(completed.turns).toBe(1);
  });

  it("서로 다른 모델의 알려진 비용을 보존하고 전체 토큰을 중복 합산하지 않는다", () => {
    const totals = addTurn(emptyTotals(), {
      input: 3000,
      model: "gpt-5.5",
      byModel: [
        { input: 1000, model: "gpt-5.5" },
        { input: 1000, model: "gpt-6-astra" },
        { input: 1000, model: "unknown-model" },
      ],
    }, true);
    expect(totals.input).toBe(3000);
    expect(totals.costUsd).toBeCloseTo(0.015);
    expect(totals.costUnknownTurns).toBe(1);
    expect(totals.turns).toBe(0);
  });
});

describe("mergeTotals", () => {
  it("두 누계를 항목별로 더한 새 객체를 반환한다", () => {
    const a = addTurn(emptyTotals(), { input: 100, output: 10, model: "claude-opus-5" });
    const b = addTurn(emptyTotals(), { input: 50, output: 5, model: "llama-3" });
    const merged = mergeTotals(a, b);
    expect(merged.input).toBe(150);
    expect(merged.output).toBe(15);
    expect(merged.turns).toBe(2);
    expect(merged.costUnknownTurns).toBe(1);
    // b의 model이 있으면 우선한다.
    expect(merged.model).toBe("llama-3");
  });

  it("b에 model이 없으면 a의 model을 유지한다", () => {
    const a = addTurn(emptyTotals(), { input: 100, model: "claude-opus-5" });
    const b = emptyTotals();
    expect(mergeTotals(a, b).model).toBe("claude-opus-5");
  });
});

describe("aggregateSeed", () => {
  it("다시 연 세션의 GPT-6.2와 Gemini 비용을 각 사용 시점의 단가로 복원한다", () => {
    const december = Date.UTC(2026, 11, 1);
    const tokens = { byModel: [
      { model: "gpt-6.2-astra", input: 1_000_000, cacheRead: 1_000_000 },
      { model: "gemini-4-carbon-high", output: 1_000_000 },
    ] };
    const records = [record({ at: december - 1, tokens }), record({ at: december, tokens })];
    const { s1 } = aggregateSeed(records, december);
    expect(s1.costUsd).toBeCloseTo(46.8);
    expect(s1.costUnknownTurns).toBe(0);
  });

  it("kind 불문 tokens 존재·at<=maxAt인 레코드만 sessionId별로 합산한다", () => {
    const records: SessionEventRecord[] = [
      // 과거 파일: 토큰이 kind=stop에 실려 있다.
      record({ sessionId: "s1", at: 100, kind: "stop", tokens: { input: 10, model: "claude-opus-5" } }),
      // 신규 파일: 토큰이 kind=usage에 실려 있다 — 둘 다 kind 불문 합산된다.
      record({ sessionId: "s1", at: 200, kind: "usage", tokens: { input: 20, model: "claude-opus-5" } }),
      // tool은 tokens가 없으므로(실제로 안 실림) 자연히 제외된다.
      record({ sessionId: "s1", at: 150, kind: "tool" }),
      // tokens가 없으면 kind가 stop이어도 제외(신규 stop은 tokens가 없다).
      record({ sessionId: "s1", at: 160, kind: "stop" }),
      // at > maxAt이면 제외
      record({ sessionId: "s1", at: 9999, kind: "usage", tokens: { input: 999 } }),
      // 다른 세션은 따로 집계
      record({ sessionId: "s2", at: 50, kind: "stop", tokens: { input: 5, model: "claude-haiku-4-5" } }),
    ];
    const out = aggregateSeed(records, 1000);
    expect(out["s1"].input).toBe(30);
    expect(out["s1"].turns).toBe(2);
    expect(out["s2"].input).toBe(5);
    expect(out["s2"].turns).toBe(1);
  });

  it("usage/stop 혼재에서도 이중 계산이 없다(신규 stop엔 tokens가 없으므로 같은 턴이 두 번 안 잡힌다)", () => {
    const records: SessionEventRecord[] = [
      // 한 턴이 실제로 남기는 신규 기록 모양: usage(토큰 실림) + stop(토큰 없음).
      record({ sessionId: "s1", at: 100, kind: "usage", tokens: { input: 10, model: "claude-opus-5" } }),
      record({ sessionId: "s1", at: 101, kind: "stop" }),
    ];
    const out = aggregateSeed(records, 1000);
    expect(out["s1"].input).toBe(10);
    expect(out["s1"].turns).toBe(1);
  });

  it("해당하는 레코드가 없으면 빈 객체", () => {
    expect(aggregateSeed([], 1000)).toEqual({});
  });

  // partial:true인 usage 레코드(PostToolUse 중간 갱신)는 토큰은
  // 더하되 turns는 안 올린다. partial 필드가 없는 과거 레코드는 false로
  // 취급해 turns를 올린다(하위호환).
  it("partial:true 레코드는 토큰만 더하고 turns는 안 올린다", () => {
    const records: SessionEventRecord[] = [
      record({ sessionId: "s1", at: 100, kind: "usage", tokens: { input: 10, model: "claude-opus-5" }, partial: true }),
      record({ sessionId: "s1", at: 150, kind: "usage", tokens: { input: 5, model: "claude-opus-5" }, partial: true }),
      // 이 턴의 최종 Stop 유래 usage: partial:false로 비로소 turns가 오른다.
      record({ sessionId: "s1", at: 200, kind: "usage", tokens: { input: 2, model: "claude-opus-5" }, partial: false }),
      // partial 필드가 아예 없는 과거 레코드는 false로 취급(하위호환).
      record({ sessionId: "s2", at: 50, kind: "stop", tokens: { input: 7, model: "claude-opus-5" } }),
    ];
    const out = aggregateSeed(records, 1000);
    expect(out["s1"].input).toBe(17);
    expect(out["s1"].turns).toBe(1);
    expect(out["s2"].turns).toBe(1);
  });
});

describe("currentSessionTotals / formatSessionCost", () => {
  it("같은 세션 시드만 실시간 누계에 더한다", () => {
    const live = { ...emptyTotals(), input: 5, turns: 1, costUsd: 0.5 };
    const seed = { bySession: { s1: { ...emptyTotals(), input: 10, turns: 2, costUsd: 1 }, s0: { ...emptyTotals(), input: 99 } } };
    const out = currentSessionTotals({ a: { sessionId: "s1", totals: live } }, seed, "a");
    expect(out?.sessionId).toBe("s1");
    expect(out?.totals.input).toBe(15);
    expect(out?.totals.turns).toBe(3);
    expect(currentSessionTotals({}, seed, "a")).toBeUndefined();
    expect(currentSessionTotals({ a: { sessionId: "s2", totals: live } }, null, "a")?.totals).toBe(live);
  });

  it("미지 단가만 있으면 —, 섞였으면 ~를 붙인다", () => {
    expect(formatSessionCost({ ...emptyTotals(), costUnknownTurns: 1 })).toBe("—");
    expect(formatSessionCost({ ...emptyTotals(), costUsd: 3.456, costUnknownTurns: 1 })).toBe("~$3.46");
    expect(formatSessionCost({ ...emptyTotals(), costUsd: 3.456 })).toBe("$3.46");
  });
});

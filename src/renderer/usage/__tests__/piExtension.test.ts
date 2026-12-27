import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import type { SessionEventTokens } from "@shared/types";

// 앱이 실제로 배포하는 Pi 확장을 가짜 Pi 이벤트/로컬 훅으로 실행한다.
const rust = readFileSync(new URL("../../../../src-tauri/src/session/pi_extension.rs", import.meta.url), "utf8");
const source = rust.split('const PI_EXTENSION_TS: &str = r#"')[1].split('\n"#;')[0];
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });

function fixture() {
  const sent: { source: string | null; tokens?: SessionEventTokens }[] = [];
  const exports: { default?: (pi: unknown) => void } = {};
  runInNewContext(outputText, {
    exports,
    process: { env: { AGENT_OFFICE_SESSION: "s1", AGENT_OFFICE_HOOK_URL: "http://127.0.0.1:1/hook" }, cwd: () => "/w" },
    AbortSignal, setTimeout, clearTimeout,
    fetch: async (url: string, { body }: { body: string }) => {
      sent.push({ source: new URL(url).searchParams.get("source"), ...JSON.parse(body) });
    },
  });
  const handlers = new Map<string, (event: unknown, context: unknown) => void>();
  exports.default!({ on: (name: string, handler: (event: unknown, context: unknown) => void) => handlers.set(name, handler) });
  function emit(name: string, event: unknown = {}, tokens: number | null = 12_000) {
    handlers.get(name)!(event, { getContextUsage: () => ({ tokens, contextWindow: 200_000 }) });
  }
  function reply(input: number, cost: number) {
    emit("message_end", { message: { role: "assistant", model: "custom", usage: { input, output: 7, cost: { total: cost } } } });
  }
  return { sent, emit, reply, usage: () => sent.filter((entry) => entry.tokens) };
}

it("reports a Pi delta before tools finish; parallel tool calls and final settlement do not bill it again", async () => {
  const { emit, reply, sent, usage } = fixture();
  emit("before_agent_start");
  reply(40, 0.0125);
  emit("tool_execution_start", { toolName: "bash" });
  emit("tool_execution_start", { toolName: "read" });
  await vi.waitFor(() => expect(sent).toHaveLength(3));
  expect(usage()).toEqual([expect.objectContaining({ source: "tool", tokens: expect.objectContaining({
    input: 40, context: { tokens: 12_000, window: 200_000 },
    byModel: [expect.objectContaining({ model: "custom", estimatedCostNanoUsd: 12_500_000 })],
  }) })]);

  // Interrupted after tools: close the turn anyway, with fresh context and no extra cost.
  emit("agent_settled", {}, null);
  emit("session_shutdown");
  await vi.waitFor(() => expect(sent).toHaveLength(4));
  expect(usage()[1]).toMatchObject({ source: "stop", tokens: {
    input: 0, output: 0, byModel: [], context: { window: 200_000 },
  } });
  expect(usage()[1].tokens?.context?.tokens).toBeUndefined();
});

it("settles unreported tokens only, leaving unknown Pi costs for the app to price", async () => {
  const { emit, reply, usage } = fixture();
  emit("before_agent_start");
  reply(40, 0.0125);
  emit("tool_execution_start");
  reply(5, 0);
  reply(3, 0.001);
  emit("agent_settled", {}, 13_000);
  await vi.waitFor(() => expect(usage()).toHaveLength(2));
  const last = usage()[1];
  expect(last).toMatchObject({ source: "stop", tokens: {
    input: 8, context: { tokens: 13_000, window: 200_000 },
    byModel: [{ input: 5 }, { input: 3, estimatedCostNanoUsd: 1_000_000 }],
  } });
  expect(last.tokens?.byModel?.[0].estimatedCostNanoUsd).toBeUndefined();
});

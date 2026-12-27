// src-tauri/src/session/pi_extension.rs
//
// Pi(pi.dev) CLI 작업상태 감지용 확장 파일 배포.
// Claude Code는 세션별 `--settings` 훅 파일이 필요하지만(notification::hook_settings),
// Pi는 세션id/포트를 프로세스 env(AGENT_OFFICE_SESSION / AGENT_OFFICE_HOOK_URL)에서
// 읽는 정적 확장 하나로 충분하다 — 따라서 세션별 write/cleanup이 없고
// `zsh_wrapper::write_shim`(session::zsh_wrapper)과 동일하게 정적 파일을 blind
// overwrite한다. `pi()` 셸 래퍼(zsh/bash/PowerShell)가 이 파일 경로를 `-e`로
// 주입하면, 확장이 Pi 라이프사이클 이벤트를 기존 `/hook` 엔드포인트로 POST한다
// (다운스트림 hook_server/hub/turnReducer 무수정 재사용).
//
// 매핑(pi v0.84.2 실측 재확정 — 최초 설계는 v0.80.3 기준):
//   before_agent_start  → source=prompt {"prompt": ..., "cwd": ...}
//   tool_execution_start→ source=tool   {"tool_name": ..., "tool_input": {...}, "tokens":{…}}
//   message_end(assistant, 5s 스로틀)
//                       → source=tool   {"assistant": "..."}
//   agent_settled       → source=stop   {"message":"Pi finished a task","tokens":{…}}
//   session_shutdown    → source=stop   {"message":"Pi session ended"} (열린 턴일 때만)
//
// pi 1.7.0에서 더한 것(실측):
//   - 질문 도구 `ask_user_question`(Claude AskUserQuestion 모양)과 다른 확장의
//     `ctx.ui.select/confirm/input` 감싸기 → `/permission?agent=pi` 장기 대기로 웹·대화
//     보기의 답을 받고, 터미널 대화상자와 경주해 진 쪽은 AbortSignal로 거둔다.
//
// 턴 사용량: assistant `message_end`의 usage를 모델별로 모아 도구 시작과 stop에 델타로 전송.
//
// v1 대비 바뀐 것(1·2는 v0.84.2 코드/실측 근거, 3은 앱 재시작 회귀):
//
// 1. 완료 신호를 `agent_end` → `agent_settled`로 옮겼다. `agent_end`는 *에이전트
//    루프 한 번*이 끝날 때마다 나오고, pi는 자동 재시도(재시도 가능한 API 오류)·
//    자동 컨텍스트 압축·스트리밍 중 큐잉된 후속 메시지가 있으면 같은 사용자 요청
//    안에서 루프를 다시 돌린다(agent-session.js `_runAgentPrompt`의
//    `while (await this._handlePostAgentRun()) await this.agent.continue()`).
//    즉 `agent_end`로 정산하면 아직 일하는 중에 캐릭터가 idle이 되고 "완료" 알림이
//    먼저 뜬다. `agent_settled`는 그 루프의 `finally`에서 정확히 한 번 발화하며
//    (ESC 중단·오류 종료 포함) "더 이상 자동 후속이 없다"를 뜻한다.
//    `agent_settled`가 없는 pi 버전을 위해 `agent_end` 지연 폴백만 남겨 둔다.
// 2. 도구 하트비트를 `tool_execution_end` → `tool_execution_start`로 옮겼다.
//    end 이벤트에는 `args`가 없어(ToolExecutionEndEvent = toolCallId/toolName/
//    result/isError) 라벨에 "지금 무엇을 하는 중"을 실을 수 없고, start가 더 이른
//    시점이라 오래 걸리는 도구에서도 즉시 working으로 보인다.
//
// 3. 스테일 포트 재시도를 넣었다(2026-08-29). 옵저버 서버는 매 실행마다 포트
//    0으로 바인딩하므로 앱을 껐다 켜면 포트가 바뀌는데, 입양된 세션의 env
//    (`AGENT_OFFICE_HOOK_URL`)는 스폰 시점 포트를 그대로 들고 있다. claude/
//    codex 훅은 Rust forwarder가 `AGENT_OFFICE_APP_DATA/observer-port`를 읽어
//    1회 재시도하지만(observer/forwarder.rs), pi 확장은 node fetch로 직접
//    POST하고 실패를 삼켜 버려서 **앱 재시작 뒤 입양된 pi 세션만 조용히
//    관찰 불가**가 됐다. 이제 확장도 같은 포트 파일을 읽어 1회 재시도하고,
//    성공한 URL을 이후 POST에도 쓴다.

use std::io;
use std::path::{Path, PathBuf};

/// pi 프로세스 내에서 jiti로 로드되는 확장 소스(default export 팩토리).
/// pi 패키지에서 타입을 import하지 않는다(버전 드리프트 격리) — ExtensionAPI는
/// 구조적 타이핑(`pi: any`)으로만 쓴다. env(HOOK_URL/SESSION)가 없으면 전부
/// no-op이라 agent-office 밖에서 사용자가 이 확장을 로드해도 무해하다.
const PI_EXTENSION_TS: &str = r#"// agent-office-pi.ts — agent-office가 생성. 편집 금지(부팅 시 덮어씀).
// Pi 라이프사이클 이벤트를 agent-office 로컬 훅 서버로 POST해 작업상태를 알린다.
export default function agentOffice(pi: any) {
  const session = process.env.AGENT_OFFICE_SESSION;
  let url = process.env.AGENT_OFFICE_HOOK_URL;
  if (!url || !session) return; // agent-office 밖: 완전 no-op

  const g = globalThis as any;
  if (g.__AGENT_OFFICE_PI_HOOKED__) return; // -e 중복 지정 방어
  g.__AGENT_OFFICE_PI_HOOKED__ = true;

  // 스테일 포트 재시도(observer/forwarder.rs와 같은 계약). 옵저버 서버는 매
  // 실행마다 포트 0으로 바인딩하므로 앱을 껐다 켜면 포트가 바뀌는데, 입양된
  // 세션의 env는 스폰 시점 포트를 그대로 들고 있다 — claude/codex는 Rust
  // forwarder가 포트 파일을 읽어 재시도하지만 pi 확장은 여기서 직접 해야 한다.
  // 실패하면 재시도만 포기(관찰은 부가 기능이라 pi 동작에 영향 없음).
  const fs = (process as any).getBuiltinModule?.("node:fs");
  const appData = process.env.AGENT_OFFICE_APP_DATA;
  const portFileUrl = (): string | undefined => {
    if (!fs || !appData) return undefined;
    try {
      const text = String(fs.readFileSync(`${appData}/observer-port`, "utf8")).trim();
      const port = Number.parseInt(text, 10);
      if (!Number.isInteger(port) || port <= 0 || port > 65535) return undefined;
      const parsed = new URL(url as string);
      // 루프백 평문만 — forwarder의 parse_local_hook_url과 같은 제약.
      if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1") return undefined;
      parsed.port = String(port);
      return parsed.toString();
    } catch {
      return undefined;
    }
  };

  const send = (target: string, source: string, body: unknown) =>
    fetch(`${target}?session=${session}&source=${source}&agent=pi`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(2000),
    });

  // POST 직렬화 큐: prompt→tool 역전으로 백엔드 at 타임스탬프가 뒤집히는 것 방지.
  let chain: Promise<unknown> = Promise.resolve();
  const post = (source: string, body: unknown) => {
    chain = chain.then(async () => {
      try {
        await send(url as string, source, body);
        return;
      } catch { /* 연결 실패 — 아래에서 최신 포트로 1회 재시도 */ }
      const retry = portFileUrl();
      if (!retry || retry === url) return; // 앱이 내려가 있어도 pi는 무사
      try {
        await send(retry, source, body);
        url = retry; // 이후 POST는 곧장 새 포트로
      } catch { /* 그래도 안 되면 조용히 포기 */ }
    });
  };

  // 핸들러 예외가 pi 턴을 깨지 않도록 등록·호출 양쪽을 감싼다.
  const on = (ev: string, fn: (e: any, ctx: any) => void) => {
    try {
      pi.on(ev, (e: any, ctx: any) => {
        try { fn(e, ctx); } catch { /* 관찰 실패는 삼킨다 */ }
      });
    } catch { /* 미래 pi에서 이벤트가 사라져도 생존 */ }
  };

  // ── 질문·대화상자 중계 ────────────────────────────────────────────
  // 앱의 `/permission`(권한 중계 대기열, observer/permission.rs)에 Claude AskUserQuestion과 같은
  // 모양으로 올려 웹 상태판·앱 대화 보기의 답을 기다린다. 터미널 대화상자도 함께 띄워 먼저 답한
  // 쪽이 이긴다 — 진 쪽은 AbortSignal로 거둔다(fetch를 끊으면 앱 대기열에서도 내려간다).
  // 앱이 없거나 웹에서 닫으면(빈 답) 터미널 대화상자로만 계속 기다린다.
  const permissionUrl = (hook: string) => hook.replace(/\/hook$/, "/permission");
  const askApp = async (tool_name: string, tool_input: unknown, signal: AbortSignal): Promise<any> => {
    await chain; // 앞서 보낸 tool·내레이션 POST가 '답을 기다림'을 덮어쓰지 않게 순서를 지킨다
    const targets = [url as string];
    const retry = portFileUrl();
    if (retry && retry !== url) targets.push(retry);
    for (const target of targets) {
      if (signal.aborted) return undefined;
      try {
        const res = await fetch(`${permissionUrl(target)}?session=${session}&agent=pi`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tool_name, tool_input }),
          signal,
        });
        const text = (await res.text()).trim();
        return text ? JSON.parse(text)?.hookSpecificOutput?.decision : undefined;
      } catch {
        if (signal.aborted) return undefined;
      }
    }
    return undefined;
  };

  const anySignal = (a: AbortSignal | undefined, b: AbortSignal): AbortSignal => {
    if (!a) return b;
    const any = (AbortSignal as any).any;
    if (typeof any === "function") return any([a, b]);
    const c = new AbortController();
    const stop = () => c.abort();
    a.addEventListener("abort", stop, { once: true });
    b.addEventListener("abort", stop, { once: true });
    return c.signal;
  };

  const NEVER = new Promise<never>(() => {});
  const relay = async <T,>(
    tool_name: string,
    tool_input: unknown,
    terminal: ((signal: AbortSignal) => Promise<T>) | undefined,
    fromWeb: (decision: any) => T,
    cancelled: T,
    outer?: AbortSignal,
  ): Promise<T> => {
    if (outer?.aborted) return cancelled;
    const web = new AbortController();
    const term = new AbortController();
    const stop = () => { web.abort(); term.abort(); };
    outer?.addEventListener?.("abort", stop, { once: true });
    try {
      const fromApp = askApp(tool_name, tool_input, web.signal).then((d) => ({ web: true as const, d, v: cancelled }));
      const fromTerm = terminal
        ? terminal(term.signal).then((v) => ({ web: false as const, d: undefined, v }), () => ({ web: false as const, d: undefined, v: cancelled }))
        : NEVER;
      const first = await Promise.race([fromApp, fromTerm]);
      if (first.web && first.d && !outer?.aborted) {
        term.abort();
        post("tool", {}); // 답을 받았다 — 다시 작업 중
        return fromWeb(first.d);
      }
      if (first.web) {
        if (!terminal || outer?.aborted) return cancelled;
        return (await fromTerm).v;
      }
      web.abort();
      post("tool", {});
      return first.v;
    } finally {
      outer?.removeEventListener?.("abort", stop);
    }
  };

  const answerOf = (d: any, question: string): string | undefined =>
    d?.behavior === "allow" ? String(d?.updatedInput?.answers?.[question] ?? "").trim() || undefined : undefined;
  const asQuestion = (question: string, labels: string[]) => ({
    questions: [{ question, options: labels.map((label) => ({ label })), multiSelect: false }],
  });

  // 다른 확장이 띄우는 select·confirm·input도 중계한다. pi의 ctx.ui는 모든 확장이 같은 객체를
  // 보므로(runner.uiContext) 그 객체의 세 함수를 감싼다. 원래 함수는 ORIG에 두고 질문 도구가 쓴다.
  // pi가 UI 객체를 바꾸면(세션 교체·reload) 다음 이벤트에서 새 객체를 다시 감싼다.
  const ORIG = Symbol.for("agent-office.pi.ui");
  const patchUI = (ctx: any) => {
    let ui: any;
    try {
      if (!ctx?.hasUI) return;
      ui = ctx.ui;
    } catch { return; }
    if (!ui || ui[ORIG]) return;
    const orig = { select: ui.select, confirm: ui.confirm, input: ui.input };
    if (![orig.select, orig.confirm, orig.input].every((f) => typeof f === "function")) return;
    const opt = (opts: any, signal: AbortSignal) => ({ ...(opts ?? {}), signal: anySignal(opts?.signal, signal) });
    ui[ORIG] = orig;
    ui.select = (title: string, options: string[], opts?: any) => {
      const labels = (options ?? []).map(String);
      const q = String(title ?? "");
      return relay("AskUserQuestion", asQuestion(q, labels),
        (s) => orig.select.call(ui, title, options, opt(opts, s)),
        (d) => { const a = answerOf(d, q); return a !== undefined && labels.includes(a) ? a : undefined; },
        undefined, opts?.signal);
    };
    ui.confirm = (title: string, message: string, opts?: any) => {
      const q = [String(title ?? ""), String(message ?? "")].filter((s) => s.trim()).join("\n\n");
      return relay("AskUserQuestion", asQuestion(q, ["Yes", "No"]),
        (s) => orig.confirm.call(ui, title, message, opt(opts, s)),
        (d) => /^(y|yes|ok|예|네|응)\b/i.test(answerOf(d, q) ?? ""),
        false, opts?.signal);
    };
    ui.input = (title: string, placeholder?: string, opts?: any) => {
      const q = String(title ?? "");
      return relay("AskUserQuestion", asQuestion(q, []),
        (s) => orig.input.call(ui, title, placeholder, opt(opts, s)),
        (d) => answerOf(d, q), undefined, opts?.signal);
    };
  };

  // 질문 도구. pi에는 기본 질문 도구가 없어 앱이 Claude AskUserQuestion과 같은 모양으로 단다.
  const QUESTION_TOOL = "ask_user_question";
  const askInTerminal = async (ui: any, questions: any[], signal: AbortSignal) => {
    const o = ui[ORIG] ?? ui;
    const opts = { signal };
    const answers: Record<string, string> = {};
    for (const q of questions) {
      if (signal.aborted) return undefined;
      const labels: string[] = (q.options ?? []).map((x: any) => String(x?.label ?? "")).filter(Boolean);
      const title = q.header ? `[${q.header}] ${q.question}` : q.question;
      let answer: string | undefined;
      if (labels.length && !q.multiSelect) {
        const OTHER = "✎ Type my own answer";
        const picked = await o.select.call(ui, title, [...labels, OTHER], opts);
        answer = picked === OTHER ? await o.input.call(ui, title, "Your answer", opts) : picked;
      } else if (labels.length) {
        const list = labels.map((l, i) => `${i + 1}) ${l}`).join("   ");
        const raw: string | undefined = await o.input.call(ui, `${title}\n${list}`, "Numbers separated by commas, or your own answer", opts);
        answer = raw && /^[\d,\s]+$/.test(raw)
          ? raw.split(/[,\s]+/).map(Number).filter((n) => labels[n - 1]).map((n) => labels[n - 1]).join(", ")
          : raw;
      } else {
        answer = await o.input.call(ui, title, "Your answer", opts);
      }
      if (!answer || !String(answer).trim()) return undefined;
      answers[q.question] = String(answer).trim();
    }
    return answers;
  };
  try {
    pi.registerTool({
      name: QUESTION_TOOL,
      label: "Ask user",
      description:
        "Ask the user one to four questions, each with a few options, and wait for the answers. The user answers in the terminal or from the Agent Office web dashboard and can always type their own answer instead of picking an option.",
      promptSnippet: "Ask the user questions with options and wait for the answers",
      promptGuidelines: [
        "Use ask_user_question when you need the user's decision or a missing detail to continue, instead of guessing.",
      ],
      parameters: {
        type: "object",
        properties: {
          questions: {
            type: "array",
            minItems: 1,
            maxItems: 4,
            items: {
              type: "object",
              properties: {
                question: { type: "string", description: "The complete question" },
                header: { type: "string", description: "Very short label, at most 12 characters" },
                options: {
                  type: "array",
                  description: "Two to four choices",
                  items: {
                    type: "object",
                    properties: { label: { type: "string" }, description: { type: "string" } },
                    required: ["label"],
                  },
                },
                multiSelect: { type: "boolean", description: "Allow picking more than one option" },
              },
              required: ["question", "options"],
            },
          },
        },
        required: ["questions"],
      },
      executionMode: "sequential",
      async execute(_id: string, params: any, signal: AbortSignal | undefined, _onUpdate: unknown, ctx: any) {
        const questions = (Array.isArray(params?.questions) ? params.questions : [])
          .filter((q: any) => q && typeof q.question === "string" && q.question.trim())
          .slice(0, 4)
          .map((q: any) => ({
            question: q.question.trim(),
            ...(typeof q.header === "string" && q.header.trim() ? { header: q.header.trim() } : {}),
            options: (Array.isArray(q.options) ? q.options : [])
              .map((o: any) => (typeof o === "string" ? { label: o } : o))
              .filter((o: any) => o && typeof o.label === "string" && o.label.trim())
              .map((o: any) => ({ label: o.label.trim(), ...(typeof o.description === "string" && o.description.trim() ? { description: o.description.trim() } : {}) })),
            multiSelect: q.multiSelect === true,
          }));
        if (!questions.length) throw new Error("ask_user_question needs at least one question");
        patchUI(ctx);
        let ui: any;
        try { ui = ctx?.hasUI ? ctx.ui : undefined; } catch { ui = undefined; }
        const answers = await relay<Record<string, string> | undefined>(
          "AskUserQuestion",
          { questions },
          ui ? (s) => askInTerminal(ui, questions, s) : undefined,
          (d) => (d?.behavior === "allow" && d?.updatedInput?.answers && typeof d.updatedInput.answers === "object" ? d.updatedInput.answers : undefined),
          undefined,
          signal,
        );
        if (!answers) {
          return { content: [{ type: "text", text: "The user dismissed the question without answering." }], details: { answers: null } };
        }
        const text = questions.map((q: any) => `${q.question}\n→ ${answers[q.question] ?? ""}`).join("\n\n");
        return { content: [{ type: "text", text: `The user answered:\n\n${text}` }], details: { answers } };
      },
    });
  } catch { /* 도구를 달 수 없는 pi — 관찰은 그대로 */ }

  // message_end는 전사에 쓰기 전이다. 도구 시작/정산에서 델타를 보내면 Pi의
  // 컨텍스트 추정치에도 그 응답이 반영되고, 오래 걸리는 도구 뒤까지 기다리지 않는다.
  type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };
  type UsageRow = Usage & { model?: string; estimatedCostNanoUsd?: number };
  const usage = new Map<string, UsageRow>();
  let lastUsageModel: string | undefined;
  let sentPartial = false;
  const tokenCount = (v: unknown): number =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0;
  const addUsage = (message: any) => {
    const u = message?.usage;
    if (!u) return;
    const input = tokenCount(u.input), output = tokenCount(u.output);
    const cacheRead = tokenCount(u.cacheRead), cacheWrite = tokenCount(u.cacheWrite);
    const cost = tokenCount(Math.round(u.cost?.total * 1e9));
    if (!input && !output && !cacheRead && !cacheWrite && !cost) return;
    const model = typeof message.model === "string" ? message.model : undefined;
    lastUsageModel = model;
    // Pi가 가격을 모르면 cost.total도 0이다. 같은 모델이어도 이 경우는
    // 별도 행으로 두어 앱의 요율표로 그 몫만 계산할 수 있게 한다.
    const key = JSON.stringify([model, cost > 0]);
    const row: UsageRow = usage.get(key) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, model };
    row.input += input;
    row.output += output;
    row.cacheRead += cacheRead;
    row.cacheWrite += cacheWrite;
    if (cost) row.estimatedCostNanoUsd = (row.estimatedCostNanoUsd ?? 0) + cost;
    usage.set(key, row);
  };

  const contextUsage = (ctx: any) => {
    try {
      const snapshot = ctx?.getContextUsage?.();
      const window = tokenCount(snapshot?.contextWindow);
      if (!window) return undefined;
      const used = snapshot.tokens;
      // 압축 직후 Pi는 사용 토큰을 모를 수 있다(null). 0으로 표시하지 않는다.
      return { window, ...(typeof used === "number" && Number.isSafeInteger(used) && used >= 0 ? { tokens: used } : {}) };
    } catch { return undefined; } // 이전 Pi 버전/이미 교체된 ctx에서도 토큰은 전송한다.
  };

  const takeUsage = (ctx: any, final = false) => {
    if (!usage.size && !(final && sentPartial)) return undefined;
    const rows = [...usage.values()];
    usage.clear();
    const sum = (k: keyof Usage) => rows.reduce((a, r) => a + r[k], 0);
    return {
      input: sum("input"), output: sum("output"), cacheRead: sum("cacheRead"), cacheWrite: sum("cacheWrite"),
      model: lastUsageModel, byModel: rows, context: contextUsage(ctx),
    };
  };

  on("session_start", (_e, ctx) => patchUI(ctx));
  on("turn_start", (_e, ctx) => patchUI(ctx));

  // assistant 메시지 content에서 텍스트 블록만 이어 붙인다(toolCall/thinking 제외).
  const assistantText = (content: any): string => {
    if (typeof content === "string") return content.trim();
    if (!Array.isArray(content)) return "";
    return content
      .filter((b: any) => b && b.type === "text" && typeof b.text === "string")
      .map((b: any) => b.text)
      .join(" ")
      .trim();
  };

  const NARRATION_INTERVAL_MS = 5000; // 내레이션 스로틀(claude 전사 tail과 같은 간격)
  const AGENT_END_FALLBACK_MS = 1500; // agent_settled 없는 pi 대비 폴백 지연

  let runOpen = false;   // 사용자 요청 1건이 진행 중인가
  let sawSettled = false; // 이 프로세스에서 agent_settled를 본 적이 있는가
  let endFallback: any;
  let lastNarrationAt = 0;

  const finishRun = (message: string, ctx: any) => {
    if (endFallback) { clearTimeout(endFallback); endFallback = undefined; }
    if (!runOpen) return; // 이미 정산됨 — 중복 완료 알림 금지
    runOpen = false;
    post("stop", { message, tokens: takeUsage(ctx, true) });
  };

  on("before_agent_start", (e, ctx) => {
    patchUI(ctx);
    runOpen = true;
    lastNarrationAt = 0;
    sentPartial = false;
    lastUsageModel = undefined;
    usage.clear();
    post("prompt", { prompt: e?.prompt ?? "", cwd: process.cwd() });
  });

  on("tool_execution_start", (e, ctx) => {
    patchUI(ctx);
    const tokens = runOpen ? takeUsage(ctx) : undefined;
    if (tokens) sentPartial = true;
    post("tool", { tool_name: e?.toolName ?? "", tool_input: e?.args ?? {}, tokens });
  });

  on("message_end", (e) => {
    if (!runOpen) return;
    const message = e?.message;
    if (!message || message.role !== "assistant") return;
    addUsage(message);
    const now = Date.now();
    if (now - lastNarrationAt < NARRATION_INTERVAL_MS) return;
    const text = assistantText(message.content);
    if (!text) return;
    lastNarrationAt = now;
    post("tool", { assistant: text });
  });

  // agent_end는 한 요청 안에서도 여러 번(재시도/압축/큐 소진) 나온다 — 완료 신호가
  // 아니다. agent_settled가 없는 pi 버전에서만 지연 폴백으로 쓴다.
  on("agent_end", (_e, ctx) => {
    if (sawSettled || !runOpen) return;
    if (endFallback) clearTimeout(endFallback);
    endFallback = setTimeout(() => {
      endFallback = undefined;
      if (!sawSettled) finishRun("Pi finished a task", ctx);
    }, AGENT_END_FALLBACK_MS);
    endFallback?.unref?.();
  });

  on("agent_settled", (_e, ctx) => {
    sawSettled = true;
    finishRun("Pi finished a task", ctx);
  });

  // 안전망: 열린 턴을 남긴 채 pi가 내려가면(quit/reload/new/resume/fork) 정산한다.
  // 이미 정산됐으면 finishRun이 무시하므로 평범한 종료에서 헛알림이 뜨지 않는다.
  on("session_shutdown", (_e, ctx) => finishRun("Pi session ended", ctx));
}
"#;

const EXTENSION_FILENAME: &str = "agent-office-pi.ts";

/// Writes the static Pi extension into `base` (created if missing), overwriting
/// any existing copy — content is static, so blind overwrite is fine (same
/// pattern as `zsh_wrapper::write_shim`). Returns the extension FILE path (the
/// value injected as env `AGENT_OFFICE_PI_EXT`), not the directory.
///
/// 리뷰 지적(kilo 작업 병행 수정): write는 같은 디렉터리에 임시 파일로 쓴 뒤
/// rename으로 원자화한다(`observer/claude.rs`의 훅 설정 temp+rename과 같은
/// 취지) — 이 파일은 부팅·세션 준비마다 blind overwrite되므로, write 도중
/// 죽거나 다른 준비와 겹치면 절반만 쓰인 파일을 pi가 그대로 읽을 위험이 있다.
/// 임시 파일 이름에 uuid를 섞는다 — 고정 이름을 쓰면 app_data 없는 구성에서
/// 동시에 도는 여러 세션 준비가 같은 임시 파일을 두고 경합해, 한쪽이
/// rename한 직후 다른 쪽이 이미 사라진 파일을 rename하려다 ENOENT로
/// 실패하는 레이스가 생긴다(병렬 테스트에서 실제 재현).
pub fn write_extension(base: &Path) -> io::Result<PathBuf> {
    std::fs::create_dir_all(base)?;
    let p = base.join(EXTENSION_FILENAME);
    let tmp = p.with_file_name(format!("{EXTENSION_FILENAME}.tmp-{}", uuid::Uuid::new_v4()));
    std::fs::write(&tmp, PI_EXTENSION_TS)
        .and_then(|()| std::fs::rename(&tmp, &p))
        .map_err(|error| {
            let _ = std::fs::remove_file(&tmp);
            error
        })?;
    Ok(p)
}

/// 확장 파일을 담는 디렉터리. claude 훅 설정(`<app_data>/observer/claude`)과
/// 같은 결로 `<app_data>/observer/pi`를 쓴다.
pub fn extension_dir(app_data: &Path) -> PathBuf {
    app_data.join("observer").join("pi")
}

/// 확장 파일을 안정 경로에 써 넣고 그 경로(env `AGENT_OFFICE_PI_EXT`에 실리는
/// 값)를 돌려준다. 세션마다 불러도 안전하다 — 내용이 정적이라 매번 같은 파일을
/// 덮어쓴다.
///
/// 이슈 #40과 같은 이유로 **app_data**가 정본 위치다. 예전에는 OS temp
/// (`<tmp>/agent-office/pi`)에 뒀는데, 앱이 꺼진 사이 시스템 청소로 파일이
/// 사라지면 입양된 세션의 `AGENT_OFFICE_PI_EXT`가 없는 경로를 가리켜 래퍼
/// 가드가 pi를 관찰 없이 띄웠다(`pi -e <없는 경로>`는 하드 실패라 가드가 있다).
/// app_data는 앱 수명주기가 소유하고, 부팅 때 `lib.rs`가 한 번 다시 써 두므로
/// 입양된 세션의 env 경로가 계속 유효하다.
///
/// `app_data`가 None이면(테스트·app_data 없는 구성) 예전 temp 경로로 떨어진다 —
/// 관찰은 되지만 청소에 취약한 예전 동작 그대로다.
pub fn ensure_extension(app_data: Option<&Path>) -> io::Result<PathBuf> {
    let base = match app_data {
        Some(dir) => extension_dir(dir),
        None => std::env::temp_dir().join("agent-office").join("pi"),
    };
    write_extension(&base)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch_dir() -> PathBuf {
        std::env::temp_dir().join(format!("agent-office-pi-ext-test-{}", uuid::Uuid::new_v4()))
    }

    #[test]
    fn write_extension_creates_the_ts_file_and_returns_its_path() {
        let base = scratch_dir();
        let p = write_extension(&base).expect("write_extension succeeds");

        assert_eq!(p, base.join("agent-office-pi.ts"));
        assert!(p.is_file(), "extension file must exist");
        let contents = std::fs::read_to_string(&p).unwrap();
        assert_eq!(contents, PI_EXTENSION_TS, "file must contain the embedded source verbatim");

        let _ = std::fs::remove_dir_all(&base);
    }

    /// 이슈 #40과 같은 취지: 확장 파일의 정본 위치는 app_data다. OS temp는 앱이
    /// 꺼진 사이 청소될 수 있어, 입양된 세션의 `AGENT_OFFICE_PI_EXT`가 없는
    /// 경로를 가리키면 래퍼 가드가 pi를 관찰 없이 띄운다.
    #[test]
    fn ensure_extension_writes_under_app_data_when_given_one() {
        let app_data = scratch_dir();
        let p = ensure_extension(Some(&app_data)).expect("ensure_extension succeeds");

        assert_eq!(p, app_data.join("observer").join("pi").join(EXTENSION_FILENAME));
        assert!(p.is_file());
        assert_eq!(extension_dir(&app_data), p.parent().unwrap());

        let _ = std::fs::remove_dir_all(&app_data);
    }

    /// app_data가 없는 구성(테스트 등)은 예전 temp 경로로 떨어진다 — 관찰은
    /// 되되 청소에 취약한 예전 동작 그대로.
    #[test]
    fn ensure_extension_falls_back_to_os_temp_without_app_data() {
        let p = ensure_extension(None).expect("temp fallback succeeds");

        assert_eq!(
            p,
            std::env::temp_dir()
                .join("agent-office")
                .join("pi")
                .join(EXTENSION_FILENAME),
        );
        assert!(p.is_file());
    }

    #[test]
    fn write_extension_is_idempotent_and_overwrites_cleanly() {
        let base = scratch_dir();
        write_extension(&base).unwrap();
        let p = write_extension(&base).expect("2nd write must not error");
        assert!(p.is_file());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn extension_source_subscribes_to_the_confirmed_events() {
        for ev in [
            "before_agent_start",
            "tool_execution_start",
            "message_end",
            "agent_end",
            "agent_settled",
            "session_shutdown",
        ] {
            assert!(PI_EXTENSION_TS.contains(ev), "extension must subscribe to `{ev}`");
        }
    }

    /// 완료 판정 회귀 방지: `agent_settled`가 완료 신호이고 `agent_end`는 폴백
    /// 경로(지연 + sawSettled 가드)로만 쓰여야 한다. `agent_end`가 다시 직접
    /// stop을 쏘면 재시도/압축/큐 소진 중에 캐릭터가 idle로 튄다.
    #[test]
    fn extension_source_settles_on_agent_settled_not_agent_end() {
        assert!(PI_EXTENSION_TS.contains("sawSettled"));
        assert!(PI_EXTENSION_TS.contains("AGENT_END_FALLBACK_MS"));
        assert!(
            PI_EXTENSION_TS.contains("on(\"agent_settled\", "),
            "agent_settled must be the settle path",
        );
        assert!(
            !PI_EXTENSION_TS.contains("on(\"agent_end\", () => post(\"stop\""),
            "agent_end must not post stop directly",
        );
    }

    /// 앱 재시작 회귀 방지: 옵저버 포트는 매 실행 새로 잡히므로 입양된 세션의
    /// `AGENT_OFFICE_HOOK_URL`은 죽은 포트를 가리킨다. 확장이 forwarder와 같은
    /// 포트 파일 재시도를 갖고 있어야 pi만 조용히 관찰 불가가 되지 않는다.
    #[test]
    fn extension_source_retries_on_the_observer_port_file() {
        assert!(PI_EXTENSION_TS.contains("AGENT_OFFICE_APP_DATA"));
        assert!(PI_EXTENSION_TS.contains("observer-port"));
        // 재시도 성공 시 새 URL을 계속 쓴다(매번 죽은 포트를 먼저 때리지 않도록).
        assert!(PI_EXTENSION_TS.contains("url = retry"));
        // forwarder의 parse_local_hook_url과 같은 루프백 평문 제약.
        assert!(PI_EXTENSION_TS.contains("127.0.0.1"));
    }

    /// 질문 도구와 대화상자 중계: 앱 `/permission`에 AskUserQuestion 모양으로 올리고, 터미널과
    /// 경주해 진 쪽을 AbortSignal로 거두고, 다른 확장의 select·confirm·input도 감싼다.
    #[test]
    fn extension_source_relays_questions_and_dialogs_to_the_app() {
        assert!(PI_EXTENSION_TS.contains("name: QUESTION_TOOL"));
        assert!(PI_EXTENSION_TS.contains("const QUESTION_TOOL = \"ask_user_question\""));
        assert!(PI_EXTENSION_TS.contains("/permission"));
        assert!(PI_EXTENSION_TS.contains("&agent=pi`"));
        assert!(PI_EXTENSION_TS.contains("\"AskUserQuestion\""));
        assert!(PI_EXTENSION_TS.contains("hookSpecificOutput?.decision"));
        for f in ["ui.select = ", "ui.confirm = ", "ui.input = "] {
            assert!(PI_EXTENSION_TS.contains(f), "must wrap {f}");
        }
        assert!(PI_EXTENSION_TS.contains("term.abort()"));
        assert!(PI_EXTENSION_TS.contains("web.abort()"));
    }

    #[test]
    fn extension_source_guards_env_and_double_load_and_tags_agent() {
        // env 가드: agent-office 밖에서 no-op
        assert!(PI_EXTENSION_TS.contains("AGENT_OFFICE_HOOK_URL"));
        assert!(PI_EXTENSION_TS.contains("AGENT_OFFICE_SESSION"));
        // -e 중복 지정 방어
        assert!(PI_EXTENSION_TS.contains("__AGENT_OFFICE_PI_HOOKED__"));
        // 후일 CLI 구분용 선제 태깅
        assert!(PI_EXTENSION_TS.contains("&agent=pi"));
        // jiti default-export 팩토리 계약 (loader.js가 함수 여부만 확인)
        assert!(PI_EXTENSION_TS.contains("export default function"));
    }

    #[test]
    fn extension_source_posts_the_three_downstream_sources_with_label_payloads() {
        assert!(PI_EXTENSION_TS.contains("post(\"prompt\""));
        assert!(PI_EXTENSION_TS.contains("post(\"tool\""));
        assert!(PI_EXTENSION_TS.contains("post(\"stop\""));
        // 라벨 파이프라인이 읽는 body 키(observer::event 의 파서와 짝)
        assert!(PI_EXTENSION_TS.contains("cwd: process.cwd()"));
        assert!(PI_EXTENSION_TS.contains("tool_name:"));
        assert!(PI_EXTENSION_TS.contains("tool_input:"));
        assert!(PI_EXTENSION_TS.contains("assistant: text"));
    }
}

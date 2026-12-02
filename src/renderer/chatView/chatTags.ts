// src/renderer/chatView/chatTags.ts
//
// 대화 보기의 순수 로직: 글 속 http(s) 주소 찾기, 사람 쪽 말에 섞인 CLI 감싸기 태그 조각
// (Rust `webdash::wrapped`)의 요약·펼침 규칙. 웹 상태판 `web/dash.js`의 `linkify`·`tagCard`와 같은 규칙이다.
import type { ChatLogItem, ChatPart } from "@shared/types";

export type ChatTagPart = Extract<ChatPart, { type: "tag" }>;

/** 글 조각. `url`이 있으면 그 주소로 가는 링크다. */
export interface LinkPiece {
  text: string;
  url?: string;
}

// 주소 문자는 ASCII만 본다 — "https://x.com에서"의 조사가 주소에 붙지 않게.
const URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]+/g;
const CLOSERS: Record<string, string> = { ")": "(", "]": "[" };

/** 끝에 붙은 문장부호와 짝 없는 닫는 괄호를 뗀다. */
function trimUrl(url: string): string {
  for (;;) {
    const c = url.slice(-1);
    const open = CLOSERS[c];
    if (".,;:!?*_~".includes(c) || (open && url.split(open).length < url.split(c).length)) url = url.slice(0, -1);
    else return url;
  }
}

/** 글을 주소와 나머지로 나눈다. 주소가 없으면 조각 하나. */
export function splitLinks(text: string): LinkPiece[] {
  const out: LinkPiece[] = [];
  let at = 0;
  for (const m of text.matchAll(URL_RE)) {
    const index = m.index ?? 0;
    if (index < at) continue;
    const url = trimUrl(m[0]);
    if (!/^https?:\/\/[^/?#]/.test(url)) continue;
    if (index > at) out.push({ text: text.slice(at, index) });
    out.push({ text: url, url });
    at = index + url.length;
  }
  if (at < text.length || !out.length) out.push({ text: text.slice(at) });
  return out;
}

export const TAG_ICONS: Record<string, string> = {
  pasted_content: "📋",
  command: "⌘",
  "bash-input": "$",
  "task-notification": "🔔",
  "agent-message": "📨",
  "system-reminder": "ℹ️",
  "compact-summary": "🗜",
  "local-command-stdout": "↳",
  "local-command-stderr": "↳",
  "bash-stdout": "↳",
  "bash-stderr": "↳",
};

/** 이 줄 수 이하면 처음부터 펼쳐 둔다(붙여 넣은 글·명령 출력). 나머지는 접는다. */
const OPEN_LINES: Record<string, number> = {
  pasted_content: 6,
  "local-command-stdout": 6,
  "local-command-stderr": 6,
  "bash-stdout": 6,
  "bash-stderr": 6,
};

/** 본문을 Markdown으로 그리는 태그(에이전트가 쓴 글). */
export const MARKDOWN_TAGS = new Set(["agent-message", "compact-summary"]);

export function firstLine(text: string, max: number): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return line.length > max ? line.slice(0, max) + "…" : line;
}

export function tagField(part: ChatTagPart, key: string): string {
  return part.fields?.find(([k]) => k === key)?.[1] ?? "";
}

export function isCommandTag(part: ChatPart): boolean {
  return part.type === "tag" && (part.tag === "command" || part.tag === "bash-input");
}

/** 슬래시 명령·`!` 셸 명령 한 줄. */
export function commandLine(part: ChatTagPart): string {
  if (part.tag === "bash-input") return "$ " + (part.body ?? "");
  return [tagField(part, "name") || "/" + tagField(part, "message"), tagField(part, "args")].filter(Boolean).join(" ");
}

/** 접힌 카드 머리에 붙는 한 줄: 작업 알림은 요약, 나머지는 본문(없으면 필드 값) 첫 줄(Markdown 제목 표시는 뗀다). */
export function tagHint(part: ChatTagPart): string {
  const hint = tagField(part, "summary") || firstLine(part.body || (part.fields ?? []).map(([, v]) => v).join(" "), 120);
  return MARKDOWN_TAGS.has(part.tag) ? hint.replace(/^#{1,6}\s+/, "") : hint;
}

export function tagLines(part: ChatTagPart): number {
  return part.body ? part.body.split("\n").length : 0;
}

export function tagOpenByDefault(part: ChatTagPart): boolean {
  const lines = tagLines(part);
  return lines > 0 && lines <= (OPEN_LINES[part.tag] ?? 0);
}

/** 카드 펼침에 보일 필드(요약·상태는 머리에 있으니 뺀다). */
export function tagBodyFields(part: ChatTagPart): [string, string][] {
  return (part.fields ?? []).filter(([k]) => k !== "summary" && k !== "status");
}

/** 작업 상태 표시 색. */
export function taskStatusTone(status: string): "ok" | "bad" | "off" | "run" {
  if (status === "completed") return "ok";
  if (status === "failed" || status === "killed") return "bad";
  if (status === "running") return "run";
  return "off";
}

/** 명령만 담은 사람 쪽 말(메시지 복사 단추를 붙이지 않는다). */
export function isCommandOnly(item: ChatLogItem): boolean {
  return !!item.parts?.length && item.parts.every(isCommandTag);
}

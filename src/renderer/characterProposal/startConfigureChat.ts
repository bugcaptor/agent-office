// src/renderer/characterProposal/startConfigureChat.ts
//
// 프로필 편집·탭 우클릭의 "캐릭터와 설정하기" 시작 경로.
// 살아 있는 캐릭터 세션에 대화 입력 대기열(`chat_queue.rs` → `tauriApi.chatViewSend`)을
// 통해 시작 메시지를 넣고 해당 탭으로 포커스를 옮긴다.

import type { AgentProfile, ChatSendOutcome } from "@shared/types";
import type { SessionRuntime } from "../store/types";
import { tauriApi } from "../ipc/tauriApi";
import { t } from "../i18n";

/** 캐릭터와 대화로 설정을 시작할 수 있는 상태인가(출근 중 + 실행 중 세션). */
export function canStartConfigureChat(
  agent: AgentProfile | undefined,
  session: SessionRuntime | undefined,
): boolean {
  if (!agent || agent.clockedOut) return false;
  return session?.status === "starting" || session?.status === "running";
}

/** 캐릭터 세션에 보낼 시작 문구(현재 UI 언어). */
export function buildConfigureStarterMessage(agentName: string): string {
  return t("characterProposal:starter.message", { name: agentName });
}

export type StartConfigureResult =
  | { ok: true; outcome: ChatSendOutcome }
  | { ok: false; code: string };

/** 대화 입력 대기열(`chat_queue.rs`)로 시작 메시지를 넣는다. */
export async function startConfigureWithCharacter(
  agentId: string,
  agentName: string,
): Promise<StartConfigureResult> {
  const message = buildConfigureStarterMessage(agentName);
  try {
    const outcome = await tauriApi.chatViewSend(agentId, message, false);
    return { ok: true, outcome };
  } catch (err) {
    const code = err instanceof Error ? err.message : String(err);
    return { ok: false, code };
  }
}

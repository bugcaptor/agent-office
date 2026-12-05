// src/renderer/ipc/sessionOpts.ts
//
// profile/cwd/shell → createSession opts 변환. 세 호출부(ProfileDialog 저장,
// ensureSession, restartAgentSession)가 각자 ad-hoc하게 opts를 조립하던 것을
// 하나로 통일한다.
import type { CreateSessionOptions } from "@shared/types";

/** 프로필 스냅샷과 런타임 옵션을 createSession opts로 변환. 전부 없으면 undefined.
 *
 * 시작 폴더는 프로필이 아니라 이번 생성에서 넘겨받은 `overrides.cwd`뿐이다(없으면 홈).
 * 캐릭터와 저장소는 분리되어 있어 프로필 `cwd`는 더 읽지 않는다.
 * `startupCommand` override는 Claude 세션 이어하기에 쓰인다. */
export function sessionOptsFor(
  a?: {
    name?: string;
    role?: string;
    shell?: string;
    startupCommand?: string;
    personalityPrompt?: string;
  },
  overrides?: { startupCommand?: string; cwd?: string },
): CreateSessionOptions | undefined {
  const startupCommand = overrides?.startupCommand || a?.startupCommand;
  if (!a && !startupCommand && !overrides?.cwd) return undefined;
  const o: CreateSessionOptions = {};
  if (a?.name) o.agentName = a.name;
  if (a?.role) o.agentRole = a.role;
  if (overrides?.cwd) o.cwd = overrides.cwd;
  if (a?.shell) o.shell = a.shell;
  if (startupCommand) o.startupCommand = startupCommand;
  if (a?.personalityPrompt) o.personalityPrompt = a.personalityPrompt;
  return Object.keys(o).length ? o : undefined;
}

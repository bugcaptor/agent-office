// src/renderer/profile/characterBatch.ts
//
// 캐릭터 묶음 내보내기·가져오기의 순수 계층. 캐릭터 여러 명을 한 개짜리 내보내기와 같은
// 번들(`*.aoc.json`, 이슈 #77)로 만들어 zip 하나에 담고, zip에서 읽은 번들들을 새 캐릭터로
// 만든다. 파일 I/O·이미지 저장·스토어 반영은 `useCharacterBatch`가 한다.
//
// 가져오기는 편집 중인 캐릭터에 덮는 한 개짜리 가져오기와 달리 **번들마다 새 캐릭터**를
// 만든다. 로컬 환경 필드(시작 폴더·셸·시작 명령)는 번들에 없으므로 기본값(비움)이다.

import { nanoid } from "nanoid";
import {
  parseCharacterBundle,
  type CharacterBundle,
  type CharacterBundleError,
  type CharacterZipRead,
  type PortableProfile,
} from "@shared/types";
import type { AgentProfile } from "../store/types";
import { applyBundleToDraft, buildExportFileName } from "./characterIo";
import { draftToProfile, normalizeColors, type DraftProfile } from "./generate";

/** 빈 문자열/공백은 undefined로(선택 필드 생략). */
function optionalTrim(v: string | undefined): string | undefined {
  const t = (v ?? "").trim();
  return t || undefined;
}

/** 저장된 프로필에서 이식 가능한 필드만 추린다 — `portableFromDraft`와 같은 필드. */
export function portableFromProfile(p: AgentProfile): PortableProfile {
  return {
    name: p.name.trim(),
    role: (p.role ?? "").trim(),
    seed: p.seed,
    archetype: optionalTrim(p.archetype),
    colors: normalizeColors(p.colors),
    portraitRequest: optionalTrim(p.portraitRequest),
    spriteRequest: optionalTrim(p.spriteRequest),
    minimiRequest: optionalTrim(p.minimiRequest),
    personalityPrompt: optionalTrim(p.personalityPrompt),
    keyboardSound: optionalTrim(p.keyboardSound),
  };
}

/** 묶음 내보내기 저장 다이얼로그의 기본 파일명(`agent-office-characters-YYYYMMDD.zip`). */
export function batchZipFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `agent-office-characters-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.zip`;
}

/** zip 안 번들 파일 이름. 같은 이름의 번호 붙이기는 네이티브가 한다. */
export const batchEntryName = buildExportFileName;

/** zip에서 읽은 파일 하나의 판정. */
export type BatchImportItem =
  | {
      file: string;
      ok: true;
      bundle: CharacterBundle;
      /** 지금 같은 이름(앞뒤 공백·대소문자 무시)의 캐릭터가 있다. */
      duplicate: boolean;
    }
  | { file: string; ok: false; error: CharacterBundleError | "unreadable" };

/** 이름 비교용 키. */
const nameKey = (name: string) => name.trim().toLocaleLowerCase();

/** zip 읽기 결과를 파일마다 파싱해 판정한다. 읽지 못한 파일은 `unreadable`로 끝에 붙인다. */
export function judgeZipEntries(read: CharacterZipRead, existingNames: string[]): BatchImportItem[] {
  const existing = new Set(existingNames.map(nameKey));
  const items: BatchImportItem[] = read.entries.map(({ name, content }) => {
    const res = parseCharacterBundle(content);
    return res.ok
      ? { file: name, ok: true, bundle: res.bundle, duplicate: existing.has(nameKey(res.bundle.profile.name)) }
      : { file: name, ok: false, error: res.error };
  });
  return [...items, ...read.skipped.map((file) => ({ file, ok: false as const, error: "unreadable" as const }))];
}

/** 가져오기 목록의 처음 선택: 읽힌 번들 중 같은 이름이 없는 것. */
export function initialImportSelection(items: BatchImportItem[]): boolean[] {
  return items.map((item) => item.ok && !item.duplicate);
}

/** 번들 하나로 새 캐릭터 프로필을 만든다(새 id). 이미지 타임스탬프는 저장한 뒤 호출부가 붙인다. */
export function profileFromBundle(bundle: CharacterBundle, deskIndex: number): AgentProfile {
  const base: DraftProfile = {
    name: "",
    role: "",
    seed: nanoid(8),
    shell: "",
    startupCommand: "",
    personalityPrompt: "",
    portraitRequest: "",
    spriteRequest: "",
    minimiRequest: "",
    archetype: "auto",
    colors: {},
    keyboardSound: "",
  };
  return draftToProfile(applyBundleToDraft(base, bundle.profile), deskIndex);
}

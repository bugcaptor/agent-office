// src/renderer/profile/useCharacterIo.ts
//
// 캐릭터 내보내기·가져오기(이슈 #77).
//
// 내보내기: 현재 편집 draft(진행 중 편집 반영) + 백엔드에 저장된 초상/스프라이트/
// 미니미를 모아 자기완결형 번들 파일로 쓴다. 로컬 환경 필드(cwd/셸/시작명령/봇)는
// 제외한다 — 남의 기계에서 의미가 없고, 남의 경로를 실어 보낼 이유도 없다.
//
// 가져오기: **편집 중인 캐릭터에 적용**한다. 이미지는 replace 시맨틱이다 — 번들에 있으면
// 저장·표시, 없으면 기존 이미지를 제거해 소스와 똑같은 외형이 되게 한다. 텍스트 필드는
// draft에 실어 '저장'에서 확정한다.
// 번들과 같은 이름의 캐릭터가 이미 있으면 묶음 가져오기처럼 덮어쓰기·새로 추가를 묻는다.
// 덮어쓰기는 그 같은 이름 캐릭터를 갱신하고(편집 중인 캐릭터면 위와 같이 draft로), 추가는
// 번들로 새 캐릭터를 만든다 — 두 경우 모두 다른 캐릭터를 다루면 편집 중인 draft는 그대로다.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAppStore } from "../store/appStore";
import { tauriApi } from "../ipc/tauriApi";
import { loadSpritesFor } from "../sprite/spriteCache";
import { loadMinimisFor } from "../sprite/minimiCache";
import { findSameNameAgent, type DuplicateChoice } from "./characterBatch";
import { importCharacterBundles, replaceImagesFromBundle } from "./characterBatchActions";
import {
  applyBundleToDraft,
  buildExportFileName,
  portableFromDraft,
  serializeBundle,
} from "./characterIo";
import { parseCharacterBundle, type CharacterBundle, type CharacterBundleError } from "@shared/types";
import type { AgentProfile } from "@shared/types";
import type { DraftProfile } from "./generate";
import type { Dispatch, SetStateAction } from "react";

/** `parseCharacterBundle`이 돌려주는 실패 코드 → `common` 카탈로그 키.
 *  파서는 `src/shared`에 있어 renderer의 `t()`를 부를 수 없으므로(그리고 문구는
 *  그리는 쪽 언어를 따라야 하므로) 번역은 여기서 한다 — SummarySection의
 *  `SUMMARY_TEST_ERROR_KEY`와 같은 관례. `Record<CharacterBundleError, …>`라
 *  코드가 늘면 타입 검사에서 걸린다. */
export const BUNDLE_ERROR_KEY: Record<CharacterBundleError, string> = {
  "bundle-not-json": "common:errors.bundleNotJson",
  "bundle-not-character-file": "common:errors.bundleNotCharacterFile",
  "bundle-schema-version-missing": "common:errors.bundleSchemaVersionMissing",
  "bundle-schema-version-newer": "common:errors.bundleSchemaVersionNewer",
  "bundle-schema-version-unsupported": "common:errors.bundleSchemaVersionUnsupported",
  "bundle-profile-missing": "common:errors.bundleProfileMissing",
  "bundle-profile-name-missing": "common:errors.bundleProfileNameMissing",
  "bundle-portrait-invalid": "common:errors.bundlePortraitInvalid",
  "bundle-portrait-too-large": "common:errors.bundlePortraitTooLarge",
  "bundle-sprite-invalid": "common:errors.bundleSpriteInvalid",
  "bundle-sprite-too-large": "common:errors.bundleSpriteTooLarge",
  "bundle-minimi-invalid": "common:errors.bundleMinimiInvalid",
  "bundle-minimi-too-large": "common:errors.bundleMinimiTooLarge",
};

export function useCharacterIo(deps: {
  draft: DraftProfile;
  setDraft: Dispatch<SetStateAction<DraftProfile>>;
  editingAgent: AgentProfile | undefined;
  editingAgentId: string | undefined;
}) {
  const { draft, setDraft, editingAgent, editingAgentId } = deps;
  const { t } = useTranslation("profile");

  /** 진행 표시 + 결과/오류 캡션. */
  const [ioBusy, setIoBusy] = useState(false);
  const [ioNote, setIoNote] = useState<string | null>(null);
  /** 같은 이름의 캐릭터가 있어 덮어쓰기·추가를 묻는 중인 번들. */
  const [duplicate, setDuplicate] = useState<{
    bundle: CharacterBundle;
    targetId: string;
    targetName: string;
  } | null>(null);

  // 편집 세션이 바뀌면 이전 세션의 캡션·busy·확인을 끌고 가지 않는다.
  useEffect(() => {
    setIoBusy(false);
    setIoNote(null);
    setDuplicate(null);
  }, [editingAgentId]);

  const onExportCharacter = async () => {
    if (ioBusy || !editingAgent) return;
    setIoBusy(true);
    setIoNote(null);
    try {
      const profile = portableFromDraft(draft);
      const [portraitB64, spriteB64, minimiB64] = await Promise.all([
        tauriApi.loadPortrait(editingAgent.id),
        tauriApi.loadSprite(editingAgent.id),
        tauriApi.loadMinimi(editingAgent.id),
      ]);
      const json = serializeBundle(
        profile,
        portraitB64 ?? undefined,
        spriteB64 ?? undefined,
        minimiB64 ?? undefined,
      );
      const saved = await tauriApi.exportCharacterFile(buildExportFileName(profile.name), json);
      setIoNote(saved ? t("io.exported") : null); // null=사용자가 취소
    } catch (err) {
      console.warn("ProfileDialog: exportCharacter failed", err);
      setIoNote(t("io.exportFailed"));
    } finally {
      setIoBusy(false);
    }
  };

  /** 편집 중인 캐릭터에 번들을 덮는다 — 그림은 바로 바꾸고, 텍스트는 draft에 실어 '저장'에서 확정. */
  const applyToEditing = async (id: string, b: CharacterBundle) => {
    const reload = await replaceImagesFromBundle(id, b);
    // 백엔드에서 디코드 → 오버라이드 + 프리뷰 갱신
    if (reload.sprite) await loadSpritesFor([id]);
    if (reload.minimi) await loadMinimisFor([id]);
    setDraft((d) => applyBundleToDraft(d, b.profile));
    setIoNote(t("io.imported"));
  };

  /** 다른 캐릭터를 덮거나(`overwriteId`) 새 캐릭터로 추가한다. 편집 중인 draft는 그대로 둔다. */
  const importElsewhere = async (b: CharacterBundle, overwriteId?: string) => {
    const { created, overwritten, imageFailed } = await importCharacterBundles([{ bundle: b, overwriteId }]);
    const id = overwritten[0] ?? created[0];
    const name = (id && useAppStore.getState().agents[id]?.name) || b.profile.name;
    const done = !id ? t("io.importFailed") : overwriteId ? t("io.overwroteOther", { name }) : t("io.added", { name });
    setIoNote(imageFailed.length ? `${done} ${t("io.imageFailed")}` : done);
  };

  const onImportCharacter = async () => {
    if (ioBusy || !editingAgent) return;
    setIoBusy(true);
    setIoNote(null);
    setDuplicate(null);
    try {
      const text = await tauriApi.importCharacterFile();
      if (text == null) return; // 사용자가 취소
      const res = parseCharacterBundle(text);
      if (!res.ok) {
        setIoNote(t(BUNDLE_ERROR_KEY[res.error]));
        return;
      }
      const b = res.bundle;
      // 같은 이름의 캐릭터가 있으면 덮어쓰기·추가를 고르게 한다(묶음 가져오기와 같은 규칙).
      const st = useAppStore.getState();
      const existing = st.agentOrder.flatMap((aid) => (st.agents[aid] ? [st.agents[aid]] : []));
      const targetId = findSameNameAgent(existing, b.profile.name);
      if (targetId) {
        setDuplicate({ bundle: b, targetId, targetName: st.agents[targetId].name });
        return;
      }
      await applyToEditing(editingAgent.id, b);
    } catch (err) {
      console.warn("ProfileDialog: importCharacter failed", err);
      setIoNote(t("io.importFailed"));
    } finally {
      setIoBusy(false);
    }
  };

  /** 같은 이름 확인에 답한다. 덮어쓰기 대상이 편집 중인 캐릭터면 지금까지처럼 draft에 싣는다. */
  const onResolveDuplicate = async (choice: DuplicateChoice | null) => {
    const pending = duplicate;
    if (ioBusy || !pending || !editingAgent) return;
    setDuplicate(null);
    if (!choice) return;
    setIoBusy(true);
    setIoNote(null);
    try {
      if (choice === "add") await importElsewhere(pending.bundle);
      else if (pending.targetId === editingAgent.id) await applyToEditing(editingAgent.id, pending.bundle);
      else await importElsewhere(pending.bundle, pending.targetId);
    } catch (err) {
      console.warn("ProfileDialog: importCharacter failed", err);
      setIoNote(t("io.importFailed"));
    } finally {
      setIoBusy(false);
    }
  };

  return {
    ioBusy,
    ioNote,
    onExportCharacter,
    onImportCharacter,
    /** 같은 이름 확인 중인 가져오기. 편집 중인 캐릭터와 같은 이름이면 `self`. */
    ioDuplicate: duplicate && { name: duplicate.targetName, self: duplicate.targetId === editingAgentId },
    onResolveDuplicate,
  };
}

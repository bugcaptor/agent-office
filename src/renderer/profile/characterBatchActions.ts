// src/renderer/profile/characterBatchActions.ts
//
// 캐릭터 묶음 내보내기·가져오기의 부수효과. 번들 만들기·판정은 `characterBatch.ts`,
// zip 포장·다이얼로그는 네이티브(`character_zip.rs`), 창은 `CharacterBatchDialog.tsx`.

import type { CharacterBundle } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { flushPersistence } from "../store/persist";
import { pngBase64ToDataUrl } from "../portrait/portraitCache";
import { loadSpritesFor } from "../sprite/spriteCache";
import { loadMinimisFor } from "../sprite/minimiCache";
import { clearSpriteOverride } from "../office/gen/spriteOverrides";
import { clearMinimiOverride } from "../office/gen/minimiOverrides";
import { serializeBundle } from "./characterIo";
import {
  batchEntryName,
  batchZipFileName,
  overwritePatchFromBundle,
  portableFromProfile,
  profileFromBundle,
  type ImportPlanItem,
} from "./characterBatch";

/** 고른 캐릭터들을 번들 zip으로 내보낸다. 저장한 경로, 취소 시 null. */
export async function exportCharactersZip(agentIds: string[], filterName: string): Promise<string | null> {
  const { agents } = useAppStore.getState();
  const entries = [];
  for (const id of agentIds) {
    const agent = agents[id];
    if (!agent) continue;
    const [portrait, sprite, minimi] = await Promise.all([
      tauriApi.loadPortrait(id),
      tauriApi.loadSprite(id),
      tauriApi.loadMinimi(id),
    ]);
    const profile = portableFromProfile(agent);
    entries.push({
      name: batchEntryName(profile.name),
      content: serializeBundle(profile, portrait ?? undefined, sprite ?? undefined, minimi ?? undefined),
    });
  }
  return await tauriApi.exportCharactersZip(batchZipFileName(), filterName, entries);
}

export interface BatchImportResult {
  /** 새로 만든 캐릭터 id(계획 순서). */
  created: string[];
  /** 번들로 덮어쓴 기존 캐릭터 id(계획 순서). */
  overwritten: string[];
  /** 캐릭터는 만들거나 덮었지만 그림 저장에 실패한 캐릭터 이름. */
  imageFailed: string[];
}

/** 번들의 그림 3종으로 캐릭터 그림을 **바꾼다**: 번들에 있으면 저장·표시, 없으면 지워 소스와
 *  같은 외형이 되게 한다. 스프라이트·미니미 디코드(`loadSpritesFor`/`loadMinimisFor`)는 호출부가
 *  모아서 한다 — 다시 읽을 종류를 돌려준다. */
export async function replaceImagesFromBundle(
  id: string,
  bundle: CharacterBundle,
): Promise<{ sprite: boolean; minimi: boolean }> {
  const app = useAppStore.getState();
  if (bundle.portraitPngBase64) {
    await tauriApi.savePortrait(id, bundle.portraitPngBase64);
    app.setPortrait(id, pngBase64ToDataUrl(bundle.portraitPngBase64));
    app.updateAgent(id, { portraitUpdatedAt: Date.now() });
  } else {
    await tauriApi.deletePortrait(id);
    app.removePortrait(id);
    app.updateAgent(id, { portraitUpdatedAt: undefined });
  }
  if (bundle.spritePngBase64) {
    await tauriApi.saveSprite(id, bundle.spritePngBase64);
    app.updateAgent(id, { spriteUpdatedAt: Date.now() });
  } else {
    await tauriApi.deleteSprite(id);
    clearSpriteOverride(id);
    app.removeSpritePreview(id);
    app.updateAgent(id, { spriteUpdatedAt: undefined });
  }
  if (bundle.minimiPngBase64) {
    await tauriApi.saveMinimi(id, bundle.minimiPngBase64);
    app.updateAgent(id, { minimiUpdatedAt: Date.now() });
  } else {
    await tauriApi.deleteMinimi(id);
    clearMinimiOverride(id);
    app.removeMinimiPreview(id);
    app.updateAgent(id, { minimiUpdatedAt: undefined });
  }
  return { sprite: Boolean(bundle.spritePngBase64), minimi: Boolean(bundle.minimiPngBase64) };
}

/** 계획대로 번들을 들인다(세션은 시작하지 않는다). 새 캐릭터는 번들에 있는 그림만 저장하고,
 *  덮어쓰는 캐릭터는 이식 필드를 갱신하고 그림을 번들 것으로 바꾼다(번들에 없는 그림은 지운다). */
export async function importCharacterBundles(plan: ImportPlanItem[]): Promise<BatchImportResult> {
  const app = useAppStore.getState();
  let nextDesk = app.agentOrder.length;
  const done = plan.flatMap(({ bundle, overwriteId }) => {
    if (overwriteId) {
      if (!useAppStore.getState().agents[overwriteId]) return []; // 그새 지워졌다
      app.updateAgent(overwriteId, overwritePatchFromBundle(bundle));
      return [{ id: overwriteId, bundle, overwrite: true }];
    }
    const profile = profileFromBundle(bundle, nextDesk++);
    app.addAgent(profile, { startSession: false });
    return [{ id: profile.id, bundle, overwrite: false }];
  });
  // 그림 IPC는 디스크의 프로필 목록에 있는 id만 받는다.
  await flushPersistence();

  const imageFailed: string[] = [];
  const withSprite: string[] = [];
  const withMinimi: string[] = [];
  for (const { id, bundle, overwrite } of done) {
    try {
      if (overwrite) {
        const reload = await replaceImagesFromBundle(id, bundle);
        if (reload.sprite) withSprite.push(id);
        if (reload.minimi) withMinimi.push(id);
        continue;
      }
      if (bundle.portraitPngBase64) {
        await tauriApi.savePortrait(id, bundle.portraitPngBase64);
        app.setPortrait(id, pngBase64ToDataUrl(bundle.portraitPngBase64));
        app.updateAgent(id, { portraitUpdatedAt: Date.now() });
      }
      if (bundle.spritePngBase64) {
        await tauriApi.saveSprite(id, bundle.spritePngBase64);
        app.updateAgent(id, { spriteUpdatedAt: Date.now() });
        withSprite.push(id);
      }
      if (bundle.minimiPngBase64) {
        await tauriApi.saveMinimi(id, bundle.minimiPngBase64);
        app.updateAgent(id, { minimiUpdatedAt: Date.now() });
        withMinimi.push(id);
      }
    } catch (err) {
      console.warn(`character-batch: image save failed for ${id}`, err);
      imageFailed.push(useAppStore.getState().agents[id]?.name ?? bundle.profile.name);
    }
  }
  // 네이티브에서 디코드해 사무실 스프라이트·미니미에 반영한다.
  if (withSprite.length) await loadSpritesFor(withSprite);
  if (withMinimi.length) await loadMinimisFor(withMinimi);
  await flushPersistence();
  return {
    created: done.filter((d) => !d.overwrite).map((d) => d.id),
    overwritten: done.filter((d) => d.overwrite).map((d) => d.id),
    imageFailed,
  };
}

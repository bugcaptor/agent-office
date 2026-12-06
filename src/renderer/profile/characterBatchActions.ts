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
import { serializeBundle } from "./characterIo";
import { batchEntryName, batchZipFileName, portableFromProfile, profileFromBundle } from "./characterBatch";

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
  /** 새로 만든 캐릭터 id(번들 순서). */
  created: string[];
  /** 캐릭터는 만들었지만 그림 저장에 실패한 캐릭터 이름. */
  imageFailed: string[];
}

/** 번들마다 새 캐릭터를 만든다(세션은 시작하지 않는다). 그림은 번들에 있는 것만 저장한다. */
export async function importBundlesAsCharacters(bundles: CharacterBundle[]): Promise<BatchImportResult> {
  const app = useAppStore.getState();
  const created = bundles.map((bundle, i) => {
    const profile = profileFromBundle(bundle, app.agentOrder.length + i);
    app.addAgent(profile, { startSession: false });
    return { profile, bundle };
  });
  // 그림 IPC는 디스크의 프로필 목록에 있는 id만 받는다.
  await flushPersistence();

  const imageFailed: string[] = [];
  const withSprite: string[] = [];
  const withMinimi: string[] = [];
  for (const { profile, bundle } of created) {
    const id = profile.id;
    try {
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
      imageFailed.push(profile.name);
    }
  }
  // 네이티브에서 디코드해 사무실 스프라이트·미니미에 반영한다.
  if (withSprite.length) await loadSpritesFor(withSprite);
  if (withMinimi.length) await loadMinimisFor(withMinimi);
  await flushPersistence();
  return { created: created.map((c) => c.profile.id), imageFailed };
}

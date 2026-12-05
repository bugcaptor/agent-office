// src/renderer/sprite/minimiCache.ts
//
// 서브에이전트 미니미 픽셀아트 캐시 배선 — `spriteCache`를 미러링한다. 앱 시작 시
// minimiUpdatedAt이 있는 에이전트의 PNG를 병렬 로드해 디코드된 캔버스를
// minimiOverrides에, 프리뷰 dataURL을 스토어(minimiPreviews)에 채운다.
// 스프라이트와 다른 점은 저장물이 4N×N 시트가 아니라 **단일 N×N 프레임**이라는 것뿐.
// 디코드/프리뷰 생성은 io 주입점으로 분리해 node 환경 테스트를 가능하게 한다.
import { useAppStore } from "../store/appStore";
import { tauriApi } from "../ipc/tauriApi";
import type { AgentProfile } from "../store/types";
import { CELL } from "../office/gen/compositor";
import { setMinimiOverride, clearMinimiOverride } from "../office/gen/minimiOverrides";
import { defaultSpriteCanvasFactory, type SpriteCanvasFactory } from "./spriteNormalize";
import { decodeMinimiImage } from "./imageDecode";

export interface MinimiCacheIo {
  decode?: (b64: string) => Promise<CanvasImageSource>;
  toPreviewUrl?: (frame: CanvasImageSource) => string;
}

/** minimiUpdatedAt이 있는(=커스텀 존재) 에이전트 id 목록. 순수. */
export function agentsNeedingMinimis(agents: Record<string, AgentProfile>): string[] {
  return Object.values(agents)
    .filter((a) => a.minimiUpdatedAt != null)
    .map((a) => a.id);
}

export { minimiCanvasDims } from "./imageDecode";

/** base64 PNG → 단일 N×N 캔버스로 디코드(`imageDecode.decodeMinimiImage`). */
function decodeMinimi(b64: string): Promise<CanvasImageSource> {
  return decodeMinimiImage(`data:image/png;base64,${b64}`);
}

/** 미니미 프레임을 CELL*scale px로 확대한 PNG dataURL(프로필 프리뷰용).
 *  `sheetPreviewUrl`과 같은 규약이되 소스가 단일 프레임이다. */
export function minimiPreviewUrl(
  frame: CanvasImageSource,
  scale = 6,
  factory: SpriteCanvasFactory = defaultSpriteCanvasFactory
): string {
  const n = (frame as { height?: number }).height ?? CELL;
  const target = CELL * scale;
  const { ctx, canvas } = factory(target, target);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(frame, 0, 0, n, n, 0, 0, target, target);
  return canvas.toDataURL("image/png");
}

/** 주어진 id들의 미니미를 병렬 로드. 실패는 건별로 조용히 폴백. */
export async function loadMinimisFor(ids: string[], io: MinimiCacheIo = {}): Promise<void> {
  const decode = io.decode ?? decodeMinimi;
  const toPreviewUrl = io.toPreviewUrl ?? minimiPreviewUrl;
  await Promise.all(
    ids.map(async (id) => {
      try {
        const b64 = await tauriApi.loadMinimi(id);
        if (!b64) return;
        const frame = await decode(b64);
        setMinimiOverride(id, frame);
        useAppStore.getState().setMinimiPreview(id, toPreviewUrl(frame));
      } catch (err) {
        console.warn(`minimiCache: loadMinimi failed for ${id}`, err);
      }
    })
  );
}

/** 시작 로드 + 제거 브리지 설치. bootstrap에서 hydrate 후 1회 호출. */
export function installMinimiCache(io: MinimiCacheIo = {}): () => void {
  void loadMinimisFor(agentsNeedingMinimis(useAppStore.getState().agents), io);

  let prevIds = new Set(Object.keys(useAppStore.getState().agents));
  const unsub = useAppStore.subscribe(
    (s) => s.agents,
    (agents) => {
      const nextIds = new Set(Object.keys(agents));
      for (const id of prevIds) {
        if (!nextIds.has(id)) {
          void tauriApi
            .deleteMinimi(id)
            .catch((err) => console.warn(`minimiCache: deleteMinimi failed for ${id}`, err));
          clearMinimiOverride(id);
          useAppStore.getState().removeMinimiPreview(id);
        }
      }
      prevIds = nextIds;
    }
  );
  return unsub;
}

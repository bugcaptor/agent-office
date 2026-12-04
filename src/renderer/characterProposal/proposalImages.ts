// src/renderer/characterProposal/proposalImages.ts
//
// 제안 첨부 이미지의 자동 규격화(크롭·배경 투명화)와 기존 업로드 경로 저장.
// 사람이 편집기(PortraitEditor / SpriteEditor)를 열지 않고 바로 적용하더라도
// 기존 업로드 경로와 동일한 240×320 초상 / 4N×N 스프라이트 / N×N 미니미
// 규격으로 정규화해 저장하고 스토어·오버라이드를 갱신한다.

import type { CharacterImageKind } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { initialCoverView, viewToSourceRect } from "../portrait/cropMath";
import { pngBase64ToDataUrl } from "../portrait/portraitCache";
import {
  applyBackgroundKey,
  dataUrlToBase64,
  detectSheet,
  isFullyOpaque,
  normalizeCrop,
  normalizeMinimiCrop,
  normalizeMinimiFrame,
  normalizeSheet,
  SHEET_COLS,
  type SpriteCanvas,
} from "../sprite/spriteNormalize";
import { sheetPreviewUrl } from "../sprite/spriteCache";
import { minimiPreviewUrl } from "../sprite/minimiCache";
import { setSpriteOverride } from "../office/gen/spriteOverrides";
import { setMinimiOverride } from "../office/gen/minimiOverrides";

const PORTRAIT_OUT_W = 240;
const PORTRAIT_OUT_H = 320;
const SPRITE_FRAME = 192;

export interface PreparedProposalImage {
  base64: string;
  previewUrl: string;
  canvas?: SpriteCanvas;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("proposal-image-decode-failed"));
    img.src = dataUrl;
  });
}

/**
 * 스테이징 PNG data URL을 기존 업로드 편집기의 기본 규칙대로 규격화한다.
 * - portrait: 3:4 cover 크롭 → 240×320 PNG
 * - sprite: 4N×N 시트면 패스스루, 아니면 1:1 cover 크롭 → 4프레임 시트 (완전 불투명이면 배경 투명화)
 * - minimi: 4N×N 시트면 첫 프레임, 아니면 1:1 cover 크롭 → 단일 프레임 (완전 불투명이면 배경 투명화)
 */
export async function autoNormalizeProposalImage(
  kind: CharacterImageKind,
  dataUrl: string,
): Promise<PreparedProposalImage> {
  const img = await loadImage(dataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;

  if (kind === "portrait") {
    const out = document.createElement("canvas");
    out.width = PORTRAIT_OUT_W;
    out.height = PORTRAIT_OUT_H;
    const ctx = out.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const view = initialCoverView(w, h, PORTRAIT_OUT_W, PORTRAIT_OUT_H);
    const r = viewToSourceRect(view, PORTRAIT_OUT_W, PORTRAIT_OUT_H);
    ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, PORTRAIT_OUT_W, PORTRAIT_OUT_H);
    const base64 = dataUrlToBase64(out.toDataURL("image/png"));
    return { base64, previewUrl: pngBase64ToDataUrl(base64) };
  }

  const src = document.createElement("canvas");
  src.width = w;
  src.height = h;
  const sctx = src.getContext("2d")!;
  sctx.imageSmoothingEnabled = false;
  sctx.drawImage(img, 0, 0);
  if (isFullyOpaque(src)) {
    applyBackgroundKey(src);
  }

  let output: SpriteCanvas;
  if (detectSheet(w, h).kind === "sheet") {
    const { sheet, n } = normalizeSheet(src, w, h);
    output =
      kind === "minimi"
        ? normalizeMinimiFrame(sheet, SHEET_COLS * n, n).frame
        : sheet;
  } else {
    const view = initialCoverView(w, h, SPRITE_FRAME, SPRITE_FRAME);
    const rect = viewToSourceRect(view, SPRITE_FRAME, SPRITE_FRAME);
    output =
      kind === "minimi"
        ? normalizeMinimiCrop(src, rect).frame
        : normalizeCrop(src, rect).sheet;
  }

  const base64 = dataUrlToBase64(output.toDataURL("image/png"));
  const previewUrl =
    kind === "minimi" ? minimiPreviewUrl(output) : sheetPreviewUrl(output);
  return { base64, previewUrl, canvas: output };
}

/** 규격화된 이미지를 기존 저장 IPC + 앱 스토어 + 오피스 오버라이드에 반영한다. */
export async function savePreparedProposalImage(
  agentId: string,
  kind: CharacterImageKind,
  prepared: PreparedProposalImage,
): Promise<void> {
  const store = useAppStore.getState();
  const now = Date.now();
  if (kind === "portrait") {
    await tauriApi.savePortrait(agentId, prepared.base64);
    store.setPortrait(agentId, pngBase64ToDataUrl(prepared.base64));
    store.updateAgent(agentId, { portraitUpdatedAt: now });
    return;
  }
  if (kind === "sprite") {
    await tauriApi.saveSprite(agentId, prepared.base64);
    if (prepared.canvas) {
      setSpriteOverride(agentId, prepared.canvas);
    }
    store.setSpritePreview(agentId, prepared.previewUrl);
    store.updateAgent(agentId, { spriteUpdatedAt: now });
    return;
  }
  await tauriApi.saveMinimi(agentId, prepared.base64);
  if (prepared.canvas) {
    setMinimiOverride(agentId, prepared.canvas);
  }
  store.setMinimiPreview(agentId, prepared.previewUrl);
  store.updateAgent(agentId, { minimiUpdatedAt: now });
}

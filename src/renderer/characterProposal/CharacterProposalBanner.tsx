// src/renderer/characterProposal/CharacterProposalBanner.tsx
//
// 터미널 오버레이 안(캐릭터 탭 곁, 요약 바 바로 아래)에 뜨는 제안 배너.
// 터미널 보기·대화 보기 어느 쪽에서 캐릭터와 대화하든, 방금 캐릭터가 제안한
// 내용을 바로 보고 승인 카드를 열어 적용하거나 거절할 수 있다.

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CharacterProposal } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { tauriApi } from "../ipc/tauriApi";
import { useCharacterProposalStore } from "./proposalStore";
import {
  buildRejectAllResults,
  pendingProposalsForTab,
  proposedFieldKeys,
} from "./proposalModel";

export function CharacterProposalBanner() {
  const { t } = useTranslation("characterProposal");
  const enabled = useAppStore((s) => s.appSettings.characterProposalEnabled);
  const activeId = useAppStore((s) => s.activeTerminalAgentId);
  const agents = useAppStore((s) => s.agents);
  const proposals = useCharacterProposalStore((s) => s.proposals);
  const openProposal = useCharacterProposalStore((s) => s.openProposal);
  const [rejectingId, setRejectingId] = useState<string | null>(null);

  const list = useMemo(
    () => pendingProposalsForTab(proposals, activeId),
    [proposals, activeId],
  );

  if (!enabled || list.length === 0) return null;

  const onReject = async (proposal: CharacterProposal) => {
    setRejectingId(proposal.id);
    try {
      await tauriApi.characterProposalResolve(
        proposal.id,
        "rejected",
        buildRejectAllResults(proposal),
      );
      await useCharacterProposalStore.getState().refresh();
    } catch (err) {
      console.warn("CharacterProposalBanner: reject failed", err);
    } finally {
      setRejectingId(null);
    }
  };

  return (
    <div className="cprop-banner-stack" aria-live="polite">
      {list.map((p) => {
        const displayName =
          p.kind === "self"
            ? (p.proposerAgentId ? agents[p.proposerAgentId]?.name : undefined) ??
              p.proposerName ??
              ""
            : (p.fields.name ?? t("card.newFallbackName"));
        const fieldCount = proposedFieldKeys(p).length;
        const imgCount = p.images.length;
        const generating = p.images.some((i) => i.state === "generating");
        const failed = p.images.some((i) => i.state === "failed");

        return (
          <div key={p.id} className="cprop-banner" data-proposal-id={p.id}>
            <span className="cprop-banner-icon" aria-hidden="true">
              {p.kind === "new" ? "✨" : "✏️"}
            </span>
            <span className="cprop-banner-text">
              <strong>
                {p.kind === "self"
                  ? t("ticker.titleSelf", { name: displayName })
                  : t("ticker.titleNew", { name: displayName })}
              </strong>
              <span className="cprop-banner-summary">
                {fieldCount > 0 && t("ticker.fieldCount", { count: fieldCount })}
                {fieldCount > 0 && imgCount > 0 ? " · " : ""}
                {imgCount > 0 && t("ticker.imageCount", { count: imgCount })}
                {generating ? ` · ${t("images.state.generating")}` : ""}
                {!generating && failed ? ` · ${t("images.state.failed")}` : ""}
              </span>
            </span>
            <span className="cprop-banner-actions">
              <button
                type="button"
                className="pixel-btn primary cprop-mini-btn"
                onClick={() => openProposal(p.id)}
              >
                {t("ticker.review")}
              </button>
              <button
                type="button"
                className="pixel-btn cprop-mini-btn"
                disabled={rejectingId === p.id}
                onClick={() => void onReject(p)}
              >
                {t("actions.reject")}
              </button>
            </span>
          </div>
        );
      })}
    </div>
  );
}

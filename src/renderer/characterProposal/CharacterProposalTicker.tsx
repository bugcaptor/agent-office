// src/renderer/characterProposal/CharacterProposalTicker.tsx
//
// 오피스 화면 오른쪽 알림 열(`.ticker-column`)에 뜨는 캐릭터 제안 카드 목록.
// 알림 카드(`NotificationTicker`)와 같은 위치·결로 대기 중인 제안을 보여 주며,
// 누르면 승인 카드(`CharacterProposalCard`)를 열어 diff·이미지를 보고 골라 적용한다.

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CharacterProposal } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { tauriApi } from "../ipc/tauriApi";
import { agentThumb } from "../portrait/agentThumb";
import { showAgentFloor } from "../link/localFloors";
import { useCharacterProposalStore } from "./proposalStore";
import {
  buildRejectAllResults,
  pendingProposals,
  proposedFieldKeys,
} from "./proposalModel";

export function CharacterProposalTicker() {
  const { t } = useTranslation("characterProposal");
  const enabled = useAppStore((s) => s.appSettings.characterProposalEnabled);
  const agents = useAppStore((s) => s.agents);
  const portraits = useAppStore((s) => s.portraits);
  const spritePreviews = useAppStore((s) => s.spritePreviews);
  const proposals = useCharacterProposalStore((s) => s.proposals);
  const openProposal = useCharacterProposalStore((s) => s.openProposal);
  const [rejectingId, setRejectingId] = useState<string | null>(null);

  const pending = useMemo(() => pendingProposals(proposals), [proposals]);

  if (!enabled || pending.length === 0) return null;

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
      console.warn("CharacterProposalTicker: reject failed", err);
    } finally {
      setRejectingId(null);
    }
  };

  return (
    <div
      className="cprop-ticker"
      aria-live="polite"
      aria-label={t("ticker.ariaLabel")}
    >
      {pending.map((p) => {
        const agent = p.proposerAgentId ? agents[p.proposerAgentId] : undefined;
        const thumb = agent
          ? agentThumb(agent, portraits[agent.id], spritePreviews[agent.id])
          : undefined;
        const displayName =
          p.kind === "self"
            ? (agent?.name ?? p.proposerName ?? p.proposerAgentId ?? "")
            : (p.fields.name ?? t("card.newFallbackName"));
        const fieldCount = proposedFieldKeys(p).length;
        const imgCount = p.images.length;
        const generating = p.images.some((i) => i.state === "generating");
        const failed = p.images.some((i) => i.state === "failed");

        return (
          <div
            key={p.id}
            className={`cprop-ticker-card pixel-panel cprop-ticker-${p.kind}`}
            data-proposal-id={p.id}
          >
            <div className="cprop-ticker-top">
              {thumb ? (
                <img className="cprop-ticker-thumb" src={thumb} alt="" aria-hidden="true" />
              ) : (
                <span className="cprop-ticker-icon" aria-hidden="true">
                  {p.kind === "new" ? "✨" : "✏️"}
                </span>
              )}
              <div className="cprop-ticker-meta">
                <div className="cprop-ticker-title">
                  {p.kind === "self"
                    ? t("ticker.titleSelf", { name: displayName })
                    : t("ticker.titleNew", { name: displayName })}
                </div>
                {p.sourceMachine && (
                  <div className="cprop-ticker-machine">
                    {t("card.fromMachine", { machine: p.sourceMachine })}
                  </div>
                )}
                <div className="cprop-ticker-summary">
                  {fieldCount > 0 && t("ticker.fieldCount", { count: fieldCount })}
                  {fieldCount > 0 && imgCount > 0 ? " · " : ""}
                  {imgCount > 0 && t("ticker.imageCount", { count: imgCount })}
                </div>
                {generating && (
                  <div className="cprop-ticker-status cprop-ticker-generating">
                    {t("images.state.generating")}
                  </div>
                )}
                {!generating && failed && (
                  <div className="cprop-ticker-status cprop-ticker-failed">
                    {t("images.state.failed")}
                  </div>
                )}
                {p.note && <div className="cprop-ticker-note">{p.note}</div>}
              </div>
            </div>
            <div className="cprop-ticker-actions">
              <button
                type="button"
                className="pixel-btn primary cprop-mini-btn"
                onClick={() => {
                  if (p.proposerAgentId) showAgentFloor(p.proposerAgentId);
                  openProposal(p.id);
                }}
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
            </div>
          </div>
        );
      })}
    </div>
  );
}

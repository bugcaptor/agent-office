// src/renderer/characterProposal/CharacterProposalCard.tsx
//
// 캐릭터 설정 변경·채용 제안 승인 카드(`activeProposalId`로 self-gate).
// 필드별 현재값 → 제안값 diff, 체크박스, 인라인 값 고치기, 이미지 미리보기
// (생성 중/실패 상태 포함, 크롭·배경 투명화는 PortraitEditor/SpriteEditor 재사용),
// 적용(기존 프로필 저장 경로, 새 캐릭터는 퇴근 상태 생성)·거절을 처리한다.

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  AvailableShell,
  CharacterImageKind,
  CharacterProposal,
  CharacterProposalImage,
} from "@shared/types";
import { useAppStore } from "../store/appStore";
import { flushPersistence } from "../store/persist";
import { useRoleStore } from "../discussion/roleStore";
import { tauriApi } from "../ipc/tauriApi";
import { agentThumb } from "../portrait/agentThumb";
import { PortraitEditor } from "../portrait/PortraitEditor";
import { SpriteEditor } from "../sprite/SpriteEditor";
import { useEscapeToClose } from "../shared/useEscapeToClose";
import { useCharacterProposalStore } from "./proposalStore";
import {
  buildFieldResults,
  buildNewAgentProfile,
  buildProfilePatch,
  buildRejectAllResults,
  currentFieldValue,
  initialEditedValues,
  initialSelections,
  pendingProposals,
  PROPOSAL_FIELD_SPECS,
  PROPOSAL_SECTIONS,
  proposedFieldKeys,
  proposalValuesEqual,
  type ProposalFieldKey,
} from "./proposalModel";
import {
  autoNormalizeProposalImage,
  savePreparedProposalImage,
  type PreparedProposalImage,
} from "./proposalImages";
import {
  ProposalFieldInlineEditor,
  ProposalFieldValueView,
} from "./CharacterProposalFieldEditor";
import "../portrait/portrait.css";

function fieldLabelKey(key: ProposalFieldKey): string {
  return `characterProposal:fields.${key}`;
}

export function CharacterProposalCard() {
  const proposals = useCharacterProposalStore((s) => s.proposals);
  const activeProposalId = useCharacterProposalStore((s) => s.activeProposalId);
  const openProposal = useCharacterProposalStore((s) => s.openProposal);
  const closeProposal = useCharacterProposalStore((s) => s.closeProposal);

  const pending = useMemo(() => pendingProposals(proposals), [proposals]);
  const proposal = useMemo(
    () => pending.find((p) => p.id === activeProposalId) ?? null,
    [pending, activeProposalId],
  );

  if (!proposal) return null;
  // `key={proposal.id}`로 제안이 바뀔 때마다 로컬 선택·편집·이미지 캐시를 즉시 새로 초기화한다.
  return (
    <CharacterProposalCardBody
      key={proposal.id}
      proposal={proposal}
      pending={pending}
      onSwitch={openProposal}
      onClose={closeProposal}
    />
  );
}

function CharacterProposalCardBody({
  proposal,
  pending,
  onSwitch,
  onClose,
}: {
  proposal: CharacterProposal;
  pending: CharacterProposal[];
  onSwitch: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(["characterProposal", "profile"]);

  const agents = useAppStore((s) => s.agents);
  const agentOrder = useAppStore((s) => s.agentOrder);
  const portraits = useAppStore((s) => s.portraits);
  const spritePreviews = useAppStore((s) => s.spritePreviews);
  const minimiPreviews = useAppStore((s) => s.minimiPreviews);
  const updateAgent = useAppStore((s) => s.updateAgent);
  const addAgent = useAppStore((s) => s.addAgent);
  const roles = useRoleStore((s) => s.roles);

  const [shells, setShells] = useState<AvailableShell[]>([]);
  const [fieldSelections, setFieldSelections] = useState<
    Partial<Record<ProposalFieldKey, boolean>>
  >(() => initialSelections(proposal).fields);
  const [editedValues, setEditedValues] = useState<
    Partial<Record<ProposalFieldKey, unknown>>
  >(() => initialEditedValues(proposal));
  const [editingFields, setEditingFields] = useState<
    Partial<Record<ProposalFieldKey, boolean>>
  >({});
  const [imageSelections, setImageSelections] = useState<
    Partial<Record<CharacterImageKind, boolean>>
  >(() => initialSelections(proposal).images);
  /** 백엔드 스테이징 PNG 원본 data URL 캐시. */
  const [rawImages, setRawImages] = useState<Partial<Record<CharacterImageKind, string>>>({});
  /** 사용자가 PortraitEditor/SpriteEditor로 직접 크롭·투명화한 이미지. */
  const [customImages, setCustomImages] = useState<
    Partial<Record<CharacterImageKind, PreparedProposalImage>>
  >({});
  const [croppingKind, setCroppingKind] = useState<CharacterImageKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadedImageStampRef = useRef<Partial<Record<CharacterImageKind, number>>>({});

  useEscapeToClose(croppingKind === null, onClose);

  useEffect(() => {
    void useRoleStore.getState().ensureLoaded();
    tauriApi.listAvailableShells().then(setShells).catch(() => setShells([]));
  }, []);

  // 같은 제안이 갱신(예: 이미지 생성 완료)되면 사용자 편집을 유지한 채 새 이미지 미리보기를 읽는다.
  useEffect(() => {
    setImageSelections((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const img of proposal.images) {
        if (img.state === "ready" && prev[img.kind] === undefined) {
          next[img.kind] = true;
          changed = true;
        }
        if (img.state !== "ready" && prev[img.kind]) {
          next[img.kind] = false;
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    let cancelled = false;
    for (const img of proposal.images) {
      if (img.state !== "ready") continue;
      if (loadedImageStampRef.current[img.kind] === img.updatedAt) continue;
      void tauriApi
        .characterProposalImage(proposal.id, img.kind)
        .then((url) => {
          if (!cancelled && url) {
            // StrictMode 이중 효과에서 첫 run이 취소돼도 두 번째 run이 정상 로드하도록
            // 실제 반영 시점에 스탬프를 기록한다.
            loadedImageStampRef.current[img.kind] = img.updatedAt;
            setRawImages((prev) => ({ ...prev, [img.kind]: url }));
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [proposal]);

  const targetAgent =
    proposal.kind === "self" && proposal.proposerAgentId
      ? agents[proposal.proposerAgentId]
      : undefined;
  const proposerAgent = proposal.proposerAgentId
    ? agents[proposal.proposerAgentId]
    : undefined;
  const thumb = proposerAgent
    ? agentThumb(
        proposerAgent,
        portraits[proposerAgent.id],
        spritePreviews[proposerAgent.id],
      )
    : undefined;

  const keys = proposedFieldKeys(proposal);
  const readyImages = proposal.images.filter((img) => img.state === "ready");
  const totalCheckable = keys.length + readyImages.length;
  const selectedFieldCount = keys.filter((k) => fieldSelections[k]).length;
  const selectedImageCount = readyImages.filter((img) => imageSelections[img.kind]).length;
  const selectedTotal = selectedFieldCount + selectedImageCount;
  const allSelected = totalCheckable > 0 && selectedTotal === totalCheckable;

  const newNameMissing =
    proposal.kind === "new" &&
    (!fieldSelections.name ||
      !String(
        "name" in editedValues ? editedValues.name ?? "" : proposal.fields.name ?? "",
      ).trim());

  const toggleAll = () => {
    const next = !allSelected;
    const nextFields: Partial<Record<ProposalFieldKey, boolean>> = {};
    for (const k of keys) nextFields[k] = next;
    const nextImages: Partial<Record<CharacterImageKind, boolean>> = {};
    for (const img of proposal.images) {
      nextImages[img.kind] = img.state === "ready" ? next : false;
    }
    setFieldSelections(nextFields);
    setImageSelections(nextImages);
  };

  const seedHint =
    (typeof editedValues.seed === "string" && editedValues.seed.trim()) ||
    targetAgent?.seed ||
    proposal.id;
  const archetypeHint =
    typeof editedValues.archetype === "string"
      ? editedValues.archetype
      : targetAgent?.archetype;

  const onApply = async () => {
    if (busy || selectedTotal === 0 || newNameMissing) return;
    if (proposal.kind === "self" && !targetAgent) {
      setError(t("characterProposal:errors.targetMissing"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // 1) 선택된 이미지들을 먼저 규격화 준비(실패 시 프로필·제안 상태를 건드리지 않는다).
      const imagesToSave: { kind: CharacterImageKind; prepared: PreparedProposalImage }[] = [];
      for (const img of readyImages) {
        if (!imageSelections[img.kind]) continue;
        const custom = customImages[img.kind];
        if (custom) {
          imagesToSave.push({ kind: img.kind, prepared: custom });
          continue;
        }
        const raw =
          rawImages[img.kind] ??
          (await tauriApi.characterProposalImage(proposal.id, img.kind));
        if (!raw) {
          throw new Error(t("characterProposal:errors.imageMissing"));
        }
        const normalized = await autoNormalizeProposalImage(img.kind, raw);
        imagesToSave.push({ kind: img.kind, prepared: normalized });
      }

      // 2) 기존 프로필 저장 경로로 반영.
      let targetAgentId: string;
      let createdAgentId: string | undefined;
      if (proposal.kind === "self" && targetAgent) {
        targetAgentId = targetAgent.id;
        const patch = buildProfilePatch(targetAgent, proposal, fieldSelections, editedValues);
        if (Object.keys(patch).length > 0) {
          updateAgent(targetAgent.id, patch);
        }
      } else {
        const created = buildNewAgentProfile(
          proposal,
          fieldSelections,
          editedValues,
          agentOrder.length,
        );
        targetAgentId = created.id;
        createdAgentId = created.id;
        // 새 캐릭터는 퇴근 상태(`clockedOut: true`)로 생성, 세션 시작 안 함.
        addAgent(created, { startSession: false });
      }

      // 3) 선택된 이미지를 기존 업로드 저장 IPC로 기록.
      for (const { kind, prepared } of imagesToSave) {
        await savePreparedProposalImage(targetAgentId, kind, prepared);
      }

      // 4) 디스크 `profiles.json`에 즉시 반영(캐릭터가 바로 `show`/`status`를 볼 수 있게).
      await flushPersistence();

      // 5) 제안 저장소에 필드별 결과 기록.
      const imageEdited: Partial<Record<CharacterImageKind, boolean>> = {
        portrait: Boolean(customImages.portrait),
        sprite: Boolean(customImages.sprite),
        minimi: Boolean(customImages.minimi),
      };
      const fieldResults = buildFieldResults(
        proposal,
        fieldSelections,
        editedValues,
        imageSelections,
        imageEdited,
      );
      await tauriApi.characterProposalResolve(
        proposal.id,
        "applied",
        fieldResults,
        createdAgentId,
      );
      await useCharacterProposalStore.getState().refresh();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const onReject = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await tauriApi.characterProposalResolve(
        proposal.id,
        "rejected",
        buildRejectAllResults(proposal),
      );
      await useCharacterProposalStore.getState().refresh();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const currentImageFor = (kind: CharacterImageKind): string | undefined => {
    if (!targetAgent) return undefined;
    if (kind === "portrait") return portraits[targetAgent.id];
    if (kind === "sprite") return spritePreviews[targetAgent.id];
    return minimiPreviews[targetAgent.id];
  };

  const renderImageRow = (img: CharacterProposalImage) => {
    const isReady = img.state === "ready";
    const checked = Boolean(isReady && imageSelections[img.kind]);
    const currentUrl = currentImageFor(img.kind);
    const custom = customImages[img.kind];
    const previewUrl = custom?.previewUrl ?? rawImages[img.kind];
    const kindLabel = t(`characterProposal:images.kind.${img.kind}`);
    const sourceLabel =
      img.source === "file"
        ? t("characterProposal:images.sourceFile", { name: img.sourceName ?? "" })
        : img.source === "codex"
          ? t("characterProposal:images.sourceCodex")
          : t("characterProposal:images.sourceBundle");

    return (
      <div
        key={img.kind}
        className={`cprop-image-row${checked ? "" : " cprop-row-unchecked"}`}
        data-image-kind={img.kind}
      >
        <div className="cprop-image-head">
          <label className="cprop-check-label">
            <input
              type="checkbox"
              checked={checked}
              disabled={!isReady || busy}
              onChange={(e) =>
                setImageSelections((prev) => ({
                  ...prev,
                  [img.kind]: e.target.checked,
                }))
              }
            />
            <span className="cprop-field-name">{kindLabel}</span>
          </label>
          <span className={`cprop-image-state cprop-image-state-${img.state}`}>
            {t(`characterProposal:images.state.${img.state}`)}
          </span>
          {custom && (
            <span className="cprop-edited-badge">{t("characterProposal:badges.edited")}</span>
          )}
          <span className="cprop-image-source">{sourceLabel}</span>
        </div>

        {img.state === "generating" && (
          <p className="cprop-image-status-note">
            {t("characterProposal:images.generatingHint")}
          </p>
        )}
        {img.state === "failed" && (
          <p className="cprop-image-error" role="alert">
            {img.error ?? t("characterProposal:images.failedFallback")}
          </p>
        )}
        {isReady && (
          <div className="cprop-image-body">
            <div className="cprop-image-compare">
              {proposal.kind === "self" && (
                <div className="cprop-image-slot">
                  <span className="cprop-image-slot-label">
                    {t("characterProposal:diff.current")}
                  </span>
                  {currentUrl ? (
                    <img
                      src={currentUrl}
                      alt={kindLabel}
                      className={`cprop-thumb cprop-thumb-${img.kind}`}
                    />
                  ) : (
                    <div className={`cprop-thumb-empty cprop-thumb-${img.kind}`}>
                      {t("characterProposal:value.empty")}
                    </div>
                  )}
                </div>
              )}
              {proposal.kind === "self" && (
                <span className="cprop-diff-arrow" aria-hidden="true">
                  →
                </span>
              )}
              <div className="cprop-image-slot">
                <span className="cprop-image-slot-label">
                  {t("characterProposal:diff.proposed")}
                </span>
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt={kindLabel}
                    className={`cprop-thumb cprop-thumb-${img.kind}`}
                  />
                ) : (
                  <div className={`cprop-thumb-empty cprop-thumb-${img.kind}`}>…</div>
                )}
              </div>
            </div>
            <div className="cprop-image-actions">
              <button
                type="button"
                className="pixel-btn cprop-mini-btn"
                disabled={!rawImages[img.kind] || busy}
                onClick={() => setCroppingKind(img.kind)}
              >
                {t("characterProposal:images.cropEdit")}
              </button>
              {custom && (
                <button
                  type="button"
                  className="pixel-btn cprop-mini-btn"
                  disabled={busy}
                  onClick={() =>
                    setCustomImages((prev) => {
                      const next = { ...prev };
                      delete next[img.kind];
                      return next;
                    })
                  }
                >
                  {t("characterProposal:actions.revert")}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const titleName =
    proposal.kind === "self"
      ? (targetAgent?.name ?? proposal.proposerName ?? proposal.proposerAgentId ?? "")
      : (String(
          "name" in editedValues ? editedValues.name ?? "" : proposal.fields.name ?? "",
        ).trim() || t("characterProposal:card.newFallbackName"));

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.button === 0 && e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="pixel-panel cprop-dialog"
        role="dialog"
        aria-label={t("characterProposal:card.dialogAria")}
        data-proposal-id={proposal.id}
      >
        {pending.length > 1 && (
          <div className="cprop-switcher" role="tablist">
            {pending.map((p) => {
              const label =
                p.kind === "self"
                  ? (p.proposerAgentId ? agents[p.proposerAgentId]?.name : undefined) ??
                    p.proposerName ??
                    p.id
                  : (p.fields.name ?? t("characterProposal:card.newFallbackName"));
              return (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={p.id === proposal.id}
                  className={
                    p.id === proposal.id ? "cprop-switch-tab cprop-switch-tab-active" : "cprop-switch-tab"
                  }
                  onClick={() => onSwitch(p.id)}
                >
                  {p.kind === "new" ? "✨ " : ""}
                  {label}
                </button>
              );
            })}
          </div>
        )}

        <header className="cprop-header">
          <div className="cprop-header-main">
            {thumb ? (
              <img className="cprop-avatar" src={thumb} alt="" aria-hidden="true" />
            ) : (
              <span className="cprop-avatar-icon" aria-hidden="true">
                {proposal.kind === "new" ? "✨" : "👤"}
              </span>
            )}
            <div className="cprop-header-text">
              <div className="cprop-title-row">
                <h2 className="pixel-title">
                  {proposal.kind === "self"
                    ? t("characterProposal:card.titleSelf", { name: titleName })
                    : t("characterProposal:card.titleNew", { name: titleName })}
                </h2>
                <span className={`cprop-kind-badge cprop-kind-${proposal.kind}`}>
                  {t(`characterProposal:kind.${proposal.kind}`)}
                </span>
                {proposal.sourceMachine && (
                  <span className="cprop-machine-badge">
                    {t("characterProposal:card.fromMachine", {
                      machine: proposal.sourceMachine,
                    })}
                  </span>
                )}
              </div>
              {proposal.kind === "new" && proposal.proposerName && (
                <p className="cprop-subtitle">
                  {t("characterProposal:card.proposedBy", { name: proposal.proposerName })}
                </p>
              )}
              {proposal.note && <p className="cprop-note">{proposal.note}</p>}
            </div>
          </div>
        </header>

        <div className="cprop-toolbar">
          <label className="cprop-check-label">
            <input
              type="checkbox"
              checked={allSelected}
              disabled={totalCheckable === 0 || busy}
              onChange={toggleAll}
            />
            <span>{t("characterProposal:card.selectAll")}</span>
          </label>
          <span className="cprop-count">
            {t("characterProposal:card.selectedCount", {
              selected: selectedTotal,
              total: totalCheckable,
            })}
          </span>
        </div>

        <div className="cprop-body">
          {PROPOSAL_SECTIONS.map((sectionId) => {
            const sectionSpecs = PROPOSAL_FIELD_SPECS.filter(
              (spec) => spec.section === sectionId && keys.includes(spec.key),
            );
            if (sectionSpecs.length === 0) return null;
            return (
              <section key={sectionId} className="cprop-section">
                <h3 className="cprop-section-title">
                  {t(`characterProposal:sections.${sectionId}`)}
                </h3>
                <div className="cprop-field-list">
                  {sectionSpecs.map((spec) => {
                    const key = spec.key;
                    const checked = Boolean(fieldSelections[key]);
                    const proposedVal = proposal.fields[key];
                    const effectiveVal =
                      key in editedValues ? editedValues[key] : proposedVal;
                    const isEdited = !proposalValuesEqual(key, proposedVal, effectiveVal);
                    const isEditing = Boolean(editingFields[key]);
                    const currentVal = currentFieldValue(targetAgent, key);

                    return (
                      <div
                        key={key}
                        className={`cprop-field-row${checked ? "" : " cprop-row-unchecked"}`}
                        data-field-key={key}
                      >
                        <div className="cprop-field-head">
                          <label className="cprop-check-label">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={busy}
                              onChange={(e) =>
                                setFieldSelections((prev) => ({
                                  ...prev,
                                  [key]: e.target.checked,
                                }))
                              }
                            />
                            <span className="cprop-field-name">{t(fieldLabelKey(key))}</span>
                          </label>
                          {isEdited && (
                            <span className="cprop-edited-badge">
                              {t("characterProposal:badges.edited")}
                            </span>
                          )}
                          <div className="cprop-field-head-actions">
                            {isEdited && (
                              <button
                                type="button"
                                className="pixel-btn cprop-mini-btn"
                                disabled={busy}
                                onClick={() =>
                                  setEditedValues((prev) => ({
                                    ...prev,
                                    [key]:
                                      proposedVal && typeof proposedVal === "object"
                                        ? structuredClone(proposedVal)
                                        : proposedVal,
                                  }))
                                }
                              >
                                {t("characterProposal:actions.revert")}
                              </button>
                            )}
                            <button
                              type="button"
                              className="pixel-btn cprop-mini-btn"
                              disabled={busy}
                              onClick={() =>
                                setEditingFields((prev) => ({
                                  ...prev,
                                  [key]: !prev[key],
                                }))
                              }
                            >
                              {isEditing
                                ? t("characterProposal:actions.doneEdit")
                                : t("characterProposal:actions.edit")}
                            </button>
                          </div>
                        </div>

                        <div className="cprop-diff-line">
                          {proposal.kind === "self" && (
                            <>
                              <div className="cprop-diff-side cprop-diff-current">
                                <ProposalFieldValueView
                                  fieldKey={key}
                                  value={currentVal}
                                  roles={roles}
                                  shells={shells}
                                />
                              </div>
                              <span className="cprop-diff-arrow" aria-hidden="true">
                                →
                              </span>
                            </>
                          )}
                          <div className="cprop-diff-side cprop-diff-proposed">
                            <ProposalFieldValueView
                              fieldKey={key}
                              value={effectiveVal}
                              isClear={effectiveVal === null}
                              roles={roles}
                              shells={shells}
                            />
                          </div>
                        </div>

                        {isEditing && (
                          <ProposalFieldInlineEditor
                            fieldKey={key}
                            value={effectiveVal}
                            nullable={spec.nullable}
                            agent={targetAgent}
                            seedHint={seedHint}
                            archetypeHint={archetypeHint}
                            roles={roles}
                            shells={shells}
                            onChange={(next) => {
                              setEditedValues((prev) => ({ ...prev, [key]: next }));
                              setFieldSelections((prev) => ({ ...prev, [key]: true }));
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {proposal.images.length > 0 && (
            <section className="cprop-section">
              <h3 className="cprop-section-title">
                {t("characterProposal:sections.images")}
              </h3>
              <div className="cprop-image-list">
                {proposal.images.map(renderImageRow)}
              </div>
            </section>
          )}
        </div>

        {proposal.kind === "new" && (
          <p className="cprop-clockout-hint">{t("characterProposal:card.newClockedOutHint")}</p>
        )}
        {newNameMissing && (
          <p className="cprop-error" role="alert">
            {t("characterProposal:errors.nameRequired")}
          </p>
        )}
        {error && (
          <p className="cprop-error" role="alert">
            {error}
          </p>
        )}

        <div className="dialog-actions cprop-footer">
          <button
            type="button"
            className="pixel-btn primary"
            disabled={busy || selectedTotal === 0 || newNameMissing}
            onClick={() => void onApply()}
          >
            {busy
              ? t("characterProposal:actions.applying")
              : t("characterProposal:actions.apply")}
          </button>
          <button
            type="button"
            className="pixel-btn danger"
            disabled={busy}
            onClick={() => void onReject()}
          >
            {t("characterProposal:actions.reject")}
          </button>
          <button
            type="button"
            className="pixel-btn"
            disabled={busy}
            onClick={onClose}
          >
            {t("characterProposal:actions.close")}
          </button>
        </div>
      </div>

      {croppingKind === "portrait" && rawImages.portrait && (
        <PortraitEditor
          agentId={targetAgent?.id ?? proposal.id}
          initialImage={rawImages.portrait}
          onApply={(res) => {
            setCustomImages((prev) => ({ ...prev, portrait: res }));
            setImageSelections((prev) => ({ ...prev, portrait: true }));
          }}
          onClose={() => setCroppingKind(null)}
        />
      )}
      {croppingKind === "sprite" && rawImages.sprite && (
        <SpriteEditor
          agentId={targetAgent?.id ?? proposal.id}
          target="sprite"
          initialImage={rawImages.sprite}
          onApply={(res) => {
            setCustomImages((prev) => ({ ...prev, sprite: res }));
            setImageSelections((prev) => ({ ...prev, sprite: true }));
          }}
          onClose={() => setCroppingKind(null)}
        />
      )}
      {croppingKind === "minimi" && rawImages.minimi && (
        <SpriteEditor
          agentId={targetAgent?.id ?? proposal.id}
          target="minimi"
          initialImage={rawImages.minimi}
          onApply={(res) => {
            setCustomImages((prev) => ({ ...prev, minimi: res }));
            setImageSelections((prev) => ({ ...prev, minimi: true }));
          }}
          onClose={() => setCroppingKind(null)}
        />
      )}
    </div>
  );
}

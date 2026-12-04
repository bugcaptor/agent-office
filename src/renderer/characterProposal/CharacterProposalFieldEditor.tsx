// src/renderer/characterProposal/CharacterProposalFieldEditor.tsx
//
// 제안 승인 카드 안의 필드별 값 표시(현재값·제안값)와 인라인 편집기.
// 기존 프로필 편집 컴포넌트(ArchetypePicker, ColorPickerDialog, WorkAgentFields,
// 키보드 사운드 팩·역할·셸·폴더 찾아보기)를 그대로 재사용한다.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  AgentProfile,
  AvailableShell,
  ColorOverrides,
  DiscussionRole,
  PaletteSlot,
  WorkAgent,
} from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { ArchetypePicker } from "../profile/ArchetypePicker";
import { ColorPickerDialog } from "../profile/ColorPickerDialog";
import { WorkAgentFields } from "../workpanels/WorkAgentFields";
import { workAgentLabel } from "../profile/generate";
import {
  archetypeInputText,
  archetypeOrAuto,
  basePaletteFor,
  hexColor,
  keyColorsFor,
} from "../office/gen/archetypes";
import { KEYBOARD_SOUND_PACK_OPTIONS, packLabel } from "../sound/packs";
import { previewKeyboardSound } from "../sound/soundManager";
import type { ProposalFieldKey } from "./proposalModel";

const COLOR_SLOTS: readonly PaletteSlot[] = ["skin", "hair", "shirt"];

/** 필드 값을 읽기 전용 diff 텍스트·칩으로 그린다. */
export function ProposalFieldValueView({
  fieldKey,
  value,
  isClear = false,
  roles,
  shells,
}: {
  fieldKey: ProposalFieldKey;
  value: unknown;
  /** 제안 자체가 `null`(비우기)인지 여부. */
  isClear?: boolean;
  roles: readonly DiscussionRole[];
  shells: readonly AvailableShell[];
}) {
  const { t } = useTranslation(["characterProposal", "profile", "office"]);

  if (isClear || value === null) {
    return <span className="cprop-val-clear">{t("characterProposal:value.clear")}</span>;
  }
  if (value === undefined || value === "") {
    return <span className="cprop-val-empty">{t("characterProposal:value.empty")}</span>;
  }

  switch (fieldKey) {
    case "shellAssist":
      return (
        <span className="cprop-val-text">
          {value ? t("characterProposal:value.on") : t("characterProposal:value.off")}
        </span>
      );
    case "archetype":
      return (
        <span className="cprop-val-text">
          {archetypeInputText(String(value), t)}
        </span>
      );
    case "colors": {
      const colors = value as ColorOverrides;
      const entries = COLOR_SLOTS.filter((slot) => Boolean(colors[slot]));
      if (entries.length === 0) {
        return <span className="cprop-val-empty">{t("characterProposal:value.empty")}</span>;
      }
      return (
        <span className="cprop-val-colors">
          {entries.map((slot) => (
            <span key={slot} className="cprop-color-pill">
              <span
                className="cprop-color-swatch"
                style={{ background: colors[slot] }}
                aria-hidden="true"
              />
              <code>{colors[slot]}</code>
            </span>
          ))}
        </span>
      );
    }
    case "keyboardSound": {
      const id = String(value);
      const found = KEYBOARD_SOUND_PACK_OPTIONS.find((p) => p.id === id);
      return (
        <span className="cprop-val-text">
          {found ? packLabel(found, t) : id}
        </span>
      );
    }
    case "defaultAgent": {
      const a = value as WorkAgent;
      return <span className="cprop-val-text">{workAgentLabel(a)}</span>;
    }
    case "defaultRoleId": {
      const id = String(value);
      const found = roles.find((r) => r.id === id);
      return <span className="cprop-val-text">{found ? found.name : id}</span>;
    }
    case "shell": {
      const id = String(value);
      const found = shells.find((s) => s.id === id);
      return <span className="cprop-val-text">{found ? found.label : id}</span>;
    }
    case "personalityPrompt":
      return <span className="cprop-val-multiline">{String(value)}</span>;
    default:
      return <span className="cprop-val-text">{String(value)}</span>;
  }
}

/** 카드 안에서 필드 값을 고치는 인라인 편집기(프로필 편집 컴포넌트 재사용). */
export function ProposalFieldInlineEditor({
  fieldKey,
  value,
  onChange,
  nullable,
  agent,
  seedHint,
  archetypeHint,
  roles,
  shells,
}: {
  fieldKey: ProposalFieldKey;
  value: unknown;
  onChange: (next: unknown) => void;
  nullable: boolean;
  agent: AgentProfile | undefined;
  seedHint: string;
  archetypeHint: string | undefined;
  roles: readonly DiscussionRole[];
  shells: readonly AvailableShell[];
}) {
  const { t } = useTranslation(["characterProposal", "profile", "office"]);
  const [pickingSlot, setPickingSlot] = useState<PaletteSlot | null>(null);

  const clearBtn = nullable && value !== null && value !== undefined && value !== "" && (
    <button
      type="button"
      className="pixel-btn cprop-mini-btn"
      onClick={() => onChange(null)}
    >
      {t("characterProposal:actions.clearField")}
    </button>
  );

  switch (fieldKey) {
    case "personalityPrompt":
      return (
        <div className="cprop-inline-editor">
          <textarea
            rows={3}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value)}
          />
          {clearBtn}
        </div>
      );

    case "archetype":
      return (
        <div className="cprop-inline-editor">
          <ArchetypePicker
            value={typeof value === "string" ? value : "auto"}
            onChange={(v) => onChange(v)}
          />
          {clearBtn}
        </div>
      );

    case "colors": {
      const colors = (value && typeof value === "object" ? value : {}) as ColorOverrides;
      const keyColors = keyColorsFor(seedHint, archetypeOrAuto(archetypeHint), colors);
      const basePalette = basePaletteFor(seedHint, archetypeOrAuto(archetypeHint));
      const picking = pickingSlot
        ? {
            slot: pickingSlot,
            label: (() => {
              const found = keyColors.find((c) => c.slot === pickingSlot);
              return found ? t(found.labelKey) : t("profile:keyColor.fallbackLabel");
            })(),
            value: hexColor(
              keyColors.find((c) => c.slot === pickingSlot)?.rgb ??
                basePalette[pickingSlot].base,
            ),
            defaultValue: hexColor(basePalette[pickingSlot].base),
            overridden: Boolean(colors[pickingSlot]),
          }
        : null;

      const setSlot = (slot: PaletteSlot, hex: string | null) => {
        const next: ColorOverrides = { ...colors };
        if (hex) next[slot] = hex;
        else delete next[slot];
        onChange(Object.keys(next).length > 0 ? next : null);
      };

      return (
        <div className="cprop-inline-editor">
          <ul className="key-color-list cprop-color-editor-list">
            {keyColors.map((c) => {
              const custom = Boolean(colors[c.slot]);
              return (
                <li key={c.slot}>
                  <button
                    type="button"
                    className={custom ? "key-color key-color-custom" : "key-color"}
                    onClick={() => setPickingSlot(c.slot)}
                  >
                    <span
                      className="key-color-chip"
                      style={{ background: hexColor(c.rgb) }}
                      aria-hidden="true"
                    />
                    <span>{t(c.labelKey)}</span>
                    <code>{hexColor(c.rgb)}</code>
                  </button>
                </li>
              );
            })}
          </ul>
          {clearBtn}
          {picking && (
            <ColorPickerDialog
              key={picking.slot}
              label={picking.label}
              value={picking.value}
              defaultValue={picking.defaultValue}
              overridden={picking.overridden}
              onApply={(hex) => setSlot(picking.slot, hex)}
              onReset={() => setSlot(picking.slot, null)}
              onClose={() => setPickingSlot(null)}
            />
          )}
        </div>
      );
    }

    case "keyboardSound":
      return (
        <div className="cprop-inline-editor cprop-inline-row">
          <select
            value={typeof value === "string" ? value : ""}
            onChange={(e) => {
              const v = e.target.value;
              onChange(v || null);
              previewKeyboardSound(v || undefined, agent?.id);
            }}
          >
            <option value="">{t("profile:terminal.keyboardSoundDefault")}</option>
            {KEYBOARD_SOUND_PACK_OPTIONS.map((p) => (
              <option key={p.id} value={p.id}>
                {packLabel(p, t)}
              </option>
            ))}
          </select>
        </div>
      );

    case "cwd":
      return (
        <div className="cprop-inline-editor cprop-inline-row">
          <input
            type="text"
            value={typeof value === "string" ? value : ""}
            placeholder={t("profile:terminal.cwdPlaceholder")}
            onChange={(e) => onChange(e.target.value)}
          />
          <button
            type="button"
            className="pixel-btn cprop-mini-btn"
            onClick={() => {
              void tauriApi
                .pickDirectory(typeof value === "string" && value.trim() ? value.trim() : undefined)
                .then((picked) => {
                  if (picked) onChange(picked);
                })
                .catch(() => {});
            }}
          >
            {t("profile:terminal.browse")}
          </button>
          {clearBtn}
        </div>
      );

    case "shell":
      return (
        <div className="cprop-inline-editor cprop-inline-row">
          {shells.length > 0 ? (
            <select
              value={typeof value === "string" ? value : ""}
              onChange={(e) => onChange(e.target.value || null)}
            >
              <option value="">{t("profile:terminal.shellAuto")}</option>
              {shells.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.hooksSupported
                    ? s.label
                    : t("profile:terminal.shellNoHooks", { label: s.label })}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={typeof value === "string" ? value : ""}
              placeholder={t("profile:terminal.shellAuto")}
              onChange={(e) => onChange(e.target.value)}
            />
          )}
          {clearBtn}
        </div>
      );

    case "defaultAgent":
      return (
        <div className="cprop-inline-editor">
          <WorkAgentFields
            profile
            value={value && typeof value === "object" ? (value as WorkAgent) : undefined}
            onChange={(next) => onChange(next ?? null)}
          />
        </div>
      );

    case "defaultRoleId":
      return (
        <div className="cprop-inline-editor cprop-inline-row">
          <select
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value || null)}
          >
            <option value="">{t("profile:identity.discussionRoleNone")}</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
      );

    case "shellAssist":
      return (
        <div className="cprop-inline-editor">
          <label className="cprop-inline-check">
            <input
              type="checkbox"
              checked={Boolean(value)}
              onChange={(e) => onChange(e.target.checked)}
            />
            <span>{t("profile:terminal.shellAssist")}</span>
          </label>
        </div>
      );

    default:
      return (
        <div className="cprop-inline-editor cprop-inline-row">
          <input
            type="text"
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value)}
          />
          {clearBtn}
        </div>
      );
  }
}

// src/renderer/settings/SystemTab.tsx
//
// 설정 다이얼로그 "시스템" 탭 — 앱 바깥(OS·저장소·외부 앱)에 닿는 설정과
// 터미널 색상.
import { useTranslation } from "react-i18next";
import { useAppStore } from "../store/appStore";
import { MascotLightsSection } from "./MascotLightsSection";
import { useUpdateStore } from "../update/updateStore";
import { ApiKeyTools } from "./SummarySection";
import { THEMES, THEME_ORDER } from "../theme/themes";
import { XTERM_PALETTES, XTERM_PALETTE_ORDER } from "../terminal/palettes";
import type { XtermThemeOverride } from "../terminal/theme";
import type {
  ExternalEditorApp,
  FolderEditor,
  WorkdirViewer,
  ExternalTerminalApp,
  FileIndexBackend,
} from "@shared/types";

/** 타워 그리기 쉬기 고르기(분, 0 = 끔). 저장된 값이 목록에 없으면(손으로 고친 설정) 그 값도 보인다. */
const TOWER_IDLE_PAUSE_CHOICES = [0, 1, 5, 15, 30];
function towerIdlePauseChoices(current: number): number[] {
  return TOWER_IDLE_PAUSE_CHOICES.includes(current) ? TOWER_IDLE_PAUSE_CHOICES : [...TOWER_IDLE_PAUSE_CHOICES, current].sort((a, b) => a - b);
}

/** 시스템 — 앱 바깥(OS·저장소·외부 앱)에 닿는 설정과 터미널 색상. */
export function SystemTab() {
  const { t } = useTranslation("settings");
  const appSettings = useAppStore((s) => s.appSettings);
  const updateAppSettings = useAppStore((s) => s.updateAppSettings);

  return (
    <div className="settings-form">
      <fieldset className="folder-open-settings">
        <legend>{t("system.folderSettings")}</legend>
        <label className="settings-item">
          <strong>{t("terminal:menu.workdir")}</strong>
          <select
            value={appSettings.workdirViewer}
            onChange={(e) => updateAppSettings({ workdirViewer: e.target.value as WorkdirViewer })}
          >
            <option value="builtin">{t("system.builtinViewer")}</option>
            <option value="system">{t("system.systemViewer")}</option>
          </select>
        </label>
        <label className="settings-item">
          <strong>{t("system.folderEditor")}</strong>
          <select
            value={appSettings.folderEditor}
            onChange={(e) => updateAppSettings({ folderEditor: e.target.value as FolderEditor })}
          >
            <option value="vscode">VS Code</option>
            <option value="sublime">Sublime Text</option>
          </select>
        </label>
      </fieldset>
      <label className="settings-item">
        <input
          type="checkbox"
          checked={appSettings.gitStatusEnabled}
          onChange={(e) => updateAppSettings({ gitStatusEnabled: e.target.checked })}
        />
        <span>
          <strong>{t("system.gitStatusTitle")}</strong>
          <small>{t("system.gitStatusHelp")}</small>
        </span>
      </label>
      <label className="settings-item">
        <input
          type="checkbox"
          checked={appSettings.workdirShowIgnored}
          onChange={(e) => updateAppSettings({ workdirShowIgnored: e.target.checked })}
        />
        <span>
          <strong>{t("system.workdirShowIgnoredTitle")}</strong>
          <small>{t("system.workdirShowIgnoredHelp")}</small>
        </span>
      </label>
      <label className="settings-item">
        <input
          type="checkbox"
          checked={appSettings.keepAwakeEnabled}
          onChange={(e) => updateAppSettings({ keepAwakeEnabled: e.target.checked })}
        />
        <span>
          <strong>{t("system.keepAwakeTitle")}</strong>
          <small>{t("system.keepAwakeHelp")}</small>
        </span>
      </label>
      <label className="settings-item">
        <span>
          <strong>{t("system.towerIdlePauseTitle")}</strong>
          <small>{t("system.towerIdlePauseHelp")}</small>
        </span>
        <select
          value={String(appSettings.towerIdlePauseMinutes)}
          onChange={(e) => updateAppSettings({ towerIdlePauseMinutes: Number(e.target.value) })}
        >
          {towerIdlePauseChoices(appSettings.towerIdlePauseMinutes).map((m) => (
            <option key={m} value={String(m)}>
              {m === 0 ? t("system.towerIdlePauseOff") : t("system.towerIdlePauseMinutes", { count: m })}
            </option>
          ))}
        </select>
      </label>
      <label className="settings-item">
        <input
          type="checkbox"
          checked={appSettings.sessionLogEnabled}
          onChange={(e) => updateAppSettings({ sessionLogEnabled: e.target.checked })}
        />
        <span>
          <strong>{t("system.sessionLogTitle")}</strong>
          <small>{t("system.sessionLogHelp")}</small>
        </span>
      </label>
      <label className="settings-item">
        <input
          type="checkbox"
          checked={appSettings.runRecipesEnabled}
          onChange={(e) => updateAppSettings({ runRecipesEnabled: e.target.checked })}
        />
        <span>
          <strong>{t("system.runRecipesTitle")}</strong>
          <small>{t("system.runRecipesHelp")}</small>
        </span>
      </label>
      <label className="settings-item">
        <input
          type="checkbox"
          checked={appSettings.characterProposalEnabled}
          onChange={(e) => updateAppSettings({ characterProposalEnabled: e.target.checked })}
        />
        <span>
          <strong>{t("system.characterProposalTitle")}</strong>
          <small>{t("system.characterProposalHelp")}</small>
        </span>
      </label>
      <label className="settings-item">
        <input
          type="checkbox"
          checked={appSettings.mascotEnabled}
          onChange={(e) => updateAppSettings({ mascotEnabled: e.target.checked })}
        />
        <span>
          <strong>{t("system.mascotTitle")}</strong>
          <small>{t("system.mascotHelp")}</small>
        </span>
      </label>
      <label className="settings-item">
        <input
          type="checkbox"
          disabled={!appSettings.mascotEnabled}
          checked={appSettings.mascotSpeechEnabled}
          onChange={(e) => updateAppSettings({ mascotSpeechEnabled: e.target.checked })}
        />
        <span>
          <strong>{t("system.mascotSpeechTitle")}</strong>
          <small>{t("system.mascotSpeechHelp")}</small>
        </span>
      </label>
      <MascotLightsSection />
      <label className="settings-item">
        <input
          type="checkbox"
          checked={appSettings.usageFloatEnabled}
          onChange={(e) => updateAppSettings({ usageFloatEnabled: e.target.checked })}
        />
        <span>
          <strong>{t("system.usageFloatTitle")}</strong>
          <small>{t("system.usageFloatHelp")}</small>
        </span>
      </label>
      {/* OpenCode Go 구독 사용량을 하단 사용량 뱃지·상세 창에 싣는 키. 요약기와
          무관하므로 요약 탭이 아니라 사용량 표시 설정 옆에 둔다. */}
      <ApiKeyTools slot="opencode" />
      <label className="settings-item">
        <input
          type="checkbox"
          checked={appSettings.sessionCostEnabled}
          onChange={(e) => updateAppSettings({ sessionCostEnabled: e.target.checked })}
        />
        <span>
          <strong>{t("system.sessionCostTitle")}</strong>
          <small>{t("system.sessionCostHelp")}</small>
        </span>
      </label>
      <label className="settings-item">
        <span>
          <strong>{t("system.externalTerminalTitle")}</strong>
          <small>{t("system.externalTerminalHelp")}</small>
        </span>
        <select
          value={appSettings.externalTerminal}
          onChange={(e) =>
            updateAppSettings({
              externalTerminal: e.target.value as ExternalTerminalApp,
            })
          }
        >
          <option value="terminal">{t("system.terminalDefault")}</option>
          <option value="iterm">iTerm2</option>
        </select>
      </label>
      <label className="settings-item">
        <span>
          <strong>{t("system.externalEditorTitle")}</strong>
          <small>{t("system.externalEditorHelp")}</small>
        </span>
        <select
          value={appSettings.externalEditor}
          onChange={(e) =>
            updateAppSettings({
              externalEditor: e.target.value as ExternalEditorApp,
            })
          }
        >
          <option value="system">{t("system.editorSystem")}</option>
          <option value="vscode">VS Code</option>
        </select>
      </label>
      <label className="settings-item">
        <span>
          <strong>{t("system.fileIndexTitle")}</strong>
          <small>{t("system.fileIndexHelp")}</small>
        </span>
        <select
          value={appSettings.fileIndexBackend}
          onChange={(e) =>
            updateAppSettings({
              fileIndexBackend: e.target.value as FileIndexBackend,
            })
          }
        >
          <option value="walker">{t("system.fileIndexWalker")}</option>
          <option value="everything">Everything (es.exe)</option>
        </select>
      </label>
      <TerminalThemeItem />
      <UpdateSettings />
    </div>
  );
}

/**
 * 터미널 색상 선택. 다른 항목과 달리 AppSettings(Rust 영속)가 아니라
 * zustand + localStorage에 사는 값이라 `updateAppSettings`가 아닌 전용 액션에
 * 직접 바인딩한다(테마 자체와 같은 계층 — theme/applyTheme.ts 참고).
 */
function TerminalThemeItem() {
  const { t } = useTranslation("settings");
  const xtermTheme = useAppStore((s) => s.xtermTheme);
  const setXtermTheme = useAppStore((s) => s.setXtermTheme);

  return (
    <label className="settings-item">
      <span>
        <strong>{t("system.terminalThemeTitle")}</strong>
        <small>{t("system.terminalThemeHelp")}</small>
      </span>
      <select
        value={xtermTheme}
        onChange={(e) => setXtermTheme(e.target.value as XtermThemeOverride)}
      >
        <option value="auto">{t("system.terminalThemeAuto")}</option>
        <optgroup label={t("system.terminalThemeAppGroup")}>
          {THEME_ORDER.map((id) => (
            <option key={id} value={id}>
              {t(THEMES[id].labelKey)}
            </option>
          ))}
        </optgroup>
        {/* 앱 테마와 짝이 없는, 터미널에만 적용되는 팔레트(terminal/palettes.ts). */}
        <optgroup label={t("system.terminalThemeOwnGroup")}>
          {XTERM_PALETTE_ORDER.map((id) => (
            <option key={id} value={id}>
              {t(XTERM_PALETTES[id].labelKey)}
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  );
}

/** 앱 업데이트: 시작 시 확인 스위치와 지금 확인 버튼(누르면 업데이트 팝업이 열린다). */
function UpdateSettings() {
  const { t } = useTranslation("update");
  const enabled = useAppStore((s) => s.appSettings.updateCheckEnabled);
  const updateAppSettings = useAppStore((s) => s.updateAppSettings);
  return (
    <fieldset>
      <legend>{t("settingsTitle")}</legend>
      <label className="settings-item">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => updateAppSettings({ updateCheckEnabled: e.target.checked })}
        />
        <span>
          <strong>{t("checkOnStartup")}</strong>
          <small>{t("checkOnStartupHelp")}</small>
        </span>
      </label>
      <div className="settings-item" style={{ alignItems: "center", gap: 8 }}>
        <span>{t("currentVersion", { version: __APP_VERSION__ })}</span>
        <button type="button" className="pixel-btn" onClick={() => void useUpdateStore.getState().checkNow()}>
          {t("checkNow")}
        </button>
      </div>
    </fieldset>
  );
}

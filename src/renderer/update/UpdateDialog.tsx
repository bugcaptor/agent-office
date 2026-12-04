// src/renderer/update/UpdateDialog.tsx
//
// 앱 업데이트 팝업(모달 `update`). 상태는 `updateStore`. 받기는 사람이 누를 때만,
// 설치 파일을 연 뒤에는 종료할지 묻는다(종료는 창 닫기 → quitGuard의 실행 중 세션 확인).
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useAppStore } from "../store/appStore";
import { renderMarkdown } from "../markdown/renderMarkdown";
import { openMarkdownLink } from "../discussion/DiscussionTranscript";
import { progressPercent, useUpdateStore } from "./updateStore";
import "./update.css";

const KNOWN_ERRORS = ["checksum-mismatch", "no-asset", "already-downloading", "not-newer"];

function formatSize(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UpdateDialog() {
  const { t } = useTranslation("update");
  const modal = useAppStore((s) => s.modal);
  const closeModal = useAppStore((s) => s.closeModal);
  const skippedVersion = useAppStore((s) => s.appSettings.skippedUpdateVersion);
  const { status, info, error, errorKind, progress, checkNow, download, skip, later } = useUpdateStore();
  const notesHtml = useMemo(() => renderMarkdown(info?.notes ?? ""), [info?.notes]);
  if (modal.kind !== "update") return null;

  const openPage = () => {
    if (info?.pageUrl) void openUrl(info.pageUrl);
  };
  const errorText = error && KNOWN_ERRORS.includes(error) ? t(`error.${error}`) : (error ?? "");
  const isMac = info?.asset?.name.endsWith(".dmg") ?? false;

  let body: React.ReactNode;
  let actions: React.ReactNode;
  if (status === "checking" || status === "idle") {
    body = <p>{t("checking")}</p>;
    actions = <button className="pixel-btn" onClick={closeModal}>{t("close")}</button>;
  } else if (status === "latest") {
    body = <p>{t("latest", { version: info?.current ?? __APP_VERSION__ })}</p>;
    actions = <button className="pixel-btn" onClick={closeModal}>{t("close")}</button>;
  } else if (status === "error" && errorKind === "check") {
    body = <p className="update-error">{t("checkFailed", { detail: errorText })}</p>;
    actions = (
      <>
        <button className="pixel-btn primary" onClick={() => void checkNow()}>{t("retry")}</button>
        <button className="pixel-btn" onClick={closeModal}>{t("close")}</button>
      </>
    );
  } else if (status === "downloading") {
    const percent = progressPercent(progress);
    body = (
      <>
        <p>{t("downloading", { percent })}</p>
        <div className="update-progress" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <div className="update-progress-fill" style={{ width: `${percent}%` }} />
        </div>
      </>
    );
    actions = <button className="pixel-btn" onClick={later}>{t("later")}</button>;
  } else if (status === "opened") {
    body = (
      <>
        <p>{isMac ? t("openedMac") : t("openedWindows")}</p>
        <p>{t("openedQuit")}</p>
      </>
    );
    actions = (
      <>
        <button
          className="pixel-btn primary"
          onClick={() => {
            closeModal();
            // close()는 CloseRequested를 내서 quitGuard를 거친다(capability `core:window:allow-close` 필요).
            getCurrentWindow()
              .close()
              .catch((e: unknown) => console.error("[update] quit failed:", e));
          }}
        >
          {t("quitNow")}
        </button>
        <button className="pixel-btn" onClick={later}>{t("later")}</button>
      </>
    );
  } else {
    // available, 또는 받기 실패(같은 정보를 보이고 다시 시도).
    body = (
      <>
        <p>{t("available", { latest: info?.latest ?? "", current: info?.current ?? __APP_VERSION__ })}</p>
        {info && info.latest === skippedVersion && <p className="update-hint">{t("skippedNote")}</p>}
        {!info?.asset && <p className="update-hint">{t("noAsset")}</p>}
        {status === "error" && <p className="update-error">{t("downloadFailed", { detail: errorText })}</p>}
        {info?.notes && (
          <div
            className="update-notes md-editor-preview"
            onClick={openMarkdownLink}
            dangerouslySetInnerHTML={{ __html: notesHtml }}
          />
        )}
      </>
    );
    actions = (
      <>
        {info?.asset ? (
          <button className="pixel-btn primary" onClick={() => void download()}>
            {status === "error" ? t("retry") : t("download", { size: formatSize(info.asset.size) })}
          </button>
        ) : (
          <button className="pixel-btn primary" onClick={openPage}>{t("openPage")}</button>
        )}
        <button className="pixel-btn" onClick={skip}>{t("skip")}</button>
        <button className="pixel-btn" onClick={later}>{t("later")}</button>
      </>
    );
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.button === 0 && e.target === e.currentTarget) closeModal();
      }}
    >
      <div className="pixel-panel update-dialog">
        <h2 className="pixel-title">{t("title")}</h2>
        {body}
        {info?.pageUrl && status !== "checking" && (info.asset || status !== "available") && (
          <button type="button" className="update-page-link" onClick={openPage}>
            {t("openPage")}
          </button>
        )}
        <div className="dialog-actions">{actions}</div>
      </div>
    </div>
  );
}

/** 하단 바의 새 버전 배지. 누르면 팝업을 다시 연다. */
export function UpdateBadge() {
  const { t } = useTranslation("update");
  const badge = useUpdateStore((s) => s.badge);
  const latest = useUpdateStore((s) => s.info?.latest);
  const openModal = useAppStore((s) => s.openModal);
  if (!badge || !latest) return null;
  return (
    <button
      type="button"
      className="pixel-btn update-badge"
      title={t("badgeTitle")}
      onClick={() => openModal({ kind: "update" })}
    >
      {t("badge", { version: latest })}
    </button>
  );
}

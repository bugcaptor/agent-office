// src/renderer/repoMemo/RepoMemoDialog.tsx
//
// 저장소 공유 메모 창(`modal.kind === "repo-memo"`). 같은 저장소의 모든 머신·캐릭터가 함께 보는 항목형 메모리
// (항목 하나 = 사실 하나: 제목·한 줄 요약·본문)와 컨텍스트 메모 한 장(지금 상황·인계). 여는 곳은 터미널 탭
// 우클릭 메뉴(그 캐릭터 저장소), 하단 바 📝(저장소 고르기), 원격 대화 보기 머리(그 캐릭터 저장소), 오른쪽 패널
// 저장소 상세 머리 📝다. 본문(읽기·편집·새로 받기)은 `RepoMemoBoard`가 맡고, 창은 저장소 고르기와 닫기만 한다.
import { useEffect, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type { RepoMemoOverview, RepoRef } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { RepoMemoBoard } from "./RepoMemoBoard";
import "./repoMemo.css";

export function RepoMemoDialog() {
  const { t } = useTranslation("repoMemo");
  const modal = useAppStore((s) => s.modal);
  const closeModal = useAppStore((s) => s.closeModal);
  const open = modal.kind === "repo-memo";
  const preset = open ? modal.repo : undefined;
  const [overview, setOverview] = useState<RepoMemoOverview | null>(null);
  const [repo, setRepo] = useState<RepoRef | null>(null);
  const [count, setCount] = useState(0);

  // 열 때: 목록을 받고, 준 저장소(없으면 첫 저장소)를 고른다.
  useEffect(() => {
    if (!open) return;
    setRepo(preset && preset.kind !== "none" ? preset : null);
    let alive = true;
    void tauriApi
      .repoMemoOverview()
      .then((o) => {
        if (!alive) return;
        setOverview(o);
        if (!preset && o.repos[0]) setRepo((r) => r ?? { key: o.repos[0].key, name: o.repos[0].name, kind: o.repos[0].kind });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, preset?.key]);

  // Esc: 입력칸이면 초점만 빼고(실수로 닫지 않게), 아니면 닫는다.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) target.blur();
      else closeModal();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, closeModal]);

  if (!open) return null;

  const rows = overview?.repos ?? [];
  const options = repo && !rows.some((r) => r.key === repo.key) ? [{ ...repo, entries: count }, ...rows] : rows;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e: MouseEvent) => {
        if (e.button === 0 && e.target === e.currentTarget) closeModal();
      }}
    >
      <div className="pixel-panel repo-memo-dialog" role="dialog" aria-label={t("title")}>
        <div className="repo-memo-head">
          <h2 className="pixel-title">📝 {t("title")}</h2>
          <select
            className="repo-memo-pick"
            aria-label={t("pick")}
            value={repo?.key ?? ""}
            onChange={(e) => {
              const row = options.find((r) => r.key === e.target.value);
              if (row) setRepo({ key: row.key, name: row.name, kind: row.kind });
            }}
          >
            {!repo && <option value="">{t("pickPlaceholder")}</option>}
            {options.map((r) => (
              <option key={r.key} value={r.key}>
                {t("pickRow", { name: r.name, count: r.entries })}
              </option>
            ))}
          </select>
          <button type="button" className="pixel-btn" onClick={closeModal}>{t("close")}</button>
        </div>
        {repo && <small className="repo-memo-key" title={repo.key}>{repo.key}</small>}
        {!repo && overview && <p className="repo-memo-hint">{t("noRepos")}</p>}
        {repo && <RepoMemoBoard key={repo.key} repo={repo} onMemo={(m) => setCount(m.entries.length)} />}
      </div>
    </div>
  );
}

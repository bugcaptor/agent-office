// src/renderer/repoMemo/RepoMemoDialog.tsx
//
// 저장소 공유 메모 창(`modal.kind === "repo-memo"`). 같은 저장소의 모든 머신·캐릭터가 함께 보는 항목형 메모리
// (항목 하나 = 사실 하나: 제목·한 줄 요약·본문)와 컨텍스트 메모 한 장(지금 상황·인계). 여는 곳은 터미널 탭
// 우클릭 메뉴(그 캐릭터 저장소), 하단 바 📝(저장소 고르기), 원격 대화 보기 머리(그 캐릭터 저장소)다.
//
// 열려 있는 동안 2.5초마다 새로 받는다. 편집 중인 글은 초안 스토어(`useRepoMemoDrafts`)에 있어 새로 받아도,
// 창을 닫았다 열어도 남는다. 편집을 연 뒤 다른 곳에서 고쳐졌으면 편집기에 알리고, 저장은 본 판(`base`)을 함께
// 보내 백엔드가 다르면 거절한다(`repo-memo-conflict`) — 알림을 본 뒤 저장하면 덮어쓴다.
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type { RepoMemo, RepoMemoEntry, RepoMemoOverview, RepoRef } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { renderMarkdown } from "../markdown/renderMarkdown";
import { openMarkdownLink } from "../discussion/DiscussionTranscript";
import {
  blankDraft,
  checkDraft,
  draftFromContext,
  draftFromEntry,
  errorCode,
  MAX_SUMMARY,
  MAX_TITLE,
  saveRequest,
  staleOf,
  useRepoMemoDrafts,
  type Draft,
  type DraftId,
} from "./repoMemoModel";
import "./repoMemo.css";

const POLL_MS = 2500;

function fmtAt(text: string, lang: string): string {
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) return text;
  return new Date(ms).toLocaleString(lang, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function Markdown({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  // marked+DOMPurify로 거른 HTML만 넣는다.
  return <div className="repo-memo-md md-editor-preview" onClick={openMarkdownLink} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** 두 번 눌러야 실행되는 단추(3초 안). */
function ConfirmButton({ label, again, onConfirm, disabled }: { label: string; again: string; onConfirm: () => void; disabled?: boolean }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(id);
  }, [armed]);
  return (
    <button
      type="button"
      className={`pixel-btn ${armed ? "repo-memo-armed" : "repo-memo-danger"}`}
      disabled={disabled}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
    >
      {armed ? again : label}
    </button>
  );
}

export function RepoMemoDialog() {
  const { t, i18n } = useTranslation("repoMemo");
  const modal = useAppStore((s) => s.modal);
  const closeModal = useAppStore((s) => s.closeModal);
  const openModal = useAppStore((s) => s.openModal);
  const open = modal.kind === "repo-memo";
  const preset = open ? modal.repo : undefined;
  const [overview, setOverview] = useState<RepoMemoOverview | null>(null);
  const [repo, setRepo] = useState<RepoRef | null>(null);
  const [memo, setMemo] = useState<RepoMemo | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const allDrafts = useRepoMemoDrafts((s) => s.drafts);
  const setDraft = useRepoMemoDrafts((s) => s.set);
  const drafts = repo ? allDrafts[repo.key] ?? {} : {};
  const repoRef = useRef<RepoRef | null>(null);
  repoRef.current = repo;

  // 열 때: 목록을 받고, 준 저장소(없으면 첫 저장소)를 고른다.
  useEffect(() => {
    if (!open) return;
    setNotice(null);
    setMemo(null);
    setExpanded(new Set());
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

  const load = useCallback(async () => {
    const want = repoRef.current;
    if (!want) return;
    try {
      const m = await tauriApi.repoMemoRead(want);
      if (repoRef.current?.key !== want.key) return;
      setMemo((old) => (old && old.rev === m.rev && old.key === m.key ? old : m));
    } catch (err) {
      setNotice({ text: errorText(err), error: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!open || !repo) return;
    setMemo(null);
    void load();
    const id = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(id);
  }, [open, repo?.key, load]);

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

  function errorText(err: unknown): string {
    const code = errorCode(err);
    return t(`errors.${code}`, { defaultValue: err instanceof Error ? err.message : String(err) });
  }

  const writable = !!memo?.enabled;
  const update = (id: DraftId, patch: Partial<Draft>) => {
    if (!repo) return;
    setDraft(repo.key, id, { ...(drafts[id] ?? blankDraft()), ...patch });
  };

  const save = async (id: DraftId) => {
    const d = drafts[id];
    if (!repo || !d || busy) return;
    if (id !== "ctx") {
      const why = checkDraft(d);
      if (why) {
        setNotice({ text: t(why.key, { max: why.max }), error: true });
        return;
      }
    }
    setBusy(true);
    try {
      const w = await tauriApi.repoMemoWrite(saveRequest(repo, id, d, staleOf(memo, id, d)));
      setDraft(repo.key, id, null);
      setNotice({ text: w.queued ? t(w.online ? "queued" : "queuedOffline") : t("saved"), error: false });
    } catch (err) {
      setNotice({ text: errorText(err), error: true });
    } finally {
      setBusy(false);
      await load();
    }
  };

  const remove = async (e: RepoMemoEntry) => {
    if (!repo || busy) return;
    setBusy(true);
    try {
      const w = await tauriApi.repoMemoWrite({ key: repo.key, name: repo.name, kind: repo.kind, op: "delete", id: e.id, base: e.rev });
      setNotice({ text: w.queued ? t(w.online ? "queued" : "queuedOffline") : t("deleted"), error: false });
    } catch (err) {
      setNotice({ text: errorText(err), error: true });
    } finally {
      setBusy(false);
      await load();
    }
  };

  const toggle = (id: string) =>
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const rows = overview?.repos ?? [];
  const options = repo && !rows.some((r) => r.key === repo.key) ? [{ ...repo, entries: memo?.entries.length ?? 0 }, ...rows] : rows;

  const editor = (id: DraftId, d: Draft) => {
    const stale = staleOf(memo, id, d);
    return (
      <div key={id} className={`repo-memo-edit${stale ? " stale" : ""}`}>
        {stale && (
          <div className="repo-memo-stale" role="status">
            <span>{t(stale === "deleted" ? "staleDeleted" : "staleEdited")}</span>
            {stale === "edited" && memo && (
              <button
                type="button"
                className="pixel-btn"
                onClick={() => repo && setDraft(repo.key, id, id === "ctx" ? draftFromContext(memo) : draftFromEntry(memo, id.slice(2)))}
              >
                {t("reload")}
              </button>
            )}
          </div>
        )}
        {id === "ctx" ? (
          <textarea className="repo-memo-ctx-text" aria-label={t("contextPlaceholder")} placeholder={t("contextPlaceholder")} value={d.text}
            onChange={(e) => update(id, { text: e.target.value })} />
        ) : (
          <>
            <input aria-label={t("titlePlaceholder")} placeholder={t("titlePlaceholder")} maxLength={MAX_TITLE} value={d.title}
              onChange={(e) => update(id, { title: e.target.value })} />
            <input aria-label={t("summaryPlaceholder")} placeholder={t("summaryPlaceholder")} maxLength={MAX_SUMMARY} value={d.summary}
              onChange={(e) => update(id, { summary: e.target.value })} />
            <textarea aria-label={t("bodyPlaceholder")} placeholder={t("bodyPlaceholder")} value={d.body}
              onChange={(e) => update(id, { body: e.target.value })} />
          </>
        )}
        <div className="repo-memo-row">
          <button type="button" className="pixel-btn repo-memo-primary" disabled={busy} onClick={() => void save(id)}>
            {stale === "edited" ? t("saveForce") : t("save")}
          </button>
          <button type="button" className="pixel-btn" onClick={() => repo && setDraft(repo.key, id, null)}>{t("cancel")}</button>
        </div>
      </div>
    );
  };

  const orphanDrafts = memo
    ? (Object.keys(drafts) as DraftId[]).filter((k) => k.startsWith("e:") && !memo.entries.some((e) => e.id === k.slice(2)))
    : [];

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
              if (row) {
                setRepo({ key: row.key, name: row.name, kind: row.kind });
                setExpanded(new Set());
                setNotice(null);
              }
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
        {memo && (
          <>
            {!memo.enabled && (
              <p className="repo-memo-note">
                {t("offNote")}{" "}
                <button type="button" className="files-link" onClick={() => openModal({ kind: "settings" })}>{t("openSettings")}</button>
              </p>
            )}
            {memo.enabled && memo.client && <p className="repo-memo-note">{t(memo.online ? "clientNote" : "offlineNote")}</p>}
            {memo.kind === "local" && <p className="repo-memo-note">{t("localNote")}</p>}
          </>
        )}
        {notice && <p className={`repo-memo-notice${notice.error ? " error" : ""}`} role="status">{notice.text}</p>}
        {repo && !memo && <p className="repo-memo-hint">{t("loading")}</p>}
        {repo && memo && (
          <div className="repo-memo-scroll">
            <section className="repo-memo-sec">
              <div className="repo-memo-sec-head">
                <h3>{t("context")}</h3>
                {writable && !drafts.ctx && (
                  <button type="button" className="pixel-btn" onClick={() => setDraft(repo.key, "ctx", draftFromContext(memo))}>{t("edit")}</button>
                )}
              </div>
              {memo.context && <small className="repo-memo-meta">{[memo.context.updatedBy, fmtAt(memo.context.updatedAt, i18n.language)].filter(Boolean).join(" · ")}</small>}
              {drafts.ctx ? (
                editor("ctx", drafts.ctx)
              ) : memo.context?.text.trim() ? (
                <Markdown text={memo.context.text} />
              ) : (
                <p className="repo-memo-hint">{t("contextHelp")} {t("noContext")}</p>
              )}
            </section>
            <section className="repo-memo-sec">
              <div className="repo-memo-sec-head">
                <h3>{t("entries", { count: memo.entries.length })}</h3>
                {writable && !drafts.new && (
                  <button type="button" className="pixel-btn repo-memo-primary" onClick={() => setDraft(repo.key, "new", blankDraft())}>{t("add")}</button>
                )}
              </div>
              <p className="repo-memo-hint">{t("entriesHelp")}</p>
              {drafts.new && editor("new", drafts.new)}
              {memo.entries.length === 0 && !drafts.new && <p className="repo-memo-hint">{t("noEntries")}</p>}
              <ul className="repo-memo-list">
                {memo.entries.map((e) => {
                  const id: DraftId = `e:${e.id}`;
                  const d = drafts[id];
                  if (d) return <li key={e.id}>{editor(id, d)}</li>;
                  const isOpen = expanded.has(e.id);
                  return (
                    <li key={e.id} className={`repo-memo-item${isOpen ? " open" : ""}`}>
                      <button type="button" className="repo-memo-item-head" aria-expanded={isOpen} onClick={() => toggle(e.id)}>
                        <span className="repo-memo-caret">{isOpen ? "▾" : "▸"}</span>
                        <span className="repo-memo-item-text">
                          <strong>{e.title}</strong>
                          {e.summary && <span>{e.summary}</span>}
                          <small className="repo-memo-meta">{[e.updatedBy, fmtAt(e.updatedAt, i18n.language)].filter(Boolean).join(" · ")}</small>
                        </span>
                      </button>
                      {isOpen && (
                        <div className="repo-memo-item-body">
                          {e.body.trim() ? <Markdown text={e.body} /> : <p className="repo-memo-hint">{t("emptyBody")}</p>}
                          {writable && (
                            <div className="repo-memo-row">
                              <button type="button" className="pixel-btn" onClick={() => {
                                const draft = draftFromEntry(memo, e.id);
                                if (draft) setDraft(repo.key, id, draft);
                              }}>{t("edit")}</button>
                              <ConfirmButton label={t("delete")} again={t("again")} disabled={busy} onConfirm={() => void remove(e)} />
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
                {orphanDrafts.map((id) => <li key={id}>{editor(id, drafts[id]!)}</li>)}
              </ul>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

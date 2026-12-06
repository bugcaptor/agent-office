// src/renderer/repoMemo/RepoMemoBoard.tsx
//
// 저장소 공유 메모 편집판: 한 저장소의 컨텍스트 메모 한 장과 항목(제목·한 줄 요약·본문)을 보고 더하고 고치고 지운다.
// 메모 창(`RepoMemoDialog`)과 오른쪽 패널 저장소 상세의 메모 탭(`RepoDetailPanel`)이 함께 쓴다.
//
// 보이는 동안 `pollMs`마다 새로 받는다. 편집 중인 글은 초안 스토어(`useRepoMemoDrafts`)에 있어 새로 받아도, 창·탭을
// 닫았다 열어도 남는다(창과 패널이 같은 초안을 본다). 편집을 연 뒤 다른 곳에서 고쳐졌으면 편집기에 알리고, 저장은 본 판
// (`base`)을 함께 보내 백엔드가 다르면 거절한다(`repo-memo-conflict`) — 알림을 본 뒤 저장하면 덮어쓴다.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { RepoMemo, RepoMemoEntry, RepoRef } from "@shared/types";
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

export interface RepoMemoBoardProps {
  repo: RepoRef;
  /** 새로 받는 간격. */
  pollMs?: number;
  /** 좁은 자리(오른쪽 패널): 도움말 줄을 줄이고 스크롤을 바깥에 맡긴다. */
  compact?: boolean;
  /** 받은 메모(창의 저장소 고르기에 항목 수를 보이려고). */
  onMemo?: (memo: RepoMemo) => void;
}

export function RepoMemoBoard({ repo, pollMs = 2500, compact = false, onMemo }: RepoMemoBoardProps) {
  const { t, i18n } = useTranslation("repoMemo");
  const openModal = useAppStore((s) => s.openModal);
  const [memo, setMemo] = useState<RepoMemo | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const drafts = useRepoMemoDrafts((s) => s.drafts[repo.key]) ?? {};
  const setDraft = useRepoMemoDrafts((s) => s.set);
  const repoRef = useRef(repo);
  repoRef.current = repo;
  const onMemoRef = useRef(onMemo);
  onMemoRef.current = onMemo;

  const errorText = (err: unknown): string =>
    t(`errors.${errorCode(err)}`, { defaultValue: err instanceof Error ? err.message : String(err) });

  const load = useCallback(async () => {
    const want = repoRef.current;
    try {
      const m = await tauriApi.repoMemoRead(want);
      if (repoRef.current.key !== want.key) return;
      setMemo((old) => (old && old.rev === m.rev && old.key === m.key ? old : m));
      onMemoRef.current?.(m);
    } catch (err) {
      if (repoRef.current.key === want.key) setNotice({ text: errorText(err), error: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setMemo(null);
    setNotice(null);
    setExpanded(new Set());
    void load();
    const id = setInterval(() => void load(), pollMs);
    return () => clearInterval(id);
  }, [repo.key, pollMs, load]);

  const writable = !!memo?.enabled;
  const update = (id: DraftId, patch: Partial<Draft>) => setDraft(repo.key, id, { ...(drafts[id] ?? blankDraft()), ...patch });

  const save = async (id: DraftId) => {
    const d = drafts[id];
    if (!d || busy) return;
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
    if (busy) return;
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
                onClick={() => setDraft(repo.key, id, id === "ctx" ? draftFromContext(memo) : draftFromEntry(memo, id.slice(2)))}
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
          <button type="button" className="pixel-btn" onClick={() => setDraft(repo.key, id, null)}>{t("cancel")}</button>
        </div>
      </div>
    );
  };

  const orphanDrafts = memo
    ? (Object.keys(drafts) as DraftId[]).filter((k) => k.startsWith("e:") && !memo.entries.some((e) => e.id === k.slice(2)))
    : [];

  return (
    <div className={`repo-memo-board${compact ? " compact" : ""}`}>
      {memo && (
        <>
          {!memo.enabled && (
            <p className="repo-memo-note">
              {t("offNote")}{" "}
              <button type="button" className="files-link" onClick={() => openModal({ kind: "settings" })}>{t("openSettings")}</button>
            </p>
          )}
          {memo.enabled && memo.client && <p className="repo-memo-note">{t(memo.online ? "clientNote" : "offlineNote")}</p>}
          {memo.kind === "local" && !compact && <p className="repo-memo-note">{t("localNote")}</p>}
        </>
      )}
      {notice && <p className={`repo-memo-notice${notice.error ? " error" : ""}`} role="status">{notice.text}</p>}
      {!memo && <p className="repo-memo-hint">{t("loading")}</p>}
      {memo && (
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
              <p className="repo-memo-hint">{compact ? t("noContext") : `${t("contextHelp")} ${t("noContext")}`}</p>
            )}
          </section>
          <section className="repo-memo-sec">
            <div className="repo-memo-sec-head">
              <h3>{t("entries", { count: memo.entries.length })}</h3>
              {writable && !drafts.new && (
                <button type="button" className="pixel-btn repo-memo-primary" onClick={() => setDraft(repo.key, "new", blankDraft())}>{t("add")}</button>
              )}
            </div>
            {!compact && <p className="repo-memo-hint">{t("entriesHelp")}</p>}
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
  );
}

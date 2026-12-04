// src/renderer/repoScripts/RepoScriptsDialog.tsx
//
// 저장소 스크립트 창(`modal.kind === "repo-scripts"`). 터미널 탭 우클릭 메뉴에서 그 캐릭터 작업 폴더의 저장소로 연다.
// 스크립트를 만들고 고치고, 내용을 확인한 뒤 **켠다** — 켜기는 이 창에만 있다(웹·`office-script`에는 없다).
// 만들거나 고치면 다시 꺼진다. 켠 스크립트는 여기와 웹 상태판 캐릭터 화면에서 돌린다.
// 열려 있는 동안 2초마다 새로 받아 실행 중 출력 꼬리와 끝난 결과를 보인다.
import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { REPO_SCRIPT_EXPLAIN_PROVIDERS, type RepoScript, type RepoScriptRun, type RepoScriptsView } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { lacksErrexit, repoStatePart } from "./repoScriptsModel";
import "./repoScripts.css";

const POLL_MS = 2000;

type Draft = { id: string | null; label: string; note: string; script: string; timeoutMin: string };

function errCode(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.split(":")[0].trim();
}

function fmtDur(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${s}s`;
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
    <button type="button" className={`pixel-btn ${armed ? "repo-scripts-armed" : ""}`} disabled={disabled}
      onClick={() => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); }}>
      {armed ? again : label}
    </button>
  );
}

export function RepoScriptsDialog() {
  const { t, i18n } = useTranslation("repoScripts");
  const modal = useAppStore((s) => s.modal);
  const closeModal = useAppStore((s) => s.closeModal);
  const open = modal.kind === "repo-scripts";
  const agentId = open ? modal.agentId : null;
  const agentName = useAppStore((s) => (agentId ? s.agents[agentId]?.name : undefined));
  const [view, setView] = useState<RepoScriptsView | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [confirm, setConfirm] = useState<{ scriptId: string; names: string[] } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [provider, setProvider] = useState<string>("");
  const agentRef = useRef<string | null>(null);
  agentRef.current = agentId;

  const load = useCallback(async () => {
    const want = agentRef.current;
    if (!want) return;
    try {
      const v = await tauriApi.repoScriptsForAgent(want);
      if (agentRef.current === want) setView(v);
    } catch (err) {
      setNotice({ text: errorText(errCode(err)), error: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!open) return;
    setView(null);
    setDraft(null);
    setNotice(null);
    setConfirm(null);
    void load();
    const id = setInterval(() => { void load(); setNow(Date.now()); }, POLL_MS);
    return () => clearInterval(id);
  }, [open, agentId, load]);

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

  if (!open || !agentId) return null;

  function errorText(code: string): string {
    const known = t(`err.${code}`, { defaultValue: "" });
    return known || code;
  }

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) setNotice({ text: ok, error: false });
      await load();
      return true;
    } catch (err) {
      setNotice({ text: errorText(errCode(err)), error: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const key = view?.repo.key ?? "";
  const running = view?.runs.find((r) => r.status === "running");

  const save = async () => {
    if (!draft) return;
    const minutes = Number(draft.timeoutMin) || 0;
    const done = await act(
      () => draft.id
        ? tauriApi.repoScriptsEdit(key, draft.id, { label: draft.label, script: draft.script, note: draft.note, timeoutMin: minutes })
        : tauriApi.repoScriptsAdd(agentId, draft.label, draft.script, draft.note, minutes || undefined),
      t("savedOff"),
    );
    if (done) setDraft(null);
  };

  const run = async (scriptId: string, force: boolean) => {
    setConfirm(null);
    setBusy(true);
    try {
      const r = await tauriApi.repoScriptsRun(agentId, scriptId, force);
      if (r.busy?.length) setConfirm({ scriptId, names: r.busy });
      else setNotice(null);
      await load();
    } catch (err) {
      setNotice({ text: errorText(errCode(err)), error: true });
    } finally {
      setBusy(false);
    }
  };

  const move = (index: number, delta: number) => {
    if (!view) return;
    const ids = view.scripts.map((s) => s.id);
    const j = index + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    void act(() => tauriApi.repoScriptsReorder(key, ids));
  };

  const fmtAt = (ms: number) => new Date(ms).toLocaleString(i18n.language, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

  const editor = (d: Draft) => (
    <div className="repo-scripts-editor">
      <input aria-label={t("labelPh")} placeholder={t("labelPh")} maxLength={60} value={d.label} onChange={(e) => setDraft({ ...d, label: e.target.value })} />
      <input aria-label={t("notePh")} placeholder={t("notePh")} maxLength={500} value={d.note} onChange={(e) => setDraft({ ...d, note: e.target.value })} />
      <textarea aria-label={t("scriptPh")} placeholder={t("scriptPh")} spellCheck={false} value={d.script} onChange={(e) => setDraft({ ...d, script: e.target.value })} />
      <label className="repo-scripts-row repo-scripts-meta">
        {t("timeoutLabel")}
        <input type="number" min={1} max={60} className="repo-scripts-minutes" aria-label={t("timeoutLabel")}
          placeholder={String(Math.round((view?.timeoutSec ?? 600) / 60))} value={d.timeoutMin} onChange={(e) => setDraft({ ...d, timeoutMin: e.target.value })} />
      </label>
      <p className="repo-scripts-hint">{t("editorHint")}</p>
      <div className="repo-scripts-row">
        <button type="button" className="pixel-btn repo-scripts-primary" disabled={busy || !d.label.trim() || !d.script.trim()} onClick={() => void save()}>{t("save")}</button>
        <button type="button" className="pixel-btn" onClick={() => setDraft(null)}>{t("cancel")}</button>
      </div>
    </div>
  );

  const scriptCard = (s: RepoScript, index: number) => {
    if (draft?.id === s.id) return <li key={s.id} className="repo-scripts-item">{editor(draft)}</li>;
    return (
      <li key={s.id} className={`repo-scripts-item${s.enabled ? " on" : ""}`}>
        <div className="repo-scripts-row">
          <strong className="repo-scripts-label">{s.label}</strong>
          <span className={`repo-scripts-chip ${s.enabled ? "on" : "off"}`}>{s.enabled ? t("on") : t("off")}</span>
          <span className="repo-scripts-meta">{t("by", { by: s.by === "human" ? t("human") : s.by, at: fmtAt(s.updatedAt) })} · {t("timeoutShort", { minutes: s.timeoutMin ?? Math.round((view?.timeoutSec ?? 600) / 60) })}</span>
        </div>
        {s.note && <p className="repo-scripts-note">{s.note}</p>}
        {!s.enabled && lacksErrexit(s.script) && <p className="repo-scripts-warn">{t("noErrexit")}</p>}
        <pre className="repo-scripts-code">{s.script}</pre>
        <div className="repo-scripts-row">
          <button type="button" className="pixel-btn repo-scripts-primary" disabled={busy || !s.enabled || !!running} title={!s.enabled ? t("runOffHint") : undefined}
            onClick={() => void run(s.id, false)}>▶ {t("run")}</button>
          {s.enabled
            ? <button type="button" className="pixel-btn" disabled={busy} onClick={() => void act(() => tauriApi.repoScriptsSetEnabled(key, s.id, false))}>{t("disable")}</button>
            : <ConfirmButton label={t("enable")} again={t("enableAgain")} disabled={busy} onConfirm={() => void act(() => tauriApi.repoScriptsSetEnabled(key, s.id, true), t("enabled"))} />}
          <button type="button" className="pixel-btn" disabled={busy || !!draft} onClick={() => setDraft({ id: s.id, label: s.label, note: s.note ?? "", script: s.script, timeoutMin: s.timeoutMin ? String(s.timeoutMin) : "" })}>{t("edit")}</button>
          <ConfirmButton label={t("delete")} again={t("deleteAgain")} disabled={busy} onConfirm={() => void act(() => tauriApi.repoScriptsDelete(key, s.id))} />
          <span className="repo-scripts-grow" />
          <button type="button" className="pixel-btn" aria-label={t("up")} disabled={busy || index === 0} onClick={() => move(index, -1)}>↑</button>
          <button type="button" className="pixel-btn" aria-label={t("down")} disabled={busy || index === (view?.scripts.length ?? 0) - 1} onClick={() => move(index, 1)}>↓</button>
        </div>
        {confirm?.scriptId === s.id && (
          <div className="repo-scripts-confirm" role="alert">
            <span>{t("busyWarn", { names: confirm.names.join(", ") })}</span>
            <button type="button" className="pixel-btn repo-scripts-primary" onClick={() => void run(s.id, true)}>{t("runAnyway")}</button>
            <button type="button" className="pixel-btn" onClick={() => setConfirm(null)}>{t("cancel")}</button>
          </div>
        )}
      </li>
    );
  };

  const statusText = (r: RepoScriptRun) =>
    r.status === "failed" && r.exit != null ? t("status.failedCode", { code: r.exit }) : t(`status.${r.status}`);

  const stateText = (code: string) => {
    const { key: k, n } = repoStatePart(code);
    return t(`state.${k}`, { n, defaultValue: code });
  };

  /** 정상 종료가 아닌 실행: 남은 저장소 상태, LLM 설명, 캐릭터에게 맡기기. */
  const failure = (r: RepoScriptRun) => {
    if (r.status === "running" || r.status === "ok") return null;
    const x = r.explanation;
    return (
      <div className="repo-scripts-failure">
        {r.repoState?.length ? (
          <ul className="repo-scripts-state" aria-label={t("stateTitle")}>
            {r.repoState.map((code) => <li key={code}>⚠ {stateText(code)}</li>)}
          </ul>
        ) : null}
        {x && (
          <div className={`repo-scripts-expl ${x.state}`}>
            {x.state === "pending" && t("explaining", { source: x.source })}
            {x.state === "done" && <><span className="repo-scripts-expl-text">{x.text}</span><small> · {x.source}</small></>}
            {x.state === "failed" && t("explainFailed", { source: x.source, error: x.error })}
          </div>
        )}
        <div className="repo-scripts-row">
          <select aria-label={t("provider")} value={provider} onChange={(e) => setProvider(e.target.value)}>
            {REPO_SCRIPT_EXPLAIN_PROVIDERS.map((p) => <option key={p} value={p}>{p ? p : t("providerDefault")}</option>)}
          </select>
          <button type="button" className="pixel-btn" disabled={busy || x?.state === "pending"}
            onClick={() => void act(() => tauriApi.repoScriptsExplain(agentId, r.id, provider || undefined))}>💬 {t("explain")}</button>
          <ConfirmButton label={`🤝 ${t("handoff")}`} again={t("handoffAgain")} disabled={busy}
            onConfirm={() => void act(() => tauriApi.repoScriptsHandoff(agentId, r.id), t("handedOff", { name: agentName ?? "" }))} />
          {r.handedOffAt && <span className="repo-scripts-meta">{t("handedOffAt", { at: fmtAt(r.handedOffAt) })}</span>}
        </div>
      </div>
    );
  };

  const runCard = (r: RepoScriptRun) => (
    <li key={r.id} className={`repo-scripts-run ${r.status}`}>
      <div className="repo-scripts-row">
        <strong>{r.label}</strong>
        <span className={`repo-scripts-chip ${r.status}`}>{statusText(r)}</span>
        <span className="repo-scripts-meta">
          {[fmtAt(r.startedAt), fmtDur((r.endedAt ?? now) - r.startedAt), r.agentName, r.origin === "web" ? "🌐" : "🖥"].join(" · ")}
        </span>
        <span className="repo-scripts-grow" />
        {r.status === "running" && <button type="button" className="pixel-btn" onClick={() => void act(() => tauriApi.repoScriptsStop(agentId, r.id))}>■ {t("stop")}</button>}
      </div>
      {r.status === "running"
        ? r.output && <pre className="repo-scripts-out">{r.output}</pre>
        : r.output && (
          <details className="repo-scripts-details" open={r.lines <= 12}>
            <summary>{t("output", { n: r.lines })}{r.dropped ? ` · ${t("dropped", { n: r.dropped })}` : ""}</summary>
            <pre className="repo-scripts-out">{r.output}</pre>
          </details>
        )}
      {failure(r)}
    </li>
  );

  return (
    <div className="modal-backdrop" onMouseDown={(e: MouseEvent) => { if (e.button === 0 && e.target === e.currentTarget) closeModal(); }}>
      <div className="pixel-panel repo-scripts-dialog" role="dialog" aria-label={t("title")}>
        <div className="repo-scripts-head">
          <h2 className="pixel-title">⚙ {t("title")}</h2>
          <span className="repo-scripts-meta repo-scripts-grow">{[agentName, view?.repo.name].filter(Boolean).join(" · ")}</span>
          <button type="button" className="pixel-btn" onClick={closeModal}>{t("close")}</button>
        </div>
        {view?.root && <small className="repo-scripts-meta" title={view.root}>{view.root}</small>}
        <p className="repo-scripts-hint">{t("help")}</p>
        {notice && <p className={`repo-scripts-notice${notice.error ? " error" : ""}`} role="status">{notice.text}</p>}
        <div className="repo-scripts-body">
          {!view && <p className="repo-scripts-hint">{t("loading")}</p>}
          {view && view.repo.kind === "none" && <p className="repo-scripts-hint">{t("noRepo")}</p>}
          {view && view.repo.kind !== "none" && (
            <>
              {view.scripts.length === 0 && !draft && <p className="repo-scripts-hint">{t("empty")}</p>}
              <ul className="repo-scripts-list">{view.scripts.map(scriptCard)}</ul>
              {draft && draft.id === null ? editor(draft) : (
                <button type="button" className="pixel-btn" disabled={busy || !!draft} onClick={() => setDraft({ id: null, label: "", note: "", script: "", timeoutMin: "" })}>{t("add")}</button>
              )}
              <h3 className="repo-scripts-sub">{t("runs")}</h3>
              {view.runs.length === 0 && <p className="repo-scripts-hint">{t("noRuns")}</p>}
              <ul className="repo-scripts-list">{[...view.runs].reverse().map(runCard)}</ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

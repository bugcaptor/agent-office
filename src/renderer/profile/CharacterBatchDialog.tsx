// src/renderer/profile/CharacterBatchDialog.tsx
//
// 캐릭터 묶음 내보내기·가져오기 창(모달 `character-batch`, 하단 바 ＋ New Agent 옆 버튼).
// - 내보내기: 캐릭터를 체크로 골라(처음엔 모두) 한 개짜리 내보내기와 같은 번들을 zip 하나에 담는다.
// - 가져오기: zip을 고르면 안의 `.json`을 파일마다 판정해 보여 주고, 고른 것만 새 캐릭터로 만든다.
//   같은 이름의 캐릭터가 이미 있으면 처음엔 꺼 두고, 그 줄에서 덮어쓰기(기본)·새로 추가를 고른다.
// 다이얼로그 취소는 안내 없이 그대로 둔다.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAppStore } from "../store/appStore";
import { tauriApi } from "../ipc/tauriApi";
import { AgentFace } from "../workpanels/AgentFace";
import {
  importPlan,
  initialImportSelection,
  judgeZipEntries,
  type BatchImportItem,
  type DuplicateChoice,
} from "./characterBatch";
import { exportCharactersZip, importCharacterBundles } from "./characterBatchActions";
import { BUNDLE_ERROR_KEY } from "./useCharacterIo";
import "./characterBatch.css";

type Note = { text: string; error?: boolean };
type Pending = { items: BatchImportItem[]; picked: boolean[]; choices: DuplicateChoice[] };

export function CharacterBatchDialog() {
  const { t } = useTranslation(["profile", "common"]);
  const open = useAppStore((s) => s.modal.kind === "character-batch");
  const closeModal = useAppStore((s) => s.closeModal);
  const agents = useAppStore((s) => s.agents);
  const agentOrder = useAppStore((s) => s.agentOrder);
  // 뺀 것만 기억해 처음과 새로 생긴 캐릭터가 모두 고른 상태가 되게 한다.
  const [excluded, setExcluded] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  useEffect(() => {
    if (open) { setExcluded([]); setNote(null); setPending(null); }
  }, [open]);
  if (!open) return null;

  const ids = agentOrder.filter((id) => agents[id]);
  const exportIds = ids.filter((id) => !excluded.includes(id));
  const filterName = t("batch.fileFilter");
  const run = async (task: () => Promise<void>) => {
    setBusy(true); setNote(null);
    try { await task(); } finally { setBusy(false); }
  };
  const close = () => { if (!busy) closeModal(); };

  const onExport = () => run(async () => {
    try {
      const saved = await exportCharactersZip(exportIds, filterName);
      if (saved) setNote({ text: t("batch.exported", { count: exportIds.length, path: saved }) });
    } catch (err) {
      console.warn("character-batch: export failed", err);
      setNote({ text: t("batch.exportFailed"), error: true });
    }
  });

  const onPick = () => run(async () => {
    setPending(null);
    let read;
    try { read = await tauriApi.importCharactersZip(filterName); } catch (err) {
      console.warn("character-batch: read failed", err);
      setNote({ text: t("batch.readFailed"), error: true });
      return;
    }
    if (!read) return;
    const st = useAppStore.getState();
    const existing = st.agentOrder.flatMap((id) => (st.agents[id] ? [st.agents[id]] : []));
    const items = judgeZipEntries(read, existing);
    if (!items.length) { setNote({ text: t("batch.empty"), error: true }); return; }
    setPending({ items, picked: initialImportSelection(items), choices: items.map(() => "overwrite") });
  });

  const onConfirm = () => run(async () => {
    if (!pending) return;
    const plan = importPlan(pending.items, pending.picked, pending.choices);
    try {
      const { created, overwritten, imageFailed } = await importCharacterBundles(plan);
      setPending(null);
      const parts = [t("batch.imported", { count: created.length + overwritten.length })];
      if (overwritten.length) parts.push(t("batch.overwrittenCount", { count: overwritten.length }));
      if (imageFailed.length) parts.push(t("batch.imageFailed", { names: imageFailed.join(", ") }));
      setNote({ text: parts.join(" "), error: imageFailed.length > 0 });
    } catch (err) {
      console.warn("character-batch: import failed", err);
      setNote({ text: t("batch.importFailed"), error: true });
    }
  });

  const toggleExport = (id: string, on: boolean) =>
    setExcluded((cur) => (on ? cur.filter((x) => x !== id) : [...cur, id]));
  const togglePick = (i: number, on: boolean) =>
    setPending((p) => (p ? { ...p, picked: p.picked.map((v, j) => (j === i ? on : v)) } : p));
  const setChoice = (i: number, choice: DuplicateChoice) =>
    setPending((p) => (p ? { ...p, choices: p.choices.map((v, j) => (j === i ? choice : v)) } : p));
  const pickedCount = pending ? pending.picked.filter(Boolean).length : 0;
  const fileName = (path: string) => path.split("/").pop() || path;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.button === 0 && e.target === e.currentTarget) close(); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
      <div className="pixel-panel char-batch-dialog" role="dialog" aria-modal="true" aria-label={t("batch.title")}>
        <h2 className="pixel-title">{t("batch.title")}</h2>

        <section className="char-batch-section">
          <h3>{t("batch.exportHeading")}</h3>
          {ids.length === 0 ? <p className="char-batch-muted">{t("batch.noCharacters")}</p> : <>
            <label className="char-batch-all">
              <input type="checkbox" checked={exportIds.length === ids.length} disabled={busy}
                onChange={(e) => setExcluded(e.target.checked ? [] : ids)} />
              {t("batch.selectAll")}
            </label>
            <ul className="char-batch-list">
              {ids.map((id) => <li key={id}>
                <label>
                  <input type="checkbox" checked={!excluded.includes(id)} disabled={busy}
                    onChange={(e) => toggleExport(id, e.target.checked)} />
                  <AgentFace agentId={id} />
                  <span className="char-batch-name">{agents[id].name}</span>
                  {agents[id].role && <small className="char-batch-muted">{agents[id].role}</small>}
                </label>
              </li>)}
            </ul>
          </>}
          <p className="char-batch-muted">{t("batch.exportHint")}</p>
          <div className="dialog-actions">
            <button type="button" className="pixel-btn primary" disabled={busy || !exportIds.length} onClick={() => void onExport()}>
              {t("batch.export", { count: exportIds.length })}
            </button>
          </div>
        </section>

        <section className="char-batch-section">
          <h3>{t("batch.importHeading")}</h3>
          <p className="char-batch-muted">{t("batch.importHint")}</p>
          {pending && <ul className="char-batch-list">
            {pending.items.map((item, i) => <li key={`${item.file}-${i}`}>
              <label className={item.ok ? undefined : "char-batch-bad"}>
                <input type="checkbox" checked={pending.picked[i]} disabled={busy || !item.ok}
                  onChange={(e) => togglePick(i, e.target.checked)} />
                {item.ok ? <>
                  <span className="char-batch-name">{item.bundle.profile.name}</span>
                  {item.bundle.profile.role && <small className="char-batch-muted">{item.bundle.profile.role}</small>}
                  {item.duplicateOf && <small className="char-batch-warn">{t("batch.duplicate")}</small>}
                </> : <>
                  <span className="char-batch-name">{fileName(item.file)}</span>
                  <small className="char-batch-warn">
                    {item.error === "unreadable" ? t("batch.unreadable") : t(BUNDLE_ERROR_KEY[item.error])}
                  </small>
                </>}
                <small className="char-batch-file" title={item.file}>{item.file}</small>
              </label>
              {item.ok && item.duplicateOf && <select className="char-batch-choice"
                aria-label={t("batch.duplicateChoice", { name: item.bundle.profile.name })}
                value={pending.choices[i]} disabled={busy}
                onChange={(e) => setChoice(i, e.target.value as DuplicateChoice)}>
                <option value="overwrite">{t("batch.choiceOverwrite")}</option>
                <option value="add">{t("batch.choiceAdd")}</option>
              </select>}
            </li>)}
          </ul>}
          <div className="dialog-actions">
            {pending && <button type="button" className="pixel-btn primary" disabled={busy || !pickedCount} onClick={() => void onConfirm()}>
              {t("batch.importConfirm", { count: pickedCount })}
            </button>}
            <button type="button" className="pixel-btn" disabled={busy} onClick={() => void onPick()}>
              {pending ? t("batch.pickAgain") : t("batch.pick")}
            </button>
          </div>
        </section>

        {note && <p className={note.error ? "char-batch-note error" : "char-batch-note"} role="status">{note.text}</p>}
        <div className="dialog-actions">
          <button type="button" className="pixel-btn" disabled={busy} onClick={closeModal}>{t("batch.close")}</button>
        </div>
      </div>
    </div>
  );
}

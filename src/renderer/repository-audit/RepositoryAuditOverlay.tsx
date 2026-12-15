import { useTranslation } from "react-i18next";
import { useEscapeToClose } from "../shared/useEscapeToClose";
import { auditStates, canPush } from "./repositoryAuditStatus";
import { auditActionPending, useRepositoryAuditStore } from "./repositoryAuditStore";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { checkoutForSession } from "../repoRegistry/workPlace";
import { RepoNote } from "../repoRegistry/RepoNote";
import "./repositoryAudit.css";

export function RepositoryAuditOverlay() {
  const { t } = useTranslation("app");
  const open = useRepositoryAuditStore((s) => s.open);
  const items = useRepositoryAuditStore((s) => s.items);
  const loading = useRepositoryAuditStore((s) => s.loading);
  const error = useRepositoryAuditStore((s) => s.error);
  const close = useRepositoryAuditStore((s) => s.close);
  const refresh = useRepositoryAuditStore((s) => s.refresh);
  const pushing = useRepositoryAuditStore((s) => s.pushing);
  const pushErrors = useRepositoryAuditStore((s) => s.pushErrors);
  const push = useRepositoryAuditStore((s) => s.push);
  const openingTerminal = useRepositoryAuditStore((s) => s.openingTerminal);
  const terminalErrors = useRepositoryAuditStore((s) => s.terminalErrors);
  const openTerminal = useRepositoryAuditStore((s) => s.openTerminal);
  const actionPending = useRepositoryAuditStore(auditActionPending);
  const registry = useRepoRegistry((s) => s.repos);
  useEscapeToClose(open, close);
  if (!open) return null;
  return (
    <div
      className="repository-audit-overlay"
      onMouseDown={(e) => {
        if (e.button === 0 && e.target === e.currentTarget) close();
      }}
    >
      <section
        className="pixel-panel repository-audit-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("repositoryAudit.aria")}
      >
        <header>
          <div>
            <h2>{t("repositoryAudit.title")}</h2>
            <p>{t("repositoryAudit.basisNote")}</p>
          </div>
          <div className="repository-audit-actions">
            <button className="pixel-btn" onClick={() => void refresh()} disabled={loading || actionPending}>
              {t("repositoryAudit.refresh")}
            </button>
            <button className="pixel-btn" onClick={close}>{t("repositoryAudit.close")}</button>
          </div>
        </header>
        {loading ? (
          <p className="repository-audit-message">{t("repositoryAudit.loading")}</p>
        ) : error ? (
          <p className="repository-audit-message">{t("repositoryAudit.error")}</p>
        ) : items.length === 0 ? (
          <p className="repository-audit-message">{t("repositoryAudit.empty")}</p>
        ) : (
          <ul className="repository-audit-list">
            {items.map((item) => (
              <li key={item.path} className="repository-audit-row">
                <div className="repository-audit-identity">
                  <strong>{item.name}</strong>
                  <RepoNote note={checkoutForSession(registry, { cwd: item.path })?.note} />
                  <small>{item.branch ?? t("repositoryAudit.noBranch")} · {item.path}</small>
                  {terminalErrors[item.path] && (
                    <small className="repository-audit-terminal-error">
                      {t("repositoryAudit.terminalError")}
                    </small>
                  )}
                  {item.path in pushErrors && (
                    <small className="repository-audit-terminal-error" title={pushErrors[item.path] || undefined}>
                      {t("repositoryAudit.pushError")}
                    </small>
                  )}
                </div>
                <div className="repository-audit-states">
                  {auditStates(item).map((state) => (
                    <span key={state} className={`repository-audit-state ${state}`}>
                      {t(`repositoryAudit.state.${state}`, {
                        ahead: item.ahead,
                        behind: item.behind,
                        count: item.changedCount,
                      })}
                    </span>
                  ))}
                </div>
                <div className="repository-audit-row-actions">
                  {canPush(item) && (
                    <button
                      className="pixel-btn"
                      disabled={!!pushing[item.path] || !!openingTerminal[item.path] || item.path in pushErrors}
                      title={t("repositoryAudit.pushTitle", { count: item.ahead, upstream: item.upstream })}
                      onClick={() => void push(item.path)}
                    >
                      {pushing[item.path] ? t("repositoryAudit.pushing") : t("repositoryAudit.push")}
                    </button>
                  )}
                  <button
                    className="pixel-btn"
                    disabled={!!pushing[item.path] || !!openingTerminal[item.path]}
                    onClick={() => void openTerminal(item.path)}
                  >
                    {t("repositoryAudit.terminal")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

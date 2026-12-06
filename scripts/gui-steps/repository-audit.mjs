// npm run gui:shot -- --scenario tower --script scripts/gui-steps/repository-audit.mjs
export default async ({ page, shot }) => {
  await page.evaluate(async () => {
    const { tauriApi } = await import("/src/renderer/guiHarness/fakeApi.ts");
    const push = tauriApi.repositoryAuditPush;
    const gate = new Promise((resolve) => { window.__finishAuditPush = resolve; });
    tauriApi.repositoryAuditPush = async (path) => { await gate; return push(path); };
    const { officeBus } = await import("/src/renderer/ipc/sessionBridge.ts");
    officeBus.emitRepositoryServerClicked();
  });
  const dialog = page.getByRole("dialog", { name: "저장소 점검" });
  const row = dialog.locator(".repository-audit-row", { hasText: "agent-office" });
  const push = row.getByRole("button", { name: "푸시", exact: true });
  const terminal = row.getByRole("button", { name: "터미널 열기" });
  const refresh = dialog.getByRole("button", { name: "새로고침" });
  await push.click();
  const pushing = row.getByRole("button", { name: "푸시 중…" });
  if (!(await pushing.isDisabled()) || !(await terminal.isDisabled()) || !(await refresh.isDisabled())) {
    throw new Error("push, same-row terminal and refresh should be disabled during push");
  }
  await shot("repository-audit-pending");
  await page.evaluate(() => window.__finishAuditPush());
  await pushing.waitFor({ state: "detached" });
  if (await push.count() || !(await terminal.isEnabled()) || !(await refresh.isEnabled())) {
    throw new Error("successful push should disappear; terminal and refresh should be available");
  }
  await shot("repository-audit-done");
};

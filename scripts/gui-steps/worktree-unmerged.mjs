// 워크트리 남은 작업: 요약 줄의 `⑂ main 미병합 N`(늘 보임), 워크트리를 떠나는 재시작 직전 확인 창(같은 워크트리로 다시 열면
// 묻지 않음), 시작 1분 뒤 남은 작업 카드와 목록 창.
//   npm run gui:shot -- --scenario working --script scripts/gui-steps/worktree-unmerged.mjs
export default async ({ page, shot, harness }) => {
  const fail = (msg) => { throw new Error(`worktree-unmerged step: ${msg}`); };
  const wt = "/Users/me/dev/app/.worktrees/tab-label-t-1";
  await harness.store((s, a) => {
    s.setSessionState({ agentId: a.id, status: "running", dir: { cwd: a.wt } });
    s.openTerminal(a.id);
  }, { id: "p1", wt });
  const badge = page.locator(".terminal-summary-base");
  await badge.waitFor();
  if ((await badge.textContent()).trim() !== "main 미병합 2") fail(`badge: ${await badge.textContent()}`);
  await shot("summary-unmerged");

  // 같은 워크트리(시작 폴더)에서 다시 열면 묻지 않는다.
  await harness.store((s) => s.openModal({ kind: "confirm-restart", agentId: "p1" }));
  await page.locator(".confirm-restart-dialog, .pixel-panel").filter({ hasText: "재시작" }).first().getByRole("button", { name: /재시작/ }).first().click();
  await page.waitForTimeout(500);
  if (await page.locator(".wt-leave-dialog").count()) fail("asked when restarting in the same worktree");

  // 저장소 폴더로 옮겨 다시 열면(검토 대기 배너의 ‘완료하고 재시작’과 같은 길) 묻는다.
  await harness.store((s, a) => s.setSessionState({ agentId: a.id, status: "running", dir: { cwd: a.wt } }), { id: "p1", wt });
  await page.evaluate(async () => {
    const m = await import("/src/renderer/repoRegistry/worktreeLeftoverStore.ts");
    window.__leave = m.confirmLeavingWorktree("p1", "/Users/me/dev/app");
  });
  const leave = page.locator(".wt-leave-dialog");
  await leave.waitFor();
  await shot("leave-confirm");
  await leave.getByRole("button", { name: "취소" }).click();
  if (await page.evaluate(() => window.__leave) !== false) fail("cancel did not resolve false");

  // 시작 1분 뒤 남은 작업 검토 → 카드 → 목록(카드는 사무실 화면의 알림 열에 뜬다).
  await harness.store((s) => s.closeTerminal());
  await page.waitForTimeout(62_000);
  const card = page.locator(".wt-review-card").filter({ hasText: "남은 작업 워크트리" });
  await card.waitFor();
  await shot("leftover-card");
  await card.getByRole("button", { name: "보기" }).click();
  const dialog = page.getByRole("dialog", { name: "남은 작업 워크트리" });
  await dialog.waitFor();
  const rows = await dialog.locator(".wt-leftover-row").count();
  if (rows !== 2) fail(`rows: ${rows}`);
  await shot("leftover-list");
};

// 업무 상세의 진행 세션 카드: 세션이 살아 있으면 초상·이름·상태 카드가 뜨고 누르면 터미널이 열린다(‘터미널’ 단추는 빠짐).
// 끝난 업무(세션 없음)는 예전처럼 ‘터미널’ 단추.
//   npm run gui:shot -- --scenario workpanels --script scripts/gui-steps/work-session-card.mjs
export default async ({ page, shot }) => {
  const dialog = page.getByRole("dialog");
  // 가짜 백엔드의 입양 세션은 상태 이벤트가 없어 살아 있는 세션 목록이 비어 있다: p1 세션이 돈다고 알린다.
  await page.evaluate(() => window.__guiHarness.emitTauriEvent("session-state", { sessionId: "s-wp0", agentId: "p1", state: "running", at: Date.now() - 5 * 60_000 }));
  await page.waitForTimeout(200);
  await page.locator(".work-card", { hasText: "Show project in work panel" }).locator(".work-card-heading").first().click();
  await page.waitForTimeout(300);
  console.log(`  session card: ${await dialog.locator(".work-session-card").count()} ${JSON.stringify(await dialog.locator(".work-session-card").textContent())}`);
  console.log(`  run row: ${JSON.stringify(await dialog.locator(".work-dialog-run button").allTextContents())}`);
  await shot("live-card");
  await dialog.locator(".work-session-card").click();
  await page.waitForTimeout(300);
  console.log(`  dialog after click: ${await dialog.count()}`);
  console.log(`  active terminal: ${JSON.stringify(await page.locator(".agent-tab.active, .agent-tab[aria-selected=true]").allTextContents())}`);
  await shot("terminal-open");
};

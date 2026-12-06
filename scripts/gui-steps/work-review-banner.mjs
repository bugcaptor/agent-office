// 터미널 위 검토 대기 배너: 업무 턴이 끝난 세션의 터미널에 ‘완료하고 터미널 재시작’이 뜨고,
// 한 번 더 확인하면 업무를 완료로 옮기고 터미널을 다시 연다. 대화 보기에서는 상단 바 아래에 낀다.
//   npm run gui:shot -- --scenario workpanels --script scripts/gui-steps/work-review-banner.mjs
export default async ({ page, shot }) => {
  const emit = (event, payload) => page.evaluate(([e, p]) => window.__guiHarness.emitTauriEvent(e, p), [event, payload]);
  const banner = page.locator(".terminal-mount[data-agent-id=p1] .work-review-banner");
  // p1 세션(s-wp0)이 돌다가 턴을 끝낸다 → w1이 검토 대기.
  await emit("session-state", { sessionId: "s-wp0", agentId: "p1", state: "running", at: Date.now() - 5 * 60_000 });
  await emit("notification-new", { id: "n-done", sessionId: "s-wp0", agentId: "p1", source: "stop", message: "done", dedupKey: "n-done", at: Date.now() });
  await page.waitForTimeout(200);
  await page.locator(".work-card", { hasText: "Show project in work panel" }).locator(".work-card-heading").first().click();
  await page.waitForTimeout(300);
  await page.getByRole("dialog").locator(".work-session-card").click();
  await page.waitForTimeout(400);
  console.log(`  banner: ${await banner.count()} ${JSON.stringify(await banner.textContent())}`);
  await shot("banner");
  // 새 턴이 시작되면 업무가 진행 중으로 돌아가 배너가 사라진다(질문 답 대기도 이 턴 안이다).
  await emit("activity-event", { sessionId: "s-wp0", agentId: "p1", kind: "prompt", at: Date.now() + 1 });
  await page.waitForTimeout(200);
  console.log(`  banner in new turn: ${await banner.count()}`);
  await emit("notification-new", { id: "n-done2", sessionId: "s-wp0", agentId: "p1", source: "stop", message: "done", dedupKey: "n-done2", at: Date.now() + 2 });
  await page.waitForTimeout(200);
  console.log(`  banner after turn end: ${await banner.count()}`);
  await banner.getByRole("button", { name: /완료하고 터미널 재시작/ }).click().catch((e) => console.log("  click failed", e.message));
  await page.waitForTimeout(200);
  console.log(`  armed: ${JSON.stringify(await banner.textContent())}`);
  await shot("armed");
  // 대화 보기에서도 같은 배너.
  const chatToggle = page.locator(".agent-tab-chat-toggle, button[title*='대화 보기']").first();
  if (await chatToggle.count()) {
    await chatToggle.click();
    await page.waitForTimeout(400);
    console.log(`  chat view banner: ${await page.locator(".chat-view > .work-review-banner").count()}`);
    await shot("chat-view");
    await chatToggle.click().catch(() => {});
    await page.waitForTimeout(200);
  }
  await banner.getByRole("button", { name: /완료하고 터미널 재시작/ }).click();
  await banner.getByRole("button", { name: "완료하고 재시작" }).click();
  await page.waitForTimeout(600);
  console.log(`  banner after confirm: ${await page.locator(".work-review-banner").count()}`);
  console.log(`  restart: ${JSON.stringify(await page.evaluate(() => window.__guiHarness.createSessionRequests.filter((r) => r.agentId === "p1")))}`);
  console.log(`  w1 status: ${await page.evaluate(async () => "")}${await page.locator(".work-card", { hasText: "Show project in work panel" }).first().textContent()}`);
  await shot("after");
};

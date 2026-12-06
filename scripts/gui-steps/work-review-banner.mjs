// 터미널 위 검토 대기 배너: 업무 턴이 끝난 세션의 터미널에 ‘완료하고 터미널 재시작’이 뜨고,
// 새 터미널을 열면 업무를 완료로 옮긴다. 생성에 실패하면 기존 터미널에서 다시 시도할 수 있다.
//   npm run gui:shot -- --scenario workpanels --script scripts/gui-steps/work-review-banner.mjs
import assert from "node:assert/strict";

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
    await page.getByRole("button", { name: "터미널 보기", exact: true }).click();
  }
  const confirmRestart = async () => {
    await banner.getByRole("button", { name: /완료하고 터미널 재시작/ }).click();
    await banner.getByRole("button", { name: "완료하고 재시작" }).click();
  };
  await page.evaluate(async () => {
    const { tauriApi } = await import("/src/renderer/guiHarness/fakeApi.ts");
    const create = tauriApi.createSession;
    tauriApi.createSession = async (agentId, opts) => {
      if (agentId !== "p1") return create(agentId, opts);
      tauriApi.createSession = create;
      throw new Error("simulated PTY spawn failure");
    };
  });
  await confirmRestart();
  await banner.getByText("터미널을 다시 열지 못했습니다. 다시 시도해 주세요.").waitFor();
  const state = () => page.evaluate(async () => {
    const { tauriApi } = await import("/src/renderer/guiHarness/fakeApi.ts");
    const { useWorkItemStore } = await import("/src/renderer/workpanels/workItemStore.ts");
    const status = useWorkItemStore.getState().items.find((item) => item.id === "w1")?.status;
    return { status, sessionId: (await tauriApi.inspectWorkSendTarget("p1")).sessionId };
  });
  assert.deepEqual(await state(), { status: "review", sessionId: "s-wp0" });
  await shot("restart-failed");

  await confirmRestart();
  await banner.waitFor({ state: "hidden" });
  await page.waitForFunction(async () => {
    const { useWorkItemStore } = await import("/src/renderer/workpanels/workItemStore.ts");
    return useWorkItemStore.getState().persistedItems?.find((item) => item.id === "w1")?.status === "done";
  });
  const result = await state();
  assert.equal(result.status, "done");
  assert.ok(result.sessionId && result.sessionId !== "s-wp0");
  await page.waitForFunction(() => document.activeElement?.matches(".terminal-mount[data-agent-id=p1] .xterm-helper-textarea"));
  console.log(`  banner after confirm: ${await page.locator(".work-review-banner").count()}`);
  console.log(`  restart: ${JSON.stringify(await page.evaluate(() => window.__guiHarness.createSessionRequests.filter((r) => r.agentId === "p1")))}`);
  console.log(`  w1 status: ${await page.evaluate(async () => "")}${await page.locator(".work-card", { hasText: "Show project in work panel" }).first().textContent()}`);
  await shot("after");
};

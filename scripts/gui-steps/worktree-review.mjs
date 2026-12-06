// 워크트리 정리 검토: 설정 → 저장소의 정리 방식·주기, 확인받고 정리로 바꾸면 바로 검토해 알림 열 카드가 뜨고, ‘검토’ 창에서
// 고른 것만 지운다(가짜 API는 t-merged만 정리 가능).
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/worktree-review.mjs
export default async ({ page, shot }) => {
  const fail = (msg) => { throw new Error(`worktree-review step: ${msg}`); };
  await page.evaluate(async () => (await window.__guiHarness.store()).getState().openModal({ kind: "settings", initialTab: "repos" }));
  const mode = page.locator(".settings-item", { hasText: "워크트리 주기 정리" }).locator("select");
  await mode.waitFor();
  if ((await mode.inputValue()) !== "ask") fail(`default mode: ${await mode.inputValue()}`);
  await mode.scrollIntoViewIfNeeded();
  await shot("worktree-review-settings");
  // 바로 정리 → 확인받고 정리로 바꾸면 바로 한 번 검토한다.
  await mode.selectOption("auto");
  await mode.selectOption("ask");
  await page.evaluate(async () => (await window.__guiHarness.store()).getState().closeModal());
  const card = page.locator(".wt-review-card");
  await card.waitFor({ timeout: 8000 });
  if (!(await card.textContent()).includes("1개")) fail(`card: ${await card.textContent()}`);
  await shot("worktree-review-card");
  await card.getByRole("button", { name: "검토" }).click();
  const dialog = page.locator(".wt-review-dialog");
  await dialog.waitFor();
  const ids = await dialog.locator("code").allTextContents();
  if (ids.join() !== "t-merged") fail(`candidates: ${ids}`);
  await shot("worktree-review-dialog");
  await dialog.getByRole("button", { name: "1개 정리" }).click();
  await dialog.getByText("워크트리 1개를 지웠습니다.").waitFor();
  await dialog.getByText("지금 지울 워크트리가 없습니다.").waitFor();
  if (!(await dialog.getByRole("button", { name: "0개 정리" }).isDisabled())) fail("cleanup must stay disabled without candidates");
  await shot("worktree-review-done");
  await dialog.getByRole("button", { name: "닫기" }).click();
  if (await card.count()) fail("card still shown");
};

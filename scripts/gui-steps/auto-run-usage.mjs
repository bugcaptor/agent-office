// Auto-run controls: usage wait → manual pause → end, idle forecast, and the separate current-task chat button.
//   npm run gui:shot -- --scenario workpanels --script scripts/gui-steps/auto-run-usage.mjs
import assert from "node:assert/strict";

export default async ({ page, shot }) => {
  const dialog = page.getByRole("dialog");
  const controls = dialog.getByRole("group", { name: /^(자동 진행|Auto run)$/ });
  const button = (name) => controls.getByRole("button", { name });
  const close = () => dialog.locator(".work-dialog-close").click();
  await shot("auto-run-usage-list");
  await page.getByText("Release 2.0", { exact: true }).first().click();
  const skip = button(/^(기다리지 않고 계속|Continue without waiting)$/);
  await skip.scrollIntoViewIfNeeded();
  await shot("auto-run-usage-wait");
  await button(/^(일시정지|Pause)$/).click();
  await button(/^(계속|Resume)$/).waitFor();
  assert.equal(await skip.count(), 0, "manual pause stops waiting for the usage reset");
  await button(/^(끝내기|End)$/).click();
  await button(/^(자동 진행 시작|Start auto run)$/).waitFor();
  await close();

  await page.getByText("Clean up logs", { exact: true }).first().click();
  await controls.scrollIntoViewIfNeeded();
  await shot("auto-run-usage-idle");
  await close();

  await page.getByText("Ship search", { exact: true }).first().click();
  const chat = /^(현재 태스크에 대해 대화|Chat about current task)$/;
  await dialog.getByRole("button", { name: chat }).waitFor();
  assert.equal(await button(chat).count(), 0, "chat is outside the execution controls");
  await controls.scrollIntoViewIfNeeded();
  await shot("auto-run-with-chat");
};

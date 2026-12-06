// 업무 팝업을 수정값이 있는 채 닫으면 확인(계속 편집 / 남기고 닫기 / 버리고 닫기). 고친 값이 없으면 묻지 않는다.
//   npm run gui:shot -- --scenario workpanels --script scripts/gui-steps/work-close-confirm.mjs
export default async ({ page, shot }) => {
  const fail = (msg) => { throw new Error(`work-close-confirm step: ${msg}`); };
  await page.locator(".work-card-heading").first().click();
  const dialog = page.getByRole("dialog").first();
  await dialog.getByRole("button", { name: "수정" }).click();
  await dialog.getByLabel("본문").press("Escape");
  if (await page.getByRole("alertdialog").count()) fail("asked without changes");
  await page.locator(".work-card-heading").first().click();
  await dialog.getByRole("button", { name: "수정" }).click();
  await dialog.getByLabel("본문").fill("고치던 내용");
  await dialog.getByRole("button", { name: "닫기" }).first().click();
  const confirm = page.getByRole("alertdialog");
  await confirm.waitFor();
  await shot("work-close-confirm");
  await confirm.getByRole("button", { name: "계속 편집" }).click();
  if ((await dialog.getByLabel("본문").inputValue()) !== "고치던 내용") fail("draft lost on keep editing");
  await dialog.getByLabel("본문").press("Escape");
  await confirm.getByRole("button", { name: "버리고 닫기" }).click();
  if (await page.getByRole("dialog").count()) fail("dialog still open");
};

// 저장소 스크립트 창: 터미널 탭 우클릭 메뉴로 열기, 켠·꺼진 스크립트, 꺼진 것은 실행 단추가 막힘, 두 번 눌러 켜기,
// 새 스크립트는 꺼진 채로 저장, 실행하면 최근 실행에 실행 중으로 보임.
//   npm run gui:shot -- --scenario machines --script scripts/gui-steps/repo-scripts.mjs
export default async ({ page, shot, harness }) => {
  const dialog = page.locator(".repo-scripts-dialog");
  const fail = (msg) => { throw new Error(`repo-scripts step: ${msg}`); };

  await harness.store((s, id) => s.openTerminal(id), "p1");
  await page.locator(".agent-tab").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: /저장소 스크립트|Repository scripts/ }).click();
  await dialog.locator(".repo-scripts-item").first().waitFor();
  await shot("repo-scripts-dialog");

  const off = dialog.locator(".repo-scripts-item", { hasText: "Push main" });
  if (!(await off.getByRole("button", { name: /실행|Run/ }).isDisabled())) fail("off script can run");
  await off.getByRole("button", { name: /^켜기$|^Turn on$/ }).click();
  await off.getByRole("button", { name: /한 번 더|Press again/ }).click();
  await dialog.locator(".repo-scripts-item.on", { hasText: "Push main" }).waitFor();

  await dialog.getByRole("button", { name: /새 스크립트|New script/ }).click();
  await dialog.locator('input[aria-label^="이름"]').fill("Update submodules");
  await dialog.locator('textarea[aria-label^="스크립트"]').fill("set -eu\ngit submodule update --init --recursive");
  await shot("repo-scripts-new");
  await dialog.getByRole("button", { name: /^저장$|^Save$/ }).click();
  await dialog.locator(".repo-scripts-item:not(.on)", { hasText: "Update submodules" }).waitFor();

  await dialog.locator(".repo-scripts-item", { hasText: "Pull" }).first().getByRole("button", { name: /실행|Run/ }).click();
  await dialog.locator(".repo-scripts-run.running").waitFor();
  await shot("repo-scripts-running");
};

// 저장소 스크립트 창: 터미널 탭 우클릭 메뉴로 열기, 켠·꺼진 스크립트, 꺼진 것은 실행 단추가 막힘, 두 번 눌러 켜기,
// 새 스크립트는 꺼진 채로 저장(여러 줄인데 set -e가 없으면 경고), 실패한 실행의 남은 저장소 상태·설명 받기·
// 캐릭터에게 맡기기, 실행하면 최근 실행에 실행 중으로 보임.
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
  const added = dialog.locator(".repo-scripts-item:not(.on)", { hasText: "Update submodules" });
  await added.waitFor();
  if (await added.locator(".repo-scripts-warn").count()) fail("set -eu script warned");

  await dialog.getByRole("button", { name: /새 스크립트|New script/ }).click();
  await dialog.locator('input[aria-label^="이름"]').fill("Sync");
  await dialog.locator('textarea[aria-label^="스크립트"]').fill("git fetch\ngit merge --ff-only");
  await dialog.locator('input[aria-label^="제한 시간"]').fill("20");
  await dialog.getByRole("button", { name: /^저장$|^Save$/ }).click();
  const sync = dialog.locator(".repo-scripts-item:not(.on)", { hasText: "Sync" });
  await sync.locator(".repo-scripts-warn").waitFor();
  if (!/20/.test(await sync.locator(".repo-scripts-meta").first().textContent())) fail("timeout not shown");
  await sync.scrollIntoViewIfNeeded();
  await shot("repo-scripts-errexit-warn");

  const failed = dialog.locator(".repo-scripts-run", { hasText: "Push main" }).filter({ has: page.locator(".repo-scripts-failure") });
  await failed.scrollIntoViewIfNeeded();
  if (!/index\.lock/.test(await failed.locator(".repo-scripts-state").textContent())) fail("repo state missing");
  await failed.locator("select").selectOption("codex");
  await failed.getByRole("button", { name: /설명 받기|Explain/ }).click();
  await failed.locator(".repo-scripts-expl.done").waitFor();
  await failed.getByRole("button", { name: /캐릭터에게 맡기기|Hand to character/ }).click();
  await failed.getByRole("button", { name: /한 번 더|Press again/ }).click();
  await failed.getByText(/맡김|handed over/).waitFor();
  await shot("repo-scripts-failure");

  await dialog.locator(".repo-scripts-item", { hasText: "Pull" }).first().getByRole("button", { name: /실행|Run/ }).click();
  await dialog.locator(".repo-scripts-run.running").waitFor();
  await shot("repo-scripts-running");
};

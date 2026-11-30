// 저장소 공유 메모 창: 하단 바 📝(저장소 고르기), 항목 펼쳐 보기, 편집 중 다른 곳에서 고쳐졌을 때 알림과 덮어써 저장,
// 새 항목·컨텍스트 편집, 두 번 눌러 삭제, 원격 대화 보기 머리 단추, 터미널 탭 우클릭 메뉴.
//   npm run gui:shot -- --scenario machines --script scripts/gui-steps/repo-memo.mjs
export default async ({ page, shot, harness }) => {
  const dialog = page.locator(".repo-memo-dialog");
  const writes = () => page.evaluate(() => window.__guiMemo.writes.map((w) => ({ ...w })));
  const fail = (msg) => { throw new Error(`repo-memo step: ${msg}`); };

  await page.getByRole("button", { name: /📝/ }).first().click();
  await dialog.locator(".repo-memo-item").first().waitFor();
  await shot("repo-memo-dialog");

  await dialog.locator(".repo-memo-item-head", { hasText: "Build with pnpm only" }).click();
  await dialog.locator(".repo-memo-item.open .repo-memo-md strong").waitFor();
  await shot("repo-memo-open");

  // 편집 중 다른 곳에서 고쳐지면 알림이 뜨고, 쓰던 글은 남는다.
  await dialog.locator(".repo-memo-item.open").getByRole("button", { name: /편집|Edit/ }).click();
  const body = dialog.locator('textarea[aria-label^="본문"], textarea[aria-label^="Body"]').first();
  await body.fill("Use pnpm only. Reason: workspaces.");
  await page.evaluate(() => window.__guiMemo.touch("m-1", "changed by an agent"));
  await dialog.locator(".repo-memo-stale").waitFor({ timeout: 5000 });
  if ((await body.inputValue()) !== "Use pnpm only. Reason: workspaces.") fail("draft lost on refresh");
  await shot("repo-memo-stale");
  await dialog.getByRole("button", { name: /덮어써 저장|Save and overwrite/ }).click();
  await dialog.locator(".repo-memo-notice", { hasText: /저장했습니다|Saved/ }).waitFor();
  const edit = (await writes()).at(-1);
  if (edit.op !== "edit" || edit.force !== true) fail(`overwrite: ${JSON.stringify(edit)}`);

  // 새 항목.
  await dialog.getByRole("button", { name: /새 항목|New entry/ }).click();
  await dialog.locator('input[aria-label^="제목"], input[aria-label^="Title"]').fill("No deploys on Friday");
  await dialog.locator('input[aria-label^="한 줄"], input[aria-label^="One-line"]').fill("Weekend incidents are hard to staff");
  await shot("repo-memo-new");
  await dialog.getByRole("button", { name: /^저장$|^Save$/ }).click();
  await dialog.locator(".repo-memo-item", { hasText: "No deploys on Friday" }).waitFor();

  // 컨텍스트 편집.
  await dialog.locator(".repo-memo-sec").first().getByRole("button", { name: /편집|Edit/ }).click();
  await dialog.locator("textarea.repo-memo-ctx-text").fill("Login refactor done. Next: payments.");
  await dialog.locator(".repo-memo-sec").first().getByRole("button", { name: /^저장$|^Save$/ }).click();
  await dialog.locator(".repo-memo-md", { hasText: "Next: payments" }).waitFor();

  // 두 번 눌러 삭제.
  await dialog.locator(".repo-memo-item-head", { hasText: "Staging DB" }).click();
  const item = dialog.locator(".repo-memo-item.open", { hasText: "Staging DB" });
  await item.getByRole("button", { name: /삭제|Delete/ }).click();
  await shot("repo-memo-delete-armed");
  await item.locator("button.repo-memo-armed").click();
  await dialog.locator(".repo-memo-item", { hasText: "Staging DB" }).waitFor({ state: "detached" });
  const ops = (await writes()).map((w) => w.op);
  if (ops.join(",") !== "edit,add,context-set,delete") fail(`ops: ${ops}`);
  await shot("repo-memo-after");

  // 원격 대화 보기 머리 → 그 캐릭터 저장소 메모.
  await page.evaluate(async () => (await window.__guiHarness.store()).getState().closeModal());
  await page.evaluate(async () => {
    const m = await import("/src/renderer/link/remoteFloors.ts");
    m.openRemoteChat("d-1a2b3c4d:agent-a");
  });
  await page.locator(".remote-chat-memo").click();
  await dialog.locator(".repo-memo-item").first().waitFor();
  if ((await dialog.locator(".repo-memo-key").textContent()) !== "github.com/acme/app") fail("remote repo");
  await page.evaluate(async () => (await window.__guiHarness.store()).getState().closeModal());

  // 터미널 탭 우클릭 메뉴.
  await harness.store((s, id) => s.openTerminal(id), "p1");
  await page.locator(".agent-tab").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: /저장소 메모|Repository memo/ }).click();
  await dialog.locator(".repo-memo-item").first().waitFor();
  await shot("repo-memo-from-tab");
};

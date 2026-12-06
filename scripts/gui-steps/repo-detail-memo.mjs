// 오른쪽 패널 저장소 상세 메모 탭: 메모 창과 같은 편집판이라 여기서 바로 항목을 더하고, 펼쳐 고치고, 두 번 눌러 지우고,
// 컨텍스트를 고친다.
//   npm run gui:shot -- --scenario machines --script scripts/gui-steps/repo-detail-memo.mjs
export default async ({ page, shot }) => {
  const fail = (msg) => { throw new Error(`repo-detail-memo step: ${msg}`); };
  const writes = () => page.evaluate(() => window.__guiMemo.writes.map((w) => ({ ...w })));
  await page.getByRole("tab", { name: "저장소" }).click();
  await page.locator(".repo-detail-index .repo-detail-task", { hasText: "app" }).first().click();
  await page.locator(".repo-detail-head").waitFor();
  await page.getByRole("tab", { name: "메모" }).click();
  const board = page.locator(".repo-detail .repo-memo-board");
  await board.locator(".repo-memo-item").first().waitFor();
  await board.scrollIntoViewIfNeeded();
  await shot("repo-detail-memo");

  // 새 항목.
  await board.getByRole("button", { name: /새 항목/ }).click();
  await board.getByRole("textbox", { name: /제목/ }).fill("Release on Fridays only");
  await board.getByRole("textbox", { name: /요약/ }).fill("QA signs off Thursday");
  await shot("repo-detail-memo-new");
  await board.getByRole("button", { name: "저장" }).click();
  await board.locator(".repo-memo-item-head", { hasText: "Release on Fridays only" }).waitFor();
  const add = (await writes()).at(-1);
  if (add.op !== "add" || add.key !== "github.com/acme/app") fail(`add: ${JSON.stringify(add)}`);

  // 펼쳐 고치기.
  await board.locator(".repo-memo-item-head", { hasText: "Staging DB is read-only" }).click();
  await board.locator(".repo-memo-item.open").getByRole("button", { name: "편집" }).click();
  await board.getByRole("textbox", { name: /요약/ }).fill("Use local docker for writes");
  await board.getByRole("button", { name: "저장" }).click();
  await board.locator(".repo-memo-item-head", { hasText: "Use local docker for writes" }).waitFor();

  // 두 번 눌러 지우기(저장 뒤에도 펼친 채다).
  const del = board.locator(".repo-memo-item.open").getByRole("button", { name: "삭제" });
  await del.click();
  await board.locator(".repo-memo-item.open").getByRole("button", { name: /한 번 더/ }).click();
  await board.locator(".repo-memo-item-head", { hasText: "Staging DB" }).waitFor({ state: "detached" });
  if ((await writes()).at(-1).op !== "delete") fail("delete not sent");

  // 컨텍스트.
  await board.locator(".repo-memo-sec").first().getByRole("button", { name: "편집" }).click();
  await board.locator(".repo-memo-ctx-text").fill("**Now**: release prep.");
  await board.getByRole("button", { name: "저장" }).click();
  await board.locator(".repo-memo-md strong", { hasText: "Now" }).waitFor();
  if ((await writes()).at(-1).op !== "context-set") fail("context not saved");
  await board.scrollIntoViewIfNeeded();
  await shot("repo-detail-memo-after");
};

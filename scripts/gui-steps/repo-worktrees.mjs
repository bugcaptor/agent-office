// 저장소 상세 워크트리 탭: 워크트리마다 브랜치·주인 업무·상태, ‘지금 정리’(자동 규칙 — 정리 가능만), 줄마다 ‘지우기’
// (업무 진행 중·막 만듦도). 쓰는 중·변경 있음·병합 안 됨에는 지우기가 없다.
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/repo-worktrees.mjs
export default async ({ page, shot }) => {
  const fail = (msg) => { throw new Error(`repo-worktrees step: ${msg}`); };
  await page.getByRole("tab", { name: "저장소" }).click();
  await page.locator(".repo-detail-index .repo-detail-task").last().click();
  await page.locator(".repo-detail-head").waitFor();
  await page.getByRole("tab", { name: "워크트리" }).click();
  const rows = page.locator(".repo-worktree-list li");
  await rows.first().waitFor();
  const ids = async () => page.locator(".repo-worktree-list li code").allTextContents();
  if ((await ids()).length !== 6) fail(`rows: ${await ids()}`);
  for (const id of ["t-busy", "t-wip", "t-ahead"]) {
    if (await rows.filter({ hasText: id }).getByRole("button", { name: "지우기" }).count()) fail(`${id} must not be removable`);
  }
  await page.locator(".repo-worktrees").scrollIntoViewIfNeeded();
  await shot("repo-worktrees");
  await page.getByRole("button", { name: "지금 정리" }).click();
  await page.getByText("워크트리 1개를 지웠습니다.").waitFor();
  if ((await ids()).includes("t-merged")) fail("t-merged was not swept");
  await rows.filter({ hasText: "t-review" }).getByRole("button", { name: "지우기" }).click();
  await page.getByText("워크트리 1개를 지웠습니다.").waitFor();
  const left = await ids();
  if (left.includes("t-review") || left.length !== 4) fail(`after remove: ${left}`);
  await shot("repo-worktrees-after");
};

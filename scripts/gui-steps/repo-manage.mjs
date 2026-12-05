// 저장소 더하기·빼기를 찾기 쉬운 곳에서: 오른쪽 패널 저장소 탭(고른 저장소가 없으면 목록 + "＋ 저장소 추가"), 저장소 상세의
// "등록부에서 빼기"(끝나지 않은 업무 경고), 앱 밖(`office-task repos add|remove`)이 등록부를 바꾸면 곧 타워·목록에 보이고,
// 등록부가 비면 업무 패널에 안내와 추가 버튼이 보인다.
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/repo-manage.mjs
export default async ({ page, shot, harness }) => {
  const fail = (msg) => { throw new Error(`repo-manage step: ${msg}`); };
  const floors = () => page.evaluate(() => document.querySelector(".tower-canvas")?.towerHandle?.debugInfo()?.floors ?? 0);
  const waitUntil = async (pred, what, ms = 8000) => {
    const t0 = Date.now();
    for (;;) {
      if (await pred()) return;
      if (Date.now() - t0 > ms) fail(`timed out: ${what}`);
      await page.waitForTimeout(100);
    }
  };

  // 1) 오른쪽 패널 저장소 탭: 고른 저장소가 없으면 등록된 저장소 목록과 "＋ 저장소 추가".
  await page.getByRole("tab", { name: "저장소" }).click();
  const addBtn = page.getByRole("button", { name: "＋ 저장소 추가" });
  await addBtn.first().waitFor();
  const listed = await page.locator(".repo-detail-index .repo-detail-task").allTextContents();
  if (listed.length < 2) fail(`registered list: ${listed}`);
  await waitUntil(async () => (await floors()) > 0, "tower floors");
  const before = await floors();
  await shot("repo-list");

  // 2) 추가: 폴더를 고르면 맨 위층으로 더해지고 그 상세가 열리며 타워에 층이 선다.
  await harness.call("pickNextDirectory", "/Users/me/dev/new-api");
  await page.locator(".repo-detail-index").getByRole("button", { name: "＋ 저장소 추가" }).click();
  await page.locator(".repo-detail-head strong", { hasText: "new-api" }).waitFor();
  await waitUntil(async () => (await floors()) === before + 1, `tower gets a floor (${before} → ${before + 1})`);
  await shot("repo-added");

  // 3) 빼기: 상세 머리의 "등록부에서 빼기" → 확인 → 목록으로 돌아오고 층이 빠진다.
  await page.getByRole("button", { name: "등록부에서 빼기" }).click();
  const confirm = page.getByRole("alertdialog", { name: "등록부에서 빼기" });
  await confirm.waitFor();
  await shot("repo-remove-confirm");
  await confirm.getByRole("button", { name: "빼기" }).click();
  await page.locator(".repo-detail-index").waitFor();
  if ((await page.locator(".repo-detail-index .repo-detail-task").allTextContents()).includes("new-api")) fail("new-api still listed");
  await waitUntil(async () => (await floors()) === before, "tower floor removed");

  // 4) 업무가 쓰는 저장소를 빼려 하면 경고가 보인다(취소).
  const used = await page.evaluate(async () => {
    const items = (await import("/src/renderer/workpanels/workItemStore.ts")).useWorkItemStore.getState().items;
    return items.find((i) => i.status !== "done" && i.repo?.key)?.repo?.key ?? null;
  }).catch(() => null);
  if (used) {
    const name = await page.evaluate(async (key) => {
      const { useRepoRegistry } = await import("/src/renderer/repoRegistry/repoRegistryStore.ts");
      return useRepoRegistry.getState().repos.find((r) => r.key === key)?.name ?? null;
    }, used);
    if (name) {
      await page.locator(".repo-detail-index .repo-detail-task", { hasText: name }).first().click();
      await page.getByRole("button", { name: "등록부에서 빼기" }).click();
      const warn = page.getByRole("alertdialog", { name: "등록부에서 빼기" }).locator(".settings-error");
      await warn.waitFor();
      await shot("repo-remove-in-use");
      await page.getByRole("alertdialog", { name: "등록부에서 빼기" }).getByRole("button", { name: "취소" }).click();
      await page.getByRole("button", { name: /저장소 목록/ }).click();
      await page.locator(".repo-detail-index").waitFor();
    }
  }

  // 5) 앱 밖(office-task repos add)이 등록부를 바꾸면 바뀜 이벤트로 곧 목록·타워에 보인다.
  const current = await page.evaluate(async () => (await import("/src/renderer/repoRegistry/repoRegistryStore.ts")).useRepoRegistry.getState().repos);
  const cliRepo = { id: "r-cli", key: "github.com/acme/cli-tool", name: "cli-tool", path: "/Users/me/dev/cli-tool", remoteUrl: "github.com/acme/cli-tool", kind: "remote", order: Math.max(...current.map((r) => r.order)) + 1 };
  await harness.call("replaceRepos", [...current, cliRepo]);
  await page.locator(".repo-detail-index .repo-detail-task", { hasText: "cli-tool" }).waitFor();
  await waitUntil(async () => (await floors()) === before + 1, "CLI-added floor appears");

  // 6) 등록부가 비면 업무 패널에 안내와 추가 버튼.
  await harness.call("replaceRepos", []);
  await page.locator(".work-no-repos").waitFor();
  if (!(await page.locator(".repo-detail-index").getByText("아직 등록된 저장소가 없습니다", { exact: false }).count())) fail("empty registry hint missing");
  await shot("repo-empty");
};

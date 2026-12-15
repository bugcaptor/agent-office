// 저장소 폴더 메모: 같은 원격을 여러 번 클론해도 폴더마다 다른 짧은 메모(이모지 포함)가 저장소를 보이는 곳마다 붙는다 —
// 타워 간판 옆 쪽지·멀리 보기 띠, 업무 패널 묶음 머리, 저장소로 시작 검색, 시작 창, 새 업무 저장소 칸, 설정 → 저장소,
// 오른쪽 패널 저장소 목록·상세. 설정과 상세 머리에서 고친다.
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/repo-note.mjs
export default async ({ page, shot, harness }) => {
  const fail = (msg) => { throw new Error(`repo-note step: ${msg}`); };
  const key = "github.com/acme/agent-office";
  const clone = (id, dir, order, note, extra = {}) => ({ id, key, name: "agent-office", path: `/Users/me/dev/${dir}`, remoteUrl: key, kind: "remote", order, ...note ? { note } : {}, ...extra });
  await harness.call("replaceRepos", [
    clone("r-ao", "agent-office", 0, "🕷️ 크롤링 전용"),
    clone("r-work", "agent-office-2", 1, "🛠️ 작업용 — 사람이 직접 고치는 클론이라 자동 작업을 보내지 않기 👩‍💻", { alternate: true }),
    clone("r-auto", "agent-office-3", 2, "", { alternate: true }),
  ]);
  const panel = page.locator(".work-repo-group", { hasText: "크롤링 전용" });
  await panel.first().waitFor();
  await page.waitForTimeout(600);
  await shot("note-office");

  // 상세 머리에서 적기.
  await page.getByRole("tab", { name: "저장소" }).click();
  await page.locator(".repo-detail-index .repo-detail-task", { hasText: "agent-office-3" }).click();
  const input = page.locator(".repo-detail-head .repo-note-input");
  await input.fill("🤖 자동 작업용");
  await input.press("Enter");
  await page.locator(".work-repo-group .repo-note", { hasText: "🤖 자동 작업용" }).waitFor();
  await shot("note-detail");
  await page.getByRole("button", { name: /저장소 목록/ }).click();
  const listed = await page.locator(".repo-detail-index .repo-detail-task").allTextContents();
  if (!listed[0].startsWith("agent-office — 🤖 자동 작업용")) fail(`list: ${listed}`);

  // 멀리 보기 띠.
  await page.evaluate(() => { const h = document.querySelector(".tower-canvas").towerHandle; for (let i = 0; i < 8; i++) h.zoomBy(-1); });
  await page.waitForTimeout(400);
  await shot("note-far");

  // 저장소로 시작 검색 → 시작 창.
  await page.getByRole("button", { name: /저장소로 시작/ }).first().click();
  const search = page.locator(".repo-start-input");
  await search.waitFor();
  await shot("note-search");
  await search.fill("🤖");
  if ((await page.locator("#repo-start-list li").count()) !== 1) fail("search by note");
  await search.press("Enter");
  await page.locator(".start-where", { hasText: "🤖 자동 작업용" }).waitFor();
  await shot("note-start");
  await page.keyboard.press("Escape");

  // 새 업무 저장소 칸.
  await page.locator(".work-new-btn").first().click();
  const options = await page.locator(".work-repo-select select").first().locator("option").allTextContents();
  if (!options.some((o) => o.startsWith("agent-office — 🕷️ 크롤링 전용 · /Users"))) fail(`options: ${options}`);
  await shot("note-new-work");
  await page.keyboard.press("Escape");

  // 설정 → 저장소.
  await page.evaluate(async () => (await window.__guiHarness.store()).getState().openModal({ kind: "settings", initialTab: "repos" }));
  await page.locator(".repo-registry-row .repo-note-input").first().waitFor();
  await page.locator(".repo-registry-list").scrollIntoViewIfNeeded();
  await shot("note-settings");
};

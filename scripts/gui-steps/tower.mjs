// 앱 저장소 타워(정적): 저장소 층(아래부터 등록부 순서)·로비·회의실·서버실, 층 간판·창문 불빛, 간판 클릭 → 오른쪽 패널
// 저장소 상세(세션 기록은 옆 탭).
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower.mjs
export default async ({ page, shot }) => {
  const fail = (msg) => { throw new Error(`tower step: ${msg}`); };
  const locate = (id) => page.evaluate((floorId) => document.querySelector(".tower-canvas")?.towerHandle?.locateSign(floorId) ?? null, id);
  // 타워가 그려질 때까지(Pixi init은 비동기).
  let at = null;
  for (let i = 0; i < 40 && !at; i++) {
    at = await locate("r-ao");
    if (!at) await page.waitForTimeout(100);
  }
  if (!at) fail("tower did not draw");
  // Ada는 일하는 중, Bo는 답 대기(알림) — 턴 상태를 넣어 창문 불빛이 갈린다.
  await page.evaluate(async () => {
    const store = await window.__guiHarness.store();
    const tt = store.getState().timeTracking;
    const base = { waitedInTurnMs: 0, totalMs: 0, workedMs: 0, waitedMs: 0, turns: 1 };
    store.setState({ timeTracking: { ...tt, t1: { ...base, phase: "working", turnStartedAt: Date.now() - 60_000 }, t2: { ...base, phase: "waiting", turnStartedAt: Date.now() - 90_000, waitingSince: Date.now() - 30_000 } } });
  });
  await page.waitForTimeout(400);
  await shot("tower");

  // 시간대(앱 테마 → 낮·밤·노을·단색 화면)와 가까이 보기.
  const setTheme = (id) => page.evaluate(async (t) => (await window.__guiHarness.store()).getState().setTheme(t), id);
  for (const theme of ["midnight", "sakura", "pipboy"]) {
    await setTheme(theme);
    await page.waitForTimeout(300);
    await shot(`tower-${theme}`);
  }
  await setTheme("daylight");
  await page.evaluate(() => {
    const h = document.querySelector(".tower-canvas")?.towerHandle;
    h?.focusFloor("r-ao");
    h?.zoomBy(1);
  });
  await page.waitForTimeout(300);
  await shot("tower-close");
  await page.evaluate(() => document.querySelector(".tower-canvas")?.towerHandle?.fit());
  await page.waitForTimeout(200);

  // 간판 클릭 → 오른쪽 패널 저장소 탭에 agent-office 상세.
  at = await locate("r-ao");
  const box = await page.locator(".tower-canvas canvas").boundingBox();
  if (!box) fail("no canvas");
  await page.mouse.click(box.x + at.x, box.y + at.y);
  const detail = page.locator(".repo-detail");
  await detail.waitFor();
  const head = await detail.locator(".repo-detail-head strong").textContent();
  if (head !== "agent-office") fail(`detail head: ${head}`);
  if ((await page.getByRole("tab", { name: "저장소" }).getAttribute("aria-selected")) !== "true") fail("repo tab not selected");
  const workers = await detail.locator(".repo-detail-workers li").count();
  if (workers !== 5) fail(`workers: ${workers}`);
  await page.getByRole("tab", { name: "변경" }).click();
  await detail.locator(".repo-detail-changes").waitFor();
  await shot("tower-repo");

  // 세션 기록은 옆 탭으로 남는다.
  await page.getByRole("tab", { name: "세션 기록" }).click();
  await page.getByPlaceholder("세션 검색").waitFor();
};

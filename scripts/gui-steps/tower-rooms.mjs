// 타워 회의실·로비 가까이(그림 확인용): 캔버스만 잘라 낮·밤으로 찍는다. 캔버스 위에 뜨는 패널·카드는 숨긴다.
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower-rooms.mjs --dpr 2 --size 1920x1200
export default async ({ page, shot }) => {
  const handle = (fn, arg) => page.evaluate(([f, a]) => document.querySelector(".tower-canvas")?.towerHandle?.[f]?.(a), [fn, arg]);
  for (let i = 0; i < 40; i++) {
    if (await page.evaluate(() => !!document.querySelector(".tower-canvas")?.towerHandle?.locateSign("@lobby"))) break;
    await page.waitForTimeout(100);
  }
  // 캔버스 조상이 아닌 것은 모두 숨긴다(캔버스 안 Pixi 그림만 남김).
  await page.evaluate(() => {
    const canvas = document.querySelector(".tower-canvas canvas");
    for (const el of document.body.querySelectorAll("*")) {
      if (el !== canvas && !el.contains(canvas)) el.style.visibility = "hidden";
    }
  });
  const setTheme = (id) => page.evaluate(async (t) => (await window.__guiHarness.store()).getState().setTheme(t), id);
  const clipShot = async (name) => {
    const file = await shot(name);
    const box = await page.locator(".tower-canvas canvas").boundingBox();
    await page.screenshot({ path: file, clip: box });
  };
  for (const [theme, suffix] of [["daylight", ""], ["midnight", "-midnight"]]) {
    await setTheme(theme);
    await page.waitForTimeout(300);
    for (const id of ["@meeting", "@lobby"]) {
      await handle("focusFloor", id);
      await handle("zoomBy", 1);
      await handle("focusFloor", id);
      await page.waitForTimeout(300);
      await clipShot(`room${id.replace("@", "-")}${suffix}`);
    }
  }
};

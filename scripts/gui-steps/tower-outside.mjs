// 타워 옥상·바깥(그림 확인용): 배율 2(건물 양옆으로 길·나무가 보이게)에서 캔버스만 잘라 시간대 4종(낮·노을·밤·핍보이)마다
// 찍는다. 타워가 화면에 다 들어가면 한 장(outside-<테마>), 넘치면 옥상(맨 위로 굴림)·땅(맨 아래로 굴림)을 따로 찍는다.
// 캔버스 위에 뜨는 패널·카드는 숨기고, 마우스는 캔버스 밖에 둔다(캐릭터 카드가 뜨지 않게).
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower-outside.mjs --dpr 2 --size 1920x1200
export default async ({ page, shot }) => {
  const handle = (fn, ...a) => page.evaluate(([f, x]) => document.querySelector(".tower-canvas")?.towerHandle?.[f]?.(...x), [fn, a]);
  for (let i = 0; i < 40; i++) {
    if (await handle("locateSign", "@lobby")) break;
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => {
    const canvas = document.querySelector(".tower-canvas canvas");
    for (const el of document.body.querySelectorAll("*")) {
      if (el !== canvas && !el.contains(canvas)) el.style.visibility = "hidden";
    }
  });
  const setTheme = (id) => page.evaluate(async (t) => (await window.__guiHarness.store()).getState().setTheme(t), id);
  const canvasBox = () => page.locator(".tower-canvas canvas").boundingBox();
  const clipShot = async (name) => {
    const file = await shot(name);
    await page.screenshot({ path: file, clip: await canvasBox() });
  };
  // 배율 2로(가까이 보기에서 한 단계씩 줄인다).
  await handle("focusFloor", "@lobby");
  for (let i = 0; i < 8; i++) {
    const z = (await handle("debugInfo"))?.zoom;
    if (z === 2) break;
    await handle("zoomBy", z > 2 || z < 1 ? (z < 1 ? 1 : -1) : 1);
  }
  const box = await canvasBox();
  const scrollTo = async (dir) => {
    await page.mouse.move(box.x + box.width / 2, box.y + 4);
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, dir * 4000);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(250);
  };
  await page.mouse.move(0, 0);
  for (const theme of ["daylight", "sakura", "midnight", "pipboy"]) {
    await setTheme(theme);
    await page.waitForTimeout(300);
    await scrollTo(-1);
    const top = (await handle("debugInfo"))?.visibleFloors?.join();
    await scrollTo(1);
    const bottom = (await handle("debugInfo"))?.visibleFloors?.join();
    if (top === bottom) await clipShot(`outside-${theme}`);
    else {
      await clipShot(`outside-ground-${theme}`);
      await scrollTo(-1);
      await clipShot(`outside-roof-${theme}`);
    }
  }
  await setTheme("daylight");
};

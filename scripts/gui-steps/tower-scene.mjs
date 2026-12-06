// 타워 풍경 확인(풍경 단계마다 같은 캡처): 풍경을 고른 뒤 캔버스만 잘라 찍는다.
//   - scene-<풍경>-<테마>: 시간대 4종(낮·노을·밤·핍보이), 처음 맞춘 보기
//   - scene-<풍경>-far(-midnight): 멀리 보기
//   - scene-<풍경>-close-<층>: 가까이(저장소 층·로비·회의실·서버실), 낮
//   - scene-<풍경>-roof·ground: 배율 2에서 옥상(맨 위로 굴림)·땅(맨 아래로 굴림), 낮·밤
// 풍경 id는 환경 변수 TOWER_SCENE(기본 office). 캔버스 위 패널·카드는 숨기고 마우스는 캔버스 밖에 둔다.
//   TOWER_SCENE=beach npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower-scene.mjs --dpr 2 --size 1920x1200 --out /tmp/scene-beach
export default async ({ page, shot }) => {
  const scene = process.env.TOWER_SCENE || "office";
  const handle = (fn, ...a) => page.evaluate(([f, x]) => document.querySelector(".tower-canvas")?.towerHandle?.[f]?.(...x), [fn, a]);
  const store = (fn, arg) => page.evaluate(async ([f, a]) => (await window.__guiHarness.store()).getState()[f](a), [fn, arg]);
  for (let i = 0; i < 40; i++) {
    if (await handle("locateSign", "@lobby")) break;
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => {
    const canvas = document.querySelector(".tower-canvas canvas[data-tower]");
    for (const el of document.body.querySelectorAll("*")) {
      if (el !== canvas && !el.contains(canvas)) el.style.visibility = "hidden";
    }
  });
  await page.mouse.move(0, 0);
  await store("setScene", scene);
  // 풍경 그림(아틀라스)을 불러와 다시 지을 때까지.
  for (let i = 0; i < 40; i++) {
    if ((await handle("debugInfo"))?.scene === scene) break;
    await page.waitForTimeout(100);
  }
  const got = (await handle("debugInfo"))?.scene;
  if (got !== undefined && got !== scene) console.warn(`tower-scene: 풍경이 ${got}로 그려짐(${scene} 기대)`);
  await page.waitForTimeout(300);
  const canvasBox = () => page.locator(".tower-canvas canvas[data-tower]").boundingBox();
  const clipShot = async (name) => {
    const file = await shot(`scene-${scene}-${name}`);
    await page.screenshot({ path: file, clip: await canvasBox() });
  };
  const setTheme = async (id) => {
    await store("setTheme", id);
    await page.waitForTimeout(300);
  };

  // 시간대 4종(처음 맞춘 보기).
  for (const theme of ["daylight", "sakura", "midnight", "pipboy"]) {
    await setTheme(theme);
    await handle("fit");
    await page.waitForTimeout(200);
    await clipShot(theme);
  }

  // 멀리 보기(낮·밤).
  for (const [theme, suffix] of [["daylight", ""], ["midnight", "-midnight"]]) {
    await setTheme(theme);
    for (let i = 0; i < 8 && !(await handle("debugInfo"))?.far; i++) await handle("zoomBy", -1);
    await page.waitForTimeout(200);
    await clipShot(`far${suffix}`);
    await handle("fit");
  }

  // 층 가까이(낮): 저장소 층(r-ao, tower 시나리오)·로비·회의실·서버실.
  await setTheme("daylight");
  for (const id of ["r-ao", "@lobby", "@meeting", "@server"]) {
    await handle("focusFloor", id);
    for (let i = 0; i < 8; i++) {
      const z = (await handle("debugInfo"))?.zoom;
      if (z >= 3) break;
      await handle("zoomBy", 1);
    }
    await handle("focusFloor", id);
    await page.waitForTimeout(300);
    await clipShot(`close-${id.replace("@", "")}`);
  }

  // 옥상·땅(배율 2, 낮·밤).
  await handle("focusFloor", "@lobby");
  for (let i = 0; i < 8; i++) {
    const z = (await handle("debugInfo"))?.zoom;
    if (z === 2) break;
    await handle("zoomBy", z > 2 ? -1 : 1);
  }
  const box = await canvasBox();
  const scrollTo = async (dir) => {
    await page.mouse.move(box.x + box.width / 2, box.y + 4);
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, dir * 4000);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(250);
  };
  for (const [theme, suffix] of [["daylight", ""], ["midnight", "-midnight"]]) {
    await setTheme(theme);
    await scrollTo(-1);
    await clipShot(`roof${suffix}`);
    await scrollTo(1);
    await clipShot(`ground${suffix}`);
  }
  await setTheme("daylight");
};

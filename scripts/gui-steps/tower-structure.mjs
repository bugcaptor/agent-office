// 타워 건물 구조·엘리베이터·서버실 가까이(그림 확인용): 캔버스만 잘라 서버실을 낮·밤으로, 엘리베이터 타기(로비)·
// 운행·도착(docs-site 층에서 문이 열린 채 내림)을 찍고, 승강로 둘레를 한 번 더 잘라(-crop) 둔다. 캔버스 위에 뜨는 패널·카드는 숨긴다.
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower-structure.mjs --dpr 2 --size 1920x1200
export default async ({ page, shot }) => {
  const fail = (msg) => { throw new Error(`tower-structure step: ${msg}`); };
  const handle = (fn, ...a) => page.evaluate(([f, x]) => document.querySelector(".tower-canvas")?.towerHandle?.[f]?.(...x), [fn, a]);
  const info = () => handle("debugInfo");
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
  /** Cy(t3) 둘레(승강로)를 먼저 잘라 찍고(문이 닫히기 전에), 캔버스 전체를 찍는다. */
  const liftShot = async (name) => {
    await handle("setPaused", true); // 문이 열려 있는 동안(0.7초) 멈춰 두고 찍는다
    const at = await handle("locateAgent", "t3");
    const box = await canvasBox();
    if (at && box) {
      const w = 300, h = 220;
      const x = Math.max(box.x, Math.min(box.x + box.width - w, box.x + at.x - w / 2));
      const y = Math.max(box.y, Math.min(box.y + box.height - h, box.y + at.y - h / 2));
      const file = await shot(`${name}-crop`);
      await page.screenshot({ path: file, clip: { x, y, width: w, height: h } });
    }
    await clipShot(name);
    await handle("setPaused", false);
  };
  const focus = async (id) => {
    await handle("focusFloor", id);
    await handle("zoomBy", 1);
    await handle("focusFloor", id);
    await page.waitForTimeout(300);
  };
  for (const [theme, suffix] of [["daylight", ""], ["midnight", "-midnight"]]) {
    await setTheme(theme);
    await page.waitForTimeout(300);
    await focus("@server");
    await clipShot(`struct-server${suffix}`);
  }
  await setTheme("daylight");
  await page.waitForTimeout(300);

  // 엘리베이터: Cy(로비 공용 책상)를 docs-site로 보낸다.
  const waitFor = async (pred, what, ms = 20000, every = 30) => {
    const t0 = Date.now();
    for (;;) {
      const i = await info();
      if (i && pred(i)) return i;
      if (Date.now() - t0 > ms) fail(`timed out: ${what} — ${JSON.stringify(i?.agents?.t3)} lift=${JSON.stringify(i?.lift)}`);
      await page.waitForTimeout(every);
    }
  };
  await waitFor((i) => i.agents.t3?.state === "sitting", "Cy sits in the lobby");
  await focus("@lobby");
  await page.evaluate(async () => {
    const store = await window.__guiHarness.store();
    const s = store.getState();
    store.setState({ sessions: { ...s.sessions, t3: { ...s.sessions.t3, repoKey: "github.com/acme/docs-site", home: false } } });
  });
  // 로비에서 문이 열린 칸에 탄다(문 앞에 닿으면 곧바로 탄다).
  await waitFor((i) => i.agents.t3.state === "liftRide" && i.lift?.doorsOpen, "Cy boards with doors open", 20000, 10);
  await liftShot("struct-lift-board");
  await waitFor((i) => i.agents.t3.state === "liftRide" && i.lift && !i.lift.doorsOpen, "Cy rides");
  await handle("focusFloor", "r-docs");
  await page.waitForTimeout(200);
  await liftShot("struct-lift-ride");
  // docs-site에 닿아 문이 열리고 Cy가 내린다.
  await waitFor((i) => i.agents.t3.floor === "r-docs" && i.lift?.doorsOpen, "doors open on docs-site", 30000, 10);
  await liftShot("struct-lift-open");
  await waitFor((i) => i.agents.t3.state === "sitting" && i.agents.t3.floor === "r-docs", "Cy sits on docs-site", 30000);
};

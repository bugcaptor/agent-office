// 앱 타워 그리기 쉬기: 입력도 일하는 캐릭터도 없이 정한 시간이 지나면 그리기를 멈추고 덮개·다시 그리기 단추를 띄운다.
// 단추를 누르면 깨고, 쉬는 동안 캐릭터가 일을 시작하면 저절로 깬다. 일하는 동안·입력이 이어지는 동안은 쉬지 않는다.
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower-idle.mjs
export default async ({ page, shot }) => {
  const fail = (msg) => { throw new Error(`tower-idle step: ${msg}`); };
  const info = () => page.evaluate(() => document.querySelector(".tower-canvas")?.towerHandle?.debugInfo() ?? null);
  let d = null;
  for (let i = 0; i < 40 && !d; i++) {
    d = await info();
    if (!d) await page.waitForTimeout(100);
  }
  if (!d) fail("tower did not draw");
  const setPhase = (phase) => page.evaluate(async (p) => {
    const store = await window.__guiHarness.store();
    const tt = store.getState().timeTracking;
    const base = { waitedInTurnMs: 0, totalMs: 0, workedMs: 0, waitedMs: 0, turns: 1 };
    const next = {};
    for (const id of Object.keys(tt)) next[id] = { ...tt[id], phase: "idle" };
    if (p) next.t1 = { ...base, phase: p, turnStartedAt: Date.now() - 60_000 };
    store.setState({ timeTracking: next });
  }, phase);
  const cover = page.locator("[data-tower-idle]");
  const coverShown = () => cover.evaluate((el) => getComputedStyle(el).display !== "none");
  const waitIdle = async (want, ms = 4000) => {
    for (let t = 0; t < ms; t += 100) {
      if ((await info())?.idlePaused === want) return;
      await page.waitForTimeout(100);
    }
    fail(`idlePaused did not become ${want}`);
  };

  // 설정값은 분 단위라 확인에서는 1.5초로 줄인다.
  await setPhase(null);
  await page.evaluate(() => document.querySelector(".tower-canvas")?.towerHandle?.setIdlePause(1500));
  // 첫 몇 초는 가짜 백엔드가 상태를 채우며(상태가 바뀌면 시계를 새로 센다) 늦어질 수 있다.
  await waitIdle(true, 10000);
  d = await info();
  if (d.running) fail("ticker still running while idle");
  if (!(await coverShown())) fail("cover hidden while idle");
  await shot("tower-idle");

  // 다시 그리기 단추.
  await cover.locator("button").click();
  await waitIdle(false, 500);
  if (!(await info()).running) fail("ticker not running after resume");
  if (await coverShown()) fail("cover still shown after resume");

  // 입력이 이어지면 쉬지 않는다.
  const box = await page.locator(".tower-canvas canvas[data-tower]").boundingBox();
  for (let i = 0; i < 8; i++) {
    await page.mouse.move(box.x + 100 + i * 5, box.y + 100);
    await page.waitForTimeout(300);
  }
  if ((await info()).idlePaused) fail("paused while the mouse moved");

  // 쉬는 동안 일을 시작하면 저절로 깬다.
  await waitIdle(true);
  await setPhase("working");
  await waitIdle(false, 1000);
  if (await coverShown()) fail("cover still shown after auto wake");

  // 일하는 동안은 쉬지 않는다.
  await page.waitForTimeout(2500);
  if ((await info()).idlePaused) fail("paused while a character works");
  await shot("tower-idle-working");

  // 끄면 쉬지 않는다.
  await setPhase(null);
  await page.evaluate(() => document.querySelector(".tower-canvas")?.towerHandle?.setIdlePause(0));
  await page.waitForTimeout(2500);
  if ((await info()).idlePaused) fail("paused while off");
};

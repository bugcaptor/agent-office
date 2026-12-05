// 타워 엘리베이터: Cy(홈 → 로비 공용 책상)의 세션 저장소를 docs-site로 바꾸면 문 앞에서 기다리고 → 타고 → docs-site 층에서
// 내려 책상에 앉는다. 동작 줄이기면 순간이동. 씬 밖에서 캐릭터를 고르면(상단 바 등) 카메라가 그 층으로 간다.
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower-lift.mjs
export default async ({ page, shot }) => {
  const fail = (msg) => { throw new Error(`tower-lift step: ${msg}`); };
  const info = () => page.evaluate(() => document.querySelector(".tower-canvas")?.towerHandle?.debugInfo() ?? null);
  const call = (fn, ...a) => page.evaluate(([f, x]) => document.querySelector(".tower-canvas").towerHandle[f](...x), [fn, a]);
  const moveTo = (agentId, repo) => page.evaluate(async ([id, key]) => {
    const store = await window.__guiHarness.store();
    const s = store.getState();
    store.setState({ sessions: { ...s.sessions, [id]: { ...s.sessions[id], repoKey: key, home: !key } } });
  }, [agentId, repo]);
  const waitFor = async (pred, what, ms = 15000) => {
    const t0 = Date.now();
    for (;;) {
      const i = await info();
      if (i && pred(i)) return i;
      if (Date.now() - t0 > ms) fail(`timed out: ${what} — ${JSON.stringify(i?.agents?.t3)} lift=${JSON.stringify(i?.lift)}`);
      await page.waitForTimeout(50);
    }
  };
  await waitFor((i) => i.agents.t3?.state === "sitting", "Cy sits in the lobby");
  if ((await info()).agents.t3.floor !== "@lobby") fail("Cy should start in the lobby");

  // 로비와 docs-site가 함께 보이게.
  await call("fit");
  await moveTo("t3", "github.com/acme/docs-site");
  await waitFor((i) => i.agents.t3.state === "liftWait" || i.agents.t3.state === "liftRide", "Cy waits for the lift");
  const ride = await waitFor((i) => i.agents.t3.state === "liftRide" && i.lift && i.lift.riders > 0 && !i.lift.doorsOpen, "Cy rides");
  await page.waitForTimeout(250);
  console.log(`  riding: lift y=${Math.round(ride.lift.y)} riders=${ride.lift.riders}`);
  await shot("tower-lift-ride");
  const done = await waitFor((i) => i.agents.t3.state === "sitting" && i.agents.t3.floor === "r-docs", "Cy sits on docs-site", 30000);
  if (done.lift.riders !== 0) fail("lift should be empty");
  await shot("tower-lift-arrived");

  // 씬 밖에서 고르기: 상단 바·알림이 부르는 showAgentFloor → 카메라가 Cy의 층으로. (작은 배율로 놓고 확인)
  await call("focusFloor", "@server");
  await page.evaluate(async () => {
    const m = await import("/src/renderer/link/localFloors.ts");
    m.showAgentFloor("t3");
  });
  await page.waitForTimeout(150);
  if (!(await info()).visibleFloors.includes("r-docs")) fail("showAgentFloor did not focus Cy's floor");

  // 동작 줄이기: 돌아가는 길은 순간이동.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(100);
  await moveTo("t3", undefined);
  await waitFor((i) => i.agents.t3.floor === "@lobby", "Cy teleports back to the lobby", 3000);
  const after = await info();
  if (after.lift !== null) fail("lift should be off with reduced motion");
};

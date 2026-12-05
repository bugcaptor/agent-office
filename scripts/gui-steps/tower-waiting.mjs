// 타워 답 대기 캐릭터는 로비 안내 데스크 줄이 아니라 자기 저장소 층 책상에서 기다린다. Bo(t2, kbm-server, hook 알림)로 본다:
// 대기 중에는 kbm-server 책상에 앉아 있고 → 에이전트 CLI가 내려가도 알림이 남아 있으면 그대로 앉아 있고 → Bo를 눌러 알림이 지워지면
// (CLI도 없으니) 로비로 내려간다. 반대로 CLI가 떠 있는 채 알림만 지우면 자리에 남는다.
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower-waiting.mjs
export default async ({ page, shot, harness }) => {
  const fail = (msg) => { throw new Error(`tower-waiting step: ${msg}`); };
  const info = () => page.evaluate(() => document.querySelector(".tower-canvas")?.towerHandle?.debugInfo() ?? null);
  const waitFor = async (pred, what, ms = 20000) => {
    const t0 = Date.now();
    for (;;) {
      const i = await info();
      if (i && pred(i.agents.t2 ?? {})) return i.agents.t2;
      if (Date.now() - t0 > ms) fail(`timed out: ${what} — ${JSON.stringify(i?.agents?.t2)}`);
      await page.waitForTimeout(100);
    }
  };
  const seatedOnKbm = (a) => a.state === "sitting" && a.floor === "r-kbm";
  /** 잠깐 지켜봐도 kbm-server 책상을 떠나지 않는다. */
  const staysSeated = async (what) => {
    for (let k = 0; k < 15; k++) {
      const a = (await info())?.agents.t2 ?? {};
      if (!seatedOnKbm(a)) fail(`${what}: Bo left the kbm-server desk — ${JSON.stringify(a)}`);
      await page.waitForTimeout(200);
    }
  };
  const notify = () => harness.store((s) => s.pushNotification({ id: "tn9", sessionId: "ts2", agentId: "t2", source: "hook", message: "needs input", dedupKey: "hook:ts2b", at: Date.now() }));

  await waitFor(seatedOnKbm, "Bo waits at the kbm-server desk");
  await page.evaluate(() => document.querySelector(".tower-canvas").towerHandle.focusFloor("r-kbm"));
  await page.waitForTimeout(300);
  await shot("tower-waiting-desk");

  // CLI가 떠 있는 채 알림만 지운다 → 자리에 남는다.
  await harness.store((s) => s.clearNotificationsFor("t2"));
  await staysSeated("CLI running, notification cleared");
  await notify();

  // CLI가 내려가도 알림이 남아 있으면 앉아 있는다.
  await harness.call("emitAgentCli", "t2", null);
  await staysSeated("CLI gone, still waiting");
  await shot("tower-waiting-cli-off");

  // 눌러서 알림을 지운다 → 확인할 것도 CLI도 없으니 로비로.
  await harness.call("clickAgent", "t2");
  await waitFor((a) => a.floor === "@lobby" && a.state !== "walking" && !String(a.state).startsWith("lift"), "Bo goes down to the lobby", 30000);
  await shot("tower-waiting-lobby");
};

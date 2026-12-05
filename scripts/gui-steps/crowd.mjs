// 핫데스킹: 책상보다 많은 캐릭터 12명. 이 머신은 저장소 타워라(층 나누기 없음) 저장소 없이 일하는 캐릭터는 로비 공용
// 책상에 앉고 모자라면 로비에 책상 줄이 늘어난다. 12명이 모두 보이고 서로 겹쳐 서지 않는지, 모두 쉬면 로비 라운지가
// 넘쳐 같은 층 바닥에 흩어지는지, 다른 머신(crowd-pc) 건물로 가면 그 머신 저장소 층 책상에 앉는지 본다.
//   npm run gui:shot -- --scenario crowd --script scripts/gui-steps/crowd.mjs
import assert from "node:assert/strict";

const ON_DUTY = 12; // 퇴근이 없다 — 모두 책상이나 탕비실에 있다
const SETTLE_MS = 9000; // 맵 끝에서 끝까지 걷는 시간(28px/s)보다 넉넉히

export default async ({ page, shot, harness }) => {
  /** 지금 층 캐릭터의 머리 위 화면 좌표(라벨 앵커). */
  const anchors = () =>
    page.evaluate(async () => {
      const { officeBus } = await import("/src/renderer/ipc/sessionBridge.ts");
      return await new Promise((resolve) => {
        const off = officeBus.onLabelAnchorsChanged((m) => {
          off();
          resolve([...m].map(([id, a]) => ({ id, x: Math.round(a.x), y: Math.round(a.y) })));
        });
      });
    });
  /** 타워 캐릭터가 모두 멈출 때까지(걷기·엘리베이터 갈래가 끝날 때까지 — 위층에서 엘리베이터로 내려오면 순간이동보다 늦다). */
  const settle = async (maxMs = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
      const moving = await page.evaluate(() => {
        const info = document.querySelector(".tower-canvas")?.towerHandle?.debugInfo();
        if (!info) return -1;
        return Object.values(info.agents).filter((a) => a.state === "walking" || (a.state ?? "").startsWith("lift")).length;
      });
      if (moving === 0) return;
      await page.waitForTimeout(200);
    }
  };
  /** 지금 층에 count명이 보이고 서 있는(걷지 않는) 어느 둘도 같은 칸에 겹쳐 서지 않았다. 타워는 사이드뷰 바닥 한 줄이라
   * 산책하며 지나가는 캐릭터는 잠깐 겹쳐 보인다 — 걷는 중인 캐릭터는 겹침 검사에서 뺀다. */
  const assertSpread = async (label, count) => {
    const list = await anchors();
    if (count !== undefined) assert.equal(list.length, count, `${label}: 보이는 캐릭터 수`);
    const info = await page.evaluate(() => document.querySelector(".tower-canvas")?.towerHandle?.debugInfo());
    const states = info?.agents ?? {};
    // 겹침은 월드 6px(배율 2에서 화면 12px) 안 — 옆 건물 자리만큼 화면이 좁아지면 배율이 1로 내려간다.
    const near = 6 * Math.max(1, info?.scale ?? 1);
    const moving = (id) => states[id]?.state === "walking" || (states[id]?.state ?? "").startsWith("lift");
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const [a, b] = [list[i], list[j]];
        if (moving(a.id) || moving(b.id)) continue;
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > near, `${label}: ${a.id}·${b.id}가 겹쳐 섰다 (${a.x},${a.y})`);
      }
    }
    return list;
  };
  // 타워: 활성 9명(일곱은 작업 중, Hana·Ivo는 답 대기)과 쉬는 셋 — 12명 모두 보이고 겹치지 않는다.
  await page.waitForTimeout(SETTLE_MS);
  await settle();
  await assertSpread("crowd-tower", ON_DUTY);
  await shot("crowd-tower");

  // 탕비실 넘침: 답 대기를 모두 풀고 세션을 모두 끝내 12명이 쉰다. 넘친 캐릭터는 로비의 다른 바닥에 선다.
  for (const id of ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10"]) {
    await harness.store((s, x) => s.clearNotificationsFor(x), id);
    await harness.call("emitSessionState", id, "exited");
  }
  await page.waitForTimeout(2 * SETTLE_MS + 4000);
  await settle();
  await assertSpread("crowd-break", ON_DUTY);
  await shot("crowd-break");

  // 다른 머신 건물: crowd-pc(12명, 9명 일함)는 옆 건물로 서고, 탭을 누르면 그 건물을 크게 본다. 그 머신 저장소 층마다
  // 책상에 앉는다(층 나누기 없음).
  await page.locator('[role=tab][data-floor="d-c0ffee00"]').click();
  await page.waitForTimeout(SETTLE_MS);
  const remote = await page.evaluate(() => document.querySelector(".tower-canvas")?.towerHandle?.debugInfo());
  assert.equal(remote.building, "d-c0ffee00");
  const seated = Object.values(remote.agents).filter((a) => a.state === "sitting" && a.floor?.startsWith("github.com/crowd/")).length;
  assert.ok(seated >= 6, `crowd-pc 일하는 캐릭터는 그 머신 저장소 층에 앉는다 (${seated})`);
  await shot("crowd-remote");
};

// 핫데스킹: 책상(오피스 8·공장 10)보다 많은 캐릭터 12명. 출근한 11명이 모두 보이고 서로 겹쳐 서지 않는지,
// 일을 마친 캐릭터가 책상을 넘겨주는 흐름, 줄이 넘칠 때 "+N" 표지, 좁은 탕비실(좀비 8칸)이 넘칠 때 흩어지기,
// 다른 머신 층(crowd-pc)을 본다.
//   npm run gui:shot -- --scenario crowd --script scripts/gui-steps/crowd.mjs
import assert from "node:assert/strict";

const ON_DUTY = 11; // 12명 중 Kai(c11)는 퇴근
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
  /** 모두 보이고(count) 어느 둘도 같은 칸에 겹쳐 서지 않았다. */
  const assertSpread = async (label, count) => {
    const list = await anchors();
    assert.equal(list.length, count, `${label}: 보이는 캐릭터 수`);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const [a, b] = [list[i], list[j]];
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 12, `${label}: ${a.id}·${b.id}가 겹쳐 섰다 (${a.x},${a.y})`);
      }
    }
    return list;
  };
  const scene = (id) => harness.store((s, x) => s.setScene(x), id);

  await page.waitForTimeout(SETTLE_MS);
  const office = await assertSpread("office", ON_DUTY);
  assert.ok(!office.some((a) => a.id === "c11"), "퇴근한 Kai는 씬에 없다");
  await shot("crowd-office");

  await scene("factory");
  await page.waitForTimeout(SETTLE_MS);
  await assertSpread("factory", ON_DUTY);
  await shot("crowd-factory");

  // 자리 넘겨주기: 오피스(8석)는 활성 9명으로 차 있다(일곱은 자리, 답 대기 둘은 줄 — 그중 하나가 책상 하나를
  // 쥐고 있다). 쉬던 Lia가 일을 시작하면 책상 없이 탕비실에서 일하고, Ada가 일을 마치면 Ada가 곧장 일어나
  // 책상을 내주고 Lia가 그 자리로 걸어간다(같은 등급이면 id 순: c12 < c8).
  await scene("office");
  await page.waitForTimeout(SETTLE_MS);
  await harness.call("emitSessionState", "c12", "running");
  await page.waitForTimeout(3000);
  await assertSpread("deskless-worker", ON_DUTY);
  await shot("crowd-deskless-worker");
  await harness.call("emitSessionState", "c1", "exited");
  await page.waitForTimeout(1500);
  await shot("crowd-handoff-walk");
  await page.waitForTimeout(SETTLE_MS);
  await assertSpread("handoff", ON_DUTY);
  await shot("crowd-handoff-done");

  // 줄 넘침: 출근한 11명이 모두 답을 기다리면 줄 8칸 + "+3명".
  for (const id of ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c10", "c12"]) await harness.call("notify", id);
  await page.waitForTimeout(SETTLE_MS);
  await assertSpread("queue", ON_DUTY);
  await shot("crowd-queue");

  // 탕비실 넘침: 답 대기를 모두 풀고 세션을 모두 끝내 11명이 쉰다. 오피스 탕비실 10칸, 좀비 8칸 — 넘친 캐릭터는
  // 곁의 다른 바닥에 선다.
  for (const id of ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10", "c12"]) {
    await harness.store((s, x) => s.clearNotificationsFor(x), id);
    await harness.call("emitSessionState", id, "exited");
  }
  // 줄에서 자리로 돌아갔다가 잠깐 머문 뒤 일어나 탕비실로 오기까지 걸린다.
  await page.waitForTimeout(2 * SETTLE_MS + 4000);
  await assertSpread("break-office", ON_DUTY);
  await shot("crowd-break-office");
  await scene("zombie");
  await page.waitForTimeout(SETTLE_MS);
  await assertSpread("break-zombie", ON_DUTY);
  await shot("crowd-break-zombie");

  // 다른 머신 층: crowd-pc도 12명(1명 퇴근)이 같은 규칙(같은 OfficeWorld)으로 선다. 다른 층은 라벨 앵커를 내지
  // 않으므로(작업 라벨은 이 머신 것) 사진으로 본다.
  await scene("office");
  await page.getByRole("tab", { name: /crowd-pc/ }).click();
  await page.waitForTimeout(SETTLE_MS);
  await shot("crowd-remote");
};

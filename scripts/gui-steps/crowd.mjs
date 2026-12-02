// 핫데스킹·층 나누기: 책상(오피스 8·공장 10)보다 많은 캐릭터 12명. 출근한 11명이 모두 어느 층에든 보이고 서로
// 겹쳐 서지 않는지, 활성 캐릭터가 책상보다 많으면 이 머신 2층이 생기고 층 탭에 작업·대기 수가 보이는지, 층이 줄면
// 위층 캐릭터가 내려와 빈 책상으로 걸어가는지, 좁은 탕비실(좀비 8칸)이 넘칠 때 흩어지기, 다른 머신 층(crowd-pc)을
// 본다.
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
  /** 지금 층에 count명이 보이고 어느 둘도 같은 칸에 겹쳐 서지 않았다. */
  const assertSpread = async (label, count) => {
    const list = await anchors();
    if (count !== undefined) assert.equal(list.length, count, `${label}: 보이는 캐릭터 수`);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const [a, b] = [list[i], list[j]];
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 12, `${label}: ${a.id}·${b.id}가 겹쳐 섰다 (${a.x},${a.y})`);
      }
    }
    return list;
  };
  /** 이 머신 층 탭 글자(층이 하나면 빈 배열). 다른 머신 층 탭(`기기id#N`)은 빼고 센다. */
  const localTabs = async () => (await page.locator('[role=tab][data-floor^="local"]').allTextContents()).filter((t) => /^(이 머신 1층|\d+층)/.test(t));
  const floorTab = (n) => page.locator(`[role=tab][data-floor="${n === 1 ? "local" : `local:${n}`}"]`);
  /**
   * 이 머신 층이 floors개이고, 층마다 겹침이 없으며, 모든 층을 합치면 출근한 캐릭터가 한 번씩 다 있다. 층마다 사진을
   * 찍고 1층으로 돌아온다.
   */
  const assertFloors = async (label, floors) => {
    const tabs = await localTabs();
    assert.equal(Math.max(1, tabs.length), floors, `${label}: 층 수 (${tabs.join(" | ")})`);
    const seen = [];
    for (let n = 1; n <= floors; n++) {
      if (floors > 1) {
        await floorTab(n).click();
        await page.waitForTimeout(n === 1 ? 1500 : SETTLE_MS);
      }
      const list = await assertSpread(`${label}-${n}F`, undefined);
      seen.push(...list.map((a) => a.id));
      await shot(n === 1 ? label : `${label}-${n}f`);
    }
    if (floors > 1) await floorTab(1).click();
    assert.equal(new Set(seen).size, seen.length, `${label}: 한 캐릭터가 두 층에 있다`);
    assert.equal(seen.length, ON_DUTY, `${label}: 모든 층의 캐릭터 수`);
    assert.ok(!seen.includes("c11"), "퇴근한 Kai는 씬에 없다");
    return tabs;
  };
  const scene = (id) => harness.store((s, x) => s.setScene(x), id);

  // 오피스(8석): 활성 9명(일곱은 작업 중, Hana·Ivo는 답 대기) → 2층이 생긴다. 1층 탭에 작업·대기 수.
  await page.waitForTimeout(SETTLE_MS);
  const tabs = await assertFloors("crowd-office", 2);
  assert.match(tabs[1], /작업 \d|답 대기 \d/, "2층 탭에 작업·대기 수가 보인다");

  // 공장(10석): 활성 9명이 다 앉으니 층은 하나다.
  await scene("factory");
  await page.waitForTimeout(SETTLE_MS);
  await assertFloors("crowd-factory", 1);

  // 층 유지와 내려오기: 오피스로 돌아오면 다시 2층. 쉬던 Lia가 일을 시작해도(활성 10) 층은 둘이다. Ada·Bo가 일을
  // 마쳐 활성이 8명이 되면 층이 하나로 줄고, 위층 캐릭터가 1층으로 내려와 빈 책상으로 걸어간다(2층을 보고 있었으면
  // 1층으로 돌아온다).
  await scene("office");
  await page.waitForTimeout(SETTLE_MS);
  await harness.call("emitSessionState", "c12", "running");
  await page.waitForTimeout(3000);
  await assertFloors("crowd-lia-works", 2);
  await floorTab(2).click();
  await harness.call("emitSessionState", "c1", "exited");
  await harness.call("emitSessionState", "c2", "exited");
  await page.waitForTimeout(1500);
  assert.equal((await localTabs()).length, 0, "층이 하나로 줄면 층 탭이 사라진다");
  await shot("crowd-floor-merge-walk");
  await page.waitForTimeout(SETTLE_MS);
  await assertSpread("floor-merged", ON_DUTY);
  await shot("crowd-floor-merged");

  // 줄: 출근한 11명이 모두 답을 기다리면 활성 11 > 책상 8이라 다시 2층 — 층마다 줄을 선다.
  for (const id of ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c10", "c12"]) await harness.call("notify", id);
  await page.waitForTimeout(SETTLE_MS);
  await assertFloors("crowd-queue", 2);

  // 탕비실 넘침: 답 대기를 모두 풀고 세션을 모두 끝내 11명이 쉰다(층 하나). 오피스 탕비실 10칸, 좀비 8칸 — 넘친
  // 캐릭터는 곁의 다른 바닥에 선다.
  for (const id of ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10", "c12"]) {
    await harness.store((s, x) => s.clearNotificationsFor(x), id);
    await harness.call("emitSessionState", id, "exited");
  }
  // 줄에서 자리로 돌아갔다가 잠깐 머문 뒤 일어나 탕비실로 오기까지 걸린다.
  await page.waitForTimeout(2 * SETTLE_MS + 4000);
  await assertFloors("crowd-break-office", 1);
  await scene("zombie");
  await page.waitForTimeout(SETTLE_MS);
  await assertFloors("crowd-break-zombie", 1);

  // 다른 머신 층: crowd-pc도 12명(1명 퇴근, 활성 9 > 책상 8)이 같은 규칙으로 1층·2층에 나뉜다. 다른 머신 층은 라벨
  // 앵커를 내지 않으므로(작업 라벨은 이 머신 것) 나누기 결과는 스토어로, 모습은 사진으로 본다.
  await scene("office");
  await page.waitForTimeout(1500);
  const remoteSplit = await page.evaluate(async () => {
    const { useLocalFloors } = await import("/src/renderer/link/localFloors.ts");
    const { useRemoteFloors } = await import("/src/renderer/link/remoteFloors.ts");
    const split = useLocalFloors.getState().remote["d-c0ffee00"];
    const chars = useRemoteFloors.getState().office.machines.find((m) => m.deviceId === "d-c0ffee00").characters;
    const active = (f) => chars.filter((c) => split.floorOf.get(c.id) === f && (c.sessionState === "running" || c.needsHuman)).length;
    return { count: split.count, placed: split.floorOf.size, active: [active(1), active(2)], kai: split.floorOf.has("d-c0ffee00:r11") };
  });
  assert.equal(remoteSplit.count, 2, "crowd-pc도 2층으로 나뉜다");
  assert.equal(remoteSplit.placed, ON_DUTY, "crowd-pc 출근 11명이 모두 어느 층에 있다");
  assert.ok(!remoteSplit.kai, "crowd-pc의 퇴근한 Kai는 층에 없다");
  assert.ok(remoteSplit.active.every((n) => n <= 8), `crowd-pc 층마다 활성 ≤ 책상 (${remoteSplit.active})`);
  const remoteTabs = await page.locator('[role=tab][data-floor^="d-c0ffee00"]').allTextContents();
  assert.match(remoteTabs[0], /^crowd-pc 1층/, `crowd-pc 1층 탭 (${remoteTabs.join(" | ")})`);
  assert.match(remoteTabs[1], /^2층/, "crowd-pc 2층 탭");
  await page.locator('[role=tab][data-floor="d-c0ffee00"]').click();
  await page.waitForTimeout(SETTLE_MS);
  await shot("crowd-remote");
  await page.locator('[role=tab][data-floor="d-c0ffee00#2"]').click();
  await page.waitForTimeout(SETTLE_MS);
  await shot("crowd-remote-2f");
};

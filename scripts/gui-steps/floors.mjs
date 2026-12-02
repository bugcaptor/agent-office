// 층 탭: 이 머신 17명이 모두 활성(책상 8석)이라 이 머신 1층·2층·3층이 생기고, 붙은 머신(floor-pc) 탭이 그 뒤에
// 붙는다. 탭마다 작업·답 대기 수 배지가 있고, 보고 있지 않은 층에 답을 기다리는 캐릭터가 있으면 그 탭이 강조된다.
// 씬 밖(알림 카드·터미널 탭·세션 시간 목록)에서 캐릭터를 고르면 그 캐릭터가 있는 층으로 넘어가는지 본다.
//   npm run gui:shot -- --scenario floors --script scripts/gui-steps/floors.mjs
import assert from "node:assert/strict";

const SETTLE_MS = 9000;
const ON_DUTY = 17;

export default async ({ page, shot, harness }) => {
  const anchors = () =>
    page.evaluate(async () => {
      const { officeBus } = await import("/src/renderer/ipc/sessionBridge.ts");
      return await new Promise((resolve) => {
        const off = officeBus.onLabelAnchorsChanged((m) => {
          off();
          resolve([...m.keys()]);
        });
      });
    });
  /** 캐릭터 id → 이 머신 층 번호. */
  const floorOf = () =>
    page.evaluate(async () => {
      const { useLocalFloors } = await import("/src/renderer/link/localFloors.ts");
      return Object.fromEntries(useLocalFloors.getState().floorOf);
    });
  const tabs = () =>
    page.getByRole("tab").evaluateAll((els) =>
      els.map((el) => ({ text: el.textContent, selected: el.getAttribute("aria-selected") === "true", alert: el.classList.contains("alert") })),
    );
  const selectedTab = async () => (await tabs()).find((t) => t.selected)?.text ?? "";
  const tabLabel = (n) => (n === 1 ? /^이 머신 1층/ : new RegExp(`^${n}층`));

  await page.waitForTimeout(SETTLE_MS);

  // 탭 순서: 이 머신 1층·2층·3층, 다음에 다른 머신.
  const first = await tabs();
  assert.equal(first.length, 4, `탭 수 (${first.map((t) => t.text).join(" | ")})`);
  [1, 2, 3].forEach((n, i) => assert.match(first[i].text, tabLabel(n), `${n}층 탭 자리`));
  assert.match(first[3].text, /^floor-pc/, "다른 머신 탭은 이 머신 층 뒤");
  assert.ok(first[0].selected, "처음엔 1층");

  // 배지: 이 머신 층들을 합치면 작업 15 · 답 대기 2. 다른 머신 탭은 작업 2 · 답 대기 1이고, 보고 있지 않아 강조된다.
  const count = (text, word) => Number(text.match(new RegExp(`${word} (\\d+)`))?.[1] ?? 0);
  const local = first.slice(0, 3);
  assert.equal(local.reduce((n, t) => n + count(t.text, "작업"), 0), ON_DUTY - 2, "이 머신 층들의 작업 수 합");
  assert.equal(local.reduce((n, t) => n + count(t.text, "답 대기"), 0), 2, "이 머신 층들의 답 대기 수 합");
  assert.equal(count(first[3].text, "작업"), 2);
  assert.equal(count(first[3].text, "답 대기"), 1);
  assert.ok(first[3].alert, "답 대기가 있는 다른 머신 탭은 강조");

  // 답을 기다리는 Pia(f16)·Quin(f17)이 있는 층: 1층이 아니면 그 탭이 강조된다.
  const floors = await floorOf();
  assert.equal(Object.keys(floors).length, ON_DUTY);
  for (const id of ["f16", "f17"]) {
    const n = floors[id];
    assert.equal(first[n - 1].alert, n !== 1, `${id}(${n}층) 탭 강조`);
  }
  assert.ok(!first[0].alert, "보고 있는 층은 강조하지 않는다");
  await shot("floors-tabs");

  console.log(`  floors: f16=${floors.f16} f17=${floors.f17}`, first.map((t) => t.text).join(" | "));
  // 알림 카드: 위층의 답 대기 캐릭터 카드를 누르면 그 층으로 넘어간다(누르면 그 알림은 지워진다).
  const waiter = ["f16", "f17"].find((id) => floors[id] > 1) ?? "f17";
  const waiterName = waiter === "f16" ? "Pia" : "Quin";
  await page.locator(".ticker-card", { hasText: waiterName }).first().click();
  await page.waitForTimeout(1500);
  assert.match(await selectedTab(), tabLabel(floors[waiter]), "알림 카드를 누르면 그 캐릭터 층으로");
  await harness.store((s) => s.closeTerminal());
  await page.waitForTimeout(SETTLE_MS);
  assert.ok((await anchors()).includes(waiter), `${waiter}가 지금 층에 보인다`);
  await shot("floors-ticker-jump");

  // 터미널 탭: 1층 캐릭터와 위층 캐릭터(답 대기가 아닌 — 터미널을 열면 그 알림이 지워진다) 터미널을 열어 두고,
  // 탭을 누를 때마다 그 캐릭터 층으로 넘어간다.
  const now = await floorOf();
  const calm = Object.keys(now).filter((id) => id !== "f16" && id !== "f17");
  const ground = calm.find((id) => now[id] === 1);
  const upper = calm.find((id) => now[id] > 1);
  await harness.store((s, a, b) => { s.openTerminal(a); s.openTerminal(b); }, upper, ground);
  await page.waitForTimeout(800);
  const names = await page.evaluate(async (ids) => {
    const { useAppStore } = await import("/src/renderer/store/appStore.ts");
    return ids.map((id) => useAppStore.getState().agents[id].name);
  }, [ground, upper]);
  await page.locator(".agent-tab", { hasText: names[0] }).first().click();
  await page.waitForTimeout(800);
  assert.match(await selectedTab(), tabLabel(1), "1층 캐릭터 터미널 탭 → 1층");
  await page.locator(".agent-tab", { hasText: names[1] }).first().click();
  await page.waitForTimeout(800);
  assert.match(await selectedTab(), tabLabel(now[upper]), `${now[upper]}층 캐릭터 터미널 탭 → 그 층`);
  await shot("floors-terminal-tab");
  await harness.store((s) => s.closeTerminal());

  // 사이드 목록(세션 시간): 이름을 누르면 그 캐릭터 층으로 넘어간다(터미널은 열지 않는다).
  await page.locator(".stp-name", { hasText: new RegExp(`^${names[0]}$`) }).click();
  await page.waitForTimeout(800);
  assert.match(await selectedTab(), tabLabel(1), "세션 시간 목록의 1층 캐릭터 → 1층");
  await page.locator(".stp-name", { hasText: new RegExp(`^${names[1]}$`) }).click();
  await page.waitForTimeout(800);
  assert.match(await selectedTab(), tabLabel(now[upper]), "세션 시간 목록의 위층 캐릭터 → 그 층");
  assert.equal(await page.evaluate(async () => (await import("/src/renderer/store/appStore.ts")).useAppStore.getState().activeTerminalAgentId), null, "터미널은 열지 않는다");

  // 다른 머신 층을 보는 동안: 이 머신 층 중 답 대기가 있는 탭이 강조되고, floor-pc 탭 강조는 풀린다.
  await page.getByRole("tab", { name: /^floor-pc/ }).click();
  await page.waitForTimeout(SETTLE_MS);
  const remoteView = await tabs();
  assert.ok(remoteView[3].selected && !remoteView[3].alert, "보는 머신 탭은 강조하지 않는다");
  // 알림 카드로 지운 waiter 말고 남은 답 대기 캐릭터의 층.
  const other = waiter === "f16" ? "f17" : "f16";
  const otherFloor = (await floorOf())[other];
  console.log(`  remote view: ${other}=${otherFloor}`, remoteView.map((t) => `${t.text}${t.alert ? "*" : ""}`).join(" | "));
  assert.ok(remoteView[otherFloor - 1].alert, `${other}(${otherFloor}층) 탭 강조(다른 머신을 보는 중)`);
  await shot("floors-remote");

  // 다른 머신을 보다가 이 머신 캐릭터 알림을 누르면 그 캐릭터 층으로 돌아온다.
  await page.locator(".ticker-card", { hasText: other === "f16" ? "Pia" : "Quin" }).first().click();
  await page.waitForTimeout(800);
  assert.match(await selectedTab(), tabLabel(otherFloor), "다른 머신 층에서도 알림 카드로 그 층에");
  await harness.store((s) => s.closeTerminal());
};

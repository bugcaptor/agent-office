// 층 탭: 이 머신은 저장소 타워라 17명이 모두 활성이어도 탭 하나(이 머신)이고, 붙은 머신(floor-pc) 탭이 그 뒤에
// 붙는다. 탭마다 작업·답 대기 수 배지가 있고, 보고 있지 않은 곳에 답을 기다리는 캐릭터가 있으면 그 탭이 강조된다.
// 다른 머신을 보다가 씬 밖(알림 카드)에서 이 머신 캐릭터를 고르면 이 머신(타워)으로 돌아온다.
//   npm run gui:shot -- --scenario floors --script scripts/gui-steps/floors.mjs
import assert from "node:assert/strict";

const SETTLE_MS = 9000;
const ON_DUTY = 17;

export default async ({ page, shot, harness }) => {
  const tabs = () =>
    page.getByRole("tab").evaluateAll((els) =>
      els.filter((el) => el.closest(".remote-floor-tabs")).map((el) => ({ text: el.textContent, selected: el.getAttribute("aria-selected") === "true", alert: el.classList.contains("alert") })),
    );
  const count = (text, word) => Number(text.match(new RegExp(`${word} (\\d+)`))?.[1] ?? 0);

  await page.waitForTimeout(SETTLE_MS);

  // 탭: 이 머신(작업 15 · 답 대기 2), 다음에 floor-pc(작업 2 · 답 대기 1, 보고 있지 않아 강조).
  const first = await tabs();
  assert.equal(first.length, 2, `탭 수 (${first.map((t) => t.text).join(" | ")})`);
  assert.match(first[0].text, /^이 머신/);
  assert.ok(first[0].selected, "처음엔 이 머신");
  assert.equal(count(first[0].text, "작업"), ON_DUTY - 2);
  assert.equal(count(first[0].text, "답 대기"), 2);
  assert.match(first[1].text, /^floor-pc/);
  assert.equal(count(first[1].text, "작업"), 2);
  assert.equal(count(first[1].text, "답 대기"), 1);
  assert.ok(first[1].alert, "답 대기가 있는 다른 머신 탭은 강조");
  assert.ok(!first[0].alert, "보고 있는 곳은 강조하지 않는다");
  await shot("floors-tabs");

  // 다른 머신 층을 보는 동안: 이 머신 탭이 강조되고, floor-pc 탭 강조는 풀린다.
  await page.getByRole("tab", { name: /^floor-pc/ }).click();
  await page.waitForTimeout(SETTLE_MS);
  const remoteView = await tabs();
  assert.ok(remoteView[1].selected && !remoteView[1].alert, "보는 머신 탭은 강조하지 않는다");
  assert.ok(remoteView[0].alert, "이 머신 탭 강조(다른 머신을 보는 중)");
  await shot("floors-remote");

  // 다른 머신을 보다가 이 머신 캐릭터 알림을 누르면 이 머신(타워)으로 돌아온다.
  await page.locator(".ticker-card", { hasText: "Pia" }).first().click();
  await page.waitForTimeout(800);
  assert.ok((await tabs())[0].selected, "알림 카드로 이 머신에");
  await harness.store((s) => s.closeTerminal());
};

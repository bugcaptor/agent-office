// Work queue usage wait: the queue runner itself holds the next request because the Claude 5-hour window is at 96%
// (card chip "usage wait" + resume time, the reason in the queue dialog), raising the 5-hour cut-off above 96% releases it,
// turning the usage guard off disables the cut-off fields, and the time limit / handoff fields save and clamp.
//   npm run gui:shot -- --scenario queue-usage --script scripts/gui-steps/queue-usage.mjs
import assert from "node:assert/strict";

export default async ({ page, shot }) => {
  const dialog = page.getByRole("dialog");
  const deny = page.getByRole("button", { name: /^거절$|^Deny$/ });
  if (await deny.count()) { await deny.first().click(); await page.waitForTimeout(100); }
  const root = page.locator(".work-queue-root", { hasText: "Nightly review" });
  await root.scrollIntoViewIfNeeded();
  // 실행기가 사용량을 보고 대기를 남길 때까지.
  await root.locator(".work-queue-chip.usage").first().waitFor({ timeout: 10_000 });
  assert.match(await root.innerText(), /사용량 대기|usage wait/);
  assert.match(await root.innerText(), /에 이어 감|resumes at/);
  await shot("queue-usage-card");

  await root.locator(".work-card-heading").first().click();
  await page.waitForTimeout(200);
  const usage = dialog.locator(".work-queue-usage");
  await usage.scrollIntoViewIfNeeded();
  const text = await usage.innerText();
  assert.match(text, /96%/);
  assert.match(text, /95%/);
  assert.match(text, /리셋되면 스스로 이어 갑니다|continues by itself/);
  const guard = usage.getByRole("checkbox");
  assert.ok(await guard.isChecked(), "usage guard on by default");
  const limits = usage.locator(".work-queue-usage-limits input");
  assert.equal(await limits.count(), 2, "5-hour and weekly cut-offs");
  assert.deepEqual(await limits.evaluateAll((els) => els.map((e) => e.value)), ["95", "95"]);
  await shot("queue-usage-root");

  // 5시간 한계선을 99로 올리면 96%는 넘지 않으므로 대기를 풀고 다음 요청을 보낸다(가짜 백엔드라 보내기 자체는 실패로 끝날 수 있다).
  await limits.nth(0).fill("99");
  await limits.nth(0).press("Enter");
  await page.waitForTimeout(500);
  assert.equal(await limits.nth(0).inputValue(), "99");
  assert.equal(await usage.locator(".work-send-hint").count(), 0, "wait cleared");
  assert.doesNotMatch(await dialog.locator(".work-queue h3").innerText(), /사용량 대기|usage wait/);
  await shot("queue-usage-limit");

  // 범위 밖 값은 50–100으로 자른다.
  await limits.nth(1).fill("20");
  await limits.nth(1).press("Enter");
  await page.waitForTimeout(200);
  assert.equal(await limits.nth(1).inputValue(), "50");

  // 사용량 대기를 끄면 한계선 칸도 꺼진다.
  await guard.uncheck();
  await page.waitForTimeout(300);
  assert.ok(await limits.nth(0).isDisabled(), "cut-offs disabled with the guard off");
  await shot("queue-usage-off");

  // 처리 시간 제한: 비어 있으면 없음, 인계 칸은 제한이 있어야 켜진다.
  const time = dialog.locator(".work-queue-time-limit input");
  assert.equal(await time.nth(0).inputValue(), "");
  assert.ok(await time.nth(1).isDisabled(), "handoff needs a limit");
  await time.nth(0).fill("30");
  await time.nth(0).press("Enter");
  await page.waitForTimeout(200);
  assert.equal(await time.nth(1).inputValue(), "10");
  assert.ok(!(await time.nth(1).isDisabled()));
  await time.nth(1).fill("45");
  await time.nth(1).press("Enter");
  await page.waitForTimeout(200);
  assert.equal(await time.nth(1).inputValue(), "29", "handoff clamped below the limit");
  assert.match(await dialog.locator(".work-queue").innerText(), /절반|halfway/);
  await time.nth(1).fill("5");
  await time.nth(1).press("Enter");
  await page.waitForTimeout(200);
  await shot("queue-time-limit");
  await time.nth(0).fill("");
  await time.nth(0).press("Enter");
  await page.waitForTimeout(200);
  assert.ok(await time.nth(1).isDisabled(), "limit cleared");
};

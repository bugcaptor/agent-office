// Work queue usage wait: the queue runner itself holds the next request because the Claude 5-hour window is at 96%
// (card chip "usage wait" + resume time, the reason in the queue dialog), then turning the usage guard off releases it.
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
  await shot("queue-usage-root");

  // 끄면 대기를 풀고 다음 요청을 보낸다(가짜 백엔드라 보내기 자체는 실패로 끝날 수 있다).
  await guard.uncheck();
  await page.waitForTimeout(500);
  assert.equal(await usage.locator(".work-send-hint").count(), 0, "wait cleared");
  assert.doesNotMatch(await dialog.locator(".work-queue h3").innerText(), /사용량 대기|usage wait/);
  await shot("queue-usage-off");
};

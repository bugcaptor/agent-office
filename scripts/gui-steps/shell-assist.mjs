// 셸 도우미: 설정 › 셸 도우미 탭, 하단 ›_ 단추로 여는 머신 셸 탭과 터미널 위 말 → 명령 입력줄.
//   npm run gui:shot -- --scenario working --script scripts/gui-steps/shell-assist.mjs
export default async ({ page, shot }) => {
  await page.evaluate(async () => (await window.__guiHarness.store()).getState().openModal({ kind: "settings" }));
  await page.getByRole("tab", { name: /셸 도우미|Shell helper/ }).click();
  await page.waitForTimeout(200);
  await page.getByRole("button", { name: /연결 확인|Check connection/ }).click();
  await page.waitForTimeout(200);
  await shot("shell-settings");
  await page.evaluate(async () => (await window.__guiHarness.store()).getState().closeModal());
  // 하단 ›_ 단추 → 셸 곁 탭(캐릭터 탭 뒤)이 열리고 그 탭을 본다.
  await page.locator(".machine-shell-btn").click();
  await page.locator(".shell-assist-bar input").waitFor();
  console.log(`  side tab: ${await page.locator(".agent-tab-chat.agent-tab-active .agent-tab-chat-name").textContent()}`);
  await page.locator(".shell-assist-bar input").fill("큰 파일 10개");
  await page.locator(".shell-assist-bar button").click();
  await page.waitForTimeout(300);
  console.log(`  bar msg: ${await page.locator(".shell-assist-msg").textContent()}`);
  await shot("shell-terminal-bar");
};

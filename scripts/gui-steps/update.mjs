// 앱 업데이트: 정보 창 "업데이트 확인" → 팝업(노트·받기·건너뛰기·나중에), 받기 진행률 → 설치 파일 연 뒤
// 종료 물음, "나중에" 뒤에도 하단 배지로 다시 열기, 건너뛰기로 배지 끄기.
//   npm run gui:shot -- --scenario office --script scripts/gui-steps/update.mjs
export default async ({ page, shot }) => {
  const dialog = page.locator(".update-dialog");
  const badge = page.locator(".update-badge");

  await page.locator(".about-btn").click();
  await page.getByRole("button", { name: /업데이트 확인|Check for updates/ }).click();
  await dialog.locator(".update-notes").waitFor();
  await shot("update-available");

  await dialog.getByRole("button", { name: /받기|Download/ }).click();
  await dialog.locator(".update-progress").waitFor();
  await shot("update-downloading");
  await dialog.getByRole("button", { name: /지금 종료|Quit now/ }).waitFor();
  await shot("update-opened");

  await dialog.getByRole("button", { name: /나중에|Later/ }).click();
  await badge.waitFor();
  await shot("update-badge");

  // 배지로 다시 열면 설치 파일을 연 뒤의 종료 물음이 그대로 나온다.
  await badge.click();
  await dialog.getByRole("button", { name: /지금 종료|Quit now/ }).waitFor();
  await dialog.getByRole("button", { name: /나중에|Later/ }).click();
  // 수동 확인으로 다시 보고, 건너뛰기면 배지가 사라진다.
  await page.locator(".about-btn").click();
  await page.getByRole("button", { name: /업데이트 확인|Check for updates/ }).click();
  await dialog.getByRole("button", { name: /이 버전 건너뛰기|Skip this version/ }).click();
  await badge.waitFor({ state: "detached" });

  // 설정 > 시스템 맨 아래 업데이트 영역.
  await page.locator(".settings-btn").click();
  await page.getByRole("tab", { name: /시스템|System/ }).click();
  const section = page.locator("fieldset", { has: page.locator("legend", { hasText: /^(업데이트|Updates)$/ }) });
  await section.scrollIntoViewIfNeeded();
  await shot("update-settings");
};

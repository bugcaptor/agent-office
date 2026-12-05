// 캐릭터 설정 제안 승인 카드·새 캐릭터 세션 없이 생성·"캐릭터와 설정하기" 확인 시나리오.
//   npm run gui:shot -- --scenario character-proposal --script scripts/gui-steps/character-proposal.mjs
export default async ({ page, shot, harness }) => {
  const fail = (msg) => {
    throw new Error(`character-proposal step: ${msg}`);
  };

  // 1) 오피스 화면 우측 알림 열에 대기 제안 카드 2건 표시.
  const ticker = page.locator(".cprop-ticker");
  await ticker.locator(".cprop-ticker-card").first().waitFor();
  await shot("cp-01-office-ticker");

  // 2) 터미널을 열면 활성 캐릭터(Ada) 곁 배너도 표시된다.
  await harness.store((s, id) => s.openTerminal(id), "p1");
  await page.locator(".cprop-banner").first().waitFor();
  await shot("cp-02-terminal-banner");

  // 3) 탭 우클릭 메뉴의 "캐릭터와 설정하기" 확인.
  await page.locator(".agent-tab").first().click({ button: "right" });
  const startMenuItem = page.getByRole("menuitem", { name: /캐릭터와 설정하기|Configure with character/ });
  await startMenuItem.waitFor();
  await shot("cp-03-tab-menu");
  await startMenuItem.click();
  await page.waitForTimeout(150);
  const sentCount = await page.evaluate(() => window.__guiProposals.sentChatMessages.length);
  if (sentCount !== 1) fail(`expected 1 starter message sent from tab menu, got ${sentCount}`);

  // 4) 배너의 "검토·적용" 눌러 승인 카드 열기.
  await page.locator(".cprop-banner").first().getByRole("button", { name: /검토·적용|Review/ }).click();
  const dialog = page.locator(".cprop-dialog");
  await dialog.waitFor();

  // role 필드를 카드 안에서 고치고, shell 체크를 푼다(캐릭터에는 작업 폴더 필드가 없다).
  const roleRow = dialog.locator('[data-field-key="role"]');
  await roleRow.getByRole("button", { name: /고치기|Edit/ }).click();
  await roleRow.locator('input[type="text"]').fill("Staff Rust Engineer");
  if (await dialog.locator('[data-field-key="cwd"]').count()) fail("cwd row is still shown");
  await dialog.locator('[data-field-key="shell"] input[type="checkbox"]').uncheck();
  await dialog.locator("img.cprop-thumb").first().waitFor();
  await shot("cp-04-review-self-card");
  await dialog.locator(".cprop-body").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await shot("cp-04b-review-self-images");

  // 선택 적용 -> 프로필 반영 + resolve 결과 확인.
  await dialog.getByRole("button", { name: /선택 적용|Apply selected/ }).click();
  await dialog.waitFor({ state: "detached" });

  const afterSelf = await harness.store((s) => s.agents.p1);
  if (afterSelf.role !== "Staff Rust Engineer") fail(`role not updated: ${afterSelf.role}`);
  if (afterSelf.shell !== undefined) fail(`unchecked shell was overwritten: ${afterSelf.shell}`);
  if (afterSelf.startupCommand !== undefined) fail(`startupCommand was not cleared: ${afterSelf.startupCommand}`);
  const resolves1 = await page.evaluate(() => window.__guiProposals.resolves);
  if (resolves1.length !== 1 || resolves1[0].fieldResults.role?.decision !== "edited" || resolves1[0].fieldResults.shell?.decision !== "rejected") {
    fail(`unexpected resolve results: ${JSON.stringify(resolves1)}`);
  }

  // 5) 남은 "새 캐릭터 제안(Luna)" 검토 후 적용 -> 세션 없이(탕비실) 생성 확인.
  await page.locator(".cprop-banner").first().getByRole("button", { name: /검토·적용|Review/ }).click();
  await dialog.waitFor();
  await dialog.locator("img.cprop-thumb").first().waitFor();
  await shot("cp-05-review-new-card");
  await dialog.getByRole("button", { name: /선택 적용|Apply selected/ }).click();
  await dialog.waitFor({ state: "detached" });

  const createdAgent = await harness.store((s) =>
    Object.values(s.agents).find((a) => a.name === "Luna"),
  );
  if (!createdAgent) fail("new character Luna was not created");
  const lunaSession = await harness.store((s, id) => s.sessions[id]?.status, createdAgent.id);
  if (lunaSession === "running" || lunaSession === "starting") fail("new character Luna must be created without a session");

  // 6) 프로필 편집창에 "캐릭터와 설정하기" 버튼 표시 확인.
  await harness.store((s, id) => s.openModal({ kind: "profile-edit", agentId: id }), "p1");
  await page.locator(".profile-dialog").waitFor();
  await shot("cp-06-profile-edit-button");
};

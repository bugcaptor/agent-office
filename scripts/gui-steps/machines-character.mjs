// 머신 간 캐릭터 내보내기·들여오기 확인 시나리오:
// 연동된 머신(studio-pc)에서 보낸 캐릭터가 새 캐릭터 제안(출처 머신 칩 + 번들 이미지)으로 뜨고,
// 사람이 카드로 승인하면 이 머신에 세션 없이(탕비실) 생성된다.
//   npm run gui:shot -- --scenario machines-character --script scripts/gui-steps/machines-character.mjs
export default async ({ page, shot, harness }) => {
  const fail = (msg) => {
    throw new Error(`machines-character step: ${msg}`);
  };

  // 1) 머신 연동 탭과 우측 제안 티커(studio-pc에서 보냄) 확인.
  const ticker = page.locator(".cprop-ticker");
  const card = ticker.locator(".cprop-ticker-card").first();
  await card.waitFor();
  const cardText = await card.innerText();
  if (!cardText.includes("studio-pc")) {
    fail(`expected source machine studio-pc in ticker card, got: ${cardText}`);
  }
  await shot("mc-01-ticker-from-machine");

  // 2) 티커에서 승인 카드 열기 -> 출처 머신 칩, 휴대 필드, 번들 이미지 미리보기 확인.
  await card.getByRole("button", { name: /검토·적용|Review/ }).click();
  const dialog = page.locator(".cprop-dialog");
  await dialog.waitFor();
  await dialog.locator("img.cprop-thumb").first().waitFor();
  const dialogText = await dialog.innerText();
  if (!dialogText.includes("studio-pc")) {
    fail(`expected source machine chip in dialog, got: ${dialogText}`);
  }
  // 로컬 환경 필드(cwd, startupCommand, shell)는 번들에 없으므로 행이 없어야 한다.
  for (const localKey of ["cwd", "startupCommand", "shell"]) {
    const count = await dialog.locator(`[data-field-key="${localKey}"]`).count();
    if (count !== 0) fail(`unexpected local env field ${localKey} in remote import card`);
  }
  await shot("mc-02-review-remote-card");
  await dialog.locator(".cprop-body").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await shot("mc-02b-review-remote-images");

  // 3) 승인 -> 이 머신에 세션 없이(탕비실) 새 캐릭터 생성 확인.
  await dialog.getByRole("button", { name: /선택 적용|Apply selected/ }).click();
  await dialog.waitFor({ state: "detached" });

  const created = await harness.store((s) =>
    Object.values(s.agents).find((a) => a.name === "Mina"),
  );
  if (!created) fail("imported character Mina was not created");
  const minaSession = await harness.store((s, id) => s.sessions[id]?.status, created.id);
  if (minaSession === "running" || minaSession === "starting") fail("imported character Mina must be created without a session");
  if (created.role !== "Build & Release Engineer") fail(`unexpected role: ${created.role}`);
  if (created.cwd !== undefined) fail(`unexpected cwd on imported character: ${created.cwd}`);

  const resolves = await page.evaluate(() => window.__guiProposals.resolves);
  if (resolves.length !== 1 || resolves[0].status !== "applied" || !resolves[0].createdAgentId) {
    fail(`unexpected resolve payload: ${JSON.stringify(resolves)}`);
  }

  await page.waitForTimeout(200);
  await shot("mc-03-after-approve");
};

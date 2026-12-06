// 캐릭터 묶음 내보내기·가져오기: 하단 바 ⇅로 창을 열어 한 명을 빼고 zip으로 내보내고, 가짜 zip을 골라
// 같은 이름(Bo)·잘못된 파일·읽지 못한 파일 표시를 본 뒤 새 캐릭터 둘을 들여온다.
//   npm run gui:shot -- --scenario office --script scripts/gui-steps/character-batch.mjs
export default async ({ page, shot }) => {
  const fail = (msg) => { throw new Error(`character-batch step: ${msg}`); };
  await page.getByRole("button", { name: "캐릭터 묶음 내보내기·가져오기 (zip)" }).click();
  const dialog = page.locator(".char-batch-dialog");
  await dialog.waitFor();
  await shot("character-batch-dialog");

  await dialog.getByRole("checkbox", { name: /Cy/ }).uncheck();
  await dialog.getByRole("button", { name: "zip으로 내보내기 (2명)" }).click();
  await dialog.getByText(/캐릭터 2명을 내보냈습니다/).waitFor();
  const exported = await page.evaluate(() => window.__guiCharacterZip.exported.map((e) => ({ ...e })));
  if (exported[0]?.names.join() !== "Ada.aoc.json,Bo.aoc.json") fail(`exported: ${JSON.stringify(exported)}`);

  await dialog.getByRole("button", { name: "zip 고르기…" }).click();
  await dialog.getByText("같은 이름이 이미 있음").waitFor();
  await dialog.getByText("Agent Office 캐릭터 파일이 아닙니다.").waitFor();
  await dialog.getByText(/읽지 못했습니다/).waitFor();
  await shot("character-batch-import-preview");

  await dialog.getByRole("button", { name: "2명 가져오기" }).click();
  await dialog.getByText("캐릭터 2명을 가져왔습니다.").waitFor();
  const names = await page.evaluate(async () => {
    const s = (await window.__guiHarness.store()).getState();
    return s.agentOrder.map((id) => s.agents[id].name);
  });
  if (names.join() !== "Ada,Bo,Cy,Mina,Rex") fail(`agents: ${names}`);
  await shot("character-batch-imported");
};

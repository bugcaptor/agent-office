// 캐릭터 묶음 내보내기·가져오기: 하단 바 ⇅로 창을 열어 한 명을 빼고 zip으로 내보내고, 가짜 zip을 골라
// 같은 이름(Bo)·잘못된 파일·읽지 못한 파일 표시를 본 뒤 Bo는 덮어쓰고 새 캐릭터 둘을 들여온다.
// 이어서 Ada 편집 창에서 한 개짜리 가져오기(Bo 번들)를 눌러 덮어쓰기·추가 확인을 보고 새로 추가한다.
//   npm run gui:shot -- --scenario office --script scripts/gui-steps/character-batch.mjs
export default async ({ page, shot, harness }) => {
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

  // 같은 이름은 처음엔 꺼져 있고, 켜면 줄의 선택(기본 덮어쓰기)을 따른다.
  if ((await dialog.getByRole("combobox", { name: "Bo: 같은 이름이 있을 때" }).inputValue()) !== "overwrite") fail("default choice");
  await dialog.getByRole("checkbox", { name: /Bo\.aoc\.json/ }).check();
  await dialog.getByRole("button", { name: "3명 가져오기" }).click();
  await dialog.getByText("캐릭터 3명을 가져왔습니다. 그중 1명은 같은 이름의 캐릭터를 덮어썼습니다.").waitFor();
  const roster = () => page.evaluate(async () => {
    const s = (await window.__guiHarness.store()).getState();
    return s.agentOrder.map((id) => `${s.agents[id].name}:${s.agents[id].role}`);
  });
  const names = await roster();
  if (names.join() !== "Ada:engineer,Bo:Reviewer,Cy:engineer,Mina:Designer,Rex:Ops") fail(`agents: ${names}`);
  await shot("character-batch-imported");

  // 한 개짜리 가져오기: 다른 캐릭터(Bo)와 같은 이름이면 덮어쓰기·새로 추가·취소를 묻는다.
  await dialog.getByRole("button", { name: "닫기" }).last().click();
  await harness.store((s) => s.openModal({ kind: "profile-edit", agentId: s.agentOrder[0] }));
  const edit = page.locator(".profile-dialog");
  await edit.getByRole("button", { name: "가져오기", exact: true }).click();
  const ask = edit.getByRole("group", { name: "같은 이름의 캐릭터" });
  await ask.getByText("같은 이름의 캐릭터가 이미 있습니다: Bo").waitFor();
  await shot("character-import-duplicate");
  await ask.getByRole("button", { name: "새로 추가" }).click();
  await edit.getByText("새 캐릭터로 추가했습니다: Bo").waitFor();
  const after = await roster();
  if (after.join() !== "Ada:engineer,Bo:Reviewer,Cy:engineer,Mina:Designer,Rex:Ops,Bo:Reviewer") fail(`after single: ${after}`);
};

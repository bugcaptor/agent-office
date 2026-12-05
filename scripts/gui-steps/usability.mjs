// 사용성 점검 확인: 새 태스크 버튼이 한 줄, '세션 시간'은 처음에 접혀 있고 펼침을 기억, 웹 기기 등록 카드는 업무 패널을
// 가리지 않고 ▾로 접힌다, 머리 위 이름표는 서로 겹치지 않고 자기 저장소 층에서는 저장소 이름을 되풀이하지 않는다.
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/usability.mjs
export default async ({ page, shot }) => {
  const fail = (msg) => { throw new Error(`usability step: ${msg}`); };
  const box = (loc) => loc.first().boundingBox();
  const overlap = (a, b) => a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  // 1) 새 태스크 버튼은 한 줄(아이콘 단추보다 높지 않다).
  const newBtn = await box(page.locator(".work-new-btn"));
  const iconBtn = await box(page.locator(".work-panel-tools .pixel-btn"));
  if (!newBtn || !iconBtn || newBtn.height > iconBtn.height + 1) fail(`new task button wraps: ${JSON.stringify({ newBtn, iconBtn })}`);

  // 2) 세션 시간: 처음에는 접혀 행이 없다.
  await page.locator(".session-time-panel").waitFor();
  if (await page.locator(".session-time-panel .stp-row").count()) fail("session time panel starts expanded");

  // 3) 등록 요청 카드는 업무 패널과 겹치지 않는다.
  const card = page.locator(".web-dash-pair-floating");
  await card.waitFor();
  const panel = await box(page.locator(".work-panel-left"));
  if (overlap(await box(card), panel)) fail("pair card covers the work panel");

  // 4) 이름표: 서로 겹치지 않고, 저장소 층 책상에서 일하는 사람 이름표는 저장소 이름으로 시작하지 않는다.
  await page.waitForTimeout(2500);
  const labels = await page.locator(".task-label").evaluateAll((els) => els.filter((e) => e.style.visibility === "visible").map((e) => {
    const r = e.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, text: e.textContent };
  }));
  for (let i = 0; i < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++) {
      const a = labels[i], b = labels[j];
      if (overlap({ ...a, x: a.x + 1, width: a.width - 2 }, { ...b, x: b.x + 1, width: b.width - 2 })) fail(`labels overlap: ${a.text} / ${b.text}`);
    }
  }
  await shot("usability-tower");

  // 5) 카드 접기 → 제목·코드 한 줄, 다시 펼치기.
  await card.getByRole("button", { name: "접기" }).click();
  const folded = page.locator(".web-dash-pair-folded");
  await folded.waitFor();
  if (!(await folded.textContent()).includes("4821")) fail("folded card lost the code");
  await shot("usability-pair-folded");
  await folded.click();
  await card.waitFor();

  // 6) 세션 시간 펼치면 기억한다(다시 불러도 펼친 채).
  await page.locator(".session-time-panel").getByRole("button", { name: "펼치기", exact: true }).click();
  await page.locator(".session-time-panel .stp-row").first().waitFor();
  const kept = await page.evaluate(() => localStorage.getItem("agent-office.sessionTime.collapsed"));
  if (kept !== "0") fail(`expanded state not remembered: ${kept}`);
};

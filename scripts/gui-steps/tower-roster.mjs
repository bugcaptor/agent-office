// 타워 캐릭터 목록(오른쪽 아래)과 겹침 고르기: 12명이 로비에 몰린 장면에서
// - 목록에 12명이 답 대기 → 일하는 중 → 쉬는 중 순서로 얼굴과 함께 보이고,
// - 씬에서 겹친 캐릭터를 누르면 그 자리에 고르기 창이 뜨고(Esc로 닫힘), 고르면 그 캐릭터 터미널이 열리고,
// - 일하는 중 항목을 누르면 그 캐릭터 터미널이 열리고, 쉬는 캐릭터 항목을 누르면 그 캐릭터를 골라 둔 ‘저장소로 시작’ 검색이 뜨고,
// - 쉬는 캐릭터 항목을 저장소 층으로 끌어 놓으면 그 저장소·그 캐릭터로 시작 창이 뜨고,
// - 접기 단추로 목록을 접는다.
//   npm run gui:shot -- --scenario crowd --script scripts/gui-steps/tower-roster.mjs
import assert from "node:assert/strict";

export default async ({ page, shot }) => {
  const handle = (fn, arg) => page.evaluate(([src, a]) => {
    const h = document.querySelector(".tower-canvas")?.towerHandle;
    return h ? new Function("h", "a", `return (${src})(h, a)`)(h, a) : null;
  }, [fn.toString(), arg]);
  const canvasBox = async () => (await page.locator(".tower-canvas canvas[data-tower]").boundingBox());
  const settle = async (maxMs = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
      const moving = await handle((h) => {
        const info = h.debugInfo();
        return info ? Object.values(info.agents).filter((a) => a.state === "walking" || (a.state ?? "").startsWith("lift")).length : -1;
      });
      if (moving === 0) return;
      await page.waitForTimeout(200);
    }
  };
  const activeTerminal = () => page.evaluate(async () => (await window.__guiHarness.store()).getState().activeTerminalAgentId);
  const closeTerminal = () => page.evaluate(async () => (await window.__guiHarness.store()).setState({ activeTerminalAgentId: null }));

  await page.waitForTimeout(6000);
  await settle();

  // 목록: 12명, 답 대기(Hana·Ivo)가 맨 위, 쉬는 캐릭터가 맨 아래.
  const items = await page.$$eval(".tower-roster-item", (els) => els.map((e) => ({ id: e.dataset.agent, state: e.dataset.state, name: e.textContent })));
  assert.equal(items.length, 12, "목록 인원");
  const rank = { waiting: 0, working: 1, idle: 2 };
  for (let i = 1; i < items.length; i++) assert.ok(rank[items[i - 1].state] <= rank[items[i].state], `목록 순서: ${items[i - 1].name} → ${items[i].name}`);
  assert.equal(items[0].state, "waiting");
  // 얼굴이 그려졌다(빈 캔버스가 아니다).
  const painted = await page.$$eval(".tower-roster-item canvas", (cs) => cs.filter((c) => {
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
    return false;
  }).length);
  assert.equal(painted, 12, "얼굴이 그려진 항목 수");
  await shot("roster");

  // 목록 항목 hover → 초상화 카드가 목록을 덮지 않고 왼편에 여백을 두고 뜬다.
  const listBox = await page.locator(".tower-roster-list").boundingBox();
  const hoverItem = await page.locator(`.tower-roster-item[data-agent="${items[0].id}"]`).boundingBox();
  await page.mouse.move(hoverItem.x + hoverItem.width / 2, hoverItem.y + hoverItem.height / 2);
  await page.waitForTimeout(300);
  const cardBox = await page.locator(".agent-hover-card").boundingBox();
  assert.ok(cardBox, "목록 호버 카드가 떠야 한다");
  assert.ok(cardBox.x + cardBox.width <= listBox.x - 8, `호버 카드가 목록을 덮는다: cardRight=${cardBox.x + cardBox.width}, listLeft=${listBox.x}`);
  await shot("roster-hover");
  await page.mouse.move(10, 10);
  await page.waitForTimeout(100);

  // 겹침: 이웃한 두 캐릭터 사이를 훑어 그림이 실제로 겹친 점을 찾아 누른다.
  const box = await canvasBox();
  const pts = [];
  for (const it of items) {
    const p = await handle((h, id) => h.locateAgent(id), it.id);
    if (p) pts.push({ id: it.id, ...p });
  }
  const findOverlap = () => handle((h, list) => {
    for (const a of list) for (const b of list) {
      if (a.id === b.id || Math.abs(a.y - b.y) > 4 || Math.abs(a.x - b.x) > 48) continue;
      for (let t = 0; t <= 1; t += 0.05) for (let dy = -24; dy <= 24; dy += 3) {
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + dy;
        if (h.agentsAt(x, y).length > 1) return { x, y };
      }
    }
    return null;
  }, pts);
  // 숨쉬기 프레임마다 그림 끝이 1px씩 달라지니 누르기 직전에 찾는다.
  let mid = await findOverlap();
  assert.ok(mid, "그림이 겹친 자리가 없다");
  await page.mouse.click(box.x + mid.x, box.y + mid.y);
  await page.waitForTimeout(300);
  let crowd = await page.$$eval(".tower-crowd-item", (els) => els.map((e) => e.dataset.agent));
  assert.ok(crowd.length >= 2, `고르기 창 항목 ${crowd.length}`);
  assert.equal(await activeTerminal(), null, "겹친 자리를 누르면 바로 열지 않는다");
  await shot("roster-crowd");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".tower-crowd").isVisible(), false, "Esc로 닫힘");

  mid = await findOverlap();
  await page.mouse.click(box.x + mid.x, box.y + mid.y);
  await page.waitForTimeout(300);
  crowd = await page.$$eval(".tower-crowd-item", (els) => els.map((e) => e.dataset.agent));
  const chosen = crowd[crowd.length - 1];
  await page.locator(`.tower-crowd-item[data-agent="${chosen}"]`).click();
  await page.waitForTimeout(300);
  assert.equal(await activeTerminal(), chosen, "고른 캐릭터가 열린다");
  await closeTerminal();
  await page.waitForTimeout(300);

  // 목록 항목 누르기 → 그 캐릭터 터미널.
  const working = items.find((i) => i.state === "working");
  await page.locator(`.tower-roster-item[data-agent="${working.id}"]`).click();
  await page.waitForTimeout(300);
  assert.equal(await activeTerminal(), working.id, "목록에서 누른 캐릭터가 열린다");
  await closeTerminal();
  await page.waitForTimeout(300);

  // 쉬는 캐릭터 누르기 → 홈 폴더 터미널 대신 그 캐릭터를 골라 둔 저장소로 시작 검색(저장소 추가·터미널만 열기 포함).
  const idle = items.find((i) => i.state === "idle");
  await page.locator(`.tower-roster-item[data-agent="${idle.id}"]`).click();
  await page.locator(".repo-start-palette").waitFor();
  assert.equal(await activeTerminal(), null, "쉬는 캐릭터는 터미널을 바로 열지 않는다");
  assert.equal(await page.evaluate(async () => (await import("/src/renderer/repoRegistry/RepoStartPalette.tsx")).useRepoStartPalette.getState().agentId), idle.id);
  await page.locator(".repo-start-agent").waitFor();
  await page.locator(".repo-start-add").waitFor();
  await shot("roster-idle-start");
  // 저장소를 고르면 그 캐릭터를 골라 둔 시작 창.
  await page.locator(".repo-start-list li").first().dispatchEvent("mousedown");
  await page.waitForTimeout(200);
  const picked = await page.evaluate(async () => (await import("/src/renderer/workpanels/startDialogStore.ts")).useStartDialog.getState().request);
  assert.equal(picked?.agentId, idle.id, "고른 캐릭터로 시작 창");
  await page.evaluate(async () => (await import("/src/renderer/workpanels/startDialogStore.ts")).closeStartDialog(undefined));
  await page.waitForTimeout(200);

  // 쉬는 캐릭터를 저장소 층(간판)으로 끌어 놓기 → 그 저장소·그 캐릭터로 시작 창.
  const sign = await handle((h) => h.locateSign("r-1"));
  assert.ok(sign, "저장소 층 간판 위치");
  const from = await page.locator(`.tower-roster-item[data-agent="${idle.id}"]`).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  const to = { x: box.x + sign.x + 160, y: box.y + sign.y + 20 };
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + (to.x - from.x) * (i / 8), from.y + (to.y - from.y) * (i / 8));
  await page.waitForTimeout(150);
  await shot("roster-drag");
  await page.mouse.up();
  await page.waitForTimeout(300);
  const req = await page.evaluate(async () => {
    const { useStartDialog } = await import("/src/renderer/workpanels/startDialogStore.ts");
    const r = useStartDialog.getState().request;
    return r ? { repoId: r.repoId, agentId: r.agentId } : null;
  });
  assert.deepEqual(req, { repoId: "r-1", agentId: idle.id }, "끌어 놓은 층·캐릭터로 시작 창");
  await page.evaluate(async () => (await import("/src/renderer/workpanels/startDialogStore.ts")).closeStartDialog(undefined));
  await page.waitForTimeout(200);

  // 접기.
  await page.locator(".tower-roster-toggle").click();
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".tower-roster-list").isVisible(), false, "접힘");
  await shot("roster-collapsed");
  await page.locator(".tower-roster-toggle").click();
};

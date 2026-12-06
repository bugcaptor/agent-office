// 머신 연동 호스트: 타워 옆에 작은 건물을 세우지 않는다. 건물 고르기 탭(이 머신 · 붙은 머신 · 끊긴 머신)으로 크게 볼 건물을
// 바꾸고, 원격 캐릭터 대화 보기(입력·권한 답·세션 단추는 그 머신에 넘긴다).
//   npm run gui:shot -- --scenario machines --script scripts/gui-steps/machines.mjs
import assert from "node:assert/strict";

export default async ({ page, shot, harness }) => {
  const info = () => page.evaluate(() => document.querySelector(".tower-canvas")?.towerHandle?.debugInfo() ?? null);
  const waitFor = async (pred, what, ms = 8000) => {
    for (let t = 0; t < ms; t += 100) {
      const i = await info();
      if (i && pred(i)) return i;
      await page.waitForTimeout(100);
    }
    throw new Error(`machines step: ${what}`);
  };
  const start = await waitFor((i) => i.building === "@here", "this machine's building");
  assert.equal(start.street, undefined, "옆 건물은 그리지 않는다");
  assert.equal(start.scene, "office", "이 머신 건물은 이 머신 풍경");
  // 건물 고르기 탭은 '세션 시간' 창과 겹치지 않는다.
  const bar = await page.locator(".remote-floor-tabs").boundingBox();
  const timeline = await page.locator(".session-time-panel").first().boundingBox().catch(() => null);
  if (bar && timeline) {
    const overlap = bar.x < timeline.x + timeline.width && timeline.x < bar.x + bar.width && bar.y < timeline.y + timeline.height && timeline.y < bar.y + bar.height;
    assert.ok(!overlap, `건물 고르기 탭이 세션 시간 창과 겹친다 ${JSON.stringify({ bar, timeline })}`);
  }
  await page.waitForTimeout(300);
  await shot("machines-local");
  // 탭을 누르면 그 건물로. 배율은 그 건물의 기억한 보기(처음이면 한 번 맞춤)다.
  await page.getByRole("tab", { name: /studio-pc/ }).click();
  const moved = await waitFor((i) => i.building === "d-1a2b3c4d", "studio-pc tab opens its building");
  assert.equal(await page.locator('[role=tab][data-floor="d-1a2b3c4d"]').getAttribute("aria-selected"), "true");
  // 그 머신 등록부 층(notes·app)과 캐릭터(Ada는 app 층에서 답 대기).
  assert.equal(moved.floors, 5, "서버실·로비·회의실 + 그 머신 저장소 2층");
  // 그 머신이 고른 풍경(시나리오에서 화산)으로 그린다 — 이 머신 건물은 이 머신 풍경(사무실).
  await waitFor((i) => i.scene === "volcano", "studio-pc building uses its machine's scene (volcano)");
  await waitFor((i) => i.agents["d-1a2b3c4d:agent-a"]?.floor === "github.com/acme/app", "Ada sits on the app floor", 15000);
  await page.waitForTimeout(400);
  await shot("machines-remote");
  await page.getByRole("tab", { name: /laptop/ }).click();
  await waitFor((i) => i.building === "d-5e6f7a8b", "laptop tab opens its building");
  await page.waitForTimeout(800);
  await shot("machines-offline");
  await page.getByRole("tab", { name: /studio-pc/ }).click();
  await page.evaluate(async () => {
    const m = await import("/src/renderer/link/remoteFloors.ts");
    m.openRemoteChat("d-1a2b3c4d:agent-a");
  });
  await page.waitForSelector(".remote-chat .chat-ask .pixel-btn.primary");
  await page.waitForTimeout(400);
  await shot("machines-chat");
  // 세션이 도는 원격 캐릭터: 중단·다시 열기·이어하기·닫기. 닫기는 한 번 더 눌러야 간다.
  const session = page.locator(".remote-chat .chat-view-session");
  assert.equal(await session.locator("button").count(), 4);
  const close = session.locator("button.danger");
  await close.click();
  assert.equal(await page.evaluate(() => window.__guiHarness.remoteOps.length), 0, "첫 누름은 확인 상태");
  await close.click();
  await page.waitForTimeout(100);
  assert.deepEqual(await page.evaluate(() => window.__guiHarness.remoteOps), [{ agentId: "d-1a2b3c4d:agent-a", op: "terminate" }]);
  // 권한 요청은 캐릭터 id를 실어 답한다(백엔드가 그 머신에 넘긴다).
  await page.locator(".remote-chat .chat-ask .pixel-btn.primary").click();
  await page.waitForTimeout(100);
  const answers = await page.evaluate(() => window.__guiHarness.chatAnswers);
  assert.equal(answers.at(-1).agentId, "d-1a2b3c4d:agent-a");
  assert.equal(answers.at(-1).action, "allow");
  // 입력칸으로 보낸다.
  await page.locator(".remote-chat .chat-view-input textarea").fill("원격에서 보냄");
  await page.locator(".remote-chat .chat-view-input .pixel-btn.primary").click();
  await page.waitForTimeout(200);
  await shot("machines-chat-sent");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  // 끊긴 머신 캐릭터는 보기만(입력칸·세션 단추 없음).
  await page.getByRole("tab", { name: /laptop/ }).click();
  await page.evaluate(async () => {
    const m = await import("/src/renderer/link/remoteFloors.ts");
    m.openRemoteChat("d-5e6f7a8b:agent-c");
  });
  await page.waitForSelector(".remote-chat .chat-view");
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".remote-chat .chat-view-input").count(), 0);
  assert.equal(await page.locator(".remote-chat .chat-view-session").count(), 0);
  await shot("machines-chat-offline");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await page.getByRole("tab", { name: /이 머신|This machine/ }).click();
  await page.waitForTimeout(500);
  await shot("machines-back");
};

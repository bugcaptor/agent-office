// 캐릭터와 저장소 분리: 캐릭터를 누르면 홈 폴더에서 세션이 열리고(시작 폴더를 넘기지 않음),
// 홈 세션은 머리 위 이름표에 프로젝트 이름을 보이지 않는다. 저장소 세션(p1·p2)은 보인다.
// (업무 패널은 저장소별 묶음이라 캐릭터 머리가 없다.)
//   npm run gui:shot -- --scenario workpanels --script scripts/gui-steps/session-home.mjs
export default async ({ page, shot, harness }) => {
  const fail = (msg) => { throw new Error(`session-home step: ${msg}`); };

  // 저장소에서 되찾은 p1·p2는 이름표에 폴더 이름이 보인다.
  const projects = () => page.locator(".task-label-line1").allTextContents();
  await page.locator(".task-label-line1").first().waitFor();
  const before = (await page.locator(".task-label-line1").allTextContents()).join(" | ");
  if (!before.includes("agent-office") || !before.includes("kbm-server")) fail(`repo projects missing: ${before}`);
  const countBefore = (await projects()).length;

  // 세션이 없는 p3을 사무실에서 누른 것처럼 연다.
  await harness.call("clickAgent", "p3");
  await page.waitForFunction(async () => {
    const store = await window.__guiHarness.store();
    const s = store.getState().sessions.p3;
    return s?.status === "running" && s.home === true;
  });
  const reqs = await page.evaluate(() => window.__guiHarness.createSessionRequests);
  const p3 = reqs.filter((r) => r.agentId === "p3");
  if (p3.length !== 1 || p3[0].cwd !== undefined) fail(`p3 should open without a start folder: ${JSON.stringify(p3)}`);

  // 홈 세션은 프로젝트 이름이 없다(이름표 수가 그대로).
  await page.waitForTimeout(300);
  const after = await projects();
  if (after.length !== countBefore) fail(`home session showed a project: ${after}`);
  await harness.store((s, id) => s.openTerminal(id), "p3");
  await page.waitForTimeout(300);
  await shot("session-home");

  // 재시작: 세션 시작 폴더와 현재 폴더 중 고른다("시작 폴더로 저장"은 없다).
  await harness.store((s) => s.openModal({ kind: "confirm-restart", agentId: "p1" }));
  await page.evaluate(async () => {
    const store = await window.__guiHarness.store();
    store.setState({ taskLabels: { ...store.getState().taskLabels, p1: { sessionId: "s-wp0", cwd: "/Users/me/dev/elsewhere" } } });
  });
  await page.locator(".confirm-restart-cwd-choice").waitFor();
  if (await page.getByRole("button", { name: /시작 폴더로 설정|Set as start/ }).count()) fail("save-as-start button is still shown");
  await shot("session-home-restart");
  await page.getByRole("button", { name: /^취소$|^Cancel$/ }).click();

  // 프로필 편집에는 작업 폴더 칸이 없다.
  await harness.store((s) => s.openModal({ kind: "profile-edit", agentId: "p1" }));
  await page.locator(".profile-dialog, [role=dialog]").first().waitFor();
  if (await page.getByLabel(/^시작 폴더$|^Start folder$/).count()) fail("profile still has a start folder field");
  await shot("session-home-profile");
};

// 업무 패널 원격 보드(머신 연동 호스트): 보드 고르기로 붙은 studio-pc 보드를 보고 고치고 보내기(재시작 확인),
// 저장소별 묶기, 끊긴 laptop 보드의 읽기 전용 띠, 옛 앱 안내, 이 머신 보드로 돌아오기.
//   npm run gui:shot -- --scenario machines-work --script scripts/gui-steps/remote-board.mjs
import assert from "node:assert/strict";

const STUDIO = "d-1a2b3c4d";
const LAPTOP = "d-5e6f7a8b";

export default async ({ page, shot }) => {
  const close = async () => { await page.locator(".work-detail-dialog .work-dialog-close").click(); await page.waitForSelector(".work-detail-dialog", { state: "detached" }); };
  const ops = () => page.evaluate(() => window.__guiBoard.ops.map((o) => o.op));
  const pick = page.locator(".work-board-pick select");
  await page.waitForSelector(".work-board-pick select");
  const options = await pick.locator("option").allTextContents();
  assert.equal(options.length, 3, `보드 후보: ${options.join(" | ")}`);
  assert.ok(options.some((o) => o.startsWith("laptop") && o !== "laptop"), "끊긴 머신은 표시가 붙는다");

  // 붙은 머신 보드: 그 머신 캐릭터 묶음, 플랜 루트 아래 단계, 어디서 도는지 한 줄.
  await pick.selectOption(STUDIO);
  await page.locator(".work-card-heading strong", { hasText: "Search API: index builder" }).waitFor();
  const groups = await page.locator(".work-remote-group > summary .work-group-name strong").allTextContents();
  assert.deepEqual(groups.slice(0, 2), ["Ada", "Bo"], `묶음: ${groups.join(" | ")}`);
  assert.equal(await page.locator(".work-board-band").count(), 0);
  assert.equal(await page.locator(".work-board-note").count(), 1);
  assert.equal(await page.locator(".work-plan-root").count(), 1);
  // 이 머신 업무(받은 업무 묶음)는 보이지 않는다.
  assert.equal(await page.locator(".work-received-chip").count(), 0);
  await shot("remote-board-live");

  // 고치기: 저장하면 그 머신에 edit를 보낸다.
  await page.locator(".work-card-heading strong", { hasText: "Search API: query endpoint" }).click();
  await page.waitForSelector(".work-detail-dialog .work-view");
  await page.getByRole("dialog").getByRole("button", { name: /^(수정|Edit)$/ }).click();
  await page.waitForSelector(".work-detail-dialog .work-editor");
  await page.locator(".work-detail-dialog .work-editor input").first().fill("Search API: query endpoint v2");
  await page.locator(".work-detail-dialog .work-editor button[type=submit]").click();
  await page.locator(".work-card-heading strong", { hasText: "Search API: query endpoint v2" }).waitFor();
  assert.deepEqual((await page.evaluate(() => window.__guiBoard.ops.at(-1))).op.patch, { title: "Search API: query endpoint v2" });
  await close();

  // 보내기: 그 머신 터미널에 CLI가 돌고 있으면 재시작 확인을 받고 restart로 다시 보낸다.
  await page.locator(".work-card-heading strong", { hasText: "Search API: index builder" }).click();
  await page.locator(".work-detail-dialog .work-send-btn").click();
  await page.waitForSelector("#remote-restart-title");
  await shot("remote-board-restart");
  await page.locator(".work-delete-dialog .pixel-btn.danger").click();
  await page.waitForFunction(() => window.__guiBoard.ops.some((o) => o.op.op === "send" && o.op.restart));
  assert.deepEqual(await ops().then((list) => list.map((o) => o.op)), ["edit", "send", "send"]);

  // 예약: 그 머신에 schedule 조작을 보낸다.
  await page.locator(".work-card-heading strong", { hasText: "Nightly dependency audit" }).click();
  await page.waitForSelector(".work-detail-dialog .work-schedule");
  await shot("remote-board-schedule");
  await page.locator(".work-detail-dialog .work-schedule .pixel-btn", { hasText: /끄기|off/i }).first().click();
  await page.waitForFunction(() => window.__guiBoard.ops.some((o) => o.op.op === "schedule" && o.op.action === "disable"));
  await close();

  // 저장소별 묶기: 업무 repoRef(acme/app) → 담당 캐릭터 저장소(Ada는 acme/app) → 저장소 없음.
  await page.locator(".work-group-seg button").nth(1).click();
  await page.waitForTimeout(150);
  const repoGroups = await page.locator(".work-remote-group > summary .work-group-name strong").allTextContents();
  assert.equal(repoGroups[0], "acme/app", `저장소 묶음: ${repoGroups.join(" | ")}`);
  assert.equal(repoGroups.length, 2, "acme/app · 저장소 없음");
  assert.equal(await page.locator(".work-remote-group .work-group-memo").count(), 1, "원격 저장소 묶음에 메모 단추");
  await shot("remote-board-repo");
  await page.locator(".work-group-seg button").nth(0).click();

  // 끊긴 머신: 마지막 사본을 읽기 전용 띠와 함께, 새 업무·편집은 막는다.
  await pick.selectOption(LAPTOP);
  await page.waitForSelector(".work-board-band.ro");
  assert.ok(await page.locator(".work-panel .work-new-btn").isDisabled());
  await page.locator(".work-card-heading strong", { hasText: "Write release notes" }).click();
  await page.waitForSelector(".work-detail-dialog .work-view");
  assert.ok(await page.locator(".work-detail-dialog .work-edit-btn").isDisabled(), "끊긴 머신 업무는 수정을 열 수 없다");
  assert.ok(await page.locator(".work-detail-dialog .work-send-btn").isDisabled());
  await shot("remote-board-offline");
  await close();

  // 옛 앱: 업데이트 안내만.
  await page.evaluate((id) => window.__guiBoard.unsupported(id), STUDIO);
  await pick.selectOption(STUDIO);
  await page.waitForSelector(".work-board-band.old");
  await shot("remote-board-old");

  // 이 머신 보드로 돌아오면 이 머신 업무가 그대로 보이고 고른 보드는 기억한다.
  await pick.selectOption("");
  await page.waitForSelector(".work-received-chip");
  assert.equal(await page.evaluate(() => localStorage.getItem("agent-office.work-board.v1")), null);

  // 이 머신 보드 저장소별 묶기: 캐릭터 작업 폴더의 저장소(repo_memo_repo_of)·원격 담당 캐릭터 저장소로 묶는다.
  await page.locator(".work-group-seg button").nth(1).click();
  await page.waitForSelector(".work-repo-group");
  const local = await page.locator(".work-repo-group > summary .work-group-name strong").allTextContents();
  assert.ok(local.includes("acme/app"), `이 머신 저장소 묶음: ${local.join(" | ")}`);
  await shot("remote-board-local-repo");
  await page.locator(".work-group-seg button").nth(0).click();
};

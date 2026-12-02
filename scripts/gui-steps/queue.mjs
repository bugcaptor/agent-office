// Work queue: root cards with state chips, requests nested under the root (requester, try n of 3, result),
// the root dialog (running request, waiting/failed lists, retry-limit rejections, turn off), a failed request with
// the failure reason and the worker's report, a detached done request, a queue that can't send, and "make work queue".
//   npm run gui:shot -- --scenario queue --script scripts/gui-steps/queue.mjs
import assert from "node:assert/strict";

export default async ({ page, shot }) => {
  const dialog = page.getByRole("dialog");
  const close = () => dialog.getByRole("button", { name: /닫기|접기|Close|Collapse/ }).first().click();
  const open = async (title, scope = page) => {
    await scope.locator(".work-card-heading", { hasText: title }).first().click();
    await page.waitForTimeout(200);
  };
  // 업무 목록을 가리는 웹 기기 등록 카드를 내린다.
  const deny = page.getByRole("button", { name: /^거절$|^Deny$/ });
  if (await deny.count()) { await deny.first().click(); await page.waitForTimeout(100); }
  // 목록: 큐 루트 칩과 루트 아래 요청.
  const root = page.locator(".work-queue-root", { hasText: "Docs site updates" });
  await root.scrollIntoViewIfNeeded();
  assert.match(await root.innerText(), /처리 중|Running/);
  const members = page.locator(".work-plan", { has: root }).locator(".work-plan-members .work-card");
  assert.equal(await members.count(), 5, "q3, q2, q7, q4, q6 under the root");
  await shot("queue-list");

  // 루트 상세: 상태·목록·거절·끄기.
  await open("Docs site updates");
  const section = dialog.locator(".work-queue");
  await section.scrollIntoViewIfNeeded();
  assert.match(await section.innerText(), /Add work queue screenshots/);
  assert.ok(await section.getByRole("button", { name: /끄기|Turn off/ }).isVisible());
  await section.locator("details", { hasText: /최근 실패|Recent failures/ }).locator("summary").click();
  await shot("queue-root");
  await section.getByRole("button", { name: /^확인$|Mark as seen/ }).click();
  await page.waitForTimeout(100);
  assert.equal(await section.locator(".work-blocked", { hasText: /새 거절|new/ }).count(), 0, "rejections marked seen");
  await close();

  // 실패한 요청: 이유·작업자 보고.
  await open("Document the --queue flag", page.locator(".work-plan-members"));
  const req = dialog.locator(".work-queue");
  await req.scrollIntoViewIfNeeded();
  assert.match(await req.innerText(), /실패|Failed/);
  await shot("queue-failed-request");
  await close();

  // 완료돼 떨어져 나간 요청: Cy 묶음의 완료 목록.
  const cy = page.locator(".work-agent-group", { has: root });
  await cy.locator(".work-done-group > summary").click();
  const detached = cy.locator(".work-done-group .work-card", { hasText: "Update the guide for hot-desking" });
  assert.ok(await detached.isVisible(), "detached request in the done list");
  await detached.scrollIntoViewIfNeeded();
  await shot("queue-detached");
  await open("Update the guide for hot-desking", cy.locator(".work-done-group"));
  await dialog.locator(".work-queue-report > summary").click();
  await dialog.locator(".work-queue").scrollIntoViewIfNeeded();
  await shot("queue-done-request");
  await close();

  // 담당 없는 큐: 보내지 못하는 이유.
  await open("Release notes queue");
  const blocked = dialog.locator(".work-queue .work-send-hint");
  assert.match(await blocked.innerText(), /담당 캐릭터|assignee/);
  await dialog.locator(".work-queue").scrollIntoViewIfNeeded();
  await shot("queue-blocked");
  await close();

  // 꺼진 큐: 켜기·해제. 일반 업무: 큐로 만들기.
  await open("Translation queue");
  await dialog.locator(".work-queue").scrollIntoViewIfNeeded();
  assert.ok(await dialog.locator(".work-queue").getByRole("button", { name: /켜기|Turn on/ }).isVisible());
  await shot("queue-off");
  await close();
  await open("Show project in work panel");
  await dialog.locator(".work-queue").scrollIntoViewIfNeeded();
  await shot("queue-make");
  await dialog.locator(".work-queue").getByRole("button", { name: /작업 큐로 만들기|Make work queue/ }).click();
  await page.waitForTimeout(100);
  assert.ok(await dialog.locator(".work-queue").getByRole("button", { name: /켜기|Turn on/ }).isVisible(), "made queue starts off");
};

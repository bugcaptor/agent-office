// Work queue: root cards with state chips, requests nested under the root (requester, try n of 3, result),
// the root dialog (running request, waiting/failed lists, retry-limit rejections, turn off), a failed request with
// the failure reason and the worker's report, a detached done request, a queue that can't send, and "make work queue".
// Triggers: the root card chip, the trigger area (state, script, test run, run now, recent runs), turning on an
// agent-registered trigger through the confirmation (paused while its queue is off), editing it back to off, and
// a request made by a trigger.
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
  assert.equal(await members.count(), 6, "q3, q2, q11, q7, q4, q6 under the root");
  assert.match(await root.innerText(), /트리거 · 켜짐|Trigger · On/);
  assert.match(await members.filter({ hasText: "Reflect notice: 2.1 release" }).innerText(), /트리거 · Docs site updates|Trigger · Docs site updates/);
  await shot("queue-list");

  // 루트 상세: 상태·목록·거절·끄기.
  await open("Docs site updates");
  const section = dialog.locator(".work-queue");
  await section.scrollIntoViewIfNeeded();
  assert.match(await section.innerText(), /Add work queue screenshots/);
  const queueActions = section.locator(":scope > .work-dialog-actions");
  assert.ok(await queueActions.getByRole("button", { name: /끄기|Turn off/ }).isVisible());
  await section.locator("details", { hasText: /최근 실패|Recent failures/ }).locator("summary").click();
  await shot("queue-root");
  await section.getByRole("button", { name: /^확인$|Mark as seen/ }).click();
  await page.waitForTimeout(100);
  assert.equal(await section.locator(".work-blocked", { hasText: /새 거절|new/ }).count(), 0, "rejections marked seen");

  // 트리거: 켜진 상태·주기·최근 실행, 시험 실행, 지금 실행.
  const trig = section.locator(".work-queue-trigger");
  await trig.scrollIntoViewIfNeeded();
  const trigText = await trig.innerText();
  assert.match(trigText, /켜짐. 다음 실행|On. Next run/);
  assert.match(trigText, /30분마다|Every 30/);
  assert.match(trigText, /본 key 37개|37 seen key/);
  await trig.locator("details", { hasText: /최근 실행|Recent runs/ }).locator("summary").first().click();
  assert.match(await trig.innerText(), /성공|OK/);
  assert.match(await trig.innerText(), /만든 1 · 건너뜀 35 · 잘못된 줄 1|1 made · 35 skipped · 1 bad line/);
  assert.match(await trig.innerText(), /종료 코드 22|exit code 22/);
  await shot("queue-trigger");
  await trig.getByRole("button", { name: /^시험 실행$|^Test run$/ }).click();
  const test = trig.locator(".work-trigger-test");
  await test.waitFor();
  assert.match(await test.innerText(), /만들어질 것 1 · 이미 본 key라 건너뛸 것 2|Would make 1 · skip 2/);
  assert.match(await test.innerText(), /Reflect notice: Floor tabs/);
  await test.scrollIntoViewIfNeeded();
  await shot("queue-trigger-test");
  await test.getByRole("button", { name: /^닫기$|^Close$/ }).click();
  await trig.getByRole("button", { name: /지금 실행|Run now/ }).click();
  await trig.locator(".work-trigger-running").waitFor();
  assert.match(await trig.locator("h4").innerText(), /도는 중|Running/);
  await shot("queue-trigger-running");
  await trig.locator(".work-trigger-running").waitFor({ state: "detached", timeout: 5000 });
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
  assert.ok(await dialog.locator(".work-queue > .work-dialog-actions").getByRole("button", { name: /켜기|Turn on/ }).isVisible());
  await shot("queue-off");
  // 캐릭터가 등록한 꺼진 트리거: 확인을 거쳐 켜면 큐가 꺼져 있어 멈춤. 고치면 다시 꺼진다.
  const offTrig = dialog.locator(".work-queue-trigger");
  await offTrig.scrollIntoViewIfNeeded();
  assert.match(await offTrig.innerText(), /고친 이 Bo|changed by Bo/);
  assert.ok(await offTrig.locator(".work-trigger-script").isVisible(), "an off trigger shows its script to read");
  await offTrig.getByRole("button", { name: /^켜기$|^Turn on$/ }).click();
  const confirm = offTrig.locator(".work-trigger-confirm");
  assert.match(await confirm.innerText(), /저장소가 없어|has no repository|큐 루트 저장소|queue root's repository/);
  assert.match(await confirm.innerText(), /담당이 바뀌면|assignee changes|queue's assignee/);
  await confirm.scrollIntoViewIfNeeded();
  await shot("queue-trigger-confirm");
  await confirm.getByRole("button", { name: /읽었습니다|I've read it/ }).click();
  await offTrig.locator("h4", { hasText: /멈춤|Paused/ }).waitFor();
  await offTrig.getByRole("button", { name: /^고치기$|^Edit$/ }).click();
  const schedule = offTrig.getByRole("textbox", { name: /주기|Schedule/ });
  await schedule.fill("1m");
  await offTrig.getByRole("button", { name: /저장\(꺼진 채로\)|Save \(off\)/ }).click();
  await offTrig.getByRole("alert").filter({ hasText: /주기를 읽을 수 없습니다|Can't read the schedule/ }).waitFor();
  await schedule.fill("2h");
  await offTrig.getByRole("button", { name: /저장\(꺼진 채로\)|Save \(off\)/ }).click();
  await offTrig.locator("h4", { hasText: /꺼짐|Off/ }).waitFor();
  assert.match(await offTrig.innerText(), /2시간마다|Every 2/);
  await shot("queue-trigger-edited");
  await close();
  // 트리거 없는 큐: 만들기 단추.
  await open("Release notes queue");
  assert.ok(await dialog.locator(".work-queue-trigger").getByRole("button", { name: /트리거 만들기|Make trigger/ }).isVisible());
  await close();
  await open("Show project in work panel");
  await dialog.locator(".work-queue").scrollIntoViewIfNeeded();
  await shot("queue-make");
  await dialog.locator(".work-queue").getByRole("button", { name: /작업 큐로 만들기|Make work queue/ }).click();
  await page.waitForTimeout(100);
  assert.ok(await dialog.locator(".work-queue > .work-dialog-actions").getByRole("button", { name: /켜기|Turn on/ }).isVisible(), "made queue starts off");
};

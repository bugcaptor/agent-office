// 앱 업무 화면(저장소 분리): 업무 패널 저장소별 묶음 + ‘지금 일하는 중’ 띠, 업무 편집기 저장소 칸, 시작 창(보내기·플랜 ▶·
// 저장소로 시작), 상단 ‘저장소로 시작’ 검색, 설정 → 저장소 탭.
//   npm run gui:shot -- --scenario repos --script scripts/gui-steps/repo-start.mjs
export default async ({ page, shot, harness }) => {
  const fail = (msg) => { throw new Error(`repo-start step: ${msg}`); };
  const dialog = (name) => page.getByRole("dialog", { name });

  // 1) 업무 패널: 등록부 순서(위층 docs-site → kbm-server → agent-office) 묶음, 담당자별 토글 없음, 일하는 중 띠.
  await page.locator(".work-repo-group").first().waitFor();
  const heads = await page.locator(".work-repo-group > summary .work-group-name > strong").allTextContents();
  if (heads.slice(0, 3).join(",") !== "docs-site,kbm-server,agent-office") fail(`group order: ${heads}`);
  if (!heads.includes("저장소 없음")) fail(`no-repo group missing: ${heads}`);
  if (await page.getByRole("button", { name: "담당자별" }).count()) fail("assignee toggle is still shown");
  // p1·p2는 되찾은 세션이지만 턴이 없어 맡은 진행 중 업무가 있는 p1만 띠에 보인다.
  await page.evaluate(async () => {
    const store = await window.__guiHarness.store();
    const tt = store.getState().timeTracking;
    const base = { waitedInTurnMs: 0, totalMs: 0, workedMs: 0, waitedMs: 0, turns: 0 };
    store.setState({ timeTracking: { ...tt, p2: { ...base, ...(tt.p2 ?? {}), phase: "waiting", turnStartedAt: Date.now() - 60_000, waitingSince: Date.now() - 30_000 } } });
  });
  const strip = page.getByRole("region", { name: "지금 일하는 중" });
  await strip.waitFor();
  const rows = await strip.getByRole("button").allTextContents();
  if (rows.length !== 2 || !rows[0].includes("agent-office") || !rows[1].includes("답 대기")) fail(`working strip: ${rows}`);
  await shot("repo-panel");

  // 2) 새 업무 편집기: 저장소 칸(필수), 담당 칸 없음. kbm-server 묶음의 ＋는 그 저장소를 채운다.
  await page.getByRole("button", { name: "kbm-server에 새 태스크" }).click();
  const editor = dialog("새 태스크");
  await editor.waitFor();
  if (await editor.getByLabel("담당 캐릭터").count()) fail("assignee select is still in the editor");
  const picked = await editor.getByLabel("저장소", { exact: true }).inputValue();
  if (picked !== "r-kbm") fail(`prefilled repo: ${picked}`);
  await editor.getByLabel("본문").fill("Add a health check endpoint");
  await editor.getByLabel("브랜치").fill("health");
  await shot("repo-editor");
  await editor.getByRole("button", { name: "추가" }).click();
  await editor.waitFor({ state: "detached" });

  // 3) 보내기 → 시작 창: CLI가 열린 지난 담당보다 세션이 없는 후보를 추천하고, 다른 폴더 세션은 재시작을 안내한다.
  await harness.store((s) => s.setAgentCli("p1", "pi"));
  await page.getByText("Tidy session log filters", { exact: true }).click();
  const detail = dialog("Tidy session log filters");
  await detail.getByRole("button", { name: "보내기" }).click();
  const start = dialog("보내기: Tidy session log filters");
  await start.waitFor();
  const checked = await start.locator(".start-candidates input[type=radio]:checked").getAttribute("value");
  if (checked !== "p3") fail(`recommended pick: ${checked}`);
  await start.getByText("추천").waitFor();
  // p2(kbm-server 세션)를 고르면 다른 폴더라 재시작을 알리고, agent-office에서 일하는 p1이 같은 저장소 경고로 보인다.
  await start.locator("input[type=radio][value=p2]").check();
  await start.getByText(/지금 세션을 끝내고 agent-office에서 새로 시작/).waitFor();
  await start.getByText(/도 agent-office에서 일하는 중입니다/).waitFor();
  await shot("repo-start-send");
  await start.getByRole("button", { name: "취소" }).click();
  await detail.getByRole("button", { name: "닫기" }).first().click();

  // 4) 플랜 ▶: 진행자 고르기.
  await page.locator(".work-plan-start").first().click();
  const plan = page.getByRole("dialog", { name: /^플랜 진행자 고르기:/ });
  await plan.waitFor();
  await shot("repo-start-plan");
  await plan.getByRole("button", { name: "취소" }).click();

  // 5) 상단 ‘저장소로 시작’ 검색 → 저장소로 시작 창(첫 지시·업무로 남기기).
  await page.locator(".top-repo-start").click();
  const search = page.getByRole("dialog", { name: "저장소로 시작" });
  await search.waitFor();
  await search.getByRole("combobox").fill("docs");
  const first = await search.getByRole("option").first().textContent();
  if (!first?.startsWith("docs-site")) fail(`fuzzy top: ${first}`);
  await shot("repo-start-search");
  await page.keyboard.press("Enter");
  const repoStart = dialog("저장소로 시작: docs-site");
  await repoStart.waitFor();
  // 업무로 남기기는 처음부터 켜져 있다(지시가 없으면 고를 수 없을 뿐).
  if (!(await repoStart.getByLabel(/업무로 남기기/).isChecked())) fail("keep-as-task must default to on");
  await repoStart.getByLabel("첫 지시 (선택)").fill("Check broken links");
  if (!(await repoStart.getByLabel(/업무로 남기기/).isChecked())) fail("keep-as-task must stay on");
  await repoStart.getByRole("button", { name: /터미널만 열기 \(고른 캐릭터\)/ }).waitFor();
  await shot("repo-start-repo");
  await repoStart.getByRole("button", { name: "취소" }).click();

  // 5-1) 저장소 묶음 머리 ›_ → 캐릭터를 고르는 저장소 터미널 창(첫 지시·CLI 칸 없음).
  await page.locator(".work-repo-group").filter({ hasText: "docs-site" }).first().locator("summary").getByRole("button", { name: /터미널/ }).click();
  const term = dialog("저장소 터미널: docs-site");
  await term.waitFor();
  if (await term.getByLabel("첫 지시 (선택)").count()) fail("terminal dialog must not ask for a first prompt");
  if (!(await term.locator(".start-candidates input[type=radio]:checked").count())) fail("terminal dialog must preselect a character");
  await term.getByRole("button", { name: "터미널 열기" }).waitFor();
  await shot("repo-start-terminal");
  await term.getByRole("button", { name: "취소" }).click();

  // 6) 설정 → 저장소 탭: 위층부터, 원격 주소, 쓰는 업무 수, 빼기 경고.
  await harness.store((s) => s.openModal({ kind: "settings", initialTab: "repos" }));
  await page.locator(".repo-registry-row").first().waitFor();
  const names = await page.locator(".repo-registry-name").allTextContents();
  if (names.join(",") !== "docs-site,kbm-server,agent-office") fail(`registry order: ${names}`);
  await page.locator(".repo-registry-row").nth(2).getByRole("button", { name: "빼기" }).click();
  await page.getByText(/끝나지 않은 업무 \d+개가 이 저장소를 씁니다/).waitFor();
  await shot("repo-settings");
  await page.locator(".repo-registry-confirm").getByRole("button", { name: "취소" }).click();
  // ▲로 agent-office를 한 층 올린다.
  await page.getByRole("button", { name: "agent-office 한 층 위로" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll(".repo-registry-name")].map((n) => n.textContent).join(",") === "docs-site,agent-office,kbm-server");

  // 7) 같은 주소·이름의 클론을 경로로 구분하고, 기본값을 바꾼 뒤에도 두 곳을 따로 고른다.
  const current = await page.evaluate(async () => (await import("/src/renderer/repoRegistry/repoRegistryStore.ts")).useRepoRegistry.getState().repos);
  const original = current.find((repo) => repo.id === "r-ao");
  const clone = { ...original, id: "r-nightly", path: "/Users/me/nightly/agent-office", order: 3, alternate: true };
  await harness.call("replaceRepos", [...current, clone]);
  const nightly = page.locator(".repo-registry-row").filter({ hasText: clone.path });
  await nightly.getByRole("button", { name: "기본으로 지정" }).click();
  await nightly.getByText("이 주소의 기본 체크아웃").waitFor();
  await shot("repo-default-checkout");
  await page.locator(".settings-dialog").getByRole("button", { name: "닫기", exact: true }).click();

  await page.locator(".top-repo-start").click();
  await search.getByRole("combobox").fill("agent-office");
  const result = search.getByRole("option").filter({ hasText: clone.path });
  await result.click();
  const nightlyStart = dialog("저장소로 시작: agent-office");
  await nightlyStart.getByText(`${clone.name} · ${clone.path}`, { exact: true }).waitFor();
  await nightlyStart.getByLabel("브랜치").fill("nightly");
  await shot("repo-duplicate-start");
  await nightlyStart.getByRole("button", { name: "취소" }).click();

  // 8) 등록한 폴더가 이 머신에 없는 저장소: 검색 맨 아래에 흐리게 두고 눌러도 시작 창이 뜨지 않는다. 묶음 머리 ▶·›_도 막힌다.
  await harness.call("replaceRepos", [...current.map((repo) => (repo.id === "r-docs" ? { ...repo, folderMissing: true } : repo)), clone]);
  await page.locator(".top-repo-start").click();
  const gone = search.getByRole("option").last();
  await gone.getByText("폴더 없음").waitFor();
  if (!(await gone.textContent())?.startsWith("docs-site")) fail("missing repo must be listed last");
  await shot("repo-folder-missing");
  await gone.locator("strong").click({ force: true });
  if (!(await search.isVisible()) || await page.locator(".start-dialog").count()) fail("missing repo must not open the start dialog");
  await page.keyboard.press("Escape");
  if (await page.locator(".work-repo-group").filter({ hasText: "docs-site" }).first().locator(".work-group-start").isEnabled()) fail("group start must be disabled");

  // 9) 등록부 변경 이벤트가 없어도 설정 탭을 열면 폴더 상태를 갱신한다. 없는 폴더만 모아 확인 후 등록을 뺀다.
  await harness.call("replaceRepos", [...current.map((repo) => (repo.id === "r-kbm" ? { ...repo, folderMissing: true } : repo)), clone], false);
  await harness.store((s) => s.openModal({ kind: "settings", initialTab: "repos" }));
  const missingOnly = page.getByRole("checkbox", { name: /폴더 없는 저장소만/ });
  const missingRow = page.locator(".repo-registry-row").filter({ hasText: "kbm-server" });
  await missingRow.getByText("폴더 없음", { exact: true }).waitFor();
  if (await page.locator(".repo-registry-row .repo-folder-missing").count() !== 1) fail("only kbm-server should be missing after refresh");
  await missingOnly.check();
  if (await page.locator(".repo-registry-row").count() !== 1) fail("only missing rows should be shown");
  await missingRow.getByRole("button", { name: "빼기", exact: true }).click();
  const confirm = missingRow.getByRole("alertdialog");
  await confirm.getByText(/끝나지 않은 업무 \d+개가 이 저장소를 씁니다/).waitFor();
  await shot("repo-settings-missing-remove");
  await confirm.getByRole("button", { name: "취소" }).click();
  await missingRow.getByRole("button", { name: "빼기", exact: true }).click();
  await confirm.getByRole("button", { name: "빼기", exact: true }).click();
  await page.getByText("이 머신에 폴더가 없는 등록 저장소가 없습니다.").waitFor();
  await missingOnly.uncheck();
  await page.locator(".repo-registry-row").filter({ hasText: "docs-site" }).waitFor();
  if (await page.locator(".repo-registry-row").count() !== 3 || await missingRow.count()) fail("removal must leave only the other registered checkouts");
};

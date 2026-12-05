// 타워 카메라·멀리 보기(저장소 30개): 처음 맞춤(로비 + 일하는 층), 화면 밖 층 생략, 멀리 보기 띠(답 대기 깜박임), 띠 누르기 →
// 그 층으로 들어감·상세, 프레임 간격(성능).
//   npm run gui:shot -- --scenario tower30 --script scripts/gui-steps/tower-camera.mjs
export default async ({ page, shot }) => {
  const fail = (msg) => { throw new Error(`tower-camera step: ${msg}`); };
  const info = () => page.evaluate(() => document.querySelector(".tower-canvas")?.towerHandle?.debugInfo() ?? null);
  const call = (fn, ...a) => page.evaluate(([f, x]) => document.querySelector(".tower-canvas").towerHandle[f](...x), [fn, a]);
  /** 2초 동안 rAF 간격을 잰다(헤드리스 swiftshader라 실제 앱보다 느리다 — 두 보기의 차이를 본다). */
  const frameMs = () => page.evaluate(() => new Promise((done) => {
    const gaps = [];
    let last = performance.now();
    const t0 = last;
    const tick = (now) => {
      gaps.push(now - last);
      last = now;
      if (now - t0 < 2000) requestAnimationFrame(tick);
      else {
        gaps.sort((a, b) => a - b);
        done({ frames: gaps.length, median: Math.round(gaps[Math.floor(gaps.length / 2)] * 10) / 10, p95: Math.round(gaps[Math.floor(gaps.length * 0.95)] * 10) / 10 });
      }
    };
    requestAnimationFrame(tick);
  }));
  let at = null;
  for (let i = 0; i < 50 && !at; i++) {
    at = await page.evaluate(() => document.querySelector(".tower-canvas")?.towerHandle?.locateSign("@lobby") ?? null);
    if (!at) await page.waitForTimeout(100);
  }
  if (!at) fail("tower did not draw");
  await page.waitForTimeout(800);

  // 1) 처음 맞춤: 로비와 일하는 층(repo-03·12·27)이 다 들어가야 해서 멀리 보기거나, 가까이 보기라면 그 층들이 보인다.
  let i0 = await info();
  if (i0.floors !== 33) fail(`floors: ${i0.floors}`);
  console.log(`  fit: far=${i0.far} zoom=${i0.zoom} visible=${i0.visibleFloors.length}`);
  await shot("tower30-fit");

  // 2) 가까이 보기(배율 2)로 로비: 화면 밖 층은 그리지 않는다.
  await call("focusFloor", "@lobby");
  if ((await info()).far) await call("zoomBy", 1);
  await call("zoomBy", 1);
  await page.waitForTimeout(300);
  const near = await info();
  if (near.far) fail("still far after zoom in");
  if (near.drawnFloorChunks >= near.floors) fail(`culling: drew ${near.drawnFloorChunks}/${near.floors}`);
  const nearPerf = await frameMs();
  console.log(`  near: zoom=${near.zoom} drawn=${near.drawnFloorChunks}/${near.floors} frame median=${nearPerf.median}ms p95=${nearPerf.p95}ms (${nearPerf.frames} frames)`);
  await shot("tower30-near");

  // 3) 맨 위까지 굴리기(휠) — 지붕이 보인다.
  const box = await page.locator(".tower-canvas canvas").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -400);
  await page.waitForTimeout(200);
  const top = await info();
  if (!top.visibleFloors.includes("r30")) fail(`wheel did not reach the top: ${top.visibleFloors}`);

  // 4) 멀리 보기: 30층이 한 화면에, 답 대기(repo-27) 깜박임.
  for (let i = 0; i < 6 && !(await info()).far; i++) await call("zoomBy", -1);
  await page.waitForTimeout(300);
  const far = await info();
  if (!far.far) fail("did not reach far view");
  const farPerf = await frameMs();
  console.log(`  far: frame median=${farPerf.median}ms p95=${farPerf.p95}ms (${farPerf.frames} frames)`);
  await shot("tower30-far");
  await page.waitForTimeout(520);
  await shot("tower30-far-blink");

  // 5) 띠 누르기 → 그 층 상세 + 가까이 보기로 들어간다.
  const band = await call("locateSign", "r12");
  await page.mouse.click(box.x + band.x, box.y + band.y);
  await page.locator(".repo-detail").waitFor();
  const head = await page.locator(".repo-detail .repo-detail-head strong").textContent();
  if (head !== "repo-12") fail(`detail head: ${head}`);
  await page.waitForTimeout(300);
  const inside = await info();
  if (inside.far || !inside.visibleFloors.includes("r12")) fail(`band tap did not focus r12: ${JSON.stringify(inside.visibleFloors)}`);
  await shot("tower30-band-tap");

  // 6) 배율 단추(맞춤).
  await page.locator(".tower-zoom button[data-zoom=zoomFit]").click();
  await page.waitForTimeout(200);
  const refit = await info();
  if (refit.zoom !== i0.zoom) fail(`fit zoom ${refit.zoom} != ${i0.zoom}`);
};

// 타워 풍경 전체 점검: 풍경 10종 × 시간대 4종(낮·노을·밤·핍보이)을 처음 맞춘 보기로 찍어 한 장 그리드로 모은다.
//   - grid-<풍경>-<테마>.png: 칸 하나(캔버스만 자른 것)
//   - scene-grid.png: 행 = 풍경, 열 = 시간대. 칸은 GRID_CELL(기본 360) 폭으로 줄여 붙인다(점검용 — 그림 원본이 아니다).
// 캔버스 위 패널·카드는 숨기고 마우스는 캔버스 밖에 둔다.
//   npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower-scene-grid.mjs --dpr 1 --size 1280x900 --out /tmp/scene-grid
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";

const SCENES = ["office", "beach", "valley", "spaceship", "castle", "steppe", "cruise", "factory", "volcano", "zombie"];
const THEMES = ["daylight", "sakura", "midnight", "pipboy"];

export default async ({ page, shot }) => {
  const handle = (fn, ...a) => page.evaluate(([f, x]) => document.querySelector(".tower-canvas")?.towerHandle?.[f]?.(...x), [fn, a]);
  const store = (fn, arg) => page.evaluate(async ([f, a]) => (await window.__guiHarness.store()).getState()[f](a), [fn, arg]);
  for (let i = 0; i < 40; i++) {
    if (await handle("locateSign", "@lobby")) break;
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => {
    const canvas = document.querySelector(".tower-canvas canvas[data-tower]");
    for (const el of document.body.querySelectorAll("*")) {
      if (el !== canvas && !el.contains(canvas)) el.style.visibility = "hidden";
    }
  });
  await page.mouse.move(0, 0);
  const clip = () => page.locator(".tower-canvas canvas[data-tower]").boundingBox();

  const files = [];
  for (const scene of SCENES) {
    await store("setScene", scene);
    for (let i = 0; i < 40; i++) {
      if ((await handle("debugInfo"))?.scene === scene) break;
      await page.waitForTimeout(100);
    }
    const got = (await handle("debugInfo"))?.scene;
    if (got !== undefined && got !== scene) console.warn(`tower-scene-grid: 풍경이 ${got}로 그려짐(${scene} 기대)`);
    const row = [];
    for (const theme of THEMES) {
      await store("setTheme", theme);
      await page.waitForTimeout(300);
      await handle("fit");
      await page.waitForTimeout(200);
      const file = await shot(`grid-${scene}-${theme}`);
      await page.screenshot({ path: file, clip: await clip() });
      row.push(file);
    }
    files.push(row);
  }

  // 한 장으로 모으기.
  const cellW = Number(process.env.GRID_CELL || 360);
  const first = await loadImage(await readFile(files[0][0]));
  const cellH = Math.round((first.height / first.width) * cellW);
  const labelW = 90;
  const headH = 22;
  const gap = 4;
  const W = labelW + THEMES.length * (cellW + gap);
  const H = headH + SCENES.length * (cellH + gap);
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#1b1d22";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#e8e6e0";
  ctx.font = "14px sans-serif";
  ctx.textBaseline = "middle";
  THEMES.forEach((t, c) => ctx.fillText(t, labelW + c * (cellW + gap) + 6, headH / 2));
  for (let r = 0; r < SCENES.length; r++) {
    const y = headH + r * (cellH + gap);
    ctx.fillStyle = "#e8e6e0";
    ctx.fillText(SCENES[r], 8, y + cellH / 2);
    for (let c = 0; c < THEMES.length; c++) {
      const img = await loadImage(await readFile(files[r][c]));
      ctx.drawImage(img, labelW + c * (cellW + gap), y, cellW, cellH);
    }
  }
  const out = resolve(dirname(files[0][0]), "scene-grid.png");
  await writeFile(out, canvas.toBuffer("image/png"));
  console.log(`tower-scene-grid: ${out}`);
};

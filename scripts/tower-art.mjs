#!/usr/bin/env node
// scripts/tower-art.mjs
//
// 저장소 타워 그림 자산 만들기. 원본은 Codex 이미지 생성으로 만든 부품 시트(`assets-src/tower/raw/*.png`, 마젠타 배경)이고,
// 프롬프트는 `assets-src/tower/prompts/`에 있다(시트 다시 뽑기: `assets-src/tower/README.md`).
//
//   node scripts/tower-art.mjs boxes   — 시트마다 부품 상자를 찾아 번호를 그린 확인용 그림(assets-src/tower/out/boxes-*.png)
//   node scripts/tower-art.mjs build   — manifest.json대로 부품을 잘라 목표 크기로 다시 격자에 맞추고 공용 팔레트로 줄여
//                                        아틀라스를 만든다 → src/renderer/office/tower/art/towerAtlas.generated.ts
//
// 처리: 마젠타(#FF00FF)와 그 언저리 분홍 가장자리를 배경으로 빼고, 이어진 덩어리를 부품으로 잡는다(가까운 덩어리는 합침).
// 부품은 manifest의 목표 크기(w×h 픽셀)로 칸마다 가운데 둘레 중앙값을 뽑아 줄인다(가짜 픽셀아트 → 진짜 격자). 마지막에 모든
// 부품을 함께 k-means로 공용 팔레트(manifest `colors`, 지금 64색)에 맞춘다. 브라우저 캔버스(playwright-core + 설치된 Chrome)로 처리한다.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "assets-src/tower");
const OUT = path.join(SRC, "out");
const GEN_TS = path.join(ROOT, "src/renderer/office/tower/art/towerAtlas.generated.ts");
const mode = process.argv[2] ?? "build";

const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();

const sheets = fs.readdirSync(path.join(SRC, "raw")).filter((f) => f.endsWith(".png")).map((f) => f.replace(/\.png$/, "")).sort();
const b64 = (f) => "data:image/png;base64," + fs.readFileSync(f).toString("base64");

await page.addScriptTag({ content: `
window.loadSheet = async (url) => {
  const img = new Image(); img.src = url; await img.decode();
  const W = img.width, H = img.height;
  const c = new OffscreenCanvas(W, H); const g = c.getContext("2d"); g.drawImage(img, 0, 0);
  return { W, H, d: g.getImageData(0, 0, W, H).data };
};
// 배경: 마젠타와 그 둘레의 분홍 번짐.
window.isBg = (r, g, b) => (r > 150 && b > 150 && g < 110 && Math.abs(r - b) < 90) || (r - g > 90 && b - g > 90);
window.components = (s, minArea, mergeGap) => {
  const { W, H, d } = s; const lab = new Int32Array(W * H).fill(-1); const boxes = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (lab[i] !== -1) continue;
    const p = i * 4; if (isBg(d[p], d[p + 1], d[p + 2])) { lab[i] = -2; continue; }
    const id = boxes.length; const box = { x0: x, y0: y, x1: x, y1: y, n: 0 }; const st = [i]; lab[i] = id;
    while (st.length) { const j = st.pop(); const jx = j % W, jy = (j / W) | 0; box.n++;
      if (jx < box.x0) box.x0 = jx; if (jx > box.x1) box.x1 = jx; if (jy < box.y0) box.y0 = jy; if (jy > box.y1) box.y1 = jy;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = jx + dx, ny = jy + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const k = ny * W + nx; if (lab[k] !== -1) continue; const q = k * 4; if (isBg(d[q], d[q + 1], d[q + 2])) { lab[k] = -2; continue; } lab[k] = id; st.push(k); } }
    boxes.push(box);
  }
  let bs = boxes.filter((b) => b.n >= minArea);
  // 가까운 상자 합치기(전등 줄·밧줄처럼 끊긴 부품)
  let changed = true;
  while (changed) { changed = false;
    outer: for (let a = 0; a < bs.length; a++) for (let b = a + 1; b < bs.length; b++) { const A = bs[a], B = bs[b];
      if (A.x0 - mergeGap <= B.x1 && B.x0 - mergeGap <= A.x1 && A.y0 - mergeGap <= B.y1 && B.y0 - mergeGap <= A.y1) {
        bs[a] = { x0: Math.min(A.x0, B.x0), y0: Math.min(A.y0, B.y0), x1: Math.max(A.x1, B.x1), y1: Math.max(A.y1, B.y1), n: A.n + B.n };
        bs.splice(b, 1); changed = true; break outer; } } }
  // 읽는 순서: 줄(세로 겹침)로 묶고 줄 안에서 왼쪽부터
  bs.sort((a, b) => a.y0 - b.y0);
  const rows = []; for (const b of bs) { const r = rows.find((r) => b.y0 < r.y1 && b.y1 > r.y0); if (r) { r.items.push(b); r.y0 = Math.min(r.y0, b.y0); r.y1 = Math.max(r.y1, b.y1); } else rows.push({ y0: b.y0, y1: b.y1, items: [b] }); }
  rows.sort((a, b) => a.y0 - b.y0);
  return rows.flatMap((r) => r.items.sort((a, b) => a.x0 - b.x0));
};
window.drawBoxes = async (s, boxes) => {
  const c = new OffscreenCanvas(s.W, s.H); const g = c.getContext("2d");
  g.putImageData(new ImageData(new Uint8ClampedArray(s.d), s.W, s.H), 0, 0);
  g.lineWidth = 4; g.font = "bold 40px sans-serif";
  boxes.forEach((b, i) => { g.strokeStyle = "#00ff00"; g.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); g.fillStyle = "#000"; g.fillRect(b.x0, b.y0 - 44, 70, 44); g.fillStyle = "#0f0"; g.fillText(String(i), b.x0 + 6, b.y0 - 8); });
  const bl = await c.convertToBlob({ type: "image/png" }); const u = new Uint8Array(await bl.arrayBuffer()); let str = ""; for (const v of u) str += String.fromCharCode(v); return btoa(str);
};
// 상자 → 목표 w×h. 칸 가운데 둘레의 중앙값 색, 배경이 반을 넘으면 투명.
window.resample = (s, b, w, h, inset) => {
  const { W, d } = s; const out = new Uint8ClampedArray(w * h * 4);
  const bw = b.x1 - b.x0 + 1 - 2 * inset, bh = b.y1 - b.y0 + 1 - 2 * inset; const cx = bw / w, cy = bh / h;
  const r = Math.max(0, Math.floor(Math.min(cx, cy) * 0.3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const px = Math.floor(b.x0 + inset + (x + 0.5) * cx), py = Math.floor(b.y0 + inset + (y + 0.5) * cy);
    const R = [], G = [], B = []; let bg = 0, n = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const q = ((py + dy) * W + (px + dx)) * 4; n++;
      if (isBg(d[q], d[q + 1], d[q + 2])) { bg++; continue; } R.push(d[q]); G.push(d[q + 1]); B.push(d[q + 2]); }
    const o = (y * w + x) * 4;
    if (bg * 2 > n || !R.length) { out[o + 3] = 0; continue; }
    const med = (a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
    out[o] = med(R); out[o + 1] = med(G); out[o + 2] = med(B); out[o + 3] = 255;
  }
  return Array.from(out);
};
window.quantize = (sprites, K) => {
  const px = []; for (const s of sprites) for (let i = 0; i < s.px.length; i += 4) if (s.px[i + 3]) px.push([s.px[i], s.px[i + 1], s.px[i + 2]]);
  // k-means++ 비슷하게: 밝기 순 고르게 시작
  const sorted = [...px].sort((a, b) => (a[0] + a[1] + a[2]) - (b[0] + b[1] + b[2]));
  let cen = Array.from({ length: K }, (_, k) => sorted[Math.floor((k + 0.5) * sorted.length / K)].slice());
  for (let it = 0; it < 14; it++) {
    const sum = cen.map(() => [0, 0, 0, 0]);
    for (const p of px) { let bi = 0, bd = 1e9; for (let k = 0; k < K; k++) { const a = p[0] - cen[k][0], b = p[1] - cen[k][1], c = p[2] - cen[k][2]; const dd = 2 * a * a + 4 * b * b + 3 * c * c; if (dd < bd) { bd = dd; bi = k; } } const s = sum[bi]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; }
    cen = cen.map((c, k) => sum[k][3] ? [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]] : c);
  }
  cen = cen.map((c) => c.map(Math.round));
  for (const s of sprites) for (let i = 0; i < s.px.length; i += 4) { if (!s.px[i + 3]) continue; let bi = 0, bd = 1e9;
    for (let k = 0; k < K; k++) { const a = s.px[i] - cen[k][0], b = s.px[i + 1] - cen[k][1], c = s.px[i + 2] - cen[k][2]; const dd = 2 * a * a + 4 * b * b + 3 * c * c; if (dd < bd) { bd = dd; bi = k; } }
    s.px[i] = cen[bi][0]; s.px[i + 1] = cen[bi][1]; s.px[i + 2] = cen[bi][2]; }
  return { sprites, palette: cen };
};
window.pack = async (sprites, maxW) => {
  const order = [...sprites].sort((a, b) => b.h - a.h || b.w - a.w); let x = 0, y = 0, rowH = 0; const frames = {};
  for (const s of order) { if (x + s.w > maxW) { x = 0; y += rowH + 1; rowH = 0; } frames[s.name] = { x, y, w: s.w, h: s.h }; x += s.w + 1; rowH = Math.max(rowH, s.h); }
  const H = y + rowH; const c = new OffscreenCanvas(maxW, H); const g = c.getContext("2d");
  for (const s of sprites) { const f = frames[s.name]; g.putImageData(new ImageData(new Uint8ClampedArray(s.px), s.w, s.h), f.x, f.y); }
  const bl = await c.convertToBlob({ type: "image/png" }); const u = new Uint8Array(await bl.arrayBuffer()); let str = ""; for (const v of u) str += String.fromCharCode(v);
  return { png: btoa(str), frames, W: maxW, H };
};
` });

fs.mkdirSync(OUT, { recursive: true });
const MIN_AREA = 150;
const MERGE_GAP = 10;

if (mode === "boxes") {
  for (const sh of sheets) {
    const n = await page.evaluate(async ({ url, MIN_AREA, MERGE_GAP }) => {
      const s = await loadSheet(url); const bx = components(s, MIN_AREA, MERGE_GAP); const png = await drawBoxes(s, bx);
      return { png, boxes: bx.map((b) => [b.x0, b.y0, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1]) };
    }, { url: b64(path.join(SRC, "raw", sh + ".png")), MIN_AREA, MERGE_GAP });
    fs.writeFileSync(path.join(OUT, `boxes-${sh}.png`), Buffer.from(n.png, "base64"));
    console.log(sh, n.boxes.map((b, i) => `${i}:${b[2]}x${b[3]}`).join(" "));
  }
} else {
  const manifest = JSON.parse(fs.readFileSync(path.join(SRC, "manifest.json"), "utf8"));
  const sprites = [];
  for (const sh of sheets) {
    const items = manifest.sheets[sh];
    if (!items) continue;
    const res = await page.evaluate(async ({ url, items, MIN_AREA, MERGE_GAP }) => {
      const s = await loadSheet(url); const bx = components(s, MIN_AREA, MERGE_GAP);
      return items.map((it) => { let b = bx[it.box]; if (!b) return { name: it.name, error: "no box " + it.box };
        if (it.crop) { const [a0, b0, a1, b1] = it.crop, w0 = b.x1 - b.x0, h0 = b.y1 - b.y0; b = { x0: Math.round(b.x0 + a0 * w0), y0: Math.round(b.y0 + b0 * h0), x1: Math.round(b.x0 + a1 * w0), y1: Math.round(b.y0 + b1 * h0) }; }
        return { name: it.name, w: it.w, h: it.h, px: resample(s, b, it.w, it.h, it.inset ?? 0) }; });
    }, { url: b64(path.join(SRC, "raw", sh + ".png")), items, MIN_AREA, MERGE_GAP });
    for (const r of res) { if (r.error) throw new Error(`${sh}: ${r.name}: ${r.error}`); sprites.push(r); }
  }
  const out = await page.evaluate(async ({ sprites, K }) => { const q = quantize(sprites, K); return { ...(await pack(q.sprites, 256)), palette: q.palette }; }, { sprites, K: manifest.colors ?? 48 });
  fs.writeFileSync(path.join(OUT, "towerAtlas.png"), Buffer.from(out.png, "base64"));
  fs.mkdirSync(path.dirname(GEN_TS), { recursive: true });
  const frames = Object.fromEntries(Object.entries(out.frames).sort(([a], [b]) => (a < b ? -1 : 1)));
  fs.writeFileSync(GEN_TS, `// 생성 파일 — 직접 고치지 않는다. scripts/tower-art.mjs build 가 assets-src/tower/에서 만든다.
// 타워 그림 아틀라스(PNG data URL)와 부품 자리. 부품 이름은 assets-src/tower/manifest.json에 있다.
export const TOWER_ATLAS_SIZE = { w: ${out.W}, h: ${out.H} } as const;
export const TOWER_ATLAS_FRAMES = ${JSON.stringify(frames, null, 2)} as const;
export type TowerArtName = keyof typeof TOWER_ATLAS_FRAMES;
export const TOWER_ATLAS_PNG = "data:image/png;base64,${out.png}";
`);
  console.log(`atlas ${out.W}x${out.H}, ${sprites.length} sprites, ${out.palette.length} colors → ${path.relative(ROOT, GEN_TS)}`);
}
await browser.close();

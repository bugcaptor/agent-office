#!/usr/bin/env node
// scripts/tower-art.mjs
//
// 저장소 타워 그림 자산 만들기. 원본은 Codex 이미지 생성으로 만든 부품 시트(`assets-src/tower/raw/*.png`, 마젠타 배경)이고,
// 프롬프트는 `assets-src/tower/prompts/`에 있다(시트 다시 뽑기: `assets-src/tower/README.md`).
//
// 시트마다 두 방식(manifest `sheets.<시트>`):
//  - legacy(기본, 부품 배열): 덩어리 상자(`box` 번호)를 목표 w×h로 칸마다 가운데 둘레 중앙값을 뽑아 줄인다. 크게 그린 그림을 줄이므로
//    크기 검증은 없다. 지금 아틀라스는 모두 이 방식이다.
//  - grid(`{ "method": "grid", "items": [...] }`): 가이드 상자 크기대로 그리게 하고 가짜 픽셀 격자를 복원해 1칸 = 1픽셀로 되돌린 뒤
//    목표 크기와 맞는지 검증한다.
//
//   node scripts/tower-art.mjs guide             — grid 시트마다 레이아웃 가이드(out/guides/<시트>.png): 마젠타 바탕에
//                                                  부품 자리(목표 크기 × P image px 회색 상자)를 manifest 순서대로 놓는다
//   node scripts/tower-art.mjs prompt <시트>     — grid 시트용 Codex 프롬프트(prompts/grid/: 공통 규칙 + 부품 설명 + 상자 자리·크기)
//   node scripts/tower-art.mjs boxes             — 시트마다 찾은 부품을 그린 확인용 그림(out/boxes-*.png)
//   node scripts/tower-art.mjs build [--allow-mismatch]
//                                                — 시트마다 방식대로 부품을 뽑아 공용 팔레트로 아틀라스를 만든다 →
//                                                  art/towerAtlas.generated.ts, 리포트 out/report.txt. grid 부품이 목표 크기와
//                                                  축마다 1px 넘게 다르면 실패(옵션이면 경고)
//   node scripts/tower-art.mjs check <시트> <png>…  — 새로 뽑은 grid 시트를 부품마다 크기 검증만(쓰지 않음)
//   node scripts/tower-art.mjs compare [ref]     — ref(기본 HEAD)의 아틀라스와 지금 아틀라스를 부품마다 나란히(같은 정수 배율)
//                                                  그린 비교 그림 out/compare.png
//
// 격자 복원(grid, 직접 구현, 외부 코드 없음):
//  (a) 피치는 가이드로 아는 P(시트 크기 비례)를 쓴다. 엣지 프로파일 자기상관 추정은 리포트 참고용(단일 부품에선 2배·절반 오차가 잦다),
//  (b) 부품마다 P ±3%에서 피치·위상을 맞춰 엣지 에너지가 격자선에 가장 많이 오게 하고(상자를 목표 칸 수로 채운 격자가
//      거의 같은 점수면 그쪽),
//  (c) 칸 색은 두 단계(작은 팔레트 라벨의 가운데 가중 투표 → 이긴 라벨 원본 픽셀의 가운데 가중 평균). 아이디어 출처:
//      Retro-Diffusion/pixel-art-fixer two_stage_pack (MIT License, Copyright (c) 2026 Astropulse LLC), 코드는 옮기지 않음.
// 브라우저 캔버스(playwright-core + 설치된 Chrome)로 처리한다.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "assets-src/tower");
const OUT = path.join(SRC, "out");
const GUIDES = path.join(OUT, "guides");
const GEN_REL = "src/renderer/office/tower/art/towerAtlas.generated.ts";
const GEN_TS = path.join(ROOT, GEN_REL);
const args = process.argv.slice(2);
const mode = args[0] ?? "build";
const flag = (f) => args.includes(f);

const manifest = JSON.parse(fs.readFileSync(path.join(SRC, "manifest.json"), "utf8"));
const G = { P: 6, W: 1536, H: 1024, gap: 10, margin: 8, ...(manifest.guide ?? {}) };
// 시트 순서는 이름순(예전 raw 파일 이름순과 같게 — 팔레트·배치가 같은 결과가 나오도록)
const sheetNames = Object.keys(manifest.sheets).sort();
const entryItems = (e) => (Array.isArray(e) ? e : e.items);
const methodOf = (sh) => { const e = manifest.sheets[sh]; return Array.isArray(e) ? "legacy" : e.method ?? "legacy"; };
const gridSheets = sheetNames.filter((sh) => methodOf(sh) === "grid");
// 보충 시트(`fixSheets`, grid 전용): 큰 시트에서 계속 어긋나는 부품만 따로 모아 뽑는 작은 시트. 부품 정의는 본 시트 것을 쓴다.
const fixSheets = manifest.fixSheets ?? {};
const allItems = Object.values(manifest.sheets).flatMap(entryItems);
const itemsOf = (sh) => (manifest.sheets[sh] ? entryItems(manifest.sheets[sh]) : fixSheets[sh]?.map((n) => { const it = allItems.find((x) => x.name === n); if (!it) throw new Error(`fixSheets.${sh}: 부품 없음 ${n}`); return it; }));

// 가이드 자리: manifest 순서대로 줄을 채우고(줄 안에선 바닥 맞춤), 줄들을 가운데로, 남는 세로는 줄 사이에 나눈다. 단위는 art px.
export function guideLayout(items, g = G) {
  const cols = Math.floor(g.W / g.P), rows = Math.floor(g.H / g.P);
  const lines = [];
  let cur = null;
  for (const it of items) {
    if (!cur || cur.w + g.gap + it.w > cols - 2 * g.margin) { cur = { items: [], w: -g.gap, h: 0 }; lines.push(cur); }
    cur.items.push(it); cur.w += g.gap + it.w; cur.h = Math.max(cur.h, it.h);
  }
  const used = lines.reduce((a, l) => a + l.h, 0) + g.gap * (lines.length - 1);
  const free = rows - 2 * g.margin - used;
  if (free < 0) throw new Error(`guide: 자리가 모자람(${-free} art px 넘침)`);
  const extra = Math.min(g.gap, Math.floor(free / (lines.length + 1)));
  let y = g.margin + Math.floor((free - extra * (lines.length - 1)) / 2);
  const slots = [];
  for (const l of lines) {
    let x = Math.floor((cols - l.w) / 2);
    for (const it of l.items) { slots.push({ name: it.name, x, y: y + l.h - it.h, w: it.w, h: it.h }); x += it.w + g.gap; }
    y += l.h + g.gap + extra;
  }
  return slots;
}

if (mode === "prompt") {
  const sh = args[1];
  const items = itemsOf(sh);
  if (!items) throw new Error(`시트 없음: ${sh}`);
  if (methodOf(sh) !== "grid" && !fixSheets[sh]) throw new Error(`${sh}: grid 시트가 아님(manifest에 "method": "grid")`);
  const desc = Object.fromEntries(fs.readFileSync(path.join(SRC, "prompts/grid", sh + ".txt"), "utf8").split("\n").filter((l) => l.includes(":"))
    .map((l) => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()]));
  const slots = guideLayout(items);
  const common = fs.readFileSync(path.join(SRC, "prompts/grid/_common.txt"), "utf8")
    .replaceAll("{OUT}", `${sh}.png`).replaceAll("{P}", String(G.P)).replaceAll("{W}", String(G.W)).replaceAll("{H}", String(G.H));
  const lines = items.map((it, i) => {
    const s = slots[i]; if (!desc[it.name]) throw new Error(`prompts/${sh}.txt에 ${it.name} 설명 없음`);
    return `${i + 1}. ${desc[it.name]} — gray box ${i + 1}: top-left (${s.x * G.P}, ${s.y * G.P}), EXACTLY ${it.w * G.P}×${it.h * G.P} image px = ${it.w}×${it.h} art px${it.tile ? " (seamless tile: fill the whole box edge to edge, no outline, it must repeat)" : ""}`;
  });
  process.stdout.write(`${common.trimEnd()}\n\nObjects (box number = order in the guide, reading left to right, top to bottom):\n${lines.join("\n")}\n`);
  process.exit(0);
}

// 줄인 뒤 정리(legacy, manifest "resample": "vote"일 때): 외톨이 점(상하좌우가 다 투명) 지우기, 막힌 구멍(상하좌우가 다 불투명) 메우기,
// `sym`이면 좌우 대칭(기본 왼쪽 반을 오른쪽으로, "right"면 반대). 타일은 손대지 않는다.
function cleanup(px, w, h, it) {
  if ((manifest.resample ?? "median") !== "vote" || it.tile || it.noClean) return px;
  const a = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : px[(y * w + x) * 4 + 3]);
  const out = px.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4; const n = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
    const on = n.filter(([u, v]) => a(u, v));
    if (px[o + 3] && on.length === 0) out[o + 3] = 0;
    else if (!px[o + 3] && on.length === 4) {
      const cnt = new Map(); for (const [u, v] of on) { const q = (v * w + u) * 4; const k = px.slice(q, q + 3).join(","); cnt.set(k, (cnt.get(k) ?? 0) + 1); }
      const [k] = [...cnt].sort((p, q) => q[1] - p[1])[0]; const c = k.split(",").map(Number); out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255;
    }
  }
  if (it.sym) for (let y = 0; y < h; y++) for (let x = 0; x < w >> 1; x++) {
    const [src, dst] = it.sym === "right" ? [w - 1 - x, x] : [x, w - 1 - x];
    for (let c = 0; c < 4; c++) out[(y * w + dst) * 4 + c] = out[(y * w + src) * 4 + c];
  }
  return out;
}

const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();
const b64 = (f) => "data:image/png;base64," + fs.readFileSync(f).toString("base64");

await page.addScriptTag({ content: `
window.toB64 = async (c) => { const bl = await c.convertToBlob({ type: "image/png" }); const u = new Uint8Array(await bl.arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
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
  let changed = true;
  while (changed) { changed = false;
    outer: for (let a = 0; a < bs.length; a++) for (let b = a + 1; b < bs.length; b++) { const A = bs[a], B = bs[b];
      if (A.x0 - mergeGap <= B.x1 && B.x0 - mergeGap <= A.x1 && A.y0 - mergeGap <= B.y1 && B.y0 - mergeGap <= A.y1) {
        bs[a] = { x0: Math.min(A.x0, B.x0), y0: Math.min(A.y0, B.y0), x1: Math.max(A.x1, B.x1), y1: Math.max(A.y1, B.y1), n: A.n + B.n };
        bs.splice(b, 1); changed = true; break outer; } } }
  bs.sort((a, b) => a.y0 - b.y0);
  const rows = []; for (const b of bs) { const r = rows.find((r) => b.y0 < r.y1 && b.y1 > r.y0); if (r) { r.items.push(b); r.y0 = Math.min(r.y0, b.y0); r.y1 = Math.max(r.y1, b.y1); } else rows.push({ y0: b.y0, y1: b.y1, items: [b] }); }
  rows.sort((a, b) => a.y0 - b.y0);
  return rows.flatMap((r) => r.items.sort((a, b) => a.x0 - b.x0));
};
window.cropBox = (b, crop) => { const [a0, b0, a1, b1] = crop, w0 = b.x1 - b.x0, h0 = b.y1 - b.y0; return { x0: Math.round(b.x0 + a0 * w0), y0: Math.round(b.y0 + b0 * h0), x1: Math.round(b.x0 + a1 * w0), y1: Math.round(b.y0 + b1 * h0) }; };
// legacy: 상자 → 목표 w×h. 칸 가운데 둘레의 중앙값 색, 배경이 반을 넘으면 투명.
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
// legacy vote(manifest "resample": "vote"): 상자를 목표 w×h 칸으로 나누고, 부품 픽셀을 작은 팔레트(LABELS색)로 k-means한 라벨의
// 칸마다 가운데 가중(텐트) 투표로 이긴 라벨의 색(라벨 중심색)을 칸 색으로. 배경이 이기면 투명. 원본 피치(약 6px)와 칸 크기(10~14px)가
// 정수배가 아니라 중앙값으로 줄이면 외곽선이 한쪽만 남고 색이 섞이는데, 이렇게 하면 부품마다 평평한 몇 가지 색만 남는다.
// 외곽선처럼 어두운 라벨은 dark 배(기본 1.6) 가중해 얇은 선이 투표에서 지지 않게 한다.
window.voteResample = (s, b, w, h, inset, LABELS = 16, dark = 1.6) => {
  const { W, d } = s;
  const X0 = b.x0 + inset, Y0 = b.y0 + inset, bw = b.x1 - b.x0 + 1 - 2 * inset, bh = b.y1 - b.y0 + 1 - 2 * inset; const cx = bw / w, cy = bh / h;
  const pts = [], idx = new Int32Array(bw * bh).fill(-1);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const q = ((Y0 + y) * W + X0 + x) * 4; if (isBg(d[q], d[q + 1], d[q + 2])) continue; idx[y * bw + x] = pts.length; pts.push([d[q], d[q + 1], d[q + 2]]); }
  const out = new Array(w * h * 4).fill(0); if (!pts.length) return out;
  const dist = (p, c) => { const a = p[0] - c[0], g = p[1] - c[1], e = p[2] - c[2]; return 2 * a * a + 4 * g * g + 3 * e * e; };
  const K = Math.min(LABELS, pts.length); let cen = [pts[0].slice()]; const md = pts.map((p) => dist(p, cen[0]));
  while (cen.length < K) { let bi = 0; for (let i = 1; i < pts.length; i++) if (md[i] > md[bi]) bi = i; if (md[bi] === 0) break; cen.push(pts[bi].slice()); for (let i = 0; i < pts.length; i++) md[i] = Math.min(md[i], dist(pts[i], pts[bi])); }
  const near = (p) => { let bi = 0, bd = 1e12; for (let k = 0; k < cen.length; k++) { const dd = dist(p, cen[k]); if (dd < bd) { bd = dd; bi = k; } } return bi; };
  let lab = new Int16Array(pts.length);
  for (let it = 0; it < 12; it++) { const sum = cen.map(() => [0, 0, 0, 0]); pts.forEach((p, n) => { const l = near(p); lab[n] = l; const t = sum[l]; t[0] += p[0]; t[1] += p[1]; t[2] += p[2]; t[3]++; }); cen = cen.map((c, k) => sum[k][3] ? [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]] : c); }
  pts.forEach((p, n) => { lab[n] = near(p); });
  const bgLike = cen.map((c) => c[0] - c[1] > 45 && c[2] - c[1] > 35 && c[0] > 120 && c[2] > 100);
  const lum = cen.map((c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]); const lmax = Math.max(...lum), lmin = Math.min(...lum);
  const wLab = lum.map((l) => 1 + (dark - 1) * (lmax > lmin ? (lmax - l) / (lmax - lmin) : 0) ** 2);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const ax = i * cx, zx = (i + 1) * cx, ay = j * cy, zy = (j + 1) * cy; const mx = (ax + zx) / 2, my = (ay + zy) / 2, hx = cx / 2 + 0.5, hy = cy / 2 + 0.5;
    const votes = new Map(); let bg = 0;
    for (let y = Math.max(0, Math.floor(ay - 0.5)); y <= Math.min(bh - 1, Math.ceil(zy)); y++) for (let x = Math.max(0, Math.floor(ax - 0.5)); x <= Math.min(bw - 1, Math.ceil(zx)); x++) {
      const wt = Math.max(0, 1 - Math.abs(x + 0.5 - mx) / hx) * Math.max(0, 1 - Math.abs(y + 0.5 - my) / hy); if (wt <= 0) continue;
      const n = idx[y * bw + x]; if (n < 0 || bgLike[lab[n]]) { bg += wt; continue; } const l = lab[n]; votes.set(l, (votes.get(l) ?? 0) + wt * wLab[l]);
    }
    let win = -1, wv = 0; for (const [l, v] of votes) if (v > wv) { wv = v; win = l; }
    if (win < 0 || bg > wv * 1.15) continue;
    const o = (j * w + i) * 4; out[o] = Math.round(cen[win][0]); out[o + 1] = Math.round(cen[win][1]); out[o + 2] = Math.round(cen[win][2]); out[o + 3] = 255;
  }
  return out;
};
window.drawBoxesLegacy = async (s, boxes) => {
  const c = new OffscreenCanvas(s.W, s.H); const g = c.getContext("2d");
  g.putImageData(new ImageData(new Uint8ClampedArray(s.d), s.W, s.H), 0, 0);
  g.lineWidth = 4; g.font = "bold 40px sans-serif";
  boxes.forEach((b, i) => { g.strokeStyle = "#00ff00"; g.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); g.fillStyle = "#000"; g.fillRect(b.x0, b.y0 - 44, 70, 44); g.fillStyle = "#0f0"; g.fillText(String(i), b.x0 + 6, b.y0 - 8); });
  return toB64(c);
};
// 부품 찾기(grid): 덩어리를 가장 가까운 가이드 자리에 붙이고 자리마다 합친다. 자리가 비면 읽는 순서(덩어리 수 = 부품 수일 때)로.
window.assign = (s, slots, maxDist) => {
  const comps = components(s, 30, 3); const per = slots.map(() => null); const stray = [];
  for (const c of comps) {
    let bi = -1, bd = 1e9; const cx = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2;
    slots.forEach((r, i) => { const dx = Math.max(r.x0 - cx, 0, cx - r.x1), dy = Math.max(r.y0 - cy, 0, cy - r.y1); const dd = Math.hypot(dx, dy); if (dd < bd) { bd = dd; bi = i; } });
    if (bd > maxDist) { stray.push(c); continue; }
    const b = per[bi]; per[bi] = b ? { x0: Math.min(b.x0, c.x0), y0: Math.min(b.y0, c.y0), x1: Math.max(b.x1, c.x1), y1: Math.max(b.y1, c.y1), n: b.n + c.n } : { ...c };
  }
  if (per.every(Boolean)) return { how: "slots", boxes: per, stray: stray.length };
  const ord = components(s, 150, 10);
  if (ord.length === slots.length) return { how: "order", boxes: ord, stray: 0 };
  return { how: "fail", boxes: per, stray: stray.length, empty: per.map((b, i) => b ? -1 : i).filter((i) => i >= 0), found: ord.length };
};
window.drawBoxes = async (s, boxes, slots, names) => {
  const c = new OffscreenCanvas(s.W, s.H); const g = c.getContext("2d");
  g.putImageData(new ImageData(new Uint8ClampedArray(s.d), s.W, s.H), 0, 0);
  g.lineWidth = 2; g.font = "bold 18px sans-serif";
  slots.forEach((r) => { g.strokeStyle = "#ffff00"; g.setLineDash([6, 4]); g.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0); });
  g.setLineDash([]); g.lineWidth = 3;
  boxes.forEach((b, i) => { if (!b) return; g.strokeStyle = "#00ff00"; g.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); const t = i + " " + (names[i] ?? ""); g.fillStyle = "#000"; g.fillRect(b.x0, b.y0 - 22, g.measureText(t).width + 8, 22); g.fillStyle = "#0f0"; g.fillText(t, b.x0 + 4, b.y0 - 5); });
  return toB64(c);
};
// (a) 엣지 프로파일: 경계 x(픽셀 x-1과 x 사이)마다 색 차이 합. 둘 다 배경이면 뺀다.
window.edgeProfiles = (s, b) => {
  const { W, d } = s; const x0 = b ? b.x0 : 0, y0 = b ? b.y0 : 0, x1 = b ? b.x1 : s.W - 1, y1 = b ? b.y1 : s.H - 1;
  const ex = new Float64Array(x1 - x0 + 2), ey = new Float64Array(y1 - y0 + 2);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const p = (y * W + x) * 4; const bg = isBg(d[p], d[p + 1], d[p + 2]);
    if (x > x0) { const q = p - 4; if (!(bg && isBg(d[q], d[q + 1], d[q + 2]))) ex[x - x0] += Math.abs(d[p] - d[q]) + Math.abs(d[p + 1] - d[q + 1]) + Math.abs(d[p + 2] - d[q + 2]); }
    if (y > y0) { const q = p - W * 4; if (!(bg && isBg(d[q], d[q + 1], d[q + 2]))) ey[y - y0] += Math.abs(d[p] - d[q]) + Math.abs(d[p + 1] - d[q + 1]) + Math.abs(d[p + 2] - d[q + 2]); } }
  return { ex: Array.from(ex), ey: Array.from(ey) };
};
window.lerp = (a, t) => { const i = Math.floor(t); if (i < 0 || i + 1 >= a.length) return i >= 0 && i < a.length ? a[i] : 0; const f = t - i; return a[i] * (1 - f) + a[i + 1] * f; };
// 자기상관으로 피치: 후보 p마다 봉우리(k·p)와 골((k+½)·p)의 상관 차이 평균이 가장 큰 p. 골을 빼므로 p의 배수(골도 봉우리)나
// 절반(봉우리 사이가 골)은 점수가 낮다. 피치가 조금씩 흔들려도 되게 지연은 72까지만 본다.
window.pitchOf = (e, minP, maxP) => {
  const n = e.length; const m = e.reduce((a, v) => a + v, 0) / n; const f = e.map((v) => v - m);
  const maxLag = Math.min(72, Math.floor(n / 3)); const ac = [];
  for (let l = 0; l <= maxLag + maxP; l++) { let s = 0; for (let i = 0; i + l < n; i++) s += f[i] * f[i + l]; ac.push(s / (n - l)); }
  const a0 = ac[0] || 1; const acn = ac.map((v) => v / a0);
  let best = { p: minP, score: -1e9 };
  for (let p = minP; p <= maxP; p += 0.005) { const K = Math.max(1, Math.floor(maxLag / p)); let s = 0; for (let k = 1; k <= K; k++) s += lerp(acn, k * p) - lerp(acn, (k - 0.5) * p); if (s / K > best.score) best = { p, score: s / K }; }
  return best;
};
// (b) 부품 격자 맞추기: p0(가이드 P) 둘레 ±3%, 위상 0..p. 격자선 위 엣지 에너지 평균이 최대인 곳.
window.fitAxis = (e, p0) => {
  const n = e.length; let best = { p: p0, phi: 0, score: -1 };
  for (let p = p0 * 0.97; p <= p0 * 1.03; p += 0.005) for (let phi = 0; phi < p; phi += 0.05) {
    let s = 0, c = 0; for (let t = phi; t < n; t += p) { s += lerp(e, t); c++; }
    if (c && s / c > best.score) best = { p, phi, score: s / c };
  }
  return best;
};
// 상자 채움 후보: 그린 부품이 목표 art px 수로 상자를 채웠다면 피치 = 덩어리 폭 / 목표 칸 수, 격자는 덩어리 가장자리에서 시작.
// 그 격자의 엣지 점수가 자유 맞춤의 85% 이상이면 그쪽을 쓴다(외곽선이 가장자리 칸에 딱 들어맞음).
window.boxAxis = (e, p0, start, len, cells, free) => {
  const p = len / cells; if (Math.abs(p / p0 - 1) > 0.12) return null;
  let s = 0, c = 0; for (let k = 0; k <= cells; k++) { s += lerp(e, start + k * p); c++; }
  return s / c >= 0.85 * free.score ? { p, phi: start, score: s / c, box: true } : null;
};
// (c) 칸 색: 두 단계(구조 → 색). 아이디어 출처: Retro-Diffusion/pixel-art-fixer의 two_stage_pack
// (MIT License, Copyright (c) 2026 Astropulse LLC). 코드는 옮기지 않고 직접 구현했다.
//  1) 부품 픽셀을 작은 팔레트(LABELS색)로 k-means해 픽셀마다 라벨(배경은 -1), 칸마다 가운데 가중(텐트) 투표로 이긴 라벨.
//  2) 칸 색 = 이긴 라벨을 가진 원본 픽셀의 가운데 가중 평균. 배경 라벨이 이기면 투명.
window.recover = (s, b, fx, fy, LABELS = 24) => {
  const { W, H, d } = s;
  const cells = (b0, b1, f) => { const k0 = Math.floor((b0 - f.at) / f.p), k1 = Math.ceil((b1 + 1 - f.at) / f.p); const r = []; for (let k = k0; k < k1; k++) r.push([f.at + k * f.p, f.at + (k + 1) * f.p]); return r; };
  const cx = cells(b.x0, b.x1, fx), cy = cells(b.y0, b.y1, fy);
  const w = cx.length, h = cy.length; const px = new Array(w * h * 4).fill(0);
  const X0r = Math.max(0, Math.floor(cx[0][0])), X1r = Math.min(W - 1, Math.ceil(cx[w - 1][1])), Y0r = Math.max(0, Math.floor(cy[0][0])), Y1r = Math.min(H - 1, Math.ceil(cy[h - 1][1]));
  const RW = X1r - X0r + 1, RH = Y1r - Y0r + 1; const lab = new Int16Array(RW * RH).fill(-1);
  const fg = []; for (let y = Y0r; y <= Y1r; y++) for (let x = X0r; x <= X1r; x++) { const q = (y * W + x) * 4; if (!isBg(d[q], d[q + 1], d[q + 2])) fg.push((y - Y0r) * RW + (x - X0r)); }
  if (!fg.length) return { w: 0, h: 0, px: [] };
  const col = (i) => { const q = (((i / RW) | 0) + Y0r) * W * 4 + ((i % RW) + X0r) * 4; return [d[q], d[q + 1], d[q + 2]]; };
  const dist = (p, c) => { const a = p[0] - c[0], g = p[1] - c[1], e = p[2] - c[2]; return 2 * a * a + 4 * g * g + 3 * e * e; };
  const pts = fg.map(col); const K = Math.min(LABELS, pts.length);
  let cen = [pts[0].slice()]; const md = pts.map((p) => dist(p, cen[0]));
  while (cen.length < K) { let bi = 0; for (let i = 1; i < pts.length; i++) if (md[i] > md[bi]) bi = i; if (md[bi] === 0) break; cen.push(pts[bi].slice()); for (let i = 0; i < pts.length; i++) md[i] = Math.min(md[i], dist(pts[i], pts[bi])); }
  const near = (p) => { let bi = 0, bd = 1e12; for (let k = 0; k < cen.length; k++) { const dd = dist(p, cen[k]); if (dd < bd) { bd = dd; bi = k; } } return bi; };
  for (let it = 0; it < 10; it++) { const sum = cen.map(() => [0, 0, 0, 0]); for (const p of pts) { const s = sum[near(p)]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; } cen = cen.map((c, k) => sum[k][3] ? [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]] : c); }
  // 마젠타가 섞여 번진 라벨(분홍·보라 쪽: R·B가 G보다 크게 높음)은 배경으로 친다. 갇힌 마젠타 틈(물탱크 받침 사이 등)의 번짐이
  // isBg에 안 걸려 칸 색이 되는 것을 막는다.
  const bgLike = cen.map((c) => c[0] - c[1] > 45 && c[2] - c[1] > 35 && c[0] > 120 && c[2] > 100);
  fg.forEach((i, n) => { const l = near(pts[n]); lab[i] = bgLike[l] ? -1 : l; });
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const [ax, zx] = cx[i], [ay, zy] = cy[j]; const mx = (ax + zx) / 2, my = (ay + zy) / 2, hx = (zx - ax) / 2, hy = (zy - ay) / 2;
    const votes = new Map();
    for (let y = Math.max(Y0r, Math.floor(ay)); y <= Math.min(Y1r, Math.ceil(zy) - 1); y++) for (let x = Math.max(X0r, Math.floor(ax)); x <= Math.min(X1r, Math.ceil(zx) - 1); x++) {
      const wt = Math.max(0, 1 - Math.abs(x + 0.5 - mx) / hx) * Math.max(0, 1 - Math.abs(y + 0.5 - my) / hy); if (wt <= 0) continue;
      const l = lab[(y - Y0r) * RW + (x - X0r)]; votes.set(l, (votes.get(l) ?? 0) + wt);
    }
    let win = -1, wv = -1; for (const [l, v] of votes) if (v > wv) { wv = v; win = l; }
    if (win < 0) continue;
    const sum = [0, 0, 0]; let tw = 0;
    for (let y = Math.max(Y0r, Math.floor(ay)); y <= Math.min(Y1r, Math.ceil(zy) - 1); y++) for (let x = Math.max(X0r, Math.floor(ax)); x <= Math.min(X1r, Math.ceil(zx) - 1); x++) {
      if (lab[(y - Y0r) * RW + (x - X0r)] !== win) continue;
      const wt = Math.max(0, 1 - Math.abs(x + 0.5 - mx) / hx) * Math.max(0, 1 - Math.abs(y + 0.5 - my) / hy); if (wt <= 0) continue;
      const q = (y * W + x) * 4; sum[0] += d[q] * wt; sum[1] += d[q + 1] * wt; sum[2] += d[q + 2] * wt; tw += wt;
    }
    const o = (j * w + i) * 4; px[o] = Math.round(sum[0] / tw); px[o + 1] = Math.round(sum[1] / tw); px[o + 2] = Math.round(sum[2] / tw); px[o + 3] = 255;
  }
  let X0 = w, Y0 = h, X1 = -1, Y1 = -1;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (px[(j * w + i) * 4 + 3]) { X0 = Math.min(X0, i); X1 = Math.max(X1, i); Y0 = Math.min(Y0, j); Y1 = Math.max(Y1, j); }
  if (X1 < 0) return { w: 0, h: 0, px: [] };
  const nw = X1 - X0 + 1, nh = Y1 - Y0 + 1; const out = new Array(nw * nh * 4);
  for (let j = 0; j < nh; j++) for (let i = 0; i < nw; i++) for (let c = 0; c < 4; c++) out[(j * nw + i) * 4 + c] = px[((j + Y0) * w + i + X0) * 4 + c];
  return { w: nw, h: nh, px: out };
};
window.recoverPart = (s, b, P, tw, th) => {
  const m = Math.ceil(P.x * 1.5); const bb = { x0: Math.max(0, b.x0 - m), y0: Math.max(0, b.y0 - m), x1: Math.min(s.W - 1, b.x1 + m), y1: Math.min(s.H - 1, b.y1 + m) };
  const { ex, ey } = edgeProfiles(s, bb);
  let fx = fitAxis(ex, P.x), fy = fitAxis(ey, P.y);
  fx = boxAxis(ex, P.x, b.x0 - bb.x0, b.x1 - b.x0 + 1, tw, fx) ?? fx; fy = boxAxis(ey, P.y, b.y0 - bb.y0, b.y1 - b.y0 + 1, th, fy) ?? fy;
  fx.at = bb.x0 + fx.phi; fy.at = bb.y0 + fy.phi;
  return { ...recover(s, b, fx, fy), fit: { px: +fx.p.toFixed(3) + (fx.box ? "상자" : ""), py: +fy.p.toFixed(3) + (fy.box ? "상자" : ""), ox: +(fx.at % fx.p).toFixed(2), oy: +(fy.at % fy.p).toFixed(2) } };
};
// 공용 팔레트 legacy(기본): 밝기 순 고르게 시작점, 14회. 지금 아틀라스가 이것으로 만들어졌다.
window.quantizeLegacy = (sprites, K) => {
  const px = []; for (const s of sprites) for (let i = 0; i < s.px.length; i += 4) if (s.px[i + 3]) px.push([s.px[i], s.px[i + 1], s.px[i + 2]]);
  const keys = new Set(px.map((p) => p.join(",")));
  const sorted = [...px].sort((a, b) => (a[0] + a[1] + a[2]) - (b[0] + b[1] + b[2]));
  let cen = Array.from({ length: K }, (_, k) => sorted[Math.floor((k + 0.5) * sorted.length / K)].slice());
  for (let it = 0; it < 14; it++) {
    const sum = cen.map(() => [0, 0, 0, 0]);
    for (const p of px) { let bi = 0, bd = 1e9; for (let k = 0; k < K; k++) { const a = p[0] - cen[k][0], b = p[1] - cen[k][1], c = p[2] - cen[k][2]; const dd = 2 * a * a + 4 * b * b + 3 * c * c; if (dd < bd) { bd = dd; bi = k; } } const s = sum[bi]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; }
    cen = cen.map((c, k) => sum[k][3] ? [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]] : c);
  }
  cen = cen.map((c) => c.map(Math.round)); let maxShift = 0;
  for (const s of sprites) for (let i = 0; i < s.px.length; i += 4) { if (!s.px[i + 3]) continue; let bi = 0, bd = 1e9;
    for (let k = 0; k < K; k++) { const a = s.px[i] - cen[k][0], b = s.px[i + 1] - cen[k][1], c = s.px[i + 2] - cen[k][2]; const dd = 2 * a * a + 4 * b * b + 3 * c * c; if (dd < bd) { bd = dd; bi = k; } }
    maxShift = Math.max(maxShift, Math.abs(s.px[i] - cen[bi][0]) + Math.abs(s.px[i + 1] - cen[bi][1]) + Math.abs(s.px[i + 2] - cen[bi][2]));
    s.px[i] = cen[bi][0]; s.px[i + 1] = cen[bi][1]; s.px[i + 2] = cen[bi][2]; }
  return { sprites, palette: cen, uniq: keys.size, maxShift };
};
// 공용 팔레트 far(manifest "palette": "far"): 색 수가 K 이하면 그대로, 넘으면 가장 먼 색부터 시작점, 20회.
window.quantizeFar = (sprites, K) => {
  const px = []; for (const s of sprites) for (let i = 0; i < s.px.length; i += 4) if (s.px[i + 3]) px.push([s.px[i], s.px[i + 1], s.px[i + 2]]);
  const keys = new Set(px.map((p) => p.join(",")));
  if (keys.size <= K) return { sprites, palette: [...keys].map((k) => k.split(",").map(Number)), uniq: keys.size, maxShift: 0 };
  const dist = (p, c) => { const a = p[0] - c[0], b = p[1] - c[1], e = p[2] - c[2]; return 2 * a * a + 4 * b * b + 3 * e * e; };
  // 시작점: 가장 먼 색을 차례로(드문 외곽선 색도 자기 칸을 얻게)
  const sorted = [...px].sort((a, b) => (a[0] + a[1] + a[2]) - (b[0] + b[1] + b[2]));
  let cen = [sorted[sorted.length >> 1].slice()]; const md = px.map((p) => dist(p, cen[0]));
  while (cen.length < K) { let bi = 0; for (let i = 1; i < px.length; i++) if (md[i] > md[bi]) bi = i; cen.push(px[bi].slice()); for (let i = 0; i < px.length; i++) md[i] = Math.min(md[i], dist(px[i], px[bi])); }
  for (let it = 0; it < 20; it++) {
    const sum = cen.map(() => [0, 0, 0, 0]);
    for (const p of px) { let bi = 0, bd = 1e12; for (let k = 0; k < K; k++) { const dd = dist(p, cen[k]); if (dd < bd) { bd = dd; bi = k; } } const s = sum[bi]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; }
    cen = cen.map((c, k) => sum[k][3] ? [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]] : c);
  }
  cen = cen.map((c) => c.map(Math.round)); let maxShift = 0;
  for (const s of sprites) for (let i = 0; i < s.px.length; i += 4) { if (!s.px[i + 3]) continue; let bi = 0, bd = 1e12;
    for (let k = 0; k < K; k++) { const dd = dist([s.px[i], s.px[i + 1], s.px[i + 2]], cen[k]); if (dd < bd) { bd = dd; bi = k; } }
    maxShift = Math.max(maxShift, Math.abs(s.px[i] - cen[bi][0]) + Math.abs(s.px[i + 1] - cen[bi][1]) + Math.abs(s.px[i + 2] - cen[bi][2]));
    s.px[i] = cen[bi][0]; s.px[i + 1] = cen[bi][1]; s.px[i + 2] = cen[bi][2]; }
  return { sprites, palette: cen, uniq: keys.size, maxShift };
};
window.pack = async (sprites, maxW) => {
  const order = [...sprites].sort((a, b) => b.h - a.h || b.w - a.w); /* 같으면 넣은 순서(시트 이름순 → manifest 순) */ let x = 0, y = 0, rowH = 0; const frames = {};
  for (const s of order) { if (x + s.w > maxW) { x = 0; y += rowH + 1; rowH = 0; } frames[s.name] = { x, y, w: s.w, h: s.h }; x += s.w + 1; rowH = Math.max(rowH, s.h); }
  const H = y + rowH; const c = new OffscreenCanvas(maxW, H); const g = c.getContext("2d");
  for (const s of sprites) { const f = frames[s.name]; g.putImageData(new ImageData(new Uint8ClampedArray(s.px), s.w, s.h), f.x, f.y); }
  return { png: await toB64(c), frames, W: maxW, H };
};
window.drawGuide = async (W, H, P, slots) => {
  const c = new OffscreenCanvas(W, H); const g = c.getContext("2d");
  g.fillStyle = "#ff00ff"; g.fillRect(0, 0, W, H);
  g.fillStyle = "#808080"; for (const r of slots) g.fillRect(r.x * P, r.y * P, r.w * P, r.h * P);
  return toB64(c);
};
window.drawCompare = async (pairs, S) => {
  // 칸마다 이름, 이전(왼쪽) | 새(오른쪽), 같은 정수 배율 S. 줄 폭 MAXW에 흘려 놓는다.
  const pad = 12, lab = 18, MAXW = 1600;
  const box = pairs.map((p) => ({ w: Math.max(Math.max(p.a?.w ?? 0, p.b.w) * 2 * S + pad * 3, 220), h: Math.max(p.a?.h ?? 0, p.b.h) * S + lab + pad * 2 }));
  const pos = []; let x = 0, y = 0, rowH = 0, W = 0;
  box.forEach((b) => { if (x && x + b.w > MAXW) { x = 0; y += rowH; rowH = 0; } pos.push([x, y]); x += b.w; W = Math.max(W, x); rowH = Math.max(rowH, b.h); });
  const H = y + rowH;
  const c = new OffscreenCanvas(W, H); const g = c.getContext("2d"); g.imageSmoothingEnabled = false;
  g.fillStyle = "#3a3f4b"; g.fillRect(0, 0, W, H); g.font = "13px sans-serif";
  const put = (sp, x, y) => { const t = new OffscreenCanvas(sp.w, sp.h); t.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(sp.px), sp.w, sp.h), 0, 0); g.drawImage(t, x, y, sp.w * S, sp.h * S); };
  pairs.forEach((p, i) => { const [x, y] = pos[i];
    g.fillStyle = "#e8e8e8"; g.fillText(p.name + " " + p.b.w + "×" + p.b.h + (p.a && (p.a.w !== p.b.w || p.a.h !== p.b.h) ? " (이전 " + p.a.w + "×" + p.a.h + ")" : ""), x + pad, y + 14);
    const w0 = Math.max(p.a?.w ?? 0, p.b.w) * S;
    if (p.a) put(p.a, x + pad, y + lab + pad); put(p.b, x + pad * 2 + w0, y + lab + pad); });
  return toB64(c);
};
window.cropFrames = async (url, frames) => { const s = await loadSheet(url); const out = {}; for (const [n, f] of Object.entries(frames)) { const px = []; for (let y = f.y; y < f.y + f.h; y++) for (let x = f.x; x < f.x + f.w; x++) { const q = (y * s.W + x) * 4; px.push(s.d[q], s.d[q + 1], s.d[q + 2], s.d[q + 3]); } out[n] = { w: f.w, h: f.h, px }; } return out; };
` });

fs.mkdirSync(OUT, { recursive: true });
// legacy 덩어리 찾기: 최소 넓이, 가까운 상자 합치는 거리(image px)
const MIN_AREA = 150;
const MERGE_GAP = 10;

// 가이드 자리 → 시트 그림 좌표(생성 크기가 가이드와 다르면 비례로 늘인다)
const slotsIn = (items, W, H) => guideLayout(items).map((r) => {
  const sx = W / G.W, sy = H / G.H;
  return { x0: r.x * G.P * sx, y0: r.y * G.P * sy, x1: (r.x + r.w) * G.P * sx - 1, y1: (r.y + r.h) * G.P * sy - 1 };
});
const sizeOf = (f) => { const b = fs.readFileSync(f); return { W: b.readUInt32BE(16), H: b.readUInt32BE(20) }; };
const only = args.slice(1).filter((a) => !a.startsWith("--"));
const pick = (names) => (only.length ? names.filter((n) => only.includes(n)) : names);

async function evalSheet(sh, f) {
  const items = itemsOf(sh);
  if (!fs.existsSync(f)) throw new Error(`${path.relative(ROOT, f)} 없음`);
  const { W, H } = sizeOf(f); const slots = slotsIn(items, W, H);
  const res = await page.evaluate(async ({ url, items, slots, maxDist, known }) => {
    const s = await loadSheet(url); const a = assign(s, slots, maxDist);
    if (a.how === "fail") return { error: "부품 찾기 실패(빈 자리 " + a.empty.join(",") + ", 덩어리 " + a.found + ")" };
    const { ex, ey } = edgeProfiles(s); const auto = { x: pitchOf(ex, 3, 16).p, y: pitchOf(ey, 3, 16).p };
    return { how: a.how, stray: a.stray, P: auto, parts: items.map((it, i) => { let b = a.boxes[i];
      if (it.crop) b = cropBox(b, it.crop);
      return { name: it.name, box: [b.x1 - b.x0 + 1, b.y1 - b.y0 + 1], slot: [Math.round(slots[i].x1 - slots[i].x0 + 1), Math.round(slots[i].y1 - slots[i].y0 + 1)], ...recoverPart(s, b, known, it.w, it.h) }; }) };
  }, { url: b64(f), items, slots, maxDist: G.gap * G.P * (W / G.W), known: { x: G.P * W / G.W, y: G.P * H / G.H } });
  if (res.error) throw new Error(`${sh}: ${res.error}`);
  res.head = `(${W}x${H}, 부품 찾기 ${res.how}, 떨어진 덩어리 ${res.stray}, 가이드 피치 ${(G.P * W / G.W).toFixed(3)}, 자기상관 참고 x ${res.P.x.toFixed(3)} y ${res.P.y.toFixed(3)})`;
  return res;
}
const fitStatus = (it, r) => { const dx = r.w - it.w, dy = r.h - it.h;
  const ok = it.tile ? dx >= 0 && dx <= 1 && dy >= 0 && dy <= 1 : Math.abs(dx) <= 1 && Math.abs(dy) <= 1;
  return { ok, dx, dy, status: dx === 0 && dy === 0 ? "정확" : ok ? (it.tile ? "타일1px자름" : "1px맞춤") : "불일치" }; };

if (mode === "check") {
  // node scripts/tower-art.mjs check <시트> <png>... — 새로 뽑은 시트를 부품마다 검증만 한다(아무것도 쓰지 않음)
  const [sh, ...files] = only;
  if (methodOf(sh) !== "grid" && !fixSheets[sh]) throw new Error(`${sh}: grid 시트가 아님 — check는 grid 시트만(legacy는 크기 검증 없음)`);
  for (const f of files) {
    const res = await evalSheet(sh, path.resolve(f)); const items = itemsOf(sh);
    const st = res.parts.map((r, i) => ({ ...fitStatus(items[i], r), r, it: items[i] }));
    console.log(`${f} ${res.head}: 통과 ${st.filter((x) => x.ok).length}/${st.length}`);
    for (const x of st) console.log(`  ${x.status.padEnd(10)} ${x.it.name.padEnd(14)} ${x.r.w}x${x.r.h} → ${x.it.w}x${x.it.h}`);
  }
} else if (mode === "guide") {
  fs.mkdirSync(GUIDES, { recursive: true });
  const targets = pick([...gridSheets, ...Object.keys(fixSheets)]);
  if (!targets.length) console.log("grid 시트 없음(manifest 시트에 \"method\": \"grid\")");
  for (const sh of targets) {
    const slots = guideLayout(itemsOf(sh));
    const png = await page.evaluate(({ W, H, P, slots }) => drawGuide(W, H, P, slots), { W: G.W, H: G.H, P: G.P, slots });
    fs.writeFileSync(path.join(GUIDES, sh + ".png"), Buffer.from(png, "base64"));
    console.log(sh, `${G.W}x${G.H} P=${G.P}`, slots.map((s) => `${s.name}@${s.x},${s.y}`).join(" "));
  }
} else if (mode === "boxes") {
  for (const sh of pick(sheetNames)) {
    const items = itemsOf(sh); const f = path.join(SRC, "raw", sh + ".png"); if (!fs.existsSync(f)) continue;
    if (methodOf(sh) === "legacy") {
      const r = await page.evaluate(async ({ url, MIN_AREA, MERGE_GAP }) => {
        const s = await loadSheet(url); const bx = components(s, MIN_AREA, MERGE_GAP);
        return { png: await drawBoxesLegacy(s, bx), boxes: bx.map((b) => [b.x1 - b.x0 + 1, b.y1 - b.y0 + 1]) };
      }, { url: b64(f), MIN_AREA, MERGE_GAP });
      fs.writeFileSync(path.join(OUT, `boxes-${sh}.png`), Buffer.from(r.png, "base64"));
      console.log(sh, "legacy", r.boxes.map((b, i) => `${i}:${b[0]}x${b[1]}`).join(" "));
      continue;
    }
    const { W, H } = sizeOf(f); const slots = slotsIn(items, W, H);
    const r = await page.evaluate(async ({ url, slots, maxDist, names }) => {
      const s = await loadSheet(url); const a = assign(s, slots, maxDist); return { ...a, png: await drawBoxes(s, a.boxes, slots, names) };
    }, { url: b64(f), slots, maxDist: G.gap * G.P * (W / G.W), names: items.map((i) => i.name) });
    fs.writeFileSync(path.join(OUT, `boxes-${sh}.png`), Buffer.from(r.png, "base64"));
    console.log(sh, r.how, `stray ${r.stray}`, r.boxes.map((b, i) => b ? `${items[i].name}:${b.x1 - b.x0 + 1}x${b.y1 - b.y0 + 1}` : `${items[i].name}:-`).join(" "));
  }
} else if (mode === "build") {
  const allow = flag("--allow-mismatch");
  const sprites = [], report = [], bad = [], forced = [];
  for (const sh of sheetNames) {
    const items = itemsOf(sh);
    if (methodOf(sh) === "legacy") {
      // legacy: 크게 그린 부품을 목표 크기로 줄인다(크기 검증 없음)
      const res = await page.evaluate(async ({ url, items, MIN_AREA, MERGE_GAP, how }) => {
        const s = await loadSheet(url); const bx = components(s, MIN_AREA, MERGE_GAP);
        return items.map((it) => { let b = bx[it.box]; if (!b) return { name: it.name, error: "no box " + it.box };
          if (it.crop) b = cropBox(b, it.crop);
          return { name: it.name, w: it.w, h: it.h, box: [b.x1 - b.x0 + 1, b.y1 - b.y0 + 1], px: how === "vote" && !it.median ? voteResample(s, b, it.w, it.h, it.inset ?? 0, it.labels ?? 16, it.dark ?? 1.6) : resample(s, b, it.w, it.h, it.inset ?? 0) }; });
      }, { url: b64(path.join(SRC, "raw", sh + ".png")), items, MIN_AREA, MERGE_GAP, how: manifest.resample ?? "median" });
      report.push(`== ${sh} ← raw/${sh}.png (legacy: 상자 → 목표 크기 줄이기)`);
      for (const r of res) {
        if (r.error) throw new Error(`${sh}: ${r.name}: ${r.error}`);
        report.push(`legacy     ${r.name.padEnd(14)} 상자 ${r.box[0]}x${r.box[1]} → ${r.w}x${r.h}`);
        const it = items.find((x) => x.name === r.name);
        sprites.push({ name: r.name, w: r.w, h: r.h, px: cleanup(r.px, r.w, r.h, it) });
      }
      continue;
    }
    // 부품마다 원본 시트: 기본 raw/<시트>.png, `from`이 있으면 raw/<from>.png(같은 가이드로 다시 뽑은 시트)
    const bySrc = {};
    for (const src of new Set(items.map((it) => it.from ?? sh))) {
      // 다른 시도(<시트>-<n>)는 본 시트 가이드, 보충 시트는 제 가이드
      const res = await evalSheet(fixSheets[src] ? src : sh, path.join(SRC, "raw", src + ".png"));
      report.push(`== ${sh} ← raw/${src}.png ${res.head}`);
      bySrc[src] = res;
    }
    const res = { parts: items.map((it) => bySrc[it.from ?? sh].parts.find((r) => r.name === it.name)) };
    for (const [i, r] of res.parts.entries()) {
      const it = items[i]; let { ok, status } = fitStatus(it, r);
      // 몇 번 뽑아도 안 맞는 부품: manifest `"fit": "crop"`이면 가운데·바닥 맞춤으로 강제로 자르거나 덧댄다(픽셀은 그대로, 가장자리만 잃음)
      if (!ok && it.fit === "crop") { ok = true; status = "강제자름"; forced.push(`${sh}/${it.name} ${r.w}x${r.h}(목표 ${it.w}x${it.h})`); }
      const scale = `${(r.box[0] / r.slot[0]).toFixed(2)}x${(r.box[1] / r.slot[1]).toFixed(2)}`;
      report.push(`${status.padEnd(10)} ${it.name.padEnd(14)} 복원 ${r.w}x${r.h} → 목표 ${it.w}x${it.h}  (그린 크기/자리 ${scale}, 피치 ${r.fit.px}/${r.fit.py}, 위상 ${r.fit.ox}/${r.fit.oy})`);
      const px = new Array(it.w * it.h * 4).fill(0);
      const at = (x, y, sx, sy) => { for (let c = 0; c < 4; c++) px[(y * it.w + x) * 4 + c] = r.px[(sy * r.w + sx) * 4 + c]; };
      if (ok) {
        // 가로 가운데, 세로 바닥 맞춤(타일은 오른쪽·위를 자름)
        const ox = it.tile ? 0 : Math.floor((it.w - r.w) / 2), oy = it.h - r.h;
        for (let y = 0; y < it.h; y++) for (let x = 0; x < it.w; x++) { const sx = x - ox, sy = y - oy; if (sx >= 0 && sy >= 0 && sx < r.w && sy < r.h) at(x, y, sx, sy); }
      } else {
        bad.push(`${sh}/${it.name} ${r.w}x${r.h}(목표 ${it.w}x${it.h})`);
        // --allow-mismatch: 복원한 격자를 목표 크기로 최근접 재표본(경고)
        if (r.w) for (let y = 0; y < it.h; y++) for (let x = 0; x < it.w; x++) at(x, y, Math.min(r.w - 1, Math.floor((x + 0.5) * r.w / it.w)), Math.min(r.h - 1, Math.floor((y + 0.5) * r.h / it.h)));
      }
      if (it.tile) for (let k = 3; k < px.length; k += 4) if (!px[k]) { report.push(`  경고: ${it.name} 타일에 투명 픽셀`); break; }
      sprites.push({ name: it.name, w: it.w, h: it.h, px });
    }
  }
  const out = await page.evaluate(async ({ sprites, K, pal }) => { const q = (pal === "far" ? quantizeFar : quantizeLegacy)(sprites, K); return { ...(await pack(q.sprites, 256)), palette: q.palette, uniq: q.uniq, maxShift: q.maxShift }; }, { sprites, K: manifest.colors ?? 64, pal: manifest.palette ?? "legacy" });
  report.push("", `팔레트(${manifest.palette ?? "legacy"}): 부품 색 ${out.uniq}개 → ${out.palette.length}색(최대 색 이동 채널 합 ${out.maxShift})`);
  report.push(`불일치 ${bad.length}개${bad.length ? ": " + bad.join(", ") : ""}`);
  report.push(`강제 자름 ${forced.length}개${forced.length ? ": " + forced.join(", ") : ""}`);
  fs.writeFileSync(path.join(OUT, "report.txt"), report.join("\n") + "\n");
  console.log(report.join("\n"));
  if (bad.length && !allow) { await browser.close(); console.error(`\n목표 크기와 1px 넘게 다른 부품 ${bad.length}개 — 시트를 다시 뽑거나 --allow-mismatch`); process.exit(1); }
  fs.writeFileSync(path.join(OUT, "towerAtlas.png"), Buffer.from(out.png, "base64"));
  const frames = Object.fromEntries(Object.entries(out.frames).sort(([a], [b]) => (a < b ? -1 : 1)));
  fs.writeFileSync(GEN_TS, `// 생성 파일 — 직접 고치지 않는다. scripts/tower-art.mjs build 가 assets-src/tower/에서 만든다.
// 타워 그림 아틀라스(PNG data URL)와 부품 자리. 부품 이름은 assets-src/tower/manifest.json에 있다.
export const TOWER_ATLAS_SIZE = { w: ${out.W}, h: ${out.H} } as const;
export const TOWER_ATLAS_FRAMES = ${JSON.stringify(frames, null, 2)} as const;
export type TowerArtName = keyof typeof TOWER_ATLAS_FRAMES;
export const TOWER_ATLAS_PNG = "data:image/png;base64,${out.png}";
`);
  console.log(`atlas ${out.W}x${out.H}, ${sprites.length} sprites, ${out.palette.length} colors → ${GEN_REL}`);
} else if (mode === "compare") {
  const ref = only[0] ?? "HEAD";
  const parse = (ts) => ({ frames: JSON.parse(ts.match(/TOWER_ATLAS_FRAMES = ([\s\S]*?) as const;/)[1]), png: ts.match(/TOWER_ATLAS_PNG = "([^"]+)"/)[1] });
  const A = parse(execFileSync("git", ["show", `${ref}:${GEN_REL}`], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 }));
  const B = parse(fs.readFileSync(GEN_TS, "utf8"));
  const png = await page.evaluate(async ({ A, B, S }) => {
    const a = await cropFrames(A.png, A.frames), b = await cropFrames(B.png, B.frames);
    return drawCompare(Object.keys(b).map((name) => ({ name, a: a[name] ?? null, b: b[name] })), S);
  }, { A, B, S: Number(only[1] ?? 6) });
  fs.writeFileSync(path.join(OUT, "compare.png"), Buffer.from(png, "base64"));
  console.log(`→ ${path.relative(ROOT, path.join(OUT, "compare.png"))} (왼쪽 ${ref}, 오른쪽 지금)`);
} else {
  console.error(`모르는 모드: ${mode}`); process.exitCode = 2;
}
await browser.close();

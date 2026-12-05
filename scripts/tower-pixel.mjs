// 타워 그림 직접 작화 도구. 부품은 assets-src/tower/pixel/<이름>.txt에 목표 해상도 그대로의 문자 격자로 적는다(줄이기 없음).
// 색 기호는 assets-src/tower/pixel/palette.txt(`기호 #rrggbb 설명`, `.`은 투명). 밀도: 캐릭터 칸 64px 기준, 그림 1px = 월드 0.5px.
//
//   node scripts/tower-pixel.mjs check            — 부품마다 크기·기호 검사
//   node scripts/tower-pixel.mjs preview [이름…]  — out/pixel/preview.png(부품별 8배, 체크무늬 바탕)와 out/pixel/<이름>.png(1배)
//
// 부품 파일 형식: 첫 줄 `# <이름> <w>x<h> [메모]`, 그다음 h줄, 줄마다 w글자. 빈 줄·`;`로 시작하는 줄은 건너뛴다.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = path.join(ROOT, "assets-src/tower/pixel");
const OUT = path.join(ROOT, "assets-src/tower/out/pixel");
const [mode = "check", ...rest] = process.argv.slice(2);

export function loadPalette(dir = DIR) {
  const pal = new Map([[".", null]]);
  for (const line of fs.readFileSync(path.join(dir, "palette.txt"), "utf8").split("\n")) {
    const m = line.match(/^(\S)\s+#([0-9a-fA-F]{6})\b/);
    if (!m) continue;
    if (pal.has(m[1])) throw new Error(`palette: 기호 중복 ${m[1]}`);
    const v = parseInt(m[2], 16);
    pal.set(m[1], [(v >> 16) & 255, (v >> 8) & 255, v & 255]);
  }
  return pal;
}

export function loadPart(file, pal) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  const head = lines.shift()?.match(/^#\s*(\S+)\s+(\d+)x(\d+)/);
  if (!head) throw new Error(`${file}: 첫 줄은 '# 이름 WxH'`);
  const [, name, ws, hs] = head;
  const w = +ws, h = +hs;
  const rows = lines.filter((l) => l.length && !l.startsWith(";")).map((l) => l.replace(/\s+$/, ""));
  const errs = [];
  if (rows.length !== h) errs.push(`줄 수 ${rows.length} ≠ ${h}`);
  const px = new Uint8Array(w * h * 4);
  rows.slice(0, h).forEach((r, y) => {
    if (r.length !== w) errs.push(`${y + 1}번째 줄 길이 ${r.length} ≠ ${w}`);
    for (let x = 0; x < Math.min(w, r.length); x++) {
      const c = r[x];
      if (!pal.has(c)) { errs.push(`${y + 1}:${x + 1} 모르는 기호 '${c}'`); continue; }
      const rgb = pal.get(c);
      if (!rgb) continue;
      const o = (y * w + x) * 4;
      px[o] = rgb[0]; px[o + 1] = rgb[1]; px[o + 2] = rgb[2]; px[o + 3] = 255;
    }
  });
  return { name, w, h, px, errs };
}

export function loadParts(names = [], dir = DIR) {
  const pal = loadPalette(dir);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".txt") && f !== "palette.txt").sort();
  return files.map((f) => loadPart(path.join(dir, f), pal)).filter((p) => !names.length || names.includes(p.name));
}

// ── PNG ─────────────────────────────────────────────────────────────
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (b) => { let c = -1; for (const v of b) c = CRC[(c ^ v) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
export function encodePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// ── 3×5 글씨(미리보기 이름표) ────────────────────────────────────────
const FONT = { a: "25755", b: "65656", c: "34443", d: "65556", e: "74647", f: "74644", g: "34553", h: "55755", i: "72227", j: "11152", k: "55655", l: "44447", m: "57755", n: "65555", o: "25552", p: "65644", q: "25573", r: "65655", s: "34216", t: "72222", u: "55557", v: "55522", w: "55775", x: "55255", y: "55222", z: "71247", _: "00007", "0": "25552", "1": "26227", "2": "61247", "3": "61216", "4": "55711", "5": "74616", "6": "34652", "7": "71222", "8": "25252", "9": "25311", " ": "00000" };
function text(img, W, x0, y0, s, rgb) {
  for (const ch of s.toLowerCase()) {
    const g = FONT[ch] ?? FONT[" "];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) if (+g[r] & (4 >> c)) for (let k = 0; k < 4; k++) {
      const o = ((y0 + r * 2 + (k >> 1)) * W + x0 + c * 2 + (k & 1)) * 4; img[o] = rgb[0]; img[o + 1] = rgb[1]; img[o + 2] = rgb[2]; img[o + 3] = 255; }
    x0 += 8;
  }
}

function preview(parts, scale = 8) {
  const pad = 12, label = 14, maxW = 1400;
  let x = pad, y = pad, rowH = 0; const at = [];
  for (const p of parts) { const w = p.w * scale, h = p.h * scale + label; if (x + w > maxW && x > pad) { x = pad; y += rowH + pad; rowH = 0; } at.push([x, y]); x += Math.max(w, (p.name.length + 6) * 8) + pad; rowH = Math.max(rowH, h); }
  const W = maxW + pad, H = y + rowH + pad; const img = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { img[i * 4] = 52; img[i * 4 + 1] = 56; img[i * 4 + 2] = 68; img[i * 4 + 3] = 255; }
  parts.forEach((p, k) => { const [ox, oy] = at[k];
    text(img, W, ox, oy, `${p.name} ${p.w}x${p.h}`, [220, 224, 232]);
    for (let yy = 0; yy < p.h * scale; yy++) for (let xx = 0; xx < p.w * scale; xx++) {
      const sx = (xx / scale) | 0, sy = (yy / scale) | 0, s = (sy * p.w + sx) * 4, o = ((oy + label + yy) * W + ox + xx) * 4;
      const chk = ((sx + sy) & 1) ? [86, 90, 104] : [74, 78, 92];
      const c = p.px[s + 3] ? [p.px[s], p.px[s + 1], p.px[s + 2]] : chk; img[o] = c[0]; img[o + 1] = c[1]; img[o + 2] = c[2]; img[o + 3] = 255;
    } });
  return encodePng(W, H, img);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const parts = loadParts(rest);
  let bad = 0;
  for (const p of parts) { if (p.errs.length) { bad++; console.log(`✗ ${p.name}: ${p.errs.slice(0, 6).join("; ")}${p.errs.length > 6 ? " …" : ""}`); } else console.log(`✓ ${p.name} ${p.w}x${p.h}`); }
  if (mode === "preview") {
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, "preview.png"), preview(parts));
    for (const p of parts) fs.writeFileSync(path.join(OUT, `${p.name}.png`), encodePng(p.w, p.h, p.px));
    console.log(`→ ${path.relative(ROOT, path.join(OUT, "preview.png"))}`);
  }
  if (bad) process.exit(1);
}

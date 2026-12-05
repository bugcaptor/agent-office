// 타워 그림 직접 작화 도구. 부품은 assets-src/tower/pixel/<이름>.txt에 목표 해상도 그대로의 문자 격자로 적는다(줄이기 없음).
// 색 기호는 assets-src/tower/pixel/palette.txt(`기호 #rrggbb 설명`, `.`은 투명). 밀도: 캐릭터 칸 64px 기준, 그림 1px = 월드 0.5px.
//
//   node scripts/tower-pixel.mjs check            — 부품마다 크기·기호 검사
//   node scripts/tower-pixel.mjs preview [이름…]  — out/pixel/preview.png(부품별 8배, 체크무늬 바탕)와 out/pixel/<이름>.png(1배)
//   node scripts/tower-pixel.mjs tile [이름…]     — out/pixel/tile.png: 타일 부품을 3×3(가로 띠는 4×2)으로 이어 붙여 4배로 — 이음매·반복 무늬 점검.
//       이름을 안 주면 TILES 전부.
//   node scripts/tower-pixel.mjs build            — 런타임 아틀라스 src/renderer/office/tower/art/towerPixelAtlas.generated.ts.
//       직접 작화 부품 + 아직 안 그린 부품은 임시로 예전 생성 아틀라스(art/towerAtlas.generated.ts, tower-art.mjs 출력 — 런타임에서
//       쓰지 않는다)의 프레임을 정수 2배(nearest)로 키워 같은 밀도에 둔다. 어느 부품이 임시인지 out/pixel/report.txt에 남긴다.
//       타워에서 안 쓰는 예전 부품(DROPPED)은 빼 둔다.
//   node scripts/tower-pixel.mjs mock [시트.png…]  — out/pixel/mock.png: 책상·의자 뒤에 캐릭터 64px(커스텀 시트 256→64, 4:1 면적
//       평균 + 반투명 문턱, 엔진과 같은 규칙)를 앉혀 4배로. 시트를 안 주면 앱 sprites 폴더에서 몇 개 고른다.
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

// ── PNG 읽기(@napi-rs/canvas) ───────────────────────────────────────
async function readPng(src) {
  const { loadImage, createCanvas } = await import("@napi-rs/canvas");
  const img = await loadImage(src);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  return { w: img.width, h: img.height, px: new Uint8Array(ctx.getImageData(0, 0, img.width, img.height).data.buffer) };
}

function crop(img, x, y, w, h, k = 1) {
  const px = new Uint8Array(w * k * h * k * 4);
  for (let yy = 0; yy < h * k; yy++) for (let xx = 0; xx < w * k; xx++) {
    const s = ((y + ((yy / k) | 0)) * img.w + x + ((xx / k) | 0)) * 4, o = (yy * w * k + xx) * 4;
    px[o] = img.px[s]; px[o + 1] = img.px[s + 1]; px[o + 2] = img.px[s + 2]; px[o + 3] = img.px[s + 3];
  }
  return { w: w * k, h: h * k, px };
}

function blit(dst, W, H, src, x0, y0) {
  for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
    const X = x0 + x, Y = y0 + y; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
    const s = (y * src.w + x) * 4; if (!src.px[s + 3]) continue;
    const o = (Y * W + X) * 4; dst[o] = src.px[s]; dst[o + 1] = src.px[s + 1]; dst[o + 2] = src.px[s + 2]; dst[o + 3] = 255;
  }
}

/** 이어 붙여 쓰는 타일 부품(`art.fill`). 가로 띠는 세로로 이어 붙이지 않는다. */
const TILES = ["brick", "shaft", "wallpaper", "slab", "floor_planks", "baseboard"];
const STRIPS = new Set(["slab", "floor_planks", "baseboard"]);

function tilePreview(parts, scale = 4) {
  const pad = 12, label = 14;
  const cells = parts.map((p) => { const nx = STRIPS.has(p.name) ? 4 : 3, ny = STRIPS.has(p.name) ? 2 : 3; return { p, nx, ny, w: p.w * nx * scale, h: p.h * ny * scale }; });
  const W = cells.reduce((a, c) => a + Math.max(c.w, (c.p.name.length + 4) * 8) + pad, pad);
  const H = pad * 2 + label + Math.max(...cells.map((c) => c.h));
  const img = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { img[i * 4] = 52; img[i * 4 + 1] = 56; img[i * 4 + 2] = 68; img[i * 4 + 3] = 255; }
  let ox = pad;
  for (const { p, w, h } of cells) {
    text(img, W, ox, pad, p.name, [220, 224, 232]);
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const sx = ((xx / scale) | 0) % p.w, sy = ((yy / scale) | 0) % p.h, s = (sy * p.w + sx) * 4, o = ((pad + label + yy) * W + ox + xx) * 4;
      if (!p.px[s + 3]) continue;
      img[o] = p.px[s]; img[o + 1] = p.px[s + 1]; img[o + 2] = p.px[s + 2]; img[o + 3] = 255;
    }
    ox += Math.max(w, (p.name.length + 4) * 8) + pad;
  }
  return encodePng(W, H, img);
}

/** 예전 생성 아틀라스(임시 부품 출처). */
const LEGACY = path.join(ROOT, "src/renderer/office/tower/art/towerAtlas.generated.ts");
const GEN = path.join(ROOT, "src/renderer/office/tower/art/towerPixelAtlas.generated.ts");
/** 타워에서 쓰지 않아 뺀 예전 부품(아틀라스에 넣지 않는다). 3단계 결정: 로비 줄 칸이 공용 책상과 겹쳐 줄 기둥·줄(stanchion·rope)을
 * 둘 자리가 없고, 라운지(문~소파 사이)에 1인 소파(armchair)를 둘 폭이 없다. */
const DROPPED = new Set(["armchair", "rope", "stanchion"]);
/** 임시 부품 배율(예전 아틀라스 1px = 월드 1px → 그림 2px). */
const TEMP_SCALE = 2;

async function loadLegacy() {
  const src = fs.readFileSync(LEGACY, "utf8");
  const frames = JSON.parse(src.match(/TOWER_ATLAS_FRAMES = (\{[\s\S]*?\n\}) as const/)[1]);
  const png = src.match(/TOWER_ATLAS_PNG = "data:image\/png;base64,([^"]+)"/)[1];
  return { frames, img: await readPng(Buffer.from(png, "base64")) };
}

/** 선반 채우기(높이 내림차순, 부품 사이 1px). */
function pack(items, maxW = 512) {
  const order = [...items].sort((a, b) => b.h - a.h || b.w - a.w || a.name.localeCompare(b.name));
  let x = 0, y = 0, rowH = 0, W = 0;
  const at = new Map();
  for (const it of order) {
    if (x + it.w > maxW && x > 0) { x = 0; y += rowH + 1; rowH = 0; }
    at.set(it.name, { x, y });
    x += it.w + 1; rowH = Math.max(rowH, it.h); W = Math.max(W, x - 1);
  }
  return { at, W, H: y + rowH };
}

async function build(parts) {
  const legacy = await loadLegacy();
  const hand = new Map(parts.map((p) => [p.name, p]));
  const items = [];
  const report = [];
  for (const [name, f] of Object.entries(legacy.frames)) {
    if (DROPPED.has(name)) { report.push(`뺌 ${name} (타워에서 안 씀)`); continue; }
    const p = hand.get(name);
    if (p) {
      items.push(p);
      const same = p.w === f.w * TEMP_SCALE && p.h === f.h * TEMP_SCALE;
      report.push(`직접 ${name} ${p.w}x${p.h}${same ? "" : ` (예전 2배 ${f.w * TEMP_SCALE}x${f.h * TEMP_SCALE}와 다름)`}`);
    } else {
      items.push({ name, ...crop(legacy.img, f.x, f.y, f.w, f.h, TEMP_SCALE), temp: true });
      report.push(`임시 ${name} ${f.w * TEMP_SCALE}x${f.h * TEMP_SCALE} (예전 ${f.w}x${f.h} 2배)`);
    }
  }
  for (const p of parts) if (!(p.name in legacy.frames)) { items.push(p); report.push(`직접 ${p.name} ${p.w}x${p.h} (새 부품)`); }
  const { at, W, H } = pack(items);
  const img = new Uint8Array(W * H * 4);
  const frames = {};
  for (const it of [...items].sort((a, b) => a.name.localeCompare(b.name))) {
    const { x, y } = at.get(it.name);
    blit(img, W, H, it, x, y);
    frames[it.name] = { x, y, w: it.w, h: it.h };
  }
  const temp = items.filter((i) => i.temp).map((i) => i.name).sort();
  const png = encodePng(W, H, img).toString("base64");
  fs.writeFileSync(GEN, `// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/pixel/에서 만든다.
// 타워 그림 아틀라스(그림 px, 그림 1px = 월드 1/ART_DENSITY px). 직접 작화 부품 + 아직 안 그린 부품은 예전 아틀라스 2배(임시).
export const TOWER_ATLAS_SIZE = { w: ${W}, h: ${H} } as const;
export const TOWER_ATLAS_FRAMES = ${JSON.stringify(frames, null, 2)} as const;
export type TowerArtName = keyof typeof TOWER_ATLAS_FRAMES;
/** 아직 직접 그리지 않은 임시 부품(예전 아틀라스 2배). */
export const TOWER_ATLAS_TEMP: readonly TowerArtName[] = ${JSON.stringify(temp)};
export const TOWER_ATLAS_PNG = "data:image/png;base64,${png}";
`);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "atlas.png"), encodePng(W, H, img));
  const head = `타워 그림 아틀라스 ${W}x${H}, 부품 ${items.length}개 — 직접 ${items.length - temp.length}, 임시 ${temp.length}\n`;
  fs.writeFileSync(path.join(OUT, "report.txt"), head + report.sort().join("\n") + "\n");
  console.log(head.trim());
  console.log(`→ ${path.relative(ROOT, GEN)}, ${path.relative(ROOT, path.join(OUT, "report.txt"))}`);
}

/** 엔진과 같은 규칙: 정수 비율 면적 평균(알파 가중) + 반투명 문턱 128. */
function downscaleCell(img, x0, n, d) {
  const k = n / d, px = new Uint8Array(d * d * 4);
  for (let y = 0; y < d; y++) for (let x = 0; x < d; x++) {
    let r = 0, g = 0, b = 0, a = 0, c = 0;
    for (let yy = Math.floor(y * k); yy < Math.floor((y + 1) * k); yy++) for (let xx = Math.floor(x * k); xx < Math.floor((x + 1) * k); xx++) {
      const s = (yy * img.w + x0 + xx) * 4, al = img.px[s + 3] / 255;
      r += img.px[s] * al; g += img.px[s + 1] * al; b += img.px[s + 2] * al; a += al; c++;
    }
    const o = (y * d + x) * 4;
    if (a > 0 && a / c >= 0.5) { px[o] = r / a; px[o + 1] = g / a; px[o + 2] = b / a; px[o + 3] = 255; }
  }
  return { w: d, h: d, px };
}

async function mock(sheets) {
  const atlasSrc = fs.readFileSync(GEN, "utf8");
  const frames = JSON.parse(atlasSrc.match(/TOWER_ATLAS_FRAMES = (\{[\s\S]*?\n\}) as const/)[1]);
  const atlas = await readPng(Buffer.from(atlasSrc.match(/base64,([^"]+)"/)[1], "base64"));
  const part = (n) => { const f = frames[n]; return crop(atlas, f.x, f.y, f.w, f.h); };
  if (!sheets.length) {
    const dir = path.join(process.env.HOME ?? "", "Library/Application Support/com.bugcaptor.agent-office/sprites");
    sheets = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".png")).sort().slice(0, 4).map((f) => path.join(dir, f)) : [];
  }
  const chars = [];
  for (const f of sheets) {
    const img = await readPng(fs.readFileSync(f));
    const n = img.h, k = Math.max(1, Math.round(n / 64)), d = Math.round(n / k);
    chars.push(n === d ? crop(img, 0, 0, n, n) : downscaleCell(img, 0, n, d));
  }
  // 칸 하나 = 64 그림 px(타일 32 월드 px). 바닥선 y = 96(층 높이), 앉은 발 = 바닥 - 18(SEAT_LIFT 9 × 2).
  const cols = Math.max(2, chars.length), W = cols * 80 + 16, H = 112;
  const img = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4, wall = y < 96; img[o] = wall ? 214 : 120; img[o + 1] = wall ? 225 : 82; img[o + 2] = wall ? 206 : 54; img[o + 3] = 255; }
  const desk = part("desk"), chair = part("chair"), lap = part("laptop_on");
  for (let i = 0; i < cols; i++) {
    const cx = 8 + i * 80 + 40, floor = 96;
    blit(img, W, H, chair, cx - chair.w / 2, floor - chair.h);
    const ch = chars[i];
    if (ch) { const s = ch.w === 64 ? ch : crop(ch, 0, 0, ch.w, ch.h, Math.max(1, Math.round(64 / ch.w))); blit(img, W, H, s, cx - s.w / 2, floor - 18 - s.h); }
    blit(img, W, H, desk, cx - desk.w / 2, floor - desk.h);
    blit(img, W, H, lap, cx + 16 - lap.w / 2, floor - desk.h - lap.h);
  }
  const big = crop({ w: W, h: H, px: img }, 0, 0, W, H, 4);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "mock.png"), encodePng(big.w, big.h, big.px));
  console.log(`캐릭터 ${chars.length}명 → ${path.relative(ROOT, path.join(OUT, "mock.png"))}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (mode === "mock") { await mock(rest); process.exit(0); }
  const parts = loadParts(mode === "build" ? [] : mode === "tile" && !rest.length ? TILES : rest);
  let bad = 0;
  for (const p of parts) { if (p.errs.length) { bad++; console.log(`✗ ${p.name}: ${p.errs.slice(0, 6).join("; ")}${p.errs.length > 6 ? " …" : ""}`); } else console.log(`✓ ${p.name} ${p.w}x${p.h}`); }
  if (mode === "preview") {
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, "preview.png"), preview(parts));
    for (const p of parts) fs.writeFileSync(path.join(OUT, `${p.name}.png`), encodePng(p.w, p.h, p.px));
    console.log(`→ ${path.relative(ROOT, path.join(OUT, "preview.png"))}`);
  }
  if (mode === "tile") {
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, "tile.png"), tilePreview(parts));
    console.log(`→ ${path.relative(ROOT, path.join(OUT, "tile.png"))}`);
  }
  if (bad) process.exit(1);
  if (mode === "build") await build(parts);
}

// src/renderer/office/gen/dollPlush.ts
//
// 미니미 스프라이트 → 책상 위 봉제인형(누이구루미 / plush doll) 변환 알고리즘.
// 순수 RGBA 버퍼 연산(DOM/Pixi 비의존)이라 vitest에서 결정성과 픽셀 특성을 직접 검증한다.
//
// 변환 파이프라인:
//   1) 콘텐츠 바운딩 박스 추출(여백 정규화 — 어떤 미니미든 책상 바닥에 똑같이 앉는다).
//   2) 치비·좌식 봉제인형 워프:
//      - 상반신(머리·얼굴)은 비율과 눈 디테일을 선명하게 보존(저해상 16px 도트에서 눈 행 복제 방지)
//      - 하반신(몸통·다리)은 ~68%로 앙증맞게 압축 + 엉덩이/배 솜 팽창(bulge)
//      - 고해상 커스텀 입력은 area 프리필터로 지글거림 방지
//   3) 실루엣 정리(고립 점·1px 삐죽 돌기 완화 + 앉은 밑단 다리 틈 메움).
//   4) 2D 거리장(distance transform) 기반 3D 솜 쿠션 쉐이딩 + 펠트(천) 톤 보정 + 미세 직물 짜임.
//   5) 따뜻한 1px 봉제선 외곽 + 간헐적 실밥 스티치(기존 어두운/중간 외곽선은 이중 두께가 되지 않게 치환).
//   6) 엉덩이 옆구리 크림빛 직물 태그(봉제인형 시그니처 라벨).
//   7) 책상 상판 접촉 그림자(정적으로 놓인 물건 느낌).

import { areaDownscalePremul, type Rgba } from "./spriteResample";

/** 기본 인형 텍스처 한 변(그림 px). 타워(`ART_DENSITY=2`)에서 24px = 월드 12px(가구 도트와 1:1 밀도). */
export const DOLL_SIZE = 24;

export interface ContentBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  w: number;
  h: number;
}

const ALPHA_THRESHOLD = 48;

// 따뜻한 봉제선·실밥·태그 팔레트
const SEAM_DARK = [56, 38, 34] as const;      // #382622 짙은 코코아 봉제선
const SEAM_STITCH = [128, 100, 88] as const;  // #806458 은은한 바느질 실밥
const TAG_FILL = [248, 241, 226] as const;    // #f8f1e2 크림빛 인형 라벨
const TAG_SHADE = [212, 196, 174] as const;   // #d4c4ae 접힌 라벨 음영
const TAG_BORDER = [72, 52, 46] as const;     // #48342e 라벨 윤곽

/** 불투명 픽셀(`alpha >= threshold`)의 최소 바운딩 박스. 비어 있으면 null. */
export function findContentBounds(src: Rgba, threshold = ALPHA_THRESHOLD): ContentBounds | null {
  const { data, width, height } = src;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function cropRgba(src: Rgba, b: ContentBounds): Rgba {
  const out = new Uint8ClampedArray(b.w * b.h * 4);
  for (let y = 0; y < b.h; y++) {
    const srcRow = ((b.minY + y) * src.width + b.minX) * 4;
    const dstRow = y * b.w * 4;
    out.set(src.data.subarray(srcRow, srcRow + b.w * 4), dstRow);
  }
  return { data: out, width: b.w, height: b.h };
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function luminance(r: number, g: number, b: number): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/** 4-연결 이웃 중 투명(0)이 하나라도 있으면 true. */
function isBoundaryPixel(mask: Uint8Array, w: number, h: number, x: number, y: number): boolean {
  if (x <= 0 || x >= w - 1 || y <= 0 || y >= h - 1) return true;
  return (
    mask[y * w + (x - 1)] === 0 ||
    mask[y * w + (x + 1)] === 0 ||
    mask[(y - 1) * w + x] === 0 ||
    mask[(y + 1) * w + x] === 0
  );
}

/** 4-연결 내부(비경계) 이웃들의 평균 휘도. 내부 이웃이 없으면 null. */
function neighborInnerLuminance(
  rgba: Uint8ClampedArray,
  mask: Uint8Array,
  w: number,
  h: number,
  x: number,
  y: number,
): number | null {
  let sum = 0;
  let cnt = 0;
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;
  for (const [dx, dy] of dirs) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
    const ni = ny * w + nx;
    if (!mask[ni] || isBoundaryPixel(mask, w, h, nx, ny)) continue;
    const p = ni * 4;
    sum += luminance(rgba[p], rgba[p + 1], rgba[p + 2]);
    cnt++;
  }
  return cnt > 0 ? sum / cnt : null;
}

/**
 * 2-패스 챔퍼(3-4 근사 유클리드) 내부 거리장.
 * 투명 픽셀은 0, 불투명 경계는 1, 깊숙한 솜 중심일수록 큰 값.
 */
function computeDistanceField(mask: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e6;
  const dist = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) dist[i] = mask[i] ? INF : 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, dist[i - 1] + 1);
      if (y > 0) d = Math.min(d, dist[i - w] + 1);
      if (x > 0 && y > 0) d = Math.min(d, dist[i - w - 1] + 1.414);
      if (x < w - 1 && y > 0) d = Math.min(d, dist[i - w + 1] + 1.414);
      if (x === 0 || y === 0) d = Math.min(d, 1);
      dist[i] = d;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x < w - 1) d = Math.min(d, dist[i + 1] + 1);
      if (y < h - 1) d = Math.min(d, dist[i + w] + 1);
      if (x < w - 1 && y < h - 1) d = Math.min(d, dist[i + w + 1] + 1.414);
      if (x > 0 && y < h - 1) d = Math.min(d, dist[i + w - 1] + 1.414);
      if (x === w - 1 || y === h - 1) d = Math.min(d, 1);
      dist[i] = d;
    }
  }
  return dist;
}

/**
 * 임의 크기의 미니미 RGBA 스프라이트를 `outSize × outSize` 봉제인형(plush doll) RGBA로 변환한다.
 * 결정적·순수 함수(난수/DOM/Pixi 없음).
 */
export function plushifySprite(src: Rgba, outSize = DOLL_SIZE): Rgba {
  const W = Math.max(16, Math.round(outSize));
  const H = W;
  const out = new Uint8ClampedArray(W * H * 4);

  const bounds = findContentBounds(src);
  if (!bounds) return { data: out, width: W, height: H };

  // ── 1) 인형 본체 목표 치수(누이구루미·좌식 비율) ──────────────────
  // 24×24 기준: 본체 최대 높이 15px(원본 16px보다 작거나 같아 눈 행 복제가 일어나지 않는다!),
  // 아래 2px(외곽선 + 접촉 그림자), 오른쪽은 엉덩이 직물 태그 여유.
  const baseY = H - 2;
  const maxH = Math.max(10, Math.round(H * 0.67)); // 24 → 16px
  const maxW = Math.max(10, Math.round(W * 0.67)); // 24 → 16px
  const srcAspect = bounds.w / bounds.h;
  const plushAspect = Math.min(1.45, Math.max(0.74, srcAspect * 1.1));

  // 저해상(≤16px)은 원본보다 커지지 않게 캡(도트 행/열 복제로 얼굴이 깨지는 것을 원천 방지).
  const capH = bounds.h <= maxH ? bounds.h : maxH;
  const capW = bounds.w <= maxW ? Math.min(maxW, bounds.w + 1) : maxW;

  let targetH = Math.min(maxH, capH);
  let targetW = Math.round(targetH * plushAspect);
  if (targetW > capW) {
    targetW = capW;
    targetH = Math.max(Math.round(maxH * 0.6), Math.min(capH, Math.round(targetW / plushAspect)));
  }

  const y0 = baseY - targetH;
  // 오른쪽 직물 태그 여유를 위해 중심을 0.5px 왼쪽으로.
  const cx = (W - 1) / 2 - 0.5;

  // ── 2) 크롭 + 고해상 입력은 area 프리필터(지글거림 제거) ───────────
  let work = cropRgba(src, bounds);
  const highRes = work.width > targetW + 2 || work.height > targetH + 2;
  if (highRes) {
    // 2배 오버샘플링 크기로 먼저 area 프리필터해 워프 시 모서리가 부드럽고 선명하게 남는다.
    const preW = Math.min(work.width, Math.max(targetW, targetW * 2));
    const preH = Math.min(work.height, Math.max(targetH, targetH * 2));
    if (preW < work.width || preH < work.height) {
      work = areaDownscalePremul(work, preW, preH);
    }
  }

  // ── 3) 치비·좌식 봉제인형 비선형 역매핑 ───────────────────────────
  // 저해상 도트는 상반신(머리·눈)을 1:1에 가깝게 보존하고 하반신(다리)만 압축한다.
  const bodyRgba = new Uint8ClampedArray(W * H * 4);
  const mask = new Uint8Array(W * H);

  for (let oy = y0; oy < baseY; oy++) {
    if (oy < 1 || oy >= H - 1) continue;
    const v = (oy - y0 + 0.5) / targetH; // 0(정수리) .. 1(바닥)
    // 큰 머리·짧은 다리: 상단 0..0.55는 1:1에 가깝게 유지, 하단은 앙증맞게 압축.
    const vSrc = Math.pow(v, 1.16);
    // 솜이 찬 배·엉덩이 팽창(하단~중간이 부드럽게 볼록).
    const bulge = 1 + 0.1 * Math.sin(Math.PI * Math.pow(v, 1.35));

    for (let ox = 1; ox < W - 1; ox++) {
      const u = (ox + 0.5 - (cx + 0.5)) / (targetW / 2); // -1 .. +1
      const uSrc = u / bulge;
      if (uSrc < -1 || uSrc > 1) continue;

      const fx = (uSrc * 0.5 + 0.5) * work.width;
      const fy = vSrc * work.height;
      let r = 0, g = 0, b = 0, a = 0;

      if (highRes) {
        // 2×2 박스 평균(premul)으로 고해상 커스텀 미니미의 세부 색감을 보존.
        const sx0 = Math.max(0, Math.floor(fx - 0.5));
        const sy0 = Math.max(0, Math.floor(fy - 0.5));
        const sx1 = Math.min(work.width - 1, sx0 + 1);
        const sy1 = Math.min(work.height - 1, sy0 + 1);
        let aSum = 0;
        let wSum = 0;
        for (let sy = sy0; sy <= sy1; sy++) {
          for (let sx = sx0; sx <= sx1; sx++) {
            const si = (sy * work.width + sx) * 4;
            const alpha = work.data[si + 3] / 255;
            r += work.data[si] * alpha;
            g += work.data[si + 1] * alpha;
            b += work.data[si + 2] * alpha;
            aSum += alpha;
            wSum += 1;
          }
        }
        a = wSum > 0 ? (aSum / wSum) * 255 : 0;
        if (aSum > 0) {
          r /= aSum;
          g /= aSum;
          b /= aSum;
        }
      } else {
        const sx = Math.min(work.width - 1, Math.max(0, Math.floor(fx)));
        const sy = Math.min(work.height - 1, Math.max(0, Math.floor(fy)));
        const si = (sy * work.width + sx) * 4;
        r = work.data[si];
        g = work.data[si + 1];
        b = work.data[si + 2];
        a = work.data[si + 3];
      }

      if (a < 128) continue;
      const di = (oy * W + ox) * 4;
      bodyRgba[di] = clampByte(r);
      bodyRgba[di + 1] = clampByte(g);
      bodyRgba[di + 2] = clampByte(b);
      bodyRgba[di + 3] = 255;
      mask[oy * W + ox] = 1;
    }
  }

  // ── 4) 실루엣 정리: 고립 점 제거 + 앉은 밑단 좁은 다리 틈 메움 ─────
  const cleaned = new Uint8Array(mask);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (!mask[i]) continue;
      const n4 = mask[i - 1] + mask[i + 1] + mask[i - W] + mask[i + W];
      if (n4 === 0) {
        cleaned[i] = 0;
        bodyRgba[i * 4 + 3] = 0;
      }
    }
  }
  mask.set(cleaned);

  // 최하단 2줄의 좁은(1~2px) 다리 사이 빈 틈을 메워 폭신하게 앉은 밑단으로 만든다.
  const seatStart = Math.max(y0 + Math.floor(targetH * 0.8), baseY - 2);
  for (let y = seatStart; y < baseY; y++) {
    for (let x = 2; x < W - 2; x++) {
      const i = y * W + x;
      if (mask[i]) continue;
      const left = mask[i - 1] ? x - 1 : mask[i - 2] ? x - 2 : -1;
      const right = mask[i + 1] ? x + 1 : mask[i + 2] ? x + 2 : -1;
      if (left !== -1 && right !== -1 && right - left <= 3 && mask[i - W]) {
        const li = (y * W + left) * 4;
        const ri = (y * W + right) * 4;
        bodyRgba[i * 4] = clampByte((bodyRgba[li] + bodyRgba[ri]) * 0.44);
        bodyRgba[i * 4 + 1] = clampByte((bodyRgba[li + 1] + bodyRgba[ri + 1]) * 0.44);
        bodyRgba[i * 4 + 2] = clampByte((bodyRgba[li + 2] + bodyRgba[ri + 2]) * 0.44);
        bodyRgba[i * 4 + 3] = 255;
        mask[i] = 1;
      }
    }
  }

  // ── 5) 2D 거리장 기반 3D 솜 쿠션 쉐이딩 + 펠트 톤 보정 ────────────
  const dist = computeDistanceField(mask, W, H);
  let maxDist = 1;
  for (let i = 0; i < dist.length; i++) if (dist[i] > maxDist) maxDist = dist[i];

  // 경계 픽셀이 이미 원본의 외곽선인지 표시(이중 외곽선 방지).
  const isSeam = new Uint8Array(W * H);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!mask[i]) continue;
      const p = i * 4;
      const r0 = bodyRgba[p];
      const g0 = bodyRgba[p + 1];
      const b0 = bodyRgba[p + 2];
      const lum = luminance(r0, g0, b0);
      const onEdge = isBoundaryPixel(mask, W, H, x, y);

      if (onEdge) {
        const innerLum = neighborInnerLuminance(bodyRgba, mask, W, H, x, y);
        // 절대 어두운 외곽선(human/slime 등)뿐 아니라 내부보다 확실히 어두운 유색 외곽선(ghost 회색 테두리 등)도
        // 따뜻한 봉제선으로 자연스럽게 치환한다(이중 테두리 방지).
        const isExistingOutline = lum < 0.18 || (innerLum !== null && lum < innerLum * 0.68 && lum < 0.48);
        if (isExistingOutline) {
          isSeam[i] = 1;
          continue;
        }
      }

      // 내부 눈/어두운 디테일: 자수·단추 눈 느낌으로 선명도 유지.
      if (!onEdge && lum < 0.16) {
        out[p] = clampByte(r0 * 0.72 + 22);
        out[p + 1] = clampByte(g0 * 0.72 + 16);
        out[p + 2] = clampByte(b0 * 0.72 + 18);
        out[p + 3] = 255;
        continue;
      }

      // 펠트(천) 색감 보정: 채도를 아주 살짝 부드럽게 + 따뜻한 크림 기운 5%
      const gray = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
      let r = r0 * 0.88 + gray * 0.12;
      let g = g0 * 0.88 + gray * 0.12;
      let b = b0 * 0.88 + gray * 0.12;
      r = r * 0.95 + 255 * 0.05;
      g = g * 0.95 + 246 * 0.05;
      b = b * 0.95 + 234 * 0.05;

      // 3D 솜 쿠션 쉐이딩: 거리장 기울기로 둥근 솜 곡면 조명 계산
      const d = dist[i];
      const gx = (x < W - 1 ? dist[i + 1] : 0) - (x > 0 ? dist[i - 1] : 0);
      const gy = (y < H - 1 ? dist[i + W] : 0) - (y > 0 ? dist[i - W] : 0);
      const glen = Math.hypot(gx, gy) + 0.65;
      const ndotl = (-gx * -0.55 + -gy * -0.83) / glen;
      const pillow = Math.min(1, d / Math.max(2.0, maxDist * 0.68));
      const vNorm = (y - y0) / Math.max(1, targetH);
      const bottomAo = vNorm > 0.78 ? 1 - ((vNorm - 0.78) / 0.22) * 0.12 : 1;
      const fabric = ((x + y) & 1) === 0 ? 1.025 : 0.975; // 미세 직물 짜임
      const shade = (0.87 + 0.16 * pillow + 0.09 * ndotl) * bottomAo * fabric;

      out[p] = clampByte(r * shade);
      out[p + 1] = clampByte(g * shade);
      out[p + 2] = clampByte(b * shade);
      out[p + 3] = 255;
    }
  }

  // ── 6) 바깥 1px 봉제선 추가(원본 외곽선이 없던 밝은 경계에만) ──────
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (mask[i]) continue;
      const touchBody =
        (x > 0 && mask[i - 1] && !isSeam[i - 1]) ||
        (x < W - 1 && mask[i + 1] && !isSeam[i + 1]) ||
        (y > 0 && mask[i - W] && !isSeam[i - W]) ||
        (y < H - 1 && mask[i + W] && !isSeam[i + W]);
      if (touchBody) isSeam[i] = 1;
    }
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!isSeam[i]) continue;
      const p = i * 4;
      const stitch = y < baseY - 1 && ((x * 3 + y * 5) & 3) === 0;
      const col = stitch ? SEAM_STITCH : SEAM_DARK;
      out[p] = col[0];
      out[p + 1] = col[1];
      out[p + 2] = col[2];
      out[p + 3] = 255;
    }
  }

  // ── 7) 봉제인형 시그니처: 엉덩이 옆구리 크림색 직물 태그 ──────────
  attachClothTag(out, mask, isSeam, W, H);

  // ── 8) 책상 상판 밀착 접촉 그림자 ─────────────────────────────────
  drawContactShadow(out, W, H);

  return { data: out, width: W, height: H };
}

/**
 * 인형 맨 아래(엉덩이·밑단 바로 위 2~3px 높이) 옆구리에 바짝 붙은 작은 크림색 직물 라벨을 단다.
 * 팔·꼬리 끝에 떠서 붙지 않도록 "가장 돌출된 행" 대신 **바닥에서 2~3px 위 고정 행**에 부착한다.
 */
function attachClothTag(
  out: Uint8ClampedArray,
  mask: Uint8Array,
  isSeam: Uint8Array,
  w: number,
  h: number,
): void {
  // 실제 그려진 인형의 최하단 행을 찾는다.
  let bottomY = -1;
  for (let y = h - 1; y >= 0; y--) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (mask[i] || isSeam[i]) {
        bottomY = y;
        break;
      }
    }
    if (bottomY !== -1) break;
  }
  if (bottomY < 3) return;

  // 엉덩이/발 바로 위 행(bottomY - 2)에서 중심과 이어진 본체의 좌우 끝을 찾는다
  // (꼬리처럼 본체 옆으로 길게 뻗은 끝부분에 태그가 따로 떠서 붙는 것을 방지).
  const tagY = Math.max(2, bottomY - 2);
  const midX = Math.floor(w / 2);
  let startX = -1;
  for (let d = 0; d < w; d++) {
    for (const cand of [midX + d, midX - d]) {
      if (cand >= 0 && cand < w && (mask[tagY * w + cand] || isSeam[tagY * w + cand])) {
        startX = cand;
        break;
      }
    }
    if (startX !== -1) break;
  }
  if (startX === -1) return;

  let rowRight = startX;
  while (rowRight + 1 < w && (mask[tagY * w + rowRight + 1] || isSeam[tagY * w + rowRight + 1])) rowRight++;
  let rowLeft = startX;
  while (rowLeft - 1 >= 0 && (mask[tagY * w + rowLeft - 1] || isSeam[tagY * w + rowLeft - 1])) rowLeft--;

  const paint = (x: number, y: number, rgb: readonly [number, number, number], onlyEmpty: boolean) => {
    if (x < 0 || x >= w || y < 0 || y >= h - 1) return;
    const p = (y * w + x) * 4;
    if (onlyEmpty && out[p + 3] > 0) return;
    out[p] = rgb[0];
    out[p + 1] = rgb[1];
    out[p + 2] = rgb[2];
    out[p + 3] = 255;
  };

  // 오른쪽 공간이 3px 이상 있으면 오른쪽 엉덩이 옆에, 아니면 왼쪽에 붙인다.
  const dir = rowRight + 3 < w ? 1 : rowLeft - 3 >= 0 ? -1 : 0;
  if (dir === 0) return;
  const ax = dir === 1 ? rowRight + 1 : rowLeft - 1;
  const bx = ax + dir;

  // 앙증맞은 2×2 접힌 천 라벨(위 1줄 크림, 아래 1줄 접힘 음영) + 바깥 1px 얇은 테두리
  paint(ax, tagY - 1, TAG_BORDER, true);
  paint(bx, tagY - 1, TAG_BORDER, true);
  paint(bx + dir, tagY, TAG_BORDER, true);
  paint(bx + dir, tagY + 1, TAG_BORDER, true);
  paint(ax, tagY + 2, TAG_BORDER, true);
  paint(bx, tagY + 2, TAG_BORDER, true);

  paint(ax, tagY, TAG_FILL, false);
  paint(bx, tagY, TAG_FILL, false);
  paint(ax, tagY + 1, TAG_SHADE, false);
  paint(bx, tagY + 1, TAG_SHADE, false);
}

/** 인형 맨 아래 불투명 행 바로 밑에 부드러운 책상 접촉 그림자를 깐다. */
function drawContactShadow(out: Uint8ClampedArray, w: number, h: number): void {
  let bottomY = -1;
  let minX = w;
  let maxX = -1;
  for (let y = h - 1; y >= 0; y--) {
    for (let x = 0; x < w; x++) {
      if (out[(y * w + x) * 4 + 3] >= 200) {
        if (bottomY === -1) bottomY = y;
        if (y === bottomY) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    if (bottomY !== -1) break;
  }
  if (bottomY === -1 || maxX < minX) return;

  const sy = Math.min(h - 1, bottomY + 1);
  if (sy === bottomY) return;
  const x0 = Math.max(0, minX - 1);
  const x1 = Math.min(w - 1, maxX + 1);
  for (let x = x0; x <= x1; x++) {
    const p = (sy * w + x) * 4;
    if (out[p + 3] > 0) continue;
    const edge = x === x0 || x === x1;
    out[p] = 24;
    out[p + 1] = 16;
    out[p + 2] = 20;
    out[p + 3] = edge ? 52 : 112;
  }
}

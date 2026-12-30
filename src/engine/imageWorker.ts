import type {
  DocumentQuad, NormalizedPoint, ProcessImageRequest, ProcessImageResult, ScanFilterMode,
} from '../types';

type Point = NormalizedPoint;
type Pixels = Uint8ClampedArray;
type Line = { slope: number; intercept: number };
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const luma = (r: number, g: number, b: number) => (54 * r + 183 * g + 19 * b) / 256;
function smooth(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function validQuad(quad: DocumentQuad) {
  if (quad.length !== 4 || !quad.every(p => p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)) return false;
  return quad.every((a, i) => {
    const b = quad[(i + 1) % 4], c = quad[(i + 2) % 4];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 1e-5;
  });
}

// Points are in edge-local coordinates: (along edge, across edge).
// A small slope/intercept accumulator rejects text and disconnected clutter.
// Refine each peak by least squares to avoid quantized, stair-stepped crops.
function fitEdges(points: Point[], length: number, depth: number): Line[] {
  const minimum = Math.max(10, 0.23 * length);
  if (points.length < minimum) return [];
  const peaks: { votes: number; slope: number; center: number }[] = [];
  const bins = new Uint16Array(Math.ceil((depth + length) / 4) + 2);
  for (let k = -32; k <= 32; k++) {
    const slope = k / 40;
    bins.fill(0);
    for (const p of points) {
      const offset = p.y - slope * (p.x - length / 2);
      bins[Math.round((offset + length / 2) / 4)]++;
    }
    for (let i = 0; i < bins.length; i++) {
      if (bins[i] >= minimum) peaks.push({ votes: bins[i], slope, center: 4 * i - length / 2 });
    }
  }
  const lines: Line[] = [];
  for (const peak of peaks.sort((a, b) => b.votes - a.votes)) {
    let slope = peak.slope, intercept = peak.center - slope * length / 2;
    for (const tolerance of [4, 2.5]) {
      let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0;
      for (const { x, y } of points) {
        if (Math.abs(y - slope * x - intercept) > tolerance) continue;
        sx += x; sy += y; sxx += x * x; sxy += x * y; n++;
      }
      const denominator = n * sxx - sx * sx;
      if (denominator <= 0) break;
      slope = (n * sxy - sx * sy) / denominator;
      intercept = (sy - slope * sx) / n;
    }
    if (lines.some(l => Math.abs(l.intercept - intercept) < 6 && Math.abs(l.slope - slope) < 0.06)) continue;
    lines.push({ slope, intercept });
    if (lines.length === 3) break;
  }
  return lines;
}

function intersection(horizontal: Line, vertical: Line): Point {
  const x = (vertical.intercept + vertical.slope * horizontal.intercept) / (1 - vertical.slope * horizontal.slope);
  return { x, y: horizontal.slope * x + horizontal.intercept };
}

function quadArea(q: DocumentQuad): number {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const p = q[i], n = q[(i + 1) % 4];
    a += p.x * n.y - p.y * n.x;
  }
  return Math.abs(a) / 2;
}

function orderQuadClockwise(pts: Point[]): DocumentQuad {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );
  // Rotate so Top-Left (minimum x + y) is index 0
  let tlIdx = 0, bestSum = Infinity;
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i].x + sorted[i].y;
    if (s < bestSum) { bestSum = s; tlIdx = i; }
  }
  return [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];
}

function convexHull(points: Point[]): Point[] {
  if (points.length <= 3) return points;
  const pts = [...points].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const cross = (o: Point, a: Point, b: Point) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** Find the maximum-area quadrilateral whose vertices lie on a convex hull. */
function maxAreaQuadOnHull(hull: Point[]): DocumentQuad | undefined {
  const n = hull.length;
  if (n < 4) return undefined;
  if (n === 4) return orderQuadClockwise(hull);
  // Thin very dense hulls uniformly to <= 48 vertices so O(n^3) stays < 0.3ms
  let v = hull;
  if (n > 48) {
    v = [];
    for (let i = 0; i < 48; i++) v.push(hull[Math.floor((i * n) / 48)]);
  }
  const m = v.length;
  const triArea = (a: Point, b: Point, c: Point) =>
    Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * 0.5;

  let bestArea = 0;
  let best: Point[] | undefined;
  for (let i = 0; i < m - 2; i++) {
    let a = (i + 1) % m;
    let c = (i + 3) % m;
    for (let j = i + 2; j < m; j++) {
      if (i === 0 && j === m - 1) continue;
      // Advance a between i..j to maximize tri(i, a, j)
      if (a <= i) a = i + 1;
      while (a + 1 < j && triArea(v[i], v[a + 1], v[j]) >= triArea(v[i], v[a], v[j])) a++;
      // Advance c between j..i (wrapped) to maximize tri(j, c, i)
      if (c <= j) c = (j + 1) % m;
      const nextC = (idx: number) => (idx + 1) % m;
      while (nextC(c) !== i && triArea(v[j], v[nextC(c)], v[i]) >= triArea(v[j], v[c], v[i])) {
        c = nextC(c);
      }
      const total = triArea(v[i], v[a], v[j]) + triArea(v[j], v[c], v[i]);
      if (total > bestArea) {
        bestArea = total;
        best = [v[i], v[a], v[j], v[c]];
      }
    }
  }
  return best ? orderQuadClockwise(best) : undefined;
}

/**
 * Fit the 4 true straight paper edges directly from the paper component's outer boundary
 * using outward normal classification + Hough line voting (fitEdges) + Mask IoU scoring.
 * Unlike a convex hull, this cleanly slices off any touching white pillow/clutter ear!
 */
function fitQuadFromMaskBoundary(
  labels: Int32Array,
  bestLabel: number,
  w: number,
  h: number,
): DocumentQuad | undefined {
  const sidePts: Point[][] = [[], [], [], []]; // 0:top, 1:right, 2:bottom, 3:left
  const isIn = (x: number, y: number) =>
    x >= 0 && x < w && y >= 0 && y < h && labels[y * w + x] === bestLabel ? 1 : 0;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (labels[idx] !== bestLabel) continue;
      if (
        labels[idx - 1] === bestLabel && labels[idx + 1] === bestLabel &&
        labels[idx - w] === bestLabel && labels[idx + w] === bestLabel
      ) continue;
      // Compute smooth outward normal over 5x5 neighborhood
      let gx = 0, gy = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const v = isIn(x + dx, y + dy);
          gx -= dx * v;
          gy -= dy * v;
        }
      }
      if (gx === 0 && gy === 0) continue;
      if (Math.abs(gy) >= Math.abs(gx)) {
        if (gy < 0) sidePts[0].push({ x, y }); // Top edge (normal points up)
        else sidePts[2].push({ x, y });        // Bottom edge (normal points down)
      } else {
        if (gx > 0) sidePts[1].push({ x: y, y: x }); // Right edge (u=y, v=x for fitEdges)
        else sidePts[3].push({ x: y, y: x });        // Left edge (u=y, v=x for fitEdges)
      }
    }
  }

  const topLines = fitEdges(sidePts[0], w, h);
  const rightLines = fitEdges(sidePts[1], h, w);
  const bottomLines = fitEdges(sidePts[2], w, h);
  const leftLines = fitEdges(sidePts[3], h, w);
  if (!topLines.length || !rightLines.length || !bottomLines.length || !leftLines.length) {
    return undefined;
  }

  // Evaluate candidate quads by true Mask IoU (sampled on a fast 3px stride)
  const stride = 3;
  let maskTotal = 0;
  for (let y = 0; y < h; y += stride) {
    for (let x = 0; x < w; x += stride) {
      if (labels[y * w + x] === bestLabel) maskTotal++;
    }
  }
  if (!maskTotal) return undefined;

  let bestQuad: DocumentQuad | undefined;
  let bestIou = 0;
  for (const top of topLines) for (const right of rightLines)
    for (const bottom of bottomLines) for (const left of leftLines) {
      const q: DocumentQuad = [
        intersection(top, left),
        intersection(top, right),
        intersection(bottom, right),
        intersection(bottom, left),
      ];
      if (!q.every(p => p.x >= -w * 0.04 && p.x <= w * 1.04 && p.y >= -h * 0.04 && p.y <= h * 1.04)) {
        continue;
      }
      // Require convex quad with decent angles
      let valid = true;
      for (let i = 0; i < 4; i++) {
        const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
        const ab = distance(a, b), bc = distance(b, c);
        if (ab < 0.16 * Math.min(w, h) || (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < 0.45 * ab * bc) {
          valid = false;
          break;
        }
      }
      if (!valid) continue;

      // Bounding box + fast half-plane point-in-quad IoU calculation
      const minX = Math.max(0, Math.floor(Math.min(q[0].x, q[1].x, q[2].x, q[3].x)));
      const maxX = Math.min(w - 1, Math.ceil(Math.max(q[0].x, q[1].x, q[2].x, q[3].x)));
      const minY = Math.max(0, Math.floor(Math.min(q[0].y, q[1].y, q[2].y, q[3].y)));
      const maxY = Math.min(h - 1, Math.ceil(Math.max(q[0].y, q[1].y, q[2].y, q[3].y)));
      let inter = 0, quadPix = 0;
      const e0x = q[1].x - q[0].x, e0y = q[1].y - q[0].y;
      const e1x = q[2].x - q[1].x, e1y = q[2].y - q[1].y;
      const e2x = q[3].x - q[2].x, e2y = q[3].y - q[2].y;
      const e3x = q[0].x - q[3].x, e3y = q[0].y - q[3].y;
      for (let y = minY; y <= maxY; y += stride) {
        for (let x = minX; x <= maxX; x += stride) {
          if (
            e0x * (y - q[0].y) - e0y * (x - q[0].x) >= 0 &&
            e1x * (y - q[1].y) - e1y * (x - q[1].x) >= 0 &&
            e2x * (y - q[2].y) - e2y * (x - q[2].x) >= 0 &&
            e3x * (y - q[3].y) - e3y * (x - q[3].x) >= 0
          ) {
            quadPix++;
            if (labels[y * w + x] === bestLabel) inter++;
          }
        }
      }
      if (!quadPix) continue;
      // Strongly penalize quad pixels that spill OUTSIDE the paper mask (wood/bed)!
      const precision = inter / quadPix;
      const iou = inter / (maskTotal + quadPix - inter);
      const score = iou * (0.4 + 0.6 * precision);
      if (precision >= 0.84 && score > bestIou) {
        bestIou = score;
        bestQuad = q;
      }
    }
  return bestQuad;
}

/**
 * Cue A (Primary): Center-Anchored Paper Color-Block Segmentation.
 * 1. Samples the dominant bright paper tone inside the central viewing region
 *    (ignoring dark printed text and colorful diagrams).
 * 2. Matches pixels across the frame by illumination-invariant chromaticity
 *    ((R-G, G-B) opponent tint) + luminance proximity to the center paper — so
 *    wheat/wood desks AND green beds/blankets are rejected completely!
 * 3. Fills enclosed text/chart holes inside the page, severs thin contact bridges
 *    via morphological opening, and selects ONLY the single connected paper block
 *    anchoring the center of the frame (ignoring unrelated white background clutter).
 * 4. Fits 4 straight trimmed edges onto the paper boundary for crisp A4 corners.
 */
function detectQuadByPaperSegmentation(
  rBuf: Uint8Array,
  gBuf: Uint8Array,
  bBuf: Uint8Array,
  gray: Uint8Array,
  w: number,
  h: number,
): { quad: DocumentQuad; score: number } | undefined {
  const n = w * h;

  // 1. Sample central subject region [28%..72%] to learn the true paper color under current light
  const cx0 = Math.floor(w * 0.28), cx1 = Math.ceil(w * 0.72);
  const cy0 = Math.floor(h * 0.28), cy1 = Math.ceil(h * 0.72);
  const centerSamples: { r: number; g: number; b: number; l: number; chroma: number }[] = [];
  for (let y = cy0; y < cy1; y += 2) {
    for (let x = cx0; x < cx1; x += 2) {
      const i = y * w + x;
      const r = rBuf[i], g = gBuf[i], b = bBuf[i], l = gray[i];
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      centerSamples.push({ r, g, b, l, chroma });
    }
  }
  if (centerSamples.length < 30) return undefined;

  // Keep bright, reasonably neutral pixels in the center (the actual blank paper between text lines!)
  const neutralCenter = centerSamples.filter(s => s.chroma <= 46);
  const pool = neutralCenter.length >= centerSamples.length * 0.22 ? neutralCenter : centerSamples;
  pool.sort((a, b) => a.l - b.l);
  // Quantile [62%..92%] avoids dark ink, colored charts, and specular glare
  const qStart = Math.floor(pool.length * 0.62);
  const qEnd = Math.max(qStart + 1, Math.floor(pool.length * 0.92));
  let sumR = 0, sumG = 0, sumB = 0, sumL = 0;
  for (let k = qStart; k < qEnd; k++) {
    sumR += pool[k].r; sumG += pool[k].g; sumB += pool[k].b; sumL += pool[k].l;
  }
  const qCount = qEnd - qStart;
  const pR = sumR / qCount, pG = sumG / qCount, pB = sumB / qCount, pL = sumL / qCount;
  if (pL < 85) return undefined; // Center is too dark to be a lit paper sheet

  // Illumination-invariant normalized chromaticity of the paper: (rg, gb)
  const pScale = Math.max(40, pR + pG + pB);
  const pChR = pR / pScale, pChG = pG / pScale, pChB = pB / pScale;

  // Estimate tight chromaticity spread among center paper pixels
  const centerTintDists: number[] = [];
  for (let k = qStart; k < qEnd; k++) {
    const s = pool[k];
    const sc = Math.max(40, s.r + s.g + s.b);
    const d = Math.hypot(s.r / sc - pChR, s.g / sc - pChG, s.b / sc - pChB);
    centerTintDists.push(d);
  }
  centerTintDists.sort((a, b) => a - b);
  const paperTintTol = clamp((centerTintDists[Math.floor(centerTintDists.length * 0.85)] ?? 0.01) * 2.4 + 0.022, 0.028, 0.062);

  // Measure outer border contrast against paper color (to calibrate adaptive luminance tolerance)
  let borderSimilar = 0, borderTotal = 0;
  const marginX = Math.max(2, Math.round(w * 0.04));
  const marginY = Math.max(2, Math.round(h * 0.04));
  const isPaperPixel = (i: number, lumaFloor: number, tintLimit: number) => {
    const r = rBuf[i], g = gBuf[i], b = bBuf[i], l = gray[i];
    if (l < lumaFloor) return false;
    const sc = Math.max(40, r + g + b);
    const tintDist = Math.hypot(r / sc - pChR, g / sc - pChG, b / sc - pChB);
    if (tintDist > tintLimit) return false;
    // Also reject pixels drastically darker or brighter-tinted than paper
    const dr = r - pR, dg = g - pG, db = b - pB;
    const rgbDist = Math.sqrt(dr * dr * 0.35 + dg * dg * 0.45 + db * db * 0.45);
    // Allow uneven desk-lamp shadow across the sheet while rejecting dark grey/wood desks
    return rgbDist < Math.max(58, pL * 0.42);
  };

  // Try strict-to-moderate paper thresholds; pick tighter tolerance if border is light-colored
  let lumaFloor = Math.max(78, pL * 0.66);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < marginX || x >= w - marginX || y < marginY || y >= h - marginY) {
        borderTotal++;
        if (isPaperPixel(y * w + x, lumaFloor, paperTintTol)) borderSimilar++;
      }
    }
  }
  // If >30% of the outer border also matched (e.g., light grey/cream table), tighten luma & tint!
  let activeTintTol = paperTintTol;
  if (borderTotal > 0 && borderSimilar / borderTotal > 0.3) {
    lumaFloor = Math.max(lumaFloor, pL * 0.8);
    activeTintTol = Math.min(paperTintTol, 0.026);
  }

  // 2. Build raw paper-color mask
  const rawMask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (isPaperPixel(i, lumaFloor, activeTintTol)) rawMask[i] = 1;
  }

  // 3. Morphological helper (3x3 dilate/erode)
  const dilate = (src: Uint8Array, rad: number) => {
    const tmpX = new Uint8Array(n);
    const out = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let run = 0;
      for (let x = 0; x < Math.min(rad, w); x++) run += src[row + x];
      for (let x = 0; x < w; x++) {
        if (x + rad < w) run += src[row + x + rad];
        if (x - rad - 1 >= 0) run -= src[row + x - rad - 1];
        if (run > 0) tmpX[row + x] = 1;
      }
    }
    for (let x = 0; x < w; x++) {
      let run = 0;
      for (let y = 0; y < Math.min(rad, h); y++) run += tmpX[y * w + x];
      for (let y = 0; y < h; y++) {
        if (y + rad < h) run += tmpX[(y + rad) * w + x];
        if (y - rad - 1 >= 0) run -= tmpX[(y - rad - 1) * w + x];
        if (run > 0) out[y * w + x] = 1;
      }
    }
    return out;
  };
  const erode = (src: Uint8Array, rad: number) => {
    const inv = new Uint8Array(n);
    for (let i = 0; i < n; i++) inv[i] = src[i] ? 0 : 1;
    const d = dilate(inv, rad);
    for (let i = 0; i < n; i++) d[i] = d[i] ? 0 : 1;
    return d;
  };

  // Close small gaps from dense text lines (rad=2), then open (rad=2) to sever thin bridges to background white clutter
  const closed = erode(dilate(rawMask, 2), 2);
  const opened = dilate(erode(closed, 2), 2);

  // Fill ALL interior holes (large photos/charts/diagrams enclosed completely inside the paper!)
  // Flood-fill "outside" starting from all 0-pixels on the outer frame border
  const outside = new Uint8Array(n);
  const queue = new Int32Array(n);
  let qHead = 0, qTail = 0;
  for (let x = 0; x < w; x++) {
    if (!opened[x]) { outside[x] = 1; queue[qTail++] = x; }
    const bIdx = (h - 1) * w + x;
    if (!opened[bIdx] && !outside[bIdx]) { outside[bIdx] = 1; queue[qTail++] = bIdx; }
  }
  for (let y = 1; y < h - 1; y++) {
    const lIdx = y * w, rIdx = y * w + (w - 1);
    if (!opened[lIdx] && !outside[lIdx]) { outside[lIdx] = 1; queue[qTail++] = lIdx; }
    if (!opened[rIdx] && !outside[rIdx]) { outside[rIdx] = 1; queue[qTail++] = rIdx; }
  }
  while (qHead < qTail) {
    const idx = queue[qHead++];
    const x = idx % w, y = (idx - x) / w;
    if (x > 0 && !opened[idx - 1] && !outside[idx - 1]) { outside[idx - 1] = 1; queue[qTail++] = idx - 1; }
    if (x + 1 < w && !opened[idx + 1] && !outside[idx + 1]) { outside[idx + 1] = 1; queue[qTail++] = idx + 1; }
    if (y > 0 && !opened[idx - w] && !outside[idx - w]) { outside[idx - w] = 1; queue[qTail++] = idx - w; }
    if (y + 1 < h && !opened[idx + w] && !outside[idx + w]) { outside[idx + w] = 1; queue[qTail++] = idx + w; }
  }
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = outside[i] ? 0 : 1;

  // 4. Connected components — strongly prioritize the single component anchored at the CENTER of the frame!
  const labels = new Int32Array(n);
  let bestLabel = 0, bestCount = 0, bestRank = 0;
  let nextLabel = 1;
  const cXLo = Math.floor(w * 0.3), cXHi = Math.ceil(w * 0.7);
  const cYLo = Math.floor(h * 0.3), cYHi = Math.ceil(h * 0.7);

  for (let i = 0; i < n; i++) {
    if (!mask[i] || labels[i]) continue;
    const label = nextLabel++;
    let head = 0, tail = 0;
    labels[i] = label;
    queue[tail++] = i;
    let centerHits = 0;
    let touchL = false, touchR = false, touchT = false, touchB = false;
    while (head < tail) {
      const idx = queue[head++];
      const x = idx % w, y = (idx - x) / w;
      if (x >= cXLo && x < cXHi && y >= cYLo && y < cYHi) centerHits++;
      if (x === 0) touchL = true;
      if (x === w - 1) touchR = true;
      if (y === 0) touchT = true;
      if (y === h - 1) touchB = true;
      if (x > 0 && mask[idx - 1] && !labels[idx - 1]) { labels[idx - 1] = label; queue[tail++] = idx - 1; }
      if (x + 1 < w && mask[idx + 1] && !labels[idx + 1]) { labels[idx + 1] = label; queue[tail++] = idx + 1; }
      if (y > 0 && mask[idx - w] && !labels[idx - w]) { labels[idx - w] = label; queue[tail++] = idx - w; }
      if (y + 1 < h && mask[idx + w] && !labels[idx + w]) { labels[idx + w] = label; queue[tail++] = idx + w; }
    }
    const touchesAllFour = (touchL ? 1 : 0) + (touchR ? 1 : 0) + (touchT ? 1 : 0) + (touchB ? 1 : 0);
    if (touchesAllFour === 4 && tail > n * 0.88) continue;
    // Must overlap the central subject zone so background white pillows/walls are ignored!
    if (centerHits < 12) continue;
    const rank = centerHits * 3 + tail;
    if (rank > bestRank) { bestRank = rank; bestCount = tail; bestLabel = label; }
  }

  const areaFrac = bestCount / n;
  if (!bestLabel || areaFrac < 0.08 || areaFrac > 0.94) return undefined;

  // 5. Fit 4 straight paper edges via boundary-normal Hough lines + Mask IoU (slices off touching white clutter!),
  // falling back to convex hull max-area quad only if Hough lines are incomplete.
  let pxQuad = fitQuadFromMaskBoundary(labels, bestLabel, w, h);
  if (!pxQuad) {
    const boundary: Point[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (labels[idx] !== bestLabel) continue;
        if (
          x === 0 || x === w - 1 || y === 0 || y === h - 1 ||
          labels[idx - 1] !== bestLabel || labels[idx + 1] !== bestLabel ||
          labels[idx - w] !== bestLabel || labels[idx + w] !== bestLabel
        ) {
          boundary.push({ x, y });
        }
      }
    }
    pxQuad = maxAreaQuadOnHull(convexHull(boundary));
  }
  if (!pxQuad) return undefined;

  const qArea = quadArea(pxQuad);
  if (qArea < 0.08 * n || qArea > 0.95 * n) return undefined;
  const fillRatio = Math.min(1, bestCount / Math.max(1, qArea));
  if (fillRatio < 0.68) return undefined;

  for (let i = 0; i < 4; i++) {
    const a = pxQuad[i], b = pxQuad[(i + 1) % 4], c = pxQuad[(i + 2) % 4];
    const ab = distance(a, b), bc = distance(b, c);
    if (ab < 0.16 * Math.min(w, h)) return undefined;
    const crossVal = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (crossVal < 0.42 * ab * bc) return undefined;
  }

  // Slight 0.5% inward inset so zero desk/bed sliver leaks onto the cropped edge
  const cx = pxQuad.reduce((s, p) => s + p.x, 0) / 4;
  const cy = pxQuad.reduce((s, p) => s + p.y, 0) / 4;
  const normalized = pxQuad.map(p => ({
    x: clamp((p.x + 0.5 - Math.sign(p.x - cx) * 0.8) / w),
    y: clamp((p.y + 0.5 - Math.sign(p.y - cy) * 0.8) / h),
  })) as DocumentQuad;
  if (!validQuad(normalized)) return undefined;

  const topW = distance(normalized[0], normalized[1]);
  const botW = distance(normalized[3], normalized[2]);
  const leftH = distance(normalized[0], normalized[3]);
  const rightH = distance(normalized[1], normalized[2]);
  const ratio = ((topW + botW) / 2) / Math.max(1e-4, (leftH + rightH) / 2);
  if (ratio < 0.36 || ratio > 2.6) return undefined;
  const a4Bonus = ratio >= 0.55 && ratio <= 1.75 ? 1.25 : 0.9;
  return { quad: normalized, score: fillRatio * Math.min(areaFrac, 0.88) * a4Bonus * 5.2 };
}

export function detectQuadFromRgba(data: Pixels, width: number, height: number): DocumentQuad | undefined {
  const scale = Math.min(1, 280 / Math.max(width, height));
  const w = Math.round(width * scale), h = Math.round(height * scale);
  if (Math.min(w, h) < 40) return;

  const rBuf = new Uint8Array(w * h);
  const gBuf = new Uint8Array(w * h);
  const bBuf = new Uint8Array(w * h);
  const gray = new Uint8Array(w * h);

  // Four-point box average per cell suppresses sensor noise and fine text strokes
  for (let y = 0; y < h; y++) {
    const rowA = Math.floor((y + 0.25) * height / h) * width;
    const rowB = Math.floor((y + 0.75) * height / h) * width;
    for (let x = 0; x < w; x++) {
      const x1 = Math.floor((x + 0.25) * width / w), x2 = Math.floor((x + 0.75) * width / w);
      const a = (rowA + x1) * 4, b = (rowA + x2) * 4, c = (rowB + x1) * 4, d = (rowB + x2) * 4;
      const r = (data[a] + data[b] + data[c] + data[d]) >> 2;
      const g = (data[a + 1] + data[b + 1] + data[c + 1] + data[d + 1]) >> 2;
      const bl = (data[a + 2] + data[b + 2] + data[c + 2] + data[d + 2]) >> 2;
      const idx = y * w + x;
      rBuf[idx] = r; gBuf[idx] = g; bBuf[idx] = bl;
      gray[idx] = luma(r, g, bl);
    }
  }

  // Cue A (Primary): Center-Anchored Paper Color-Block Segmentation.
  // Rejects multi-color backgrounds (wood desk + green bed/blanket) and disconnected
  // white background clutter while locking cleanly onto the central A4 document sheet.
  const segCandidate = detectQuadByPaperSegmentation(rBuf, gBuf, bBuf, gray, w, h);
  if (segCandidate) return segCandidate.quad;

  // Cue B (Fallback for white-on-white / low-chroma scenes): Pre-smoothed multi-channel edge detector
  const smoothR = new Float32Array(rBuf);
  const smoothG = new Float32Array(gBuf);
  const smoothB = new Float32Array(bBuf);
  const tmp = new Float32Array(w * h);
  blur(smoothR, tmp, w, h, 1);
  blur(smoothG, tmp, w, h, 1);
  blur(smoothB, tmp, w, h, 1);

  const magnitude = new Uint16Array(w * h);
  const direction = new Int8Array(w * h);
  const magHist = new Uint32Array(512);
  let validMagCount = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const sobel = (ch: Float32Array) => {
        const diag = ch[i + w + 1] - ch[i - w - 1];
        const cross = ch[i - w + 1] - ch[i + w - 1];
        const dx = diag + cross + 2 * (ch[i + 1] - ch[i - 1]);
        const dy = diag - cross + 2 * (ch[i + w] - ch[i - w]);
        return { dx, dy, mag: Math.hypot(dx, dy) };
      };
      const sr = sobel(smoothR), sg = sobel(smoothG), sb = sobel(smoothB);
      const bestCh = sr.mag >= sg.mag && sr.mag >= sb.mag ? sr : sg.mag >= sb.mag ? sg : sb;
      const gVal = Math.min(511, Math.round(bestCh.mag));
      magnitude[i] = gVal;
      direction[i] = Math.abs(bestCh.dx) > Math.abs(bestCh.dy)
        ? (bestCh.dx > 0 ? 3 : 1)
        : (bestCh.dy > 0 ? 0 : 2);
      magHist[gVal]++;
      validMagCount++;
    }
  }
  // Percentile threshold (top 18% of gradients, bounded [36, 130]) resists text-heavy pages
  let acc = 0, pctBin = 48;
  for (let b = 511; b >= 0; b--) {
    acc += magHist[b];
    if (acc >= validMagCount * 0.18) { pctBin = b; break; }
  }
  const threshold = clamp(pctBin, 36, 130);

  const colorStep = (iIn: number, iOut: number) => {
    const dr = rBuf[iIn] - rBuf[iOut];
    const dg = gBuf[iIn] - gBuf[iOut];
    const db = bBuf[iIn] - bBuf[iOut];
    return Math.sqrt(dr * dr * 0.35 + dg * dg * 0.45 + db * db * 0.45);
  };

  const edges = [0, 1, 2, 3].map(side => {
    const horizontal = side % 2 === 0;
    const length = horizontal ? w : h, depth = horizontal ? h : w;
    const step = side === 0 || side === 3 ? 1 : -1;
    const delta = (horizontal ? w : 1) * step;
    const points: Point[] = [];
    for (let u = 2; u < length - 2; u++) {
      let found = 0;
      for (let d = 2; d < depth * 0.57; d++) {
        const v = step > 0 ? d : depth - 1 - d;
        const i = horizontal ? v * w + u : u * w + v;
        const gVal = magnitude[i];
        if (gVal < threshold || direction[i] !== side || gVal <= magnitude[i - delta] || gVal < magnitude[i + delta]) continue;
        const insideIdx = i + 2 * delta, outsideIdx = i - 2 * delta;
        if (insideIdx < 0 || insideIdx >= gray.length || outsideIdx < 0 || outsideIdx >= gray.length) continue;
        const lumaDiff = gray[insideIdx] - gray[outsideIdx];
        if (gray[insideIdx] < 85 || (lumaDiff < 12 && colorStep(insideIdx, outsideIdx) < 16)) continue;
        points.push({ x: u, y: v });
        if (++found >= 2) break;
        d += 4;
      }
    }
    return fitEdges(points, length, depth);
  });

  let edgeCandidate: { quad: DocumentQuad; score: number } | undefined;
  if (!edges.some(lines => !lines.length)) {
    const idxAt = (x: number, y: number) => clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1);
    let bestScore = 0;
    for (const top of edges[0]) for (const right of edges[1])
      for (const bottom of edges[2]) for (const left of edges[3]) {
        const quad: DocumentQuad = [
          intersection(top, left), intersection(top, right),
          intersection(bottom, right), intersection(bottom, left),
        ];
        let area = 0, support = 0;
        const plausible = quad.every((a, i) => {
          const b = quad[(i + 1) % 4], c = quad[(i + 2) % 4];
          const dx = b.x - a.x, dy = b.y - a.y, len = distance(a, b);
          if (a.x < 0 || a.x > w - 1 || a.y < 0 || a.y > h - 1 || len < 0.2 * Math.min(w, h)) return false;
          if (dx * (c.y - b.y) - dy * (c.x - b.x) < 0.5 * len * distance(b, c)) return false;
          area += (a.x * b.y - a.y * b.x) / 2;
          let hits = 0;
          const nx = -dy / len, ny = dx / len;
          for (let j = 0; j < 40; j++) {
            const t = (j + 1) / 41;
            const x = a.x + dx * t, y = a.y + dy * t;
            const inIdx = idxAt(x + nx * 3, y + ny * 3);
            const outIdx = idxAt(x - nx * 3, y - ny * 3);
            const farIdx = idxAt(x - nx * 10, y - ny * 10);
            const lDiff = gray[inIdx] - gray[outIdx];
            const cDiff = colorStep(inIdx, outIdx);
            const farDiff = colorStep(inIdx, farIdx);
            if (gray[inIdx] > 85 && (lDiff > 12 || cDiff > 16) && (gray[inIdx] - gray[farIdx] > 8 || farDiff > 14)) hits++;
          }
          support += hits / 40;
          return hits >= 22; // 55% edge tolerance handles fingers & book shadows
        });
        const areaFrac = area / (w * h);
        if (!plausible || areaFrac < 0.12 || support < 2.6 || areaFrac * support <= bestScore) continue;
        const normalized = quad.map(p => ({
          x: clamp((p.x + 0.5) / w),
          y: clamp((p.y + 0.5) / h),
        })) as DocumentQuad;
        if (validQuad(normalized)) {
          bestScore = areaFrac * support;
          edgeCandidate = { quad: normalized, score: bestScore };
        }
      }
  }

  return edgeCandidate?.quad;
}

function projectiveMap(quad: DocumentQuad, width: number, height: number) {
  // Pixel boundaries, not centers: an identity warp must reproduce every sample.
  const [a, b, c, d] = quad.map(p => ({ x: p.x * width, y: p.y * height }));
  const dx1 = b.x - c.x, dy1 = b.y - c.y, dx2 = d.x - c.x, dy2 = d.y - c.y;
  const dx3 = a.x - b.x + c.x - d.x, dy3 = a.y - b.y + c.y - d.y;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / det;
  const h = (dx1 * dy3 - dx3 * dy1) / det;
  const xx = b.x * (1 + g) - a.x, xy = d.x * (1 + h) - a.x;
  const yx = b.y * (1 + g) - a.y, yy = d.y * (1 + h) - a.y;

  // Recover the aspect from orthogonal page axes for a centered pinhole camera.
  // Nearly affine/one-axis views cannot constrain focal length reliably.
  const ux = xx - g * width / 2, uy = yx - g * height / 2;
  const vx = xy - h * width / 2, vy = yy - h * height / 2;
  const f2 = -(ux * vx + uy * vy) / (g * h);
  const horizontal = Math.max(distance(a, b), distance(d, c));
  const vertical = Math.max(distance(a, d), distance(b, c));
  const span = Math.max(width, height);
  let ratio = horizontal / vertical;
  if (Math.abs(g * h) > 0.001 && f2 > (0.35 * span) ** 2 && f2 < (3 * span) ** 2) {
    const inferred = Math.sqrt((ux * ux + uy * uy + f2 * g * g) / (vx * vx + vy * vy + f2 * h * h));
    if (inferred > ratio * 0.6 && inferred < ratio * 1.7) ratio = inferred;
  }
  return { xx, xy, yx, yy, x0: a.x, y0: a.y, g, h, ratio, extent: Math.max(horizontal, vertical) };
}

export function warpPerspectiveRgba(
  source: ImageData, quad: DocumentQuad, maxDimension: number, rotation: ProcessImageRequest['rotation'] = 0,
  framing?: { ratio: number; extent: number },
): ImageData {
  if (!validQuad(quad)) throw new RangeError('文件四角位置無效。');
  const { data, width, height } = source;
  const map = projectiveMap(quad, width, height);
  const { xx, xy, yx, yy, x0, y0, g, h } = map;
  const { ratio, extent } = framing ?? map;
  const size = Math.min(maxDimension, extent);
  const w = Math.max(1, Math.round(size * Math.min(1, ratio)));
  const hOut = Math.max(1, Math.round(size / Math.max(1, ratio)));
  const swap = rotation === 90 || rotation === 270;
  const result = new ImageData(swap ? hOut : w, swap ? w : hOut);
  const out = result.data;
  for (let y = 0; y < hOut; y++) {
    const v = (y + 0.5) / hOut;
    let outIndex = rotation === 90 ? hOut - 1 - y : rotation === 180 ? w * (hOut - y) - 1
      : rotation === 270 ? (w - 1) * hOut + y : y * w;
    const step = rotation === 90 ? hOut : rotation === 180 ? -1 : rotation === 270 ? -hOut : 1;
    for (let x = 0; x < w; x++, outIndex += step) {
      const u = (x + 0.5) / w, inv = 1 / (1 + g * u + h * v);
      const sx = clamp((xx * u + xy * v + x0) * inv - 0.5, 0, width - 1);
      const sy = clamp((yx * u + yy * v + y0) * inv - 0.5, 0, height - 1);
      const ix = Math.floor(sx), iy = Math.floor(sy);
      const dx = sx - ix, dy = sy - iy;
      const a = 4 * (iy * width + ix), b = ix + 1 < width ? a + 4 : a;
      const c = iy + 1 < height ? a + 4 * width : a, d = c + b - a;
      for (let k = 0; k < 3; k++) {
        const top = data[a + k] * (1 - dx) + data[b + k] * dx;
        const bottom = data[c + k] * (1 - dx) + data[d + k] * dx;
        out[outIndex * 4 + k] = top * (1 - dy) + bottom * dy;
      }
      out[outIndex * 4 + 3] = 255;
    }
  }
  return result;
}

// Running-sum separable blur. Shorten the window at the edge instead of
// reflecting dark border pixels back into the background estimate.
function blur(field: Float32Array, scratch: Float32Array, w: number, h: number, radius: number) {
  function pass(src: Float32Array, dst: Float32Array, rows: number, length: number, rowStep: number, step: number) {
    for (let row = 0; row < rows; row++) {
      const start = row * rowStep;
      let sum = 0;
      for (let x = 0; x < Math.min(radius, length); x++) sum += src[start + x * step];
      for (let x = 0; x < length; x++) {
        if (x + radius < length) sum += src[start + (x + radius) * step];
        if (x > radius) sum -= src[start + (x - radius - 1) * step];
        dst[start + x * step] = sum / (Math.min(length, x + radius + 1) - Math.max(0, x - radius));
      }
    }
  }
  pass(field, scratch, h, w, w, 1);
  pass(scratch, field, w, h, 1, w);
}

function saturation(r: number, g: number, b: number) {
  const hi = Math.max(r, g, b), delta = hi - Math.min(r, g, b);
  // Warm/ivory desk-lit book paper typically has chroma <= 32 and S <= 0.14;
  // real illustrations, charts, photos and highlighters exceed this cleanly.
  return smooth(22, 56, delta) * smooth(0.14, 0.28, delta / Math.max(1, hi));
}

// Follow smooth changes from bright paper into shadow. A dim region is not
// necessarily a picture: a desk lamp can leave half a text page in midtones.
// Brightest samples bridge narrow strokes without crossing photo boundaries.
function tracePaper(
  peaks: Uint8Array,
  tint: Int16Array,
  chroma: Float32Array,
  w: number,
  white: number,
) {
  const paper = new Uint8Array(peaks.length);
  const queue = new Int32Array(peaks.length);
  let end = 0;
  const h = peaks.length / w;
  let marginPeak = 0;
  for (let i = 0; i < peaks.length; i++) {
    const x = i % w, y = Math.floor(i / w);
    const margin = x < 0.05 * w || x >= 0.95 * w || y < 0.05 * h || y >= 0.95 * h;
    if (margin && chroma[i] < 0.25 && peaks[i] > marginPeak) marginPeak = peaks[i];
  }
  const seedFloor = Math.max(white * 0.58, marginPeak > 0 ? marginPeak * 0.78 : white - 28);
  for (let i = 0; i < peaks.length; i++) {
    const x = i % w, y = Math.floor(i / w);
    const margin = x < 0.05 * w || x >= 0.95 * w || y < 0.05 * h || y >= 0.95 * h;
    if (margin && chroma[i] < 0.25 && peaks[i] >= seedFloor) {
      paper[i] = 1;
      queue[end++] = i;
    }
  }
  if (!end) {
    for (let i = 0; i < peaks.length; i++) {
      if (chroma[i] >= 0.25 || peaks[i] < white - 14) continue;
      paper[i] = 1;
      queue[end++] = i;
    }
  }
  const offsets = [-1, 1, -w, w];
  for (let head = 0; head < end; head++) {
    const i = queue[head];
    for (const step of offsets) {
      const j = i + step;
      if (j < 0 || j >= peaks.length || paper[j] || peaks[j] < white * 0.36 || chroma[j] >= 0.35) continue;
      if (Math.abs(step) === 1 && Math.abs(j % w - i % w) > 1) continue;
      if (Math.abs(peaks[i] - peaks[j]) <= 12 && Math.abs(tint[i] - tint[j]) <= 14) {
        paper[j] = 1;
        queue[end++] = j;
      }
    }
  }
  return paper;
}

function enhance(image: ImageData, mode: Exclude<ScanFilterMode, 'original'>): boolean {
  const { data, width, height } = image;
  const count = width * height;
  // Keep only a one-byte full-resolution plane. Estimate illumination and
  // texture on a reduced grid, then interpolate continuously across tile edges.
  const block = Math.max(1, Math.ceil(Math.max(width, height) / 500));
  const w = Math.ceil(width / block), h = Math.ceil(height / block);
  const lum = new Uint8Array(count), histogram = new Uint32Array(256);
  const background = new Float32Array(w * h), weights = new Float32Array(w * h);
  const mask = new Float32Array(w * h), scratch = new Float32Array(w * h);
  for (let i = 0; i < count; i++) {
    const j = i * 4;
    const y = Math.round(luma(data[j], data[j + 1], data[j + 2]));
    lum[i] = y;
    histogram[y]++;
  }
  let white = 255, above = 0;
  while (white > 0 && (above += histogram[white]) < count * 0.07) white--;
  let red = 0, green = 0, blue = 0, whiteCount = 0;
  for (let y = 0; y < count; y += 4) {
    if (lum[y] < Math.max(112, white - 12)) continue;
    const j = y * 4, r = data[j], g = data[j + 1], b = data[j + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 44) continue;
    red += r; green += g; blue += b; whiteCount++;
  }
  const ref = luma(red, green, blue);
  const balance = (sum: number) => whiteCount > count * 0.002 ? clamp(ref / sum, 0.89, 1.13) : 1;
  const wr = balance(red), wg = balance(green), wb = balance(blue);
  const mid = new Float32Array(w * h), peaks = new Uint8Array(w * h);
  const tint = new Int16Array(w * h);
  const dark = new Float32Array(w * h);
  for (let by = 0; by < h; by++) {
    for (let bx = 0; bx < w; bx++) {
      const cell = by * w + bx;
      let energy = 0, weighted = 0, midtones = 0, color = 0, samples = 0;
      for (let y = by * block; y < Math.min(height, (by + 1) * block); y++) {
        for (let x = bx * block; x < Math.min(width, (bx + 1) * block); x++) {
          const i = y * width + x, j = i * 4, value = lum[i];
          if (value > peaks[cell]) {
            peaks[cell] = value;
            tint[cell] = data[j] - data[j + 2];
          }
          if (value < white * 0.39) dark[cell]++;
          // Weight bright samples more heavily so thin ink never darkens the paper model.
          const v = value / 255, v2 = v * v, weight = 0.0001 + v2 * v2 * v2;
          energy += weight;
          weighted += value * weight;
          const chroma = saturation(data[j] * wr, data[j + 1] * wg, data[j + 2] * wb);
          color += chroma;
          midtones += smooth(18, 55, value) * (1 - smooth(0.71 * white, 0.88 * white, value));
          samples++;
        }
      }
      background[cell] = weighted / samples;
      weights[cell] = energy / samples;
      mid[cell] = midtones / samples;
      mask[cell] = color / samples;
      dark[cell] /= samples;
    }
  }
  const radius = Math.max(2, Math.round(w * 0.05));
  const detail = Math.max(1, Math.round(Math.min(w, h) * 0.012));
  const paperCells = tracePaper(peaks, tint, mask, w, white);
  for (let i = 0; i < mid.length; i++) {
    mid[i] = paperCells[i] ? 0 : Math.max(mid[i], 0.65 * smooth(25, 90, peaks[i]));
    // Keep only a small contribution from isolated midtones where no
    // nearby paper is visible. Never normalize a photograph against itself.
    if (!paperCells[i] || mask[i] > 0.5) {
      background[i] *= 0.002;
      weights[i] *= 0.002;
    }
  }
  blur(background, scratch, w, h, radius);
  blur(weights, scratch, w, h, radius);
  blur(mid, scratch, w, h, detail);
  blur(dark, scratch, w, h, detail);
  blur(mask, scratch, w, h, detail);
  for (let i = 0; i < mask.length; i++) {
    background[i] = Math.max(white * 0.38, background[i] / Math.max(weights[i], 1e-8));
    const photo = smooth(0.24, 0.57, mid[i]);
    const halftone = smooth(0.32, 0.58, dark[i]);
    mask[i] = Math.max(photo, halftone, smooth(0.04, 0.37, mask[i]));
  }
  blur(mask, scratch, w, h, detail);
  blur(background, scratch, w, h, Math.max(1, Math.round(radius * 0.4)));

  let protectedPixels = 0;
  for (let y = 0; y < height; y++) {
    const by = clamp((y + 0.5) / block - 0.5, 0, h - 1);
    const row = Math.floor(by), fy = by - row;
    for (let x = 0; x < width; x++) {
      const i = y * width + x, j = 4 * i;
      const bx = clamp((x + 0.5) / block - 0.5, 0, w - 1);
      const col = Math.floor(bx), fx = bx - col;
      const a = row * w + col, b = col < w - 1 ? a + 1 : a;
      const c = row < h - 1 ? a + w : a, d = c + b - a;
      const bg = ((1 - fx) * background[a] + fx * background[b]) * (1 - fy) +
        ((1 - fx) * background[c] + fx * background[d]) * fy;
      const areaMask = ((1 - fx) * mask[a] + fx * mask[b]) * (1 - fy) +
        ((1 - fx) * mask[c] + fx * mask[d]) * fy;
      const value = lum[i];
      const cell = Math.floor(y / block) * w + Math.floor(x / block);
      const r = data[j] * wr, g = data[j + 1] * wg, blueValue = data[j + 2] * wb;
      // Edge-aware upsampling: a smooth mask alone would cast a gray halo
      // onto shadowed white paper along the edge of a high-contrast chart.
      const onPaper = paperCells[cell] * (1 - smooth(4, 20, peaks[cell] - value));
      const dense = smooth(0.13, 0.53, areaMask);
      const protect = Math.max(dense * (1 - onPaper), saturation(r, g, blueValue));
      if (protect > 0.5) protectedPixels++;
      const neighbors = (lum[x ? i - 1 : i] + lum[x + 1 < width ? i + 1 : i] +
        lum[y ? i - width : i] + lum[y + 1 < height ? i + width : i]) / 4;
      const sharpen = clamp(value - neighbors, -35, 35);
      const norm = clamp(value * 246 / Math.max(40, bg), 0, 255);
      if (mode === 'bw') {
        const ink = 255 * smooth(105, 222, norm + 0.65 * sharpen);
        data[j] = data[j + 1] = data[j + 2] = ink;
        continue;
      }
      const tone = clamp(norm + 0.42 * sharpen, 0, 255);
      // Clean soft-white luminous paper (#F9FAF9) with crisp dark ink (#0E0E10)
      const paper = 10 + 242 * smooth(42, 224, tone);
      // Inside photos use the measured page white, never divide by the
      // picture's own mean. That would turn neutral midtones into white paper.
      const reference = bg * (1 - protect) + Math.max(white, 205) * protect;
      const gain = clamp(1 + (249 / Math.max(40, reference) - 1) * (0.68 - 0.36 * protect), 0.98, 1.32);
      const blend = mode === 'vivid' ? 1 : protect;
      const base = (1 - blend) * paper - 2 * blend;
      const colorGain = gain * blend * 1.012;
      const neutral = 1 - smooth(1, 12, Math.max(data[j], data[j + 1], data[j + 2]) -
        Math.min(data[j], data[j + 1], data[j + 2]));
      data[j] = base + (r + (data[j] - r) * neutral) * colorGain;
      data[j + 1] = base + (g + (data[j + 1] - g) * neutral) * colorGain;
      data[j + 2] = base + (blueValue + (data[j + 2] - blueValue) * neutral) * colorGain;
    }
  }
  return protectedPixels > count * 0.025;
}

type Canvas = HTMLCanvasElement | OffscreenCanvas;
const inWorker = typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope;
function canvasFor(width: number, height: number) {
  const canvas: Canvas = inWorker ? new OffscreenCanvas(width, height) : document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error('無法建立圖片畫布。');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  return { canvas, ctx };
}

function jpeg(canvas: Canvas, quality: number): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/jpeg', quality });
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('無法儲存掃描圖片。')), 'image/jpeg', quality);
  });
}

async function decode(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (inWorker) return createImageBitmap(blob);
  // Use the native image decoder on older Safari/WebViews without ImageBitmap.
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('無法讀取圖片，請檢查檔案格式。'));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function inspect(
  source: ImageBitmap | HTMLImageElement, scale: number,
  region = { x: 0, y: 0, width: source.width, height: source.height },
) {
  const width = Math.max(1, Math.round(region.width * scale));
  const height = Math.max(1, Math.round(region.height * scale));
  const { canvas, ctx } = canvasFor(width, height);
  try {
    ctx.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function preparePage(source: ImageBitmap | HTMLImageElement, req: ProcessImageRequest) {
  const { width, height } = source;
  const max = req.maxDimension ?? 2200;
  const rotation = req.rotation ?? 0;
  if (!Number.isFinite(max) || max < 1 || !width || !height) throw new RangeError('圖片尺寸無效。');
  const extent = Math.max(width, height);
  let quad = req.quad;
  if (req.autoDetectQuad) {
    // Detect directly on the captured frame first to avoid preview-vs-photo aspect mismatch,
    // falling back to a live preview quad if the captured frame was momentarily blurred.
    const preview = inspect(source, Math.min(1, 360 / extent));
    const fresh = detectQuadFromRgba(preview.data, preview.width, preview.height);
    quad = fresh ?? req.quad;
  }
  if (quad && validQuad(quad)) {
    // Read only the crop's bounding box at native resolution where possible.
    // Compute camera geometry before cropping so the principal point is unchanged.
    const framing = projectiveMap(quad, width, height);
    const xs = quad.map(p => p.x * width), ys = quad.map(p => p.y * height);
    const x = Math.floor(Math.min(...xs)), y = Math.floor(Math.min(...ys));
    const region = { x, y, width: Math.ceil(Math.max(...xs)) - x, height: Math.ceil(Math.max(...ys)) - y };
    const local = quad.map((_, i) => ({
      x: (xs[i] - x) / region.width, y: (ys[i] - y) / region.height,
    })) as DocumentQuad;
    const scale = Math.min(1, max * 1.15 / framing.extent);
    const pixels = warpPerspectiveRgba(inspect(source, scale, region), local, max, rotation, framing);
    return { ...canvasFor(pixels.width, pixels.height), pixels, detectedQuad: quad };
  }
  const scale = Math.min(1, max / extent);
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const swap = rotation === 90 || rotation === 270;
  const { canvas, ctx } = canvasFor(swap ? h : w, swap ? w : h);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(rotation * Math.PI / 180);
  ctx.drawImage(source, -w / 2, -h / 2, w, h);
  ctx.resetTransform();
  return { canvas, ctx, pixels: undefined, detectedQuad: undefined };
}

export async function runImagePipeline(req: ProcessImageRequest): Promise<ProcessImageResult> {
  const start = performance.now();
  const image = await decode(req.blob);
  let page: ReturnType<typeof preparePage>;
  try {
    page = preparePage(image, req);
  } finally {
    if ('close' in image) image.close();
  }
  const { canvas, ctx, detectedQuad } = page;
  const { width, height } = canvas;
  let hasIllustrationRegions = false;
  try {
    if (req.filter !== 'original') {
      const pixels = page.pixels ?? ctx.getImageData(0, 0, width, height);
      hasIllustrationRegions = enhance(pixels, req.filter);
      ctx.putImageData(pixels, 0, 0);
    } else if (page.pixels) {
      ctx.putImageData(page.pixels, 0, 0);
    }
    const processedBlob = await jpeg(canvas, 0.88);
    const scale = Math.min(1, 320 / Math.max(width, height));
    const thumb = canvasFor(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    try {
      thumb.ctx.drawImage(canvas, 0, 0, thumb.canvas.width, thumb.canvas.height);
      const thumbnailBlob = await jpeg(thumb.canvas, 0.78);
      return {
        processedBlob, thumbnailBlob, width, height, detectedQuad, hasIllustrationRegions,
        processingMs: performance.now() - start,
      };
    } finally {
      thumb.canvas.width = thumb.canvas.height = 0;
    }
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export type ImageWorkerReply =
  | { id: number; result: ProcessImageResult }
  | { id: number; error: string; unsupported: boolean };

if (inWorker) {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  scope.onmessage = async (event: MessageEvent<{ id: number; req: ProcessImageRequest }>) => {
    const { id, req } = event.data;
    try {
      const result = await runImagePipeline(req);
      scope.postMessage({ id, result } satisfies ImageWorkerReply);
    } catch (error) {
      scope.postMessage({
        id, error: error instanceof Error ? error.message : String(error),
        unsupported: typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined' ||
          error instanceof TypeError || (error instanceof DOMException && error.name === 'NotSupportedError'),
      } satisfies ImageWorkerReply);
    }
  };
}

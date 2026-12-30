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

export function detectQuadFromRgba(data: Pixels, width: number, height: number): DocumentQuad | undefined {
  const scale = Math.min(1, 360 / Math.max(width, height));
  const w = Math.round(width * scale), h = Math.round(height * scale);
  if (Math.min(w, h) < 40) return;
  const gray = new Uint8Array(w * h);
  // Four samples per cell bound preview work even with a full-resolution frame.
  for (let y = 0; y < h; y++) {
    const rowA = Math.floor((y + 0.25) * height / h) * width;
    const rowB = Math.floor((y + 0.75) * height / h) * width;
    for (let x = 0; x < w; x++) {
      const x1 = Math.floor((x + 0.25) * width / w), x2 = Math.floor((x + 0.75) * width / w);
      const a = (rowA + x1) * 4, b = (rowA + x2) * 4, c = (rowB + x1) * 4, d = (rowB + x2) * 4;
      gray[y * w + x] = luma(
        data[a] + data[b] + data[c] + data[d],
        data[a + 1] + data[b + 1] + data[c + 1] + data[d + 1],
        data[a + 2] + data[b + 2] + data[c + 2] + data[d + 2],
      ) / 4;
    }
  }
  const magnitude = new Uint16Array(w * h);
  const direction = new Int8Array(w * h);
  let sum = 0, squares = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const diag = gray[i + w + 1] - gray[i - w - 1];
      const cross = gray[i - w + 1] - gray[i + w - 1];
      const dx = diag + cross + 2 * (gray[i + 1] - gray[i - 1]);
      const dy = diag - cross + 2 * (gray[i + w] - gray[i - w]);
      const g = Math.sqrt(dx * dx + dy * dy);
      magnitude[i] = g;
      direction[i] = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 3 : 1) : (dy > 0 ? 0 : 2);
      sum += g; squares += g * g;
    }
  }
  const mean = sum / gray.length;
  const threshold = clamp(mean + 0.8 * Math.sqrt(Math.max(0, squares / gray.length - mean * mean)), 64, 210);
  const edges = [0, 1, 2, 3].map(side => {
    const horizontal = side % 2 === 0;
    const length = horizontal ? w : h, depth = horizontal ? h : w;
    const step = side === 0 || side === 3 ? 1 : -1;
    const delta = (horizontal ? w : 1) * step;
    const points: Point[] = [];
    for (let u = 2; u < length - 2; u++) {
      // Prefer the outer boundary. Consider a second edge behind small obstructions.
      let found = 0;
      for (let d = 2; d < depth * 0.57; d++) {
        const v = step > 0 ? d : depth - 1 - d;
        const i = horizontal ? v * w + u : u * w + v;
        const g = magnitude[i];
        if (g < threshold || direction[i] !== side || g <= magnitude[i - delta] || g < magnitude[i + delta]) continue;
        if (gray[i + 2 * delta] < 95 || gray[i + 2 * delta] - gray[i - 2 * delta] < 24) continue;
        points.push({ x: u, y: v });
        if (++found >= 2) break;
        d += 4;
      }
    }
    return fitEdges(points, length, depth);
  });
  if (edges.some(lines => !lines.length)) return;

  const sample = (x: number, y: number) => gray[clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1)];
  let best: DocumentQuad | undefined, bestScore = 0;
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
        if (a.x < 1 || a.x > w - 2 || a.y < 1 || a.y > h - 2 || len < 0.26 * Math.min(w, h)) return false;
        if (dx * (c.y - b.y) - dy * (c.x - b.x) < 0.65 * len * distance(b, c)) return false;
        area += (a.x * b.y - a.y * b.x) / 2;
        let hits = 0;
        const nx = -dy / len, ny = dx / len;
        for (let j = 0; j < 48; j++) {
          const t = (j + 1) / 49;
          const x = a.x + dx * t, y = a.y + dy * t;
          const inside = sample(x + nx * 3, y + ny * 3);
          const outside = sample(x - nx * 3, y - ny * 3);
          const far = sample(x - nx * 12, y - ny * 12);
          if (inside > 100 && inside - outside > 22 && inside - far > 14) hits++;
        }
        support += hits / 48;
        return hits >= 33;
      });
      if (!plausible || area < 0.22 * w * h || support < 3.2 || area * support <= bestScore) continue;
      // Outset by ~2 preview pixels to retain marginal ink and soften rounding error.
      const cx = quad.reduce((s, p) => s + p.x, 0) / 4, cy = quad.reduce((s, p) => s + p.y, 0) / 4;
      const normalized = quad.map(p => ({
        x: clamp((p.x + 0.5 + Math.sign(p.x - cx) * 2) / w),
        y: clamp((p.y + 0.5 + Math.sign(p.y - cy) * 2) / h),
      })) as DocumentQuad;
      if (validQuad(normalized)) { bestScore = area * support; best = normalized; }
    }
  return best;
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
  if (!quad && req.autoDetectQuad) {
    const preview = inspect(source, Math.min(1, 360 / extent));
    quad = detectQuadFromRgba(preview.data, preview.width, preview.height);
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

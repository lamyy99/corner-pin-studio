import type { Vec2 } from '../types';
import { isConvexQuad } from './homography';

/**
 * Automatic corner fitting on the background image.
 *
 * - refineQuad(): "snap" mode. Starting from the user's rough quad, each side is moved/tilted
 *   (both endpoints searched along the side's normal) to the straight line with the strongest,
 *   most consistent image edge nearby. Corners = intersections of the 4 fitted lines.
 * - detectQuad(): "find" mode. Gradient-oriented Hough transform → candidate near-horizontal and
 *   near-vertical lines → every top/bottom/left/right combination is scored by how well its 4 sides
 *   lie on real edges → best convex quad (containing the hint point) is then refined.
 *
 * Everything works on a downscaled grayscale copy (≤ 960 px), so it runs in ~100 ms.
 */

export interface EdgeMap { w: number; h: number; gx: Float32Array; gy: Float32Array; mag: Float32Array; strong: number }

export function buildEdgeMap(src: CanvasImageSource, srcW: number, srcH: number, maxSide = 960): EdgeMap {
  const k = Math.min(1, maxSide / Math.max(srcW, srcH));
  const w = Math.max(8, Math.round(srcW * k)), h = Math.max(8, Math.round(srcH * k));
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = (cv as HTMLCanvasElement).getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  ctx.drawImage(src, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  let g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  // Light smoothing ([1 2 1] separable, twice) to suppress JPEG noise and LED pixel texture.
  for (let pass = 0; pass < 2; pass++) {
    const t = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const l = g[y * w + Math.max(0, x - 1)], c = g[y * w + x], r = g[y * w + Math.min(w - 1, x + 1)];
      t[y * w + x] = (l + 2 * c + r) / 4;
    }
    const o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = t[Math.max(0, y - 1) * w + x], c = t[y * w + x], d = t[Math.min(h - 1, y + 1) * w + x];
      o[y * w + x] = (u + 2 * c + d) / 4;
    }
    g = o;
  }
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const a = g[i - w - 1], b = g[i - w], c = g[i - w + 1], d = g[i - 1], f = g[i + 1], p = g[i + w - 1], q = g[i + w], r = g[i + w + 1];
    const sx = (c + 2 * f + r) - (a + 2 * d + p);
    const sy = (p + 2 * q + r) - (a + 2 * b + c);
    gx[i] = sx; gy[i] = sy; mag[i] = Math.hypot(sx, sy);
  }
  // "Strong edge" threshold = 88th percentile of gradient magnitude (histogram based).
  let max = 0;
  for (let i = 0; i < mag.length; i++) if (mag[i] > max) max = mag[i];
  const bins = new Uint32Array(1024);
  for (let i = 0; i < mag.length; i++) bins[Math.min(1023, Math.floor((mag[i] / (max || 1)) * 1023))]++;
  let acc = 0, strong = max;
  for (let b = 0; b < 1024; b++) { acc += bins[b]; if (acc >= mag.length * 0.88) { strong = ((b + 1) / 1023) * max; break; } }
  return { w, h, gx, gy, mag, strong: Math.max(strong, 8) };
}

function sampleProj(e: EdgeMap, x: number, y: number, nx: number, ny: number): number {
  if (x < 1 || y < 1 || x > e.w - 2 || y > e.h - 2) return 0;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const i = y0 * e.w + x0;
  const bl = (arr: Float32Array) => (arr[i] * (1 - fx) + arr[i + 1] * fx) * (1 - fy) + (arr[i + e.w] * (1 - fx) + arr[i + e.w + 1] * fx) * fy;
  return bl(e.gx) * nx + bl(e.gy) * ny;
}

/** Edge support of segment A→B: consistent-polarity gradient across the line, plus coverage of strong-edge samples. */
function segmentScore(e: EdgeMap, ax: number, ay: number, bx: number, by: number): { mean: number; cover: number } {
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
  if (len < 4) return { mean: 0, cover: 0 };
  const nx = -dy / len, ny = dx / len;
  const n = Math.max(24, Math.min(240, Math.round(len / 2)));
  let sum = 0, pos = 0, neg = 0;
  for (let k = 0; k < n; k++) {
    const t = 0.06 + (0.88 * (k + 0.5)) / n;
    const v = sampleProj(e, ax + dx * t, ay + dy * t, nx, ny);
    sum += v;
    if (v > e.strong * 0.5) pos++; else if (v < -e.strong * 0.5) neg++;
  }
  return { mean: Math.abs(sum) / n, cover: Math.max(pos, neg) / n };
}

function lineIntersect(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): Vec2 | null {
  const d = (a1.x - a2.x) * (b1.y - b2.y) - (a1.y - a2.y) * (b1.x - b2.x);
  if (Math.abs(d) < 1e-9) return null;
  const ta = a1.x * a2.y - a1.y * a2.x, tb = b1.x * b2.y - b1.y * b2.x;
  return { x: (ta * (b1.x - b2.x) - (a1.x - a2.x) * tb) / d, y: (ta * (b1.y - b2.y) - (a1.y - a2.y) * tb) / d };
}

export interface FitResult { corners: Vec2[]; confidence: number; weakSides: number }

/** Snap a rough quad (TL,TR,BR,BL in edge-map pixels) onto the nearest strong straight edges. */
export function refineQuad(e: EdgeMap, quad: Vec2[], searchFrac = 0.25): FitResult | null {
  const sides: [Vec2, Vec2][] = [];
  const minSide = Math.min(...[0, 1, 2, 3].map((i) => Math.hypot(quad[(i + 1) % 4].x - quad[i].x, quad[(i + 1) % 4].y - quad[i].y)));
  const R = Math.max(6, Math.min(120, minSide * searchFrac));
  let confSum = 0, weak = 0;
  for (let i = 0; i < 4; i++) {
    const A = quad[i], B = quad[(i + 1) % 4];
    const len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
    const nx = -(B.y - A.y) / len, ny = (B.x - A.x) / len;
    const evalAt = (a: number, b: number) => {
      const s = segmentScore(e, A.x + nx * a, A.y + ny * a, B.x + nx * b, B.y + ny * b);
      // Prefer real, continuous edges; mildly prefer staying close to where the user put the side.
      return s.mean * (0.35 + 0.65 * s.cover) * (1 - 0.12 * (Math.abs(a) + Math.abs(b)) / (2 * R));
    };
    let best = { a: 0, b: 0, s: evalAt(0, 0) };
    const step = Math.max(1, R / 32);
    for (let a = -R; a <= R; a += step) for (let b = -R; b <= R; b += step) {
      const s = evalAt(a, b);
      if (s > best.s) best = { a, b, s };
    }
    // Fine pass around the best coarse candidate.
    const base = { ...best };
    for (let a = base.a - step; a <= base.a + step; a += step / 4) for (let b = base.b - step; b <= base.b + step; b += step / 4) {
      const s = evalAt(a, b);
      if (s > best.s) best = { a, b, s };
    }
    const fin = segmentScore(e, A.x + nx * best.a, A.y + ny * best.a, B.x + nx * best.b, B.y + ny * best.b);
    const conf = Math.min(1, (fin.mean / e.strong) * 0.6 + fin.cover * 0.6);
    confSum += conf;
    if (conf < 0.35) weak++;
    sides.push([{ x: A.x + nx * best.a, y: A.y + ny * best.a }, { x: B.x + nx * best.b, y: B.y + ny * best.b }]);
  }
  // Corner i = intersection of side (i-1) and side i.
  const out: Vec2[] = [];
  for (let i = 0; i < 4; i++) {
    const p = lineIntersect(sides[(i + 3) % 4][0], sides[(i + 3) % 4][1], sides[i][0], sides[i][1]);
    if (!p) return null;
    out.push(p);
  }
  if (!isConvexQuad(out)) return null;
  // Reject wild jumps (e.g. nearly parallel lines intersecting far away).
  for (let i = 0; i < 4; i++) if (Math.hypot(out[i].x - quad[i].x, out[i].y - quad[i].y) > R * 3) return null;
  return { corners: out, confidence: confSum / 4, weakSides: weak };
}

interface HLine { theta: number; rho: number; votes: number }

function houghLines(e: EdgeMap, maxLines = 48): HLine[] {
  const { w, h } = e;
  const diag = Math.ceil(Math.hypot(w, h));
  const NT = 180;
  const acc = new Float32Array(NT * (2 * diag + 1));
  const cos = new Float32Array(NT), sin = new Float32Array(NT);
  for (let t = 0; t < NT; t++) { cos[t] = Math.cos((t * Math.PI) / NT); sin[t] = Math.sin((t * Math.PI) / NT); }
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x;
    if (e.mag[i] < e.strong) continue;
    let th = Math.atan2(e.gy[i], e.gx[i]);
    if (th < 0) th += Math.PI;
    const tc = Math.round((th / Math.PI) * NT);
    for (let d = -3; d <= 3; d++) {
      const t = (((tc + d) % NT) + NT) % NT;
      const r = Math.round(x * cos[t] + y * sin[t]) + diag;
      acc[t * (2 * diag + 1) + r] += 1;
    }
  }
  const W = 2 * diag + 1;
  const minVotes = Math.min(w, h) * 0.12;
  const peaks: HLine[] = [];
  for (let t = 0; t < NT; t++) for (let r = 2; r < W - 2; r++) {
    const v = acc[t * W + r];
    if (v < minVotes) continue;
    let isMax = true;
    for (let dt = -3; dt <= 3 && isMax; dt++) for (let dr = -4; dr <= 4; dr++) {
      if (!dt && !dr) continue;
      const tt = (((t + dt) % NT) + NT) % NT;
      // Wrap-around: theta+180 maps to -rho.
      const rr = t + dt < 0 || t + dt >= NT ? W - 1 - (r + dr) : r + dr;
      if (rr < 0 || rr >= W) continue;
      if (acc[tt * W + rr] > v) { isMax = false; break; }
    }
    if (isMax) peaks.push({ theta: (t * Math.PI) / NT, rho: r - diag, votes: v });
  }
  peaks.sort((a, b) => b.votes - a.votes);
  return peaks.slice(0, maxLines);
}

const linePts = (l: HLine, w: number, h: number): [Vec2, Vec2] => {
  const c = Math.cos(l.theta), s = Math.sin(l.theta);
  const p0 = { x: c * l.rho, y: s * l.rho };
  const L = w + h;
  return [{ x: p0.x - s * L, y: p0.y + c * L }, { x: p0.x + s * L, y: p0.y - c * L }];
};

function pointInQuad(p: Vec2, q: Vec2[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const c = Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
    if (c === 0) continue;
    if (!sign) sign = c; else if (c !== sign) return false;
  }
  return true;
}

/** Finds the most plausible screen/frame quad in the image. `hint` (edge-map px) must lie inside it. */
export function detectQuad(e: EdgeMap, hint: Vec2 | null): FitResult | null {
  const { w, h } = e;
  const lines = houghLines(e);
  const deg = (r: number) => (r * 180) / Math.PI;
  // theta is the normal angle: ~90° → horizontal line, ~0°/180° → vertical line.
  const horiz = lines.filter((l) => Math.abs(deg(l.theta) - 90) < 35).slice(0, 16);
  const vert = lines.filter((l) => deg(l.theta) < 35 || deg(l.theta) > 145).slice(0, 16);
  const segs = (l: HLine) => linePts(l, w, h);
  let best: { q: Vec2[]; s: number } | null = null;
  for (let i = 0; i < horiz.length; i++) for (let j = 0; j < horiz.length; j++) {
    if (i === j) continue;
    const [t1, t2] = segs(horiz[i]), [b1, b2] = segs(horiz[j]);
    for (let k = 0; k < vert.length; k++) for (let m = 0; m < vert.length; m++) {
      if (k === m) continue;
      const [l1, l2] = segs(vert[k]), [r1, r2] = segs(vert[m]);
      const TL = lineIntersect(t1, t2, l1, l2), TR = lineIntersect(t1, t2, r1, r2);
      const BR = lineIntersect(b1, b2, r1, r2), BL = lineIntersect(b1, b2, l1, l2);
      if (!TL || !TR || !BR || !BL) continue;
      const q = [TL, TR, BR, BL];
      // Orientation: top above bottom, left of right.
      if (TL.x >= TR.x || BL.x >= BR.x || TL.y >= BL.y || TR.y >= BR.y) continue;
      if (q.some((p) => p.x < -0.05 * w || p.x > 1.05 * w || p.y < -0.05 * h || p.y > 1.05 * h)) continue;
      if (!isConvexQuad(q)) continue;
      const area = Math.abs(((TR.x - TL.x) * (BL.y - TL.y) - (TR.y - TL.y) * (BL.x - TL.x)) / 2 + ((BR.x - TR.x) * (BL.y - TR.y) - (BR.y - TR.y) * (BL.x - TR.x)) / 2) / (w * h);
      if (area < 0.04 || area > 0.97) continue;
      if (hint && !pointInQuad(hint, q)) continue;
      let minC = 1, sumC = 0;
      for (let s = 0; s < 4; s++) {
        const a = q[s], b = q[(s + 1) % 4];
        const sc = segmentScore(e, a.x, a.y, b.x, b.y).cover;
        minC = Math.min(minC, sc); sumC += sc;
      }
      const score = (sumC / 4) * Math.sqrt(minC) * Math.pow(area, 0.25);
      if (!best || score > best.s) best = { q, s: score };
    }
  }
  if (!best) return null;
  const refined = refineQuad(e, best.q, 0.04);
  return refined ?? { corners: best.q, confidence: Math.min(1, best.s * 2), weakSides: 0 };
}

/** Overall edge support of a quad (same metric the side search maximises, without distance penalty). */
export function quadScore(e: EdgeMap, q: Vec2[]): number {
  let t = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const s = segmentScore(e, a.x, a.y, b.x, b.y);
    t += s.mean * (0.35 + 0.65 * s.cover);
  }
  return t / 4;
}

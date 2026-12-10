// Nhận diện phiếu trả lời (OMR) — JavaScript thuần, chạy được cả trong trình duyệt và Node.
// Ảnh xám: { data: Uint8Array|Uint8ClampedArray, width, height }.
import { TEMPLATE as T } from './template.js';

// Tham số nhận diện ô tô (độ đậm 0..1, tính tương đối so với mức nền của phiếu)
export const PARAMS = {
  fillDelta: 0.24,      // đậm hơn mức nền ≥ giá trị này → coi là đã tô
  unsureDelta: 0.13,    // đậm hơn mức nền trong khoảng [unsure, fill) → nghi ngờ (tô nhạt / tẩy chưa sạch)
  minFill: 0.32,        // ngưỡng tuyệt đối tối thiểu để coi là đã tô
  minAlignment: 0.08,   // điểm khớp tối thiểu giữa ảnh và khung phiếu
};

// ---------- tiện ích ảnh ----------

export function rgbaToGray(rgba, width, height) {
  const n = width * height;
  const data = new Uint8ClampedArray(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    data[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return { data, width, height };
}

export function downscale(gray, maxSide) {
  const { width: w, height: h, data } = gray;
  const k = Math.max(1, Math.ceil(Math.max(w, h) / maxSide));
  if (k === 1) return { img: gray, k: 1 };
  const ow = Math.floor(w / k), oh = Math.floor(h / k);
  const out = new Uint8ClampedArray(ow * oh);
  const kk = k * k;
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      let s = 0;
      for (let dy = 0; dy < k; dy++) {
        let p = (y * k + dy) * w + x * k;
        for (let dx = 0; dx < k; dx++) s += data[p++];
      }
      out[y * ow + x] = s / kk;
    }
  }
  return { img: { data: out, width: ow, height: oh }, k };
}

// Ngưỡng thích nghi: điểm tối nếu nhỏ hơn ratio × trung bình vùng lân cận.
export function adaptiveThreshold(gray, radius, ratio) {
  const { width: w, height: h, data } = gray;
  const iw = w + 1;
  const integ = new Float64Array(iw * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += data[y * w + x];
      integ[(y + 1) * iw + x + 1] = integ[y * iw + x + 1] + row;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius), y1 = Math.min(h, y + radius + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius), x1 = Math.min(w, x + radius + 1);
      const s = integ[y1 * iw + x1] - integ[y0 * iw + x1] - integ[y1 * iw + x0] + integ[y0 * iw + x0];
      const mean = s / ((x1 - x0) * (y1 - y0));
      out[y * w + x] = data[y * w + x] < mean * ratio ? 1 : 0;
    }
  }
  return out;
}

function polyArea(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    a += p[i][0] * q[1] - q[0] * p[i][1];
  }
  return Math.abs(a) / 2;
}

// Tìm các vùng tối đặc, gần vuông (ứng viên ô vuông góc).
export function findSquareBlobs(bin, w, h, debug = null) {
  const labels = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  const blobs = [];
  const maxArea = (w * h) / 40;
  let label = 0;
  for (let start = 0; start < w * h; start++) {
    if (!bin[start] || labels[start]) continue;
    label++;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = label;
    let area = 0, sx = 0, sy = 0;
    let minx = w, maxx = 0, miny = h, maxy = 0;
    // điểm cực trị theo x+y, x-y, x, y
    let sMin = Infinity, sMax = -Infinity, dMin = Infinity, dMax = -Infinity;
    let pSMin, pSMax, pDMin, pDMax, pXMin, pXMax, pYMin, pYMax;
    while (sp) {
      const p = stack[--sp];
      const x = p % w, y = (p - x) / w;
      area++; sx += x; sy += y;
      if (x < minx) { minx = x; pXMin = [x, y]; }
      if (x > maxx) { maxx = x; pXMax = [x, y]; }
      if (y < miny) { miny = y; pYMin = [x, y]; }
      if (y > maxy) { maxy = y; pYMax = [x, y]; }
      const s = x + y, d = x - y;
      if (s < sMin) { sMin = s; pSMin = [x, y]; }
      if (s > sMax) { sMax = s; pSMax = [x, y]; }
      if (d < dMin) { dMin = d; pDMin = [x, y]; }
      if (d > dMax) { dMax = d; pDMax = [x, y]; }
      if (x > 0 && bin[p - 1] && !labels[p - 1]) { labels[p - 1] = label; stack[sp++] = p - 1; }
      if (x < w - 1 && bin[p + 1] && !labels[p + 1]) { labels[p + 1] = label; stack[sp++] = p + 1; }
      if (y > 0 && bin[p - w] && !labels[p - w]) { labels[p - w] = label; stack[sp++] = p - w; }
      if (y < h - 1 && bin[p + w] && !labels[p + w]) { labels[p + w] = label; stack[sp++] = p + w; }
    }
    if (area < 20 || area > maxArea) continue;
    const bw = maxx - minx + 1, bh = maxy - miny + 1;
    if (Math.max(bw, bh) / Math.min(bw, bh) > 2.5) continue;
    const q1 = [pSMin, pDMax, pSMax, pDMin];
    const q2 = [pYMin, pXMax, pYMax, pXMin];
    const a1 = polyArea(q1), a2 = polyArea(q2);
    const quad = a1 >= a2 ? q1 : q2;
    let minSide = Infinity, maxSide = 0, perim = 0;
    for (let i = 0; i < 4; i++) {
      const a = quad[i], b = quad[(i + 1) % 4];
      const l = Math.hypot(a[0] - b[0], a[1] - b[1]);
      perim += l;
      minSide = Math.min(minSide, l); maxSide = Math.max(maxSide, l);
    }
    if (minSide <= 0 || maxSide / minSide > 2.2) continue;
    // Diện tích tứ giác nối các điểm cực trị (bù nửa pixel quanh viền).
    // Hình vuông: diện tích vùng ≈ diện tích tứ giác. Hình tròn: ≈ 1.5 lần.
    const qa = Math.max(a1, a2) + perim / 2 + 1;
    const fill = area / qa;
    if (debug) debug.push({ x: sx / area, y: sy / area, area, fill: +fill.toFixed(2), sides: +(maxSide / minSide).toFixed(2) });
    if (fill < 0.82 || fill > 1.25) continue;
    blobs.push({ x: sx / area + 0.5, y: sy / area + 0.5, area });
  }
  return blobs;
}

function orderConvex(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4;
  const cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  return pts.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
}

function isConvex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cr) < 1e-9) return false;
    const s = Math.sign(cr);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const TPL_ASPECT = (T.markers[1][0] - T.markers[0][0]) / (T.markers[3][1] - T.markers[0][1]);
const TPL_MARKER_RATIO = T.markerSize / (T.markers[3][1] - T.markers[0][1]);

export function pickMarkers(blobs) {
  const cand = blobs.sort((a, b) => b.area - a.area).slice(0, 24);
  const topArea = cand.length ? cand[0].area : 1;
  let best = null;
  const n = cand.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) for (let l = k + 1; l < n; l++) {
    const set = [cand[i], cand[j], cand[k], cand[l]];
    let amin = Infinity, amax = 0;
    for (const b of set) { amin = Math.min(amin, b.area); amax = Math.max(amax, b.area); }
    if (amax / amin > 3.5) continue;
    const q = orderConvex(set);
    if (!isConvex(q)) continue;
    const L = [0, 1, 2, 3].map((t) => dist(q[t], q[(t + 1) % 4]));
    if (L[0] / L[2] > 1.7 || L[2] / L[0] > 1.7 || L[1] / L[3] > 1.7 || L[3] / L[1] > 1.7) continue;
    const s02 = (L[0] + L[2]) / 2, s13 = (L[1] + L[3]) / 2;
    const aspect = Math.max(s02, s13) / Math.min(s02, s13);
    if (aspect < TPL_ASPECT * 0.7 || aspect > TPL_ASPECT * 1.4) continue;
    const ratio = Math.sqrt((amin + amax) / 2) / Math.min(s02, s13);
    if (ratio < TPL_MARKER_RATIO * 0.5 || ratio > TPL_MARKER_RATIO * 1.8) continue;
    const score = Math.abs(Math.log(aspect / TPL_ASPECT)) * 2
      + Math.abs(Math.log(ratio / TPL_MARKER_RATIO)) + 0.3 * Math.log(amax / amin)
      + Math.log(topArea / amin); // ô góc là các vùng đen đặc lớn nhất
    if (!best || score < best.score) best = { quad: q, score, longFirst: s02 >= s13 };
  }
  return best;
}

// ---------- homography ----------

// Trả về ma trận 3x3 (mảng 9 phần tử) biến src[i] → dst[i] (4 cặp điểm [x,y]).
export function homography(src, dst) {
  const A = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let piv = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    const d = A[c][c];
    if (Math.abs(d) < 1e-12) return null;
    for (let k = c; k < 9; k++) A[c][k] /= d;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c];
      if (f) for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  return [A[0][8], A[1][8], A[2][8], A[3][8], A[4][8], A[5][8], A[6][8], A[7][8], 1];
}

export function applyH(H, x, y) {
  const z = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / z, (H[3] * x + H[4] * y + H[5]) / z];
}

function sample(gray, x, y) {
  const { width: w, height: h, data } = gray;
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return 255;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
  const fx = x - x0, fy = y - y0;
  const a = data[y0 * w + x0], b = data[y0 * w + x1], c = data[y1 * w + x0], d = data[y1 * w + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

// Nắn ảnh: H biến toạ độ phiếu chuẩn → toạ độ ảnh gốc.
export function warp(gray, H, outW = T.width, outH = T.height) {
  const out = new Uint8ClampedArray(outW * outH);
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const z = H[6] * x + H[7] * y + H[8];
      const sx = (H[0] * x + H[1] * y + H[2]) / z;
      const sy = (H[3] * x + H[4] * y + H[5]) / z;
      out[y * outW + x] = sample(gray, sx, sy);
    }
  }
  return { data: out, width: outW, height: outH };
}

// Độ tối trung bình của một hình chữ nhật trên phiếu chuẩn, lấy mẫu qua H.
function rectMean(gray, H, x, y, w, h) {
  let s = 0, n = 0;
  for (let j = 0; j <= 6; j++) for (let i = 0; i <= 10; i++) {
    const [u, v] = applyH(H, x + (w * i) / 10, y + (h * j) / 6);
    s += sample(gray, u, v); n++;
  }
  return s / n;
}

// Tinh chỉnh tâm ô vuông góc trên ảnh độ phân giải đầy đủ.
function refineMarker(gray, cx, cy, size) {
  const { width: w, height: h, data } = gray;
  const r = Math.ceil(size * 1.1);
  const x0 = Math.max(0, Math.round(cx - r)), x1 = Math.min(w - 1, Math.round(cx + r));
  const y0 = Math.max(0, Math.round(cy - r)), y1 = Math.min(h - 1, Math.round(cy + r));
  let mn = 255, mx = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const v = data[y * w + x]; if (v < mn) mn = v; if (v > mx) mx = v;
  }
  if (mx - mn < 40) return [cx, cy];
  const thr = (mn + mx) / 2;
  // vùng tối liên thông chứa điểm gần tâm nhất
  const ww = x1 - x0 + 1, hh = y1 - y0 + 1;
  const seen = new Uint8Array(ww * hh);
  let seed = -1, bd = Infinity;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (data[y * w + x] < thr) {
      const d = (x - cx) ** 2 + (y - cy) ** 2;
      if (d < bd) { bd = d; seed = (y - y0) * ww + (x - x0); }
    }
  }
  if (seed < 0) return [cx, cy];
  const st = [seed]; seen[seed] = 1;
  let sx = 0, sy = 0, n = 0;
  while (st.length) {
    const p = st.pop();
    const x = p % ww, y = (p - x) / ww;
    sx += x; sy += y; n++;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= ww || ny >= hh) continue;
      const q = ny * ww + nx;
      if (!seen[q] && data[(ny + y0) * w + nx + x0] < thr) { seen[q] = 1; st.push(q); }
    }
  }
  if (n < size * size * 0.3) return [cx, cy];
  return [x0 + sx / n + 0.5, y0 + sy / n + 0.5];
}

/**
 * Tìm 4 ô vuông góc. Trả về { corners: [TL,TR,BR,BL] (toạ độ ảnh), H } hoặc null.
 * H biến toạ độ phiếu chuẩn → toạ độ ảnh.
 */
export function locateSheet(gray, { refine = true, maxSide = 1000 } = {}) {
  const { img, k } = downscale(gray, maxSide);
  const radius = Math.max(8, Math.round(Math.max(img.width, img.height) / 16));
  const bin = adaptiveThreshold(img, radius, 0.7);
  const blobs = findSquareBlobs(bin, img.width, img.height);
  if (blobs.length < 4) return null;
  const pick = pickMarkers(blobs);
  if (!pick) return null;
  let q = pick.quad.map((b) => ({ x: b.x * k, y: b.y * k }));
  // Cạnh q0→q1 là cạnh dài (cạnh trên của phiếu) trong một trong hai hướng.
  if (!pick.longFirst) q = [q[1], q[2], q[3], q[0]];
  const sizeEst = dist(q[0], q[3]) * TPL_MARKER_RATIO; // q0→q3 là cạnh ngắn
  if (refine) {
    q = q.map((p) => {
      const [x, y] = refineMarker(gray, p.x, p.y, sizeEst);
      return { x, y };
    });
  }
  // Thử 2 hướng (0° và 180°), chọn hướng có vạch đen định hướng ở góc trên-trái.
  const [bx, by, bw, bh] = T.bar;
  let best = null;
  for (const rot of [0, 2]) {
    const c = [0, 1, 2, 3].map((t) => q[(t + rot) % 4]);
    // Ảnh chụp không bị lật gương → thứ tự TL,TR,BR,BL phải theo chiều kim đồng hồ.
    const cross = (c[1].x - c[0].x) * (c[3].y - c[0].y) - (c[1].y - c[0].y) * (c[3].x - c[0].x);
    const cw = cross > 0;
    const corners = cw ? c : [c[1], c[0], c[3], c[2]];
    const H = homography(T.markers, corners.map((p) => [p.x, p.y]));
    if (!H) continue;
    const barDark = rectMean(gray, H, bx, by, bw, bh);
    const mirror = rectMean(gray, H, T.width - bx - bw, T.height - by - bh, bw, bh);
    const score = mirror - barDark;
    if (!best || score > best.score) best = { corners: corners.map((p) => [p.x, p.y]), H, score };
  }
  if (!best || best.score < 30) return null;
  return best;
}

// ---------- đọc ô tô ----------

function percentile(arr, p) {
  const a = Float64Array.from(arr).sort();
  return a[Math.min(a.length - 1, Math.floor(p * (a.length - 1)))];
}

// Độ đậm của 1 ô (0..1) so với giấy xung quanh.
function bubbleDarkness(img, cx, cy, R) {
  const ring = [];
  for (let t = 0; t < 32; t++) {
    const a = (t / 32) * Math.PI * 2;
    for (const rr of [R * 1.25, R * 1.4]) ring.push(sample(img, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr));
  }
  const white = Math.max(60, percentile(ring, 0.8));
  const ri = R * 0.62;
  let s = 0, n = 0;
  for (let dy = -ri; dy <= ri; dy += 1) for (let dx = -ri; dx <= ri; dx += 1) {
    if (dx * dx + dy * dy > ri * ri) continue;
    s += sample(img, cx + dx, cy + dy); n++;
  }
  return Math.min(1, Math.max(0, 1 - s / n / white));
}

// Độ rõ viền ô tròn (để kiểm tra ảnh đã nắn đúng khung phiếu).
function outlineScore(img, cx, cy, R) {
  let s = 0;
  for (let t = 0; t < 16; t++) {
    const a = (t / 16) * Math.PI * 2;
    let mn = 255;
    for (let dr = -2; dr <= 2; dr += 0.5) mn = Math.min(mn, sample(img, cx + Math.cos(a) * (R + dr), cy + Math.sin(a) * (R + dr)));
    const out = sample(img, cx + Math.cos(a) * (R + 5), cy + Math.sin(a) * (R + 5));
    const inn = sample(img, cx + Math.cos(a) * (R - 5), cy + Math.sin(a) * (R - 5));
    s += Math.max(0, Math.min(out, inn) - mn) / Math.max(60, out);
  }
  return s / 16;
}

function classify(marks, base) {
  const hi = Math.max(base + PARAMS.fillDelta, PARAMS.minFill);
  const lo = base + PARAMS.unsureDelta;
  const filled = [], unsure = [];
  marks.forEach((d, i) => { if (d >= hi) filled.push(i); else if (d >= lo) unsure.push(i); });
  let sel = -1, status;
  if (filled.length === 1) {
    sel = filled[0];
    status = unsure.length ? 'uncertain' : 'ok';
  } else if (filled.length > 1) {
    // Một ô đậm hẳn so với các ô còn lại (vd. ô kia tẩy chưa sạch) → chọn nhưng đánh dấu nghi ngờ.
    const sorted = filled.map((i) => marks[i]).sort((a, b) => b - a);
    if (sorted[0] - sorted[1] > 0.3) { sel = filled.reduce((a, b) => (marks[a] > marks[b] ? a : b)); status = 'uncertain'; }
    else status = 'multi';
  } else if (unsure.length) {
    sel = unsure.reduce((a, b) => (marks[a] > marks[b] ? a : b));
    status = 'uncertain';
  } else status = 'blank';
  return { marks: marks.map((m) => Math.round(m * 100) / 100), sel, status, filled };
}

/** Đọc toàn bộ phiếu từ ảnh đã nắn (kích thước T.width × T.height). */
export function readSheet(img) {
  const R = T.bubbleRadius;
  const groupsRaw = {
    sbd: T.sbd.map((col) => col.map(([x, y]) => bubbleDarkness(img, x, y, R))),
    made: T.made.map((col) => col.map(([x, y]) => bubbleDarkness(img, x, y, R))),
    khoi: [T.khoi.map(([x, y]) => bubbleDarkness(img, x, y, R))],
    part1: T.part1.map((q) => q.map(([x, y]) => bubbleDarkness(img, x, y, R))),
    part2: T.part2.map((q) => q.map((item) => item.map(([x, y]) => bubbleDarkness(img, x, y, R)))),
  };
  const all = [
    ...groupsRaw.sbd.flat(), ...groupsRaw.made.flat(), ...groupsRaw.khoi.flat(),
    ...groupsRaw.part1.flat(), ...groupsRaw.part2.flat(2),
  ];
  const base = percentile(all, 0.3);

  let align = 0, na = 0;
  for (const q of T.part1) for (const [x, y] of q) { align += outlineScore(img, x, y, R); na++; }
  for (const col of T.sbd) for (const [x, y] of col) { align += outlineScore(img, x, y, R); na++; }
  align /= na;

  const digits = (cols) => cols.map((c) => classify(c, base));
  const sbd = digits(groupsRaw.sbd);
  const made = digits(groupsRaw.made);
  const khoi = digits(groupsRaw.khoi)[0];
  const str = (gs) => gs.map((g) => (g.sel >= 0 && g.status !== 'multi' ? String(g.sel) : '?')).join('');
  return {
    base: Math.round(base * 100) / 100,
    alignment: Math.round(align * 100) / 100,
    sbd: { value: str(sbd), cols: sbd },
    made: { value: str(made), cols: made },
    khoi: { value: khoi.sel >= 0 && khoi.status !== 'multi' ? String(10 + khoi.sel) : '?', col: khoi },
    part1: groupsRaw.part1.map((m) => classify(m, base)),
    part2: groupsRaw.part2.map((q) => q.map((m) => classify(m, base))),
  };
}

/**
 * Xử lý một ảnh chụp: tìm phiếu → nắn → đọc.
 * Trả về { ok, reason?, corners, warped, read }.
 */
export function scanImage(gray, opts = {}) {
  const loc = locateSheet(gray, opts);
  if (!loc) return { ok: false, reason: 'Không tìm thấy đủ 4 ô vuông đen ở góc phiếu' };
  const warped = warp(gray, loc.H);
  const read = readSheet(warped);
  if (read.alignment < PARAMS.minAlignment) {
    return { ok: false, reason: 'Ảnh không khớp khung phiếu (mờ hoặc lệch)', corners: loc.corners, warped, read };
  }
  return { ok: true, corners: loc.corners, warped, read };
}

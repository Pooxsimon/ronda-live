// Mesin penglihat papan catur di layar: tracking papan, fitur kotak, pencocokan langkah.
// Semua koordinat gambar ada di ruang "work canvas".

export function homography(c) {
  // unit square (0,0)(1,0)(1,1)(0,1) -> c[0..3] (TL,TR,BR,BL)
  const [x0, y0] = c[0], [x1, y1] = c[1], [x2, y2] = c[2], [x3, y3] = c[3];
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  let a, b, d, e, g = 0, h = 0;
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) {
    a = x1 - x0; b = x3 - x0; d = y1 - y0; e = y3 - y0;
  } else {
    const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
    const den = dx1 * dy2 - dx2 * dy1;
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
    a = x1 - x0 + g * x1; b = x3 - x0 + h * x3;
    d = y1 - y0 + g * y1; e = y3 - y0 + h * y3;
  }
  return [a, b, x0, d, e, y0, g, h];
}
export function mapPt(H, u, v) {
  const w = H[6] * u + H[7] * v + 1;
  return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
}

export function toGray(rgba, n) {
  const g = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = rgba[j] * 0.299 + rgba[j + 1] * 0.587 + rgba[j + 2] * 0.114;
  return g;
}

function bil(g, W, Hh, x, y) {
  if (x < 0 || y < 0 || x >= W - 1 || y >= Hh - 1) return -1;
  const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, i = yi * W + xi;
  return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + W] * (1 - fx) + g[i + W + 1] * fx) * fy;
}

// Skor kotak-kotak: kontras terang/gelap papan. Kotak kiri-atas selalu terang.
const CPF = [0.1, 0.22, 0.78, 0.9], CPC = [0.18, 0.32, 0.68, 0.82]; // titik dekat sudut kotak (jarang ketutup bidak)
export function checkerScore(g, W, Hh, c, coarse) {
  const CP = coarse ? CPC : CPF, D = coarse ? 0.22 : 0.1;
  const H = homography(c);
  let s = 0, sum = 0, sum2 = 0, n = 0, out = 0;
  for (let r = 0; r < 8; r++) for (let q = 0; q < 8; q++) {
    let m = 0;
    for (let k = 0; k < 4; k++) for (let l = 0; l < 4; l++) {
      const u = (q + CP[k]) / 8, v = (r + CP[l]) / 8;
      const w = H[6] * u + H[7] * v + 1;
      const val = bil(g, W, Hh, (H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w);
      if (val < 0) { out++; continue; }
      m += val; sum += val; sum2 += val * val; n++;
    }
    s += ((r + q) & 1 ? -1 : 1) * m;
  }
  if (n < 700 || out > 200) return { s: -1e9, nc: 0 };
  const mean = sum / n, sd = Math.sqrt(Math.max(1, sum2 / n - mean * mean));
  s /= n;
  // tepi: beda terang-gelap tepat di garis kotak (tajam kalau pas)
  let e = 0, en = 0;
  const at = (u, v) => { const w = H[6] * u + H[7] * v + 1; return bil(g, W, Hh, (H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w); };
  for (let k = 1; k < 8; k++) for (let j = 0; j < 8; j++) for (const t of [0.3, 0.7]) {
    // garis vertikal x=k, baris j: kiri kotak (j,k-1)
    const sg = ((j + k - 1) & 1) ? -1 : 1;
    let a = at((k - D) / 8, (j + t) / 8), b = at((k + D) / 8, (j + t) / 8);
    if (a >= 0 && b >= 0) { e += sg * (a - b); en++; }
    a = at((j + t) / 8, (k - D) / 8); b = at((j + t) / 8, (k + D) / 8);
    if (a >= 0 && b >= 0) { e += sg * (a - b); en++; }
  }
  e = en ? e / en : 0;
  return { s: s + e, nc: (s + e) / (2 * sd) };
}

function cloneC(c) { return c.map(p => [p[0], p[1]]); }

export function refine(g, W, Hh, c0, steps = [4, 2, 1, 0.5], maxIter = 12, coarse = false) {
  let c = cloneC(c0), best = checkerScore(g, W, Hh, c, coarse);
  const tryC = (nc) => { const sc = checkerScore(g, W, Hh, nc, coarse); if (sc.s > best.s + 1e-6) { c = nc; best = sc; return true; } return false; };
  for (const st of steps) {
    for (let it = 0; it < maxIter; it++) {
      let imp = false;
      // global geser
      for (const [dx, dy] of [[st, 0], [-st, 0], [0, st], [0, -st]]) if (tryC(c.map(p => [p[0] + dx, p[1] + dy]))) imp = true;
      // skala & rotasi
      const cx = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4, cy = (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4;
      const size = Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]) || 1;
      for (const f of [1 + st / size, 1 - st / size]) if (tryC(c.map(p => [cx + (p[0] - cx) * f, cy + (p[1] - cy) * f]))) imp = true;
      for (const a of [st / size, -st / size]) {
        const ca = Math.cos(a), sa = Math.sin(a);
        if (tryC(c.map(p => [cx + (p[0] - cx) * ca - (p[1] - cy) * sa, cy + (p[0] - cx) * sa + (p[1] - cy) * ca]))) imp = true;
      }
      // tiap sudut
      for (let i = 0; i < 4; i++) for (let ax = 0; ax < 2; ax++) for (const sg of [1, -1]) {
        const nc = cloneC(c); nc[i][ax] += sg * st; if (tryC(nc)) imp = true;
      }
      if (!imp) break;
    }
  }
  return { c, ...best };
}

// Cari papan di sekitar kotak panduan (pencarian kasar lalu halus).
export function searchBoard(g, W, Hh, guide) {
  const [gx, gy, gs] = guide; // kiri, atas, sisi
  let best = { s: -1e9 }, bc = null;
  for (let sc = 0.55; sc <= 1.25; sc += 0.05) {
    const s = gs * sc;
    const stepP = Math.max(2, s * 0.03);
    for (let oy = -gs * 0.25; oy <= gs * 0.25; oy += stepP) for (let ox = -gs * 0.25; ox <= gs * 0.25; ox += stepP) {
      const x = gx + gs / 2 - s / 2 + ox, y = gy + gs / 2 - s / 2 + oy;
      const c = [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
      const r = checkerScore(g, W, Hh, c, true);
      if (r.s > best.s) { best = r; bc = c; }
    }
  }
  if (!bc) return null;
  const r1 = refine(g, W, Hh, bc, [6, 3, 1.5], 10, true);
  return refine(g, W, Hh, r1.c, [2, 1, 0.5, 0.25]);
}

// ---------- Fitur kotak ----------
export const SQ = 24;
// Warp papan ke gambar RGB (8*SQ)^2
export function warpBoard(rgba, W, Hh, c, out) {
  const N = 8 * SQ, H = homography(c);
  if (!out) out = new Float32Array(N * N * 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x + 0.5) / N, v = (y + 0.5) / N;
    const w = H[6] * u + H[7] * v + 1;
    let px = (H[0] * u + H[1] * v + H[2]) / w, py = (H[3] * u + H[4] * v + H[5]) / w;
    px = Math.min(Math.max(px, 0), W - 1.001); py = Math.min(Math.max(py, 0), Hh - 1.001);
    const xi = px | 0, yi = py | 0, fx = px - xi, fy = py - yi;
    const i = (yi * W + xi) * 4, o = (y * N + x) * 3;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    const j = i + 4, k = i + W * 4, l = k + 4;
    out[o] = rgba[i] * w00 + rgba[j] * w10 + rgba[k] * w01 + rgba[l] * w11;
    out[o + 1] = rgba[i + 1] * w00 + rgba[j + 1] * w10 + rgba[k + 1] * w01 + rgba[l + 1] * w11;
    out[o + 2] = rgba[i + 2] * w00 + rgba[j + 2] * w10 + rgba[k + 2] * w01 + rgba[l + 2] * w11;
  }
  return out;
}

const BGP = [[2, 2], [SQ - 5, 2], [2, SQ - 5], [SQ - 5, SQ - 5], [10, 2], [10, SQ - 5], [2, 10], [SQ - 5, 10]];
const C0 = 5, CN = 14; // area tengah kotak: piksel 5..18
export function squareFeatures(img) {
  const N = 8 * SQ, feats = [];
  for (let r = 0; r < 8; r++) for (let q = 0; q < 8; q++) {
    const ox = q * SQ, oy = r * SQ;
    const px = (x, y) => ((oy + y) * N + ox + x) * 3;
    // latar: median dari 4 blok sudut 3x3
    const blocks = [];
    for (const [bx, by] of BGP) {
      let R = 0, G = 0, B = 0;
      for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) { const o = px(bx + x, by + y); R += img[o]; G += img[o + 1]; B += img[o + 2]; }
      blocks.push([R / 9, G / 9, B / 9]);
    }
    const bg = [0, 1, 2].map(ch => { const v = blocks.map(b => b[ch]).sort((a, b) => a - b); return (v[3] + v[4]) / 2; });
    const bgG = bg[0] * 0.299 + bg[1] * 0.587 + bg[2] * 0.114;
    // patch abu-abu dikurangi latar, diblur 3x3
    const raw = new Float32Array(SQ * SQ), patch = new Float32Array(SQ * SQ);
    for (let y = 0; y < SQ; y++) for (let x = 0; x < SQ; x++) { const o = px(x, y); raw[y * SQ + x] = img[o] * 0.299 + img[o + 1] * 0.587 + img[o + 2] * 0.114 - bgG; }
    for (let y = 2; y < SQ - 2; y++) for (let x = 2; x < SQ - 2; x++) {
      let t = 0; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) t += raw[(y + j) * SQ + x + i];
      patch[y * SQ + x] = t / 25;
    }
    let occ = 0, lumSum = 0, lumN = 0, nrm = 0;
    for (let y = 0; y < CN; y++) for (let x = 0; x < CN; x++) {
      const o = px(C0 + x, C0 + y);
      const d = (Math.abs(img[o] - bg[0]) + Math.abs(img[o + 1] - bg[1]) + Math.abs(img[o + 2] - bg[2])) / 3;
      occ += Math.min(d, 90);
      if (d > 30) { lumSum += raw[(C0 + y) * SQ + C0 + x] + bgG; lumN++; }
      nrm += Math.abs(patch[(C0 + y) * SQ + C0 + x]);
    }
    feats.push({ occ: occ / (CN * CN), patch, nrm: nrm / (CN * CN), lum: lumN > 8 ? lumSum / lumN : -1, bgG });
  }
  return feats;
}

// beda dua kotak, toleran geser +-2 piksel
export function sqDiff(a, b) {
  let best = 1e9;
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    let s = 0;
    for (let y = 0; y < CN; y++) {
      const ra = (C0 + y) * SQ + C0, rb = (C0 + y + dy) * SQ + C0 + dx;
      for (let x = 0; x < CN; x++) s += Math.abs(a[ra + x] - b[rb + x]);
    }
    if (s < best) best = s;
  }
  return best / (CN * CN);
}
export const vecDiff = sqDiff;

// ---------- Kalibrasi ----------
// occMask[i] (indeks gambar r*8+q) true kalau kotak berisi
export function calibrate(feats, occMask) {
  const oc = [], em = [], norms = [];
  feats.forEach((f, i) => { if (occMask[i]) { oc.push(f.occ); norms.push(f.nrm); } else em.push(f.occ); });
  const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
  const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };
  const lo = pct(oc, 0.1), hi = pct(em, 0.9);
  return {
    thr: (lo + hi) / 2,
    scale: Math.max(0.8, (lo - hi) / 6),
    sep: lo - hi,
    chgRef: Math.max(4, med(norms) * 0.7),
  };
}

// Cek apakah pola isi cocok dengan posisi yang diharapkan (berapa kotak salah)
export function occMismatch(feats, cal, occMask) {
  let bad = 0;
  feats.forEach((f, i) => { if ((f.occ > cal.thr) !== !!occMask[i]) bad++; });
  return bad;
}

// Orientasi: putih di bawah kalau bidak dua baris bawah lebih terang dari dua baris atas
export function detectOrientation(feats) {
  const avg = rows => { let s = 0, n = 0; for (const r of rows) for (let q = 0; q < 8; q++) { const f = feats[r * 8 + q]; if (f.lum >= 0) { s += f.lum; n++; } } return n ? s / n : 0; };
  return avg([6, 7]) >= avg([0, 1]) ? 'w' : 'b';
}

// ---------- Pencocokan langkah ----------
const sigmoid = x => 1 / (1 + Math.exp(-x));

// perubahan tiap kotak relatif ke kekuatan polanya (0..1)
export function changeVec(feats, ref, cal) {
  const out = new Float32Array(64), fl = cal.chgRef * 0.35;
  for (let i = 0; i < 64; i++) {
    const d = sqDiff(feats[i].patch, ref[i].patch);
    out[i] = Math.min(1, d / Math.max(fl, 0.6 * Math.max(feats[i].nrm, ref[i].nrm)));
  }
  return out;
}

// expOcc, expChg: Array(64) 0/1 di indeks gambar
export function scoreHyp(feats, chg, cal, expOcc, expChg) {
  let cost = 0;
  for (let i = 0; i < 64; i++) {
    const p = sigmoid((feats[i].occ - cal.thr) / cal.scale);
    const eo = expOcc[i] ? 1 : 0;
    cost += (p - eo) * (p - eo);
    const ec = expChg[i] ? 1 : 0, c = chg[i];
    cost += 1.2 * (c - ec) * (c - ec);
  }
  return cost;
}

export function frameMotion(a, b, cal) {
  const c = Array.from(changeVec(a, b, cal)).sort((x, y) => y - x);
  return c[1];
}

export function blendRef(ref, feats, cal, rate = 0.15) {
  for (let i = 0; i < 64; i++) {
    if (sqDiff(ref[i].patch, feats[i].patch) / cal.chgRef < 0.3) {
      const a = ref[i].patch, b = feats[i].patch;
      for (let k = 0; k < a.length; k++) a[k] += (b[k] - a[k]) * rate;
      ref[i].occ += (feats[i].occ - ref[i].occ) * rate;
    }
  }
}

export function copyFeats(f) { return f.map(x => ({ ...x, patch: new Float32Array(x.patch) })); }

// Koreksi kalau terkunci geser 1-2 kotak (pola kotak-kotak tetap sama kalau geser diagonal)
export function fixShift(g, W, Hh, c) {
  const H = homography(c);
  let best = checkerScore(g, W, Hh, c), bc = c;
  for (const [dx, dy] of [[1, 1], [-1, -1], [1, -1], [-1, 1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
    const nc = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => mapPt(H, u + dx / 8, v + dy / 8));
    const sc = checkerScore(g, W, Hh, nc);
    if (sc.s > best.s * 1.08) { best = sc; bc = nc; }
  }
  return { c: bc, ...best };
}

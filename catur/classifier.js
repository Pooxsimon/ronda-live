// CNN kecil pengenal bidak (dilatih sintetis). Input: tile 24x24 RGB dinormalisasi per papan.
// Kelas: 0 kosong, 1-6 putih P N B R Q K, 7-12 hitam p n b r q k
export const CLS = ['', 'wp', 'wn', 'wb', 'wr', 'wq', 'wk', 'bp', 'bn', 'bb', 'br', 'bq', 'bk'];
const ARCH = [['c', 3, 24], ['c', 24, 48], ['c', 48, 96], ['f', 864, 128], ['f', 128, 13]];

export async function loadNet(url) {
  const buf = await (await fetch(url)).arrayBuffer();
  return parseNet(new Float32Array(buf));
}
export function parseNet(f) {
  let o = 0; const L = [];
  for (const [t, a, b] of ARCH) {
    const wn = t === 'c' ? b * a * 9 : b * a;
    L.push({ t, inC: a, outC: b, w: f.subarray(o, o + wn), b: f.subarray(o + wn, o + wn + b) }); o += wn + b;
  }
  return L;
}

// conv3x3 pad1 + relu + maxpool2
function convPool(x, C, S, L) {
  const O = L.outC, w = L.w, b = L.b, y = new Float32Array(O * S * S), h = S >> 1, out = new Float32Array(O * h * h);
  for (let o = 0; o < O; o++) {
    const yo = o * S * S; y.fill(b[o], yo, yo + S * S);
    for (let c = 0; c < C; c++) {
      const xc = c * S * S, wb = (o * C + c) * 9;
      for (let ky = 0; ky < 3; ky++) for (let kx = 0; kx < 3; kx++) {
        const wv = w[wb + ky * 3 + kx]; if (wv === 0) continue;
        const dy = ky - 1, dx = kx - 1;
        const y0 = Math.max(0, -dy), y1 = Math.min(S, S - dy), x0 = Math.max(0, -dx), x1 = Math.min(S, S - dx);
        for (let yy = y0; yy < y1; yy++) {
          const yr = yo + yy * S, xr = xc + (yy + dy) * S + dx;
          for (let xx = x0; xx < x1; xx++) y[yr + xx] += wv * x[xr + xx];
        }
      }
    }
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < h; xx++) {
      const i = yo + yy * 2 * S + xx * 2;
      const m = Math.max(y[i], y[i + 1], y[i + S], y[i + S + 1]);
      out[o * h * h + yy * h + xx] = m > 0 ? m : 0;
    }
  }
  return out;
}
function dense(x, L, relu) {
  const y = new Float32Array(L.outC);
  for (let o = 0; o < L.outC; o++) {
    let s = L.b[o]; const wo = o * L.inC;
    for (let i = 0; i < L.inC; i++) s += L.w[wo + i] * x[i];
    y[o] = relu && s < 0 ? 0 : s;
  }
  return y;
}

// img: Float32 RGB (8*24)^2 interleaved; mu/sd: statistik abu-abu papan. sqs: indeks kotak yg dihitung.
export function classify(net, img, mu, sd, sqs) {
  const N = 192, res = {};
  for (const i of sqs) {
    const r = i >> 3, q = i & 7, x = new Float32Array(3 * 576);
    for (let yy = 0; yy < 24; yy++) for (let xx = 0; xx < 24; xx++) {
      const o = ((r * 24 + yy) * N + q * 24 + xx) * 3, p = yy * 24 + xx;
      x[p] = (img[o] - mu) / sd; x[576 + p] = (img[o + 1] - mu) / sd; x[1152 + p] = (img[o + 2] - mu) / sd;
    }
    let a = convPool(x, 3, 24, net[0]); a = convPool(a, 24, 12, net[1]); a = convPool(a, 48, 6, net[2]);
    a = dense(a, net[3], true); a = dense(a, net[4], false);
    let mx = -1e9; for (const v of a) mx = Math.max(mx, v);
    let s = 0; for (let k = 0; k < 13; k++) { a[k] = Math.exp(a[k] - mx); s += a[k]; }
    for (let k = 0; k < 13; k++) a[k] /= s;
    res[i] = a;
  }
  return res;
}

export function boardStats(img) {
  let s = 0, s2 = 0; const n = img.length / 3;
  for (let i = 0; i < img.length; i += 3) { const g = img[i] * 0.299 + img[i + 1] * 0.587 + img[i + 2] * 0.114; s += g; s2 += g * g; }
  const mu = s / n; return [mu, Math.sqrt(Math.max(0, s2 / n - mu * mu)) + 1];
}

// Ubah probabilitas jadi susunan bidak: tepat 1 raja tiap warna.
export function decode(P) {
  const lab = P.map(p => { let b = 0; for (let k = 1; k < 13; k++) if (p[k] > p[b]) b = k; return b; });
  for (const K of [6, 12]) {
    let bi = 0; for (let i = 1; i < 64; i++) if (P[i][K] > P[bi][K]) bi = i;
    for (let i = 0; i < 64; i++) if (lab[i] === K && i !== bi) { let b = 0; for (let k = 1; k < 13; k++) if (k !== 6 && k !== 12 && P[i][k] > P[i][b]) b = k; lab[i] = b; }
    lab[bi] = K;
  }
  return lab;
}

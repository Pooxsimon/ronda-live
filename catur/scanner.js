// Mode scan langsung: temukan papan, kenali semua bidak tiap frame, kabari kalau posisi berubah.
import * as V from './vision.js';
import { classify, boardStats, decode, CLS } from './classifier.js';

export class Scanner {
  constructor(net) {
    this.net = net; this.corners = null; this.lostN = 0; this.nc = 0; this.shiftN = 0; this.status = 'search';
    this.reset();
  }
  reset() { this.P = null; this.refPatch = null; this.dirty = new Int8Array(64).fill(3); this.lastKey = ''; this.stableN = 0; this.confirmedKey = ''; this.lab = null; }

  process(rgba, W, Hh, guide) {
    const g = V.toGray(rgba, W * Hh);
    if (!this.corners) {
      const r = V.searchBoard(g, W, Hh, guide);
      if (r && r.nc > 0.6) { this.corners = r.c; this.nc = r.nc; this.lostN = 0; this.reset(); }
      else { this.status = 'search'; return null; }
    } else {
      let r = V.refine(g, W, Hh, this.corners, [3, 1.5, 0.75, 0.4], 8);
      if (++this.shiftN % 5 === 0) { const f = V.fixShift(g, W, Hh, r.c); if (f.c !== r.c) { r = V.refine(g, W, Hh, f.c, [1, 0.5], 6); this.reset(); } }
      this.corners = r.c; this.nc = r.nc;
      if (r.nc < 0.45) { if (++this.lostN > 6) { this.corners = null; this.status = 'search'; return null; } } else this.lostN = 0;
    }
    const img = V.warpBoard(rgba, W, Hh, this.corners);
    const feats = V.squareFeatures(img);
    const [mu, sd] = boardStats(img);
    // kotak yg berubah sejak terakhir dikenali -> kenali ulang beberapa frame
    if (this.refPatch) for (let i = 0; i < 64; i++) {
      const d = V.sqDiff(feats[i].patch, this.refPatch[i]);
      if (d / Math.max(14, 0.6 * feats[i].nrm) > 0.4) this.dirty[i] = 3;
    }
    if (!this.refPatch) this.refPatch = new Array(64);
    const todo = [];
    for (let i = 0; i < 64; i++) if (this.dirty[i] > 0) todo.push(i);
    // cek ulang 6 kotak acak biar nggak nyangkut
    for (let k = 0; k < 6; k++) { const i = (Math.random() * 64) | 0; if (!this.dirty[i]) todo.push(i); }
    const res = classify(this.net, img, mu, sd, todo);
    if (!this.P) this.P = Array.from({ length: 64 }, () => new Float32Array(13));
    for (const i of todo) {
      const p = res[i], P = this.P[i], first = this.dirty[i] === 3 && !this.lab;
      for (let k = 0; k < 13; k++) P[k] = first ? p[k] : P[k] * 0.45 + p[k] * 0.55;
      if (this.dirty[i] > 0) this.dirty[i]--;
      this.refPatch[i] = feats[i].patch;
    }
    const lab = decode(this.P), key = lab.join(',');
    this.stableN = key === this.lastKey ? this.stableN + 1 : 0; this.lastKey = key;
    let busy = false; for (let i = 0; i < 64; i++) if (this.dirty[i] > 0) busy = true;
    this.status = busy ? 'reading' : 'ok';
    if (this.stableN >= 3 && key !== this.confirmedKey) {
      this.confirmedKey = key; this.lab = lab;
      return { pieces: lab.map(k => CLS[k]) };
    }
    return null;
  }
}

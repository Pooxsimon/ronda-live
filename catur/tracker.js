// Logika pelacak tanpa DOM: dipakai app.js dan tes offline.
import { Chess } from './chess.js';
import * as V from './vision.js';

export class Tracker {
  constructor() {
    this.corners = null; this.lostN = 0; this.nc = 0; this.shiftN = 0;
    this.bottom = 'w'; this.running = false; this.game = new Chess(); this.hist = [];
    this.cal = null; this.ref = null; this.feats = null; this.stableN = 0;
    this.hyps = null; this.pairHyps = null; this.confusedSince = 0; this.status = '';
    this.moves = []; this.onMove = null; this.last = null; this.now = () => performance.now();
  }
  sqName(i) { const r = i >> 3, q = i & 7; return this.bottom === 'w' ? 'abcdefgh'[q] + (8 - r) : 'abcdefgh'[7 - q] + (r + 1); }
  sqIndex(n) { const f = n.charCodeAt(0) - 97, rk = +n[1]; return this.bottom === 'w' ? (8 - rk) * 8 + f : (rk - 1) * 8 + (7 - f); }
  occMaskOf(ch) { const m = pieceMap(ch), a = new Array(64); for (let i = 0; i < 64; i++) a[i] = !!m[this.sqName(i)]; return a; }

  buildHyps(fen, depth) {
    const before = pieceMap(new Chess(fen));
    const mk = (fen2, sans, lans) => {
      const after = pieceMap(new Chess(fen2)), occ = new Array(64), chg = new Array(64);
      for (let i = 0; i < 64; i++) { const n = this.sqName(i); occ[i] = !!after[n]; chg[i] = before[n] !== after[n]; }
      return { sans, lans, fen: fen2, occ, chg };
    };
    const one = [];
    for (const mv of new Chess(fen).moves({ verbose: true })) {
      if (mv.promotion && mv.promotion !== 'q') continue;
      const c2 = new Chess(fen); c2.move(mv);
      one.push(mk(c2.fen(), [mv.san], [mv.from + mv.to + (mv.promotion || '')]));
    }
    if (depth === 1) return one;
    const two = [], seen = new Set();
    for (const h of one) for (const mv of new Chess(h.fen).moves({ verbose: true })) {
      if (mv.promotion && mv.promotion !== 'q') continue;
      const c2 = new Chess(h.fen); c2.move(mv);
      const key = c2.fen().split(' ')[0]; if (seen.has(key)) continue; seen.add(key);
      two.push(mk(c2.fen(), [h.sans[0], mv.san], [h.lans[0], mv.from + mv.to + (mv.promotion || '')]));
    }
    return two;
  }

  // rgba: data work canvas, guide: [x,y,s]
  process(rgba, W, Hh, guide) {
    const g = V.toGray(rgba, W * Hh);
    if (!this.corners) {
      const r = V.searchBoard(g, W, Hh, guide);
      if (r && r.nc > 0.6) { this.corners = r.c; this.nc = r.nc; this.lostN = 0; }
      else { this.feats = null; this.status = this.running ? 'lost' : 'search'; return; }
    } else {
      let r = V.refine(g, W, Hh, this.corners, [3, 1.5, 0.75, 0.4], 8);
      if (++this.shiftN % 5 === 0) { const f = V.fixShift(g, W, Hh, r.c); if (f.c !== r.c) r = V.refine(g, W, Hh, f.c, [1, 0.5], 6); }
      this.corners = r.c; this.nc = r.nc;
      if (r.nc < 0.45) { if (++this.lostN > 6) { this.corners = null; this.stableN = 0; this.status = 'lost'; return; } } else this.lostN = 0;
    }
    const feats = V.squareFeatures(V.warpBoard(rgba, W, Hh, this.corners));
    const prev = this.feats; this.feats = feats;
    if (!this.running) { this.status = 'found'; return; }
    const motion = prev ? V.frameMotion(feats, prev, this.cal) : 9;
    this.stableN = motion < 0.9 ? this.stableN + 1 : 0; this.motion = motion;
    if (this.stableN < 1) { this.pend = null; return; }
    this.judge(feats);
  }

  start(fen, side) {
    if (!this.feats) return { ok: false, bad: 64 };
    const ch = new Chess(fen);
    this.bottom = side === 'auto' ? V.detectOrientation(this.feats) : side;
    const mask = this.occMaskOf(ch), cal = V.calibrate(this.feats, mask), bad = V.occMismatch(this.feats, cal, mask);
    if (cal.sep < 3 || bad > 6) return { ok: false, bad };
    this.game = ch; this.cal = cal; this.ref = V.copyFeats(this.feats); this.hist = []; this.running = true;
    this.hyps = this.pairHyps = null; this.moves = [];
    return { ok: true, bad };
  }

  judge(feats) {
    const chg = V.changeVec(feats, this.ref, this.cal);
    const curOcc = this.occMaskOf(this.game), zero = new Array(64).fill(false);
    const cNone = V.scoreHyp(feats, chg, this.cal, curOcc, zero);
    if (!this.hyps) this.hyps = this.buildHyps(this.game.fen(), 1);
    const pick = list => { let b = null, s = Infinity; for (const h of list) { const c = V.scoreHyp(feats, chg, this.cal, h.occ, h.chg); if (!b || c < b.c) { if (b) s = Math.min(s, b.c); b = { h, c }; } else s = Math.min(s, c); } return [b, s]; };
    const [best, second] = pick(this.hyps);
    this.last = { cNone, best: best && best.c, san: best && best.h.sans.join(' '), second };
    const singleOk = best && best.c < cNone - 1.2 && best.c < second - 0.5 && best.c < 5;
    if (singleOk && best.c < 2.2) return this.confirm(best.h, feats);
    if (cNone > 3.5 || singleOk) {
      if (!this.pairHyps) this.pairHyps = this.buildHyps(this.game.fen(), 2);
      const [b2, s2] = pick(this.pairHyps);
      this.last.pair = b2 && b2.h.sans.join(' '); this.last.pairC = b2 && b2.c;
      if (b2 && b2.c < cNone - 2 && b2.c < s2 - 0.5 && b2.c < 6 && (!best || b2.c < best.c - 1)) return this.confirm(b2.h, feats);
      if (singleOk) return this.confirm(best.h, feats);
      this.pend = null;
      if (!this.confusedSince) this.confusedSince = this.now();
      this.status = this.now() - this.confusedSince > 4000 ? 'confused' : 'wait';
    } else {
      this.confusedSince = 0; this.status = 'ok'; this.pend = null;
      V.blendRef(this.ref, feats, this.cal);
    }
  }

  // langkah harus menang beberapa frame berturut-turut (bukan frame animasi)
  confirm(h, feats) {
    const key = h.lans.join(',');
    if (this.pend && this.pend.key === key) this.pend.n++; else this.pend = { key, n: 1 };
    if (this.pend.n >= 3) { this.pend = null; this.accept(h, feats); }
  }

  accept(h, feats) {
    this.hist.push({ fen: this.game.fen(), n: h.sans.length });
    for (const lan of h.lans) this.game.move({ from: lan.slice(0, 2), to: lan.slice(2, 4), promotion: lan[4] || 'q' });
    this.moves.push(...h.sans);
    this.ref = V.copyFeats(feats);
    const nc = V.calibrate(feats, this.occMaskOf(this.game));
    if (nc.sep > 3) for (const k of ['thr', 'scale', 'chgRef']) this.cal[k] = this.cal[k] * 0.7 + nc[k] * 0.3;
    this.hyps = this.pairHyps = null; this.confusedSince = 0; this.status = 'ok';
    this.lastLan = h.lans[h.lans.length - 1];
    if (this.onMove) this.onMove(h);
  }

  undo() {
    const h = this.hist.pop(); if (!h) return false;
    this.game = new Chess(h.fen); this.moves.splice(this.moves.length - h.n, h.n);
    if (this.feats) this.ref = V.copyFeats(this.feats);
    this.hyps = this.pairHyps = null; this.lastLan = null;
    return true;
  }

  setPosition(fen) {
    this.game = new Chess(fen); this.hyps = this.pairHyps = null; this.lastLan = null;
    if (this.feats && this.cal) this.ref = V.copyFeats(this.feats);
  }
}

export function pieceMap(ch) { const m = {}; for (const row of ch.board()) for (const p of row) if (p) m[p.square] = p.color + p.type; return m; }

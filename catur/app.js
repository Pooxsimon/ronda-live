import { Chess } from './chess.js';
import * as V from './vision.js';

const $ = id => document.getElementById(id);
const TEST = location.hash === '#test';
const NAMES = { p: 'Pion', n: 'Kuda', b: 'Gajah', r: 'Benteng', q: 'Menteri', k: 'Raja' };

const S = {
  video: $('vid'), work: document.createElement('canvas'), W: 480, Hh: 640, lastSend: 0, busy: false,
  corners: null, status: 'loading', bottom: 'w', myColor: 'w', map: null, prevMap: null, turn: 'w', fen: null, best: null, game: null, note: '',
};
window.__scan = { S, positions: [], dims: null };
const wctx = S.work.getContext('2d', { willReadFrequently: true });
const ov = $('ov'), octx = ov.getContext('2d');
const sqName = i => { const r = i >> 3, q = i & 7; return S.bottom === 'w' ? 'abcdefgh'[q] + (8 - r) : 'abcdefgh'[7 - q] + (r + 1); };
const sqIndex = n => { const f = n.charCodeAt(0) - 97, rk = +n[1]; return S.bottom === 'w' ? (8 - rk) * 8 + f : (rk - 1) * 8 + (7 - f); };

const W8 = new Worker('worker.js', { type: 'module' });
W8.onmessage = e => onWorker(e.data);
W8.onerror = e => setMsg('Gagal muat pembaca papan: ' + (e.message || 'error'));

// ---------- kamera ----------
async function startCam() {
  try {
    const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
    const v = S.video; v.srcObject = st; await v.play();
    window.__scan.dims = [v.videoWidth, v.videoHeight]; $('start').style.display = 'none';
    try { const tr = st.getVideoTracks()[0], cap = tr.getCapabilities ? tr.getCapabilities() : {}; if (cap.focusMode && cap.focusMode.includes('continuous')) tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) { }
    requestAnimationFrame(loop);
  } catch (e) {
    $('startErr').textContent = 'Kamera ga bisa dibuka: ' + (e.message || e) + '. Izinkan akses kamera di Chrome lalu coba lagi.';
  }
}
$('go').onclick = startCam;

function guideRect() { const s = Math.min(S.W, S.Hh) * 0.78; return [(S.W - s) / 2, (S.Hh - s) / 2, s]; }

function loop(t) {
  requestAnimationFrame(loop);
  const v = S.video; if (!v.videoWidth) return;
  if (!S.busy && t - S.lastSend >= 90) {
    S.lastSend = t; S.busy = true;
    const W = 480, Hh = Math.round(v.videoHeight * W / v.videoWidth);
    if (S.work.width !== W || S.work.height !== Hh) { S.work.width = W; S.work.height = Hh; S.W = W; S.Hh = Hh; W8.postMessage({ t: 'relock' }); }
    wctx.drawImage(v, 0, 0, W, Hh);
    const buf = wctx.getImageData(0, 0, W, Hh).data.buffer;
    W8.postMessage({ t: 'frame', buf, W, H: Hh, guide: guideRect() }, [buf]);
  }
  drawOverlay();
}

function onWorker(m) {
  if (m.t === 'error') { setMsg('Gagal muat pengenal bidak: ' + m.msg); return; }
  if (m.t !== 'state') return;
  S.busy = false; S.corners = m.corners; S.status = m.status;
  if (m.pos) onPosition(m.pos.pieces);
  const msg = {
    loading: 'Lagi nyiapin pengenal bidak…', search: 'Arahin kamera ke papan catur di layar, pas-in ke kotak hijau',
    reading: S.map ? null : 'Papan ketemu, lagi baca bidak…',
  }[m.status];
  setMsg(msg || S.note || (S.game ? (S.game.turn() === S.myColor ? 'Giliran lu' : 'Nunggu lawan jalan…') : 'Tahan HP-nya ya'));
}

// ---------- posisi hasil scan ----------
function onPosition(pieces) {
  // orientasi: putih di bawah kalau rata-rata baris bidak putih lebih ke bawah
  const side = $('optSide').value;
  if (side === 'auto') {
    let w = 0, wn = 0, b = 0, bn = 0;
    pieces.forEach((p, i) => { if (!p) return; const r = i >> 3; if (p[0] === 'w') { w += r; wn++; } else { b += r; bn++; } });
    if (wn && bn) { const d = w / wn - b / bn; if (Math.abs(d) > 0.8 || !S.map) S.bottom = d >= 0 ? 'w' : 'b'; }
  } else S.bottom = side;
  S.myColor = S.bottom;
  const map = {};
  pieces.forEach((p, i) => { if (p) map[sqName(i)] = p; });
  // siapa yg barusan jalan: warna bidak yg hilang dari kotaknya
  let mover = null;
  if (S.prevMap) {
    const movedColors = new Set();
    for (const [sq, p] of Object.entries(S.prevMap)) if (!map[sq] || map[sq][0] !== p[0]) movedColors.add(p[0]);
    if (movedColors.size === 1) mover = [...movedColors][0];
  }
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  S.turn = mover ? (mover === 'w' ? 'b' : 'w') : (S.prevMap ? S.turn : S.myColor);
  S.prevMap = map; S.map = map;
  window.__scan.positions.push(Object.entries(map).sort().map(([k, v]) => k + v).join(' '));
  if (buildFen(map, 'w') && buildFen(map, 'w').startsWith(START + ' ')) S.turn = 'w';
  const fen = buildFen(map, S.turn);
  S.best = null;
  if (!fen) { S.game = null; S.note = 'Bidak kebaca aneh. Pas-in lagi papannya atau dekatin kamera.'; showText('Belum kebaca jelas', 'Dekatin atau rapiin kamera ke papan'); renderBoard(); return; }
  S.note = ''; S.game = new Chess(fen); S.fen = fen; S.turn = fen.split(' ')[1];
  renderBoard(); analyze();
}

function buildFen(map, turn) {
  const rows = [];
  for (let rk = 8; rk >= 1; rk--) {
    let row = '', e = 0;
    for (const f of 'abcdefgh') {
      const p = map[f + rk];
      if (!p) { e++; continue; }
      if (e) { row += e; e = 0; }
      row += p[0] === 'w' ? p[1].toUpperCase() : p[1];
    }
    if (e) row += e; rows.push(row);
  }
  if (/[pP]/.test(rows[0] + rows[7])) return null;
  let cr = '';
  if (map.e1 === 'wk') { if (map.h1 === 'wr') cr += 'K'; if (map.a1 === 'wr') cr += 'Q'; }
  if (map.e8 === 'bk') { if (map.h8 === 'br') cr += 'k'; if (map.a8 === 'br') cr += 'q'; }
  const mk = t => rows.join('/') + ' ' + t + ' ' + (cr || '-') + ' - 0 1';
  // sisi yang nggak lagi jalan nggak boleh kena skak; kalau kena, giliran sebaliknya
  for (const t of [turn, turn === 'w' ? 'b' : 'w']) {
    let ch; try { ch = new Chess(mk(t)); } catch (e) { return null; }
    const other = t === 'w' ? 'b' : 'w';
    const ksq = Object.keys(map).find(s => map[s] === other + 'k');
    if (ksq && ch.isAttacked(ksq, t)) continue;
    return mk(t);
  }
  return null;
}

// ---------- Stockfish ----------
let eng = null, engBusy = false, engPending = null, engFen = null, engReady = false;
function initEngine() {
  try {
    eng = new Worker('sf/stockfish-17.1-lite-single-03e3232.js');
    eng.onmessage = e => onEngine(String(e.data));
    eng.postMessage('uci'); eng.postMessage('isready');
  } catch (e) { $('bestSub').textContent = 'Mesin catur gagal dimuat: ' + e.message; }
}
function onEngine(line) {
  if (line === 'readyok') { engReady = true; if (engPending) { const f = engPending; engPending = null; goEngine(f); } return; }
  if (line.startsWith('info') && line.includes(' pv ')) {
    const d = +(/ depth (\d+)/.exec(line) || [])[1];
    const cp = / score cp (-?\d+)/.exec(line), mt = / score mate (-?\d+)/.exec(line), pv = / pv (\S+)/.exec(line);
    if (d >= 6 && pv && !engPending) showBest(pv[1], cp ? +cp[1] : null, mt ? +mt[1] : null, false);
  } else if (line.startsWith('bestmove')) {
    engBusy = false;
    if (engPending) { const f = engPending; engPending = null; goEngine(f); return; }
    const bm = line.split(' ')[1];
    if (bm && bm !== '(none)') showBest(bm, null, null, true);
  }
}
function goEngine(fen) {
  if (!engReady || engBusy) { engPending = fen; if (engBusy) eng.postMessage('stop'); return; }
  engBusy = true; engFen = fen;
  eng.postMessage('position fen ' + fen);
  eng.postMessage('go movetime ' + $('optTime').value);
}
function analyze() {
  if (!S.game) return;
  if (S.game.isCheckmate()) { showText('Skakmat!', ''); return; }
  if (S.game.isStalemate()) { showText('Remis (pat)', ''); return; }
  const mine = S.game.turn() === S.myColor;
  if (!mine && !$('optBoth').checked) { showText('Nunggu lawan jalan…', 'Jalan terbaik muncul pas giliran lu'); renderBoard(); return; }
  showText('Mikir…', mine ? 'Giliran lu' : 'Giliran lawan');
  goEngine(S.fen);
}
function showBest(lan, cp, mate, final) {
  if (!S.game || engFen !== S.fen) return;
  const from = lan.slice(0, 2), to = lan.slice(2, 4), p = S.game.get(from); if (!p) return;
  if (cp !== null || mate !== null) {
    const sgn = S.game.turn() === 'w' ? 1 : -1;
    const sc = mate !== null ? 'M' + Math.abs(mate) : ((cp * sgn) / 100).toFixed(1);
    const ev = $('evalBox'); ev.textContent = String(sc).replace('-', '−');
    const whiteGood = mate !== null ? mate * sgn > 0 : cp * sgn >= 0;
    ev.style.background = whiteGood ? '#fff' : '#111'; ev.style.color = whiteGood ? '#111' : '#fff';
  }
  const mine = S.game.turn() === S.myColor, changed = !S.best || S.best.lan !== lan;
  S.best = { from, to, lan, mine };
  showText(NAMES[p.type] + ' ' + from + ' → ' + to + (lan[4] ? ' (jadi Menteri)' : ''), (mine ? 'Jalan terbaik buat lu' : 'Jalan terbaik lawan') + (final ? '' : ' · masih mikir…'));
  renderBoard();
  if (final && changed && mine && $('optBeep').checked) beep();
}
function showText(a, b) { $('bestTxt').textContent = a; $('bestSub').textContent = b; }
let actx = null;
function beep() { try { actx = actx || new AudioContext(); const o = actx.createOscillator(), gn = actx.createGain(); o.frequency.value = 880; gn.gain.value = 0.08; o.connect(gn).connect(actx.destination); o.start(); gn.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.25); o.stop(actx.currentTime + 0.3); } catch (e) { } }

// ---------- overlay di kamera ----------
function drawOverlay() {
  const v = S.video, cw = v.clientWidth, ch = v.clientHeight, dpr = window.devicePixelRatio || 1;
  if (ov.width !== Math.round(cw * dpr) || ov.height !== Math.round(ch * dpr)) { ov.width = Math.round(cw * dpr); ov.height = Math.round(ch * dpr); }
  const c = octx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, ov.width, ov.height);
  if (!v.videoWidth) return;
  const sc = Math.min(cw / v.videoWidth, ch / v.videoHeight), ox = (cw - v.videoWidth * sc) / 2, oy = (ch - v.videoHeight * sc) / 2;
  const k = sc * v.videoWidth / S.W;
  c.setTransform(dpr, 0, 0, dpr, ox * dpr, oy * dpr);
  c.lineWidth = 3;
  if (!S.corners) {
    const [x, y, s] = guideRect();
    c.strokeStyle = '#86b84a'; c.setLineDash([14, 10]); c.strokeRect(x * k, y * k, s * k, s * k); c.setLineDash([]);
    return;
  }
  const H = V.homography(S.corners);
  c.strokeStyle = S.map ? '#86b84acc' : '#f0b13a'; c.beginPath();
  S.corners.forEach((p, i) => i ? c.lineTo(p[0] * k, p[1] * k) : c.moveTo(p[0] * k, p[1] * k)); c.closePath(); c.stroke();
  if (S.best) {
    const ctr = n => { const i = sqIndex(n); return V.mapPt(H, ((i & 7) + 0.5) / 8, ((i >> 3) + 0.5) / 8).map(z => z * k); };
    const a = ctr(S.best.from), b = ctr(S.best.to), col = S.best.mine ? '#2ecc40' : '#ff4136';
    const sqw = Math.hypot(S.corners[1][0] - S.corners[0][0], S.corners[1][1] - S.corners[0][1]) * k / 8;
    c.strokeStyle = col; c.lineWidth = 4;
    for (const n of [S.best.from, S.best.to]) {
      const i = sqIndex(n), q = i & 7, r = i >> 3;
      const pts = [[q, r], [q + 1, r], [q + 1, r + 1], [q, r + 1]].map(([u, v]) => V.mapPt(H, u / 8, v / 8).map(z => z * k));
      c.beginPath(); pts.forEach((p, j) => j ? c.lineTo(...p) : c.moveTo(...p)); c.closePath(); c.stroke();
    }
    arrow(c, a, b, Math.max(5, sqw * 0.22), col);
  }
}
function arrow(c, a, b, w, col) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L, hl = Math.min(w * 2.6, L * 0.5);
  const bx = b[0] - ux * hl, by = b[1] - uy * hl;
  c.fillStyle = col; c.globalAlpha = 0.85; c.beginPath();
  c.moveTo(a[0] - uy * w / 2, a[1] + ux * w / 2); c.lineTo(bx - uy * w / 2, by + ux * w / 2); c.lineTo(bx - uy * w * 1.5, by + ux * w * 1.5);
  c.lineTo(b[0], b[1]); c.lineTo(bx + uy * w * 1.5, by - ux * w * 1.5); c.lineTo(bx + uy * w / 2, by - ux * w / 2); c.lineTo(a[0] + uy * w / 2, a[1] - ux * w / 2);
  c.closePath(); c.fill(); c.globalAlpha = 1;
}

// ---------- papan kecil ----------
const PIECE_URL = {};
for (const c of 'wb') for (const t of 'PNBRQK') PIECE_URL[c + t.toLowerCase()] = 'pieces/' + c + t + '.svg';
const boardEl = $('board');
function renderBoard() {
  const map = S.map || {}, cells = [];
  for (let i = 0; i < 64; i++) {
    const n = sqName(i), r = i >> 3, q = i & 7, p = map[n];
    let cls = (r + q) & 1 ? 'd' : 'l';
    if (S.best && n === S.best.from) cls += ' fr';
    if (S.best && n === S.best.to) cls += ' to';
    cells.push(`<div class="${cls}" style="${p ? `background-image:url(${PIECE_URL[p]})` : ''}"></div>`);
  }
  let svg = '';
  if (S.best) {
    const a = sqIndex(S.best.from), b = sqIndex(S.best.to), col = S.best.mine ? '#1e9e33' : '#d63a2f';
    svg = `<defs><marker id="ah" markerWidth="3" markerHeight="3" refX="1.6" refY="1.5" orient="auto"><path d="M0,0 L3,1.5 L0,3 z" fill="${col}"/></marker></defs><line x1="${(a & 7) + .5}" y1="${(a >> 3) + .5}" x2="${(b & 7) + .5}" y2="${(b >> 3) + .5}" stroke="${col}" stroke-width=".22" stroke-opacity=".85" marker-end="url(#ah)"/>`;
  }
  boardEl.innerHTML = cells.join('') + `<svg id="arrowSvg" viewBox="0 0 8 8">${svg}</svg>`;
}

$('btnRelock').onclick = () => { S.map = S.prevMap = null; S.best = null; renderBoard(); W8.postMessage({ t: 'relock' }); };
$('btnTurn').onclick = () => { if (!S.map) return; const f = buildFen(S.map, S.turn === 'w' ? 'b' : 'w'); if (f) { S.fen = f; S.turn = f.split(' ')[1]; S.game = new Chess(f); S.best = null; renderBoard(); analyze(); } };
$('optSide').onchange = () => { S.prevMap = null; };
$('optBoth').onchange = () => analyze();

function setMsg(t) { const m = $('msg'); if (m.textContent !== t) m.textContent = t; }
renderBoard();
initEngine();
if (TEST) startCam();

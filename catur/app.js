import { Chess } from './chess.js';
import * as V from './vision.js';
import { pieceMap } from './tracker.js';

const $ = id => document.getElementById(id);
const TEST = location.hash === '#test';
const NAMES = { p: 'Pion', n: 'Kuda', b: 'Gajah', r: 'Benteng', q: 'Menteri', k: 'Raja' };

// salinan keadaan dari worker
const T = {
  game: new Chess(), bottom: 'w', running: false, corners: null, status: 'search', nc: 0, lastLan: null, histN: 0, moves: [], hasFeats: false,
  sqName(i) { const r = i >> 3, q = i & 7; return this.bottom === 'w' ? 'abcdefgh'[q] + (8 - r) : 'abcdefgh'[7 - q] + (r + 1); },
  sqIndex(n) { const f = n.charCodeAt(0) - 97, rk = +n[1]; return this.bottom === 'w' ? (8 - rk) * 8 + f : (rk - 1) * 8 + (7 - f); },
};
const S = { video: $('vid'), work: document.createElement('canvas'), W: 480, Hh: 640, lastSend: 0, busy: false, best: null, myColor: 'w' };
window.__scan = { T, S, dims: null, get moves() { return T.moves; } };
const wctx = S.work.getContext('2d', { willReadFrequently: true });
const ov = $('ov'), octx = ov.getContext('2d');
const sqName = i => T.sqName(i), sqIndex = n => T.sqIndex(n);

const W8 = new Worker('worker.js', { type: 'module' });
W8.onmessage = e => onState(e.data);
W8.onerror = e => { setMsg('Gagal muat pembaca papan: ' + (e.message || 'error')); };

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

// kirim frame ke worker hanya kalau worker lagi nganggur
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

function onState(m) {
  if (m.t !== 'state') return;
  S.busy = false;
  Object.assign(T, { corners: m.corners, status: m.status, nc: m.nc, running: m.running, bottom: m.bottom, lastLan: m.lastLan, histN: m.histN, moves: m.moves, hasFeats: m.status !== 'search' && m.status !== 'lost' });
  if (m.startResult && !m.startResult.ok && !m.auto) setMsg('Posisi di layar beda sama posisi yang dipilih (' + m.startResult.bad + ' kotak). Pas-in lagi papannya atau Atur posisi.');
  if (m.changed || (m.startResult && m.startResult.ok)) {
    T.game = new Chess(m.fen);
    if (m.startResult && m.startResult.ok) { S.myColor = $('optSide').value === 'auto' ? T.bottom : $('optSide').value; $('btnStart').textContent = 'Mulai ulang'; }
    afterPositionChange();
  }
  if (!T.running) {
    const ok = T.status === 'found';
    $('btnStart').disabled = !ok;
    setMsg(ok ? 'Papan ketemu ✓ Tekan Mulai (game harus di posisi awal)' : 'Pas-in papan catur di layar ke kotak hijau');
    if (TEST && ok && T.nc > 0.9 && !S.testStarted) { S.testStarted = true; W8.postMessage({ t: 'start', fen: new Chess().fen(), side: $('optSide').value }); }
    return;
  }
  const msg = { lost: 'Papan hilang. Arahkan lagi ke kotak hijau.', confused: 'Posisi di layar ga cocok. Cek papan kecil di bawah, pakai Undo atau Atur posisi.', wait: 'Ngecek langkah…' }[T.status];
  setMsg(msg || (T.game.isGameOver() ? 'Game selesai' : T.game.turn() === S.myColor ? 'Giliran lu' : 'Nunggu lawan jalan…'));
}

function afterPositionChange() {
  S.best = null;
  renderBoard(); renderMoves();
  $('btnUndo').disabled = T.histN === 0;
  analyze();
}

$('btnStart').onclick = () => W8.postMessage({ t: 'start', fen: new Chess().fen(), side: $('optSide').value });
$('btnRelock').onclick = () => W8.postMessage({ t: 'relock' });
$('btnUndo').onclick = () => W8.postMessage({ t: 'undo' });
$('optSide').onchange = () => { if (T.running) { S.myColor = $('optSide').value === 'auto' ? T.bottom : $('optSide').value; analyze(); } };
$('optBoth').onchange = () => analyze();

// ---------- Stockfish ----------
let eng = null, engBusy = false, engPending = null, engFen = null, engReady = false;
function initEngine() {
  try {
    eng = new Worker('sf/stockfish-17.1-lite-single-03e3232.js');
    eng.onmessage = e => onEngine(String(e.data));
    eng.postMessage('uci');
    eng.postMessage('isready');
  } catch (e) { $('bestSub').textContent = 'Mesin catur gagal dimuat: ' + e.message; }
}
function onEngine(line) {
  if (line === 'readyok') { engReady = true; if (engPending) { const f = engPending; engPending = null; goEngine(f); } return; }
  if (line.startsWith('info') && line.includes(' pv ')) {
    const d = +(/ depth (\d+)/.exec(line) || [])[1];
    const cp = / score cp (-?\d+)/.exec(line), mt = / score mate (-?\d+)/.exec(line);
    const pv = / pv (\S+)/.exec(line);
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
  if (!T.running) return;
  if (T.game.isGameOver()) { showText(T.game.isCheckmate() ? 'Skakmat!' : 'Remis', ''); return; }
  const mine = T.game.turn() === S.myColor;
  if (!mine && !$('optBoth').checked) { S.best = null; showText('Nunggu lawan…', 'Langkah terbaik muncul pas giliran lu'); renderBoard(); return; }
  showText('Mikir…', mine ? 'Giliran lu' : 'Giliran lawan');
  goEngine(T.game.fen());
}
let lastScore = null;
function showBest(lan, cp, mate, final) {
  if (engFen !== T.game.fen()) return;
  const from = lan.slice(0, 2), to = lan.slice(2, 4);
  const p = T.game.get(from); if (!p) return;
  if (cp !== null || mate !== null) {
    const sgn = T.game.turn() === 'w' ? 1 : -1;
    lastScore = mate !== null ? 'M' + Math.abs(mate) * Math.sign(mate * sgn) : ((cp * sgn) / 100).toFixed(1);
    const ev = $('evalBox'); ev.textContent = String(lastScore).replace('-', '−');
    const whiteGood = mate !== null ? mate * sgn > 0 : cp * sgn >= 0;
    ev.style.background = whiteGood ? '#fff' : '#111'; ev.style.color = whiteGood ? '#111' : '#fff';
  }
  const mine = T.game.turn() === S.myColor;
  const changed = !S.best || S.best.lan !== lan;
  S.best = { from, to, lan, mine };
  showText(NAMES[p.type] + ' ' + from + ' → ' + to + (lan[4] ? ' (jadi Menteri)' : ''), (mine ? 'Jalan terbaik buat lu' : 'Jalan terbaik lawan') + (final ? '' : ' · masih mikir…'));
  renderBoard();
  if (final && changed && mine && $('optBeep').checked) beep();
}
function showText(a, b) { $('bestTxt').textContent = a; $('bestSub').textContent = b; }
let actx = null;
function beep() { try { actx = actx || new AudioContext(); const o = actx.createOscillator(), gn = actx.createGain(); o.frequency.value = 880; gn.gain.value = 0.08; o.connect(gn).connect(actx.destination); o.start(); gn.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.25); o.stop(actx.currentTime + 0.3); } catch (e) { } }

// ---------- gambar overlay di kamera ----------
// petakan koordinat work-canvas ke layar (video object-fit: contain)
function drawOverlay() {
  const v = S.video, cw = v.clientWidth, ch = v.clientHeight, dpr = window.devicePixelRatio || 1;
  if (ov.width !== Math.round(cw * dpr) || ov.height !== Math.round(ch * dpr)) { ov.width = Math.round(cw * dpr); ov.height = Math.round(ch * dpr); }
  const c = octx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, ov.width, ov.height);
  if (!v.videoWidth) return;
  const sc = Math.min(cw / v.videoWidth, ch / v.videoHeight), ox = (cw - v.videoWidth * sc) / 2, oy = (ch - v.videoHeight * sc) / 2;
  const k = sc * v.videoWidth / S.W;
  c.setTransform(dpr, 0, 0, dpr, ox * dpr, oy * dpr);
  c.lineWidth = 3;
  if (!T.corners) {
    const [x, y, s] = guideRect();
    c.strokeStyle = '#86b84a'; c.setLineDash([14, 10]); c.strokeRect(x * k, y * k, s * k, s * k); c.setLineDash([]);
    return;
  }
  const H = V.homography(T.corners);
  c.strokeStyle = T.running ? '#86b84acc' : '#f0b13a'; c.beginPath();
  T.corners.forEach((p, i) => i ? c.lineTo(p[0] * k, p[1] * k) : c.moveTo(p[0] * k, p[1] * k)); c.closePath(); c.stroke();
  if (S.best && T.running) {
    const ctr = n => { const i = sqIndex(n); return V.mapPt(H, ((i & 7) + 0.5) / 8, ((i >> 3) + 0.5) / 8).map(z => z * k); };
    const a = ctr(S.best.from), b = ctr(S.best.to);
    const col = S.best.mine ? '#2ecc40' : '#ff4136';
    const sqw = Math.hypot(T.corners[1][0] - T.corners[0][0], T.corners[1][1] - T.corners[0][1]) * k / 8;
    arrow(c, a, b, Math.max(5, sqw * 0.22), col);
    c.strokeStyle = col; c.lineWidth = 4;
    for (const n of [S.best.from, S.best.to]) {
      const i = sqIndex(n), q = i & 7, r = i >> 3;
      const pts = [[q, r], [q + 1, r], [q + 1, r + 1], [q, r + 1]].map(([u, v]) => V.mapPt(H, u / 8, v / 8).map(z => z * k));
      c.beginPath(); pts.forEach((p, j) => j ? c.lineTo(...p) : c.moveTo(...p)); c.closePath(); c.stroke();
    }
  }
}
function arrow(c, a, b, w, col) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L, hl = w * 2.6;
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
let editMode = false, edPiece = 'wp', edGame = null;
function renderBoard() {
  const ch = editMode ? edGame : T.game, pm = pieceMap(ch), cells = [];
  for (let i = 0; i < 64; i++) {
    const n = sqName(i), r = i >> 3, q = i & 7, p = pm[n];
    let cls = (r + q) & 1 ? 'd' : 'l';
    if (!editMode && T.lastLan && (n === T.lastLan.slice(0, 2) || n === T.lastLan.slice(2, 4))) cls += ' hi';
    if (!editMode && S.best && n === S.best.from) cls += ' fr';
    if (!editMode && S.best && n === S.best.to) cls += ' to';
    cells.push(`<div class="${cls}" data-sq="${n}" style="${p ? `background-image:url(${PIECE_URL[p]})` : ''}"></div>`);
  }
  let svg = '';
  if (!editMode && S.best) {
    const a = sqIndex(S.best.from), b = sqIndex(S.best.to);
    const col = S.best.mine ? '#1e9e33' : '#d63a2f';
    svg = `<defs><marker id="ah" markerWidth="3" markerHeight="3" refX="1.6" refY="1.5" orient="auto"><path d="M0,0 L3,1.5 L0,3 z" fill="${col}"/></marker></defs><line x1="${(a & 7) + .5}" y1="${(a >> 3) + .5}" x2="${(b & 7) + .5}" y2="${(b >> 3) + .5}" stroke="${col}" stroke-width=".22" stroke-opacity=".85" marker-end="url(#ah)"/>`;
  }
  boardEl.innerHTML = cells.join('') + `<svg id="arrowSvg" viewBox="0 0 8 8">${svg}</svg>`;
}
function renderMoves() {
  const h = T.game.history(); let s = '';
  for (let i = 0; i < h.length; i += 2) s += `${i / 2 + 1}. ${h[i]} ${h[i + 1] || ''}  `;
  $('moves').textContent = s ? 'Langkah: ' + s : '';
}

// ---------- editor posisi ----------
const pal = $('pal');
pal.innerHTML = ['wk', 'wq', 'wr', 'wb', 'wn', 'wp', 'x', 'bk', 'bq', 'br', 'bb', 'bn', 'bp', ''].map(p =>
  p === 'x' ? '<div data-p="x" style="display:grid;place-items:center;font-size:22px">✕</div>' : p ? `<div data-p="${p}" style="background-image:url(${PIECE_URL[p]})"></div>` : '<div style="visibility:hidden"></div>').join('');
pal.onclick = e => { const d = e.target.closest('[data-p]'); if (!d) return; edPiece = d.dataset.p; [...pal.children].forEach(x => x.classList.toggle('sel', x === d)); };
pal.children[5].classList.add('sel');
$('btnEdit').onclick = () => {
  editMode = true; edGame = new Chess(T.game.fen());
  $('edTurn').value = edGame.turn(); $('editor').classList.add('on'); renderBoard();
};
boardEl.onclick = e => {
  if (!editMode) return; const d = e.target.closest('[data-sq]'); if (!d) return;
  const sq = d.dataset.sq; edGame.remove(sq);
  if (edPiece !== 'x') edGame.put({ type: edPiece[1], color: edPiece[0] }, sq);
  renderBoard();
};
$('edInit').onclick = () => { edGame = new Chess(); renderBoard(); };
$('edClear').onclick = () => { edGame.clear(); renderBoard(); };
$('edDone').onclick = () => {
  const parts = edGame.fen().split(' '); parts[1] = $('edTurn').value; parts[3] = '-';
  let fen = parts.join(' '), ok = true;
  try { new Chess(fen); } catch (e) { ok = false; }
  if (!ok) { showText('Posisi ga valid', 'Pastikan ada 1 raja putih dan 1 raja hitam'); return; }
  editMode = false; $('editor').classList.remove('on');
  W8.postMessage({ t: 'set', fen, side: $('optSide').value });
};

function setMsg(t) { const m = $('msg'); if (m.textContent !== t) m.textContent = t; }

renderBoard();
initEngine();
if (TEST) startCam();


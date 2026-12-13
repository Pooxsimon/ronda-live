// Proses baca papan di thread terpisah biar kamera nggak patah-patah.
import { Tracker } from './tracker.js';

const T = new Tracker();
let lastFen = null;

function state(extra) {
  const fen = T.game.fen();
  const msg = {
    t: 'state', corners: T.corners, status: T.status, nc: T.nc, running: T.running,
    bottom: T.bottom, fen, lastLan: T.lastLan || null, moves: T.moves, histN: T.hist.length,
    changed: fen !== lastFen, ...extra,
  };
  lastFen = fen;
  postMessage(msg);
}

onmessage = e => {
  const m = e.data;
  if (m.t === 'frame') {
    T.process(new Uint8ClampedArray(m.buf), m.W, m.H, m.guide);
    state();
  } else if (m.t === 'start') {
    T.running = false;
    const r = T.start(m.fen, m.side);
    state({ startResult: r });
  } else if (m.t === 'undo') { T.undo(); state(); }
  else if (m.t === 'set') {
    if (T.feats) {
      const was = T.running; T.running = false;
      const r = T.start(m.fen, m.side);
      if (!r.ok) { T.setPosition(m.fen); T.running = was && !!T.cal; }
    } else T.setPosition(m.fen);
    state();
  } else if (m.t === 'relock') { T.corners = null; state(); }
};

// Proses baca papan di thread terpisah biar kamera nggak patah-patah.
import { Scanner } from './scanner.js';
import { loadNet } from './classifier.js';

let S = null, queue = null;
loadNet('pieces_net.bin').then(net => { S = new Scanner(net); postMessage({ t: 'ready' }); if (queue) handle(queue); })
  .catch(e => postMessage({ t: 'error', msg: String(e) }));

function handle(m) {
  if (m.t === 'frame') {
    const pos = S.process(new Uint8ClampedArray(m.buf), m.W, m.H, m.guide);
    postMessage({ t: 'state', corners: S.corners, status: S.status, nc: S.nc, pos });
  } else if (m.t === 'relock') { S.corners = null; S.reset(); postMessage({ t: 'state', corners: null, status: 'search', nc: 0, pos: null }); }
}
onmessage = e => { if (!S) { queue = e.data; if (e.data.t === 'frame') postMessage({ t: 'state', corners: null, status: 'loading', nc: 0, pos: null }); return; } handle(e.data); };

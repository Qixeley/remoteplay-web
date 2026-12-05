// End-to-end ntfy signaling: web POSTs pair immediately (no WS required),
// receives via HTTP poll when WebSocket is blocked, answers a chunked offer.
'use strict';
const fs = require('fs');
const path = require('path');
const appJs = fs.readFileSync(path.join(__dirname, '../web/app.js'), 'utf8');

function extract(src, startRe, endRe) {
  const s = src.search(startRe);
  const e = src.search(endRe);
  if (s < 0 || e < 0 || e <= s) throw new Error('extract failed ' + startRe);
  return src.slice(s, e);
}

const settings = { sig: 'ntfy', ntfy: 'https://ntfy.sh' }; // ntfy base is replaced in main() by the hermetic fake-ntfy server (NTFY_REAL=1 uses the public one)
const rnd = n => Array.from(require('crypto').randomBytes(n), b => b.toString(16).padStart(2, '0')).join('');
const store = { _m: {}, get(k, d) { return k in this._m ? this._m[k] : d; }, set(k, v) { this._m[k] = v; } };
const { Signal, phoneRotDeg, browserId, browserLabel } = eval(
  extract(appJs, /^function browserId/m, /^\/\* ---------------- Profiles/m) + '\n' +
  extract(appJs, /^function phoneRotDeg/m, /^function applyPhoneSize/m) + '\n' +
  extract(appJs, /^class Signal /m, /^\/\* ---------------- WebRTC session/m) +
  '\n({ Signal, phoneRotDeg, browserId, browserLabel })'
);

const wait = (ms) => new Promise(r => setTimeout(r, ms));
const topicUrl = code => `${settings.ntfy}/rplay-${code}`;
const post = (code, o) => fetch(topicUrl(code), { method: 'POST', body: JSON.stringify({ from: 'phone', ...o }) })
  .then(r => { if (!r.ok) throw new Error('phone POST ' + r.status); });

function subscribePhone(code) {
  const log = [];
  const pending = {};
  const ws = new WebSocket(topicUrl(code).replace(/^http/, 'ws') + '/ws');
  const ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('phone ws timeout')), 15000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
    ws.addEventListener('error', ev => { clearTimeout(t); reject(new Error('phone ws error')); });
  });
  ws.addEventListener('message', ev => {
    let env; try { env = JSON.parse(ev.data); } catch { return; }
    if (env.event !== 'message') return;
    let m; try { m = JSON.parse(env.message); } catch { return; }
    if (m.from === 'phone') return;
    if (m.n > 1 && m.sdp != null) {
      const p = pending[m.cid] = pending[m.cid] || [];
      p[m.i] = m.sdp;
      if (p.filter(x => x != null).length < m.n) return;
      delete pending[m.cid];
      m = { from: m.from, type: m.type, sdp: p.join('') };
    }
    log.push(m);
  });
  const waitType = (type, ms = 20000) => new Promise((resolve, reject) => {
    const found = () => log.find(m => m.type === type);
    if (found()) return resolve(found());
    const t = setTimeout(() => reject(new Error('timeout waiting for ' + type + ' (seen ' + log.map(m => m.type).join(',') + ')')), ms);
    const i = setInterval(() => { const m = found(); if (m) { clearTimeout(t); clearInterval(i); resolve(m); } }, 50);
  });
  return { ws, ready, log, waitType, close() { try { ws.close(); } catch {} } };
}

class DeadWS {
  constructor() { this.readyState = 3; queueMicrotask(() => { this.onerror && this.onerror(new Event('error')); this.onclose && this.onclose({ code: 1006 }); }); }
  close() { this.readyState = 3; }
  send() {}
}
DeadWS.CONNECTING = 0; DeadWS.OPEN = 1; DeadWS.CLOSING = 2; DeadWS.CLOSED = 3;

async function testPollFallback() {
  const code = String(100000 + Math.floor(Math.random() * 899999));
  const RealWS = global.WebSocket;
  const phone = subscribePhone(code);
  await phone.ready;

  global.WebSocket = DeadWS; // school-filter: web cannot open wss
  const msgs = [];
  const states = [];
  const sig = new Signal(code, m => msgs.push(m), (st, info) => states.push({ st, info }));

  const pair = await phone.waitType('pair', 15000);
  if (pair.type !== 'pair') throw new Error('expected pair');
  if (!/^[0-9a-f]{16}$/i.test(pair.bid || '')) throw new Error('pair missing bid: ' + JSON.stringify(pair));
  if (!pair.ua || !/ on /.test(pair.ua)) throw new Error('pair missing ua: ' + JSON.stringify(pair));

  const offerSdp = 'O'.repeat(3000) + '-end';
  const cid = 'c1', n = Math.ceil(offerSdp.length / 2800);
  for (let i = 0; i < n; i++) await post(code, { type: 'offer', cid, i, n, sdp: offerSdp.slice(i * 2800, (i + 1) * 2800) });

  const deadline = Date.now() + 20000;
  while (!msgs.some(m => m.type === 'offer') && Date.now() < deadline) await wait(200);
  const offer = msgs.find(m => m.type === 'offer');
  if (!offer) throw new Error('web never got offer via fallback; states=' + JSON.stringify(states) + ' msgs=' + JSON.stringify(msgs));
  if (offer.sdp !== offerSdp) throw new Error('reassembled SDP mismatch: ' + offer.sdp.length + ' vs ' + offerSdp.length);

  const trans = states.filter(s => s.st === 'open').map(s => s.info && s.info.transport);
  if (!trans.includes('poll') && !trans.includes('sse')) throw new Error('expected sse or poll transport, got ' + JSON.stringify(states));

  await sig.send({ type: 'answer', sdp: 'A'.repeat(50) });
  const answer = await phone.waitType('answer', 15000);
  if (answer.sdp !== 'A'.repeat(50)) throw new Error('answer mismatch');

  const pairsBefore = phone.log.filter(m => m.type === 'pair').length;
  await post(code, { type: 'bye' });
  const deadline2 = Date.now() + 12000;
  while (phone.log.filter(m => m.type === 'pair').length <= pairsBefore && Date.now() < deadline2) await wait(200);
  if (phone.log.filter(m => m.type === 'pair').length <= pairsBefore) throw new Error('pair was not resent after bye');
  if (msgs.filter(m => m.type === 'peer-left').length < 1) throw new Error('bye did not surface peer-left');

  sig.close();
  phone.close();
  global.WebSocket = RealWS;
  return { code, transport: trans[trans.length - 1], offerChunks: n };
}

function testHelpers() {
  const cases = [[0, 0], [1, 90], [2, 180], [3, 270], [90, 90], [180, 180], [270, 270]];
  for (const [inR, out] of cases) {
    const got = phoneRotDeg(inR);
    if (got !== out) throw new Error('phoneRotDeg(' + inR + ')=' + got + ' expected ' + out);
  }
  if (phoneRotDeg(undefined) != null) throw new Error('undefined rot');
  const id = browserId(); if (!/^[0-9a-f]{16}$/i.test(id) || browserId() !== id) throw new Error('bid not stable');
  const ua = browserLabel(); if (!/ on /.test(ua)) throw new Error('ua label: ' + ua);
}

(async () => {
  testHelpers();
  console.log('helpers ok (rot 0-3 and degrees)');
  const nb = await require('./fake-ntfy').base(); settings.ntfy = nb.url; console.log('ntfy base:', nb.url, nb.real ? '(real network)' : '(local fake-ntfy)');
  const r = await testPollFallback();
  await nb.close();
  console.log('ntfy poll-fallback OK: code', r.code, 'transport', r.transport, 'chunked offer', r.offerChunks, 'parts; pair posted without WebSocket; bye resumed pair');
  process.exit(0);
})().catch(e => { console.error('FAIL', e.stack || e.message); process.exit(1); });

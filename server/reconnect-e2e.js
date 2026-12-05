// Reconnect (1.4.0): the mock phone drops and re-offers on the same code. WebRTC is faked in the page (this sandbox's Chrome has no
// UDP), signaling is a real WebSocket server; the Node side plays the phone's signaling.
// usage: NODE_PATH=/tmp/node_modules node reconnect-e2e.js
'use strict';
const H = require('./_harness'); const { ok, wait } = H;
const { WebSocketServer } = require('ws');
const sdp = (sess, ver) => `v=0\r\no=- ${sess} ${ver} IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n`;
(async () => {
  const wss = new WebSocketServer({ port: 0 }); await new Promise(r => wss.on('listening', r));
  const port = wss.address().port; const web = { ws: null, got: [] };
  wss.on('connection', ws => { web.ws = ws; ws.on('message', raw => { try { web.got.push(JSON.parse(raw)); } catch {} }); });
  const toWeb = o => web.ws.send(JSON.stringify(o));
  const h = await H.launch(`?debug&ws=ws://127.0.0.1:${port}&code=424242`, undefined, { beforeLoad: p => p.evaluateOnNewDocument(() => {
    window.__pcs = [];
    class DC { constructor(label) { this.label = label; this.readyState = 'open'; this.sent = []; } send(d) { this.sent.push(d); } close() { this.readyState = 'closed'; } }
    class FakePC {
      constructor() { window.__pcs.push(this); this.connectionState = 'new'; this.iceConnectionState = 'new'; this.remoteDescription = null; this.localDescription = null; this.closed = false; }
      async setRemoteDescription(d) { this.remoteDescription = d; }
      async createAnswer() { return { type: 'answer', sdp: 'v=0\r\no=- 9 9 IN IP4 0.0.0.0\r\n' }; }
      async setLocalDescription(d) { this.localDescription = d; }
      async addIceCandidate() {}
      getTransceivers() { return [{ receiver: { track: { kind: 'video' } }, setCodecPreferences() {} }]; }
      getReceivers() { return []; }
      async getStats() { return new Map(); }
      close() { this.closed = true; this.connectionState = 'closed'; }
    }
    window.RTCPeerConnection = FakePC;
    window.__open = pc => { // phone's data channels arrive and open
      pc.connectionState = 'connected'; pc.onconnectionstatechange && pc.onconnectionstatechange();
      const a = new DC('input'), b = new DC('input-fast'); pc.dcs = { input: a, fast: b };
      pc.ondatachannel({ channel: a }); pc.ondatachannel({ channel: b }); a.onopen && a.onopen();
      a.onmessage({ data: JSON.stringify({ t: 'hello', name: 'MockPhone', codecs: ['h264'], w: 1080, h: 2400 }) });
    };
    window.__state = (pc, st) => { pc.connectionState = st; pc.onconnectionstatechange && pc.onconnectionstatechange(); };
  }) });
  const page = h.page;
  const overlay = () => page.evaluate(() => { const r = document.getElementById('reconn'); return r.hidden ? '' : r.textContent.trim(); });
  const poll = async (f, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await wait(50); } return false; };
  ok(await poll(() => web.got.some(m => m.type === 'pair')), 'site pairs on the code');
  const pair0 = web.got.find(m => m.type === 'pair'); ok(pair0 && pair0.bid && pair0.role === 'web', 'pair carries a stable bid: ' + (pair0 && pair0.bid));

  /* connect */
  toWeb({ type: 'offer', sdp: sdp(111, 1) });
  ok(await poll(() => web.got.some(m => m.type === 'answer')), 'first offer is answered');
  await page.evaluate(() => window.__open(window.__pcs[0]));
  ok(await poll(() => page.evaluate(() => window.__rp.S.up)), 'session is up');
  // keepalive from the site every 2 s
  await wait(2300);
  ok(await page.evaluate(() => window.__pcs[0].dcs.input.sent.filter(s => /"ka"/.test(s)).length) >= 1, 'site sends {t:ka} every 2 s');

  /* stale: no ka for 6 s -> stale chip, everything released; a ka clears it */
  await page.keyboard.down('KeyA'); await wait(50);
  ok(await page.evaluate(() => window.__rp.S.pressed.size) === 1, 'a key is held');
  await page.evaluate(() => { window.__rp.onPhoneMsg({ t: 'ka', ts: 1 }); window.__rp.S.lastKa = performance.now() - 7000; window.__rp.checkStale(); });
  ok(/stale/i.test(await overlay()), 'no ka for 6 s: "Connection stale..." overlay');
  ok(await page.evaluate(() => window.__rp.S.pressed.size) === 0, 'stale releases held keys');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'ka', ts: 2 }));
  await page.evaluate(() => { window.__rp.checkStale(); });
  ok(await overlay() === '', 'a ka clears the stale overlay');

  /* A: ICE restart (same SDP session id) on the same peer connection */
  await page.keyboard.down('KeyD'); await wait(50);
  const nAns = web.got.filter(m => m.type === 'answer').length;
  await page.evaluate(() => window.__state(window.__pcs[0], 'disconnected'));
  ok(/Reconnecting/.test(await overlay()), 'drop shows the "Reconnecting..." overlay');
  ok(await page.evaluate(() => window.__rp.S.pressed.size === 0 && window.__rp.ptrs.size === 0 && window.__pcs[0].dcs.input.sent.some(s => /"up"/.test(s) && /KeyD/.test(s))), 'drop released held keys (key up sent while the channel was still open)');
  toWeb({ type: 'offer', sdp: sdp(111, 2) });
  ok(await poll(() => web.got.filter(m => m.type === 'answer').length === nAns + 1), 'ICE-restart offer is answered');
  ok(await page.evaluate(() => window.__pcs.length) === 1, 'same session id: the existing peer connection is reused');
  await page.evaluate(() => window.__state(window.__pcs[0], 'connected'));
  ok(await poll(async () => (await overlay()) === ''), 'overlay clears when the peer connection is back');

  /* B: fresh offer (new session id) on a new peer connection; signaling re-pair with the same bid */
  await page.evaluate(() => { window.__pcs[0].dcs.input.readyState = 'closed'; window.__pcs[0].dcs.input.onclose(); window.__state(window.__pcs[0], 'failed'); });
  ok(/Reconnecting/.test(await overlay()), 'data channel closed: Reconnecting overlay again');
  const pairsBefore = web.got.filter(m => m.type === 'pair').length;
  await page.evaluate(() => window.__rp.S.sig.repair());
  ok(await poll(() => web.got.filter(m => m.type === 'pair').length > pairsBefore), 'signaling stays usable and re-announces itself');
  const pair1 = web.got.filter(m => m.type === 'pair').pop(); ok(pair1.bid === pair0.bid, 'same bid on the re-pair (the phone rejoins without Allow)');
  const nAns2 = web.got.filter(m => m.type === 'answer').length;
  toWeb({ type: 'offer', sdp: sdp(222, 1) });
  ok(await poll(() => web.got.filter(m => m.type === 'answer').length === nAns2 + 1), 'fresh offer is answered');
  ok(await page.evaluate(() => window.__pcs.length === 2 && window.__pcs[0].closed), 'answered on a NEW peer connection; the dead one is closed');
  await page.evaluate(() => window.__open(window.__pcs[1]));
  ok(await poll(async () => (await overlay()) === ''), 'overlay clears when the new data channel opens');
  ok(await page.evaluate(() => window.__rp.S.up && window.__rp.S.mode === 'rtc' && document.getElementById('connecting').classList.contains('hide')), 'still in the session, no connect/Allow screen shown');
  ok(await page.evaluate(() => window.__rp.S.dc === window.__pcs[1].dcs.input), 'input now flows over the new channel');
  ok(await page.evaluate(() => window.__rp.DIAG.log.some(l => /drop/.test(l.kind || l)) && window.__rp.DIAG.log.some(l => /resume/.test(l.kind || l))), 'drop/resume are in the diagnostics log');

  /* diagnostics panel + isolation */
  await page.evaluate(() => window.__rp.setMenu(true));
  ok(await page.evaluate(() => !!document.querySelector('.diag textarea') && !!document.querySelector('.diag button')), 'diagnostics panel with a copy button in the more menu');
  await page.addScriptTag({ content: "setTimeout(() => { throw new Error('boom-isolated'); }, 0); setTimeout(() => Promise.reject(new Error('boom-promise')), 0);" });
  await wait(100);
  ok(await page.evaluate(() => window.__rp.S.up), 'a stray error does not tear the session down');
  await wait(200);
  ok(await page.evaluate(() => window.__rp.DIAG.log.some(l => / error /.test(l)) && window.__rp.DIAG.log.some(l => /reject .*boom-promise/.test(l))), 'stray errors and unhandled rejections are logged to diagnostics');
  h.errs.length = 0; // the deliberate throw above is a pageerror in the harness
  wss.close();
  await H.finish(h, 'reconnect-e2e');
})().catch(e => { console.error('FAIL', e); process.exit(1); });

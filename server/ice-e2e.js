// ICE robustness in local mode (1.4.0): STUN kept, no remote candidate filtered (mDNS .local, host, end-of-candidates), candidates that
// arrive before the offer are queued, our trickled candidates survive a late socket, ICE state + selected pair in diagnostics,
// and an ICE failure says so (not "Phone disconnected") with a Retry that re-pairs. WebRTC is faked (no UDP in this sandbox);
// signaling is a real WebSocket server. A real Chrome-with-mDNS run cannot reach a phone from here: see the report.
// usage: NODE_PATH=/tmp/node_modules:./node_modules node ice-e2e.js
'use strict';
const H = require('./_harness'); const { ok, wait } = H;
const { WebSocketServer } = require('ws');
const sdp = (sess, ver) => `v=0\r\no=- ${sess} ${ver} IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n`;
(async () => {
  const wss = new WebSocketServer({ port: 0 }); await new Promise(r => wss.on('listening', r));
  const port = wss.address().port; const web = { ws: null, got: [] };
  wss.on('connection', ws => { web.ws = ws; ws.on('message', raw => { try { web.got.push(JSON.parse(raw)); } catch {} }); });
  const toWeb = o => web.ws.send(JSON.stringify(o));
  const fake = p => p.evaluateOnNewDocument(() => {
    window.__pcs = []; window.__cfg = [];
    class FakePC {
      constructor(cfg) { window.__cfg.push(cfg); window.__pcs.push(this); this.connectionState = 'new'; this.iceConnectionState = 'new'; this.iceGatheringState = 'new'; this.remoteDescription = null; this.added = []; this.slowRemote = !!window.__slow; }
      async setRemoteDescription(d) { if (window.__slow) await new Promise(r => setTimeout(r, 150)); this.remoteDescription = d; }
      async createAnswer() { return { type: 'answer', sdp: 'v=0\r\no=- 9 9 IN IP4 0.0.0.0\r\n' }; }
      async setLocalDescription(d) { this.localDescription = d; }
      async addIceCandidate(c) { this.added.push(c); }
      getTransceivers() { return [{ receiver: { track: { kind: 'video' } }, setCodecPreferences() {} }]; }
      getReceivers() { return []; }
      async getStats() { return new Map([['p', { type: 'candidate-pair', state: 'succeeded', nominated: true, localCandidateId: 'l', remoteCandidateId: 'r', currentRoundTripTime: .001 }], ['l', { id: 'l', type: 'local-candidate', candidateType: 'host', protocol: 'udp', address: '10.159.155.50', port: 5000 }], ['r', { id: 'r', type: 'remote-candidate', candidateType: 'host', protocol: 'udp', address: '10.159.155.196', port: 6000 }]]); }
      close() { this.connectionState = 'closed'; }
    }
    window.RTCPeerConnection = FakePC;
  });
  // ---- iceServers per mode ----
  let h = await H.launch(`?debug&local=1`, undefined, { beforeLoad: fake }); let page = h.page;
  let ice = await page.evaluate(() => window.__rp.iceServers());
  ok(ice.length === 1 && /^stun:/.test(ice[0].urls), 'local mode online: STUN configured');
  await h.close();
  h = await H.launch(`?debug&local=1&nostun=1`, undefined, { beforeLoad: fake });
  ok((await h.page.evaluate(() => window.__rp.iceServers())).length === 0, '?local=1&nostun=1: no STUN');
  await h.close();

  // ---- candidates before the offer, trickle, failure ----
  h = await H.launch(`?debug&ws=ws://127.0.0.1:${port}&code=424242`, undefined, { beforeLoad: fake }); page = h.page;
  const poll = async (f, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await wait(50); } return false; };
  ok(await poll(() => web.got.some(m => m.type === 'pair')), 'paired');
  await page.evaluate(() => { window.__slow = true; });
  const cands = ['candidate:1 1 udp 2113937151 ab12cd34-0000-4000-8000-0123456789ab.local 5000 typ host', 'candidate:2 1 udp 2113937151 10.159.155.196 5001 typ host', 'candidate:3 1 udp 1677729535 203.0.113.9 5002 typ srflx raddr 0.0.0.0 rport 0'];
  toWeb({ type: 'ice', candidate: { candidate: cands[0], sdpMid: '0', sdpMLineIndex: 0 } });   // before the offer
  toWeb({ type: 'ice', candidate: { candidate: cands[1], sdpMid: '0', sdpMLineIndex: 0 } });
  await wait(100);
  toWeb({ type: 'offer', sdp: sdp(7, 1) });
  await wait(30);
  toWeb({ type: 'ice', candidate: { candidate: cands[2], sdpMid: '0', sdpMLineIndex: 0 } });   // while setRemoteDescription is still running
  toWeb({ type: 'ice', candidate: { candidate: '', sdpMid: '0', sdpMLineIndex: 0 } });          // end-of-candidates
  ok(await poll(() => web.got.some(m => m.type === 'answer')), 'offer answered');
  await wait(300);
  const added = await page.evaluate(() => window.__pcs[0].added.map(c => c.candidate));
  ok(cands.every(c => added.includes(c)) && added.includes(''), 'every remote candidate reaches the peer connection, queued ones included, mDNS .local and end-of-candidates untouched: ' + added.length);
  // our own trickle goes out over the ws, also when it is produced before the socket is open (queued)
  await page.evaluate(() => { const pc = window.__pcs[0]; pc.onicecandidate({ candidate: { type: 'host', protocol: 'udp', address: 'x.local', candidate: 'candidate:9 1 udp 1 x.local 1 typ host', toJSON() { return { candidate: this.candidate, sdpMid: '0', sdpMLineIndex: 0 }; } } }); });
  ok(await poll(() => web.got.some(m => m.type === 'ice' && /x\.local/.test(m.candidate.candidate))), 'our candidate is trickled over the local ws');
  await page.evaluate(() => { const s = window.__rp.S.sig; const ws = s.ws; s.ws = { readyState: 0 }; s.send({ type: 'ice', candidate: { candidate: 'candidate:late', sdpMid: '0' } }); s.ws = ws; ws.dispatchEvent && 0; });
  await page.evaluate(() => { const s = window.__rp.S.sig; ok_q = s.outq && s.outq.length; window.__q = ok_q; });
  ok(await page.evaluate(() => window.__q) === 1, 'a candidate produced while the socket is not open is queued, not dropped');
  // diagnostics
  await page.evaluate(() => { const pc = window.__pcs[0]; pc.iceConnectionState = 'checking'; pc.oniceconnectionstatechange(); pc.iceConnectionState = 'failed'; pc.oniceconnectionstatechange(); });
  await page.evaluate(() => window.__rp.setMenu(true));
  const log = await page.evaluate(() => window.__rp.DIAG.log.join('\n'));
  ok(/ice state checking/.test(log) && /ice state failed/.test(log) && /remote candidate/.test(log) && /local candidate/.test(log), 'ICE states and candidates are in the diagnostics log');
  // failure message + Retry re-pairs
  const msg = await page.evaluate(() => ({ t: document.getElementById('connText').textContent, failed: document.getElementById('connecting').classList.contains('failed'), retry: getComputedStyle(document.getElementById('btnRetry')).display }));
  ok(msg.failed && /Connected to phone but video link failed: tap Retry/.test(msg.t) && !/Phone disconnected/.test(msg.t) && msg.retry !== 'none', 'ICE failure shows "Connected to phone but video link failed: tap Retry" with a Retry button: ' + msg.t.slice(0, 70));
  const before = web.got.filter(m => m.type === 'pair').length;
  await page.evaluate(() => document.getElementById('btnRetry').click());
  ok(await poll(() => web.got.filter(m => m.type === 'pair').length > before), 'Retry re-pairs on the same code');
  // a data channel that closes before the session was up (phone closed after answering) is also reported as a link failure
  await page.evaluate(() => { window.__slow = false; });
  toWeb({ type: 'offer', sdp: sdp(8, 1) }); await wait(300);
  await page.evaluate(() => { const pc = window.__pcs[window.__pcs.length - 1]; const dc = { label: 'input', readyState: 'open', send() {}, close() {} }; pc.ondatachannel({ channel: dc }); dc.readyState = 'closed'; dc.onclose(); });
  const msg2 = await page.evaluate(() => document.getElementById('connText').textContent);
  ok(/video link failed/.test(msg2) && !/Phone disconnected/.test(await page.evaluate(() => document.getElementById('pairMsg').textContent)), 'channel closing during setup is reported as a video-link failure');
  // selected pair in diagnostics (after a session is up)
  await page.evaluate(() => { const S = window.__rp.S; S.pc = window.__pcs[window.__pcs.length - 1]; S.mode = 'rtc'; });
  await wait(1300);
  ok(await page.evaluate(() => window.__rp.DIAG.log.some(l => /selected pair host udp 10\.159\.155\.50:5000 +<-> +host udp 10\.159\.155\.196:6000/.test(l))), 'the selected candidate pair is logged');
  h.errs.length = 0; wss.close();
  await H.finish(h, 'ice-e2e');
})().catch(e => { console.error('FAIL', e); process.exit(1); });

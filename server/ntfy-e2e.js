// Test of the default hosted signaling path (ntfy): drives the actual web app in headless Chrome against a simulated phone that
// publishes a (chunked) offer through ntfy and waits for the web's (chunked) answer. By default the ntfy server is the local fake
// (fake-ntfy.js, no internet); NTFY_REAL=1 uses the public https://ntfy.sh. The site is opened with ?local=0 so it uses ntfy, not the
// own-WebSocket signaling it picks automatically on localhost / private hosts (site 1.2.1+).
'use strict';
const H = require('./_harness');
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const nb = await require('./fake-ntfy').base(); const NTFY = nb.url;
  console.log('ntfy base:', NTFY, nb.real ? '(real network)' : '(local fake-ntfy)');
  const code = String(100000 + Math.floor(Math.random() * 899999));
  const h = await H.launch('?local=0&sig=ntfy', undefined, { beforeLoad: p => p.evaluateOnNewDocument(u => { localStorage.setItem('rp.settings', JSON.stringify({ sig: 'ntfy', ntfy: u })); }, NTFY) });
  const web = h.page;
  const phone = await h.br.newPage(); await phone.goto(h.url + '?local=0');
  await phone.evaluate(async (code, NTFY) => {
    window.log = []; const base = NTFY + '/rplay-' + code; const post = o => fetch(base, { method: 'POST', body: JSON.stringify({ from: 'phone', ...o }) });
    const pc = window.pc = new RTCPeerConnection({ iceServers: [] });
    const c = document.createElement('canvas'); c.width = 320; c.height = 180; c.getContext('2d').fillRect(0, 0, 9, 9);
    c.captureStream(15).getTracks().forEach(t => pc.addTrack(t)); pc.createDataChannel('input');
    pc.onicecandidate = e => e.candidate && post({ type: 'ice', candidate: e.candidate.toJSON() });
    const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws'); const parts = {};
    ws.onmessage = async e => { const env = JSON.parse(e.data); if (env.event !== 'message') return; const m = JSON.parse(env.message); if (m.from !== 'web') return; log.push(m.type + (m.n ? `#${m.i + 1}/${m.n}` : ''));
      if (m.type === 'pair' && !window.offered) { window.offered = true; await pc.setLocalDescription(await pc.createOffer()); const sdp = pc.localDescription.sdp; window.offerLen = sdp.length;
        const n = Math.ceil(sdp.length / 2800), cid = 'c1'; for (let i = 0; i < n; i++) await post({ type: 'offer', cid, i, n, sdp: sdp.slice(i * 2800, (i + 1) * 2800) }); }
      if (m.type === 'answer') { const p = parts[m.cid || 'x'] = parts[m.cid || 'x'] || []; p[m.i || 0] = m.sdp; if (p.filter(Boolean).length >= (m.n || 1)) { await pc.setRemoteDescription({ type: 'answer', sdp: p.join('') }); window.gotAnswer = true; } } };
    await new Promise(r => ws.onopen = r);
  }, code, NTFY);
  await web.goto(h.url + '?local=0&sig=ntfy&code=' + code);
  await phone.waitForFunction(() => window.gotAnswer, { timeout: 25000 });
  console.log('ntfy signaling OK: offer', await phone.evaluate(() => offerLen), 'chars chunked, answer applied; msgs seen by phone:', (await phone.evaluate(() => log)).join(' '));
  H.ok(h.errs.length === 0, 'no page errors on the site: ' + h.errs.join(' | '));
  await h.close(); await nb.close(); console.log(H.fails ? 'ntfy-e2e: FAILED' : 'ntfy-e2e: ALL PASSED'); process.exit(H.fails ? 1 : 0);
})().catch(e => { console.error('FAIL', e.stack || e.message); process.exit(1); });

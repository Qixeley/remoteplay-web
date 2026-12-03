// Real-network test of the default hosted signaling path (ntfy.sh): drives the actual web app in headless Chrome
// against a simulated phone that publishes a (chunked) offer through ntfy and waits for the web's (chunked) answer.
const puppeteer = require('puppeteer-core'); const WebSocket = require('ws');
const { spawn } = require('child_process');
const wait = ms => new Promise(r => setTimeout(r, ms));
let srv;
(async () => {
  srv = spawn('node', ['server.js'], { env: { ...process.env, PORT: 8788 }, cwd: __dirname, stdio: 'ignore' });
  await wait(500);
  const code = String(100000 + Math.floor(Math.random() * 899999));
  const br = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
  const web = await br.newPage(); const errs = []; web.on('pageerror', e => errs.push(String(e)));
  const phone = await br.newPage(); await phone.goto('http://localhost:8788/health').catch(() => {});
  await phone.evaluate(async code => {
    window.log = []; const base = 'https://ntfy.sh/rplay-' + code; const post = o => fetch(base, { method: 'POST', body: JSON.stringify({ from: 'phone', ...o }) });
    const pc = window.pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const c = document.createElement('canvas'); c.width = 320; c.height = 180; c.getContext('2d').fillRect(0, 0, 9, 9);
    c.captureStream(15).getTracks().forEach(t => pc.addTrack(t)); pc.createDataChannel('input');
    pc.onicecandidate = e => e.candidate && post({ type: 'ice', candidate: e.candidate.toJSON() });
    const ws = new WebSocket(`wss://ntfy.sh/rplay-${code}/ws`); const parts = {};
    ws.onmessage = async e => { const env = JSON.parse(e.data); if (env.event !== 'message') return; const m = JSON.parse(env.message); if (m.from !== 'web') return; log.push(m.type + (m.n ? `#${m.i + 1}/${m.n}` : ''));
      if (m.type === 'pair' && !window.offered) { window.offered = true; await pc.setLocalDescription(await pc.createOffer()); const sdp = pc.localDescription.sdp; window.offerLen = sdp.length;
        const n = Math.ceil(sdp.length / 2800), cid = 'c1'; for (let i = 0; i < n; i++) await post({ type: 'offer', cid, i, n, sdp: sdp.slice(i * 2800, (i + 1) * 2800) }); }
      if (m.type === 'answer') { const p = parts[m.cid || 'x'] = parts[m.cid || 'x'] || []; p[m.i || 0] = m.sdp; if (p.filter(Boolean).length >= (m.n || 1)) { await pc.setRemoteDescription({ type: 'answer', sdp: p.join('') }); window.gotAnswer = true; } } };
    await new Promise(r => ws.onopen = r);
  }, code);
  await web.goto('http://localhost:8788/?code=' + code);
  await phone.waitForFunction(() => window.gotAnswer, { timeout: 25000 });
  console.log('ntfy signaling OK: offer', await phone.evaluate(() => offerLen), 'chars chunked, answer applied; msgs seen by phone:', (await phone.evaluate(() => log)).join(' '));
  console.log('JS errors:', errs.length ? errs : 'none'); await br.close(); try { srv.kill(); } catch {} process.exit(0);
})().catch(e => { console.error('FAIL', e.message); try { srv.kill(); } catch {} process.exit(1); });

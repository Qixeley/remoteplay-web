// Headless-Chrome end-to-end test: real web app <-> simulated phone over WebRTC via our signaling server.
// usage: npm i puppeteer-core && CHROME=/usr/bin/google-chrome node e2e.js
const puppeteer = require('puppeteer-core'); const { spawn } = require('child_process');
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT: 8788 }, cwd: __dirname });
srv.stdout.on('data',d=>process.stdout.write('SRV:'+d)); const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await wait(600);
  const br = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const errs = []; const web = await br.newPage(); await web.setViewport({ width: 1280, height: 720 });
  web.on('pageerror', e => { errs.push(String(e)); console.log('PAGEERR', String(e)); }); web.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const phone = await br.newPage(); phone.on('console',m=>console.log('PH:',m.text())); phone.on('pageerror',e=>console.log('PHERR:',String(e))); await phone.goto('http://localhost:8788/health');
  await phone.evaluate(() => {
    window.got = []; const c = document.createElement('canvas'); c.width = 1080; c.height = 540; const g = c.getContext('2d'); let n = 0;
    setInterval(() => { g.fillStyle = `hsl(${n++ * 5 % 360},70%,40%)`; g.fillRect(0, 0, 1080, 540); g.fillStyle = '#fff'; g.font = '60px sans-serif'; g.fillText('frame ' + n, 100, 200); }, 33);
    window.pc = new RTCPeerConnection({ iceServers: [] }); const st = c.captureStream(30); st.getTracks().forEach(t => pc.addTrack(t, st));
    window.dc = pc.createDataChannel('input'); dc.onmessage = e => got.push(JSON.parse(e.data));
    dc.onopen = () => { dc.send(JSON.stringify({ t: 'hello', name: 'SimPhone', codecs: ['h264'] })); setInterval(() => dc.send(JSON.stringify({ t: 'stats', fps: 30, bitrate: 8000, tempC: 44, battery: 80 })), 500); };
    window.ws = new WebSocket('ws://localhost:8788');
    ws.onopen = () => ws.send(JSON.stringify({ type: 'pair', code: '424242', role: 'phone' }));
    pc.onicecandidate = e => e.candidate && ws.send(JSON.stringify({ type: 'ice', candidate: e.candidate.toJSON() }));
    ws.onmessage = async e => { const m = JSON.parse(e.data);
      if (m.type === 'peer-joined') { await pc.setLocalDescription(await pc.createOffer()); ws.send(JSON.stringify({ type: 'offer', sdp: pc.localDescription.sdp })); }
      if (m.type === 'answer') await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
      if (m.type === 'ice') await pc.addIceCandidate(m.candidate); };
  });
  web.on('console',m=>console.log('WEB:',m.text())); await web.bringToFront(); await web.goto('http://localhost:8788/?ws=ws://localhost:8788&code=424242&debug'); 
  // NOTE: this sandbox's Chrome is policy-locked against WebRTC UDP (no ICE candidates), so media/data channel
  // cannot connect here. We verify signaling + SDP negotiation for real, then inject a fake data channel to test input logic.
  await wait(2500);
  const ans = await phone.evaluate(() => pc.remoteDescription && pc.remoteDescription.sdp);
  const vline = (ans || '').split('\n').find(l => l.startsWith('m=video')) || '';
  const pts = vline.split(' ').slice(3); const map = {}; (ans || '').split('\n').forEach(l => { const m = l.match(/^a=rtpmap:(\d+) ([\w-]+)\//); if (m) map[m[1]] = m[2]; });
  console.log('signaling+SDP negotiation OK:', !!ans, '| answer first video codec:', map[pts[0]], '(order:', pts.slice(0, 4).map(p => map[p]).join(','), ')');
  await web.evaluate(() => { window.sent = []; const S = __rp.S; S.dc = { readyState: 'open', send: d => sent.push(JSON.parse(d)), close() {} }; __rp.startLoops(); document.getElementById('connecting').classList.add('hide'); document.getElementById('bProfile').value = 'desktop'; document.getElementById('bProfile').dispatchEvent(new Event('change')); });
  await web.evaluate(() => { const v = document.getElementById('video'); });
  const rect = await web.evaluate(() => { const r = document.getElementById('video').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  // desktop profile: drag
  await web.mouse.move(rect.x + rect.w * .3, rect.y + rect.h * .5); await web.mouse.down(); await web.mouse.move(rect.x + rect.w * .4, rect.y + rect.h * .5, { steps: 4 }); await web.mouse.up();
  await web.mouse.click(rect.x + 200, rect.y + 200, { button: 'right' });
  await wait(300);
  let got = await web.evaluate(() => sent.splice(0));
  console.log('desktop touch msgs:', got.filter(m => m.t === 'touch').map(m => m.a).join(','), '| back key:', got.some(m => m.t === 'key' && m.code === 'BrowserBack'));
  // gaming profile: WASD
  await web.select('#bProfile', 'gaming'); await wait(300);
  got = await web.evaluate(() => sent.splice(0)); console.log('quality msg:', JSON.stringify(got.find(m => m.t === 'quality')));
  await web.keyboard.down('w'); await web.keyboard.down('d'); await wait(300); await web.keyboard.down('Shift'); await wait(200); await web.keyboard.up('Shift'); await web.keyboard.up('w'); await web.keyboard.up('d');
  await web.keyboard.down('Space'); await wait(100); await web.keyboard.up('Space'); await wait(300);
  got = await web.evaluate(() => sent.splice(0)); const tj = got.filter(m => m.t === 'touch');
  const j = tj.filter(m => m.id === 100); const sp = tj.filter(m => m.id === 101);
  console.log('joystick:', j[0].a, 'center', j[0].x, j[0].y, '→ last move', JSON.stringify(j.filter(m => m.a === 'move').pop()), 'up:', j.some(m => m.a === 'up'));
  console.log('jump touch:', sp.map(m => `${m.a}@${m.x},${m.y}`).join(' '), '| layout visible:', await web.$eval('#vlayer', e => !e.hidden));
  // camera drag right half
  await web.mouse.move(rect.x + rect.w * .7, rect.y + rect.h * .4); await web.mouse.down(); await web.mouse.move(rect.x + rect.w * .75, rect.y + rect.h * .45, { steps: 3 }); await web.mouse.up(); await wait(200);
  got = await web.evaluate(() => sent.splice(0)); console.log('camera touch id200:', got.filter(m => m.id === 200).map(m => m.a).join(','));
  await web.screenshot({ path: process.env.SHOT || '/tmp/session.png' });
  await web.click('#bEnd'); await wait(300);
  await web.screenshot({ path: '/tmp/home.png' });
  console.log('JS errors:', errs.length ? errs : 'none');
  await br.close(); srv.kill(); process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error('FAIL', e); srv.kill(); process.exit(1); });

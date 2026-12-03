// Headless test: key mapper (Roblox preset). WASD + Space + mouse-look must produce the right
// multi-pointer touch messages (unique ids, down → move → up, moves on the unordered channel).
// usage: NODE_PATH=/tmp/node_modules node keymapper-e2e.js   (CHROME=/usr/bin/google-chrome)
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const WEB = path.join(__dirname, '../web');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
    const f = path.join(WEB, path.normalize(p));
    if (!f.startsWith(WEB) || !fs.existsSync(f)) { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const puppeteer = require('puppeteer-core');
  const br = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'], defaultViewport: { width: 1280, height: 800 } });
  const page = await br.newPage(); page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html?debug`, { waitUntil: 'networkidle0' });
  const info = await page.evaluate(() => {
    const rp = window.__rp, S = rp.S;
    document.getElementById('home').classList.remove('active'); document.getElementById('session').classList.add('active'); document.getElementById('connecting').classList.add('hide');
    window.__log = []; const mk = n => ({ readyState: 'open', send: m => window.__log.push({ ch: n, ...JSON.parse(m) }) });
    S.mode = 'rtc'; S.dc = mk('input'); S.fast = mk('fast'); S.vw = 1920; S.vh = 1080; S.profile = 'gaming'; S.phone = S.phone || {};
    rp.useProfile('Roblox (mobile)'); rp.startLoops();
    return rp.layout.controls.map(c => ({ type: c.type, id: c.id, x: c.x, y: c.y, ax: c.ax, ay: c.ay, x0: c.x0, x1: c.x1 }));
  });
  const joy = info.find(c => c.type === 'joy'), look = info.find(c => c.type === 'look');
  const take = () => page.evaluate(() => window.__log.splice(0).filter(m => m.t === 'touch'));
  const frames = n => page.evaluate(n => new Promise(r => { let i = 0; const f = () => ++i >= n ? r() : requestAnimationFrame(f); f(); }), n);
  const idx = info.indexOf(joy), lidx = info.indexOf(look), tidx = info.findIndex(c => c.type === 'tap');
  const JID = 100 + idx, TID = 100 + tidx, LID = 200 + lidx;

  // W held → joystick finger down at centre, moves up
  await page.keyboard.down('KeyW'); await frames(8);
  let m = await take(); const jm = m.filter(x => x.id === JID);
  ok(jm[0] && jm[0].a === 'down' && Math.abs(jm[0].x - joy.x) < 1e-3 && Math.abs(jm[0].y - joy.y) < 1e-3, 'W: joystick down at centre');
  ok(jm.slice(1).every(x => x.a === 'move') && jm.length > 2, 'W: joystick moves');
  ok(jm[jm.length - 1].y < joy.y - 0.05 && Math.abs(jm[jm.length - 1].x - joy.x) < 1e-3, 'W: finger moved up (negative y), x unchanged');
  ok(jm.slice(1).every(x => x.ch === 'fast'), 'joystick moves use input-fast; down on input');
  ok(jm[0].ch === 'input', 'joystick down uses reliable channel');
  // + D → diagonal
  await page.keyboard.down('KeyD'); await frames(10); m = await take();
  const dj = m.filter(x => x.id === JID).pop();
  ok(dj && dj.x > joy.x + 0.02 && dj.y < joy.y - 0.02, 'W+D: diagonal up-right');
  // Space while joystick held → second simultaneous pointer
  await page.keyboard.down('Space'); await frames(2); m = await take();
  const sd = m.find(x => x.id === TID && x.a === 'down');
  ok(sd && sd.x > .8, 'Space: jump button down on its own pointer id (' + TID + ') while joystick held');
  ok(TID !== JID && TID !== LID && JID !== LID, 'pointer ids unique');
  // mouse look → third pointer
  await page.evaluate(() => { for (let i = 0; i < 5; i++) window.__rp.lookMove(40, 0); }); await frames(3); m = await take();
  const lm = m.filter(x => x.id === LID);
  ok(lm[0] && lm[0].a === 'down' && Math.abs(lm[0].x - look.ax) < 1e-3 && Math.abs(lm[0].y - look.ay) < 1e-3, 'look: finger down at anchor');
  ok(lm.length >= 2 && lm.slice(1).every(x => x.a === 'move' && x.ch === 'fast'), 'look: moves on input-fast');
  ok(lm[lm.length - 1].x > look.ax + .03, 'look: moving mouse right drags finger right');
  ok(lm.filter(x => x.a === 'move').length <= 3, 'look: moves coalesced per frame (' + lm.filter(x => x.a === 'move').length + ' moves for 5 events)');
  // big sweep → lift + re-place at anchor
  await page.evaluate(() => window.__rp.lookMove(4000, 0)); await frames(2); m = await take();
  ok(m.some(x => x.id === LID && x.a === 'up'), 'look: finger lifted at region edge');
  await new Promise(r => setTimeout(r, 60));
  await page.evaluate(() => window.__rp.lookMove(10, 0)); await frames(3); m = await take();
  const re = m.filter(x => x.id === LID);
  ok(re[0] && re[0].a === 'down' && Math.abs(re[0].x - look.ax) < 1e-3, 'look: re-placed at anchor after edge');
  // release everything
  await page.keyboard.up('Space'); await page.keyboard.up('KeyD'); await page.keyboard.up('KeyW'); await frames(4); m = await take();
  ok(m.some(x => x.id === TID && x.a === 'up'), 'Space up → jump pointer up');
  ok(m.some(x => x.id === JID && x.a === 'up'), 'all WASD up → joystick pointer up');
  await page.evaluate(() => window.__rp.releaseAll()); m = await take();
  ok(m.some(x => x.id === LID && x.a === 'up'), 'release → camera pointer up');
  // shortcut conflict: R must not rotate in gaming, Space not forwarded as key
  await page.keyboard.down('Space'); await page.keyboard.up('Space'); await frames(2);
  const all = await page.evaluate(() => window.__log.splice(0));
  ok(!all.some(x => x.t === 'key'), 'mapped keys are not also sent as key events');
  // root caps + screenoff
  const root = await page.evaluate(() => {
    const rp = window.__rp; window.__log.length = 0;
    rp.setRootCaps({ root: true, rootOpts: [{ id: 'screenoff', label: 'Screen off', on: false }, { id: 'perf', label: 'Perf', on: false }] });
    const shown = !document.getElementById('bRoot').hidden;
    rp.toggleBlackout(); const sent = window.__log.splice(0);
    rp.onPhoneMsg({ t: 'root', id: 'screenoff', on: true, ok: true });
    return { shown, sent, black: rp.S.blackout };
  });
  ok(root.shown, 'Root button shown when caps.root');
  ok(root.sent.length === 1 && root.sent[0].t === 'root' && root.sent[0].id === 'screenoff' && root.sent[0].on === true, 'Blackout → {t:root,id:screenoff,on:true}');
  await br.close(); server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

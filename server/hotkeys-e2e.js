// While connected, plain r/m/p/b/f go to the phone as key events and must not
// fire site actions (rotate, PiP, blackout, mute). Alt+R rotates.
// usage: NODE_PATH=/tmp/node_modules node hotkeys-e2e.js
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
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const puppeteer = require('puppeteer-core');
  const br = await puppeteer.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    headless: 'new', args: ['--no-sandbox'], defaultViewport: { width: 1280, height: 800 },
  });
  const page = await br.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html?debug`, { waitUntil: 'networkidle0' });

  await page.evaluate(() => {
    const rp = window.__rp, S = rp.S;
    document.getElementById('home').classList.remove('active');
    document.getElementById('session').classList.add('active');
    document.getElementById('connecting').classList.add('hide');
    window.__log = [];
    const mk = n => ({ readyState: 'open', send: m => window.__log.push({ ch: n, ...JSON.parse(m) }) });
    S.mode = 'rtc'; S.dc = mk('input'); S.fast = mk('fast'); S.vw = 1920; S.vh = 1080;
    S.phone = S.phone || {}; S.rot = 0; S.blackout = false; S.audioOn = true; S.edit = false;
    rp.applyProfile ? null : 0;
    S.profile = 'desktop';
    const sel = document.getElementById('bProfile'); if (sel) sel.value = 'desktop';
    document.body.focus();
  });

  const snap = () => page.evaluate(() => {
    const S = window.__rp.S;
    return {
      rot: S.rot, blackout: !!S.blackout, audioOn: !!S.audioOn,
      pip: !!(S.pipWin && !S.pipWin.closed) || !!document.pictureInPictureElement,
      log: window.__log.splice(0),
    };
  });
  await snap(); // clear
  const before = await page.evaluate(() => ({ rot: window.__rp.S.rot, blackout: !!window.__rp.S.blackout, audioOn: !!window.__rp.S.audioOn }));

  for (const code of ['KeyR', 'KeyM', 'KeyP', 'KeyB', 'KeyF']) {
    await page.keyboard.down(code);
    await page.keyboard.up(code);
  }
  const after = await snap();
  const downs = after.log.filter(m => m.t === 'key' && m.a === 'down');
  const ups = after.log.filter(m => m.t === 'key' && m.a === 'up');
  const want = ['KeyR', 'KeyM', 'KeyP', 'KeyB', 'KeyF'];
  ok(want.every(c => downs.some(m => m.code === c)), 'plain r/m/p/b/f sent as key down: ' + downs.map(m => m.code).join(','));
  ok(want.every(c => ups.some(m => m.code === c)), 'plain r/m/p/b/f sent as key up');
  ok(!after.log.some(m => m.t === 'blackout' || m.t === 'root' || m.t === 'audio'), 'no blackout/root/audio commands from plain keys');
  ok(after.rot === before.rot, 'plain R did not rotate (rot=' + after.rot + ')');
  ok(after.blackout === before.blackout, 'plain B did not blackout');
  ok(after.audioOn === before.audioOn, 'plain M did not toggle audio');
  ok(!after.pip, 'plain P did not open PiP');

  // Alt+R rotates, and does not send KeyR to the phone
  const rot0 = after.rot || 0;
  await page.keyboard.down('AltLeft');
  await page.keyboard.down('KeyR');
  await page.keyboard.up('KeyR');
  await page.keyboard.up('AltLeft');
  const alt = await snap();
  ok(alt.rot === (rot0 + 90) % 360, 'Alt+R rotates (rot ' + rot0 + ' → ' + alt.rot + ')');
  ok(!alt.log.some(m => m.t === 'key' && m.code === 'KeyR'), 'Alt+R is not also sent as a key to the phone: ' + JSON.stringify(alt.log.filter(m => m.t === 'key')));

  // Keys in a site field are ignored (visible input, and the settings dialog)
  const focused = await page.evaluate(() => {
    const inp = document.createElement('input');
    inp.id = 'tmpType'; document.getElementById('session').appendChild(inp); inp.focus();
    return document.activeElement === inp;
  });
  ok(focused, 'test input accepted focus');
  await page.keyboard.type('rmp');
  const field = await snap();
  ok(!field.log.some(m => m.t === 'key'), 'keys typed in an input are not sent to the phone: ' + JSON.stringify(field.log));
  ok(field.rot === alt.rot, 'keys typed in an input do not rotate');
  await page.evaluate(() => { document.getElementById('tmpType').remove(); document.getElementById('dlg').showModal(); window.__log.splice(0); });
  await page.keyboard.type('r');
  const dlg = await snap();
  ok(!dlg.log.some(m => m.t === 'key'), 'keys typed in settings are not sent to the phone');
  ok(dlg.rot === alt.rot, 'keys in settings do not rotate');
  await page.evaluate(() => document.getElementById('dlg').close());

  // Gaming profile: unmapped R still goes to the phone; mapper still wins for WASD
  await page.evaluate(() => {
    const rp = window.__rp;
    const ae = document.activeElement; if (ae && ae.blur) ae.blur();
    document.body.tabIndex = -1; document.body.focus();
    rp.S.profile = 'gaming';
    const sel = document.getElementById('bProfile'); if (sel) sel.value = 'gaming';
    rp.useProfile('Roblox (mobile)');
    window.__log.splice(0);
  });
  await page.keyboard.down('KeyR'); await page.keyboard.up('KeyR');
  const g = await snap();
  ok(g.log.some(m => m.t === 'key' && m.a === 'down' && m.code === 'KeyR'), 'gaming: unmapped R sent as key, not rotate');
  ok(g.rot === field.rot, 'gaming: plain R did not rotate');

  await br.close(); server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

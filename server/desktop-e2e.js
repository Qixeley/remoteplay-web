// Desktop mode (v1.3.0): caps.desktop toggle, display ok/err, mouse messages,
// Ctrl+Alt shortcuts, and no display/mouse traffic when the cap is absent.
// usage: NODE_PATH=/tmp/node_modules node desktop-e2e.js
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const WEB = path.join(__dirname, '../web');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

function serve() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
    const f = path.join(WEB, path.normalize(p));
    if (!f.startsWith(WEB) || !fs.existsSync(f)) { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

(async () => {
  const server = await serve();
  const puppeteer = require('puppeteer-core');
  const br = await puppeteer.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    headless: 'new', args: ['--no-sandbox'], defaultViewport: { width: 1280, height: 800 },
  });
  const url = `http://127.0.0.1:${server.address().port}/index.html`;

  async function open(qs) {
    const page = await br.newPage();
    page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
    await page.goto(url + qs, { waitUntil: 'networkidle0' });
    return page;
  }

  const mock = () => page => page.evaluate(() => {
    const rp = window.__rp, S = rp.S;
    document.getElementById('home').classList.remove('active');
    document.getElementById('session').classList.add('active');
    document.getElementById('connecting').classList.add('hide');
    window.__log = [];
    const mk = n => ({ readyState: 'open', send: m => window.__log.push({ ch: n, ...JSON.parse(m) }) });
    S.mode = 'rtc'; S.dc = mk('input'); S.fast = mk('fast'); S.vw = 1920; S.vh = 1080;
    S.phone = S.phone || {}; S.rot = 0; S.blackout = false; S.audioOn = true; S.edit = false;
    S.profile = 'desktop';
    const sel = document.getElementById('bProfile'); if (sel) sel.value = 'desktop';
    rp.startLoops();
    document.body.tabIndex = -1; document.body.focus();
  });

  const snap = page => page.evaluate(() => {
    const S = window.__rp.S;
    return {
      desktop: !!S.desktop, desktopWant: !!S.desktopWant, cap: !!S.desktopCap,
      hidden: !!document.getElementById('bDesk').hidden,
      on: document.getElementById('bDesk').classList.contains('on'),
      mapperHidden: !!document.getElementById('vlayer').hidden,
      editHidden: !!document.getElementById('bEdit').hidden,
      deskClass: document.getElementById('stage').classList.contains('desk'),
      rot: S.rot, orient: S.orient,
      log: window.__log.splice(0),
    };
  });

  // ---------- 1. No caps.desktop: toggle hidden, nothing sent ----------
  {
    const page = await open('?debug');
    await mock()(page);
    await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'hello', name: 'Phone', w: 1080, h: 1920, caps: { root: false } }));
    const s = await snap(page);
    ok(s.hidden, 'no caps.desktop: Desktop button hidden');
    ok(!s.desktop && !s.cap, 'no caps.desktop: not in desktop mode');
    await page.evaluate(() => { window.__log.splice(0); window.__rp.toggleDesktop(); window.__rp.requestDesktop(true); });
    const after = await snap(page);
    ok(!after.log.some(m => m.t === 'display' || m.t === 'mouse'), 'no caps.desktop: no display/mouse messages sent: ' + JSON.stringify(after.log));
    await page.close();
  }

  // ---------- 2. caps.desktop: toggle, ok, err revert ----------
  const page = await open('?debug');
  await mock()(page);
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'hello', name: 'S26', w: 1080, h: 1920, caps: { desktop: true } }));
  let s = await snap(page);
  ok(!s.hidden, 'caps.desktop: Desktop button shown');
  ok(!s.desktop, 'caps.desktop: starts in phone mode');

  await page.evaluate(() => { window.__log.splice(0); window.__rp.toggleDesktop(); });
  s = await snap(page);
  const disp = s.log.filter(m => m.t === 'display');
  ok(disp.length === 1 && disp[0].mode === 'desktop' && disp[0].w === 1920 && disp[0].h === 1080 && disp[0].ch === 'input',
    'toggle sends {t:display, mode:desktop, w:1920, h:1080} on input: ' + JSON.stringify(disp));
  ok(!s.desktop, 'mode not applied until the phone replies ok');
  ok(s.on, 'toggle looks on while waiting for a reply');

  // Immediate failure: APK 1.4.0 sends mode:'phone' (the mode now in effect), not the requested mode.
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'display', mode: 'phone', ok: false, err: 'DeX refused the virtual display' }));
  s = await snap(page);
  ok(!s.desktop && !s.on && !s.deskClass, 'ok:false mode:phone reverts the toggle (desktop still off)');

  // ok → enter desktop
  await page.evaluate(() => { window.__log.splice(0); window.__rp.toggleDesktop(); });
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'display', mode: 'desktop', ok: true, w: 1920, h: 1080 }));
  s = await snap(page);
  ok(s.desktop && s.on && s.deskClass, 'ok:true enters Desktop mode and adds .desk');
  ok(s.orient === 'landscape', 'Desktop mode uses landscape layout');
  ok(s.mapperHidden && s.editHidden, 'key mapper overlay and editor hidden in Desktop mode');

  // Late setup failure after the immediate ok (APK starts DeX on a background thread)
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'display', mode: 'phone', ok: false, err: 'DeX did not attach' }));
  s = await snap(page);
  ok(!s.desktop && !s.on && !s.deskClass, 'late ok:false mode:phone leaves Desktop mode');

  // Re-enter for mouse / shortcut tests
  await page.evaluate(() => { window.__log.splice(0); window.__rp.toggleDesktop(); });
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'display', mode: 'desktop', ok: true, w: 1920, h: 1080 }));
  s = await snap(page);
  ok(s.desktop && s.deskClass, 're-entered Desktop mode after the late failure');

  // ---------- 3. Mouse: hover/move, down, up, right-click, wheel, normalized ----------
  const frames = n => page.evaluate(n => new Promise(r => { let i = 0; const f = () => ++i >= n ? r() : requestAnimationFrame(f); f(); }), n);
  const geo = await page.evaluate(() => {
    const rp = window.__rp;
    rp.applyRotation();
    const r = rp.pictureRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  ok(geo.width > 100 && geo.height > 50, 'picture rect is sized (' + geo.width + 'x' + geo.height + ')');

  const at = (nx, ny) => ({ x: geo.left + geo.width * nx, y: geo.top + geo.height * ny });
  const near = (a, b, e = 0.02) => Math.abs(a - b) <= e;

  // hover / move (no buttons)
  await page.evaluate(() => { window.__log.splice(0); });
  const pMove = at(0.25, 0.4);
  await page.mouse.move(pMove.x, pMove.y);
  await frames(8);
  s = await snap(page);
  const moves = s.log.filter(m => m.t === 'mouse' && m.a === 'move');
  ok(moves.length >= 1 && moves.length <= 8, 'hover: at least one move, coalesced per frame (' + moves.length + ')');
  ok(moves.every(m => m.ch === 'fast'), 'hover/move uses input-fast: ' + (moves[0] && moves[0].ch));
  const last = moves[moves.length - 1];
  ok(last && near(last.x, 0.25) && near(last.y, 0.4), 'hover coords normalized 0..1 of the video: ' + JSON.stringify(last));
  ok(s.log.every(m => m.t !== 'touch'), 'Desktop mode does not send touch for the cursor');

  // left down / up
  await page.evaluate(() => { window.__log.splice(0); });
  const pClick = at(0.6, 0.7);
  await page.mouse.move(pClick.x, pClick.y);
  await page.mouse.down({ button: 'left' });
  await page.mouse.up({ button: 'left' });
  await frames(4);
  s = await snap(page);
  const downs = s.log.filter(m => m.t === 'mouse' && m.a === 'down');
  const ups = s.log.filter(m => m.t === 'mouse' && m.a === 'up');
  ok(downs.length === 1 && downs[0].b === 0 && downs[0].ch === 'input' && near(downs[0].x, 0.6) && near(downs[0].y, 0.7),
    'left down {b:0} on input, normalized: ' + JSON.stringify(downs));
  ok(ups.length === 1 && ups[0].b === 0 && ups[0].ch === 'input' && near(ups[0].x, 0.6) && near(ups[0].y, 0.7),
    'left up {b:0} on input, normalized: ' + JSON.stringify(ups));

  // right-click is a mouse button, not BrowserBack
  await page.evaluate(() => { window.__log.splice(0); });
  const pR = at(0.5, 0.5);
  await page.mouse.click(pR.x, pR.y, { button: 'right' });
  await frames(4);
  s = await snap(page);
  const rd = s.log.filter(m => m.t === 'mouse' && m.a === 'down');
  const ru = s.log.filter(m => m.t === 'mouse' && m.a === 'up');
  ok(rd.length === 1 && rd[0].b === 2 && rd[0].ch === 'input' && near(rd[0].x, 0.5) && near(rd[0].y, 0.5),
    'right-click down {b:2} on input: ' + JSON.stringify(rd));
  ok(ru.length === 1 && ru[0].b === 2, 'right-click up {b:2}');
  ok(!s.log.some(m => m.t === 'key' && m.code === 'BrowserBack'), 'right-click is not sent as BrowserBack');

  // wheel: pixel deltas (deltaMode 0) become lines (/16)
  await page.evaluate(() => { window.__log.splice(0); });
  const pW = at(0.3, 0.3);
  await page.mouse.move(pW.x, pW.y);
  await page.mouse.wheel({ deltaX: 0, deltaY: 160 });
  await frames(2);
  s = await snap(page);
  const wheels = s.log.filter(m => m.t === 'mouse' && m.a === 'wheel');
  ok(wheels.length === 1 && wheels[0].ch === 'input' && near(wheels[0].x, 0.3) && near(wheels[0].y, 0.3),
    'wheel on input at pointer, normalized: ' + JSON.stringify(wheels));
  ok(wheels[0] && near(wheels[0].dx, 0, 0.05) && near(wheels[0].dy, 10, 0.05),
    'pixel wheel 160 becomes 10 lines (÷16): dy=' + (wheels[0] && wheels[0].dy));

  // ---------- 4. Shortcuts become Ctrl+Alt in desktop mode ----------
  const rot0 = s.rot || 0;
  await page.evaluate(() => {
    const ae = document.activeElement; if (ae && ae.blur) ae.blur();
    document.body.focus();
    window.__log.splice(0);
  });
  await page.keyboard.down('AltLeft');
  await page.keyboard.down('KeyR');
  await page.keyboard.up('KeyR');
  await page.keyboard.up('AltLeft');
  s = await snap(page);
  ok(s.rot === rot0, 'Desktop mode: Alt+R does not rotate (rot=' + s.rot + ')');
  ok(s.log.some(m => m.t === 'key' && m.a === 'down' && m.code === 'KeyR' && m.alt === true),
    'Desktop mode: Alt+R is forwarded to the phone with alt:true: ' + JSON.stringify(s.log.filter(m => m.t === 'key')));

  await page.evaluate(() => { window.__log.splice(0); });
  await page.keyboard.down('ControlLeft');
  await page.keyboard.down('AltLeft');
  await page.keyboard.down('KeyR');
  await page.keyboard.up('KeyR');
  await page.keyboard.up('AltLeft');
  await page.keyboard.up('ControlLeft');
  s = await snap(page);
  ok(s.rot === (rot0 + 90) % 360, 'Desktop mode: Ctrl+Alt+R rotates (rot ' + rot0 + ' → ' + s.rot + ')');
  ok(!s.log.some(m => m.t === 'key' && m.code === 'KeyR'),
    'Desktop mode: Ctrl+Alt+R is not also sent as KeyR: ' + JSON.stringify(s.log.filter(m => m.t === 'key')));

  // leave desktop: send mode phone, ok
  await page.evaluate(() => { window.__log.splice(0); window.__rp.toggleDesktop(); });
  s = await snap(page);
  ok(s.log.some(m => m.t === 'display' && m.mode === 'phone'), 'toggling off sends {t:display, mode:phone}');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'display', mode: 'phone', ok: true }));
  s = await snap(page);
  ok(!s.desktop && !s.deskClass, 'ok phone mode leaves Desktop mode');

  // back to phone mode, Alt+R rotates again
  const rot1 = s.rot;
  await page.evaluate(() => { window.__log.splice(0); const ae = document.activeElement; if (ae && ae.blur) ae.blur(); document.body.focus(); });
  await page.keyboard.down('AltLeft');
  await page.keyboard.down('KeyR');
  await page.keyboard.up('KeyR');
  await page.keyboard.up('AltLeft');
  s = await snap(page);
  ok(s.rot === (rot1 + 90) % 360, 'after leaving Desktop mode, Alt+R rotates again');
  ok(!s.log.some(m => m.t === 'key' && m.code === 'KeyR'), 'after leaving, Alt+R is not sent as a key');

  await page.close();

  // ---------- 5. ?desktop=1 force-shows the toggle ----------
  {
    const page = await open('?debug&desktop=1');
    await mock()(page);
    const forced = await page.evaluate(() => ({
      force: !!window.__rp.FORCE_DESKTOP,
      hidden: !!document.getElementById('bDesk').hidden,
    }));
    ok(forced.force && !forced.hidden, '?desktop=1 force-shows the Desktop button: ' + JSON.stringify(forced));
    await page.close();
  }

  await br.close(); server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

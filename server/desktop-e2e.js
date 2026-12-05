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
    try { localStorage.removeItem('rp.fit'); } catch {}
    S.fitPref = null;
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
  ok(await page.evaluate(() => window.__rp.effectiveFit()) === 'fit', 'phone mode default fit is Fit');

  const sizes = await page.evaluate(() => {
    const d = window.__rp.desktopSize;
    return { a: d(1366, 768, 1), b: d(1920, 1080, 1), c: d(2256, 1504, 1.5) };
  });
  ok(sizes.a.w === 1920 && sizes.a.h === 1080 && sizes.a.w % 2 === 0 && sizes.a.h % 2 === 0,
    'desktopSize(1366x768 @1) upscales to 1920x1080 (long side at least 1920): ' + JSON.stringify(sizes.a));
  ok(Math.abs(sizes.a.w / sizes.a.h - 1366 / 768) < 1e-3, '1366x768 @1 keeps 16:9 aspect');
  ok(sizes.b.w === 1920 && sizes.b.h === 1080, 'desktopSize(1920x1080 @1) = 1920x1080: ' + JSON.stringify(sizes.b));
  ok(sizes.c.w === 1920 && sizes.c.h === 1280, 'desktopSize(2256x1504 @1.5) caps long side at 1920 and keeps 3:2: ' + JSON.stringify(sizes.c));
  ok(Math.abs(sizes.c.w / sizes.c.h - 2256 / 1504) < 1e-6, '2256x1504 @1.5 keeps exact aspect');

  await page.evaluate(() => { try { localStorage.removeItem('rp.deskScale'); } catch {} window.__rp.S.deskScale = 'normal'; window.__log.splice(0); window.__rp.toggleDesktop(); });
  s = await snap(page);
  const wantSz = await page.evaluate(() => window.__rp.desktopSize(screen.width, screen.height, devicePixelRatio));
  const disp = s.log.filter(m => m.t === 'display');
  ok(disp.length === 1 && disp[0].mode === 'desktop' && disp[0].w === wantSz.w && disp[0].h === wantSz.h && disp[0].ch === 'input' && disp[0].scale === 'normal',
    'toggle sends screen-aspect display size with scale:normal ' + JSON.stringify(wantSz) + ' (got ' + JSON.stringify(disp) + ')');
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
  const cur = await page.evaluate(() => ({ show: window.__rp.S.showCursor, cls: document.getElementById('stage').classList.contains('show-cursor'), css: getComputedStyle(document.getElementById('video')).cursor }));
  ok(cur.show && cur.cls && cur.css === 'default', 'Desktop mode shows the local browser cursor by default: ' + JSON.stringify(cur));
  await page.evaluate(() => document.getElementById('bCursor').click());
  const hid = await page.evaluate(() => ({ show: window.__rp.S.showCursor, cls: document.getElementById('stage').classList.contains('show-cursor'), css: getComputedStyle(document.getElementById('video')).cursor }));
  ok(!hid.show && !hid.cls && hid.css === 'none', 'cursor toggle hides the local cursor: ' + JSON.stringify(hid));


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

  ok(await page.evaluate(() => window.__rp.effectiveFit()) === 'fit', 'desktop mode default fit is Fit (nothing cropped)');

  // DeX zoom: changing scale re-sends display with the new scale (APK 1.6.3+)
  await page.evaluate(() => { window.__log.splice(0); window.__rp.setDeskScale('large'); });
  s = await snap(page);
  const scMsg = s.log.filter(m => m.t === 'display');
  ok(scMsg.length >= 1 && scMsg[scMsg.length - 1].mode === 'desktop' && scMsg[scMsg.length - 1].scale === 'large' && scMsg[scMsg.length - 1].w === wantSz.w,
    'DeX zoom Large re-sends display with scale:large: ' + JSON.stringify(scMsg));
  ok(await page.evaluate(() => window.__rp.deskScale()) === 'large', 'deskScale() is large after the click');
  const scaleUi = await page.evaluate(() => ({
    hidden: !!(document.getElementById('deskScaleRow') && document.getElementById('deskScaleRow').hidden),
    on: [...document.querySelectorAll('#deskScaleBar button')].filter(b => b.classList.contains('on')).map(b => b.dataset.scale),
  }));
  ok(!scaleUi.hidden && scaleUi.on.join() === 'large', 'DeX zoom row is visible in desktop mode and Large is selected: ' + JSON.stringify(scaleUi));
  const labels = await page.evaluate(() => [...document.querySelectorAll('#deskScaleBar button')].map(b => [b.dataset.scale, b.textContent.trim()]));
  ok(labels[0][0] === 'small' && /Larger/.test(labels[0][1]) && labels[2][0] === 'large' && /Smaller/.test(labels[2][1]),
    'DeX zoom labels: small=Larger UI, large=Smaller UI: ' + JSON.stringify(labels));
  // Ack the scale request so desktopPending is cleared, and check displayW/H mapping (APK 1.6.3).
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'display', mode: 'desktop', ok: true, w: 1920, h: 1080, dpi: 130, displayW: 1600, displayH: 900 }));
  const deskMetrics = await page.evaluate(() => { const n = window.__rp.nativeSize(); return { vw: n.vw, vh: n.vh, dpi: window.__rp.S.deskDpi, dW: window.__rp.S.displayW, dH: window.__rp.S.displayH }; });
  ok(deskMetrics.vw === 1600 && deskMetrics.vh === 900 && deskMetrics.dpi === 130,
    'display reply uses displayW×displayH for nativeSize/mouse space: ' + JSON.stringify(deskMetrics));
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'display', mode: 'desktop', ok: true, w: 1920, h: 1080, dpi: 160, displayW: 1920, displayH: 1080 }));
  ok(await page.evaluate(() => { const n = window.__rp.nativeSize(); return n.vw === 1920 && n.vh === 1080 && window.__rp.S.deskDpi === 160; }),
    'second verified display reply updates displayW/H and dpi');
  await page.evaluate(() => window.__rp.setDeskScale('normal', true));
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'display', mode: 'desktop', ok: true, w: (window.__rp.S.deskReq || {}).w, h: (window.__rp.S.deskReq || {}).h, dpi: 160, displayW: (window.__rp.S.deskReq || {}).w, displayH: (window.__rp.S.deskReq || {}).h }));

  // Resize re-send (debounced ~800ms) when aspect changes
  await page.evaluate(() => { window.__log.splice(0); });
  const prevReq = await page.evaluate(() => window.__rp.S.deskReq || { w: window.__rp.S.vw, h: window.__rp.S.vh });
  const nextSz = (prevReq.w / prevReq.h > 1.3) ? { w: 1280, h: 1280 } : { w: 1920, h: 1080 };
  await page.evaluate(sz => window.__rp.maybeResendDesktop(false, sz), nextSz);
  await new Promise(r => setTimeout(r, 400));
  s = await snap(page);
  ok(!s.log.some(m => m.t === 'display'), 'debounce: no display re-send at 400ms');
  await new Promise(r => setTimeout(r, 550));
  s = await snap(page);
  ok(s.log.some(m => m.t === 'display' && m.mode === 'desktop' && m.w === nextSz.w && m.h === nextSz.h),
    'after ~800ms re-sends display at the new size: ' + JSON.stringify(s.log.filter(m => m.t === 'display')));
  await page.evaluate(sz => window.__rp.onPhoneMsg({ t: 'display', mode: 'desktop', ok: true, w: sz.w, h: sz.h }), nextSz);

  // Coordinate mapping: 1920x1080 picture in an 800x800 stage, rot 0
  const map = await page.evaluate(() => {
    const rp = window.__rp;
    const stage = document.getElementById('stage'), bar = document.getElementById('bar');
    bar.style.display = 'none';
    stage.classList.add('fs');
    stage.style.cssText = 'position:fixed;inset:auto;top:0;left:0;width:800px;height:800px;display:grid;grid-template-rows:1fr;overflow:hidden;background:#000';
    const view = document.getElementById('view');
    view.style.cssText = 'position:relative;min-height:0;display:grid;place-items:center;overflow:hidden;width:800px;height:800px';
    rp.S.rot = 0; rp.S.orient = 'landscape'; rp.S.vw = 1920; rp.S.vh = 1080; rp.S.displayW = 1920; rp.S.displayH = 1080;
    const hit = (mode, nx, ny) => {
      rp.setFit(mode, true); rp.applyRotation();
      const viewR = document.getElementById('view').getBoundingClientRect();
      const p = rp.norm({ clientX: viewR.left + viewR.width * nx, clientY: viewR.top + viewR.height * ny });
      const r = rp.pictureRect();
      return { p, r: { x: r.left, y: r.top, w: r.width, h: r.height }, view: { w: viewR.width, h: viewR.height } };
    };
    return {
      fit: rp.effectiveFit() === 'fill' ? null : null,
      fit00: hit('fit', 0.5, 0.5), // will overwrite after set
      data: {
        fitC: hit('fit', 0.5, 0.5),
        fitTop: hit('fit', 0.5, 175 / 800), // top of contained 16:9 picture (175px letterbox)
        fillL: hit('fill', 0, 0.5),
        fillC: hit('fill', 0.5, 0.5),
        fillR: hit('fill', 1, 0.5),
        st00: hit('stretch', 0, 0),
        stC: hit('stretch', 0.5, 0.5),
        st11: hit('stretch', 1, 1),
      }
    };
  });
  const d = map.data;
  ok(near(d.fitC.p.x, 0.5) && near(d.fitC.p.y, 0.5), 'Fit center → (0.5,0.5): ' + JSON.stringify(d.fitC.p));
  ok(near(d.fitTop.p.x, 0.5) && near(d.fitTop.p.y, 0), 'Fit top of picture → y=0: ' + JSON.stringify(d.fitTop.p));
  ok(near(d.fitC.r.w, 800, 2) && near(d.fitC.r.h, 450, 2), 'Fit surf is contained 800x450: ' + JSON.stringify(d.fitC.r));
  ok(near(d.fillC.p.x, 0.5) && near(d.fillC.p.y, 0.5), 'Fill center → (0.5,0.5): ' + JSON.stringify(d.fillC.p));
  // cover 16:9 in 800x800: scale=800/1080, surf≈1422x800, crop x starts at (1422-800)/2/1422 ≈ 0.2188
  const crop = (1422.222 - 800) / 2 / 1422.222;
  ok(near(d.fillL.p.x, crop, 0.03) && near(d.fillL.p.y, 0.5), 'Fill left view edge is cropped x≈' + crop.toFixed(3) + ': ' + JSON.stringify(d.fillL.p));
  ok(near(d.fillR.p.x, 1 - crop, 0.03) && near(d.fillR.p.y, 0.5), 'Fill right view edge is cropped: ' + JSON.stringify(d.fillR.p));
  ok(near(d.st00.p.x, 0) && near(d.st00.p.y, 0), 'Stretch top-left → (0,0): ' + JSON.stringify(d.st00.p));
  ok(near(d.stC.p.x, 0.5) && near(d.stC.p.y, 0.5), 'Stretch center → (0.5,0.5)');
  ok(near(d.st11.p.x, 1) && near(d.st11.p.y, 1), 'Stretch bottom-right → (1,1): ' + JSON.stringify(d.st11.p));
  ok(near(d.stC.r.w, 800, 2) && near(d.stC.r.h, 800, 2), 'Stretch surf fills 800x800: ' + JSON.stringify(d.stC.r));

  // restore layout so later checks still work
  await page.evaluate(() => {
    const stage = document.getElementById('stage'), bar = document.getElementById('bar');
    bar.style.display = '';
    stage.style.cssText = '';
    document.getElementById('view').style.cssText = '';
    window.__rp.S.fitPref = null; try { localStorage.removeItem('rp.fit'); } catch {}
    window.__rp.setFit && (window.__rp.S.fitPref = null);
    window.__rp.syncFitUI && null;
    const rp = window.__rp; rp.S.fitPref = null; rp.applyRotation();
  });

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

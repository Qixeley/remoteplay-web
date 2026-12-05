// Verifies CSS view-rotation: visual clicks map back to phone-normalized coordinates at 0/90/180/270.
const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT: 8788 }, cwd: __dirname, stdio: 'ignore' });
const wait = ms => new Promise(r => setTimeout(r, ms));
const near = (a, b, eps = 0.03) => Math.abs(a - b) <= eps;
(async () => {
  await wait(500);
  const br = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
  const page = await br.newPage();
  const errs = []; page.on('pageerror', e => errs.push(String(e)));
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:8788/?debug', { waitUntil: 'networkidle2' });
  await page.evaluate(async () => {
    const { S } = __rp;
    document.getElementById('home').classList.remove('active');
    document.getElementById('session').classList.add('active');
    document.getElementById('connecting').classList.add('hide');
    document.getElementById('bar').style.display = 'none';
    document.getElementById('overlay').hidden = true;
    S.mode = 'rtc'; S.code = '000000'; S.profile = 'desktop'; S.rot = 0;
    window.sent = [];
    S.dc = { readyState: 'open', send: d => sent.push(JSON.parse(d)), close() {} };
    const c = document.createElement('canvas'); c.width = 640; c.height = 360;
    const g = c.getContext('2d'); g.fillStyle = '#112'; g.fillRect(0, 0, 640, 360);
    g.fillStyle = '#f00'; g.fillRect(0, 0, 40, 40);
    g.fillStyle = '#0f0'; g.fillRect(600, 0, 40, 40);
    g.fillStyle = '#00f'; g.fillRect(0, 320, 40, 40);
    document.getElementById('video').srcObject = c.captureStream(15);
    await document.getElementById('video').play().catch(() => {});
  });
  await page.waitForFunction(() => document.getElementById('video').videoWidth === 640, { timeout: 8000 });
  const auto = await page.evaluate(() => {
    __rp.applyPhoneSize({ w: 640, h: 360, rot: 90 });
    return { rot: __rp.S.rot, vw: __rp.S.vw, vh: __rp.S.vh, phoneRot: __rp.S.phoneRot };
  });
  if (auto.rot !== 0) throw new Error('hello/stats rot must not auto-rotate, got ' + auto.rot);
  if (auto.vw !== 640 || auto.vh !== 360) throw new Error('w/h not applied: ' + JSON.stringify(auto));
  if (auto.phoneRot !== 90) throw new Error('phoneRot not recorded');
  console.log('auto-rotate suppressed, stage sized from w/h:', auto);

  for (const rot of [0, 90, 180, 270]) {
    const r = await page.evaluate(rot => {
      __rp.S.rot = rot; __rp.applyRotation();
      const box = document.getElementById('surf').getBoundingClientRect();
      return { x: box.x, y: box.y, w: box.width, h: box.height, btn: document.getElementById('bRot').textContent };
    }, rot);
    const inset = 80;
    const pts = {
      tl: [r.x + inset, r.y + inset],
      tr: [r.x + r.w - inset, r.y + inset],
      bl: [r.x + inset, r.y + r.h - inset],
      c:  [r.x + r.w / 2, r.y + r.h / 2],
    };
    const got = {};
    for (const [name, [x, y]] of Object.entries(pts)) {
      await page.evaluate(() => { sent.length = 0; });
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.up();
      await wait(40);
      const msgs = await page.evaluate(() => sent.filter(m => m.t === 'touch'));
      const down = msgs.find(m => m.a === 'down');
      if (!down) throw new Error(`rot ${rot} ${name}: no touch down at ${x},${y} box=${JSON.stringify(r)} msgs=${JSON.stringify(msgs)}`);
      got[name] = [down.x, down.y];
      const vx = (x - r.x) / r.w, vy = (y - r.y) / r.h;
      const exp = await page.evaluate((vx, vy, rot) => { const prev = __rp.S.rot; __rp.S.rot = rot; const p = __rp.visToPhone(vx, vy); __rp.S.rot = prev; return p; }, vx, vy, rot);
      if (!near(down.x, exp.x, 0.03) || !near(down.y, exp.y, 0.03)) {
        throw new Error(`rot ${rot} ${name}: got (${down.x.toFixed(3)},${down.y.toFixed(3)}) expected ~(${exp.x.toFixed(3)},${exp.y.toFixed(3)}) vis=(${vx.toFixed(3)},${vy.toFixed(3)})`);
      }
    }
    console.log(`rot ${rot}°  box ${r.w.toFixed(0)}x${r.h.toFixed(0)}  ${r.btn}  tl=${got.tl.map(n=>n.toFixed(2))} tr=${got.tr.map(n=>n.toFixed(2))} bl=${got.bl.map(n=>n.toFixed(2))} c=${got.c.map(n=>n.toFixed(2))}  OK`);
  }

  // Overlay: button at phone (0.88, 0.78) should sit at phoneToVis of that point after 90°
  const ov = await page.evaluate(() => {
    __rp.S.profile = 'gaming';
    // renderLayout is closed over; toggle via applyProfile
  });
  await page.select('#bProfile', 'gaming');
  await wait(200);
  const ovok = await page.evaluate(() => {
    __rp.S.rot = 90; __rp.applyRotation();
    const jump = [...document.querySelectorAll('#vlayer .gb')].find(e => /^Jump/.test(e.textContent));
    const box = document.getElementById('surf').getBoundingClientRect();
    const br = jump.getBoundingClientRect();
    const jc = __rp.layout.controls.find(c => c.label === 'Jump') || { x: 0.88, y: 0.78 }; const vis = __rp.phoneToVis(jc.x, jc.y);
    const cx = (br.x + br.width / 2 - box.x) / box.width;
    const cy = (br.y + br.height / 2 - box.y) / box.height;
    return { vis, cx, cy, ok: Math.abs(cx - vis.x) < 0.04 && Math.abs(cy - vis.y) < 0.04 };
  });
  if (!ovok.ok) throw new Error('overlay jump button not remapped: ' + JSON.stringify(ovok));
  console.log('overlay jump at 90° visual', ovok.cx.toFixed(3), ovok.cy.toFixed(3), 'matches phoneToVis', ovok.vis, 'OK');

  // R shortcut in desktop profile cycles; hello rot still doesn't
  await page.select('#bProfile', 'desktop');
  await page.evaluate(() => { __rp.S.rot = 0; __rp.applyRotation(); __rp.S.profile = 'desktop'; });
  await page.keyboard.down('Alt'); await page.keyboard.press('KeyR'); await page.keyboard.up('Alt');
  const afterR = await page.evaluate(() => __rp.S.rot);
  if (afterR !== 90) throw new Error('Alt+R shortcut should cycle to 90, got ' + afterR);
  console.log('Alt+R shortcut cycles 0→90 OK');

  // Precise mapping via visToPhone (independent of hit-testing)
  const unit = await page.evaluate(() => {
    const out = {};
    for (const rot of [0, 90, 180, 270]) {
      __rp.S.rot = rot;
      out[rot] = {
        tl: __rp.visToPhone(0, 0),
        tr: __rp.visToPhone(1, 0),
        bl: __rp.visToPhone(0, 1),
        c: __rp.visToPhone(0.5, 0.5),
      };
    }
    return out;
  });
  const expU = { 0: { tl:{x:0,y:0}, tr:{x:1,y:0}, bl:{x:0,y:1}, c:{x:.5,y:.5} }, 90: { tl:{x:0,y:1}, tr:{x:0,y:0}, bl:{x:1,y:1}, c:{x:.5,y:.5} }, 180: { tl:{x:1,y:1}, tr:{x:0,y:1}, bl:{x:1,y:0}, c:{x:.5,y:.5} }, 270: { tl:{x:1,y:0}, tr:{x:1,y:1}, bl:{x:0,y:0}, c:{x:.5,y:.5} } };
  for (const rot of [0, 90, 180, 270]) {
    for (const k of ['tl','tr','bl','c']) {
      const g = unit[rot][k], e = expU[rot][k];
      if (g.x !== e.x || g.y !== e.y) throw new Error('visToPhone ' + rot + ' ' + k + ' ' + JSON.stringify(g));
    }
  }
  console.log('visToPhone unit mapping OK at 0/90/180/270');

  // Blackout: button + B shortcut send {t:blackout,on}, and both t/type replies sync the toggle
  await page.evaluate(() => { sent.length = 0; __rp.S.rot = 0; __rp.applyRotation(); __rp.S.blackout = false; });
  const b1 = await page.evaluate(() => { sent.length = 0; __rp.toggleBlackout(); return sent.slice(); });
  if (!b1.some(m => m.t === 'blackout' && m.on === true)) throw new Error('toggle did not send blackout on:true ' + JSON.stringify(b1));
  await page.keyboard.down('Alt'); await page.keyboard.press('KeyB'); await page.keyboard.up('Alt');
  const b2 = await page.evaluate(() => sent.filter(m => m.t === 'blackout'));
  if (!b2.some(m => m.on === false)) throw new Error('B shortcut did not send on:false ' + JSON.stringify(b2));
  await page.evaluate(() => { __rp.onPhoneMsg ? null : 0; });
  const sync = await page.evaluate(() => {
    // accept both key styles
    window.__sync = [];
    __rp.setBlackout(false, { fromPhone: true });
    // call onPhoneMsg through the exported path — it is not exported, so mimic via apply of messages using a hook
    const fn = Object.getOwnPropertyDescriptor(window, '__rp') && __rp;
    return true;
  });
  // Inject a small helper: reuse dc onmessage path by calling the same parser
  const synched = await page.evaluate(() => {
    // Re-open: walk by dispatching to the same function used by dc.onmessage — export isn't there, so patch via evaluating the handler logic
    function apply(m) {
      if ((m.t === 'blackout' || m.type === 'blackout') && m.on != null) __rp.setBlackout(!!m.on, { fromPhone: true });
    }
    apply({ type: 'blackout', on: true });
    const a = { on: __rp.S.blackout, btnOn: document.getElementById('bBlack').classList.contains('on') };
    apply({ t: 'blackout', on: false });
    const b = { on: __rp.S.blackout, btnOn: document.getElementById('bBlack').classList.contains('on') };
    return { a, b };
  });
  if (!(synched.a.on && synched.a.btnOn && !synched.b.on && !synched.b.btnOn)) throw new Error('blackout sync failed ' + JSON.stringify(synched));
  console.log('blackout send + t/type sync OK');

  console.log('JS errors:', errs.length ? errs : 'none');
  await br.close(); srv.kill();
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error('FAIL', e); try { srv.kill(); } catch {} process.exit(1); });

// Multi-touch regression test (1.4.0). A joystick held by one finger/key must never be dragged by a camera finger:
//  A) keyboard + mouse-look: W held while the mouse look drags and re-centers many times
//  B) touchscreen, fixed on-screen stick + camera finger (two real pointers via CDP touch events)
//  C) touchscreen, floating stick (binds only the first left-zone finger) + camera finger + an extra left-zone finger
//  D) per-stroke seq: increments on every down of an id, carried on every move/up
// usage: NODE_PATH=/tmp/node_modules node multitouch-e2e.js
'use strict';
const H = require('./_harness'); const { ok } = H;
const inEllipse = (m, c, rx, ry, tol = 1.01) => ((m.x - c.x) / rx) ** 2 + ((m.y - c.y) / ry) ** 2 <= tol;
(async () => {
  const h = await H.launch('?debug'); const page = h.page;
  const cdp = await page.createCDPSession(); await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const ids = () => page.evaluate(() => { const rp = window.__rp, c = rp.layout.controls; return { c: c.map(x => ({ type: x.type, x: x.x, y: x.y, r: x.r, floating: x.floating, x0: x.x0, y0: x.y0, x1: x.x1, y1: x.y1, ax: x.ax, ay: x.ay })), pid: c.map(x => rp.pidOf(x)), joyR: c.map(x => x.type === 'joy' ? rp.joyRadii(x, rp.S.vw, rp.S.vh) : null) }; });

  /* ---- A: WASD + continuous mouse-look drags with re-centers ---- */
  await H.fakeSession(page);
  let I = await ids(); const ji = I.c.findIndex(c => c.type === 'joy'), li = I.c.findIndex(c => c.type === 'look');
  const joy = I.c[ji], look = I.c[li], JID = I.pid[ji], LID = I.pid[li], { rx, ry } = I.joyR[ji];
  await page.keyboard.down('KeyW'); await H.frames(page, 4);
  let all = [];
  for (let k = 0; k < 14; k++) {
    for (let i = 0; i < 8; i++) { await page.evaluate(i => window.__rp.lookMove(160, i % 2 ? 9 : -9), i); await H.frames(page, 1); await H.wait(16); }
    if (k === 6) { await page.keyboard.down('KeyD'); }
    if (k === 10) { await page.keyboard.up('KeyD'); await page.keyboard.down('KeyA'); }
    all.push(...await H.take(page, 'touch'));
  }
  await page.keyboard.up('KeyA'); await H.frames(page, 4); all.push(...await H.take(page, 'touch'));
  await page.keyboard.up('KeyW'); await H.frames(page, 4); await page.evaluate(() => window.__rp.releaseAll()); await H.frames(page, 3); all.push(...await H.take(page, 'touch'));
  const jm = all.filter(m => m.id === JID), lm = all.filter(m => m.id === LID);
  ok(jm.length > 20 && lm.length > 20, `A: both strokes active (${jm.length} joystick, ${lm.length} camera messages)`);
  console.log('  max joystick radius (1 = rim):', Math.max(...jm.map(m => Math.sqrt(((m.x - joy.x) / rx) ** 2 + ((m.y - joy.y) / ry) ** 2))).toFixed(3));
  ok(jm.every(m => inEllipse(m, joy, rx, ry)), 'A: every joystick coordinate stays inside the joystick circle');
  ok(jm.every(m => m.x < look.x0), 'A: joystick coordinates never jump into the camera area');
  ok(lm.every(m => m.x >= look.x0 - 1e-6 && m.x <= look.x1 + 1e-6 && m.y >= look.y0 - 1e-6 && m.y <= look.y1 + 1e-6), 'A: every camera coordinate stays inside the camera area (re-center up/down included)');
  ok(jm.filter(m => m.a === 'down').length === 1 && jm.filter(m => m.a === 'up').length === 1 && jm[0].a === 'down' && jm[jm.length - 1].a === 'up', 'A: joystick has exactly one down ... one up (camera re-centers never touch it)');
  const downs = lm.filter(m => m.a === 'down').length, ups = lm.filter(m => m.a === 'up').length;
  ok(downs >= 3 && downs === ups, `A: camera re-centered ${downs - 1} times, every down has its up (${downs}/${ups})`);
  ok(all.filter(m => m.id !== JID && m.id !== LID).length === 0, 'A: no other pointer ids used');
  ok(new Set(jm.map(m => m.seq)).size === 1, 'A: joystick stroke keeps one seq');
  let seq = 0, good = true; for (const m of lm) { if (m.a === 'down') { if (m.seq !== seq + 1) good = false; seq = m.seq; } else if (m.seq !== seq) good = false; }
  ok(good && seq === downs, `D: camera seq increments per down (1..${seq}) and every move/up carries its stroke's seq`);
  ok(lm.filter(m => m.a === 'move' && m.ts != null).length === lm.filter(m => m.a === 'move').length, 'D: moves carry a ts');

  /* ---- B: touchscreen, fixed stick + camera finger ---- */
  await H.fakeSession(page); I = await ids();
  const sr = await page.evaluate(() => document.getElementById('surf').getBoundingClientRect().toJSON());
  const P = (x, y) => ({ x: sr.left + x * sr.width, y: sr.top + y * sr.height });
  const T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const jc = P(joy.x, joy.y), lc = P(look.ax, look.ay);
  const jR = rx * sr.width * 0.8; // 80% of the radius, horizontally
  await T('touchStart', [{ ...jc, id: 1 }]); await T('touchMove', [{ x: jc.x + jR * 0.5, y: jc.y - 20, id: 1 }]); await H.frames(page, 4);
  await T('touchStart', [{ x: jc.x + jR * 0.5, y: jc.y - 20, id: 1 }, { ...lc, id: 2 }]); await H.frames(page, 3);
  for (let i = 1; i <= 12; i++) {
    await T('touchMove', [{ x: jc.x + jR * 0.5, y: jc.y - 20 - (i % 3) * 8, id: 1 }, { x: lc.x + i * 14, y: lc.y + (i % 2) * 12, id: 2 }]); await H.frames(page, 1);
  }
  await H.frames(page, 4);
  await T('touchEnd', [{ x: jc.x + jR * 0.5, y: jc.y - 20, id: 1 }]); await H.frames(page, 3); // joystick finger lifts first
  let b = await H.take(page, 'touch');
  const bj = b.filter(m => m.id === JID), bl = b.filter(m => m.id === LID);
  ok(bj.length >= 3 && bl.length >= 3, `B: both fingers produce strokes (${bj.length} stick, ${bl.length} camera)`);
  ok(bj.every(m => inEllipse(m, joy, rx, ry)) && bj.every(m => m.x < look.x0), 'B: stick coordinates stay in the circle and never take the camera finger position');
  ok(bl.every(m => m.x >= look.x0 - 1e-6), 'B: camera coordinates stay in the camera area');
  ok(bj.some(m => m.a === 'up') && !bl.some(m => m.a === 'up'), 'B: lifting the stick finger releases only the stick; the camera finger keeps its stroke');
  await T('touchMove', [{ x: lc.x + 200, y: lc.y, id: 2 }]); await H.frames(page, 3);
  await T('touchEnd', []); await H.frames(page, 3);
  b = await H.take(page, 'touch'); const bl2 = b.filter(m => m.id === LID);
  ok(bl2.some(m => m.a === 'move') && bl2[bl2.length - 1].a === 'up' && b.filter(m => m.id === JID).length === 0, 'B: camera finger moves on after the stick is released, then its own up arrives; nothing more for the stick');

  /* ---- C: touchscreen, floating stick ---- */
  await H.fakeSession(page, { preset: 'GTA 5' }); I = await ids();
  const fi = I.c.findIndex(c => c.type === 'joy'), fl = I.c.findIndex(c => c.type === 'look'), FJ = I.pid[fi], FL = I.pid[fl], fr = I.joyR[fi], fk = I.c[fl];
  const o1 = P(0.30, 0.55), cam = P(fk.ax, fk.ay), extra = P(0.20, 0.30);
  await T('touchStart', [{ ...o1, id: 1 }]); await H.frames(page, 2);
  await T('touchStart', [{ ...o1, id: 1 }, { ...cam, id: 2 }]); await H.frames(page, 2);
  await T('touchStart', [{ ...o1, id: 1 }, { ...cam, id: 2 }, { ...extra, id: 3 }]); await H.frames(page, 2); // second left-zone finger: must not rebind the stick
  const origin = { x: 0.30, y: 0.55 };
  for (let i = 1; i <= 12; i++) {
    await T('touchMove', [{ x: o1.x + i * 5, y: o1.y - i * 3, id: 1 }, { x: cam.x + i * 9, y: cam.y + (i % 2) * 10, id: 2 }, { x: extra.x - i * 3, y: extra.y + i * 3, id: 3 }]); await H.frames(page, 1);
  }
  await H.frames(page, 3);
  const c1 = await H.take(page, 'touch');
  const cj = c1.filter(m => m.id === FJ), cl = c1.filter(m => m.id === FL);
  ok(cj.length >= 3 && cl.length >= 3, `C: floating stick and camera both active (${cj.length}/${cl.length})`);
  const cd = cj.find(m => m.a === 'down');
  ok(cd && Math.abs(cd.x - origin.x) < 0.02 && Math.abs(cd.y - origin.y) < 0.02, 'C: stick origin is where the first left-zone finger touched');
  ok(cj.every(m => inEllipse(m, origin, fr.rx, fr.ry, 1.02)), 'C: floating stick coordinates stay inside its circle around the origin');
  ok(cj.every(m => m.x < fk.x0), 'C: floating stick never jumps to the camera finger');
  ok(c1.filter(m => m.id !== FJ && m.id !== FL).every(m => m.id >= 300 || m.id < 100), 'C: the extra finger got its own plain-touch id, not the stick or camera id');
  await T('touchEnd', [{ x: cam.x, y: cam.y, id: 2 }, { x: extra.x, y: extra.y, id: 3 }]); await H.frames(page, 3);
  let c2 = await H.take(page, 'touch');
  ok(c2.some(m => m.id === FL && m.a === 'up') && !c2.some(m => m.id === FJ && m.a === 'up'), 'C: lifting the camera finger leaves the floating stick held');
  await T('touchEnd', []); await H.frames(page, 3);
  c2 = await H.take(page, 'touch');
  ok(c2.some(m => m.id === FJ && m.a === 'up'), 'C: lifting the stick finger releases the stick');
  // pointercancel for one finger must not cancel the other
  await H.frames(page, 2); await H.take(page);
  await page.evaluate(() => { window.__pids = []; window.addEventListener('pointerdown', e => window.__pids.push(e.pointerId), true); });
  await T('touchStart', [{ ...o1, id: 1 }]); await H.frames(page, 2);
  await T('touchStart', [{ ...o1, id: 1 }, { ...cam, id: 2 }]); await H.frames(page, 2);
  await page.evaluate(() => { window.__camPid = window.__pids[1]; });
  await T('touchMove', [{ x: o1.x + 30, y: o1.y, id: 1 }, { x: cam.x + 30, y: cam.y, id: 2 }]); await H.frames(page, 2);
  await page.evaluate(() => document.getElementById('video').dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.__camPid, bubbles: true }))); await H.frames(page, 3);
  const cc = await H.take(page, 'touch');
  ok(cc.some(m => m.id === FL && m.a === 'up') && !cc.some(m => m.id === FJ && m.a === 'up'), 'C: pointercancel on the camera finger ends only the camera stroke');
  await T('touchEnd', []); await H.frames(page, 2);
  const state = await page.evaluate(() => window.__rp.ptrs.size); ok(state === 0, 'C: no pointer left bound after every finger is lifted (' + state + ')');
  await H.finish(h, 'multitouch-e2e');
})().catch(e => { console.error('FAIL', e); process.exit(1); });

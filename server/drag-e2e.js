// Smooth drags (1.4.0): coalesced samples, ts/pts, final position before up, ~125 Hz even without rAF; touch chip + Reset touch.
// usage: NODE_PATH=/tmp/node_modules node drag-e2e.js
'use strict';
const H = require('./_harness'); const { ok } = H;
(async () => {
  const h = await H.launch('?debug'); const page = h.page;
  const cdp = await page.createCDPSession(); await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await H.fakeSession(page, { profile: 'desktop', preset: null });
  const sr = await page.evaluate(() => document.getElementById('video').getBoundingClientRect().toJSON());
  const T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const x0 = sr.left + sr.width * 0.2, y0 = sr.top + sr.height * 0.5;

  /* many samples inside one frame are coalesced into one move with pts, newest point last, ts on every move */
  await page.evaluate(() => window.addEventListener('pointerdown', e => { window.__pid = e.pointerId; }, true));
  await T('touchStart', [{ x: x0, y: y0, id: 1 }]); await H.frames(page, 2);
  await page.evaluate(() => { window.__log.length = 0; });
  // 40 samples inside one task (faster than the 8 ms flush)
  await page.evaluate((x0, y0, sw) => {
    const v = document.getElementById('video'); const id = window.__pid;
    for (let i = 1; i <= 40; i++) v.dispatchEvent(new PointerEvent('pointermove', { pointerId: id, pointerType: 'touch', clientX: x0 + i * 6, clientY: y0 + Math.sin(i / 3) * 20, bubbles: true }));
  }, x0, y0, sr.width);
  await H.wait(60);
  const lastX = (x0 + 40 * 6 - sr.left) / sr.width;
  await T('touchEnd', [{ x: x0 + 240, y: y0, id: 1 }]); await H.frames(page, 3);
  const m = await H.take(page, 'touch');
  const mv = m.filter(x => x.a === 'move'), up = m.find(x => x.a === 'up');
  ok(mv.length > 0 && mv.length < 40, `samples are coalesced (${mv.length} moves for 40 events)`);
  ok(mv.every(x => typeof x.ts === 'number'), 'every move carries ts (performance.now ms)');
  ok(mv.some(x => Array.isArray(x.pts) && x.pts.length >= 1 && x.pts.every(p => p.length === 2 && p[0] >= 0 && p[0] <= 1)), 'coalesced moves include pts of normalized intermediate points');
  ok(mv.every((x, i) => i === 0 || x.ts >= mv[i - 1].ts), 'ts is monotonic');
  ok(mv.length && Math.abs(mv[mv.length - 1].x - lastX) < 0.01 || (up && Math.abs(up.x - lastX) < 0.01), 'the final position is delivered (last move or up) ');
  ok(up && up.seq === mv[0].seq, 'up carries the stroke seq');
  const idx = m.findIndex(x => x.a === 'up'); ok(idx === m.length - 1 && (idx === 0 || m[idx - 1].a === 'move'), 'up is the last message, preceded by the final move');

  /* rate: a sustained drag produces moves at ~125 Hz even if requestAnimationFrame never fires (fullscreen / PiP throttling) */
  await page.evaluate(() => { window.__rp.S.raf && cancelAnimationFrame(window.__rp.S.raf); window.requestAnimationFrame = () => 0; });
  await page.evaluate(() => { window.__log.length = 0; });
  await T('touchStart', [{ x: x0, y: y0, id: 1 }]);
  const t0 = Date.now();
  for (let i = 1; i <= 60; i++) { await T('touchMove', [{ x: x0 + i * 3, y: y0, id: 1 }]); await H.wait(10); }
  const dt = (Date.now() - t0) / 1000;
  await T('touchEnd', [{ x: x0 + 180, y: y0, id: 1 }]); await H.wait(40);
  const r = (await H.take(page, 'touch')).filter(x => x.a === 'move');
  ok(r.length / dt > 40, `moves keep flowing with rAF disabled (${(r.length / dt).toFixed(0)} per second)`);
  ok(r.filter(x => x.ts != null).length === r.length, 'all of them carry ts');
  /* 1.5.0: motion is sent as it arrives (no wait for the next tick), at most one flush every ~4 ms (~250 Hz), pts keep the coalesced points */
  await T('touchStart', [{ x: x0, y: y0, id: 1 }]); await H.wait(120);
  const fl = await page.evaluate(async (x0, y0) => {
    const v = document.getElementById('video'), id = window.__pid, out = {};
    const mv = (i) => v.dispatchEvent(new PointerEvent('pointerrawupdate', { pointerId: id, pointerType: 'touch', clientX: x0 + i, clientY: y0, bubbles: true }));
    mv(1); await new Promise(r => setTimeout(r, 60)); window.__log.length = 0; // quiet spell, first move after it
    mv(2); out.immediate = window.__log.filter(m => m.t === 'touch' && m.a === 'move').length; // same task: no timer/rAF involved
    await new Promise(r => setTimeout(r, 60)); window.__log.length = 0;
    const t0 = performance.now(); let i = 3; while (performance.now() - t0 < 200) { mv(i++); } // one long task, events as fast as they can be made
    out.sent = window.__log.filter(m => m.t === 'touch' && m.a === 'move').length; out.events = i - 3;
    out.pts = window.__log.some(m => m.t === 'touch' && m.a === 'move' && m.pts && m.pts.length >= 1);
    return out;
  }, x0, y0);
  ok(fl.immediate === 1, 'first move after a quiet spell is flushed immediately, not on the next tick (' + fl.immediate + ')');
  ok(fl.sent >= 20 && fl.sent <= 60, `a 200 ms burst of ${fl.events} events is flushed ~every 4 ms: ${fl.sent} messages (cap ~250 Hz)`);
  ok(fl.pts, 'coalesced intermediate points still ride along in pts');
  await T('touchEnd', [{ x: x0, y: y0, id: 1 }]); await H.wait(40);
  ok(await page.evaluate(() => getComputedStyle(document.getElementById('video')).touchAction === 'none' && getComputedStyle(document.getElementById('surf')).touchAction === 'none'), 'touch-action:none on the picture');

  /* touch chip + Reset touch */
  await page.evaluate(() => { window.__rp.onPhoneMsg({ t: 'stats', fps: 60, touch: 'ok' }); });
  ok(await page.evaluate(() => document.getElementById('touchChip').hidden), 'touch ok: no chip');
  await page.evaluate(() => { window.__rp.onPhoneMsg({ t: 'stats', fps: 60, touch: 'recovering' }); });
  ok(await page.evaluate(() => { const c = document.getElementById('touchChip'); return !c.hidden && /Touch recovering/.test(c.textContent); }), 'touch recovering: warning chip');
  await page.evaluate(() => { window.__rp.onPhoneMsg({ t: 'stats', fps: 60, touch: 'dead' }); });
  ok(await page.evaluate(() => { const c = document.getElementById('touchChip'); return !c.hidden && /Touch stopped: tap to reset/.test(c.textContent); }), 'touch dead: "Touch stopped: tap to reset"');
  await page.evaluate(() => { window.__log.length = 0; });
  await T('touchStart', [{ x: x0, y: y0, id: 1 }]); await H.wait(60);
  await page.evaluate(() => document.getElementById('touchChip').click()); await H.wait(30);
  const msgs = await H.take(page);
  const iu = msgs.findIndex(x => x.t === 'touch' && x.a === 'up'), ir = msgs.findIndex(x => x.t === 'touchreset');
  ok(ir >= 0 && msgs[ir].ch === 'input' && iu >= 0 && iu < ir, 'chip click: held pointers released first, then {t:touchreset} on input');
  await T('touchEnd', []);
  await page.evaluate(() => { window.__log.length = 0; window.__rp.setMenu(true); document.getElementById('bTouchReset').click(); });
  ok((await H.take(page, 'touchreset')).length === 1, 'more menu has "Reset touch" and it sends touchreset');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'stats', fps: 60, touch: 'ok' }));
  ok(await page.evaluate(() => document.getElementById('touchChip').hidden), 'chip clears when touch is ok again');
  await H.finish(h, 'drag-e2e');
})().catch(e => { console.error('FAIL', e); process.exit(1); });

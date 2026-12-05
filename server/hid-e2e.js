// PC input (hid) toggle + ack/retry of the other phone toggles (1.4.1: hid waits 12s, no early retry).
// usage: NODE_PATH=/tmp/node_modules node hid-e2e.js
'use strict';
const H = require('./_harness'); const { ok } = H;
const sentOf = (page, f) => page.evaluate(f => window.__log.filter(f ? m => m.t === f : () => true), f || null);
(async () => {
  /* ---- toggle visibility: hidden without hid caps, shown with caps.hid, ?hid=1 forces it ---- */
  let h = await H.launch('?debug'); let page = h.page;
  await H.fakeSession(page, { profile: 'desktop', preset: null });
  ok(await page.evaluate(() => document.getElementById('bHid').hidden), 'bHid is hidden when the phone does not report caps.hid');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'hello', name: 'P', codecs: ['h264'], caps: { hid: true }, w: 1080, h: 2400 }));
  ok(await page.evaluate(() => !document.getElementById('bHid').hidden), 'bHid appears in the bar after hello caps.hid:true');
  ok(await page.evaluate(() => !!document.querySelector('#bHid svg') && document.getElementById('bHid').closest('.bar-in') != null), 'bHid is a Lucide svg icon in the primary bar');

  /* ---- toggle: sends {t:input,mode:hid}, waits for the reply, applies on ok ---- */
  await page.evaluate(() => { window.__log.length = 0; document.getElementById('bHid').click(); });
  let inp = await sentOf(page, 'input');
  ok(inp.length === 0, 'no legacy input message'); inp = await sentOf(page, 'hid');
  ok(inp.length === 1 && inp[0].on === true && inp[0].ch === 'input', 'click sends {t:hid,on:true} on the reliable channel');
  ok(await page.evaluate(() => !window.__rp.S.hid), 'mode is not applied before the phone confirms');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'hid', on: true, ok: true, pending: true, backend: 'starting' }));
  ok(await page.evaluate(() => { const b = document.getElementById('bHid'); return !window.__rp.S.hid && window.__rp.S.hidWant && b.disabled && /Setting up/.test(b.title); }), 'pending:true keeps Setting up… and does not apply hid yet');
  await H.wait(400);
  ok(await page.evaluate(() => !window.__rp.S.hid), 'still waiting after the pending reply');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'hid', on: true, ok: true, backend: 'uinput' }));
  ok(await page.evaluate(() => window.__rp.S.hid && window.__rp.pcMode()), 'phone reply {t:hid,on,ok:true,backend} switches to hid mode');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'input', mode: 'hid', ok: true, backend: 'uinput' }));
  ok(await page.evaluate(() => window.__rp.S.hid), 'the alias reply {t:input,mode} that follows is a harmless no-op');
  await H.wait(1200); inp = await sentOf(page, 'hid'); ok(inp.length === 1, 'no retry after the reply arrived');

  /* ---- hid mode: every key straight through (no key mapper), with modifiers; mouse is desktop style ---- */
  await page.evaluate(() => { window.__log.length = 0; });
  await page.keyboard.down('KeyW'); await page.keyboard.up('KeyW');
  await page.keyboard.down('ControlLeft'); await page.keyboard.down('KeyC'); await page.keyboard.up('KeyC'); await page.keyboard.up('ControlLeft');
  await page.keyboard.down('Space'); await H.frames(page, 3);
  let keys = await sentOf(page, 'key');
  const w = keys.filter(k => k.code === 'KeyW');
  ok(w.length === 2 && w[0].a === 'down' && w[1].a === 'up' && w[0].key === 'w' && w[0].down === true && w[1].down === false && w[0].repeat === false, 'W is sent as a plain key down/up with down:boolean and repeat (no joystick/touch mapping)');
  const c = keys.find(k => k.code === 'KeyC' && k.a === 'down');
  ok(c && c.ctrl === true && c.alt === false && c.shift === false && c.meta === false, 'Ctrl+C carries ctrl/alt/shift/meta flags');
  ok((await sentOf(page, 'touch')).length === 0, 'no touch messages are produced by keys in hid mode');
  // mouse
  const r = await page.evaluate(() => { const b = document.getElementById('video').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
  await page.evaluate(() => { window.__log.length = 0; });
  await page.mouse.move(r.x + r.w * 0.3, r.y + r.h * 0.4); await page.mouse.down(); await page.mouse.move(r.x + r.w * 0.5, r.y + r.h * 0.5, { steps: 5 }); await page.mouse.up({ button: 'left' });
  await page.mouse.down({ button: 'right' }); await page.mouse.up({ button: 'right' }); await page.mouse.wheel({ deltaY: 120 }); await H.frames(page, 4);
  const mice = await sentOf(page, 'mouse');
  ok(mice.some(m => m.a === 'down' && m.b === 0) && mice.some(m => m.a === 'up' && m.b === 0) && mice.some(m => m.a === 'move' && m.ts != null), 'mouse down/up/move are desktop-style {t:mouse} messages');
  ok(mice.some(m => m.a === 'down' && m.b === 2) && mice.some(m => m.a === 'wheel'), 'right button and wheel are sent as mouse messages (no BrowserBack key)');
  ok(!(await sentOf(page, 'key')).some(k => k.code === 'BrowserBack'), 'right click does not become the Back key in hid mode');
  // pointer lock reports clientX/Y as the element center — down/up/wheel must omit x/y so the phone does not abs-move there
  await page.evaluate(() => {
    window.__log.length = 0;
    const v = document.getElementById('video');
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => v });
    window.__rp.S.lock = true;
    const r = v.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const ev = (type, btn) => v.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: btn, buttons: type === 'pointerdown' ? 1 : 0, clientX: cx, clientY: cy }));
    ev('pointerdown', 0); ev('pointerup', 0);
    v.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 16, deltaMode: 1, clientX: cx, clientY: cy }));
  });
  await H.frames(page, 2);
  const lockedMice = await sentOf(page, 'mouse');
  ok(lockedMice.some(m => m.a === 'down' && m.b === 0 && m.x == null && m.y == null)
    && lockedMice.some(m => m.a === 'up' && m.b === 0 && m.x == null && m.y == null),
    'while pointer-locked, mouse down/up omit x/y (lock reports the element center)');
  ok(lockedMice.some(m => m.a === 'wheel' && m.x == null && m.y == null && m.dy != null),
    'while pointer-locked, wheel omits x/y');
  await page.evaluate(() => { delete document.pointerLockElement; window.__rp.S.lock = false; window.__rp.S.lockIgnore = 0; });
  // site shortcuts become Ctrl+Alt+key
  ok(await page.evaluate(() => window.__rp.shortcutHint()) === 'Ctrl+Alt+', 'site shortcuts show Ctrl+Alt+ in hid mode');
  await page.evaluate(() => { window.__log.length = 0; });
  await page.keyboard.down('Alt'); await page.keyboard.press('KeyR'); await page.keyboard.up('Alt'); await H.frames(page, 2);
  ok((await sentOf(page, 'key')).some(k => k.code === 'KeyR'), 'Alt+R alone is NOT a site shortcut in hid mode (goes to the phone)');
  const rot0 = await page.evaluate(() => window.__rp.S.rot);
  await page.keyboard.down('Control'); await page.keyboard.down('Alt'); await page.keyboard.press('KeyR'); await page.keyboard.up('Alt'); await page.keyboard.up('Control'); await H.frames(page, 2);
  ok(await page.evaluate(() => window.__rp.S.rot) !== rot0, 'Ctrl+Alt+R is the site rotate shortcut in hid mode');
  // release everything on blur
  await page.evaluate(() => { window.__log.length = 0; });
  await page.keyboard.down('KeyG'); await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await H.frames(page, 2);
  keys = await sentOf(page, 'key');
  ok(keys.some(k => k.code === 'KeyG' && k.a === 'up') && await page.evaluate(() => window.__rp.S.pressed.size === 0), 'blur releases held keys');
  // persisted per session / device
  ok(await page.evaluate(() => Object.keys(localStorage).some(k => /hid/.test(k))), 'hid choice is persisted in localStorage');
  // switching back to touch releases and sends mode touch
  await page.evaluate(() => { window.__log.length = 0; document.getElementById('bHid').click(); });
  inp = await sentOf(page, 'hid'); ok(inp.length === 1 && inp[0].on === false, 'toggling off sends {t:hid,on:false}');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'hid', on: false, ok: true }));
  ok(await page.evaluate(() => !window.__rp.S.hid), 'back to touch input');

  /* ---- reverts: ok:false, and no reply (one retry, then revert within ~2 s) ---- */
  await page.evaluate(() => { window.__log.length = 0; document.getElementById('bHid').click(); window.__rp.onPhoneMsg({ t: 'hid', on: true, ok: false, err: 'Enable the keyboard service', backend: null }); });
  ok(await page.evaluate(() => !window.__rp.S.hid && !window.__rp.S.hidWant && !document.getElementById('bHid').classList.contains('on')), 'ok:false reverts the toggle and shows the error');
  ok(await page.evaluate(() => /keyboard service/i.test(document.getElementById('toast').textContent)), 'the phone error text is shown');
  await page.evaluate(() => { window.__log.length = 0; document.getElementById('bHid').click(); });
  ok(await page.evaluate(() => { const b = document.getElementById('bHid'); return b.disabled && /Setting up/.test(b.title) && /Setting up/.test(b.getAttribute('aria-label')); }), 'hid button shows Setting up… while waiting');
  const t0 = Date.now(); await H.wait(2500); inp = await sentOf(page, 'hid');
  ok(inp.length === 1 && inp[0].on === true, 'no reply: a single attempt, no early retry (' + inp.length + ' sends)');
  ok(await page.evaluate(() => document.getElementById('bHid').disabled && window.__rp.S.hidWant && !window.__rp.S.hid), 'still waiting after 2.5 s (12 s timeout)');
  await H.wait(10500);
  ok(await page.evaluate(() => !window.__rp.S.hid && !window.__rp.S.hidWant && !document.getElementById('bHid').classList.contains('on') && !document.getElementById('bHid').disabled) && Date.now() - t0 > 11000 && Date.now() - t0 < 16000, 'still no reply: reverted after about 12 s with an error');
  ok(await page.evaluate(() => /No reply/i.test(document.getElementById('toast').textContent)), 'error toast shown');

  /* ---- other toggles: audio / blackout / root / display retry once then show an error ---- */
  await page.evaluate(() => { window.__log.length = 0; window.__rp.S.audioAvailable = true; window.__rp.setAudio(true); });
  await H.wait(1700); let au = await sentOf(page, 'audio'); ok(au.length === 2, 'audio toggle: resent once without reply (' + au.length + ')');
  await H.wait(1600); ok(await page.evaluate(() => /did not confirm the sound/i.test(document.getElementById('toast').textContent)), 'audio toggle: error shown after the retry');
  await page.evaluate(() => { window.__log.length = 0; window.__rp.toggleBlackout(); });
  await H.wait(1700); let bl = await sentOf(page, 'blackout'); ok(bl.length === 2, 'blackout toggle: resent once without reply (' + bl.length + ')');
  await H.wait(1600); ok(await page.evaluate(() => !window.__rp.S.blackout && /did not confirm blackout/i.test(document.getElementById('toast').textContent)), 'blackout toggle: reverted with an error after the retry');
  await page.evaluate(() => { window.__log.length = 0; window.__rp.toggleBlackout(); window.__rp.onPhoneMsg({ t: 'blackout', on: true }); });
  await H.wait(1800); bl = await sentOf(page, 'blackout'); ok(bl.length === 1 && await page.evaluate(() => window.__rp.S.blackout), 'blackout: a reply cancels the retry');
  await page.evaluate(() => { window.__rp.onPhoneMsg({ t: 'blackout', on: false }); window.__rp.setDesktopCaps({ desktop: true }); window.__log.length = 0; window.__rp.toggleDesktop(); });
  await H.wait(2300); const dp = await sentOf(page, 'display'); ok(dp.length === 2, 'display toggle: resent once without reply (' + dp.length + ')');
  await H.wait(2300); ok(await page.evaluate(() => !window.__rp.S.desktop && !window.__rp.S.desktopPending), 'display toggle: settled back after no reply');
  ok(await page.evaluate(() => window.__rp.DIAG.log.some(l => /noack|retry/.test(l.kind || l))), 'retries and failures are in the diagnostics log');
  await page.evaluate(() => {
    window.__rp.setRootCaps({ root: true, rootOpts: [{ id: 'hid', label: 'Real keyboard & mouse', on: false }, { id: 'perf', label: 'Performance governor', on: false }] });
    window.__log.length = 0;
    window.__rp.rootSet('hid', true);
    window.__rp.rootSet('perf', true);
  });
  ok(await page.evaluate(() => /Setting up/.test(document.getElementById('rootList').textContent)), 'hid root option shows Setting up…');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'root', id: 'hid', on: true, ok: true, pending: true, backend: 'starting' }));
  ok(await page.evaluate(() => { const o = window.__rp.S.rootOpts.find(x => x.id === 'hid'); return o.pending && !o.on && /Setting up/.test(document.getElementById('rootList').textContent); }), 'root pending:true keeps Setting up… and does not turn the option on');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'root', id: 'hid', on: true, ok: true, backend: 'uinput' }));
  ok(await page.evaluate(() => { const o = window.__rp.S.rootOpts.find(x => x.id === 'hid'); return !o.pending && o.on; }), 'final root reply applies the option');
  await H.wait(2500);
  const roots = await sentOf(page, 'root');
  ok(roots.filter(m => m.id === 'hid').length === 1, 'hid root option: single attempt, no early retry');
  ok(roots.filter(m => m.id === 'perf').length === 2, 'other root options still retry once');

  await H.finish(h, 'hid-e2e');
})().catch(e => { console.error('FAIL', e); process.exit(1); });

// Site 1.6.0 QoL features: settings persistence, shortcut rebinding, vw/vh on quality, launcher, screenshot, heat, auto-connect, help.
// usage: NODE_PATH=/tmp/node_modules node qol-e2e.js
'use strict';
const H = require('./_harness'); const { ok } = H;
const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
(async () => {
  /* ---- 1. Settings persist across reloads; defaults = old behavior ---- */
  const h = await H.launch('?debug');
  const page = h.page;
  let st = await page.evaluate(() => ({ p: JSON.parse(JSON.stringify(window.__rp.prefs)), theme: document.documentElement.dataset.theme, dead: window.__rp.deadStick(0.1, 0).x }));
  ok(st.p.theme === 'dark' && st.p.lookSens === 1 && st.p.joyDead === 0.15 && st.p.ctlOpacity === 1 && st.p.autoConnect === false && st.p.keys.rotate === 'KeyR' && st.theme === 'dark', 'defaults match 1.5.x behavior: ' + JSON.stringify(st.p));
  await page.click('#btnPrefs');
  ok(await page.evaluate(() => document.getElementById('prefs').open), 'Settings button opens the Settings panel');
  await page.click('#pTheme button[data-v="light"]');
  await page.evaluate(() => { const r = document.getElementById('pCtlOp'); r.value = '0.5'; r.dispatchEvent(new Event('input', { bubbles: true })); const s = document.getElementById('pJoyDead'); s.value = '0.3'; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('#pAccent button[data-v="#3fcf8e"]');
  await page.click('#pAuto');
  st = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, op: document.documentElement.style.getPropertyValue('--ctl-op'), ac: document.documentElement.style.getPropertyValue('--ac'), stored: JSON.parse(localStorage.getItem('rp.prefs')), dead: window.__rp.deadStick(0.25, 0).x, out: document.getElementById('pCtlOpV').textContent }));
  ok(st.theme === 'light' && st.op === '0.5' && st.ac === '#3fcf8e' && st.out === '50%', 'theme, opacity and accent apply live: ' + JSON.stringify({ theme: st.theme, op: st.op, ac: st.ac, out: st.out }));
  ok(st.stored.theme === 'light' && st.stored.ctlOpacity === 0.5 && st.stored.joyDead === 0.3 && st.stored.autoConnect === true && st.stored.accent === '#3fcf8e', 'settings are saved to localStorage: ' + JSON.stringify(st.stored));
  ok(st.dead === 0, 'joystick dead zone 30% zeroes a 25% deflection');
  await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('rp.prefs')); p.autoConnect = false; localStorage.setItem('rp.prefs', JSON.stringify(p)); });
  await page.reload({ waitUntil: 'networkidle0' });
  st = await page.evaluate(() => ({ p: window.__rp.prefs, theme: document.documentElement.dataset.theme, op: document.documentElement.style.getPropertyValue('--ctl-op') }));
  ok(st.p.theme === 'light' && st.p.ctlOpacity === 0.5 && st.p.joyDead === 0.3 && st.theme === 'light' && st.op === '0.5', 'settings survive a reload');
  await page.evaluate(() => { localStorage.setItem('rp.prefs', JSON.stringify({ theme: 'neon', lookSens: 99, joyDead: 'x', keys: { rotate: 'KeyB', blackout: 'KeyB' }, accent: 'red' })); });
  await page.reload({ waitUntil: 'networkidle0' });
  st = await page.evaluate(() => window.__rp.prefs);
  ok(st.theme === 'dark' && st.lookSens === 4 && st.joyDead === 0.15 && st.keys.rotate === 'KeyR' && st.keys.blackout === 'KeyB' && st.accent === '', 'invalid stored settings fall back safely: ' + JSON.stringify(st));
  await page.evaluate(() => localStorage.removeItem('rp.prefs'));
  await page.reload({ waitUntil: 'networkidle0' });

  /* ---- 2. Help sheet ---- */
  await page.keyboard.down('ShiftLeft'); await page.keyboard.press('Slash'); await page.keyboard.up('ShiftLeft');
  st = await page.evaluate(() => ({ open: document.getElementById('help').open, t: document.getElementById('helpBody').textContent }));
  ok(st.open && /Rotate view/.test(st.t) && /Alt\+R/.test(st.t) && /Mouse look/.test(st.t), '? on the home screen opens the cheat sheet with the current keys');
  await page.keyboard.press('Escape');
  ok(!(await page.evaluate(() => document.getElementById('help').open)), 'Esc closes the cheat sheet');

  /* ---- 3. Shortcut rebinding with conflict detection ---- */
  await page.click('#btnPrefs');
  await page.click('#pKeys button[data-act="rotate"]');
  await page.keyboard.press('KeyT');
  st = await page.evaluate(() => ({ k: window.__rp.prefs.keys.rotate, stored: JSON.parse(localStorage.getItem('rp.prefs')).keys.rotate, btn: document.querySelector('#pKeys button[data-act="rotate"]').textContent }));
  ok(st.k === 'KeyT' && st.stored === 'KeyT' && st.btn === 'Alt+T', 'rotate rebinds to Alt+T and is saved: ' + JSON.stringify(st));
  await page.click('#pKeys button[data-act="blackout"]');
  await page.keyboard.press('KeyT');
  st = await page.evaluate(() => ({ k: window.__rp.prefs.keys.blackout, msg: document.getElementById('pKeyMsg').textContent, err: document.getElementById('pKeyMsg').classList.contains('err') }));
  ok(st.k === 'KeyB' && st.err && /already used by Rotate view/.test(st.msg), 'binding a used key is refused with a conflict message: ' + st.msg);
  await page.click('#pKeys button[data-act="pip"]');
  await page.keyboard.press('Escape');
  ok(await page.evaluate(() => window.__rp.prefs.keys.pip === 'KeyP' && document.getElementById('prefs').open), 'Esc cancels a rebind without closing Settings');
  ok((await page.evaluate(() => window.__rp.setShortcut('mute', 'Slash'))).ok === false, 'Slash (help key) cannot be bound');
  await page.evaluate(() => document.getElementById('prefs').close());
  await H.fakeSession(page, { profile: 'desktop', preset: null });
  await page.evaluate(() => { window.__rp.S.rot = 0; window.__rp.applyRotation(); });
  await page.keyboard.down('AltLeft'); await page.keyboard.press('KeyT'); await page.keyboard.up('AltLeft');
  st = await page.evaluate(() => ({ rot: window.__rp.S.rot, title: document.getElementById('bRot').title, kbd: document.querySelector('kbd[data-k="R"]').textContent }));
  ok(st.rot === 90 && /Alt\+T/.test(st.title) && st.kbd === 'Alt+T', 'Alt+T rotates after rebinding; menu hints follow: ' + JSON.stringify(st));
  await page.keyboard.down('AltLeft'); await page.keyboard.press('KeyR'); await page.keyboard.up('AltLeft');
  ok(await page.evaluate(() => window.__rp.S.rot) === 90, 'old Alt+R no longer rotates');
  await page.evaluate(() => window.__rp.resetShortcuts());
  ok(await page.evaluate(() => window.__rp.prefs.keys.rotate === 'KeyR' && !!window.__rp.SITE_SHORTCUTS.KeyR && !window.__rp.SITE_SHORTCUTS.KeyT), 'Reset shortcuts restores the defaults');
  await page.keyboard.down('AltLeft'); await page.keyboard.press('Slash'); await page.keyboard.up('AltLeft');
  ok(await page.evaluate(() => document.getElementById('help').open), 'Alt+/ opens the cheat sheet during a session');
  await page.keyboard.press('Escape');

  /* ---- 4. vw/vh on quality, resent on resize ---- */
  await H.take(page);
  await page.evaluate(() => { document.getElementById('bQuality').value = 'auto'; window.__rp.sendQuality(); });
  let q = (await H.take(page, 'quality')).pop();
  ok(q && q.vw === 1280 && q.vh === 800, 'quality carries vw/vh of the window: ' + JSON.stringify(q && { vw: q.vw, vh: q.vh }));
  await page.setViewport({ width: 1000, height: 800 });
  await H.wait(1100);
  q = (await H.take(page, 'quality')).pop();
  ok(q && q.vw === 1000 && q.vh === 800 && q.auto === true, 'a resize that changes the shape resends quality with the new vw/vh: ' + JSON.stringify(q && { vw: q.vw, vh: q.vh }));
  await page.setViewport({ width: 1004, height: 802 });
  await H.wait(1000);
  ok(!(await H.take(page, 'quality')).length, 'a tiny resize (<2% aspect) does not resend');
  await page.setViewport({ width: 1280, height: 800 });
  await H.wait(900); await H.take(page);

  /* ---- 5. Launcher, accent from phone, heat (capability-gated) ---- */
  st = await page.evaluate(() => ({ apps: document.getElementById('bApps').hidden, heat: document.getElementById('bHeatRow').hidden }));
  ok(st.apps && st.heat, 'without caps: no Apps button, no heat selector');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'hello', name: 'S26', w: 1080, h: 2340, caps: { apps: true, launch: true, fg: true, accent: '#ff3366' } }));
  ok(!(await page.evaluate(() => document.getElementById('bApps').hidden)), 'caps.apps+launch shows the Apps button');
  await H.take(page);
  await page.click('#bApps');
  let sent = await H.take(page);
  ok(sent.some(m => m.t === 'apps' && m.icons === true && m.ch === 'input'), 'opening the launcher asks {t:apps, icons:true}: ' + JSON.stringify(sent));
  ok(/Loading/.test(await page.evaluate(() => document.getElementById('appsGrid').textContent)), 'launcher shows Loading… until the list arrives');
  await page.evaluate(png => {
    window.__rp.onPhoneMsg({ t: 'apps', list: [{ pkg: 'com.roblox.client', label: 'Roblox', icon: png, game: true }, { pkg: 'com.mojang.minecraftpe', label: 'Minecraft', game: true }], page: 0, pages: 2, done: false, total: 3 });
    window.__rp.onPhoneMsg({ t: 'apps', list: [{ pkg: 'com.android.chrome', label: 'Chrome', icon: png, game: false }, { pkg: 'com.roblox.client', label: 'Roblox dup' }], page: 1, pages: 2, done: true, total: 3 });
    window.__rp.onPhoneMsg({ t: 'fg', pkg: 'com.android.chrome', label: 'Chrome', game: false });
  }, PNG1);
  st = await page.evaluate(() => [...document.querySelectorAll('#appsGrid button')].map(b => ({ pkg: b.dataset.pkg, img: !!b.querySelector('img'), fg: b.classList.contains('fg'), t: b.textContent })));
  ok(st.length === 3 && st[0].pkg === 'com.roblox.client' && st[0].img && !st[1].img && st[2].fg, 'pages are concatenated (deduped), icons shown, foreground app highlighted: ' + JSON.stringify(st));
  await page.type('#appsSearch', 'mine');
  st = await page.evaluate(() => [...document.querySelectorAll('#appsGrid button')].map(b => b.dataset.pkg));
  ok(st.length === 1 && st[0] === 'com.mojang.minecraftpe', 'search filters the grid: ' + JSON.stringify(st));
  ok(!(await H.take(page, 'key')).length, 'typing in the launcher search does not send keys to the phone');
  await page.click('#appsGrid button');
  sent = await H.take(page, 'launch');
  ok(sent.length === 1 && sent[0].pkg === 'com.mojang.minecraftpe' && await page.evaluate(() => document.getElementById('appsPanel').hidden), 'tapping an app sends {t:launch, pkg} and closes the launcher');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'launch', pkg: 'com.mojang.minecraftpe', ok: false, err: 'blocked' }));
  ok(/Could not open Minecraft: blocked/.test(await page.evaluate(() => document.getElementById('toast').textContent)), 'a failed launch shows a toast');
  await page.evaluate(() => window.__rp.openPrefs());
  st = await page.evaluate(() => !!document.querySelector('#pAccent button[data-v="phone"]'));
  ok(st, 'caps.accent offers "Match phone" in Settings');
  await page.click('#pAccent button[data-v="phone"]');
  ok(await page.evaluate(() => document.documentElement.style.getPropertyValue('--ac')) === '#ff3366', 'Match phone uses the phone accent');
  await page.evaluate(() => { window.__rp.setPref('accent', ''); document.getElementById('prefs').close(); });
  // temperature on the badge, heat selector hidden until the phone lists modes
  await page.evaluate(() => { window.__rp.setBadge(true); window.__rp.onPhoneMsg({ t: 'stats', fps: 60, tempC: 41.2 }); });
  ok(/41°C/.test(await page.evaluate(() => document.getElementById('perfBadge').textContent)), 'badge shows the phone temperature');
  ok(await page.evaluate(() => document.getElementById('bHeatRow').hidden), 'heat selector stays hidden without caps.heat');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'hello', name: 'S26', w: 1080, h: 2340, caps: { apps: true, launch: true, heat: { modes: ['cool', 'balanced', 'perf'], mode: 'balanced', steps: 4 } } }));
  st = await page.evaluate(() => ({ hidden: document.getElementById('bHeatRow').hidden, v: document.getElementById('bHeat').value, n: document.getElementById('bHeat').options.length }));
  ok(!st.hidden && st.v === 'balanced' && st.n === 3, 'caps.heat shows the heat selector with the current mode: ' + JSON.stringify(st));
  await H.take(page);
  await page.evaluate(() => { const s = document.getElementById('bHeat'); s.value = 'cool'; s.dispatchEvent(new Event('change')); });
  ok((await H.take(page, 'heat')).some(m => m.mode === 'cool'), 'changing heat mode sends {t:heat, mode}');
  ok(await page.evaluate(() => document.getElementById('bHeat').options[2].textContent) === 'Performance', 'perf mode is labelled Performance');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'heat', type: 'heat', mode: 'cool', step: 0, ok: true }));
  ok(await page.evaluate(() => document.getElementById('bHeat').value) === 'cool', 'heat reply syncs the selector');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'heat', type: 'heat', event: 'step', from: 0, step: 2, reason: 'temp 41.5', eff: { fps: 60, kbps: 7200, res: 1080 } }));
  ok(/heat step 2/.test(await page.evaluate(() => document.getElementById('toast').textContent)), 'a heat step-up shows a toast');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'stats', fps: 60, tempC: 42, heat: { mode: 'balanced', step: 2, maxStep: 4, state: 2, stateName: 'moderate', headroom: 0.9, tempC: 42.4, eff: { fps: 60, kbps: 7200, res: 1080 }, reason: 'temp 42' }, power: { plugged: true, charging: false, currentMa: 40, bypass: 'on' } }));
  st = await page.evaluate(() => ({ badge: document.getElementById('perfBadge').textContent, heat: document.getElementById('bHeat').value, pw: document.getElementById('oPower').textContent, pwHidden: document.getElementById('oPowerRow').hidden, hs: document.getElementById('oHeatStep').textContent }));
  ok(/42°C heat 2/.test(st.badge) && /bypass/.test(st.badge) && st.heat === 'balanced', 'badge shows temperature, heat step and bypass from stats.heat/power: ' + st.badge);
  ok(!st.pwHidden && st.pw === 'plugged in · bypass on · 40 mA' && /balanced · step 2\/4 · moderate · 1080p 60 fps 7\.2 Mbps/.test(st.hs), 'overlay shows power and heat readouts: ' + JSON.stringify({ pw: st.pw, hs: st.hs }));
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'hello', name: 'S26', w: 1080, h: 2340, caps: {} }));
  ok(await page.evaluate(() => document.getElementById('bApps').hidden && document.getElementById('bHeatRow').hidden), 'a hello without the caps hides launcher and heat again');

  /* ---- 5b. Per-game profiles (§15.3), bypass root option (§15.2), manual quality (§15.5) ---- */
  ok(await page.evaluate(() => document.getElementById('bProfiles').hidden), 'no caps.profiles: Game profiles hidden');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'hello', name: 'S26', w: 1080, h: 2340, caps: { profiles: true, root: true, rootOpts: [{ id: 'bypass', label: 'Bypass charging while plugged in', on: false }], bypass: { supported: null, method: null }, heat: { modes: ['cool', 'balanced', 'perf'], mode: 'balanced' } } }));
  ok(!(await page.evaluate(() => document.getElementById('bProfiles').hidden)), 'caps.profiles shows Game profiles');
  ok(await page.evaluate(() => [...document.querySelectorAll('#rootList label')].some(l => /Bypass charging/.test(l.textContent))), 'bypass shows up in the Root options list');
  await H.take(page);
  await page.evaluate(() => { const i = [...document.querySelectorAll('#rootList input')].find(x => x.dataset.id === 'bypass'); i.click(); });
  ok((await H.take(page, 'root')).some(m => m.id === 'bypass' && m.on === true), 'toggling bypass sends {t:root, id:bypass, on:true}');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'root', type: 'root', id: 'bypass', on: true, ok: true, verified: false, plugged: false }));
  ok(/armed: plug in/.test(await page.evaluate(() => document.getElementById('toast').textContent)), 'bypass armed (not plugged) explains itself');
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'fg', type: 'fg', pkg: 'com.roblox.client', label: 'Roblox', game: true, profile: true }));
  await page.evaluate(() => window.__rp.openProfiles());
  sent = await H.take(page, 'profiles');
  ok(sent.length === 1 && sent[0].op === 'list', 'opening Game profiles asks {t:profiles, op:list}');
  ok(/Loading/.test(await page.evaluate(() => document.getElementById('profList').textContent)), 'profiles show Loading… until the list arrives');
  const items = [{ pkg: 'com.roblox.client', label: 'Roblox', game: true, updated: 1, auto: true, hasKeymap: true, quality: { res: 720, fps: 60, maxKbps: 8000 }, heat: 'cool' }, { pkg: 'com.supercell.brawlstars', label: 'Brawl Stars', game: true, updated: 2, auto: false, hasKeymap: false, quality: { fps: 120 } }];
  await page.evaluate(it => window.__rp.onProfilesMsg({ t: 'profiles', type: 'profiles', op: 'list', fg: 'com.roblox.client', items: it }), items);
  st = await page.evaluate(() => [...document.querySelectorAll('#profList .prof-item')].map(r => ({ pkg: r.dataset.pkg, fg: r.classList.contains('fg'), sum: r.querySelector('.prof-sum').textContent, auto: r.querySelector('.prof-auto').checked })));
  ok(st.length === 2 && st[0].fg && /720p · 60 fps · 8 Mbps/.test(st[0].sum) && /heat cool/.test(st[0].sum) && /key layout/.test(st[0].sum) && st[0].auto && !st[1].auto, 'profile list renders summaries, auto flags and the foreground app: ' + JSON.stringify(st));
  await page.evaluate(() => document.querySelector('#profList .prof-item[data-pkg="com.supercell.brawlstars"] .prof-auto').click());
  sent = await H.take(page, 'profiles');
  ok(sent.length === 1 && sent[0].op === 'set' && sent[0].pkg === 'com.supercell.brawlstars' && sent[0].profile.auto === true && Object.keys(sent[0].profile).length === 1, 'Auto toggle sends a merge set with only auto: ' + JSON.stringify(sent));
  await page.evaluate(() => document.querySelector('#profList .prof-item[data-pkg="com.roblox.client"] .prof-editbtn').click());
  await page.evaluate(() => { const r = document.querySelector('#profList .prof-item[data-pkg="com.roblox.client"]'); const set = (c, v) => { const e = r.querySelector(c); e.value = v; e.dispatchEvent(new Event('change')); }; set('.pe-res', '1080'); set('.pe-fps', ''); set('.pe-heat', ''); r.querySelector('.pe-rmkeymap').checked = true; r.querySelector('.pe-save').click(); });
  sent = await H.take(page, 'profiles');
  const pf = sent[0] && sent[0].profile;
  ok(sent.length === 1 && sent[0].op === 'set' && pf.quality.res === 1080 && pf.quality.fps === undefined && pf.quality.maxKbps === 8000 && pf.heat === null && pf.keymap === null, 'Edit → Save sends quality, heat:null and keymap:null (null deletes): ' + JSON.stringify(sent));
  await page.evaluate(() => window.__rp.onProfilesMsg({ t: 'profiles', type: 'profiles', op: 'set', pkg: 'com.roblox.client', ok: true, profile: { label: 'Roblox' } }));
  ok((await H.take(page, 'profiles')).some(m => m.op === 'list') && /Saved profile for Roblox/.test(await page.evaluate(() => document.getElementById('toast').textContent)), 'a set reply toasts and re-lists');
  await page.evaluate(() => { const r = document.querySelector('#profList .prof-item[data-pkg="com.supercell.brawlstars"] .prof-del'); r.click(); });
  ok(!(await H.take(page, 'profiles')).length, 'first Delete click only asks to confirm');
  await page.evaluate(() => document.querySelector('#profList .prof-item[data-pkg="com.supercell.brawlstars"] .prof-del').click());
  sent = await H.take(page, 'profiles');
  ok(sent.length === 1 && sent[0].op === 'delete' && sent[0].pkg === 'com.supercell.brawlstars', 'Confirm delete sends {op:delete, pkg}');
  await page.evaluate(() => document.getElementById('profSave').click());
  sent = await H.take(page, 'profiles');
  ok(sent.length === 1 && sent[0].op === 'save' && sent[0].pkg === 'com.roblox.client', 'Save current game sends {op:save, pkg:<fg>}');
  await page.evaluate(() => window.__rp.onProfilesMsg({ t: 'profiles', type: 'profiles', op: 'changed', pkg: '*' }));
  ok((await H.take(page, 'profiles')).some(m => m.op === 'list'), 'a phone-side change re-lists while the panel is open');
  // applied event loads the keymap into the key mapper; cleared restores the previous layout
  const before = await page.evaluate(() => window.__rp.maps.active);
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'profile', type: 'profile', event: 'applied', pkg: 'com.roblox.client', label: 'Roblox', profile: { pkg: 'com.roblox.client', auto: true, keymap: { controls: [{ type: 'tap', code: 'KeyQ', label: 'Q', x: 0.8, y: 0.8, s: 0.06 }] } }, skipped: ['quality'] }));
  st = await page.evaluate(() => ({ active: window.__rp.maps.active, n: window.__rp.layout.controls.length, code: window.__rp.layout.controls[0] && window.__rp.layout.controls[0].code, toast: document.getElementById('toast').textContent }));
  ok(st.active === 'Game: Roblox' && st.n === 1 && st.code === 'KeyQ' && /site quality kept/.test(st.toast), 'profile applied loads its keymap into the key mapper: ' + JSON.stringify(st));
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'profile', type: 'profile', event: 'cleared', pkg: 'com.roblox.client' }));
  st = await page.evaluate(() => ({ active: window.__rp.maps.active, gone: !window.__rp.maps.list['Game: Roblox'] }));
  ok(st.active === before && st.gone, 'profile cleared restores the previous layout: ' + JSON.stringify(st));
  await page.evaluate(() => { document.getElementById('profPanel').hidden = true; });
  // manual quality sliders
  await page.evaluate(() => { const q = document.getElementById('bQuality'); q.value = 'manual'; q.dispatchEvent(new Event('change')); });
  ok(!(await page.evaluate(() => document.getElementById('manualQ').hidden)), 'Quality → Manual shows the sliders');
  await H.take(page);
  await page.evaluate(() => { const set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input')); }; set('mqRes', '1'); set('mqFps', '90'); set('mqKbps', '25'); });
  await H.wait(450);
  q = (await H.take(page, 'quality')).pop();
  ok(q && q.res === 720 && q.width === 720 && q.fps === 90 && q.maxKbps === 25000 && q.bitrate === 25000000 && q.preset === undefined && q.auto === undefined, 'manual sliders send res/fps/bitrate (bps) without a preset: ' + JSON.stringify(q));
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('rp.manualQ')).mbps === 25 && document.getElementById('mqResV').textContent === '720p'), 'manual values persist and show their labels');
  await page.evaluate(() => { const q = document.getElementById('bQuality'); q.value = 'auto'; q.dispatchEvent(new Event('change')); });
  ok(await page.evaluate(() => document.getElementById('manualQ').hidden), 'leaving Manual hides the sliders');
  await H.take(page);

  /* ---- 6. Screenshot: grabs a video frame as PNG ---- */
  const shot = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d');
    const paint = () => { g.fillStyle = '#e33'; g.fillRect(0, 0, 320, 180); g.fillStyle = '#3e3'; g.fillRect(0, 0, 160, 90); };
    paint(); const iv = setInterval(paint, 30);
    const v = document.getElementById('video'); v.srcObject = c.captureStream(30); await v.play().catch(() => {});
    for (let i = 0; i < 100 && !v.videoWidth; i++) await new Promise(r => setTimeout(r, 50));
    let got = null; const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { got = { href: this.href, name: this.download }; };
    document.getElementById('bSnap').click();
    for (let i = 0; i < 60 && !got; i++) await new Promise(r => setTimeout(r, 50));
    HTMLAnchorElement.prototype.click = orig; clearInterval(iv);
    if (!got) return { got: null, w: v.videoWidth };
    const buf = new Uint8Array(await (await fetch(got.href)).arrayBuffer());
    const bmp = await createImageBitmap(new Blob([buf], { type: 'image/png' }));
    v.srcObject = null;
    return { name: got.name, sig: Array.from(buf.slice(0, 4)), size: buf.length, w: bmp.width, h: bmp.height };
  });
  ok(shot && shot.sig && shot.sig.join() === '137,80,78,71' && shot.w === 320 && shot.h === 180 && /^remoteplay-\d+\.png$/.test(shot.name), 'screenshot button downloads the current frame as PNG: ' + JSON.stringify(shot));

  /* ---- 7. Auto-connect to the last phone (off by default) ---- */
  const devs = [{ kind: 'rtc', code: '111111', name: 'Old phone', ts: 1, last: 1000 }, { kind: 'rtc', code: '246802', name: 'S26', ts: 2, last: 5000 }];
  const h2 = await H.launch('?debug', undefined, { beforeLoad: p => p.evaluateOnNewDocument(d => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('rp.devices', JSON.stringify(d)); localStorage.setItem('rp.prefs', JSON.stringify({ autoConnect: true })); } }, devs) });
  await H.wait(900);
  st = await h2.page.evaluate(() => ({ code: window.__rp.S.code, mode: window.__rp.S.mode }));
  ok(st.code === '246802' && st.mode === 'rtc', 'auto-connect starts the most recently used phone: ' + JSON.stringify(st));
  await h2.close();
  const h3 = await H.launch('?debug', undefined, { beforeLoad: p => p.evaluateOnNewDocument(d => { localStorage.setItem('rp.devices', JSON.stringify(d)); localStorage.removeItem('rp.prefs'); }, devs) });
  await H.wait(900);
  ok(!(await h3.page.evaluate(() => window.__rp.S.mode)), 'auto-connect is off by default');
  await h3.close();
  await H.finish(h, 'qol-e2e');
})().catch(e => { console.error('FAIL', e); process.exit(1); });

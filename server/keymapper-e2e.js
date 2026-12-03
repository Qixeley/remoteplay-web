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
    return rp.layout.controls.map(c => ({ type: c.type, id: c.id, x: c.x, y: c.y, r: c.r, floating: !!c.floating, ax: c.ax, ay: c.ay, x0: c.x0, x1: c.x1 }));
  });
  const joy = info.find(c => c.type === 'joy'), look = info.find(c => c.type === 'look');
  const take = () => page.evaluate(() => window.__log.splice(0).filter(m => m.t === 'touch'));
  const frames = n => page.evaluate(n => new Promise(r => { let i = 0; const f = () => ++i >= n ? r() : requestAnimationFrame(f); f(); }), n);
  const idx = info.indexOf(joy), lidx = info.indexOf(look), tidx = info.findIndex(c => c.type === 'tap');
  const JID = 100 + idx, TID = 100 + tidx, LID = 200 + lidx;

  // W held → down at centre, then a ramped move (first move on reliable input), then full offset
  await page.keyboard.down('KeyW'); await frames(2);
  let m = await take(); let jm = m.filter(x => x.id === JID);
  ok(jm[0] && jm[0].a === 'down' && Math.abs(jm[0].x - joy.x) < 1e-3 && Math.abs(jm[0].y - joy.y) < 1e-3, 'W: joystick down at centre');
  ok(jm[0].ch === 'input', 'joystick down uses reliable channel');
  const firstMv = jm.find(x => x.a === 'move');
  ok(firstMv && firstMv.ch === 'input', 'first move after down is on reliable input: ' + JSON.stringify(firstMv));
  ok(firstMv && firstMv.y < joy.y - 0.005 && firstMv.y > joy.y - (joy.r || 0.11) + 0.005,
    'first move is ramped, not the full offset: y=' + (firstMv && firstMv.y) + ' centre=' + joy.y);
  await frames(8); m = await take(); jm = m.filter(x => x.id === JID);
  ok(jm.length >= 1 && jm.every(x => x.a === 'move'), 'W: further ramped moves: ' + jm.length);
  ok(jm[jm.length - 1].y < joy.y - 0.05 && Math.abs(jm[jm.length - 1].x - joy.x) < 1e-3, 'W: finger moved up (negative y), x unchanged');
  ok(jm.every(x => x.ch === 'fast'), 'later joystick moves use input-fast');
  const fullY = jm[jm.length - 1].y;
  await new Promise(r => setTimeout(r, 180)); await frames(2);
  m = await take(); const keep = m.filter(x => x.id === JID && x.a === 'move');
  ok(keep.length >= 2, 'continuous re-send while held (~50ms): ' + keep.length);
  ok(keep.every(x => Math.abs(x.y - fullY) < 0.02), 'keep-alives stay at the target offset');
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

  // GTA 5 preset: floating joystick + mapped buttons + camera anchor
  const gta = await page.evaluate(() => {
    const rp = window.__rp;
    const raw = rp.PRESETS['GTA 5']();
    const p = rp.sanitizeProfile(raw);
    rp.maps.list['GTA 5'] = p;
    rp.useProfile('GTA 5');
    const cs = rp.layout.controls;
    const by = (t, lab) => cs.find(c => c.type === t && c.label === lab);
    return {
      names: Object.keys(rp.PRESETS),
      joy: by('joy', 'Move'),
      look: cs.find(c => c.type === 'look'),
      aim: by('mouse', 'Aim'),
      attack: by('mouse', 'Attack'),
      sprint: by('tap', 'Sprint'),
      reload: by('tap', 'Reload'),
      weapons: by('tap', 'Weapons'),
      crouch: by('tap', 'Crouch'),
      view: by('tap', 'View'),
      pause: by('tap', 'Pause'),
      phone: by('tap', 'Phone'),
      enter: by('tap', 'Enter'),
    };
  });
  const near = (a, b, e = 0.002) => Math.abs(a - b) <= e;
  ok(gta.names.includes('GTA 5'), 'GTA 5 is in the preset picker');
  ok(gta.joy && gta.joy.floating && near(gta.joy.x, 0.25) && near(gta.joy.y, 0.72) && near(gta.joy.r, 0.09),
    'GTA floating joystick at 0.25,0.72 r=0.09: ' + JSON.stringify(gta.joy));
  ok(gta.look && near(gta.look.ax, 0.60) && near(gta.look.ay, 0.45), 'GTA camera anchor ~0.60,0.45: ' + JSON.stringify(gta.look));
  ok(gta.aim && gta.aim.button === 2 && near(gta.aim.x, 0.172) && near(gta.aim.y, 0.444), 'GTA right-click aim');
  ok(gta.attack && gta.attack.button === 0 && near(gta.attack.x, 0.722) && near(gta.attack.y, 0.867), 'GTA left-click attack');
  ok(gta.sprint && gta.sprint.codes && gta.sprint.codes.includes('Space') && gta.sprint.codes.includes('ShiftLeft') && near(gta.sprint.x, 0.826) && near(gta.sprint.y, 0.863), 'GTA Sprint on Space+Shift');
  ok(gta.reload && gta.reload.code === 'KeyR' && near(gta.reload.x, 0.053) && near(gta.reload.y, 0.296), 'GTA Reload R');
  ok(gta.weapons && gta.weapons.code === 'KeyQ' && near(gta.weapons.x, 0.053) && near(gta.weapons.y, 0.448), 'GTA Weapons Q');
  ok(gta.crouch && gta.crouch.code === 'KeyC' && near(gta.crouch.x, 0.053) && near(gta.crouch.y, 0.715), 'GTA Crouch C');
  ok(gta.view && gta.view.code === 'KeyV' && near(gta.view.x, 0.442) && near(gta.view.y, 0.074), 'GTA View V');
  ok(gta.pause && gta.pause.code === 'KeyP' && near(gta.pause.x, 0.5) && near(gta.pause.y, 0.074), 'GTA Pause P');
  ok(gta.phone && gta.phone.code === 'ArrowUp' && near(gta.phone.x, 0.938) && near(gta.phone.y, 0.188), 'GTA Phone Up');
  ok(gta.enter && gta.enter.code === 'KeyF' && near(gta.enter.x, 0.930) && near(gta.enter.y, 0.389), 'GTA Enter F');

  // floating GTA stick: down at centre, ramp, Shift/Space share the sprint pointer, all-keys-up
  const ginfo = await page.evaluate(() => window.__rp.layout.controls.map(c => ({ type: c.type, label: c.label, id: c.id, x: c.x, y: c.y, r: c.r, floating: !!c.floating })));
  const gj = ginfo.find(c => c.type === 'joy'), gs = ginfo.find(c => c.label === 'Sprint');
  const GJID = 100 + ginfo.indexOf(gj), GSID = 100 + ginfo.indexOf(gs);
  await page.evaluate(() => { window.__log.length = 0; });
  await page.keyboard.down('KeyW'); await frames(4);
  m = await take(); jm = m.filter(x => x.id === GJID);
  ok(jm[0] && jm[0].a === 'down' && near(jm[0].x, gj.x, 0.002) && near(jm[0].y, gj.y, 0.002), 'GTA W: down at floating centre');
  const gFirst = jm.find(x => x.a === 'move');
  ok(gFirst && gFirst.ch === 'input' && gFirst.y < gj.y && gFirst.y > gj.y - 0.16 + 0.01, 'GTA W: first move ramped on input: ' + JSON.stringify(gFirst));
  await frames(8); m = await take();
  const gfull = m.filter(x => x.id === GJID && x.a === 'move').pop();
  // r is 9% of width; at 1920x1080, ry = 0.09 * 1920/1080 = 0.16
  ok(gfull && gfull.y < gj.y - 0.08, 'GTA W: ramped to a wide-radius offset: ' + JSON.stringify(gfull));
  await page.keyboard.down('Space'); await frames(2); m = await take();
  ok(m.some(x => x.id === GSID && x.a === 'down'), 'GTA Space: sprint pointer down');
  await page.keyboard.down('ShiftLeft'); await frames(2); m = await take();
  ok(!m.some(x => x.id === GSID && x.a === 'up'), 'GTA Shift while Space held does not lift sprint');
  await page.keyboard.up('Space'); await frames(2); m = await take();
  ok(!m.some(x => x.id === GSID && x.a === 'up'), 'GTA Space up while Shift held keeps sprint down');
  await page.keyboard.up('ShiftLeft'); await frames(2); m = await take();
  ok(m.some(x => x.id === GSID && x.a === 'up'), 'GTA all sprint keys up → pointer up');
  await page.keyboard.up('KeyW'); await frames(4); m = await take();
  ok(m.some(x => x.id === GJID && x.a === 'up'), 'GTA all WASD up → joystick pointer up');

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

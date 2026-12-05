// Orientation (Auto/Portrait/Landscape) mapping + PiP button presence.
const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT: 8788 }, cwd: __dirname, stdio: 'ignore' });
const wait = ms => new Promise(r => setTimeout(r, ms));
const near = (a, b, eps = 0.04) => Math.abs(a - b) <= eps;
(async () => {
  await wait(500);
  const br = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
  const page = await br.newPage();
  const errs = []; page.on('pageerror', e => errs.push(String(e)));
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:8788/?debug', { waitUntil: 'networkidle2' });

  const home = await page.evaluate(() => {
    const seg = [...document.querySelectorAll('#orientHome button')].map(b => b.textContent.trim());
    return { seg, autoOn: document.querySelector('#orientHome [data-orient="auto"]').classList.contains('on') };
  });
  if (home.seg.join(' ') !== 'Auto Portrait Landscape' || !home.autoOn) throw new Error('home orientation control missing: ' + JSON.stringify(home));
  console.log('pairing-screen Orientation Auto/Portrait/Landscape present, Auto default OK');

  await page.evaluate(async () => {
    const { S } = __rp;
    document.getElementById('home').classList.remove('active');
    document.getElementById('session').classList.add('active');
    document.getElementById('connecting').classList.add('hide');
    document.getElementById('bar').classList.add('show');
    document.getElementById('bar').style.transform = 'none';
    document.getElementById('bar').style.opacity = '1';
    document.getElementById('overlay').hidden = true;
    S.mode = 'rtc'; S.code = '000000'; S.profile = 'desktop'; S.rot = 0; S.orient = 'auto';
    window.sent = [];
    S.dc = { readyState: 'open', send: d => sent.push(JSON.parse(d)), close() {} };
    const c = document.createElement('canvas'); c.width = 640; c.height = 360;
    c.getContext('2d').fillRect(0, 0, 640, 360);
    document.getElementById('video').srcObject = c.captureStream(15);
    await document.getElementById('video').play().catch(() => {});
  });
  await page.waitForFunction(() => document.getElementById('video').videoWidth === 640, { timeout: 8000 });
  await page.evaluate(() => { __rp.applyPhoneSize({ w: 640, h: 360, rot: 0 }); __rp.setOrient('auto', true); });

  await page.evaluate(() => __rp.setMenu(true));
  const bar = await page.evaluate(() => {
    const pip = document.getElementById('bPip');
    return {
      orient: [...document.querySelectorAll('#orientBar button')].map(b => b.textContent.trim()),
      pipLabel: (pip && pip.textContent.replace(/\s+/g, ' ').trim()) || '',
      pipTitle: pip && pip.title,
      visible: !!(pip && pip.getBoundingClientRect().width > 0 && pip.getBoundingClientRect().height > 0),
    };
  });
  if (bar.orient.join(' ') !== 'Auto Portrait Landscape') throw new Error('session orient bar missing ' + JSON.stringify(bar));
  if (!/pop out/i.test(bar.pipLabel) || !bar.visible) throw new Error('Pop out button missing/hidden ' + JSON.stringify(bar));
  console.log('session toolbar:', bar);

  async function clickAndPhone(name) {
    const r = await page.evaluate(() => {
      const box = document.getElementById('surf').getBoundingClientRect();
      return { x: box.x, y: box.y, w: box.width, h: box.height, rot: __rp.effectiveRot(), orient: __rp.S.orient, tall: box.height > box.width };
    });
    const x = r.x + r.w * 0.2, y = r.y + r.h * 0.2; // 20%,20% visual
    await page.evaluate(() => { sent.length = 0; });
    await page.mouse.move(x, y);
    await page.mouse.down(); await page.mouse.up(); await wait(40);
    const down = await page.evaluate(() => (sent.filter(m => m.t === 'touch' && m.a === 'down')[0] || null));
    const exp = await page.evaluate((vx, vy) => __rp.visToPhone(vx, vy), 0.2, 0.2);
    if (!down) throw new Error(name + ': no touch, box=' + JSON.stringify(r));
    if (!near(down.x, exp.x) || !near(down.y, exp.y)) throw new Error(name + `: got (${down.x},${down.y}) expected (${exp.x},${exp.y}) box=${JSON.stringify(r)}`);
    return { ...r, phone: [down.x, down.y], exp };
  }

  let r = await clickAndPhone('auto landscape video');
  if (r.rot !== 0 || r.tall) throw new Error('Auto should keep landscape video wide, got ' + JSON.stringify(r));
  console.log('Auto (640x360): wide, rot 0, touch OK', r.phone);

  await page.evaluate(() => __rp.setOrient('portrait', true));
  r = await clickAndPhone('portrait mode');
  if (r.rot !== 90 || !r.tall) throw new Error('Portrait should rotate landscape stream 90° and be tall, got ' + JSON.stringify(r));
  // vis 0.2,0.2 at 90° => phone x=0.2, y=0.8
  if (!near(r.phone[0], 0.2) || !near(r.phone[1], 0.8)) throw new Error('portrait mapping ' + JSON.stringify(r));
  console.log('Portrait: tall, rot 90, touch', r.phone, 'OK');

  await page.evaluate(() => __rp.setOrient('landscape', true));
  r = await clickAndPhone('landscape mode');
  if (r.rot !== 0 || r.tall) throw new Error('Landscape should not rotate a wide stream, got ' + JSON.stringify(r));
  console.log('Landscape: wide, rot 0, touch', r.phone, 'OK');

  // Portrait + manual ↻ => 180
  await page.evaluate(() => { __rp.setOrient('portrait', true); __rp.S.rot = 0; __rp.cycleRot(); });
  r = await clickAndPhone('portrait+manual');
  if (r.rot !== 180) throw new Error('Portrait + ↻ should be 180, got ' + JSON.stringify(r));
  console.log('Portrait + manual ↻ => 180, touch', r.phone, 'OK');

  // Swap the stream to portrait 360x640, Auto should be tall with rot 0; Landscape should rotate 90
  await page.evaluate(async () => {
    __rp.S.rot = 0;
    const c = document.createElement('canvas'); c.width = 360; c.height = 640;
    c.getContext('2d').fillRect(0, 0, 360, 640);
    document.getElementById('video').srcObject = c.captureStream(15);
    await document.getElementById('video').play().catch(() => {});
    __rp.applyPhoneSize({ w: 360, h: 640, rot: 0 });
    __rp.setOrient('auto', true);
  });
  await page.waitForFunction(() => document.getElementById('video').videoWidth === 360, { timeout: 8000 });
  r = await clickAndPhone('auto portrait video');
  if (r.rot !== 0 || !r.tall) throw new Error('Auto should keep portrait video tall, got ' + JSON.stringify(r));
  console.log('Auto (360x640): tall, rot 0, touch OK', r.phone);

  await page.evaluate(() => __rp.setOrient('landscape', true));
  r = await clickAndPhone('landscape on portrait video');
  if (r.rot !== 90 || r.tall) throw new Error('Landscape should rotate portrait stream 90° and be wide, got ' + JSON.stringify(r));
  console.log('Landscape on portrait stream: wide, rot 90, touch', r.phone, 'OK');

  // PiP button click: should not throw. Headless may lack Document PiP / user-gesture policy.
  const pip = await page.evaluate(async () => {
    const before = document.querySelectorAll('.toast.show').length;
    try { await __rp.togglePip(); } catch (e) { return { err: String(e) }; }
    const v = document.getElementById('video');
    return {
      err: null,
      hasDocPip: !!(window.documentPictureInPicture && documentPictureInPicture.requestWindow),
      hasVideoPip: !!(document.pictureInPictureEnabled && v && v.requestPictureInPicture),
      pipWin: !!(__rp.S.pipWin && !__rp.S.pipWin.closed),
      videoPip: !!document.pictureInPictureElement,
      toast: (document.getElementById('toast') || {}).textContent || '',
      videoStillInDoc: !!v,
    };
  });
  if (pip.err) throw new Error('togglePip threw: ' + pip.err);
  console.log('PiP toggle (headless):', pip);
  // P shortcut exists (desktop profile)
  await page.evaluate(() => { __rp.S.profile = 'desktop'; });
  // Don't need to succeed opening twice

  console.log('JS errors:', errs.length ? errs : 'none');
  if (errs.length) throw new Error('JS errors: ' + errs.join('; '));
  await br.close(); srv.kill();
  process.exit(0);
})().catch(e => { console.error('FAIL', e); try { srv.kill(); } catch {} process.exit(1); });

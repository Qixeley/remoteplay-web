// Quality picker messages, receiver tuning, codec ordering with mocked decode capabilities, stats badge fields (1.4.0).
// usage: NODE_PATH=/tmp/node_modules node quality-e2e.js
'use strict';
const H = require('./_harness'); const { ok } = H;
const CODECS = [
  { mimeType: 'video/VP8', clockRate: 90000 },
  { mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f' },
  { mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640c1f' },
  { mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=0;profile-level-id=640c1f' },
  { mimeType: 'video/rtx', clockRate: 90000 },
  { mimeType: 'video/VP9', clockRate: 90000, sdpFmtpLine: 'profile-id=0' },
  { mimeType: 'video/AV1', clockRate: 90000 },
  { mimeType: 'video/H265', clockRate: 90000 },
  { mimeType: 'video/red', clockRate: 90000 },
];
(async () => {
  const h = await H.launch('?debug', undefined, { beforeLoad: p => p.evaluateOnNewDocument(codecs => {
    const real = RTCRtpReceiver.getCapabilities.bind(RTCRtpReceiver);
    RTCRtpReceiver.getCapabilities = k => k === 'video' ? { codecs } : real(k);
    window.__hw = {}; // mime (lowercase) -> {supported,powerEfficient,smooth}
    Object.defineProperty(navigator, 'mediaCapabilities', { configurable: true, value: { decodingInfo: async c => { window.__dq = (window.__dq || []).concat([c]); const r = window.__hw[c.video.contentType.toLowerCase()]; return r || { supported: false, powerEfficient: false, smooth: false }; } } });
  }, CODECS) });
  const page = h.page;
  await H.fakeSession(page, { profile: 'desktop', preset: null });
  const names = (arr) => arr.map(c => c.mimeType.replace('video/', '') + (/profile-level-id=(\w\w)/.exec(c.sdpFmtpLine || '') ? ':' + /profile-level-id=(\w\w)/.exec(c.sdpFmtpLine)[1] : ''));
  const rank = (hw, mode) => page.evaluate((c, hw, mode) => window.__rp.rankCodecs(c, hw, mode).map(x => x.mimeType.replace('video/', '') + (/profile-level-id=(\w\w)/.exec(x.sdpFmtpLine || '') ? ':' + /profile-level-id=(\w\w)/.exec(x.sdpFmtpLine)[1] : '')), CODECS, hw, mode);
  await page.evaluate(c => { window.CODECS = c; }, CODECS);

  /* ---- codec ordering ---- */
  let r = await rank({}, 'auto');
  ok(r[0] === 'H264:64' && r[1] === 'H264:64' && r.indexOf('H264:42') > 1 && r.indexOf('AV1') > r.indexOf('H264:42'), 'no hardware decode info: H.264 High profile first, then the rest: ' + r.slice(0, 5));
  r = await rank({ 'video/av1': true, 'video/h265': true, 'video/vp9': true }, 'auto');
  ok(r.slice(0, 4).join() === 'AV1,H265,VP9,H264:64', 'all power-efficient: AV1 > H265 > VP9 > H264 High: ' + r.slice(0, 5));
  r = await rank({ 'video/av1': false, 'video/h265': true, 'video/vp9': true }, 'auto');
  ok(r.slice(0, 3).join() === 'H265,VP9,H264:64', 'AV1 not efficient: skipped; H265 > VP9 > H264: ' + r.slice(0, 4));
  r = await rank({ 'video/av1': false, 'video/h265': false, 'video/vp9': true }, 'auto');
  ok(r[0] === 'VP9' && r[1] === 'H264:64', 'only VP9 efficient: VP9 then H264');
  r = await rank({ 'video/av1': true }, 'h264');
  ok(r.slice(0, 3).every(x => x.startsWith('H264')) && r[0] === 'H264:64', 'h264-only setting ignores better codecs');
  ok(r.indexOf('rtx') > r.indexOf('H264:42') && r.indexOf('red') > r.indexOf('H264:42'), 'rtx/red stay behind the primary codecs');
  ok(r.filter(x => x.startsWith('H264'))[0] === 'H264:64' && (await page.evaluate(() => window.__rp.rankCodecs(window.CODECS, {}, 'auto').filter(c => /H264/.test(c.mimeType)).map(c => /packetization-mode=(\d)/.exec(c.sdpFmtpLine)[1]).join())) === '1,0,1', 'packetization-mode=1 is preferred inside a profile');

  /* ---- preferCodecs uses mediaCapabilities (webrtc) and applies setCodecPreferences ---- */
  const applied = async hw => page.evaluate(async hw => {
    window.__hw = hw; window.__dq = []; let got = null; const tr = { setCodecPreferences: l => { got = l.map(c => c.mimeType.replace('video/', '')); } };
    await window.__rp.preferCodecs(tr); return { got, q: window.__dq.map(c => [c.type, c.video.contentType]) };
  }, hw);
  let a = await applied({ 'video/av1': { supported: true, powerEfficient: true, smooth: true }, 'video/vp9': { supported: true, powerEfficient: false, smooth: true }, 'video/h265': { supported: true, powerEfficient: false, smooth: false } });
  ok(a.q.length === 3 && a.q.every(x => x[0] === 'webrtc'), 'decodingInfo is asked with type "webrtc" for av1/vp9/h265: ' + JSON.stringify(a.q.map(x => x[1])));
  ok(a.got.slice(0, 2).join() === 'AV1,H264' && a.got.indexOf('VP9') > a.got.indexOf('H264'), '1.5.0: AV1 (power-efficient) first; VP9 that is only "smooth" and H265 are demoted behind H264: ' + a.got.slice(0, 5));
  a = await applied({});
  ok(a.got[0] === 'H264', 'nothing hardware/smooth: H264 first');

  /* ---- quality picker -> quality message ---- */
  const q = (o) => page.evaluate(o => window.__rp.qualityMessage(o), o);
  let m = await q({ sel: '1080', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced', lowLat: true });
  ok(m.t === 'quality' && m.preset === 'hd' && m.res === 1080 && m.fps === 60 && m.latency === 'low' && m.mode === 'lowlat' && m.bitrate === undefined, '1080p60 -> preset hd, mode lowlat, no bitrate in Auto');
  m = await q({ sel: '1440', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced' });
  ok(m.preset === 'qhd' && m.res === 1440, '1440p60 -> preset qhd');
  m = await q({ sel: 'smooth120', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced' });
  ok(m.preset === 'smooth120' && m.fps === 120 && m.res === 1080, '1080p120 -> preset smooth120, 120 fps');
  m = await q({ sel: 'native', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced' });
  ok(m.preset === 'max' && m.res === 0, 'Native -> preset max, res 0');
  m = await q({ sel: '720', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced' });
  ok(m.res === 720 && m.width === 720, '720p -> res 720');
  m = await q({ sel: '1080', fps: 90, fpsUser: true, mbps: 20, wired: false, res: 1080, preset: 'Balanced' });
  ok(m.fps === 90 && m.maxKbps === 20000 && m.bitrate === 20000000, 'user fps 90 and a 20 Mbps cap are sent (maxKbps, and bitrate in bps for older phones)');
  m = await q({ sel: 'auto', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced' });
  const mw = await q({ sel: 'auto', fps: 60, mbps: 0, wired: true, res: 1080, preset: 'Balanced' });
  ok(m.res === 1080 && mw.res === 1440 && mw.preset === 'qhd' && mw.wired === true && mw.maxKbps === undefined, 'Auto picks a higher resolution on wired/local links and leaves the ceiling to the phone');
  m = await q({ sel: 'auto', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced', lowLat: false });
  ok(m.latency === 'smooth' && m.mode === 'smooth', 'smooth mode is sent as mode:smooth (and latency:smooth)');
  // 1.5.0: weak decoder (Chromebook / no HW decode) caps Auto at 1080p60; explicit picks and non-weak are unchanged; touchSmooth with low latency
  let mk = await q({ sel: 'auto', fps: 120, mbps: 0, wired: true, res: 1440, preset: 'Quality', weak: true });
  ok(mk.res === 1080 && mk.preset === 'hd' && mk.fps === 60, 'weak decoder: Auto (wired, 1440, 120 fps asked) -> 1080p60 preset hd');
  mk = await q({ sel: 'auto', fps: 60, mbps: 0, wired: true, res: 1080, preset: 'Balanced', weak: false });
  ok(mk.res === 1440 && mk.preset === 'qhd', 'not weak: Auto still picks 1440p on wired');
  mk = await q({ sel: '1440', fps: 60, mbps: 0, wired: true, res: 1080, preset: 'Balanced', weak: true });
  ok(mk.res === 1440 && mk.preset === 'qhd', 'weak decoder does not override an explicit 1440p pick');
  mk = await q({ sel: 'auto', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced', lowLat: true });
  ok(mk.touchSmooth === 'off', 'low latency sends touchSmooth:off');
  mk = await q({ sel: 'auto', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced', lowLat: false });
  ok(mk.touchSmooth === undefined, 'smooth mode does not send touchSmooth by itself');
  // 1.5.2: auto:true + remember:false on Auto / low-latency, so a saved per-game profile cannot override them
  let au = await q({ sel: 'auto', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced', lowLat: false });
  ok(au.auto === true && au.remember === false, 'Auto sends auto:true and remember:false: ' + JSON.stringify(au));
  au = await q({ sel: 'auto', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced', lowLat: true });
  ok(au.auto === true && au.remember === false && au.mode === 'lowlat', 'Auto + low latency still sends auto:true and remember:false');
  au = await q({ sel: '1080', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced', lowLat: true });
  ok(au.auto === undefined && au.remember === false && au.mode === 'lowlat', 'explicit 1080p in low latency: remember:false, no auto flag: ' + JSON.stringify({auto:au.auto,remember:au.remember}));
  au = await q({ sel: '1080', fps: 60, mbps: 0, wired: false, res: 1080, preset: 'Balanced', lowLat: false });
  ok(au.auto === undefined && au.remember === undefined, 'explicit 1080p in smooth mode does not send auto or remember (phone may save it per game)');
  await page.evaluate(() => { localStorage.removeItem('rp.touchOff'); window.__rp.S.lowLat = true; window.__log.length = 0; window.__rp.sendQuality(); });
  ok((await H.take(page, 'quality')).pop().touchSmooth === 'off', 'sendQuality in low latency: touchSmooth off');
  await page.evaluate(() => { window.__rp.S.lowLat = false; window.__rp.S.profile = 'desktop'; window.__log.length = 0; window.__rp.sendQuality(); });
  ok((await H.take(page, 'quality')).pop().touchSmooth === 'normal', 'leaving low latency restores touchSmooth:normal once');
  await page.evaluate(() => { window.__log.length = 0; window.__rp.sendQuality(); });
  ok((await H.take(page, 'quality')).pop().touchSmooth === undefined, '... and then stops sending it');
  await page.evaluate(() => { window.__rp.S.lowLat = true; });
  // through the real controls
  await page.evaluate(() => { window.__rp.setMenu(true); window.__log.length = 0; const s = document.getElementById('bQuality'); s.value = 'smooth120'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await H.wait(50);
  let sent = (await H.take(page, 'quality')); ok(sent.length >= 1 && sent[sent.length - 1].preset === 'smooth120', 'changing the picker sends a quality message');
  await page.evaluate(() => { window.__log.length = 0; const s = document.getElementById('bBitrate'); s.value = '40'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await H.wait(50); sent = (await H.take(page, 'quality')); ok(sent.length >= 1 && sent[sent.length - 1].maxKbps === 40000, 'changing the bitrate cap sends a quality message');

  /* ---- receiver tuning ---- */
  const tune = await page.evaluate(() => {
    const rs = [{ track: { kind: 'video' } }, { track: { kind: 'audio' } }]; window.__rp.S.pc = { getReceivers: () => rs };
    const out = {}; const rp = window.__rp;
    rp.S.lowLat = true; rp.applyLatency(); out.low = rs.map(r => [r.jitterBufferTarget, r.playoutDelayHint]);
    rp.S.lowLat = false; rp.applyLatency(); out.smooth = rs.map(r => [r.jitterBufferTarget, r.playoutDelayHint]);
    rp.S.pc = null; return out;
  });
  ok(tune.low[0][0] === 0 && tune.low[0][1] === 0, 'low-latency: jitterBufferTarget and playoutDelayHint 0');
  ok(tune.smooth[0][0] === 50 && Math.abs(tune.smooth[0][1] - 0.05) < 1e-9 && tune.smooth[1][0] === 0, 'smooth: ~50 ms video buffer, audio stays 0');

  /* ---- 1.5.0: contentHint, audio track off with sound off, buffer on the badge ---- */
  const ch = await page.evaluate(() => {
    const mk = kind => { const t = { kind, enabled: true }; return t; };
    const a = mk('audio'), v = mk('video'); const st = { getAudioTracks: () => [a], getTracks: () => [a, v] };
    const rp = window.__rp; rp.S.stream = st; rp.S.audioOn = false; rp.applyAudio(); const off = a.enabled;
    rp.S.audioOn = true; rp.applyAudio(); const on = a.enabled;
    rp.S.audioOn = false; rp.S.recorder = { state: 'recording' }; rp.applyAudio(); const rec = a.enabled; rp.S.recorder = null;
    rp.applyAudio(); rp.S.stream = null; return { off, on, rec, after: a.enabled };
  });
  ok(ch.off === false && ch.on === true && ch.rec === true && ch.after === false, 'inbound audio track is disabled while sound is off (kept on while recording)');
  ok((await page.evaluate(() => fetch('app.js').then(r => r.text()))).includes("e.track.contentHint = 'motion'"), 'ontrack sets contentHint = motion on the inbound video track');
  /* ---- video element + stats badge ---- */
  ok(await page.evaluate(() => document.getElementById('video').disablePictureInPicture === false && getComputedStyle(document.getElementById('video')).filter === 'none'), 'video: PiP allowed, no CSS filter');
  await page.evaluate(() => { window.__rp.setBadge(true); window.__rp.onPhoneMsg({ t: 'stats', codec: 'video/AV1', enc: 'hw', w: 2560, h: 1440, fps: 118, kbps: 41000 }); });
  let b = await page.evaluate(() => document.getElementById('perfBadge').textContent);
  ok(/2560×1440/.test(b) && /118 fps/.test(b) && /41\.0 Mbps/.test(b) && /AV1 \(hw\)/.test(b), 'badge shows phone codec/enc/w/h/fps/kbps: ' + b);
  await page.evaluate(() => { window.__rp.S.frames = { w: 1920, h: 1080, fps: 59.4 }; window.__rp.S.stat = { dropped: 3, br: 20000, codec: 'H264' }; window.__rp.updateStatsBadge(); });
  b = await page.evaluate(() => document.getElementById('perfBadge').textContent);
  ok(/1920×1080/.test(b) && /59 fps/.test(b) && /3 dropped/.test(b), 'badge prefers measured resolution/fps and shows dropped frames: ' + b);
  await page.evaluate(() => { window.__rp.S.frames = { w: 1920, h: 1080, fps: 60 }; window.__rp.S.stat = { jb: 12.4, rtt: 0.01, codec: 'H264', dropped: 0 }; window.__rp.updateStatsBadge(); });
  b = await page.evaluate(() => document.getElementById('perfBadge').textContent);
  ok(/buf 12 ms/.test(b), 'badge shows the receive buffer (jb): ' + b);
  /* APK 1.6.0 stats.lat: shown next to the site numbers; missing / unknown values are fine */
  await page.evaluate(() => { const rp = window.__rp; rp.S.phone = {}; rp.S.frames = { w: 1920, h: 1080, fps: 60 }; rp.S.stat = { jb: 3, rtt: 0.01, codec: 'H264', dropped: 0 }; rp.onPhoneMsg({ t: 'stats', fps: 60, lat: { cap: 2.4, enc: 5.1, send: 1.2, total: 8.7, qp: 31, fpsCap: 60, lowest: true, hints: 'c2.qcom: priority=0 latency=1' } }); });
  b = await page.evaluate(() => document.getElementById('perfBadge').textContent);
  ok(/phone 8\.7 ms \(cap 2\.4 · enc 5\.1\)/.test(b) && /buf 3 ms/.test(b), 'badge shows phone total with cap and enc next to the buffer: ' + b);
  ok(await page.evaluate(() => document.getElementById('oPhoneLat').textContent) === '8.7 ms', 'overlay Phone row shows the total');
  const dr = await page.evaluate(() => window.__rp.diagReport());
  ok(/capture 2\.4 ms \+ encode 5\.1 ms \+ send 1\.2 ms/.test(dr) && /fps capped at 60/.test(dr) && /priority=0/.test(dr) && /decode\/receive buffer 3 ms/.test(dr), 'diagnostics show the phone breakdown and the site numbers');
  await page.evaluate(() => { const rp = window.__rp; rp.S.phone = {}; rp.onPhoneMsg({ t: 'stats', fps: 60, lat: { cap: -1, enc: -1, send: -1, total: -1 } }); });
  b = await page.evaluate(() => document.getElementById('perfBadge').textContent);
  ok(!/phone /.test(b) && await page.evaluate(() => document.getElementById('oPhoneLat').textContent) === '–', 'all-unknown (-1) lat is hidden');
  await page.evaluate(() => { const rp = window.__rp; rp.S.phone = {}; rp.onPhoneMsg({ t: 'stats', fps: 60 }); });
  b = await page.evaluate(() => document.getElementById('perfBadge').textContent);
  ok(!/phone /.test(b) && /not reported \(older APK\)/.test(await page.evaluate(() => window.__rp.diagReport())), 'older APK without lat: nothing shown, no errors');
  await page.evaluate(() => { window.__rp.S.frames = null; window.__rp.S.stat = null; window.__rp.S.phone = {}; window.__rp.updateStatsBadge(); });
  ok(await page.evaluate(() => document.getElementById('perfBadge').textContent.length > 0), 'badge degrades gracefully with no stats');

  /* ---- 1.5.2: quality replies with applied + source ---- */
  await page.evaluate(() => { document.getElementById('bQuality').value = 'auto'; document.getElementById('bRes').value = '1080'; document.getElementById('bPreset').value = 'balanced'; });
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'quality', applied: { res: 1440, bitrate: 20000, fps: 60, preset: 'Quality', codec: 'auto', mode: 'smooth', maxKbps: 0 }, source: 'site', w: 1440, h: 2560 }));
  ok(await page.evaluate(() => document.getElementById('bQuality').value) === 'auto', 'site echo of Auto does not change the quality picker');
  await page.evaluate(() => {
    window.__rp.onPhoneMsg({ t: 'fg', pkg: 'com.game', label: 'Test Game', game: true });
    window.__rp.onPhoneMsg({ t: 'quality', applied: { res: 720, bitrate: 6000, fps: 60, preset: 'Performance', codec: 'auto', mode: 'smooth', maxKbps: 0 }, source: 'profile', profile: 'com.game', w: 720, h: 1600 });
  });
  const appliedUi = await page.evaluate(() => ({
    q: document.getElementById('bQuality').value,
    preset: document.getElementById('bPreset').value,
    fps: document.getElementById('bFps').value,
    res: document.getElementById('bRes').value,
    toast: (document.getElementById('toast') || {}).textContent,
    toastOn: !!(document.getElementById('toast') && document.getElementById('toast').classList.contains('show')),
  }));
  ok(appliedUi.q === '720' && appliedUi.preset === 'performance' && appliedUi.fps === '60' && appliedUi.res === '720',
    'profile apply updates quality controls: ' + JSON.stringify(appliedUi));
  ok(appliedUi.toastOn && /saved quality/.test(appliedUi.toast) && /Test Game/.test(appliedUi.toast),
    'profile apply toasts with the game name: ' + appliedUi.toast);
  await page.evaluate(() => window.__rp.onPhoneMsg({ t: 'quality', applied: { res: 720, bitrate: 6000, fps: 60, preset: 'Performance' }, reason: 'thermal' }));
  ok(await page.evaluate(() => /heat/.test((document.getElementById('toast') || {}).textContent || '')),
    'thermal quality reply toasts without requiring source');
  ok(await page.evaluate(() => document.getElementById('bQuality').value) === '720', 'thermal reply does not itself change the picker (already 720 from the profile)');

  /* ---- 1.5.0: ChromeOS (?cros=1): H.264 first even if the other codecs look efficient; no decodingInfo probe for them; weak decoder ---- */
  const h2 = await H.launch('?debug&cros=1', undefined, { beforeLoad: p => p.evaluateOnNewDocument(codecs => {
    const real = RTCRtpReceiver.getCapabilities.bind(RTCRtpReceiver);
    RTCRtpReceiver.getCapabilities = k => k === 'video' ? { codecs } : real(k);
    const all = { supported: true, powerEfficient: true, smooth: true };
    window.__dq = [];
    Object.defineProperty(navigator, 'mediaCapabilities', { configurable: true, value: { decodingInfo: async c => { window.__dq.push(c.video.contentType); return all; } } });
  }, CODECS) });
  await H2setup(h2);
  async function H2setup(hh) {
    const pg = hh.page;
    await H.fakeSession(pg, { profile: 'desktop', preset: null });
    const res = await pg.evaluate(async () => {
      let got = null; const tr = { setCodecPreferences: l => { got = l.map(c => c.mimeType.replace('video/', '')); } };
      await window.__rp.preferCodecs(tr); const weak = await window.__rp.probeWeakDecode();
      return { got, probed: window.__dq.slice(), weak, cros: true };
    });
    ok(res.got[0] === 'H264', 'ChromeOS: H264 first even when AV1/VP9/H265 report power-efficient: ' + res.got.slice(0, 4));
    ok(!res.probed.some(x => /av1|vp9|h265/i.test(x)), 'ChromeOS: no probing for the other codecs');
    ok(res.weak === true, 'ChromeOS is a weak decoder (Auto capped at 1080p60)');
    await pg.evaluate(() => { window.__rp.S.weakDecode = true; window.__rp.S.lowLat = false; document.getElementById('bQuality').value = 'auto'; window.__log.length = 0; window.__rp.S.net = 'lan'; window.__rp.sendQuality(); });
    const mq = (await H.take(pg, 'quality')).pop();
    ok(mq.res <= 1080 && mq.fps <= 60 && mq.preset !== 'qhd', 'ChromeOS on a wired link: Auto quality message stays at 1080p60 (' + mq.res + 'p' + mq.fps + ' ' + mq.preset + ')');
    await hh.close();
  }
  await H.finish(h, 'quality-e2e');
})().catch(e => { console.error('FAIL', e); process.exit(1); });

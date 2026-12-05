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
  ok(a.got.slice(0, 3).join() === 'AV1,VP9,H264', 'AV1 (efficient) > VP9 (smooth) > H264; H265 unsupported-smooth is demoted: ' + a.got.slice(0, 5));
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

  /* ---- video element + stats badge ---- */
  ok(await page.evaluate(() => document.getElementById('video').disablePictureInPicture === false && getComputedStyle(document.getElementById('video')).filter === 'none'), 'video: PiP allowed, no CSS filter');
  await page.evaluate(() => { window.__rp.setBadge(true); window.__rp.onPhoneMsg({ t: 'stats', codec: 'video/AV1', enc: 'hw', w: 2560, h: 1440, fps: 118, kbps: 41000 }); });
  let b = await page.evaluate(() => document.getElementById('perfBadge').textContent);
  ok(/2560×1440/.test(b) && /118 fps/.test(b) && /41\.0 Mbps/.test(b) && /AV1 \(hw\)/.test(b), 'badge shows phone codec/enc/w/h/fps/kbps: ' + b);
  await page.evaluate(() => { window.__rp.S.frames = { w: 1920, h: 1080, fps: 59.4 }; window.__rp.S.stat = { dropped: 3, br: 20000, codec: 'H264' }; window.__rp.updateStatsBadge(); });
  b = await page.evaluate(() => document.getElementById('perfBadge').textContent);
  ok(/1920×1080/.test(b) && /59 fps/.test(b) && /3 dropped/.test(b), 'badge prefers measured resolution/fps and shows dropped frames: ' + b);
  await page.evaluate(() => { window.__rp.S.frames = null; window.__rp.S.stat = null; window.__rp.S.phone = {}; window.__rp.updateStatsBadge(); });
  ok(await page.evaluate(() => document.getElementById('perfBadge').textContent.length > 0), 'badge degrades gracefully with no stats');
  await H.finish(h, 'quality-e2e');
})().catch(e => { console.error('FAIL', e); process.exit(1); });

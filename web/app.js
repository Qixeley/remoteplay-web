'use strict';
/* RemotePlay web client. See ../PROTOCOL.md for the wire contract. */
/* ---- Release constants (edit here) ---- */
const APP_VERSION = '1.6.1';
const APK_URL = 'https://gofile.io/d/Fny8faNf'; // APK 1.7.1
const WAIT_PHONE_MS = 60000, WAIT_APPROVE_MS = 35000, WAIT_MEDIA_MS = 25000;
const $ = id => document.getElementById(id);
const dbg = (...a) => { if (/[?&]debug\b/.test(location.search)) console.log('[RemotePlay]', ...a); };
const T = () => +performance.now().toFixed(1);

/* ---- Diagnostics: a failure in one handler never takes the session down; the log is in the "more" menu ---- */
const DIAG = { log: [], max: 100 };
function diag(kind, msg) {
  const t = new Date().toISOString().slice(11, 23);
  DIAG.log.push(t + ' ' + kind + ' ' + String(msg == null ? '' : msg).replace(/\s+/g, ' ').slice(0, 300));
  if (DIAG.log.length > DIAG.max) DIAG.log.shift();
  const el = document.getElementById('diagText'); if (el && el.offsetParent !== null) el.value = diagReport();
}
const guard = (name, fn) => { try { return fn(); } catch (e) { diag('err:' + name, (e && (e.stack || e.message)) || e); } };
window.addEventListener('error', e => diag('error', (e.message || 'error') + (e.filename ? ' @' + String(e.filename).split('/').pop() + ':' + e.lineno : '')));
window.addEventListener('unhandledrejection', e => { diag('reject', (e.reason && (e.reason.stack || e.reason.message)) || e.reason); e.preventDefault(); });

/* ---- Icons: Lucide (ISC) inlined in icons-data.js (RP_ICONS); a same-named file in user-icons/ overrides at build time ---- */
function iconHTML(name) {
  const i = typeof RP_ICONS !== 'undefined' && RP_ICONS[name]; if (!i) return '';
  return i.kind === 'png' ? '<span class="pngico" style="-webkit-mask-image:url(' + i.src + ');mask-image:url(' + i.src + ')"></span>' : i.svg;
}
function setIcon(el, name) { if (!el) return; el.dataset.icon = name; el.innerHTML = iconHTML(name); }
function btnIcon(id, name) { const b = document.getElementById(id); if (b) setIcon(b.querySelector('.ico'), name); }
const hydrateIcons = root => (root || document).querySelectorAll('[data-icon]').forEach(el => { if (!el.firstChild) el.innerHTML = iconHTML(el.dataset.icon); });
hydrateIcons();
const store = {
  get(k, d) { try { const v = localStorage.getItem('rp.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('rp.' + k, JSON.stringify(v)); } catch {} },
};
const params = new URLSearchParams(location.search);
const settings = Object.assign({ sig: 'ntfy', ntfy: 'https://ntfy.sh', ws: '', stun: 'stun:stun.l.google.com:19302', turn: '', tu: '', tc: '', codec: 'auto', localOnly: false }, store.get('settings', {}));
/* Local/offline mode: page served from the phone itself (private IP, .local, localhost) or ?local=1 (?local=0 forces it off).
   → own WebSocket signaling on this origin, no STUN, no ntfy. Not persisted, so a later hosted visit is unaffected. */
const isPrivateHost = h => /^(localhost|\[?::1\]?)$/i.test(h) || /\.local$/i.test(h) || /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
const LOCAL_MODE = location.protocol !== 'file:' && params.get('local') !== '0' && (params.get('local') === '1' || isPrivateHost(location.hostname));
const FORCE_DESKTOP = params.get('desktop') === '1';
const FORCE_HID = params.get('hid') === '1';
if (LOCAL_MODE) { settings.sig = 'own'; settings.localOnly = false; if (!params.get('ws')) settings.ws = ''; }
if (params.get('sig')) settings.sig = params.get('sig');
if (params.get('ws')) { settings.ws = params.get('ws'); settings.sig = 'own'; }
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const rnd = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
const randCode = () => String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));

/* ---- 1.6.0 preferences (Settings panel), persisted as rp.prefs. Defaults = the 1.5.x behavior. ---- */
const PREF_KEYS = { rotate: 'KeyR', blackout: 'KeyB', pip: 'KeyP', mute: 'KeyM', lock: 'Backquote' };
const PREF_DEFAULTS = { theme: 'dark', accent: '', keys: PREF_KEYS, lookSens: 1, joyDead: 0.15, joySens: 1, ctlOpacity: 1, ctlSize: 1, autoConnect: false };
const ACCENTS = ['#4d8dff', '#3fcf8e', '#ff8a3d', '#e05bd8', '#f2c94c', '#ef5b5b'];
const BINDABLE = /^(Key[A-Z]|Digit[0-9]|Backquote|Minus|Equal|BracketLeft|BracketRight|Semicolon|Quote|Comma|Period|Backslash)$/; // Slash is the help key
function loadPrefs() {
  const p = store.get('prefs', {}) || {}, d = PREF_DEFAULTS;
  const num = (v, def, a, b) => (v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(+v)) ? def : clamp(+v, a, b);
  const keys = Object.assign({}, d.keys);
  if (p.keys && typeof p.keys === 'object') for (const k of Object.keys(keys)) if (typeof p.keys[k] === 'string' && BINDABLE.test(p.keys[k])) keys[k] = p.keys[k];
  const vals = Object.values(keys); if (new Set(vals).size !== vals.length) Object.assign(keys, d.keys); // a stored duplicate falls back to the defaults
  return {
    theme: ['dark', 'light', 'auto'].includes(p.theme) ? p.theme : d.theme,
    accent: p.accent === 'phone' || /^#[0-9a-f]{6}$/i.test(p.accent || '') ? p.accent : '',
    keys, lookSens: num(p.lookSens, 1, 0.2, 4), joyDead: num(p.joyDead, 0.15, 0, 0.5), joySens: num(p.joySens, 1, 0.5, 2),
    ctlOpacity: num(p.ctlOpacity, 1, 0.2, 1), ctlSize: num(p.ctlSize, 1, 0.6, 1.6), autoConnect: p.autoConnect === true,
  };
}
const prefs = loadPrefs();
const PUNCT = { Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Backslash: '\\', Slash: '/' };
const scLabel = code => PUNCT[code] || String(code || '').replace(/^Key|^Digit/, '') || '?';
function savePrefs() { store.set('prefs', prefs); }

/** Stable 16-hex browser id, persisted so the phone can "Allow & remember" this browser. */
function browserId() {
  let id = store.get('bid', '');
  if (!/^[0-9a-f]{16}$/i.test(id)) { id = rnd(8); store.set('bid', id); }
  return id;
}
/** Short label like "Chrome on Windows" / "Safari on iPhone" for the phone's Allow prompt. */
function browserLabel() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const ua = nav.userAgent || '';
  const brands = nav.userAgentData && nav.userAgentData.brands;
  let browser = 'Browser';
  if (brands && brands.length) {
    const useful = brands.map(b => b.brand).filter(b => !/not.?a.?brand/i.test(b) && !/^Chromium$/i.test(b));
    const name = useful[0] || '';
    if (/Edg/i.test(name) || /Edge/i.test(name)) browser = 'Edge';
    else if (/Opera|OPR/i.test(name)) browser = 'Opera';
    else if (/Chrome/i.test(name)) browser = 'Chrome';
    else if (name) browser = name;
  } else if (/Edg\//.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/.test(ua)) browser = 'Opera';
  else if (/Firefox\//.test(ua)) browser = 'Firefox';
  else if (/CriOS\//.test(ua) || (/Chrome\//.test(ua) && !/Edg\//.test(ua))) browser = 'Chrome';
  else if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) browser = 'Safari';
  const plat = ((nav.userAgentData && nav.userAgentData.platform) || '') + ' ' + ua;
  let os = 'Unknown';
  if (/CrOS|cros|Chromebook/i.test(plat)) os = 'ChromeOS';
  else if (/iPhone/i.test(plat)) os = 'iPhone';
  else if (/iPad/i.test(plat)) os = 'iPad';
  else if (/Android/i.test(plat)) os = 'Android';
  else if (/Win/i.test(plat)) os = 'Windows';
  else if (/Mac OS|Macintosh|macOS/i.test(plat) && !/iPhone|iPad/i.test(plat)) os = 'macOS';
  else if (/Linux/i.test(plat)) os = 'Linux';
  return browser + ' on ' + os;
}

/* ---------------- Profiles & gaming layout ---------------- */
const PROFILES = {
  desktop: { preset: 'balanced', fps: 60, res: 1080, overlay: false, gameLayout: false, lowDelay: false },
  gaming: { preset: 'gaming', fps: 120, res: 1080, overlay: true, gameLayout: true, lowDelay: true },
  productivity: { preset: 'quality', fps: 30, res: 1440, overlay: false, gameLayout: false, lowDelay: false },
};
/* Key-mapper profiles. Coordinates are normalized 0..1 of the streamed (phone) image, so they survive rotation/letterboxing.
   Control types: tap {code,codes?,x,y,s}, joy {x,y,r,wasd,arrows,mag,floating}, look {x0,y0,x1,y1,ax,ay,sens}, mouse {button,x,y,s}.
   Joystick r is a fraction of picture height, or of width when floating (default ~0.09). */
const PRESETS = {
  'Roblox (mobile)': () => ({ controls: [
    { type: 'joy', label: 'Move', x: .14, y: .70, r: .11, wasd: true, arrows: true, mag: 1 },
    { type: 'tap', label: 'Jump', code: 'Space', x: .88, y: .78, s: .09 },
    { type: 'look', label: 'Camera', x0: .40, y0: .06, x1: .98, y1: .94, ax: .70, ay: .42, sens: 1.4 },
  ] }),
  'Default': () => ({ controls: [
    { type: 'joy', label: 'Move', x: .13, y: .66, r: .11, wasd: true, arrows: false, mag: .6 },
    { type: 'tap', label: 'Jump', code: 'Space', x: .87, y: .74, s: .06 },
    { type: 'tap', label: 'E', code: 'KeyE', x: .78, y: .58, s: .05 },
    { type: 'tap', label: 'F', code: 'KeyF', x: .70, y: .74, s: .05 },
    { type: 'tap', label: 'Q', code: 'KeyQ', x: .78, y: .88, s: .05 },
    { type: 'look', label: 'Camera', x0: .52, y0: .08, x1: .98, y1: .92, ax: .75, ay: .35, sens: 1.4 },
  ] }),
  'GTA 5': () => ({ padToTouch: true, controls: [
    { type: 'joy', label: 'Move', x: .25, y: .72, r: .09, wasd: true, arrows: false, mag: 1, floating: true },
    { type: 'look', label: 'Camera', x0: .55, y0: .18, x1: .88, y1: .72, ax: .60, ay: .45, sens: 1.4 },
    { type: 'mouse', label: 'Aim', button: 2, pad: 7, x: .172, y: .444, s: .07 },
    { type: 'mouse', label: 'Attack', button: 0, pad: 2, x: .722, y: .867, s: .07 },
    { type: 'tap', label: 'Reload', code: 'KeyR', pad: 5, x: .053, y: .296, s: .06 },
    { type: 'tap', label: 'Weapons', code: 'KeyQ', pad: 4, x: .053, y: .448, s: .06 },
    { type: 'tap', label: 'Crouch', code: 'KeyC', pad: 11, x: .053, y: .715, s: .06 },
    { type: 'tap', label: 'View', code: 'KeyV', pad: 8, x: .442, y: .074, s: .05 },
    { type: 'tap', label: 'Pause', code: 'KeyP', pad: 9, x: .5, y: .074, s: .05 },
    { type: 'tap', label: 'Phone', code: 'ArrowUp', pad: 3, x: .938, y: .188, s: .06 },
    { type: 'tap', label: 'Enter', code: 'KeyF', pad: 1, x: .930, y: .389, s: .06 },
    { type: 'tap', label: 'Sprint', code: 'Space', codes: ['Space', 'ShiftLeft', 'ShiftRight'], pad: 0, x: .826, y: .863, s: .07 },
  ] }),
};
const MAX_CONTROLS = 30;
function sanitizeControl(c) {
  if (!c || typeof c !== 'object' || !['tap', 'joy', 'look', 'mouse'].includes(c.type)) return null;
  const n = (v, d, a = 0, b = 1) => clamp(Number.isFinite(+v) ? +v : d, a, b);
  const o = { type: c.type, id: rnd(3), label: String(c.label || '').slice(0, 10) };
  if (c.type === 'look') {
    o.x0 = n(c.x0, .5); o.y0 = n(c.y0, .1); o.x1 = n(c.x1, .98); o.y1 = n(c.y1, .9);
    if (o.x1 - o.x0 < .05) o.x1 = Math.min(1, o.x0 + .05); if (o.y1 - o.y0 < .05) o.y1 = Math.min(1, o.y0 + .05);
    o.ax = n(c.ax, (o.x0 + o.x1) / 2, o.x0, o.x1); o.ay = n(c.ay, (o.y0 + o.y1) / 2, o.y0, o.y1); o.sens = n(c.sens, 1.4, .2, 6);
  } else {
    o.x = n(c.x, .5); o.y = n(c.y, .5);
    if (c.type === 'joy') {
      o.floating = !!c.floating;
      o.r = n(c.r, o.floating ? .09 : .11, .03, .4);
      o.wasd = c.wasd !== false; o.arrows = !!c.arrows; o.mag = n(c.mag, 1, .2, 1);
    }
    else o.s = n(c.s, .06, .02, .2);
    if (c.type === 'tap') {
      o.code = String(c.code || '').slice(0, 24);
      const cs = Array.isArray(c.codes) ? c.codes : [];
      const extra = cs.map(x => String(x || '').slice(0, 24)).filter(x => x && x !== o.code);
      if (extra.length) o.codes = [o.code, ...extra].filter(Boolean).slice(0, 6);
    }
    if (c.type === 'mouse') o.button = c.button === 2 ? 2 : 0;
    if ((c.type === 'tap' || c.type === 'mouse') && Number.isFinite(+c.pad) && +c.pad >= 0 && +c.pad <= 16) o.pad = +c.pad | 0;
  }
  return o;
}
const sanitizeProfile = p => ({
  padToTouch: !!(p && p.padToTouch),
  controls: (Array.isArray(p && p.controls) ? p.controls : []).slice(0, MAX_CONTROLS).map(sanitizeControl).filter(Boolean),
});
function convertOldLayout(o) { // pre-1.2.0 {joy, btns, camera}
  try {
    const cs = [{ type: 'joy', label: 'Move', ...o.joy, wasd: true, mag: .6 }];
    (o.btns || []).forEach(b => cs.push({ type: 'tap', label: b.label, code: b.code, x: b.x, y: b.y, s: b.s }));
    cs.push({ type: 'look', label: 'Camera', x0: o.camera.split || .52, y0: .08, x1: .98, y1: .92, ax: o.camera.ax, ay: o.camera.ay, sens: o.camera.sens });
    return sanitizeProfile({ controls: cs });
  } catch { return sanitizeProfile(PRESETS.Default()); }
}
function loadMaps() {
  let m = store.get('maps', null);
  if (!m || !m.list || !Object.keys(m.list).length) {
    const old = store.get('layout', null);
    m = { active: 'Default', list: { 'Default': old ? convertOldLayout(old) : sanitizeProfile(PRESETS.Default()), 'Roblox (mobile)': sanitizeProfile(PRESETS['Roblox (mobile)']()) } };
  }
  for (const k of Object.keys(m.list)) m.list[k] = sanitizeProfile(m.list[k]);
  if (!m.list[m.active]) m.active = Object.keys(m.list)[0];
  return m;
}
const maps = loadMaps();
let layout = maps.list[maps.active];
const saveMaps = () => store.set('maps', maps);

/* ---------------- State ---------------- */
const S = {
  mode: null,        // 'rtc' | 'lan'
  profile: 'desktop', pc: null, dc: null, sig: null, stream: null, code: null,
  recorder: null, chunks: [], lock: false, edit: false, pressed: new Set(),
  lastBytes: 0, lastTs: 0, phone: {}, lan: null, audioOn: !!store.get('audioOn', true), vol: Math.min(1, Math.max(0, +store.get('vol', 1) || 0)), audioAvailable: true,
  rot: 0, vw: 0, vh: 0, phoneRot: null, blackout: false,
  orient: ['auto', 'portrait', 'landscape'].includes(store.get('orient', 'auto')) ? store.get('orient', 'auto') : 'auto',
  pipWin: null, pipFallback: null,
  desktop: false, desktopWant: false, desktopCap: FORCE_DESKTOP, desktopPending: false,
  showCursor: store.get('showCursor') == null ? true : !!store.get('showCursor'), prevOrient: null,
  mouseBtns: new Set(), lastMouse: { x: 0.5, y: 0.5 }, pendingMouse: null, pendingRel: null,
  fitPref: ['fit', 'fill', 'stretch'].includes(store.get('fit', null)) ? store.get('fit') : null,
  deskScale: ['small', 'normal', 'large'].includes(store.get('deskScale', 'normal')) ? store.get('deskScale') : 'normal',
  deskReq: null,
  hidCap: FORCE_HID, hid: false, hidWant: false, acks: new Map(), badge: !!store.get('badge', false),
  lastKa: 0, kaSeen: false, stale: false, reconn: null, up: false, rtcSess: null, lastTickAt: 0, lastSlow: 0, lastFlushAt: 0, kickT: 0, pendingMousePts: null,
};
const video = $('video'), dcanvas = $('dcanvas');
const surface = () => (S.mode === 'lan' ? dcanvas : video);
function toast(t, ms = 2200) { const e = $('toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('show'), ms); }
function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); }
function setMsg(t, err) { const m = $('pairMsg'); m.textContent = t || ''; m.classList.toggle('err', !!err); }
function conn(t) { const c = $('connecting'); c.classList.remove('failed'); $('connText').textContent = t; }
/* Stop the spinner and show a clear failure with Retry / Cancel (never spin forever). */
function connFail(t) { clearTimeout(S.waitT); clearTimeout(S.mediaT); const c = $('connecting'); c.classList.remove('hide'); c.classList.add('failed'); $('connText').textContent = t; }
function armWait(ms, msg) { clearTimeout(S.waitT); S.waitT = setTimeout(() => { if (S.mode === 'rtc' && !S.dc) connFail(msg); }, ms); }
function onPending() { if (S.mode === 'rtc' && !S.dc) { conn('Approve on your phone — the request expires in 30 seconds.'); armWait(WAIT_APPROVE_MS, 'The phone did not approve in time (30s). Tap Retry, then Allow on the phone.'); } }
function onDenied() { if (S.mode === 'rtc') connFail('The phone declined this connection, or the 30-second request timed out. Tap Retry, then Allow on the phone.'); }

/* Native picture size: prefer phone-reported w/h, else the media element's dimensions. */
function nativeSize() {
  // Desktop: mouse 0..1 maps onto displayW×displayH when the phone sent them (APK 1.6.3+); else stream w/h.
  if (S.desktop && S.displayW > 0 && S.displayH > 0) return { vw: S.displayW, vh: S.displayH };
  const vw = S.vw || (S.mode === 'lan' ? dcanvas.width : video.videoWidth) || (S.desktop ? 1920 : 16);
  const vh = S.vh || (S.mode === 'lan' ? dcanvas.height : video.videoHeight) || (S.desktop ? 1080 : 9);
  return { vw, vh };
}
/* Visible picture box: #surf is sized for Fit/Fill/Stretch, so its (possibly clipped) rect is the video picture. */
function pictureRect() { return contentRect(); }
/* Visual (axis-aligned) rect of the rotated picture on screen. */
let rectCache = null;
function contentRect() {
  if (rectCache) return rectCache;
  const el = $('surf') || surface();
  rectCache = el.getBoundingClientRect(); // cached ~30 ms: pointer handlers never force layout per event
  setTimeout(() => { rectCache = null; }, 30);
  return rectCache;
}
/* Map a visual point in the AABB (0..1) back to phone/video-normalized x,y. CSS rotate() is clockwise. */
function visToPhone(vx, vy) {
  vx = clamp(vx); vy = clamp(vy);
  switch (effectiveRot()) {
    case 90:  return { x: vy, y: 1 - vx };
    case 180: return { x: 1 - vx, y: 1 - vy };
    case 270: return { x: 1 - vy, y: vx };
    default:  return { x: vx, y: vy };
  }
}
function phoneToVis(x, y) {
  switch (effectiveRot()) {
    case 90:  return { x: 1 - y, y: x };
    case 180: return { x: 1 - x, y: 1 - y };
    case 270: return { x: y, y: 1 - x };
    default:  return { x, y };
  }
}
/* Auto: native aspect. Portrait/Landscape force a tall/wide view; rotate 90° if the stream does not already match. Manual ↻ adds on top. */
function baseOrientRot() {
  const { vw, vh } = nativeSize();
  const tall = vh > vw;
  if (S.orient === 'portrait' && !tall) return 90;
  if (S.orient === 'landscape' && tall) return 90;
  return 0;
}
function effectiveRot() {
  const manual = [0, 90, 180, 270].includes(+S.rot) ? +S.rot : 0;
  return (baseOrientRot() + manual) % 360;
}
const norm = e => {
  const r = pictureRect();
  return visToPhone((e.clientX - r.left) / (r.width || 1), (e.clientY - r.top) / (r.height || 1));
};
function stageSize() {
  if (S.pipWin && !S.pipWin.closed) return { w: S.pipWin.innerWidth || 1, h: S.pipWin.innerHeight || 1 };
  const box = $('view') || $('stage');
  return { w: (box && box.clientWidth) || 1, h: (box && box.clientHeight) || 1 };
}
/* Size #surf for Fit (contain), Fill (cover) or Stretch, then CSS-rotate it. */
function effectiveFit() { return S.fitPref || 'fit'; } // Fit (letterbox) is the default in phone and desktop mode so DeX UI is not cropped
function applyRotation() {
  const surf = $('surf');
  if (!surf) return;
  rectCache = null;
  if (![0, 90, 180, 270].includes(+S.rot)) S.rot = 0;
  const { vw, vh } = nativeSize();
  const rot = effectiveRot();
  const { w: sw, h: sh } = stageSize();
  const dw = rot % 180 === 0 ? vw : vh, dh = rot % 180 === 0 ? vh : vw;
  const fit = effectiveFit();
  if (fit === 'stretch') {
    // After CSS rotate, the visual size should be the stage; swap pre-rotate dims for 90/270.
    surf.style.width = ((rot % 180 === 0) ? sw : sh) + 'px';
    surf.style.height = ((rot % 180 === 0) ? sh : sw) + 'px';
  } else {
    const sc = (fit === 'fill' ? Math.max : Math.min)(sw / (dw || 1), sh / (dh || 1));
    surf.style.width = (vw * sc) + 'px';
    surf.style.height = (vh * sc) + 'px';
  }
  surf.style.transform = rot ? 'rotate(' + rot + 'deg)' : 'none';
  // Center #surf in #view so Fill/cover crops both edges (grid place-items
  // leaves an oversized item start-aligned because the track grows to content).
  const boxW = parseFloat(surf.style.width) || 0, boxH = parseFloat(surf.style.height) || 0;
  surf.style.position = 'absolute';
  surf.style.left = ((sw - boxW) / 2) + 'px';
  surf.style.top = ((sh - boxH) / 2) + 'px';
  surf.style.margin = '0';
  const btn = $('bRot');
  if (btn) { const rv = $('rotVal'); if (rv) rv.textContent = rot + '°'; btn.title = 'Rotate view (' + shortcutHint() + scLabel(prefs.keys.rotate) + ') — ' + rot + '° clockwise (orientation ' + (S.orient || 'auto') + ' + manual). Does not change the stream.'; }
  rectCache = null;
  positionLayer();
  if (S.pipWin && !S.pipWin.closed) sizePipWindow();
}
function cycleRot() {
  S.rot = (([0, 90, 180, 270].includes(+S.rot) ? +S.rot : 0) + 90) % 360;
  applyRotation();
  persistRot();
  toast('View rotated ' + effectiveRot() + '°');
}
function persistRot() {
  store.set('orient', S.orient);
  const list = store.get('devices', []);
  const k = currentDeviceKey();
  if (!k) return;
  const i = list.findIndex(x => deviceKey(x) === k);
  if (i >= 0) { list[i].rot = S.rot; list[i].orient = S.orient; store.set('devices', list); }
}
function setOrient(mode, silent) {
  if (!['auto', 'portrait', 'landscape'].includes(mode)) mode = 'auto';
  S.orient = mode;
  store.set('orient', mode);
  syncOrientUI();
  applyRotation();
  persistRot();
  if (!silent) toast(mode === 'auto' ? 'Orientation: Auto (follows the phone)' : ('Orientation: ' + mode[0].toUpperCase() + mode.slice(1)));
}
function syncOrientUI() {
  document.querySelectorAll('#orientHome button, #orientBar button, .pip-orient button').forEach(b => {
    b.classList.toggle('on', b.dataset.orient === S.orient);
  });
}
function deviceKey(x) { return x.kind === 'lan' ? (x.host + ':' + x.port) : ('rtc:' + x.code); }
function currentDeviceKey() {
  if (S.mode === 'lan' && S.lan) return 'lan:' + S.lan.host + ':' + S.lan.port;
  if (S.mode === 'rtc' && S.code) return 'rtc:' + S.code;
  return null;
}
function loadSavedRot() {
  const k = currentDeviceKey();
  const d = (store.get('devices', []) || []).find(x => deviceKey(x) === k);
  S.rot = (d && [0, 90, 180, 270].includes(+d.rot)) ? +d.rot : 0;
  if (d && ['auto', 'portrait', 'landscape'].includes(d.orient)) S.orient = d.orient;
  syncOrientUI();
  applyRotation();
}
function phoneRotDeg(r) {
  const n = +r;
  if (!Number.isFinite(n)) return null;
  // APK currently sends Display.rotation (0–3); later builds may send degrees.
  if (Math.abs(n) <= 3) return n * 90;
  return n;
}
function applyPhoneSize(m) {
  if (!m) return;
  const w = +m.w || +m.width, h = +m.h || +m.height;
  if (w > 0 && h > 0) { S.vw = w; S.vh = h; applyRotation(); }
  if (m.rot != null) S.phoneRot = phoneRotDeg(m.rot); // informational only — stream is already oriented
}
function setBlackout(on, opts) {
  S.blackout = !!on;
  const btn = $('bBlack');
  if (btn) {
    btn.classList.toggle('on', S.blackout);
    btn.title = S.blackout ? 'Phone screen is blacked out — click or press ' + shortcutHint() + 'B to restore' : 'Blackout phone screen (' + shortcutHint() + 'B)';
    btnIcon('bBlack', S.blackout ? 'blackout-off' : 'blackout-on');
  }
  if (!(opts && opts.fromPhone)) {
    if (hasRoot('screenoff')) rootSet('screenoff', S.blackout, true); else
    ackedSend('blackout', { t: 'blackout', on: S.blackout }, { ms: 1500, onFail: () => { toast('The phone did not confirm blackout (tried twice)', 4000); setBlackoutUi(!S.blackout); } });
    toast(S.blackout ? 'Phone screen dimmed' : 'Phone screen restored');
  }
}
/* Root options advertised by the phone (hello.caps.root / caps.rootOpts[{id,label,on}]) */
S.rootOpts = [];
const hasRoot = id => S.rootOpts.some(o => o.id === id);
function setRootCaps(caps) {
  const ROOT_LABELS = {
    screenoff: 'Turn the screen off', input: 'Root input injection (lower latency)', gamepad: 'Virtual gamepad',
    audio: 'Route / capture audio', noprompt: 'Skip permission prompts', autosetup: 'Auto-setup',
    refresh: 'Refresh capture', perf: 'Performance governor (disable thermal throttle)',
    injectinput: 'Root input injection (lower latency)', uinputpad: 'Virtual gamepad',
    nodoze: 'Keep the phone awake', stayon: 'Keep the screen on',
    dex: 'Desktop mode (DeX)', match: 'Match viewer screen', bypass: 'Bypass charging (power the phone directly)',
  };
  S.rootOpts = caps && caps.root && Array.isArray(caps.rootOpts) ? caps.rootOpts.filter(o => o && o.id).map(o => ({ id: String(o.id), label: String(o.label || ROOT_LABELS[o.id] || o.id), on: !!o.on })) : [];

  $('bRoot').hidden = !(caps && caps.root); renderRoot();
}
function renderRoot() {
  const box = $('rootList'); box.innerHTML = '';
  if (!S.rootOpts.length) { box.textContent = 'The phone did not advertise any root options.'; return; }
  S.rootOpts.forEach(o => {
    const l = document.createElement('label'), i = document.createElement('input'); i.type = 'checkbox'; i.checked = o.on; i.dataset.id = o.id; i.disabled = !!o.pending;
    i.onchange = () => o.id === 'screenoff' ? setBlackout(i.checked) : rootSet(o.id, i.checked);
    l.append(i, ' ' + o.label + (o.pending && isHidRoot(o) ? ' (Setting up…)' : '')); box.appendChild(l);
  });
}
const isHidRoot = o => !!(o && (o.id === 'hid' || /real keyboard/i.test(o.label || '')));
function rootSet(id, on, fromBlackout) {
  const o = S.rootOpts.find(x => x.id === id); if (!o) return;
  o.pending = true; renderRoot();
  const slow = isHidRoot(o);
  ackedSend('root:' + id, Object.assign({ t: 'root', id, on: !!on }, id === 'match' ? viewerSize() : {}), { ms: slow ? 12000 : 1500, tries: slow ? 1 : 2, onFail: () => {
    if (!o.pending) return; o.pending = false; renderRoot();
    if (id === 'screenoff') { sendInput({ t: 'blackout', on: !!on }); setBlackoutUi(!!on); } else toast('No reply from the phone for "' + o.label + '"' + (slow ? '' : ' (tried twice)'), 4000);
  } });
}
function rootSync(id, on) { const o = S.rootOpts.find(x => x.id === id); if (o) { o.on = on; o.pending = false; ackDone('root:' + id); renderRoot(); } }
function onRootReply(m) {
  const o = S.rootOpts.find(x => x.id === m.id); if (!o) return;
  if (m.pending) { o.pending = true; renderRoot(); return; } // keep waiting (up to 12s for hid) for the final reply
  ackDone('root:' + m.id); o.pending = false;
  if (m.ok === false) {
    toast('Root: ' + (o.label) + ' failed' + (m.err ? ' — ' + m.err : ''), 4000);
    if (m.id === 'screenoff') { sendInput({ t: 'blackout', on: !!m.on }); setBlackoutUi(!!m.on); } // fallback to the normal blackout
  } else {
    o.on = m.on != null ? !!m.on : o.on; if (m.id === 'screenoff') setBlackoutUi(o.on);
    if (m.id === 'bypass') toast(m.err ? 'Bypass charging off: ' + m.err : !o.on ? 'Bypass charging off' : m.verified ? 'Bypass charging on' + (m.method ? ' (' + m.method + ')' : '') : m.plugged === false ? 'Bypass charging armed: plug in the charger' : 'Bypass charging on (not verified yet)', 3500);
  }
  renderRoot();
}
function setBlackoutUi(on) { S.blackout = !!on; const btn = $('bBlack'); btn.classList.toggle('on', S.blackout); btnIcon('bBlack', S.blackout ? 'blackout-off' : 'blackout-on'); }
function toggleBlackout() { setBlackout(!S.blackout); }

/* ---------------- Desktop mode (DeX / Android desktop virtual display) ---------------- */
function pcMode() { return !!(S.desktop || S.hid); } // keyboard + mouse go through as a real PC would send them
const shortcutHint = () => pcMode() ? 'Ctrl+Alt+' : 'Alt+';
function refreshShortcutTitles() {
  const a = shortcutHint();
  const set = (id, t) => { const el = $(id); if (el) el.title = t; };
  const k = act => a + scLabel(prefs.keys[act]);
  set('bAudio', 'Phone sound (' + k('mute') + ')');
  set('bLock', 'Pointer-lock camera (' + k('lock') + ')');
  set('bPip', 'Pop out picture-in-picture (' + k('pip') + ')');
  set('bBlack', S.blackout ? 'Phone screen is blacked out — click or press ' + k('blackout') + ' to restore' : 'Blackout phone screen (' + k('blackout') + ')');
  set('bRot', 'Rotate view (' + k('rotate') + ')');
  const KBD_ACT = { R: 'rotate', P: 'pip', B: 'blackout', M: 'mute', '`': 'lock' };
  document.querySelectorAll('kbd[data-k]').forEach(el => { const act = KBD_ACT[el.dataset.k]; el.textContent = act ? k(act) : a + el.dataset.k; });
}
function showDesktopBtn() {
  const b = $('bDesk');
  if (b) b.hidden = !(S.desktopCap || FORCE_DESKTOP);
  const c = $('bCursor');
  if (c) { c.hidden = !S.desktop; c.classList.toggle('on', !!S.showCursor); }
  const row = $('deskScaleRow');
  if (row) row.hidden = !(S.desktop || S.desktopWant);
  syncDeskScaleUI();
}
function setDesktopCaps(caps) {
  S.desktopCap = !!(caps && caps.desktop) || FORCE_DESKTOP;
  showDesktopBtn();
  if (!S.desktopCap && !FORCE_DESKTOP && (S.desktop || S.desktopWant)) applyDesktop(false, true);
}
/* Requested virtual-display size from a CSS pixel screen/view size and devicePixelRatio.
   Keeps exact aspect, even numbers, long side at least 1920 and at most 1920 (a smaller Chromebook
   viewport such as 1366×768 is upscaled so DeX UI is not huge), min width 1280 when that does not
   break the cap or the aspect. Also stays inside the APK 1.4.0 clamp box 640..3840 × 480..2160. */
function desktopSize(sw, sh, dpr) {
  dpr = (dpr == null || !isFinite(+dpr) || +dpr <= 0) ? 1 : +dpr;
  let w = Math.max(1, (+sw || 1) * dpr), h = Math.max(1, (+sh || 1) * dpr);
  // Long side is at least 1920 (a Chromebook CSS size like 1366×768 is too small for DeX) and at most 1920 (existing cap). Density is the phone's job.
  const MAX_LONG = 1920, MIN_LONG = 1920, MIN_W = 1280, MAX_W = 3840, MAX_H = 2160, MIN_AW = 640, MIN_AH = 480;
  let scale = 1;
  const long = Math.max(w, h);
  if (long > MAX_LONG) scale = Math.min(scale, MAX_LONG / long);
  if (w * scale > MAX_W) scale = Math.min(scale, MAX_W / w);
  if (h * scale > MAX_H) scale = Math.min(scale, MAX_H / h);
  w *= scale; h *= scale;
  const long2 = Math.max(w, h);
  if (long2 < MIN_LONG) {
    const up = MIN_LONG / long2;
    if (w * up <= MAX_W && h * up <= MAX_H) { w *= up; h *= up; }
  }
  if (w < MIN_W) {
    const up = MIN_W / w;
    if (Math.max(w * up, h * up) <= MAX_LONG + 0.5 && w * up <= MAX_W && h * up <= MAX_H) { w *= up; h *= up; }
  }
  const even = v => Math.max(2, Math.round(v / 2) * 2);
  let rw = even(w), rh = even(rw * (h / w));
  rw = Math.min(MAX_W, Math.max(MIN_AW, rw)); if (rw % 2) rw -= 1;
  rh = Math.min(MAX_H, Math.max(MIN_AH, rh)); if (rh % 2) rh -= 1;
  return { w: rw, h: rh };
}
function targetDesktopSize() {
  if (isFs()) return desktopSize(screen.width, screen.height, window.devicePixelRatio || 1);
  const box = $('view') || $('stage');
  const w = (box && box.clientWidth) || window.innerWidth || screen.width;
  const h = (box && box.clientHeight) || window.innerHeight || screen.height;
  return desktopSize(w, h, window.devicePixelRatio || 1);
}
function maybeResendDesktop(immediate, override) {
  if (!S.desktop || S.desktopPending) return;
  const run = () => {
    S.deskResizeT = null;
    if (!S.desktop || S.desktopPending) return;
    const sz = override || targetDesktopSize();
    const pw = (S.deskReq && S.deskReq.w) || S.vw, ph = (S.deskReq && S.deskReq.h) || S.vh;
    if (pw > 0 && ph > 0) {
      const drift = Math.abs((pw / ph) - (sz.w / sz.h)) / (pw / ph);
      if (drift < 0.02) return; // aspect has not changed noticeably
    }
    requestDesktop(true, { size: sz });
  };
  clearTimeout(S.deskResizeT);
  if (immediate) run();
  else S.deskResizeT = setTimeout(run, 800);
}
function toggleDesktop() {
  if (!(S.desktopCap || FORCE_DESKTOP)) return;
  const on = !S.desktopWant;
  // Same user-gesture: go fullscreen now so the stream can fill the Chromebook screen immediately.
  if (on) {
    const st = $('stage');
    try { if (st && st.requestFullscreen && !isFs()) st.requestFullscreen(); } catch {}
  }
  requestDesktop(on, { fromScreen: on });
}
function requestDesktop(on, opts) {
  if (!(S.desktopCap || FORCE_DESKTOP)) return;
  S.desktopWant = !!on;
  S.desktopPending = true;
  const b = $('bDesk'); if (b) { b.classList.toggle('on', S.desktopWant); b.disabled = true; }
  const sz = on
    ? ((opts && opts.size) || (opts && opts.fromScreen ? desktopSize(screen.width, screen.height, window.devicePixelRatio || 1) : targetDesktopSize()))
    : { w: 1920, h: 1080 };
  if (on) S.deskReq = { w: sz.w, h: sz.h };
  const dmsg = { t: 'display', mode: S.desktopWant ? 'desktop' : 'phone', w: sz.w, h: sz.h };
  if (on) dmsg.scale = deskScale(); // APK 1.6.3+ DeX zoom; older APKs ignore it
  ackedSend('display', dmsg, { ms: 2000, onFail: () => {
    if (!S.desktopPending) return;
    S.desktopPending = false;
    if (b) b.disabled = false;
    S.desktopWant = S.desktop;
    if (b) b.classList.toggle('on', S.desktop);
    toast('No reply from the phone for display mode (tried twice)', 4000);
  } });
}
function onDisplayReply(m) {
  ackDone('display'); S.desktopPending = false;
  const b = $('bDesk'); if (b) b.disabled = false;
  if (m.ok === false) toast(m.err ? String(m.err) : 'Desktop mode failed', 4000);
  if (m.displayW > 0 && m.displayH > 0) { S.displayW = +m.displayW; S.displayH = +m.displayH; }
  if (m.dpi > 0) S.deskDpi = +m.dpi;
  if (m.w > 0 && m.h > 0) { S.vw = +m.w; S.vh = +m.h; }
  if ((m.w > 0 && m.h > 0) || (m.displayW > 0 && m.displayH > 0)) applyRotation();
  // APK 1.4.0: `mode` is the mode now in effect, including after a late setup failure
  // (`{t:'display', mode:'phone', ok:false, err}` sent seconds after an initial ok:true).
  // APK 1.6.3 may send this reply twice (immediate, then verified with displayW/displayH/dpi).
  if (m.mode === 'desktop' || m.mode === 'phone') {
    applyDesktop(m.mode === 'desktop', m.ok === false);
    return;
  }
  if (m.ok === false) {
    S.desktopWant = S.desktop;
    if (b) b.classList.toggle('on', S.desktop);
  }
}
function applyDesktop(on, silent) {
  on = !!on;
  const prev = S.desktop;
  if (prev !== on) releaseAll();
  S.desktop = on; S.desktopWant = on;
  if (on && !prev) {
    S.prevOrient = S.orient;
    setOrient('landscape', true);
    if (S.edit) { S.edit = false; const mp = $('mapper'), e = $('bEdit'); if (mp) mp.hidden = true; if (e) e.classList.remove('on'); }
  } else if (!on && prev && S.prevOrient) {
    setOrient(S.prevOrient, true);
    S.prevOrient = null;
  }
  if (!on) { S.displayW = S.displayH = 0; S.deskDpi = 0; }
  refreshDesktopUi();
  applyRotation();
  renderLayout();
  syncKeyboardLock();
  if (!silent && prev !== on) toast(on ? 'Desktop mode' : 'Phone screen mode');
}
function refreshDesktopUi() {
  const stage = $('stage');
  if (stage) {
    stage.classList.toggle('desk', !!S.desktop);
    stage.classList.toggle('show-cursor', !!(S.desktop && S.showCursor));
  }
  const b = $('bDesk');
  if (b) { b.classList.toggle('on', !!S.desktopWant); b.hidden = !(S.desktopCap || FORCE_DESKTOP); }
  const ed = $('bEdit'); if (ed) ed.hidden = !!(S.desktop || S.hid);
  if (S.desktop && $('mapper')) $('mapper').hidden = true;
  if (b) btnIcon('bDesk', S.desktop ? 'phone' : 'desktop');
  btnIcon('bCursor', S.showCursor ? 'cursor-hide' : 'cursor-show');
  if (stage) stage.classList.toggle('hid', !!S.hid);
  showDesktopBtn();
  syncFitUI();
  refreshShortcutTitles();
}
function setFit(mode, silent) {
  if (!['fit', 'fill', 'stretch'].includes(mode)) return;
  S.fitPref = mode; store.set('fit', mode);
  syncFitUI(); applyRotation();
  if (!silent) toast(({ fit: 'Fit — show the whole picture', fill: 'Fill — crop to fill the screen', stretch: 'Stretch — fill, may distort' })[mode]);
}
function syncFitUI() {
  const cur = effectiveFit();
  document.querySelectorAll('#fitBar button').forEach(b => b.classList.toggle('on', b.dataset.fit === cur));
}
function deskScale() {
  const v = S.deskScale || store.get('deskScale', 'normal');
  return (v === 'small' || v === 'large') ? v : 'normal';
}
function syncDeskScaleUI() {
  const cur = deskScale();
  document.querySelectorAll('#deskScaleBar button').forEach(b => b.classList.toggle('on', b.dataset.scale === cur));
}
function setDeskScale(scale, silent) {
  if (!['small', 'normal', 'large'].includes(scale)) return;
  S.deskScale = scale; store.set('deskScale', scale); syncDeskScaleUI();
  if (S.desktop || S.desktopWant) requestDesktop(true, { size: (S.deskReq && S.deskReq.w) ? S.deskReq : targetDesktopSize() });
  if (!silent) toast(scale === 'small' ? 'DeX: larger UI' : scale === 'large' ? 'DeX: smaller UI' : 'DeX: normal UI');
}
function toggleLocalCursor() {
  S.showCursor = !S.showCursor; store.set('showCursor', S.showCursor); refreshDesktopUi();
}
async function syncKeyboardLock() {
  const k = navigator.keyboard;
  if (!k) return;
  try {
    if (pcMode() && isFs() && k.lock) await k.lock(['Escape', 'Tab', 'MetaLeft', 'MetaRight', 'AltLeft', 'AltRight', 'ControlLeft', 'ControlRight']);
    else if (k.unlock) k.unlock();
  } catch {}
}

/* ---------------- PC input (hid): keyboard + mouse act like a real external keyboard and mouse on the phone ---------------- */
const hidKey = () => 'hid:' + (currentDeviceKey() || 'x');
function showHidBtn() { const b = $('bHid'); if (b) b.hidden = !(S.hidCap || FORCE_HID); }
function setHidCaps(caps) {
  S.hidCap = !!(caps && caps.hid) || FORCE_HID; showHidBtn();
  if (!S.hidCap && (S.hid || S.hidWant)) applyHid(false, true);
  else if (S.hidCap && !S.hid && !S.hidWant && store.get(hidKey(), false)) requestHid(true);
}
function toggleHid() { if (!(S.hidCap || FORCE_HID)) return; requestHid(!S.hidWant); }
function requestHid(on) {
  S.hidWant = !!on;
  const b = $('bHid'); if (b) { b.classList.toggle('on', S.hidWant); b.disabled = true; b.classList.add('busy'); b.title = 'Setting up…'; b.setAttribute('aria-label', 'Setting up…'); }
  ackedSend('input', { t: 'hid', on: !!on }, { ms: 12000, tries: 1, onFail: () => {
    S.hidWant = S.hid; syncHidUi(); toast('No reply from the phone for PC input', 4000);
  } });
}
/* The phone answers a {t:'hid',on} request with {t:'hid',on,ok,err,backend} and also with the alias {t:'input',mode,ok,err,backend}.
   APK 1.5.2+ may first send {ok:true, pending:true, backend:'starting'}; that is not the final state — keep "Setting up…" and the 12s timer. */
function onInputReply(m) {
  const on = m.t === 'hid' ? !!m.on : m.mode === 'hid';
  if (m.pending) return; // keep waiting for the final reply
  const pending = ackDone('input');
  if (m.backend) S.hidBackend = m.backend;
  if (m.ok === false) { if (pending || S.hidWant !== S.hid) { S.hidWant = S.hid; syncHidUi(); toast(m.err ? String(m.err) : 'PC input failed', 4000); } return; }
  if (on === S.hid) { S.hidWant = S.hid; syncHidUi(); return; }
  applyHid(on);
  if (on && m.backend === 'inject') toast('PC input is using the fallback injector' + (m.err ? ': ' + m.err : ''), 4000);
  if (on && m.backend === 'a11y') toast('PC input is using accessibility fallback (not a real keyboard)' + (m.err ? ': ' + m.err : ''), 4000);
}
function applyHid(on, silent) {
  on = !!on; const prev = S.hid;
  if (prev !== on) releaseAll();
  S.hid = on; S.hidWant = on;
  if (!silent) store.set(hidKey(), on);
  if (on && S.edit) toggleEdit();
  if (!on && S.lock && !S.desktop && document.pointerLockElement) document.exitPointerLock();
  syncHidUi();
  renderLayout(); syncKeyboardLock(); refreshShortcutTitles();
  if (!silent && prev !== on) toast(on ? 'PC input on: click the picture to capture the mouse (Esc releases)' : 'Touch input', 3000);
}
function syncHidUi() {
  const b = $('bHid'); if (b) {
    b.disabled = false; b.classList.remove('busy'); b.classList.toggle('on', !!S.hidWant);
    b.title = 'PC input: keyboard and mouse act like a real keyboard and mouse on the phone';
    b.setAttribute('aria-label', 'PC input');
  }
  refreshDesktopUi();
}

/* ---------------- Sending input ---------------- */
function sendInput(o, opts) {
  S.nOut = (S.nOut || 0) + 1;
  if (S.mode === 'rtc') {
    const wantFast = !(opts && opts.reliable) && ((o.t === 'touch' && o.a === 'move') || o.t === 'pad' || (o.t === 'mouse' && (o.a === 'move' || o.a === 'rel')));
    const f = wantFast && S.fast && S.fast.readyState === 'open' ? S.fast : S.dc; // unordered/lossy channel for moves
    if (f && f.readyState === 'open') f.send(JSON.stringify(o));
  }
  else if (S.mode === 'lan' && S.lan) S.lan.sendInput(o);
}
/* Every touch message carries `seq` (counts the downs of that id) so the phone can drop a stale unordered move that
   arrives after an up/down re-centre; moves also carry `ts` (ms, performance.now) and optionally `pts` (the intermediate
   coalesced points since the previous message). The first move after a down goes on the reliable channel so it can
   never overtake its own down. */
const touchSeq = new Map(), touchFresh = new Set();
function touch(a, x, y, id = 0, reliable = false, extra = null) {
  x = clamp(+x || 0); y = clamp(+y || 0);
  let seq = touchSeq.get(id) || 0;
  if (a === 'down') { seq++; touchSeq.set(id, seq); touchFresh.add(id); }
  const m = { t: 'touch', a, x: +x.toFixed(4), y: +y.toFixed(4), id, seq };
  let rel = !!reliable;
  if (a === 'move') {
    m.ts = extra && extra.ts != null ? extra.ts : T();
    if (extra && extra.pts && extra.pts.length) m.pts = extra.pts;
    if (touchFresh.has(id)) { rel = true; touchFresh.delete(id); }
  } else if (a !== 'down') touchFresh.delete(id);
  sendInput(m, rel ? { reliable: true } : undefined);
}
/* Toggle messages that expect a reply: sent on the reliable channel, resent once if nothing comes back, then onFail. */
function ackedSend(key, msg, o = {}) {
  ackDone(key);
  const rec = { key, tries: 0 };
  const attempt = () => {
    rec.tries++;
    sendInput(msg, { reliable: true });
    rec.t = setTimeout(() => {
      if (S.acks.get(key) !== rec) return;
      if (rec.tries < (o.tries || 2)) { diag('retry', key); attempt(); return; }
      S.acks.delete(key); diag('noack', key);
      if (o.onFail) o.onFail('no reply');
    }, o.ms || 1500);
  };
  S.acks.set(key, rec); attempt();
}
function ackDone(key) { const r = S.acks.get(key); if (r) { clearTimeout(r.t); S.acks.delete(key); } return !!r; }
const keyMsg = (a, code, key) => sendInput({ t: 'key', a, code, key });

/* ---------------- Signaling ---------------- */
function iceServers() {
  // Local mode keeps STUN (harmless, adds srflx) while the browser is online; only ?local=1&nostun=1 or the Settings
  // "local only" switch gives host candidates only. The phone's candidates are never filtered (see the ice handler).
  if (settings.localOnly || (LOCAL_MODE && params.get('nostun') === '1') || (LOCAL_MODE && navigator.onLine === false)) return [];
  const s = [{ urls: settings.stun || 'stun:stun.l.google.com:19302' }];
  if (settings.turn) s.push({ urls: settings.turn, username: settings.tu, credential: settings.tc });
  return s;
}
class Signal {
  constructor(code, onmsg, onstate) { this.code = code; this.onmsg = onmsg; this.onstate = onstate; this.open(); }
  open() {
    this.closed = false;
    if (settings.sig === 'own') { this.openOwn(); return; }

    // Public pub/sub relay (ntfy.sh): topic = rplay-<code>. Publish is HTTP POST and must
    // not wait for the WebSocket — school filters often block wss:// while allowing https://.
    this.base = (settings.ntfy || 'https://ntfy.sh').replace(/\/$/, '');
    this.topic = 'rplay-' + this.code;
    this.gotPeer = false;
    this.parts = {};
    this.seenIds = new Set();
    this.lastId = null;
    this.transport = null;
    this.since = Math.floor(Date.now() / 1000);
    this.listenWs();
    this.wsTimer = setTimeout(() => { if (!this.closed && this.transport !== 'ws') this.fallbackFromWs(); }, 4000);
    this.hello();
    this.helloT = setInterval(() => { if (!this.closed && !this.gotPeer) this.hello(); }, 4000);
  }
  sinceParam() { return this.lastId || String(this.since); }
  listenWs() {
    const url = this.base.replace(/^http/, 'ws') + '/' + this.topic + '/ws?since=' + encodeURIComponent(this.sinceParam());
    try { this.ws = new WebSocket(url); } catch (e) { this.fallbackFromWs(); return; }
    this.ws.onopen = () => {
      if (this.closed) { try { this.ws.close(); } catch {} return; }
      this.transport = 'ws';
      clearTimeout(this.wsTimer);
      this.onstate('open', { transport: 'ws' });
    };
    this.ws.onmessage = e => { let env; try { env = JSON.parse(e.data); } catch { return; } this.handleEnv(env); };
    this.ws.onerror = () => { /* close / 4s timer decide the fallback */ };
    this.ws.onclose = () => {
      if (this.closed) return;
      if (this.transport === 'ws') { this.transport = null; this.listenSse(); }
      else if (this.transport !== 'sse' && this.transport !== 'poll') this.fallbackFromWs();
    };
  }
  fallbackFromWs() {
    if (this.closed || this.transport === 'ws' || this.transport === 'sse' || this.transport === 'poll') return;
    clearTimeout(this.wsTimer);
    try { if (this.ws) { this.ws.onclose = this.ws.onerror = this.ws.onmessage = this.ws.onopen = null; this.ws.close(); } } catch {}
    this.ws = null;
    this.listenSse();
  }
  listenSse() {
    if (this.closed || this.transport === 'ws' || this.transport === 'sse' || this.transport === 'poll') return;
    const url = this.base + '/' + this.topic + '/sse?since=' + encodeURIComponent(this.sinceParam());
    try { this.es = new EventSource(url); } catch (e) { this.listenPoll(); return; }
    this.sseTimer = setTimeout(() => { if (!this.closed && this.transport !== 'sse') { this.dropSse(); this.listenPoll(); } }, 4000);
    this.es.onopen = () => {
      if (this.closed) { this.dropSse(); return; }
      clearTimeout(this.sseTimer);
      this.transport = 'sse';
      this.onstate('open', { transport: 'sse' });
    };
    this.es.onmessage = e => { let env; try { env = JSON.parse(e.data); } catch { return; } this.handleEnv(env); };
    this.es.onerror = () => {
      if (this.closed) return;
      if (this.transport !== 'sse') { clearTimeout(this.sseTimer); this.dropSse(); this.listenPoll(); }
      else if (this.es && this.es.readyState === 2) { this.dropSse(); this.listenPoll(); }
    };
  }
  dropSse() { clearTimeout(this.sseTimer); try { if (this.es) this.es.close(); } catch {} this.es = null; if (this.transport === 'sse') this.transport = null; }
  listenPoll() {
    if (this.closed || this.transport === 'ws' || this.transport === 'sse') return;
    if (this.transport !== 'poll') { this.transport = 'poll'; this.onstate('open', { transport: 'poll' }); }
    const tick = async () => {
      if (this.closed) return;
      try {
        const r = await fetch(this.base + '/' + this.topic + '/json?poll=1&since=' + encodeURIComponent(this.sinceParam()));
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const text = await r.text();
        for (const line of text.split('\n')) {
          if (!line.trim()) continue;
          let env; try { env = JSON.parse(line); } catch { continue; }
          this.handleEnv(env);
        }
      } catch (e) {
        if (!this.closed) this.onstate('error', { error: e.message || String(e) });
      }
      if (!this.closed) this.pollT = setTimeout(tick, 1000);
    };
    tick();
  }
  handleEnv(env) {
    if (!env || typeof env !== 'object') return;
    if (env.id) {
      if (this.seenIds.has(env.id)) return;
      this.seenIds.add(env.id);
      this.lastId = env.id;
      if (this.seenIds.size > 300) { const it = this.seenIds.values(); for (let i = 0; i < 50; i++) this.seenIds.delete(it.next().value); }
    }
    if (env.event !== 'message') return;
    let m; try { m = JSON.parse(env.message); } catch { return; }
    if (!m || m.from !== 'phone') return;
    if (m.type === 'bye') {
      this.gotPeer = false;
      clearInterval(this.helloT);
      this.helloT = null;
      this.hello();
      this.helloT = setInterval(() => { if (!this.closed && !this.gotPeer) this.hello(); }, 4000);
      this.onmsg({ type: 'peer-left' });
      return;
    }
    if (m.type === 'pending' || m.type === 'denied') {
      // APK 1.1.0 sends pending (Allow prompt, 30s) or denied (user deny or timeout). Stop repeating pair.
      this.gotPeer = true; clearInterval(this.helloT); this.helloT = null;
      this.onmsg({ type: m.type });
      return;
    }
    if (!this.gotPeer) { this.gotPeer = true; clearInterval(this.helloT); this.helloT = null; } // stop repeat pair; a pair >5s after the last one resets the phone
    if (m.type === 'pair') return;
    if (m.type === 'offer') {
      this.parts = this.parts || {};
      if (m.n > 1) {
        const p = this.parts[m.cid] = this.parts[m.cid] || [];
        p[m.i] = m.sdp;
        if (p.filter(x => x != null).length < m.n) return;
        delete this.parts[m.cid];
        this.onmsg({ type: 'offer', sdp: p.join('') });
      } else this.onmsg({ type: 'offer', sdp: m.sdp });
    } else if (m.type === 'ice' && m.candidate) this.onmsg({ type: 'ice', candidate: m.candidate });
  }
  /* Ask the phone to (re)offer: used when a session dropped and no recovery offer came. Same bid = rejoin without Allow. */
  repair() {
    if (this.closed) return;
    if (settings.sig === 'own') { if (!this.ws || this.ws.readyState > 1) this.openOwn(); else this.send({ type: 'pair', code: this.code, role: 'web', bid: browserId(), ua: browserLabel() }); return; }
    this.gotPeer = false; clearInterval(this.helloT); this.hello();
    this.helloT = setInterval(() => { if (!this.closed && !this.gotPeer) this.hello(); }, 4000);
  }
  hello() { this.pub({ type: 'pair', role: 'web', bid: browserId(), ua: browserLabel() }); }
  // ntfy limits a message to 4096 bytes, so long SDP strings are split into chunks {cid,i,n,sdp:<part>} (see PROTOCOL.md)
  pub(o) {
    const post = async b => {
      const r = await fetch(this.base + '/' + this.topic, { method: 'POST', body: JSON.stringify(Object.assign({ from: 'web' }, b)) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
    };
    const run = async () => {
      try {
        if (o.sdp && o.sdp.length > 2800) {
          const cid = rnd(4), n = Math.ceil(o.sdp.length / 2800);
          for (let i = 0; i < n; i++) await post({ type: o.type, cid, i, n, sdp: o.sdp.slice(i * 2800, (i + 1) * 2800) });
        } else await post(o);
      } catch (e) {
        if (!this.closed) this.onstate('error', { error: e.message || String(e) });
      }
    };
    return run();
  }
  // Own-server / local phone: scheme follows the page (http→ws, https→wss). Try /ws, then /.
  ownUrls() {
    const proto = (location.protocol === 'https:' ? 'wss://' : 'ws://');
    if (settings.ws) {
      let u = settings.ws.trim();
      if (!/^wss?:\/\//i.test(u)) u = proto + u.replace(/^\/+/, '');
      if (/^wss?:\/\/[^/]+\/.+/i.test(u)) return [u]; // explicit path
      u = u.replace(/\/$/, '');
      return [u + '/ws', u + '/'];
    }
    const base = proto + location.host;
    return [base + '/ws', base + '/'];
  }
  openOwn() {
    this.ownQueue = this.ownUrls();
    this.tryOwn();
  }
  tryOwn() {
    const url = this.ownQueue.shift();
    if (!url) { this.onstate('error', { error: 'no signaling WebSocket' }); return; }
    this.ownOpened = false;
    try { this.ws = new WebSocket(url); } catch (e) { this.tryOwn(); return; }
    this.ws.onopen = () => {
      this.ownOpened = true;
      this.send({ type: 'pair', code: this.code, role: 'web', bid: browserId(), ua: browserLabel() });
      for (const q of (this.outq || []).splice(0)) this.ws.send(JSON.stringify(q));
      this.onstate('open');
    };
    this.ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } this.onmsg(m); };
    this.ws.onclose = () => {
      if (this.closed) return;
      if (!this.ownOpened && this.ownQueue.length) return this.tryOwn();
      this.onstate(this.ownOpened ? 'closed' : 'error');
    };
    this.ws.onerror = () => { /* close handler decides fallback vs error */ };
  }
  send(m) {

    if (settings.sig === 'own') {
      if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
      else if (m.type !== 'pair') { (this.outq = this.outq || []).push(m); if (this.outq.length > 300) this.outq.shift(); } // trickled ICE etc. wait for the socket
      return;
    }
    if (m.type === 'answer' || m.type === 'ice') this.pub(m);
  }
  close() {
    this.closed = true; this.ownQueue = [];
    clearInterval(this.hb); clearInterval(this.helloT); clearTimeout(this.wsTimer); clearTimeout(this.sseTimer); clearTimeout(this.pollT);
    try { if (this.ws) this.ws.close(); } catch {}
    try { if (this.es) this.es.close(); } catch {}
    this.ws = null; this.es = null;
  }
}


/* ---------------- WebRTC session ---------------- */
function caps() { const r = RTCRtpReceiver.getCapabilities('video'); return r ? r.codecs : []; }
/* ---- Codec preference on the answer side ----
   Auto: AV1 > H.265 > VP9 > H.264, a better codec only when the browser reports it decodes it power-efficiently/smoothly
   (navigator.mediaCapabilities.decodingInfo, type 'webrtc'); otherwise H.264, High profile first. 'h264' setting: H.264 only. */
const CODEC_ORDER = ['video/av1', 'video/h265', 'video/vp9', 'video/h264'];
/* Chromebooks: hardware H.264 is the lowest-latency decode path, and AV1/VP9/H.265 there are often a slower or software path even when
   the browser calls them "smooth". `?cros=1` / `?cros=0` force the detection (tests). */
const IS_CHROMEOS = params.get('cros') ? params.get('cros') === '1' : /\bCrOS\b/.test(navigator.userAgent || '');
function h264Rank(c) {
  const f = (c.sdpFmtpLine || '').toLowerCase(), m = /profile-level-id=([0-9a-f]{6})/.exec(f), prof = m ? m[1].slice(0, 2) : '';
  return (prof === '64' ? 0 : prof === '4d' ? 1 : prof === '42' ? 2 : 3) * 2 + (/packetization-mode=1/.test(f) ? 0 : 1);
}
function rankCodecs(codecs, hw, mode) {
  const mime = c => String(c.mimeType || '').toLowerCase();
  const score = c => {
    const m = mime(c), i = CODEC_ORDER.indexOf(m);
    if (/rtx|red$|ulpfec|flexfec/.test(m)) return 100;
    if (mode === 'h264') return m === 'video/h264' ? 0 : 50;
    if (i >= 0 && m !== 'video/h264' && hw && hw[m]) return i;
    if (m === 'video/h264') return 10;
    return 20 + (i < 0 ? 5 : i);
  };
  return codecs.map((c, i) => [c, i]).sort((a, b) => (score(a[0]) - score(b[0])) || (mime(a[0]) === 'video/h264' ? h264Rank(a[0]) - h264Rank(b[0]) : 0) || (a[1] - b[1])).map(x => x[0]);
}
async function hwDecodable(mimes, w, h) {
  const out = {}, mc = navigator.mediaCapabilities; if (!mc || !mc.decodingInfo) return out;
  await Promise.all(mimes.map(async m => {
    try { const r = await mc.decodingInfo({ type: 'webrtc', video: { contentType: m, width: w || 1920, height: h || 1080, bitrate: 20e6, framerate: 60 } }); out[m.toLowerCase()] = !!(r && r.supported && r.powerEfficient); } // powerEfficient only: "smooth" alone can be a software decoder
    catch { out[m.toLowerCase()] = false; }
  }));
  return out;
}
async function preferCodecs(tr) {
  const all = caps(), mode = settings.codec === 'h264' ? 'h264' : 'auto';
  const better = [...new Set(all.map(c => c.mimeType).filter(m => /^video\/(av1|h265|vp9)$/i.test(m)))];
  const hw = mode === 'auto' && !IS_CHROMEOS ? await hwDecodable(better, S.vw || 1920, S.vh || 1080) : {}; // ChromeOS: H.264 first, the rest behind it
  S.codecHw = hw;
  try { tr.setCodecPreferences(rankCodecs(all, hw, mode)); } catch (e) { dbg('setCodecPreferences', e); }
}
/* "Weak decoder": a Chromebook, or a browser that does not decode 1440p60 H.264 power-efficiently (no hardware decode). Auto then stays at 1080p60. */
async function probeWeakDecode() {
  if (S.weakDecode !== undefined) return S.weakDecode;
  let weak = IS_CHROMEOS;
  if (!weak) {
    const mc = navigator.mediaCapabilities;
    if (mc && mc.decodingInfo) {
      try { const r = await mc.decodingInfo({ type: 'webrtc', video: { contentType: 'video/H264', width: 2560, height: 1440, bitrate: 30e6, framerate: 60 } }); weak = !(r && r.supported && r.powerEfficient); }
      catch { weak = false; }
    }
  }
  S.weakDecode = weak; diag('decode', (IS_CHROMEOS ? 'ChromeOS' : 'browser') + (weak ? ': weak decoder, Auto capped at 1080p60' : ': hardware H.264 decode, Auto may use 1440p'));
  return weak;
}
const RECONNECT_MS = 30000, STALE_MS = 6000;
function showReconn(t) { const el = $('reconn'); if (!el) return; $('reconnText').textContent = t; el.hidden = false; }
function endReconn() {
  const r = S.reconn; if (r) { clearTimeout(r.timer); clearTimeout(r.nudge); }
  S.reconn = null; S.stale = false; const el = $('reconn'); if (el) el.hidden = true;
}
/* The connection dropped while a session was up: let go of every key/finger/button, show Reconnecting…, and wait for the
   phone's recovery (ICE restart or a fresh offer on the same code; the same browser id rejoins without Allow). */
function onDrop(reason) {
  if (S.mode !== 'rtc' || !S.up || S.reconn) return;
  diag('drop', reason); releaseAll();
  S.reconn = { t0: performance.now(), reason };
  showReconn('Reconnecting…');
  S.reconn.nudge = setTimeout(() => { S.sig && S.sig.repair && S.sig.repair(); }, 8000);
  S.reconn.timer = setTimeout(() => { if (!S.reconn) return; endSession(); setMsg('Connection lost. Start sharing again on the phone and reconnect.', true); }, RECONNECT_MS);
}
function resumeSession() {
  if (!S.reconn) return;
  endReconn(); toast('Reconnected'); diag('resume', '');
  if (S.hid) requestHid(true);
}
function checkStale() {
  if (!S.kaSeen || S.reconn || !S.up || S.mode !== 'rtc') return;
  const age = performance.now() - S.lastKa;
  if (age > 12000) return onDrop('no keepalive for ' + Math.round(age / 1000) + ' s');
  if (age > STALE_MS && !S.stale) { S.stale = true; releaseAll(); showReconn('Connection stale…'); diag('stale', Math.round(age)); }
  else if (age <= STALE_MS && S.stale) { S.stale = false; $('reconn').hidden = true; }
}
function startKeepalive() {
  clearInterval(S.kaT); S.kaN = 0;
  S.kaT = setInterval(() => {
    guard('keepalive', () => {
      if ((S.kaN++ & 1) === 0 && S.dc && S.dc.readyState === 'open') S.dc.send('{"t":"ka"}'); // browser keepalive every 2 s (PROTOCOL §8)
      checkStale();
    });
  }, 1000);
}
function startRtc(code) {
  teardown(true);
  S.mode = 'rtc'; S.code = code; S.phone = {}; S.vw = 0; S.vh = 0; S.phoneRot = null; S.up = false; S.rtcSess = null; S.kaSeen = false; S.stale = false;
  show('session'); $('connecting').classList.remove('hide'); conn(`Waiting for phone… enter code ${code} in the app`);
  armWait(WAIT_PHONE_MS, "The phone never answered. Make sure the app is sharing and shows code " + code + ", then tap Retry. If this is a school or work network, the filter may be blocking it.");
  loadSavedRot();
  const pending = [];
  let iceNoted = false;
  const iceFailed = force => {
    if ((iceNoted && !force) || S.up) return;
    iceNoted = true;
    const hint = settings.turn
      ? 'A TURN server is set in Settings, but the connection still failed. The network may be blocking media, or the TURN URL may be wrong.'
      : (LOCAL_MODE ? 'Check that the phone and this computer are on the same network (or USB tether), then retry.' : 'This network may be blocking WebRTC media (UDP/STUN). If you have a TURN server, add it in Settings and reconnect.');
    diag('ice', 'failed before the video link came up');
    connFail('Connected to phone but video link failed: tap Retry. ' + hint);
  };
  S.iceFailed = iceFailed;
  const makePc = () => {
    const pc = new RTCPeerConnection({ iceServers: iceServers() });
    S.pc = pc;
    pc.ontrack = e => {
      const st = e.streams[0] || (S.stream || (S.stream = new MediaStream()));
      if (!e.streams[0]) st.addTrack(e.track);
      S.stream = st; video.srcObject = st;
      try { if (e.track.kind === 'video') e.track.contentHint = 'motion'; } catch {} // screen motion, not a camera: favors frame rate / low delay in the decoder pipeline
      applyLatency();
      video.disableRemotePlayback = true; video.disablePictureInPicture = false;
      applyAudio();
      tryPlay();
      startFrameStats();
    };
    pc.ondatachannel = e => {
      if (S.pc !== pc) return;
      if (e.channel.label === 'input') bindChannel(e.channel);
      else if (e.channel.label === 'input-fast') { S.fast = e.channel; e.channel.onclose = () => { if (S.fast === e.channel) S.fast = null; }; e.channel.onmessage = ev => { try { onPhoneMsg(JSON.parse(ev.data)); } catch {} }; }
    };
    pc.onicecandidate = e => {
      if (!e.candidate) { diag('ice', 'local gathering finished'); return; }
      const c = e.candidate; diag('ice', 'local candidate ' + (c.type || '') + ' ' + (c.protocol || '') + ' ' + (c.address || (c.candidate || '').split(' ')[4] || ''));
      S.sig && S.sig.send({ type: 'ice', candidate: c.toJSON() }); // trickled straight away; queued by Signal if the socket is not open yet
    };
    pc.onicegatheringstatechange = () => diag('ice', 'gathering ' + pc.iceGatheringState);
    pc.onconnectionstatechange = () => {
      if (S.pc !== pc) return;
      const st = pc.connectionState; diag('pc', 'connection state ' + st);
      if (st === 'connecting' && !S.up) conn('Connecting…');
      if (st === 'failed' && !S.up) iceFailed();
      if (st === 'disconnected') {
        if (S.up) onDrop('connection disconnected');
        else { toast('Connection unstable…'); clearTimeout(S.discT); S.discT = setTimeout(() => { if (S.pc === pc && pc.connectionState !== 'connected') iceFailed(); }, 10000); }
      }
      if (st === 'connected') { clearTimeout(S.discT); if (S.up && S.reconn && S.dc && S.dc.readyState === 'open') resumeSession(); }
      if (st === 'failed' && S.up) onDrop('connection failed');
    };
    pc.oniceconnectionstatechange = () => { diag('ice', 'ice state ' + pc.iceConnectionState); if (S.pc === pc && pc.iceConnectionState === 'failed') iceFailed(); };
    return pc;
  };
  /* A fresh offer on a new session (new SDP session id): drop the dead peer connection and answer on a new one. */
  const adopt = () => {
    const old = S.pc;
    if (old) { old.onconnectionstatechange = old.oniceconnectionstatechange = old.onicecandidate = old.ondatachannel = old.ontrack = null; try { old.close(); } catch {} }
    const od = S.dc; if (od) { od.onopen = od.onclose = od.onmessage = null; try { od.close(); } catch {} } S.dc = null;
    const of = S.fast; if (of) { of.onclose = of.onmessage = null; try { of.close(); } catch {} } S.fast = null;
    pending.length = 0;
    return makePc();
  };
  makePc();
  S.sig = new Signal(code, async m => {
    try {
      if (m.type === 'offer') {
        const sdpStr = typeof m.sdp === 'string' ? m.sdp : ((m.sdp && m.sdp.sdp) || '');
        const sess = (/^o=\S+ (\d+) /m.exec(sdpStr) || [])[1] || null;
        let pc = S.pc;
        if (!pc || pc.connectionState === 'closed' || (S.rtcSess && sess && sess !== S.rtcSess)) pc = adopt();
        if (sess) S.rtcSess = sess;
        const sdp = typeof m.sdp === 'string' ? { type: 'offer', sdp: m.sdp } : m.sdp;
        S.pcPending = true;
        await pc.setRemoteDescription(sdp);
        if (!S.up) { conn('Connecting…'); clearTimeout(S.waitT); clearTimeout(S.mediaT); S.mediaT = setTimeout(() => { if (S.pc === pc && !S.up) iceFailed(); }, WAIT_MEDIA_MS); }
        else if (S.reconn) showReconn('Reconnecting…');
        for (const t of pc.getTransceivers()) if (t.receiver.track.kind === 'video') await preferCodecs(t);
        await probeWeakDecode();
        await pc.setLocalDescription(await pc.createAnswer());
        S.sig.send({ type: 'answer', sdp: pc.localDescription.sdp });
        S.pcPending = false;
        for (const c of pending.splice(0)) await pc.addIceCandidate(c).catch(e => diag('ice', 'addIceCandidate failed: ' + (e && e.message)));
      } else if (m.type === 'ice') {
        // Nothing is filtered: host (including .local mDNS names), srflx, prflx, relay and the end-of-candidates marker all go to the
        // peer connection. Candidates that arrive before the offer is applied wait in `pending` and are added right after setRemoteDescription.
        const cand = m.candidate;
        const cs = cand && (cand.candidate !== undefined ? cand.candidate : String(cand));
        if (cand) diag('ice', 'remote candidate ' + String(cs || 'end-of-candidates').split(' ').slice(4, 8).join(' '));
        if (!cand) { /* null end-of-candidates marker: nothing to add */ }
        else if (S.pc && S.pc.remoteDescription && !S.pcPending) await S.pc.addIceCandidate(cand).catch(e => diag('ice', 'addIceCandidate failed: ' + (e && e.message))); else pending.push(cand);
      } else if (m.type === 'peer-left') { toast('Phone left'); }
      else if (m.type === 'pending') onPending();
      else if (m.type === 'denied') onDenied();
      else if (m.type === 'error') { toast('Signaling: ' + m.error); }
    } catch (e) { S.pcPending = false; diag('signal', e && (e.stack || e)); dbg(e); if (!S.up) connFail('Could not set up the connection (' + e.message + '). Tap Retry.'); }
  }, (st, info) => {
    if (S.up) return;
    if (st === 'error') {
      const detail = (info && info.error) ? ' (' + info.error + ')' : '';
      conn(settings.sig === 'own' ? "Can't reach the signaling server " + (LOCAL_MODE ? 'on the phone — is RemotePlay running and on the same network?' : '') + detail : "Can't reach the pairing server (ntfy.sh) — network filter?" + detail);
    } else if (st === 'closed' && settings.sig === 'own') {
      conn('Lost the connection to the signaling server. Tap Retry.');
    } else if (st === 'open' && info && info.transport && S.pc && S.pc.connectionState === 'new') {
      const names = { ws: 'WebSocket', sse: 'SSE', poll: 'HTTP poll' };
      conn(`Waiting for phone… enter code ${code} in the app · via ${names[info.transport] || info.transport}`);
    }
  });
  clearInterval(S.statsT); S.statsT = setInterval(() => guard('stats', pollStats), 1000);
}
function bindChannel(dc) {
  S.dc = dc;
  dc.onopen = () => {
    if (S.dc !== dc) return;
    clearTimeout(S.waitT); clearTimeout(S.mediaT); clearTimeout(S.discT);
    const resumed = !!S.reconn || S.up;
    S.up = true; S.lastKa = performance.now(); S.stale = false;
    $('connecting').classList.add('hide'); applyAudio(); tryPlay(); if (S.audioOn) sendInput({ t: 'audio', on: true });
    if (resumed) { endReconn(); toast('Reconnected'); diag('resume', 'new data channel'); } else toast('Connected');
    applyProfile(S.profile, true); startLoops(); startKeepalive();
    if (resumed && S.hid) requestHid(true);
    showBar(true);
    // The signaling channel stays open for the whole session: the phone's recovery offers arrive through it.
  };
  dc.onclose = () => {
    if (S.mode !== 'rtc' || S.dc !== dc) return;
    if (S.up) onDrop('data channel closed');
    else if (S.rtcSess && S.iceFailed) S.iceFailed(true); // the phone answered, so signaling worked: this is a video-link (ICE) failure, not a disconnect
    else { endSession(); setMsg('Phone disconnected. Start sharing again on the phone, then connect.', true); }
  };
  dc.onmessage = e => { if (typeof e.data !== 'string') return; let m; try { m = JSON.parse(e.data); } catch { return; } onPhoneMsg(m); };
}

function onPhoneMsg(m) { guard('phone:' + (m && (m.t || m.type)), () => onPhoneMsgInner(m)); }
function onPhoneMsgInner(m) {
  if (m.t === 'ka') { S.lastKa = performance.now(); S.kaSeen = true; if (S.stale) { S.stale = false; if (!S.reconn) $('reconn').hidden = true; } if (S.reconn && S.dc && S.dc.readyState === 'open') resumeSession(); return; }
  if (m.t === 'pending') return onPending();
  if (m.t === 'denied' || m.type === 'denied') { if (S.mode === 'rtc') { endSession(); setMsg('The phone declined this connection, or the 30-second request timed out. Reconnect and Allow on the phone.', true); } return; }
  if (m.t === 'hello') {
    S.phone.name = m.name; S.phone.codecs = m.codecs; $('devName').textContent = m.name || 'Phone';
    applyPhoneSize(m);
    saveDevice({ kind: 'rtc', code: S.code, name: m.name || 'Android phone' });
    if (m.caps && m.caps.audio === false) setAudioAvailable(false);
    setRootCaps(m.caps);
    setDesktopCaps(m.caps);
    setHidCaps(m.caps);
    setQolCaps(m.caps, m);
  } else if (m.t === 'input' || m.t === 'hid') {
    onInputReply(m);
  } else if (m.t === 'apps' || m.t === 'launch' || m.t === 'fg' || m.t === 'orientation') {
    if (m.t === 'fg') { S.fg = m.pkg || null; S.fgLabel = m.label || null; S.profFg = S.fg; if (!$('appsPanel').hidden) renderApps(); if (!$('profPanel').hidden) renderProfiles(); }
    else if (m.t === 'apps') onAppsMsg(m);
    else if (m.t === 'launch') onLaunchReply(m);
  } else if (m.t === 'heat') {
    onHeatReply(m);
  } else if (m.t === 'profiles') {
    onProfilesMsg(m);
  } else if (m.t === 'profile') {
    onProfileEvent(m);
  } else if (m.t === 'quality') {
    applyQualityReply(m);
  } else if (m.t === 'touchreset') {
    updateTouchChip(m.touch); toast(m.ok === false ? 'Touch reset failed' + (m.touch === 'dead' ? ': enable the accessibility service' : '') : 'Touch reset', 3000);
  } else if (m.t === 'stats') {
    Object.assign(S.phone, m);
    if (m.heat && typeof m.heat === 'object') { if (m.heat.mode != null && S.heatModes.length) syncHeatUi(String(m.heat.mode)); }
    updatePowerHeat(m);
    applyPhoneSize(m);
    updateStatsBadge();
    const temp = m.tempC != null ? +m.tempC : (m.temp != null ? +m.temp : null);
    $('oTemp').textContent = temp != null && Number.isFinite(temp) ? temp.toFixed(0) + '°C' : '–';
    $('oBat').textContent = m.battery != null ? m.battery + '%' : '–';
    $('oHeat').hidden = !(temp >= 42);
    updateTouchChip(m.touch);
    { const dt = $('diagText'), db = $('diagBox'); if (dt && db && db.open) dt.value = diagReport(); } // live phone/site latency lines while the panel is open
    if (temp >= 42 && !onPhoneMsg.warned) { onPhoneMsg.warned = true; toast('Phone is getting hot (' + temp.toFixed(0) + '°C)', 4000); }
  } else if (m.t === 'audio' || m.type === 'audio') {
    ackDone('audio');
    if (m.available != null) setAudioAvailable(!!m.available);
    if (m.on != null) setAudio(!!m.on, { fromPhone: true });
  } else if (m.t === 'display') {
    onDisplayReply(m);
  } else if (m.t === 'root') {
    onRootReply(m);
  } else if ((m.t === 'blackout' || m.type === 'blackout') && m.on != null) {
    ackDone('blackout'); rootSync('screenoff', !!m.on); setBlackout(!!m.on, { fromPhone: true });
  } else if ((m.t === 'clip' || m.t === 'clipboard') && (m.text != null || m.content != null)) {
    navigator.clipboard && navigator.clipboard.writeText(m.text ?? m.content).then(() => toast('Phone clipboard copied'), () => {});
  } else if (m.t === 'file') {
    recvFile.begin(m);
  } else if (m.t === 'filechunk') recvFile.chunk(m);
  else if (m.t === 'fileend') recvFile.end(m);
}
const recvFile = {
  f: {}, begin(m) { this.f[m.id] = { m, parts: [] }; },
  chunk(m) { const f = this.f[m.id]; if (f) f.parts.push(Uint8Array.from(atob(m.data), c => c.charCodeAt(0))); },
  end(m) { const f = this.f[m.id]; if (!f) return; delete this.f[m.id]; download(new Blob(f.parts, { type: f.m.mime || 'application/octet-stream' }), f.m.name || 'file'); toast('Received ' + f.m.name); },
};
function connType(l, r) {
  const lt = l && l.candidateType, rt = r && r.candidateType;
  if (lt === 'relay' || rt === 'relay') return 'relay';
  if (lt === 'host' && rt === 'host') return 'lan';
  return 'direct';
}
function netBadge(t) {
  const b = $('netBadge'); if (!b) return; const prevNet = S.net; S.net = t;
  if (prevNet !== t && $('bQuality') && $('bQuality').value === 'auto') setTimeout(sendQuality, 0); // Auto picks a higher resolution on a wired / local link
  const L = { lan: ['Wired/LAN direct', 'Direct local connection (same network, USB tether or hotspot) — lowest latency'], direct: ['Direct', 'Direct peer-to-peer connection through NAT'], relay: ['Relayed', 'Traffic goes through a TURN relay — higher latency'] }[t];
  b.hidden = false; b.textContent = L[0]; b.title = L[1]; b.dataset.t = t;
}
function startFrameStats() {
  if (!video.requestVideoFrameCallback) return;
  const tok = S.rvfcTok = {}; S.frames = { n: 0, t0: 0, fps: 0, w: 0, h: 0 };
  const cb = (now, meta) => {
    if (S.rvfcTok !== tok) return;
    const f = S.frames; f.n++; f.w = meta.width; f.h = meta.height;
    f.total = (f.total || 0) + 1;
    if (f.total === 1 || f.total === 30 || f.total === 150) applyLatency(); // Chrome only honors the receiver hints once the stream is flowing
    if (!f.t0) f.t0 = now; else if (now - f.t0 >= 1000) { f.fps = f.n * 1000 / (now - f.t0); f.n = 0; f.t0 = now; }
    video.requestVideoFrameCallback(cb);
  };
  video.requestVideoFrameCallback(cb);
}
/* Phone stats `touch`: 'ok' | 'recovering' | 'dead'. Anything else (older APKs: absent) shows nothing. */
function updateTouchChip(st) {
  const el = $('touchChip'); if (!el) return;
  S.touchState = st;
  if (st === 'recovering') { el.textContent = 'Touch recovering...'; el.dataset.s = 'recovering'; el.hidden = false; }
  else if (st === 'dead') { el.textContent = 'Touch stopped: tap to reset'; el.dataset.s = 'dead'; el.hidden = false; }
  else el.hidden = true;
}
/* Let go of every site pointer first, then ask the phone to rebuild its touch injection (older APKs may ignore it). */
function resetTouch() {
  releaseAll(); diag('touchreset', S.touchState || '');
  sendInput({ t: 'touchreset' }, { reliable: true });
  toast('Touch reset sent', 2500);
}
/* APK 1.6.0 `stats.lat` {cap, enc, send, total, qp, fpsCap, lowest, hints} (ms; -1 or absent = unknown; older APKs have no `lat`). */
function phoneLat(ph) {
  const l = ph && ph.lat; if (!l || typeof l !== 'object') return null;
  const n = k => (typeof l[k] === 'number' && isFinite(l[k]) && l[k] >= 0 ? l[k] : null);
  const o = { cap: n('cap'), enc: n('enc'), send: n('send'), total: n('total'), qp: n('qp'), fpsCap: +l.fpsCap || 0, lowest: l.lowest, hints: typeof l.hints === 'string' ? l.hints : '' };
  if (o.total == null && o.cap == null && o.enc == null && o.send == null) return null;
  return o;
}
const f1 = v => (Math.round(v * 10) / 10).toString();
function updateStatsBadge() {
  const st = S.stat || {}, ph = S.phone || {}, f = S.frames || {};
  const w = f.w || st.w || ph.w || video.videoWidth, h = f.h || st.h || ph.h || video.videoHeight;
  const fps = f.fps || st.fps || +ph.fps || 0;
  const kbps = st.br || +ph.kbps || +ph.bitrate || 0;
  const rtt = st.rtt != null ? st.rtt * 1000 : (ph.latency >= 0 ? +ph.latency : null);
  const codec = st.codec || ph.codec || '';
  const dropped = st.dropped || 0;
  const set = (id, t) => { const el = $(id); if (el) el.textContent = t; };
  set('oRes', w && h ? w + '×' + h : '–'); set('oDrop', String(dropped)); set('oEnc', ph.enc || '–');
  const parts = [];
  if (w && h) parts.push(w + '×' + h);
  if (fps) parts.push(Math.round(fps) + ' fps');
  if (kbps) parts.push((kbps / 1000).toFixed(1) + ' Mbps');
  if (rtt != null && isFinite(rtt)) parts.push(Math.round(rtt) + ' ms');
  if (st.jb > 0 && isFinite(st.jb)) parts.push('buf ' + Math.round(st.jb) + ' ms'); // receive jitter-buffer delay (0-ish in low-latency mode)
  const pl = phoneLat(ph);
  if (pl && pl.total != null) parts.push('phone ' + f1(pl.total) + ' ms' + (pl.enc != null || pl.cap != null ? ' (' + [pl.cap != null ? 'cap ' + f1(pl.cap) : '', pl.enc != null ? 'enc ' + f1(pl.enc) : ''].filter(Boolean).join(' · ') + ')' : ''));
  const ol = $('oPhoneLat'); if (ol) ol.textContent = pl && pl.total != null ? f1(pl.total) + ' ms' : '–';
  if (codec) parts.push(String(codec).replace('video/', '') + (ph.enc ? ' (' + ph.enc + ')' : ''));
  if (dropped) parts.push(dropped + ' dropped');
  const hz = ph.heat && typeof ph.heat === 'object' ? ph.heat : null;
  const tc = hz && hz.tempC != null ? +hz.tempC : ph.tempC != null ? +ph.tempC : (ph.temp != null ? +ph.temp : NaN); // APK battery temperature, when reported
  if (Number.isFinite(tc) && tc > 0) parts.push(Math.round(tc) + '°C' + (hz && +hz.step > 0 ? ' heat ' + hz.step : ''));
  if (ph.power && ph.power.bypass === 'on') parts.push('bypass');
  const pb = $('perfBadge'); if (pb) pb.textContent = parts.join(' · ') || '–';
}
async function pollStats() {
  if (!S.pc) return;
  let fps = 0, br = 0, codec = '', rtt = null, jb = 0, pair = null, fw = 0, fh = 0, fdrop = 0;
  const rep = await S.pc.getStats(); const codecs = {}, cands = {};
  rep.forEach(r => { if (r.type === 'codec') codecs[r.id] = r.mimeType; });
  rep.forEach(r => {
    if (r.type === 'inbound-rtp' && r.kind === 'video') {
      fps = r.framesPerSecond || 0; codec = (codecs[r.codecId] || '').replace('video/', ''); fw = r.frameWidth || 0; fh = r.frameHeight || 0; fdrop = r.framesDropped || 0;
      if (S.lastTs && r.timestamp > S.lastTs) br = (r.bytesReceived - S.lastBytes) * 8 / (r.timestamp - S.lastTs); // kbit/s
      S.lastBytes = r.bytesReceived; S.lastTs = r.timestamp;
      if (r.jitterBufferEmittedCount) jb = r.jitterBufferDelay / r.jitterBufferEmittedCount * 1000;
    }
    if (r.type === 'local-candidate' || r.type === 'remote-candidate') cands[r.id] = r;
    if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) { rtt = r.currentRoundTripTime; pair = r; }
  });
  if (pair) {
    netBadge(connType(cands[pair.localCandidateId], cands[pair.remoteCandidateId]));
    const d = c => c ? (c.candidateType || '?') + ' ' + (c.protocol || '') + ' ' + (c.address || c.ip || '') + ':' + (c.port || '') : '?';
    const desc = d(cands[pair.localCandidateId]) + '  <->  ' + d(cands[pair.remoteCandidateId]);
    if (S.pairDesc !== desc) { S.pairDesc = desc; diag('ice', 'selected pair ' + desc); }
  }
  $('oFps').textContent = fps ? fps.toFixed(0) : '–';
  $('oBr').textContent = br ? (br / 1000).toFixed(1) + ' Mbps' : '–';
  $('oLat').textContent = rtt != null ? Math.round(rtt * 500 + jb) + ' ms' : '–';
  $('oCodec').textContent = codec || '–';
  let vq = 0; try { vq = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality().droppedVideoFrames : 0; } catch {}
  S.stat = { fps, br, w: fw, h: fh, rtt, jb, codec, dropped: Math.max(fdrop, vq) };
  if (jb > 40 && (S.lowLat || (PROFILES[S.profile] || {}).lowDelay) && !(S.hintAt > performance.now() - 5000)) { S.hintAt = performance.now(); applyLatency(); } // buffer crept up in low-latency mode: ask again
  updateStatsBadge();
}

/* ---------------- Direct LAN (RemotePhone-style wss:8765) ---------------- */
class Lan {
  constructor(host, port, fp) { this.host = host; this.port = port; this.fp = (fp || '').replace(/^.*=/, '').replace(/[^0-9a-f]/gi, '').toUpperCase(); this.key = `lan:${host}:${port}`; this.ts = 0; this.open(); }
  open() {
    const h = this.host.includes(':') ? `[${this.host}]` : this.host;
    this.ws = new WebSocket(`wss://${h}:${this.port}`); this.ws.binaryType = 'arraybuffer';
    this.ws.onopen = () => this.cmd({ type: 'hello', id: this.cid(), client: 'RemotePlay Web (' + (navigator.platform || 'browser') + ')', videoBitrate: 20000000 });
    this.ws.onmessage = e => typeof e.data === 'string' ? this.text(e.data) : this.bin(new Uint8Array(e.data));
    this.ws.onclose = ev => { if (S.mode === 'lan') { toast(ev.reason || 'Direct LAN disconnected'); endSession(); } };
    this.ws.onerror = () => { if (!this.got) { conn('Cannot connect. Did you trust the phone certificate (step 1)?'); } };
  }
  cid() { let id = store.get(this.key + '/id'); if (!id) store.set(this.key + '/id', id = rnd(16)); return id; }
  cmd(o) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  async text(t) {
    let m; try { m = JSON.parse(t); } catch { return; } this.got = true;
    if (m.type === 'info') { this.info = m; $('devName').textContent = m.device || 'Phone'; dcanvas.width = m.screenWidth; dcanvas.height = m.screenHeight; applyPhoneSize({ w: m.screenWidth, h: m.screenHeight, rot: m.rot }); if (!this.granted) conn('Connected to ' + (m.device || 'phone') + ' — tap Allow on the phone…'); }
    else if (m.type === 'approval') {
      if (m.secret) store.set(this.key + '/secret', m.secret);
      if (m.state === 'granted') { this.granted = true; $('connecting').classList.add('hide'); saveDevice({ kind: 'lan', host: this.host, port: this.port, fp: this.fp, name: this.info?.device || this.host }); startLoops(); }
      else conn('Tap Allow on the phone…');
    } else if (m.type === 'challenge') {
      const secret = store.get(this.key + '/secret');
      if (!secret || !this.fp) { store.set(this.key + '/id', null); toast('No saved secret/fingerprint: asking the phone again'); this.ws.close(); setTimeout(() => this.reopen(), 300); return; }
      const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode((m.nonce || '') + '|' + this.fp));
      this.cmd({ type: 'auth', mac: Array.from(new Uint8Array(sig), b => b.toString(16).padStart(2, '0')).join('') });
    } else if (m.type === 'clipboard' && m.content != null) navigator.clipboard?.writeText(m.content).catch(() => {});
  }
  reopen() { if (S.mode === 'lan') { this.ws.onclose = null; this.open(); } }
  bin(b) {
    if (b.length < 9) return; const type = b[0], payload = b.subarray(9);
    if (type === 0x00) { this.config = payload.slice(); this.codec = avc(this.config); this.mkdec(); }
    else if (type === 0x01 || type === 0x02) {
      if (!this.config) return; const key = type === 0x01;
      if (!this.dec || this.dec.state === 'closed') { if (!key) return; this.mkdec(); }
      if (this.need && !key) return;
      let data = payload; if (key) { data = new Uint8Array(this.config.length + payload.length); data.set(this.config); data.set(payload, this.config.length); }
      try { this.dec.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: (this.ts += 16667), data })); if (key) this.need = false; } catch { this.need = true; }
    } else if (type === 0x11 && S.audioOn) this.audio(payload);
  }
  mkdec() {
    if (typeof VideoDecoder !== 'function') { conn('This browser lacks WebCodecs (use Chrome/Edge/Safari 16.4+)'); return; }
    const g = dcanvas.getContext('2d');
    try { this.dec && this.dec.close(); } catch {}
    this.dec = new VideoDecoder({ output: f => { if (dcanvas.width !== f.displayWidth) { dcanvas.width = f.displayWidth; dcanvas.height = f.displayHeight; } g.drawImage(f, 0, 0); f.close(); this.frames = (this.frames || 0) + 1; }, error: () => { this.need = true; this.cmd({ type: 'request_keyframe' }); } });
    this.dec.configure({ codec: this.codec, optimizeForLatency: true }); this.need = true;
  }
  audio(p) {
    if (!this.ac) { this.ac = new AudioContext({ sampleRate: 44100, latencyHint: 'interactive' }); this.ph = 0; }
    const n = p.length >> 2; if (!n) return; const buf = this.ac.createBuffer(2, n, 44100), L = buf.getChannelData(0), R = buf.getChannelData(1);
    const dv = new DataView(p.buffer, p.byteOffset, n * 4);
    for (let i = 0; i < n; i++) { L[i] = dv.getInt16(i * 4, true) / 32768; R[i] = dv.getInt16(i * 4 + 2, true) / 32768; }
    const s = this.ac.createBufferSource(); s.buffer = buf; s.connect(this.ac.destination);
    const now = this.ac.currentTime; if (this.ph < now || this.ph - now > .35) this.ph = now + .08; s.start(this.ph); this.ph += buf.duration;
  }
  px(x, y) { const i = this.info || { screenWidth: dcanvas.width, screenHeight: dcanvas.height }; return { x: Math.round(x * i.screenWidth), y: Math.round(y * i.screenHeight) }; }
  sendInput(o) {
    if (!this.granted) return;
    if (o.t === 'touch' && o.id === 0) { const p = this.px(o.x, o.y); this.cmd({ type: 'touch', action: o.a, x: p.x, y: p.y }); this.lastP = p; }
    else if (o.t === 'scrollpx') { const p = this.px(o.x, o.y); this.cmd({ type: 'scroll', x: p.x, y: p.y, dy: o.dy }); }
    else if (o.t === 'key' && o.a === 'down') {
      const map = { BrowserBack: 'back', BrowserHome: 'home', ContextMenu: 'recents' };
      if (map[o.code]) return this.cmd({ type: 'key', action: map[o.code] });
      if (o.key === 'Backspace') this.cmd({ type: 'backspace' }); else if (o.key === 'Delete') this.cmd({ type: 'delete' });
      else if (o.key === 'Enter') this.cmd({ type: 'text', content: '\n' });
      else if (o.key && o.key.length === 1 && !o.ctrl) this.cmd({ type: 'text', content: o.key });
    } else if (o.t === 'clip' || o.t === 'clipboard') this.cmd({ type: 'text', content: o.text });
  }
  close() { try { this.ws.onclose = null; this.ws.close(1000, 'Client disconnect'); this.dec && this.dec.close(); this.ac && this.ac.close(); } catch {} }
}
function avc(cfg) {
  for (let i = 0; i + 4 < cfg.length; i++) {
    if (cfg[i] === 0 && cfg[i + 1] === 0 && (cfg[i + 2] === 1 || (cfg[i + 2] === 0 && cfg[i + 3] === 1))) {
      const n = i + (cfg[i + 2] === 1 ? 3 : 4); if ((cfg[n] & 0x1f) === 7) return 'avc1.' + [cfg[n + 1], cfg[n + 2], cfg[n + 3]].map(b => b.toString(16).padStart(2, '0')).join('');
    }
  }
  return 'avc1.42e01f';
}
function startLan(host, port, fp) {
  teardown(true); S.mode = 'lan'; S.vw = 0; S.vh = 0; S.phoneRot = null;
  show('session'); $('connecting').classList.remove('hide'); conn('Connecting to ' + host + '…');
  video.hidden = true; dcanvas.hidden = false; S.lan = new Lan(host, port, fp);
  loadSavedRot();
  $('bPreset').disabled = $('bFps').disabled = $('bRes').disabled = true;
}

/* ---------------- Session lifecycle & controls ---------------- */
function teardown(keepUi) {
  clearTimeout(S.waitT); clearTimeout(S.mediaT); clearTimeout(S.discT);
  clearInterval(S.statsT); cancelAnimationFrame(S.raf); clearInterval(S.tickT); clearInterval(S.kaT); clearTimeout(S.kickT); S.kickT = 0;
  S.acks.forEach(r => clearTimeout(r.t)); S.acks.clear(); endReconn(); S.up = false; S.kaSeen = false; S.hid = S.hidWant = false; S.hidCap = FORCE_HID; showHidBtn();
  stopRec(); if (document.pointerLockElement) document.exitPointerLock();
  releaseAll(); ptrs.clear();
  S.sig && S.sig.close(); S.sig = null; S.dc && S.dc.close(); S.dc = null; S.fast && S.fast.close(); S.fast = null; S.pc && S.pc.close(); S.pc = null;
  S.lan && S.lan.close(); S.lan = null; video.srcObject = null; S.stream = null; S.lastTs = 0;
  video.hidden = false; dcanvas.hidden = true; $('bPreset').disabled = $('bFps').disabled = $('bRes').disabled = false;
  S.mode = null; onPhoneMsg.warned = false; S.audioAvailable = true; hideSoundPrompt(); hideAudioNote(); video.muted = true;
  $('vlayer').hidden = true; S.edit = false; S.rot = 0; S.vw = 0; S.vh = 0; S.phoneRot = null; S.blackout = false; closePip(true);
  clearTimeout(S.deskT); clearTimeout(S.deskResizeT); S.desktop = S.desktopWant = S.desktopPending = false; S.desktopCap = FORCE_DESKTOP; S.prevOrient = null; S.deskReq = null; S.displayW = S.displayH = 0; S.deskDpi = 0; S.mouseBtns.clear(); S.pendingMouse = S.pendingRel = null;
  resetQolCaps();
  const ed = $('bEdit'); if (ed) ed.hidden = false;
  refreshDesktopUi(); syncKeyboardLock();
  applyRotation(); setBlackout(false, { fromPhone: true }); { const b = $('bHid'); if (b) b.classList.remove('on'); }
}
function endSession() { teardown(); show('home'); renderDevices(); }
S.lowLat = store.get('lowLat', true);
function applyLatency() {
  const low = S.lowLat || (PROFILES[S.profile] || {}).lowDelay;
  // Low latency: no receive buffering. Smooth: ~50 ms of jitter buffer (steadier pacing, slightly more delay). Audio is always 0.
  if (S.pc) S.pc.getReceivers().forEach(r => {
    const z = (r.track && r.track.kind === 'audio') || low, ms = z ? 0 : 50;
    try { r.jitterBufferTarget = ms; } catch {}
    try { r.playoutDelayHint = ms / 1000; } catch {}
  });
  const b = $('bLow');
  if (b) {
    b.classList.toggle('on', !!S.lowLat);
    const l = b.querySelector('.mlabel'); if (l) l.textContent = S.lowLat ? 'Latency: low' : 'Latency: smooth';
    b.title = S.lowLat ? 'Low-latency mode (no receive buffer, may stutter). Click for smooth mode' : 'Smooth mode (about 50 ms receive buffer). Click for low latency';
  }
}
/* Quality picker -> `quality` message. New fields for APK 1.4.2+ : preset hd|qhd|smooth120|max, res (short side px, 0 = native),
   latency, wired. Older fields (preset Quality/Balanced/..., fps, bitrate bps, width) are still sent and win on older phones. */
const isWired = () => !!(LOCAL_MODE || S.net === 'lan');
function autoBitrateKbps(res, fps, wired) {
  let k = ({ 720: 8000, 1080: 12000, 1440: 24000, 0: 30000 })[res] || 12000;
  if (fps >= 90) k *= 1.4;
  if (wired) k *= 1.5;
  return Math.min(80000, Math.round(k));
}
function applyQualityReply(m) {
  const a = m && m.applied && typeof m.applied === 'object' ? m.applied : null;
  const src = m && m.source;
  if (a && src === 'profile') applyAppliedQuality(a);
  if (src === 'profile') toast('Phone applied saved quality for ' + (S.fgLabel || 'this game'));
  else if (m && m.reason === 'thermal') toast('Phone lowered quality (heat)', 4000);
  diag('quality', JSON.stringify(m).slice(0, 120));
}
function applyAppliedQuality(a) {
  const q = $('bQuality'), fps = $('bFps'), res = $('bRes'), bit = $('bBitrate'), pre = $('bPreset');
  const r = a.res != null ? +a.res : (a.width != null ? +a.width : NaN);
  const f = a.fps != null ? +a.fps : NaN;
  let sel = null;
  if (f === 120 && r === 1080) sel = 'smooth120';
  else if (r === 0) sel = 'native';
  else if (r === 720 || r === 1080 || r === 1440) sel = String(r);
  if (q && sel && [...q.options].some(o => o.value === sel)) q.value = sel;
  if (fps && isFinite(f) && [...fps.options].some(o => o.value === String(f))) fps.value = String(f);
  if (res && isFinite(r) && [...res.options].some(o => o.value === String(r))) res.value = String(r);
  if (pre && a.preset) { const p = String(a.preset).toLowerCase(); if ([...pre.options].some(o => o.value === p)) pre.value = p; }
  if (bit && a.maxKbps != null) { const mbps = +a.maxKbps > 0 ? Math.round(+a.maxKbps / 1000) : 0; if ([...bit.options].some(o => o.value === String(mbps))) bit.value = String(mbps); }
  if (isFinite(f) && sel !== 'smooth120' && f !== 60) S.fpsUser = true;
  if (a.mode === 'lowlat' || a.mode === 'low' || a.mode === 'smooth') {
    const low = a.mode !== 'smooth';
    if (S.lowLat !== low) { S.lowLat = low; applyLatency(); }
  }
}
function qualityMessage(o) {
  const sel = o.sel || 'auto', userFps = o.fpsUser && +o.fps ? +o.fps : 0;
  let res, preset, fps;
  if (sel === 'auto') {
    res = o.wired ? 1440 : (isFinite(+o.res) ? +o.res : 1080); preset = o.wired ? 'qhd' : o.preset; fps = +o.fps || 60;
    if (o.weak) { if (!res || res > 1080) { res = 1080; preset = 'hd'; } fps = Math.min(fps, 60); } // Chromebook / no HW decode: Auto stays at 1080p60
  }
  else if (sel === '720') { res = 720; preset = o.preset; fps = 60; }
  else if (sel === '1080') { res = 1080; preset = 'hd'; fps = 60; }
  else if (sel === '1440') { res = 1440; preset = 'qhd'; fps = 60; }
  else if (sel === 'native') { res = 0; preset = 'max'; fps = 60; }
  else if (sel === 'manual') { const q = o.mq || {}; res = Number.isFinite(+q.res) ? +q.res : 1080; preset = undefined; fps = +q.fps || 60; } // §15.5: explicit fields only
  else { res = 1080; preset = 'smooth120'; fps = 120; } // smooth120
  if (userFps && sel !== 'manual') fps = userFps;
  // APK 1.4.2+ (PROTOCOL 10.4): preset hd|qhd|smooth120|max + width (short side, 0 = native) + fps + maxKbps + mode. Without a user cap the
  // phone's ceiling follows the link (USB 50 / LAN 30 / hotspot 20 / internet 15 Mbps), so no bitrate is sent in Auto.
  const m = { t: 'quality', preset, fps, res, width: res, mode: o.lowLat ? 'lowlat' : 'smooth', latency: o.lowLat ? 'low' : 'smooth', wired: !!o.wired };
  if (o.mbps > 0) { m.maxKbps = Math.round(o.mbps * 1000); m.bitrate = m.maxKbps * 1000; }
  if (sel === 'manual' && o.mq && +o.mq.mbps > 0) { m.maxKbps = Math.round(+o.mq.mbps * 1000); m.bitrate = m.maxKbps * 1000; } // bps (≥100000 = bps on the phone)
  if (o.lowLat) m.touchSmooth = 'off'; // low latency: the phone plays touch back immediately (no resampling delay); see PROTOCOL.md 10.4
  if (o.vw > 0 && o.vh > 0) { m.vw = Math.round(o.vw); m.vh = Math.round(o.vh); } // APK 1.6.6 §14d: viewer window shape (CSS px) for Match viewer screen
  if (sel === 'auto') m.auto = true; // APK 1.6.2+: do not let a saved per-game profile override Auto
  if (sel === 'auto' || o.lowLat) m.remember = false; // do not save Auto / low-latency as a per-game profile
  return m;
}
function sendQuality() {
  if (S.mode !== 'rtc') return;
  const qm = qualityMessage({ sel: $('bQuality').value, fps: +$('bFps').value, fpsUser: S.fpsUser, mbps: +$('bBitrate').value, wired: isWired(), res: +$('bRes').value, preset: $('bPreset').value, lowLat: S.lowLat || (PROFILES[S.profile] || {}).lowDelay, weak: !!S.weakDecode, mq: manualQ, ...viewerSize() });
  S.lastVq = qm.vw / qm.vh;
  // Leaving low latency: put the phone's touch smoothing back, but only if this browser turned it off (never override the phone's own setting).
  if (qm.touchSmooth === 'off') store.set('touchOff', true); else if (store.get('touchOff', false)) { if (!(S.phone && S.phone.lat)) qm.touchSmooth = 'normal'; store.set('touchOff', false); } // APK 1.6+ (reports stats.lat) already defaults to off: nothing to restore
  sendInput(qm);
}
function applyProfile(p, silent) {
  S.profile = p; S.fpsUser = false; const c = PROFILES[p]; $('bProfile').value = p;
  $('bPreset').value = c.preset; $('bFps').value = c.fps; $('bRes').value = c.res; $('overlay').hidden = !c.overlay; $('bOverlay').classList.toggle('on', c.overlay);
  renderLayout(); sendQuality();
  applyLatency();
  if (!silent) toast(p[0].toUpperCase() + p.slice(1) + ' profile');
}
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
function screenshot() {
  const c = document.createElement('canvas'), s = surface();
  c.width = S.mode === 'lan' ? dcanvas.width : video.videoWidth; c.height = S.mode === 'lan' ? dcanvas.height : video.videoHeight;
  if (!c.width) return toast('No picture yet');
  c.getContext('2d').drawImage(s, 0, 0, c.width, c.height); c.toBlob(b => { download(b, `remoteplay-${Date.now()}.png`); toast('Screenshot saved'); });
}
function stopRec() { const was = S.recorder; if (S.recorder && S.recorder.state !== 'inactive') S.recorder.stop(); S.recorder = null; $('bRec').classList.remove('on'); btnIcon('bRec', 'record'); if (was) applyAudio(); }
function toggleRec() {
  if (S.recorder) return stopRec();
  const stream = S.mode === 'lan' ? dcanvas.captureStream(60) : S.stream; if (!stream) return toast('No stream yet');
  const mt = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find(t => MediaRecorder.isTypeSupported(t));
  S.chunks = []; const r = S.recorder = new MediaRecorder(stream, mt ? { mimeType: mt } : {});
  r.ondataavailable = e => e.data.size && S.chunks.push(e.data);
  r.onstop = () => { download(new Blob(S.chunks, { type: r.mimeType }), `remoteplay-${Date.now()}.${r.mimeType.includes('mp4') ? 'mp4' : 'webm'}`); toast('Recording saved'); };
  r.start(1000); $('bRec').classList.add('on'); btnIcon('bRec', 'record-stop'); applyAudio(); toast('Recording…');
}
async function sendClip() {
  try { const t = await navigator.clipboard.readText(); sendInput({ t: 'clipboard', text: t }); toast('Clipboard sent'); } catch { toast('Clipboard permission denied'); }
}
async function sendFile(f) {
  if (S.mode !== 'rtc' || !S.dc) return toast('File transfer needs a WebRTC session');
  const id = rnd(4); S.dc.send(JSON.stringify({ t: 'file', id, name: f.name, size: f.size, mime: f.type }));
  const buf = new Uint8Array(await f.arrayBuffer()); const N = 12000;
  for (let o = 0, i = 0; o < buf.length; o += N, i++) {
    while (S.dc.bufferedAmount > 1 << 20) await new Promise(r => setTimeout(r, 20));
    let s = ''; buf.subarray(o, o + N).forEach(b => s += String.fromCharCode(b));
    S.dc.send(JSON.stringify({ t: 'filechunk', id, i, data: btoa(s) }));
  }
  S.dc.send(JSON.stringify({ t: 'fileend', id })); toast('Sent ' + f.name);
}
function hasRemoteAudio() {
  const s = S.stream || video.srcObject;
  return !!(s && s.getAudioTracks && s.getAudioTracks().some(tr => tr.readyState !== 'ended'));
}
function hideSoundPrompt() { const el = $('soundPrompt'); if (el) el.hidden = true; S.audioBlocked = false; }
function showSoundPrompt() { const el = $('soundPrompt'); if (el) el.hidden = false; S.audioBlocked = true; }
function hideAudioNote() { const el = $('audioNote'); if (el) el.hidden = true; }
function setAudioAvailable(ok) {
  S.audioAvailable = !!ok;
  const el = $('audioNote');
  if (el) {
    el.hidden = !!ok;
    el.textContent = 'Sound not available (allow Microphone on the phone, or this app blocks recording)';
  }
  applyAudio();
}
function applyAudio() {
  const on = !!S.audioOn;
  const vol = Math.min(1, Math.max(0, +S.vol || 0));
  S.vol = vol;
  video.volume = vol;
  video.muted = !on;
  // Sound off: also switch the inbound audio track off so the audio path is idle (kept on while recording so the file still has sound).
  try { const keep = on || (S.recorder && S.recorder.state === 'recording'); const st = S.stream || video.srcObject; st && st.getAudioTracks && st.getAudioTracks().forEach(t => { t.enabled = !!keep; }); } catch {}
  if (S.pipFallback) { S.pipFallback.volume = vol; S.pipFallback.muted = !on; }
  const btn = $('bAudio');
  if (btn) {
    btnIcon('bAudio', S.audioAvailable === false ? 'sound-none' : (!on || vol <= 0.01) ? 'sound-off' : vol < 0.5 ? 'sound-low' : 'sound-on');
    btn.classList.toggle('on', on);
    btn.classList.toggle('warn', S.audioAvailable === false);
    btn.title = S.audioAvailable === false
      ? 'Sound not available (allow Microphone on the phone, or this app blocks recording)'
      : (on ? 'Mute phone sound (Alt+M)' : 'Unmute phone sound (Alt+M)');
  }
  const sl = $('bVol');
  if (sl && document.activeElement !== sl) sl.value = String(Math.round(vol * 100));
  store.set('audioOn', on);
  store.set('vol', vol);
}
function tryPlay() {
  applyAudio();
  const start = video.play();
  if (start && start.then) start.then(() => { if (S.audioOn) hideSoundPrompt(); }).catch(() => {
    if (!S.audioOn) return;
    video.muted = true;
    video.play().catch(() => {});
    showSoundPrompt();
  });
}
function setAudio(on, opts) {
  S.audioOn = !!on;
  applyAudio();
  if (!(opts && opts.fromPhone)) {
    if (S.mode === 'lan') { S.lan.cmd({ type: 'toggle_audio', enabled: S.audioOn }); if (S.audioOn && S.lan.ac) S.lan.ac.resume(); }
    if (S.mode === 'rtc') ackedSend('audio', { t: 'audio', on: S.audioOn }, { ms: 1500, onFail: () => toast('The phone did not confirm the sound change (tried twice)', 4000) });
  }
  if (S.audioOn) tryPlay();
  else hideSoundPrompt();
}
function sendMedia(a) { if (S.mode === 'rtc') sendInput({ t: 'media', a }); }
function toggleAudio() { setAudio(!S.audioOn); }
function setVolume(v) {
  S.vol = Math.min(1, Math.max(0, +v));
  if (S.vol > 0 && !S.audioOn) S.audioOn = true;
  applyAudio();
  if (S.mode === 'rtc') sendInput({ t: 'audio', on: S.audioOn });
  if (S.audioOn) tryPlay();
}

/* ---------------- Mouse -> touch, wheel, right click ---------------- */
/* ---------------- Mouse / touch -> phone touch, wheel, right click ----------------
   Every browser pointer (mouse, each touchscreen finger) is tracked by its own pointerId in `ptrs` and bound to exactly
   one thing at pointerdown (camera area, floating joystick, or a plain touch id), until its own up/cancel. */
const rawTypes = new Set(); // pointer types that deliver pointerrawupdate; pointermove of those types is then ignored
function mouseMsg(o) {
  const m = { t: 'mouse', a: o.a };
  if (o.b != null) m.b = o.b;
  if (o.x != null) m.x = +(+o.x).toFixed(4);
  if (o.y != null) m.y = +(+o.y).toFixed(4);
  if (o.dx != null) m.dx = +(+o.dx).toFixed(4);
  if (o.dy != null) m.dy = +(+o.dy).toFixed(4);
  if (o.a === 'move' || o.a === 'rel') { m.ts = o.ts != null ? o.ts : T(); if (o.pts && o.pts.length) m.pts = o.pts; }
  sendInput(m);
}
function flushMouse() {
  if (S.pendingRel && (S.pendingRel.dx || S.pendingRel.dy)) {
    mouseMsg({ a: 'rel', dx: S.pendingRel.dx, dy: S.pendingRel.dy });
    S.pendingRel = null;
  }
  if (S.pendingMouse) {
    const pm = S.pendingMouse, pts = S.pendingMousePts;
    S.lastMouse = pm; S.pendingMouse = null; S.pendingMousePts = null;
    mouseMsg({ a: 'move', x: pm.x, y: pm.y, pts });
  }
}
/* latest hover/drag position, plus the intermediate coalesced points (so a fast flick keeps its path) */
function queueMouse(e) {
  const evs = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
  const list = evs.length > 1 ? evs : [e];
  if (list.length > 1) {
    const pts = S.pendingMousePts || (S.pendingMousePts = []);
    for (let i = 0; i < list.length - 1; i++) { const p = norm(list[i]); pts.push([+p.x.toFixed(4), +p.y.toFixed(4)]); }
    if (pts.length > 24) pts.splice(0, pts.length - 24);
  }
  S.pendingMouse = norm(list[list.length - 1]);
}
function wheelLines(e) {
  const u = e.deltaMode === 1 ? 1 : e.deltaMode === 2 ? 16 : 1 / 16;
  return { dx: e.deltaX * u, dy: e.deltaY * u };
}
const layer = $('vlayer');
function gaming() { return S.profile === 'gaming' && S.mode === 'rtc' && !S.hid; }
const ctrlsOf = t => layout.controls.filter(c => c.type === t);
/* Site pointer id per control: joystick/tap 100+i, camera 200+i, mouse-click 300+i (0..9 = plain pointers, 50 = wheel).
   Assigned once per control (by its id) and then never changes, even if the layout is edited; two controls never share one. */
const pidMap = new Map();
function pidOf(c) {
  const kind = c.type === 'look' ? 'look' : c.type === 'mouse' ? 'mouse' : 'jt';
  const key = kind + ':' + c.id;
  let pid = pidMap.get(key);
  if (pid == null) {
    const used = new Set(); pidMap.forEach((v, k) => { if (k.startsWith(kind + ':')) used.add(v); });
    pid = (kind === 'look' ? 200 : kind === 'mouse' ? 300 : 100) + Math.max(0, layout.controls.indexOf(c));
    while (used.has(pid)) pid++;
    pidMap.set(key, pid);
  }
  return pid;
}
const rtState = new Map();
const RS = c => { let s = rtState.get(c.id); if (!s) rtState.set(c.id, s = {}); return s; };
const inRegion = (c, p) => p.x >= c.x0 && p.x <= c.x1 && p.y >= c.y0 && p.y <= c.y1;
const ptrs = new Map(); // pointerId -> { kind:'plain'|'look'|'joy', id, ctrl, pts:[{x,y}], last:{x,y} }
const ptrOf = (kind, ctrl) => { for (const p of ptrs.values()) if (p.kind === kind && p.ctrl === ctrl) return p; return null; };
function freePlainId() {
  const used = new Set(); for (const p of ptrs.values()) if (p.kind === 'plain') used.add(p.id);
  for (let i = 0; i < 10; i++) if (!used.has(i)) return i;
  return -1;
}
const isMousePtr = e => e.pointerType === 'mouse' || !e.pointerType;
function onPtrDown(e) {
  if (!S.mode) return; e.preventDefault(); $('stage').focus?.();
  if (pcMode()) {
    if (e.button > 2) return;
    if (S.hid && !S.desktop && !document.pointerLockElement && isMousePtr(e)) { try { const r = video.requestPointerLock?.(); r && r.catch && r.catch(() => {}); } catch {} } // first click captures the mouse
    S.mouseBtns.add(e.button);
    try { e.target.setPointerCapture?.(e.pointerId); } catch {}
    flushMouse();
    // Pointer lock reports clientX/Y as the element center; sending that would slam the phone cursor to mid-screen.
    if (document.pointerLockElement) mouseMsg({ a: 'down', b: e.button });
    else { const p = norm(e); S.lastMouse = p; mouseMsg({ a: 'down', b: e.button, x: p.x, y: p.y }); }
    return;
  }
  if (gaming() && S.lock && !S.edit) { if (isMousePtr(e)) { const m = ctrlsOf('mouse').find(c => c.button === e.button); if (m) tapDown(m); } return; }
  if (isMousePtr(e) && e.button === 2) { keyMsg('down', 'BrowserBack', 'GoBack'); keyMsg('up', 'BrowserBack', 'GoBack'); return; }
  if (isMousePtr(e) && e.button === 1) { keyMsg('down', 'BrowserHome', 'GoHome'); keyMsg('up', 'BrowserHome', 'GoHome'); return; }
  if (e.button !== 0 || ptrs.has(e.pointerId)) return;
  const p = norm(e); try { e.target.setPointerCapture?.(e.pointerId); } catch {}
  if (gaming() && !S.edit) {
    const lc = ctrlsOf('look').find(c => inRegion(c, p));
    if (lc) {
      const s = RS(lc);
      if (ptrOf('look', lc) || s.on) return; // that camera is already driven by another finger / mouse-look: this finger does nothing
      ptrs.set(e.pointerId, { kind: 'look', ctrl: lc, id: pidOf(lc), pts: [], last: p });
      touch('down', p.x, p.y, pidOf(lc));
      return;
    }
    const fj = p.x <= 0.55 && ctrlsOf('joy').find(c => c.floating && !RS(c).active && !ptrOf('joy', c));
    if (fj) { // the floating stick binds only the first finger that starts in the left zone
      const s = RS(fj);
      s.originX = p.x; s.originY = p.y; s.mouse = { x: 0, y: 0 }; s.floatPtr = true;
      ptrs.set(e.pointerId, { kind: 'joy', ctrl: fj });
      return; // joyTick sends down at this origin on the next tick
    }
  }
  const id = freePlainId(); if (id < 0) return;
  ptrs.set(e.pointerId, { kind: 'plain', id, pts: [], last: p });
  touch('down', p.x, p.y, id);
}
function ptrMove(e) {
  if (pcMode()) {
    if (S.lock && document.pointerLockElement) {
      if (S.lockIgnore && performance.now() < S.lockIgnore) return; // drop the lock-entry cursor warp, which would otherwise look like a jump to the center
      S.pendingRel = { dx: (S.pendingRel ? S.pendingRel.dx : 0) + (e.movementX || 0), dy: (S.pendingRel ? S.pendingRel.dy : 0) + (e.movementY || 0) }; return;
    }
    queueMouse(e); return;
  }
  if (gaming() && S.lock && document.pointerLockElement) return lookMove(e.movementX, e.movementY);
  const ent = ptrs.get(e.pointerId); if (!ent) return; // only the finger that owns this control moves it
  if (ent.kind === 'joy') return floatJoyMove(ent.ctrl, e);
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
  const list = evs && evs.length ? evs : [e];
  for (const ev of list) ent.pts.push(norm(ev));
  if (ent.pts.length > 64) ent.pts.splice(0, ent.pts.length - 64);
}
/* Pointer motion is sent as soon as it arrives, at most ~250 Hz (4 ms apart): the first event after a quiet spell goes out at once,
   a burst is coalesced (its points ride along in `pts`) and flushed when the 4 ms window ends. The 8 ms timer / rAF below stay as the backstop. */
const FLUSH_MS = 4;
function flushAll() { const n0 = S.nOut; guard('flush', () => { flushPtrs(); flushMouse(); lookFlush(); }); if (S.nOut !== n0) S.lastFlushAt = performance.now(); } // only a flush that sent something starts the 4 ms window
function kickFlush() {
  if (!S.mode) return;
  const dt = performance.now() - S.lastFlushAt;
  if (dt >= FLUSH_MS) { flushAll(); return; }
  if (!S.kickT) S.kickT = setTimeout(() => { S.kickT = 0; if (S.mode) flushAll(); }, FLUSH_MS - dt);
}
const onPtrMove = e => { if (!S.mode || rawTypes.has(e.pointerType)) return; ptrMove(e); kickFlush(); };
// high-rate input where supported (Chromium): pointerrawupdate; pointermove of that pointer type is then ignored
const onRaw = e => { rawTypes.add(e.pointerType); if (!S.mode) return; ptrMove(e); kickFlush(); };
/* Send what accumulated since the last call: one move per active finger with the newest point, the intermediate
   points in `pts`. Runs from a timer (~125 Hz), not only rAF, so fullscreen / PiP / a throttled rAF cannot starve it. */
function flushPtrs() {
  for (const ent of ptrs.values()) {
    if (ent.kind === 'joy' || !ent.pts.length) continue;
    const pts = ent.pts; ent.pts = [];
    const q = pts[pts.length - 1]; ent.last = q;
    const extra = { ts: T() };
    if (pts.length > 1) extra.pts = pts.slice(-17, -1).map(p => [+p.x.toFixed(4), +p.y.toFixed(4)]);
    touch('move', q.x, q.y, ent.id, false, extra);
  }
}
function onPtrUp(e) {
  if (pcMode()) {
    if (!S.mouseBtns.has(e.button)) return;
    S.mouseBtns.delete(e.button);
    flushMouse();
    if (document.pointerLockElement) mouseMsg({ a: 'up', b: e.button });
    else { const p = norm(e); S.lastMouse = p; mouseMsg({ a: 'up', b: e.button, x: p.x, y: p.y }); }
    return;
  }
  if (gaming() && isMousePtr(e)) for (const m of ctrlsOf('mouse')) if (m.button === e.button && RS(m).down) tapUp(m);
  const ent = ptrs.get(e.pointerId); if (!ent) return;
  ptrs.delete(e.pointerId);
  if (ent.kind === 'joy') { const s = RS(ent.ctrl); s.mouse = null; s.floatPtr = false; s.originX = s.originY = null; return; }
  let p = e.type === 'pointercancel' ? null : norm(e);
  if (ent.pts.length) { const q = ent.pts[ent.pts.length - 1]; touch('move', q.x, q.y, ent.id, false, { ts: T() }); ent.last = q; } // never lose the final position before the up
  if (!p) p = ent.last;
  if (ent.kind === 'look') RS(ent.ctrl).ptr = null;
  touch('up', p.x, p.y, ent.id);
}
for (const el of [video, dcanvas]) {
  el.addEventListener('pointerdown', onPtrDown); el.addEventListener('pointermove', onPtrMove); el.addEventListener('pointerup', onPtrUp); el.addEventListener('pointercancel', onPtrUp);
  if ('onpointerrawupdate' in window) el.addEventListener('pointerrawupdate', onRaw);
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('wheel', e => { e.preventDefault(); wheel(e); }, { passive: false });
}
let wheelBusy = false;
async function wheel(e) {
  if (!S.mode) return;
  if (pcMode()) {
    const d = wheelLines(e);
    if (document.pointerLockElement) mouseMsg({ a: 'wheel', dx: d.dx, dy: d.dy });
    else { const p = norm(e); S.lastMouse = p; mouseMsg({ a: 'wheel', dx: d.dx, dy: d.dy, x: p.x, y: p.y }); }
    return;
  }
  const r = contentRect();
  const vx = clamp((e.clientX - r.left) / (r.width || 1)), vy = clamp((e.clientY - r.top) / (r.height || 1));
  const p0 = visToPhone(vx, vy);
  if (S.mode === 'lan') return sendInput({ t: 'scrollpx', x: p0.x, y: p0.y, dy: Math.sign(e.deltaY) * 3 });
  if (wheelBusy) return; wheelBusy = true;
  const d = clamp(e.deltaY / 800, -.35, .35), steps = 5, id = 50; // visual wheel-down => finger moves up on the view
  touch('down', p0.x, p0.y, id);
  for (let i = 1; i <= steps; i++) { await new Promise(r => setTimeout(r, 16)); const p = visToPhone(vx, clamp(vy - d * i / steps)); touch('move', p.x, p.y, id); }
  const p1 = visToPhone(vx, clamp(vy - d)); touch('up', p1.x, p1.y, id); wheelBusy = false;
}

/* ---------------- Key mapper runtime ---------------- */
// camera: pointer-locked mouse movement drags a finger inside the region; near the edge it is lifted and re-placed at the anchor
const lookCtrl = () => ctrlsOf('look')[0];
function lookStart(c) { const s = RS(c); s.x = s.ix = c.ax; s.y = s.iy = c.ay; s.on = true; touch('down', s.x, s.y, pidOf(c)); }
function lookEnd(c) { const s = RS(c); if (s.on) { touch('up', s.ix != null ? s.ix : s.x, s.iy != null ? s.iy : s.y, pidOf(c)); s.on = false; } s.pend = null; } // up at the last in-area point, never outside
function lookMove(dx, dy) {
  const c = lookCtrl(); if (!c || S.edit || ptrOf('look', c)) return; const s = RS(c); // a finger owns the camera: mouse-look / pad stay out
  if (!s.on) { if (performance.now() < (s.hold || 0)) return; lookStart(c); }
  const r = contentRect(), k = (c.sens || 1.4) * (prefs.lookSens || 1); // per-camera sensitivity × Settings → Mouse-look sensitivity
  const dvx = dx * k / (r.width || 1), dvy = dy * k / (r.height || 1);
  let px, py;
  switch (effectiveRot()) {
    case 90:  px = dvy; py = -dvx; break;
    case 180: px = -dvx; py = -dvy; break;
    case 270: px = -dvy; py = dvx; break;
    default:  px = dvx; py = dvy;
  }
  s.x += px; s.y += py;
  if (!inRegion(c, s)) { lookEnd(c); s.hold = performance.now() + 30; return; } // lift now, re-place >=30 ms later (APK needs the up to flush)
  s.ix = s.x; s.iy = s.y;
  s.pend = { x: s.x, y: s.y };
}
function lookFlush() { const c = lookCtrl(); if (!c) return; const s = RS(c); if (s.pend && s.on) { touch('move', s.pend.x, s.pend.y, pidOf(c)); } if (s) s.pend = null; }
function toggleLock() {
  if (pcMode()) { if (document.pointerLockElement) document.exitPointerLock(); else video.requestPointerLock?.(); return; }
  if (!gaming()) return toast('Pointer lock is for the Gaming profile');
  if (document.pointerLockElement) document.exitPointerLock(); else video.requestPointerLock?.();
}
document.addEventListener('pointerlockchange', () => { S.lock = !!document.pointerLockElement; $('bLock').classList.toggle('on', S.lock); S.pendingRel = null; if (!S.lock) { S.lockIgnore = 0; const c = lookCtrl(); c && lookEnd(c); ctrlsOf('mouse').forEach(tapUp); } else { S.lockIgnore = performance.now() + 80; toast(pcMode() ? 'Mouse captured. Press Esc to release' : 'Mouse look on. Press Esc to release'); } });

/* tap buttons */
function setCls(c, on) { const el = layer.querySelector(`[data-id="${c.id}"]`); el && el.classList.toggle('p', on); }
function tapDown(c) { const s = RS(c); if (s.down) return; s.down = true; touch('down', c.x, c.y, pidOf(c)); setCls(c, true); }
function tapUp(c) { const s = RS(c); if (!s.down) return; s.down = false; touch('up', c.x, c.y, pidOf(c)); setCls(c, false); }

/* keyboard → controls. Only keys used by the active profile are captured; everything else keeps working. */
const heldKeys = new Set(); let shift = false;
const JOYKEYS = { wasd: ['KeyW', 'KeyA', 'KeyS', 'KeyD'], arrows: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] };
const tapCodes = c => {
  const out = [];
  if (c.code) out.push(c.code);
  if (Array.isArray(c.codes)) c.codes.forEach(k => { if (k && !out.includes(k)) out.push(k); });
  return out;
};
const tapForCode = code => layout.controls.find(c => c.type === 'tap' && tapCodes(c).includes(code));
function mappedCodes() {
  const s = new Set();
  for (const c of layout.controls) {
    if (c.type === 'tap') tapCodes(c).forEach(k => s.add(k));
    if (c.type === 'joy') { if (c.wasd !== false) JOYKEYS.wasd.forEach(k => s.add(k)); if (c.arrows) JOYKEYS.arrows.forEach(k => s.add(k)); }
  }
  return s;
}
const isMapped = code => gaming() && mappedCodes().has(code);
const KEYNAMES = { Space: 'Space', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl', Tab: 'Tab', Enter: 'Enter', Backspace: '⌫' };
const keyLabel = code => KEYNAMES[code] || String(code || '').replace(/^Key|^Digit/, '') || '?';
function releaseAll() {
  heldKeys.clear(); shift = false;
  for (const code of [...S.pressed]) sendInput({ t: 'key', a: 'up', code, key: code });
  S.pressed.clear();
  for (const b of [...S.mouseBtns]) mouseMsg({ a: 'up', b, x: (S.lastMouse && S.lastMouse.x) || 0, y: (S.lastMouse && S.lastMouse.y) || 0 });
  S.mouseBtns.clear(); S.pendingMouse = S.pendingRel = null;
  layout.controls.forEach(c => { if (c.type === 'tap' || c.type === 'mouse') tapUp(c); else if (c.type === 'joy') joyStop(c); else if (c.type === 'look') lookEnd(c); });
  for (const ent of ptrs.values()) { if (ent.kind === 'plain') touch('up', ent.last.x, ent.last.y, ent.id); else if (ent.kind === 'look') { RS(ent.ctrl).ptr = null; touch('up', ent.last.x, ent.last.y, ent.id); } }
  ptrs.clear();
}
function inSiteField(el) {
  if (!el) return false;
  const t = (el.tagName || '').toUpperCase();
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(t)) return true;
  if (el.isContentEditable) return true;
  return !!(el.closest && el.closest('dialog,[contenteditable],[role="textbox"]'));
}
// Site shortcuts are Alt+key only (ChromeOS does not reserve Alt+R/P/M/B/`; Shift+Alt+M and Search+Alt+M are OS-level, which we don't use).
// In Desktop mode they become Ctrl+Alt+key so Alt+letter reaches the desktop.
// 1.6.0: the keys are rebindable in Settings (prefs.keys); SITE_SHORTCUTS keeps the code -> action shape.
const SHORTCUT_ACTIONS = {
  rotate: { label: 'Rotate view', fn: () => cycleRot() }, blackout: { label: 'Blackout phone screen', fn: () => toggleBlackout() },
  pip: { label: 'Picture-in-picture', fn: () => togglePip() }, mute: { label: 'Phone sound', fn: () => toggleAudio() }, lock: { label: 'Mouse look', fn: () => toggleLock() },
};
const SITE_SHORTCUTS = {};
function rebuildShortcuts() {
  for (const k of Object.keys(SITE_SHORTCUTS)) delete SITE_SHORTCUTS[k];
  for (const [a, code] of Object.entries(prefs.keys)) if (SHORTCUT_ACTIONS[a]) SITE_SHORTCUTS[code] = SHORTCUT_ACTIONS[a].fn;
}
rebuildShortcuts();

const shortcutMod = e => pcMode() ? (e.altKey && e.ctrlKey && !e.metaKey && !e.shiftKey) : (e.altKey && !e.ctrlKey && !e.metaKey);
const isSiteShortcut = e => shortcutMod(e) && !!SITE_SHORTCUTS[e.code];
function sendKey(a, e) {
  const o = { t: 'key', a, code: e.code, key: e.key };
  if (S.hid) { o.down = a === 'down'; o.repeat = !!e.repeat; }
  if (pcMode()) { o.ctrl = !!e.ctrlKey; o.alt = !!e.altKey; o.shift = !!e.shiftKey; o.meta = !!e.metaKey; }
  else if (e.ctrlKey) o.ctrl = true;
  sendInput(o);
  if (a === 'down') S.pressed.add(e.code); else S.pressed.delete(e.code);
}
window.addEventListener('keydown', e => {
  if (inSiteField(e.target) || $('dlg').open || ($('prefs') && $('prefs').open) || ($('help') && $('help').open)) return;
  if (S.assign) { // "press a key" for a tap button
    e.preventDefault(); const c = S.assign; S.assign = null;
    if (e.code !== 'Escape') { if (!c.label || c.label === keyLabel(c.code)) c.label = keyLabel(e.code); c.code = e.code; saveMaps(); renderLayout(); }
    return inspect();
  }
  if (S.assignPad) {
    e.preventDefault();
    if (e.code === 'Escape') { S.assignPad = null; S.assignPadIgnore = null; inspect(); }
    return;
  }
  if (S.edit && S.sel && (e.key === 'Delete' || e.key === 'Backspace') && !e.altKey) { e.preventDefault(); return delSel(); }
  if (['F5', 'F11', 'F12'].includes(e.key) || (e.ctrlKey && e.shiftKey && /^[IJC]$/i.test(e.key))) return;
  if (!S.mode) { if (e.key === '?' && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); toggleHelp(); } return; }
  if (shortcutMod(e) && e.code === 'Slash') { e.preventDefault(); if (!e.repeat) toggleHelp(); return; }
  if (isSiteShortcut(e)) { e.preventDefault(); if (!e.repeat) SITE_SHORTCUTS[e.code](); return; }
  if (S.edit) return;
  if (e.key === 'Escape' && !(pcMode() && isFs())) return; // browser exits pointer lock / fullscreen (Keyboard Lock captures Esc in fullscreen Desktop mode)
  e.preventDefault();
  if (gaming() && !pcMode() && !e.metaKey && !e.altKey) {
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') { shift = true; if (!isMapped(e.code)) return; }
    if (isMapped(e.code)) {
      heldKeys.add(e.code);
      const t = tapForCode(e.code);
      if (t) tapDown(t);
      return;
    }
  }
  if (!pcMode() && S.profile === 'productivity' && e.ctrlKey && e.key.toLowerCase() === 'v') { sendClip(); return; }
  sendKey('down', e);
});
window.addEventListener('keyup', e => {
  if (!S.mode || inSiteField(e.target) || $('dlg').open) return;
  if (isSiteShortcut(e) || (e.key === 'Escape' && !(pcMode() && isFs()))) return;
  if (S.edit) return; e.preventDefault();
  if (gaming() && !pcMode()) {
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') { shift = false; if (!isMapped(e.code)) return; }
    if (isMapped(e.code)) {
      heldKeys.delete(e.code);
      const t = tapForCode(e.code);
      if (t && !tapCodes(t).some(k => heldKeys.has(k))) tapUp(t);
      return;
    }
  }
  sendKey('up', e);
});
window.addEventListener('blur', () => S.mode && releaseAll());
window.addEventListener('online', () => { if (S.reconn && S.sig && S.sig.repair) S.sig.repair(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible' && S.mode) releaseAll(); });

/* joysticks: WASD / arrows (or a floating / on-screen stick) → down at the centre, then
   3–4 ramped moves to the target, with a keep-alive move every ~50 ms while held.
   r is a fraction of picture height, or of width when `floating` (default 0.09). */
const JOY_RAMP = 4, JOY_RESEND_MS = 50;
function joyRadii(c, vw, vh) {
  if (c.floating) {
    const rW = clamp(Number.isFinite(+c.r) ? +c.r : 0.09, 0.03, 0.4);
    return { rx: rW, ry: rW * (vw || 1) / (vh || 1) };
  }
  const rH = clamp(Number.isFinite(+c.r) ? +c.r : 0.11, 0.03, 0.4);
  return { rx: rH * (vh || 1) / (vw || 1), ry: rH };
}
function joyVec(c) { // Settings → Joystick sensitivity scales the deflection (capped at full)
  const v = joyVecRaw(c), k = prefs.joySens || 1;
  if (k === 1 || (!v.x && !v.y)) return v;
  let x = v.x * k, y = v.y * k; const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
  return { x, y };
}
function joyVecRaw(c) {
  const s = RS(c); if (s.mouse) return s.mouse;
  if (s.pad && (s.pad.x || s.pad.y)) return s.pad;
  const w = c.wasd !== false, a = !!c.arrows, k = (k1, k2) => (w && heldKeys.has(k1)) || (a && heldKeys.has(k2));
  const x = (k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0), y = (k('KeyS', 'ArrowDown') ? 1 : 0) - (k('KeyW', 'ArrowUp') ? 1 : 0);
  const m = Math.hypot(x, y); if (!m) return { x: 0, y: 0 };
  const mag = shift ? 1 : (c.mag || 1); return { x: x / m * mag, y: y / m * mag }; // diagonals normalized; Shift = full deflection
}
function floatJoyMove(fj, e) {
  const s = RS(fj), p = norm(e), { vw, vh } = nativeSize(), { rx, ry } = joyRadii(fj, vw, vh);
  let x = (p.x - (s.originX ?? fj.x)) / (rx || 1), y = (p.y - (s.originY ?? fj.y)) / (ry || 1);
  const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
  s.mouse = { x, y };
}
function joyTick(c) {
  const s = RS(c), v = joyVec(c), { vw, vh } = nativeSize(), { rx, ry } = joyRadii(c, vw, vh), pid = pidOf(c);
  const knob = layer.querySelector(`[data-id="${c.id}"] i`);
  if (v.x || v.y || s.floatPtr) {
    const ox = s.originX != null ? s.originX : c.x, oy = s.originY != null ? s.originY : c.y;
    const tx = ox + v.x * rx, ty = oy + v.y * ry;
    const now = performance.now();
    if (!s.active) {
      s.active = true; s.cx = ox; s.cy = oy; s.ox = ox; s.oy = oy;
      s.gx = s.gy = s.lx = s.ly = null; s.ramp = 0; s.lastSend = 0;
      touch('down', ox, oy, pid);
      if (knob) knob.style.transform = `translate(calc(-50% + ${v.x * 50}%),calc(-50% + ${v.y * 50}%))`;
      return; // first move goes out on a later frame, on the reliable channel
    }
    s.ramp = (s.ramp || 0) + 1;
    s.gx = s.gx == null ? tx : s.gx + (tx - s.gx) * .5;
    s.gy = s.gy == null ? ty : s.gy + (ty - s.gy) * .5;
    if (Math.hypot(tx - s.gx, ty - s.gy) < 1e-4) { s.gx = tx; s.gy = ty; }
    const k = Math.min(1, s.ramp / JOY_RAMP);
    if (k < 1) { s.cx = s.ox + (s.gx - s.ox) * k; s.cy = s.oy + (s.gy - s.oy) * k; }
    else { s.cx = s.gx; s.cy = s.gy; }
    const moved = s.cx !== s.lx || s.cy !== s.ly;
    const due = !s.lastSend || (now - s.lastSend) >= JOY_RESEND_MS;
    if (moved || due) {
      const first = s.lx == null;
      touch('move', s.cx, s.cy, pid, first);
      s.lx = s.cx; s.ly = s.cy; s.lastSend = now;
    }
    if (knob) knob.style.transform = `translate(calc(-50% + ${v.x * 50}%),calc(-50% + ${v.y * 50}%))`;
  } else if (s.active) joyStop(c);
}
function joyStop(c) {
  const s = RS(c); if (s.active) { touch('up', s.cx, s.cy, pidOf(c)); s.active = false; }
  s.lx = s.ly = s.gx = s.gy = s.ox = s.oy = s.originX = s.originY = null;
  s.ramp = 0; s.lastSend = 0; s.floatPtr = false; s.mouse = null; s.pad = null;
  for (const [k, p] of ptrs) if (p.kind === 'joy' && p.ctrl === c) ptrs.delete(k);
  const k = layer.querySelector(`[data-id="${c.id}"] i`); if (k) k.style.transform = 'translate(-50%,-50%)';
}

/* ---------------- Overlay + layout editor ---------------- */
S.showMap = store.get('showMap', true); S.sel = null; S.assign = null;
function positionLayer() {
  if (!S.mode || !layer) return;
  const surf = $('surf'); if (surf) Object.assign(layer.style, { left: '0', top: '0', width: '100%', height: '100%' });
  const h = (surf && surf.clientHeight) || 0;
  layout.controls.forEach(c => {
    const el = layer.querySelector(`[data-id="${c.id}"]`); if (!el) return;
    if (c.type === 'joy') {
      const w = (surf && surf.clientWidth) || 0;
      const px = c.floating ? c.r * 2 * w : c.r * 2 * h;
      el.style.width = el.style.height = px + 'px';
    }
    else if (c.type !== 'look') el.style.width = el.style.height = c.s * 2 * h + 'px';
  });
}
function renderLayout() {
  layer.innerHTML = ''; const on = gaming() || (S.edit && S.mode === 'rtc'); layer.hidden = !on;
  layer.classList.toggle('edit', S.edit); layer.classList.toggle('quiet', !S.edit && !S.showMap);
  if (!on) return;
  layout.controls.forEach(c => {
    const el = document.createElement('div'); el.dataset.id = c.id;
    if (c.type === 'joy') { el.className = 'joy'; el.innerHTML = '<i></i><small>' + (c.label || '') + '</small>'; }
    else if (c.type === 'look') { el.className = 'lookarea'; el.innerHTML = '<small>' + (c.label || 'Camera') + '</small><u></u>'; }
    else { el.className = 'gb' + (c.type === 'mouse' ? ' mc' : ''); el.innerHTML = (c.label || '') + '<small>' + (c.type === 'mouse' ? (c.button === 2 ? 'R-click' : 'L-click') : (c.label === keyLabel(c.code) ? '' : keyLabel(c.code))) + '</small>'; }
    placeEl(c, el); layer.appendChild(el);
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 && e.button !== undefined && S.edit === false) return;
      if (S.edit) { e.stopPropagation(); e.preventDefault(); select(c); return dragCtrl(c, el, e, e.target.classList.contains('rh') ? 'size' : 'move'); }
      if (c.type === 'look') return;
      e.stopPropagation(); e.preventDefault();
      if (c.type === 'tap') { tapDown(c); const pid = e.pointerId; const up = ev => { if (ev.pointerId !== pid) return; tapUp(c); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); }; window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up); }
      else if (c.type === 'joy') onScreenStick(c, el, e);
    });
    if (S.edit) { const h = document.createElement('b'); h.className = 'rh'; el.appendChild(h); }
  });
  if (S.edit && S.sel) { const c = layout.controls.find(x => x.id === S.sel); if (c) layer.querySelector(`[data-id="${c.id}"]`)?.classList.add('sel'); else S.sel = null; }
  positionLayer();
}
function placeEl(c, el) {
  if (c.type === 'look') Object.assign(el.style, { left: c.x0 * 100 + '%', top: c.y0 * 100 + '%', width: (c.x1 - c.x0) * 100 + '%', height: (c.y1 - c.y0) * 100 + '%' });
  else { el.style.left = c.x * 100 + '%'; el.style.top = c.y * 100 + '%'; }
}
function onScreenStick(c, el, e0) {
  const r = el.getBoundingClientRect(), s = RS(c), pid = e0.pointerId; // this stick follows only the finger that touched it
  const mv = ev => {
    if (ev.pointerId !== pid) return;
    const R = r.width / 2; let vx = (ev.clientX - r.left - R) / R, vy = (ev.clientY - r.top - R) / R; const m = Math.hypot(vx, vy); if (m > 1) { vx /= m; vy /= m; }
    let x, y; switch (effectiveRot()) { case 90: x = vy; y = -vx; break; case 180: x = -vx; y = -vy; break; case 270: x = -vy; y = vx; break; default: x = vx; y = vy; }
    s.mouse = { x, y };
  };
  const up = ev => { if (ev.pointerId !== pid) return; s.mouse = null; window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}
function dragCtrl(c, el, e0, mode) {
  const p0 = norm(e0), start = JSON.parse(JSON.stringify(c)), { vw, vh } = nativeSize();
  const pid = e0.pointerId;
  const mv = ev => {
    if (ev.pointerId !== pid) return;
    const p = norm(ev);
    if (mode === 'size') {
      if (c.type === 'look') { c.x1 = clamp(p.x, c.x0 + .05); c.y1 = clamp(p.y, c.y0 + .05); c.ax = clamp(c.ax, c.x0, c.x1); c.ay = clamp(c.ay, c.y0, c.y1); }
      else { const dH = Math.hypot((p.x - c.x) * vw, (p.y - c.y) * vh) / vh; if (c.type === 'joy') c.r = clamp(c.floating ? dH * vh / vw : dH, .03, .4); else c.s = clamp(dH, .02, .2); }
    } else {
      const dx = p.x - p0.x, dy = p.y - p0.y;
      if (c.type === 'look') { const w = start.x1 - start.x0, h = start.y1 - start.y0; c.x0 = clamp(start.x0 + dx, 0, 1 - w); c.y0 = clamp(start.y0 + dy, 0, 1 - h); c.x1 = c.x0 + w; c.y1 = c.y0 + h; c.ax = clamp(start.ax + (c.x0 - start.x0), c.x0, c.x1); c.ay = clamp(start.ay + (c.y0 - start.y0), c.y0, c.y1); }
      else { c.x = clamp(start.x + dx); c.y = clamp(start.y + dy); }
    }
    placeEl(c, el); positionLayer();
  };
  const up = ev => { if (ev.pointerId !== pid) return; window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); saveMaps(); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}
function select(c) { S.sel = c.id; layer.querySelectorAll('.sel').forEach(x => x.classList.remove('sel')); layer.querySelector(`[data-id="${c.id}"]`)?.classList.add('sel'); inspect(); }
function delSel() { layout.controls = layout.controls.filter(c => c.id !== S.sel); S.sel = null; saveMaps(); maps.list[maps.active] = layout; renderLayout(); inspect(); }
function addControl(type) {
  if (layout.controls.length >= MAX_CONTROLS) return toast('Too many controls');
  const base = { tap: { type: 'tap', label: 'Key', code: '', x: .5, y: .5, s: .06 }, joy: { type: 'joy', label: 'Move', x: .15, y: .65, r: .09, wasd: true, arrows: false, mag: 1, floating: false },
    look: { type: 'look', label: 'Camera', x0: .5, y0: .1, x1: .98, y1: .9, ax: .74, ay: .5, sens: 1.4 }, mouse: { type: 'mouse', label: 'Click', button: 0, x: .5, y: .5, s: .06 } }[type];
  const c = sanitizeControl(base); layout.controls.push(c); saveMaps(); renderLayout(); select(c);
  if (type === 'tap') { S.assign = c; inspect(); }
}
function inspect() {
  const box = $('mpInsp'); if (!box) return; const c = layout.controls.find(x => x.id === S.sel);
  if (!c) { box.textContent = S.edit ? 'Click a control to edit it, or add one above.' : ''; return; }
  box.innerHTML = '';
  const row = (...els) => { const d = document.createElement('div'); d.className = 'mp-row'; els.forEach(x => d.appendChild(x)); box.appendChild(d); };
  const btn = (t, f) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.onclick = f; return b; };
  const lab = document.createElement('input'); lab.value = c.label || ''; lab.maxLength = 10; lab.placeholder = 'Label'; lab.oninput = () => { c.label = lab.value; saveMaps(); const sm = layer.querySelector(`[data-id="${c.id}"]`); if (sm) { const keep = sm.querySelector('.rh'); renderLayout(); } };
  lab.onchange = () => renderLayout();
  const typeName = { tap: 'Tap button', joy: 'Joystick', look: 'Camera area', mouse: 'Mouse click' }[c.type];
  const title = document.createElement('b'); title.textContent = typeName;
  row(title, lab, btn('Delete', delSel));
  const chk = (t, v, f) => { const l = document.createElement('label'); const i = document.createElement('input'); i.type = 'checkbox'; i.checked = v; i.onchange = () => { f(i.checked); saveMaps(); renderLayout(); }; l.append(i, ' ' + t); return l; };
  if (c.type === 'tap') row(btn(S.assign === c ? 'Press a key… (Esc cancels)' : 'Key: ' + keyLabel(c.code) + ' — change', () => { S.assign = c; inspect(); }));

  const PAD_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', '↑', '↓', '←', '→', 'Guide'];
  const padLabel = i => Number.isFinite(+i) && +i >= 0 ? (PAD_NAMES[+i] || ('Button ' + (+i | 0))) : 'not bound';
  if (c.type === 'tap' || c.type === 'mouse') {
    const bound = c.pad != null ? padLabel(c.pad) : 'not bound';
    row(
      btn(S.assignPad === c ? 'Press a gamepad button… (Esc cancels)' : 'Gamepad: ' + bound + ' — bind', () => {
        const down = new Set();
        const gp = [...(navigator.getGamepads?.() || [])].find(g => g && g.connected);
        if (gp) gp.buttons.forEach((x, i) => { if (x && (x.pressed || x.value >= 0.5)) down.add(i); });
        pad.vb.forEach(i => down.add(i));
        S.assignPad = c; S.assignPadIgnore = down; inspect();
      }),
      btn('Clear', () => { delete c.pad; S.assignPad = null; saveMaps(); inspect(); })
    );
  }
  if (c.type === 'joy') {
    row(chk('WASD', c.wasd !== false, v => c.wasd = v), chk('Arrow keys', !!c.arrows, v => c.arrows = v), chk('Full speed', (c.mag || 1) >= 1, v => c.mag = v ? 1 : .6), chk('Floating', !!c.floating, v => { c.floating = v; if (v && !(c.r > 0 && c.r <= .2)) c.r = .09; }));
    const rr = document.createElement('input'); rr.type = 'range'; rr.min = '0.03'; rr.max = '0.25'; rr.step = '0.01'; rr.value = c.r;
    const sv = document.createElement('span');
    const unit = () => (c.floating ? '% of width' : '% of height');
    sv.textContent = Math.round(c.r * 100) + unit();
    rr.oninput = () => { c.r = +rr.value; saveMaps(); sv.textContent = Math.round(c.r * 100) + unit(); positionLayer(); };
    const l = document.createElement('label'); l.append('Radius ', rr, sv); row(l);
  }
  if (c.type === 'mouse') { const sel = document.createElement('select'); sel.innerHTML = '<option value="0">Left click</option><option value="2">Right click</option>'; sel.value = c.button; sel.onchange = () => { c.button = +sel.value; saveMaps(); renderLayout(); }; row(sel); }
  if (c.type === 'look') {
    const r = document.createElement('input'); r.type = 'range'; r.min = .2; r.max = 4; r.step = .1; r.value = c.sens; r.oninput = () => { c.sens = +r.value; saveMaps(); sv.textContent = (+r.value).toFixed(1) + '×'; };
    const sv = document.createElement('span'); sv.textContent = (+c.sens).toFixed(1) + '×'; const l = document.createElement('label'); l.append('Sensitivity ', r, sv); row(l);
    row(btn('Click the picture (or press Alt+`) in-game to lock the mouse; Esc releases', () => {}));
    box.lastChild.firstChild.disabled = true;
  }
}
function refreshProfiles() {
  const sel = $('mpProfile'); if (!sel) return; sel.innerHTML = '';
  Object.keys(maps.list).forEach(n => { const o = document.createElement('option'); o.value = o.textContent = n; sel.appendChild(o); }); sel.value = maps.active;
  const ps = $('mpPreset'); ps.innerHTML = '<option value="">Add preset…</option>'; Object.keys(PRESETS).forEach(n => { const o = document.createElement('option'); o.value = o.textContent = n; ps.appendChild(o); });
}
function useProfile(name) { releaseAll(); pidMap.clear(); maps.active = name; layout = maps.list[name]; saveMaps(); S.sel = null; S.assign = null; S.assignPad = null; S.assignPadIgnore = null; renderLayout(); refreshProfiles(); inspect(); syncPadTouchUI(); }
function syncPadTouchUI() { const el = $('mpPadTouch'); if (el) el.checked = !!(layout && layout.padToTouch); }
function uniqueName(n) { n = (n || 'Profile').trim().slice(0, 30) || 'Profile'; let k = n, i = 2; while (maps.list[k]) k = n + ' ' + i++; return k; }
$('mpProfile').onchange = e => useProfile(e.target.value);
$('mpNew').onclick = () => { const n = prompt('Name for the new profile (e.g. the game):', 'My game'); if (!n) return; const k = uniqueName(n); maps.list[k] = { controls: [] }; useProfile(k); };
$('mpRename').onclick = () => { const n = prompt('Rename profile:', maps.active); if (!n || n === maps.active) return; const k = uniqueName(n); maps.list[k] = layout; delete maps.list[maps.active]; maps.active = k; saveMaps(); refreshProfiles(); };
$('mpDel').onclick = () => { if (Object.keys(maps.list).length < 2) return toast('Keep at least one profile'); if (!confirm('Delete profile "' + maps.active + '"?')) return; delete maps.list[maps.active]; useProfile(Object.keys(maps.list)[0]); };
$('mpPreset').onchange = e => { const n = e.target.value; if (!n) return; const k = uniqueName(n); maps.list[k] = sanitizeProfile(PRESETS[n]()); useProfile(k); toast('Added "' + k + '"'); };
$('mpExport').onclick = () => download(new Blob([JSON.stringify({ rpLayout: 1, name: maps.active, padToTouch: !!layout.padToTouch, controls: layout.controls.map(({ id, ...r }) => r) }, null, 1)], { type: 'application/json' }), 'remoteplay-layout-' + maps.active.replace(/[^\w-]+/g, '_') + '.json');
$('mpImport').onclick = () => $('mpFile').click();
$('mpFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const j = JSON.parse(await f.text()); const p = sanitizeProfile(Array.isArray(j) ? { controls: j } : j);
    if (!p.controls.length) throw new Error('no controls'); const k = uniqueName(j.name || f.name.replace(/\.json$/i, '')); maps.list[k] = p; useProfile(k); toast('Imported "' + k + '"');
  } catch { toast('Not a valid layout file'); }
};
$('mpAddTap').onclick = () => addControl('tap'); $('mpAddJoy').onclick = () => addControl('joy'); $('mpAddLook').onclick = () => addControl('look'); $('mpAddClick').onclick = () => addControl('mouse');
$('mpLabels').checked = S.showMap; $('mpLabels').onchange = e => { S.showMap = e.target.checked; store.set('showMap', S.showMap); renderLayout(); };
if ($('mpPadTouch')) {
  syncPadTouchUI();
  $('mpPadTouch').onchange = e => { layout.padToTouch = !!e.target.checked; maps.list[maps.active] = layout; saveMaps(); };
}
$('mpDone').onclick = () => S.edit && toggleEdit();
refreshProfiles();
function toggleEdit() {
  if (S.mode !== 'rtc') return toast('Layout editor is for WebRTC sessions');
  if (S.hid) return toast('Turn off PC input to edit the touch layout');
  S.edit = !S.edit; releaseAll(); S.assign = null; S.sel = null; renderLayout(); $('bEdit').classList.toggle('on', S.edit); $('mapper').hidden = !S.edit; inspect();
  if (!S.edit) { saveMaps(); toast('Layout saved'); }
  else if (!gaming()) toast('Preview — switch to the Gaming profile to use the layout');
}
$('bEdit').addEventListener('contextmenu', e => { e.preventDefault(); const n = maps.active; maps.list[n] = sanitizeProfile(PRESETS[n] ? PRESETS[n]() : PRESETS.Default()); useProfile(n); toast('Profile reset to ' + (PRESETS[n] ? 'its preset' : 'Default')); });
new ResizeObserver(() => applyRotation()).observe($('stage')); video.addEventListener('loadedmetadata', applyRotation); video.addEventListener('resize', applyRotation);

/* ---------------- Gamepad (real + virtual) ---------------- */
const pad = { buttons: new Array(17).fill(0), axes: [0, 0, 0, 0], last: '', vb: new Set(), vax: [0, 0, 0, 0], real: false };
const PAD_DEAD = 0.15;
const padToTouchOn = () => !!(layout && layout.padToTouch);
function deadStick(x, y, dead = (Number.isFinite(prefs.joyDead) ? prefs.joyDead : PAD_DEAD)) {
  x = +x || 0; y = +y || 0;
  const m = Math.hypot(x, y);
  if (m < dead) return { x: 0, y: 0 };
  const s = Math.min(1, (m - dead) / (1 - dead)) / (m || 1);
  return { x: x * s, y: y * s };
}
function readPad() {
  const gp = [...(navigator.getGamepads?.() || [])].find(g => g && g.connected);
  pad.real = !!gp;
  let b, a;
  if (gp) {
    b = Array.from({ length: 17 }, (_, i) => {
      const x = gp.buttons[i];
      if (!x) return 0;
      const v = x.value != null ? +x.value : (x.pressed ? 1 : 0);
      return Number.isFinite(v) ? +v.toFixed(2) : 0;
    });
    a = Array.from({ length: 4 }, (_, i) => {
      const v = +(gp.axes && gp.axes[i]);
      return Number.isFinite(v) ? +v.toFixed(3) : 0;
    });
  } else {
    b = new Array(17).fill(0); pad.vb.forEach(i => { b[i] = 1; });
    a = [0, 0, 0, 0]; pad.vax.forEach((v, i) => { a[i] = v; });
  }
  pad.buttons = b; pad.axes = a;
  return { b, a, gp };
}
function applyPadToTouch(b, a) {
  if (S.assignPad) {
    const fresh = [];
    b.forEach((v, i) => { if (v >= 0.5 && !(S.assignPadIgnore && S.assignPadIgnore.has(i))) fresh.push(i); });
    if (fresh.length) {
      S.assignPad.pad = fresh[0];
      S.assignPad = null; S.assignPadIgnore = null;
      saveMaps(); inspect();
    }
    return;
  }
  if (!gaming() || S.edit) return;
  const joy = ctrlsOf('joy')[0];
  if (joy) {
    const v = deadStick(a[0], a[1]);
    RS(joy).pad = (v.x || v.y) ? v : null;
  }
  const look = lookCtrl();
  if (look) {
    const v = deadStick(a[2], a[3]);
    if (v.x || v.y) {
      const r = contentRect();
      const scale = (r.width || 800) * 0.012;
      lookMove(v.x * scale, v.y * scale);
    }
  }
  for (const c of layout.controls) {
    if (c.pad == null || (c.type !== 'tap' && c.type !== 'mouse')) continue;
    const on = (b[c.pad] || 0) >= 0.5;
    const s = RS(c);
    if (on) { s.padBtn = true; tapDown(c); }
    else if (s.padBtn) {
      s.padBtn = false;
      if (c.type === 'tap' && tapCodes(c).some(k => heldKeys.has(k))) continue;
      tapUp(c);
    }
  }
}
function pollPad() {
  const { b, a, gp } = readPad();
  if (S.assignPad) { applyPadToTouch(b, a); return; }
  if (padToTouchOn()) { applyPadToTouch(b, a); return; }
  ctrlsOf('joy').forEach(c => { const s = RS(c); if (s.pad) s.pad = null; });
  // Snap tiny axis noise only on the raw-pad path (touch mapping uses a 0.15 deadzone instead).
  const ar = a.map(v => Math.abs(v) < 0.08 ? 0 : v);
  const k = JSON.stringify([b, ar]);
  if (k !== pad.last && (gp || !$('vpad').hidden || pad.last)) { pad.last = k; sendInput({ t: 'pad', buttons: b, axes: ar }); }
}
$('vpad').querySelectorAll('[data-b]').forEach(el => {
  const i = +el.dataset.b; el.addEventListener('pointerdown', e => { e.preventDefault(); pad.vb.add(i); el.classList.add('p'); el.setPointerCapture(e.pointerId); });
  const up = () => { pad.vb.delete(i); el.classList.remove('p'); }; el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
});
[['stickL', 0], ['stickR', 2]].forEach(([id, ai]) => {
  const el = $(id), knob = el.firstElementChild;
  const set = (x, y) => { pad.vax[ai] = x; pad.vax[ai + 1] = y; knob.style.transform = `translate(${x * 35}px,${y * 35}px)`; };
  const mv = e => { const r = el.getBoundingClientRect(), R = r.width / 2; let x = (e.clientX - r.left - R) / R, y = (e.clientY - r.top - R) / R; const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; } set(+x.toFixed(3), +y.toFixed(3)); };
  el.addEventListener('pointerdown', e => { e.preventDefault(); el.setPointerCapture(e.pointerId); mv(e); el.onpointermove = mv; });
  const up = () => { el.onpointermove = null; set(0, 0); }; el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
});
window.addEventListener('gamepadconnected', e => S.mode && toast('Gamepad: ' + e.gamepad.id.slice(0, 40)));

/* ---------------- Main loop ---------------- */
function startLoops() {
  cancelAnimationFrame(S.raf); clearInterval(S.tickT);
  const run = () => {
    if (!S.mode) return;
    const n = performance.now(); if (n - S.lastTickAt < 3.5) return; S.lastTickAt = n;
    // Raw gamepad state only sends on change, so it can be polled every tick. The touch-layout paths (joystick ramp / smoothing
    // count calls, padToTouch) stay on the 12 ms cadence: speeding them up would change the ramp timing the phone expects.
    const rawPad = !S.assignPad && !padToTouchOn();
    if (rawPad) guard('pad', pollPad);
    if (n - S.lastSlow >= 12) {
      S.lastSlow = n;
      if (!rawPad) guard('pad', pollPad);
      guard('joy', () => { if (gaming() && !S.edit) ctrlsOf('joy').forEach(joyTick); });
      guard('lan', () => { if (S.mode === 'lan' && S.lan) { if (!S.lanT || n - S.lanT > 1000) { $('oFps').textContent = S.lan.frames || 0; S.lan.frames = 0; S.lanT = n; $('oLat').textContent = '–'; $('oCodec').textContent = 'H.264'; $('oBr').textContent = '–'; } } });
    }
    kickFlush(); // the timer / rAF backstop obeys the same 4 ms spacing
  };
  const loop = () => { run(); if (S.mode) S.raf = requestAnimationFrame(loop); };
  S.raf = requestAnimationFrame(loop);
  S.tickT = setInterval(run, 4); // ~250 Hz even when rAF is throttled (fullscreen on some browsers, PiP window, background tab)
}

/* ---------------- Home UI: devices, QR, code boxes ---------------- */
const boxes = [...$('codeBoxes').querySelectorAll('input')];
boxes.forEach((b, i) => {
  b.addEventListener('input', () => { b.value = b.value.replace(/\D/g, '').slice(-1); if (b.value && boxes[i + 1]) boxes[i + 1].focus(); if (getCode().length === 6) go(getCode()); });
  b.addEventListener('keydown', e => { if (e.key === 'Backspace' && !b.value && boxes[i - 1]) boxes[i - 1].focus(); if (e.key === 'Enter') $('btnConnect').click(); });
  b.addEventListener('paste', e => { const raw = e.clipboardData.getData('text') || ''; if (raw.trim().startsWith('{')) { try { const j = JSON.parse(raw); if (/^\d{6}$/.test(j.code || '')) { e.preventDefault(); if (j.server) { settings.ntfy = j.server; settings.sig = 'ntfy'; } go(j.code); return; } } catch {} } const t = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 6); if (!t) return; e.preventDefault(); t.split('').forEach((c, j) => boxes[j].value = c); boxes[Math.min(5, t.length)].focus(); if (t.length === 6) go(t); });
});
const getCode = () => boxes.map(b => b.value).join('');
function go(code) { if (!/^\d{6}$/.test(code)) return setMsg('Enter all 6 digits', true); setMsg(''); S.profile = $('profileSel').value; startRtc(code); applyProfileUiOnly(); }
function applyProfileUiOnly() { $('bProfile').value = S.profile; }
$('btnConnect').onclick = () => go(getCode());
let hostCode = randCode();
function drawQr() {
  $('qrCode').textContent = hostCode.slice(0, 3) + ' ' + hostCode.slice(3);
  const u = new URL(location.href); u.search = ''; u.hash = ''; u.searchParams.set('code', hostCode);
  if (LOCAL_MODE) u.searchParams.set('local', '1'); else if (settings.sig === 'own' && settings.ws) u.searchParams.set('ws', settings.ws);
  try { const q = qrcode(0, 'M'); q.addData(u.toString()); q.make(); $('qr').innerHTML = q.createSvgTag({ scalable: true, margin: 0 }); } catch (e) { $('qr').textContent = 'QR error'; dbg(e); }
  $('qr').title = u.toString();
}
$('btnNewCode').onclick = () => { hostCode = randCode(); drawQr(); };
$('btnHostCode').onclick = () => { S.profile = $('profileSel').value; startRtc(hostCode); };
$('profileSel').onchange = e => { S.profile = e.target.value; };
$('bProfile').onchange = e => applyProfile(e.target.value);

function saveDevice(d) {
  const list = store.get('devices', []);
  const i = list.findIndex(x => deviceKey(x) === deviceKey(d));
  const rec = Object.assign({ ts: Date.now(), profile: S.profile, rot: S.rot, orient: S.orient }, i >= 0 ? list[i] : {}, d, { rot: S.rot, orient: S.orient, last: Date.now() });
  if (i >= 0) list[i] = rec; else list.unshift(rec); store.set('devices', list.slice(0, 12));
}
function renderDevices() {
  const list = store.get('devices', []), el = $('devices'); el.innerHTML = '';
  if (!list.length) { el.innerHTML = '<p class="muted small">No devices yet. Paired phones appear here.</p>'; return; }
  list.forEach((d, i) => {
    const row = document.createElement('div'); row.className = 'dev';
    row.innerHTML = `<div><b></b><span></span></div><div class="b"><button class="small">Connect</button><button class="small ghost" aria-label="Forget this device"><span class="ico" data-icon="close"></span></button></div>`;
    hydrateIcons(row);
    row.querySelector('b').textContent = d.name; row.querySelector('span').textContent = (d.kind === 'lan' ? `LAN ${d.host}:${d.port}` : `Code ${d.code}`) + ' · ' + new Date(d.ts).toLocaleDateString();
    const [c, x] = row.querySelectorAll('button');
    c.onclick = () => { S.profile = d.profile || 'desktop'; $('profileSel').value = S.profile; if (d.orient) setOrient(d.orient, true); d.kind === 'lan' ? startLan(d.host, d.port, d.fp) : startRtc(d.code); };
    x.onclick = () => { const l = store.get('devices', []); l.splice(i, 1); store.set('devices', l); renderDevices(); };
    el.appendChild(row);
  });
}
$('btnWiredOpen') && ($('btnWiredOpen').onclick = () => {
  const h = $('wiredHost').value.trim(); if (!h) return setMsg('Enter the gateway / phone IP first', true);
  const host = h.includes(':') && !h.startsWith('[') ? '[' + h + ']' : h;
  window.open('http://' + host + ':8765/', '_blank', 'noopener');
});
/* Direct LAN form */

$('lanHost').value = store.get('lanHost', ''); $('lanFp').value = store.get('lanFp', '');
$('btnTrust').onclick = () => { const h = $('lanHost').value.trim(); if (!h) return setMsg('Enter the phone IP first', true); window.open(`https://${h.includes(':') ? '[' + h + ']' : h}:${$('lanPort').value || 8765}/`, '_blank', 'noopener'); setMsg('Accept the certificate warning in the new tab, close it, then press Connect.'); };
$('btnLan').onclick = () => { const h = $('lanHost').value.trim(); if (!h) return setMsg('Enter the phone IP', true); store.set('lanHost', h); store.set('lanFp', $('lanFp').value); S.profile = $('profileSel').value; startLan(h, +$('lanPort').value || 8765, $('lanFp').value); };


/* ---------------- Picture-in-Picture ---------------- */
function pipVisualSize(longSide) {
  const { vw, vh } = nativeSize();
  const rot = effectiveRot();
  const visW = rot % 180 === 0 ? vw : vh, visH = rot % 180 === 0 ? vh : vw;
  const long = longSide || 480;
  if (visW >= visH) return { w: long, h: Math.max(160, Math.round(long * visH / visW)) };
  return { w: Math.max(160, Math.round(long * visW / visH)), h: long };
}
function sizePipWindow() {
  if (!S.pipWin || S.pipWin.closed) return;
  const sz = pipVisualSize(Math.max(S.pipWin.innerWidth, S.pipWin.innerHeight, 360));
  try { S.pipWin.resizeTo(sz.w, sz.h); } catch {}
}
function pipBtnState(on) {
  const b = $('bPip');
  if (b) { b.classList.toggle('on', !!on); const l = b.querySelector('.mlabel'); if (l) l.textContent = on ? 'Pop in' : 'Pop out'; }
}
async function togglePip() {
  if ((S.pipWin && !S.pipWin.closed) || document.pictureInPictureElement) return closePip();
  if (!S.mode) return toast('Connect to a phone first');
  if (window.documentPictureInPicture && documentPictureInPicture.requestWindow) {
    try {
      const sz = pipVisualSize(480);
      const win = await documentPictureInPicture.requestWindow({ width: sz.w, height: sz.h });
      setupDocPip(win);
      return;
    } catch (e) {
      dbg('Document PiP failed, trying video PiP', e);
    }
  }
  const el = surface();
  if (document.pictureInPictureEnabled && el && typeof el.requestPictureInPicture === 'function') {
    try {
      await startVideoPip();
      return;
    } catch (e) {
      dbg('video PiP failed', e);
      return toast('Could not open the pop-out window');
    }
  }
  toast('Picture-in-Picture isn’t supported in this browser. Try Chrome or Edge.');
}
function setupDocPip(win) {
  S.pipWin = win;
  const doc = win.document;
  doc.title = 'RemotePlay';
  doc.documentElement.style.height = '100%';
  Object.assign(doc.body.style, { margin: '0', height: '100%', background: '#000', overflow: 'hidden', color: '#e8eaf0', fontFamily: 'system-ui,sans-serif' });
  [...document.querySelectorAll('style, link[rel="stylesheet"]')].forEach(n => doc.head.appendChild(n.cloneNode(true)));
  const wrap = doc.createElement('div');
  wrap.id = 'pipStage';
  Object.assign(wrap.style, { position: 'fixed', inset: '0', display: 'grid', placeItems: 'center', background: '#000' });
  const bar = doc.createElement('div');
  bar.className = 'bar-in pip-bar';
  bar.style.cssText = 'position:absolute;top:8px;left:50%;transform:translateX(-50%);z-index:2;display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:center;background:#14161dee;border:1px solid #262a36;border-radius:12px;padding:6px';
  bar.innerHTML = '<div class="seg compact pip-orient" role="radiogroup" aria-label="Orientation">' +
    '<button type="button" data-orient="auto">Auto</button><button type="button" data-orient="portrait">Portrait</button><button type="button" data-orient="landscape">Landscape</button></div>' +
    '<button type="button" id="pipRot" aria-label="Rotate">' + iconHTML('rotate') + '</button><button type="button" id="pipClose">Pop in</button>';
  wrap.appendChild(bar);
  const surf = $('surf');
  const home = surf.parentElement;
  wrap.appendChild(surf);
  doc.body.appendChild(wrap);
  const ph = $('pipPlaceholder'); if (ph) ph.hidden = false;
  pipBtnState(true);
  syncOrientUI();
  applyRotation();
  bar.querySelectorAll('[data-orient]').forEach(b => b.addEventListener('click', () => setOrient(b.dataset.orient)));
  bar.querySelector('#pipRot').onclick = cycleRot;
  bar.querySelector('#pipClose').onclick = () => closePip();
  const fwd = type => (e) => { window.dispatchEvent(new KeyboardEvent(type, { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, bubbles: true })); if (['KeyP','KeyR','KeyB'].includes(e.code) || e.key === '`') e.preventDefault(); };
  win.addEventListener('keydown', fwd('keydown'));
  win.addEventListener('keyup', fwd('keyup'));
  win.addEventListener('resize', () => applyRotation());
  win.addEventListener('pagehide', () => { if (surf && home) home.insertBefore(surf, home.firstChild); if (ph) ph.hidden = true; S.pipWin = null; pipBtnState(false); applyRotation(); });
  toast('Popped out — controls and touch work in the new window (Chrome/Edge Document PiP)');
}
async function startVideoPip() {
  const el = surface();
  const rot = effectiveRot();
  if (rot === 0) {
    el.autoplay = true; el.muted = !S.audioOn; el.volume = video.volume;
    await el.requestPictureInPicture();
  } else {
    const { vw, vh } = nativeSize();
    const visW = rot % 180 === 0 ? vw : vh, visH = rot % 180 === 0 ? vh : vw;
    const c = document.createElement('canvas'); c.width = visW; c.height = visH;
    const g = c.getContext('2d');
    const tick = () => {
      if (!document.pictureInPictureElement) return;
      g.save(); g.translate(visW / 2, visH / 2); g.rotate(rot * Math.PI / 180); g.drawImage(el, -vw / 2, -vh / 2, vw, vh); g.restore();
      S.pipRaf = requestAnimationFrame(tick);
    };
    const v = document.createElement('video'); v.autoplay = true; v.playsInline = true;
    const mix = new MediaStream(c.captureStream(30).getVideoTracks());
    const src = S.stream || video.srcObject;
    if (src && src.getAudioTracks) src.getAudioTracks().forEach(tr => mix.addTrack(tr));
    v.srcObject = mix; v.muted = !S.audioOn; v.volume = video.volume;
    await v.play().catch(() => { v.muted = true; return v.play().catch(() => {}); });
    S.pipFallback = v;
    tick();
    await v.requestPictureInPicture();
  }
  pipBtnState(true);
  toast('Popped out — this fallback window is view-only. Chrome or Edge can pop out a window that still takes input.');
  const onLeave = () => { pipBtnState(false); if (S.pipRaf) cancelAnimationFrame(S.pipRaf); S.pipFallback = null; video.removeEventListener('leavepictureinpicture', onLeave); };
  video.addEventListener('leavepictureinpicture', onLeave);
  if (S.pipFallback) S.pipFallback.addEventListener('leavepictureinpicture', onLeave);
}
function closePip(quiet) {
  try { if (S.pipWin && !S.pipWin.closed) S.pipWin.close(); } catch {}
  S.pipWin = null;
  try { if (document.pictureInPictureElement) document.exitPictureInPicture(); } catch {}
  if (S.pipRaf) cancelAnimationFrame(S.pipRaf);
  S.pipFallback = null;
  const surf = $('surf'), home = $('view') || $('stage');
  if (surf && home && surf.parentElement !== home) home.insertBefore(surf, home.firstChild);
  const ph = $('pipPlaceholder'); if (ph) ph.hidden = true;
  pipBtnState(false);
  applyRotation();
  if (!quiet) toast('Pop-out closed');
}

/* session bar */
$('btnRetry').onclick = () => { const c = S.code; if (c) go(c); }; $('btnCancel').onclick = endSession;
$('bEnd').onclick = endSession; $('bShot').onclick = screenshot; $('bTouchReset').onclick = () => { resetTouch(); setMenu(false); }; $('touchChip').onclick = resetTouch; $('bRec').onclick = toggleRec; $('bClip').onclick = sendClip; $('bAudio').onclick = toggleAudio;
if ($('bPrev')) $('bPrev').onclick = () => sendMedia('prev');
if ($('bPlay')) $('bPlay').onclick = () => sendMedia('playpause');
if ($('bNext')) $('bNext').onclick = () => sendMedia('next');
if ($('bVol')) { $('bVol').value = String(Math.round((S.vol || 1) * 100)); $('bVol').addEventListener('input', e => setVolume((+e.target.value) / 100)); }
if ($('soundPrompt')) $('soundPrompt').onclick = () => { setAudio(true); tryPlay(); };
applyAudio();
$('bFile').onclick = () => $('fileIn').click(); $('fileIn').onchange = e => e.target.files[0] && sendFile(e.target.files[0]);
$('bFull').onclick = () => document.fullscreenElement ? document.exitFullscreen() : $('stage').requestFullscreen?.();
$('bLock').onclick = toggleLock; $('bEdit').onclick = toggleEdit; $('bRot').onclick = cycleRot; $('bBlack').onclick = toggleBlackout; $('bLow').onclick = () => { S.lowLat = !S.lowLat; store.set('lowLat', S.lowLat); applyLatency(); sendQuality(); toast(S.lowLat ? 'Low-latency mode' : 'Smooth mode'); }; $('bRoot').onclick = () => { $('rootPanel').hidden = !$('rootPanel').hidden; };
if ($('bDesk')) $('bDesk').onclick = toggleDesktop;
if ($('bCursor')) $('bCursor').onclick = toggleLocalCursor;
applyLatency(); $('bPip').onclick = togglePip;
document.querySelectorAll('#orientHome button, #orientBar button').forEach(b => b.addEventListener('click', () => setOrient(b.dataset.orient)));
syncOrientUI();
document.querySelectorAll('#fitBar button').forEach(b => b.addEventListener('click', () => setFit(b.dataset.fit)));
document.querySelectorAll('#deskScaleBar button').forEach(b => b.addEventListener('click', () => setDeskScale(b.dataset.scale)));
syncFitUI();
$('bOverlay').onclick = () => { $('overlay').hidden = !$('overlay').hidden; $('bOverlay').classList.toggle('on', !$('overlay').hidden); };
$('bPad').onclick = () => { $('vpad').hidden = !$('vpad').hidden; $('bPad').classList.toggle('on', !$('vpad').hidden); };
['bPreset', 'bFps', 'bRes'].forEach(id => $(id).onchange = sendQuality);
function isFs() { return !!document.fullscreenElement && (document.fullscreenElement === $('stage') || ($('stage') && $('stage').contains(document.fullscreenElement))); }
const menuEl = $('menu');
const menuOpen = () => !!menuEl && !menuEl.hidden;
let barHover = false;
function hideBar() {
  const bar = $('bar'); if (!bar) return;
  if (menuOpen() || barHover) { S.barT = setTimeout(hideBar, 2000); return; }
  bar.classList.add('idle'); const h = $('barHandle'); if (h) h.hidden = false;
}
function showBar(auto) {
  const bar = $('bar'); if (!bar) return;
  bar.classList.remove('idle'); const h = $('barHandle'); if (h) h.hidden = true;
  clearTimeout(S.barT);
  if (auto !== false) S.barT = setTimeout(hideBar, 2000); // slim bar fades out after 2 s idle, windowed or fullscreen
}
function setMenu(open) {
  if (!menuEl) return;
  menuEl.hidden = !open; const m = $('bMore'); m.classList.toggle('on', open); m.setAttribute('aria-expanded', String(open));
  if (open) { showBar(false); const d = $('diagText'); if (d && $('diagBox') && $('diagBox').open) d.value = diagReport(); } else showBar(true);
}
function syncBarMode() {
  const fs = isFs(), stage = $('stage');
  if (stage) stage.classList.toggle('fs', fs);
  btnIcon('bFull', fs ? 'fullscreen-exit' : 'fullscreen');
  showBar(true);
  applyRotation();
  syncKeyboardLock();
  if (S.desktop) maybeResendDesktop();
}
document.addEventListener('fullscreenchange', syncBarMode);
window.addEventListener('resize', () => { applyRotation(); if (S.desktop) maybeResendDesktop(); });
const stage = $('stage');
const nearTop = e => e.clientY - stage.getBoundingClientRect().top <= 72;
stage.addEventListener('pointermove', e => { if (nearTop(e) && !document.pointerLockElement) showBar(true); }, { passive: true });
stage.addEventListener('pointerdown', e => { if (nearTop(e) && !document.pointerLockElement) showBar(true); }, { passive: true });
const barEl = $('bar');
if (barEl) {
  barEl.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') barHover = true; showBar(true); });
  barEl.addEventListener('pointerleave', () => { barHover = false; showBar(true); });
  barEl.addEventListener('pointermove', () => showBar(true), { passive: true });
}
if ($('barHandle')) $('barHandle').onclick = e => { e.stopPropagation(); showBar(true); };
$('bMore').onclick = () => setMenu(!menuOpen());
document.addEventListener('pointerdown', e => { if (menuOpen() && !$('bar').contains(e.target)) setMenu(false); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && menuOpen()) setMenu(false); }, true);
if ($('bHid')) $('bHid').onclick = toggleHid;
function setBadge(on) { S.badge = !!on; store.set('badge', S.badge); const b = $('perfBadge'); if (b) b.hidden = !S.badge; if ($('bBadge')) $('bBadge').classList.toggle('on', S.badge); updateStatsBadge(); }
if ($('bBadge')) $('bBadge').onclick = () => setBadge(!S.badge);
setBadge(S.badge);
function latLine() {
  const st = S.stat || {}, pl = phoneLat(S.phone);
  const site = 'site: decode/receive buffer ' + (st.jb > 0 ? Math.round(st.jb) + ' ms' : '-') + ', rtt ' + (st.rtt != null ? Math.round(st.rtt * 1000) + ' ms' : '-') + ', codec ' + (st.codec || '-') + ', dropped ' + (st.dropped || 0);
  if (!pl) return site + ' | phone latency: not reported (older APK)';
  const v = x => (x == null ? '-' : f1(x) + ' ms');
  return site + ' | phone: total ' + v(pl.total) + ' = capture ' + v(pl.cap) + ' + encode ' + v(pl.enc) + ' + send ' + v(pl.send) + (pl.qp != null ? ', qp ' + f1(pl.qp) : '') + (pl.fpsCap ? ', fps capped at ' + pl.fpsCap : '') + (pl.lowest != null ? ', lowest-latency ' + (pl.lowest ? 'on' : 'off') : '') + (pl.hints ? ', hints: ' + pl.hints : '');
}
function diagReport() {
  const pc = S.pc;
  return ['RemotePlay ' + APP_VERSION, navigator.userAgent,
    'mode ' + S.mode + ' up ' + S.up + ' reconnecting ' + !!S.reconn + ' stale ' + S.stale,
    'pc ' + (pc ? pc.connectionState + '/' + pc.iceConnectionState : '-') + ' dc ' + (S.dc ? S.dc.readyState : '-') + ' fast ' + (S.fast ? S.fast.readyState : '-'),
    'last ka ' + (S.kaSeen ? Math.round(performance.now() - S.lastKa) + ' ms ago' : 'never') + ' net ' + (S.net || '-'),
    'picture ' + S.vw + 'x' + S.vh + ' pc-input ' + S.hid + ' desktop ' + S.desktop + ' codecHw ' + JSON.stringify(S.codecHw || {}),
    latLine(), '---'].concat(DIAG.log).join('\n');
}
if ($('diagBox')) $('diagBox').addEventListener('toggle', () => { if ($('diagBox').open) $('diagText').value = diagReport(); });
if ($('diagCopy')) $('diagCopy').onclick = async () => {
  const t = diagReport(); $('diagText').value = t;
  try { await navigator.clipboard.writeText(t); toast('Diagnostics copied'); } catch { $('diagText').select(); try { document.execCommand('copy'); toast('Diagnostics copied'); } catch { toast('Select the text and copy it'); } }
};
/* quality picker */
(function initQuality() {
  const q = $('bQuality'), m = $('bBitrate'); if (!q || !m) return;
  q.value = store.get('qsel', 'auto'); if (q.value !== store.get('qsel', 'auto')) q.value = 'auto';
  m.value = String(store.get('mbps', 0)); if (m.value !== String(store.get('mbps', 0))) m.value = '0';
  q.onchange = () => { store.set('qsel', q.value); S.fpsUser = false; syncManualUi(); sendQuality(); };
  m.onchange = () => { store.set('mbps', +m.value); sendQuality(); };
  $('bFps').addEventListener('change', () => { S.fpsUser = true; });
})();
stage.addEventListener('dragover', e => { e.preventDefault(); $('drop').hidden = false; });
stage.addEventListener('dragleave', () => $('drop').hidden = true);
stage.addEventListener('drop', e => { e.preventDefault(); $('drop').hidden = true; [...e.dataTransfer.files].forEach(sendFile); });
document.addEventListener('paste', e => { if (S.mode && e.target.tagName !== 'INPUT') { const t = e.clipboardData.getData('text'); if (t) sendInput({ t: 'clipboard', text: t }); } });

/* settings */
$('btnSettings').onclick = () => {
  $('sSig').value = settings.sig; $('sWs').value = settings.ws; $('sStun').value = settings.stun; $('sTurn').value = settings.turn; $('sTu').value = settings.tu; $('sTc').value = settings.tc; $('sCodec').value = settings.codec; $('sLocal').checked = !!settings.localOnly; $('dlg').showModal();
};
$('sSave').onclick = () => { Object.assign(settings, { sig: $('sSig').value, ws: $('sWs').value.trim(), stun: $('sStun').value.trim(), turn: $('sTurn').value.trim(), tu: $('sTu').value, tc: $('sTc').value, codec: $('sCodec').value, localOnly: $('sLocal').checked }); if (!LOCAL_MODE) store.set('settings', settings); badge(); drawQr(); };
function initRelease() {
  const v = $('ver'); if (v) v.textContent = 'v' + APP_VERSION;
  document.querySelectorAll('[data-apk]').forEach(a => { a.href = APK_URL; a.rel = 'noopener'; });
}
/* ---------------- 1.6.0: viewer size for quality (APK §14d) ---------------- */
function viewerSize() { return { vw: Math.max(1, Math.round(window.innerWidth || screen.width || 1)), vh: Math.max(1, Math.round(window.innerHeight || screen.height || 1)) }; }
window.addEventListener('resize', () => {
  clearTimeout(S.vqT);
  S.vqT = setTimeout(() => { if (S.mode !== 'rtc' || !S.lastVq) return; const v = viewerSize(); if (Math.abs(v.vw / v.vh - S.lastVq) >= 0.02) sendQuality(); }, 700); // phone re-applies at 0.02 aspect change
});

/* ---------------- 1.6.0: theme, accent, control look ---------------- */
const mqLight = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
function applyTheme() {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme === 'auto' ? (mqLight && mqLight.matches ? 'light' : 'dark') : prefs.theme;
  const ac = prefs.accent === 'phone' ? (S.phoneAccent || '') : prefs.accent;
  if (ac) root.style.setProperty('--ac', ac); else root.style.removeProperty('--ac');
  root.style.setProperty('--ctl-op', String(prefs.ctlOpacity)); root.style.setProperty('--ctl-scale', String(prefs.ctlSize));
}
if (mqLight && mqLight.addEventListener) mqLight.addEventListener('change', () => { if (prefs.theme === 'auto') applyTheme(); });

/* ---------------- 1.6.0: Settings panel ---------------- */
function setPref(k, v) {
  if (!(k in PREF_DEFAULTS) || k === 'keys') return;
  prefs[k] = v; savePrefs();
  const fresh = loadPrefs(); prefs[k] = fresh[k]; // re-validate (range / enum)
  applyTheme(); syncPrefsUi();
}
function setShortcut(act, code) {
  if (!SHORTCUT_ACTIONS[act]) return { ok: false, err: 'Unknown action' };
  if (!BINDABLE.test(code || '')) return { ok: false, err: 'Use a letter, digit or punctuation key' };
  const other = Object.keys(prefs.keys).find(a => a !== act && prefs.keys[a] === code);
  if (other) return { ok: false, err: scLabel(code) + ' is already used by ' + SHORTCUT_ACTIONS[other].label };
  prefs.keys[act] = code; savePrefs(); rebuildShortcuts(); refreshShortcutTitles(); syncPrefsUi();
  return { ok: true };
}
function resetShortcuts() { prefs.keys = Object.assign({}, PREF_KEYS); savePrefs(); rebuildShortcuts(); refreshShortcutTitles(); syncPrefsUi(); }
function prefKeyMsg(t, err) { const m = $('pKeyMsg'); if (m) { m.textContent = t || ''; m.classList.toggle('err', !!err); } }
const RANGES = [['pLookSens', 'lookSens', v => (+v).toFixed(1) + '×'], ['pJoyDead', 'joyDead', v => Math.round(v * 100) + '%'], ['pJoySens', 'joySens', v => (+v).toFixed(2) + '×'], ['pCtlOp', 'ctlOpacity', v => Math.round(v * 100) + '%'], ['pCtlSize', 'ctlSize', v => Math.round(v * 100) + '%']];
function syncPrefsUi() {
  if (!$('prefs')) return;
  document.querySelectorAll('#pTheme button').forEach(b => b.classList.toggle('on', b.dataset.v === prefs.theme));
  const sw = $('pAccent'); sw.innerHTML = '';
  const add = (val, title, txt) => {
    const b = document.createElement('button'); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.dataset.v = val;
    if (txt) { b.className = 'txt'; b.textContent = txt; } else b.style.setProperty('--sw', val || ACCENTS[0]);
    b.classList.toggle('on', prefs.accent === val); b.onclick = () => setPref('accent', val); sw.appendChild(b);
  };
  add('', 'Default blue'); ACCENTS.slice(1).forEach(c => add(c, 'Accent ' + c));
  if (S.phoneAccent) add('phone', 'Match phone accent', 'Match phone');
  const mod = shortcutHint(); $('pModHint').textContent = '(' + mod.replace(/\+$/, '') + ' + key)';
  const box = $('pKeys');
  if (!S.bindAct) {
    box.innerHTML = '';
    Object.entries(SHORTCUT_ACTIONS).forEach(([act, a]) => {
      const l = document.createElement('span'); l.textContent = a.label;
      const b = document.createElement('button'); b.type = 'button'; b.dataset.act = act; b.textContent = mod + scLabel(prefs.keys[act]);
      b.onclick = () => { S.bindAct = act; b.classList.add('wait'); b.textContent = 'Press a key…'; prefKeyMsg('Press the new key (Esc cancels).'); };
      box.append(l, b);
    });
  }
  for (const [id, k, f] of RANGES) { const el = $(id); if (el) { el.value = prefs[k]; const o = $(id + 'V'); if (o) o.textContent = f(prefs[k]); } }
  $('pAuto').checked = !!prefs.autoConnect;
}
function openPrefs() { S.bindAct = null; prefKeyMsg(''); syncPrefsUi(); if (!$('prefs').open) $('prefs').showModal(); }
(function initPrefs() {
  const dlg = $('prefs'); if (!dlg) return;
  document.querySelectorAll('#pTheme button').forEach(b => { b.onclick = () => setPref('theme', b.dataset.v); });
  for (const [id, k] of RANGES) { const el = $(id); if (el) el.oninput = () => setPref(k, +el.value); }
  $('pAuto').onchange = () => setPref('autoConnect', $('pAuto').checked);
  $('pKeysReset').onclick = () => { S.bindAct = null; resetShortcuts(); prefKeyMsg('Shortcuts reset to the defaults.'); };
  $('pReset').onclick = () => { S.bindAct = null; Object.assign(prefs, JSON.parse(JSON.stringify(PREF_DEFAULTS))); savePrefs(); rebuildShortcuts(); refreshShortcutTitles(); applyTheme(); syncPrefsUi(); prefKeyMsg('All settings reset.'); };
  $('pConn').onclick = () => { dlg.close(); $('btnSettings').click(); };
  dlg.addEventListener('keydown', e => {
    if (!S.bindAct) return;
    e.preventDefault(); e.stopPropagation();
    if (/^(Shift|Control|Alt|Meta|OS)(Left|Right)?$/.test(e.code)) return; // wait for the real key
    const act = S.bindAct; S.bindAct = null;
    if (e.code === 'Escape') { prefKeyMsg(''); syncPrefsUi(); return; }
    const r = setShortcut(act, e.code);
    if (r.ok) { prefKeyMsg(SHORTCUT_ACTIONS[act].label + ': ' + shortcutHint() + scLabel(e.code)); syncPrefsUi(); }
    else { prefKeyMsg(r.err, true); syncPrefsUi(); }
  }, true);
  dlg.addEventListener('close', () => { S.bindAct = null; });
  $('btnPrefs').onclick = openPrefs;
  $('bPrefs').onclick = () => { setMenu(false); openPrefs(); };
})();

/* ---------------- 1.6.0: cheat sheet ---------------- */
function toggleHelp() {
  const d = $('help'); if (!d) return;
  if (d.open) { d.close(); return; }
  const mod = shortcutHint(), body = $('helpBody');
  const rows = Object.entries(SHORTCUT_ACTIONS).map(([act, a]) => `<kbd>${esc(mod + scLabel(prefs.keys[act]))}</kbd><span>${esc(a.label)}</span>`).join('') + `<kbd>${esc(mod)}/</kbd><span>This sheet (or ? before connecting)</span>`;
  body.innerHTML = `<div class="help-keys">${rows}</div><ul>
    <li>While connected, plain keys go to the phone (or to your key mapping). Site shortcuts always need ${esc(mod.replace(/\+$/, ''))}.</li>
    <li>In Desktop mode and with Real keyboard &amp; mouse, shortcuts use Ctrl+Alt so Alt reaches the phone.</li>
    <li>Esc leaves mouse look and fullscreen. Change keys in Settings → Shortcuts.</li>
    <li>Screenshot saves the current frame as a PNG. Pop out keeps the stream in a small window.</li>
  </ul>`;
  d.showModal();
}
const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
$('btnHelp').onclick = toggleHelp;
$('bHelp').onclick = () => { setMenu(false); toggleHelp(); };
$('bSnap').onclick = () => screenshot();

/* ---------------- 1.6.0: auto-connect ---------------- */
function autoConnectLast() {
  const list = store.get('devices', []) || [];
  if (!list.length) return false;
  const d = list.slice().sort((a, b) => (b.last || b.ts || 0) - (a.last || a.ts || 0))[0];
  if (!d || (d.kind === 'lan' ? !d.host : !/^\d{6}$/.test(d.code || ''))) return false;
  setTimeout(() => {
    if (S.mode) return;
    S.profile = d.profile || 'desktop'; $('profileSel').value = S.profile; if (d.orient) setOrient(d.orient, true);
    toast('Connecting to ' + (d.name || 'your phone') + '…');
    d.kind === 'lan' ? startLan(d.host, d.port, d.fp) : startRtc(d.code);
  }, 400);
  return true;
}

/* ---------------- 1.6.0: phone capabilities (accent, launcher, heat) ---------------- */
S.heatModes = []; S.apps = null;
function setQolCaps(caps, m) {
  caps = caps || {};
  S.phoneAccent = /^#[0-9a-f]{6}$/i.test(caps.accent || '') ? caps.accent : null;
  S.appsCap = !!(caps.apps && caps.launch);
  $('bApps').hidden = !S.appsCap; if (!S.appsCap) $('appsPanel').hidden = true;
  const hc = caps.heat && typeof caps.heat === 'object' && !Array.isArray(caps.heat) ? caps.heat : null; // APK 1.7.0 §15.1 {modes, mode, steps}
  const HEAT_LABELS = { cool: 'Cool', balanced: 'Balanced', perf: 'Performance' };
  S.heatModes = (hc && Array.isArray(hc.modes) ? hc.modes : []).filter(x => typeof x === 'string' && x).map(id => ({ id, label: HEAT_LABELS[id] || id[0].toUpperCase() + id.slice(1) }));
  renderHeat(hc && hc.mode != null ? String(hc.mode) : (S.phone && S.phone.heat && S.phone.heat.mode != null ? String(S.phone.heat.mode) : null));
  S.profCap = !!caps.profiles; $('bProfiles').hidden = !S.profCap; if (!S.profCap) $('profPanel').hidden = true;
  applyTheme(); if ($('prefs').open) syncPrefsUi();
}
function resetQolCaps() {
  S.appsCap = false; S.apps = null; S.appsDone = false; S.phoneAccent = null; S.heatModes = []; S.fg = null; S.fgLabel = null; S.profCap = false; S.profs = null; restoreGameKeymap(true);
  { const bp = $('bProfiles'); if (bp) bp.hidden = true; const pp = $('profPanel'); if (pp) pp.hidden = true; const r1 = $('oPowerRow'); if (r1) r1.hidden = true; const r2 = $('oHeatRow'); if (r2) r2.hidden = true; }
  const b = $('bApps'); if (b) b.hidden = true; const ap = $('appsPanel'); if (ap) ap.hidden = true;
  renderHeat(null); applyTheme();
}
/* Heat mode: shown only when the phone lists modes (hello.caps.heatModes); see PROTOCOL.md. */
function renderHeat(cur) {
  const row = $('bHeatRow'), sel = $('bHeat'); if (!row || !sel) return;
  row.hidden = !S.heatModes.length; sel.innerHTML = '';
  S.heatModes.forEach(h => { const o = document.createElement('option'); o.value = h.id; o.textContent = h.label; sel.appendChild(o); });
  if (cur != null) syncHeatUi(cur);
}
function syncHeatUi(mode) { const sel = $('bHeat'); if (sel && [...sel.options].some(o => o.value === mode)) sel.value = mode; S.heatMode = mode; }
function setHeat(mode) { if (!S.heatModes.some(h => h.id === mode)) return; S.heatMode = mode; sendInput({ t: 'heat', mode }); }
function onHeatReply(m) {
  if (m.event === 'step') { // §15.1 push on every step change
    const st = +m.step || 0, from = +m.from || 0;
    if (st > from) toast('Phone is warm: stream reduced (heat step ' + st + ')', 3500);
    else if (st === 0 && from > 0) toast('Phone cooled down: full quality again', 3000);
    S.phone.heat = Object.assign({}, S.phone.heat || {}, { step: st, eff: m.eff, reason: m.reason }); updatePowerHeat(S.phone); updateStatsBadge();
    return;
  }
  if (m.ok === false) toast('Heat mode: ' + (m.err || 'not changed'), 3000);
  if (m.mode != null) syncHeatUi(String(m.mode));
}
/* §15.1 stats.heat and §15.2 stats.power in the overlay (rows hidden when the phone does not send them) */
function updatePowerHeat(m) {
  const pw = m && m.power && typeof m.power === 'object' ? m.power : null, hz = m && m.heat && typeof m.heat === 'object' ? m.heat : null;
  const pr = $('oPowerRow'), hr = $('oHeatRow');
  if (pr && pw) {
    pr.hidden = false;
    $('oPower').textContent = [pw.plugged ? 'plugged in' : 'on battery', pw.charging ? 'charging' : '', pw.bypass && pw.bypass !== 'off' ? 'bypass ' + pw.bypass : '', Number.isFinite(+pw.currentMa) && pw.currentMa !== null ? Math.round(+pw.currentMa) + ' mA' : ''].filter(Boolean).join(' · ');
  }
  if (hr && hz) {
    hr.hidden = false;
    const eff = hz.eff && typeof hz.eff === 'object' ? hz.eff : null;
    $('oHeatStep').textContent = (hz.mode ? String(hz.mode) + ' · ' : '') + 'step ' + (+hz.step || 0) + (hz.maxStep != null ? '/' + hz.maxStep : '') + (hz.stateName && hz.stateName !== 'none' ? ' · ' + hz.stateName : '') + (eff && +hz.step > 0 ? ' · ' + [eff.res ? eff.res + 'p' : '', eff.fps ? eff.fps + ' fps' : '', eff.kbps ? (eff.kbps / 1000).toFixed(1) + ' Mbps' : ''].filter(Boolean).join(' ') : '');
  }
}
$('bHeat').onchange = () => setHeat($('bHeat').value);

/* Game launcher (APK §11.1): only when hello.caps.apps && caps.launch. */
function openApps(force) {
  if (!S.appsCap) return;
  const ap = $('appsPanel'); ap.hidden = false; setMenu(false);
  if (force || !S.apps) { S.apps = []; S.appsDone = false; sendInput({ t: 'apps', icons: true }); }
  renderApps();
  setTimeout(() => { try { $('appsSearch').focus(); } catch {} }, 0);
}
function onAppsMsg(m) {
  if (!S.apps) S.apps = [];
  const seen = new Set(S.apps.map(a => a.pkg));
  (Array.isArray(m.list) ? m.list : []).forEach(a => { if (a && a.pkg && !seen.has(a.pkg)) { seen.add(a.pkg); S.apps.push({ pkg: String(a.pkg), label: String(a.label || a.pkg), icon: typeof a.icon === 'string' ? a.icon : '', game: !!a.game }); } });
  if (m.done !== false) S.appsDone = true;
  if (!$('appsPanel').hidden) renderApps();
}
function renderApps() {
  const g = $('appsGrid'); if (!g) return;
  g.innerHTML = '';
  const q = ($('appsSearch').value || '').trim().toLowerCase();
  const list = (S.apps || []).filter(a => !q || a.label.toLowerCase().includes(q) || a.pkg.toLowerCase().includes(q));
  if (!list.length) { const e = document.createElement('div'); e.className = 'apps-empty'; e.textContent = !S.apps || (!S.appsDone && !S.apps.length) ? 'Loading apps…' : (q ? 'No apps match "' + q + '"' : 'No apps reported by the phone'); g.appendChild(e); return; }
  list.slice(0, 400).forEach(a => {
    const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'listitem'); b.title = a.label + (a.game ? ' (game)' : ''); b.dataset.pkg = a.pkg;
    if (a.pkg === S.fg) b.classList.add('fg');
    if (a.icon) { const i = document.createElement('img'); i.alt = ''; i.loading = 'lazy'; i.src = /^data:/.test(a.icon) ? a.icon : 'data:image/png;base64,' + a.icon; b.appendChild(i); }
    else { const ph = document.createElement('i'); ph.className = 'ph'; ph.textContent = (a.label[0] || '?').toUpperCase(); b.appendChild(ph); }
    const l = document.createElement('span'); l.textContent = a.label; b.appendChild(l);
    b.onclick = () => launchApp(a);
    g.appendChild(b);
  });
}
function launchApp(a) { S.launching = a; sendInput({ t: 'launch', pkg: a.pkg }); toast('Opening ' + a.label + '…'); $('appsPanel').hidden = true; }
function onLaunchReply(m) {
  const a = (S.apps || []).find(x => x.pkg === m.pkg), name = (a && a.label) || m.pkg || 'app';
  if (m.ok === false) toast('Could not open ' + name + (m.err ? ': ' + m.err : ''), 4000);
  S.launching = null;
}
$('bApps').onclick = () => { const ap = $('appsPanel'); if (!ap.hidden) { ap.hidden = true; return; } openApps(false); };
$('appsClose').onclick = () => { $('appsPanel').hidden = true; };
$('appsReload').onclick = () => openApps(true);
$('appsSearch').oninput = () => renderApps();
$('appsSearch').onkeydown = e => { if (e.key === 'Escape') { $('appsPanel').hidden = true; } else if (e.key === 'Enter') { const f = $('appsGrid').querySelector('button'); if (f) f.click(); } };
/* ---------------- 1.7.0 APK §15.5: manual quality sliders (Quality → Manual) ---------------- */
const MQ_RES = [480, 720, 1080, 1440, 0];
const manualQ = (() => {
  const q = store.get('manualQ', {}) || {};
  return { res: MQ_RES.includes(+q.res) ? +q.res : 1080, fps: clamp(Math.round((+q.fps || 60) / 15) * 15, 15, 120), mbps: clamp(Math.round(+q.mbps || 12), 1, 40) };
})();
function syncManualUi() {
  const on = $('bQuality').value === 'manual', box = $('manualQ'); if (!box) return;
  box.hidden = !on;
  for (const id of ['bFps', 'bBitrate']) { const r = $(id) && $(id).closest('.mrow'); if (r) r.hidden = on; }
  $('mqRes').value = String(MQ_RES.indexOf(manualQ.res)); $('mqFps').value = String(manualQ.fps); $('mqKbps').value = String(manualQ.mbps);
  $('mqResV').textContent = manualQ.res ? manualQ.res + 'p' : 'Native'; $('mqFpsV').textContent = manualQ.fps + ' fps'; $('mqKbpsV').textContent = manualQ.mbps + ' Mbps';
}
(function initManualQ() {
  const upd = () => {
    manualQ.res = MQ_RES[clamp(+$('mqRes').value | 0, 0, MQ_RES.length - 1)]; manualQ.fps = +$('mqFps').value; manualQ.mbps = +$('mqKbps').value;
    store.set('manualQ', manualQ); syncManualUi();
    clearTimeout(S.mqT); S.mqT = setTimeout(sendQuality, 250);
  };
  ['mqRes', 'mqFps', 'mqKbps'].forEach(id => { const el = $(id); if (el) el.oninput = upd; });
  syncManualUi();
})();

/* ---------------- 1.7.0 APK §15.3: per-game profiles (the phone is the only store) ---------------- */
function profSend(o) { sendInput(Object.assign({ t: 'profiles' }, o)); }
function openProfiles() {
  if (!S.profCap) return;
  $('profPanel').hidden = false; setMenu(false); S.profEdit = null; S.profDel = null;
  if (!S.profs) S.profs = null;
  profSend({ op: 'list' }); renderProfiles();
}
function onProfilesMsg(m) {
  if (m.op === 'list') { S.profs = Array.isArray(m.items) ? m.items.filter(x => x && x.pkg) : []; if (m.fg !== undefined) S.profFg = m.fg; renderProfiles(); return; }
  if (m.op === 'set' || m.op === 'save') {
    if (m.ok === false) { toast('Profile not saved' + (m.err ? ': ' + m.err : ''), 4000); return; }
    const lbl = (m.profile && m.profile.label) || m.pkg || 'this game';
    toast('Saved profile for ' + lbl); S.profEdit = null; profSend({ op: 'list' }); return;
  }
  if (m.op === 'delete') { if (m.ok === false) toast('Profile not deleted' + (m.err ? ': ' + m.err : ''), 4000); profSend({ op: 'list' }); return; }
  if (m.op === 'changed') { if (!$('profPanel').hidden) profSend({ op: 'list' }); else S.profs = null; return; }
}
const qSummary = q => !q ? 'site quality' : [q.res != null ? (+q.res ? q.res + 'p' : 'native') : '', q.fps ? q.fps + ' fps' : '', q.maxKbps ? (q.maxKbps / 1000).toFixed(0) + ' Mbps' : (q.bitrate ? (q.bitrate >= 100000 ? q.bitrate / 1e6 : q.bitrate / 1000).toFixed(0) + ' Mbps' : ''), q.mode === 'lowlat' ? 'low latency' : ''].filter(Boolean).join(' · ') || 'site quality';
function renderProfiles() {
  const box = $('profList'); if (!box) return;
  const fg = S.profFg || S.fg; const fgLabel = S.fgLabel || fg;
  $('profFg').textContent = fg ? 'In front: ' + fgLabel : '';
  $('profSave').disabled = !fg;
  box.innerHTML = '';
  if (S.profs == null) { const e = document.createElement('div'); e.className = 'prof-empty'; e.textContent = 'Loading profiles…'; box.appendChild(e); return; }
  if (!S.profs.length) { const e = document.createElement('div'); e.className = 'prof-empty'; e.textContent = 'No game profiles yet. Open a game on the phone and press "Save current game".'; box.appendChild(e); return; }
  S.profs.forEach(it => {
    const row = document.createElement('div'); row.className = 'prof-item' + (it.pkg === fg ? ' fg' : ''); row.dataset.pkg = it.pkg;
    const top = document.createElement('div'); top.className = 'prof-top';
    const name = document.createElement('b'); name.textContent = it.label || it.pkg; name.title = it.pkg;
    const auto = document.createElement('label'); const ac = document.createElement('input'); ac.type = 'checkbox'; ac.checked = it.auto !== false; ac.className = 'prof-auto';
    ac.onchange = () => profSend({ op: 'set', pkg: it.pkg, profile: { auto: ac.checked } }); auto.append(ac, 'Auto');
    const ed = document.createElement('button'); ed.type = 'button'; ed.className = 'prof-editbtn'; ed.textContent = S.profEdit === it.pkg ? 'Close' : 'Edit';
    ed.onclick = () => { S.profEdit = S.profEdit === it.pkg ? null : it.pkg; S.profDel = null; renderProfiles(); };
    const del = document.createElement('button'); del.type = 'button'; del.className = 'prof-del'; del.textContent = S.profDel === it.pkg ? 'Confirm delete' : 'Delete';
    del.onclick = () => { if (S.profDel !== it.pkg) { S.profDel = it.pkg; renderProfiles(); return; } S.profDel = null; profSend({ op: 'delete', pkg: it.pkg }); };
    top.append(name, auto, ed, del);
    const sum = document.createElement('div'); sum.className = 'prof-sum';
    sum.textContent = [qSummary(it.quality), it.heat ? 'heat ' + it.heat : '', it.perf ? 'perf' : '', it.hasKeymap ? 'key layout' : '', it.game ? 'game' : ''].filter(Boolean).join(' · ');
    row.append(top, sum);
    if (S.profEdit === it.pkg) row.appendChild(profEditor(it));
    box.appendChild(row);
  });
}
function profEditor(it) {
  const q = it.quality || {}, f = document.createElement('div'); f.className = 'prof-edit';
  const sel = (label, cls, opts, cur) => { const l = document.createElement('label'); const s = document.createElement('select'); s.className = cls; opts.forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; s.appendChild(o); }); if (cur != null && cur !== '' && !opts.some(o => o[0] === String(cur))) { const o = document.createElement('option'); o.value = String(cur); o.textContent = cls === 'pe-br' ? (+cur / 1000) + ' Mbps' : String(cur); s.appendChild(o); } /* keep a stored value the list does not offer (e.g. 8 Mbps) instead of dropping it on Save */ s.value = cur != null && [...s.options].some(o => o.value === String(cur)) ? String(cur) : ''; l.append(label + ' ', s); f.appendChild(l); return s; };
  const kb = q.maxKbps || (q.bitrate ? (q.bitrate >= 100000 ? q.bitrate / 1000 : q.bitrate) : null);
  const sRes = sel('Resolution', 'pe-res', [['', 'Site'], ['720', '720p'], ['1080', '1080p'], ['1440', '1440p'], ['0', 'Native']], q.res);
  const sFps = sel('FPS', 'pe-fps', [['', 'Site'], ['30', '30'], ['60', '60'], ['90', '90'], ['120', '120']], q.fps);
  const sBr = sel('Bitrate', 'pe-br', [['', 'Site'], ['5000', '5 Mbps'], ['10000', '10 Mbps'], ['15000', '15 Mbps'], ['20000', '20 Mbps'], ['30000', '30 Mbps'], ['40000', '40 Mbps']], kb ? Math.round(kb) : null);
  const sHeat = S.heatModes.length ? sel('Heat', 'pe-heat', [['', 'Phone default']].concat(S.heatModes.map(h => [h.id, h.label])), it.heat) : null;
  const km = document.createElement('label'); const kc = document.createElement('input'); kc.type = 'checkbox'; kc.className = 'pe-keymap'; km.append(kc, it.hasKeymap ? 'Replace key layout with the current one' : 'Save the current key layout'); f.appendChild(km);
  let rmk = null; if (it.hasKeymap) { const l = document.createElement('label'); rmk = document.createElement('input'); rmk.type = 'checkbox'; rmk.className = 'pe-rmkeymap'; l.append(rmk, 'Remove key layout'); f.appendChild(l); }
  const save = document.createElement('button'); save.type = 'button'; save.className = 'pe-save primary'; save.textContent = 'Save'; f.appendChild(save);
  save.onclick = () => {
    const nq = {};
    for (const k of ['preset', 'mode', 'touchSmooth']) if (q[k] != null) nq[k] = q[k];
    if (sRes.value !== '') nq.res = +sRes.value; if (sFps.value !== '') nq.fps = +sFps.value; if (sBr.value !== '') { nq.maxKbps = +sBr.value; nq.bitrate = +sBr.value; }
    const prof = { label: it.label || it.pkg, quality: Object.keys(nq).length ? nq : null }; // null deletes the field (merge)
    if (sHeat) prof.heat = sHeat.value || null;
    if (kc.checked) { const body = JSON.parse(JSON.stringify(layout || { controls: [] })); if (JSON.stringify(body).length > 48000) { toast('This key layout is too large to store on the phone', 4000); return; } prof.keymap = body; }
    else if (rmk && rmk.checked) prof.keymap = null;
    profSend({ op: 'set', pkg: it.pkg, profile: prof });
  };
  return f;
}
/* Phone-applied profile: load its keymap into the key mapper; restore the previous layout when cleared. */
function onProfileEvent(m) {
  if (m.event === 'applied') {
    const pf = m.profile || {}, label = m.label || pf.label || m.pkg || 'game';
    if (pf.keymap && typeof pf.keymap === 'object') {
      try {
        const name = 'Game: ' + String(label).slice(0, 24);
        if (!S.profMap) S.profPrevMap = maps.active;
        else if (S.profMap !== name) delete maps.list[S.profMap];
        maps.list[name] = sanitizeProfile(pf.keymap); S.profMap = name; useProfile(name);
      } catch (e) { diag('profile', 'keymap rejected: ' + (e && e.message)); }
    }
    toast('Profile applied: ' + label + (Array.isArray(m.skipped) && m.skipped.includes('quality') ? ' (site quality kept)' : ''), 3000);
    if (!$('profPanel').hidden) renderProfiles();
  } else if (m.event === 'cleared') {
    restoreGameKeymap(false);
  }
}
function restoreGameKeymap(silent) {
  if (!S.profMap) return;
  const prev = S.profPrevMap && maps.list[S.profPrevMap] && S.profPrevMap !== S.profMap ? S.profPrevMap : (maps.list.Default ? 'Default' : Object.keys(maps.list).find(k => k !== S.profMap));
  delete maps.list[S.profMap]; S.profMap = null; S.profPrevMap = null;
  if (prev) useProfile(prev); else saveMaps();
  if (!silent) toast('Game profile cleared: default layout restored', 2500);
}
$('bProfiles').onclick = openProfiles;
$('profClose').onclick = () => { $('profPanel').hidden = true; };
$('profSave').onclick = () => profSend(Object.assign({ op: 'save' }, (S.profFg || S.fg) ? { pkg: S.profFg || S.fg } : {}));
applyTheme();
initRelease(); showDesktopBtn(); showHidBtn(); syncFitUI(); refreshShortcutTitles(); refreshDesktopUi();
function badge() { $('sigBadge').textContent = LOCAL_MODE ? 'Local mode: signaling via this phone, no internet needed' : settings.sig === 'own' ? 'Signaling: own server' : 'Signaling: public relay (ntfy)'; }
badge(); drawQr(); renderDevices();
// codecs info for debugging
if (/[?&]debug\b/.test(location.search)) window.__rp = { S, caps, settings, startLoops, nativeSize, visToPhone, phoneToVis, applyRotation, cycleRot, applyPhoneSize, setBlackout, toggleBlackout, setOrient, effectiveRot, baseOrientRot, togglePip, norm, contentRect, pictureRect, get layout() { return layout; }, maps, lookMove, releaseAll, setRootCaps, onPhoneMsg, hasRoot, rootSet, useProfile, PRESETS, sanitizeProfile, connType, Signal, LOCAL_MODE, iceServers, inSiteField, SITE_SHORTCUTS, isSiteShortcut, shortcutMod, shortcutHint, setDesktopCaps, toggleDesktop, requestDesktop, ptrs, touch, pidOf, setMenu, showBar, hideBar, ackedSend, ackDone, diag, DIAG, onDrop, resumeSession, qualityMessage, rankCodecs, preferCodecs, hwDecodable, probeWeakDecode, phoneLat, diagReport, flushAll, kickFlush, requestHid, applyHid, toggleHid, setHidCaps, onInputReply, applyLatency, sendQuality, flushPtrs, queueMouse, pcMode, checkStale, setBadge, updateStatsBadge, updateTouchChip, resetTouch, onScreenStick, floatJoyMove, lookEnd, sendInput, applyAudio, setAudio,  applyDesktop, onDisplayReply, FORCE_DESKTOP, mouseMsg, flushMouse, desktopSize, targetDesktopSize, maybeResendDesktop, effectiveFit, setFit, deskScale, setDeskScale, applyQualityReply, applyAppliedQuality, prefs, loadPrefs, savePrefs, setPref, setShortcut, resetShortcuts, applyTheme, openPrefs, toggleHelp, viewerSize, screenshot, openApps, renderApps, setQolCaps, autoConnectLast, scLabel, joyVec, setHeat, openProfiles, onProfilesMsg, onProfileEvent, manualQ, syncManualUi, updatePowerHeat, stageSize, joyRadii, joyTick, pollPad, deadStick, padToTouchOn };
const pc = params.get('code');
if (/^\d{6}$/.test(pc || '')) { boxes.forEach((b, i) => b.value = pc[i]); setTimeout(() => go(pc), 300); try { history.replaceState(null, '', location.pathname); } catch {} }
else if (prefs.autoConnect && params.get('auto') !== '0') autoConnectLast();

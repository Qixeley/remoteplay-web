// Shared helper for the headless e2e tests: static server for ../web + Chrome + a mocked phone data channel.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const WEB = path.join(__dirname, '../web');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function launch(query = '?debug', viewport = { width: 1280, height: 800 }, opts = {}) {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
    const f = path.join(WEB, path.normalize(p));
    if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const puppeteer = require('puppeteer-core');
  const br = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', ...(opts.args || [])], defaultViewport: viewport });
  const page = await br.newPage();
  const errs = []; page.on('pageerror', e => { errs.push(String(e)); console.log('PAGEERROR', e.message); });
  if (opts.beforeLoad) await opts.beforeLoad(page);
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html${query}`, { waitUntil: 'networkidle0' });
  const close = async () => { await br.close(); server.close(); };
  return { page, br, server, errs, close, url: `http://127.0.0.1:${server.address().port}/index.html` };
}
// Put the app in a fake connected rtc session; every message the site sends is pushed to window.__log with its channel.
async function fakeSession(page, { profile = 'gaming', preset = 'Roblox (mobile)', vw = 1920, vh = 1080, phone = {} } = {}) {
  await page.evaluate((profile, preset, vw, vh, phone) => {
    const rp = window.__rp, S = rp.S;
    document.getElementById('home').classList.remove('active'); document.getElementById('session').classList.add('active'); document.getElementById('connecting').classList.add('hide');
    try { rp.releaseAll(); } catch {}
    window.__log = [];
    const mk = n => ({ readyState: 'open', send: m => window.__log.push({ ch: n, ...JSON.parse(m) }), close() {} });
    S.mode = 'rtc'; S.dc = mk('input'); S.fast = mk('fast'); S.vw = vw; S.vh = vh; S.profile = profile; S.phone = Object.assign(S.phone || {}, phone); S.up = true;
    if (preset) { if (!rp.maps.list[preset]) rp.maps.list[preset] = rp.sanitizeProfile(rp.PRESETS[preset]()); rp.useProfile(preset); }
    rp.applyRotation(); rp.startLoops();
  }, profile, preset, vw, vh, phone);
}
const take = (page, f) => page.evaluate(f => { const a = window.__log.splice(0); return f ? a.filter(m => m.t === f) : a; }, f || null);
const frames = (page, n) => page.evaluate(n => new Promise(r => { let i = 0; const f = () => ++i >= n ? r() : requestAnimationFrame(f); f(); }), n);
const finish = async (h, name) => { if (h.errs.length) { fails++; console.log('FAIL JS errors', h.errs); } await h.close(); console.log(fails ? `\n${name}: ${fails} FAILED` : `\n${name}: ALL PASSED`); process.exit(fails ? 1 : 0); };
module.exports = { launch, fakeSession, take, frames, ok, wait, finish, get fails() { return fails; } };

// Headless check: in windowed mode the toolbar must not cover the video, and a
// click at y=2px on the picture maps to phone y ≈ 0.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const WEB = path.join(__dirname, '../web');
const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml' };

(async () => {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
    const f = path.join(WEB, path.normalize(p));
    if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const puppeteer = require('/tmp/node_modules/puppeteer-core');
  const br = await puppeteer.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    headless: 'new',
    args: ['--no-sandbox', '--window-size=1280,800'],
    defaultViewport: { width: 1280, height: 800 },
  });
  const page = await br.newPage();
  await page.goto(`http://127.0.0.1:${port}/index.html?debug`, { waitUntil: 'networkidle0', timeout: 20000 });
  const result = await page.evaluate(() => {
    document.getElementById('home').classList.remove('active');
    const session = document.getElementById('session');
    session.classList.add('active');
    const connecting = document.getElementById('connecting');
    if (connecting) connecting.classList.add('hide');
    const surf = document.getElementById('surf');
    const video = document.getElementById('video');
    const bar = document.getElementById('bar');
    const view = document.getElementById('view');
    // Give the stream a known portrait size, as applyRotation would.
    surf.style.width = '360px';
    surf.style.height = '720px';
    const br = bar.getBoundingClientRect();
    const vr = surf.getBoundingClientRect();
    const x = vr.left + vr.width / 2;
    const y = vr.top + 2;
    const hit = document.elementFromPoint(x, y);
    const hitId = hit ? (hit.id || hit.tagName + (hit.className ? '.' + hit.className : '')) : 'null';
    const covers = br.bottom > vr.top + 1 && br.top < vr.bottom - 1 && br.left < vr.right && br.right > vr.left;
    let phoneY = (y - vr.top) / vr.height;
    if (window.__rp && window.__rp.visToPhone) {
      const p = window.__rp.visToPhone((x - vr.left) / vr.width, (y - vr.top) / vr.height);
      phoneY = p.y;
    }
    const overBar = !!(hit && (hit.id === 'bar' || hit.closest && hit.closest('#bar')));
    return {
      barBottom: Math.round(br.bottom),
      surfTop: Math.round(vr.top),
      surfH: Math.round(vr.height),
      covers,
      hitId,
      overBar,
      phoneY,
      viewH: view ? Math.round(view.clientHeight) : 0,
      stageH: document.getElementById('stage').clientHeight,
    };
  });
  await br.close();
  server.close();
  // 1.4.0: the bar floats over a full-area picture and is pointer-transparent outside its icons
  const ok = result.surfTop === 0 && !result.overBar && result.phoneY <= 0.02 && (result.hitId === 'video' || result.hitId === 'surf' || result.hitId === 'vlayer');
  console.log(ok ? 'toolbar-hit OK' : 'toolbar-hit FAIL', JSON.stringify(result));
  if (!ok) process.exit(1);
})().catch(e => { console.error('FAIL', e.stack || e.message); process.exit(1); });

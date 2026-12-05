// Local/wired mode: page served over http://127.0.0.1:8765 uses ws:// (not wss), tries /ws then falls back to /.
// usage: NODE_PATH=/tmp/node_modules:./node_modules node local-mode-e2e.js
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const WEB = path.join(__dirname, '../web');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const PORT = +process.env.PORT || 8765;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

function serve(acceptPaths) {
  // acceptPaths: Set of WS paths that complete the handshake, e.g. ['/ws'] or ['/']
  const hits = [];
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/' || p === '') p = '/index.html';
    const f = path.join(WEB, path.normalize(p));
    if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const p = req.url.split('?')[0];
    hits.push({ upgrade: p });
    if (!acceptPaths.includes(p)) { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });
  const pairs = [];
  wss.on('connection', (ws, req) => {
    const p = req.url.split('?')[0];
    hits.push({ open: p });
    ws.on('message', raw => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      hits.push({ msg: m, path: p });
      if (m.type === 'pair') {
        pairs.push({ path: p, code: m.code, role: m.role, bid: m.bid });
        ws.send(JSON.stringify({ type: 'paired', code: m.code, peers: 0 }));
        ws.send(JSON.stringify({ type: 'peer-joined' }));
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.listen(PORT, '127.0.0.1', () => resolve({ server, hits, pairs, close() { wss.close(); server.close(); } }));
    server.on('error', reject);
  });
}

(async () => {
  const puppeteer = require('puppeteer-core');
  const br = await puppeteer.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    headless: 'new', args: ['--no-sandbox'], defaultViewport: { width: 1280, height: 800 },
  });

  // --- 1. /ws is accepted ---
  let mock = await serve(['/ws']);
  const page = await br.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.goto(`http://127.0.0.1:${PORT}/index.html?debug`, { waitUntil: 'networkidle0' });
  const info = await page.evaluate(() => {
    const rp = window.__rp;
    const urls = new rp.Signal('000000', () => {}, () => {}).ownUrls();
    try { /* don't leave that dummy socket; we'll start a real one */ } catch {}
    return {
      local: rp.LOCAL_MODE, sig: rp.settings.sig, localOnly: rp.settings.localOnly,
      ice: rp.iceServers(), badge: (document.getElementById('sigBadge') || {}).textContent,
      proto: location.protocol, host: location.host, urls,
    };
  });
  ok(info.local === true, 'LOCAL_MODE on private http host');
  ok(info.sig === 'own' && info.localOnly === false, 'signaling=own; ICE is not forced local-only');
  ok(Array.isArray(info.ice) && info.ice.length === 1 && /^stun:/.test(info.ice[0].urls), 'STUN is kept in local mode while online (harmless, adds srflx)');
  ok(info.urls[0] === `ws://127.0.0.1:${PORT}/ws` && info.urls[1] === `ws://127.0.0.1:${PORT}/`,
    'own URLs are ws:// (not wss) /ws then /: ' + JSON.stringify(info.urls));
  ok(/Local mode/i.test(info.badge || ''), 'badge mentions local mode: ' + info.badge);

  // Start a real Signal (the dummy above already tried to connect — close leftover if any)
  await page.evaluate(() => { /* nop */ });
  // Use go() so we exercise the live path, but first close the accidental dummy Signal.
  // ownUrls() constructed a Signal which auto-opens. Collect that pair too — then start a clean one.
  await new Promise(r => setTimeout(r, 300));
  const firstPair = mock.pairs.slice();
  ok(firstPair.some(p => p.path === '/ws' && p.role === 'web'), 'connects to /ws first (pair role=web)');
  ok(!mock.hits.some(h => h.upgrade === '/' && !mock.hits.some(x => x.open === '/ws')), 'did not need to fall back when /ws works');

  // Root fallback labels + screenoff still wired to blackout
  const root = await page.evaluate(() => {
    const rp = window.__rp;
    rp.setRootCaps({ root: true, rootOpts: [
      { id: 'screenoff', on: false }, { id: 'input', on: false }, { id: 'gamepad', on: true },
      { id: 'audio', on: false }, { id: 'noprompt', on: false }, { id: 'autosetup', on: false },
      { id: 'refresh', on: false }, { id: 'perf', on: false },
    ] });
    const labels = rp.S.rootOpts.map(o => o.id + ':' + o.label);
    const shown = !document.getElementById('bRoot').hidden;
    window.__log = [];
    rp.S.mode = 'rtc';
    rp.S.dc = { readyState: 'open', send: m => window.__log.push(JSON.parse(m)) };
    rp.toggleBlackout();
    return { labels, shown, sent: window.__log.splice(0), has: rp.hasRoot('screenoff') };
  });
  ok(root.shown && root.has, 'Root button shown; screenoff present');
  ok(root.sent.length === 1 && root.sent[0].t === 'root' && root.sent[0].id === 'screenoff', 'B/blackout uses screenoff');
  const need = ['screenoff', 'input', 'gamepad', 'audio', 'noprompt', 'autosetup', 'refresh', 'perf'];
  ok(need.every(id => root.labels.some(l => l.startsWith(id + ':') && l.length > id.length + 2 && !l.endsWith(':' + id))),
    'friendly fallback labels (not raw ids): ' + root.labels.join(' | '));

  await page.close();
  mock.close();
  await new Promise(r => setTimeout(r, 200));

  // --- 2. /ws rejected, fall back to / ---
  mock = await serve(['/']);
  const page2 = await br.newPage();
  page2.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page2.goto(`http://127.0.0.1:${PORT}/index.html?debug`, { waitUntil: 'networkidle0' });
  await page2.evaluate(() => new window.__rp.Signal('654321', () => {}, () => {}));
  await new Promise(r => setTimeout(r, 800));
  const fallback = mock.pairs.slice();
  const upgrades = mock.hits.filter(h => h.upgrade).map(h => h.upgrade);
  ok(upgrades[0] === '/ws', 'first upgrade is /ws (rejected): ' + upgrades.join(','));
  ok(fallback.some(p => p.path === '/' && p.code === '654321' && p.role === 'web'),
    'falls back to / and sends pair: ' + JSON.stringify(fallback));

  await page2.close();
  mock.close();
  await br.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

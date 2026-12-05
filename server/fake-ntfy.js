// A small ntfy-compatible pub/sub server for hermetic tests (no internet needed).
// Implements what the site uses: POST /<topic> (publish), GET /<topic>/ws, /sse and /json?poll=1 with ?since=<unix ts|message id|all>.
// usage: const f = await require('./fake-ntfy').start(); f.url -> 'http://127.0.0.1:<port>'; await f.close();
// Tests use it unless NTFY_REAL=1 (then https://ntfy.sh, which needs outbound internet) or NTFY_URL is set.
'use strict';
const http = require('http'); const crypto = require('crypto'); const WebSocket = require('ws');
async function start(opts = {}) {
  const topics = new Map(); // topic -> { msgs: [], subs: Set<fn> }
  const T = n => { if (!topics.has(n)) topics.set(n, { msgs: [], subs: new Set() }); return topics.get(n); };
  const since = (t, s) => {
    if (!s || s === 'all') return t.msgs.slice();
    if (/^\d+$/.test(s)) return t.msgs.filter(m => m.time >= +s);
    const i = t.msgs.findIndex(m => m.id === s); return i >= 0 ? t.msgs.slice(i + 1) : t.msgs.slice();
  };
  const stats = { posts: 0, ws: 0, sse: 0, poll: 0 };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); const parts = u.pathname.split('/').filter(Boolean);
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (u.pathname === '/v1/health') { res.writeHead(200, { ...cors, 'content-type': 'application/json' }); return res.end('{"healthy":true}'); }
    const topic = parts[0]; if (!topic) { res.writeHead(404, cors); return res.end('no'); }
    const t = T(topic);
    if (req.method === 'POST' || req.method === 'PUT') {
      let body = ''; req.on('data', c => body += c); req.on('end', () => {
        if (Buffer.byteLength(body) > 4096) { res.writeHead(400, cors); return res.end('{"error":"message too large"}'); }
        const m = { id: crypto.randomBytes(6).toString('hex'), time: Math.floor(Date.now() / 1000), event: 'message', topic, message: body };
        t.msgs.push(m); stats.posts++; for (const f of t.subs) f(m);
        res.writeHead(200, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify(m));
      }); return;
    }
    const mode = parts[1], s = u.searchParams.get('since');
    if (mode === 'sse' && opts.blockSse) { res.writeHead(503, cors); return res.end('blocked'); }
    if (mode === 'json' || mode === 'sse') {
      stats[mode === 'json' ? 'poll' : 'sse']++;
      const poll = u.searchParams.get('poll') === '1';
      res.writeHead(200, { ...cors, 'content-type': mode === 'sse' ? 'text/event-stream' : 'application/x-ndjson', 'cache-control': 'no-cache' });
      const out = m => res.write(mode === 'sse' ? 'data: ' + JSON.stringify(m) + '\n\n' : JSON.stringify(m) + '\n');
      const open = { id: crypto.randomBytes(6).toString('hex'), time: Math.floor(Date.now() / 1000), event: 'open', topic };
      if (mode === 'sse') res.write('event: open\ndata: ' + JSON.stringify(open) + '\n\n'); else if (!poll) out(open);
      for (const m of since(t, s)) out(m);
      if (poll) return res.end();
      const f = m => out(m); t.subs.add(f); req.on('close', () => t.subs.delete(f)); return;
    }
    res.writeHead(404, cors); res.end('no');
  });
  const wss = new WebSocket.Server({ noServer: true });
  server.on('upgrade', (req, sock, head) => {
    const u = new URL(req.url, 'http://x'); const parts = u.pathname.split('/').filter(Boolean);
    if (parts[1] !== 'ws' || opts.blockWs) { sock.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return sock.destroy(); }
    wss.handleUpgrade(req, sock, head, ws => {
      stats.ws++; const t = T(parts[0]);
      ws.send(JSON.stringify({ id: crypto.randomBytes(6).toString('hex'), time: Math.floor(Date.now() / 1000), event: 'open', topic: parts[0] }));
      for (const m of since(t, u.searchParams.get('since'))) ws.send(JSON.stringify(m));
      const f = m => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); }; t.subs.add(f); ws.on('close', () => t.subs.delete(f));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return { url: 'http://127.0.0.1:' + port, port, stats, topics, close: () => new Promise(r => { for (const c of wss.clients) c.terminate(); server.closeAllConnections && server.closeAllConnections(); server.close(() => r()); }) };
}
// base URL for a test: NTFY_REAL=1 -> public ntfy.sh, NTFY_URL -> that, else a fresh local fake
async function base() {
  if (process.env.NTFY_URL) return { url: process.env.NTFY_URL.replace(/\/$/, ''), close: async () => {}, real: true };
  if (process.env.NTFY_REAL === '1') return { url: 'https://ntfy.sh', close: async () => {}, real: true };
  const f = await start(); f.real = false; return f;
}
module.exports = { start, base };

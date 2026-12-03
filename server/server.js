// RemotePlay signaling server. JSON over WebSocket, 6-digit code = room id.
// Optionally serves ../web statically so one process hosts everything.
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 8787;
const WEB = path.join(__dirname, '..', 'web');
const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.json':'application/json', '.png':'image/png' };
const rooms = new Map(); // code -> Set<ws>  (max 2 peers)

const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.end(JSON.stringify({ ok: true, rooms: rooms.size })); return; }
  if (!fs.existsSync(WEB)) { res.writeHead(404); res.end('signaling only'); return; }
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(WEB, path.normalize(p));
  if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
const wss = new WebSocketServer({ server, maxPayload: 256 * 1024 });
const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));

wss.on('connection', ws => {
  ws.alive = true; ws.on('pong', () => ws.alive = true);
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; } if (process.env.DEBUG) console.log('msg', m.type, m.code, m.role);
    if (m.type === 'pair') {
      const code = String(m.code || '');
      if (!/^\d{6}$/.test(code)) return send(ws, { type: 'error', error: 'bad-code' });
      leave(ws);
      let set = rooms.get(code); if (!set) rooms.set(code, set = new Set());
      if (set.size >= 2) return send(ws, { type: 'error', error: 'room-full' });
      ws.code = code; ws.role = m.role || 'unknown';
      for (const o of set) send(o, { type: 'peer-joined', role: ws.role });
      set.add(ws);
      send(ws, { type: 'paired', code, peers: set.size - 1 });
      // tell newcomer if someone is already waiting so it can start (phone sends offer)
      if (set.size === 2) send(ws, { type: 'peer-joined' });
      return;
    }
    if (['offer', 'answer', 'ice'].includes(m.type) && ws.code) {
      for (const o of rooms.get(ws.code) || []) if (o !== ws) send(o, m);
    }
  });
  ws.on('close', () => leave(ws));
});
function leave(ws) {
  const set = ws.code && rooms.get(ws.code); if (!set) return;
  set.delete(ws); for (const o of set) send(o, { type: 'peer-left' });
  if (!set.size) rooms.delete(ws.code); ws.code = null;
}
setInterval(() => wss.clients.forEach(w => { if (!w.alive) return w.terminate(); w.alive = false; w.ping(); }), 30000);
server.listen(PORT, () => console.log('signaling on :' + PORT));

// The site's hosted-signaling transports against a local ntfy-compatible server: WebSocket, then SSE when WebSocket is blocked, then HTTP poll
// when both are blocked (school filters). Each must deliver a chunked offer from the phone and publish the pair/answer.
'use strict';
const H = require('./_harness'); const { ok } = H; const fake = require('./fake-ntfy');
const wait = ms => new Promise(r => setTimeout(r, ms));
async function scenario(name, opts, want) {
  const nb = await fake.start(opts);
  const h = await H.launch('?debug&local=0&sig=ntfy', undefined, { beforeLoad: p => p.evaluateOnNewDocument(u => { localStorage.setItem('rp.settings', JSON.stringify({ sig: 'ntfy', ntfy: u })); }, nb.url) });
  const code = String(100000 + Math.floor(Math.random() * 899999)), topic = 'rplay-' + code;
  await h.page.evaluate(code => { window.__sm = []; window.__ss = []; window.__sig = new window.__rp.Signal(code, m => window.__sm.push(m), (st, info) => window.__ss.push([st, info && info.transport])); }, code);
  const t0 = Date.now();
  while (Date.now() - t0 < 20000 && !(await h.page.evaluate(() => window.__ss.some(x => x[0] === 'open')))) await wait(100);
  const tr = await h.page.evaluate(() => window.__ss.filter(x => x[0] === 'open').map(x => x[1]));
  ok(tr.includes(want), name + ': transport ' + want + ' (saw ' + tr.join(',') + ')');
  const pairs = () => (nb.topics.get(topic) ? nb.topics.get(topic).msgs : []).map(m => JSON.parse(m.message)).filter(m => m.from === 'web' && m.type === 'pair');
  ok(pairs().length >= 1 && /^[0-9a-f]{16}$/.test(pairs()[0].bid), name + ': pair posted with a bid');
  const post = o => fetch(nb.url + '/' + topic, { method: 'POST', body: JSON.stringify({ from: 'phone', ...o }) });
  const sdp = 'v=0\r\n' + 'x'.repeat(5000); const n = Math.ceil(sdp.length / 2800);
  for (let i = 0; i < n; i++) await post({ type: 'offer', cid: 'k1', i, n, sdp: sdp.slice(i * 2800, (i + 1) * 2800) });
  await post({ type: 'ice', candidate: { candidate: 'candidate:1 1 udp 1 127.0.0.1 9 typ host', sdpMid: '0', sdpMLineIndex: 0 } });
  const t1 = Date.now(); while (Date.now() - t1 < 15000 && !(await h.page.evaluate(() => window.__sm.some(m => m.type === 'offer')))) await wait(100);
  const got = await h.page.evaluate(() => window.__sm.find(m => m.type === 'offer'));
  ok(got && got.sdp === sdp, name + ': chunked offer reassembled (' + (got ? got.sdp.length : 'none') + ' of ' + sdp.length + ')');
  await wait(1500);
  ok(await h.page.evaluate(() => window.__sm.some(m => m.type === 'ice')), name + ': trickled ice delivered');
  ok(pairs().length === 1, name + ': pair is not repeated once the phone answered (' + pairs().length + ')');
  await h.page.evaluate(() => window.__sig.send({ type: 'answer', sdp: 'A'.repeat(3500) })); await wait(500);
  const ans = (nb.topics.get(topic).msgs.map(m => JSON.parse(m.message))).filter(m => m.from === 'web' && m.type === 'answer');
  ok(ans.length === 2 && ans.map(m => m.sdp).join('') === 'A'.repeat(3500), name + ': answer published in 2 chunks');
  await h.page.evaluate(() => window.__sig.close()); await h.close(); await nb.close();
}
(async () => {
  await scenario('websocket', {}, 'ws');
  await scenario('sse (ws blocked)', { blockWs: true }, 'sse');
  await scenario('poll (ws+sse blocked)', { blockWs: true, blockSse: true }, 'poll');
  const fb = await fake.start(); // the 4096-byte limit is real on ntfy: an oversized publish is an error the site surfaces
  const r = await fetch(fb.url + '/rplay-1', { method: 'POST', body: 'x'.repeat(5000) }); ok(r.status === 400, 'fake enforces ntfy 4096-byte limit (site chunks at 2800)'); await fb.close();
  console.log(H.fails ? 'ntfy-transports-e2e: FAILED' : 'ntfy-transports-e2e: ALL PASSED'); process.exit(H.fails ? 1 : 0);
})().catch(e => { console.error('FAIL', e.stack || e.message); process.exit(1); });

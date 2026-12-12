// Verifies the public PeerJS broker relays our envelope between the 'web' and 'phone' ids (needs internet).
const WebSocket = require('ws'); const code = String(100000 + Math.floor(Math.random() * 899999));
const mk = (id) => new Promise(r => { const w = new WebSocket(`wss://0.peerjs.com/peerjs?key=peerjs&id=rplay-${code}-${id}&token=t${id}`); w.msgs = []; w.on('message', d => w.msgs.push(JSON.parse(d))); w.on('open', () => setTimeout(() => r(w), 500)); w.on('error', e => { console.log('ERR', e.message); process.exit(1); }); });
(async () => {
  const web = await mk('web'); // web first (queued pair test)
  web.send(JSON.stringify({ type: 'CANDIDATE', dst: `rplay-${code}-phone`, payload: { kind: 'pair', role: 'web' } }));
  await new Promise(r => setTimeout(r, 800));
  const phone = await mk('phone'); await new Promise(r => setTimeout(r, 1000));
  console.log('phone got queued pair (web-first):', phone.msgs.some(m => m.type === 'CANDIDATE' && m.payload && m.payload.kind === 'pair'), '| OPEN:', phone.msgs.some(m => m.type === 'OPEN'));
  phone.send(JSON.stringify({ type: 'OFFER', dst: `rplay-${code}-web`, payload: { sdp: 'v=0 test' } }));
  await new Promise(r => setTimeout(r, 800));
  console.log(JSON.stringify(web.msgs), JSON.stringify(phone.msgs)); console.log('web got offer from phone:', web.msgs.some(m => m.type === 'OFFER' && m.payload.sdp === 'v=0 test' && m.src === `rplay-${code}-phone`));
  web.send(JSON.stringify({ type: 'ANSWER', dst: `rplay-${code}-phone`, payload: { sdp: 'answer' } }));
  await new Promise(r => setTimeout(r, 800));
  console.log('phone got answer:', phone.msgs.some(m => m.type === 'ANSWER' && m.payload.sdp === 'answer'));
  process.exit(0);
})();

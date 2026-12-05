// Pairs two ws clients and relays offer/answer/ice.
const WebSocket = require('ws'); const assert = require('assert');
const { spawn } = require('child_process');
const PORT = 20000 + Math.floor(Math.random() * 20000); // a free-ish random port (a fixed 8799 collided with unrelated local servers)
const s = spawn('node', ['server.js'], { env: { ...process.env, PORT }, cwd: __dirname });
setTimeout(async () => {
  const mk = () => new Promise(r => { const w = new WebSocket('ws://127.0.0.1:' + PORT); w.msgs = []; w.on('message', d => w.msgs.push(JSON.parse(d))); w.on('open', () => r(w)); });
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const web = await mk(), phone = await mk();
  web.send(JSON.stringify({ type: 'pair', code: '123456', role: 'web' })); await wait(100);
  phone.send(JSON.stringify({ type: 'pair', code: '123456', role: 'phone' })); await wait(100);
  assert(web.msgs.some(m => m.type === 'peer-joined'), 'web sees phone');
  phone.send(JSON.stringify({ type: 'offer', sdp: 'o' })); web.send(JSON.stringify({ type: 'answer', sdp: 'a' }));
  phone.send(JSON.stringify({ type: 'ice', candidate: { c: 1 } })); await wait(100);
  assert(web.msgs.some(m => m.type === 'offer' && m.sdp === 'o'));
  assert(phone.msgs.some(m => m.type === 'answer' && m.sdp === 'a'));
  assert(web.msgs.some(m => m.type === 'ice'));
  web.close(); await wait(100); assert(phone.msgs.some(m => m.type === 'peer-left'));
  console.log('PASS: signaling pairs and relays'); s.kill(); process.exit(0);
}, 600);

# RemotePlay — web client + signaling server

Control and mirror an Android phone from any browser over WebRTC. This repo holds the **web app** (`/web`, static, no build step) and an optional **Node.js signaling server** (`/server`). The Android app is built separately; the wire contract is in [PROTOCOL.md](PROTOCOL.md).

## Run it
```bash
# web only (any static host): 
cd web && python3 -m http.server 8080        # open http://localhost:8080
# optional own signaling server (also serves /web):
cd server && npm install && npm start        # http://localhost:8787, ws://localhost:8787
# then open  http://localhost:8787/?ws=ws://localhost:8787  (or choose "Own signaling server" in Settings)
```
Tests: `cd server && node test.js` (pairs two ws clients); `node ntfy-e2e.js` / `node e2e.js` need `npm i puppeteer-core` and Chrome; `node peerjs-test.js` documents the PeerJS failure.

## How pairing works
1. Open the Android app → it shows a 6-digit code (or scans the QR the website shows; the QR encodes `<site-url>?code=NNNNNN`, which auto-connects).
2. Enter the code on the site. The code is the signaling room id. By default the hosted site uses the public **ntfy.sh** relay (topic `rplay-<code>`); alternatively your own `/server`.
3. The phone creates a WebRTC offer, the browser answers, ICE (STUN) connects them peer-to-peer; the `input` data channel carries touch/key/gamepad/quality/stats. Media + data are DTLS encrypted end-to-end. Paired devices are saved in localStorage for one-click reconnect (codes are per session, so the phone must show the same code).

## Features
Pairing + QR, fullscreen mirror, mouse→touch (drag = touch, right-click = Back, middle = Home, wheel = scroll gesture), keyboard passthrough, Gamepad API + on-screen gamepad, audio toggle, live quality/FPS/resolution, record (MediaRecorder), screenshot, perf overlay (FPS, latency≈RTT/2+jitter buffer, bitrate, codec, phone temp/battery), profiles (Desktop / Gaming / Productivity), clipboard + drag-and-drop file transfer, **Orientation (Auto / Portrait / Landscape, also on the pairing screen), Pop out / Picture-in-Picture, Gaming default layout** (WASD joystick, Shift sprint, Space jump, E/F/R/Q buttons, right-half mouse camera, pointer-lock mouse-look, editable ✏️; right-click ✏️ to reset), Direct LAN mode for RemotePhone-style apps.

## Network requirements
* Same Wi-Fi: lowest latency. Internet: needs STUN reachability; symmetric NAT/cellular usually needs a **TURN** server (Settings → TURN). Expect higher latency.
* Needs outbound access to `ntfy.sh` (443) for the default signaling, and `stun.l.google.com:19302` UDP.
* Hosted site is https, so it can only reach **wss://** LAN phones (Direct LAN): open `https://<phone-ip>:8765` once and accept the certificate warning. Plain `ws://` is blocked by mixed-content rules; run the site from `http://localhost` to use it.
* Browser support: Chrome/Edge best. H.265/AV1 decode only where `RTCRtpReceiver.getCapabilities` reports it; H.264 is the default.

## Limitations
Latency figures are estimates. Real media/data-channel connectivity has not been tested end-to-end here (see test notes in the delivery message).

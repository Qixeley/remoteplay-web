# RemotePlay — web client + signaling server

Control and mirror an Android phone from any browser over WebRTC. This repo holds the **web app** (`/web`, static, no build step) and an optional **Node.js signaling server** (`/server`). The Android app is built separately; the wire contract is in [PROTOCOL.md](PROTOCOL.md).

## Release and hosting (BunnyCDN)
`python3 build-release.py` writes **`release/`** (minified single-file `index.html`, `favicon.svg`, `robots.txt`, `404.html`) and refreshes `web/standalone.html`. Edit `APP_VERSION` and `APK_URL` at the top of `web/app.js` (one constant for the app download link), then rebuild.

### One-time Bunny setup
1. bunny.net → **Storage → Add Storage Zone**: pick a name (e.g. `remoteplay-site`) and a main region. Open it → **FTP & API Access**: copy the **Password** (this is `BUNNY_STORAGE_KEY`) and note the hostname (`storage.bunnycdn.com`, or a regional one such as `ny.storage.bunnycdn.com` → `BUNNY_STORAGE_HOST`).
2. **CDN → Add Pull Zone**: origin type **Storage Zone**, select the zone above, name it (gives `<name>.b-cdn.net`). Note the Pull Zone **ID** (number in the dashboard URL).
3. Pull Zone → **General/Caching**: set *Cache Expiration Time* (CDN) to e.g. 5 minutes and *Browser Cache Expiration* to 5 minutes (index.html is the only page; everything is inlined, so there are no hashed assets). Optional **Edge Rule**: for `*/favicon.svg` set *Override Browser Cache Time* to 1 year. Pull Zone → **Error pages**/Storage: Bunny serves `404.html` from the zone root for missing files when "Custom 404" is enabled.
4. Pull Zone → **Hostnames**: add your custom domain, create the CNAME it asks for, then **Enable Free SSL certificate** and turn on *Force SSL*.
5. Account → **API**: copy your Account API key (`BUNNY_API_KEY`) for cache purging.

### Deploy
```bash
export BUNNY_STORAGE_KEY=...  BUNNY_STORAGE_ZONE=remoteplay-site   # BUNNY_STORAGE_HOST=ny.storage.bunnycdn.com (optional)
export BUNNY_API_KEY=...      BUNNY_PULLZONE_ID=123456            # for the cache purge
python3 build-release.py && bash deploy-bunny.sh
```
The script PUTs each file to `https://<host>/<zone>/<path>` (index.html last) and then POSTs `https://api.bunny.net/pullzone/<id>/purgeCache`. Cache policy: `index.html` short (≈5 min) + purged on every deploy; `favicon.svg` long; `robots.txt` short. Bunny Storage cannot set per-file headers, so set these in the Pull Zone as above. Credentials are only read from the environment; none are stored in the repo.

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
Pairing + QR, fullscreen mirror, mouse→touch (drag = touch, right-click = Back, middle = Home, wheel = scroll gesture), keyboard passthrough, Gamepad API + on-screen gamepad, audio toggle, live quality/FPS/resolution, record (MediaRecorder), screenshot, perf overlay (FPS, latency≈RTT/2+jitter buffer, bitrate, codec, phone temp/battery), profiles (Desktop / Gaming / Productivity), clipboard + drag-and-drop file transfer, **Orientation (Auto / Portrait / Landscape, also on the pairing screen), Pop out / Picture-in-Picture, Gaming default layout** (WASD joystick, Shift sprint, Space jump, E/F/R/Q buttons, right-half mouse camera, pointer-lock mouse-look, editable pencil icon; right-click pencil icon to reset), Direct LAN mode for RemotePhone-style apps.

## Network requirements
* Same Wi-Fi: lowest latency. Internet: needs STUN reachability; symmetric NAT/cellular usually needs a **TURN** server (Settings → TURN). Expect higher latency.
* Needs outbound access to `ntfy.sh` (443) for the default signaling, and `stun.l.google.com:19302` UDP.
* Hosted site is https, so it can only reach **wss://** LAN phones (Direct LAN): open `https://<phone-ip>:8765` once and accept the certificate warning. Plain `ws://` is blocked by mixed-content rules; run the site from `http://localhost` to use it.
* Browser support: Chrome/Edge best. H.265/AV1 decode only where `RTCRtpReceiver.getCapabilities` reports it; H.264 is the default.

## Limitations
Latency figures are estimates. Real media/data-channel connectivity needs a real phone; the ntfy signaling path is covered by `server/ntfy-fallback-e2e.js` (WebSocket blocked → HTTP poll fallback).

## 1.3.3 notes
Joystick WASD is more reliable for games with a floating/dynamic stick (GTA 5 and similar): `down` at the centre, a 3–4 frame ramp to the offset, the first `move` on the reliable channel, and a keep-alive `move` every ~50 ms while held. A gamepad can drive the same touch layout (toggle **Controller drives touch layout**, on by default in the GTA 5 preset) so left stick moves, right stick looks, and face buttons tap the on-screen controls; raw `pad` messages are not sent in that mode. The mapper includes a **GTA 5** preset (Add preset…); drag any control in the editor to line it up, and press-to-bind a gamepad button on a control. No reconnect work in this release.

## 1.3.2 notes
Desktop mode requests a virtual display that matches the browser screen aspect (`screen × devicePixelRatio`, long side capped at 1920, even numbers) and goes fullscreen on the same click. A Fit / Fill / Stretch picker works in phone and desktop mode (default Fill in desktop, Fit on the phone). Tests: `server/desktop-e2e.js`. This release does not add reconnect support.

## 1.3.1 notes
Download link points at [APK 1.4.0](https://gofile.io/d/OvmY7NU0). A late `{t:'display', mode:'phone', ok:false}` (DeX setup failed after the immediate ok) now returns the site to the phone screen. This release does not add reconnect support.

## 1.3.0 notes
Desktop mode for a Samsung DeX / Android desktop virtual display (APK 1.4.0+ advertises `caps.desktop`). The site sends `{t:'display'}` and, while desktop is on, `{t:'mouse'}` (hover/move on `input-fast`, buttons and wheel on `input`, relative moves when pointer-locked). Site shortcuts become Ctrl+Alt+key. Test: `server/desktop-e2e.js`. See `PROTOCOL.md` §7.

## 1.2.2 notes
Plain keys go to the phone (or the key mapper) while connected. Site shortcuts are Alt+R (rotate), Alt+P (PiP), Alt+M (sound), Alt+B (blackout), Alt+` (mouse look). Test: `server/hotkeys-e2e.js`.

## 1.2.1 notes
Matches APK 1.3.0. Local/wired mode uses plain `http://<gateway-IP>:8765/` (WebSocket `/ws` then `/`, `ws`/`wss` follows the page scheme). Root fallback labels for `screenoff`, `input`, `gamepad`, `audio`, `noprompt`, `autosetup`, `refresh`, `perf`. Test: `server/local-mode-e2e.js`.

## 1.2.0 notes
Key mapper (pencil icon in the toolbar, Gaming profile), ICE-type badge, low-latency toggle (lightning icon), local/offline mode and Root panel — see `PROTOCOL.md` §6. Tests: `server/keymapper-e2e.js`, `server/ntfy-fallback-e2e.js`, `server/toolbar-hit-e2e.js`.


## 1.6.1

The download button now points to [APK 1.7.1](https://gofile.io/d/Fny8faNf) (stability fixes, same protocol). No other changes.

## 1.6.0

Works with [APK 1.7.0](https://gofile.io/d/1A51pEE5). New **Settings** panel: theme (dark / light / auto), accent colour or "Match phone", rebindable shortcuts, look and joystick sensitivity, joystick dead zone, control opacity and size, and auto-connect. Press `?` for a shortcut cheat sheet. **Quality → Manual** gives resolution, frame-rate and bitrate sliders. Every quality message carries the window shape (`vw`/`vh`) for the phone's "Match viewer screen". With APK 1.7.0 the site adds a **game launcher** (Apps), a **Heat** selector (cool / balanced / performance), phone temperature, heat step and power readouts, **bypass charging** in Root options, and a **Game profiles** panel (per-game quality, heat and key layout, stored on the phone). The toolbar has a screenshot button. Fix: editing a game profile no longer drops a stored bitrate the drop-down does not list. Tests: `server/qol-e2e.js` (new) plus the full suite.

## 1.5.2

Works with [APK 1.6.3](https://gofile.io/d/ByISL3QN). When you leave Quality on Auto, the site tells the phone that this is Auto (`auto:true`) and not to save it as a per-game setting (`remember:false`). Low-latency mode is also not saved as a per-game setting. If the phone later applies a saved quality for a game, the quality controls update to match and a short toast appears. Desktop mode requests a size with the same shape as your screen, but at 1920 on the long side (so a Chromebook 1366×768 becomes 1920×1080, and DeX is not huge and cut off). Picture fit in Desktop mode defaults to Fit, so nothing is cropped. A DeX zoom control (Larger UI / Normal / Smaller UI, default Normal) is in the session menu and is sent as `scale` (`small`/`normal`/`large`; small means a bigger UI). APK 1.6.3+ uses it; older phones ignore it.

## 1.5.1

Reliability pass. Download link points at [APK 1.6.1](https://gofile.io/d/WWiJFSUJ). No behavior change in the site itself. The ntfy and signaling tests are now hermetic: `server/fake-ntfy.js` is a small ntfy-compatible server (publish, WebSocket, SSE, poll) that the tests use by default, so they no longer need internet access to ntfy.sh (`NTFY_REAL=1` uses the public server). New: `server/ntfy-transports-e2e.js` (WebSocket, then SSE when WebSocket is blocked, then HTTP poll). `ntfy-e2e.js` opens the site with `?local=0` (a localhost page otherwise picks the own-server signaling since 1.2.1); `test.js` uses a random free port.

## 1.5.0

Lower latency. Auto codec prefers hardware H.264 on ChromeOS and needs a power-efficient decoder for AV1/H.265/VP9; Auto stays at 1080p60 on Chromebooks and browsers without hardware 1440p decode. Pointer moves go out immediately (at most every ~4 ms) instead of waiting for the next 8 ms tick. Low-latency mode also asks the phone for `touchSmooth:'off'`. The receive-buffer hints (`jitterBufferTarget`/`playoutDelayHint` 0) are re-applied after the first frames, the inbound audio track is switched off while sound is off, the inbound video track gets `contentHint='motion'`, and the stats badge shows the receive buffer (`buf N ms`). With APK 1.6.0 and newer ([download 1.6.1](https://gofile.io/d/WWiJFSUJ)) it also shows the phone-side latency from `stats.lat` (`phone N ms (cap · enc)`), in the overlay and in the diagnostics panel.

## 1.4.3

Download link points at [APK 1.5.5](https://gofile.io/d/dNl6MybB). Fix: clicking in PC input (pointer lock on) no longer slams the phone cursor to the middle of the screen. While the pointer is locked, mouse `down`/`up`/`wheel` omit `x`/`y` (the Pointer Lock API reports those as the element center). The brief cursor warp when lock is entered is also dropped. APK 1.5.5 also ignores `x`/`y` on those clicks.

## 1.4.2

Download link points at [APK 1.5.4](https://gofile.io/d/kGdyft3X). If the phone replies with `backend:'a11y'`, the site shows that PC input is using the accessibility fallback (not a real keyboard).

## 1.4.0

* Minimal redesign: near-black, one accent, system font. The connect screen is a logo, a big code input and Connect; QR/host, LAN, wired, orientation and settings live under "More ways to connect". In a stream a slim floating icon bar hides after 2 s idle (and in fullscreen); everything else is in the labeled "more" menu with shortcut hints.
* Multi-touch fixes: one finger is bound to exactly one control for its whole stroke (per `pointerId`); a camera finger can no longer move the joystick. Per-stroke `seq` on touch messages. See PROTOCOL.md section 7.
* PC input (hid) toggle, keepalive and automatic reconnect, quality picker (720p / 1080p / 1440p / Native / 1080p120, bitrate cap), smooth vs low-latency receive, hardware-aware codec choice, richer stats badge, diagnostics panel (more menu), Reset touch.
* Tests: `server/*-e2e.js` (run each with `NODE_PATH=/tmp/node_modules node server/<name>.js`; new: `multitouch`, `hid`, `drag`, `reconnect`, `quality`).

### Icons

All icons are [Lucide](https://lucide.dev) (ISC license, see `LUCIDE-LICENSE`), inlined at build time from `lucide-static@1.87.0` by `build-icons.py` into `web/icons-data.js`. Nothing is loaded from a CDN at runtime. To use your own icon, put a same-named `.svg` or `.png` in `user-icons/` (see `user-icons/README.md`) and rebuild; the override wins. Run `python3 build-icons.py --refresh` to re-fetch Lucide.

# RemotePlay protocol (contract between the web app and the Android app)

Roles: the **phone creates the WebRTC offer**, the **web app answers**. The 6-digit code is the room id. After connect, a WebRTC data channel named **`input`** (created by the phone) carries all control JSON.

## 1. Signaling

Two transports are implemented in the web app. Pick with the Settings dialog or URL (`?ws=wss://host` forces own server).

### 1a. DEFAULT (hosted site): public relay via ntfy.sh — no server to run

* Topic: `rplay-<code>` on `https://ntfy.sh` (e.g. `rplay-123456`).
* **Subscribe** (web app, in this order): WebSocket `wss://ntfy.sh/<topic>/ws?since=<unix time at connect>`; if the socket is not open within ~4 s (or it errors/closes), EventSource `https://ntfy.sh/<topic>/sse?since=…`; if that also fails, HTTP poll `GET https://ntfy.sh/<topic>/json?poll=1&since=…` every 1 s. `since` starts as the connect time so old topic messages are not replayed, then becomes the last ntfy message id. Deduplicate by ntfy message id. Frames are JSON; use frames with `"event":"message"`, the payload is the string in `"message"` (itself JSON, below). Ignore `open`/`keepalive` frames.
* **Publish**: HTTP `POST https://ntfy.sh/<topic>` with body = the JSON string (Content-Type text/plain is fine). The web app publishes `pair` immediately via POST — it must not wait for the WebSocket to open (school filters often block `wss://` while still allowing `https://`).
* Envelope: `{"from":"phone"|"web", "type":"pair"|"offer"|"answer"|"ice"|"bye", ...}`. **Ignore messages whose `from` is yourself.**
  * `{from, type:'pair', role, bid, ua}` – hello. The web app publishes it immediately and re-sends it **every ~4 s until it has seen ANY phone message** (pending/pair/offer/ice/denied), then stops. `bid` is a stable 16-hex browser id persisted in localStorage (so the phone can remember this browser). `ua` is a short label such as `Chrome on Windows`, `Chrome on ChromeOS`, or `Safari on iPhone`, derived from `userAgent` / `userAgentData`. Other fields are unchanged. The phone ignores a repeat `pair` while an Allow prompt is showing (and after it sends its offer), but a later repeat can start a new prompt, so the web app must stop once the phone has spoken.
  * `{from:'phone', type:'offer', sdp}` – SDP string (type "offer").
  * `{from:'web', type:'answer', sdp}` – SDP string (type "answer").
  * `{from, type:'ice', candidate:{candidate, sdpMid, sdpMLineIndex}}` – trickle ICE, both directions.
  * `{from:'phone', type:'bye'}` – optional.
* **Chunking**: ntfy limits a message to 4096 bytes. Any `sdp` longer than **2800 chars** is sent as `n` messages `{from, type, cid, i, n, sdp:<slice>}` with `cid` a random id, `i` = 0-based index, `n` = total; slices are `sdp.substring(i*2800,(i+1)*2800)`; the receiver joins them in index order. Unchunked messages simply have no `n`/`cid`.
* Messages are public to anyone who knows the topic; SDP/ICE are not secrets, but treat the code as the only access control. Use a fresh random code per session. ntfy.sh rate-limits anonymous publishers (burst ≈60 requests, then ~1/5 s), so don't spam.
* Verified: real run against ntfy.sh with a 4.4 kB offer (2 chunks) → web answered (2 chunks).

#### Confirm step (APK 1.1.0+; 1.0.5 does not send these and stays compatible)
Because the 6-digit code is guessable on a public ntfy topic, APK 1.1.0+ asks the phone's owner to Allow or Deny each new browser. Messages (signaling, ntfy only; `from:'phone'`):
* After the web `pair` (which includes `bid` and `ua`), the phone publishes `{from:'phone', type:'pending'}` and shows an Allow / Allow & remember / Deny notification. The site shows "Approve on your phone" and waits 35 s (the phone's prompt lasts 30 s).
* If the user taps Deny, or 30 s pass with no tap, the phone publishes `{from:'phone', type:'denied'}` (no reason field — timeout and deny look the same). The site stops, shows a clear declined/timed-out message with Retry, and does not reconnect on its own. The phone also ignores further pairs for a short cooldown (~10 s).
* If the user taps Allow (or the `bid` was remembered), the phone sends its `offer` as today — there is no extra "accepted" message.
* The site also accepts `{t:'pending'}` / `{t:'denied'}` or `{type:'denied'}` on the `input` data channel, but APK 1.1.0 sends these only on the ntfy signaling channel, and only when no peer is already connected.

### 1b. Own WebSocket signaling server (`/server`)
JSON over one WebSocket, no auth:
* `{type:'pair', code, role:'web'|'phone'}` → server replies `{type:'paired', code, peers}`; max 2 peers per code (`{type:'error',error:'room-full'|'bad-code'}`).
* When the second peer joins, **both** receive `{type:'peer-joined'}`. The phone creates the offer on `peer-joined`.
* `{type:'offer', sdp}`, `{type:'answer', sdp}`, `{type:'ice', candidate}` are relayed verbatim to the other peer. `{type:'peer-left'}` is sent when the other side disconnects.

### 1c. Not used: PeerJS cloud broker
Tried `wss://0.peerjs.com/peerjs?key=peerjs`; both ids registered (`OPEN`) but OFFER/CANDIDATE messages were never relayed between them in our tests (5/5 attempts), so it was dropped.

## 2. ICE
`stun:stun.l.google.com:19302`. The web app accepts a TURN url/username/credential in Settings (the phone needs the same TURN in its config for internet play). WebRTC DTLS-SRTP encrypts media and the data channel end-to-end.

## 3. Media
Phone sends one video track (H.264 default; the web app calls `setCodecPreferences` putting H.264 first, or AV1/H.265 first when "Best available" is selected and `RTCRtpReceiver.getCapabilities` lists them) and **optionally an Opus audio track** (internal / `AudioPlaybackCapture` audio of what's playing on the phone). Offers with no audio track are still accepted (video-only). The web app plays remote audio on the `<video>` element (kept in Document PiP; in canvas/video-PiP fallback the audio tracks are copied onto the PiP stream so sound continues). Speaker mute/unmute (toolbar / shortcut M, except in Gaming mode) and a volume slider are remembered in localStorage. If `play()` with sound is blocked by the autoplay policy, the site stays on the muted video and shows "Click to enable sound". Audio (and video, in the Gaming / low-delay profile) receivers set `jitterBufferTarget` / `playoutDelayHint` to 0 when the browser supports it.

## 4. Data channels (JSON text frames)
The phone creates **two** channels: `input` (reliable, ordered; everything) and `input-fast` (unordered, `maxRetransmits:0`). The web app sends `touch` with `a:'move'` and `pad` messages over `input-fast` when it is open (falling back to `input`); all other messages use `input`. The phone must accept the same JSON on both channels and may send its messages on `input`.


Phone → web:
* `{t:'hello', name, codecs:[...], w, h, rot}` — send on open. `w`/`h` are the current stream width and height in pixels (the web app sizes the stage from these, falling back to `videoWidth`/`videoHeight`). `rot` is the phone's display rotation in degrees (0/90/180/270). The stream is already oriented correctly (portrait upright, landscape when the phone is rotated), so the web app **does not** auto-rotate the picture from `rot`; the session **Rotate view** button (shortcut R, except in the Gaming profile where R is a game button) is a manual 0/90/180/270 CSS override, default 0, persisted per saved device. The web app also has an **Orientation** control (Auto / Portrait / Landscape, chosen on the pairing screen or during a session, saved per device). Auto uses `w`/`h` as-is; Portrait or Landscape CSS-rotates the view 90° when the stream's aspect does not already match, then adds any manual ↻ on top. Coordinate mapping is the same rotate-view path. This is client-side only — no extra signaling.
* `{t:'stats', fps, bitrate, tempC, battery, w, h, rot}` — ~every 1–2 s. `tempC` ≥ 42 shows a heat warning. `w`/`h`/`rot` are the same fields as in `hello` and may change if the phone is turned; a `w`/`h` change resizes the stage. `rot` stays informational.
* optional: `{t:'clip', text}` (phone clipboard → web), file transfer below.

Web → phone:
* `{t:'touch', a:'down'|'move'|'up', x, y, id}` — x,y normalized 0..1 of the video picture; `id` = pointer id (multi-touch). Ids used: `0` mouse, `50` wheel-scroll gesture, `100` virtual joystick, `101…` on-screen buttons (index in layout), `200` camera look. **Inject each id as a separate pointer/stroke.**
* `{t:'key', a:'down'|'up', code, key}` — DOM KeyboardEvent `code`/`key` (optional `ctrl:true`). Special codes: `BrowserBack` (right-click / Esc in non-gaming profiles) = Android **Back**; `BrowserHome` (middle-click) = **Home**.
* `{t:'pad', buttons:[...], axes:[...]}` — W3C "standard" Gamepad layout (17 buttons 0..1, 4 axes −1..1), sent on change.
* `{t:'quality', preset:'quality'|'balanced'|'performance'|'gaming', fps, bitrate, width}` — bitrate in bit/s, `width` = target **short edge** in pixels (720/1080/1440). Sent on connect and whenever the user changes it.
* `{t:'blackout', on:true|false}` — dim the phone screen to minimum brightness while streaming continues (session toggle / shortcut Alt+B). Canonical key is `t`. The phone may echo state as `{t:'blackout', on}` or `{type:'blackout', on}`; the web app accepts both and syncs the toggle. Do not confuse with the informational `rot` on `hello`/`stats`.
* `{t:'audio', on:true|false}` — sent on the `input` channel when the user mutes or unmutes phone sound in the browser (including turning volume up from 0), and also `{t:'audio', on:true}` when a session starts if the user had sound enabled. APK 1.2.0+ replies on `input` with `{t:'audio', type:'audio', on, available}` (`on` is whether capture is actually sending; `available` is false if playback capture could not start — e.g. Microphone permission denied, or the app blocks recording). The site reflects `on` on the speaker button and, when `available===false`, shows "Sound not available (allow Microphone on the phone, or this app blocks recording)". Older apps that ignore or never reply are fine. Independent of LAN `toggle_audio`.
* `{t:'media', a:'prev'|'playpause'|'next'}` — media keys on the `input` channel (toolbar ⏮ ⏯ ⏭). The phone may also accept `previous`, `play-pause`, `toggle`, `play`, `pause`, and `stop`.
* `{t:'clip', text}` — clipboard text from the web → phone.
* File transfer (optional, either direction): `{t:'file', id, name, size, mime}`, then `{t:'filechunk', id, i, data:<base64, ≤12000 raw bytes>}`…, then `{t:'fileend', id}`.

Gaming profile note: with the default layout, W/A/S/D are **not** sent as `key`; they are converted into touch id 100: `down` at the joystick centre, then a short ramp of `move`s to centre + r·dir (radius 0.11·height by default; 0.09·width when `floating`). Shift = full deflection (otherwise 60 %) unless Shift is itself a mapped tap (GTA 5 sprint). Space/E/F/R/Q (and other mapped taps) hold touch ids at the on-screen button positions, and mouse drag on the look region is touch id 200 (or pointer-lock mouse-look, toggled with the \` key). The **GTA 5** preset in the mapper is a floating left-half joystick plus the on-screen buttons from the official Android overlay. All positions are editable in the ✏️ layout editor and saved in localStorage; the phone just injects the touches.

## 5. Direct LAN mode (RemotePhone-style apps, `wss://<ip>:8765`)
Implemented per https://github.com/dpk404/remote-phone PROTOCOL.md: binary frames (9-byte header: type, ms timestamp, size; 0x00 SPS/PPS, 0x01 key, 0x02 delta, 0x11 PCM), JSON `hello/info/approval/challenge/auth/touch/key/text/scroll/toggle_audio/request_keyframe`, WebCodecs H.264 decode. The browser must trust the phone's self-signed certificate once by opening `https://<ip>:8765` (the UI has a button for it). Single-touch only; no WASD layout/gamepad over this path.

## Web client notes

* **Picture-in-Picture:** the **Pop out** button (shortcut Alt+P) prefers Chrome/Edge **Document Picture-in-Picture**, which opens a window that keeps the stream, orientation, session controls, and touch/keyboard input. If that API is unavailable, it falls back to `HTMLVideoElement.requestPictureInPicture()` (view-only; the picture is drawn already rotated to match the chosen orientation). If neither is supported, the UI says so and nothing is opened.

## 6. v1.2.0 additions

### 6a. Key mapper → touch ids
Gaming profile only. Controls come from named profiles stored in `localStorage` (`rp.maps`), exportable as JSON `{rpLayout:1, name, controls:[…]}`. Types (all coordinates normalized 0..1 of the streamed image):
`tap {code,codes?,x,y,s}`, `joy {x,y,r,wasd,arrows,mag,floating}`, `look {x0,y0,x1,y1,ax,ay,sens}`, `mouse {button:0|2,x,y,s}` (left/right click while pointer-locked → tap).
Every control uses its own pointer id in `touch` messages: **joystick/tap `100+i`, camera `200+i`, mouse-click `300+i`** (`i` = index in the profile), plus `0` plain mouse drag and `50` wheel. Up to ~10 can be down at once (WASD joystick + jump + camera + more); the phone should support `GestureDescription.getMaxStrokeCount()` fingers and ignore extra `down`s.
* Joystick: `down` at the centre (or, when `floating`, at the first touch on the left half). The next 3–4 frames ramp to centre + r·dir (one `move` per frame). The **first `move` after `down` is sent on `input`** so it cannot overtake the `down`; later `move`s go on `input-fast`. While keys stay held the current position is re-sent about every 50 ms (even if unchanged). Diagonal changes are smoothed. `up` only when every direction key is released (and on `blur` / `visibilitychange`). `r` is a fraction of picture height, or of width when `floating` (default ~0.09).
* Camera: `down` at the anchor (default around 0.60,0.45 in the GTA 5 preset), one coalesced `move` per frame, near the region edge `up`, then ≥30 ms later `down` again at the anchor **with the same id** so the user can turn forever. Sensitivity is `sens` on the look control. The phone must treat an `up` followed by a `down` on the same id as a new stroke (and ideally end any still-running stroke for an id that gets a second `down`).
* **Controller drives touch layout** (`padToTouch` on the profile, default on for the GTA 5 preset, off otherwise): while the Gaming profile is active the site does **not** send raw `{t:'pad'}` messages. Left stick (deadzone 0.15, analog) drives the layout joystick (same pointer and ramp as WASD; offset = stick × radius). Right stick is velocity-based camera look in the look region (same edge re-center as mouse look; uses the look `sens`). Face/shoulder buttons whose control has `pad:0..16` (W3C standard mapping) `down`/`up` that on-screen button. The editor can press-to-bind a gamepad button onto any tap or click control.
* `move` messages go on `input-fast` (except the first joystick `move`, on `input`); `down`/`up` on `input`. Because `input-fast` is unordered, a late `move` for an id that already went `up` must be ignored, and a `move` that arrives before its `down` must be dropped (the phone already does this).

### 6b. Local/offline mode (page served by the phone) — contract for the APK
The release page (`release/index.html`) is a single self-contained file with no network dependencies at load (no CDN fonts/scripts, relative paths only). Local mode is enabled when `?local=1` is in the URL, **or** the hostname is a private/loopback/link-local address, `localhost` or `*.local`. (`?local=0` forces it off. Hosted domains such as githack/github.io/Bunny are never private, and custom domains stay hosted unless `?local=1`.) In local mode:
* the phone serves the page over **plain HTTP on port 8765** (not HTTPS, not 8443). Typical URL: `http://<gateway-or-phone-IP>:8765/` (USB tethering: Chromebook Settings → Network → Ethernet → gateway IP);
* signaling = own WebSocket on the **same host:port**, scheme from the page (`http` → `ws://`, `https` → `wss://`). The client tries path **`/ws` first, then falls back to `/`**. Override with `?ws=`;
* **no STUN** (empty `iceServers`; host candidates only), **no ntfy** requests;
* on open the page sends `{type:'pair', code, role:'web', bid, ua}` (`code` = the 6-digit code the user typed, or `?code=`). Reply expected: `{type:'paired'}` (and `peer-joined` when the phone side is ready); the phone then creates the offer and relays `offer`/`answer`/`ice` exactly as in 1b. The phone's own `{type:'pending'|'denied'}` messages (Allow/Deny approval) are handled when sent over the same socket;
* settings made in local mode are not persisted.

### 6c. Connection badge
The page reads the selected ICE candidate pair via `getStats`: host+host → "Wired/LAN direct", srflx/prflx → "Direct", relay → "Relayed". Settings → "Local only ICE" drops the STUN server.

### 6d. Root options
Phone `hello` may include `caps:{root:true, rootOpts:[{id,label,on}]}`. The web app then shows a 🔓 toolbar button with one toggle per option. Expected ids (APK 1.3.0): `screenoff`, `input`, `gamepad`, `audio`, `noprompt`, `autosetup`, `refresh`, `perf`. The web app has friendly fallback labels if `label` is omitted. Older aliases (`injectinput`, `uinputpad`, `nodoze`, `stayon`) still get labels if seen.
* web → phone (`input`): `{t:'root', id, on}`
* phone → web: `{t:'root', id, on, ok, err?}` — the toggle stays disabled until this arrives; `ok:false` shows `err` and leaves the state off/unchanged.
* Blackout: if `rootOpts` contains `screenoff`, the ⬛ button / Alt+B sends `{t:'root', id:'screenoff', on}` instead of `{t:'blackout'}`. If no reply within 1.5 s, or `ok:false`, the web app falls back to `{t:'blackout', on}`. Phone-initiated `{t:'blackout', on}` still updates the button.


### 6e. Site shortcuts (v1.2.2)
While a session is connected, plain keys (no modifier) always go to the phone, or to the key mapper when a mapping exists. They never trigger site actions. Site shortcuts use **Alt+key** (ChromeOS does not reserve Alt+R/P/M/B/`): Alt+R rotate view, Alt+P picture-in-picture, Alt+M phone sound, Alt+B blackout, Alt+` mouse look. Esc is left to the browser (exit pointer lock / fullscreen) and is not stolen. Keys typed in site fields (code box, IP, settings) are ignored by both the phone path and the shortcuts. **In Desktop mode (v1.3.0, §7)** the same shortcuts use **Ctrl+Alt+key** instead, so Alt+letter reaches the desktop.

## 7. Desktop mode (v1.3.0) — DeX / Android desktop virtual display

The phone (APK 1.4.0+) may create a virtual 1080p display with root and start Samsung DeX or Android desktop mode on it, then stream that display instead of the phone's own screen.

### 7a. Capability and mode switch
* Phone `hello` may include `caps.desktop:true`. The web app shows a **Desktop** toolbar toggle only then. `?desktop=1` force-shows the toggle for testing even if the phone did not advertise the cap.
* If `caps.desktop` is absent and `?desktop=1` is not set, the toggle is hidden and the web app never sends `display` or `mouse` messages.
* web → phone (`input`): `{t:'display', mode:'desktop'|'phone', w, h}`. `w`/`h` match the browser screen aspect: `screen.width*devicePixelRatio` by `screen.height*devicePixelRatio`, scaled so the long side is at most 1920 (exact aspect kept, even numbers, width at least 1280 when that does not break the cap). The Desktop toggle also requests fullscreen on the stream container in the same click. If the window is resized or fullscreen is toggled and the aspect changes by more than ~2%, the site re-sends `{t:'display', mode:'desktop', w, h}` (debounced 800 ms) while Desktop mode is on. The site uses the phone's returned `w`/`h` as the stream size.
* phone → web (`input`): `{t:'display', mode, ok, err?, w?, h?}`. `mode` is the mode now in effect (also when `ok` is false). On `ok:false` the site shows `err` as a toast and sets the toggle to `mode`. On success the site uses any returned `w`/`h` as the stream size. If no reply arrives within ~2 s, the toggle is re-enabled and reverted with a "no reply" toast. APK 1.4.0 replies at once (`ok:true`) and starts DeX on a background thread; if that later fails it sends `{t:'display', mode:'phone', ok:false, err}` and the site leaves Desktop mode. `{t:'root', id:'dex', on}` is an alias (also advertised in `hello.caps.rootOpts`). APK 1.4.0 clamps each axis independently to 640..3840 × 480..2160 (then even); the site's 1920 long-side cap keeps requests inside that box without changing the aspect.

### 7b. Mouse (`t:'mouse'`)
Used only while Desktop mode is on (after a successful `display` with `mode:'desktop'`). Coordinates `x`,`y` are normalized **0..1 of the video picture** (Fit/Fill/Stretch: letterbox bars are excluded; Fill/cover cropping is included so a click on a clipped edge is not 0 or 1 of the full picture). Values are clamped to 0..1.
* `{t:'mouse', a:'move', x, y}` — pointer motion, **including hover** (no buttons held). Sent on **`input-fast`** when that channel is open (else `input`). At most **one move per animation frame**.
* `{t:'mouse', a:'down'|'up', b:0|1|2, x, y}` — button press/release on **`input`**. `b`: 0 left, 1 middle, 2 right (DOM `MouseEvent.button`). Right-click is a real mouse button, not Android Back.
* `{t:'mouse', a:'wheel', dx, dy, x, y}` — on **`input`**. `dx`/`dy` are wheel deltas in **lines** (DOM `deltaMode===1` as-is; pixel mode `deltaMode===0` is divided by 16; page mode `deltaMode===2` is multiplied by 16).
* While the pointer is locked, motion is relative instead of absolute: `{t:'mouse', a:'rel', dx, dy}` on **`input-fast`**, at most one per frame. `dx`/`dy` are CSS pixels accumulated since the last sent event (DOM `movementX`/`movementY`). Button and wheel events still include the last known `x`,`y`.

The site does not send `touch` messages for the cursor while Desktop mode is on.

### 7c. Keyboard
Existing `{t:'key', a:'down'|'up', code, key}` messages, but in Desktop mode the site also forwards modifier combos: `ctrl`, `alt`, `shift`, and `meta` booleans are included on every key message (true or false). Alt+Tab and Meta (and Esc, once captured) are forwarded when the browser delivers them.

In fullscreen Desktop mode the site calls `navigator.keyboard.lock(['Escape','Tab','MetaLeft','MetaRight','AltLeft','AltRight','ControlLeft','ControlRight'])` when the Keyboard Lock API is available, so Alt+Tab / Esc / Meta can be sent to the desktop. The site unlocks those keys when leaving fullscreen or Desktop mode. Esc is still left to the browser when Keyboard Lock is not active (exit pointer lock / fullscreen).

Site shortcuts in Desktop mode are **Ctrl+Alt+key** (not Alt+key): Ctrl+Alt+R rotate, Ctrl+Alt+P PiP, Ctrl+Alt+M sound, Ctrl+Alt+B blackout, Ctrl+Alt+` pointer lock. Alt+letter always goes to the phone.

### 7d. Site UI while Desktop mode is on
* The Gaming key-mapper overlay is hidden (and the ✏️ editor is not available).
* The local cursor is hidden over the video by default (the phone draws its own); a toolbar option shows the local cursor.
* `contextmenu` is prevented on the video (right-click goes to the phone).
* The session uses a landscape layout. A **Fit / Fill / Stretch** toolbar picker (persisted in localStorage; default Fill in Desktop mode, Fit in phone mode) controls how the picture is laid out: Fit = contain (letterbox), Fill = cover (crop edges), Stretch = distort to fill. Fullscreen Desktop mode hides the toolbar (it auto-hides) so the video can go edge to edge; mouse coordinates stay correct in all three modes.
* All held mouse buttons and keys are released (`up` for each) on `blur`, `visibilitychange` (hidden), and when switching display mode or ending the session.

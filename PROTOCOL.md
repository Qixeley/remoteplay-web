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
* `{t:'media', a:'prev'|'playpause'|'next'}` — media keys on the `input` channel (more menu: prev / play-pause / next). The phone may also accept `previous`, `play-pause`, `toggle`, `play`, `pause`, and `stop`.
* `{t:'clip', text}` — clipboard text from the web → phone.
* File transfer (optional, either direction): `{t:'file', id, name, size, mime}`, then `{t:'filechunk', id, i, data:<base64, ≤12000 raw bytes>}`…, then `{t:'fileend', id}`.

Gaming profile note: with the default layout, W/A/S/D are **not** sent as `key`; they are converted into touch id 100: `down` at the joystick centre, then a short ramp of `move`s to centre + r·dir (radius 0.11·height by default; 0.09·width when `floating`). Shift = full deflection (otherwise 60 %) unless Shift is itself a mapped tap (GTA 5 sprint). Space/E/F/R/Q (and other mapped taps) hold touch ids at the on-screen button positions, and mouse drag on the look region is touch id 200 (or pointer-lock mouse-look, toggled with the \` key). The **GTA 5** preset in the mapper is a floating left-half joystick plus the on-screen buttons from the official Android overlay. All positions are editable in the pencil icon layout editor and saved in localStorage; the phone just injects the touches.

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
Phone `hello` may include `caps:{root:true, rootOpts:[{id,label,on}]}`. The web app then shows a  toolbar button with one toggle per option. Expected ids (APK 1.3.0): `screenoff`, `input`, `gamepad`, `audio`, `noprompt`, `autosetup`, `refresh`, `perf`. The web app has friendly fallback labels if `label` is omitted. Older aliases (`injectinput`, `uinputpad`, `nodoze`, `stayon`) still get labels if seen.
* web → phone (`input`): `{t:'root', id, on}`
* phone → web: `{t:'root', id, on, ok, err?}` — the toggle stays disabled until this arrives; `ok:false` shows `err` and leaves the state off/unchanged.
* Blackout: if `rootOpts` contains `screenoff`, the blackout button / Alt+B sends `{t:'root', id:'screenoff', on}` instead of `{t:'blackout'}`. If no reply within 1.5 s, or `ok:false`, the web app falls back to `{t:'blackout', on}`. Phone-initiated `{t:'blackout', on}` still updates the button.


### 6e. Site shortcuts (v1.2.2)
While a session is connected, plain keys (no modifier) always go to the phone, or to the key mapper when a mapping exists. They never trigger site actions. Site shortcuts use **Alt+key** (ChromeOS does not reserve Alt+R/P/M/B/`): Alt+R rotate view, Alt+P picture-in-picture, Alt+M phone sound, Alt+B blackout, Alt+` mouse look. Esc is left to the browser (exit pointer lock / fullscreen) and is not stolen. Keys typed in site fields (code box, IP, settings) are ignored by both the phone path and the shortcuts. **In Desktop mode (v1.3.0, §7)** the same shortcuts use **Ctrl+Alt+key** instead, so Alt+letter reaches the desktop.

## 7. Desktop mode (v1.3.0) — DeX / Android desktop virtual display

The phone (APK 1.4.0+) may create a virtual 1080p display with root and start Samsung DeX or Android desktop mode on it, then stream that display instead of the phone's own screen.

### 7a. Capability and mode switch
* Phone `hello` may include `caps.desktop:true`. The web app shows a **Desktop** toolbar toggle only then. `?desktop=1` force-shows the toggle for testing even if the phone did not advertise the cap.
* If `caps.desktop` is absent and `?desktop=1` is not set, the toggle is hidden and the web app never sends `display` or `mouse` messages.
* web → phone (`input`): `{t:'display', mode:'desktop'|'phone', w, h, scale?}`. `w`/`h` match the aspect of the fullscreen screen, or of the visible video area (`#view` / `#stage`) when not fullscreen: CSS pixels × `devicePixelRatio`, then scaled so the **long side is 1920** (at least 1920 and at most 1920). Exact aspect is kept, sizes are even, and width is at least 1280 when that does not break the cap. A Chromebook CSS size such as 1366×768 is therefore sent as 1920×1080, not as 1366×768, so DeX UI is not huge and cut off. The 1920 cap is unchanged. Density/dpi of the virtual display is the phone's job; the site does not send a dpi field. **Since site 1.5.2 / APK 1.6.3+:** `scale` is `'small'|'normal'|'large'` (default `'normal'`, persisted). **`small` is 200 dpi (larger UI), `normal` is 160, `large` is 130 dpi (smaller UI).** The menu labels are Larger UI / Normal / Smaller UI. The site sends `scale` only, not `dpi`. Older APKs ignore the field. The Desktop toggle also requests fullscreen on the stream container in the same click. If the window is resized or fullscreen is toggled and the aspect changes by more than ~2%, the site re-sends `{t:'display', mode:'desktop', w, h, scale}` (debounced 800 ms) while Desktop mode is on. Changing DeX zoom re-sends immediately. The site uses the phone's returned `w`/`h` as the stream size, and `displayW`/`displayH` (when present) as the mouse 0..1 space and picture aspect. A second verified reply is applied the same way without leaving Desktop mode. Picture fit defaults to **Fit** in Desktop mode (letterbox, no cropping); the user can still pick Fill or Stretch.
* phone → web (`input`): `{t:'display', mode, ok, err?, w?, h?}`. `mode` is the mode now in effect (also when `ok` is false). On `ok:false` the site shows `err` as a toast and sets the toggle to `mode`. On success the site uses any returned `w`/`h` as the stream size. If no reply arrives within ~2 s, the toggle is re-enabled and reverted with a "no reply" toast. APK 1.4.0 replies at once (`ok:true`) and starts DeX on a background thread; if that later fails it sends `{t:'display', mode:'phone', ok:false, err}` and the site leaves Desktop mode. `{t:'root', id:'dex', on}` is an alias (also advertised in `hello.caps.rootOpts`). APK 1.4.0 clamps each axis independently to 640..3840 × 480..2160 (then even); the site's 1920 long-side cap keeps requests inside that box without changing the aspect.

### 7b. Mouse (`t:'mouse'`)
Used only while Desktop mode is on (after a successful `display` with `mode:'desktop'`). Coordinates `x`,`y` are normalized **0..1 of the video picture** (Fit/Fill/Stretch: letterbox bars are excluded; Fill/cover cropping is included so a click on a clipped edge is not 0 or 1 of the full picture). Values are clamped to 0..1.
* `{t:'mouse', a:'move', x, y}` — pointer motion, **including hover** (no buttons held). Sent on **`input-fast`** when that channel is open (else `input`). At most **one move per ~4 ms** (site 1.5.0; one per animation frame before).
* `{t:'mouse', a:'down'|'up', b:0|1|2, x, y}` — button press/release on **`input`**. `b`: 0 left, 1 middle, 2 right (DOM `MouseEvent.button`). Right-click is a real mouse button, not Android Back.
* `{t:'mouse', a:'wheel', dx, dy, x, y}` — on **`input`**. `dx`/`dy` are wheel deltas in **lines** (DOM `deltaMode===1` as-is; pixel mode `deltaMode===0` is divided by 16; page mode `deltaMode===2` is multiplied by 16).
* While the pointer is locked, motion is relative instead of absolute: `{t:'mouse', a:'rel', dx, dy}` on **`input-fast`**, at most one per frame. `dx`/`dy` are CSS pixels accumulated since the last sent event (DOM `movementX`/`movementY`). Button and wheel events **omit `x`/`y`** while locked: the Pointer Lock API reports `clientX`/`clientY` as the element center, and sending that would move the phone cursor to mid-screen. The phone should apply only the button or wheel and leave the cursor where it is.

The site does not send `touch` messages for the cursor while Desktop mode is on.

### 7c. Keyboard
Existing `{t:'key', a:'down'|'up', code, key}` messages, but in Desktop mode the site also forwards modifier combos: `ctrl`, `alt`, `shift`, and `meta` booleans are included on every key message (true or false). Alt+Tab and Meta (and Esc, once captured) are forwarded when the browser delivers them.

In fullscreen Desktop mode the site calls `navigator.keyboard.lock(['Escape','Tab','MetaLeft','MetaRight','AltLeft','AltRight','ControlLeft','ControlRight'])` when the Keyboard Lock API is available, so Alt+Tab / Esc / Meta can be sent to the desktop. The site unlocks those keys when leaving fullscreen or Desktop mode. Esc is still left to the browser when Keyboard Lock is not active (exit pointer lock / fullscreen).

Site shortcuts in Desktop mode are **Ctrl+Alt+key** (not Alt+key): Ctrl+Alt+R rotate, Ctrl+Alt+P PiP, Ctrl+Alt+M sound, Ctrl+Alt+B blackout, Ctrl+Alt+` pointer lock. Alt+letter always goes to the phone.

### 7d. Site UI while Desktop mode is on
* The Gaming key-mapper overlay is hidden (and the pencil icon editor is not available).
* The local cursor is hidden over the video by default (the phone draws its own); a toolbar option shows the local cursor.
* `contextmenu` is prevented on the video (right-click goes to the phone).
* The session uses a landscape layout. A **Fit / Fill / Stretch** toolbar picker (persisted in localStorage; default Fill in Desktop mode, Fit in phone mode) controls how the picture is laid out: Fit = contain (letterbox), Fill = cover (crop edges), Stretch = distort to fill. Fullscreen Desktop mode hides the toolbar (it auto-hides) so the video can go edge to edge; mouse coordinates stay correct in all three modes.
* All held mouse buttons and keys are released (`up` for each) on `blur`, `visibilitychange` (hidden), and when switching display mode or ending the session.


## 7. v1.4.0 additions

All additions are optional for the phone: an older APK that ignores them keeps working.

### 7.1 Touch strokes: `seq`, `ts`, `pts`
* Every `{t:'touch'}` message now also carries `seq`: a per-`id` counter that is incremented on each `down` of that id and repeated on every `move`/`up` of that stroke. A phone may drop a `move` whose `seq` is lower than the id's current `seq` (a late unordered `input-fast` move that overtakes an `up`+`down` re-centre). A phone may also ignore `seq`.
* `move` messages carry `ts` (the browser's `performance.now()` in ms) and, when several pointer samples were coalesced into one message, `pts`: an array of up to 16 earlier points `[[x,y],...]`, oldest first, normalized like `x`/`y`. `x`,`y` is always the newest point. The phone may replay `pts` as a smoother path or ignore it.
* The first `move` after a `down` goes on the reliable `input` channel so it can never overtake its own `down`; later moves use `input-fast`. The final position is always sent before the `up`.
* Each finger is bound to exactly one control at `down` (camera area, floating or on-screen stick, tap button, plain touch) and is released only by its own `pointerup`/`pointercancel`. Pointer ids: `100+n` stick/tap, `200+n` camera, `300+n` plain touch (n = control index; stable for a held stroke even if the layout is edited).
* Mouse messages `move`/`rel` also carry `ts` and optional `pts` (`[[x,y],...]` for `move`; `[[dx,dy],...]` for `rel`).

### 7.2 PC input (hid) mode
* Phone `hello` may include `caps:{hid:true}` (rooted phone). The site then shows the PC input button (Lucide `keyboard`) in the primary bar. `?hid=1` forces the button for testing.
* Web -> phone (`input`): `{t:'hid', on:true|false}`. Phone -> web: `{t:'hid', on, ok, err, backend}` (and, as an alias, `{t:'input', mode:'hid'|'touch', ok, err, backend}`; the site treats either reply as the answer and the second as a no-op). The site changes mode only on `ok:true`; on `ok:false` it reverts and shows `err`. With no reply it resends once and reverts after about 2 s. `backend:'inject'` shows a "fallback injector" notice.
* In `hid` mode the site bypasses the key mapper: every key is `{t:'key', a:'down'|'up', down:true|false, repeat, code, key, ctrl, alt, shift, meta}` and the mouse uses the desktop-style messages (`{t:'mouse', a:'move'|'down'|'up'|'wheel', ...}`; `rel:true` deltas under pointer lock, which is requested on the first click). Site shortcuts become Ctrl+Alt+key. All keys, buttons and pointers are released on blur, mode switch, connection drop and disconnect. The choice is remembered per phone in localStorage and re-requested after a reconnect.

### 7.3 Keepalive and reconnect (see the phone protocol section on recovery)
* Browser -> phone every 2 s: `{t:'ka'}`. Phone -> browser every 2 s: `{t:'ka', ts}`. No `ka` for 6 s: the site shows "Connection stale...", releases everything. After 12 s, or on a data-channel/ICE drop, it shows "Reconnecting...".
* The signaling connection stays open for the whole session. The phone recovers with an **ICE-restart offer** (same SDP session id in `o=`): the site answers on the existing RTCPeerConnection. After that it sends **fresh offers** on the same code: a new session id makes the site close the dead RTCPeerConnection and answer on a new one. The browser id (`bid` in `pair`) is stable, so the phone accepts the rejoin without the Allow prompt. The site re-sends `pair` (same `bid`) after 8 s and gives up after 30 s.
* Toggles that expect a reply (audio, blackout/screenoff, root options, display mode, input mode) use the reliable channel, resend once after 1-2 s, then show an error and revert.
* Phone -> web `touchreset` support: web -> phone `{t:'touchreset'}` (reliable, after releasing every held pointer) from the "Reset touch" menu item or the warning chip. Phone `stats` may carry `touch:'ok'|'recovering'|'dead'`; anything but `ok` shows "Touch recovering..." / "Touch stopped: tap to reset". Older APKs may ignore both.

### 7.3b ICE in local mode (page served by the phone)
* Local mode (`http://<phone ip>:8765`) uses the phone's own WebSocket for signaling and keeps the default STUN server while the browser is online (harmless, adds server-reflexive candidates). Only `?local=1&nostun=1` (or the Settings "local only" switch) gives host candidates only.
* The site never filters the phone's candidates: host (including mDNS `.local` names), srflx, prflx, relay and the end-of-candidates marker (`candidate:''` or `null`) all go to `addIceCandidate`. Candidates that arrive before the offer is applied are queued and added right after `setRemoteDescription`. The site's own candidates are trickled as `{type:'ice', candidate}` as soon as they are gathered; if the socket is not open yet they are queued and flushed on open.
* Chrome hides its LAN address behind an mDNS `.local` name unless the page has media permission, and a phone cannot resolve it. The phone should therefore offer its real tether/Wi-Fi addresses and accept peer-reflexive candidates from the browser's connectivity checks.
* Diagnostics (more menu): ICE gathering/connection state, every local and remote candidate and the selected pair. An ICE failure (or the data channel closing before the session was up) shows "Connected to phone but video link failed: tap Retry"; Retry re-pairs on the same code.

### 7.4 Quality, codecs and stats
* `{t:'quality', preset, fps, res, width, mode, latency, wired, maxKbps?, bitrate?}`, following APK PROTOCOL 10.4. `preset` is `'hd'` (1080p60), `'qhd'` (1440p60), `'smooth120'` (1080p120), `'max'` (native), or an older preset name (`quality|balanced|performance|gaming`) when the picker is on Auto/720p. `res`/`width` = target short edge in pixels, 0 = native. `mode` = `'smooth'|'lowlat'` (`latency` `'smooth'|'low'` is kept for older phones). `maxKbps` (and `bitrate` in bit/s for older phones) is sent only when the user picks a bitrate cap (10/20/40/60 Mbps); in Auto it is omitted so the phone's link-aware ceiling applies. `wired` = LAN/USB link. **Since site 1.5.2:** when the quality picker is Auto, the message includes `auto:true` (APK 1.6.2+ will not let a saved per-game profile override Auto). Auto and low-latency messages also include `remember:false`, so those choices are not saved as a per-game profile. The phone replies with `{t:'quality', applied, source:'site'|'profile', profile?, w?, h?, rot?}` (`applied` is the settings object actually in use). On `source:'profile'` the site updates the quality controls to match and toasts briefly (for example "Phone applied saved quality for this game"). A thermal throttle may also arrive as `{t:'quality', applied, reason:'thermal'}` and is shown as a toast without changing the picker. Older phones ignore `auto`/`remember` and do not send `source`. **Since site 1.5.0:** `touchSmooth:'off'` is added whenever the site is in low-latency mode (the phone then plays touch back with no resampling delay). When the user leaves low-latency mode the site sends `touchSmooth:'normal'` once, and only if this browser had turned smoothing off earlier, so the phone's own setting is never overridden otherwise. On Auto, a Chromebook or a browser without power-efficient 1440p60 H.264 decode (a "weak decoder") asks for at most 1080p60 (`preset:'hd'`, `fps` ≤ 60); explicit picker choices are unchanged. Pointer motion (`touch` move, `mouse` move/rel) is sent as soon as it arrives, at most every ~4 ms (about 250 Hz), with the coalesced points in `pts`; the old "one move per frame" statement above is now "at most one move per ~4 ms".
* Auto picks 1440p when the link is wired/local, 1080p otherwise.
* Receiver tuning: low-latency mode sets `jitterBufferTarget` and `playoutDelayHint` to 0; smooth mode uses about 50 ms for video (audio stays 0).
* Codec preference (`setCodecPreferences` on the answer side): AV1 > H.265 > VP9 > H.264, but a codec ahead of H.264 is used only if `navigator.mediaCapabilities.decodingInfo({type:'webrtc',...})` reports it `powerEfficient` or `smooth`; otherwise H.264 High profile (`64xxxx`, packetization-mode 1) first. The phone must **offer** AV1/VP9/H.265 in its SDP for this to take effect; the site never needs them to be offered. `hello.codecs` is informational.
* Stats badge: `stats` may include `codec`, `enc` (`'hw'|'sw'`), `w`, `h`, `fps`, `kbps`. The site shows the browser-measured resolution/fps/bitrate/dropped frames (`requestVideoFrameCallback`, `getStats`) and falls back to these fields.


---

# Phone contract copied from the Android app (PROTOCOL.md sections 10 and 11, APK 1.5.0)

Authoritative for the phone side; the site follows it. Sections 7.x above describe what the site sends. In 1.4.0 the site does not yet use the launcher/foreground-app messages (`apps`, `launch`, `fg`, `orientation`, `caps.accent`); it accepts and ignores them.

### APK 10. Added in 1.4.2: real keyboard & mouse (uinput), touch seq/ts/pts, stream presets

All additions are backward compatible: a site that sends none of the new fields gets 1.4.1 behaviour.

### 10.1 Real keyboard & mouse ("hid" mode, root only)

* `hello.caps.hid: true` when the phone is rooted. `hello.caps.rootOpts` gains `{id:'hid', label:'Real keyboard & mouse'}` (toggling it via `{t:'root', opt:'hid', on}` is an alias).
* **Primary toggle:** browser → phone `{t:'hid', on:true|false}`.
  Reply: `{t:'hid', on, ok, err, backend}`. `backend` is `'uinput'` (virtual USB keyboard "RemotePlay Keyboard" and mouse "RemotePlay Mouse", Logitech VID 0x046d, created with root through Android's `/system/bin/uinput` tool) or `'inject'` (fallback: root `injectInputEvent` with SOURCE_KEYBOARD / SOURCE_MOUSE, used when `/dev/uinput` or the tool is missing or registration fails). `err` is a short reason when `ok:false`, or why uinput was not used when the fallback is active.
* **Alias:** `{t:'input', mode:'hid'|'touch'}` → `{t:'input', mode, ok, err, backend}`. The phone sends both replies after either request.
* In hid mode:
  * Keys: `{t:'key', code, down, ctrl, alt, shift, meta, repeat}`. `code` is `KeyboardEvent.code`, mapped to Linux KEY_* (letters, digits, F1–F24, navigation, numpad, L/R modifiers, punctuation, media, Intl/Lang; Power/Sleep/WakeUp are never sent). The phone presses/releases modifiers to match the flags. Browser repeat downs are ignored (the kernel autorepeats a held key, EV_REP).
  * Mouse: same messages as desktop mode (§9): `{t:'mouse', a:'move'|'down'|'up'|'wheel', x, y, dx, dy, b, rel}`. `rel:true` deltas → REL_X/Y × mouse sensitivity. Absolute x/y (0–1 of the picture) are converted to relative motion from a tracked cursor; the cursor is slammed to the top-left on enable and whenever a target is on an edge, so drift self-corrects. Pointer acceleration and pointer speed are set neutral while hid mode is on and restored after. Wheel `dy`/`dx` in lines → REL_WHEEL / REL_HWHEEL. Buttons 0/1/2/3/4 → BTN_LEFT/MIDDLE/RIGHT/SIDE/EXTRA.
  * Touch keeps working alongside. In desktop mode (§9) input still goes to the virtual display.
* All keys and buttons are released and the devices are destroyed on `{t:'hid', on:false}`, stop, peer loss (heartbeat), bye, helper crash or any error.
* Stats gain `hid` (`'uinput'|'inject'|null`), `touchBackend` (`'uinput'|'inject'|'a11y'`), `smooth`.

### 10.2 Touchscreen through uinput (root option `input`)

When the root `input` option is on and uinput works, touches go through a virtual multitouch protocol B touchscreen (INPUT_PROP_DIRECT, 10 slots, abs range = panel resolution, bus i2c so Android binds it to the built-in display) instead of `injectInputEvent`. Site ids are mapped to small slots exactly as in 1.4.1. If the device can't be created, root injection is used as before.

### 10.3 Touch `seq`, `ts`, `pts`

* `{t:'touch', a, id, x, y, seq?, ts?, pts?}`.
* `seq` (integer, per stroke): a `down` starts stroke `seq` for `id`. Later `move`/`up`/`cancel` for that id whose `seq` differs are dropped (late events of an old stroke after a re-anchor). Messages without `seq`, or strokes started without one, are never dropped. A duplicate `down` with the same seq is ignored.
* `ts` (sender ms, e.g. `performance.now()`): the phone estimates clock offset and jitter and replays moves at the sender's spacing.
* `pts` (optional, moves only): intermediate points since the previous message, oldest first, as `[[x,y],…]` or `[{x,y},…]` (0–1). At most 32 are used (newest kept); values are clamped; malformed entries are skipped. They are spread evenly in time between the previous message and this one; the message's own x/y is the last point.
* **Resampler:** touches are replayed on a steady clock (normal: 240 Hz, delay 8–16 ms adapted to the measured jitter; low: 120 Hz, 12–20 ms; off: passthrough). Linear interpolation only (no prediction, so no overshoot), and the stroke ends exactly at the `up` position. Works on root, uinput and accessibility paths. Choose with `{t:'quality', touchSmooth:'off'|'low'|'normal'}`; `mode:'lowlat'` halves the delay.
* Watchdog: if no input message arrives for 2 s while the peer is gone, every held finger, key and button is released.

### 10.4 Stream quality

`{t:'quality', …}` still accepts `preset`, `res`, `width`, `bitrate`, `fps`, `codec`. New:

| preset | resolution (short side) | fps | target bitrate |
|---|---|---|---|
| `hd` | 1080 | 60 | 12 Mbps |
| `qhd` | 1440 | 60 | 20 Mbps |
| `smooth120` | 1080 | 120 | 16 Mbps |
| `max` | native (e.g. 1440 of 3120×1440) | 60 | 30 Mbps |

The old `quality`/`balanced`/`performance`/`gaming` still work. Generic fields (all optional, combinable with a preset, applied after it):

* `width` or `height`: target short side in px (`res` wins if also present). `0`/`'native'` = native.
* `fps`: 15–120 (90 and 120 allowed; the panel/encoder may deliver less).
* `maxKbps`: bitrate ceiling. Without it the ceiling follows the link: USB tether 50 Mbps, Wi-Fi LAN 30, phone hotspot 20, internet 15 (8 on cellular), TURN relay 8; never below the preset target except on relay/cellular.
* `mode`: `'smooth'` (default) or `'lowlat'` (20% lower ceiling, half the touch delay, framerate kept over resolution).
* `touchSmooth`: see 10.3.

Codecs: the phone offers H.264 (High profile, hardware) first, then H.265/AV1/VP9 only if this phone has a hardware encoder for them, then VP8. `codec:'H265'|'AV1'|'VP9'|'VP8'` puts that one first. The browser's answer order picks the codec. Degradation: games, `lowlat` or ≥90 fps keep framerate (drop resolution/bitrate first); desktop mode is balanced. Keyframes come on PLI/FIR plus a long periodic interval. Static screens repeat the last frame at a low rate (screencast mode), and the capture watchdog waits 15 s before nudging.

Stats gain `enc` (encoder implementation, e.g. `MediaCodec`/`c2.exynos.h264.encoder`), `hwEnc`, `kbps`, `maxKbps`, `link` (`lan`/`stun`/`relay`), `linkIface` (`usb`/`wifi`/`hotspot`/`cell`), alongside `codec`, `w`, `h`, `fps`.

### 10.5 Touch recovery (added to 1.4.2)

* Stats gain `touch`: `'ok'` | `'recovering'` | `'dead'`.
  * `ok`: the Touch control (accessibility) service is bound and responsive, or touches go through root and the service isn't needed.
  * `recovering`: the phone just reset a stuck gesture, or is rebinding the service with root.
  * `dead`: the service isn't running and can't be restarted from the phone (no root, or 3 rebinds failed). The phone shows a notification that opens Accessibility settings.
* Browser → phone `{t:'touchreset'}` cancels every stroke and pointer on all paths: the touch gate and resampler, the accessibility gesture planner (held strokes are lifted in place), root-injected pointers (helper `tr`, ACTION_CANCEL) and uinput touchscreen slots. If the service is dead and the phone is rooted, it is rebound.
  * Reply: `{t:'touchreset', ok, touch, err?}`.
  * While a root rebind is running, a first reply with `touch:'recovering'` is sent, and a second one when it finishes (up to ~5 s).
* Automatic handling:
  * **Cancelled gesture:** the held fingers are restarted in one fresh gesture, as in 1.4.1. If that restart is cancelled or rejected again, or no dispatch callback arrives for 1 s while fingers are held, the planner is reset. The next `move` of a finger that was held then starts a fresh stroke, so the site doesn't have to send a new `down`.
  * **Health check every 2 s:** checks that the service is bound, not destroyed, its touch thread answers, and `getServiceInfo()` still works. With root, a dead service is rebound by removing our entry from `enabled_accessibility_services` and adding it back (other services are kept), setting `accessibility_enabled 1`, and waiting up to 5 s for it to reconnect. This happens at most every 10 s, 3 times.
* Touch state is reset at every session start and every browser (re)connect.

**User steps against Samsung sleeping apps:**
1. In RemotePlay, tap "Battery: unrestricted" in the setup list, which asks to ignore battery optimization.
2. Settings → Battery → Background usage limits → Never sleeping apps → add RemotePlay.
3. App info → RemotePlay → Battery → Unrestricted.

### APK 11. Added in 1.5.0: launcher, foreground app, trusted browsers, customization

All additions are backward compatible. `hello.caps` gains `apps:true`, `launch:true`, `fg:true`, `accent:'#RRGGBB'` (the phone's accent color, so the site can theme itself) and `orientation:'auto'|'landscape'|'portrait'`.

### 11.1 Game launcher
* `{t:'apps', icons?:true, games?:false}` → one or more `{t:'apps', list:[{pkg, label, icon, game}], page, pages, done, total}`.
  * `icon` is a ~48 px PNG, base64 without the `data:` prefix. It is omitted when `icons:false` or the icon can't be rendered.
  * `game` is true for `ApplicationInfo.CATEGORY_GAME` (or the legacy isGame flag). Games come first, then alphabetical order.
  * The list is split into pages of ≤60 KB so data-channel messages stay small. Concatenate pages until `done:true`. A site that reads only the first message still gets a valid list.
  * `games:true` returns only games.
* `{t:'launch', pkg}` → `{t:'launch', pkg, ok, err?}`. Starts the app's launcher activity. With root it also uses `am start`, because Android may block background activity starts silently.

### 11.2 Foreground app and per-app profiles
* Phone → browser `{t:'fg', pkg, label, game, profile}` whenever the foreground app changes. The source is the accessibility service's window events, or a root `dumpsys` poll every 2 s when that service is off. System UI, keyboards, permission dialogs and RemotePlay itself are ignored. Stats also carry `fg`.
* **Per-app profiles:**
  * A `{t:'quality', …}` received while an app is in front is remembered for that app. Send `remember:false` to skip that.
  * Toggling the root `perf` option is also remembered per app.
  * When that app comes to the front again, its quality is re-applied: a `{t:'quality', applied, source:'profile', profile:pkg}` message is sent, and perf is switched to match. "Forget per-app settings" is in phone Settings.
  * **APK 1.6.2+ / site 1.5.2:** `quality.auto:true` or `mode:'lowlat'` locks out per-app quality (it is neither saved nor applied on app switch). `remember:false` skips saving that one message. Quality replies carry `source:'site'|'profile'`.

### 11.3 Trusted browsers
* "Allow & remember" on the phone's Allow prompt (dialog and notification) stores the browser id hashed, together with its label and time.
* Remembered browsers connect without a prompt.
* Settings → Security lists them, each with Revoke, plus "Forget all" and an **Always ask** switch, which ignores remembered browsers.

### 11.4 Quick Settings tile, notification, auto-start
* **Quick Settings tile "RemotePlay":** tap to start sharing (it opens the capture prompt) or to stop.
* **Session notification actions:** Stop, Blackout ("Turn screen back on" while blackout is up) and Copy code.
* **Optional "Start when USB tethering turns on":**
  * Android only delivers tether broadcasts to running apps. So this works while the RemotePlay process is alive: the app was opened, or the Touch control service is on, which keeps the process running.
  * It opens RemotePlay to start sharing, plus a tap-to-start notification in case Android blocks the start.
  * The capture consent prompt still appears unless the root "skip consent prompt" option is on.

### 11.5 Settings / customization
Phone Settings now has:
* Default quality preset, plus quick 1080p60 / 1440p60 / 1080p120 / Native60.
* Touch smoothing: off / low / normal.
* Orientation while sharing: auto, landscape or portrait. It uses an accessibility overlay that requests the orientation.
  * Browser → phone `{t:'orientation', mode}` → `{t:'orientation', mode, ok, err?}`.
* Accent color, sent as `hello.caps.accent`.
* Mouse sensitivity (0.25–4×, for relative mouse in hid mode).
* Show touches (root: Android's tap dots; undone on stop).
* USB-tether auto-start.

### 11.6 Stats extras
`battery` (%), `charging`, `tempC` (already present) and new `linkType`: `'usb'|'wifi'|'hotspot'|'cell'|'other'`. It comes from the selected ICE candidate's interface, falling back to the active network's transport.

### APK 14. Added in APK 1.6.0 (backward compatible)

* `stats.lat`: `{cap, enc, send, total, qp, fpsCap, lowest, hints}`.
  * `cap`: ms from screen capture to encoder input.
  * `enc`: encode ms.
  * `send`: average pacer/send-queue delay per packet (WebRTC `totalPacketSendDelay/packetsSent`).
  * `total`: the sum of the three.
  * `qp`: average QP per frame.
  * `fpsCap`: encoder fps cap when the screen can't deliver the requested fps (0 = none).
  * `lowest`: the "Lowest latency" setting.
  * `hints`: the MediaCodec hints applied.
  * Smoothed values; -1 = unknown.
* `quality.touchSmooth` now defaults to `'off'` on the phone. `'low'` and `'normal'` still work.

Site 1.5.0 reads `stats.lat` (when present and an object; older APKs omit it, and values of -1 or non-numbers count as unknown). It shows `phone <total> ms (cap <cap> · enc <enc>)` in the stats badge next to the site's own `buf` (receive jitter-buffer delay) and decode numbers, a `Phone` row in the overlay, and in the diagnostics panel a line with the full breakdown (capture + encode + send, qp, fps cap, lowest-latency flag, encoder hints) beside the site-side numbers. Because the phone now defaults `touchSmooth` to `'off'`, the site no longer sends `touchSmooth:'normal'` after leaving low-latency mode once the phone has reported `stats.lat`.

### APK 14a. Changed in 1.6.2

* `hello.caps.hid` is true when rooted **or** when the accessibility service is on. `caps.hidBackends` lists `uinput`/`inject`/`a11y`; `caps.hidBackend` is the active one, if any.
* `quality.auto:true` (the site's Auto) or `mode:'lowlat'` blocks per-app quality: it is not remembered and not applied on app switch. Quality replies carry `source:'site'|'profile'`.
* `stats.lat.fpsCap` is only set under steady motion and is re-probed about every 30 s.

### APK 14b. Added in 1.6.3: desktop display size and density

* **Request:** `{t:'display', mode:'desktop', w?, h?, dpi?, scale?}`.
  * `w,h` is the viewer size. The phone keeps that aspect (clamped to 1.25–3.6) and uses height = clamp(h, 900, 2160), width ≤ 3840, even numbers. Without them it uses 1920×1080.
  * `dpi`: 100–320. It takes priority over `scale`.
  * `scale`: `'small'` → 200 dpi, `'normal'` → 160, `'large'` → 130. (`small` means a bigger UI, `large` means a smaller UI.)
  * Default: phone Settings → Desktop (DeX) density, which is 160.
* **Reply:** `{t:'display', mode:'desktop', ok, w, h /*stream size*/, dpi, displayW, displayH /*display logical size*/, err?}`.
  * Sent immediately, then again once DeX/desktop is attached with the verified values.
  * Mouse coordinates (0..1) map onto `displayW × displayH`.

Site 1.5.2 sends `auto:true` and `remember:false` as described in §10.4 / §11.2, handles `quality` replies with `applied` and `source`, defaults Desktop picture fit to Fit, requests a 1920-long-side desktop size, and sends `scale` from the DeX zoom control (Larger UI = `small` / Normal = `normal` / Smaller UI = `large`, default Normal, persisted). It does not send `dpi`. When the phone replies with `displayW`/`displayH`, the site uses those for mouse 0..1 mapping and picture aspect, and accepts a second verified reply.

### APK 14c/14d. Match viewer screen (APK 1.6.6)

* `quality` accepts `vw`,`vh` (the viewer window in CSS px). The phone uses them for its root option `match` (`{t:'root', id:'match', on}`), which reshapes the phone display to the viewer's aspect. Site 1.6.0 adds `vw`/`vh` to every `{t:'quality'}` and re-sends quality (debounced) when the window shape changes by 2% or more.

## 15. Added in 1.7.0: thermal control, bypass charging, per-game profiles, manual quality, DeX key focus

All of this is backward compatible. Messages travel on the `input` data channel, like `quality`/`root`. Every phone → web message carries both `t` and `type`. Unknown fields are ignored.

### 15.1 Thermal control ("heat")

* **Modes:**
  * `cool`: steps down early.
  * `balanced`: the default.
  * `perf`: steps down only near the throttle point.
* **Capability:** `hello.caps.heat = {modes:['cool','balanced','perf'], mode, steps: 4}`. `hello.caps.profiles = true`.
* **Set / get:**
  * web → phone: `{t:'heat', mode:'cool'|'balanced'|'perf'}`. Omit `mode` to only ask.
  * phone → web: `{t:'heat', type:'heat', mode, step, ok, err?}`.
  * The mode is persisted. It can also be changed in phone Settings → Thermal.
* **Inputs**, sampled every stats tick (about 1 s):
  * `PowerManager.getCurrentThermalStatus()` (0 none … 6 shutdown);
  * `getThermalHeadroom(10)`, where 1.0 is the point at which the OS throttles (-1 if unsupported);
  * battery temperature in °C.
* **Step ladder.** Each step is applied on top of the site's or profile's target. The target itself is never changed, and `quality.applied` keeps reporting the target.

  | step | effect |
  |---|---|
  | 0 | as requested |
  | 1 | fps ≤ 60, bitrate × 0.8 |
  | 2 | fps ≤ 60, bitrate × 0.6 |
  | 3 | short side ≤ 720 px, fps ≤ 60, bitrate × 0.5 |
  | 4 | short side ≤ 720 px, fps ≤ 30, bitrate × 0.35 |

* **Thresholds.** The phone steps up one level when any "up" condition holds for 10 s, waiting at least 10 s between steps. It steps down one level when every "down" condition holds for 60 s (hysteresis).

  | mode | up when any | down when all | normal max step |
  |---|---|---|---|
  | cool | headroom ≥ 0.70, temp ≥ 38 °C, status ≥ light (1) | headroom < 0.55, temp < 36 °C, status = none | 4 |
  | balanced | headroom ≥ 0.85, temp ≥ 41 °C, status ≥ moderate (2) | headroom < 0.70, temp < 39 °C, status ≤ light | 4 |
  | perf | headroom ≥ 0.95, temp ≥ 44 °C, status ≥ severe (3) | headroom < 0.80, temp < 42 °C, status ≤ moderate | 2 |

  Emergency, in every mode: status ≥ critical (4) or temp ≥ 47 °C jumps straight to step 4.
* **Push on every step change:** `{t:'heat', type:'heat', event:'step', from, step, reason, eff:{fps, kbps, res}}`. `reason` is something like `"headroom 0.88"`, `"temp 41.5"`, `"status moderate"` or `"cooled"`. The phone also logs `heat:` lines to the ICE/debug log.
* **`stats.heat`:**

  ```
  {mode, step, maxStep, state, stateName, headroom, tempC, eff:{fps, kbps, res}, reason}
  ```

  * `state` is the PowerManager status (0..6).
  * `stateName` is one of none, light, moderate, severe, critical, emergency, shutdown.
  * `eff` is what the encoder really uses after the step.
  * The old `stats.thermal` (the same number as `state`) and `stats.tempC` stay.
* This replaces the 1.5.x "auto throttle to 30 fps". The old `autoThrottle` = off now maps to `perf`, which still steps down for emergencies.

### 15.2 Root option `bypass`: bypass ("pass-through") charging

* **Listing.** `hello.caps.rootOpts` gains `{id:'bypass', label:'Bypass charging while plugged in', on}`.
* **Capability:** `hello.caps.bypass = {supported: true|false|null, method}`.
  * `supported` is `null` until the option has been tried.
  * `method` is the last method that worked, or `null`.
* **Request:** web → phone `{t:'root', id:'bypass', on}`.
* **Reply:** `{t:'root', type:'root', id:'bypass', on, ok, err?, method?, verified, currentMa?, plugged}`.
* **Methods tried in order:**
  1. `settings put system pass_through 1`. This is Samsung's "Pause USB Power Delivery" (Game Booster), used on S22 and later with One UI 5–8. It needs a ≥25 W PPS charger and battery ≥ 20%.
  2. Writing 1 to `/sys/class/power_supply/battery/pass_through`, if that node exists.
  3. Writing 0 to `/sys/class/power_supply/battery/hmt_ta_charge` (Samsung). The battery stops charging and the system runs from the charger.
  4. Writing 0 to `/sys/class/power_supply/battery/charging_enabled` or `battery_charging_enabled` (Qualcomm or generic), if present.

  `batt_slate_mode` and `input_suspend` are never used: they cut charger input completely, so the battery drains.
* **Verification.** About 8 s after each method, the phone reads the battery current (`BatteryManager.BATTERY_PROPERTY_CURRENT_NOW`) and status.
  * `verified:true` if the phone is plugged in and the battery current is under +100 mA, or the status is "not charging" or "full".
  * If not verified, that method is undone and the next is tried.
  * If none verifies, the reply is `ok:false, err` naming the reason, for example `"not plugged in"` or `"charger doesn't support pass-through (needs 25 W PPS)"`.
  * If the phone is not plugged in, `ok:true, verified:false, plugged:false`: the option is armed and re-verified when power connects.
* **Restore.** Everything the option changed is restored when it is turned off, when sharing stops, and when the battery drops to 15% or lower. The low-battery case sends `{t:'root', id:'bypass', on:false, ok:true, err:'battery low'}`.
* **Stats:** `stats.power = {plugged, charging, currentMa, bypass}`. `bypass` is one of `"off"`, `"on"` (verified) or `"armed"`.

### 15.3 Per-game profiles (single mechanism; the phone is the only source of truth)

The site keeps no separate copy of profiles. Its key-mapper layout lives inside the phone's profile as `keymap`.

* **Profile object** (stored per package, at most 64 profiles, newest kept):

  ```
  {pkg, label, game, updated /*epoch ms*/, auto /*bool, default true: apply on switch*/,
   quality: {preset, res, fps, bitrate, maxKbps, mode, touchSmooth}   // any subset
   perf?: bool, heat?: 'cool'|'balanced'|'perf',
   keymap?: <opaque JSON from the site, ≤ 48 KB serialized; phone never interprets it>}
  ```

* **Messages** (web → phone, then the reply):
  * `{t:'profiles', op:'list'}`
    * Reply: `{t:'profiles', type:'profiles', op:'list', fg, items:[{pkg, label, game, updated, auto, hasKeymap, quality, perf?, heat?}]}`.
    * The list omits keymap bodies.
  * `{t:'profiles', op:'get', pkg}`
    * Reply: `{…, op:'get', pkg, profile | null}`. The full profile includes `keymap`.
  * `{t:'profiles', op:'set', pkg, profile:{…}, replace?:false}`
    * The default is a merge: fields that are absent are untouched, and a field set to `null` deletes it.
    * `replace:true` overwrites the whole profile.
    * Reply: `{…, op:'set', pkg, ok, err?, profile}`.
    * If `pkg` is the current foreground app and `auto` is on, the profile is applied at once.
  * `{t:'profiles', op:'delete', pkg}`. `pkg:'*'` deletes all.
    * Reply: `{…, op:'delete', pkg, ok}`.
  * `{t:'profiles', op:'save', pkg?}`
    * Snapshots the current target quality, perf and heat into the profile. `pkg` defaults to the foreground app.
    * Reply: the same as `set`.
* **Phone-initiated change** (phone Settings, Forget): `{t:'profiles', type:'profiles', op:'changed', pkg | '*'}`. The site re-lists.
* **Auto-switch.** On every foreground change the phone sends `{t:'fg', type:'fg', pkg, label, game, profile:bool}` as in 1.5.0. Then:
  * **The new app has a profile with `auto` on:** the phone sends `{t:'profile', type:'profile', event:'applied', pkg, label, profile /*full, incl. keymap*/, skipped:[…]}`. If the profile's quality was used, it also sends `{t:'quality', type:'quality', applied, source:'profile', profile:pkg, w, h, rot}`. The site loads `profile.keymap` into its key mapper.
  * **Leaving a profiled app for one without a profile:** the phone restores the site's last base quality. It sends `{t:'profile', type:'profile', event:'cleared', pkg:<previous>}` and `{t:'quality', applied, source:'site', w, h, rot}`. The site restores its default layout.
* **Site lock (fixes the 1.6.x override bug).** A `quality` message with `auto:true` (the site's Auto choice) or `mode:'lowlat'` sets a site lock.
  * While the lock is on, profile `quality` is not applied on app switch. Perf, heat and keymap still apply, and `skipped:['quality']` is listed in the `applied` event.
  * A later `quality` without `auto:true` and without `mode:'lowlat'` clears the lock.
* **Remember rules** (unchanged from 1.6.2):
  * A `quality` message without `remember:false` and without the site lock is still remembered as the foreground app's profile `quality`.
  * Send `remember:false` when the change should not stick to the game.
  * Profiles can also be written explicitly with `profiles set/save`.
* **`quality` replies** carry `source:'site'|'profile'`. Heat steps never send `quality`: they are reported through `heat` events and `stats.heat.eff`.
* **Root `perf` toggles** while a profiled app is in front update that profile's `perf`. The same holds for `heat` mode changes, but only when that profile already has a `heat` field.

### 15.4 DeX key focus

* uinput keys go to Android's top focused display. When the desktop display is ready, when HID turns on, and on desktop clicks (at most every 3 s), the phone moves focus to the desktop display. It uses `IWindowManager.moveDisplayToTopIfAllowed` / `moveDisplayToTop`, then `IActivityTaskManager.setFocusedRootTask` on the top task there, and verifies via `mTopFocusedDisplayId`.
* If focus can't be verified, the uinput keyboard is re-created with port `remoteplay-kb` and associated with the desktop display's unique id (`addUniqueIdAssociation[ByPort]`). The association is removed when leaving desktop mode.
* The mouse stays on root inject to the desktop display. Each step is logged as `hid: dex focus …`.
* No protocol change.

### 15.5 Manual quality

* `{t:'quality', bitrate /*bps or kbps; values ≥ 100000 are bps*/, fps /*15..120*/, res /*0 native | 480 | 720 | 1080 | 1440 | short side px*/, maxKbps, preset, mode, touchSmooth}` is accepted as before (§10.4). Explicit fields override the preset.
* **Phone Settings → Stream** now exposes the same items, so they can be set without the site:
  * Preset;
  * Resolution: Native, 1440, 1080, 720, 540;
  * FPS: 30, 60, 90, 120;
  * Bitrate: 1–40 Mbps;
  * Touch smoothing: off, low or normal;
  * Thermal mode.
* The values set in phone Settings are the defaults for the next session. The site's `quality` messages still win during a session.

## Site 1.6.0 behavior (APK 1.7.0 contract above)

* **Settings panel** (toolbar gear / home screen), saved in `localStorage` key `rp.prefs`; defaults equal the 1.5.x behavior: theme (dark / light / auto), accent colour (six presets, or "Match phone" from `hello.caps.accent`), rebindable site shortcuts (Rotate, Blackout, Pop out, Sound, Mouse look; default Alt+R/B/P/M/`; conflicts are refused, `/` is reserved for help, Esc cancels, "Reset shortcuts"), look sensitivity, joystick dead zone and sensitivity, control opacity and size, auto-connect (reconnects the most recently used phone on load, off by default).
* **Cheat sheet:** `?` on the home screen or Alt+/ in a session lists the current shortcuts.
* **Quality:** `Manual` entry in the quality picker shows resolution / fps / bitrate sliders, sent as `res`, `fps` and `bitrate` (bps) without a preset (§15.5). Every `quality` carries `vw`/`vh`.
* **Game launcher:** shown only when `hello.caps.apps` and `caps.launch` are true. Sends `{t:'apps', icons:true}`, concatenates pages until `done`, highlights the app from `fg`, search box, tap sends `{t:'launch', pkg}`; a failed launch toasts `err`.
* **Heat (§15.1):** a Heat selector appears only with `caps.heat`; it sends `{t:'heat', mode}` and follows `heat` replies. A `heat` step event toasts. The badge shows phone temperature and heat step; the overlay shows power (`stats.power`: plugged in, bypass, mA) and the heat state with the effective fps / bitrate / resolution (`stats.heat.eff`).
* **Bypass charging (§15.2):** shown in Root options when listed in `caps.rootOpts`; sends `{t:'root', id:'bypass', on}`; an armed-but-unplugged reply explains itself.
* **Game profiles (§15.3):** the "Game profiles" panel appears only with `caps.profiles`. It lists (`op:list`), toggles Auto (merge `set` with only `auto`), edits quality and heat (`null` deletes a field), saves the current game (`op:save`), deletes with a confirm click, and re-lists on `op:changed`. The site keeps no copy: its key-mapper layout is stored as `keymap` inside the phone's profile ("Save the current key layout" / "Remove key layout"). On `{t:'profile', event:'applied'}` the site loads `profile.keymap`; on `event:'cleared'` it restores its previous layout. Editing a profile keeps a stored value (for example 8 Mbps) that the drop-down does not list.
* **Screenshot:** the toolbar button saves the current frame as a PNG.
* **Unchanged:** Auto sends `auto:true` + `remember:false`; low latency sends `remember:false`; APK 1.7.0 §15.3 treats those as the site lock.

## Mobile-web probe: what a real-time 3D browser game must get right (1 Jan 2027)

**Basis.** BCD = `@mdn/browser-compat-data` 8.1.14 (2026-12-17; current Safari/iOS 27.3, Chrome 159, Firefox 162); three r188. Measurements: Playwright 1.63.0, Chromium 159.0.8154.112 (Android Chrome's engine). No real phone tested; phone facts are from sources. Scripts/logs: `/tmp/claude-0/s/013401068844/scratchpad/recon/mobile-web/` (`e1-touch.cjs`, `e2b-rawcdp.cjs`, `e3-freeze-sensor.cjs`).

**Measured**
- M1 Emulated touch (`isMobile,hasTouch`; CDP `Input.dispatchTouchEvent`): default CSS → `pointercancel` after 2 moves, page scrolled; `touch-action:none` → two fingers, distinct pointerIds, 12/12 moves each.
- M2 `navigator.userActivation.isActive` is false in touch `pointerdown`/`touchstart`, true in `pointerup`/`touchend`/`click`. From `pointerdown`: `requestFullscreen()` → TypeError "Permissions check failed", `AudioContext.resume()` never resolved. From `pointerup`/`click`: both worked, plus `screen.orientation.lock('landscape')`.
- M3 `document`-level `touchstart` without `{passive:false}`: `preventDefault()` ignored; on an element it works and suppresses `click`.
- M4 Background tab (desktop, headed), 400 s: rAF 60→0 Hz; main `setInterval(16)` 62.5→1.0 Hz, then 0 ticks per 20 s after 300 s despite a live WebSocket [35]; Worker timer 62.5 Hz and WebSocket receive 20/20 Hz throughout.
- M5 `Page.setWebLifecycleState` frozen (250 ms–6 s): no callbacks; WebSocket closed (1006) on every resume.
- M6 Fresh profile: motion sensors "granted" by default; `DeviceOrientationEvent.requestPermission()` exists → "granted"; `wakeLock.request()` needs no gesture; `navigator.share` undefined on Linux.

**Checklist (priority order)**
1. No phone tab as race authority. iOS reportedly fires WebSocket `onclose` on lock/minimise [1]; Android Chrome freezes background pages after 5 min [2]; desktop Energy Saver freezes hidden CPU-heavy tabs unless WebRTC is open [3]; M4/M5. Put authority on the relay or build host migration; browser-side sim in a Worker; on `visibilitychange`/`close` reconnect with a session token and resync.
2. Fixed-timestep sim (accumulator, clamp frame ≤0.25 s, interpolate) [4]: rAF follows refresh rate, 60–144 Hz [5]; iOS Low Power Mode caps 30 fps [6]; ProMotion iPhones reportedly 60 by default [7].
3. `WebGLRenderer` (WebGL2, iOS 15+). r188 manual: WebGPURenderer "still in an experimental state" [8]. WebGPU: iOS 26+, Chrome Android 121+ (Android 12+, Qualcomm/ARM), not Firefox Android [BCD][9].
4. Audio unlock, fullscreen, orientation lock, motion permission, share, clipboard: call from `click`/`pointerup`, never `pointerdown`/`touchstart` [10], M2.
5. `<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">`; root `position:fixed;inset:0;height:100dvh`; HUD `padding-left:max(12px,env(safe-area-inset-left))` (landscape notch is on a side) [11]. iOS ignores `user-scalable=no` [12].
6. `html,body{overscroll-behavior:none}` `#game{touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}` (unprefixed `user-select` only from Safari 27.3 [BCD]); non-passive `touchstart`/`gesturestart` `preventDefault` [13] (HUD buttons then need pointer handlers, M3). Pointer events: per-`pointerId` state, `setPointerCapture`, `pointercancel` = release [14]. No 300 ms delay with `width=device-width` [15].
7. System edge gestures cannot be blocked; iOS back-swipe only partly (`preventDefault` on touches starting <20 px from an edge, iOS 13.4+) [16]. Keep controls ≥24 px from side edges and off bottom-centre.
8. Android: `requestFullscreen({navigationUI:'hide'})` then `screen.orientation.lock('landscape')` [17]. iPhone has neither; iPad fullscreen shows a forced exit button and exits on swipe-down [BCD]. Use a `@media (orientation:portrait)` rotate overlay (rotation-locked iPhones cannot comply — say so). Race landscape-only; join/lobby must work in portrait.
9. Budget: cap DPR ≤2 and total pixels (3× = 9× pixels); drop resolution when frame time rises (phones have no thermal API) [18][19]; ≤100–200 draw calls [20]; blob shadows, no shadow maps [21]; bloom off or half-res [20]; KTX2/Basis textures; on `webglcontextlost` overlay + reload/rejoin [19]. Triangle budget unverified: read `renderer.info`.
10. iOS silent switch mutes Web Audio unless `navigator.audioSession.type='playback'` (iOS 17+) [22]; after backgrounding state is `interrupted` → `resume()` on `visibilitychange` and next tap [23].
11. `navigator.wakeLock.request('screen')`; re-request on `visibilitychange`; ignore rejection [24]. iOS Safari 16.4+, Home Screen apps 18.4+ [BCD].
12. Tilt (optional, HTTPS): in a tap call `DeviceOrientationEvent.requestPermission()` if present (iOS; Chrome 151/152+, default Allow, Ask planned) [25][26]. Axes stay portrait-relative, gamma gimbal-locks at ±90° [27]: derive roll from gravity, rotate by `screen.orientation.angle`, auto-detect sign.
13. `navigator.share` (HTTPS, gesture) → `clipboard.writeText` → selectable text; share is absent on desktop Firefox, Linux Chrome (M6), Android WebView [BCD]. Static `<head>` `og:title`, `og:description`, `og:url`, `og:image` (absolute, ≥900 px wide, <600 KB, ≤4:1) within the first 300 KB of a <1 MB page; crawlers run no JS [28][29].
14. In-app webviews (Instagram, TikTok [30]) expose WebGL2, WebSocket, RTCDataChannel, Web Audio [BCD]; no fullscreen in WKWebView, nor in Android WebView unless the app implements `onShowCustomView` [31]; no orientation lock. Show "open in browser". Per-app behaviour untested.
15. Gamepad: everywhere incl. iOS 10.3+; appears after a button press; poll `getGamepads()` per frame [32]. Keyboard: `event.code` [33]; BCD reports `code` empty on Android → fall back to `key`.
16. iOS Home Screen: `display:standalone` only (no `fullscreen`/`minimal-ui`), manifest `orientation` ignored [BCD]; iOS 26+ opens any added site as a web app [36]; ship `apple-mobile-web-app-status-bar-style=black-translucent` from day one — open bug reports wrong 100vh until reinstall otherwise [34].

**Not possible → fallback**
- iPhone fullscreen / hiding Safari UI → dvh + safe-area layout; optional Add to Home Screen.
- iOS orientation lock → rotate overlay.
- Blocking system gestures → inset controls, instant rejoin.
- Phone-hosted race surviving lock → server authority.
- Silent-switch or thermal detection, 120 Hz on iOS → sound toggle, adaptive resolution, fixed timestep.
- iOS vibration → none. Per-room link previews on static hosting → one generic preview.

**Failures / unverified**
- Playwright pages never become hidden (forced focus emulation, `--disable-background-timer-throttling`). M4–M6 needed `xvfb-run -a`, `chromium.executablePath()` spawned headed with `--remote-debugging-port=0`, raw CDP.
- `page.evaluate` grants user activation; headless contexts reject wake lock/clipboard (artefacts).
- Unverified: iOS memory ceiling, Safari 27 120 Hz default, iOS gravity-sign inversion, WhatsApp in-app browser (reported in development, Oct 2026).
- Memory: none used. All probe processes stopped.

**Sources**
- [BCD] https://github.com/mdn/browser-compat-data
- [1] https://bugs.webkit.org/show_bug.cgi?id=247943
- [2] https://groups.google.com/a/chromium.org/g/blink-dev/c/NKtuFxLsKgo
- [3] https://developer.chrome.com/blog/freezing-on-energy-saver
- [4] https://gafferongames.com/post/fix_your_timestep/
- [5] https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame
- [6] https://bugs.webkit.org/show_bug.cgi?id=168837
- [7] https://bugs.webkit.org/show_bug.cgi?id=173434
- [8] https://threejs.org/manual/#en/webgpurenderer
- [9] https://web.dev/blog/webgpu-supported-major-browsers
- [10] https://html.spec.whatwg.org/multipage/interaction.html#activation-triggering-input-event
- [11] https://webkit.org/blog/7929/designing-websites-for-iphone-x/
- [12] https://developer.apple.com/library/archive/releasenotes/General/WhatsNewInSafari/Articles/Safari_10_0.html
- [13] https://developer.mozilla.org/en-US/docs/Web/API/EventTarget/addEventListener
- [14] https://developer.mozilla.org/en-US/docs/Web/API/Element/pointercancel_event
- [15] https://webkit.org/blog/5610/more-responsive-tapping-on-ios/
- [16] https://pqina.nl/blog/blocking-navigation-gestures-on-ios-13-4
- [17] https://developer.mozilla.org/en-US/docs/Web/API/ScreenOrientation/lock
- [18] https://threejs.org/manual/#en/responsive
- [19] https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices
- [20] https://developer.playcanvas.com/user-manual/optimization/guidelines/
- [21] https://threejs.org/manual/#en/shadows
- [22] https://bugs.webkit.org/show_bug.cgi?id=237322
- [23] https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/state
- [24] https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API
- [25] https://developer.mozilla.org/en-US/docs/Web/API/DeviceOrientationEvent/requestPermission_static
- [26] https://groups.google.com/a/chromium.org/g/blink-dev/c/ckd2rFmT3PA
- [27] https://www.w3.org/TR/orientation-event/
- [28] https://developer.apple.com/documentation/technotes/tn3156-create-rich-previews-for-messages
- [29] https://developers.facebook.com/documentation/business-messaging/whatsapp/link-previews/
- [30] https://assets.publishing.service.gov.uk/media/668807ac7541f54efe51ba6c/WP4_-_In-app_browsing_within_the_iOS_and_Android_mobile_ecosystems.pdf
- [31] https://developer.android.com/reference/android/webkit/WebChromeClient
- [32] https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API/Using_the_Gamepad_API
- [33] https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent/code
- [34] https://bugs.webkit.org/show_bug.cgi?id=316008
- [35] https://developer.chrome.com/blog/timer-throttling-in-chrome-88
- [36] https://webkit.org/blog/17333/webkit-features-in-safari-26-0/
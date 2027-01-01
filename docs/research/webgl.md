**Verdict: yes.** Headless Chromium here renders Three.js through software WebGL2, correctly and repeatably, but on one CPU core. Playwright 1.63.0, Chromium 159.0.8154.112 (`browser.version()`), three 0.188.0, Node 22.24.0; 4 cores, no GPU. Other probes used 0.3–1 core meanwhile.

**Launch variants** (1280x720, DSF 1, `antialias: true`, fps over 5 s; light = 300 box meshes, heavy = 5000 instances + 200x200 ground):

| Launch | Light | Heavy |
|---|---|---|
| (a) `chromium.launch()` | 39–47 | 10–12 |
| (b) `--use-angle=swiftshader` | 39–47 | 10 |
| (c) `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader` | 38–46 | 11 |
| (d) `--enable-gpu --ignore-gpu-blocklist` | 38–48 | 11 |
| env `CHROMIUM_WEBGL_RENDERER=lavapipe-patched CHROMIUM_LAVAPIPE_THREADS=auto` | 51–54 | 19 |
| (b) + env `CHROMIUM_KEEP_GL_SWITCHES=1` | 46–50 | 13–17 |
| `--enable-unsafe-webgpu --enable-features=Vulkan --use-angle=swiftshader --use-vulkan=swiftshader` | 60 | 15–22 |

Every variant created a WebGL2 context. Renderer: `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`; with lavapipe, `ANGLE (Mesa, Vulkan 1.4.354 (llvmpipe (LLVM 20.1.2 256 bits) (0x00000000)), llvmpipe)`. `MAX_TEXTURE_SIZE` is 8192 (lavapipe 16384), with 4x MSAA.

- (b) and (c) are the default launch: the container's Chromium wrapper script deletes `--use-angle=swiftshader*` and `--use-gl=angle` (seen in `/proc/<pid>/cmdline`). (d) still gets SwiftShader.
- The last two rows are not recommended: WebGL fences show the page running 19–27 frames (0.4–2.6 s) ahead of the GPU, and screenshots take up to 5 s. Default and lavapipe stay within one frame.

**Recommended:** `chromium.launch()` with no args, and contexts with `deviceScaleFactor: 1`. For one or two clients, also set `CHROMIUM_WEBGL_RENDERER=lavapipe-patched CHROMIUM_LAVAPIPE_THREADS=auto` in the environment (or `launch({ env: { ...process.env, … } })`): 1.1–2.3x faster, at 2.4–3.1 cores per browser instead of 1.

**WebGPU:** `navigator.gpu` exists but `requestAdapter()` returns null. Only the four-flag row yields an adapter (SwiftShader); three's `WebGPURenderer` then runs at 7 fps. On the default launch it falls back to WebGL2 at 18.5 fps, against 46 for `WebGLRenderer`. Use `WebGLRenderer`.

**Expected fps, default launch:**
- Light: 39–48; 50–60 with `antialias: false`; 60 at 640x360.
- Heavy: 10–12. Without AA: 15–18, 30 at 640x360, 51 at 320x180. Lavapipe: 19, or 36 without AA.
- 2048 px soft shadows: light 18, heavy 6.
- Pixel ratio 3 in a phone context: light 11–14, heavy 5.

**Screenshots I looked at** (default and lavapipe, both scenes, four phone contexts) show lit coloured boxes, fog and HUD text.

**Mobile** (`devices['iPhone 14']`, `devices['Pixel 7']` and their landscape forms, DSF forced to 1): WebGL2 renders, light scene 60 fps.
- `page.touchscreen.tap` delivers trusted `pointerdown`, `touchstart`, `pointerup`, `touchend`, `mousedown`, `mouseup`, `click`.
- Multi-touch works via `context.newCDPSession(page)` and `Input.dispatchTouchEvent`: `touchStart` with points `id: 1` and `id: 2` gives two touches with separate identifiers and pointerIds; `touchEnd` with one point lifts that finger, `touchEnd []` the rest.
- `page.keyboard.down/up` delivers `keydown`/`keyup` with the right `code`, without auto-repeat.
- iPhone landscape reports `screen.orientation.type` as `portrait-primary`.

**Audio:** a context created at load is `suspended`. `resume()` reaches `running` from any handler of `mouse.click` or a key press. After `touchscreen.tap` it works only from `pointerup`, `touchend` or `click`; from `touchstart` or `pointerdown` it stays suspended. `page.evaluate` itself grants user activation, so a test must unlock audio with real input.

**rAF:** capped at 60 Hz; `--disable-frame-rate-limit --disable-gpu-vsync` does not lift the cap. Pages in two contexts both keep 60 Hz and report `visible`. With `channel: 'chromium'`, a second tab in the same context drops the first to 1.2 fps.

**Caveats for test design:**
1. Never assert frame rate. Use a fixed-timestep simulation fed by elapsed time, with a generous catch-up limit: frames arrive at 10–45 Hz.
2. Drawing a frame blocks the page's main thread. In the heavy scene `setInterval(16)` fired at 8 Hz, `page.evaluate` took 94 ms and `keyboard.press` 176 ms.
3. Keep test rendering cheap: small viewport, no AA (`CHROMIUM_NO_ANTIALIASING=1` forces it), pixel ratio 1, no shadows. With rendering skipped, rAF holds 60 Hz and `evaluate` takes 1 ms, so a skip-render switch is worth having.
4. Pages of one browser share one GPU thread: two get 22 fps each (light), four get 10. One `chromium.launch()` per player gives 32–35 each for two, 21–31 for four.
5. A frozen frame gives byte-identical PNGs across three launches, so exact pixel baselines work per renderer (SwiftShader and lavapipe differ in 3.3% of pixels). `page.screenshot()` takes 150–760 ms and shows a frame up to 6 frames after the call, so pause the game first.
6. `page.clock.pauseAt` freezes rAF and timers; `runFor(5000)` fired 313 rAF callbacks but took 10.3 s with rendering on.
7. Every WebGL page logs the warning `GPU stall due to ReadPixels`.
8. `navigator.clipboard.writeText` rejects unless the context has `permissions: ['clipboard-read', 'clipboard-write']`.

Scripts and results are in `/tmp/claude-0/s/013401068844/scratchpad/recon/webgl/`. Every browser and server I started has exited. Nothing here came from memory.
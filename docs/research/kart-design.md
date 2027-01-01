## Kart feel and core systems: starting numbers

`[sim]` = measured in my 60 Hz harness with exactly these constants (Node 22.24, one 1026 m × 16 m test loop); `[STK]` = read from SuperTuxKart master files; `[MK]` = MarioWiki datamined tables, reference only; untagged = unverified starting guess. Units: metres, seconds.

### 1 Handling
Kinematic, no physics engine: steering sets the yaw rate of heading ψ; velocity direction θ relaxes toward ψ, and that lag is the slide. The kart is glued to the baked track surface, so banking needs no gravity. Fixed 60 Hz step, render interpolation.

| Parameter | Starting value |
|---|---|
| Speed | vmax 30; a = min(20, 0.8·(cap − v)), cap = vmax × boost or off-road multiplier; brake 32 → 90% of vmax in 2.9 s `[sim]` |
| Steer | input ramp 0.2 s; yaw limit L = min(v/3.5, 1.9·(1 − 0.25·min(1, v/vmax))) rad/s → radius 21 m at vmax |
| Grip | θ += (ψ − θ)(1 − e^(−10·dt)), 3.5 instead of 10 while drifting; scrub −0.10·slip·v |
| Off-road | cap ×0.55; boosts ignore it |
| Wall | speed ×(1 − 0.5·sin angle), bounce 0.3 → keeps 95/78/48/15% at 5/20/45/90° `[sim]` |
| Bump | 6 m/s shove split by mass 0.8/1/1.25 (light/medium/heavy) |
| Air | g 22 rising, 33 falling; 40% steering; 15° ramp = 0.64 s, 18.6 m `[sim]` |

### 2 Drift
Drift button while steering above 50% vmax: 0.2 s hop, direction locks, steering (s: −1 outward, 1 inward) only widens or tightens the arc. Release fires the boost.

| Parameter | Starting value |
|---|---|
| Arc | yaw = L·(0.8 + 0.5·s) → radius 70/26/16 m at s = −1/0/1 `[sim]` |
| Charge | 0.45 per second at s ≤ 0, rising to 1.0 at s ≥ 0.4 |
| Tiers | charge 0.7/1.5/2.6 → ×1.25 for 0.7/1.4/2.3 s = +9/+15/+22 m `[sim]` |
| Reference | `[MK]` 0.7–0.9/1.4–1.9/2.2–2.9 s → ×1.08–1.15 for 0.4–0.7/1.4–1.8/2.3–3.0 s |
| Assists | auto-accelerate; smart-steer pulls back from edges and disables tier 3; auto-drift at 40% charge rate |

`[sim]` Drifting every corner cut the lap 4%. Thresholds 1.0/2.0/3.2 failed: a 90° corner lasts about 1 s.

### 3 Other boosts
Highest multiplier wins; timers run independently. While boosting a = min(45, 4·(cap − v)); afterwards the excess decays 1.2/s.

| Boost | Starting value |
|---|---|
| Start | accelerate or drift button ≤0.15 s after GO → ×1.25 for 0.5 s (+18 m `[sim]`); ≤0.35 s → 0.25 s (+8 m); early → 1 s stall `[STK]` |
| Slipstream | 3–14 m behind, ±12°, for 1.2 s → ×1.12 for 2 s (+9 m `[sim]`) |
| Pad / item | ×1.35 for 1.0 / 1.6 s (+17 / +23 m `[sim]`) |
| Trick | drift press ≤0.25 s after a ramp → ×1.25 for 0.7 s on landing |

### 4 Items
Roll by position at pickup. One slot, 1.5 s roulette, boxes respawn in 1.5 s (`[STK]` 2.0). Percent by position:

| Pos | Forward shot | Homing | Hazard | Boost | Boost×3 | Shield | EMP | Leader strike | Invincible |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 25 | 0 | 40 | 5 | 0 | 30 | 0 | 0 | 0 |
| 2 | 25 | 15 | 25 | 15 | 0 | 20 | 0 | 0 | 0 |
| 3 | 20 | 25 | 15 | 20 | 5 | 15 | 0 | 0 | 0 |
| 4 | 15 | 25 | 10 | 22 | 10 | 10 | 5 | 3 | 0 |
| 5 | 10 | 20 | 5 | 20 | 17 | 10 | 8 | 5 | 5 |
| 6 | 5 | 15 | 5 | 15 | 25 | 5 | 12 | 6 | 12 |
| 7 | 0 | 10 | 0 | 10 | 35 | 5 | 12 | 6 | 22 |
| 8 | 0 | 5 | 0 | 5 | 40 | 0 | 10 | 5 | 35 |

Light hit: 1.0 s at 30% speed (−53 m `[sim]`); heavy: 1.5 s stopped (−83 m); then 2 s invulnerable. Invincible: ×1.45 for 5 s (+75 m `[sim]`). Leader strike: one alive, 30 s cooldown, 2 s warning; shield or trailing hazard blocks homing. Unfair means no warning, no counter, chain stuns, or hits you dodged on your own screen.

### 5 AI
Same kart model and inputs as players: pure pursuit on a baked racing line, plus a baked speed profile with a backward braking pass (Game AI Pro).

| Parameter | Starting value |
|---|---|
| Lookahead | 5 m + 0.25–0.45 s × v; 0.15 and 0.6 hit walls `[sim]` |
| Corner speed | 1.9·R/(1 + R/63); drifting 2.47·R/(1 + R/49) `[sim]` |
| Drift | where line radius < 60 m; at < 90 m, 97 wall hits in 3 laps `[sim]` |
| Difficulty | speed ×0.85/0.92/0.98 → laps 37.8/35.7/33.6 s `[sim]` |
| Rubber band | ±0.04 across a 30→120 m gap; off for the first 10 s |
| Passing, mistakes | offset the line ±2.5 m; −5% for 5 s about every 100 s |
| Items | fire under 25 m; drop hazard if follower under 8 m `[STK]` |
| Stuck | under 2 m/s for 2 s → respawn `[STK]` |

### 6 Track
Closed centripetal Catmull-Rom through {position, width, bank} points (three.js `CatmullRomCurve3(points, true, 'centripetal')`), baked at 1 m steps with right = tangent × world up, rolled by bank. Road mesh, rails and collision (|lateral| ≤ width/2 − 1.1) all come from the bake. `[sim]` The spline stayed within 0.46 m of the designed arcs, but minimum radius came out 13.6 m against 16 m: take AI speeds from the baked curvature.

| Parameter | Starting value |
|---|---|
| Progress | lap × length + s; 8 ordered checkpoints; wrong way = direction · tangent < −0.5 for 1 s `[STK]` |
| Locate | search ±10 samples around the kart's last index (survives crossovers) |
| Respawn | 6 m outside or 4 s airborne → last checkpoint; a 2 s stop costs 98 m `[sim]` |
| Size | lap 900–1300 m (1026 m = 32–36 s `[sim]`); width 14–18 m; first corner ≥150 m |
| Corners | radius > 21 m is flat out, 16–21 m needs a drift, < 16 m needs braking `[sim]`; ≥5 drift corners per lap |
| Memorable | one set piece; one boost-only shortcut (15 m of off-road costs 0.72 s `[sim]`) |

### 7 Camera and juice
Unsourced practice.

| Element | Starting value |
|---|---|
| Camera | 6.5 m back, 2.6 m up, 0.12 s lag, follows velocity; field of view 70→82° on boost |
| Shake | trauma², decay 1.5/s; hit +0.6, wall +0.3 |
| Kart | lean 12° `[STK]`; body yaw = slip angle; thruster colour per drift tier |
| Audio | engine pitch 0.8 + 0.7·v/vmax; final-lap tempo ×1.12 |

### 8 Netcode
Owner-authoritative karts; host runs AI. Extrapolate remote karts to the synced present along a constant-turn arc (snapshot carries yaw rate), blend error at 10/s, snap above 5 m. `[sim]` position error against the true present on a simulated link (0–20 ms jitter, 2% loss), 20 Hz:

| One-way latency | 50 ms | 100 ms | 150 ms |
|---|---|---|---|
| Interpolation, 120 ms buffer: mean lag | 5.5 m | 7.0 m | 8.5 m |
| Straight-line extrapolation: 95th percentile | 0.60 m | 1.11 m | 1.75 m |
| Arc extrapolation: 95th percentile | 0.22 m | 0.37 m | 0.53 m |

Send rate barely matters (arc at 100 ms: 0.46 m at 10 Hz, 0.34 m at 30 Hz), so send 15 Hz. Extrapolating in track coordinates was no better than straight-line. With 600 ms stalls, a 0.25 s extrapolation cap gave 10.8 m and a 1 s cap 0.93 m, so cap at 1 s.

| Concern | Rule |
|---|---|
| Budget | ~24-byte snapshot; 8 humans: 120 messages/s in, 840 out, about 3 kB/s down per client |
| Clock | lowest round trip of 8 pings; 10 ms error = 0.3 m; host sets the start time ≥4 s ahead |
| Pickups | owner claims; host rolls during the roulette |
| Hits | the victim's client decides (host for AI) |
| Leave | silent 3 s → AI takes the kart; host gone → lowest id resumes AI |
| Late join | spectate, then replace an AI |

### 9 Why amateur kart games feel bad
Physics-engine wheels → kinematic model. Dead-stop walls → angle-scaled scrub. No sense of speed → field-of-view kick, lagging camera, roadside props. Counter-steer drifting → button drift. Cheating AI → skill band plus mistakes. Stun-locks → warnings, counters, invulnerability. Variable timestep → fixed 60 Hz. Laggy remote karts → arc extrapolation.

### Gaps
Not found: roulette, slipstream and boost-item numbers of commercial games. Victim-side hit decisions in Mario Kart rest on player reports only. Valve's networking wiki returned 403.

Harness: `node /tmp/claude-0/s/013401068844/scratchpad/recon/kart-design/scripts/exp.cjs`; results in `/tmp/claude-0/s/013401068844/scratchpad/recon/kart-design/run_final.txt`. No processes left running. WebFetch cached one PDF outside my folder: `/root/.claude/projects/-home-user/81811dc6-1dfb-5732-888a-3eadc0d1fd33/tool-results/webfetch-1798762576675-bi6opl.pdf`.

### Sources
- https://github.com/supertuxkart/stk-code (data/kart_characteristics.xml, powerup.xml, stk_config.xml; skidding_ai.cpp, linear_world.cpp)
- https://www.mariowiki.com/Mario_Kart_8_Deluxe_in-game_statistics
- https://www.mariowiki.com/Mario_Kart_Wii_item_probability_distributions
- https://www.gameaipro.com (chapters 38, 39, 42)
- https://gafferongames.com/post/snapshot_interpolation/
- https://www.gabrielgambetta.com/entity-interpolation.html
- https://github.com/mrdoob/three.js (src/extras/curves/CatmullRomCurve3.js)
- https://www.gamedeveloper.com/design/the-design-origins-of-drifting-in-i-mario-kart-i-
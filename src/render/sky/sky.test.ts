import { describe, expect, it } from 'vitest';
import { Vector2, Vector3, type Group, type Mesh, type Points, type ShaderMaterial, type WebGLCubeRenderTarget } from 'three';
import { CUBE_FACES, seedOffset, type SkyRenderer } from './bake';
import {
  ALL_SKY_PARTS,
  cyclePhase,
  LIGHTNING_PEAK,
  lightningAt,
  lightningEnvelope,
  pointScale,
  shootingStarAt,
  SHOOTING_SLOT,
  SKY_HORIZON,
  SKY_ORDER,
  SKY_TIERS,
  skyCost,
  skyParts,
  TIME_WRAP,
  wrapTime,
  type Lightning,
  type ShootingStar,
  type SkyTheme,
} from './config';
import { bakeFragment, direction, lin, SKY_ART } from './glsl';
import { createThemeSky } from './index';
import { FLARE_GHOSTS } from './layers';
import { makeNoiseData, NOISE_SIZE, noiseUsers } from './noise';
import { hash2, makeRandom } from './random';
import { HERO_FRACTION, makeStars } from './stars';

const THEMES: readonly SkyTheme[] = ['megacity', 'orbital', 'alien', 'menu'];
const QUALITIES = ['low', 'medium', 'high'] as const;

/** A renderer that records what the sky asks of it; no GPU needed. */
function fakeRenderer(height = 540) {
  const log = { renders: 0, faces: [] as number[], targets: [] as WebGLCubeRenderTarget[], restored: 0, disposed: 0 };
  let current: unknown = null;
  const renderer = {
    getRenderTarget: () => current,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget: (target: unknown, face?: number) => {
      current = target;
      if (target === null) log.restored++;
      else {
        log.faces.push(face ?? -1);
        const t = target as WebGLCubeRenderTarget;
        if (!log.targets.includes(t)) {
          log.targets.push(t);
          t.addEventListener('dispose', () => log.disposed++);
        }
      }
    },
    render: () => {
      log.renders++;
    },
    getDrawingBufferSize: (v: Vector2) => v.set(Math.round((height * 16) / 9), height),
    readRenderTargetPixels: () => {},
  } as unknown as SkyRenderer;
  return { renderer, log };
}

describe('tiers', () => {
  it('get cheaper from high to low in every respect', () => {
    const { low, medium, high } = SKY_TIERS;
    expect(low.faceSize).toBeLessThan(medium.faceSize);
    expect(medium.faceSize).toBeLessThan(high.faceSize);
    for (const theme of THEMES) {
      expect(low.stars[theme]).toBeLessThan(medium.stars[theme]);
      expect(medium.stars[theme]).toBeLessThan(high.stars[theme]);
    }
    expect(low.auroraCurtains).toBeLessThan(high.auroraCurtains);
    expect(low.cloudTaps).toBe(1);
    expect(low.spores).toBeLessThan(high.spores);
    expect(low.spikes).toBe(false);
  });

  it('never add a full-screen pass and stay within a handful of draw calls', () => {
    for (const theme of THEMES) {
      for (const quality of QUALITIES) {
        const cost = skyCost(theme, quality);
        expect(cost.fullScreenPasses).toBe(0);
        expect(cost.drawCalls).toBeLessThanOrEqual(4);
        expect(cost.bakeBytes).toBe(6 * SKY_TIERS[quality].faceSize ** 2 * 4);
      }
      expect(skyCost(theme, 'low').domeTaps).toBeLessThanOrEqual(4);
      expect(skyCost(theme, 'low').domeTaps).toBeLessThanOrEqual(skyCost(theme, 'high').domeTaps);
      expect(skyCost(theme, 'low').points).toBeLessThan(skyCost(theme, 'high').points);
    }
    // the cheapest megacity and orbital domes: the cube map and at most one more lookup
    expect(skyCost('megacity', 'low').domeTaps).toBe(2);
    expect(skyCost('orbital', 'low').domeTaps).toBe(1);
    expect(skyCost('orbital', 'high', true).drawCalls).toBe(3);
  });
});

describe('time', () => {
  it('wraps, and whole cycles make the wrap seamless', () => {
    expect(wrapTime(TIME_WRAP + 2.5)).toBeCloseTo(2.5, 9);
    expect(wrapTime(-1)).toBeCloseTo(TIME_WRAP - 1, 9);
    for (const cycles of [1, 2, -3, 5, 90]) {
      const before = cyclePhase(TIME_WRAP - 1e-6, cycles);
      const after = cyclePhase(TIME_WRAP + 1e-6, cycles);
      const gap = Math.abs(before - after);
      expect(Math.min(gap, 1 - gap)).toBeLessThan(1e-5);
      expect(cyclePhase(123.4, cycles)).toBeGreaterThanOrEqual(0);
      expect(cyclePhase(123.4, cycles)).toBeLessThan(1);
    }
  });

  it('sizes points for the drawing buffer', () => {
    expect(pointScale(540)).toBe(1);
    expect(pointScale(1080)).toBe(2);
    expect(pointScale(100)).toBe(0.5);
    expect(pointScale(10000)).toBe(4);
  });
});

describe('lightning', () => {
  it('is a soft pulse that starts and ends at nothing', () => {
    expect(lightningEnvelope(0)).toBe(0);
    expect(lightningEnvelope(0.9)).toBe(0);
    expect(lightningEnvelope(0.1)).toBeCloseTo(1, 5);
    // no jump of more than a fifth of the peak in one 60 Hz frame: a glow, not a strobe
    let previous = 0;
    for (let t = 0; t <= 1; t += 1 / 60) {
      const v = lightningEnvelope(t);
      expect(Math.abs(v - previous)).toBeLessThan(0.2);
      expect(v).toBeLessThanOrEqual(1);
      previous = v;
    }
  });

  it('is the same for the same seed, stays under the bloom threshold and is mostly quiet', () => {
    const a: Lightning = { intensity: 0, azimuth: 0, height: 0 };
    const b: Lightning = { intensity: 0, azimuth: 0, height: 0 };
    let lit = 0;
    let differs = false;
    const steps = 6000;
    for (let i = 0; i < steps; i++) {
      const t = i * 0.05;
      lightningAt(t, 42, a);
      lightningAt(t, 42, b);
      expect(a).toEqual(b);
      expect(a.intensity).toBeLessThanOrEqual(LIGHTNING_PEAK);
      expect(a.height).toBeGreaterThan(0);
      if (a.intensity > 0.01) lit++;
      lightningAt(t, 43, b);
      if (Math.abs(a.intensity - b.intensity) > 0.05) differs = true;
    }
    expect(lit).toBeGreaterThan(0);
    expect(lit / steps).toBeLessThan(0.15);
    expect(differs).toBe(true);
  });
});

describe('shooting stars', () => {
  it('fly along a great circle from a repeatable start', () => {
    const s: ShootingStar = { active: false, progress: 0, from: [0, 0, 0], along: [0, 0, 0] };
    let seen = 0;
    for (let t = 0; t < SHOOTING_SLOT * 40; t += 0.05) {
      shootingStarAt(t, 7, s);
      if (!s.active) continue;
      seen++;
      expect(Math.hypot(...s.from)).toBeCloseTo(1, 6);
      expect(Math.hypot(...s.along)).toBeCloseTo(1, 6);
      expect(s.from[0] * s.along[0] + s.from[1] * s.along[1] + s.from[2] * s.along[2]).toBeCloseTo(0, 6);
      expect(s.progress).toBeGreaterThan(0);
      expect(s.progress).toBeLessThan(1);
    }
    expect(seen).toBeGreaterThan(20);
  });
});

describe('random', () => {
  it('repeats for a seed and differs between seeds', () => {
    const a = makeRandom(5);
    const b = makeRandom(5);
    const c = makeRandom(6);
    const xs = Array.from({ length: 50 }, () => a());
    expect(Array.from({ length: 50 }, () => b())).toEqual(xs);
    expect(Array.from({ length: 50 }, () => c())).not.toEqual(xs);
    for (const x of xs) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
    expect(hash2(3, 4)).toBe(hash2(3, 4));
    expect(hash2(3, 4)).not.toBe(hash2(4, 3));
    expect(seedOffset(9)).toEqual(seedOffset(9));
    expect(seedOffset(9)).not.toEqual(seedOffset(10));
  });
});

describe('noise texture', () => {
  it('tiles and uses the full range in every channel', () => {
    const data = makeNoiseData();
    expect(data.length).toBe(NOISE_SIZE * NOISE_SIZE * 4);
    for (let c = 0; c < 4; c++) {
      let lo = 255;
      let hi = 0;
      let seam = 0;
      let inner = 0;
      for (let y = 0; y < NOISE_SIZE; y++) {
        for (let x = 0; x < NOISE_SIZE; x++) {
          const v = data[(y * NOISE_SIZE + x) * 4 + c]!;
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
        // the step across the wrap is like any other step between neighbours
        seam += Math.abs(data[(y * NOISE_SIZE + NOISE_SIZE - 1) * 4 + c]! - data[y * NOISE_SIZE * 4 + c]!);
        inner += Math.abs(data[(y * NOISE_SIZE + 60) * 4 + c]! - data[(y * NOISE_SIZE + 61) * 4 + c]!);
      }
      expect(lo).toBe(0);
      expect(hi).toBe(255);
      expect(seam).toBeLessThan(inner * 3 + NOISE_SIZE * 2);
    }
  });
});

describe('stars', () => {
  it('are deterministic unit directions, and only a few are brighter than the bloom threshold', () => {
    for (const theme of THEMES) {
      const a = makeStars(theme, 800, 11);
      const b = makeStars(theme, 800, 11);
      expect(a.positions).toEqual(b.positions);
      expect(a.colors).toEqual(b.colors);
      expect(makeStars(theme, 800, 12).positions).not.toEqual(a.positions);
      let bright = 0;
      for (let i = 0; i < 800; i++) {
        const [x, y, z] = [a.positions[i * 3]!, a.positions[i * 3 + 1]!, a.positions[i * 3 + 2]!];
        expect(Math.hypot(x, y, z)).toBeCloseTo(1, 5);
        if (Math.max(a.colors[i * 3]!, a.colors[i * 3 + 1]!, a.colors[i * 3 + 2]!) > 1) bright++;
        // twinkle speeds are even whole numbers of cycles per wrap: seamless, also at half rate
        expect(a.params[i * 4 + 2]! % 2).toBe(0);
        if (theme === 'megacity') expect(y).toBeGreaterThan(0.2);
        if (theme === 'alien') expect(y).toBeGreaterThan(0);
      }
      expect(bright).toBeLessThanOrEqual(a.heroes);
      expect(a.heroes / 800).toBeLessThan(HERO_FRACTION * 2.5);
    }
  });

  it('cover the whole sphere in space: no up, no down', () => {
    const s = makeStars('orbital', 4000, 3);
    const octants = new Array<number>(8).fill(0);
    for (let i = 0; i < 4000; i++) {
      const o = (s.positions[i * 3]! > 0 ? 1 : 0) + (s.positions[i * 3 + 1]! > 0 ? 2 : 0) + (s.positions[i * 3 + 2]! > 0 ? 4 : 0);
      octants[o] = octants[o]! + 1;
    }
    for (const n of octants) expect(n).toBeGreaterThan(250);
  });
});

describe('art', () => {
  it('keeps directions unit length and the cube faces orthonormal', () => {
    for (const v of [SKY_ART.megacityMoon, SKY_ART.megacityMoon2, SKY_ART.alienMoon, SKY_ART.orbitalSun, SKY_ART.galaxyPole, SKY_ART.galaxyCore]) {
      expect(Math.hypot(...v)).toBeCloseTo(1, 3);
    }
    expect(direction(0, 0)).toEqual([0, 0, -1]);
    expect(direction(90, 0)[0]).toBeCloseTo(1, 9);
    // the galaxy's core lies in its plane
    const dot = SKY_ART.galaxyPole[0] * SKY_ART.galaxyCore[0] + SKY_ART.galaxyPole[1] * SKY_ART.galaxyCore[1] + SKY_ART.galaxyPole[2] * SKY_ART.galaxyCore[2];
    expect(Math.abs(dot)).toBeLessThan(1e-6);
    const seen = new Set<string>();
    for (const [fwd, right, up] of CUBE_FACES) {
      const f = new Vector3(...fwd);
      const r = new Vector3(...right);
      const u = new Vector3(...up);
      expect(f.dot(r)).toBe(0);
      expect(f.dot(u)).toBe(0);
      expect(r.dot(u)).toBe(0);
      seen.add(fwd.join());
    }
    expect(seen.size).toBe(6);
    expect(FLARE_GHOSTS[0]!.at).toBe(0);
  });

  it('writes colours as linear literals and a painting for every theme', () => {
    expect(lin(0xffffff)).toBe('vec3(1.00000, 1.00000, 1.00000)');
    expect(lin(0x000000)).toBe('vec3(0.00000, 0.00000, 0.00000)');
    expect(lin(0x808080)).toMatch(/^vec3\(0\.21\d+, 0\.21\d+, 0\.21\d+\)$/);
    for (const theme of THEMES) {
      const source = bakeFragment(theme, SKY_HORIZON[theme]);
      expect(source).toContain('vec3 paint(vec3 d, out float mask)');
      expect(source).not.toMatch(/\bwhile\b/);
      expect(source).not.toContain('undefined');
      expect(source).not.toContain('NaN');
    }
  });
});

describe('createThemeSky', () => {
  it('paints six faces once, at the size of the tier, and puts the render target back', () => {
    for (const quality of QUALITIES) {
      const { renderer, log } = fakeRenderer();
      const sky = createThemeSky('orbital', { quality, renderer });
      expect(log.renders).toBe(6);
      expect(log.faces).toEqual([0, 1, 2, 3, 4, 5]);
      expect(log.restored).toBe(1);
      expect(log.targets).toHaveLength(1);
      expect(log.targets[0]!.width).toBe(SKY_TIERS[quality].faceSize);
      for (let i = 0; i < 100; i++) sky.update(1 / 60);
      expect(log.renders).toBe(6); // never again
      // ... unless the WebGL context was lost and came back
      sky.repaint();
      expect(log.renders).toBe(12);
      expect(log.targets).toHaveLength(1);
      expect(log.restored).toBe(2);
      sky.dispose();
      sky.repaint();
      expect(log.renders).toBe(12);
    }
  });

  it('builds the layers each theme pays for, and reports the same cost', () => {
    for (const theme of THEMES) {
      for (const quality of QUALITIES) {
        const { renderer } = fakeRenderer();
        const sky = createThemeSky(theme, { quality, renderer, seed: 5 });
        const names = sky.group.children.map((c) => c.name);
        expect(names.slice(0, 2)).toEqual(['sky-dome', 'sky-stars']);
        expect(sky.group.children.length).toBe(skyCost(theme, quality).drawCalls);
        expect(sky.cost).toEqual(skyCost(theme, quality));
        expect(sky.horizon).toBe(SKY_HORIZON[theme]);
        const stars = sky.group.getObjectByName('sky-stars') as Points;
        expect(stars.geometry.getAttribute('position').count).toBe(SKY_TIERS[quality].stars[theme]);
        if (theme === 'megacity') expect(names).toContain('sky-beams');
        if (theme === 'alien') {
          const spores = sky.group.getObjectByName('sky-spores') as Points;
          expect(spores.geometry.getAttribute('position').count).toBe(SKY_TIERS[quality].spores);
        }
        if (theme === 'orbital') expect(names).toEqual(['sky-dome', 'sky-stars', 'sky-flares', 'sky-shooting-star']);
        if (theme === 'menu') expect(names).toEqual(['sky-dome', 'sky-stars', 'sky-flares']);
        const dome = sky.group.getObjectByName('sky-dome') as Mesh;
        const material = dome.material as ShaderMaterial;
        expect(material.defines!.CLOUD_TAPS).toBe(SKY_TIERS[quality].cloudTaps);
        expect(material.defines!.AURORA_CURTAINS).toBe(SKY_TIERS[quality].auroraCurtains);
        expect('SPIKES' in material.defines!).toBe(SKY_TIERS[quality].spikes);
        expect(material.depthWrite).toBe(false);
        sky.dispose();
      }
    }
  });

  it('leaves out the parts the scenery draws itself, in the painting, the dome and the layers', () => {
    const { renderer } = fakeRenderer();
    const defines = (sky: { group: Group }): Record<string, unknown> => ((sky.group.getObjectByName('sky-dome') as Mesh).material as ShaderMaterial).defines!;
    const names = (sky: { group: Group }): string[] => sky.group.children.map((c) => c.name);

    // megacity with the scenery's planet, searchlights and towers
    const city = createThemeSky('megacity', { quality: 'high', renderer, leaveOut: ['moons', 'beams', 'skyline', 'ground'] });
    expect(names(city)).toEqual(['sky-dome', 'sky-stars']);
    expect('PART_MOONS' in defines(city)).toBe(false);
    expect(city.cost.drawCalls).toBe(2);
    expect(city.cost).toEqual(skyCost('megacity', 'high', false, skyParts(['moons', 'beams', 'skyline', 'ground'])));
    for (let i = 0; i < 50; i++) city.update(0.1); // no beams to animate: must not throw
    city.dispose();

    // orbital with the scenery's sun: no painted sun and no lens-flare ghosts, so never two suns
    const station = createThemeSky('orbital', { quality: 'high', renderer, leaveOut: ['sun'] });
    expect(names(station)).toEqual(['sky-dome', 'sky-stars', 'sky-shooting-star']);
    expect('PART_SUN' in defines(station)).toBe(false);
    station.setFlare(1);
    station.update(0.1);
    station.dispose();

    // alien with the scenery's planet, spores and terrain
    const jungle = createThemeSky('alien', { quality: 'medium', renderer, leaveOut: ['moons', 'spores', 'hills', 'ground'] });
    expect(names(jungle)).toEqual(['sky-dome', 'sky-stars']);
    expect('PART_MOONS' in defines(jungle)).toBe(false);
    jungle.update(0.1);
    jungle.dispose();

    // nothing left out: everything is there, as before
    const whole = createThemeSky('orbital', { quality: 'high', renderer });
    expect('PART_SUN' in defines(whole)).toBe(true);
    expect(names(whole)).toContain('sky-flares');
    whole.dispose();
  });

  it('compiles the left-out parts of the painting away', () => {
    const all = bakeFragment('megacity', SKY_HORIZON.megacity);
    expect(all).toContain('#define PART_SKYLINE');
    expect(all).toContain('#define PART_GROUND');
    expect(all).toContain('#define PART_MOONS');
    const bare = bakeFragment('megacity', SKY_HORIZON.megacity, skyParts(['moons', 'skyline', 'ground']));
    expect(bare).not.toContain('#define PART_SKYLINE');
    expect(bare).not.toContain('#define PART_GROUND');
    expect(bare).not.toContain('#define PART_MOONS');
    expect(bakeFragment('alien', SKY_HORIZON.alien, skyParts(['hills']))).not.toContain('#define PART_HILLS');
    // every #ifdef of a part is closed again, in every painting
    for (const theme of THEMES) {
      const source = bakeFragment(theme, SKY_HORIZON[theme]);
      expect(source.match(/#ifdef PART_/g)?.length ?? 0).toBe(source.match(/#endif/g)?.length ?? 0);
    }
    expect(skyParts()).toEqual(ALL_SKY_PARTS);
    expect(skyParts(['sun']).sun).toBe(false);
    expect(ALL_SKY_PARTS.sun).toBe(true); // the shared default is never written to
  });

  it('gives the home screen a sky of its own: other gases and another horizon than the station', () => {
    expect(SKY_HORIZON.menu).not.toBe(SKY_HORIZON.orbital);
    const nebula = (source: string): string => source.match(/#define NEBULA_A (.*)/)![1]!;
    expect(nebula(bakeFragment('menu', SKY_HORIZON.menu))).not.toBe(nebula(bakeFragment('orbital', SKY_HORIZON.orbital)));
  });

  it('draws behind everything the scenery puts in the sky, and dims on request', () => {
    const { renderer } = fakeRenderer();
    const sky = createThemeSky('megacity', { quality: 'low', renderer, brightness: 0.8 });
    for (const child of sky.group.children) expect(child.renderOrder).toBeLessThan(-9);
    expect(SKY_ORDER.dome).toBeLessThan(SKY_ORDER.stars);
    expect(SKY_ORDER.stars).toBeLessThan(SKY_ORDER.beams);
    const material = (sky.group.getObjectByName('sky-dome') as Mesh).material as ShaderMaterial;
    expect(material.uniforms.uGain!.value).toBe(0.8);
    // the fog colour follows: darker than the painted horizon, same hue
    expect(sky.horizon).not.toBe(SKY_HORIZON.megacity);
    expect(sky.horizon >> 16).toBeLessThan(SKY_HORIZON.megacity >> 16);
    expect((sky.horizon >> 16) / (sky.horizon & 255)).toBeCloseTo((SKY_HORIZON.megacity >> 16) / (SKY_HORIZON.megacity & 255), 1);
    expect(material.fragmentShader).toContain('col * uGain');
    sky.dispose();
  });

  it('follows the camera and scales points with the drawing buffer', () => {
    const { renderer } = fakeRenderer(1080);
    const sky = createThemeSky('alien', { quality: 'medium', renderer });
    sky.follow(new Vector3(10, -20, 30));
    expect(sky.group.position.toArray()).toEqual([10, -20, 30]);
    sky.update(0.016);
    const stars = sky.group.getObjectByName('sky-stars') as Points;
    expect((stars.material as ShaderMaterial).uniforms.uScale!.value).toBe(2);
    const spores = sky.group.getObjectByName('sky-spores') as Points;
    expect((spores.material as ShaderMaterial).uniforms.uScale!.value).toBe(2);
    sky.dispose();
  });

  it('keeps every animated uniform small however long the race has run', () => {
    const { renderer } = fakeRenderer();
    const sky = createThemeSky('megacity', { quality: 'high', renderer });
    const dome = sky.group.getObjectByName('sky-dome') as Mesh;
    const uniforms = (dome.material as ShaderMaterial).uniforms;
    const stars = sky.group.getObjectByName('sky-stars') as Points;
    sky.setTime(3 * 3600 + 12.3);
    for (let i = 0; i < 50; i++) sky.update(0.2);
    for (const c of uniforms.uScroll!.value.toArray() as number[]) {
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThan(1);
    }
    const phase = (stars.material as ShaderMaterial).uniforms.uPhase!.value as number;
    expect(phase).toBeGreaterThanOrEqual(0);
    expect(phase).toBeLessThan(1);
    // the same moment gives the same uniforms: every player sees the same sky
    sky.setTime(77.7);
    const first = (uniforms.uScroll!.value.toArray() as number[]).concat(uniforms.uEvent!.value.toArray() as number[]);
    sky.setTime(500);
    sky.setTime(77.7);
    expect((uniforms.uScroll!.value.toArray() as number[]).concat(uniforms.uEvent!.value.toArray() as number[])).toEqual(first);
    sky.dispose();
  });

  it('flashes lightning over the megacity, but never with reduced motion', () => {
    const { renderer } = fakeRenderer();
    const lively = createThemeSky('megacity', { quality: 'low', renderer });
    const calm = createThemeSky('megacity', { quality: 'low', renderer, reducedMotion: true });
    const uniformsOf = (s: typeof lively) => ((s.group.getObjectByName('sky-dome') as Mesh).material as ShaderMaterial).uniforms;
    let peak = 0;
    for (let t = 0; t < 120; t += 0.05) {
      lively.setTime(t);
      calm.setTime(t);
      peak = Math.max(peak, lively.flash);
      expect(uniformsOf(lively).uEvent!.value.w).toBe(lively.flash);
      expect(calm.flash).toBe(0);
      expect(uniformsOf(calm).uEvent!.value.w).toBe(0);
    }
    expect(peak).toBeGreaterThan(0.3);
    expect(peak).toBeLessThanOrEqual(LIGHTNING_PEAK);
    lively.dispose();
    calm.dispose();
  });

  it('reduced motion: no shooting stars, slower and shallower twinkle', () => {
    const { renderer } = fakeRenderer();
    const lively = createThemeSky('orbital', { quality: 'high', renderer });
    const calm = createThemeSky('orbital', { quality: 'high', renderer, reducedMotion: true });
    expect(calm.group.getObjectByName('sky-shooting-star')).toBeUndefined();
    const twinkle = (s: typeof lively) => ((s.group.getObjectByName('sky-stars') as Points).material as ShaderMaterial).uniforms;
    expect(twinkle(calm).uTwinkle!.value).toBeLessThan(twinkle(lively).uTwinkle!.value as number);
    expect(twinkle(calm).uRate!.value).toBe(0.5);
    // a shooting star shows now and then, and is hidden (no draw call) in between
    const streak = lively.group.getObjectByName('sky-shooting-star')!;
    let shown = 0;
    let hidden = 0;
    for (let t = 0; t < 200; t += 0.1) {
      lively.setTime(t);
      if (streak.visible) shown++;
      else hidden++;
    }
    expect(shown).toBeGreaterThan(0);
    expect(hidden).toBeGreaterThan(shown * 4);
    lively.dispose();
    calm.dispose();
  });

  it('scales the lens flare and dims it on the menu', () => {
    const { renderer } = fakeRenderer();
    const sky = createThemeSky('orbital', { quality: 'low', renderer });
    const menu = createThemeSky('menu', { quality: 'low', renderer });
    const strength = (s: typeof sky) => ((s.group.getObjectByName('sky-flares') as Mesh).material as ShaderMaterial).uniforms.uStrength!.value as number;
    sky.update(0.016);
    menu.update(0.016);
    expect(strength(sky)).toBe(1);
    expect(strength(menu)).toBeLessThan(1);
    sky.setFlare(0.25);
    sky.update(0.016);
    expect(strength(sky)).toBe(0.25);
    sky.setFlare(7);
    sky.update(0.016);
    expect(strength(sky)).toBe(1);
    sky.dispose();
    menu.dispose();
  });

  it('frees everything once, shares the noise texture, and is safe to dispose twice', () => {
    expect(noiseUsers()).toBe(0);
    const { renderer, log } = fakeRenderer();
    const a = createThemeSky('megacity', { quality: 'low', renderer });
    const b = createThemeSky('alien', { quality: 'low', renderer });
    expect(noiseUsers()).toBe(2);
    const disposed: string[] = [];
    for (const sky of [a, b]) {
      sky.group.traverse((o) => {
        const m = o as Mesh;
        if (!m.geometry) return;
        m.geometry.addEventListener('dispose', () => disposed.push(`geometry:${o.name}`));
        (m.material as ShaderMaterial).addEventListener('dispose', () => disposed.push(`material:${o.name}`));
      });
    }
    a.dispose();
    expect(noiseUsers()).toBe(1);
    expect(log.disposed).toBe(1);
    a.dispose();
    a.update(1);
    expect(noiseUsers()).toBe(1);
    expect(log.disposed).toBe(1);
    b.dispose();
    expect(noiseUsers()).toBe(0);
    expect(log.disposed).toBe(2);
    // megacity: dome, stars, beams; alien: dome, stars, spores; a geometry and a material each
    expect(disposed).toHaveLength(12);
    expect(disposed.filter((d) => d.startsWith('geometry'))).toHaveLength(6);
    expect(new Set(disposed).size).toBe(8); // dome and stars are named alike in both skies
  });
});

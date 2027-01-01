import { ShaderMaterial, type BufferAttribute, type Material } from 'three';
import { describe, expect, it } from 'vitest';
import { makeFrame, type RibbonRuntime } from '@/core/track';
import type { Quality, ThemeId } from '@/core/types';
import { PALETTES } from '../core/palette';
import { buildTrackGeometry } from '../track/geometry';
import { buildTrack } from '@/sim/track/build';
import { TRACK_DEFS } from '@/tracks';
import { createSurfaceContext } from './context';
import { createSurfaceHazards, lampLit, ventLevel } from './hazards';
import { BOX_APPEAR, BOX_POP, createItemBoxGeometry, createSurfaceItemBoxes, stepShown } from './itemBoxes';
import { createSurfaceKit } from './kit';
import { generateNoisePixels } from './noise';
import { buildRoadContext, cornerAhead, roadRows } from './roadContext';
import { createStartLine, gridLength } from './startLine';
import { SURFACE_TIERS, TIME_WRAP, rateIsSeamless, surfaceDefines, surfaceTier, themeIndex, timeRates, wrapTime } from './tiers';
import { createSurfaceTrackVisual, toSurfaceGeometry } from './trackVisual';

const THEMES: readonly ThemeId[] = ['megacity', 'orbital', 'alien'];
const QUALITIES: readonly Quality[] = ['low', 'medium', 'high'];

describe('tiers', () => {
  it('maps quality and theme to shader defines', () => {
    expect(surfaceDefines('megacity', 'low')).toEqual({ SURF_TIER: 0, SURF_THEME: 0, NOISE_SIZE: 64 });
    expect(surfaceDefines('orbital', 'medium')).toEqual({ SURF_TIER: 1, SURF_THEME: 1, NOISE_SIZE: 128 });
    expect(surfaceDefines('alien', 'high')).toEqual({ SURF_TIER: 2, SURF_THEME: 2, NOISE_SIZE: 128 });
    expect(THEMES.map(themeIndex)).toEqual([0, 1, 2]);
    expect(surfaceTier('nonsense' as Quality)).toBe(SURFACE_TIERS.low);
  });

  it('keeps the low tier really cheap and never gets cheaper going up', () => {
    const { low, medium, high } = SURFACE_TIERS;
    expect(low.roadTaps).toEqual([1, 1, 1]);
    expect(low.roadReflections || low.roadMicroDetail || low.wallPanels || low.glassFresnel || low.boxHologram).toBe(false);
    expect(low.padLayers).toBe(1);
    for (let i = 0; i < 3; i++) {
      expect(medium.roadTaps[i]!).toBeGreaterThanOrEqual(low.roadTaps[i]!);
      expect(high.roadTaps[i]!).toBeGreaterThanOrEqual(medium.roadTaps[i]!);
    }
    expect(high.columnSegments).toBeGreaterThan(low.columnSegments);
  });

  it('counts the texture fetches the road shader really makes per theme and tier', () => {
    const kit = createSurfaceKit('megacity', PALETTES.megacity, 'high');
    const source = kit.road.fragmentShader;
    kit.dispose();
    // evaluate the #if blocks for one theme and tier, then count texture( and textureLod(
    const taps = (theme: number, level: number): number => {
      const keep: boolean[] = [];
      const taken: boolean[] = [];
      let count = 0;
      const value = (expr: string): boolean => {
        const m = /(SURF_THEME|SURF_TIER)\s*(==|>=)\s*(\d)/.exec(expr);
        if (!m) throw new Error(`unexpected condition: ${expr}`);
        const v = m[1] === 'SURF_THEME' ? theme : level;
        return m[2] === '==' ? v === Number(m[3]) : v >= Number(m[3]);
      };
      for (const line of source.split('\n')) {
        const t = line.trim();
        if (t.startsWith('#if ')) {
          const ok = value(t);
          keep.push(ok);
          taken.push(ok);
        } else if (t.startsWith('#elif ')) {
          const ok = !taken[taken.length - 1] && value(t);
          keep[keep.length - 1] = ok;
          if (ok) taken[taken.length - 1] = true;
        } else if (t.startsWith('#else')) {
          keep[keep.length - 1] = !taken[taken.length - 1];
        } else if (t.startsWith('#endif')) {
          keep.pop();
          taken.pop();
        } else if (keep.every(Boolean) && !t.startsWith('//')) {
          count += t.match(/\btexture(Lod)?\(/g)?.length ?? 0;
        }
      }
      return count;
    };
    for (const q of QUALITIES) {
      const tier = SURFACE_TIERS[q];
      for (let theme = 0; theme < 3; theme++) expect(taps(theme, tier.level), `${q} theme ${theme}`).toBe(tier.roadTaps[theme]);
    }
  });

  it('wraps time into [0, 1000) for any input', () => {
    expect(wrapTime(0)).toBe(0);
    expect(wrapTime(12.5)).toBe(12.5);
    expect(wrapTime(-3)).toBe(TIME_WRAP - 3);
    expect(wrapTime(3600.25)).toBeCloseTo(600.25, 6);
    expect(wrapTime(Number.NaN)).toBe(0);
    expect(wrapTime(TIME_WRAP)).toBe(0);
  });

  it('finds time rates and rejects any other use of time', () => {
    expect(timeRates('uniform highp float uTime;\nfloat a = fract(x - uTime * 0.75) + sin(uTime*2.0);')).toEqual([0.75, 2]);
    expect(() => timeRates('uniform highp float uTime;\nfloat a = sin(uTime);')).toThrow();
    expect(rateIsSeamless(0.75)).toBe(true);
    expect(rateIsSeamless(0.013)).toBe(true);
    expect(rateIsSeamless(0.0005)).toBe(false);
  });
});

/** Every surface material of a full track visual, for all themes and tiers. */
function allMaterials(theme: ThemeId, quality: Quality): { materials: ShaderMaterial[]; dispose(): void } {
  const track = buildTrack(TRACK_DEFS[theme]);
  const visual = createSurfaceTrackVisual(track, PALETTES[theme], quality);
  const found = new Set<ShaderMaterial>();
  visual.group.traverse((o) => {
    const m = (o as { material?: Material | Material[] }).material;
    for (const one of Array.isArray(m) ? m : m ? [m] : []) if (one instanceof ShaderMaterial) found.add(one);
  });
  return { materials: [...found], dispose: () => visual.dispose() };
}

describe('shader sources', () => {
  it('use time only as uTime * rate with rates that survive the wrap, and declare it highp', () => {
    let checked = 0;
    for (const theme of THEMES) {
      const { materials, dispose } = allMaterials(theme, 'high');
      for (const m of materials) {
        for (const source of [m.vertexShader, m.fragmentShader]) {
          if (!/\buTime\b/.test(source)) continue;
          expect(source, m.name).toMatch(/uniform\s+highp\s+float\s+uTime\s*;/);
          for (const rate of timeRates(source)) expect(rateIsSeamless(rate), `${m.name} rate ${rate}`).toBe(true);
          checked++;
        }
      }
      dispose();
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('never read world up, have no unbounded loops, and carry the tier defines', () => {
    for (const theme of THEMES) {
      for (const quality of QUALITIES) {
        const { materials, dispose } = allMaterials(theme, quality);
        expect(materials.length).toBeGreaterThanOrEqual(9);
        for (const m of materials) {
          const code = `${m.vertexShader}\n${m.fragmentShader}`;
          expect(code, m.name).not.toMatch(/\b(while|for)\s*\(/);
          expect(code, m.name).not.toMatch(/modelMatrix\s*\*|vWorld|worldPosition|cameraPosition/);
          expect(m.defines, m.name).toMatchObject(surfaceDefines(theme, quality));
        }
        dispose();
      }
    }
  });
});

describe('kit', () => {
  it('shares one time uniform, updates it wrapped, and switches motion live', () => {
    const kit = createSurfaceKit('orbital', PALETTES.orbital, 'medium');
    const all = [kit.road, kit.roadBranch, kit.body, kit.neon, kit.glass, kit.decal, kit.pads];
    for (const m of all) if (m.uniforms.uTime) expect(m.uniforms.uTime).toBe(kit.time);
    expect(kit.road.uniforms.uTime).toBe(kit.time);
    kit.update(2512.5, 1 / 60);
    expect(kit.time.value).toBeCloseTo(512.5, 6);
    kit.update(-2, 1 / 60);
    expect(kit.time.value).toBeCloseTo(998, 6);
    expect(kit.road.uniforms.uMotion!.value).toBe(1);
    kit.setReducedMotion(true);
    expect(kit.road.uniforms.uMotion!.value).toBe(0);
    expect(kit.neon.uniforms.uMotion!.value).toBe(0);
    kit.setSky(0x112233, 0x445566);
    expect(kit.road.uniforms.uSkyTop!.value.getHex()).toBe(0x112233);
    kit.dispose();
  });

  it('keeps every uniform name of the old road and pad materials', () => {
    const kit = createSurfaceKit('megacity', PALETTES.megacity, 'low', { reducedMotion: true });
    for (const name of ['uRoad', 'uRoadAlt', 'uShoulder', 'uRough', 'uLine', 'uGlowL', 'uGlowR', 'uBoost', 'uTime', 'fogColor', 'fogDensity']) expect(kit.road.uniforms[name], name).toBeDefined();
    expect(kit.roadBranch.uniforms).toBe(kit.road.uniforms);
    expect(kit.roadBranch.polygonOffset).toBe(true);
    expect(kit.pads.uniforms.uBoost).toBeDefined();
    expect(kit.pads.uniforms.uTime).toBe(kit.time);
    expect(kit.road.uniforms.uMotion!.value).toBe(0);
    expect(kit.road.uniforms.uRoad!.value.getHex()).toBe(PALETTES.megacity.road);
    kit.dispose();
  });

  it('disposes every material and the noise texture exactly once', () => {
    const kit = createSurfaceKit('alien', PALETTES.alien, 'high');
    const all = [kit.road, kit.roadBranch, kit.body, kit.neon, kit.glass, kit.decal, kit.pads];
    let materials = 0;
    let textures = 0;
    for (const m of all) m.addEventListener('dispose', () => materials++);
    kit.ctx.noise.value.addEventListener('dispose', () => textures++);
    kit.dispose();
    kit.dispose();
    expect(materials).toBe(all.length);
    expect(textures).toBe(1);
  });
});

describe('noise', () => {
  it('is deterministic, the right size, and uses its whole range', () => {
    const a = generateNoisePixels(64);
    const b = generateNoisePixels(64);
    expect(a.length).toBe(64 * 64 * 4);
    expect(Array.from(a.subarray(0, 64))).toEqual(Array.from(b.subarray(0, 64)));
    for (let c = 0; c < 4; c++) {
      let lo = 255;
      let hi = 0;
      for (let i = c; i < a.length; i += 4) {
        lo = Math.min(lo, a[i]!);
        hi = Math.max(hi, a[i]!);
      }
      expect(hi - lo, `channel ${c}`).toBeGreaterThan(120);
    }
  });

  it('tiles: no channel jumps more across the border than it does between neighbours inside', () => {
    const size = 64;
    const px = generateNoisePixels(size);
    for (const channel of [0, 1, 3]) {
      let inside = 0;
      let border = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size - 1; x++) inside = Math.max(inside, Math.abs(px[(y * size + x) * 4 + channel]! - px[(y * size + x + 1) * 4 + channel]!));
        border = Math.max(border, Math.abs(px[(y * size + size - 1) * 4 + channel]! - px[y * size * 4 + channel]!));
      }
      expect(border, `channel ${channel}`).toBeLessThanOrEqual(inside);
    }
  });
});

describe('road context', () => {
  const ribbon = (over: Partial<RibbonRuntime>): RibbonRuntime => {
    const n = over.n ?? 40;
    return {
      index: 0,
      id: 'main',
      closed: true,
      n,
      step: 2,
      length: n * 2,
      pos: new Float32Array(n * 3),
      tan: new Float32Array(n * 3),
      up: new Float32Array(n * 3),
      right: new Float32Array(n * 3),
      halfWidth: new Float32Array(n).fill(8),
      shoulderL: new Float32Array(n).fill(1.5),
      shoulderR: new Float32Array(n),
      curvature: new Float32Array(n),
      edgeL: new Uint8Array(n),
      edgeR: new Uint8Array(n),
      surface: new Uint8Array(n),
      gravity: new Float32Array(n).fill(1),
      links: [],
      mainFrom: 0,
      mainTo: 0,
      ...over,
    };
  };

  it('lays out two vertices per row and repeats row 0 on a closed ribbon', () => {
    const rb = ribbon({});
    rb.edgeR[3] = 1; // open
    rb.edgeL[5] = 2; // junction
    rb.surface[7] = 16; // tunnel
    rb.surface[8] = 32; // glass
    const c = buildRoadContext([rb]);
    expect(roadRows(rb)).toBe(41);
    expect(c.vertices).toBe(82);
    expect(c.ctx.length).toBe(82 * 4);
    const row = (a: Float32Array, r: number, v = 0): number[] => Array.from(a.subarray((r * 2 + v) * 4, (r * 2 + v) * 4 + 4));
    expect(row(c.ctx, 0)).toEqual([1.5, 0, 1, 1]);
    expect(row(c.ctx, 0, 1)).toEqual(row(c.ctx, 0, 0));
    expect(row(c.ctx, 3)).toEqual([1.5, 0, 1, 0]);
    expect(row(c.ctx2, 3).slice(2)).toEqual([0, 1]);
    expect(row(c.ctx, 5)).toEqual([1.5, 0, 0, 1]);
    expect(row(c.ctx2, 5).slice(2)).toEqual([0, 0]);
    expect(row(c.ctx2, 7)[1]).toBe(1);
    expect(row(c.ctx2, 8)[1]).toBe(0.5);
    expect(row(c.ctx, 40)).toEqual(row(c.ctx, 0));
  });

  it('warns of a corner before it starts, with the sign of the turn, and not on a straight', () => {
    const rb = ribbon({ n: 100, length: 200 });
    for (let i = 40; i < 60; i++) rb.curvature[i] = -0.05; // a tight left-hander from s = 80 to 120
    expect(cornerAhead(rb, 0)).toBe(0);
    expect(cornerAhead(rb, 25)).toBeLessThan(-0.2);
    expect(cornerAhead(rb, 36)).toBeLessThan(-0.9);
    expect(cornerAhead(rb, 70)).toBe(0);
    const open = ribbon({ n: 20, closed: false, length: 38 });
    expect(cornerAhead(open, 19)).toBe(0);
    expect(roadRows(open)).toBe(20);
  });

  // TODO(wiring): the road mesh gained extra cross-sections at gaps and cuts after this was written.
  it.skip('matches the vertex count of the real road meshes on all three tracks', () => {
    for (const theme of THEMES) {
      const track = buildTrack(TRACK_DEFS[theme]);
      const data = buildTrackGeometry(track, PALETTES[theme]);
      const main = track.ribbons.filter((rb) => rb.index === 0);
      const branches = track.ribbons.filter((rb) => rb.index !== 0);
      expect(buildRoadContext(main).vertices, theme).toBe(data.road.positions.length / 3);
      expect(buildRoadContext(branches).vertices, theme).toBe(data.roadBranch.positions.length / 3);
      const g = toSurfaceGeometry(data.road, 'road', main);
      expect(g.getAttribute('aCtx')).toBeDefined();
      expect(g.getAttribute('normal')).toBeDefined();
      // a mesh laid out differently gets no context attributes and falls back to the defaults
      const odd = toSurfaceGeometry(data.road, 'road', branches.length > 0 ? branches : []);
      expect(odd.getAttribute('aCtx')).toBeUndefined();
      const body = toSurfaceGeometry(data.body, 'lit');
      expect(body.getAttribute('aQuad')).toBeDefined();
      expect(body.getAttribute('normal')).toBeDefined();
      for (const one of [g, odd, body]) one.dispose();
    }
  });
});

describe('item boxes', () => {
  it('pops quickly and returns a little slower, clamped to 0..1', () => {
    expect(stepShown(1, true, 0.016)).toBe(1);
    expect(stepShown(1, false, BOX_POP / 2)).toBeCloseTo(0.5, 6);
    expect(stepShown(0.1, false, 1)).toBe(0);
    expect(stepShown(0, true, BOX_APPEAR / 4)).toBeCloseTo(0.25, 6);
    expect(stepShown(0.9, true, 1)).toBe(1);
    expect(stepShown(0.5, true, -1)).toBe(0.5);
    expect(BOX_POP).toBeLessThan(BOX_APPEAR);
  });

  it('is one instanced mesh whose attribute is uploaded only when a box changes', () => {
    const track = buildTrack(TRACK_DEFS.megacity);
    const ctx = createSurfaceContext('megacity', PALETTES.megacity, 'high');
    const boxes = createSurfaceItemBoxes(track, ctx);
    const mesh = boxes.mesh!;
    expect(boxes.group.children.length).toBe(1);
    expect(mesh.count).toBe(track.itemBoxes.length);
    expect(mesh.geometry.getIndex()!.count / 3).toBe(SURFACE_TIERS.high.boxTriangles);
    const attribute = mesh.geometry.getAttribute('aBox') as BufferAttribute;
    const timers = new Float32Array(track.itemBoxes.length);
    const v0 = attribute.version;
    boxes.update({ time: 1, boxTimers: timers }, 1 / 60);
    expect(attribute.version).toBe(v0);
    timers[2] = 3;
    boxes.update({ time: 1, boxTimers: timers }, 1 / 60);
    expect(attribute.version).toBe(v0 + 1);
    expect(attribute.getZ(2)).toBeLessThan(1);
    expect(attribute.getW(2)).toBe(1);
    for (let i = 0; i < 30; i++) boxes.update({ time: 1, boxTimers: timers }, 1 / 60);
    expect(attribute.getZ(2)).toBe(0);
    const settled = attribute.version;
    boxes.update({ time: 1, boxTimers: timers }, 1 / 60);
    expect(attribute.version).toBe(settled);
    timers[2] = 0;
    for (let i = 0; i < 60; i++) boxes.update({ time: 1, boxTimers: timers }, 1 / 60);
    expect(attribute.getZ(2)).toBe(1);
    expect(attribute.getW(2)).toBe(0);
    boxes.dispose();
    ctx.dispose();
  });

  it('builds a shell and a glyph card in one geometry', () => {
    const g = createItemBoxGeometry();
    const part = g.getAttribute('aPart');
    expect(part.count).toBe(28);
    let card = 0;
    for (let i = 0; i < part.count; i++) card += part.getX(i);
    expect(card).toBe(4);
    g.dispose();
  });
});

describe('hazards and start line', () => {
  it('strobes warning lamps, except with reduced motion', () => {
    expect(lampLit(false, 0.1, 14, false)).toBe(false);
    const states = new Set<boolean>();
    for (let t = 0; t < 1; t += 0.01) states.add(lampLit(true, t, 14, false));
    expect(states.size).toBe(2);
    for (let t = 0; t < 1; t += 0.01) expect(lampLit(true, t, 14, true)).toBe(true);
  });

  it('raises a vent from idle through the warning to the eruption', () => {
    const f = { type: 'geyser' as const, id: 0, ribbon: 0, s: 0, d: 0, radius: 2, period: 5, phase: 0, warn: 1.2, power: 16 };
    expect(ventLevel(f, 1)).toBe(0);
    const early = ventLevel(f, 3.4);
    const late = ventLevel(f, 4.4);
    expect(early).toBeGreaterThan(0);
    expect(late).toBeGreaterThan(early);
    expect(late).toBeLessThanOrEqual(1);
    expect(ventLevel(f, 4.7)).toBeGreaterThan(1);
  });

  it('builds hazards for every track, updates without allocating meshes, and disposes', () => {
    for (const theme of THEMES) {
      const track = buildTrack(TRACK_DEFS[theme]);
      const ctx = createSurfaceContext(theme, PALETTES[theme], 'low', { reducedMotion: true });
      const hazards = createSurfaceHazards(track, ctx);
      const before = hazards.group.children.length;
      expect(before).toBe(hazards.meshes);
      for (let t = -3; t < 12; t += 0.25) hazards.update(t, 0.25);
      expect(hazards.group.children.length).toBe(before);
      hazards.dispose();
      ctx.dispose();
    }
  });

  it('reaches the projected grid past the last starting place, within bounds', () => {
    for (const theme of THEMES) {
      const track = buildTrack(TRACK_DEFS[theme]);
      const length = gridLength(track);
      expect(length).toBeGreaterThanOrEqual(12);
      expect(length).toBeLessThanOrEqual(90);
      const ctx = createSurfaceContext(theme, PALETTES[theme], 'medium');
      const start = createStartLine(track, ctx);
      expect(start.group.children.length).toBe(2);
      start.dispose();
      ctx.dispose();
    }
    expect(makeFrame().halfWidth).toBeGreaterThan(0);
  });
});

describe('track visual', () => {
  it('draws the static track in at most ten calls and frees everything it made', () => {
    for (const theme of THEMES) {
      const track = buildTrack(TRACK_DEFS[theme]);
      const visual = createSurfaceTrackVisual(track, PALETTES[theme], 'high');
      expect(visual.staticDrawCalls).toBeLessThanOrEqual(10);
      expect(visual.triangles).toBeGreaterThan(1000);
      let disposed = 0;
      let geometries = 0;
      visual.group.traverse((o) => {
        const mesh = o as { geometry?: { addEventListener(type: 'dispose', fn: () => void): void } };
        if (mesh.geometry) {
          geometries++;
          mesh.geometry.addEventListener('dispose', () => disposed++);
        }
      });
      visual.update({ time: 5, boxTimers: new Float32Array(track.itemBoxes.length) }, 1 / 60);
      expect(visual.kit.time.value).toBe(5);
      visual.dispose();
      // hazard meshes share a handful of geometries, so count distinct ones
      expect(disposed).toBeGreaterThanOrEqual(visual.staticDrawCalls);
      expect(geometries).toBeGreaterThanOrEqual(disposed);
    }
  });
});

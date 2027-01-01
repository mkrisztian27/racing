import { ShaderMaterial, type BufferAttribute, type Material } from 'three';
import { describe, expect, it } from 'vitest';
import { EDGE_JUNCTION, EDGE_OPEN, EDGE_WALL, SURF_GAP, SURF_GLASS, SURF_TUNNEL, makeFrame, type RibbonRuntime } from '@/core/track';
import type { IWorld } from '@/core/sim';
import type { Quality, ThemeId } from '@/core/types';
import { PALETTES } from '../core/palette';
import { buildTrackGeometry, wallMarks } from '../track/geometry';
import { createHazardVisuals } from '../track/hazards';
import { MeshBuilder } from '../track/meshBuilder';
import { RibbonReader, WALL_HEIGHT, addRibbon } from '../track/ribbonGeometry';
import { createTrackVisual, toGeometry } from '../track/trackMesh';
import { buildTrack } from '@/sim/track/build';
import { TRACK_DEFS } from '@/tracks';
import { REST_TIME, createSurfaceContext } from './context';
import { createHazardMaterial, lampLit, ventLevel } from './hazards';
import { BOX_APPEAR, BOX_POP, createItemBoxGeometry, createSurfaceItemBoxes, stepShown } from './itemBoxes';
import { createSurfaceKit } from './kit';
import { generateNoisePixels } from './noise';
import { cornerAhead } from './roadContext';
import { createStartLine, gridLength } from './startLine';
import { SURFACE_TIERS, TIME_WRAP, rateIsSeamless, surfaceDefines, surfaceTier, themeIndex, timeRates, wrapTime } from './tiers';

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
  const visual = createTrackVisual(track, PALETTES[theme], quality);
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
    // reduced motion: the decorating surfaces stand still, the clock of boxes and hazards runs on
    kit.update(40, 1 / 60);
    expect(kit.time.value).toBe(REST_TIME);
    expect(kit.ctx.clock.value).toBe(40);
    kit.setReducedMotion(false);
    kit.update(41, 1 / 60);
    expect(kit.time.value).toBe(41);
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

  /** The road mesh of one ribbon, as the track renderer builds it. */
  const roadOf = (rb: RibbonRuntime) => {
    const road = new MeshBuilder();
    addRibbon(rb, PALETTES.megacity, { road, body: new MeshBuilder(), neon: new MeshBuilder(), glass: new MeshBuilder() });
    return road.build();
  };
  const four = (a: Float32Array, vertex: number): number[] => Array.from(a.subarray(vertex * 4, vertex * 4 + 4));

  it('is written by the road builder for every cross-section, the inserted ones too', () => {
    const rb = ribbon({});
    rb.edgeR[3] = EDGE_OPEN;
    rb.edgeL[5] = EDGE_JUNCTION;
    rb.surface[7] = SURF_TUNNEL;
    rb.surface[8] = SURF_GLASS;
    const reader = new RibbonReader(rb);
    // every change of codes puts one more cross-section halfway between the two samples
    expect(reader.spans).toBeGreaterThan(rb.n);
    const data = roadOf(rb);
    const vertices = data.positions.length / 3;
    expect(vertices).toBe(reader.spans * 4);
    expect(data.ctx.length).toBe(vertices * 4);
    expect(data.ctx2.length).toBe(vertices * 4);
    // span k owns vertices 4k..4k+3; find the span nearest to a sample
    const spanAt = (sample: number): number => {
      for (let k = 0; k < reader.spans; k++) if (reader.sampleOf(k) === sample && Number.isInteger(reader.x(k))) return k;
      throw new Error(`no span starts at sample ${sample}`);
    };
    const plain = spanAt(0) * 4;
    expect(four(data.ctx, plain)).toEqual([1.5, 0, 1, 1]);
    expect(four(data.ctx2, plain).slice(1)).toEqual([0, 0, 0]);
    for (let v = 1; v < 4; v++) expect(four(data.ctx, plain + v)).toEqual(four(data.ctx, plain));
    const open = spanAt(3) * 4;
    expect(four(data.ctx, open)).toEqual([1.5, 0, 1, 0]);
    expect(four(data.ctx2, open).slice(2)).toEqual([0, 1]);
    // a junction is neither wall nor open edge, and the edge line stops across it
    const junction = spanAt(5) * 4;
    expect(four(data.ctx, junction).slice(2)).toEqual([0, 1]);
    expect(four(data.ctx2, junction).slice(2)).toEqual([0, 0]);
    expect(four(data.uvs, junction)[3]).toBe(0);
    expect(four(data.extras, junction)[3]).toBe(1);
    expect(four(data.ctx2, spanAt(7) * 4)[1]).toBe(1);
    expect(four(data.ctx2, spanAt(8) * 4)[1]).toBe(0.5);
    // the open stretch begins half a step before its sample, exactly like the kerb and the missing wall
    const before = (spanAt(3) - 1) * 4;
    expect(reader.sampleOf(spanAt(3) - 1)).toBe(3);
    expect(four(data.ctx2, before).slice(2)).toEqual([0, 1]);
    expect(four(data.ctx2, (spanAt(3) - 2) * 4).slice(2)).toEqual([0, 0]);
  });

  it('walks quad coordinates forward and up whichever way a face is wound', () => {
    const rb = ribbon({ n: 6, length: 10, closed: false });
    for (let i = 0; i < rb.n; i++) {
      rb.pos.set([0, 0, -i * 2], i * 3);
      rb.tan.set([0, 0, -1], i * 3);
      rb.up.set([0, 1, 0], i * 3);
      rb.right.set([1, 0, 0], i * 3);
    }
    const body = new MeshBuilder();
    addRibbon(rb, PALETTES.megacity, { road: new MeshBuilder(), body, neon: new MeshBuilder(), glass: new MeshBuilder() });
    const data = body.build();
    // on every upright face (both walls, inner and outer) v rises with height and u with distance driven
    let walls = 0;
    for (let q = 0; q + 3 < data.positions.length / 3; q += 4) {
      if (Math.abs(data.normals[q * 3 + 1]!) > 0.5 || Math.abs(data.normals[q * 3 + 2]!) > 0.5) continue;
      walls++;
      let low = 0;
      let high = 0;
      let back = 0;
      let front = 0;
      for (let v = q; v < q + 4; v++) {
        const y = data.positions[v * 3 + 1]!;
        const along = -data.positions[v * 3 + 2]!;
        if (data.uvs[v * 4 + 1] === 0) low += y;
        else high += y;
        if (data.uvs[v * 4] === 0) back += along;
        else front += along;
      }
      expect(high).toBeGreaterThan(low);
      expect(front).toBeGreaterThan(back);
    }
    expect(walls).toBeGreaterThanOrEqual((rb.n - 1) * 4);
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
  });

  it('matches the real road meshes on all three tracks: walls, open edges and roofs where the track has them', () => {
    const openVertices: Record<string, number> = {};
    for (const theme of THEMES) {
      const track = buildTrack(TRACK_DEFS[theme]);
      const data = buildTrackGeometry(track, PALETTES[theme]);
      for (const [mesh, ribbons] of [[data.road, track.ribbons.filter((rb) => rb.index === 0)], [data.roadBranch, track.ribbons.filter((rb) => rb.index !== 0)]] as const) {
        const vertices = mesh.positions.length / 3;
        expect(mesh.ctx.length, theme).toBe(vertices * 4);
        expect(mesh.ctx2.length, theme).toBe(vertices * 4);
        // walk the ribbons exactly as the builder does and compare span by span
        let v = 0;
        const marks = wallMarks(track);
        for (const rb of ribbons) {
          const reader = new RibbonReader(rb, marks[rb.index]);
          for (let k = 0; k < reader.spans; k++) {
            if (reader.surface(k) & SURF_GAP) continue;
            for (let corner = 0; corner < 4; corner++, v++) {
              const [, , wallL, wallR] = four(mesh.ctx, v);
              const [turn, roof, openL, openR] = four(mesh.ctx2, v);
              expect(openL, `${theme} ${rb.id} span ${k}`).toBe(reader.edgeKind(k, -1) === EDGE_OPEN ? 1 : 0);
              expect(openR, `${theme} ${rb.id} span ${k}`).toBe(reader.edgeKind(k, 1) === EDGE_OPEN ? 1 : 0);
              // wall light only where a full wall stands; never at an open edge or a junction
              if (wallL === 1) expect(reader.edgeKind(k, -1)).toBe(EDGE_WALL);
              if (wallR === 1) expect(reader.edgeKind(k, 1)).toBe(EDGE_WALL);
              expect(wallL).toBe(reader.wallHeight(k, -1) >= WALL_HEIGHT ? 1 : 0);
              expect(roof).toBe(reader.isTunnel(k) ? 1 : reader.isGlass(k) ? 0.5 : 0);
              expect(Math.abs(turn!)).toBeLessThanOrEqual(1);
              openVertices[theme] = (openVertices[theme] ?? 0) + openL! + openR!;
            }
          }
        }
        expect(v, theme).toBe(vertices);
      }
      const g = toGeometry(data.road, 'road');
      expect(g.getAttribute('aCtx').count).toBe(data.road.positions.length / 3);
      expect(g.getAttribute('aCtx2')).toBeDefined();
      expect(g.getAttribute('normal')).toBeDefined();
      // boost pads go through the same binding without context: the attributes are simply absent
      const pads = toGeometry(data.boostPads, 'road');
      expect(pads.getAttribute('aCtx')).toBeUndefined();
      const body = toGeometry(data.body, 'lit');
      expect(body.getAttribute('aQuad')).toBeDefined();
      expect(body.getAttribute('normal')).toBeDefined();
      for (const one of [g, pads, body]) one.dispose();
    }
    // Halo Station and Glowmoss Canyon have stretches where a kart can fall off
    // (on Halo Station only the inside of the hull sweep is open since its outside got a rail)
    expect(openVertices.orbital).toBeGreaterThan(60);
    expect(openVertices.alien).toBeGreaterThan(150);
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

  it('builds hazards for every track as a few instanced meshes, updates without adding any, and disposes', () => {
    for (const theme of THEMES) {
      const track = buildTrack(TRACK_DEFS[theme]);
      const ctx = createSurfaceContext(theme, PALETTES[theme], 'low', { reducedMotion: true });
      const hazards = createHazardVisuals(track, ctx);
      const before = hazards.group.children.length;
      // lamps, one mesh per sweeper shape, doors and fields, vents and jets: never one per hazard
      expect(before).toBeLessThanOrEqual(8);
      for (const child of hazards.group.children) expect((child as { isInstancedMesh?: boolean }).isInstancedMesh).toBe(true);
      for (let t = -3; t < 12; t += 0.25) hazards.update(t, 0.25);
      expect(hazards.group.children.length).toBe(before);
      hazards.dispose();
      ctx.dispose();
    }
  });

  it('gives hazards instanced surfaces that run on the live clock and stay under the glow ceiling', () => {
    const ctx = createSurfaceContext('orbital', PALETTES.orbital, 'high', { reducedMotion: true });
    for (const kind of ['lamp', 'model', 'field', 'vent', 'column'] as const) {
      const m = createHazardMaterial(ctx, kind);
      expect(m.uniforms.uTime, kind).toBe(ctx.clock);
      expect(m.vertexShader, kind).toContain('instanceMatrix');
      expect(m.vertexShader, kind).toContain('aState');
      if (kind !== 'lamp' && kind !== 'model') expect(m.fragmentShader, kind).toContain('vec3(2.5)');
      m.dispose();
    }
    ctx.dispose();
  });

  it('reaches the projected grid past the last starting place, within bounds', () => {
    for (const theme of THEMES) {
      const track = buildTrack(TRACK_DEFS[theme]);
      const length = gridLength(track);
      expect(length).toBeGreaterThanOrEqual(12);
      expect(length).toBeLessThanOrEqual(90);
      const ctx = createSurfaceContext(theme, PALETTES[theme], 'medium');
      // the grid of light always; the banner only when asked for (the scenery spans the start itself)
      const start = createStartLine(track, ctx);
      expect(start.group.children.length).toBe(1);
      start.dispose();
      const withBanner = createStartLine(track, ctx, { banner: true });
      expect(withBanner.group.children.length).toBe(2);
      withBanner.dispose();
      ctx.dispose();
    }
    expect(makeFrame().halfWidth).toBeGreaterThan(0);
  });
});

describe('track visual', () => {
  it('draws the static track in at most nine calls, builds per tier, and frees everything it made', () => {
    for (const theme of THEMES) {
      const track = buildTrack(TRACK_DEFS[theme]);
      for (const quality of QUALITIES) {
        const visual = createTrackVisual(track, PALETTES[theme], quality, { reducedMotion: quality === 'low' });
        // seven merged meshes at most, the start grid and the item boxes
        const own = visual.group.children.filter((o) => (o as { isMesh?: boolean }).isMesh).length;
        const named = ['startLine', 'itemBoxes', 'hazards'].map((name) => visual.group.children.find((o) => o.name === name));
        expect(own).toBeLessThanOrEqual(7);
        expect(named.every(Boolean)).toBe(true);
        expect(named[0]!.children.length + named[1]!.children.length).toBe(2);
        expect(visual.triangles).toBeGreaterThan(1000);
        let disposed = 0;
        let geometries = 0;
        const materials = new Set<ShaderMaterial>();
        visual.group.traverse((o) => {
          const mesh = o as { geometry?: { addEventListener(type: 'dispose', fn: () => void): void }; material?: Material };
          if (mesh.geometry) {
            geometries++;
            mesh.geometry.addEventListener('dispose', () => disposed++);
          }
          if (mesh.material instanceof ShaderMaterial) materials.add(mesh.material);
        });
        // the tier the race was loaded with is compiled into every material
        for (const m of materials) expect(m.defines, m.name).toMatchObject(surfaceDefines(theme, quality));
        visual.update({ time: 5, boxTimers: new Float32Array(track.itemBoxes.length) } as unknown as IWorld, 1 / 60);
        visual.dispose();
        expect(disposed).toBe(geometries);
      }
    }
  });
});

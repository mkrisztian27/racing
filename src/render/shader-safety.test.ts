/**
 * pow(x, y) is undefined for a negative x, and GPUs disagree about it: Apple's answer with no number
 * at all, which the bloom then spreads over the picture. Nothing on a desktop shows the mistake, so
 * the sources are read instead. Squares are written x * x; every other base must be held at zero or
 * above where it stands, or be on the list below after somebody has checked where it comes from.
 */
import { describe, expect, it } from 'vitest';

/** 'file: base' of every pow() whose base is safe for a reason found elsewhere in its shader. */
const REVIEWED = new Set([
  // facing = min(abs(dot), 1.0)
  'scenery/alien/shaders.ts: 1.0 - facing',
  'scenery/megacity/shaders.ts: 1.0 - facing',
  // toward = max(dot, 0.0)
  'sky/glsl.ts: toward',
  // q = abs(p)
  'fx/sprites.ts: q.x',
  'fx/sprites.ts: q.y',
  // fres = 1.0 - sqrt(max(0.0, 1.0 - r * r))
  'fx/sprites.ts: fres',
  // both callers clamp to 0..1 first
  'post/shaders.ts: c',
  'post/shaders.ts: toDisplay(g)',
  // the normal of a unit sphere built in the shader
  'menu/planet.ts: 1.0 - n.z',
  // two unit vectors on the home screen's deck
]);

interface Pow {
  file: string;
  base: string;
  exponent: string;
}

/** The index of the bracket that closes the one at `open`. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  return text.length;
}

/** Every pow() of a shader in a source file; Math.pow() is JavaScript's and knows negative numbers. */
function pows(file: string, source: string): Pow[] {
  const text = source.replace(/\/\*(?!\s*glsl)[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const out: Pow[] = [];
  for (const m of text.matchAll(/(?<![\w.])pow\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const args = text.slice(open + 1, closing(text, open));
    let depth = 0;
    let comma = args.length;
    for (let i = 0; i < args.length && comma === args.length; i++) {
      if (args[i] === '(') depth++;
      else if (args[i] === ')') depth--;
      else if (args[i] === ',' && depth === 0) comma = i;
    }
    out.push({
      file,
      base: args.slice(0, comma).trim().replace(/\s+/g, ' '),
      exponent: args.slice(comma + 1).trim(),
    });
  }
  return out;
}

/** max(…), abs(…) or clamp(…) as a whole, or 1.0 minus something clamped to 1.0. */
function heldAtZero(base: string): boolean {
  const call = /^(1\.0\s*-\s*)?(max|abs|clamp)\s*\(/.exec(base);
  if (!call || closing(base, call[0].length - 1) !== base.length - 1) return false;
  return call[1] ? call[2] === 'clamp' && /,\s*1\.0\s*\)$/.test(base) : true;
}

const isSquare = (p: Pow): boolean => /^(2\.0*|vec[234]\(\s*2\.0*\s*\))$/.test(p.exponent);

const sources = import.meta.glob<string>(['./**/*.ts', '!./**/*.test.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
});
const all = Object.entries(sources).flatMap(([path, text]) => pows(path.replace('./', ''), text));

describe('pow() in shaders', () => {
  it('the reader finds what it should', () => {
    const found = pows(
      'x',
      'float a = pow((r - 0.8) / 0.05, 2.0); // pow(no, 1.0)\nMath.pow(x, 2.0); b = pow(max(dot(n, v), 0.0), 3.0) + pow(1.0 - clamp(f, 0.0, 1.0), 2.5);',
    );
    expect(found.map((p) => p.base)).toEqual([
      '(r - 0.8) / 0.05',
      'max(dot(n, v), 0.0)',
      '1.0 - clamp(f, 0.0, 1.0)',
    ]);
    expect(found.map(isSquare)).toEqual([true, false, false]);
    expect(found.map((p) => heldAtZero(p.base))).toEqual([false, true, true]);
    expect(heldAtZero('max(a, 0.0) - b')).toBe(false);
    expect(heldAtZero('1.0 - max(a, 0.0)')).toBe(false);
    expect(all.length).toBeGreaterThan(15);
  });

  it('never squares: x * x is exact, and right for negative numbers', () => {
    expect(all.filter(isSquare).map((p) => `${p.file}: pow(${p.base}, ${p.exponent})`)).toEqual([]);
  });

  it('is only ever given a base that cannot be negative', () => {
    expect(
      all
        .filter((p) => !heldAtZero(p.base) && !REVIEWED.has(`${p.file}: ${p.base}`))
        .map((p) => `${p.file}: pow(${p.base}, ${p.exponent})`),
    ).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { QR_MARGIN, qrCode, qrPath } from '@/ui/components/qr';

const picture = (code: boolean[][]): string =>
  code.map((row) => row.map((dark) => (dark ? '#' : '.')).join('')).join('\n');

/** Text of `length` bytes that differs for every length. */
const sample = (length: number): string =>
  Array.from({ length }, (_, i) => String.fromCharCode(33 + ((i * 7 + length * 13) % 90))).join('');

describe('the QR code of a room link', () => {
  it('is the code a room of the published game shows', () => {
    // Read back with OpenCV and jsQR, and equal to python-qrcode's code square for square.
    expect(picture(qrCode('https://mkrisztian27.github.io/racing/?r=ABCDE')!)).toBe(
      `
#######......#..########..#######
#.....#..#..######...##...#.....#
#.###.#.#.#.##.#.#####.##.#.###.#
#.###.#.##.##.#.#..####.#.#.###.#
#.###.#.##.###.#..#.......#.###.#
#.....#.###.######..#.....#.....#
#######.#.#.#.#.#.#.#.#.#.#######
........#.#...##.....#.##........
#.#####..#..##.#.#....#...#####..
.....#.....##...#.##.###..##.##.#
#.##.###..#....#..#.###..##.#.##.
####.#...##.#.#.#..####.###.####.
#.....#....##.....#..#.###..##...
#.##....#...#.####..##...###..###
#.##..#.#####.#...##.##.###.##.#.
####.#.########.#..###.####.###..
.#..###.#####.#..#.##.#.##.##...#
.##.#...##.####..#.#...#..##.##.#
...#.##.#..#..##.#....#.#..##.##.
..###...#####....###...##.#####.#
.##..##....#...##...###.#..###...
#...#..#...##..#..#......###....#
#.##.###.##.##.##...##...##.####.
#...##........##..#..##.##...##.#
#.#...##.##....#.#..#.#.#####..##
........#....##.#.##.#.##...#.###
#######...#.#..##.#..#.##.#.#.##.
#.....#.#.#....##..######...#####
#.###.#.###.#.##..##.#..######.##
#.###.#.#..#######..####.#..##..#
#.###.#.###.##....##.#....##.....
#.....#...##....#.#####.###.###..
#######.##.#.##.##.#..####.#...#.
`.trim(),
    );
  });

  it('is right for every length it takes: 1 to 180 bytes, in nine sizes', () => {
    // The sum over the 180 codes that were compared with python-qrcode's and read back with jsQR.
    let sum = 0x811c9dc5;
    const sizes = new Set<number>();
    for (let length = 1; length <= 180; length++) {
      const code = qrCode(sample(length))!;
      sizes.add(code.length);
      for (const c of picture(code).replaceAll('#', '1').replaceAll('.', '0') + '\n') {
        sum = Math.imul(sum ^ c.charCodeAt(0), 0x01000193) >>> 0;
      }
    }
    expect([...sizes]).toEqual([21, 25, 29, 33, 37, 41, 45, 49, 53]);
    expect(sum).toBe(0xd11a8df1);
  });

  it('gives no code rather than a wrong one when the text is too long', () => {
    expect(qrCode(sample(180))).not.toBeNull();
    expect(qrCode(sample(181))).toBeNull();
    // (bytes count, not letters)
    expect(qrCode('é'.repeat(91))).toBeNull();
  });

  it('draws every dark square once, and nothing in the light border', () => {
    const code = qrCode('https://example.org/racing/?r=ABQ7K')!;
    const size = code.length + 2 * QR_MARGIN;
    const drawn = Array.from({ length: size }, () => new Array<number>(size).fill(0));
    const runs = [...qrPath(code).matchAll(/M(\d+) (\d+)h(\d+)v1H(\d+)z/g)];
    expect(runs.map((r) => r[0]).join('')).toBe(qrPath(code));
    for (const [, x, y, width, back] of runs) {
      expect(back).toBe(x);
      for (let i = 0; i < Number(width); i++) drawn[Number(y)]![Number(x) + i]!++;
    }
    drawn.forEach((row, y) =>
      row.forEach((times, x) => expect(times).toBe(code[y - QR_MARGIN]?.[x - QR_MARGIN] ? 1 : 0)),
    );
  });
});

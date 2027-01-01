import { InstancedMesh, Mesh, type Object3D } from 'three';
import { it } from 'vitest';
import { findRoadIntrusions } from '@/render/scenery/common/roadcheck';
import { buildMegacityScenery } from '@/render/scenery/megacity';
import { buildTrack } from '@/sim/track/build';
import { megacity } from '@/tracks/megacity';
it('report', () => {
  const track = buildTrack(megacity);
  for (const quality of ['low', 'medium', 'high'] as const) {
    const t0 = performance.now();
    const s = buildMegacityScenery({ track, quality });
    const ms = performance.now() - t0;
    const lines: string[] = [];
    let total = 0; let objects = 0;
    s.group.traverse((o: Object3D) => {
      if (o instanceof Mesh) { const idx = o.geometry.getIndex(); const n = (idx ? idx.count : o.geometry.getAttribute('position').count) / 3 * (o instanceof InstancedMesh ? o.count : 1); total += n; objects++; lines.push(`${o.name}:${n}`); } else if (o !== s.group) { objects++; lines.push(o.name); }
    });
    console.log(quality, 'objects', objects, 'tris', total, 'ms', ms.toFixed(0), lines.join(' '), JSON.stringify(findRoadIntrusions(track, s.group).slice(0, 6)));
  }
});

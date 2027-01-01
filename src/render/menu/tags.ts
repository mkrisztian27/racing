/**
 * Name tags for the racers in the lobby: a dark pill with the racer's name and a border in the
 * seat's colour, standing on the deck in front of each kart. All of them are drawn into one small
 * canvas (only when a name or a seat changes) and shown with one draw call.
 */
import { BufferAttribute, BufferGeometry, CanvasTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, SRGBColorSpace } from 'three';

const CELL_W = 384;
const CELL_H = 72;
const COLS = 2;
/** Metres. */
const TAG_W = 2.06;
const TAG_H = (TAG_W * CELL_H) / CELL_W;

export interface NameTag {
  name: string;
  color: string;
  x: number;
  z: number;
}

export interface Tags {
  readonly mesh: Mesh;
  /** Shows these tags; nothing is redrawn when nothing changed. */
  set(tags: readonly NameTag[]): void;
  dispose(): void;
}

export function createTags(capacity: number): Tags {
  const rows = Math.ceil(capacity / COLS);
  const canvas = document.createElement('canvas');
  canvas.width = CELL_W * COLS;
  canvas.height = CELL_H * rows;
  const ctx = canvas.getContext('2d');
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;

  const position = new Float32Array(capacity * 12);
  const uv = new Float32Array(capacity * 8);
  const index: number[] = [];
  for (let i = 0; i < capacity; i++) {
    const u0 = (i % COLS) / COLS;
    const v1 = 1 - Math.floor(i / COLS) / rows;
    const u1 = u0 + 1 / COLS;
    const v0 = v1 - 1 / rows;
    uv.set([u0, v0, u1, v0, u1, v1, u0, v1], i * 8);
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  }
  const geometry = new BufferGeometry();
  const positions = new BufferAttribute(position, 3);
  geometry.setAttribute('position', positions);
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  const material = new MeshBasicMaterial({ name: 'menu-tags', map: texture, transparent: true, depthWrite: false, toneMapped: false, fog: false });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'menu-tags';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.visible = false;
  let drawn = '';

  function pill(i: number, tag: NameTag): void {
    if (!ctx) return;
    const x = (i % COLS) * CELL_W;
    const y = Math.floor(i / COLS) * CELL_H;
    const pad = 5;
    const r = (CELL_H - pad * 2) / 2;
    ctx.font = '800 38px system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    let text = tag.name.trim() || 'Racer';
    const most = CELL_W - pad * 2 - 44;
    if (ctx.measureText(text).width > most) {
      while (text.length > 1 && ctx.measureText(`${text}…`).width > most) text = text.slice(0, -1);
      text = `${text.trimEnd()}…`;
    }
    const half = Math.min(CELL_W / 2 - pad, Math.max(70, ctx.measureText(text).width / 2 + 26));
    const cx = x + CELL_W / 2;
    const cy = y + CELL_H / 2;
    ctx.beginPath();
    ctx.moveTo(cx - half + r, cy - r);
    ctx.lineTo(cx + half - r, cy - r);
    ctx.arc(cx + half - r, cy, r, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(cx - half + r, cy + r);
    ctx.arc(cx - half + r, cy, r, Math.PI / 2, (Math.PI * 3) / 2);
    ctx.closePath();
    ctx.fillStyle = 'rgba(7, 9, 28, 0.86)';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = tag.color;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, cx, cy + 2);
  }

  return {
    mesh,
    set(tags) {
      const count = Math.min(tags.length, capacity);
      let key = '';
      for (let i = 0; i < count; i++) {
        const tag = tags[i] as NameTag;
        key += `${tag.name}\n${tag.color}\n${tag.x}\n${tag.z}\n`;
      }
      mesh.visible = count > 0;
      if (key === drawn) return;
      drawn = key;
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < count; i++) {
        const tag = tags[i] as NameTag;
        pill(i, tag);
        // upright, facing the camera, leaning back a little
        const y0 = 0.16;
        const y1 = y0 + TAG_H;
        const lean = 0.06;
        position.set([tag.x - TAG_W / 2, y0, tag.z + lean, tag.x + TAG_W / 2, y0, tag.z + lean, tag.x + TAG_W / 2, y1, tag.z - lean, tag.x - TAG_W / 2, y1, tag.z - lean], i * 12);
      }
      positions.needsUpdate = true;
      geometry.setDrawRange(0, count * 6);
      texture.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}

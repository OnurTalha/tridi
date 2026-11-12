import type { MeshBuilder } from './mesh.ts';

export function parseObj(text: string, mb: MeshBuilder): void {
  const verts: number[] = [];
  mb.beginPart();
  mb.beginMesh(1);

  const index = (token: string): number => {
    const i = parseInt(token, 10); // "12/4/7" -> 12
    if (!Number.isFinite(i) || i === 0) return -1;
    return i > 0 ? i - 1 : verts.length / 3 + i;
  };

  let start = 0;
  while (start < text.length) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    const line = text.slice(start, end).trim();
    start = end + 1;

    if (line.startsWith('v ')) {
      const p = line.split(/\s+/);
      verts.push(Number(p[1]), Number(p[2]), Number(p[3]));
    } else if (line.startsWith('f ')) {
      const idx = line.split(/\s+/).slice(1).map(index);
      if (idx.some((i) => i < 0 || i * 3 + 2 >= verts.length)) continue;
      for (let k = 1; k + 1 < idx.length; k++) {
        const a = idx[0] * 3, b = idx[k] * 3, c = idx[k + 1] * 3;
        mb.add(verts[a], verts[a + 1], verts[a + 2], verts[b], verts[b + 1], verts[b + 2], verts[c], verts[c + 1], verts[c + 2]);
      }
    }
  }
  mb.endMesh();
  mb.endPart();
}

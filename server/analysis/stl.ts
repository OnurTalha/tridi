import type { MeshBuilder } from './mesh.ts';

function looksBinary(buf: Buffer): boolean {
  if (buf.length < 84) return false;
  const count = buf.readUInt32LE(80);
  if (84 + count * 50 === buf.length) return true;
  const head = buf.subarray(0, Math.min(buf.length, 2048)).toString('latin1');
  if (/^\s*solid\b/.test(head) && /facet\s+normal|endsolid/.test(head)) return false;
  return count > 0 && 84 + count * 50 <= buf.length;
}

export function parseStl(buf: Buffer, mb: MeshBuilder): void {
  mb.beginPart();
  mb.beginMesh(1);
  if (looksBinary(buf)) {
    const count = buf.readUInt32LE(80);
    for (let i = 0, o = 84; i < count && o + 50 <= buf.length; i++, o += 50) {
      const v = o + 12;
      mb.add(
        buf.readFloatLE(v), buf.readFloatLE(v + 4), buf.readFloatLE(v + 8),
        buf.readFloatLE(v + 12), buf.readFloatLE(v + 16), buf.readFloatLE(v + 20),
        buf.readFloatLE(v + 24), buf.readFloatLE(v + 28), buf.readFloatLE(v + 32),
      );
    }
  } else {
    const text = buf.toString('latin1');
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    const v: number[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      v.push(Number(m[1]), Number(m[2]), Number(m[3]));
      if (v.length === 9) {
        mb.add(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8]);
        v.length = 0;
      }
    }
  }
  mb.endMesh();
  mb.endPart();
}

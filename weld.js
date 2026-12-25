// Łączy jednakowe wierzchołki siatki. Modele z 3MF mają po trzy osobne wierzchołki na trójkąt, a połączone
// zajmują kilka razy mniej pamięci karty graficznej, na podglądzie i w renderze.
import * as THREE from 'three';

export function weld(g) {
  const names = Object.keys(g.attributes), n = g.attributes.position.count; if (g.index || Object.keys(g.morphAttributes).length || names.some(k => g.attributes[k].isInterleavedBufferAttribute)) return g;
  const keys = names.map(k => { // porównywane są liczby zaokrąglone, bo normalne z różnych trójkątów różnią się na ostatnich miejscach
    const a = g.attributes[k], src = a.array, out = new Int32Array(src.length), bits = k === 'position' && src instanceof Float32Array ? new Int32Array(src.buffer, src.byteOffset, src.length) : null, f = src instanceof Float32Array ? k === 'normal' ? 1000 : 65536 : 1;
    if (bits) out.set(bits); else for (let i = 0; i < src.length; i++) out[i] = Math.round(src[i] * f); return [out, a.itemSize];
  });
  let size = 1; while (size < n * 2) size *= 2; const table = new Int32Array(size).fill(-1), index = new Uint32Array(n), kept = new Uint32Array(n); let count = 0;
  for (let i = 0; i < n; i++) {
    let h = 17; for (const [a, s] of keys) for (let j = 0; j < s; j++) { h = Math.imul(h ^ a[i * s + j], 0x9e3779b1); h ^= h >>> 15; }
    for (let at = h & (size - 1); ; at = (at + 1) & (size - 1)) {
      const id = table[at]; if (id < 0) { table[at] = count; kept[count] = i; index[i] = count++; break; }
      const o = kept[id]; let same = true; for (const [a, s] of keys) { for (let j = 0; same && j < s; j++) same = a[i * s + j] === a[o * s + j]; if (!same) break; }
      if (same) { index[i] = id; break; }
    }
  }
  const out = new THREE.BufferGeometry(); out.name = g.name; out.userData = g.userData; g.groups.forEach(p => out.addGroup(p.start, p.count, p.materialIndex));
  for (const k of names) { const a = g.attributes[k], s = a.itemSize, d = new a.array.constructor(count * s); for (let i = 0; i < count; i++) for (let j = 0; j < s; j++) d[i * s + j] = a.array[kept[i] * s + j]; out.setAttribute(k, new THREE.BufferAttribute(d, s, a.normalized)); }
  out.setIndex(new THREE.BufferAttribute(count < 65536 ? new Uint16Array(index) : index, 1)); return out;
}

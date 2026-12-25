// Tło studyjne (cyklorama): płaska podłoga, która za modelem łagodnie zawija się w pionową ścianę bez widocznego
// kąta. Zawsze stoi za modelem, patrząc od kamery. Na ścianie świeci miękka plama światła.
import * as THREE from 'three';

const FRONT = 14, BACK = 4.2, BEND = 2.6, HIGH = 13, SIDE = 17; // jednostki sceny; model ma około 2
function shape() {
  const line = [[FRONT, 0, 0, 1]], flat = BACK - BEND, bend = 40; // z, y, normalna z, normalna y
  line.push([-flat, 0, 0, 1]); for (let i = 1; i <= bend; i++) { const a = i / bend * Math.PI / 2; line.push([-flat - BEND * Math.sin(a), BEND * (1 - Math.cos(a)), Math.sin(a), Math.cos(a)]); }
  line.push([-BACK, HIGH, 1, 0]);
  const pos = [], nor = [], uv = [], idx = []; let run = 0; const len = line.map((p, i) => i ? run += Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0);
  line.forEach(([z, y, nz, ny], i) => { for (const s of [-1, 1]) { pos.push(s * SIDE, y, z); nor.push(0, ny, nz); uv.push(s / 2 + 0.5, len[i] / run); } if (i) { const a = 2 * i - 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  g.userData = { run, wall: len[1] + BEND * Math.PI / 2 }; return g;
}
// miękka plama nisko za modelem, słabsza smuga z boku i lekki odblask na podłodze
function lightMap({ run, wall }) {
  const N = 512, d = new Uint8Array(N * N * 4), blob = (x, y, a, b) => Math.exp(-(x * x) / (a * a) - (y * y) / (b * b));
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = ((i + 0.5) / N * 2 - 1) * SIDE, y = (j + 0.5) / N * run - wall + BEND, k = (j * N + i) * 4, t = x * 0.86 + (y - 2.2) * 0.5, s = -x * 0.5 + (y - 2.2) * 0.86;
    const v = 0.78 * blob(x + 0.4, y - 0.5, 3.4, 2.3) + 0.2 * blob(x + 0.4, y - 1, 8, 4.5) + 0.16 * blob(t - 2.6, s, 1.3, 4);
    d[k] = d[k + 1] = d[k + 2] = Math.min(255, Math.floor(255 * Math.min(1, v) ** (1 / 2.2) + Math.random())); d[k + 3] = 255;
  }
  const t = new THREE.DataTexture(d, N, N); t.colorSpace = THREE.SRGBColorSpace; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}
export function makeStudio() {
  const g = shape(), m = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ roughness: 0.85, metalness: 0, emissiveMap: lightMap(g.userData) }));
  m.receiveShadow = true; m.castShadow = m.material.castShadow = false; // ściana nie zasłania światła otoczenia, tak jak w studiu z lampami przed tłem
  m.visible = false; m.position.y = -0.002; return m;
}
// ustawia tło za modelem względem kamery; true, gdy się obróciło
export function faceStudio(mesh, camera, target) {
  const x = camera.position.x - target.x, z = camera.position.z - target.z; if (Math.hypot(x, z) < 0.15) return false;
  const a = Math.atan2(x, z), was = mesh.rotation.y; mesh.rotation.y = a; mesh.updateMatrixWorld(); return Math.abs(Math.atan2(Math.sin(a - was), Math.cos(a - was))) > 0.01;
}

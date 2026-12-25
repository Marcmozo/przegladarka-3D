// Wczytywanie OBJ: materiały z MTL (także zapis PBR), tekstury z tej samej paczki, gładkie normalne i styczne do map normalnych.
import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { assets, baseOf, extOf, dress } from './pack.js';
import { weld } from './weld.js';
import { tangents } from './gltf.js';

export async function readObj(buf, extra) {
  const text = new TextDecoder().decode(buf), loader = new OBJLoader(), pack = await assets(extra), asked = [...text.matchAll(/^mtllib\s+(.+?)\s*$/gm)].map(m => baseOf(m[1]).toLowerCase()), lost = new Set();
  const mtls = extra.filter(f => extOf(f.name) === 'mtl'), hits = mtls.filter(f => asked.includes(baseOf(f.name).toLowerCase())), use = hits.length ? hits : mtls; let made = null;
  if (use.length) {
    made = new MTLLoader(pack.manager).parse((await Promise.all(use.map(f => f.text()))).join('\n'), '');
    for (const [name, i] of Object.entries(made.materialsInfo)) for (const k of Object.keys(i)) if (/^(map_|bump|disp|norm|refl)/.test(k)) { // ścieżki do plików, których w paczce nie ma, nie mogą zasłonić dopasowania po nazwie
      const file = String(i[k]).trim().split(/\s+-|\s+(?=\S+$)/).pop(); if (/^refl|^disp/.test(k)) delete i[k]; else if (!pack.has(file) && !pack.has(String(i[k]).trim())) { lost.add(baseOf(file)); delete i[k]; }
    }
    made.preload(); loader.setMaterials(made);
  }
  const root = loader.parse(text); if (!/^\s*f\s/m.test(text)) throw new Error('Ten OBJ nie zawiera powierzchni, tylko punkty albo linie.');
  const mats = new Map(), meshes = [], off = []; root.traverse(o => { if (o.isMesh) meshes.push(o); else if (o.isLine || o.isPoints) off.push(o); }); off.forEach(o => o.removeFromParent());
  const conv = m => { if (!mats.has(m)) mats.set(m, physical(m, made?.materialsInfo[m.name] || {}, pack, !!made)); return mats.get(m); };
  for (const o of meshes) o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
  const found = await dress(root, pack, true); await pack.wait(); pack.free();
  const bare = !/^vn\s/m.test(text);
  for (const o of meshes) {
    if (bare) { const n = o.geometry.attributes.position.count / 3; if (n < 4e5) o.geometry = toCreasedNormals(o.geometry, 0.7); else smooth(o.geometry); }
    if ([o.material].flat().some(m => m.normalMap)) await tangents(o, false);
    if (!Array.isArray(o.material)) o.geometry = weld(o.geometry);
  }
  const hints = found.length ? ['Tekstury dopasowane po nazwie: ' + found.slice(0, 4).join(', ') + (found.length > 4 ? ' i inne' : '') + '.'] : [];
  if (!made && asked.length) hints.push('Brakuje pliku ' + asked[0] + ' z materiałami. Wyślij go razem z OBJ w jednym ZIP.');
  return { root, clips: [], hints, missing: found.length ? [] : [...lost, ...pack.missing], pbr: 0 };
}
function physical(m, info, pack, listed) {
  const num = (k, d) => { const v = parseFloat(info[k]); return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d; }, ns = parseFloat(info.ns);
  const p = new THREE.MeshPhysicalMaterial({ name: m.name, color: listed && m.color ? m.color : 0xffffff, map: m.map || null, vertexColors: m.vertexColors, side: THREE.DoubleSide, metalness: num('pm', 0), roughness: num('pr', Number.isFinite(ns) ? Math.min(1, Math.max(0.12, Math.sqrt(2 / (ns + 2)))) : 0.8) });
  if (m.map && p.color.r + p.color.g + p.color.b < 0.01) p.color.set(0xffffff); // część programów zapisuje przy teksturze czarny kolor
  if (m.emissive && m.emissive.r + m.emissive.g + m.emissive.b > 0) { p.emissive = m.emissive; } if (m.emissiveMap) p.emissiveMap = m.emissiveMap;
  const load = v => { const t = new THREE.TextureLoader(pack.manager).load(String(v).trim().split(/\s+(?=\S+$)/).pop()); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  if (info.map_pr) { p.roughnessMap = load(info.map_pr); p.roughness = 1; } if (info.map_pm) { p.metalnessMap = load(info.map_pm); p.metalness = 1; }
  const bump = info.norm || info.map_kn || (/(normal|nrm|_n\.|nor[._])/i.test(info.map_bump || info.bump || '') ? info.map_bump || info.bump : ''); // wiele programów wpisuje mapę normalnych jako bump
  if (bump) { p.normalMap = m.normalMap || load(bump); p.normalMap.colorSpace = THREE.NoColorSpace; } else if (m.bumpMap) { p.bumpMap = m.bumpMap; p.bumpScale = m.bumpScale; }
  if (m.alphaMap) Object.assign(p, { alphaMap: m.alphaMap, transparent: true, alphaTest: 0.01 });
  else if (m.opacity < 0.9 && !m.map) Object.assign(p, { transmission: 1, roughness: Math.min(p.roughness, 0.05), metalness: 0, ior: Math.min(2.333, Math.max(1, parseFloat(info.ni) || 1.5)), side: THREE.FrontSide, userData: { clear: true } });
  return p;
}
function smooth(g) { // bardzo gęsta siatka: jedna uśredniona normalna na każdy punkt w przestrzeni
  const p = g.attributes.position.array, n = p.length / 3, bits = new Int32Array(p.buffer, p.byteOffset, p.length), id = new Uint32Array(n); let size = 1; while (size < n * 2) size *= 2; const table = new Int32Array(size).fill(-1), sum = new Float32Array(p.length);
  for (let i = 0; i < n; i++) { let h = 17; for (let j = 0; j < 3; j++) { h = Math.imul(h ^ bits[i * 3 + j], 0x9e3779b1); h ^= h >>> 15; } for (let at = h & (size - 1); ; at = (at + 1) & (size - 1)) { const o = table[at]; if (o < 0) { table[at] = i; id[i] = i; break; } if (bits[o * 3] === bits[i * 3] && bits[o * 3 + 1] === bits[i * 3 + 1] && bits[o * 3 + 2] === bits[i * 3 + 2]) { id[i] = o; break; } } }
  for (let i = 0; i < n; i += 3) { const a = i * 3, ux = p[a + 3] - p[a], uy = p[a + 4] - p[a + 1], uz = p[a + 5] - p[a + 2], vx = p[a + 6] - p[a], vy = p[a + 7] - p[a + 1], vz = p[a + 8] - p[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; for (let j = 0; j < 3; j++) { const k = id[i + j] * 3; sum[k] += x; sum[k + 1] += y; sum[k + 2] += z; } }
  const out = new Float32Array(p.length); for (let i = 0; i < n; i++) { const k = id[i] * 3, l = Math.hypot(sum[k], sum[k + 1], sum[k + 2]) || 1; for (let j = 0; j < 3; j++) out[i * 3 + j] = sum[k + j] / l; } g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
}

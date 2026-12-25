// Uzupełnienia do GLTFLoadera: sprawdzenie rozszerzeń przed wczytaniem, KHR_materials_diffuse_transmission,
// styczne MikkTSpace i zapis siatek, który rozumie render.
import * as THREE from 'three';

const DT = 'KHR_materials_diffuse_transmission';
const KNOWN = new Set([DT, ...['anisotropy', 'clearcoat', 'dispersion', 'emissive_strength', 'ior', 'iridescence', 'sheen', 'specular', 'transmission', 'unlit', 'volume'].map(n => 'KHR_materials_' + n),
  'KHR_draco_mesh_compression', 'KHR_lights_punctual', 'KHR_mesh_quantization', 'KHR_texture_basisu', 'KHR_texture_transform', 'KHR_meshopt_compression',
  'EXT_texture_webp', 'EXT_texture_avif', 'EXT_meshopt_compression', 'EXT_mesh_gpu_instancing']);

// Czyta sam opis z pliku, zanim ruszy właściwe wczytywanie. Zwraca listę nieznanych rozszerzeń.
export function checkGlb(buf) {
  const v = new DataView(buf); if (buf.byteLength < 20 || v.getUint32(0, true) !== 0x46546c67) throw new Error('To nie jest plik GLB albo jest uszkodzony.');
  if (v.getUint32(4, true) !== 2) throw new Error('To stara wersja GLB. Zapisz model jako glTF 2.0.');
  if (v.getUint32(8, true) > buf.byteLength || v.getUint32(12, true) + 20 > buf.byteLength) throw new Error('Plik GLB jest niepełny. Pobierz go jeszcze raz.');
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, v.getUint32(12, true))));
  const need = (json.extensionsRequired || []).filter(n => !KNOWN.has(n));
  if (need.length) throw new Error('Plik wymaga rozszerzenia, którego przeglądarka nie obsługuje: ' + need.join(', ') + '.');
  const odd = (json.extensionsUsed || []).filter(n => !KNOWN.has(n)); if (odd.length) console.warn('GLB: pominięte rozszerzenia: ' + odd.join(', '));
  return odd;
}

const plain = a => { // zwykła tablica liczb zmiennoprzecinkowych zamiast skwantowanej lub przeplatanej
  if (a.array instanceof Float32Array && !a.isInterleavedBufferAttribute && !a.normalized) return a;
  const s = a.itemSize, d = new Float32Array(a.count * s); for (let i = 0; i < a.count; i++) for (let j = 0; j < s; j++) d[i * s + j] = a.getComponent(i, j); return new THREE.BufferAttribute(d, s);
};
const needsTangents = m => m.normalMap || m.clearcoatNormalMap || m.anisotropy > 0;

export async function finishGlb(gltf) {
  const { parser, scene } = gltf, meshes = [], mats = new Map(), swap = new Map(); let mikk = null, far = false;
  scene.traverse(o => { if (o.isMesh) { meshes.push(o); for (const m of [o.material].flat()) mats.set(m, o); } });

  for (const m of mats.keys()) {
    const def = parser.json.materials?.[parser.associations.get(m)?.materials] || {}, x = def.extensions?.[DT];
    if (m.isMeshBasicMaterial) { // KHR_materials_unlit: świeci swoim kolorem i nie zależy od lamp
      const s = new THREE.MeshPhysicalMaterial({ name: m.name, color: 0x000000, map: m.map, roughness: 1, metalness: 0, specularIntensity: 0, emissive: m.color, emissiveMap: m.map, side: m.side, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, depthWrite: m.depthWrite }); swap.set(m, s); continue;
    }
    if (x && !m.isMeshPhysicalMaterial) { const s = new THREE.MeshPhysicalMaterial(); THREE.MeshStandardMaterial.prototype.copy.call(s, m); swap.set(m, s); }
    const to = swap.get(m) || m;
    if (x) {
      to.diffuseTransmission = x.diffuseTransmissionFactor ?? 0; to.diffuseTransmissionColor = new THREE.Color().setRGB(...(x.diffuseTransmissionColorFactor || [1, 1, 1]), THREE.LinearSRGBColorSpace);
      const wait = []; if (x.diffuseTransmissionTexture) wait.push(parser.assignTexture(to, 'diffuseTransmissionMap', x.diffuseTransmissionTexture)); if (x.diffuseTransmissionColorTexture) wait.push(parser.assignTexture(to, 'diffuseTransmissionColorMap', x.diffuseTransmissionColorTexture, THREE.SRGBColorSpace)); await Promise.all(wait);
      if (to.diffuseTransmission > 0) glow(to);
    }
    for (const [k, v] of Object.entries(to)) if (v?.isTexture && k !== 'aoMap' && v.channel > 1) far = true;
  }
  for (const o of meshes) if (swap.size) o.material = Array.isArray(o.material) ? o.material.map(m => swap.get(m) || m) : swap.get(o.material) || o.material;

  const done = new Map(), upright = new Set();
  for (const o of meshes) {
    const g = o.geometry, list = [o.material].flat(), want = list.some(needsTangents);
    if (done.has(g)) { o.geometry = done.get(g); continue; }
    for (const k of ['position', 'normal', 'tangent', 'uv', 'uv1', 'color']) if (g.attributes[k]) g.setAttribute(k, plain(g.attributes[k]));
    const m = list.find(needsTangents), set = (m?.normalMap || m?.clearcoatNormalMap || m?.anisotropyMap)?.channel === 1 ? 'uv1' : 'uv';
    let out = g;
    if (want && !g.attributes.tangent && g.attributes.normal && g.attributes[set] && !Object.keys(g.morphAttributes).length) {
      if (!mikk) { mikk = await import('three/addons/libs/mikktspace.module.js'); await mikk.ready; }
      const [{ computeMikkTSpaceTangents }, { weld }] = await Promise.all([import('three/addons/utils/BufferGeometryUtils.js'), import('./weld.js')]);
      const was = g.attributes.uv; if (set === 'uv1') g.setAttribute('uv', g.attributes.uv1);
      const flat = g.index ? g.toNonIndexed() : g.clone(); computeMikkTSpaceTangents(flat, mikk); if (set === 'uv1') was ? flat.setAttribute('uv', g.index ? new THREE.BufferAttribute(spread(was, g.index), 2) : was) : flat.deleteAttribute('uv'), was ? g.setAttribute('uv', was) : g.deleteAttribute('uv');
      out = weld(flat); if (out !== g) { out.name = g.name; out.userData = g.userData; g.dispose(); }
      for (const m of list) if (!upright.has(m)) { upright.add(m); m.normalScale.y *= -1; m.clearcoatNormalScale && (m.clearcoatNormalScale.y *= -1); } // loader odwraca zieleń, gdy pliku brakuje stycznych; teraz już są
    }
    done.set(g, out); o.geometry = out;
  }
  return far ? ['Część tekstur używa trzeciego zestawu współrzędnych, którego render nie czyta.'] : [];
}
function spread(a, index) { const d = new Float32Array(index.count * 2); for (let i = 0; i < index.count; i++) { d[i * 2] = a.getX(index.getX(i)); d[i * 2 + 1] = a.getY(index.getX(i)); } return d; }

// Prześwit na podglądzie: światło padające z tyłu dodane jako rozproszone, z własnym kolorem.
function glow(m) {
  const u = { dtFactor: { get value() { return m.diffuseTransmission; } }, dtColor: { get value() { return m.diffuseTransmissionColor; } }, dtMap: { get value() { return m.diffuseTransmissionMap || null; } }, dtColorMap: { get value() { return m.diffuseTransmissionColorMap || null; } }, dtMapUv: { value: new THREE.Matrix3() }, dtColorMapUv: { value: new THREE.Matrix3() } };
  const a = m.diffuseTransmissionMap, b = m.diffuseTransmissionColorMap; for (const [t, k] of [[a, 'dtMapUv'], [b, 'dtColorMapUv']]) if (t) { t.updateMatrix(); u[k].value.copy(t.matrix); }
  if (a?.channel || b?.channel) m.defines.USE_UV1 = '';
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u);
    if (a || b) { s.vertexShader = s.vertexShader.replace('#include <uv_pars_vertex>', '#include <uv_pars_vertex>\nvarying vec2 vDt, vDtc; uniform mat3 dtMapUv, dtColorMapUv;').replace('#include <uv_vertex>', `#include <uv_vertex>\nvDt = (dtMapUv * vec3(${a?.channel ? 'uv1' : 'uv'}, 1.0)).xy; vDtc = (dtColorMapUv * vec3(${b?.channel ? 'uv1' : 'uv'}, 1.0)).xy;`); }
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float dtFactor; uniform vec3 dtColor; ${a || b ? 'varying vec2 vDt, vDtc;' : ''} ${a ? 'uniform sampler2D dtMap;' : ''} ${b ? 'uniform sampler2D dtColorMap;' : ''}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        float dtK = dtFactor${a ? ' * texture2D(dtMap, vDt).a' : ''}; vec3 dtC = dtColor${b ? ' * texture2D(dtColorMap, vDtc).rgb' : ''} * dtK * (1.0 - metalnessFactor) * RECIPROCAL_PI; material.diffuseColor *= 1.0 - dtK; material.diffuseContribution *= 1.0 - dtK;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { vec3 back = ambientLightColor;
          #if NUM_DIR_LIGHTS > 0
            for (int i = 0; i < NUM_DIR_LIGHTS; i++) back += directionalLights[i].color * saturate(dot(-normal, directionalLights[i].direction));
          #endif
          #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
            back += getIBLIrradiance(-normal);
          #endif
          reflectedLight.indirectDiffuse += back * dtC; }`);
  };
  m.customProgramCacheKey = () => 'przeswit' + !!a + (a?.channel | 0) + !!b + (b?.channel | 0); m.needsUpdate = true;
}

// Styczne do map normalnych dla siatki spoza GLB; bez nich render pomija taką mapę. negate: układ współrzędnych GLB (v w dół).
let toolkit = null;
export async function tangents(o, negate) {
  const g = o.geometry; if (g.attributes.tangent || !g.attributes.uv || !g.attributes.normal) return;
  toolkit ??= await import('three/addons/libs/mikktspace.module.js'); await toolkit.ready; const { computeMikkTSpaceTangents } = await import('three/addons/utils/BufferGeometryUtils.js');
  const flat = g.index ? g.toNonIndexed() : g; if (flat !== g) g.groups.forEach(p => flat.groups.some(q => q.start === p.start) || flat.addGroup(p.start, p.count, p.materialIndex)); computeMikkTSpaceTangents(flat, toolkit, negate); o.geometry = flat;
}

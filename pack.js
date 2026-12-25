// Pliki, które należą do jednego modelu: rozpakowanie ZIP, wybór modelu, odnajdywanie tekstur i dopasowanie ich po nazwie.
import * as THREE from 'three';

export const MODELS = ['glb', 'gltf', 'fbx', 'obj', 'step', 'stp', '3mf']; // w tej kolejności wybiera się model, gdy w paczce jest ich kilka
export const extOf = n => /\.(\w+)$/.exec(n)?.[1].toLowerCase() || '';
export const baseOf = n => n.split(/[\\/]/).pop();
const IMAGE = /\.(jpe?g|png|webp|avif|gif|bmp|tga)$/i;
const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', bmp: 'image/bmp' };

// Każdy ZIP z listy zamienia na pliki, które ma w środku. Nazwą pliku jest cała ścieżka w paczce.
export async function unpack(files) {
  const { unzipSync } = await import('three/addons/libs/fflate.module.js'), out = [];
  const open = (buf, deep) => {
    let sum = 0, locked = false, got; const bytes = new Uint8Array(buf);
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('To nie jest plik ZIP albo jest uszkodzony.');
    for (let i = 0; i + 8 < Math.min(bytes.length, 1e5); i++) if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 3 && bytes[i + 3] === 4) { locked = !!(bytes[i + 6] & 1); if (locked) break; }
    if (locked) throw new Error('Ten ZIP jest zabezpieczony hasłem. Rozpakuj go i spakuj bez hasła.');
    try {
      got = unzipSync(bytes, { filter: f => {
        const n = f.name; if (/(^|\/)(__MACOSX|\.)/.test(n) || !(MODELS.includes(extOf(n)) || IMAGE.test(n) || /\.(mtl|bin|zip)$/i.test(n))) return false;
        sum += f.originalSize; if (sum > 1.5e9) throw new Error('za duży'); return true;
      } });
    } catch (e) { console.warn(e); throw new Error(/za duży/.test(e.message) ? 'Po rozpakowaniu ten ZIP ma ponad 1,5 GB. To za dużo dla przeglądarki.' : 'Tego pliku ZIP nie da się rozpakować. Może być niepełny albo spakowany nietypową metodą.'); }
    for (const [n, d] of Object.entries(got)) if (extOf(n) === 'zip') { if (deep < 2) open(d, deep + 1); } else out.push(new File([d], n, { type: TYPES[extOf(n)] || '' }));
  };
  for (const f of files) if (extOf(f.name) === 'zip') open(await f.arrayBuffer(), 0); else out.push(f);
  return out;
}
// Modele z listy, najlepszy pierwszy: najpierw format, potem wielkość.
export const modelsOf = files => files.filter(f => MODELS.includes(extOf(f.name))).sort((a, b) => MODELS.indexOf(extOf(a.name)) - MODELS.indexOf(extOf(b.name)) || b.size - a.size);

// Tekstury z listy plików pod adresami, o które pyta loader. Najpierw liczy się cała ścieżka, potem sama nazwa.
export async function assets(extra) {
  const urls = new Map(), names = new Map(), used = new Set(), missing = new Set(), norm = s => { let n = s; try { n = decodeURIComponent(s); } catch { /* nazwa ze znakiem % */ } return n.replace(/\\/g, '/').replace(/^(\.\/)+/, '').toLowerCase(); };
  for (const f of extra) {
    if (!IMAGE.test(f.name)) continue; let blob = f;
    if (/\.tga$/i.test(f.name)) {
      const { TGALoader } = await import('three/addons/loaders/TGALoader.js');
      const t = new TGALoader().parse(await f.arrayBuffer()), c = document.createElement('canvas'); c.width = t.width; c.height = t.height;
      c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(t.data), t.width, t.height), 0, 0); blob = await new Promise(r => c.toBlob(r));
    }
    const u = URL.createObjectURL(blob), n = norm(f.name); urls.set(n, u); names.set(u, f.name); if (!urls.has(baseOf(n))) urls.set(baseOf(n), u);
  }
  const find = u => { const n = norm(u); if (urls.has(n)) return urls.get(n); for (const [k, v] of urls) if (k.includes('/') && (k.endsWith('/' + n) || n.endsWith('/' + k))) return v; return urls.get(baseOf(n)); };
  const manager = new THREE.LoadingManager(); let busy = false, ready; const done = new Promise(r => { ready = r; }); manager.onStart = () => { busy = true; }; manager.onLoad = () => ready();
  manager.addHandler(/\.tga$/i, new THREE.TextureLoader(manager));
  manager.setURLModifier(u => {
    if (/^(blob|data):/.test(u)) return u; const hit = find(u); if (hit) { used.add(hit); return hit; }
    missing.add(baseOf(norm(u))); return 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';
  });
  return { manager, missing, has: u => !!find(u), loose: () => [...names].filter(([u]) => !used.has(u)).map(([url, name]) => ({ url, name })),
    wait: () => busy ? Promise.race([done, new Promise(r => setTimeout(r, 20000))]) : Promise.resolve(), free: () => names.forEach((_, u) => URL.revokeObjectURL(u)) };
}

/* ---------- tekstury, o których plik modelu nie wspomina ---------- */
const ROLES = [['orm', 'orm|arm|rma|occlusionroughnessmetallic|metallicroughness|metalrough'], ['normal', 'normal|normals|normalmap|normalgl|normaldx|nrm|norm|nor|nor gl|nor dx|n'], ['rough', 'roughness|rough|rgh|r'], ['metal', 'metallic|metalness|metal|mtl|m'], ['ao', 'ao|occlusion|ambientocclusion|ambient occlusion'], ['emissive', 'emissive|emission|emit|emissivecolor'], ['alpha', 'opacity|alpha|transparency'], ['map', 'diffuse|diff|albedo|base color|basecolor|base colour|basecolour|color|colour|col|kd|bc|d|texture|tex']].map(([k, r]) => [k, new RegExp('(?:^| )(?:' + r + ')$')]);
export function describe(name) { // "tex_u0_v0_diffuse.jpg" → rola, kafelek tekstury i nazwa zestawu
  let s = baseOf(name).replace(/\.\w+$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(), tile = null;
  s = s.replace(/[ _.-]?u(\d+)[ _.-]?v(\d+)/, (_, u, v) => { tile = [+u, +v]; return ' '; }).replace(/[ _.-](1\d{3})(?=$|[ _.-])/, (_, n) => { if (n > 1100) return _; tile ??= [(n - 1001) % 10, Math.floor((n - 1001) / 10)]; return ' '; });
  s = s.replace(/[ _.-]+/g, ' ').replace(/ (\d+k|\d{3,5}|\d{3,5}x\d{3,5})(?= |$)/g, '').trim();
  for (const [role, re] of ROLES) if (re.test(s)) return { role, tile, dx: /dx$/.test(s), set: s.replace(re, '').trim() };
  return { role: '', tile, set: s };
}
// Uzupełnia w materiałach brakujące mapy zdjęciami z paczki, których model sam nie wskazał. flip: układ współrzędnych OBJ (v w górę).
export async function dress(root, pack, flip) {
  const list = pack.loose().map(t => ({ ...t, ...describe(t.name) })); if (!list.length) return [];
  const meshes = []; root.traverse(o => { if (o.isMesh && o.geometry.attributes.uv) meshes.push(o); }); if (!meshes.length) return [];
  if (!list.some(t => t.role === 'map')) { const plain = list.filter(t => !t.role); if (plain.length === 1) plain[0].role = 'map'; }
  const known = list.filter(t => t.role); if (!known.length) return [];
  const mats = new Set(meshes.flatMap(o => [o.material].flat())), sets = [...new Set(known.map(t => t.set))], tiles = [...new Set(known.filter(t => t.tile).map(t => t.tile.join()))], key = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, ''), added = new Set(), cache = new Map();
  const load = (t, color) => { if (!cache.has(t.url)) cache.set(t.url, new THREE.TextureLoader(pack.manager).loadAsync(t.url).then(x => { x.flipY = flip; x.wrapS = x.wrapT = THREE.RepeatWrapping; x.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace; x.name = baseOf(t.name); x.needsUpdate = true; return x; }).catch(e => { console.warn('Tekstura się nie wczytała', t.name, e); return null; })); return cache.get(t.url); };
  // zestaw dla materiału: jedyny w paczce albo ten, którego nazwa pasuje do nazwy materiału lub siatki
  const setFor = (m, o) => sets.length === 1 ? sets[0] : sets.filter(s => key(s) && [m.name, o.name, o.parent?.name].some(n => key(n) && (key(n).includes(key(s)) || key(s).includes(key(n))))).sort((a, b) => b.length - a.length)[0] ?? (mats.size === 1 && !m.map ? known.find(t => t.role === 'map')?.set : undefined);
  const put = async (m, o, tile) => {
    const set = setFor(m, o); if (set === undefined) return; const pick = r => known.find(t => t.role === r && t.set === set && (!tile || !t.tile || t.tile.join() === tile));
    const use = async (r, color, f) => { const t = pick(r), x = t && await load(t, color); if (x) { f(x, t); added.add(baseOf(t.name)); m.needsUpdate = true; } };
    if (!m.map) await use('map', true, x => { m.map = x; m.color.set(0xffffff); });
    if (!m.normalMap) await use('normal', false, (x, t) => { m.normalMap = x; m.normalScale.set(1, (t.dx ? -1 : 1) * (flip || o.geometry.attributes.tangent ? 1 : -1)); });
    if (!m.roughnessMap) { await use('orm', false, x => { m.roughnessMap = m.metalnessMap = x; m.roughness = m.metalness = 1; }); if (!m.roughnessMap) await use('rough', false, x => { m.roughnessMap = x; m.roughness = 1; }); }
    if (!m.metalnessMap) await use('metal', false, x => { m.metalnessMap = x; m.metalness = 1; });
    if (!m.aoMap) await use('ao', false, x => { m.aoMap = x; });
    if (!m.emissiveMap) await use('emissive', true, x => { m.emissiveMap = x; m.emissive.set(0xffffff); });
    if (!m.alphaMap) await use('alpha', false, x => { m.alphaMap = x; m.transparent = true; m.alphaTest = 0.01; });
  };
  const seen = new Set();
  for (const o of meshes) {
    if (tiles.length > 1 && !Array.isArray(o.material) && !o.material.map) { await split(o, tiles, put); continue; }
    for (const m of [o.material].flat()) if (!seen.has(m)) { seen.add(m); await put(m, o, tiles[0]); }
  }
  return [...added];
}
// Skan z kilkoma teksturami u0_v0, u1_v0…: o teksturze trójkąta decyduje pole, w którym leżą jego współrzędne UV.
async function split(o, tiles, put) {
  const g = o.geometry, uv = g.attributes.uv, ix = g.index ? g.index.array : Uint32Array.from({ length: uv.count }, (_, i) => i), at = new Map(tiles.map((t, i) => [t, i])), bins = tiles.map(() => []);
  for (let i = 0; i < ix.length; i += 3) { const u = Math.floor((uv.getX(ix[i]) + uv.getX(ix[i + 1]) + uv.getX(ix[i + 2])) / 3), v = Math.floor((uv.getY(ix[i]) + uv.getY(ix[i + 1]) + uv.getY(ix[i + 2])) / 3); bins[at.get(u + ',' + Math.abs(v)) ?? 0].push(ix[i], ix[i + 1], ix[i + 2]); }
  const full = tiles.map((t, i) => [t, bins[i]]).filter(([, b]) => b.length), all = new Uint32Array(ix.length); let from = 0; g.clearGroups(); const mats = [];
  for (const [t, b] of full) { all.set(b, from); if (full.length > 1) g.addGroup(from, b.length, mats.length); from += b.length; const m = o.material.clone(); m.userData.tile = t; mats.push(m); await put(m, o, t); }
  g.setIndex(new THREE.BufferAttribute(all, 1)); o.material = mats.length > 1 ? mats : mats[0];
}

/* ---------- GLTF z osobnymi plikami ---------- */
// Składa .gltf i pliki .bin w jeden GLB. Tekstury zostają obok i trafiają do modelu tą samą drogą co przy GLB.
export async function toGlb(file, extra) {
  const json = JSON.parse(await file.text()), parts = [], base = []; let size = 0;
  for (const b of json.buffers || []) {
    let d; if (/^data:/.test(b.uri || '')) d = Uint8Array.from(atob(b.uri.split(',')[1]), c => c.charCodeAt(0));
    else { let n = b.uri || ''; try { n = decodeURIComponent(n); } catch { /* jw. */ } const f = extra.find(f => baseOf(f.name).toLowerCase() === baseOf(n).toLowerCase()); if (!f) throw new Error('Brakuje pliku ' + (baseOf(n) || '.bin') + '. Wyślij go razem z modelem, najlepiej w jednym ZIP.'); d = new Uint8Array(await f.arrayBuffer()); }
    base.push(size); parts.push(d, new Uint8Array(-d.length & 3)); size += d.length + (-d.length & 3);
  }
  for (const v of json.bufferViews || []) for (const x of [v, ...Object.values(v.extensions || {})]) if (Number.isInteger(x.buffer)) { x.byteOffset = (x.byteOffset || 0) + base[x.buffer]; x.buffer = 0; }
  if (size) json.buffers = [{ byteLength: size }]; const text = new TextEncoder().encode(JSON.stringify(json)), pad = new Uint8Array(-text.length & 3).fill(32), len = text.length + pad.length;
  const head = n => new Uint8Array(new Uint32Array(n).buffer), total = 20 + len + (size ? 8 + size : 0);
  return new Blob([head([0x46546c67, 2, total]), head([len, 0x4e4f534a]), text, pad, ...(size ? [head([size, 0x004e4942]), ...parts] : [])]).arrayBuffer();
}

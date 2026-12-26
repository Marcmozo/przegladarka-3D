// Pełna rozdzielczość tekstur w renderze.
// Do 4096 px tekstury leżą na karcie w całości. Powyżej na karcie są małe tekstury, a obok nich ostre strony po 128 px.
// Tryb „całe” wczytuje wszystkie strony. Tryb „ostre tylko w kadrze” tylko te, które widać, i tylko tak dokładne, jak pozwala
// rozdzielczość obrazu. Odbicia i światło spoza kadru korzystają wtedy z małych tekstur.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const PAGE = 128, EDGE = 2, SLOT = PAGE + 2 * EDGE, GRID = 128, ROWS = GRID + 1; // te same liczby są w sampleMap w lib/three-gpu-pathtracer.js
const tick = () => new Promise(r => setTimeout(r));
export const fullSize = t => { const d = t.source.full || t.image; return [d?.width || 0, d?.height || 0]; };
const paintable = d => d instanceof HTMLImageElement || d instanceof HTMLCanvasElement || (typeof ImageBitmap !== 'undefined' && d instanceof ImageBitmap);
const largest = t => Math.max(...fullSize(t));

export class Sharp {
  constructor(renderer, tracer, phone) {
    Object.assign(this, { renderer, tracer, phone, used: null });
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { map: { value: null }, root: { value: false } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
      fragmentShader: 'uniform sampler2D map; uniform bool root; varying vec2 at; void main() { gl_FragColor = texture2D( map, at ); if ( root ) gl_FragColor.rgb = sqrt( max( gl_FragColor.rgb, 0.0 ) ); }',
    }));
  }
  get array() { return this.tracer._pathTracer.material.textures; }
  get target() { return this.tracer._textureTarget; }
  set table(v) { this.tracer._pathTracer.material.detailLayer = v; }
  // Ustawia, jak duże warstwy ma założyć tracer. Trzeba wywołać przed setScene.
  setup({ mode, size }, meshes) {
    const t = this.tracer, top = this.renderer.capabilities.maxTextureSize; this.view = mode === 'view'; this.cap = size || GRID * PAGE;
    const poor = this.cap > 2048 && meshes.some(o => [o.material].flat().some(m => Object.values(m).some(x => x?.isTexture && x.source.full && Math.max(x.image.width, x.image.height) < Math.min(this.cap, largest(x))))); // podgląd ma mniejszą teksturę niż wybrana
    this.paged = this.view || this.cap > 4096 || poor; t.textureCap = this.paged ? Math.min(2048, this.cap) : Math.min(this.cap, top);
    t.textureBudget = this.phone ? (this.paged || this.cap <= 2048 ? 135e6 : 270e6) : this.paged ? 270e6 : 400e6; this.room = this.view ? (this.phone ? 135e6 : 340e6) : this.phone ? 700e6 : 1500e6; this.table = -1; if (!this.paged) t.extraLayers = 0;
  }
  // Po setScene: dokłada ostre strony. alive() mówi, czy render, dla którego to liczymy, nadal trwa.
  async fill(meshes, camera, w, h, alive) {
    const run = this.run = (this.run || 0) + 1, on = () => run === this.run && alive();
    if (this.paged) return this.pages(meshes, camera, w, h, on);
    const S = this.tracer.textureSize.x; this.used = { side: S, bytes: S * S * 4 * this.array.image.depth }; return true;
  }
  async pages(meshes, camera, w, h, on) {
    const t = this.tracer; let list = t._textures, S = t.textureSize.x; this.table = -1;
    const plan = this.view ? this.plan(meshes, camera, w, h, list, S) : this.choose(new Map(list.map((x, i) => [i, x]).filter(([i, x]) => i < Math.floor(S / GRID) * Math.floor(S / ROWS) && this.big(x, S)).map(([i, x]) => { const [W, H] = fullSize(x), f = new Float32Array(GRID * GRID).fill(99); for (let y = 0; y * PAGE < H; y++) f.fill(0, y * GRID, y * GRID + Math.ceil(W / PAGE)); return [i, f]; })), list, S); this.used = { side: S, bytes: S * S * 4 * list.length, pages: 0, best: 0 };
    if (!plan.pages.length) return true;
    const per = Math.floor(S / SLOT) ** 2, groups = [true, false].map(root => plan.pages.filter(p => (list[p.tex].colorSpace === THREE.SRGBColorSpace) === root)), need = 1 + groups.reduce((s, g) => s + Math.ceil(g.length / per), 0);
    if ((t.extraLayers || 0) < need || t.extraLayers > need * 2 + 2) { t.extraLayers = need; this.update(); list = t._textures; }
    const first = list.length, k = Math.floor(S / SLOT), across = Math.floor(S / GRID), table = new Uint8Array(S * S * 4), c = sheet(S), g = c.getContext('2d', { willReadFrequently: true }); let layer = first + 1, slot = 0;
    const cell = (i, x, y) => ((Math.floor(i / across) * ROWS + y) * S + (i % across) * GRID + x) * 4;
    for (const i of new Set(plan.pages.map(p => p.tex))) { const [W, H] = fullSize(list[i]); table.set([W & 255, W >> 8, H & 255, H >> 8], cell(i, 0, GRID)); }
    let src = null, from = null;
    try {
      for (const group of groups) {
        let tex = null;
        for (let n = 0; n < group.length; n++) {
          const p = group[n], x = list[p.tex], at = n % per; if (!at) { g.clearRect(0, 0, S, S); slot = (layer - first - 1) * per; }
          if (from !== x.source) { src?.close(); src = null; src = await open(x.source.full || x.image); from = x.source; if (!on()) return false; }
          const [W, H] = fullSize(x), q = 2 ** p.level, X = at % k * SLOT, Y = Math.floor(at / k) * SLOT, x0 = p.x * PAGE, y0 = p.y * PAGE;
          if (!p.x || !p.y || (x0 + SLOT) * q > W || (y0 + SLOT) * q > H) draw(g, src.image, x.flipY, W / q, H / q, x0, y0, PAGE, X, Y, SLOT); // przy brzegu tekstury marginesu nie ma skąd wziąć
          draw(g, src.image, x.flipY, W / q, H / q, x0 - EDGE, y0 - EDGE, SLOT, X, Y, SLOT);
          const s = slot + at; for (const [cx, cy] of p.cells) table.set([s & 255, s >> 8, p.level, 255], cell(p.tex, cx, cy));
          if (at === per - 1 || n === group.length - 1) { tex ??= stage(c, x, false); tex.needsUpdate = true; this.put(tex, layer++, 0, 0, S, S); await tick(); if (!on()) { tex.dispose(); return false; } }
        }
        tex?.dispose();
      }
    } finally { src?.close(); }
    const map = new THREE.DataTexture(table, S, S); map.needsUpdate = true; this.put(map, first, 0, 0, S, S); map.dispose();
    this.table = first; this.used = { side: S, bytes: S * S * 4 * this.array.image.depth, pages: plan.pages.length, best: plan.best, bias: plan.bias }; return true;
  }
  put(tex, layer, x, y, w, h) {
    const r = this.renderer, T = this.target, was = r.getRenderTarget(), clear = r.autoClear, m = this.quad.material; r.autoClear = false;
    T.viewport.set(x, y, w, h); m.uniforms.map.value = tex; m.uniforms.root.value = tex.colorSpace === THREE.SRGBColorSpace; r.setRenderTarget(T, layer); this.quad.render(r);
    T.viewport.set(0, 0, T.width, T.height); m.uniforms.map.value = null; r.setRenderTarget(was); r.autoClear = clear;
  }
  // Które strony tekstur widać z kamery i jak dokładne są potrzebne.
  plan(meshes, camera, w, h, list, S) {
    const layerOf = t => list.findIndex(x => x.source === t.source && x.colorSpace === t.colorSpace), probes = new Map(), wants = [null], most = Math.floor(S / GRID) * Math.floor(S / ROWS);
    const probe = m => {
      if (probes.has(m)) return probes.get(m); let p = null; const big = [...new Set(Object.values(m).filter(t => t?.isTexture && t.channel === 0 && this.big(t, S)))];
      if (big.length && wants.length < 255) {
        big.forEach(t => t.matrixAutoUpdate && t.updateMatrix()); const uv = big[0].matrix, same = big.filter(t => t.matrix.elements.every((v, i) => Math.abs(v - uv.elements[i]) < 1e-6)).map(layerOf).filter(i => i >= 0 && i < most);
        if (same.length) { p = watcher(wants.length, uv, m); wants.push([...new Set(same)]); }
      }
      probes.set(m, p ||= blank(m)); return p;
    };
    const old = meshes.map(o => o.material), scale = Math.min(1, 2048 / Math.max(w, h)), W = Math.max(1, Math.round(w * scale)), H = Math.max(1, Math.round(h * scale)); let seen = null;
    for (const o of meshes) o.material = Array.isArray(o.material) ? o.material.map(probe) : probe(o.material);
    if (wants.length > 1) {
      const r = this.renderer, rt = new THREE.WebGLRenderTarget(W, H, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }), was = r.getRenderTarget(), color = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha(), clear = r.autoClear, shadow = r.shadowMap.enabled, px = new Uint8Array(W * H * 4);
      seen = wants.map(() => null); r.shadowMap.enabled = false; r.autoClear = false; r.setClearColor(0, 0);
      const world = new THREE.Scene(); world.matrixWorldAutoUpdate = false; world.children = meshes.filter(o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }).map(o => { const c = Object.create(o); c.children = []; c.onBeforeRender = c.onAfterRender = () => {}; return c; });
      for (const glass of [false, true]) { // za szkłem też widać tekstury, dlatego drugi raz bez przezroczystych części
        const ms = [...probes.values()]; if (glass && !ms.some(p => p.userData.clear)) break; ms.forEach(p => { p.visible = !(glass && p.userData.clear); });
        r.setRenderTarget(rt); r.clear(); r.render(world, camera); r.readRenderTargetPixels(rt, 0, 0, W, H, px);
        for (let i = 0; i < px.length; i += 4) { const id = px[i + 2]; if (!id || !px[i + 3] || id >= wants.length) continue; const s = seen[id] ||= new Uint8Array(65536), at = px[i + 1] << 8 | px[i]; if (px[i + 3] > s[at]) s[at] = px[i + 3]; }
      }
      r.setRenderTarget(was); r.setClearColor(color, alpha); r.autoClear = clear; r.shadowMap.enabled = shadow; rt.dispose();
    }
    meshes.forEach((o, i) => { o.material = old[i]; }); probes.forEach(p => p.dispose()); if (!seen) return { pages: [] };
    // dokładność każdego pola siatki
    const tiles = new Map();
    seen.forEach((s, id) => { if (s) for (const i of wants[id]) {
      const [tw, th] = fullSize(list[i]), lod0 = Math.log2(Math.sqrt(tw * th)) + Math.log2(scale), f = tiles.get(i) || tiles.set(i, new Float32Array(GRID * GRID).fill(99)).get(i);
      for (let at = 0; at < 65536; at++) if (s[at]) { const x = Math.min(GRID - 1, Math.floor(((at & 255) + 0.5) / 256 * tw / PAGE)), y = Math.min(GRID - 1, Math.floor(((at >> 8) + 0.5) / 256 * th / PAGE)), l = lod0 - (s[at] - 1) / 15; if (l < f[y * GRID + x]) f[y * GRID + x] = l; }
    } });
    return this.choose(tiles, list, S);
  }
  big(t, S) { return t.source?.data && paintable(t.source.full || t.image) && Math.min(largest(t), this.cap) > S && largest(t) <= GRID * PAGE; }
  // Zamienia dokładność pól na listę stron. Gdy nie mieszczą się w pamięci, wszystkie schodzą o krok niżej.
  choose(tiles, list, S) {
    const room = Math.max(1, Math.floor(this.room / (S * S * 4))) * Math.floor(S / SLOT) ** 2;
    for (let bias = 0; ; bias += 0.25) {
      const pages = new Map(); let best = 9;
      for (const [i, f] of tiles) { const size = largest(list[i]), low = Math.max(0, Math.ceil(Math.log2(size / this.cap))); for (let at = 0; at < f.length; at++) {
        if (f[at] > 98) continue; const level = Math.max(low, Math.floor(f[at] + bias)); if (size / 2 ** level <= S) continue; const x = at % GRID, y = Math.floor(at / GRID), px = x >> level, py = y >> level, k = i + ':' + level + ':' + px + ':' + py;
        if (!pages.has(k)) pages.set(k, { tex: i, level, x: px, y: py, cells: [] }); pages.get(k).cells.push([x, y]); best = Math.min(best, level);
      } }
      if (pages.size <= room) return { pages: [...pages.values()].sort((a, b) => a.tex - b.tex), best, bias };
    }
  }
  dispose() { this.quad.material.dispose(); this.quad.dispose(); }
}
const sheet = n => { const c = document.createElement('canvas'); c.width = c.height = n; return c; };
function stage(c, like) { const t = new THREE.CanvasTexture(c); t.flipY = false; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter; t.colorSpace = like.colorSpace; return t; }
async function open(d) { try { const b = await createImageBitmap(d); return { image: b, close: () => b.close() }; } catch { return { image: d, close() {} }; } } // rozkodowany raz obraz oddaje pamięć zaraz po użyciu
// Rysuje kwadrat (x, y, size) tekstury przeskalowanej do W na H. Wiersz 0 to v = 0, czyli przy flipY dół obrazu.
function draw(g, image, flip, W, H, x, y, size, X, Y, out) {
  const kx = image.width / W, ky = image.height / H, k = out / size; let x0 = Math.max(0, x), y0 = Math.max(0, y); const x1 = Math.min(W, x + size), y1 = Math.min(H, y + size); if (x1 <= x0 || y1 <= y0) return;
  const w = x1 - x0, h = y1 - y0, sy = (flip ? H - y1 : y0) * ky; g.save(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.globalCompositeOperation = 'copy'; g.beginPath(); g.rect(X, Y, out, out); g.clip(); 
  g.globalCompositeOperation = 'source-over'; g.clearRect(X + (x0 - x) * k, Y + (y0 - y) * k, w * k, h * k);
  if (flip) { g.translate(0, Y + (y1 - y) * k); g.scale(1, -1); g.drawImage(image, x0 * kx, sy, w * kx, h * ky, X + (x0 - x) * k, 0, w * k, h * k); } else g.drawImage(image, x0 * kx, sy, w * kx, h * ky, X + (x0 - x) * k, Y + (y0 - y) * k, w * k, h * k);
  g.restore();
}
const VERTEX = `#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
varying vec2 at; uniform mat3 turn;
void main() { at = ( turn * vec3( uv, 1.0 ) ).xy;
#include <begin_vertex>
#include <morphtarget_vertex>
#include <skinbase_vertex>
#include <skinning_vertex>
#include <project_vertex>
}`;
const clear = m => m.transmission > 0 || m.transparent || m.opacity < 1 || !!m.userData.clear;
function watcher(id, turn, m) { // zapisuje: położenie na teksturze, numer materiału i ile tekstury mieści się w jednym pikselu
  return new THREE.ShaderMaterial({ side: m.side, blending: THREE.NoBlending, userData: { clear: clear(m) }, uniforms: { turn: { value: turn }, id: { value: id / 255 } }, vertexShader: VERTEX,
    fragmentShader: `varying vec2 at; uniform float id; void main() { vec2 a = dFdx( at ), b = dFdy( at ); float r = sqrt( max( length( a ) * length( b ), 1e-12 ) );
      gl_FragColor = vec4( floor( fract( at ) * 255.999 ) / 255.0, id, ( 1.0 + floor( clamp( - log2( r ), 0.0, 16.9 ) * 15.0 ) ) / 255.0 ); }` });
}
function blank(m) { return new THREE.ShaderMaterial({ side: m.side, blending: THREE.NoBlending, userData: { clear: clear(m) }, uniforms: { turn: { value: new THREE.Matrix3() } }, vertexShader: VERTEX, fragmentShader: 'void main() { gl_FragColor = vec4( 0.0 ); }' }); }

// Pomiar szumu w kwadratowych kawałkach obrazu i kończenie tych, które są już dość czyste.
// Szum średniej z n próbek szacuje różnica między nią a średnią zapamiętaną wcześniej, przy a próbkach: wariancja tej
// różnicy to s²(1/a - 1/n), a szum średniej to s²/n. Wynik jest w procentach jasności ekranu, od czerni do bieli.
// Tej samej miary używa zwykły render, render w częściach i test na fragmencie, więc próg znaczy wszędzie to samo.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

export const LEAST = 16; // przy mniejszej liczbie próbek pomiar jest zbyt przypadkowy, żeby coś kończyć
const pass = (uniforms, fragmentShader, more) => new FullScreenQuad(new THREE.ShaderMaterial({ uniforms, vertexShader: 'void main(){ gl_Position = vec4(position.xy, -1.0, 1.0); }', fragmentShader, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending, ...more }));
const target = type => new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });

// Siatka kawałków obrazu W×H; y od dołu, jak w WebGL, a low to współrzędna najniższego rzędu (w częściach bywa ujemna).
export class Grid {
  constructor(W, H, side, low = 0) {
    this.side = side; this.low = low; this.cols = Math.ceil(W / side); this.rows = Math.ceil((H - low) / side); const n = this.cols * this.rows;
    this.noise = new Float32Array(n).fill(Infinity); this.count = new Uint32Array(n); this.done = new Uint8Array(n); this.area = new Float32Array(n);
    for (let j = 0; j < this.rows; j++) for (let i = 0; i < this.cols; i++) { const y = low + j * side, w = Math.min(side, W - i * side), h = Math.min(H, y + side) - Math.max(0, y); this.area[j * this.cols + i] = Math.max(0, w) * Math.max(0, h) / (W * H); if (!(h > 0)) this.done[j * this.cols + i] = 1, this.noise[j * this.cols + i] = 0; }
    const m = this.mask = new THREE.DataTexture(new Uint8Array(n * 4), this.cols, this.rows); m.minFilter = m.magFilter = THREE.NearestFilter; m.needsUpdate = true;
  }
  put(d, cols, rows, x, y, n) { for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const at = (y + j) * this.cols + x + i, from = (j * cols + i) * 4; if (x + i < this.cols && y + j < this.rows && !this.done[at] && d[from + 1] > 0) { this.noise[at] = Math.sqrt(d[from]) * 100; this.count[at] = n; } } }
  // Kawałek kończy się, gdy sam jest dość czysty, a sąsiednie są już blisko progu; bez tego na gładkich miejscach zostawałyby granice.
  // solo: kafelki obrazu liczą się po kolei, więc na sąsiada z jeszcze nieliczonego kafelka się nie czeka.
  judge(limit, solo) {
    const { cols, rows, noise, done, count } = this, was = done.slice(); let news = false;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const at = j * cols + i; if (was[at] || count[at] < LEAST || noise[at] > limit * (count[at] < 2 * LEAST ? 0.5 : 1)) continue; let calm = true;
      for (let b = Math.max(0, j - 1); calm && b <= Math.min(rows - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(cols - 1, i + 1); a++) if (!was[b * cols + a] && noise[b * cols + a] > limit * 1.5 && !(solo && !count[b * cols + a])) { calm = false; break; }
      if (calm) { done[at] = 1; news = true; }
    }
    if (news) { const d = this.mask.image.data; for (let i = 0; i < done.length; i++) d[i * 4] = done[i] * 255; this.mask.needsUpdate = true; } return news;
  }
  get clean() { let s = 0; for (let i = 0; i < this.done.length; i++) if (this.done[i]) s += this.area[i]; return s; }
  // szum całego fragmentu: średnia z kawałków, w których w ogóle jest co mierzyć (jednolite tło by ją zaniżało)
  get level() { let top = 0, s = 0, n = 0; for (const v of this.noise) if (v < Infinity) top = Math.max(top, v); else return null; for (const v of this.noise) if (v > top * 0.1) { s += v * v; n++; } return n ? Math.sqrt(s / n) : 0; }
  // Praca do prognozy czasu: ile próbek razy część obrazu jest policzone i ile zostało. at(kawałek, i, j): ile próbek ma teraz.
  // Szum maleje z pierwiastkiem liczby próbek, więc z ostatniego pomiaru wiadomo, ile ich trzeba. Sąsiad też musi być blisko progu.
  work(limit, max, at) {
    const { cols, rows, noise, done, count, area } = this, need = new Float32Array(done.length); let did = 0, todo = 0;
    for (let k = 0; k < done.length; k++) need[k] = done[k] ? 0 : noise[k] === Infinity ? NaN : count[k] * (noise[k] / limit) ** 2;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const k = j * cols + i; if (done[k]) { did += area[k] * count[k]; continue; } const n = at(i, j); let most = need[k];
      for (let b = Math.max(0, j - 1); b <= Math.min(rows - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(cols - 1, i + 1); a++) most = Math.max(most, need[b * cols + a] / 2.25);
      if (Number.isNaN(most)) { did += area[k] * n; todo = NaN; continue; } // jeszcze nie ma pomiaru
      const end = Math.min(max, Math.max(most, n, LEAST) * 1.1); did += area[k] * n; todo += area[k] * (end - n); // pomiar wypada co jakiś czas, więc trochę później niż trzeba
    }
    return { did, todo };
  }
  all(x = 0, y = 0, cols = this.cols, rows = this.rows) { for (let j = y; j < Math.min(this.rows, y + rows); j++) for (let i = x; i < Math.min(this.cols, x + cols); i++) if (!this.done[j * this.cols + i]) return false; return true; }
  dispose() { this.mask.dispose(); }
}

export class Noise {
  constructor(renderer, pt) {
    this.renderer = renderer; this.pt = pt; this.on = false; this.limit = 0; this.side = 16; this.id = 0; this.grid = null; this.old = target(THREE.HalfFloatType); this.sums = target(THREE.FloatType);
    this.copy = pass({ map: { value: null } }, 'uniform sampler2D map; void main(){ gl_FragColor = texelFetch(map, ivec2(gl_FragCoord.xy), 0); }');
    this.diff = pass({ now: { value: null }, was: { value: null }, k: { value: 1 }, light: { value: 1 }, side: { value: 16 }, low: { value: new THREE.Vector2() }, high: { value: new THREE.Vector2() } }, `uniform sampler2D now, was; uniform float k, light; uniform int side; uniform vec2 low, high;
      vec3 tone(sampler2D map, ivec2 p) { vec3 v = clamp(texelFetch(map, p, 0).rgb, 0.0, 6e4) * light; v = mix(v, 1.0 - 0.0576 / max(v - 0.52, 0.24), step(0.76, v)); return mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, v)); } // jak na ekranie: jasne miejsca ściśnięte tak jak w podglądzie, potem sRGB
      void main(){ ivec2 o = ivec2(gl_FragCoord.xy) * side, a = ivec2(low), b = ivec2(high); float s = 0.0, n = 0.0;
        for (int y = 0; y < side; y++) for (int x = 0; x < side; x++) { ivec2 p = o + ivec2(x, y); if (p.x < a.x || p.y < a.y || p.x >= b.x || p.y >= b.y) continue; vec3 d = tone(now, p) - tone(was, p); s += dot(d, d) / 3.0; n += 1.0; }
        gl_FragColor = vec4(n > 0.0 ? s / n * k : 0.0, n, 0.0, 1.0); }`);
    // gotowe kawałki dostają głębię 0, więc karta odrzuca ich piksele, zanim zacznie śledzić promienie
    this.wall = pass({ mask: { value: null }, map: { value: null }, side: { value: 16 }, shift: { value: new THREE.Vector2() } }, 'uniform sampler2D mask, map; uniform int side; uniform vec2 shift; void main(){ ivec2 p = ivec2(gl_FragCoord.xy); if (texelFetch(mask, p / side + ivec2(shift), 0).r < 0.5) discard; gl_FragColor = texelFetch(map, p, 0); }', { depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth });
  }
  setup(on, limit, side) { Object.assign(this, { on, limit, side }); }
  // grid: siatka całego obrazu składanego z części; bez niej powstaje własna przy pierwszym pomiarze
  reset(grid) {
    if (this.grid !== grid && !this.shared) this.grid?.dispose(); this.grid = grid || null; this.shared = !!grid; this.id++; this.busy = false; this.at = this.seen = 0; this.shift = [0, 0]; this.pt.skipTile = null; const m = this.pt.material; m.doneAt.z = 0; m.depthTest = this.on; m.depthFunc = THREE.LessDepth; if (!this.on) return;
    const r = this.renderer, was = r.getRenderTarget(); r.setRenderTarget(this.pt._primaryTarget); r.clearDepth(); r.setRenderTarget(was);
  }
  get converged() { return this.on && this.limit > 0 && !this.shared && !!this.grid && this.grid.all(); }
  mean() { return (this.pt._alpha && this.pt._latest || this.pt._primaryTarget).texture; }
  run(quad, to, values) { const r = this.renderer, was = r.getRenderTarget(), auto = r.autoClear; for (const k in values) { const u = quad.material.uniforms[k]; if (Array.isArray(values[k])) u.value.set(...values[k]); else u.value = values[k]; } r.autoClear = false; r.setRenderTarget(to); quad.render(r); r.setRenderTarget(was); r.autoClear = auto; }
  // now, was: tekstury ze średnią z n i z a próbek; low, high: zakres ważnych pikseli
  async read(now, was, n, a, w, h, low, high) {
    const cols = Math.ceil(w / this.side), rows = Math.ceil(h / this.side), d = new Float32Array(cols * rows * 4); this.sums.setSize(cols, rows);
    this.run(this.diff, this.sums, { now, was, k: a / (n - a), light: this.renderer.toneMappingExposure, side: this.side, low, high }); await this.renderer.readRenderTargetPixelsAsync(this.sums, 0, 0, cols, rows, d); return { d, cols, rows };
  }
  due(n) { return this.on && !this.busy && Number.isInteger(n) && n >= 2 && n > this.seen && (!this.at || n >= this.at * 2 || (n >= this.at * 1.25 && n >= this.seen * 1.15)); }
  // cały obraz jest na karcie: pomiar po pełnym przejściu, render czeka chwilę na wynik
  async measure(n) {
    const { width: w, height: h } = this.pt._primaryTarget, id = this.id, now = this.mean(), a = this.at; this.seen = n; this.grid ||= new Grid(w, h, this.side);
    if (this.old.width !== w || this.old.height !== h) this.old.setSize(w, h);
    const got = a ? this.read(now, this.old.texture, n, a, w, h, [0, 0], [w, h]) : null; if (!a || n >= a * 2) { this.run(this.copy, this.old, { map: now }); this.at = n; } if (!got) return;
    this.busy = true;
    try { const { d, cols, rows } = await got; if (id !== this.id) return; this.grid.put(d, cols, rows, 0, 0, n); if (this.limit > 0 && this.grid.judge(this.limit)) this.block(); }
    catch (e) { console.warn(e); } finally { if (id === this.id) this.busy = false; }
  }
  // Średni skok jasności (w %) na granicach kafelków ponad to, co jest tuż obok. Liczą się tylko gładkie miejsca, bo tam
  // granicę byłoby widać, a na krawędziach i wzorach pomiar pokazywałby sam rysunek. null: nie ma gładkich miejsc.
  // Skok to różnica dwóch sąsiednich pikseli bez zmiany, która biegnie równo dalej po obu stronach, uśredniona wzdłuż boku kafelka.
  async edges(from) {
    const { width: w, height: h } = from, r = this.renderer, B = this.side, t = target(THREE.FloatType), d = new Float32Array(w * h * 4); t.setSize(w, h); this.run(this.copy, t, { map: from.texture });
    try { await r.readRenderTargetPixelsAsync(t, 0, 0, w, h, d); } finally { t.dispose(); }
    const e = r.toneMappingExposure, lum = new Float32Array(w * h); for (let i = 0; i < lum.length; i++) { const v = Math.max(0, d[i * 4] * 0.2126 + d[i * 4 + 1] * 0.7152 + d[i * 4 + 2] * 0.0722) * e; const c = v < 0.76 ? v : 1 - 0.0576 / (v - 0.52); lum[i] = (c < 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 100; }
    let edge = 0, near = 0, n = 0; const half = B / 2;
    for (const [W, H, a, b] of [[w, h, 1, w], [h, w, w, 1]]) for (let y = 0; y + B <= H; y += B) { // najpierw granice pionowe, potem poziome
      const jump = x => { let m = 0; for (let k = 0; k < B; k++) { const i = x * a + (y + k) * b; m += 1.5 * (lum[i] - lum[i - a]) - 0.5 * (lum[i + a] - lum[i - 2 * a]); } return (m / B) ** 2; };
      for (let x = B; x < W - 1; x += B) { let s = 0, c = 0, top = 0; for (let k = 2; k <= half; k++) for (const o of [x - k, x + k]) if (o >= 2 && o < W - 1) { const v = jump(o); s += v; c++; top = Math.max(top, v); } if (top < 0.25) { edge += Math.min(25, jump(x)); near += s / c; n++; } }
    }
    return n ? Math.sqrt(Math.max(0, (edge - near) / n)) : null;
  }
  // odcina gotowe kawałki; shift: gdzie w siatce leży część obrazu, która jest na karcie
  block(shift = [0, 0]) {
    const full = this.pt._primaryTarget, { width: w, height: h } = full, g = this.grid, s = this.side; full.viewport.set(0, 0, w, h); full.scissor.set(0, 0, w, h); this.wall.material.colorWrite = !!this.pt._alpha;
    this.run(this.wall, full, { mask: g.mask, map: this.pt._alpha ? this.mean() : null, side: s, shift });
    const m = this.pt.material; m.doneMask = g.mask; m.doneAt.set(shift[0], shift[1], s);
    this.pt.skipTile = ({ x, y, z, w: th }) => { const i = Math.floor(x / s), j = Math.floor(y / s); return g.all(shift[0] + i, shift[1] + j, Math.ceil((x + z) / s) - i, Math.ceil((y + th) / s) - j); }; // pustego kafelka nie trzeba nawet zlecać
  }
}

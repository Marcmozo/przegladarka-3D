// Render dużego obrazu w częściach. Na karcie graficznej jest zawsze tylko jedna część,
// a policzone czekają w zwykłej pamięci, więc zużycie pamięci karty nie zależy od rozdzielczości.
// Części liczą się rundami: najpierw wszystkie po jednej próbce, potem po dwie, cztery i tak dalej, ale jedna część nie
// zajmuje karty dłużej niż około 4 sekundy, więc cały obraz poprawia się równo.
// Z podaną kolejnością (order) jest inaczej: każda część, czyli kafelek, liczy się do końca, zanim ruszy następna.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const vertexShader = 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }';
const lut = new Uint16Array(65536); // zamiana na połówkową precyzję przez tablicę: wykładnik i początek mantysy
{ const f = new Float32Array(1), u = new Uint32Array(f.buffer); for (let i = 0; i < 65536; i++) { u[0] = i << 16; lut[i] = Number.isFinite(f[0]) ? THREE.DataUtils.toHalfFloat(Math.min(65504, Math.max(0, f[0]))) : 0; } }
export function halves(d) { const u = new Uint32Array(d.buffer), out = new Uint16Array(d.length); for (let i = 0; i < u.length; i++) { const h = lut[u[i] >>> 16]; out[i] = h && h < 0x7bff ? h + (u[i] >>> 13 & 7) : h; } return out; } // brakujące 3 bity mantysy

export class Parts {
  constructor(renderer, W, H, limit, order = '', side = 1) { // side: bok kawałka, w którym mierzy się szum
    this.order = order;
    this.renderer = renderer; this.W = W; this.H = H; const fit = n => order ? Math.min(limit, Math.ceil(n / side) * side) : Math.ceil(n / Math.ceil(n / limit) / 64) * 64, pw = fit(W), ph = fit(H), cols = Math.ceil(W / pw), rows = Math.ceil(H / ph); // wielokrotność 64, żeby kawałki, w których mierzy się szum, nie przecinały granic części
   
    this.w = pw; this.h = ph; this.list = []; this.eye = new THREE.PerspectiveCamera(); this.id = 0; this.low = H - rows * ph; this.grid = null;
    // od środka na zewnątrz, bo tam zwykle jest model
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) this.list.push({ x: i * pw, y: j * ph, iw: Math.min(pw, W - i * pw), ih: Math.min(ph, H - j * ph) });
    const far = p => Math.hypot(p.x + p.iw / 2 - W / 2, p.y + p.ih / 2 - H / 2); this.list.sort({ down: (a, b) => a.y - b.y || a.x - b.x, right: (a, b) => a.x - b.x || a.y - b.y }[order] || ((a, b) => far(a) - far(b)));
    if (order === 'random') for (let i = this.list.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [this.list[i], this.list[k]] = [this.list[k], this.list[i]]; }
    this.put = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { map: { value: null } }, vertexShader, fragmentShader: 'uniform sampler2D map; void main(){ gl_FragColor = texelFetch(map, ivec2(gl_FragCoord.xy), 0); }', depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending }));
    // Średnia próbek jest w pełnej precyzji: przy setkach próbek kolejna zmienia ją o mniej, niż widzi połówkowa, więc szum przestawałby maleć.
    const map = (data, type) => new THREE.DataTexture(data, this.w, this.h, THREE.RGBAFormat, type); this.map = map(null, THREE.FloatType); this.thin = map(null, THREE.HalfFloatType); this.reset();
  }
  reset() { this.id++; this.shown = 0; this.grid?.dispose(); this.grid = null; /* siatka kawałków z pomiarem szumu, noise.js */ this.pace = 1000; /* ms na próbkę jednej części */ this.final = ''; /* przy jakich próbkach obraz przeszedł przez sieć */ this.cur = null; this.busy = false; this.job = null; this.look = null; this.stale = false; this.nextAll = 0; this.glow = null; for (const p of this.list) Object.assign(p, { n: 0, mean: null, done: null, old: null, oldN: 0, clean: false }); }
  // Ta sama próbka ma w każdej części te same liczby losowe. Przy małej liczbie próbek przypadek lekko rozjaśnia
  // albo przyciemnia cały obraz; gdyby każda część losowała osobno, byłoby widać granice.
  tune(pt) {
    const m = this.dice = pt.material, tex = m.stratifiedTexture, fresh = Object.getPrototypeOf(tex).next;
    tex.next = function (n) { m.seed = n; fresh.call(this, n); };
  }
  // Zwiad przed renderem kafelek po kafelku: cały kadr ściśnięty do jednego kafelka, kilka próbek. Z niego bierze się poświata
  // miejsc jeszcze niepoliczonych, więc gotowe kafelki od razu mają prawie właściwą jasność. Do obrazu nie trafia.
  scout() { return { scout: true, x: 0, y: 0, iw: this.W, ih: this.H, n: 0, goal: 8, mean: null }; }
  // kamera widząca tylko tę część
  aim(camera, p) { if (p.scout) { this.dice?.pixelShift.set(0, 0); return this.view(camera, 0, 0, this.W, this.H, this.eye); } this.dice?.pixelShift.set(p.x, this.H - p.y - this.h); /* każda część losuje inaczej, jak kawałek jednego dużego obrazu */ return this.view(camera, p.x, p.y, this.w, this.h, this.eye); }
  view(camera, x, y, w, h, e = new THREE.PerspectiveCamera()) { e.copy(camera, false); e.matrixAutoUpdate = true; e.setViewOffset(this.W, this.H, x, y, w, h); e.updateMatrixWorld(true); return e; }
  // następna część do policzenia i do ilu próbek; null: wszystko policzone
  next(max) {
    const todo = this.list.filter(p => p.n < max && !p.clean);
    if (todo.length && this.order) { // kafelek nie oddaje karty innym, więc od razu dostaje tyle próbek, ile zmieści się w turze; pomiar szumu wymaga krótszych
      const p = todo[0], turn = 4000 / this.pace; p.goal = Math.min(max, p.n + Math.max(1, Math.round(this.grid ? Math.min(turn, p.n < 8 ? 8 : p.n < 16 ? p.n : Math.max(p.n / 4, 1000 / this.pace)) : turn))); return p;
    }
    if (todo.length) { const p = todo.reduce((a, b) => b.n < a.n ? b : a); const long = this.grid && p.n >= 16 ? Math.max(p.n / 4, 1000 / this.pace) : p.n; /* przy liczeniu do poziomu szumu krótsze tury, żeby czyste kawałki nie czekały na pomiar */ p.goal = Math.min(max, p.n + Math.max(1, Math.round(Math.min(p.n, long, 4000 / this.pace)))); return p; }
    return null;
  }
  share(max, now = 0) { let s = 0; for (const p of this.list) s += Math.min(1, (p === this.cur ? Math.max(p.n, now) : p.n) / max); return s / this.list.length; }
  ready(max) { return this.list.filter(p => p.n >= max || p.clean); } // policzone do końca
  // jaka część obrazu jest policzona, gdy kafelki liczą się po kolei; przy poziomie szumu nie wiadomo, ile brakuje bieżącemu
  whole(max, now = 0) { const all = this.W * this.H; let s = 0; for (const p of this.list) s += p.iw * p.ih / all * (p.n >= max || p.clean ? 1 : this.grid ? 0 : Math.min(1, (p === this.cur ? Math.max(p.n, now) : p.n) / max)); return s; }
  // Ile próbek ma cały obraz: tyle, ile część policzona najsłabiej. ahead: jaka część obrazu ma już następną próbkę.
  get least() { const on = this.list.filter(p => !p.clean); return Math.min(...(on.length ? on : this.list).map(p => p.n)); }
  // Licznik na pasku: średnia z części, które się jeszcze liczą, razem z bieżącą. Najsłabsza część stoi w miejscu, dopóki nie wróci jej kolej.
  passes(now) { const on = this.list.filter(p => !p.clean); if (on.length) this.shown = Math.max(this.shown, Math.floor(on.reduce((s, p) => s + (p === this.cur ? Math.max(p.n, now) : p.n), 0) / on.length)); return this.shown; }
  get ahead() { const m = this.least; let s = 0; for (const p of this.list) if (p.n > m) s += p.iw * p.ih; return s / (this.W * this.H); }
  upload(data) { const map = data instanceof Float32Array ? this.map : this.thin; map.image.data = data; map.needsUpdate = true; return map; }
  load(p, pt) { // wkłada zapamiętane próbki do bufora renderu
    if (!p.mean) return; const r = this.renderer, old = r.getRenderTarget(), auto = r.autoClear, full = pt._primaryTarget; r.autoClear = false; full.viewport.set(0, 0, this.w, this.h); full.scissor.set(0, 0, this.w, this.h);
    this.put.material.uniforms.map.value = this.upload(p.mean); for (const t of [full, ...(pt._alpha ? pt._blendTargets : [])]) { r.setRenderTarget(t); this.put.render(r); }
    r.setRenderTarget(old); r.autoClear = auto; pt.samples = p.n; pt._task = null;
  }
  async read(target) {
    let from = target; // nie każda karta oddaje połówkową precyzję, a pełną oddaje każda, która liczy render
    if (target.texture.type !== THREE.FloatType) { const r = this.renderer, old = r.getRenderTarget(), auto = r.autoClear; from = this.plain ??= new THREE.WebGLRenderTarget(this.w, this.h, { type: THREE.FloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); this.put.material.uniforms.map.value = target.texture; r.autoClear = false; r.setRenderTarget(from); this.put.render(r); r.setRenderTarget(old); r.autoClear = auto; }
    const d = new Float32Array(this.w * this.h * 4); await this.renderer.readRenderTargetPixelsAsync(from, 0, 0, this.w, this.h, d); return d;
  }
  async save(p, n, mean) { // false: w międzyczasie zmieniło się ujęcie albo zniknęła karta
    const id = this.id; this.busy = true;
    try { const a = await this.read(mean); if (id !== this.id || this.renderer.getContext().isContextLost()) return false; p.mean = a; p.done = null; p.n = n; return true; }
    catch (e) { console.warn(e); return false; } finally { if (id === this.id) this.busy = false; }
  }
  rect(p) { if (p.scout) return { x: 0, y: 0, w: this.W, h: this.H, ix: 0, iy: 0, iw: this.W, ih: this.H, W: this.W, H: this.H }; return { x: p.x, y: this.H - p.y - this.h, w: this.w, h: this.h, ix: p.x, iy: this.H - p.y - p.ih, iw: p.iw, ih: p.ih, W: this.W, H: this.H }; } // y od dołu, jak w WebGL
  unnet() { this.final = ''; for (const p of this.list) p.done = null; }
  // Kwadrat S×S obrazu złożony z części, które na niego zachodzą (y od dołu), i odłożenie gotowego kwadratu z powrotem.
  cut(x, y, S) { const out = new Float32Array(S * S * 4); for (const p of this.list) { const r = this.rect(p), a = Math.max(x, r.ix), b = Math.min(x + S, r.ix + r.iw); if (b > a) for (let v = Math.max(y, r.iy); v < Math.min(y + S, r.iy + r.ih); v++) { const from = (v - r.y) * r.w - r.x; out.set(p.mean.subarray((from + a) * 4, (from + b) * 4), ((v - y) * S + a - x) * 4); } } return out; }
  paste(d, S, t) { for (const p of this.list) { const r = this.rect(p), a = Math.max(t.x0, r.x), b = Math.min(t.x1, r.x + r.w); if (b > a) for (let v = Math.max(t.y0, r.y); v < Math.min(t.y1, r.y + r.h); v++) { const from = (v - t.y) * S - t.x; (p.done ||= halves(p.mean)).set(d.subarray((from + a) * 4, (from + b) * 4), ((v - r.y) * r.w + a - r.x) * 4); } } }
  // przerysowanie gotowych części, po kilka na klatkę. look: { clean, bloom, k, size, limit }, draw(tekstura): rysuje na kanwie WebGL
  // only: właśnie policzona część. Trafia na ekran jako pierwsza i nie przerywa rozpoczętego rysowania, bo przy szybko liczonych
  // kafelkach zaczynanie od nowa po każdym z nich sprawiało, że nowych nie było widać do końca renderu.
  refresh(look, only) {
    if (!only || !this.look) { const all = this.list.filter(p => p.mean); this.look = look; this.stale = false; this.job = { look, gather: look.k ? [...(this.glow ? [this.glow] : []), ...all] : [], draw: [...all] }; return; }
    const j = this.job ||= { look: this.look, gather: [], draw: [] }; j.draw = [only, ...j.draw.filter(p => p !== only)];
    if (j.look.k) { j.gather = [only, ...j.gather.filter(p => p !== only)]; this.stale = true; }
  }
  // Nowa część zmienia poświatę także na innych. Te przerysowują się co jakiś czas, a na koniec od razu (now: Infinity).
  settle(now) {
    if (this.job || !this.stale || now < this.nextAll) return; this.stale = false;
    this.job = { look: this.look, gather: [], draw: this.list.filter(p => p.mean), since: now };
  }
  step(count, draw, sheet) {
    const j = this.job; if (!j) return false; const { look } = j, pick = p => this.upload(look.clean && this.final !== 'w toku' && p.done || p.mean);
    while (count-- > 0) {
      if (j.gather.length) { const p = j.gather.shift(); look.bloom.gather(pick(p), this.rect(p), look.limit); if (!j.gather.length) look.bloom.spread(this.W, this.H, look.size); continue; }
      const p = j.draw.shift(); if (!p) { this.job = null; if (j.since) { const t = performance.now(); this.nextAll = t + Math.max(2000, 5 * (t - j.since)); } break; }
      draw(look.k ? look.bloom.part(pick(p), this.rect(p), look.k) : pick(p)); sheet.drawImage(this.renderer.domElement, 0, 0, p.iw, p.ih, p.x, p.y, p.iw, p.ih);
    }
    return true;
  }
  dispose() { this.reset(); this.map.dispose(); this.thin.dispose(); this.plain?.dispose(); this.put.material.dispose(); this.put.dispose(); }
}

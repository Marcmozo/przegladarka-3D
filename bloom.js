// Bloom: poświata wokół miejsc jaśniejszych niż biel. Jasne piksele są kilka razy zmniejszane i rozmywane,
// potem sumowane z powrotem i dodawane do gotowego obrazu. Nie wpływa na samo próbkowanie.
// Siła: jak jasna jest poświata. Wielkość: jak daleko sięga, jako część krótszego boku obrazu; większa dokłada
// dalszą poświatę i nie osłabia tej przy lampie. Próg: co świeci, od 0 (wszystko) przez 0.5 (jaśniejsze niż biel) do 1 (tylko najmocniejsze lampy).
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const vertexShader = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (uniforms, fragmentShader, more) => new FullScreenQuad(new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending, ...more }));
const target = filter => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: filter, magFilter: filter });

const N = 7;
export class Bloom {
  constructor(renderer) {
    this.renderer = renderer; this.big = []; this.levels = []; this.sums = []; this.whole = target(THREE.LinearFilter); this.out = target(THREE.NearestFilter);
    // próg przy bieli, z miękkim przejściem; pojedyncze bardzo jasne piksele ważą mniej, żeby nie migotały
    this.bright = pass({ map: { value: null }, edge: { value: 1 } }, `uniform sampler2D map; uniform float edge; varying vec2 vUv;
      void main(){ ivec2 s = textureSize(map, 0), p = ivec2(vUv * vec2(s)) / 2 * 2; vec3 sum = vec3(0.0); float all = 0.0;
        for (int x = 0; x < 2; x++) for (int y = 0; y < 2; y++) { vec3 c = min(max(texelFetch(map, min(p + ivec2(x, y), s - 1), 0).rgb, 0.0), 60.0); if (c.r != c.r || c.g != c.g || c.b != c.b) continue;
          float l = max(c.r, max(c.g, c.b)), top = max(edge, 1.0), q = 0.2 * top, k = clamp(l - top + q, 0.0, 2.0 * q); k = max(k * k / (4.0 * q), l - top) + 0.18 * max(min(l, 1.0) - edge, 0.0); k /= max(l, 1e-4); float w = 1.0 / (1.0 + l); sum += c * max(k, 0.0) * w; all += w; }
        gl_FragColor = vec4(sum / max(all, 1e-4), 1.0); }`);
    this.down = pass({ map: { value: null } }, `uniform sampler2D map; varying vec2 vUv;
      void main(){ vec2 h = 0.5 / vec2(textureSize(map, 0)); vec4 c = texture2D(map, vUv) * 4.0;
        c += texture2D(map, vUv + h * vec2(2, 2)) + texture2D(map, vUv + h * vec2(-2, 2)) + texture2D(map, vUv + h * vec2(2, -2)) + texture2D(map, vUv - h * vec2(2, 2)); gl_FragColor = c / 8.0; }`);
    this.up = pass({ map: { value: null }, wide: { value: null }, own: { value: 1 }, more: { value: 1 } }, `uniform sampler2D map, wide; uniform float own, more; varying vec2 vUv;
      void main(){ vec2 h = 1.0 / vec2(textureSize(wide, 0)); vec4 c = texture2D(wide, vUv) * 4.0;
        for (int i = 0; i < 4; i++) { float a = float(i) * 1.5707963; vec2 d = vec2(cos(a), sin(a)); c += texture2D(wide, vUv + h * d) * 2.0 + texture2D(wide, vUv + h * vec2(d.x - d.y, d.x + d.y)); }
        gl_FragColor = texture2D(map, vUv) * own + c / 16.0 * more; }`);
    this.place = pass({ map: { value: null }, size: { value: new THREE.Vector2() }, rect: { value: new THREE.Vector4() } }, 'uniform sampler2D map; uniform vec2 size; uniform vec4 rect; void main(){ gl_FragColor = texture2D(map, (gl_FragCoord.xy * size - rect.xy) / rect.zw); }');
    this.mix = pass({ map: { value: null }, glow: { value: null }, k: { value: 0 }, at: { value: new THREE.Vector4(0, 0, 1, 1) } }, `uniform sampler2D map, glow; uniform float k; uniform vec4 at; varying vec2 vUv;
      void main(){ vec4 c = texelFetch(map, ivec2(vUv * vec2(textureSize(map, 0))), 0); gl_FragColor = vec4(min(max(c.rgb, 0.0) + texture2D(glow, at.xy + vUv * at.zw).rgb * k, 6e4), c.a); }`);
  }
  sizes(w, h) { // poziomy mają stałą liczbę pikseli, od 256 na krótszym boku do 4, więc w każdej rozdzielczości poświata wygląda tak samo; większy obraz jest najpierw zmniejszany po połowie
    const big = [[w >> 1, h >> 1]], fit = 256 / Math.min(w, h); while (Math.min(...big.at(-1)) > 512) big.push(big.at(-1).map(v => v >> 1));
    return { big, small: [...Array(N)].map((_, i) => [w, h].map(v => Math.round(v * fit / 2 ** i))) };
  }
  fit(list, sizes) { sizes.forEach((s, i) => { (list[i] ??= target(THREE.LinearFilter)).setSize(...s.map(v => Math.max(1, v))); }); return list; }
  run(quad, to, tex) { const r = this.renderer, old = r.getRenderTarget(), auto = r.autoClear; r.autoClear = false; quad.material.uniforms.map.value = tex; r.setRenderTarget(to); quad.render(r); r.setRenderTarget(old); r.autoClear = auto; }
  shrink(map, sizes, limit) { // jasne miejsca, zmniejszone; zwraca ostatni obraz
    const B = this.fit(this.big, sizes); this.bright.material.uniforms.edge.value = limit < 0.5 ? (2 * limit) ** 2 : 16 ** (2 * limit - 1);
    this.run(this.bright, B[0], map); for (let i = 1; i < sizes.length; i++) this.run(this.down, B[i], B[i - 1].texture); return B[sizes.length - 1].texture;
  }
  pyramid(map, sizes, size) { // rozmyta poświata całego obrazu trafia do sums[0]
    const L = this.fit(this.levels, sizes), S = this.fit(this.sums, sizes.slice(0, -1)); this.run(this.down, L[0], map); for (let i = 1; i < N; i++) this.run(this.down, L[i], L[i - 1].texture);
    const top = Math.min(N - 1, Math.max(0, Math.log2(size * 64))), part = [...Array(N)].map((_, i) => Math.min(1, Math.max(0, top - i + 1)) * 2 ** (0.6 * i)), all = 8; // stały dzielnik, żeby większa poświata tylko się rozszerzała
    const u = this.up.material.uniforms; let wide = L[N - 1].texture, more = part[N - 1] / all;
    for (let i = N - 2; i >= 0; i--) { u.wide.value = wide; u.more.value = more; u.own.value = part[i] / all; this.run(this.up, S[i], L[i].texture); wide = S[i].texture; more = 1; }
  }
  // strength 0..1, size 0..1, limit 0..1; zwraca teksturę obrazu z poświatą
  apply(map, w, h, strength, size = 0.3, limit = 0.5) { const s = this.sizes(w, h); this.pyramid(this.shrink(map, s.big, limit), s.small, size); return this.part(map, { x: 0, y: 0, w, h, W: w, H: h }, strength); }
  /* to samo dla obrazu w częściach (parts.js): gather zbiera jasne miejsca jednej części, spread liczy poświatę, part dodaje ją do części */
  gather(map, q, limit) {
    const { big } = this.sizes(q.W, q.H), last = big.at(-1), tex = this.shrink(map, big.map((_, i) => [q.w >> (i + 1), q.h >> (i + 1)]), limit), t = this.whole; if (t.width !== last[0] || t.height !== last[1]) t.setSize(...last);
    const kx = last[0] / q.W, ky = last[1] / q.H, x = Math.floor(q.ix * kx), y = Math.floor(q.iy * ky), u = this.place.material.uniforms; u.size.value.set(q.W / last[0], q.H / last[1]); u.rect.value.set(q.x, q.y, q.w, q.h);
    t.scissorTest = true; t.scissor.set(x, y, Math.ceil((q.ix + q.iw) * kx) - x, Math.ceil((q.iy + q.ih) * ky) - y); this.run(this.place, t, tex);
  }
  // Na czarno, a nie na kolor tła podglądu: jasne tło świeciłoby w miejscach jeszcze niepoliczonych i rozjaśniało gotowe części.
  wipe() { const r = this.renderer, old = r.getRenderTarget(), color = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha(); this.whole.scissorTest = false; r.setRenderTarget(this.whole); r.setClearColor(0x000000, 0); r.clear(); r.setClearColor(color, alpha); r.setRenderTarget(old); }
  spread(W, H, size) { this.pyramid(this.whole.texture, this.sizes(W, H).small, size); }
  part(map, q, strength) { const u = this.mix.material.uniforms; if (this.out.width !== q.w || this.out.height !== q.h) this.out.setSize(q.w, q.h); u.glow.value = this.sums[0].texture; u.k.value = 12 * strength ** 2; u.at.value.set(q.x / q.W, q.y / q.H, q.w / q.W, q.h / q.H); this.run(this.mix, this.out, map); return this.out.texture; }
}

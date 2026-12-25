// Cienie na podglądzie liczone z tego samego światła, którym świeci render: z mapy otoczenia (HDRI).
// Z mapy losowane są kierunki, tym częściej, im jaśniejsze miejsce, więc okno albo lampa dostaje ich najwięcej. Z każdego
// kierunku powstaje mapa głębi modelu w atlasie. W ruchu wystarcza jeden komplet kierunków. Na nieruchomym obrazie atlas
// dostaje kolejne komplety, a podgląd uśrednia widoki z każdym z nich, więc cienie wygładzają się jak w renderze.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const LAYER = 7, HALF = 4; // warstwa rysowanych części; pół boku mapy cienia na podłożu, jak promień podłoża
const axes = d => { // osie prostopadłe do kierunku, te same w shaderze
  const s = d.z >= 0 ? 1 : -1, a = -1 / (s + d.z), b = d.x * d.y * a; return [new THREE.Vector3(1 + s * d.x * d.x * a, s * b, -s * d.x), new THREE.Vector3(b, s + d.y * d.y * a, -d.y)];
};
const common = (n, cols, rows) => `
  uniform highp sampler2DShadow sAtlas; uniform vec4 sDir[${n}]; uniform vec3 sColor[${n}]; uniform vec4 sBall;
  float sLit(int i, vec3 p, float bias) { // 1: z tego kierunku nic nie zasłania punktu p
    vec3 d = sDir[i].xyz; float s = d.z >= 0.0 ? 1.0 : -1.0, a = -1.0 / (s + d.z), b = d.x * d.y * a; p -= sBall.xyz;
    vec3 q = vec3(dot(p, vec3(1.0 + s * d.x * d.x * a, s * b, -s * d.x)), dot(p, vec3(b, s + d.y * d.y * a, -d.y)), -dot(p, d)) / sBall.w;
    if (abs(q.x) > 0.995 || abs(q.y) > 0.995) return 1.0;
    vec2 cell = vec2(float(i % ${cols}), float(i / ${cols}));
    return texture(sAtlas, vec3((cell + q.xy * 0.5 + 0.5) / vec2(${cols}.0, ${rows}.0), min(q.z * 0.5 + 0.5 - bias, 0.9999)));
  }`;

export class Shade {
  constructor(renderer, phone) {
    this.renderer = renderer; this.rounds = 12; // tyle kompletów kierunków składa się na gładki cień
    this.main = this.atlas(phone ? [6, 4, 256] : [8, 4, 512]); this.total = this.main.n * this.rounds;
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2); this.cam.matrixAutoUpdate = this.cam.matrixWorldAutoUpdate = false; this.cam.layers.set(LAYER);
    this.side = phone ? 512 : 1024; this.map = this.lone = null; this.casters = new WeakMap(); this.ours = new WeakSet(); this.per = phone ? 4 : 8;
    this.uniforms = { ...this.main.uniforms, sOn: { value: false }, sFloor: { value: null }, sAll: { value: new THREE.Vector3(1, 1, 1) }, sSky: { value: new THREE.Vector3(1, 1, 1) }, sBounce: { value: new THREE.Vector3() }, sLift: { value: 0.12 }, sGround: { value: false } };
    this.key = ''; this.light = ''; this.at = 0; this.stale = 0;
  }
  atlas([cols, rows, side]) {
    const n = cols * rows, a = { cols, rows, side, n, target: null }; a.uniforms = { sAtlas: { value: null }, sDir: { value: Array.from({ length: n }, () => new THREE.Vector4()) }, sColor: { value: Array.from({ length: n }, () => new THREE.Vector3()) }, sBall: { value: new THREE.Vector4(0, 0, 0, 1) } };
    a.quad = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: a.uniforms, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', depthTest: false, depthWrite: false, toneMapped: false, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      fragmentShader: `varying vec2 vUv; ${common(n, cols, rows)}
        void main(){ vec3 p = vec3((vUv.x * 2.0 - 1.0) * ${HALF}.0, 0.0, (vUv.y * 2.0 - 1.0) * ${HALF}.0), s = vec3(0.0); for (int i = 0; i < ${n}; i++) if (sDir[i].y > 0.0) s += sColor[i] * sDir[i].y * sLit(i, p, 0.0015); gl_FragColor = vec4(s, 1.0); }` })); return a;
  }
  ready(a) {
    if (a.target) return; const depth = new THREE.DepthTexture(a.cols * a.side, a.rows * a.side, THREE.UnsignedIntType); depth.compareFunction = THREE.LessEqualCompare; depth.minFilter = depth.magFilter = THREE.LinearFilter;
    a.target = new THREE.WebGLRenderTarget(a.cols * a.side, a.rows * a.side, { format: THREE.RedFormat, depthTexture: depth, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); a.uniforms.sAtlas.value = depth;
  }
  dispose() { this.uniforms.sOn.value = false; this.key = this.light = ''; this.at = this.stale = 0; { const a = this.main; a.target?.depthTexture.dispose(); a.target?.dispose(); a.target = a.uniforms.sAtlas.value = null; } this.map?.dispose(); this.lone?.dispose(); this.map = this.lone = this.uniforms.sFloor.value = null; }
  // Rozkład jasności mapy: z niego losuje się kierunki. ground: podłoże zasłania dolną połowę otoczenia.
  aim(env, turn, ground) {
    const { data: d, width: W, height: H } = env.image, f = THREE.DataUtils.fromHalfFloat, store = env.userData.odds ??= {}, name = ground ? 'up' : 'all'; let o = store[name];
    if (!o) {
      const row = new Float64Array(H), col = new Float32Array(W * H); let all = 0; const sky = [0, 0, 0];
      for (let y = ground ? H >> 1 : 0; y < H; y++) { const el = ((y + 0.5) / H - 0.5) * Math.PI, w = Math.cos(el), up = Math.max(0, Math.sin(el)) * w; let s = 0; for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; s += (0.2126 * f(d[i]) + 0.7152 * f(d[i + 1]) + 0.0722 * f(d[i + 2])) * w; for (let q = 0; q < 3; q++) sky[q] += f(d[i + q]) * up; col[y * W + x] = s; } all += s; row[y] = all; }
      o = store[name] = { row, col, all, power: all * 2 * Math.PI * Math.PI / (W * H), sky: sky.map(v => v * 2 * Math.PI * Math.PI / (W * H)) };
    }
    const find = (a, from, n, v) => { let lo = 0, hi = n - 1; while (lo < hi) { const m = lo + hi >> 1; if (a[from + m] < v) lo = m + 1; else hi = m; } return lo; };
    this.uniforms.sSky.value.fromArray(o.sky); // światło padające na odsłonięte podłoże
    this.rays = []; const c = Math.cos(turn), s = Math.sin(turn);
    for (let k = 0; k < this.total; k++) { // ciąg R2: kolejne punkty wypełniają mapę równo przy każdej ich liczbie
      const u = (0.5 + k * 0.7548776662466927) % 1, v = (0.5 + k * 0.5698402909980532) % 1, y = find(o.row, 0, H, u * o.all), x = find(o.col, y * W, W, v * o.col[y * W + W - 1]), i = (y * W + x) * 4;
      const el = ((y + 0.5) / H - 0.5) * Math.PI, az = ((x + 0.5) / W - 0.5) * 2 * Math.PI, X = Math.cos(el) * Math.cos(az), Z = Math.cos(el) * Math.sin(az), rgb = [f(d[i]), f(d[i + 1]), f(d[i + 2])], l = Math.max(1e-6, 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]);
      this.rays.push({ dir: new THREE.Vector3(c * X + s * Z, Math.sin(el), c * Z - s * X), color: rgb.map(q => q / l * o.power) });
    }
  }
  caster(m) { // materiał do mapy głębi; szkło przepuszcza większość światła, więc zasłania tylko część punktów
    let k = this.casters.get(m); if (!k) { k = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }); k.onBeforeCompile = s => { s.uniforms.sPass = k.pass; s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform float sPass;\nvoid main() { if (sPass > 0.0 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) < sPass) discard;'); }; k.pass = { value: 0 }; k.customProgramCacheKey = () => 'rzuca'; this.casters.set(m, k); m.addEventListener('dispose', () => k.dispose()); }
    const t = m.transmission || 0, c = m.color; k.pass.value = t > 0 ? t * Math.min(0.9, 0.25 + 0.6 * (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b)) : m.transparent && !m.map && m.opacity < 1 ? 1 - m.opacity : 0;
    k.visible = m.visible; k.map = m.alphaTest > 0 ? m.map : null; k.alphaMap = m.alphaTest > 0 ? m.alphaMap : null; k.alphaTest = m.alphaTest; return k;
  }
  // materiał, który przyjmuje cień; podłoże bierze go z gotowej mapy, model z atlasu
  patch(m, ground) {
    if (this.ours.has(m) || !m.isMeshStandardMaterial || m.transmission > 0) return; this.ours.add(m);
    const before = m.onBeforeCompile, name = m.customProgramCacheKey?.bind(m), own = Object.hasOwn(m, 'customProgramCacheKey') || Object.hasOwn(m, 'onBeforeCompile') ? name() : '', a = this.main;
    m.onBeforeCompile = (s, r) => {
      before?.call(m, s, r); Object.assign(s.uniforms, this.uniforms);
      s.fragmentShader = s.fragmentShader.replace('void main() {', `uniform bool sOn, sGround; uniform sampler2D sFloor; uniform vec3 sAll, sSky, sBounce; uniform float sLift;
        ${ground ? '' : common(a.n, a.cols, a.rows)}
        float sLum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
        vec3 sSpot(vec2 q, float lod) { vec2 e = smoothstep(vec2(1.0), vec2(0.9), abs(q / ${HALF}.0)); return mix(vec3(1.0), textureLod(sFloor, q / ${2 * HALF}.0 + 0.5, lod).rgb / sAll, e.x * e.y); }
        void main() {`).replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        #if defined( USE_ENVMAP ) && defined( RE_IndirectDiffuse )
        if (sOn) {
          vec3 sN = inverseTransformDirection(geometryNormal, viewMatrix), sP = (vec4(-vViewPosition, 0.0) * viewMatrix).xyz + cameraPosition;
          ${ground ? `vec3 sK = mix(vec3(1.0), mix(sSpot(sP.xz, 0.0), vec3(1.0), sLift), smoothstep(0.5, 0.05, sP.y)); iblIrradiance = mix(iblIrradiance * sK, sSky * envMapIntensity * sK, smoothstep(0.97, 0.999, sN.y)); float sV = sLum(sK);`
      : `vec3 sFull = vec3(0.0), sSum = vec3(0.0), sQ = sP + sN * sBall.w * ${(3 / a.side).toFixed(5)};
          for (int i = 0; i < ${a.n}; i++) { float c = dot(sN, sDir[i].xyz); if (c <= 0.0) continue; vec3 e = sColor[i] * c; sFull += e; sSum += e * sLit(i, sQ, ${(1.5 / a.side).toFixed(5)}); }
          sSum = mix(sSum, sFull, sLift); float sV = sLum(sFull) > 0.0 ? sLum(sSum) / sLum(sFull) : 0.0;
          if (sGround) { float h = max(sP.y, 0.0); sSum += sBounce * sSpot(sP.xz + sN.xz * h, clamp(log2(h * ${(this.side / HALF / 2).toFixed(1)} + 1.0), 0.0, 8.0)) * (0.5 - 0.5 * sN.y); }
          iblIrradiance = sSum * envMapIntensity;`}
          #ifdef RE_IndirectSpecular
            radiance *= mix(1.0, sV, smoothstep(0.15, 0.7, material.roughness));
          #endif
        }
        #endif`);
    };
    m.customProgramCacheKey = () => own + (ground ? 'cień podłoża' : 'cień'); m.needsUpdate = true;
  }
  shoot(a, slot, ray, root) {
    const { dir } = ray, [x, y] = axes(dir), b = this.uniforms.sBall.value, c = this.cam, r = this.renderer, t = a.target, i = slot % a.cols, j = Math.floor(slot / a.cols);
    c.left = c.bottom = -b.w; c.right = c.top = b.w; c.far = 2 * b.w; c.updateProjectionMatrix(); c.matrixWorld.makeBasis(x, y, dir).setPosition(b.x + dir.x * b.w, b.y + dir.y * b.w, b.z + dir.z * b.w); c.matrixWorldInverse.copy(c.matrixWorld).invert();
    t.viewport.set(i * a.side, j * a.side, a.side, a.side); t.scissor.copy(t.viewport); t.scissorTest = true; r.setRenderTarget(t); r.clear(); r.render(root, c); a.uniforms.sDir.value[slot].set(dir.x, dir.y, dir.z, 0); a.uniforms.sColor.value[slot].fromArray(ray.color).divideScalar(a.n);
  }
  // cienie z atlasu na mapę podłoża; add: dokłada do poprzednich kompletów
  lay(to, sum, add) {
    const r = this.renderer, auto = r.autoClear, a = this.main; r.setRenderTarget(to); r.autoClear = false; if (!add) { r.clear(); sum.set(0, 0, 0); }
    a.quad.render(r); r.autoClear = auto; a.uniforms.sDir.value.forEach((d, i) => { if (d.y > 0) sum.addScaledVector(a.uniforms.sColor.value[i], d.y); });
  }
  use(map, sum) { this.uniforms.sFloor.value = map.texture; this.uniforms.sAll.value.copy(sum).max(spare.set(1e-6, 1e-6, 1e-6)); }
  // key: opis tego, co rzuca cień; light: opis światła. true: coś się zmieniło
  check({ key, light, env, turn, ball, ground, bounce }) {
    const u = this.uniforms; if (light !== this.light) { this.light = light; this.aim(env(), turn, ground); this.key = ''; }
    if (bounce) u.sBounce.value.copy(bounce).multiply(u.sSky.value); if (key === this.key) return false;
    this.key = key; this.stale = this.main.n; this.at = 0; this.next = 0; u.sBall.value.copy(ball()); u.sGround.value = this.ground = ground; return true;
  }
  replay() { if (!this.stale) this.at = Math.min(this.at, this.main.n); } // nowe ujęcie: widoki uśredniają się od początku, mapa podłoża zostaje
  get done() { return !this.stale && this.at >= this.total; }
  // Kilka map głębi. W ruchu po każdej porcji obraz jest gotowy do narysowania; na nieruchomym dopiero po pełnym komplecie. true: gotowy.
  step(root, meshes) {
    const u = this.uniforms, A = this.main, r = this.renderer, old = r.getRenderTarget(), auto = r.autoClear, shadows = r.shadowMap.autoUpdate, color = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha(), was = []; r.autoClear = r.shadowMap.autoUpdate = false; r.setClearColor(0, 0); this.ready(A);
    if (!this.map) { const make = () => new THREE.WebGLRenderTarget(this.side, this.side, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true }); this.map = make(); this.lone = make(); this.sum = new THREE.Vector3(); this.part = new THREE.Vector3(); }
    root.updateMatrixWorld(true); for (const m of meshes) { if (!m.visible) continue; was.push([m, m.material]); m.layers.enable(LAYER); m.material = Array.isArray(m.material) ? m.material.map(x => this.caster(x)) : this.caster(m.material); }
    const moved = root.matrixWorldAutoUpdate; root.matrixWorldAutoUpdate = false;
    try {
      let left = u.sOn.value ? Math.ceil(this.per) : A.n; // pierwszy raz od razu cały komplet, żeby cień nie wchodził po kawałku
      if (this.stale) { for (; left > 0 && this.stale; left--) { this.next = this.next % A.n; this.shoot(A, this.next, this.rays[this.next++], root); this.stale--; } if (this.ground) this.lay(this.map, this.sum); if (!this.stale) this.at = this.laid = A.n; }
      else { for (; left > 0 && this.at < this.total; left--) { this.shoot(A, this.at % A.n, this.rays[this.at], root); if (++this.at % A.n === 0) break; } if (this.at % A.n) return false; if (this.ground) { if (this.at > this.laid) { this.laid = this.at; this.lay(this.map, this.sum, true); } this.lay(this.lone, this.part); } }
      if (this.ground) this.use(this.map, this.sum); u.sOn.value = true; return true;
    } finally { root.matrixWorldAutoUpdate = moved; for (const [m, x] of was) { m.material = x; m.layers.disable(LAYER); } r.setClearColor(color, alpha); r.autoClear = auto; r.shadowMap.autoUpdate = shadows; r.setRenderTarget(old); }
  }
  // widok do uśrednienia: podłoże tylko z bieżącego kompletu, żeby każdy komplet ważył tyle samo
  single(draw) { if (!this.ground) return draw(); this.use(this.lone, this.part); draw(); this.use(this.map, this.sum); }
}
const spare = new THREE.Vector3();

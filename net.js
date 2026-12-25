// Odszumianie siecią neuronową: Intel Open Image Denoise (mała sieć, wagi w oidn/siec.txt), liczone w WebGL 2.
// Sieć dostaje obraz, kolor powierzchni i jej kierunek. Obraz dzieli się na małe kwadraty z zakładką, a każdy
// kwadrat na kilkaset krótkich zleceń dla karty, więc telefon nie dostaje naraz ani dużo pracy, ani dużo pamięci.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const LAP = 40; // zakładka między kwadratami; sieć patrzy szeroko, a bez zapasu byłoby widać łączenia
const PAD = 16; // tyle pikseli, odbitych jak w lustrze, dostaje sieć poza brzegiem obrazu; kwadraty leżą co wielokrotność 16, bo tak sieć dzieli obraz i wtedy sąsiednie wychodzą tak samo
const TAPS = 9, BLOCK = 24 * TAPS; // najszersza warstwa ma 96 kanałów wejścia, czyli 24 grupy po 4
const vertex = `#version 300 es
void main() { vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); gl_Position = vec4(p, 0.0, 1.0); }`;
const head = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray; precision highp sampler2D;
`;
// Splot 3×3: cztery kanały wyjścia naraz. Wyniki leżą w teksturach jeszcze przed ReLU, a ReLU jest przy odczycie.
const convCode = head + `layout(std140) uniform Weights { mat4 m[${BLOCK}]; };
uniform sampler2DArray a, b; uniform ivec2 size; uniform int countA, countB, zoom; uniform float lowA, lowB; uniform vec4 bias; out vec4 o;
void main() { ivec2 p = ivec2(gl_FragCoord.xy); vec4 s = bias;
  for (int t = 0; t < ${TAPS}; t++) { ivec2 q = p + ivec2(t % 3, t / 3) - 1; if (q.x < 0 || q.y < 0 || q.x >= size.x || q.y >= size.y) continue;
    for (int g = 0; g < countA; g++) s += m[g * ${TAPS} + t] * max(texelFetch(a, ivec3(q >> zoom, g), 0), vec4(lowA));
    for (int g = 0; g < countB; g++) s += m[(countA + g) * ${TAPS} + t] * max(texelFetch(b, ivec3(q, g), 0), vec4(lowB)); }
  o = s; }`;
const poolCode = head + `uniform sampler2DArray a; uniform int layer; out vec4 o;
void main() { ivec2 p = ivec2(gl_FragCoord.xy) * 2; o = max(max(texelFetch(a, ivec3(p, layer), 0), texelFetch(a, ivec3(p + ivec2(1, 0), layer), 0)), max(texelFetch(a, ivec3(p + ivec2(0, 1), layer), 0), texelFetch(a, ivec3(p + 1, layer), 0))); }`;
// krzywa jasności, na której sieć była uczona (PU z Open Image Denoise)
const curve = `const float A = 1.41283765e+03, B = 1.64593172, C = 4.31384981e-01, D = -2.94139609e-03, E = 1.92653254e-01, F = 6.26026094e-03, G = 9.98620152e-01, TOP = 3.13511904;
float forward(float y) { return y <= 1.5794576e-6 ? A * y : y <= 3.22087631e-2 ? B * pow(y, C) + D : E * log(y + F) + G; }
float backward(float x) { return x <= 2.23151711e-3 ? x / A : x <= 3.70974749e-1 ? pow((x - D) / B, 1.0 / C) : exp((x - G) / E) - F; }
`;
const inCode = head + curve + `uniform sampler2D color, albedo, normals; uniform ivec2 shift, low, high; uniform float scale; layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1; layout(location = 2) out vec4 o2;
void main() { ivec2 m = max(high - low, 1), p = min(low + m - abs(m - abs(ivec2(gl_FragCoord.xy) + shift - low) % (2 * m)), high); vec3 c = clamp(texelFetch(color, p, 0).rgb * scale, 0.0, 65504.0), k = clamp(texelFetch(albedo, p, 0).rgb, 0.0, 1.0);
  vec4 n = texelFetch(normals, p, 0); vec3 d = clamp(n.rgb * 2.0 - min(n.a, 1.0), -1.0, 1.0) * 0.5 + 0.5;
  o0 = vec4(vec3(forward(c.r), forward(c.g), forward(c.b)) / TOP, k.r); o1 = vec4(k.gb, d.rg); o2 = vec4(d.b, 0.0, 0.0, 0.0); }`;
const outCode = head + curve + `uniform sampler2DArray a; uniform ivec2 shift; uniform float scale; out vec4 o;
void main() { vec3 v = max(texelFetch(a, ivec3(ivec2(gl_FragCoord.xy) - shift, 0), 0).rgb, 0.0) * TOP; o = vec4(min(vec3(backward(v.r), backward(v.g), backward(v.b)) / scale, vec3(65504.0)), 1.0); }`;

// [warstwa, wejście, drugie wejście, wynik, poziom rozdzielczości, czy powiększyć wejście]
const PLAN = [['enc_conv0', 'in', '', 'x0', 0], ['enc_conv1', 'x0', '', 'x1', 0], ['pool', 'x1', '', 'p1', 1], ['enc_conv2', 'p1', '', 'c2', 1], ['pool', 'c2', '', 'p2', 2], ['enc_conv3', 'p2', '', 'c3', 2], ['pool', 'c3', '', 'p3', 3], ['enc_conv4', 'p3', '', 'c4', 3], ['pool', 'c4', '', 'p4', 4],
  ['enc_conv5a', 'p4', '', 'c5', 4], ['enc_conv5b', 'c5', '', 'p4', 4], ['dec_conv4a', 'p4', 'p3', 'd4', 3, 1], ['dec_conv4b', 'd4', '', 'e4', 3], ['dec_conv3a', 'e4', 'p2', 'd3', 2, 1], ['dec_conv3b', 'd3', '', 'e3', 2], ['dec_conv2a', 'e3', 'p1', 'd2', 1, 1], ['dec_conv2b', 'd2', '', 'c2', 1],
  ['dec_conv1a', 'c2', 'in', 'x0', 0, 1], ['dec_conv1b', 'x0', '', 'x1', 0], ['dec_conv0', 'x1', '', 'out', 0]];

function tensors(bytes) { // format .tza
  const v = new DataView(bytes.buffer), map = {}, half = THREE.DataUtils.fromHalfFloat; let p = Number(v.getBigUint64(4, true)), n = v.getUint32(p, true); p += 4;
  while (n--) {
    const l = v.getUint16(p, true), name = new TextDecoder().decode(bytes.subarray(p + 2, p + 2 + l)); p += 2 + l; const dims = [], k = bytes[p++]; for (let i = 0; i < k; i++, p += 4) dims.push(v.getUint32(p, true));
    p += k; const wide = bytes[p++] === 102 /* f */, at = Number(v.getBigUint64(p, true)); p += 8; const d = new Float32Array(dims.reduce((a, b) => a * b, 1)); for (let i = 0; i < d.length; i++) d[i] = wide ? v.getFloat32(at + i * 4, true) : half(v.getUint16(at + i * 2, true)); map[name] = { dims, d };
  }
  return map;
}

export class Net {
  constructor(renderer, text, size) {
    this.renderer = renderer; this.size = size; const gl = this.gl = renderer.getContext(), T = tensors(Uint8Array.from(atob(text), c => c.charCodeAt(0)));
    this.job = null; this.tex = {}; this.fbo = gl.createFramebuffer(); this.vao = gl.createVertexArray(); this.layers = {};
    this.programs = Object.fromEntries(Object.entries({ conv: convCode, pool: poolCode, first: inCode, last: outCode }).map(([k, f]) => [k, this.program(f)]));
    gl.useProgram(this.programs.conv.id); gl.uniformBlockBinding(this.programs.conv.id, gl.getUniformBlockIndex(this.programs.conv.id, 'Weights'), 0);
    // wagi wszystkich warstw w jednym buforze; każde zlecenie bierze z niego swój kawałek
    const step = gl.getParameter(gl.UNIFORM_BUFFER_OFFSET_ALIGNMENT), need = BLOCK * 64, blocks = []; let total = 0; const count = {};
    count.in = 3;
    for (const [id, from, , to, , up] of PLAN) {
      if (id === 'pool') { count[to] = count[from]; continue; }
      const w = T[id + '.weight'], [O, I] = w.dims, bias = T[id + '.bias'].d, groups = Math.ceil(O / 4), inputs = Math.ceil(I / 4), list = []; count[to] = Math.max(count[to] || 0, groups);
      for (let g = 0; g < groups; g++) {
        const m = new Float32Array(inputs * TAPS * 16);
        for (let r = 0; r < 4 && g * 4 + r < O; r++) for (let c = 0; c < I; c++) for (let t = 0; t < TAPS; t++) m[((c >> 2) * TAPS + t) * 16 + (c & 3) * 4 + r] = w.d[((g * 4 + r) * I + c) * 9 + (2 - (t / 3 | 0)) * 3 + t % 3]; // w WebGL obraz stoi do góry nogami
        blocks.push([total, m]); list.push({ at: total, bias: [0, 1, 2, 3].map(r => bias[g * 4 + r] || 0) }); total += Math.ceil(m.byteLength / step) * step;
      }
      this.layers[id] = { list, inputs };
    }
    const all = new Uint8Array(total + need); for (const [at, m] of blocks) all.set(new Uint8Array(m.buffer), at);
    this.weights = gl.createBuffer(); gl.bindBuffer(gl.UNIFORM_BUFFER, this.weights); gl.bufferData(gl.UNIFORM_BUFFER, all, gl.STATIC_DRAW); gl.bindBuffer(gl.UNIFORM_BUFFER, null);
    const level = { in: 0 }; for (const [, , , to, l] of PLAN) level[to] = l;
    for (const k in count) { const t = this.tex[k] = { id: gl.createTexture(), n: count[k], size: size >> level[k] }; gl.bindTexture(gl.TEXTURE_2D_ARRAY, t.id); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA16F, t.size, t.size, t.n); for (const f of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, f, gl.NEAREST); }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null); this.into('in', 0, 1, 2); const fine = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE; renderer.resetState(); if (!fine && !gl.isContextLost()) throw new Error('sieć: karta nie ma na nią pamięci');
    this.gray = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { map: { value: null }, box: { value: new THREE.Vector4() } }, vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }', depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
      fragmentShader: `uniform sampler2D map; uniform vec4 box; void main(){ ivec2 o = ivec2(gl_FragCoord.xy) * 16, a = ivec2(box.xy), s = ivec2(box.zw); float l = 0.0, n = 0.0;
        for (int i = 0; i < 256; i++) { ivec2 p = o + ivec2(i % 16, i / 16); if (p.x >= s.x || p.y >= s.y) continue; l += dot(clamp(texelFetch(map, a + p, 0).rgb, 0.0, 65504.0), vec3(0.212671, 0.71516, 0.072169)); n += 1.0; } gl_FragColor = vec4(l / max(n, 1.0)); }` }));
    this.tasks = []; // kolejne zlecenia dla jednego kwadratu
    for (const [id, from, also, to, , up] of PLAN) for (let g = 0; g < (id === 'pool' ? count[from] : this.layers[id].list.length); g++) this.tasks.push(id === 'pool' ? { cost: 1, run: () => this.pool(from, to, g) } : { cost: this.layers[id].inputs * (this.tex[to].size / 256) ** 2, run: () => this.conv(this.layers[id], g, from, also, to, up) });
  }
  program(fragment) {
    const gl = this.gl, id = gl.createProgram(), parts = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].map(([t, s]) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(id, x); return x; });
    gl.linkProgram(id); if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error('sieć: ' + (parts.map(x => gl.getShaderInfoLog(x)).join(' ').trim() || gl.getProgramInfoLog(id) || 'sterownik odrzucił program')); parts.forEach(x => gl.deleteShader(x));
    const at = {}; for (let i = gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) { const u = gl.getActiveUniform(id, i).name; at[u] = gl.getUniformLocation(id, u); } return { id, at };
  }
  plain() { const gl = this.gl; for (const s of [gl.BLEND, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.CULL_FACE, gl.SCISSOR_TEST]) gl.disable(s); gl.colorMask(true, true, true, true); gl.bindVertexArray(this.vao); }
  bind(unit, kind, id) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindSampler(unit, null); gl.bindTexture(kind, id); }
  into(to, ...layers) { const gl = this.gl, t = this.tex[to]; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); for (let i = 0; i < 3; i++) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, i < layers.length ? t.id : null, 0, layers[i] || 0); gl.drawBuffers(layers.map((_, i) => gl.COLOR_ATTACHMENT0 + i)); gl.viewport(0, 0, t.size, t.size); }
  conv(layer, g, from, also, to, up) {
    const gl = this.gl, { id, at } = this.programs.conv, a = this.tex[from], b = this.tex[also], part = layer.list[g], second = b ? b.n : 0; this.into(to, g); gl.useProgram(id);
    this.bind(0, gl.TEXTURE_2D_ARRAY, a.id); this.bind(1, gl.TEXTURE_2D_ARRAY, (b || a).id); gl.uniform1i(at.a, 0); gl.uniform1i(at.b, 1); gl.uniform2i(at.size, this.tex[to].size, this.tex[to].size);
    gl.uniform1i(at.countA, layer.inputs - second); gl.uniform1i(at.countB, second); gl.uniform1i(at.zoom, up ? 1 : 0); gl.uniform1f(at.lowA, from === 'in' ? -1e9 : 0); gl.uniform1f(at.lowB, also === 'in' ? -1e9 : 0); gl.uniform4fv(at.bias, part.bias);
    gl.bindBufferRange(gl.UNIFORM_BUFFER, 0, this.weights, part.at, BLOCK * 64); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  pool(from, to, g) { const gl = this.gl, { id, at } = this.programs.pool; this.into(to, g); gl.useProgram(id); this.bind(0, gl.TEXTURE_2D_ARRAY, this.tex[from].id); gl.uniform1i(at.a, 0); gl.uniform1i(at.layer, g); gl.drawArrays(gl.TRIANGLES, 0, 3); }
  // Zaczyna obraz w×h. light: skąd odczytać jasność obrazu, lista funkcji oddających { map, x, y, w, h }. feed(kwadrat) daje tekstury { color, albedo, normals, shift, low, high }, a target(kwadrat)
  // cel { target, shift }, do którego trafia gotowy środek; after(kwadrat) jest wołane po każdym kwadracie i może oddać obietnicę.
  begin(w, h, light, feed, target, after) {
    const S = this.size, spans = n => { const out = []; for (let at = -PAD, from = 0; from < n; at += STEP) { const to = at + S - PAD >= n ? n : at + S - LAP; out.push([at, from, to]); from = to; } return out; }, STEP = (S - 2 * LAP) >> 4 << 4;
    const tiles = []; for (const [y, y0, y1] of spans(h)) for (const [x, x0, x1] of spans(w)) tiles.push({ x, y, x0, y0, x1, y1 });
    const mid = t => Math.hypot(t.x0 + t.x1 - w, t.y0 + t.y1 - h); tiles.sort((a, b) => mid(a) - mid(b));
    this.hold = false; this.job = { w, h, scale: 1, light: [...light], lum: [], feed, target, after, tiles, i: 0, k: -1 };
  }
  get share() { const j = this.job; return j ? (j.i + Math.max(0, j.k) / this.tasks.length) / j.tiles.length : 0; }
  cancel() { this.job = null; this.hold = false; }
  wait(promise, then) { // odczyt z karty trwa w tle; do tego czasu nic nowego nie jest zlecane
    const j = this.job; this.hold = true; promise.then(v => { if (this.job === j) { this.hold = false; then?.(v); } }, e => { if (this.job === j) { this.hold = false; j.error = e; } });
  }
  measure(j) {
    const { map, x, y, w, h } = j.light.shift()(), W = Math.ceil(w / 16), H = Math.ceil(h / 16), r = this.renderer, t = this.small ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), old = r.getRenderTarget(), auto = r.autoClear;
    t.setSize(W, H); this.gray.material.uniforms.map.value = map; this.gray.material.uniforms.box.value.set(x, y, w, h); r.autoClear = false; r.setRenderTarget(t); this.gray.render(r); r.setRenderTarget(old); r.autoClear = auto;
    const d = new Float32Array(W * H * 4); this.wait(r.readRenderTargetPixelsAsync(t, 0, 0, W, H, d), () => { for (let i = 0; i < d.length; i += 4) j.lum.push(d[i]); if (!j.light.length) j.scale = exposure(j.lum); });
  }
  // zleca tyle, na ile pozwala work (miara pracy, patrz cost); true: cały obraz gotowy
  step(work) {
    const j = this.job, gl = this.gl, r = this.renderer, S = this.size; if (j.error) throw j.error; if (this.hold) return false; if (j.light.length) { this.measure(j); return false; } if (j.i >= j.tiles.length) { this.job = null; return true; }
    const t = j.tiles[j.i];
    if (j.k < 0) {
      const f = j.feed(t), raw = x => r.properties.get(x).__webglTexture; this.plain(); this.into('in', 0, 1, 2); const { id, at } = this.programs.first; gl.useProgram(id);
      ['color', 'albedo', 'normals'].forEach((k, i) => { this.bind(i, gl.TEXTURE_2D, raw(f[k])); gl.uniform1i(at[k], i); }); gl.uniform2iv(at.shift, f.shift); gl.uniform2iv(at.low, f.low); gl.uniform2iv(at.high, f.high); gl.uniform1f(at.scale, j.scale); gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.into('in', 0); j.k = 0; r.resetState(); return false;
    }
    this.plain(); while (work > 0 && j.k < this.tasks.length) { const task = this.tasks[j.k++]; task.run(); work -= task.cost; }
    if (j.k < this.tasks.length) { r.resetState(); return false; }
    const { target, shift } = j.target(t); r.initRenderTarget(target); this.plain(); gl.bindFramebuffer(gl.FRAMEBUFFER, r.properties.get(target).__webglFramebuffer); gl.viewport(0, 0, target.width, target.height); gl.enable(gl.SCISSOR_TEST); gl.scissor(t.x0 - t.x + shift[0], t.y0 - t.y + shift[1], t.x1 - t.x0, t.y1 - t.y0);
    const { id, at } = this.programs.last; gl.useProgram(id); this.bind(0, gl.TEXTURE_2D_ARRAY, this.tex.out.id); gl.uniform1i(at.a, 0); gl.uniform2iv(at.shift, shift); gl.uniform1f(at.scale, j.scale); gl.drawArrays(gl.TRIANGLES, 0, 3); r.resetState();
    j.k = -1; j.i++; const more = j.after?.(t); if (more) this.wait(more); return false;
  }
  dispose() { const gl = this.gl; for (const k in this.tex) gl.deleteTexture(this.tex[k].id); for (const k in this.programs) gl.deleteProgram(this.programs[k].id); gl.deleteBuffer(this.weights); gl.deleteFramebuffer(this.fbo); gl.deleteVertexArray(this.vao); for (const k of ['small', 'tile', 'piece']) this[k]?.dispose(); this.gray.material.dispose(); this.gray.dispose(); this.cancel(); }
}

// Skala jasności, przy której sieć działa najlepiej: średnia logarytmiczna sprowadzona do szarości. lum: średnie z kwadracików.
function exposure(lum) { let s = 0, n = 0; for (const l of lum) if (l > 1e-8) { s += Math.log2(l); n++; } return n ? 0.18 / 2 ** (s / n) : 1; }

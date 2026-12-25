// Wskazówki dla sieci odszumiającej (net.js): kolor i kierunek powierzchni w każdym pikselu, wzięte z szybkiego podglądu.
// Dzięki nim sieć odróżnia teksturę i krawędzie od szumu. Tu leży też gotowy, odszumiony obraz.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { aperture, halton, shifted } from './lens.js';

const vertexShader = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const target = (type, depthBuffer = true) => new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });

const tent = x => x < 0.5 ? Math.sqrt(2 * x) - 1 : 1 - Math.sqrt(2 - 2 * x); // rozrzut próbek wewnątrz piksela, taki sam jak w renderze

// Bez tego karta bierze na skośnych powierzchniach zmniejszoną, rozmytą teksturę; piksel i tak uśrednia kilkanaście widoków.
const sharp = (chunk, ...names) => names.reduce((s, n) => s.replace(new RegExp('texture2D\\( ' + n + ', (\\w+) \\)', 'g'), 'texture2D( ' + n + ', $1, -1.5 )'), THREE.ShaderChunk[chunk]);
function flatShader(s) { // sam kolor i świecenie, bez światła z otoczenia
  s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', sharp('map_fragment', 'map')).replace('#include <emissivemap_fragment>', sharp('emissivemap_fragment', 'emissiveMap'))
    .replace('#include <opaque_fragment>', 'outgoingLight = diffuseColor.rgb + min( totalEmissiveRadiance, vec3( 100.0 ) );\n#include <opaque_fragment>');
}
const markNormal = s => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_maps>', sharp('normal_fragment_maps', 'normalMap')).replace(/}\s*$/, 'gl_FragColor.a = 1.0; }'); };

export class Denoiser {
  constructor(renderer) {
    this.renderer = renderer; this.blur = null; this.views = 32; this.stale = true; this.final = 0; // final: przy ilu próbkach powstał gotowy obraz
    this.next = target(THREE.HalfFloatType); this.normals = target(THREE.HalfFloatType); this.albedo = target(THREE.HalfFloatType); this.done = target(THREE.HalfFloatType, false); this.mid = target(THREE.HalfFloatType, false); this.flat = new Map(); this.facing = new Map();
    this.mix = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { map: { value: null }, part: { value: 1 } }, vertexShader, depthTest: false, depthWrite: false, toneMapped: false, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      fragmentShader: 'uniform sampler2D map; uniform float part; varying vec2 vUv; void main(){ gl_FragColor = texture2D(map, vUv) * part; }' }));
  }
  flatOf(m) { // kolor bazowy z teksturą i świeceniem, bez światła z otoczenia
    if (!this.flat.has(m)) {
      const glass = m.transmission > 0, fades = m.blending === THREE.CustomBlending, f = new THREE.MeshLambertMaterial({ color: glass || !m.color ? 0xffffff : m.color, map: !glass && m.map || null, vertexColors: m.vertexColors, side: m.side, alphaTest: m.alphaTest, alphaMap: m.alphaMap || null, transparent: m.transparent || fades, opacity: m.transparent || fades ? m.opacity : 1, fog: false });
      if (m.emissive) Object.assign(f, { emissive: m.emissive, emissiveMap: m.emissiveMap || null, emissiveIntensity: m.emissiveIntensity });
      if (fades) Object.assign(f, { blending: m.blending, blendSrc: m.blendSrc, blendDst: m.blendDst, blendSrcAlpha: m.blendSrcAlpha, blendDstAlpha: m.blendDstAlpha });
      f.onBeforeCompile = flatShader; this.flat.set(m, f);
    }
    return this.flat.get(m);
  }
  normalOf(m) { // kierunek powierzchni razem z mapami nierówności
    if (!this.facing.has(m)) { const f = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide }); for (const k of ['normalMap', 'normalScale', 'normalMapType', 'bumpMap', 'bumpScale']) if (m[k] != null) f[k] = m[k]; f.onBeforeCompile = markNormal; this.facing.set(m, f); }
    return this.facing.get(m);
  }
  guides(scene, camera, w, h) {
    const r = this.renderer, was = [], bg = scene.background, old = r.getRenderTarget(), clear = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha(), shadows = r.shadowMap.autoUpdate;
    for (const t of [this.normals, this.albedo, this.done, this.next, this.mid]) t.setSize(w, h);
    const each = pick => { for (const [o, m] of was) if (m) o.material = Array.isArray(m) ? m.map(pick) : pick(m); };
    scene.traverse(o => { if (o.isMesh) { was.push([o, o.material]); } else if (o.isLine) { was.push([o, null, o.visible]); o.visible = false; } });
    scene.background = null; r.shadowMap.autoUpdate = false; r.setClearColor(0x000000, 0);
    const shoot = to => { // przy rozmytym tle wskazówki muszą być rozmyte tak samo, inaczej sieć zostawiałaby ostre krawędzie
      r.setRenderTarget(to); r.clear();
      const { radius, focus } = this.blur || { radius: 0, focus: 1 }, N = this.blur ? this.views : Math.min(this.views, 16), cam = new THREE.PerspectiveCamera(); r.setRenderTarget(this.next); this.mix.material.uniforms.map.value = this.next.texture; this.mix.material.uniforms.part.value = 1 / N;
      for (let i = 1; i <= N; i++) { const [x, y] = aperture(i), auto = r.autoClear; r.setRenderTarget(this.next); r.clear(); r.render(scene, shifted(cam, camera, x * radius, y * radius, focus, 2 * tent(halton(i, 5)) / w, 2 * tent(halton(i, 7)) / h)); r.autoClear = false; r.setRenderTarget(to); this.mix.render(r); r.autoClear = auto; }
    };
    camera.updateMatrixWorld(); each(m => this.flatOf(m)); shoot(this.albedo);
    each(m => this.normalOf(m)); shoot(this.normals);
    for (const [o, m, v] of was) if (m) o.material = m; else o.visible = v;
    scene.background = bg; r.shadowMap.autoUpdate = shadows; r.setClearColor(clear, alpha); r.setRenderTarget(old); this.stale = false;
  }
  // reset(true): zmieniło się tylko ujęcie, materiały zostają
  reset(view) { this.stale = true; this.final = 0; if (!view) for (const kept of [this.flat, this.facing]) { kept.forEach(m => m.dispose()); kept.clear(); } }
  prepare(scene, camera, w, h) { if (this.stale || this.normals.width !== w || this.normals.height !== h) this.guides(scene, camera, w, h); return { albedo: this.albedo.texture, normals: this.normals.texture }; }
  accept(n) { const t = this.mid; this.mid = this.done; this.done = t; this.final = n; } // w this.mid jest wynik sieci
}

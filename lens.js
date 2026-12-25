// Głębia ostrości na podglądzie. Zamiast rozmywać gotowy obraz, liczy to samo co render: scena jest
// rysowana wiele razy z różnych punktów przysłony, a wszystkie te widoki schodzą się w płaszczyźnie
// ostrości. Dzięki temu podgląd i render mają ostrość dokładnie w tym samym miejscu.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const vertexShader = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const target = depth => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: depth ? new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) : null });
export const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

// punkt i na przysłonie o promieniu 1, równomiernie po kole
export function aperture(i) { const r = Math.sqrt(halton(i, 2)), a = 2 * Math.PI * halton(i, 3); return [r * Math.cos(a), r * Math.sin(a)]; }

// kamera przesunięta na przysłonie o (dx, dy) tak, że płaszczyzna w odległości focus zostaje w miejscu
export function shifted(out, camera, dx, dy, focus, jx = 0, jy = 0) {
  out.near = camera.near; out.far = camera.far; out.matrixAutoUpdate = out.matrixWorldAutoUpdate = false;
  out.matrixWorld.copy(camera.matrixWorld).multiply(new THREE.Matrix4().makeTranslation(dx, dy, 0)); out.matrixWorldInverse.copy(out.matrixWorld).invert();
  const e = out.projectionMatrix.copy(camera.projectionMatrix).elements; e[8] -= e[0] * dx / focus + jx; e[9] -= e[5] * dy / focus + jy;
  out.projectionMatrixInverse.copy(out.projectionMatrix).invert(); return out;
}

export class Lens {
  constructor(renderer) {
    this.renderer = renderer; this.n = 0; this.total = 96; this.enough = 6; this.cam = new THREE.PerspectiveCamera();
    this.first = target(true); this.first.samples = 4;
    this.one = target(); this.sum = target();
    this.add = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { map: { value: this.one.texture } }, vertexShader, depthTest: false, depthWrite: false, toneMapped: false, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      fragmentShader: 'uniform sampler2D map; varying vec2 vUv; void main(){ gl_FragColor = vec4(clamp(texture2D(map, vUv).rgb, 0.0, 500.0), 1.0); }' }));
    this.out = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { map: { value: null }, depth: { value: this.first.depthTexture }, near: { value: 0.1 }, far: { value: 10 }, focus: { value: 1 }, spread: { value: 0 }, peak: { value: 0 } },
      vertexShader, depthTest: false, depthWrite: false,
      fragmentShader: `uniform sampler2D map, depth; uniform float near, far, focus, spread, peak; varying vec2 vUv;
        void main(){ vec4 c = texture2D(map, vUv); gl_FragColor = vec4(c.rgb / max(c.a, 1.0), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          if (peak > 0.0) { float d = texture2D(depth, vUv).r, z = near * far / (far - d * (far - near)), blur = spread * abs(z - focus) / z; // średnica rozmycia jako część wysokości kadru
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0, 0.35, 0.0), peak * 0.5 * (d < 1.0 ? 1.0 - smoothstep(0.003, 0.006, blur) : 0.0)); } }` }));
  }
  restart() { this.n = 0; }
  dispose() { for (const t of [this.first, this.one, this.sum]) t.dispose(); this.n = 0; }
  get done() { return this.n >= this.total; }
  // dokłada do count widoków; radius: promień przysłony, focus: odległość ostrości wzdłuż osi kamery
  step(scene, camera, radius, focus, count) {
    const r = this.renderer, w = r.domElement.width, h = r.domElement.height, old = r.getRenderTarget(), auto = r.autoClear, shadows = r.shadowMap.autoUpdate;
    if (this.sum.width !== w || this.sum.height !== h) { for (const t of [this.first, this.one, this.sum]) t.setSize(w, h); this.n = 0; }
    camera.updateMatrixWorld();
    if (!this.n) { r.setRenderTarget(this.first); r.render(scene, camera); const color = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha(); r.setClearColor(0, 0); r.setRenderTarget(this.sum); r.clear(); r.setClearColor(color, alpha); } // bez tego do średniej wchodził kolor tła
    r.shadowMap.autoUpdate = false; // światło stoi, więc cień wystarczy policzyć raz
    for (; count > 0 && this.n < this.total; count--) {
      const i = ++this.n, [x, y] = aperture(i);
      r.setRenderTarget(this.one); r.render(scene, shifted(this.cam, camera, x * radius, y * radius, focus, (halton(i, 5) * 2 - 1) / w, (halton(i, 7) * 2 - 1) / h));
      r.autoClear = false; r.setRenderTarget(this.sum); this.add.render(r); r.autoClear = auto;
    }
    r.shadowMap.autoUpdate = shadows; r.setRenderTarget(old);
  }
  show(camera, radius, focus, peak) {
    const u = this.out.material.uniforms, r = this.renderer; u.map.value = this.n < this.enough ? this.first.texture : this.sum.texture;
    u.near.value = camera.near; u.far.value = camera.far; u.focus.value = focus; u.peak.value = peak; u.spread.value = radius / focus / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    r.setRenderTarget(null); this.out.render(r);
  }
}

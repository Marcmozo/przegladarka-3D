// Odbicie modelu w podłożu na podglądzie. Scena jest rysowana drugi raz kamerą odbitą pod podłogą, a materiał
// podłoża bierze stamtąd to, co odbija; im bardziej matowe, tym mocniej rozmyte. Render liczy odbicia sam.
import * as THREE from 'three';
import { Clean, blurred } from './clean.js';

export class Mirror {
  constructor(renderer) {
    this.renderer = renderer; this.cam = new THREE.PerspectiveCamera(); this.view = new THREE.Matrix4();
    this.map = blurred(); this.clean = new Clean(renderer, 4);
    this.uniforms = { mMap: { value: this.map.texture }, mView: { value: this.view }, mOn: { value: false } };
  }
  dispose() { this.map.dispose(); this.clean.dispose(); }
  patch(m) {
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec3 vMir; varying float vFlat;\nvoid main() {').replace('#include <project_vertex>', '#include <project_vertex>\nvMir = (modelMatrix * vec4(transformed, 1.0)).xyz; vFlat = normalize(mat3(modelMatrix) * objectNormal).y;');
      s.fragmentShader = s.fragmentShader.replace('void main() {', `varying vec3 vMir; varying float vFlat; uniform sampler2D mMap; uniform mat4 mView; uniform bool mOn;
        vec3 mirrored(float rough) {
          vec4 q = mView * vec4(vMir, 1.0); vec2 uv = q.xy / q.w * 0.5 + 0.5, size = vec2(textureSize(mMap, 0)); float lod = max(0.0, log2(size.y * rough * rough * 0.35 + 1.0) - 1.0);
          vec3 sum = textureLod(mMap, uv, lod).rgb * 2.0; vec2 h = exp2(lod) / size * 1.2;
          for (int i = 0; i < 8; i++) { float a = float(i) * 0.7853982 + 0.3; sum += textureLod(mMap, clamp(uv + h * vec2(cos(a), sin(a)), 0.002, 0.998), lod).rgb; }
          return sum / 10.0;
        }
        void main() {`).replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        #ifdef RE_IndirectSpecular
          if (mOn) radiance = mix(radiance, mirrored(material.roughness), smoothstep(0.97, 0.999, vFlat));
        #endif`);
    };
    m.customProgramCacheKey = () => 'odbicie'; m.needsUpdate = true;
  }
  // before(kamera): przygotowuje szkło widziane w odbiciu
  prepare(scene, camera, y, before) {
    const r = this.renderer, w = Math.ceil(r.domElement.width / 2), h = Math.ceil(r.domElement.height / 2), c = this.cam, old = r.getRenderTarget(), bg = scene.background, k = scene.backgroundIntensity;
    if (this.map.width !== w || this.map.height !== h) this.map.setSize(w, h);
    camera.updateMatrixWorld(); const pos = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld), e = camera.matrixWorld.elements, flip = v => { v.y = 2 * y - v.y; return v; };
    this.uniforms.mOn.value = false; if (pos.y <= y) return; // kamera pod podłogą
    c.up.set(e[4], -e[5], e[6]); const aim = flip(pos.clone().sub(new THREE.Vector3(e[8], e[9], e[10]))); c.position.copy(flip(pos.clone())); c.lookAt(aim); c.near = camera.near; c.far = camera.far;
    c.projectionMatrix.copy(camera.projectionMatrix); c.projectionMatrixInverse.copy(camera.projectionMatrixInverse); c.updateMatrixWorld();
    before(c); scene.background = scene.environment; scene.backgroundIntensity = scene.environmentIntensity; // podłoże odbija światło otoczenia, a nie gładkie tło
    r.setRenderTarget(this.clean.size(w, h)); r.clear(); r.render(scene, c); this.clean.to(this.map); r.setRenderTarget(old); scene.background = bg; scene.backgroundIntensity = k;
    this.view.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); this.uniforms.mOn.value = true;
  }
}

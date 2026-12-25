// Zapas policzonego renderu w zwykłej pamięci. Gdy telefon zabierze stronie kartę graficzną, wszystko, co było
// na karcie, przepada; z zapasu render liczy dalej od ostatniego zapamiętanego miejsca.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const LIMIT = 6e6; // większe obrazy zajęłyby za dużo pamięci
export class Rescue {
  constructor(renderer) { this.renderer = renderer; this.clear(); }
  clear() { this.kept = this.tried = null; this.busy = false; this.id = (this.id || 0) + 1; this.at = 0; }
  // from: obraz ze średnią z n próbek, spent: dotychczasowy czas liczenia
  async save(from, n, spent, now) {
    const { width: w, height: h } = from; this.at = now; if (this.busy || w * h > LIMIT) return;
    this.busy = true; const id = this.id, half = from.texture.type === THREE.HalfFloatType, data = half ? new Uint16Array(w * h * 4) : new Float32Array(w * h * 4);
    try { await this.renderer.readRenderTargetPixelsAsync(from, 0, 0, w, h, data); if (id === this.id && !this.renderer.getContext().isContextLost()) this.kept = { data, w, h, n, spent, half }; } catch (e) { console.warn(e); }
    if (id === this.id) this.busy = false;
  }
  // wkłada zapas z powrotem do bufora renderu
  load(pt) {
    const k = this.kept, r = this.renderer; if (!k || pt._primaryTarget.width !== k.w || pt._primaryTarget.height !== k.h) return null;
    const map = new THREE.DataTexture(k.data, k.w, k.h, THREE.RGBAFormat, k.half ? THREE.HalfFloatType : THREE.FloatType); map.needsUpdate = true;
    const quad = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { map: { value: map } }, vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: 'uniform sampler2D map; void main(){ gl_FragColor = texelFetch(map, ivec2(gl_FragCoord.xy), 0); }', depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending }));
    const old = r.getRenderTarget(), auto = r.autoClear, full = pt._primaryTarget; r.autoClear = false; full.viewport.set(0, 0, k.w, k.h); full.scissor.set(0, 0, k.w, k.h);
    for (const t of [full, ...(pt._alpha ? pt._blendTargets : [])]) { r.setRenderTarget(t); quad.render(r); }
    r.setRenderTarget(old); r.autoClear = auto; map.dispose(); quad.material.dispose(); quad.dispose(); pt.samples = k.n; pt._task = null; return k;
  }
}
